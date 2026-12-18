# 早期技术选型、命令草案与发布实录

> 历史记录，保留当时的状态、编号和判断。现行入口见[implementation.md](../../implementation.md)。旧文中的 implementation §8.x 见[实测索引](../experiments/README.md)，ADR 见[决策索引](../../adr/README.md)。

## 1. 结论摘要

- **技术栈**：TypeScript + Node ≥ 20（本机 24），零重依赖（YAML 解析器之外无运行时依赖）；git 走系统 CLI（本机 2.34.1）；以 `dsh-orchestra` npm CLI 形态分发。
- **进程模型**：单 supervisor 进程（`dsh-orchestra run`）+ 每节点 attempt 一个 `dsh --profile headless --patch … --patch … "<job>"` 子进程，子进程 cwd = 物化的 worktree。节点即 OS 进程——不用 dsh 的 in-process subagent seam。
- **与 dsh 的集成面只有四个**（M3 实测修正）：headless spawn（执行，含 `--patch` 组装叠加——headless 不消费 preset roster）、`~/.dsh-orchestra/presets/`（节点模板安装位置，契约 sidecar 与组装叠加同目录）、会话 JSONL（审计）、已有的凭据/模型配置（凭据原位；模型档经 settings 路径覆盖选定 flash）。**dsh ≥0.2 配置面适配（2026-11-06 ADR-025/M34 已落地）**：dsh 0.2.x 废弃 settings.yaml 机制（插件删除/单向迁移/entry 顶名占用），本项改形——模型配置事实源 = orchestra-node profile patch，凭据仍原位，版本窗口 ≥0.2 更旧拒载（run 前置 + doctor）；详见 §8.82。
- **边界确认**：dsh 自带的 `dsh-workflow` seam 是节点内动态编排，其已知限制（无恢复、无持久化、无 token 预算、无嵌套）恰好就是本产品的存在理由；两者不重叠、不互用（v1）。
- **v1 可以完全离线开发**：`FAKE_NODE` 模式用桩脚本替代 dsh 子进程，图执行、交付协议、事件回放全部可单测；真模型只在最后一片接入。

---

## 2. dsh 能力盘点（逐项核实）

安装位置：`/home/wsl_ywf/.nvm/versions/node/v24.19.0/lib/node_modules/@deepseek-ai/dsh/`；DSH_HOME = `~/.dsh`（已初始化：profiles、sessions、credentials、settings 均在）。

### 2.1 headless：节点的执行形态

来源：`dsh-headless/README.zh.md` + 主 README。

```sh
dsh --profile headless "<job>"     # 在调用目录作为 workspace 根
```

- 每次调用创建**全新持久化会话**，job 作为普通用户消息提交，等待完全停稳；
- **stdout = 最后一条非空 assistant 文本**；退出码：turn 正常完成 → 0，否则 → 1；结束原因为 error 时 stderr 额外携带 code 与 message；成功时 stderr 为空；
- 无监听端口；只接受一个任务（无交互后续 surface）；
- 运行目录 = 调用时的 cwd（这就是我们把 worktree 作为 cwd 的机制基础）；
- headless profile 首次使用自动从模板初始化（本机 `~/.dsh/profiles/headless/` 已存在）。

**对实现的意义**：节点输出**不走 stdout**（stdout 只是给日志的最终陈述），走**工作区文件 + git 提交**——与 design.md §8 的交付协议完全一致（收集按 Node Spec 的输出约定读文件系统，不解析模型文本）。失败检测 = 退出码 + 收集结果 + 墙钟超时。

**T3.1 实测（2026-09-01，dsh 0.1.1-rc.2）**：成功契约确认——exit 0、stdout = 最后一条非空 assistant 文本、stderr 空；失败契约确认——exit 1、stdout 空、stderr `dsh: <CODE>: <message>`（无效模型 id 实测）。headless 应用层 CLI 仅 `-h`，**无 preset 选择旗标**；会话落盘为**多帧拼接 zstd JSONL**（每次 flush 追加一帧；Node 的 `zstdDecompressSync` 只解首帧，须按 magic `28 B5 2F FD` 分帧逐解）。

### 2.2 preset：节点唯一形态的物理载体

来源：`dsh-agent-presets/README.zh.md`。

- preset = 目录：`agent.cordis.yml`（组装，必需）+ `preset.yml`（仅展示元信息：name/description）+ 可选 skill 目录等资产；
- **用户根目录**：`<DSH_HOME>/.agent-presets/`（首个用户 preset 创建时才出现；本机尚不存在）；id = 目录名，须匹配 `[a-z0-9][a-z0-9-]*`；
- **创作即复制**：整目录复制既有 preset，随后就地编辑；发现过程**不做缓存**——新写的 preset 立即可见；
- 组装里的裸包名（`@deepseek-ai/dsh-*`）从宿主组装解析——**我们自制的 preset 可以直接引用全部官方插件**，无需自带 node_modules；
- preset id 记录在会话持久化 header（`agentPreset` 字段）——**节点执行的审计链 dsh 已替我们记了**；
- `trust`：`~/.dsh/.agent-presets` 下的 preset 是 user 级，权限等同 shell 访问。

**T3.1/T3.2 实测修正**：headless profile 的组合树**不组装 agent-presets roster**（`--dump-config` 实证：只有 web-app 组装它；headless runner 的 setup 只装模型选择、从不调用 `mount()`）——「节点 = preset」经 roster 不可达。节点人格与工具裁剪改经 **`--patch` 组装叠加**送达：`system-prompt.persona` 覆盖 + 工具行 `disabled: true`（均实测生效，见 §8.4-1）；Node Spec sidecar（`node-spec.yml`）与组装叠加（`node.patch.yml`）同放模板目录，**安装位置 = `~/.dsh-orchestra/presets/<id>/`**（orchestra 自有命名空间：进 `~/.dsh/.agent-presets` 无消费方，还会噪染用户 web UI 的 preset 列表）。R4（目录容忍 sidecar）随之消解——dsh 不扫描我们的模板目录。dsh 侧 preset 机制（本节上文）对 web 仍成立；市场分发形态留待 dsh headless 出现 roster 消费能力后再对齐。

### 2.3 会话持久化：审计层白送

来源：`dsh-session-persistence-jsonl/README.zh.md`。

- 每会话一个仅追加 JSONL（默认 zstd 压缩），布局 `<root>/<规范化cwd>/<会话id>/session[.vN].jsonl(.zstd)`——版本段命名自 dsh 0.1.5-rc.1 起（`session.v3.jsonl.zstd` + header version 3）、dsh 0.2.2-rc.1 起升 v4（`session.v4.jsonl.zstd` + header version 4；header 新增布尔 `isSeeded`，词表增 log-only `session/end-seed` 播种继承边界，折叠面消费词汇与打包行编码不变——§8.85 实测），更早无版本段（`session.jsonl.zstd` + version 0）；事件词汇三代兼容（§8.61/§8.85 实测）；header 含 id、cwd、createdAt、parentSession、delegationDepth、agentPreset（v4 另有 isSeeded）；
- 仅追加、fsync、崩溃安全（保留有效尾部）；
- **不删除会话文件**，无删除接口——累积由外部管理（正好符合我们"审计不可变"的立场，但 GC 章节要注意它只管自己的目录）。

**对实现的意义**：每个节点 attempt 的完整执行记录（含用到的工具调用、preset 代际）dsh 已落盘。归因分析（"这个 attempt 到底干了什么"）读会话日志即可，运行时不重复记录。会话按规范化 cwd 分目录——worktree 路径不同天然分目录，可从 worktree 路径反查会话。

### 2.4 dsh-workflow：边界确认（不使用）

来源：`dsh-workflow/README.zh.md`。

dsh 已有一个 workflow seam：模型编写编排脚本、扇出 in-process subagent、worker-thread 引擎。其**已知限制**原文：仅前台收集；**没有日志化或恢复**（进程重启无法继续）；没有已保存或嵌套工作流；**没有 token 预算词汇**；运行由持有方负责。

**结论**：它是"节点内部动态用 subagent"的原语（公理里 R 资源层），我们是"跨节点图运行时"。v1 不消费该 seam；v5 组合节点若需要节点内扇出，可考虑在其上实现——记入远期，不进 v1 依赖。

### 2.5 其他核实项

| 包 | 结论 |
|---|---|
| `dsh-subagent` | in-process 委派 seam（含可继续子 agent、策略继承）。**不用**——节点隔离单位是 OS 进程（内存隔离 + 崩溃隔离 + 并行天然）；attempt 间零共享状态与该 seam 的会话延续语义相反 |
| `dsh-token-meter` | 会话级 token 测量（投影），但无跨 agent 预算词汇。v1 预算 = 墙钟 + attempt 上限；token 级预算后置（可事后从会话统计读取） |
| `dsh-timeout` | 纯时序/分类库，"不负责终止"——终止机制归各能力。**对齐我们的立场**：子进程终止（SIGTERM→SIGKILL 进程组）是 supervisor 的职责 |
| `dsh-launch-environment` | dsh 解析环境变量三层：进程环境 > `<cwd>/.env`（project-env）> `$DSH_HOME/.env`。**注意**：spawn cwd=worktree 时，仓库自带的 `.env` 会被节点会话读到——这是项目配置的既定语义，非泄漏；我们注入编排变量（并发槽 id、缓存目录等）走子进程 env |
| `dsh-home-paths` | DSH_HOME 解析：显式配置 > `$DSH_HOME` > `~/.dsh`。supervisor 同用此约定定位 preset 根 |
| 凭据/模型 | **dsh ≥0.2（ADR-025/M34）**：凭据原位不变（`$DSH_HOME/.credentials.yaml`，0.2.x 实测保留）；模型配置 = orchestra-node profile patch（`~/.dsh/profiles/orchestra-node/cordis.patch.yml`）；**模型档每-run 覆盖** = spawn 期 `- id: agent-default-model` 单 entry patch（provider/model/effort 三字段——patch 层自动继承 profile 用户配置，整文档透传约束消失）；全局缺省档读同一 patch 的 agent-default-model entry（坏形回落冒烟档 flash），§8.82 |

---

## 3. 技术选型

| 决策 | 选择 | 理由 |
|---|---|---|
| 语言/运行时 | TypeScript on Node ≥ 20 | dsh 生态同栈（未来可复用其类型/插件约定）；child_process + git CLI 调用即全部系统编程面；分发渠道与 dsh 一致（npm/npx，C端已有 Node 环境） |
| git 访问 | 系统 `git` CLI（execFile，无 shell） | git 本身就是存储基座（design.md §7）；libgit2/nodegit 绑定是重依赖且功能滞后。本机 git 2.34.1：`worktree`/`switch` 可用；新版 `merge-tree` 不可用 → 冲突检测用"试合并 + abort"兜底（设计已预案） |
| 依赖 | 仅 YAML 解析（如 `yaml`） | 500 行运行时的纪律；事件日志、状态 fold、调度全部手写（它们本来就是产品核心，不是"依赖来的"） |
| 包形态 | 单包 CLI `dsh-orchestra`，bin 入口 + `presets/` 模板目录 | `dsh-orchestra presets install` 复制模板进 `~/.dsh-orchestra/presets/`，并写 `~/.dsh-orchestra/dsh/` 运行资产（flash settings + 模型 patch） |
| 存储 | `~/.dsh-orchestra/`（与 DSH_HOME 平级，不混入） | 编排状态与 harness 状态分家；目录布局即 design.md §7.2 |

---

## 4. 进程模型

```
dsh-orchestra run "任务" --graph dev-flow
  └─ supervisor（单进程，事件循环）
      ├─ repo.git（bare）……全部 git 原语经 execFile
      ├─ child: dsh --profile headless "<job>"   cwd=worktrees/r1-code-1/  (detached→独立进程组)
      ├─ child: dsh --profile headless "<job>"   cwd=worktrees/r1-test-1/  （并发≤槽位）
      └─ events.jsonl append / fold
```

- **spawn 细节（T3.4 实测形态，M4 修订 env → §8.18 翻案后记修订 argv）**：`dsh --profile headless --patch <home>/presets/<id>/node.patch.yml <job>`，spawn `{ cwd: worktree, detached: true }`；env 继承父进程、零沙箱注入——git 信道节点（按输出信道判定）argv 追加 `--add-dir <repoDir>`（dsh 0.2.2 起 headless profile 支持该旗标，可重复 → sandbox-policy `additionalWritableRoots`），请求把整个运行时镜像仓 git 目录（含共享引用、对象、实例元数据、钩子及配置）作为额外可写根，实际支持取决于后端（§8.103）：sandbox-policy 的 workspace-write 每会话只有一个可写根（session cwd），git 多 worktree 元数据在 repo.git（cwd 外），不加根则 commit 必败（§8.5-1 及其翻案后记；R5：编排变量不走 `.env` 走进程 env）；file 信道节点 argv 不含 `--add-dir`，行为不变；增强（orchestra-node）与黑盒回退（headless）两路径由同一 spawn argv 覆盖，`--add-dir` 透传一致；job 仍是单个 argv 元素（无 shell，免注入；Linux ARG_MAX ≈2MB，指针纪律远小于此）。
- **预算与终止**：每节点 attempt 墙钟上限（图里声明，默认按 preset 成本档位）；超时 `process.kill(-pid, SIGTERM)`，宽限期后 SIGKILL——进程组 kill 才能带走 dsh 的 bash 子进程。
- **supervisor 崩溃恢复**：事件日志是唯一权威；`resume <run>` 重放 fold 重建调度态；在事件日志里是 `spawned` 但无 `exited` 的 attempt，检查进程组是否存活（dsh 会话自身持久，进程死了会话日志完整）——孤儿 attempt 按崩溃处理，可重试。web 读侧同一探测收窄呈现口径（`web/orphans.ts`）：fold 的 orphans 含健康在跑实例（spawned 无 exited 恒真），呈现层只把进程组确死的标为真孤儿——在跑 run 不误亮「孤儿」徽标，resume 指引只在真中断现场出现（§8.53）。
- **run 级单写者锁（2026-09-10，§6.11）**：写者入口（run / resume / confirm / confirm --abort）触碰事件日志前先取 `locks/<run>.lock`（O_EXCL + pid 探活，死锁自动接管、活锁诚实拒绝）——每 run 至多一个 supervisor 由构造强制，不再依赖约定；先锁后读，孤儿收敛的"重放过期快照"窗口随之关闭。
- **stop 命令（2026-09-10，§6.12）**：把 Ctrl+C 语义开放为命令/web 动作（生命周期信号转发，非写者）——读锁探活，活 supervisor 发 SIGINT 优雅关闭，run 驻留非终态，后续 resume 续跑或 confirm --abort 放弃；优雅关闭落 `stop_requested` control 事件（审计归因）。
- **平台契约**：进程管理承诺 POSIX 语义（进程组、信号序列、signal 0 探活）——`process.kill(-pid, ...)` 负 pid 组寻址与优雅信号序列是承重结构（带走 dsh 的 bash 子孙、预算软着陆），Windows 原生无对应原语（Job Objects 不在 Node 标准面），非 v1–v6 目标；全部进程操作收口在 `scheduler/process.ts` 一处可审计。
- **优雅关闭**：SIGINT/SIGTERM → 逐个 SIGTERM 子进程组、flush 事件日志、退出；run 不终态，可 resume。
- **并发槽**：默认 `min(2, cpus-1)`；R3 已实测（§8.4-6）：单实例进程树峰值 RSS ≈ 217MB、并发 2 合计 ≈ 438MB——默认 2 维持，显式 `--jobs N` 覆盖。

---

## 5. 模块分解

```
src/
  cli.ts                 命令入口：init / presets-install / run / resume / status / report / gc
  graph/
    schema.ts            图制品类型（zod 手写校验亦可）
    loader.ts            解析 + 静态验证（design §6.2：类型兼容/可达性/failure_routes/环出口/环境要求）
  nodespec/
    registry.ts          扫描 <home>/presets/*/node-spec.yml，建立 preset-id → 契约
    install.ts           presets install：模板复制 + dsh 运行资产（flash settings / 模型 patch）
  repo/
    project.ts           项目注册：bare init / URL clone / 本地 file:// clone（脏状态警告）
    worktree.ts          物化（worktree add -b run/<id>/<inst>）/ 回收（remove + prune）
    refs.ts              ref 命名空间管理、mainline 前进、合并（试合并+abort 冲突检测）
    artifacts/
      registry.ts        登记：hash-object → read-tree/update-index → write-tree → commit-tree → update-ref（append-only）
      materialize.ts     物化：git show / git archive 到 inputs/
  contract/
    validate.ts          收集时验证：输出路径存在、schema、证据伴随、（代码信道）分支非空 diff
  job/
    compose.ts           job 文本 = 任务框架 + 输入指针清单 + 完成标准声明
  events/
    log.ts               JSONL append（fsync）+ fold（推导调度态 = design §10.1）
  scheduler/
    loop.ts              派发循环（design §10.3）
    process.ts           spawn/监控/预算/进程组终止（POSIX 进程词汇表收口：组创建/组信号/组探测/进程探测）
    runlock.ts           run 级单写者锁（§6.11）：O_EXCL + pid 探活 + 接管 + 同进程幂等
    exec.ts              真节点执行体：dsh + --profile（headless|orchestra-node）+ 双 --patch 的 argv 构造（纯函数）
    nodeevents.ts        节点代理协议唯一翻译点：NDJSON tail/折叠/kind 细化（v1.5）
    resume.ts            崩溃恢复：重放 fold → 孤儿收敛（含协议残留归因）→ 续跑
  report/
    run.ts               交付报告 / 失败归因可读化（C端文案，含 token 成本汇总）
  gc.ts                  worktree/ref/镜像label/缓存 回收
presets/                 节点模板（复制安装源；D-1：v1 三个）
  req-analyst/{node-spec.yml, node.patch.yml, preset.yml}
  coder/ …  tester/ …
packages/                （v1.5 起 monorepo，pnpm workspace）
  node-plugin/           @dsh-orchestra/node-runner：节点代理协议的 dsh 参考实现（tsup 构建、运行时依赖零）
```

**插件与运行时的关系（v1.5 定稿）：只经协议组合，不做集成**——双向零 import、`NODE_AGENT_EVENTS_FILE` env 激活（缺失即静默）、协议词汇纯物理事实、supervisor 认协议不认包。契约独立成文 [node-protocol.md](../../node-protocol.md)（含四条设计公理守门）；同仓仅为开发期物理同居，发布单元独立。

核心模块（scheduler/repo/artifacts/events/contract）合计目标 ≤ 1500 行——设计文档说 500 行级指调度内核；加上 CLI、报告、GC，v1 全量预计 2~3k 行，仍是"薄"的量级。

---

## 7. CLI 命令面

```
dsh-orchestra init <git-url|本地路径> [--name <slug>] [--home <dir>]        # 注册项目（bare 建立或本地 file:// clone；脏状态警告）
dsh-orchestra presets install [--home <dir>] [--presets <src-dir>]          # 节点模板装入 <home>/presets + dsh 运行资产 + orchestra-node profile（v1.5）
dsh-orchestra run --project <slug> --task <text> [--source <path>] [--graph <name|path>] [--budget <tokens>] [--jobs N] [--fake] [--inject <node>=<mode>[,...]] [--no-plugin]   # --no-plugin 强制黑盒（v1.5 降级演示）；无 --graph = 默认路径两段式（v5：compose@1 先行，ADR-010）
dsh-orchestra status --project <slug> [--run <id>]     # fold 展示：run 列表或单 run 节点态、mainline、实时用量（⚡增强标记）
dsh-orchestra resume --project <slug> --run <id> [--graph <name|path>] [--fake] [--jobs N]   # 崩溃恢复（含协议残留归因）
dsh-orchestra confirm --project <slug> --run <id> [--abort] [--graph <name|path>] [--fake] [--jobs N]   # 人工门禁放行续跑（v4，resume 同路径）；--abort 显式放弃（终态 aborted）
dsh-orchestra stop --project <slug> --run <id>        # 停止执行中的 run（2026-09-10）：SIGINT 转发 = Ctrl+C 同语义，run 驻留非终态；之后 resume 续跑或 confirm --abort 放弃
dsh-orchestra fetch --project <slug> --into <本地仓库路径> [--run <id>]   # 最后一公里便捷命令（v4）：mainline fetch + 快进合并；不可快进给手工指引；默认最新 delivered run
dsh-orchestra report --project <slug> --run <id>       # 交付报告 / 失败归因（C端可读，含 token 成本与图采纳行）
dsh-orchestra gc --project <slug> [--dry-run]          # worktree prune / ref 保留策略 / 镜像 label / 缓存 LRU
```

- `--graph <name>` 内置名解析为**发包 latest 语义**：裸名 = graphs 目录内最高版本、`@1.x` = 区间内最高、`@1.0.0` = 精确 pin；无命中错误列出可用版本。值存在为文件即按路径加载（同一 loader）。解析只定文件，run 事件记录的是加载后的图 id，审计不受解析影响。
- **默认路径两段式（v5，ADR-010 决策 5/6）**：`run` 不带 `--graph` 时第一跳 = 内置 `compose`（composer 制订初始计划）——graph 制品过同一套静态验证后经 `graph_adopted` 冻结为执行图续跑；不合法 = contract 打回重写，耗尽 = 诚实地板归因 compose 节点。v4 前的缺省 `dev-flow` 行为改为须显式 `--graph dev-flow`。
- **resume/confirm 图回查三级优先（v5）**：显式 `--graph` > run 登记树内的采纳图制品（`graph_adopted` 既存——现场构图无内置名可查）> 日志 graph id 回查内置。
- `--budget <tokens>`（v5，ADR-010 决策 3）：run 级预算，仅作为 composer 的输入事实注入（job 事实行 + `ORCH_RUN_BUDGET` env），不执法——执法在节点级（ADR-009 决策 7 立场不变）。

---

## 8. v1 落地切片（每片可独立验收）

| 片 | 内容 | 验收 |
|---|---|---|
| **M0 存储基座** | repo/ + events/：bare init、URL/本地入口、worktree 物化回收、事件 append+fold | 单测全绿：裸操作序列 round-trip、脏状态警告、fold 重放一致 |
| **M1 图与契约** | graph/loader + nodespec/registry + 静态验证；node-spec.yml schema | 单测：类型不兼容的图被拒、孤儿节点被拒、failure_routes 悬空被拒 |
| **M2 假节点流水线** | scheduler + artifacts + contract + job：`FAKE_NODE=1` 时 spawn 桩脚本（按约定写文件/提交），端到端跑通 dev-flow 线性 + 一次 verdict 回路由 | 离线端到端：artifacts ref 逐 commit 增长、inputs 物化正确、事件可重放、worktree 全回收 |
| **M3 真节点接入** | presets/ 三个模板（D-1）制作、安装、冒烟；spawn 接线真节点；R4/R3 实测落定 | 单节点真跑：req-analyst 对玩具仓库产出 spec 并登记；并发 2 足迹实测值回写 |
| **M4 v1 收口** | run/resume/status/report/gc 全命令；优雅关闭；报告文案 | 真模型端到端 dev-flow 一轮成功 + 人为注入失败各一例（超时、契约缺证据）归因正确 |

M0–M2 **零模型调用、零网络**，可全程离线开发——这是把"薄运行时"做对的主战场。

## 9. 风险清单

| # | 风险 | 缓解 |
|---|---|---|
| R1 | git 2.34 老版本缺新 merge-tree | 已定兜底：试合并 + abort；升级 git 属环境建议非依赖 |
| R2 | headless 无中途可观测性（不收敛不可见） | v1 墙钟预算 + "未交付即失败"；退出码/stderr 契约已实测（§8.4-4）；后续可 tail 会话 JSONL（多帧 zstd，分帧逐解）做进度/细归因 |
| R3 | dsh 单进程内存足迹未知 → 并发上限拍脑袋 | **M3 实测 + v3 复核**：单实例 ≈217MB；4 实例并行峰值 967MB（折算 ≈240MB/实例，§8.16-5）——默认并发 = min(8, floor(总内存×50%÷300MB), cpus−1)（ADR-008 决策 10）；`--jobs` 可调 |
| R4 | preset 目录容忍 node-spec.yml 假设未证 | **M3 已落定**：headless 不消费 preset 目录，模板+sidecar 全落 `~/.dsh-orchestra/presets`（§8.4-2），共存问题消解 |
| R5 | worktree `.env` 被节点会话读取（launch-environment 的 project-env 层） | 属项目配置既定语义；在文档中明示；编排自身变量不走 `.env` 走进程 env |
| R6 | Windows C端 | **2026-09-11 修订（§8.58）：D-C 拍板 Windows 立项**——上游阻塞解除（dsh 0.1.5-rc.x win32 沙箱链在装）+ 本机原生实测保证链成立（FAKE e2e delivered）；~~v4 定稿不做原生、WSL2 为 supported 形态~~（§8.21-3 历史记载，论据失效）；改造面 = 执法方言 + spawn 解析 + named pipe（§8.58-6 分刀），WSL2 supported 形态不变 |
| R7 | 会话日志只增不删 | 我们的 GC 不碰 `~/.dsh/sessions`；提供 report 指引（属用户数据） |
| R8 | 多 run 并发同项目 | ref 命名空间按 run 隔离 ✓；events 按 run 分文件；worktree 目录名含 run id |

---

## 11. 待定项（转入 design.md §16 开放决策）

1. ~~并发/预算默认值（待 R3 实测）~~ **M3 已定**：并发默认 2（足迹实测见 §8.4-6）；预算 v1 = 墙钟 + attempt 上限不变；
2. ~~`node-spec.yml` 是否进 preset 目录（待 R4 验证）~~ **M3 已定**：模板（含 sidecar）落 `~/.dsh-orchestra/presets`，不经 dsh preset 发现路径（§8.4-2）；
3. ~~token 级预算的实现路径（会话统计事后读 vs 实时投影）~~ **M5 已定**：实时投影——插件每 turn/end 上报 tokenUsage 投影（会话累计四桶），经节点代理协议 NDJSON 上行（§6.10、§8.6-3）；事后读会话统计仅作审计复核。预算**执行**（软着陆注入）留 M6/v4；
4. ~~桩模式（FAKE_NODE）是否保留为正式测试设施~~ **M4 已定**：保留（六资产的回归载体，§8.5-14）。

---

## 12. 与 design.md 的章节映射

| design.md | 实现模块 |
|---|---|
| §6 图模型 | graph/loader、nodespec/registry |
| §7 存储基座 | repo/project、repo/worktree、gc |
| §8 交付协议 | repo/artifacts/registry、repo/artifacts/materialize、job/compose、contract/validate |
| §10 调度与失败 | scheduler/loop、scheduler/process、events/log |
| §11 验证模型 | contract/validate（登记时）+ tester preset 设计（presets/） |
| §12 状态设计 | events/log（fold）+ repo/refs |
| §13 契约规范 | nodespec（schema）+ repo/artifacts（四元组物理化） |
| §15 里程碑 v1 | 本文 §8 切片 M0–M4 |

## 13. 发布流程（基于 tag 的 npm 发布）

发布形态（v0.0.1 起，2026-09-04 混淆化改造）：**单文件混淆 bundle 分发，分发物以 Apache-2.0 授权、源码不公开**——npm 只作安装渠道，不发可读源码（Claude Code 式发行；graphs/presets 数据资产与提示词明文随包，属接受的公开面）。构建 = esbuild 双入口：`src/cli.ts → dist/cli.js` 与 `src/fake/node.ts → dist/fake/node.js`（FAKE 桩是被 spawn 的独立脚本，不能进主 bundle），均 bundle+minify、无 sourcemap；`tsconfig.build.json` 移除，tsc 退出构建链（类型卫生仍是独立课题）。运行时依赖归零：`yaml` 内联进 bundle——其 ISC 许可文本在包的 package.json 而非源码注释，`--legal-comments=inline` 抓不到，以 `--banner:js` 的 `/*!` 法律注释显式保留；依赖纪律由「仅 yaml 一个」收敛为「零运行时依赖」，esbuild 为 devDependency（与 typescript 同类不随包发）。bundle 形态两处实测坑：① yaml 的 CJS 构建动态 `require("process")`，ESM bundle 静态改写不了、运行时抛 `Dynamic require of "process" is not supported`——banner 注入 `createRequire` 兜底；② bundle 把全部模块坍缩为 `dist/cli.js`，逐模块 `import.meta.dirname + '../..'` 相对定位全部错位——新增 `src/pkgroot.ts`（向上找 package.json 定包根），四处定位点（builtin graphs / install presets / profile node-plugin / loop FAKE_SCRIPT）统一改锚，FAKE_SCRIPT 分化 dev→`src/fake/node.ts`、dist 态→`dist/fake/node.js`。发布物白名单 `files: [dist, graphs, presets]` 不变（pack 实测 30 文件、无 src/ 无 node_modules）；`LICENSE`（Apache-2.0 全文）与 README 自动随包，`license: Apache-2.0`——**授权对象是分发物**（混淆 bundle + graphs/presets），源码仓库不公开、形态不变；日后若公开源码，协议无需变更。npm 包名 `@lihangcz/dsh-orchestra`（unscoped `dsh-orchestra` 已被无关第三方占用，2026-09-03 registry 核实；scope 必须是自有账号——本机 npm 登录身份 lihangcz，GitHub 用户名 yiwufen 的 scope 无发布权；bin 名保留 `dsh-orchestra`，与包名解耦）；scoped 包经 `publishConfig.access: public` 公开发布。前一形态（0.1.x 的 tsc 转译分发）及其动机存档于 git 历史（node_modules 硬禁类型剥离的结论仍然成立，只是发布物进一步收敛为单文件 bundle）。

**v0.1.0 首发实录（2026-09-03/04，两次 CI 抓缺 + 一次安装形态抓缺）**：① runner 无 `dsh`，四条发包 preset e2e 被静态验证如实拒绝（§6.2 第五条）——`helpers.stubDshOnPath()` 存在性桩解（pathEnvChecker 只 existsSync 不执行）；② npm 报 403 要求「granular token with bypass 2fa」——classic Automation 型 token 或 granular 绕过 2FA 二选一，secret 换 token 后 `gh run rerun` 即过（测试已绿不必重打 tag）；③ 安装形态 `dsh-orchestra` 命令挂出但运行即炸（上面 node_modules 剥离禁令），且 `loop.ts` FAKE_SCRIPT 字面量 `.ts` 在 dist 形态指向不存在文件 spawn 必 crash——仓库内 166 绿对 dist 形态完全失明，`test/dist-smoke.test.ts`（对构建产物跑 CLI e2e，无 dist 跳过）+ CI 测试步前移 `npm run build` 补此盲区；④ npm 发布日志的「bin … was invalid and removed」警告是误导性 auto-correct 提示，bin 元数据实际入库、软链正常挂出；⑤ `presets install` 对 node-plugin 的诚实降级在安装形态下如实触发（黑盒模式，不阻断），其提示文案「先 pnpm -C packages/node-plugin build」对 npm 用户无操作意义——随「发布态换 npm 包名」（profile.ts `repoNodePluginDir`）后续一并处理（2026-09-11 以「插件随包发布」方案收口，见 §13 末条，未走换包名路径）。

流程载体 `.github/workflows/npm-release.yml`：push `v*` tag → 校验 tag 与 package.json 版本一致（tag 是发布意图唯一锚点）→ `npm ci` → `pnpm install --frozen-lockfile`（插件构建依赖，2026-09-11 起）→ `npm run build` → `npm test`（FAKE 桩离线套件 + dist 形态回归，CI 零模型调用）→ `pnpm -C packages/node-plugin test`（插件套件，2026-09-11 起）→ `npm publish`（`NPM_TOKEN` secret；**2026-11-16 起版本号含 prerelease 段（`x.y.z-<channel>.n`）发 `--tag <channel>` dist-tag，latest 只归正式版**——内测/候选版不占 latest，用户 `npm install` 零影响，仅显式 `@<channel>`/精确版本号可装；GitHub Release 对 prerelease 版本标 `--prerelease`）→ `npm pack` tgz + sha256 清单建 GitHub Release（对齐 deployer preset 的发布物清单纪律，§8.21）。触发语义：Actions 取 tag 所指提交上的 workflow 文件——流程变更须先合入基线分支再打 tag。

**v0.1.x 撤回与闭源化实录（2026-09-04）**：① 撤回路径三折——`npm unpublish --force`（npm 12.0.2 与 npm@11 同样行为）打印「成功」但 registry 纹丝不动：http 日志显示真实写请求 `PUT /@lihangcz%2fdsh-orchestra/-rev/<rev>` 返回 404 被吞掉（registry 新后端不再吃该 legacy 端点，CLI 假成功，后续撤回一律以 registry 直查为准）；`npm whoami` 401 系 granular token 已知怪象（写权限正常，勿据此误判 token 失效）；最终由用户在 npm 网页端手动删除整包（0.1.0/0.1.1 两个版本号永久作废，同 name+version 组合永不可重发）。② 版本重置——整包删除后从 **0.0.1** 重新起步；npm 对整包撤回后的同名再发布有 24h 冷却（实测形态：`npm publish` PUT 直接 404 "could not be found or you do not have permission"，与冷却规则吻合），冷却窗口过后重发即可。③ 授权落地——初稿为闭源条款，用户拍板改走 **Apache-2.0**（分发物开源协议 + 源码不公开并存：协议授 bundle 与数据资产，混淆形态与私有仓库不变；单人版权人，日后放宽/调整后继版本协议均无障碍）+ 根目录打包产物 tgz 清出版本库并 ignore；本地直发走 `prepublishOnly` 兜底路径（CI tag 流程不变，后续版本恢复 tag 发布）。④ 安装形态实测：临时 prefix 装 tgz → presets install（node-plugin 黑盒降级如实触发）→ init → 默认 compose 两段式 --fake 全链 delivered；dist-smoke 对 bundle 产物继续有效（本条 e2e 抓到 ① 的 require 崩溃）。167 测试绿。

发布操作序：合并流程 → 改 package.json `version` → 合入基线 → `git tag v0.x.y && git push origin v0.x.y`。前置一次性配置（2026-09-03 已完成）：npm 账号登录（lihangcz）+ CI 发布 token 写入仓库 secret（`NPM_TOKEN`，须带绕过 2FA 权限，见实录②）。

**v0.2.0 发布实录（2026-09-08，首发 CI 红一次后 tag 重指向成功）**：① 版本选号——0.1.0/0.1.1 永久作废不可重发，自 0.0.1 起合入 102 commit（31 feat：web 界面全量、ADR-014/015 交付出口、契约卡读面等），走 minor 直跳 **0.2.0**（越过已作废的 0.1.x 线，不留空洞号）。② 首发 CI 红：ux-loop 5 用例全挂 `environment requires 'dsh' not found on PATH`——v0.1.0 实录①（CI 无 dsh）同族盲区再现：该测试载随包发行版 presets（`requires:[dsh]`）而漏加 `stubDshOnPath()` 存在性桩，本地装有真 dsh 掩盖（本地 254 绿、CI 必红）；修复 PR #34（测试文件顶部加桩，与 dist-smoke/gate/parallel/studio 同款；dsh-free PATH 复演 CI 条件 5 绿 + 全量 254 绿）。教训沉淀：**「本地绿 CI 红」在 requires 存在性校验面上的通用形态 = 新增发行版 preset 的测试文件是否带了桩，发布预检应模拟 CI 的干净 PATH 跑一遍测试**（`PATH=/usr/bin:/bin node --test <file>`）。③ tag 处置：CI 红 ≠ 版本作废（publish 步未达，registry 未消耗版本号），tag v0.2.0 重指向修复后 main（e11fde2）`--force` 重推即重触发全流程一次过——tag 是发布意图唯一锚点，重指向比作废换号干净。④ 环境实录：本机到 GitHub 的 ssh 通道（`ssh.github.com:443`）超时不可用（全局 git http 代理在位但 ssh 不经它），推送/打 tag 全程改走 HTTPS + gh credential helper（`gh auth setup-git`）——ssh 通道恢复与否待观察，期间推送一律 HTTPS。发布后 registry 直查：`latest: 0.2.0`、versions `[0.0.1, 0.2.0]`，GitHub Release 含 tgz + SHA256SUMS 清单。

**插件随包发布（2026-09-11，用户拍板 B 方案——v0.1.0 实录⑤挂账收口）**：问题 = npm 安装态 `repoNodePluginDir()` 落在包内 `packages/node-plugin`，而发布物白名单不含它——npm 用户增强模式（N2 用量 / N3 终态归因）缺席、只能黑盒。两案对比（独立发包上 registry vs 随主包发布）后用户拍板**随包**，决定性依据：① **协议版本一致性构造性保证**——插件与 supervisor 同 tag 同制品；独立发包引入兼容窗口（错配 = 静默降级黑盒）且需版本 range 策略 + 双发布对象 + 创建 npm org（scope `@dsh-orchestra` 须自有）三个新前置，撞「产品层新机制零预算」；② 独立发包的收益皆投机（插件独立跟住 `@deepseek-ai/*` 演进节奏、供纯 dsh 用户 `dsh plugin add`——该用户群今天不存在），日后真需要时把同一构建产物另发独立包是纯加法，B 不构成锁定。落地形态：① 构建链第三个 esbuild 入口 `packages/node-plugin/src/index.ts → packages/node-plugin/dist/index.js`（bundle+minify+`--legal-comments=inline`，与主 bundle 同姿态；`@deepseek-ai/dsh-llm`/`cosmokit` 的运行时值照 tsup 旧例打进 dist——symbol 单例纪律不变；tsup 仍是插件包开发工具链，发布物一律 esbuild 单一发布构建器）；② `files` 白名单 +3 精确文件：`packages/node-plugin/dist/index.js`、`packages/node-plugin/package.json`（`link:` 装配要读 name/main/dsh 元数据）、`packages/node-plugin/cordis.patch.yml`——精确到文件使 tsup 本地构建的 `index.js.map`/`index.d.ts` 残影不随包（sourcemap 即源码，闭源姿态不破）；③ CI npm-release 在 `npm ci` 后加 `pnpm/action-setup` + `pnpm install --frozen-lockfile`——根 package-lock 不含插件 devDeps（`@deepseek-ai/*` 仅在 pnpm workspace lock，实测 0 处 vs 168 处），npm 布局被 pnpm 重排后 build/test/publish 走 pnpm 布局无碍；④ `profile.ts` 的 `link:` 装配逻辑**零改动**（npm 安装态包内路径命中），仅降级提示文案改指 `npm run build`。残余事实（如实）：增强模式仍需用户机装有 pnpm（profile 装配本身走 `pnpm install --dir`，README/usage 前置表已记载，本项不解决也不恶化）；`dsh plugin add @dsh-orchestra/node-runner` 的 registry 安装路径继续不可用，留给未来真做独立发包时开。回归面：dist-smoke 新增插件随包用例（bundle 可装载 + pack 清单含三件 + 无 .map 泄漏）。流程提醒：本条含 workflow 改动——按触发语义须先合入基线分支再打下一发 tag。

**发布链复演（2026-09-11，干净 worktree @ 本次提交，模拟 CI）**：按序 `npm ci` → `pnpm install --frozen-lockfile` → `npm run build` → `npm test` → 插件套件，全绿。三处实证：① **已提交的 pnpm-lock.yaml 是过期态——CI 必红**：`ERR_PNPM_OUTDATED_LOCKFILE`「specifiers in the lockfile don't match specifiers in package.json：3 dependencies were added: @types/node, esbuild, typescript」——根依赖早已迁 devDependencies 而提交版 lock 仍记 dependencies（既有漂移，此前 CI 不跑 pnpm 故从未暴露，本次改动把它带进发布链）；修法 = 提交工作区既有的 lock 更新（含 typescript/esbuild 平台分包），frozen 安装随即通过。教训同族 v0.2.0 实录②：「本地绿 CI 红」的通用形态 = **新引入的 CI 步骤是否消费了本地从未校验过的输入**（此处 = lockfile 一致性；此前预演只覆盖 clean PATH，未覆盖包管理器一致性）。**发布预检应含 `pnpm install --frozen-lockfile` 一跑**。② pnpm 重排根 node_modules 后 esbuild 与两套测试均正常（双包管理器共存无冲突，插件 devDeps 装进 `packages/node-plugin/node_modules`）。③ 测试面收口：插件套件（7 用例）**进发布链**（`pnpm -C packages/node-plugin test`）——插件既已随包，其套件与主套件同等把关；dist-smoke 的插件用例从「load-only 断言 name」加强为**按 MinimalCtx 驱动 bundle 的激活冒烟**（hello 先行落盘、proto=1、impl 版本号正则、监听已挂），覆盖 load-only 探不到的打包面：`pluginVersion()` 走 `createRequire(import.meta.url)('../package.json')`——bundle 落 `dist/index.js` 与 `src/index.ts` 同深度故相对路径两种形态皆命中包根（此为布局承重项，故白名单必须含 `package.json` 元数据）；反向对照实证有力：移走元数据 → 该用例 fail、恢复 → pass。

## 早期事件与路由草案

### 6.5 事件 schema（v1 草案）

```jsonc
{"seq":0,"t":"...","type":"run_started","run":"r1","graph":"dev-flow@1.2.0","base":"<sha>","task":"<run 任务原文>","fake":false}
{"type":"node_ready","node":"coding","inst":"code-1","attempt":1}
{"type":"worktree_added","inst":"code-1","path":"...","branch":"run/r1/code-1"}
{"type":"spawned","inst":"code-1","pid":4321,"job_sha":"..."}
{"type":"exited","inst":"code-1","code":0,"wall_s":812}
{"type":"contract_checked","inst":"code-1","ok":true,"missing":[]}
{"type":"registered","inst":"code-1","commit":"<sha>","blobs":[{"p":"test-report.json","sha":"..."}]}
{"type":"routed","from":"testing","to":"coding","on":"verdict:fail","with":["test-report@..."]}
{"type":"attempt_failed","inst":"code-1","kind":"crash|timeout|contract","retry":true}
{"type":"interrupt_fired","edge":{"from":"testing","to":"deploy"},"on":"manual-confirm"}
{"type":"run_terminal","status":"delivered|failed|aborted","mainline":"run/r1/mainline@<sha>","why":"..."}
```

fold 规则即 design §10.2 状态机；`status` 命令 = 纯 fold 展示。v4 增补（ADR-009）：`interrupt_fired`（control，人工门禁触发，既存 = 该边 run 内已确认的一次性门禁）；`run_terminal.status` 增 `aborted`（confirm --abort 显式放弃，schema 加法兼容）。v5 增补（M18/T18.5，§8.24-5 欠账）：`run_started` 增可选 `fake`（run 以 --fake 启动；resume/confirm 缺省跟随该记录，旧日志缺省 = 身份未记录按真跑处理并提示，schema 加法兼容）。

### 6.6 失败判定矩阵（实现视角）

| 信号 | 判定 |
|---|---|
| 退出码 ≠ 0 / 进程被杀 / 超时 | `crash` / `timeout` → 按额度重试（全新 worktree） |
| 退出码 0 但收集缺失/schema 不过/证据缺 | `contract` → 失败，验证错误即证据，按 failure_routes |
| 退出码 0、产物合法 | 成功登记；若产物是 test-report 且 verdict=fail → **路由事实**，条件边回生产节点（非失败） |
| 重试耗尽 | 查 failure_routes；无路 → run 终态失败 |

"内环不收敛"在 v1 无法与 crash 区分（headless 无中途可观测性）——统一按"未交付即失败"处置，归因细分读会话日志事后分析（§2.3）。token 级预算同因后置。

### 6.8 verdict 事实与路由触发（design §10.4 落地）

- **判定载体**：节点若有 `on: fail` 的 failure_route 指入（作为 edge 的 to），其文件信道输出中必须存在可解析 JSON 且含 `verdict ∈ {green, red}` 的产物——缺失或不合法 = contract 失败（验证错误即证据）。
- **触发**：verdict=red ⇒ 沿声明的边路由发 `routed` 事件（`on: fail`，with 载荷类型），goto 节点回 ready——**这不是节点失败**，不消耗 retry 额度。
- **回环收敛**：测试图 red-first 模式（attempt 1 红、之后绿）验证一轮反馈闭环。

## 锁、停止命令与读面修正记录（原 §6.11–12）

**起因（2026-09-07 run `rmtrcmkxf9k6q` 实录）**：run 进行中一次 resume 被发起，两个 supervisor 并发追加同一事件日志——seq 重复、同一 attempt 双结局（contract 与 crash 并存）、一方判终态后另一方继续派发并终态后登记（artifacts 树两个僵尸 commit）、worktree 终态后创建无人回收。根因：单写者是架构假设而非被强制的约束，resume 只挡终态不挡活跃，孤儿收敛基于重放快照（存在"事实已发生、账未记"窗口）。

**收口实测（2026-09-10）**：锁语义 6 例（首登/幂等/活锁拒绝不抢锁/死锁接管/空坏文件接管/幂等 release）+ CLI e2e 5 例——活锁拒绝 resume 与 confirm --abort（9/7 场景回归）、死锁接管终态幂等续走、**真实时序两例**（后台 CLI run 持锁驻留期间并发 resume 被拒且信息带真实 supervisor pid → SIGKILL 崩溃锁残留 → 接管续走：孤儿收敛 + retry attempt 2 → delivered；门禁 interrupted run 植死锁 → resume 接管放行到 delivered）；既有 CLI run 测试隐式覆盖"正常路径锁获取/释放零干扰"。全量 320 绿（基线 309 + 11）。真模型与 web 交互面的用户级验证待后续真实使用（FAKE 已覆盖进程边界与时序语义）。

**收口实测（2026-09-10）**：6 例——① 活 supervisor 全生命周期闭环（后台挂起 run → stop → 优雅关闭、恰好一条 `stop_requested{signal:SIGINT}`、无 run_terminal → resume 续走 delivered）；② Ctrl+C 直发信号同路径回归（rig.fired 记录）；③ 终态幂等报告；④ 无锁非终态（门禁驻留）诚实归因；⑤ 死锁非终态"崩溃遗留"归因；⑥ web 端点非终态 202 / 终态 400。顺带修一既有盲区：信号落在"无在跑实例"派发间隙窗口原会穿过退避/门禁/结算检查落入 deadlock 判定（误报 throw），现为直接落 stop_requested 返回 interrupted。全量 326 绿（基线 320 + 6）；tsc 零新增（444 = 分支基线，验收口径 node --test）。

**读面状态收口（2026-09-11，用户实测纠偏）**：web 点击停止后 run 徽标仍显示 running——物理停止完全成功（实测：stop_requested 落盘、锁已释放、supervisor 退出），但**读面状态推导缺 supervisor 存活维度**：`summarize`/`cmdStatus` 原取 `terminal ?? run.status`，而 fold 对非终态 run 永远给 'running'（优雅关闭不落节点事件是设计内——孤儿留 resume 收敛），且 stop_requested 是最后一条事件、SSE 之后无推送。**此前"web 读面 trueOrphans 已覆盖"的论断被实测推翻**——orphans 只是附注字段，主徽标（注意力主通道）不消费它。修法（纯读，零机制）：状态推导三态化——终态 > 门禁驻留 `interrupted`（收紧，原 'running' 误导）> **锁探活**（`readRunLock` + `probePid`：无锁/死锁 = `stopped`——stop 与崩溃遗留同形，都表达"不在执行、待处置"；活锁 = `running`）；锁文件是 supervisor 存活的唯一事实源，读它不产生状态（推导仍单份在 fold + 锁事实）。前端：`stopped` 徽标中性灰无脉冲、详情 notes 给"resume 续跑或 confirm --abort 放弃"指引、动作区只留 resume（无 supervisor 可停）；纠正时机 = run 详情页既有 5s 保险轮询（supervisor 优雅关闭 ≤2.5s + 锁释放后下一轮即纠正，无需新增推送机制）。CLI `status` 列表与单 run 两处同源同修。实测补充 2 例（web 三态判定 + CLI status 列表），全量 328 绿。

**读面状态收口二轮（2026-09-11，用户实测再纠：图可视化仍呼吸 running 而按钮已 stopped）**：根因 = **状态消费面分散**——run 级徽标（summary.status）与实例级相位（insts[].phase，图可视化/注意力卡/实例表消费）是两条独立通道，一轮修复只接通了 run 级；fold 对孤儿实例（spawned 无 exited）恒推导 running 是**事件视角的正确输出**（真孤儿与在跑实例在事件流上不可区分——9/7 同源问题），呈现修正必须在呈现层。修法：**实例相位呈现对账**——web detail 组装咽喉位（server.ts insts 映射）与 CLI status 单 run 实例行同源同法：`phase==='running'` 且进程组确死（`isGroupAlive`，与 trueOrphans 同一探测）→ 呈现 `orphan`；无 pid 旧日志按存活不误标；**只改呈现载荷，server 内部判定（awaitingGate 等）继续用 fold 原始 state**。前端：图聚合优先级 failed > running > orphan > ready > succeeded，`gn-idle` = 中性灰虚线边框无呼吸（与 run 级 stopped 同视觉语言）；实例徽标 orphan 落 phaseClass 中性。崩溃遗留（supervisor 死但节点组活）：组活保持 running——run 级 stopped + 节点 running 是准确的信息分层（"没人管了但机器还在转"）。**教训沉淀（读面状态架构的立项依据）**：状态维度新增必须盘点全部消费面——本轮共五处（run 徽标/图相位/注意力卡/实例表/done 统计），一轮只修一处导致状态分裂；读侧组装器（reconcile 层）+ 相位词表数据化的统一架构作为独立开放决策待用户立项（§6.12 之外另立）。

## 预算档位沿革（原设计 §13.1）

| 成本档位 | `budget: {wall_clock_s > 0 必填, max_attempts?, max_tokens?}`；v1 中图 retry 声明是重试权威，max_attempts 仅解析不决策。`max_tokens`（v1.5 起，可选正整数；**计量口径（ADR-017，2026-09-08 修订）**：未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1——缓存读全额计入曾使长上下文会话的有效预算远小于标称值）：仅增强模式执行——软线（默认 80%）经节点代理协议 `inject` 收尾指令（轮次边界生效，幂等一次），硬限 `cancel` 优雅中止 + 宽限后 kill 兜底；黑盒模式无实时读数，墙钟兜底（协议缺席即降级，公理 3）。**v4 定稿（ADR-009 决策 7）**：墙钟档位 = 现值正式化（req/arch 900s、tester 1200s、coder 1800s、conflict-resolver 1800s）；max_tokens 档位落值 req/arch 600k、coder 1.2M（单轨）、tester 800k、conflict-resolver 1M（v3 实测单实例 300–500k 加余量）；composer 1M（ADR-017，原 800k 系旧口径校准）；ux 系 60M 为旧口径下止损值（§8.45-7），口径修订后待实测重校准；run 级预算只汇总展示不执法（node_usage fold → status/report）；同 kind 连续失败重试退避（30s 起指数封顶 5min，contract 不退避）；**v6 增补（2026-09-08，ADR-016）**：run 发起可用 `--node-budget <节点>=<tokens>` 按 run 覆盖节点 max_tokens（覆盖值同样按 ADR-017 折算口径执法；仅显式 --graph，记入 run_started，resume 回放；墙钟同可覆盖——2026-09-09 修订三：`--node-time <节点>=<秒>`，max_attempts 仍不覆盖）；**增补（2026-11-11，用户拍板：交付主链档位重校准）**：implementer/coder/tester/verifier 四 preset 放宽至墙钟 3600s / max_tokens 60M——起因 = code-loop 真跑 `rmwafw58ntkic`（常规体量编码任务）31 分钟未竟撞 1800 墙钟判超时，token 456k 远未触顶（真约束是墙钟非 token），与 ux-dev 2026-09-09 放宽先例同型；预算是上限不是目标，调大不增正常消耗，只减少对「慢而未竟」任务的误杀；其余 preset 档位不动（详见 ADR-009 修订） | 已定（v4 定稿；口径 ADR-017 修订；主链档位 2026-11-11 重校准） |
