# dsh 节点插件研究：第一性推导与实现方案

> 问题：dsh 节点化在当前项目中，需要一个满足哪些**必要功能**的 dsh 插件？
> **结论**：可行（本机实证），且经第一性推导，插件的最小必要核心收敛为**三件**——N1 运行中消息注入、N2 实时用量测量、N3 终态分类声明。其余（观测流、握手等）为增强件或运输层。插件对"系统能跑"不必要（黑盒是完备回退），对"设计规格的完整实现"必要——必要性落在**经济性层**与**归因层**。路线：v1 纯黑盒不变；M5 先做 N2+N3（纯增量零控制语义）；M6 再做 N1（唯一控制语义，进入前必须实测降级）。

---

## 1. 第一性推导：必要功能从节点-图契约导出

### 1.1 分析框架：五个信息方向

节点化之后，图与节点之间要流动的信息一共五个方向。**必要性的判定标准只有一个：这个功能是否在节点外部存在实现路径。** 逐方向检查外部（supervisor 不加插件）能力：

| # | 方向 | 外部实现路径 | 结论 |
|---|---|---|---|
| 1 | 输入（spawn 时）：job 文本 | argv 传递 | **外部完备**，无需插件 |
| 2 | 输出（终态时）：制品 | 工作区文件 + git 分支 + 退出码 | **外部完备**，无需插件 |
| 3 | 运行时 图→节点：转向指令 | **无**——headless 收件箱单发（"只提交一个任务"，官方 README 明示无后续 surface） | **插件唯一必要域** |
| 4 | 运行时 节点→图：进度/用量 | 弱可行——worktree mtime 是间接启发式；会话日志可 tail（zstd，格式耦合） | 有外部替代，插件属**增强** |
| 5 | 终态判定的**质量**：成功/失败可判，失败**原因分类**不可判（crash / 预算耗尽 / 卡死 / 不收敛在退出码里同构） | 无——分类只存在于节点进程的语义里 | **插件必要域** |

**定位测试**：凡需要节点的收件箱、事件流语义或生命周期语义的，必须在节点内；凡只需要文件系统、git 或进程信号的，永远留在节点外。

### 1.2 三条必要功能及推导链

**N1 · 收件箱通道（运行中消息注入）**

- **推导**：方向 3 唯一不可外置。被需要的原因是预算执行语义：外部预算执行只有 kill，kill 的语义是**销毁**（attempt 全损、重试全付）；注入使预算执行可以是**收敛**（"预算将尽，收尾并提交"——95% 的工作被挽救）。公理五（结构是经济决策）之下，注入是"预算=销毁"与"预算=转向"的分界线。
- **外部替代检验**：预设自律（job 文本写"你有 X 预算"）不成立——节点不知道自己的实时用量，且深陷修复循环时不会自觉收口；轮询式工具（模型主动查余额）依赖模型自觉，不可靠。**监督者驱动的注入是唯一确定性机制。**
- **缺失代价**：预算执行退化为销毁，经济性下限回到黑盒。

**N2 · 用量测量出口（实时 token 读数）**

- **推导**：N1 的**决策前提**——注入之前要知道"何时注入"。时间预算外部可测（墙钟），但设计的成本档位是 token/时间双预算（design.md §13），token 是真实成本单位、墙钟只是代理变量；token 用量只在节点进程内可见（tokenMeter 对会话的计量）。
- **外部替代检验**：事后读会话统计可行（归因够用），**实时**不可行——而注入是实时决策。
- **缺失代价**：N1 退化为只有时间预算的注入；token 预算（C端成本敏感的主变量）无法执行。

**N3 · 终态分类声明**

- **推导**：失败处置矩阵对原因**分流**——crash→重试，内环不收敛→重试耗尽后携证据路由上游（design.md §10.5），两者路由后果不同。外部只能判"未交付"不能分类；分类只存在于节点进程语义里（turn/end reason、预算状态、卡死位置——进程内事实）。
- **外部替代检验**：会话日志事后分析可**部分**复原分类（归因够用），但运行时路由要**即时**分类信号，且"预算耗尽但被软着陆"这种结局只有节点自己能声明。
- **缺失代价**：失败矩阵坍缩为"重试到耗尽再泛化路由"——仍收敛仍诚实，但设计的失败语义（携证据精确回路由）不可实现。

### 1.3 派生件 ≠ 必要件（防功能蔓延）

控制通道载体（socket / 控制文件）、结果文件格式、hello 握手——是 N1/N3 的**运输层**，不是独立必要功能，选型按最简（文件 NDJSON 优先）。前一版方案中的"观测面"（工具调用级实时进度流）经此检验**降级为增强件**——它有外部替代（会话日志 tail），修的是体验与格式耦合，不是必要性。

### 1.4 第一性排除清单（永远不进插件）

- **契约验证**：信任边界在 supervisor 的登记时刻，节点内自证没有证据价值（design.md §8）；
- **图语义**（调度/路由/重试判断）：插件自身必须可降级，故不能承担任何路由决策——N1–N3 全部是"上报事实、接受指令"，**零决策**；
- **preset 语义 / 工具注册**：dsh 已有；节点定义的另一半在 Node Spec sidecar——preset 契约面的演进（如 tester@1.2.0 的环境事实纪律：项目级 `.dsh/skills/verify-*.md` 为准不重复试错、新事实经 test-report notes 回写）是 preset 数据变更，经 completion 文本送达节点，插件与协议两侧零感知；
- **制品搬运**：文件系统与 git 的事，与进程语义无关。

### 1.5 必要性的诚实分层与回退定理

| 层 | 缺 N1–N3 时的形态 |
|---|---|
| **正确性层** | 系统仍正确——黑盒是完备回退（spawn/kill/收集/重试闭环自洽） |
| **经济性层** | 缺 N1+N2：预算执行=销毁，公理五的经济下限失守 |
| **归因层** | 缺 N3：失败矩阵退化，设计的失败语义失守 |

严格表述：**插件对"系统能跑"不必要，对"设计规格的完整实现"必要**——必要性定义域是经济性与归因，两者都有黑盒退化形态。这正是双模式降级在第一性上成立的根据：插件可以缺席，因为它的全部职责是补经济性与归因。

---

## 2. 证据链：插件机制全链路开放（本机实证）

### 2.1 插件的物理形态（fin-trace 实证）

`/home/wsl_ywf/fin-trace/packages/dsh-fin-trace` 是一个真实运行的第三方 dsh 插件，展示了完整作者模板：

- **cordis 函数插件**：named exports `name` / `inject` / `Config`(schemastery) / `apply(ctx, config)`，无 default export；
- **`name` 必须等于包名**——loader 以 patch 行的 `name` 作为 import 说明符解析模块；
- **`inject` 声明依赖服务**（如 `["tools", "jobs"]`），可选服务用 `ctx.get()` 探测（它对 web profile 独有的 `webServer` 做了 module augmentation + 可选消费）；
- **注册模型工具**：`defineTool`（`@deepseek-ai/dsh-tools`）+ `ctx.jobs` 后台任务注册；
- **工程形态**：TypeScript + tsup，devDeps 直接用 npm 上发布的 `@deepseek-ai/cordis@4.0.1`、`@deepseek-ai/dsh-jobs@0.1.1-rc.2`——**内部包在 npm 上可依赖**；
- **纪律**：插件不打宿主 stdout（日志走 `ctx.logger`）。

### 2.2 安装与组合（headless profile 实证）

本机 `~/.dsh/profiles/headless/package.json`：

```json
{ "dependencies": { "@lihangcz/dsh-fin-trace": "link:/home/wsl_ywf/fin-trace/..." },
  "dsh": { "profile": { "bundles": [
    "@deepseek-ai/dsh-base", "@deepseek-ai/dsh-headless", "@lihangcz/dsh-fin-trace" ] } } }
```

- profile = 目录 + package.json（deps + `dsh.profile.bundles`）+ `cordis.patch.yml`（用户配置层，按行 id 覆盖 bundle 默认 config）；
- 插件包自带 `cordis.patch.yml`（`dsh.bundle.patch` 字段指向）声明默认行（`- insert: [{id, name}]`）；
- 组合序：bundles 依次叠 patch → profile `cordis.patch.yml` → home 级 → `--patch` 覆盖层；**patch 替换整行 config，无深度合并**；
- `dsh plugin --profile <name> add <pkg>` 是官方安装命令（转发 pnpm）。

### 2.3 headless runner 源码（节点插件的参照实现）

`dsh-headless/lib/index.js` 全部逻辑约 80 行：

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

**关键 API 全部现成**：`agents.create` / `agent.followup`（消息注入，N1 的机制）/ `agent.whenIdle` / `agent.session.events`（事件流）/ `sessions.flush` / `agent.cancel`（中止当前轮，见 dsh-subagent 文档中断语义）/ `ctx.tokenMeter.measure(session)`（N2 的机制）。任务文本经 `dsh-cmdline` 位置参数注入（`config.task`）。

---

## 3. 插件设计：`@dsh-orchestra/node-runner`

**定位（D2 护栏）**：插件是**节点内代理**——只补节点执行的经济性与归因，不搬编排。图调度、契约验证、制品登记、存储不进插件（§1.4）。

### 3.1 必要核心（N1–N3）的实现设计

| 必要功能 | 实现 | API 依据 |
|---|---|---|
| **N1 收件箱通道** | 控制通道接收指令 → 软干预：`agent.followup` 注入收尾消息（排入下一轮，轮次边界生效）；硬中止：`agent.cancel` + 结构化退出 | `followup`（runner 源码在用）；`Agent.cancel(cause, {keepInbox})`（subagent 文档中断语义） |
| **N2 用量测量出口** | 周期性（如每轮 turn/end）调 `ctx.tokenMeter.measure(session)`，读数上行 supervisor；注入决策（何时软着陆）由 **supervisor** 依据读数做出 | `ctx.tokenMeter.measure`（token-meter README） |
| **N3 终态分类声明** | 退出前写机器可读终态：`{status: completed\|error\|cancelled, reason, kind: crash\|budget-exhausted\|stuck\|converge-failed, sessionId, usage, lastText}`——stdout 协议保持不变（向后兼容） | `summarize(events)` 同源折叠（turn/end reason）+ 预算/控制状态 |

**零决策纪律**：N1 的指令内容由 supervisor 决定、N2 只上报读数、N3 只陈述事实——插件内没有任何路由或预算判断逻辑（判断在 supervisor，见 §1.4）。

### 3.2 增强件（非必要，按余力）

- **观测流**：turn/start、tool-call（名称+摘要）等事件实时写 NDJSON——替代 supervisor 的会话日志 tail（消除 zstd/格式耦合）。有外部替代，缺席不损正确性；
- **hello 握手**：启动 2 秒内上报插件版本 + dsh 版本，supervisor 据此切换增强模式。

### 3.3 运输层选型（派生件，从简）——M5 已定稿，契约独立成文 [node-protocol.md](./node-protocol.md)

- **下行**（supervisor→插件）：unix socket（Linux/WSL；Windows named pipe），命令 JSON 单行；
- **上行**（插件→supervisor）：NDJSON 事件文件 append——tail 即得、崩溃后残留可读，比 socket 更符合事件溯源优先；
- 文件优先于 socket：N2/N3 的上行全部走文件即可满足，socket 只为 N1 的即时性存在。

**实现定稿（对上表的两处收敛）**：寻址经 env（`NODE_AGENT_EVENTS_FILE` / `NODE_AGENT_CTRL_SOCKET`）而非固定路径——插件零路径知识、env 缺席即静默（协议公理：寻址环境化、缺席无损）；N3 终态 = NDJSON 每次 turn/end 追加一行、supervisor 折叠尾部，而非"退出前写最终行"（headless runner 无退出前钩子，折叠形态崩溃后仍可归因，implementation §8.6-4）。supervisor 侧消费收敛在 `src/scheduler/nodeevents.ts` 唯一翻译点。

### 3.4 安装形态

1. **专有 profile**（推荐）：`dsh-orchestra presets install` 顺带创建 profile `orchestra-node`：bundles = `[dsh-base, @dsh-orchestra/node-runner]`，spawn 变 `dsh --profile orchestra-node "<job>"`。不污染用户 headless profile；
2. **叠加现有 headless**：`dsh plugin --profile headless add @dsh-orchestra/node-runner`（fin-trace 同款路径），行级 `disabled` 可关。

### 3.5 降级矩阵（双模式是硬要求）

| 探测结果 | supervisor 行为 |
|---|---|
| hello 事件出现 | 增强模式：N1 注入、N2 实时读数、N3 分类终态、观测流 |
| 超时无 hello | 黑盒模式：墙钟预算、进程组 kill、stdout/退出码判定（v1 语义）——**不降级正确性，只降级经济性与归因** |

黑盒语义必须是插件缺席时的完备回退（§1.5 回退定理）——插件是增强层，永远不是正确性的依赖项。

---

## 4. 风险与缓解

| # | 风险 | 缓解 |
|---|---|---|
| P1 | 内部包 rc 版本（`0.1.1-rc.2`），API 变动风险 | devDeps 钉死版本；**只用 headless runner 自身使用的同一窄面**（agents.create/followup/whenIdle/cancel、session.events、sessions.flush、tokenMeter.measure）——runner 能跑我们就能跑；CI 对目标 dsh 版本矩阵冒烟 |
| P2 | 插件缺陷拖垮节点进程 | 插件零关键路径逻辑：观测/控制全部 try-catch 隔离（cordis 监听器独立隔离语义原生支持）；崩溃 = 无 hello → 黑盒降级 |
| P3 | 与用户既有 profile 冲突 | 专有 profile 路线（§3.4-1）彻底隔离 |
| P4 | 维护成本（第二个代码库） | 插件 ≤ 300 行目标（参照 runner 80 行 + N2/N3 文件上行 + N1 socket）；与 supervisor 同仓 monorepo |
| P5 | N1 是唯一控制语义，注入副作用不可预期（模型收到收尾指令后的行为） | M6 进入前先做降级实测：注入后节点行为的样本评估；软着陆失败自动落回 kill 语义（预算硬限仍在 supervisor 墙钟兜底） |

---

## 5. 路线（对 implementation.md v1 切片的增量）

- **M0–M4 不变**：v1 纯黑盒——插件的地基（契约、事件、降级语义先立住），黑盒本身就是完备回退，插件永远不阻塞 v1 交付；
- **M5（v1.5）已收口**：N2 + N3——实时用量读数 + 终态分类。usage 上报点最终落在 assistant/message（轮内流式，M6 实测修正——turn/end 报点追不上单任务毫秒级退出），实现细节见 implementation.md §8.6/§8.7-3；
- **M6（v2 前）已收口**：N1 注入——P5 gate 三真样本通过（inject 轮次边界生效、cancel 即时中止）；预算软着陆（budget.max_tokens，软线 80% inject / 硬限 cancel + 墙钟兜底）真跑演示达成。时序边界与"超限但合格交付=工作被挽救"语义见 implementation.md §8.7；
- **增强件**：hello 握手与观测流随 M5 落地（tool/call 行已上行，v1.5 暂不进内部事件日志——归因用 turn 行即足）；
- 远期（记录不承诺）：dsh-web-app 的 client 注入能力（fin-trace 展示了 `dsh.client.platform: web` UI 卡片路径）可为 orchestra 提供 dsh 内嵌状态面板——市场一体化的一环。

---

## 6. 结论

- **可行性：实证成立**。机制（函数插件 / bundle patch / profile 组合 / npm 可依赖的内部包）、范例（fin-trace 全套模板）、参照实现（headless runner 源码）三者齐备，本机可复现。
- **必要性：第一性收敛为三件**。N1 注入（运行时图→节点唯一不可外置方向）、N2 实时用量（N1 的决策前提）、N3 终态分类（失败矩阵路由的依赖）。观测流降为增强件；契约验证、图语义、制品搬运第一性排除。
- **架构立场：插件补节点，不搬编排**。N1–N3 全部"上报事实、接受指令"，零路由决策；图执行、契约、存储仍是 supervisor 的身份。
- **落地纪律：分层必要 + 双模式降级**。插件对正确性不必要、对设计规格必要；黑盒是完备回退，M5（N2+N3）先行、M6（N1）实测后进入。

---

*文档版本：v2（第一性推导重构：四面临界 → 三必要+增强）· 分支 `docs/design` · 证据源：本机 `@deepseek-ai/dsh` 安装（§2.3 源码引用）、`~/.dsh/profiles/headless/`（§2.2）、`/home/wsl_ywf/fin-trace/packages/dsh-fin-trace`（§2.1）。*
