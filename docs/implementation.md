# Lura 实现指南

改模块先查 §5，再读对应机制。设计约束见[设计正文](./design.md)和[架构决策](./decisions.md)，进度与未决冲突见[路线图](./roadmap.md)。已收口阶段的实测底账由 Git 历史保存，现行约束只在本文件维护。

## 1. 运行边界

一个 supervisor 调度一份冻结图。每次尝试在独立 worktree 内运行节点子进程（`dsh`、`codex` 或 `agy`，支持按节点混编与运行中热切换，[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041)），文件和 Git 提交承担交付。登记时核验契约、记录来源。事件日志经 fold 推导调度态，读面再结合进程存活信息呈现。进程中断后从同一份日志恢复。节点插件仅经协议提供增强能力，黑盒执行保留完整回退语义。

## 2. 节点运行时集成

### 2.1 dsh 运行时

dsh 运行前按 ADR-025 核验宿主、dsh-base、agent、llm、session-projection、token-meter、user-approval 和各组件实际解析的 Zod 4.6.6 及以上 4.x 正式版。增强路径使用 `orchestra-node`，黑盒路径使用 `headless`。插件缺席或指定 `--no-plugin` 时仍按退出事实、文件和分支收集。stdout 只供诊断。版本检查、配置和凭据规则见 [ADR-025](./decisions.md#adr-025)，节点协议见 §6.10。

### 2.2 模板、配置与换档

- preset 注册表分层（[ADR-036](./decisions.md#adr-036)）：随包 `presets/` 为底层、`<home>/presets/`（或 `--presets <dir>`）为覆盖层，`loadRegistry` 合成两层并携带每个 id 的来源目录；同 id 的用户副本按安装清单判身份——清单完整或与随包整树相同 = 托管（随包接管，解析时不读旧副本），否则 = 定制（用户目录优先，默认路径不改写不删除）。运行时从来源目录读 `node-spec.yml` / `preset.yml`，dsh 通过 `--patch` 消费 `node.patch.yml`，所有位点经注册表取来源目录，不拼 `<home>/presets/<id>`。`presets install` 不复制随包模板：默认只做环境装配（profile、旧 settings 迁移、provider 同步），不改用户目录；`--reset-official` 才把官方 id 副本对齐随包——仅整树完全一致的托管副本删除，其余备份到不覆盖旧件的新 `.retired/<id>[-n]`；`--presets <src>` 把 src 装进用户目录、清单标 `source: custom`、同 id 旧副本先唯一备份、不动其他 id。定制副本的清单与漂移警告见 [ADR-023](./decisions.md#adr-023)。
- 模型目录读取 `<DSH_HOME>/profiles/orchestra-node/cordis.patch.yml`。安装或 `doctor --fix` 同步其他 profile 的 provider，web 同名配置优先，保留目标独有项，默认模型只补缺。运行前检查只读。llm-deepseek 无 patch `models` 覆盖时，默认型号、显示名与 `inputModalities` 从已安装 dsh 的 `@deepseek-ai/dsh-llm-deepseek` 公开配置导出读取，与 dsh 同源；加载失败才回退纯文本缺省目录，不推断视觉能力。不要恢复旧的 settings 整文档透传。
- 显式选图支持逐节点覆盖。型号优先级为本次覆盖、节点默认、全局默认。按声明核对图像能力。覆盖随启动事件记录，续跑复用。两条执行路径的环境 patch 都带模型、凭据插件启用行与已配置的 provider。参见 [ADR-016 修订四、五](./decisions.md#adr-016)以及 [ADR-025 决策 7 和凭据补记](./decisions.md#adr-025)。

### 2.3 会话与审计

dsh 管理会话存档，Web 只读回放。运行时独立维护事件、制品树与分支，回收不清理 dsh 会话。会话档格式随 dsh 演进，读取侧对档缺失、格式版本不识别一律诚实降级（设计 §18）。Codex 与 Antigravity 运行时的节点会话分别由各自宿主存档（§2.4、§2.5），不进这条读路径。

### 2.4 Codex 运行时（[ADR-032](./decisions.md#adr-032)）

- **适配器**：`src/nodespec/runtime.ts` 定义 `RuntimeId = 'dsh' | 'codex' | 'agy'` 与适配器接口（探测、模型目录、思考深度词表、argv 映射）。`run_started.runtime` 记 run 级默认底座，节点级运行时覆盖与运行中热切换由 [ADR-041](./decisions.md#adr-041) 规定（见 §6.9.2）。
- **增强**：`packages/codex-node-runner` 以 `codex app-server --stdio` 为宿主，实现与 dsh 插件同形的节点代理协议（hello/usage/turn/tool 上行，inject→`turn/steer`、cancel→`turn/interrupt` 下行）。桥接随主包分发（构建产物 `dist/codex-node-runner/`），缺席或 `--no-plugin` 即黑盒。
- **黑盒**：`codex exec -C <worktree> [--add-dir <repoDir>] -s <policy> [-m <model>] [-c model_reasoning_effort=<effort>] [-c developer_instructions=<persona>] --skip-git-repo-check <jobText>`。Windows 用 `danger-full-access`（与 ADR-031 修订一同理），POSIX 用 `workspace-write` 加 `--add-dir` 并开 `sandbox_workspace_write.network_access`。
- **模型目录**：`model/list` 经同一 app-server 握手读取（零模型调用），provider 固定 `codex`，复合 id `codex/<model>`；不可读 = 空目录诚实降级。覆盖链末端的全局缺省档（`isDefault`）在节点 spawn 时由适配器显式钉住——桥接 `thread/start.model`、黑盒 `-m`，与发起期能力校验同一事实源，不交宿主自读配置（[ADR-032 修订三](./decisions.md#adr-032)）；适配器完整声明 `ORCH_CODEX_*`，未设项置空、不继承父环境。人格（node.patch.yml 的 system-prompt.persona）作为 `developerInstructions` 注入，黑盒经 `developer_instructions` 配置注入。
- **会话落盘与读面**：节点会话由 Codex 落盘——桥接 `thread/start` 不传 `ephemeral`、黑盒 `codex exec` 不带 `--ephemeral`，rollout 自首轮 turn 起增量写进 Codex 会话目录（`$CODEX_HOME/sessions`），查看走 `codex resume` / Codex 桌面端（按实例 worktree 目录或任务原文定位）；Lura 读面不解析 Codex 会话档（节点会话页 reason `unsupported-runtime` 指路 Codex 侧），run 事件与协议行仍是主读面；Lura GC 不触碰 Codex 会话目录（[ADR-032 修订四](./decisions.md#adr-032)）。图工坊仍只跑 dsh。

### 2.5 Antigravity 运行时（[ADR-040](./decisions.md#adr-040)）

- **适配器与探测**：`src/nodespec/agymodels.ts` 提供 `agyInstalled` / `agyVersionInfo`（`agy --version`）/ `agyLoggedIn`（`agy login --status`）与 `readAgyModelCatalog`；`src/nodespec/runtime.ts` 注册 `agyRuntime`。provider 固定 `agy`，复合 id `agy/<model>`；思考深度基线 `['low', 'medium', 'high', 'xhigh', 'max']` 并上目录声明。
- **增强**：`packages/agy-node-runner` 以 `agy acp --process-per-session --disable-telemetry` 为宿主，实现同一节点代理协议（hello/usage/turn/tool 上行，inject→运行中 `session/prompt` steering、cancel→`session/cancel` 下行，自动受理 `session/request_permission` 放行）。桥接随主包分发（构建产物 `dist/agy-node-runner/`），缺席或 `--no-plugin` 即黑盒（含原生图片附件时拒绝静默回退到无图黑盒）。
- **黑盒**：`agy -p <promptText> --disable-slash-commands [--add-dir <repoDir>] [--sandbox --settings <inlineJson> | --dangerously-skip-permissions] [--model <model>] [--effort <effort>]`。Windows 沿用 ADR-031 修订一传 `--dangerously-skip-permissions`；POSIX 传 `--sandbox` + `--add-dir <repoDir>` + 单次会话 `--settings` 内联 JSON（不改写用户 `~/.gemini/antigravity-cli/settings.json`）。
- **模型目录与人格**：随包 `model-list` helper 优先经 `agy acp`（`initialize` → `session/new`，零模型调用）以 `models.availableModels` 为主源、缺席或为空时回退 `configOptions[id=model]`，并读取 `configOptions[id=thought_level]` 与 `promptCapabilities.image`；失败或为空时回落解析 `agy models` 输出；均不可读 = 空目录诚实降级。覆盖链末端由适配器显式钉住 `isDefault`；适配器完整拥有 `ORCH_AGY_*`（未设项置空，不继承父环境）。preset 人格（`readPresetPersona`）以 `<system_persona>` 前置段注入首轮 prompt，不向 worktree 写入 `.agents/`。
- **会话落盘与读面**：节点会话由 Antigravity CLI 自行持久化（`~/.gemini/antigravity-cli/brain/<conversationId>/`），查看走 `agy conversations list` / `agy --conversation <id>`；Lura 读面不解析其会话档（reason `unsupported-runtime` 并指路 `agy` 侧），Lura GC 不触碰其目录。

## 3. 技术选型

Node ≥24 直接运行可擦除 TypeScript，相对导入带 `.ts`。系统 Git 经 execFile 调用，禁用 shell。发布包运行时零外部依赖，YAML 解析器在构建时内联。编排数据默认在 `~/.dsh-orchestra/`，与 dsh 的 `DSH_HOME` 分开。完整目录约定见设计 §7.2。

## 4. 进程模型

- 每次尝试由 supervisor 派发，工作目录是本次物化的 worktree。job 是单个 argv 元素。按 [ADR-031 修订一](./decisions.md#win-permissions)，Windows 的真实图节点统一通过子进程环境请求 `danger-full-access`。其他平台仍仅对含 Git 输出的节点传 `--add-dir <repoDir>`，范围包括共享引用、对象、实例元数据、钩子及配置，实际授权取决于 dsh 后端。黑盒与增强路径一致。
- 进程控制集中在 `scheduler/process.ts`。POSIX 使用进程组和信号，Windows 的进程树终止、可执行文件解析和命名管道见 §6.14–15。墙钟与用量由 supervisor 判断，插件只上报事实、执行控制请求。
- 同一个 run 的写者先取锁再读日志。正常停止保留可恢复状态，显式放弃才进入 aborted。恢复重放事件并核对孤儿进程，重试重新物化 worktree。界面只消费读侧推导结果。详见 §6.11–13。
- 默认并发见 §9 R3，可用 `--jobs` 覆盖。历史内存测量只适用于当时的机器与模型。

<a id="modules"></a>

## 5. 模块导航

下列路径相对仓库根。每行列出修改时首先要检查的契约。

| 改动 | 入口 | 约束 |
|---|---|---|
| 图加载、解析、静态验证 | [src/graph](../src/graph/) | 设计 §6，图先验证再冻结。实例、反馈与收敛见 §6.9 和 ADR-007、008；图修订语义哈希见 §6.5.1 与 [ADR-037](./decisions.md#adr-037) |
| preset 注册表（分层解析）、安装、型号与配置检查 | [src/nodespec](../src/nodespec/) | §2、§6.1、[ADR-036](./decisions.md#adr-036) 和设计 §13，覆盖不得改变图语言 |
| 节点输入、契约与登记 | [job](../src/job/)、[contract](../src/contract/)、[artifacts](../src/repo/artifacts/) | §6.2–4，登记即信任边界 |
| 用户任务输入快照 | [src/repo/task-input.ts](../src/repo/task-input.ts)、[src/task-input](../src/task-input/) | 设计 §8.4.1、ADR-039。Git 对象、manifest 校验、run input ref 单一入口；`contract.ts` 是浏览器、服务端与运行时共用的纯契约 |
| Web 发起上传与输入读面 | [multipart.ts](../src/web/multipart.ts)、[run-input.ts](../src/web/run-input.ts)、[input-vision.ts](../src/web/input-vision.ts)、[ui/launchUpload.ts](../src/web/ui/launchUpload.ts) | §6.2.1、ADR-039。有界 multipart、附件计划与复用校验、视觉预检；浏览器与服务端共用同一表单构造 |
| 仓库、工作树、集成、回收 | [src/repo](../src/repo/)、[gc.ts](../src/gc.ts) | 设计 §7–9，交付出口见 §7；run 图版本存档（`graphs.ts`）见 §6.5.1 |
| 调度、控制和恢复 | [src/scheduler](../src/scheduler/)、[src/events](../src/events/) | §6.5–12、§6.14–15，只有事件可持久化运行事实；失败续跑与图修订入口见 §6.9.1；运行中节点参数修订（mailbox、派发边界生效）见 §6.9.2 |
| 节点参数修订（有效参数叠加、校验、mailbox 消费） | [src/scheduler/params.ts](../src/scheduler/params.ts) | [ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)、§6.9.2。只有持锁者调用 drain；含 `nodeRuntimes` 合并后一致性与目标底座可用性校验；参数不进节点哈希、不持久化 |
| 节点预算策略（兜底常量、显式覆盖解析） | [src/budget-policy.ts](../src/budget-policy.ts) | 设计 §13.1、[ADR-035](./decisions.md#adr-035)。supervisor 与 web 读面共用的唯一事实源，零依赖 |
| 节点增强 | [packages/node-plugin](../packages/node-plugin/)、[packages/codex-node-runner](../packages/codex-node-runner/)、[packages/agy-node-runner](../packages/agy-node-runner/) | §6.10、§10.1、[节点协议](./node-protocol.md)、设计 §10.9。双方零 import |
| 运行时适配器 | [src/nodespec/runtime.ts](../src/nodespec/runtime.ts) | §2.4–§2.5、[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041)。探测/模型目录/argv 映射与 `effectiveNodeRuntime` / `involvedRuntimes`，不进调度与契约 |
| 状态、报告与 Web | [report](../src/report/)、[web](../src/web/)、[studio](../src/studio/) | §6.13、[ADR-019](./decisions.md#adr-019)、[ADR-020 决策 4（探活修订）](./decisions.md#adr-020)、[ADR-041](./decisions.md#adr-041)及设计 §18，写动作复用 CLI |
| 第三方委托 | [plugins](../plugins/)、[packages/delegate](../packages/delegate/) | §10.2，保留防递归三道闸 |
| 测试与独立评估 | [桩](../src/fake/)、[test](../test/)、[eval](../eval/) | §6.7、[ADR-028](./decisions.md#adr-028)。评估器经 CLI 调用产品，套件禁止调用模型 |

## 6. 关键机制落地细节

### 6.1 Node Spec sidecar（`node-spec.yml`，放在 preset 目录内）

```yaml
id: coder
version: 1.0.0
consumes: [spec, arch]
produces: [patch]
outputs:                      # 收集约定（工作区内路径）；键集 ⊇ produces
  patch: { channel: git }     # git 信道 = 本实例分支的提交
  test-report: { channel: file, path: .dsh-outputs/test-report.json }
completion: "全量测试绿且全部工作已提交到实例分支"
evidence:                     # 证据伴随（design §8.3）：键∈produces，目标∈outputs
  patch: { requires: test-report }
environment: {}               # requires: [可执行名] → 图加载时 PATH 检查
budget: { max_attempts: 2 }   # 可选；wall_clock_s / max_tokens 已退役不执法（ADR-035），max_attempts 仅解析，图 retry 是重试权威
```

安装后各取所需：运行时读 `node-spec.yml` 做静态验证与收集，dsh 经 `--patch` 消费 `node.patch.yml`（persona + 工具裁剪；headless 无 roster，见 §2.2）。**completion 原文进 job 文本——真实模板必须把产出路径与 JSON 形态写进 completion**（这是模型得知输出约定的唯一来源，见 §6.2）。

### 6.2 job 文本组装

```
你是图 <图id> 的 <节点> 节点（preset <id>@<ver>）。
任务：<run 任务原文>。
输入（按需读取，不要请求更多）：
- <类型>: inputs/<生产实例>/<basename>（来自 <生产实例> 的登记）
- <git 信道类型>: 本目录即检出（代码起点来自 <生产实例>）
- 工作区：分支 <run/id/inst>，基线 <base>
完成标准：<node-spec.completion 原文>
```

指针纪律的模板化；不内联任何制品内容。文件输入指针 = `inputs/<生产实例>/<basename>`，与制品树地址同构（design §8.3）——生产实例由派发时就绪态解析（该生产节点最新成功登记的实例，§6.9）。

**规划节点的输入面（[ADR-010](./decisions.md#adr-010) 决策 3、9）**：产 graph 制品的节点在输入清单之后另带三段事实行——「可用 Node Spec」每行 `preset@version：description（consumes […]，produces […]）`（description 取 preset.yml，缺席省略；节点预算档位已退役，不再进清单，ADR-035）；「可用图」每行 `id（来源）：description——文件路径`；机器事实一行（并发槽、总内存、run 级预算）。构图会话首轮复用同一组渲染函数（studio 与 run 侧单源）。

**重试反馈（[ADR-010](./decisions.md#adr-010) 决策 12）**：重试派发的 job 文本在输入清单之后带一行「上一次尝试（第 N 次）未通过：<种类>：<详情>」。来源是 fold 从 `attempt_failed.detail` 推导出的同节点（fanout 节点同轨）上一次尝试——仅当它是失败且带详情时才有反馈行，中间夹成功（如 verdict 红重臂）即无反馈行；resume 重放得到同一文本。worktree 仍全新物化。

**分层规则**：运行时只陈述事实（身份/输入指针/工作区），交付契约（产出落位、是否提交、纯度）**单源**于 node-spec 的 completion——通用尾句「完成后所有产出落在约定位置并提交」曾对 file 信道节点构成不可能指令，已删除；新 preset 的 completion 自洽陈述交付方式即可（规则停在原理层，不按信道形态枚举条款——枚举随新形态漂移，原理不漂移）。

### 6.2.1 用户输入快照与附件（ADR-039）

`src/task-input/contract.ts` 是纯契约（常量、校验、文件名清洗、图片签名识别，浏览器与服务端共用），`src/task-input/node.ts` 是已物化快照的运行时读取入口，`src/repo/task-input.ts` 是唯一写入口。Web multipart 在 `src/web/multipart.ts` 做有界流式解析，附件计划、复用来源与快照创建在 `src/web/run-input.ts`，发起期图片能力预检在 `src/web/input-vision.ts`；CLI 文件路径与 Web 临时文件都转换为同一附件输入，对象写入不使用共享 index，不经过 shell。manifest v1 是 Web、CLI、job 与运行时插件的共同契约，字段校验与上限在该模块单源。

有 input 的 run 在每次 worktree 建立后、节点 spawn 前，把 commit 物化到 `.lura-input/`。job 增加“用户附件”指针段；节点是否具备视觉能力由有效模型目录派生，文本模型节点收到明确能力警示。dsh 插件通过 `NODE_AGENT_INPUT_DIR` 找到快照，在 `agent/pre-step` 瀑布（dsh 会等待它）里为每个 agent 的首个步骤注入一次：图片经 attachment store `saveImages` 成原生内容块，普通文件以路径清单进入同一条消息；读取、校验或入库任一环节抛错即瀑布拒绝，turn 以 error 结束、退出码非零。不用 `agent/created`，dsh 不等待其异步监听。Codex 桥接首轮直接构造 `localImage`，黑盒加 `--image`。Antigravity 桥接首轮构造 ACP `image` content block（单图 ≤ 20 MiB、合计 ≤ 30 MiB，超限即尝试失败），黑盒 `agy -p` 不支持原生送图，含图片附件时发起期拦截且桥接握手失败不静默回退。

Web 草稿的文件字节在 IndexedDB，元数据仍走 launchDraft。上传使用 XHR 以取得真实进度。浏览器表单只由 `src/web/ui/launchUpload.ts` 构造：`request` 是 `application/json` 的 Blob，文件部分统一叫 `files`；`launchUsesMultipart` 规定带附件清单（含零字节的纯复用）一律 multipart，服务端 `request` 部分只按 Content-Type 与 JSON 本体判定，不看 filename（浏览器对 Blob 部分总会补 `filename="blob"`）。Web 发起的每个 run 都建快照并以 `--run <id> --input <sha>` 启动 CLI；CLI 直接发起只在 `--task-file` 或 `--attach` 时建快照。run 读面从 input commit 读取 manifest 和内容，路径与响应类型受服务端约束，不接受任意 Git 对象或绝对路径。拖放落点（发起卡与整页）在 `dragenter` 与 `dragover` 都取消默认——只在 dragover 取消时 Chromium 不派发 drop（真实浏览器复验发现）；拖自网页的图片由 Chromium 以 GUID 命名且无扩展名，加入计划把 GUID 词干还原为 image 并按媒体类型补扩展名（`withImageExtension`）。

### 6.3 制品登记（无工作区的 git plumbing 序列）

```sh
blob=$(git hash-object -w <file>)                       # 入对象库
git read-tree  <run/r1/artifacts>                       # 上一版树（首登用空树）
git update-index --add --cacheinfo 100644,$blob,coding-1/test-report.json
tree=$(git write-tree)
commit=$(git commit-tree $tree -p $prev -m "r1/coding#1: +test-report")
git update-ref refs/run/r1/artifacts $commit            # append-only，单写者
```

`.meta/<inst>.json`（溯源：run/node/attempt/preset@版本/输入引用集 type:实例）同序列入树。**树地址 = `<inst>/<basename>`（design §8.3）：登记 API 强制条目落在登记实例的命名空间下，跨实例同径覆写在构造上不可表达**——每次 attempt 即新实例且只登记一次，run 内不存在任何覆写路径。物化到消费者：`git show run/r1/artifacts:req-1/spec.md > <worktree>/inputs/req-1/spec.md`。

### 6.4 代码信道收集

节点在自己 worktree 的分支上提交（完成标准含"已提交"）。收集时：`rev-parse run/r1/code-1` 得 commit sha（= 版本身份）；`git diff --stat <base> <branch>` 非空即产出存在；下游出芽 = `worktree add ... <branch>`；fan-in 合并在消费者检出里 `merge --no-commit` 试探，冲突即条件边路由（git 2.34 无 merge-tree，用此兜底）。

### 6.5 事件与回放

事件词表见 [events/types.ts](../src/events/types.ts)，追加和回放分别见 [log.ts](../src/events/log.ts)、[fold.ts](../src/events/fold.ts)。调度状态只从事件推导，展示状态见 §6.13。启动事件记录本次任务、基线、图、桩身份与覆盖项。恢复时跟随已记录的身份，旧日志缺身份时按真跑处理并提示。人工门禁确认沿用 `interrupt_fired`，显式放弃记 `run_terminal` 的 aborted 状态。失败详情随 `attempt_failed.detail` 落日志（重试反馈的求值源），超长按码点截断到 4000。

图修订使用 control 事件 `graph_revised`（[ADR-037](./decisions.md#adr-037)），事件闭集由此扩为 20 类；节点参数修订的 `node_params_revised`（[ADR-038](./decisions.md#adr-038)，§6.9.2）再扩为 21 类；节点级多运行时混编与热切换（[ADR-041](./decisions.md#adr-041)）只对 `run_started`（`node_runtimes`）、`node_params_revised`（`node_runtimes`）与 `spawned`（`model`）做加法可选字段扩展，事件闭集保持 21 类。该事件记录单调修订号、父修订、当前图身份、`graphs` ref 内相对路径、来源、节点执行语义哈希与前一版哈希，failed run 同时续命时带 `reopen: true`。`graph_adopted` 只代表初始执行图 r1，`state.adopted` 保持 composer 决策锚点不被修订覆盖。fold 在消费事件时给 `node_ready` 与 `run_reopened` 实例赋当前修订号，并保留与事件序号对齐的路由、门禁修订侧表；不改变既有 `routes`、`gates`、`nodeFacts` 对象的形状，不持久化修订状态。修订相关性的纯查询收口在 `src/scheduler/revision.ts`：实例相关 = 定义兼容（任意相位，`revisionRelevant`）；路由相关 = 触发端在路由发生修订与当前修订的哈希一致（`relevantRoutes`，goto 定义变化不抹掉已触发义务）；门禁相关 = 两端哈希一致（`relevantGates`）。就绪扫描把兼容节点的旧修订 ready 以新实例名重新就绪，节点最近就绪取全部相关实例，复用成功不跳过新鲜度与路由消费判定；终态判定逐节点取唯一归宿。旧日志没有 `graph_revised` 时全部按 r1 单版本语义重放。instance verdict 也随 `contract_checked` 落到实例，调度不再直接采用可能来自旧定义的全局 verdict。`graph_revised {reopen:true}` 清终态并把 run 置回 running，后续 `run_reopened` 清除待补齐语义，崩溃窗口见 §6.9.1。

### 6.5.1 图修订哈希与存档

- `src/graph/revision.ts` 用 Node 内置摘要计算稳定哈希。递归键排序后对冻结图计算节点执行语义哈希与整图计划哈希；入边集合与 `from` 成员集合按规范顺序比较，纯顺序调整不构成执行语义变化。节点哈希包含节点名、解析后 preset id/version、NodeSpec、数据入边与 when、fanout、retry、涉及该节点的 failure routes 与 interrupts，并纳入全部直接数据上游的节点哈希以传播输入语义变化。图名、版本号和 `description` 不进入哈希。计划哈希覆盖全部节点哈希与图执行结构，用于同语义提交零事件判定。
- `src/repo/graphs.ts` 管理 run 级 `refs/run/<id>/graphs`。文件路径固定为 `r<rev>/graph.yml`，每次写入经 `hash-object`、临时 index、`write-tree`、`commit-tree`、`update-ref` 形成以上一版为 parent 的追加提交。同路径同内容幂等，已接受版本的不同内容拒绝覆盖。新修订存档先于 `graph_revised` 落盘；若崩溃留下未被事件接受的版本，下次修订在确认 fold 仍停在父修订后回收该孤儿存档，再接受当前候选，已接受版本不回退。读取接口支持指定修订、最新修订与不存在时的诚实降级，读出的 YAML 仍经同一 `loadGraph` 静态验证。
- CLI `loadGraphArg` 同时保留原始 YAML 文本与来源。不含 composer 的显式起始图在 `run_started` 时归档 r1；含 composer 的起始图属于规划段，在 `graph_adopted` 时用登记树中的采纳图原文归档执行图 r1，避免规划图与执行图争用同一路径。首次修订先确保旧 r1 已尽力归档，再归档新修订。旧日志的显式路径图若无存档，读面不伪造。

### 6.6 失败与重试

退出异常、超时和预算耗尽按 §6.10 归因。进程正常退出后仍须核验输出、证据及代码提交，缺失按契约失败处理。重试按图声明使用全新 worktree。额度耗尽后走已声明的失败路由，无法继续则终态失败。有效验证报告中的 red 与节点执行失败分开处理，见 §6.8 和设计 §10.4–5。

契约核验对声明 `optional: true` 的 file 输出不判缺失；证据伴随只在该证据所属的制品在场时要求。规划节点（产 graph 制品）的采纳是重放推导动作：图制品过同一静态验证，决策记录过形式检查（[ADR-010](./decisions.md#adr-010) 决策 10）；读到拒绝记录（form: rejected 且 reason 非空）= run 以 failed 终态结束，why 带 reason，不重试、不派发执行节点。任一不满足 = 该次尝试契约失败，打回重写（重写文本带上次失败原因）。

### 6.7 FAKE_NODE 桩协议（M2）

`FAKE_NODE=1` 时 scheduler 经同一条 spawn 路径启动桩脚本（真节点只换可执行体）。桩不读图、不做决策，只按环境变量 `FAKE_NODE_PLAN`（JSON）行动：

| 字段 | 内容 |
|---|---|
| `preset` / `node` / `attempt` | 身份与第几次尝试 |
| `outputs` | 该 node-spec 的输出约定（写什么、写在哪） |
| `mode` | `ok` \| `crash`（非零退出）\| `crash-first`（attempt 1 崩、之后正常）\| `timeout`（睡过墙钟）\| `contract-missing`（少写一个文件输出）\| `red-first`（verdict 类产物 attempt 1 红、之后绿） |

桩行为：按 outputs 约定写文件（verdict 类输出写 `{verdict, summary}` JSON）+ git 信道输出在 cwd 提交一个变更（execFile git）。测试经 runGraph 的 `behaviors` 参数按节点注入 mode。

### 6.8 验证报告与路由

图声明 verdict 路由时，按图与契约定位文件信道的 JSON 报告，读取顶层 `verdict`（green 或 red）。所需报告缺失或不合法属于契约失败。有效 red 可通过路由携带证据返回生产者，回环次数由图约束，不消耗节点失败重试额度。详见 [ADR-007](./decisions.md#adr-007)。

**边界**　图未声明 verdict 路由时不解析 verdict，red 是制品事实，run 照常 delivered；报告按 `verdictCarrierOf` 上浮（[ADR-026](./decisions.md#adr-026) 决策 2、[ADR-027](./decisions.md#adr-027) 决策 7）。

### 6.9 就绪判定（seq 比较规则，fold 推导）

节点 N 可派发 ⇔ 对**每条**入边 e（fan-in 的 from 集合）：

- **完备性**：e 的全体生产者都已有成功登记（`min(lastRegSeq) > 0`）；
- **新鲜度**：e 中至少一个生产者的最近 `registered` seq > N 的最近 `node_ready` seq（`max(lastRegSeq) > lastReadySeq`，默认 0）。

- `routed{to}` 事件把 to 的最近尝试标记清零——goto 节点输入未变也重新 eligible；
- 下游自动重跑：反馈环中**只需重跑的生产者**重新登记即满足新鲜度，静态生产者（如 requirement）不重新登记不算欠账——单生产者 seq 全量比较会把回环卡死，此规则是实测修正；
- 文件信道消费指针解析：`(类型, 生产节点) → 最新成功登记实例`，树路径 = `<该实例>/<basename>`——与 git 信道出芽（latestSucceededBranch）同取"最新 attempt 胜出"，verdict 回路由后消费者自然取到重跑生产者的新实例制品；
- 根节点（无入边）：`lastReadySeq === 0` 才派发（首轮或 routed 重置后恰好一次）；
- 修订感知：节点兼容当前定义当且仅当其实例所属修订中该节点哈希等于当前节点哈希。兼容旧修订的有效成功实例直接算当前节点已交付并可提供文件或 git 输入；旧修订的 ready/running 实例永不算当前在途，也不得被派发。定义变化或任一直接上游哈希变化的节点不兼容旧成功，按当前修订重新就绪。
- 新鲜度在当前修订内比较节点最近 ready/registered 序号，同时允许兼容旧修订成功生产者的登记序号触发新修订或变化节点首次就绪。旧修订的 route、gate 与 conflict 事实不参与当前重臂判断，路由与自动重试预算计数仍跨全部修订累计。fanout 不可复用时重新解析 N，实例名避开该 run 全部历史实例名。
- 当前图已移除的节点不进入就绪扫描、终态收束或 mainline 必需生产分支。当前图续命目标也按当前图节点集合与兼容实例过滤。
- 每轮循环从磁盘全量重放 fold（日志小、确定性；崩溃恢复零额外机制）。

### 6.9.1 失败 run 续跑（[ADR-034](./decisions.md#adr-034)）

- `src/scheduler/reopen.ts` 是续命目标选择的唯一咽喉（纯函数，只读 fold 态）：每（节点, 轨）取最新实例，最新实例为 failed 的轨各追加一次尝试（fanout 多轨同失败全部重臂）；无失败轨时回退最后一条 `routed` 的 goto 节点，只接受已派发过的非 fanout 单轨；都没有返回空数组。
- 写侧 `resumeRun` 在 `resume --retry` 且进入时已 failed 时：先按普通 resume 收敛孤儿与未收集 attempt（续命路径收敛失败不止步，避免重开后遗留 running 相位落死锁判定），再对每个目标追加一条 `run_reopened` control 事件——原子清终态并生成 ready 实例，随后交 `runGraph` 按既有就绪/派发/路由语义续跑。`delivered`/`aborted` 保持幂等零事件；非终态 run 带 `--retry` 等价普通 resume。
- fold 给 `run_reopened` 创建的实例标 `reopened`（推导字段，非持久）：该首个尝试不继承自动重试退避（`retryBackoffMs` 前置短路），人已经等过、点击即派发；之后的自动重试仍按图退避。
- 读面共用同一目标选择：`reconcile` 的 `RunView.reopenable`（failed ∧ 有可续目标）供 Web 按钮与 `status` 列表标记；`report`/`status` 在失败终态后给出 `lura resume … --retry` 命令。
- 配合图修订时，`resume --graph <name|path>` 是唯一入口（[ADR-037](./decisions.md#adr-037)）。候选图静态验证通过后，先用旧图收敛孤儿与未收集 attempt 并确认无在途实例，再归档并落 `graph_revised`。进入时已 failed 且带 `--retry` 时，修订事件带 `reopen: true`，随后按新图调用 `reopenTargets` 并为每个目标落 `run_reopened`。failed 带新图但无 `--retry` 明确拒绝，delivered 与 aborted 拒绝修订，非终态 interrupted 可修订后继续；收敛过程使 run 转为 failed 时同样拒绝本次修订（零修订事件，带 `--retry` 重新提交）。run 仍在规划段（`adopted === null` 且当前图含构图节点）或候选图含构图节点时拒绝修订。`confirm --abort` 不解析执行图：`abortRun` 只需 run、日志、repo 与在途表，旧图不可回读也可放弃。
- `graph_revised {reopen:true}` 已落盘而 `run_reopened` 未落的崩溃窗口必须可确定性补齐：再次 resume 时以最后一条 `graph_revised`（须带 `reopen` 且其后无 `run_terminal`）自己的节点哈希为准，逐轨补仍停在旧修订的失败轨，没有失败轨时补路由回退目标；已在重开修订上就绪的目标不重复追加。新图移除原失败节点时无目标，修订事件清除旧终态后直接按新图继续；若原失败节点保留未变，即使同时新增其他节点，续命目标也不能丢失。

### 6.9.2 运行中节点参数修订（[ADR-038](./decisions.md#adr-038)）

- `src/scheduler/params.ts` 是参数修订的唯一咽喉（纯函数 + 文件传输，零新依赖）：`NodeParamSet` 五张有效覆盖表（`nodeRuntimes` / `nodeModels` / `nodeEfforts` / `nodeBudgets` / `nodeTimes`）与 `NodeParamDelta`（修订增量，值可为 `null` = 清除该项覆盖）、`mergeNodeParams` 叠加（`null` 删键）、`validateNodeParamDelta`（节点 ∈ 当前图（清除项同样校验）、跨维度规则见 §6.9.3；`null` 跳过值域）、mailbox 读写与 `drainParamRequests`。有效参数不落盘：fold 从 `run_started` 初始覆盖按 `node_params_revised` 时序叠加到 `state.nodeParams`，`paramRevisions` 记修订历史；`spawned` 时把该节点当次的覆盖快照记到 `inst.params`（推导字段，读面「这次尝试用的什么」）。
- **写侧只有持锁者**：`drainParamRequests` 由 `runGraph` 在每轮派发循环顶部调用（已交付、已放弃与规划段在此处拒绝并写结果），CLI `revise` 在无 supervisor 时取锁后调用同一函数。请求文件 `<project>/mailbox/<run>/<request_id>.req.json`，结果 `<request_id>.result.json`；请求写入走临时文件 + rename，消费按文件名排序。按 `request_id` 检出已落事件即视为已接受——补写结果、删除请求、不重复落事件；结果文件保留（客户端可能尚未读取），体积可忽略。
- **派发读有效参数**：`dispatch` 从 `state.nodeParams` 取运行时、模型、深度、预算与时限，不再读 `runGraph` 入口的闭包；`resolveNodeBudget(node, state.nodeParams)` 同源。`runGraph` 入口的 `nodeModels` 等只用于新 run 的启动校验与 `run_started`。
- **等待带短轮询**：`RunGraphOptions.paramPollMs`（缺省 1000 ms，测试可调小）——在途实例的退出等待与信号等待都 `race` 一个 sleep，超时回到循环顶部重新 fold、消费 mailbox、再扫描；无在途实例时的退避与门禁路径不受影响（那些窗口里没有可派发的工作）。
- **`resume --node-*`**：`resumeCore` 按 §6.9.3 解析五类旗标，`resumeRun` 在收敛之后、图修订与 `runGraph` 之前校验并追加 `node_params_revised`（effective 图 = 修订图 ?? 当前图）。`delivered` / `aborted` 拒绝；`failed` 不带 `--retry` 时照旧返回终态，但参数已落事件，CLI 提示用 `resume --retry` 续跑。`confirm` 不解析 `--node-*`。
- **CLI `revise`**：`readRunLock` 探活——活着就写 mailbox 请求并按 `--wait`（缺省 10 s）等结果文件，超时打印「仍在等待生效」并退出 0；无 supervisor 则取锁（死锁接管语义沿用；取锁失败且锁活则回到 mailbox）后调用 `drainParamRequests`。输出 `节点参数已修订（事件 #N）：<增量>` / `revise：<原因>`（与 usage 报错对照同文），退出码 0 = 已生效或仍待生效、1 = 被拒绝。五类 `--node-*` 经 `parseWithClear`：`node=` 留空 = 清除，其余值交发起期同一解析器校验值域。Web `POST /runs/:id/revise` 与之同形：supervisor 活着返回 `202 { mode: 'mailbox', requestId }`（`GET /runs/:id/revise/:requestId` 回读，未消费为 `{ pending: true }`），否则 spawn `revise`（清除拼成 `node=`）返回 `202 { mode: 'cli', pid }`；值校验复用 `parseNodeOverrides(…, allowClear)`（`null` = 清除），节点名按当前图校验（图不可回读时交 CLI 权威拒绝）。
- **读面**：`reconcile` RunView 增 `nodeParams` / `paramRevisions`，`InstView.params`；Web detail 原样透出，run 页点执行图节点 → 抽屉顶部「参数」卡（`paramCardFor`；紧凑设置行——28px 行高、左标签右控件，控件悬停 / 聚焦才显形，有覆盖的转信息色，默认值写在占位符；token 上限与时限用 `ui/paramControls.ts` 的「人话单位」控件——档位下拉 + 自定义、数字 + 单位——发起面板节点配置卡同一控件，窄容器下配置格转 2×2）用 `nodeParams` 预填：卡跨 5 s 刷新复用，换节点 / 图版本变化 / 应用成功 / 进入不可修订态才重建（输入不被冲掉；选「默认」= 当前有覆盖时提交 `null`），「应用」只在有改动时可点；图上 `.gmodel` 型号行与 `.gparam` 覆盖行（`runNodeModelTags` / `runNodeParamTags`）读有效参数；修订历史折叠区列出 `paramRevisions`，实例卡显示 `inst.params`。已交付 / 已放弃 / 规划段 / 图不可回读时参数卡只剩原因行；提交后 mailbox 按 `requestId` 轮询（500 ms，15 s），CLI 模式按 pid 轮询，结果写在卡内。`status` / `report` 列表形态不变。
- **回归**：`test/node-params-revision.test.ts` 钉住——运行中修订作用于重试与后续节点、在途实例参数不变、已成功节点不重跑、非法值 / 终态 / 规划段拒绝不写参数事件、`request_id` 崩溃幂等、`resume --node-*` 与 failed 续命、fold / reconcile 读面、清除（`null`）同批按序叠加回到默认与 CLI `node=`；`test/web.test.ts` 钉住 `POST /revise` 的 400 矩阵、无 supervisor 的 CLI 路径（含 `null` 清除）、活锁的 mailbox 路径（pending → 消费 → 结果）与 delivered 拒绝；桩 `FakePlan.params` 把当次参数写进产物供断言。

### 6.9.3 节点级多运行时混编与热切换（[ADR-041](./decisions.md#adr-041)）

- **单点推导与事件扩展**：`src/nodespec/runtime.ts` 导出两个纯函数——`effectiveNodeRuntime(runDefault, nodeParams, node) = nodeParams?.nodeRuntimes?.[node] ?? runDefault ?? 'dsh'` 与 `involvedRuntimes(graph, runDefault, nodeParams)`（图内节点有效运行时的去重有序集；无显式图时为 `[runDefault]`）。`src/events/types.ts` 仅作加法扩展：`RunStartedEvent.node_runtimes?: Record<string, RuntimeId>`、`NodeParamsRevisedEvent.node_runtimes?: Record<string, RuntimeId | null>`、`SpawnedEvent.model?: string`（事件闭集保持 21 类）。`src/events/fold.ts`：`NodeParamSet` / `NodeParamDelta` / `InstParams` 增 `nodeRuntimes` / `runtime`，`mergeNodeParams` 与 `instParamsOf` 同律处理 `null` 清除；`spawned` 时给 `InstState` 冻结推导 `runtime = effectiveNodeRuntime(state.run?.runtime ?? 'dsh', state.nodeParams, inst.node)` 与 `model = ev.model ?? inst.params?.model`（`ready` 尚无 `inst.runtime`）。
- **合并后一致性校验、mailbox 与热切换闸门（`src/scheduler/params.ts`）**：
  - `hasAnyParam`、`paramDeltaOf`、`eventFieldsOf`、`eventDeltaOf`、`describeParamDelta` 与 **`readParamRequest`**（`.req.json` 形态校验，漏加会导致 mailbox 静默丢弃 `nodeRuntimes`）全部同步支持 `nodeRuntimes`。
  - `validateNodeParamDelta` 接收当前有效参数 `currentNodeParams`（即 `state.nodeParams`）及可选上下文 `{ fake?: boolean; noPlugin?: boolean; hasNativeImages?: boolean; dshHome?: string }`：
    1. 先计算 `next = mergeNodeParams(currentNodeParams, delta)`，对 `delta` 触及的每个节点 `N` 校验节点存在性（含清除项），非空值才检查预算/时限正整数及 `nodeRuntimes[N] ∈ RUNTIME_IDS`；
    2. 逐节点按 `R = effectiveNodeRuntime(runDefault, next, N)` 校验。以增量是否含该节点的键为准（含 `null`）：有运行时键或型号键才查合并后仍显式指定的型号（`<provider>/<型号>` 且在 `R` 目录中），有运行时键或深度键才查保留的深度（在 `R` 的 `efforts()` 中）。单改深度只取深度词表，不复核旧型号，单改型号不重查旧深度，单改预算/时限不读取目录或深度词表。任一冲突整批拒绝，指明节点、目标底座与同步调整或清除写法（`--node-model N=` / `--node-effort N=`），不隐式删键；
    3. 凡 `delta` 改动了 `nodeRuntimes[N]` 或 `nodeModels[N]`（含 `null` 清除）的节点，按 `R` 目录与 `getRuntime(R).baseModel()` 对 `model_requires: [vision]` 执行 `checkVisionRequirement`（含清除后回退到节点声明或底座默认，分级同发起）；
    4. 非 `fake` run 经 `delta.nodeRuntimes` 设置或清除覆盖后，检查目标底座 `R` 已安装（`dsh` 须通过 ADR-025 宿主检查）；若 `hasNativeImages` 为真，还须满足 `runtimeSupportsBlackboxImages(R) || (!noPlugin && getRuntime(R).probe().enhanced)`，否则按下述拒收边界处理。
  - `drainParamRequests` 的两处调用方同步透传上下文：`src/scheduler/loop.ts` 传入 `opts.fake != null`、`opts.noPlugin === true` 及由 `inputSnapshot` 判定的 `hasNativeImages`；离线 `src/cli.ts` `cmdRevise` 以 `fake = state.run.fake === true`、`noPlugin = false` 调用，且仅当 `!fake && state.run.input !== undefined && delta.nodeRuntimes` 非空时惰性读 `readTaskInput` 判定 `hasNativeImages`。
- **派发与桩**：`src/scheduler/loop.ts` 在 `dispatch` 中逐节点解析 `nodeRuntime = effectiveNodeRuntime(runtime, state.nodeParams, node.name)`、`adapter = getRuntime(nodeRuntime)`、`enhanced = !opts.noPlugin && adapter.probe().enhanced` 与 `userInput.vision`（按 `nodeRuntime` 目录判断）；真节点 `spawned` 附带解析后的 `model`（覆盖 ?? `spec.model` ?? `adapter.baseModel()`，目录无缺省则省略）；`src/fake/plan.ts` 的 `FakePlan` 增 `runtime?: RuntimeId` 与 `params.runtime?: RuntimeId`，`src/fake/node.ts` 将 `runtime` 写入产物文本供离线断言。
- **CLI 与 `resumeRun` 的解析与检查顺序（`src/cli.ts`、`src/scheduler/resume.ts`）**：
  - `run` / `resume` / `revise` 增 `--node-runtime <node>=<dsh|codex|agy>[,...]`（`resume` / `revise` 支持 `node=` 清除；`run` 无显式 `--graph` 拒收；`confirm` 拒收）。
  - `parseNodeModels` / `parseNodeEfforts` 由单 `runtime: RuntimeId` 改为接收 `runtimeOf: (node: string) => RuntimeId`（按底座缓存目录）；`parseNodeParams(args, runRuntime, currentNodeParams)` 先经 `parseWithClear` 解析 `--node-runtime`，再按 `mergeNodeParams(currentNodeParams, { nodeRuntimes })` 计算每个节点的有效运行时并解析 `--node-model` / `--node-effort`。
  - **发起**：`run` 按显式图节点校验覆盖并取 `involvedRuntimes`，自动规划只查首跳。`checkRealAssets` 的底座探测与图模板检查分开，增强模式提示也按涉及底座输出，未涉及的底座即使作为替代建议也不探测。原生图片以创建或读取的快照 manifest 为准，按决策 5 逐底座检查（含 `--no-plugin`），失败在 `run_started` 前退出并清理本次输入引用。
  - **续跑**：`resumeCore`（含经此续跑的 `confirm`）不再提前按全图检查底座。由持锁的 `resumeRun` 在补齐 pending reopen、按旧图收敛并重新 fold 后，按拟生效图（同语义沿用当前图）及 `mergeNodeParams(state.nodeParams, nodeParams)` 检查可再次派发节点的底座与原生送图能力。与 `applyParams` 的增量校验均须先于本次参数、图修订和续命事件。仅返回终态时无派发预检，failed 不带 `--retry` 提交参数仍走增量校验，显式切换仍查目标。
  - **范围**：沿用 `revisionRelevant`、`relevantRoutes`、`reopenTargets` 与 §6.9 就绪规则，按轨考虑当前 ready、兼容旧 ready 在新修订重新就绪、自动重试、失败续命（含合法 goto 回退）、新增或定义改变的工作和后续依赖。成功轨只有确定不会再就绪才排除，保留新鲜上游、未消费或仍可触发的条件路由和 fanout 重臂；已移除节点排除。只推导检查范围，不预写就绪、不另存集合。每次 `dispatch` 在消费 mailbox 后、真节点 spawn 前按最新有效底座复查安装、版本和实际图片送达条件，覆盖采纳新图、后续路由与环境变化；不满足则阻止派发并点名节点与底座，不静默降级。
  - **拒收边界**：参数或关联预检拒收时，本次请求不写 `node_params_revised`、`graph_revised` 或新的续命 `run_reopened`。无待恢复工作时拒收不追加事件。已有 `graph_revised{reopen:true}` 缺失的 `run_reopened` 按原修订补齐，孤儿与未收集 attempt 的收敛事实照常落盘，不回滚、不重复。派发时环境变化不撤销已接受的修订。
- **Web 预检、HTTP 契约与 `server.ts` 边界（`src/web/launch-check.ts`、`src/web/input-vision.ts`、`src/web/server.ts`、`src/web/ui/api.ts`）**：
  - **查询文法**：`GET /api/launch-check` 增可选 `nodeRuntimes=<node>=<runtime>[,...]` 与 `nodeModels=<node>=<provider>/<model>[,...]`（与 CLI 逗号分隔文法一致；按查询参数编码；未知底座、非法覆盖、无显式图却带覆盖或引用图外节点均返回 HTTP 400）。
  - **表单**：`ui/graphConfig.ts` 将节点底座、型号的更改与清除（含联动重置）通知 `ui/launchForm.ts`。换图、换默认底座、图片状态变化及手动复查同走 `ui/launchCheck.ts` 的 `launchNotice.inspect`。每次从与 POST 同源的 `graphCfg.overrides()` 取当前有效 `nodeRuntimes`、`nodeModels`，连同图、默认底座及图片标记传给 `api.launchCheck`。变更立即使旧检查失效，沿用 `generation` 隔离迟到的成功与失败，目录回填也须核对当前图、节点和选择。明确的 400 校验错误须展示并阻断，不能当作预检服务暂不可达。等待期间禁提交，旧响应不得清除新阻断或恢复旧警告。
  - **加法返回与请求类型（`src/web/ui/api.ts` 与服务端同源）**：
    - `LaunchCheck`：保留顶层 `block`（首个阻断）与 `warnings`（去重并集），`runtime` 保留默认值，`LaunchBlock` 补充能点名节点和底座的视觉要求阻断（不依赖 `images=1`），增 `runtimes: RuntimeId[]` 与 `runtimeChecks?: Partial<Record<RuntimeId, { block?: LaunchBlock; warnings: LaunchWarning[]; nodes: string[] }>>`；
    - `InputVisionCheck`：按节点有效运行时与有效模型计算 `withoutVisionNames` / `unknownNames`，任一底座无法原生送图即 `imageDelivery: blocked`，用以下字段列出送达受阻的底座及其节点：`blockedRuntimes?: RuntimeId[]` 与 `blockedNodes?: string[]`；
    - `PostRunBody` 增 `nodeRuntimes?: Record<string, RuntimeId>`；`ReviseBody` 增 `nodeRuntimes?: Record<string, RuntimeId | null>`；
    - `RunSummary` 增 `runtimes?: RuntimeId[]`；`RunDetail.run` 增 `nodeRuntimes?: Record<string, RuntimeId>`；`RunDetail.insts[*]` 增 `runtime?: RuntimeId` 与 `model?: string`；`RunDetail.tokens` 增 `byRuntime?: { runtime: RuntimeId; total: string; totalTokens: number; covered: number; of: number }[]` 与 `byModel?: { runtime: RuntimeId; model: string | null; total: string; totalTokens: number; covered: number; of: number }[]`。
  - **共享判定**：GET 与 POST、CLI 按同一图及合并参数逐节点取有效底座，型号按覆盖、`spec.model`、底座缺省顺序解析。`checkLaunch` 与 `checkInputVision` 不得回用单一默认目录。无论有无附件，声明需要 vision 且有效型号明确无 image 时阻断，能力未知只提示（显式覆盖仍须合法）；普通节点无视觉仅提示。有原生图片时任一涉及底座无法送达即阻断，与型号能力分别归因。模板、登录与版本提示沿用 ADR-030，修复指引按实际底座给出。
  - **提交**：JSON 与 multipart 首段共用 `prepareLaunch`，先解析覆盖，按上述规则校验节点、型号、深度、视觉要求与环境。可判定的阻断返回 400，不建快照。`finishLaunch` 接收同一份已解析参数及节点到底座的映射，`snapshotFromPlan` 后按实际 manifest（含复用附件）逐底座复核送图，不能只看 `launch.runtime` 或相信浏览器标记。失败返回 400、删除本次 `inputRef`；两阶段拒收均清理暂存、不 spawn CLI。通过才把同一默认值和覆盖经 `--runtime`、`--node-*` 传给 CLI 独立复核。fake 免真实环境与送图探测，保留参数和声明能力校验。
  - **`server.ts` 三项硬约束**：① `POST /runs/:id/revise` 调 `parseNodeOverrides` 时必须传入 `state.nodeParams` 并做合并后一致性校验（否则对已切底座的节点单改模型会按 `run.runtime` 误报 400）；② 无 supervisor 走 `spawnCli(['revise', ...])` 时，每个 `--node-*` 旗标（含 `--node-runtime`）必须将多节点逗号拼接为单个参数值（与 `POST /runs` 同形；CLI `args.flags` 是 `Map`，重复同名旗标会覆盖前值）；③ `dsh` 目录读取须继续透传 `opts.dshHome` 保持 `test/web.test.ts` 隔离。
- **读面、分底座用量分账与 Web 三级联动**：
  - `src/report/reconcile.ts`：`RunView.runtime` 类型收正为 `RuntimeId`，增 `runtimes: RuntimeId[]`（按 ADR-041 决策 7。读侧向纯函数传入当前图节点名，取当前修订归档或对应节点哈希的键，旧图按既有回读路径解析。历史按派发顺序去重，再按图序补齐应计的有效底座，禁止遍历覆盖表猜节点）；`InstView` 增 `runtime?: RuntimeId` 与 `model?: string`；
  - `src/report/` 共享纯函数计算用量分账（ADR-017 四桶原样和，只计有 `node_usage` 的实例并报覆盖率）：输出总计、按 `runtime` 分账与按 `(runtime, model)` 分账（未记录归「默认模型 / 未记录」），供 CLI `report`、`status --run` 与 Web run 详情共用；
  - `src/web/server.ts` 节点会话端点按 `instState.runtime ?? state.run?.runtime ?? 'dsh'` 分流（混编 run 的 dsh 节点可回放，codex/agy 各自诚实降级）；`src/web/ui/view-run.ts` 失败认证提示按失败实例的 `inst.runtime` 分流展示 `dsh web` / `codex login` / `agy login`，不再对非 dsh 节点硬编码 `DSH_HOME`；
  - `ui/graphConfig.ts` 与 `ui/view-run.ts` 均按 `RuntimeId` 维护 `Map<RuntimeId, ModelEnv>` 按需缓存（`runNodeModelTags` 与 `paramCardFor` 按各节点有效运行时解析默认型号与深度词表）：实现运行时 → 模型 → 思考深度三级联动，切单节点运行时不清空他节点覆盖，不兼容旧模型/深度在表单中重置为「默认」，发起时省略，修订时以显式 `null` 原子随发；切换 run 默认底座时保留已显式指定运行时的节点；run 列表与执行图节点卡仅在有效运行时去重数 ≥ 2 时呈现混编标注（如 `AGY · Codex · dsh`），单底座保持简洁。

### 6.10 节点代理协议落地（v1.5 / M5）

契约见 [node-protocol.md](./node-protocol.md)；本节是 supervisor 侧消费实现。

- **激活**：dispatch 时 spawn env 注入 `NODE_AGENT_EVENTS_FILE=<worktree>/.node-agent/events.jsonl`（fake 桩与真 dsh 同一条注入路径）；`.node-agent/` 由 addWorktree 幂等写入 repo.git `info/exclude`（bare 层一份对全体 worktree 生效）。
- **唯一翻译点** `src/scheduler/nodeevents.ts`：`NodeEventTail`（字节 offset 增量轮询，尾部半行不消费）+ 尾部折叠 `TailFacts` + `refineFailureKind` 映射 + `fmtTokens` 展示。协议消息 → 内部事件的映射收敛于此，内部 schema 演进不牵动协议。
- **事件增补**（observe 类）：`node_hello {inst, proto, impl}`、`node_usage {inst, turn, tokens}`（tokens 数字字典原样透传）；`exited` 增可选 `detail {impl?, reason?}`（旧日志无此字段，fold 容忍）。fold 推导态增 `enhancedBy`/`usage`/`exitReason`（推导自事件，非存储）。
- **失败 kind 扩展**：`attempt_failed.kind` 与图 `retry.on` 字面量增 **`budget-exhausted`**（design §10.5"内环不收敛"种类，v1 曾坍缩进 crash）；映射：`code≠0 且尾部 reason=max-tokens → budget-exhausted`，`timedOut → timeout`（观察权威，插件声明不覆盖），其余 crash。既有图 on 不含新 kind ⇒ 行为零变化。
- **时序事实**：hello 到达即增强（无窗口）；usage 经 500ms 轮询实时落事件；进程退出时 `tail.flush()` 终读补落（短命节点可能在首个轮询周期前退出，M5 实测修正）后折叠归因；resume 孤儿收敛同样读残留尾部。
- **双模式切换**：`orchestra-node` 专有 profile（bundles = dsh-base + dsh-headless + node-runner，`presets install` 顺带 pnpm link 装配，失败仅警告）；spawn 探测该 profile 即切换，`--no-plugin` 强制黑盒。
- **安装资产**：`src/nodespec/profile.ts`——DSH_HOME 解析（$DSH_HOME > ~/.dsh）、profile 目录/探测/装配。
- **预算执行（M6 增补；预算来源按 [ADR-035](./decisions.md#adr-035)）**：`src/budget-policy.ts` 是唯一事实源——`resolveNodeBudget(node, { nodeTimes, nodeBudgets })` 把时间与 token 两项各自解析为 `{ wallClockS, softTargetS?, maxTokens, timeSource, tokenSource }`，显式覆盖即执法值，未覆盖走异常兜底（墙钟 86,400 秒、token 1 亿），preset 的 `budget.wall_clock_s` / `max_tokens` 不执法。`src/scheduler/budget.ts` BudgetGuard 恒建（黑盒无读数不动作）：软线 80% 经协议 `inject` 收尾（幂等一次）、硬限 `cancel`；guard 驱动挂在 tail 回调与 handleExit flush 终读（审计兜底）；supervisor 主动 cancel 的退出归因 budget-exhausted。时序语义：注入只在轮次边界生效，打不断当前轮，单轮超支只能靠 cancel 或墙钟止损；硬限 cancel 发出后节点仍合格交付时判 delivered；cancel 追不上已完成轮是常态。实测底账在 Git 历史。（2026-09-11 增补：`node_injected` 增可选 `delivered` 字段记录协议下行投递事实，见 §6.14。）
- **墙钟软目标（2026-12-20 增补，[ADR-009](./decisions.md#adr-009) 决策 10；ADR-035 起只对显式 `--node-time` 生效，兜底时限不定时收尾）**：`src/budget-policy.ts` `softTargetOf(H)` 纯函数（S = H − min(max(900, 0.25·H), 0.5·H)），只在墙钟来自显式覆盖时给出 `softTargetS`；`launchNode` opts 增 `softTargetS` 与 `onSoftTarget`，到 S 调用一次（进程已退即不触发，S ≥ H 不设）；`loop.ts` 派发处做注入决策：已 cancel 跳过、`BudgetGuard.didInject` 为真跳过（token 软线已注入），否则 `markInjected()` 后经 `sendCommand` 投递含剩余秒数的收尾指令，落 `node_injected { level:'soft', scope:'wall-clock', used:S, max:H, delivered }`。到 H 的终止序列零改动；`node_injected.scope` 为加法字段，缺省 = token 软线。回归：`resolveNodeBudget` / `softTargetOf` 单元 + FAKE obey/defy/覆盖/黑盒 + 兜底执法与「preset 声明不执法」用例。

### 6.11 run 级单写者锁（2026-09-10）

**机制（design §10.6 增补）**：`src/scheduler/runlock.ts`——

- **获取**：写者入口在触碰事件日志前 `openSync(locks/<run>.lock, 'wx')`（O_EXCL，互斥点）；成功后写入 `{pid, acquiredAt}` 并 fsync。
- **探活**：已存在则解析 pid，`process.kill(pid, 0)`（POSIX signal 0 存在性检查，Node 三平台实现）：ESRCH → 判死接管（unlink 后重建，有界重试，unlink 前复核内容）；成功/EPERM/其他 → 判活拒绝（错误信息带 pid、acquiredAt、锁路径与人工逃生口）。**错误方向安全**：探活只会把死判活（pid 复用 → 拒绝 + 手工删锁逃生），永不会把活判死（抢锁双写）。
- **空/坏文件**：复读一次（写方处于 create 与 write 之间的毫秒窗口）仍坏 → 视为写一半崩溃 → 接管。
- **同进程幂等**：进程内 Map 记账，重复 acquire 放行——resumeRun→runGraph、cmdConfirm→abortRun 库层链路不自我死锁（防自锁是承重结构）。
- **释放**：CLI 命令边界 finally best-effort unlink；正确性不依赖释放（崩溃残留死锁由下次探活接管）。
- **接线**：三个 CLI 写者函数——cmdRun（生成 runId 后、runGraph 前）、resumeCore（resume 与 confirm 续跑共用，读日志前）、cmdConfirm --abort 分支（abortRun 前）。全新 run 的锁路径必不冲突（随机 run id），逃生口只被 resume/confirm 触达。
- **锁不是状态**：不进事件词表、不参与 fold、web 零改动（拒绝 = CLI 非零退出 + stderr，spawn 面如实呈现）。

**已知边界（接受）**：同毫秒双 resume 抢同一死锁的接管竞态（unlink 前复核 + 有界重试，单用户本机无人手触发路径）；升级窗口（老版本代码起的 run 无锁文件）；pid 复用造成的假拒绝（保守方向，拒绝信息给足判断依据）。进程操作统一收口在 `scheduler/process.ts`，Windows 差异见 §6.15。

### 6.12 stop 命令：Ctrl+C 语义的命令化（2026-09-10）

**起因**：web 发起的 run 是 server spawn 的后台 CLI 进程，用户无终端可 Ctrl+C——运行中任务此前无合法中断入口；旧 resume 对 running run 的"中断效果"是双写事故的副作用（孤儿误杀 + 双 supervisor），已被 run 锁堵死。用户使用史即立项依据（ADR-011 决策 3 增补：停止 = 生命周期动作，不触"执行中干预"红线）。

**机制**：`stop` 是**生命周期信号转发，非写者**——不取写者锁、不落节点事件、不动图与参数：

- 读锁（`readRunLock` 只读辅助）→ probePid：活 supervisor → `kill(pid, SIGINT)`（与 Ctrl+C 完全同语义）→ 轮询等待退出（250ms 间隔、30s 上限、**等待期内不重复发信号**——防双信号触发 supervisor 的 `process.exit(130)` 强杀路径）→ 报告后续动作（resume 续跑 / confirm --abort 放弃）。超时诚实报告（不升级 SIGKILL——强杀 supervisor 留孤儿且无遗言），给出 pid 供手工处置。
- 无锁 / 死锁：fold 判状态——终态幂等报告；非终态（interrupted / 崩溃遗留）→ "无 supervisor 在执行" + 下一步提示；退出码 0（无事可做是正常态）。
- **`stop_requested` control 事件**：优雅关闭路径（`opts.signal.aborted` 分支，SIGINT/SIGTERM 同路径，stop 与 Ctrl+C 同受益）由 supervisor 自己落一条 `{type:'stop_requested', signal?}`——"为什么停"从时间戳猜测变为日志事实；纯记录，fold 不推导状态（向前兼容 default 忽略既有日志不受影响）。
- web：`POST /runs/:id/stop`（与 confirm/resume 同型 spawnCli，终态预检 400）；run 视图非门禁非终态动作区 = [停止] + [resume]。

**中间态对账（干净性论证）**：stop 不发明新状态种类——被杀 attempt 留孤儿（resume 收敛：杀组 + crash + 重试）；收集/登记中途被停无半登记（CAS 构造：要么登记完成要么没发生，悬空对象归 git gc）；worktree 驻留非终态（resume 重物化前先清残留；不 resume 的由 gc 保守保留——"run 未终态……待 resume 收敛"，磁盘驻留非逻辑脏态）；死锁探活接管；Web 读侧由 §6.13 的 reconcile 统一判断孤儿（被杀组确死 → 真孤儿 + resume 指引）。

**已知窗口（接受，记录）**：① 双信号强杀——stop 连点/跨进程重复触发 supervisor 第二信号 `process.exit(130)`，跳过优雅关闭；后果可收敛（孤儿进程 resume 补杀、死锁探活接管），与终端连按两次 Ctrl+C 的 Unix 惯例一致；防护 = stop 等待期内不重发 + web 按钮 fire() 防抖。② stop 后不 resume 的 worktree/分支驻留——gc 现规则保守保留非终态 run 的有引用目录，属归因材料，与门禁 interrupted 同哲学。

### 6.13 读面 reconcile 层：状态呈现统一推导（2026-09-11，ADR-019）

**模块三件**：

- **`src/report/vocabulary.ts`**（零依赖叶模块，浏览器 bundle 可引）：run 级闭集词 `RUN_WORDS`（delivered/failed/aborted/interrupted/running/stopped/stopped-unknown）+ 实例级闭集词 `INST_WORDS`（ready/running/orphan/succeeded/failed/cancelled 占位）+ 节点聚合优先级数组与 `aggregatePhase()`（failed > running > orphan > ready > succeeded，沿用二轮序）。前端图聚合/状态点/徽标与 api/cli 载荷闭集断言共用——词表是唯一状态词汇来源。
- **`src/report/reconcile.ts`**：`reconcile(fold 态, LivenessSnapshot) → RunView` 纯函数（无时钟/无 IO，实例相位对账内化：fold running ∧ 组确死 → orphan，吸收原 `trueOrphans`；`web/orphans.ts` 撤销）；`runView({eventsFile, root, live})` 一次性编排，**采样顺序契约内化**——supervisor 探活 → 日志读取 → 组探活（pid 集来自日志故第三；其对账目标是非吸收态，误向只产生自纠瞬态），合并时持久事实优先（终态/吸收态覆盖探活）。[ADR-020 决策 4](./decisions.md#adr-020) 已替代 [ADR-019](./decisions.md#adr-019) 的外部起始时刻对账。`judgeSupervisor` 在无锁或 PID 不存在时返回 dead，其他情况返回 alive。锁中的 `startMs` 仅供审计，接受 PID 复用导致暂时误报 running 的风险。生产探针 `localLiveness` 依赖仅 scheduler/process + scheduler/runlock（零 web 依赖，无 report→web 倒置）。
- **消费面接线**：web `summarize`/detail insts、CLI status 列表与单 run——全部从 RunView 取状态与相位；`stopped-unknown` 与 stopped 同视觉（词自述）；view-run 动作区/notes 对 stopped-unknown 同 stopped 给 resume 指引。**机制侧不接入**：scheduler/resume/gc/verdicts 与 server 内部判定继续直接 fold。**cmdStop 豁免**：动作命令即时反馈非呈现面，内联探活+终态优先复读本就是顺序契约正确实践，保留。

**边界纪律（ADR-019 决策 4/5）**：①机制侧禁消费 reconcile（CQRS 读模型不回流写侧）——import 断言钉；②前端不复制推导，只渲染 RunView；③api/cli JSON 载荷 status/phase ∈ 词表闭集——载荷边界断言（不扫源码：词表词在 reconcile 自身与测试合法出现）；④reconcile 纯读零写。**误判方向闭环**：读侧假 stopped（实活）→ 用户 resume → 写侧 runlock O_EXCL + 探活保守拒绝——读侧假态无写路径放大。

**组探活三态增补（2026-09-11，刀 A）**：`Liveness.groupsAlive`/`LivenessSnapshot.groups` 升三态（`'alive'|'dead'|'unknown'`），orphan 判定收紧为 `=== 'dead'`——「证不出死不标 orphan」（与 judgeSupervisor「证不出活不显示 running」同哲学）；unknown 实例相位保持 fold 原始 running（fold 相位是事件事实非探活断言，无新词位）。设计事实见 §6.14。

**一致性边界（[ADR-019](./decisions.md#adr-019)）**：保证——同一载荷内一致（一次推导渲染所有面）；终态吸收、死组不复活；探活证不出活就不显示 running。不保证——stop 呈现 0–5s 滞后（锁释放后靠轮询纠正）；resume 落在探活与读日志之间的瞬态过时（下轮自纠，误动作由写侧锁保守拒绝兜底）；相邻采样之间的跨请求差异；探活证据不可读时按 unknown / stopped-unknown 呈现。存活事实原则上在事件日志之外（supervisor 写不了自己的死亡事件，心跳与第二写者都被否决），读面永远是「持久日志 fold + 易逝事实」的 join，join 只放在这一处。

### 6.14 执法坦白化：能力探测与降级如实上报（2026-09-11，fix/honest-degrade）

**定位**：多平台适配的第一刀（诚实化，[ADR-020](./decisions.md#adr-020) 前置）。原则 = **零行为变更的诚实化**——不加任何新执法动作（taskkill / 直杀等是下一刀的降级矩阵条目），只把"静默空转的执法"变成"可见的降级事实"。上游做法 = fail-closed + 诚实分级。

- **组寻址能力探测**（process.ts；§6.16"能力探测采事实"形态，零 `process.platform` 分支）：`groupAddressingSupported()` 模块级缓存一次性探测——spawn 牺牲品 detached 子进程，正 pid 探活成功后试负 pid signal 0；**判别式 = 正 pid 活 ∧ 负 pid ESRCH → 能力缺席**（区分牺牲品竞态退出，杜绝 POSIX 假阴性）。Linux/macOS 恒 true、Windows 恒 false（实测）。`setGroupAddressingOverride(v?)` 测试缝（dsh `internals.platform` 注入先例——Linux CI 离线覆盖能力缺席分支）。
- **probeGroup 三态**：`GroupVerdict = 'alive' | 'dead' | 'unknown'`，能力缺席 → unknown（不猜）；非法 pid 保守 alive（原语义）。消费面涟漪：`Liveness.groupsAlive` 三态 + reconcile orphan 判定（见 §6.13 增补）。
- **ensureGroupDead 返回 `'dead' | 'incapable'`**：能力缺席立即返 incapable（不发无效信号、不空等）；resume 孤儿收敛收 incapable 时**记账照旧收敛**（exited code -1 + attempt_failed——run 不悬置），exited detail 注记「组杀不可用，进程可能仍在」并落 enforcement_gap。
- **`node_injected` 增 `delivered?: boolean`**（可选字段，旧日志容忍同 `exited.detail` 先例；fold 无 case、零呈现涟漪）：BudgetGuard 捕获 `sendCommand` 投递布尔入事件（soft/hard 均带）。修复平台无关现行 bug——Linux 插件 listen 降级时（socket EINVAL 静默关闭）同样投递失败谎报 hard。
- **新事件 `enforcement_gap`（observe 类，fold 无 case——纯审计，同 node_injected 先例）**：`{type:'enforcement_gap', inst, op:'wallclock-kill'|'graceful-close'|'orphan-convergence', pid}`。三条产生通道：launchNode opts 增 `onEnforcementGap` 回调（墙钟超时触发时能力缺席——kill 发生在 promise 内部无事件句柄，回调是唯一通道）；`terminate()` 返 boolean（false = 能力缺席未发信号），loop 优雅关闭路径逐 inst 落事件；resume 孤儿收敛见上。呈现面零改（审计事件，读面消费待刀 C 需要时再议）。
- **零改动面**：probePid/runlock（正 pid signal-0 三平台可用，§6.11 平台契约不变）；cmdStop SIGINT 语义（刀 C stop 方言）；studio escalateKill（Windows 上 TerminateProcess 可用无谎报）；协议/插件（delivered 是内部事件非协议字段——node-protocol.md 零改动）；spawn/超时行为本身（能力在场路径逐字节不变）。

### 6.15 Windows 执法方言与传输层词汇（2026-09-12，feat/win32-enforcement，ADR-020）

**定位**：多平台适配的第二刀（方言化，[ADR-020](./decisions.md#adr-020)）。刀 A（§6.14）完成诚实化，本刀把执法推进到方言化——全仓第一批 `process.platform` 分支，合法居所收口三词汇表（process.ts / pathenv.ts / **ipc.ts 新立**），调用方零平台感知。降级矩阵与 named pipe 细则见 ADR-020。

- **spawn 词汇（pathenv.ts 扩展）**：`resolveExecutable(name, opts?)`——POSIX = PATH 首中（firstOnPath 语义）；win32 = PATHEXT（.COM/.EXE/.BAT/.CMD + 裸名）逐目录展开。`spawnPlan(file, args, opts?)`——.cmd/.bat 命中 → `cmd.exe /d /s /c` 数组包装（不用 shell:true 的字符串拼接，argv 边界保持）；两者纯函数参数化 `{platform, pathEnv, pathExt}`，双平台同测免注入缝。四处裸名消费点收口：exec.ts 真节点（dsh）、studio/session.ts 会话轮（dsh）、cli runBin（gh）、nodespec/profile.ts 装配（pnpm）。
- **launchNode 诚实失败**：child 补挂 `error` 事件——spawn 失败（ENOENT 等）resolve `{code:null, signal:null, timedOut:false, spawnError}`（SpawnResult 可选字段），done 永久 pending（run 挂死）根修；handleExit 对 spawnError 复用 attempt_failed 落败（不新增事件类型）。Linux 净收益（原 ENOENT 同样挂死）。
- **组杀方言（process.ts 内部）**：私有 `canKillTree()` 收口（POSIX = groupAddressingSupported()；win32 = taskkill 可用性探测一次缓存）——**外部 API 签名全不变**（terminate/ensureGroupDead/probeGroup），loop/resume/reconcile 零改动。win32 原语 = `execFile('taskkill', ['/PID', pid, '/T', '/F'])`（无 shell，错误吞 best-effort）；墙钟回调（§6.14 能力缺席分支的方言化）：`ctrlEndpoint` 在（增强节点）→ sendCommand inject 收尾指令（budget.ts soft 同源 wrapupText）→ 宽限 → taskkill；黑盒直接 taskkill；**POSIX 路径逐字节不变**。probeGroup win32 = probePid(组长) 三态映射。cmdStop win32 = taskkill 树杀 supervisor + awaitPidExit（SIGINT 跨进程不可达；130/stop_requested Windows 如实缺席，恢复由 resume 承接）。launchNode opts 增可选 `ctrlEndpoint`（loop.ts 传 sockPath，变量已在手）。测试缝：killTree 原语注入（internals.platform 先例）。
- **起始时刻入锁（消 /proc，ADR-019 决策 2 修订）**：runlock writeLock 增 `startMs = Date.now() − process.uptime()×1000`（旧锁缺字段容忍）；judgeSupervisor 阶梯简化 = 无锁→dead / pid 亡→dead / 其余→alive（startMs 审计事实）；procStartMs 删除。Windows 活 run 的 stopped-unknown 误报消除；复用对账语义变化与误判方向分析见 ADR-020 决策 4。
- **ctrl 端点地址词汇（ipc.ts 新立）**：`agentCtrlPath(run, inst, agentDir)`——win32 = `\\.\pipe\lura-ctrl-<run>-<inst>`（sanitizeSlug 过滤）；POSIX = worktree 内 ctrl.sock + 100 字符护栏回落 tmpdir（原逻辑迁入）；`isPipeEndpoint(path)` 判别。loop.ts 路径决策改消费；插件/FAKE 桩残留 unlink 对 pipe 端点跳过（pipe 随末句柄自灭）；协议词汇零改动（node-protocol.md 措辞同步三处：下行信道按平台双形）。**验收读数 = Windows happy run `delivered:true` + `enforcement_gap` 归零**。

---

### 6.16 多平台适配约束

- **保证链不动**：OS 是执行基座，制品契约、git、events fold、图数据零改动。
- **词汇表收口**：每类 OS 能力只有一个定义点（`scheduler/process.ts`、`pathenv.ts`、`ipc.ts`）；新的 `process.platform` 分支必须伴随 ADR，且只能出现在词汇表模块内部。
- **能力探测与诚实降级**：平台事实在边界采为事实（§6.14），能力缺失时降级执行并把事实记入事件；降级矩阵封顶复杂度，不做「全有或全无」承诺。
- **不做**：接口包 + 平台实现包的抽象层、FFI / native 依赖、多平台 CI 矩阵、平台立项前的第二方言代码。
- **平台现状**：Linux / WSL2 为实测主形态；Windows 原生已立项（用户 2026-09-11 拍板直接 Windows；ctrl 下行用 named pipe，否决 stdio），进程执法已收口，真实图节点按 [ADR-031 修订一](./decisions.md#win-permissions)临时全权限；macOS 挂起（进程组、信号、unix socket 均成立，余词汇收尾与真跑验证）。preset 的 bash / pwsh 门控与上游 win32 门控吻合，零改造。

---

## 7. CLI 与交付

参数、退出码和故障排查统一见[使用手册](./usage.md)。维护 [CLI](../src/cli.ts) 时核对以下边界。

- 不指定图时先运行 compose，采纳图通过同一套静态检查后作为 r1 执行。当前执行图读取优先当前修订存档，其次已采纳制品，再按图身份回查注册处或内置图；候选修订图只从本次显式 `--graph` 读取。唯一修订入口是 `resume --graph`，failed 同时要求 `--retry`，confirm 拒绝 `--graph`。见 [ADR-010](./decisions.md#adr-010)、[ADR-037](./decisions.md#adr-037)。
- `graphs save` 默认保存当前修订。能读当前修订存档时优先用存档原文，否则回退采纳制品或当前图身份回查；无法取得原始文本时诚实拒绝。
- run 预算作为 composer 的输入，节点预算由 supervisor 执行。计量口径 = 四桶原样相加（[ADR-017](./decisions.md#adr-017) 修订一）。
- `fetch` 物化同名分支。`merge` 按副本有无 origin 决定方向，`pr` 按本地路径源或 URL 源选择推送路径。参见设计 §7.5 及 [ADR-015](./decisions.md#adr-015)、[ADR-018](./decisions.md#adr-018)、[ADR-022](./decisions.md#adr-022)。

## 8. 实测记录

已收口阶段的实测底账由 Git 历史保存。现行模块约束在 §6 各节维护，新的实测结论就地写入对应章节，不另开记录文件。

---

## 9. 环境和运行风险

| 编号 | 维护要点 |
|---|---|
| R1 | 保留旧 Git 试合并和冲突中止路径 |
| R2、R4 | 黑盒回退见 §2，增强模式见 §6.10。模板安装与 dsh profile 分离 |
| R3 | [默认并发](../src/scheduler/loop.ts)为 `max(1, min(8, floor(总内存字节数 / 2 / (300 × 1024 × 1024)), CPU 数 - 1))`，显式 `--jobs` 优先。依据见 [ADR-008 决策 10](./decisions.md#adr-008)。容量估算只对当时机器与模型成立，不能外推为固定占用 |
| R5 | 工作树内的项目环境可能被节点读取，编排变量通过进程环境传入 |
| R6 | Windows 进程控制见 [ADR-020](./decisions.md#adr-020) 和 §6.15。真实图节点的文件写权限超出工作区，运行条件与恢复默认沙箱的前提见 [ADR-031 修订一](./decisions.md#win-permissions)。 |
| R7、R8 | 不清除用户会话。并行 run 使用独立的 ref 命名空间、工作树和事件日志 |

## 10. 与设计文档的边界再确认（防重造清单）

| dsh 已解决（不进产品） | 本产品实现 |
|---|---|
| 节点内开发流程（bash/测试/失败即修） | 图执行、契约、交付协议 |
| in-process subagent / workflow seam | 跨节点图、持久状态、恢复 |
| 会话持久化与审计日志 | 事件溯源 + 制品树 + 分支图 |
| 模型路由与凭据 | 并发/预算/回收（本机资源管理） |
| preset 组装机制 | Node Spec 契约 + 静态验证 + 安装分发 |

---

## 10.1 节点插件（v1.5 增强层）

插件只补黑盒做不到的三件事，必要性与双模式语义见[设计 §10.9](./design.md)。黑盒是完备回退：插件缺席时运行时零正确性损失，只降经济性与归因。

- **N1 注入**：supervisor 经下行端点投递一条消息，节点侧用 `agent.followup` 排入下一轮；硬中止用 `agent.cancel`。注入与取消的时机由 supervisor 的 BudgetGuard 决定（§6.10）。
- **N2 用量**：每条 assistant 消息流式上报累计读数（turn/end 报点追不上单任务毫秒级退出，M6 实测修正）。
- **N3 终态**：每次 turn/end 追加一行原因；supervisor 折叠尾部并映射失败 kind，崩溃后残留尾部仍可归因。
- **观测流与 hello 握手是增强件**；契约验证、图语义、制品搬运、模型路由永远不进插件。
- **安装形态**：`presets install` 顺带装配专有 profile `orchestra-node`（dsh-base + dsh-headless + node-runner），不污染用户 headless profile；装配失败只警告，spawn 探测不到 profile 即走黑盒，`--no-plugin` 强制黑盒。
- **Codex 同构实现**：`packages/codex-node-runner` 不依赖 dsh，直接以 `codex app-server --stdio` 为宿主实现同一协议（N1 = `turn/steer` / `turn/interrupt`，N2 = `thread/tokenUsage/updated`，N3 = `turn/completed` 的 status/error 映射）。零决策纪律相同：注入文本与取消时机由 supervisor 决定，桥接只翻译事实与执行控制请求。宿主 spawn（桥接、黑盒回退、`model/list`）一律经 `src/pathenv.ts` 的 `spawnPlan`，与运行时探测走同一条信任链——npm 安装形态的 `codex.cmd` 由它直启，不经 shell；桥接的 hello 在下行通道（控制服务器）监听就绪后才发，监听失败即走黑盒回退。`turn/completed` 失败文本的 reason 归类只认输出上限与上下文窗口（`max-tokens`），鉴权、限额、配额类文本归 `error`，文本原样随 turn 行透出。
- 契约见[节点协议](./node-protocol.md)，supervisor 侧消费落点见 §6.10。

## 10.2 委托插件（`@lura/delegate`）

dsh 宿主的委托操作面出口：以 cordis 函数插件把四宿主单源的 lura skill 注册进用户会话（`ctx.skills.register`），让会话里的 agent 拿到发车与收车手册。它只注册 skill，零预算判断、零终态分类、零 spawn 决策。

- **单源**：源包 `packages/delegate/`；skill 正文与 references 原样来自 `plugins/lura/skills/lura/`，dsh 差异全部收敛在 `assets-src/preamble-dsh.md`；description 构建时从四宿主 frontmatter 抽取。`plugins/dsh-delegate/` 是纯产物（无 scripts），CI 校验零漂移（`test/plugins.test.ts`）。
- **组合不集成**：只认 `ctx.skills` 服务面，宿主缺席即静默不激活；运行时依赖为零，dist 自包含。git `#path:` 安装，不走 npm，不进 marketplace.json。
- **防递归三道闸**：Lura 真节点就是 dsh 会话，delegate 若装进节点侧 profile 会让节点任务再次发车。① supervisor 真节点 spawn env 恒注入 `ORCH_NODE=1`（FAKE 不注入），插件探测到即静默不注册；② 前言红线行「env 有 `ORCH_NODE` 即本 skill 失效，立即自行完成任务」兜底手工装配；③ `doctor` 读 `orchestra-node` profile 的 bundles，误含 delegate 即红灯并给卸载指引。
- 安装与使用见[插件说明](../plugins/README.md)。

---

## 11. 发布流程

主包发布编译后的 CLI 和 Web、图与 preset 资产，并携带同一 tag 构建的节点插件。发布内容由 [package.json](../package.json) 的 files 清单限定。build 脚本的 `--banner:js` 参数用双引号包裹（内层 `from'node:module'` 用单引号），Windows 原生 shell（cmd.exe）与 POSIX shell 都能直接 `npm run build`——2026-12-20 前为单引号，cmd.exe 会把 banner 里的 `(c)` 拆散报「2018 was unexpected」，本机编译只能在 WSL 下做。插件经协议与主包解耦，同一 tag 构建分发，避免版本错配。

流程载体 [npm-release.yml](../.github/workflows/npm-release.yml)：push `v*` tag → 校验 tag 与 package.json 版本一致（tag 是发布意图唯一锚点）并校验祖先关系（push 的新 tag 须含默认分支全部历史，补发的 tag 须已在默认分支历史之上——2026-12-20 起：v0.7.1 曾打在侧分支 tip，其祖先不含已合入 main 的 Codex 运行时，发出去的 npm 包整体缺 `--runtime codex`；由 [release.test.ts](../test/release.test.ts) 钉住）→ `npm ci` → `pnpm install --frozen-lockfile`（插件构建依赖，2026-09-11 起）→ `npm run build` → `npm pack` 留存 tgz 为 artifact（发布失败时仍可取回 CI 构建的同一份发布物做核对或补发）→ `npm test`（FAKE 桩离线套件 + dist 形态回归，CI 零模型调用）→ `pnpm -C packages/node-plugin test` → `pnpm -C packages/delegate test` → `npm publish`（npm Trusted Publisher/OIDC：包设置绑定本仓库 + `npm-release.yml`，workflow 持 `id-token: write`，不配长期令牌；`package.json` 的 `repository.url` 须与仓库一致，否则 npm 拒绝——绑定由 [release.test.ts](../test/release.test.ts) 钉住；**2026-11-16 起版本号含 prerelease 段（`x.y.z-<channel>.n`）发 `--tag <channel>` dist-tag，latest 只归正式版**——内测/候选版不占 latest，用户 `npm install` 零影响，仅显式 `@<channel>`/精确版本号可装；GitHub Release 对 prerelease 版本标 `--prerelease`）→ `npm pack` tgz + sha256 清单建 GitHub Release（对齐 deployer preset 的发布物清单纪律）。触发语义：Actions 取 tag 所指提交上的 workflow 文件——流程变更须先合入基线分支再打 tag。补发已打 tag 的版本走 `workflow_dispatch`：输入 tag，源码与版本校验取该 tag，流程与权限取触发分支；npm 已有该版本则跳过发布，GitHub Release 已存在则覆盖同名资产（重跑幂等）。

PR 门禁 [ci.yml](../.github/workflows/ci.yml)（2026-12-20 起）：`pull_request` 触发，与发布链路的测试段同口径（`npm ci` → pnpm frozen → `npm run build` → `npm test` → 两插件套件，零模型调用），合并前先绿；发布链路增删测试步骤时两处同步改。此前 PR 无任何自动门禁，#156 的委托产物漂移与 v0.7.1 的侧分支 tag 都是合并后才暴露。

<a id="versioning"></a>
### 11.1 版本号约定（2026-12-24 起）

主包 `@lihangcz/lura` 的版本号是 `主.次.修订` 三段，可带预发布段，格式随 [SemVer](https://semver.org/lang/zh-CN/)。定级只看用户影响，改动行数与提交前缀都不作为依据。此前本节只覆盖发布流程，定级没有约定，实际发出过与内容不匹配的版本。v0.8.1 以修订号带出了 Codex 第二运行时（[ADR-032](./decisions.md#adr-032)），v0.9.1 以修订号带出了节点会话落盘（ADR-032 修订四）。SemVer 把 0.y.z 定义为初始开发阶段，公共接口随时可能变，定级约束留给项目自行约定，约定如下。历史版本号不回改。

| 这一版相对上个正式版的变化 | 升哪一位 | 示例 |
|---|---|---|
| 缺陷修复、兼容性修复、无行为变化的性能优化 | 修订 | `0.11.0 → 0.11.1` |
| 新功能、新命令、新能力、重要的默认行为变化 | 次版本 | `0.10.1 → 0.11.0` |
| 删除接口、改变既有契约、需要用户迁移。1.0 之前升次版本，发版说明单列破坏性变更与迁移步骤。1.0 起升主版本 | 次版本（1.0 前）或主版本（1.0 起） | `0.11.1 → 0.12.0`、`1.4.2 → 2.0.0` |
| 功能仍在验证，或功能冻结后的发布前验证 | 预发布段 `beta.n` / `rc.n` | `0.11.0-beta.1`、`0.11.0-rc.1` |

- 一次发布含多类变化时取影响最高的那一级。纯内部变更（文档、测试、CI、评估）不单独发版，随下一次产品发布带出。里程碑编号（M38 等）与产品版本解耦，里程碑收口不等于发版。
- 预发布通道对应 [npm-release.yml](../.github/workflows/npm-release.yml) 的 dist-tag 逻辑，`x.y.z-beta.n` 与 `x.y.z-rc.n` 发同名 dist-tag，latest 只归正式版。
- 发版前以上个正式版 tag 为起点盘点全部变更（`git log <上个 tag>..HEAD`），逐项归入上表后定版本号。盘点结果与定级依据写进发版 PR 描述，用户看得见的变化写进发版说明。不引入按提交前缀自动升版的工具。
- 1.0.0 的准入条件，全部满足才发，不按时间表。
  - CLI 命令、参数与退出码有兼容承诺。
  - Graph、preset、节点协议各自的兼容边界成文。
  - 历史 run 的读取、恢复与升级策略明确。
  - 安装升级的迁移路径验证过。
  - 核心交付能力达到路线图的验收标准。

仓库里并存几套版本号，各管各的，不从产品版本推导。

| 对象 | 版本在哪 | 约定 |
|---|---|---|
| 产品版本 | 主包 [package.json](../package.json)，CLI、Web、图与 preset 资产随它发布 | 本节规则 |
| 随包节点插件 `@lura/node-runner` | [packages/node-plugin/package.json](../packages/node-plugin/package.json) | 与主包同一 tag 构建、随包分发，由 `presets install` 装配。自身 `version` 不参与产品定级 |
| 委托插件 `@lura/delegate` | [packages/delegate/package.json](../packages/delegate/package.json) | git `#path:` 安装，不进 npm 发布物。自身 `version` 不参与产品定级 |
| 官方 preset | 各 preset 的 `node-spec.yml` 的 `version` | 独立的 SemVer 三段，图中按 `preset@range` 引用（[设计 §13.1](./design.md#131-node-specpreset-清单)） |
| 图 | 注册图 `<home>/graphs/<名>@<版本>.yml` | 内置图按名引用。注册图带 SemVer，按 `名@<版本>` 或 range 解析（[使用手册](./usage.md#graphs)） |
| 市场插件 `lura` | [plugins/.claude-plugin/marketplace.json](../plugins/.claude-plugin/marketplace.json) 与 `.agents/plugins/marketplace.json` | 独立版本。描述里声明最低兼容主包版本 `Lura CLI ≥ x.y.z`，门槛不得高于主包 `version`，由 [plugins.test.ts](../test/plugins.test.ts) 钉住 |
| 部署镜像 | [website-image.yml](../.github/workflows/website-image.yml) | 版本语义是 commit，`latest` 跟随指针、`sha-<短哈希>` 是不可变锚点。npm 版本号不进镜像标签 |
