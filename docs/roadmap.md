# Lura 路线图

**当前阶段为 M38。** E1 首批结果已获用户确认，E0 仍有两项未完成，E2 未启动。首批读数见[评估流水线](../eval/README.md)。M37、M38 已分别通过 #142、#143 合入主线，合入不代表通过全部验收。

会话开始先看本页的当前阶段、授权和待决项。按任务查[设计](./design.md)、[实现](./implementation.md)及[架构决策](./decisions.md)。涉及未裁定的冲突时先报告。

## 0. 推进规则

每阶段交付一个可演示、可测试的增量。按依赖推进，先验证存储与契约，再验证调度和节点行为。验收关卡未通过不得自行进入下一阶段。表外任务、范围变化和开放决策须用户拍板。只在 §3 维护进行中的任务表，长期有效的实现结论写入对应模块。已收口阶段的过程记录由 Git 与 PR 保存，不在仓库内另存。章节号沿用历史编号，已收口的章节不再保留。

<a id="active"></a>

## 3. 当前工作

### 3.26 M38 · 独立评估流水线｜当前状态：进行中

[ADR-028](./decisions.md#adr-028)规定评估与产品隔离。评估器通过 CLI 启动产品，禁止导入 `src/`。种子集用于调优，真实锚点默认只验证，以用户裁决为准。命令、回放口径、首批结果与限制见[评估流水线](../eval/README.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| E0 ① 建档 | 已建 257 个锚点，关联 338 条交付 | 保留仓库外的锚点库与资产清单 |
| E0 ② 裁决 | 已确认 44 条，待办 26 条 | 用 `node eval/cli.ts anchors list --pending` 查看。5 条桩测试、19 条缺验证记录、2 条未完成，处置由用户裁定 |
| E0 ③ 缺陷检查 | 未通过。已确认裁决都未记缺陷，缺陷检查为 0 条 | 需要可回放的缺陷锚点及经反例验证的检查。88 × 22 反例矩阵已生成、未执行 |
| E0 ④ 离线回归 | 已通过，零模型调用 | 测试时隔离 `DSH_HOME`，防止安装测试改写本机 profile |
| E0 ⑤ 环境隔离 | 真跑路径已验证，回放进程已统一使用 `replayEnv` | 两次误写真实环境的修复见[评估流水线](../eval/README.md)的"限制与未做"。复验仍需核对真实环境快照 |
| E1 首批 | 用户同意拆段，种子集、19 棵判据链探针树及首批 3 个真实锚点已回放。3 个交付均已裁决 | 其余锚点未跑。保留整份验证通过加人工确认的判据。单次观测的分母和限制见评估流水线 |
| E2 | T38.9 未做 | 依赖 T38.8，未授权跨越关卡 |

**评估范围**　真实验证代码仅限环境可复现时回放。暂不纳入 `ux-loop`。通用变异算子另立设计。产品侧需求拦截见 §8，不属于 M38 任务。

#### 任务与依赖

保留立项任务号和验收条件。T38.8 仅按用户确认的首批拆段执行过，具体进度见上表。

| 任务 | 依赖 |
|---|---|
| T38.0 docs 先行：ADR-028（定位、评估集三层、锚点与裁决三通道、真值从裁决蒸馏、两种回放、三级回放、归因沿判据链、常设日限授权、不做清单）+ 本节扩排 + §5 第四层 + D-22 + 立项实证，先行 docs commit | — |
| T38.1 尺子：`eval/` 骨架（`cli.ts` 分发）；独立 reader（只读事件日志与镜像 ref，不 import `src/`；golden = M31 run 的 713.8s / 160,512.6 / 879,591）；隐藏测试预言机（检出 → scratch → 恢复受保护路径 → 叠加隐藏测试 → 解析 TAP）；三级回放；归因卡纯函数；FAKE 已知答案端到端（混淆矩阵四格与各失败类）；`NO_SHELL_ROOTS` 加 `eval`；`test/eval-*.test.ts` 进 `npm test` | T38.0 |
| T38.2 种子集：5 个自拟经典题（内联迷你仓、隐藏测试、参考解、陷阱案近失 mutant）+ **4 个该拦的需求问题题**（不可行、验收自相矛盾、决定性歧义、与仓库既有验收冲突；参考解为空，判「不交给 coding 节点」——ADR-028 增补决策 12）+ `validate`（常规题 base 必败、参考解必过、mutant 被隐藏测试判红；该拦的题声明闸与判断词；进 `npm test`） | T38.1 |
| T38.3 锚点：通道 A `anchors build`（按仓库 + 任务书归并、从源仓 git 历史推断处置、注册表对账）+ `anchors probe`（环境探测定 L0 / L1 / L2）+ 通道 B `verdict` + `anchors list --pending`；对真实 home 只读 | T38.1 |
| T38.4 检查与资产：`checks derive`（机械可导出的检查 + 反例矩阵）；收编 M37 实验资产（三套隔离 home 的 38 次真跑、15 个带预注册预期的种子、变异库；判据链探针图与占位 preset 收为评估侧数据） | T38.3 |
| T38.5 回访 `harvest`：待办两张、注册表对账、交付落地率、纪律遵循率、失败类别分层计数；只报计数不画趋势 | T38.3 |
| T38.6 隔离与治理：三个 home（注册表 = 仓库 `presets/` 直接拷贝；`DSH_HOME` 隔离方式实测）+ 真实两个 home 快照零变更 + 日限台账（每日 ≤1 亿，四桶原样和计——用户 2026-11-30 裁定）+ 服务端限流熔断 | T38.1 |
| T38.7 E0 收口：全量测试零回归 + 记录验收证据（旗舰 9 个锚点与 M37 资产的建档结果、档位、需用户确认与补齐的裁决清单） | T38.1–T38.6 |
| T38.8 E1 首次真模型回放（常设日限内；前置 = 用户补齐裁决）：判据链探针 × M37 的 4 个链种子（`glm-5.3-flash`）+ 端到端 × 3–4 个锚点 × 现役 graph + 种子集 × 现役 graph；gate：每个交付都有裁决；拦截率、误红率、交付率、完成需求率、检出缺陷率与归因分布有数；ADR-027 留下的三个问题（新红因误红率、新字段遵从度、三条过程发现）各有证据 | T38.7 |
| T38.9 E2 一次被证实的提质：归因最大的一类 → 改节点或图 → 种子集上调 → 锚点集上探针 + 同会话配对验收 → 升版本重装 → 回访确认用上 | T38.8 |

**验收（E0）**：`npm test` 全绿且零模型调用；golden 逐位复现、FAKE 已知答案全中；9 个种子（5 常规 + 4 该拦）过 `validate`；旗舰 9 个锚点与 M37 资产建出且档位探明；裁决待办清单可执行；真实两个 home 快照零变更；eval 无 src import、无 shell、零新依赖。**gate**：E0 全程零 token；E1 起的真跑在常设日限内（D-22），不再逐批授权。

### 3.27 节点运行时适配器：Codex 作为第二运行时（ADR-032）｜当前状态：已收口（首期）

用户 2026-12-19 提出：产品不能只局限于 DeepSeek harness，Codex 也要能作底层节点 Agent。节点形态不变（preset 仍是唯一形态），运行时成为 run 级执行基座（`dsh` 缺省 / `codex`），决策与边界见 [ADR-032](./decisions.md#adr-032)，模块落点见[实现指南 §2.4](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行 | ADR-032 八项决策；设计 §3.1/§10.9/§13.1、实现 §2.4/§5/§10.1、节点协议 §2/§6、usage / README 同步；内置 preset 去掉 `requires: [dsh]` | — |
| 适配器与桥接 | `src/nodespec/runtime.ts`（探测 / 目录 / 深度词表 / argv 映射）；`packages/codex-node-runner`（`codex app-server` 桥接：steer / interrupt、tokenUsage、终态映射；握手失败回退 `codex exec`）；桥接随包（`dist/codex-node-runner/`，pack 清单钉住） | — |
| 离线回归 | `test/codex-runtime.test.ts`、`test/codex-node-runner.test.ts`、`test/codex-e2e.test.ts`（含中断 → resume 回放 runtime）、web 预检 / API / 表单用例、dist 冒烟；零模型调用 | — |
| 真机冒烟（首期一次定点，2026-12-19） | `models --runtime codex` 经真实 app-server 读到目录；桥接直连真实 Codex 极小任务 hello / usage / turn 完整；`codex exec` 真实 argv 被接受；`run --runtime codex` 单节点图 46 s delivered（约 38.6k 输入 + 1k 输出 token，含 Codex 自身系统提示开销）；桥接的 RPC 参数名与通知形态对照 `codex app-server generate-json-schema` 导出的协议 schema 逐项核对（零模型调用） | — |
| 扩大真机验证（用户 2026-12-20 授权，§5；七路独立验证） | **多节点图**：code-single 99 s / 56.5k tok；code-loop 三节点 633 s / 333.3k；dev-flow 到门禁 1496 s + confirm 275 s / 654.4k（deploy-record 产出）；`--no-plugin` 黑盒 73 s；Web POST 发起 48 s / 30.9k——5 run 全 delivered、零重试。**红回环**：口令挑战任务（任务原文规定 README 末尾要有验证方在首轮报告里给出的口令，dev 首轮客观拿不到）确定性触发：verify-1 red（报告逐字给出口令）→ `routed verify → dev on verdict:red with [test-report]` → dev-2 检出带 `inputs/verify-1/test-report.json`、从基线全新物化重新实现（设计 §426：attempt 间零共享状态）→ verify-2 green → delivered，2105 s / 1.1M tok，5 实例全 attempt 1。此前用「cwd 含 verify 则测试失败」的夹具触发，被 tester 按 ADR-027 口径判为环境命名冲突（reservations）而判绿——自然红在强模型下本就罕见（M31 同样 0 自然回环）。**fan-out**：dev-flow 两模块任务，coding 展开 2 轨（`coding-i1a1` / `coding-i2a1`）真并行（spawn → exit 重叠 96.3 s），6 实例全 attempt 1 走桥接，fan-in `merge_checked` ×2 无冲突，门禁 confirm 后 deploy，delivered，1753 s / 1,028.7k tok，独立 `npm test` 8/8。**控制路径**：硬限 24k 注入 `delivered=true` → turn interrupted → budget-exhausted；软着陆 60k 收尾交付；stop → resume 的新尝试仍走桥接；墙钟 45 s 注入发出且 steer `{ok:true}`。**发布态**（`dist/cli.js`，隔离 home）：models 4 型号、doctor Codex 段、单节点 98.6 s、`--node-model codex/glm-5.3-flash --node-effort code=low` 26.2 s；`~/.codex/sessions` 零 `originator=dsh-orchestra` rollout（ephemeral 成立）。**Linux**（WSL fresh clone `0b2b415`）：`npm ci` → build 通过、604 用例 603 过 / 0 败 / 1 skip（win32 专属）；Codex 未登录态：握手 OK、POSIX 写根被真实 app-server 接受、turn 401 → reason=error | POSIX 登录态真机；成本剖面（观察，非门禁）：code-loop ≈ 6×、dev-flow ≈ 12× 于 code-single |
| 独立审查与修复 | 独立代码审查（高中优先级 3 项 + 低项 10 项）全部处理并补回归：npm 形态 `codex.cmd` 裸 spawn 恒失败 → 宿主 spawn 统一 `spawnPlan`；服务端请求误消费 pending → 按 `method` 分流并回 `-32601`；鉴权 / 限额文本误判 max-tokens → 归类收窄（ADR-032 修订二）；exit 竞态、hello 先于监听、`model/list` 分页、工具条目类型、EPIPE、`version-unknown` 预检。`presets install -h` 曾被当普通调用执行安装 → 子命令位 `-h` 分发前拦截。报告与网页曾把 fan-out 的并行轨数写成「N 次尝试」→ 读侧按实例计（`report` / `web-ui` 回归钉住）。runner 14/14、消费侧 154/154、dist + web 113/114（唯一失败为 main 同样复现的 CRLF 环境项） | — |
| 读面 | run 读面带 runtime；`status` 列表行与头行、Web run 列表带 runtime（旧日志按 dsh 呈现）；Codex 节点会话页诚实降级；网页发起表单「运行时」chip 与预检在真实浏览器核验（切到 Codex 后预检重跑，本机无 Codex 告警，缺模板阻断照常显示） | 见 §8 |
| 自动模式预算修复（2026-12-20） | Codex 首个自动模式 run：composer 1220 s / 61.5 万当量 token 采纳 `arch-latency-loop@1`；requirement 903 s 撞 900 s 墙钟被杀（token 仅 28.5%），`retry.on` 不含 timeout → run failed。[ADR-009](./decisions.md#adr-009) 决策 10：墙钟两段（软目标收尾 → 到点终止，`node_injected.scope=wall-clock`），req-analyst / arch 墙钟 900 → 3600 s（1.3.0），超时不再默认重试 | 后续策略已由 [ADR-035](./decisions.md#adr-035) 落地，见 §3.28 |

### 3.31 M39 · 多模态任务输入与附件（ADR-039）｜当前状态：已收口

用户于 2026-12-24 授权完整交付首期附件机制，优先用户体验与产品可维护性。决策见 [ADR-039](./decisions.md#adr-039)，规则见设计 §8.4.1，落点见实现 §6.2.1。M38 的评估关卡不因本任务改变。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 设计先行 | ADR-039（修订一：dsh 注入挂点改为 `agent/pre-step` 瀑布，普通文件走路径）；设计 §8.4.1；实现 §5 / §6.2.1；节点协议 v1.2（`NODE_AGENT_INPUT_DIR`） | — |
| 后端与运行时 | `src/web/multipart.ts` 有界流式解析（request 在先、文件顺序落盘，头部 / 前导 / 单文件 / 合计上限）；`src/repo/task-input.ts` 唯一快照写入口（hash-object → 临时索引 → commit-tree → update-ref，失败不更新 ref）；CLI 与 Web 共用 `--run/--input`；每次 attempt 物化到 `.lura-input/`，契约校验拒绝交付分支含该目录；GC 保留成功 run 的 input ref 并清理 24 小时前的上传暂存；dsh 插件 pre-step 注入原生图片；Codex 桥接 `localImage` / `--image`；dsh 模型目录从已安装 dsh 包公开导出的默认型号与 `inputModalities` 读取（缺包或坏形才回退纯文本），`models --runtime dsh` 实测 `deepseek-official/deepseek-flash · vision`、`deepseek-v4-pro` 纯文本；`models --runtime codex` 实测 `codex/ccs-deepseek/deepseek-flash · vision` | dsh 部署自身的图片上限可能低于 50 MiB；附件下载整块读入内存，受 50 MiB 上限约束 |
| 真模型图片理解（2026-12-25，用户授权轻量验证） | 探针图 `probe.png`（900×500，白底黑色数字 `482`，左红圆、中绿方、右蓝三角，SHA-256 `59F98B55…AA3D78BB`）只以附件送达，任务仅要求据图写出答案并提交。**DSH** run `rmy2zgeoniadr`：`deepseek-official/deepseek-flash`（DeepSeek-V4.1-Flash），input 快照 `cd33d617…`，mainline `79294332…`，delivered，单 attempt `exited code=0`，交付 `vision-answer.txt` 逐字 `482 red green blue`，节点 87.835 s / run 100.1 s，累计 52,649 tokens；dsh 会话 `request/header` 为 `provider=deepseek-official, model=deepseek-flash`，原生 image block 的附件 SHA-256 与探针图一致且 attachment store 对象存在。**Codex** run `rmy2zjfjck037`：`codex/ccs-deepseek/deepseek-flash`，input 快照 `00f0a45c…`，mainline `9fff9021…`，delivered，单 attempt `exited code=0`，交付逐字一致，节点 79.159 s / run 83.4 s，累计 517,716 tokens（uncached input 72,888 / output 3,100 / cache read 441,728）；rollout 用户消息与工具返回均含原生 `input_image`（`data:image/png;base64,…`，`detail=original`），`session_meta` 模型 provenance 为 `ccs-deepseek/deepseek-flash` | 单次轻量探针只验证「图片原生到达模型并被正确理解」；更复杂图像推理与多图上限未覆盖 |
| Web 体验 | 组合输入框（Enter 发起 / Shift+Enter 换行 / IME 不误触）；按钮、拖拽（整页落点，dragenter/dragover 双取消；网页拖入图片还原为 image.png）、粘贴（文字 + 图片混合也保留文字）；同批部分拒绝不丢其余文件；卡片排序 / 重命名 / 说明；缩略图与安全预览（HTML / SVG 只下载）；上传进度；失败保留材料；localStorage + IndexedDB 草稿恢复；重新发起只传 run/index 与元数据；run 页附件读面；窄屏抽屉 | 图库页窄屏布局为既有问题，不在本次范围 |
| 验证 | 零模型回归：`test/multipart`、`test/task-input`、`test/task-input-run`、`test/web-input`、`test/web-ui`、`test/codex-node-runner`、`packages/node-plugin/test/input`；真实浏览器（1280×720 与 390px）走通粘贴图片 / 文本、混合粘贴、文件选择器同批空文件拒绝提示、卡片内与整页两处拖放落点（Chromium 合成文件拖放）、排序 / 重命名 / 说明、刷新恢复、预览 / 下载、仅附件发起、multipart 进度 → 202 → 草稿清理、服务端拒绝保留材料、run 页读面、重新发起仅发元数据，服务端 input commit 树（无父根提交 / manifest v1 / files/NN）逐项核对；usage / README / 节点协议同步；界面文案（ADR-039 修订二、ADR-031 修订二）：自动图 / 能力未知 / 全部支持时不显示泛化免责说明，仅送图受阻或确定存在不支持图片的节点时给可操作提示，附件说明占位为「添加说明（可选）」，Web 不展示 Windows 全权限与风险提示；`test/dshmodels` 钉住从安装包读取目录、坏形与缺包回退 | — |

### 3.28 节点预算策略落地（ADR-035）｜当前状态：已收口

用户 2026-12-22 拍板：取消按角色设置的常规节点预算，只保留异常兜底与 run 级显式约束。决策与兼容规则见 [ADR-035 修订一](./decisions.md#adr-035)，规则见[设计 §13.1](./design.md#node-budget-policy)，落点见[实现 §6.10](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行 | ADR-035 修订一（兜底 24 小时 / 1 亿 token、preset 字段退役、存量 run 续跑口径）；设计 §13.1、实现 §5 / §6.1 / §6.10、usage / README 同步；ADR-009 决策 7、10 与 ADR-017 决策 3 标注替代 | — |
| 实现与离线回归 | `src/budget-policy.ts` 单一事实源；`loop.ts` 派发处按显式覆盖 / 兜底解析；内置 preset 删除 `wall_clock_s` / `max_tokens`（composer 1.4.0）；FAKE 用例钉住 preset 声明不执法、兜底 80M 软线一次与 100M 触顶、只设一项另一项走兜底、黑盒无读数不动作 | 未做真模型冒烟：桩已覆盖执法路径，本次无新增真跑授权 |

### 3.29 run 图修订（ADR-037）｜当前状态：已收口

用户 2026-12-23 质疑整 run 冻结图的颗粒度并拍板：冻结粒度改为单次派发及其在途集合，`resume --graph` 是唯一修订入口。决策见 [ADR-037](./decisions.md#adr-037)，规则见[设计 §6.5](./design.md)，落点见[实现 §6.5.1 / §6.9.1](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行 | ADR-037 九项决策；设计 §6.5 派发期冻结与修订感知就绪；实现 §5 / §6.5.1 / §6.9 / §6.9.1；usage / README / 插件 references 同步（`skill:refs:check` 零漂移） | — |
| 实现与离线回归 | `graph_revised` 事件与 fold 推导（修订号、实例修订、路由/门禁修订侧表）；`refs/run/<id>/graphs` 追加式存档与孤儿版本回收；执行语义哈希与兼容复用；旧 ready/running 隔离、预算跨修订累计、实例名避让历史；崩溃窗口确定性补齐 `run_reopened`。`test/revision.test.ts` 钉住复用、传播、隔离、预算、命名与终态拒绝；并行 fanout 红回授全轨重臂回归保持通过。2026-12-24 评审修复（ADR-037 修订一）：修订后调度态推导与直接 resume 等价（旧 ready 轨重排、未消费路由延续、门禁确认延续、终态逐节点）、规划段拒绝修订、收敛致 failed 须 `--retry`、abort 不解析图，差分回归见 `test/revision-parity.test.ts` | 未做真模型冒烟：桩已覆盖修订、复用、隔离与崩溃恢复路径，本次无新增真跑授权 |
| 读面与出口 | report 头行 `修订：r<n>` 与修订历史；Web run 页修订记录、`GET /graph?rev=N`、resume 转发与 confirm 拒绝；reconcile / eval reader 识别 `graph_revised`；gc 长期保留 graphs ref | 旧日志无存档时读面诚实降级；规划图与采纳图同名的采纳窗口按「r1 已有成功实例不在存档图中」判定 |

### 3.30 运行中节点参数修订（ADR-038）｜当前状态：已收口

用户 2026-12-24 明确范围：Web run 页在运行中随时调整节点参数（模型 / 思考深度 / token 上限 / 墙钟），不改图结构（“节点参数才是合理的”）。决策见 [ADR-038](./decisions.md#adr-038)，规则见[设计 §6.5](./design.md)，落点见[实现 §6.9.2](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行 | ADR-038 七项决策；设计 §6.5 新增「派发边界的节点参数修订」档并澄清结构突变不含参数；§10.6 mailbox 单写者；实现 §5 / §6.9.2；usage / README / 插件 references 同步 | — |
| 实现与离线回归 | `node_params_revised` 事件与 fold 叠加（`state.nodeParams`、`paramRevisions`、`inst.params`；增量 `null` = 清除覆盖）；`src/scheduler/params.ts` 校验与 mailbox 消费（`request_id` 幂等）；派发循环顶部应用、在途等待短轮询；`resume --node-*`、CLI `revise`（`node=` 留空 = 清除）、Web `POST /runs/:id/revise`（mailbox / CLI 两形态）与结果回读；run 页点节点抽屉「参数」卡（跨刷新复用，「应用」有改动才可点，图节点卡标注非默认覆盖；提交后按 requestId / pid 轮询到结果）。`test/node-params-revision.test.ts` 钉住重试生效、在途不变、已成功不重跑、拒绝零事件、崩溃幂等、failed 续命、清除回到默认；`test/web.test.ts` 钉住 400 矩阵、CLI 路径、mailbox pending → 消费 → 结果、delivered 拒绝 | 未做真模型冒烟：桩已覆盖派发边界与 mailbox 路径，本次无新增真跑授权 |

### 3.32 节点运行时适配器：Antigravity 作为第三运行时（ADR-040）｜当前状态：已收口（首期）

用户 2026-12-25 要求完整交付 Antigravity（`agy`）节点运行时支持。沿用 [ADR-032](./decisions.md#adr-032) 的薄适配器与随包桥接模式，决策见 [ADR-040](./decisions.md#adr-040)，模块落点见[实现指南 §2.5](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行 | ADR-040 六项决策；设计 §1.1/§3.1/§10.9/§13.1、实现 §1/§2.5/§5/§6.2.1、节点协议 §2/§6、usage / README / 插件 references 同步 | — |
| 适配器与桥接 | `src/nodespec/agymodels.ts` + `src/nodespec/runtime.ts`（`agy` 探测 / ACP + CLI 双源目录 / 思考深度 / argv 映射）；`packages/agy-node-runner`（`agy acp` 桥接：steer / cancel、自动权限放行、usage / tool / stopReason、ADR-039 图片块 20/30 MiB 执法、握手失败回退 `agy -p` 黑盒且含图不静默回退）；随包构建 `dist/agy-node-runner/` | — |
| 离线回归与读面 | `test/agy-runtime.test.ts`、`test/agy-node-runner.test.ts`、`test/agy-e2e.test.ts`、`test/agy-only.test.ts`、`test/dist-smoke.test.ts`（bundle + pack 清单）、`test/invariants.test.ts`（含 `packages/agy-node-runner/src` 无 shell 守护）、Web 预检 / 表单 / 会话降级与 report 回归；插件测试、`skill:refs:check`、`delegate` 零漂移与官网文档渲染全通过 | — |
| 真机冒烟（首期定点，2026-12-26，`agy 1.6.4` Linux） | `agy login --no-browser` 无头 OAuth 完成；`lura doctor`（退出 0，识别 `1.6.4 · 桥接随包就绪` 与已登录态）与 `lura models --runtime agy`（实时 `agy acp` 握手返回 23 个带 vision 声明型号、`low/medium/high/xhigh` 思考深度与单一缺省 `agy/gemini-4-neon-high`）通过；**单节点** `code-single`（`rmy3vn0bf8uek`，`agy/gemini-helium-low`）16.6 s delivered；**三节点交付环** `code-loop@1.0.0`（`rmy3vr161z036`，`requirement`/`dev`/`verify` 全部 `agy/gemini-helium-low` + `effort=low`）在未信任新 worktree + POSIX `--sandbox --add-dir <repoDir>` 下 104 s 一次 delivered（3/3 实例 `node_hello` + 单调递增实时 `node_usage` 共 357.4k tok，verify verdict green，独立 `node --test` 2/2 通过）。实测发现并当场修正四处细节：① `availableModels` 非空时不重复合并 `configOptions[id=model]` 家族别名（消除双 `isDefault`）；② 从 `usage_update._meta.antigravity.turnUsage` 实时解析回合内用量；③ 证实 ACP `inputTokens` 与 `cachedReadTokens` 互斥（本身即未命中输入），停止重复相减；④ `agyVersionInfo` / `agyLoggedIn` 透传 `pathEnv` 至 `execFileSync` | 运行中 mid-turn steering 实测、多模态图片真模型探针与 Windows 真机待后续扩测 |

### 3.33 节点级多运行时混编与运行中底座热切换（ADR-041 / #207）｜当前状态：进行中

将节点运行时从 run 级单底座升级为「run 默认 + 节点级覆盖与派发边界热切换」，支持同一张图内按节点混编 `dsh` / `codex` / `agy`（如 `requirement=agy` → `dev=codex` → `verify=dsh`）及运行中/失败后原 run 热切底座。决策见 [ADR-041](./decisions.md#adr-041)，实现契约见[实现指南 §6.9.3](./implementation.md)。

| 关卡 | 已有证据 | 剩余工作与限制 |
|---|---|---|
| 文档先行（ADR / 规格定调） | ADR-041 九项决策（事件边界、旧日志兼容、合并后一致性冲突规则、目标底座可用性与送图闸门、多底座预检无误报、分底座/分模型用量分账、按实例会话分流与认证指引、Web 三级联动）；设计 §3.1/§6.4–6.5/§10.6/§13.1/§18 与实现 §1/§2.4/§5/§6.5/§6.9.3 同步 | `docs/usage.md`、`README.md` 与技能 references 已同步。delegate 重建后产物零漂移。 |
| 核心事件、调度与校验 | Phase A 已实现 CLI 的节点运行时覆盖、原子修订、按派发冻结实例事实及发起、续跑和派发时的分范围检查。构建后的 CLI 以 FAKE_NODE 跑 `code-loop`，requirement 用 agy，dev 在 codex 上失败两次，切到 dsh 后 `resume --retry` 交付，复用 requirement，五次派发重放一致。结构守护 5/5，事件仍为 21 类，运行时依赖为零 | 仅离线验证；Web 与报告的派发读面证据见下行 |
| 读面、预检与 Web 交互 | GET 与 JSON/multipart 共用节点覆盖校验；上传与复用图片的拒收用例断言无 CLI、无输入引用与暂存残留。Web 修订后续跑复用 requirement，dev 历史保留 Codex 两次派发，下一次由 dsh 执行。CLI `status`、`report` 与 Web 同算 57 token，3/5 实例上报；会话回读按实例分流。 | Web 预检按 CLI 阻断无法确认的 dsh 版本；图工坊仍沿用原提示。仅宿主桩与 FAKE_NODE 验证。 |
| 离线与浏览器验证 | 核心与 CLI 回归见 `test/node-params-revision.test.ts`、`test/revision-parity.test.ts`、`test/events.test.ts` 与 `test/gate.test.ts`，覆盖三底座混编、切换与清除、拒收事件差量、旧日志、送图、失败续命、换图与回环重臂。Lura Dev 使用 Node 24.22.3、pnpm 11.25.0，主套件 824 通过、1 项 Windows 宿主测试跳过，节点插件 14/14、委托插件 6/6，构建与技能 references 检查均通过。 | Chromium 156 无头验证三级联动、保留其他节点覆盖、过期成功/失败预检、修订同批清除、续跑后刷新、混编标注、分项用量、按失败实例给出的 Codex/Antigravity 认证指引与旧日志单底座外观。浏览器发起经过真实 Web/CLI 路径并注入 `fake: true`。 |
| 独立复审修复 | JSON 与 multipart 在提交时重新读取涉及底座的目录。Web 拒收无子进程和输入残留；CLI 在持锁状态下清理未发起的匹配输入，既有 run 的引用保留。GET 拒绝重复覆盖。Chromium 验证失败目录可重试并保留兼容深度，失败图卡区分最近派发与下次配置。 | 待独立复核修复分支。 |

Orca 的派发模型将每次尝试作为独立会话定位，适用于区分 Lura 当前节点配置与已派发实例。Lura 继续以事件和实例工作树为依据。参见 [Orca Orchestration](https://orca.dev/docs/cli/orchestration#core-model)、[Agents & sessions](https://orca.dev/docs/model/agents-sessions#session-lifecycle)。

**验收矩阵（见 ADR-041 决策 4–7、9）**

| 场景 | 验收断言 |
|---|---|
| 续跑与派发 | 线性 A=agy 成功且不可重臂，B=codex 失败，卸载 agy 后将 B 切 dsh 续命，只查 dsh 并复用 A。反例覆盖条件回环重臂成功轨、fanout 部分失败与全轨重臂、换图删点/改定义/兼容旧 ready、goto 回退。仍需的底座缺失则拦截；预检后环境变化、采纳新图或 mailbox 切换，在实际派发前复核。 |
| 参数增量 | 目录暂不可读时仅调预算/时限可接受，型号与深度单改互不重查。切换/清除底座复核两者，冲突整批拒收，兼容保留或同批调整/清除可过；型号清除回退仍查 vision。CLI、Web 与持锁消费同判。 |
| 表单与 GET | 更改/清除节点运行时或型号、换图、换默认值、增删图片及手动复查，核对查询与提交覆盖一致；交错返回旧成功/旧失败不得误放或误拦。全覆盖时默认底座未安装不告警，撤销覆盖后重新涉及则阻断；登录未知只提示。 |
| JSON、multipart 与 CLI | 图外键、非法覆盖、缺底座、必需 vision 却明确无 image 在 Web 建快照前拒收；未知能力或普通文本节点只提示。快照后用真实图片（含复用）验证 codex 黑盒可送、agy/dsh 无增强不可送，纯文本附件不误拦。Web 两阶段均断言 400、无 CLI、无残留输入引用或暂存；成功校对 argv 与 CLI 独立复核，CLI 拒收无 `run_started`。 |
| 混编读面 | 全覆盖同底座、同值覆盖及未派发即删的键不误标；已派发后删点或切换仍计历史。终态有派发时只计历史，另测无实例、无图及规划首跳。 |
| 拒收事件差量 | 无恢复工作时参数拒收零追加；构造孤儿/未收集尝试及上次重开未补齐窗口，分别在收敛后拒收不兼容参数，断言仅有原恢复事实、无本批参数/图修订/续命，重放与再次恢复不重复。 |

<a id="authorization"></a>

## 5. 测试与授权

- **离线优先**　桩能验证的场景不调用模型。单元测试和 FAKE_NODE 端到端测试覆盖成功、超时、缺契约、verdict 红和合并冲突。评估层的 golden 日志、已知答案与种子检查也进离线套件。套件禁止调用模型。
- **普通冒烟（D-5）**　能用桩验证就不调用模型。每阶段一次定点，仅限路线图指定的冒烟点。T3.1 起使用已配凭据、flash 档、单任务级消耗。M31、M37 专项授权已执行；ADR-032 首期一次定点已执行（2026-12-19，§3.27）。
- **扩大真机验证（用户 2026-12-20 授权）**　ADR-032 首期定点之后，用户要求交付前做完整、多代理的真机验证：多节点图（code-single / code-loop / dev-flow）、红回环、fan-out、控制路径（硬限 / 软着陆 / stop → resume / 墙钟）、发布态、Linux fresh clone，全部使用已配凭据、单任务级消耗，七路 GLM 子代理独立执行、零付费专家；结论与数字见 §3.27。
- **评估（D-22）**　E0 全程零 token。E1 起参考档 `glm-5.3-flash`，每日上限 **1 亿原始 token**，各项原样相加（[ADR-017](./decisions.md#adr-017) 修订一后与成本读数同口径）。评估器按已用量加预估量准入，连续遭遇 429 或 1310 即熔断暂停。检查的模型起草须另授权，消耗计入同一日限。完整条件见 [ADR-028 决策 9](./decisions.md#adr-028)。

<a id="pending"></a>

## 8. 待裁定与跨阶段事项

**Windows 节点权限。** 用户已裁定按 [ADR-031 修订一](./decisions.md#win-permissions)临时为所有 Windows 真实图节点请求全权限。原第 4 项不启用拦截。第 7 项的单根 Git 布局仍待裁定，恢复默认沙箱的条件见修订一。

**产品侧需求拦截，交接备忘。** E1 的四道该拦的题全部未拦。候选方案是需求节点的显式拒绝：命中判据时不交规格，写拒绝制品，契约检查把它记为合法失败并带出理由，code-loop 的需求节点加一次契约重试；不加节点、不加事件、不加终态。需另立 ADR 并由用户拍板，不进 M38。规划节点侧的拒绝出口已落地（[ADR-010](./decisions.md#adr-010) 决策 11）：自动规划在需求不成立时写拒绝记录、不产图，run 诚实失败并带出理由。需求节点（code-loop 的 requirement）的显式拒绝与契约重试仍待拍板。

| 来源 | 状态与下一步条件 |
|---|---|
| [ADR-024](./decisions.md#adr-024) | dev-flow 第二步退役待观察。注册图的 fanout 引用持续为零达至少两个版本或 60 天后，另立 ADR 评估是否移除。当前仍保留六项运行时资产 |
| M23–M28 | 部分浏览器验收缺完整补验记录。核验 Web 改动时在真实浏览器重跑受影响的视图，不以旧记录为据 |
| M30–M36 | T30.3 官方市场提交待用户启动。M33 发车单用户场景、M35 会话派发、M36 市场 Git 安装链留待复验。dsh 0.2 增强模式完整协议兼容性留观。M36 原生插件已完成真机验收 |
| M37、ADR-027 | 红回复验强度、需求节点崩溃重试、规格层落点等价性由谁判断，待用户定。服务端 1310 触发条件尚未查明 |
| M38 | 评估时发现产品侧 code-loop、dist-smoke、single 安装测试的隔离缺口和本机注册表版本落后。处理前重新核实，评估侧不代改 |
| 已知缺陷 | `status --porcelain`（`src/repo/project.ts`）与 `worktree list --porcelain`（`src/repo/worktree.ts`）未带 `core.quotepath=false`，非 ASCII 路径会带引号八进制转义返回，`materialize.ts` 的 ls-tree 已修同类。修法须收口到 git 调用咽喉，不在两处各补参数 |
| [ADR-032](./decisions.md#adr-032) | Codex 运行时首期已收口（§3.27）。**待拍板**：① 到点（H）的墙钟 inject 发出且 steer `{ok:true}`，但 `node_injected` 不落事件（ADR-020 既有「注入后不落事件」设计；软目标 S 的注入已落事件，ADR-009 决策 10）；② 桥接握手失败回退黑盒后，黑盒进程的协议行不进事件流，读面只见墙钟与退出码。**待排期**：Codex 会话档回放（会话已由 Codex 落盘，见修订四；Lura 读面解析仍未做）、图工坊跨运行时、ux-eval 写死的 dsh 视觉型号在 Codex 下的缺省处置、POSIX 登录态真机。**既有事实**：`--home` 不隔离 dsh profile patch（`presets install` 装配 `orchestra-node` profile 时写的是用户真实 `~/.dsh`）；Windows 全权限下 dev 节点曾把 `inputs/` 追加进裸仓 `repo.git/info/exclude`（ADR-031 范围内的越出工作树写入，读面可见） |
| [ADR-040](./decisions.md#adr-040) | Antigravity（`agy`）运行时适配器、ACP 桥接、离线回归与 Linux `agy 1.6.4` 定点真机冒烟已收口（§3.32）。**待后续扩测**：运行中 mid-turn steering 实测、多模态图片真模型理解探针与 Windows 真机 |
| [ADR-033](./decisions.md#adr-033) | 产品更名 Lura 已落地，旧标识迁移**待拍板**：`~/.dsh-orchestra` 主目录与 `~/.dsh-orchestra-eval`、`orchestra-node` profile 与 `orchestra-only` provider 键、`ORCH_NODE` / `DSH_ORCHESTRA_GH`、镜像 label `org.dsh-orchestra.run`、Web localStorage 键前缀、评估夹具名。任一迁移都要搬迁或双读机制，先立 ADR 再做。用户操作项（2026-12-21 进度）：主仓已改名 `yiwufen/lura`、市场仓已改名 `yiwufen/lura-plugins`、npm 旧包已弃用、`repository.url` 与安装命令已同步；剩余 npm Trusted Publisher 仓库名改 `lura`、部署侧切换到 `ghcr.io/yiwufen/lura-web`、已装旧插件的机器重装 |
| [ADR-034](./decisions.md#adr-034) | 失败 run 断点续跑已落地（2026-12-22）：`resume --retry` / Web「继续执行」，保留已完成节点，每次追加一次尝试。第二期「调整后继续」已由 [ADR-037](./decisions.md#adr-037) 实现：`resume --graph` 显式修订当前图，复用兼容成功结果并保留历史版本 |

已收口的 M0–M37、阶段决策 D-1 至 D-22 与实测底账由 Git 历史保存，不再在仓库内维护副本。
