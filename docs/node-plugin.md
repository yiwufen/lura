# dsh 节点插件研究：第一方集成可行性

> 问题：能否开发一个专门的 dsh 插件，使 dsh 完美融合进 dsh-orchestra？
> **结论：可以，且本机已有完整证据链**——dsh 的插件/profile 扩展机制全链路开放，本机 headless profile 里就装着一个第三方自研插件（`@lihangcz/dsh-fin-trace`，本地 link 安装），且 headless runner 本身就是一个约 80 行的 cordis 插件，源码可直接作为我们节点插件的参照实现。建议路线：**v1 纯黑盒外部集成（已定），v1.5 推出 `@dsh-orchestra/node-runner` 节点插件，双模式握手降级**——插件补齐黑盒模式的三个缺口（不可干预、不可观测、verdict 事后），但图调度、契约、存储永远留在 supervisor。

---

## 1. 证据链：插件机制全链路开放

### 1.1 插件的物理形态（fin-trace 实证）

`/home/wsl_ywf/fin-trace/packages/dsh-fin-trace` 是一个真实运行的第三方 dsh 插件，展示了完整作者模板：

- **cordis 函数插件**：named exports `name` / `inject` / `Config`(schemastery) / `apply(ctx, config)`，无 default export；
- **`name` 必须等于包名**——loader 以 patch 行的 `name` 作为 import 说明符解析模块；
- **`inject` 声明依赖服务**：如 `["tools", "jobs"]`，可选服务用 `ctx.get()` 探测（它对 web profile 独有的 `webServer` 做了 module augmentation + 可选消费）；
- **注册模型工具**：`defineTool`（`@deepseek-ai/dsh-tools`），三件套 start/status/cancel 异步工具 + `ctx.jobs` 后台任务注册；
- **工程形态**：TypeScript + tsup 构建，devDeps 直接用 npm 上发布的 `@deepseek-ai/cordis@4.0.1`、`@deepseek-ai/dsh-jobs@0.1.1-rc.2`——**内部包在 npm 上可依赖**；
- **纪律**：插件不打宿主 stdout（日志走 `ctx.logger`）。

### 1.2 安装与组合（headless profile 实证）

本机 `~/.dsh/profiles/headless/package.json`：

```json
{ "dependencies": { "@lihangcz/dsh-fin-trace": "link:/home/wsl_ywf/fin-trace/..." },
  "dsh": { "profile": { "bundles": [
    "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless", "@lihangcz/dsh-fin-trace" ] } } }
```

- profile = 目录 + package.json（deps + `dsh.profile.bundles` 列表）+ `cordis.patch.yml`（用户配置层，按行 id 覆盖 bundle 默认 config）；
- 插件包自带 `cordis.patch.yml`（`dsh.bundle.patch` 字段指向），声明默认行（`- insert: [{id, name}]`）；
- 组合序：bundles 依次叠 patch → profile `cordis.patch.yml` → home 级 → `--patch` 覆盖层。**patch 替换整行 config，无深度合并**；
- `dsh plugin --profile <name> add <pkg>` 是官方安装命令（转发 pnpm）。

### 1.3 headless runner 源码（我们插件的参照实现）

`dsh-headless/lib/index.js` 全部逻辑（约 80 行）：

```js
const name = "headless-runner"
const inject = ["agentDefaultModel", "agents", "sessions"]
// apply: 读 ctx.appExit（启动器持有），run(ctx, task, io):
const { agent } = await ctx.get("agents").create({
  sessionId: SessionId(`session-${uuid}`),
  meta: { cwd: process.cwd() },
  agentOptions: { provider, model },
})
await agent.whenIdle()
const firstSeq = agent.session.seq
agent.followup(createUserMessage({ content: [{type:"text", text: task}], source: {kind:"user"} }))
await agent.whenIdle()
await ctx.get("sessions").flush(agent.session)
const outcome = summarize(agent.session.events, firstSeq)   // fold: 最后一条非空 assistant 文本 + turn/end reason
io.stdout.write(outcome.text + "\n")
io.exit(outcome.reason?.kind === "completed" ? 0 : 1)
```

**关键 API 全部现成**：`agents.create` / `agent.followup`（消息注入）/ `agent.whenIdle` / `agent.session.events`（事件流）/ `sessions.flush` / `agent.cancel`（中止当前轮，见 dsh-subagent 文档的中断语义）。任务文本经 `dsh-cmdline` 的位置参数注入（`config.task`）。

---

## 2. 插件设计：`@dsh-orchestra/node-runner`

**定位（D2 护栏）**：插件是**节点内代理**——补齐单个节点执行的可观测性与可控性。图调度、契约验证、制品登记、存储**不进插件**（那些是 supervisor 的身份）。插件替换/叠加的目标是 headless runner，不是编排层。

### 2.1 四个面

| 面 | 黑盒模式的缺口 | 插件机制 |
|---|---|---|
| **观测面** | 只能 tail 会话 zstd 日志 | 运行期把结构化事件追加到 `<worktree>/.dsh-orchestra/node-events.jsonl`（NDJSON）：turn/start、turn/end、tool-call（名称+摘要）、token 用量快照（`ctx.tokenMeter.measure(session)`）、错误。supervisor 直接 tail 明文文件 |
| **控制面** | 不可干预只能杀 | 插件起 unix socket（路径由 env `DSH_ORCHESTRA_CONTROL` 传入）：`status` / `inject <msg>`（经 `agent.followup` 排入下一轮——软干预："预算将尽，收尾"）/ `cancel`（`agent.cancel` 中止当前轮 + 结构化退出）|
| **预算面** | 只有 supervisor 墙钟 | 插件内进程级 token 预算：阈值触发 inject 收尾指令，硬限触发 cancel——token 语义第一次可以在**正确的位置**（看见真实用量的地方）执行 |
| **结果面** | stdout 文本 + 退出码 | 退出前写 `.dsh-orchestra/node-result.json`：`{status: completed|error|cancelled, reason, sessionId, usage, lastText}`——机器可读终态，stdout 协议保持不变（向后兼容） |

### 2.2 通信协议（零网络依赖优先）

- **下行**（supervisor → 插件）：unix socket（Linux/WSL；Windows 用 named pipe），命令 JSON 单行；
- **上行**（插件 → supervisor）：NDJSON 事件文件 append（tail 即得，崩溃后残留可读——比 socket 通道更符合"事件溯源优先"）；
- **握手**：插件启动 2 秒内写 `node-events.jsonl` 的 `hello` 事件（含插件版本、dsh 版本）；supervisor 据此切换增强模式。

### 2.3 安装形态

两条等效路径，选一：

1. **专有 profile**（推荐）：`dsh-orchestra presets install` 顺带创建 profile `orchestra-node`：bundles = `[dsh-base, @dsh-orchestra/node-runner]`，spawn 命令变 `dsh --profile orchestra-node "<job>"`。干净、不污染用户 headless profile；
2. **叠加现有 headless**：`dsh plugin --profile headless add @dsh-orchestra/node-runner`（fin-trace 同款路径），行级 `disabled` 可关。

### 2.4 降级矩阵（双模式是硬要求）

| 探测结果 | supervisor 行为 |
|---|---|
| hello 事件出现 | 增强模式：实时进度、软干预、token 预算、结构化结果 |
| 超时无 hello | 黑盒模式：墙钟预算、进程组 kill、stdout/退出码判定（v1 语义，**不降级正确性，只降级体验**） |

黑盒语义必须是插件缺席时的完备回退——插件是增强层，永远不是正确性的依赖项。

---

## 3. 能力映射：三缺口如何被补齐

| 缺口（implementation.md §四） | 插件解法 | API 依据 |
|---|---|---|
| 运行中不可干预 | `inject`（软：followup 排下一轮）+ `cancel`（硬：中止当前轮） | `agent.followup`（runner 源码在用）；`Agent.cancel(cause, {keepInbox})`（subagent 文档中断语义） |
| 卡死 vs 慢不可分辨 | 事件流给出轮次边界与工具调用时点 → 停滞检测从"文件 mtime 启发式"升级为"无 turn 进展"精确判定；且 `idleWatchdog`（`dsh-timeout`）可直接引入 | `agent.session.events` 流；`dsh-timeout` 为零依赖纯函数库 |
| verdict 事后可见 | 工具调用事件实时上行（含 bash 测试输出的摘要） | `tool-call` 事件（runner 的 summarize 已在折叠同类事件） |

顺带解决：token 级预算（R2/待定项 3）从"事后读会话统计"升级为"进程内实时执行"。

---

## 4. 风险与缓解

| # | 风险 | 缓解 |
|---|---|---|
| P1 | 内部包 rc 版本（`0.1.1-rc.2`），API 有变动风险 | devDeps 钉死版本；**只使用 headless runner 自身使用的同一窄面**（agents.create/followup/whenIdle/cancel、session.events、sessions.flush、tokenMeter.measure）——runner 能跑我们就能跑；CI 对目标 dsh 版本矩阵冒烟 |
| P2 | 插件缺陷拖垮节点进程 | 插件自身零关键路径逻辑：观测/控制全部 try-catch 隔离（cordis 事件监听器独立隔离语义原生支持）；崩溃 = 无 hello → 黑盒降级 |
| P3 | 与用户既有 profile 冲突 | 专有 profile 路线（2.3-1）彻底隔离；不碰用户 headless 的 bundles |
| P4 | 维护成本（第二个代码库） | 插件 ≤ 300 行目标（参照 runner 80 行 + socket/NDJSON/预算三段）；与 supervisor 同仓 monorepo |

---

## 5. 路线（对 implementation.md v1 切片的增量）

- **M0–M4 不变**：v1 纯黑盒。这是插件的地基（契约、事件、降级语义先立住），且黑盒模式本身就是完备回退——插件永远不阻塞 v1 交付；
- **M5（v1.5）**：`@dsh-orchestra/node-runner`——观测面 + 结果面先行（纯增量，零控制语义），supervisor 加 tail 与结构化终态；
- **M6（v2 前）**：控制面 + 预算面（inject/cancel/token），进 v4 interrupt 里程碑的前置实验场；
- 远期（记录不承诺）：dsh-web-app 的 client 注入能力（fin-trace 展示了 `dsh.client.platform: web` UI 卡片路径）可为 orchestra 提供 dsh 内嵌状态面板——市场一体化的一环。

---

## 6. 结论

- **可行性：实证成立**。机制（函数插件 / bundle patch / profile 组合 / npm 可依赖的内部包）、范例（fin-trace 全套模板）、参照实现（headless runner 源码）三者齐备，本机可复现。
- **架构立场：插件补节点，不搬编排**。它把"节点运行中"从黑盒变成可观测、可干预、可预算的单元——恰好是 design.md 中"节点 = dsh preset"这个决策在工程上的最后一块拼图；而图执行、契约、存储仍是 supervisor 的身份，D2 预算不因此挪位。
- **落地纪律：双模式握手降级**。黑盒语义是完备回退，插件是增强层——这保证插件开发、升级、故障全部不影响产品正确性，也让插件可以按 M5/M6 独立排期、独立回滚。

---

*文档版本：v1 · 分支 `docs/design` · 证据源：本机 `@deepseek-ai/dsh` 安装（§1.3 源码引用）、`~/.dsh/profiles/headless/`（§1.2）、`/home/wsl_ywf/fin-trace/packages/dsh-fin-trace`（§1.1）。*
