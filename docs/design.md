# Lura 设计文档

> **一句话**：用唯一形态的标准节点（preset，底下是 dsh、Codex 或 Antigravity 运行时）+ 一份制品契约 + 一个薄运行时，把不可靠的智能单元组装成可保证交付质量的图系统。复杂性只花在契约和验证上，一分不花在拓扑上。

按主题查现行约束，按编号查[架构决策](./decisions.md)。[路线图 §8](./roadmap.md#pending)列出待裁定事项。涉及未裁定的冲突时先报告。

| 准备改动 | 先读正文 | 补读决策 |
|---|---|---|
| 图、组合与验证 | §6、§10–11、§13 | [ADR-007](./decisions.md#adr-007)、[ADR-008](./decisions.md#adr-008)、[ADR-010](./decisions.md#adr-010)、[ADR-024](./decisions.md#adr-024)、[ADR-026](./decisions.md#adr-026)、[ADR-027](./decisions.md#adr-027)、[ADR-037](./decisions.md#adr-037) |
| 存储与交付出口 | §7–9 | [ADR-006](./decisions.md#adr-006)、[ADR-014](./decisions.md#adr-014)、[ADR-015](./decisions.md#adr-015)、[ADR-018](./decisions.md#adr-018)、[ADR-021](./decisions.md#adr-021)、[ADR-022](./decisions.md#adr-022) |
| 节点、模型、预算与平台 | §10、§13、[协议](./node-protocol.md) | [ADR-009](./decisions.md#adr-009)、[ADR-016](./decisions.md#adr-016)、[ADR-017](./decisions.md#adr-017)、[ADR-020](./decisions.md#adr-020)、[ADR-023](./decisions.md#adr-023)、[ADR-025](./decisions.md#adr-025)、[ADR-032](./decisions.md#adr-032)、[ADR-038](./decisions.md#adr-038)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041) |
| Web 与状态呈现 | §12、§18 | [ADR-011](./decisions.md#adr-011)、[ADR-012](./decisions.md#adr-012)、[ADR-013](./decisions.md#adr-013)、[ADR-019](./decisions.md#adr-019)、[ADR-020 决策 4（探活修订）](./decisions.md#adr-020)、[ADR-029](./decisions.md#adr-029)、[ADR-030](./decisions.md#adr-030)、[ADR-031](./decisions.md#adr-031)、[ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041) |
| 独立评估 | [路线图 M38](./roadmap.md#active) | [ADR-028](./decisions.md#adr-028) |

---

## 1. 产品定位与需求

### 1.1 定位

**Lura 是跑在用户本机的 AI 端到端交付运行时。** 它以 preset 为唯一形态的节点（承载会话的运行时可为 dsh、Codex 或 Antigravity，[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)）、以图为可编排的过程知识载体，用「制品契约 + git 统一基座 + 薄运行时」把不可靠的智能单元组装成可保证交付质量的图系统。

**核心需求**：让 AI 的端到端交付能力在用户本机的 C端环境运行时中出现。

### 1.2 需求三关键词与硬约束

| 关键词 | 含义 | 推出的硬约束 |
|---|---|---|
| **端到端交付** | 需求→架构→编码→测试→部署的完整闭环产物，不是对话能力、不是补全 | 完成度是运行时的属性，来自结构，不来自单次模型调用（公理一） |
| **C端** | 用户不是工程师/SRE，不盯过程、无人在环兜底 | 验证全自动；失败下限优先于能力上限；用户不当验证层；磁盘/资源可管理 |
| **本机运行时** | 本机 CPU、内存、磁盘就是 agent 的工作环境资源（执行基底和车间） | 持久态全部落本机磁盘；验证跑真实工具链；代码不出本机 |

### 1.3 C端场景的三个推论

1. **验证必须全自动**：团队图里"谁验证谁"没有人工兜底，验证独立性只能表达为图上的边（第 11 章）。
2. **失败下限优先于能力上限**：C端用户对卡住、烂尾零容忍，v1 先做线性流水线学状态设计，而不是先炫拓扑。
3. **恢复能力是刚需**：C端机器会休眠、WSL 会重启、OOM 会杀进程；只要状态设计坚持"持久态归磁盘、瞬态归内存"，恢复是顺手得到的，不额外花复杂性预算。

### 1.4 本机运行时的四个推论（第 4 条含修正）

1. **磁盘是唯一持久基底**：制品和状态天然落盘；事件溯源和 checkpoint 落本地。磁盘优先的设计让恢复成为自然结果而非附加机制。
2. **CPU/内存封顶并行度，fan-out 是本机经济问题**：多实例并行 = 多个 dsh 进程各占一份内存，薄运行时需要本地并发上限（信号量级机制）；composer 结构粒度决策的输入事实里显式包含本机资源档位（[ADR-010](./decisions.md#adr-010)）。
3. **工作区即共享状态，是本机方案最大的坑**：agent 直接工作在真实项目上是对云端沙箱的差异化优势（验证真实工具链），但并行节点同写一个 workspace 就是数据竞争——由此展开第 7 章的整个工作区拓扑设计。
4. ~~本机放大验证不对称~~（**已修正，见 [ADR-003](./decisions.md#adr-003)**）：本机对验证体系的真实红利只有两条，且都是**质量理由**而非成本理由：**信号保真**（验证跑在用户真实工具链和真实环境上，对应"验证信号的质量决定系统上限"）与**数据本地性**（代码不出本机）。

---

## 2. 公理层（推不动的五条）

1. **可靠性来自结构，不来自模型**——单 Agent 三死穴：串行化、自我验证偏误、无持久状态。换更强的模型修不掉。
2. **协作的本质是状态流动**——Agent 之间无共享心智，只有制品；上下文是有界信道。
3. **验证不对称是闭环的燃料**——检查比生成便宜；验证信号的质量决定系统上限。
4. **图 = 过程知识的显式编码**——你只能调度、审计、优化你能表示的东西。
5. **可组装的简单化**——最小充分结构是经济决策（token 成本 × 失败面 × 归因难度），不是能力炫耀。

三死穴与三张设计视图的对应（第 4 章）：

| 死穴 | 对应视图 |
|---|---|
| 串行化 | 任务图（分解与并行） |
| 自我验证偏误 | 团队图（谁验证谁——验证独立性只能表达为边） |
| 无持久状态 | 状态图（可回放、可分叉、可恢复） |

---

## 3. 架构决策 D1–D3

### 3.1 D1 · 节点唯一形态 = preset；运行时是可替换的执行基座

节点是 Agent 级执行单元（S=(A,R,E,Π,x) 中的 A）；技能、MCP、插件是节点内部的资源（R），不是节点。

统一形态买到：

- 一份契约（Node Spec 全系统只有一种）；
- 一个调度缝：每个节点 = 一次 headless spawn，job 文本恒为单个 argv 元素；承载会话的运行时按 run 设默认并支持逐节点覆盖与运行中热切换（`dsh`、`codex` 或 `agy`，[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041)），差异收在运行时适配器——探测、模型目录、argv 映射三件事，调度/预算/事件/契约不分叉；
- 天然的事件溯源状态；
- 可分发的目录单元：node-spec.yml + preset.yml + node.patch.yml。官方 preset 随包直接读取（升级 Lura 即升级），用户目录 `<home>/presets/` 是覆盖层——同 id 的定制副本优先、安装后未改动的官方副本由随包接管（[ADR-036](./decisions.md#adr-036)）。

边界处理：

- **人工门禁 = 边上的 interrupt**，不是节点；
- **确定性步骤 = 极简模式 preset 包装**，不为它发明第二种节点形态。

**图也是制品**：图文件与 preset 目录同为数据分发的单元——内置图随包出厂，用户图注册进 `<home>/graphs/`（`graphs register`、`graphs save` 或图工坊定稿，详见第 6 章）。

### 3.2 D2 · 复杂性预算的花法

D2 是一条**复杂性选址**原则，不是"少做功能"原则。前提判断：这个量级的系统，总复杂度不会消失，只能选择放在哪；放在哪不是风格问题，是经济问题——按公理五，复杂性的价格是 **token 成本 × 失败面 × 归因难度**。

**花（复杂性产生回报）**：

- Node Spec / Artifact Contract 的字段设计；
- 证据伴随要求、失败路由的声明语义；
- State schema、事件溯源、checkpoint、归因设计；
- preset 质量（内环完成标准、测试节点设计）。

**不花（复杂性只产生风险）**：

- 节点种类爆炸（差异用 preset 配置表达，不加新节点形态）；
- 花式拓扑（v1–v4 只保留线性、并行、反馈三种形态）；
- 框架抽象层（运行时只有六项资产）；
- 产品层重造底层已解决的机制。

**铁律**：dsh 能做的、git 能做的、原生仓（docker/registry/包仓）能做的，**不暴露到产品中解决**。（战例见 [ADR-001](./decisions.md#adr-001)、[ADR-002](./decisions.md#adr-002)、[ADR-004](./decisions.md#adr-004)。）

### 3.3 D3 · 编排层自持，运行时刻意做薄

节点形态统一 ⇒ 运行时 500 行级：依赖调度 + 事件溯源状态 + 条件边 + fan-out + interrupt + 幂等重试。

六项框架无关的可迁移资产：state schema、checkpoint、conditional edge、fan-out、interrupt、幂等重试。

图语言的表达力上限 = 六项资产，多一种构造不进产品（防"工作流引擎深渊"：条件嵌套、定时器、人工任务队列——Airflow/Temporal 的老路）。

---

## 4. 设计视图：三张图

| 视图 | 回答 | 要点 |
|---|---|---|
| **任务图** | What & When | 分解与依赖；默认路径任务图的第一个节点是 composer（结构粒度经济决策，[ADR-010](./decisions.md#adr-010)） |
| **团队图** | Who 验证 Who | 分配/委托/监督/验证是边——验证独立性只能表达为边 |
| **状态图** | Where & 进度 | 计划与实际分离（偏差即失败所在）；可回放、可分叉、可恢复 |

在本设计中三张视图的物理落点：

- 任务图 = 图制品（graph-as-artifact，第 6 章）；
- 团队图 = 图中的节点分配与验证边（测试节点的接线纪律，第 11 章）；
- 状态图 = bare repo 分支图 + artifacts 制品树 + 事件日志（第 7、12 章），mainline 前进轨迹 = "实际"，图制品 = "计划"，偏差可见。

---

## 5. 需求拆解与产品形态

产品消费形态：用户给一个任务（或选一个内置图），运行时在本机把图跑完，交付 mainline ref + 证据报告。C端默认路径下用户不感知"图"的存在。

载体项目（能力长在这里）：开发流程闭环，每个节点一个 preset——**需求 / 架构 / 编码（多实例并行）/ 测试 / 部署** + 薄协调层。

---

## 6. 图模型（graph-as-artifact）

### 6.1 图是数据，不是代码

图是一份声明式制品（JSON/YAML），有版本身份，像任何制品一样可分发、可审计。所有图共用执行路径。普通开发首选 `code-loop`，单步改动或独立核验可用 `code-single`、`verify-single`。不指定图时仍由 composer 制订初始计划。下方用重型并行图 `dev-flow` 示意图语言，实际出厂版本见[内置图](../graphs/)。

```yaml
graph: dev-flow@1.2.0            # 图有版本身份
description: 端到端交付流水线：需求→架构→并行编码→测试→部署，含部署前人工门禁与测试红回环   # 可选人读元数据（2026-09-24 增补，见下）
nodes:
  requirement: { preset: req-analyst@2.x, produces: [spec] }
  architecture: { preset: arch@1.x, consumes: [spec], produces: [arch] }
  coding:      { preset: coder@3.x, consumes: [spec, arch], produces: [patch], fanout: {source: arch, count: work_packages} }
  testing:     { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  deploy:      { preset: deployer@1.x, consumes: [patch, test-report], produces: [deploy-record] }
edges:
  - { from: requirement, to: architecture }
  - { from: [requirement, architecture], to: coding }
  - { from: [requirement, coding], to: testing }   # fan-in：from 集合并集须覆盖 to 所需；git 信道在消费者检出合并
  - { from: [coding, testing], to: deploy, when: verdict:green }   # when = 环出口谓词（v2，ADR-007）：生产者最新 verdict 非 green 则边不满足
failure_routes:
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
  - { node: coding, on: exhausted, goto: architecture, with: [failure-evidence], max: 1 }
interrupts:
  - { edge: testing->deploy, on: manual-confirm }   # v4，ADR-009：人工门禁；env-changed 词汇预留（运行时永假）
retry:
  coding: { max: 2, on: [crash, contract] }
```

**运行时从 v1 就是通用图执行器**——500 行的调度器本来就是"拓扑排序 + 条件边 + fan-out"，它不关心图长什么样；v1 的"线性流水线"以图数据出厂，不为它写一行专用代码。v2–v4 增加的是图语言特性（反馈环、并行、interrupt），不是执行器内核；v5 增加的是组合节点。

**`description` 可选根字段（2026-09-24 增补，用户指派）**：一句话人读的图用途/适用场景，**与图文件一体存放**（不设旁车文件——用户拍板否决 sidecar 形态）。纪律：①**零执行语义**——调度、静态验证、路由、事件推导一律不消费，`GraphDoc` 透传，图身份（name@version）与执行契约不因增删它而变（图不为此 bump 版本）；②非空字符串，缺省合法（既有图零改动继续合法），parse 层拒空串/非串（防拼写静默，与全 schema 同纪律）；③读面（web 图库清单/预览、发起表单图下拉）供出，缺省诚实缺席不造摘要——与 preset 侧 `preset.yml` name/description 同一人读元数据哲学：节点级元数据挂 preset 目录，图级元数据挂图文件本体。

### 6.2 加载时静态验证（第零道验证）

跑图之前做纯确定性检查，**检查一张图比运行一张图便宜几个数量级**，坏图在消耗一个 token 之前就该被拒：

- 每条边的类型兼容（fan-in 边取 from 集合各生产者 produces 的**并集** ⊇ 消费者 consumes 所需；同一 from 集合内两个生产者产出同类型 = 输入来源歧义，拒绝）；
- 无孤儿节点（不可达 / 无出口）；
- 每条 failure_route 指向存在的节点；
- 反馈环规则（v2，[ADR-007](./decisions.md#adr-007)）：数据流边（edges）仍必须 DAG；**环只允许由路由边（goto）闭合**——路由触发节点经数据边可达 goto 目标即成环；**成环路由必须声明 `max`**（反馈预算，正整数，终止性由图数据声明）；**环内节点离开环的数据出边必须声明 `when` 出口谓词**（词汇 `verdict:green|red`，求值于边生产者的最新 verdict——红时不前进、沿路由回修，绿时出口满足）；**带 `when` 的边，from 成员中至少一个须是某条 verdict 路由的触发端，否则加载拒绝**（无 verdict 事实的边求不了值）；
- interrupt 规则（v4，[ADR-009](./decisions.md#adr-009)）：interrupts 只能挂数据边 leg（`a->b` 引用须存在，不得引用路由 goto）；`on` 封闭词汇 `manual-confirm`（生产）/ `env-changed`（预留：解析合法、运行时永假，与 conflict 在 v2 的先例同型）；同边重复声明拒绝；与出环边 `when` 谓词允许共存（求值序：when 先、gate 后——边满足才谈得上派发）；
- 节点声明的环境要求（如须有 docker daemon）在本机检查；
- 校验错误全量收集后一次报出，逐条带节点或边的定位，不遇错即停。

### 6.3 可编排的安全性从契约来，不从机制来

- **边的合法性 = 类型兼容**：Node Spec 声明 consumes/produces 制品类型，构图时边只允许连接类型兼容的两端——接线就是类型化操作，"谈不拢不接线"。
- **执行时零新增**：图语言表达力上限 = 六项运行时资产。

### 6.4 编排的两个来源，同一个消费接口

1. **用户显式选图**——`--graph <name|path>`：内置名（含版本 range）或本地图文件，用户已做决策，composer 不复核、不覆盖；显式选择之外不设第二种用户构图方式（改图 = 改数据文件；v6 起另有图注册处与独立构图会话，见本项增补与本节末）；**v6 增补（[ADR-011](./decisions.md#adr-011) 决策 4）：图注册处 `<home>/graphs/`（M21，v6 重排前为 M20，[ADR-012](./decisions.md#adr-012) 决策 4）**——命名注册的用户图与内置图走同一 range 解析（裸名取最高版本），内置名保留（注册拒重名，解析无遮蔽歧义）；resume/confirm 图回查扩展到注册处（已注册图免重传）；「改图 = 改数据文件」语义不变（注册处里就是数据文件）。既有 run 可在安全边界用 `resume --graph` 显式提交新修订，见 §6.5 与 [ADR-037](./decisions.md#adr-037)；
2. **组合节点（composer）**——默认路径（无显式图）任务图的第一个节点，本身也是一个 preset 节点：读任务 + 读可用 Node Spec 清单（每行带用途说明与吃进/产出）+ 读可用图清单（每行带 description 与文件路径），按**先需求成立性、再交付充分性、后 token 成本 × 失败面 × 归因难度**的次序做结构粒度经济决策，产出图制品 + 决策记录制品（routing-decision：选中形态、四维权衡理由、否决项）；拿不准时向结构更多的一侧取。v5 定稿见 [ADR-010](./decisions.md#adr-010)（2026-12-20 修订）：判据 = 纯模型判断（原则进人格，不设硬规则/打分表）；输入五信号——任务文本、Node Spec 清单、可用图清单（内置 + 注册处命名图并列，指针纪律不内联内容；文件全文兼作图文档 schema 的合格示例指针）、本机资源档位、run 级预算；执行 = 两段式（run 先跑内置单节点图 compose@1，图制品过同一套静态验证、决策记录过形式检查，通过后经 graph_adopted 事件冻结为执行图续跑；不合法 = contract 失败重试打回重写，重写文本带上次失败原因，exhausted = 诚实地板，无静默回退）；需求不成立时 composer 写拒绝记录、不产图，run 以 failed 终态结束并带出理由（ADR-010 决策 11）。

图与 preset 的来源：内置图随包出厂（`graphs/`），用户图经 `graphs register`、`graphs save` 或图工坊定稿进 `<home>/graphs/`；preset 目录随包出厂并直接从包里读取，用户目录 `<home>/presets/` 只承载定制与自定义 preset（同 id 用户副本优先，[ADR-036](./decisions.md#adr-036)）。图与 preset 都是随包或注册分发的数据，可版本化、可审计。

**v6 增补（[ADR-011](./decisions.md#adr-011) 决策 5）：独立构图会话（来源 2 的交互形态，M22，v6 重排前为 M21，[ADR-012](./decisions.md#adr-012) 决策 4）**——构图是 run 之外的轻交互会话（不设 run 内暂停形态，不动 interrupt 词汇）：会话多轮产图制品 + 决策记录、每轮过同一静态验证，定稿命名入图注册处；默认两段式路径原样保留；run 永远引用一张有身份的图（内置/注册/会话产物统一形态），纠偏重跑 = 改注册图再跑，自然闭合。

**run 修订（[ADR-037](./decisions.md#adr-037)）**：图只在一次派发及其全部在途实例收尾期间冻结。历史实例、分支、制品、事件与已接受图版本永久不可变。没有在途实例时，用户可经唯一入口 `resume --graph <name|path>` 提交新修订，failed run 必须同时传 `--retry`。当前图按修订号执行，未变节点定义且未受变化上游影响的有效成功结果复用，其余节点重跑；移除节点不阻塞终态。修订入口、复用口径与事件形态以 ADR-037 为准。节点级参数（运行时、模型、思考深度、token 上限、墙钟）不是图结构，可在 run 期间随时修订并从下一次派发生效，见 §6.5 与 [ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)。

**参数修订（[ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)）**：参数是派发事实。在途 attempt 按派发时的参数与运行时跑完；未派发的就绪实例、自动重试、人工续命与后续节点按修订后的参数与运行时派发。参数修订本身不使成功节点重跑、制品不失效、图版本不变。入口是 CLI `revise` / `resume --node-*` 与 Web run 页节点抽屉的「参数」卡（点节点即改）；supervisor 在每轮派发前应用，单写者不变。发起检查全图有效底座；续跑按收敛后的可派发范围检查，保留回环重臂、逐轨续命与图修订语义；派发前按该实例的最新选择复核环境与送图能力（[ADR-041 决策 6](./decisions.md#adr-041)）。

### 6.5 动态性四档阶梯

**定义/实例分离**：图里的节点是**定义**（静态数据）；运行里的节点是**实例**，**实例在输入边满足的那一刻才物化**（worktree + 进程）。"任务到了才生成节点"在物化意义上成立——没被路由到的节点定义永远不花一分钱。

| 档 | 能力 | 版本 |
|---|---|---|
| 实例数动态（图同构） | `fanout: {source, count}`——分解制品的结构化字段声明工作包，N 在节点首次就绪时解析（[ADR-008](./decisions.md#adr-008)）。**结构不变，基数是派发参数**（实例轨，不扩图） | v3 |
| 路由选择动态 | 走哪条**已声明的**边，由 verdict 现场决定 | v2 |
| 初始计划动态 | 组合节点产出图制品 → 静态验证 → `graph_adopted` 采纳为执行图 r1（两段式，[ADR-010](./decisions.md#adr-010)）。自动规划不修改已进入执行的 run。拒绝记录 → 诚实地板终态，不进执行 | v5 |
| 安全边界的显式图修订 | 没有在途实例时，用户经 `resume --graph` 提交经同一静态验证的新修订（[ADR-037](./decisions.md#adr-037)）。历史版本永久只读，语义未变且上游未变的成功结果复用，变化节点重跑，重试与路由预算跨修订累计。修订后定义未变节点的续跑与直接 resume 等价：未派发的就绪轨、未消费的回环路由、已确认的门禁与已放弃节点都按事件时序延续；规划段与 failed（无 `--retry`）拒绝修订。活跃派发期间不读新定义 | 现行 |
| 派发边界的节点参数修订 | 节点级覆盖（运行时、模型、思考深度、token 上限、墙钟）在 run 期间随时可改：supervisor 在每轮派发前应用，在途 attempt 不受影响，未派发的就绪实例、重试与后续节点用新参数与新底座。不产生图修订、不重跑已成功节点、不改图结构、不在失败时静默切换底座（[ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)）。入口是 CLI `revise` / `resume --node-*` 与 Web run 页节点抽屉「参数」卡 | 现行 |
| 执行中结构突变 | **永不做**——在途实例始终只跑单一修订，调度器不在派发中途插入或移除节点。结构变化只发生在图成为该修订执行对象之前，或全部在途实例收尾后的显式安全边界。这是薄执行器能守住的原因；节点参数不是结构，按上一行在派发边界修订 | — |

**不做子图**：图不能当节点，执行器不递归调用自己。跨 run 的编排（接力、持环、发散多验证）由会话层承担（[ADR-024](./decisions.md#adr-024) 决策 5、[ADR-026](./decisions.md#adr-026) 决策 3）。

---

## 7. 统一存储基座（一切皆 git + 原生仓）

### 7.1 bare 仓库：项目唯一状态层

**bare 仓库 = 只有"历史数据库"、没有工作区的 git 仓库**（约定 `.git` 后缀命名）。普通仓库 = 工作区（可编辑文件）+ `.git/`（提交对象和分支指针）；bare 仓库就是把 `.git/` 的内容单独拿出来，只有 objects 和 refs，纯"历史数据库"。GitHub/GitLab 服务端存的就是它。

选它做中心的理由：

1. **它天然是"纯状态"**：没有工作区就没有人能在里面误编辑，节点 agent 不可能"走进去改文件"——中心只接受提交对象和分支指针的读写，正好是图系统要的持久状态层角色。
2. **`git worktree add` 对 bare 仓库是标准用法**：所有节点工作区挂它下面，worktree 之间共享同一对象库——编码节点 commit 后，验证节点另一个 worktree 直接 checkout 该分支即见成果，零网络零产品机制。
3. **普通仓库做中心的坑**：git 不允许同一分支在两个 worktree 同时检出；且中心自带工作区就成了没人认领的可写区域。

### 7.2 目录布局

```
~/.dsh-orchestra/projects/<slug>/
  repo.git/                        ← bare 仓库：项目唯一状态层
    refs/
      heads/run/<id>/mainline      ← 代码信道：本 run 主线
      heads/run/<id>/<inst>        ← 代码信道：节点实例私有分支
      run/<id>/artifacts           ← 文件信道：append-only 制品树
      run/<id>/input               ← 用户任务输入快照（ADR-039）
        requirement-1/spec.md  coding-1/test-report.json  …
        .meta/requirement-1.json   ← 溯源 + 证据（运行时写，非生产者自述）
  worktrees/<id>-code-1/           ← 节点工作区：按需物化、用完回收
  worktrees/<id>-test-1/
  worktrees/<id>-deploy-1/
  events/<run>.jsonl               ← 事件溯源日志（按 run 分文件：多 run 并发同项目互不阻塞，R8）
  checkpoints/                     ← 运行期；run 终态归档进 artifacts ref
~/.dsh-orchestra/presets/         ← 用户层 preset：定制副本与自定义 preset（官方 preset 随包直接读取，ADR-036；.retired/ 放带唯一位次的备份）
~/.dsh-orchestra/graphs/           ← 图注册处（v6/M21，ADR-011 决策 4）：命名注册的用户图（与内置图同一 range 解析）
~/.dsh-orchestra/caches/           ← 共享缓存目录，运行时只做限额 LRU 回收、不往里写
本机 docker daemon                  ← 二进制原生仓（镜像带 run label）
```

### 7.3 入口：base 的两种同级来源

- **现场模式**：用户给 repo URL，首次 clone 进项目级 bare 仓库，之后每次 run 只是 fetch + 从 ref 出芽；
- **本地项目模式**：运行时对用户项目做 `file://` 本地 clone（秒级、硬链接），base = 其 HEAD commit。

**run 基线语义（[ADR-014](./decisions.md#adr-014)，2026-09-06）**：每次 run 启动前先对项目 bare 仓做**源同步**（`git fetch origin +refs/heads/*:refs/heads/*`——`--bare` clone 不写 fetch refspec，必须显式指定；不 prune，`run/*` 内部 ref 不在 origin 广告中天然不动；本地路径源零成本，URL 源失败诚实报错，不静默用旧基线）；base = `--base <ref>` 显式指定（分支名 / commit / 内部 mainline ref 均可，rev-parse 校验）缺省 = 同步后的 HEAD。基线新鲜度是 run 启动时点的确定性行为，取代「init 时快照 + 用户手动 push 进 bare 仓」的旧事实。

**golden（用户项目本体作为运行时概念）已砍掉**——决策与理由见 [ADR-001](./decisions.md#adr-001)。golden 降级为入口，不再进运行时宇宙；**未提交变更默认不参与本次 run**，检测到即警告"这些变更不参与本次运行"（脏状态从机制问题降维成一句警告；不做显式快照，半成品先 commit，§16 第 1 项）。

### 7.4 并行与合并（git 原生）

- **并行**：编码实例各自 worktree + 私有分支（从 mainline 出芽），写域隔离天然成立；
- **基线钉死**：run 启动时把 base commit 写进任务图状态，所有并行分支同源；
- **合并**：fan-in 的物理动作就是 git merge，在部署/测试节点的检出里直接试合并（新 git 有 `merge-tree` 干跑检测；旧版本试合并后 abort，效果等价）。v3 语义定界（[ADR-008](./decisions.md#adr-008)）：试合并发生在**消费者派发时**——多 git 信道生产者时消费者从 base 出芽后按边 from 序逐个 `merge --no-commit`（顺序确定），干净则以合并提交收尾，任一冲突 `merge --abort` 且**不 spawn 消费者**（交付动作失败，非节点失败）；单 git 生产者退化为从其分支出芽（v1/v2 行为等价）；
- **冲突不是产品机制，是图上的行为**：条件边 `conflict → 冲突解决任务（agent 在自己 worktree 解冲突、提交合并）→ 重新验证 → 继续部署测试`。v3 落地形态（[ADR-008](./decisions.md#adr-008)）：解决节点收到**冲突现场直送**（其多生产者检出 merge 不 abort——冲突标记与合并现场留在 worktree，agent 就地解冲突提交）；解决产物**回注**下游输入解析（解决节点注册后，消费者对该类型的 git 信道输入改指其合并分支，否则重合并必再冲突）；
- "接口先行"（架构节点先把共享类型/接口提交进 base，各实例对冻结接口编码）保留为架构节点的质量要求，**不是**合并机制。

### 7.5 交付出口

交付 = **mainline ref + 证据报告**（分支名、commit 范围、通过的验证）。交付物进入用户仓库分两步，边界 = **产品自动化事实物化、不代决语义合并**（[ADR-015](./decisions.md#adr-015)，2026-09-06）：

1. **物化（`fetch`，[ADR-015](./decisions.md#adr-015) 修订 [ADR-014](./decisions.md#adr-014) 借道形态）**：把 `refs/heads/run/<id>/mainline` 物化为用户工作副本的**同名分支**（不强制、不触碰用户任何既有 ref 与工作区）——分支起点即 run 基线，分叉在结构上不可能；同名分支已被用户移动时诚实拒绝不覆盖。同步目标自动推导不变（本地路径源即用户工作副本，远程源界面显式提供并按项目记忆；web 按钮即此命令）。
2. **集成（显式动作，两种传输形态同一语义：merge commit 为集成线、可整体 revert、人审 diff 为闸门）**：
   - `merge`（本地出口）：物化 + 合入**目标分支（缺省 main，`--branch` 显式可选）**——缺省与 base 同源对偶（run 从 main 起跑 → 交付合回 main），不借道当前检出分支（v1 形态的残留，2026-09-06 用户实测纠偏：在功能分支上点按钮结果合进功能分支，与主干闭环自相矛盾）；目标非当前检出分支时先 `git checkout <目标>`（工作区不干净挡路 = 诚实停摆给指引，检出后驻留目标分支）；随后 `git merge --no-ff`；冲突 abort + 手工指引诚实停摆（不代决，退出码 1）；web 合并钮旁展开分支清单改目标（渐进披露，缺省零点击）。**按 `--into` 仓库有无 origin 分流（[ADR-018](./decisions.md#adr-018)，2026-09-08）**：无 origin（纯本地）形态不变——只有一个 main，合入 main 即集成完成；有 origin 方向反转——检出 `run/<id>/mainline`、本地 main 合进 run 分支（测试集成在 run 分支上），main 只由远程 PR 合入 + `git pull --ff-only` 写入（本地与远程两个 main 都可写 = 同一合并执行两次、SHA 必不同，结构性分叉）；显式 `--branch` = 逃逸口（尊重 + 分叉警示）；web 按钮文案随分流；
   - `pr`（托管出口，**按项目源形态分流，[ADR-022](./decisions.md#adr-022)**）：本地路径源 = 现形态——物化 + 刷新 origin（基线落后警示）+ 从 `--into` 副本 `git push origin run/<id>/mainline` + 副本内 `gh pr create`；**URL 源 = 镜像直推，免 `--into`**——推送直接从镜像仓发 origin（镜像 origin 即托管仓），`gh pr create --repo <owner/name>` 在**镜像仓内**运行（`pr create` 即便带 `--repo` 也会 shell 到本地 git 探测上下文——非 git 仓 cwd 即 fatal；bare 镜像上下文齐备：origin 即托管仓、run 分支在本地。只读面 `pr list --repo` 的无上下文形态不可外推，2026-09-24 真机实测纠偏），分支落托管仓即物化（URL 源的用户可见命名空间 = 托管仓本身，fetch「同步到本地」降为可选出口）。两形态共同护栏：缺 gh / 无 origin / 非 GitHub 形态（githubSlug 不适用，如自建 GitLab、file://）/ 失败 = 诚实报错并给出等价手工命令；URL 源形态下显式传 `--into` = 诚实拒绝不静默忽略。**推远程默认不做、明示才推**——pr 是显式命令，fetch/merge 零网络（C端应有的默认，也与用户 Git 纪律同构）。

**run 起点缺省 = main（显式展示，非隐形协议）**：`--base` 缺省从「镜像 HEAD」改为 `main`，解析结果在 run 启动输出打印（`base: <ref>@<sha10>`），web 发起表单缺省选中并显示；镜像无 main 且未显式指定时诚实拒绝。统一心智 = 主干开发：run 基于 main 起跑 → 产出分支 → 集成 = 该分支合入 main（本地 merge 或平台 PR）。

**裁决依据面（D-14，2026-09-06）**：合入决策的信任支点是**独立验证结论**，不是用户重做代码审查——diff 视图明确不做；也不加「完成自述」制品（tester 的 summary 够裁决）。验证结论必须上浮到决策发生的地方：verdict 比特已在 `contract_checked` 事件（v2 起路由推导源），summary 全文在登记树的 verdict 制品（`test-report.json` 契约：green/red + 一句话结论、red 时失败要点）——上浮路径 = ① web 图节点结论角标 + 节点注意力卡（§18）；② CLI 交付报告头部 verdict 一节（终端没有可点的图，报告是对应面）。载体定位从图数据反查（`verdictOutputOf` 查表，spec 数据驱动），summary 从登记树 `git show` 纯读（不变量 5：制品内容不走事件流）；图不可回读（显式路径图 / preset 缺失）时诚实缺席，不猜测。

### 7.6 回收（细则 v4 定稿，[ADR-009](./decisions.md#adr-009) 决策 6）

- run 终态清 worktree；
- ref 分层保留：成功 run 保留 `run/<id>/mainline` + `run/<id>/artifacts` + `run/<id>/graphs` + `run/<id>/input`（交付历史、图版本、原始输入与证据，长期保留），实例分支 gc 时清（已并入 mainline，无独立价值）；失败 run 全量保留最近 5 个（归因价值），更早整 run 清（含 mainline）；
- 镜像按 label prune：label 规范 `org.dsh-orchestra.run=<runId>`，gc 清该 label 且 run 已终态（或查不到事件日志）的镜像（不碰用户自己的镜像；镜像=缓存可重建，不设跨 run 保留）；
- 共享缓存（`~/.dsh-orchestra/caches/`）默认限额 10 GiB，超限按 LRU 清到限额下，可配置覆盖；
- gc 动作明细输出，支持 `--dry-run` 预览（动 ref 必须可预览）；
- worktree 共享 .git 对象，代码不重复；磁盘大头是各 worktree 依赖目录。

### 7.7 节点不感知 repo 布局

preset 看到的是自己 worktree 里的检出 + `inputs/` 里的物化文件，仅此而已；repo 内部 ref 结构是运行时的私有实现。这条保住节点的可移植性——preset 不绑死在任何存储布局上，换个运行时照样跑。

### 7.8 项目源的 git 前提

项目源必须是 git 仓：本地路径先探测，非 git 目录直接拒绝并报出路径；URL 源走 `git clone --bare`。

---

## 8. 节点间交付协议

### 8.1 总原则

**prompt 只传指针，制品走文件和 ref；运行时是唯一搬运工，任何 agent 不触碰别人的工作区。**（公理二：节点间无共享心智，上下文是有界信道。）

三个角色的分工是刚性的：

- **生产者**只在自己的工作区里按约定写产物（preset 内置纪律，它不知道下游是谁）；
- **运行时**是唯一搬运工：收集 → 契约验证 → 登记（打身份）→ 物化到消费者；
- **消费者**只在自己的工作区/检出里看到输入，job 文本里只有指针。

交付因此天然可审计（每次搬运是一个事件）、可回放（制品不可变）、可归因（谁产的、验过没有、给了谁，全在日志里）——这三个性质是这个分工的自然结果，不是额外功能。

### 8.2 双信道（同一 git 对象基座）

| 信道 | 制品类型 | 物理形态 | 交付动作 |
|---|---|---|---|
| **git 信道** | 代码变更（patch） | bare repo 里的 ref | 消费者的 worktree **从该 ref 出芽**——代码的交付不是一个文件，是下游工作区的起点状态 |
| **文件信道** | 规格、报告、部署记录 | `run/<id>/artifacts` ref 上的 blob | 运行时物化到消费者工作区的 `inputs/` 目录 |

**文件信道并入 git 对象库**（决策理由与收益见 [ADR-005](./decisions.md#adr-005)）：git 对象库本身就是内容寻址存储（blob sha = 内容哈希、对象不可变、自动去重），单独建制品库等于重发明 git objects。文件信道与代码信道在**存储层合并为同一个 git 对象库**，只在**契约层**保留"文件形态 / ref 形态"的类型区分。

`run/<id>/artifacts` 这个 ref 指向一棵**只增不减的提交树**：每次登记 = 在这条 ref 上追加一个 commit（parent = 上一个 tip），运行时是唯一写者，串行追加无并发问题；整条 ref 的提交历史就是登记日志。

### 8.3 四元组的物理化

- **内容**：blob（内容寻址，git hash）或 git ref，二选一，由制品类型声明；
- **地址**：树内路径 = `<生产实例>/<文件名>`（如 `coding-1/test-report.json`）。类型名是共享词汇——多节点产出同类型是图得以组合的前提；树路径是物理坐标——git 树是 path→blob 单值映射。地址必须是制品身份 `(类型, 生产实例)` 的单射：实例名在 run 内唯一、每次 attempt 即新实例且只登记一次，故**一个树路径至多一个登记写者，run 内任何覆写在构造上不可表达**。node-spec 静态校验补充：同一 spec 内两个 file 输出不得同 basename（同 basename = 同地址）。（实例命名空间为 M3 用户级实测修正：早期平铺 basename 曾使一节点的证据被另一节点产物同径静默覆写）**2026-09-18 修订（多文件输出）**：file 输出可声明 `multiple: true`——path 指向工作区内目录，类型制品 = 目录顶层常规文件集（不递归、≥1 个；缺失/空目录 = 契约缺），树地址扩为 `<生产实例>/<目录名>/<文件名>`（如 `ux-1/screenshots/home.png`）。目录前缀本身即命名空间，一个树路径至多一个登记写者的单射不变量不变；静态校验补充：单文件输出的声明路径不得落在 multiple 输出目录内（防同一工作区文件被两地址双重收集）。结构面按契约限单文件：fanout source、graph 制品、verdict 载体。
- **溯源**：`.meta/<实例>.json`——`(run, node, attempt, preset 版本, 输入引用集 type:实例)`，**由搬运工写，不是生产者自述**（agent 声明自己的出身没有证据价值）；
- **证据**：契约里声明**伴随要求**——如 `patch` 类型必须附带 `test-report` 引用才允许登记（内环绿的证明），缺证据 = 交付不成立；
- **版本身份**：`(类型, blob sha, 登记commit)`，写一次不可变；重试产出新版本（新实例命名空间），永不覆盖——回放、分叉、恢复全部免费。

### 8.4 五步交接时序

```
① 生产者内环收敛（自测绿）
② 运行时按 Node Spec 的输出约定收集：
     输出约定校验（存在性、证据伴随、verdict 载体 JSON）、输出集完整性 —— 全部确定性检查，零 token
     （git 信道产出的非空性对照 **run 起点**：产出须携带相对任务起点的真实变更。
       2026-09-06 修订：原实现对照出芽基线[上游生产者分支 tip]，会把传递面生产者
       ——消费上游分支、偶发自有提交——的稳态安静轮[零自有提交]误判为契约失败；
       对照 run 起点后「你交上来的东西相对任务起点有没有真内容」语义自洽，
       对从头生产的节点两种对照等价。代价：中段传递型节点零贡献不再被本条捕获，
       兜底 = 下游契约、verdict 与交付审阅）
③ 登记：artifacts ref 追加 commit（内容=blob sha，版本身份=commit，.meta/ 写溯源证据）
④ 调度推进：文件信道物化到 inputs/；git 信道为消费者出芽 worktree
⑤ 消费者 job 文本 = 任务框架 + 输入指针清单
     （"spec 在 inputs/requirement-1/spec@a1b2.md，代码起点是 run/r1/code-1"）
```

第⑤步是有界信道的执行纪律：**prompt 永不内联制品内容**，大规格、长报告一律以文件形态在场，dsh 自己有 fs 工具按需读。哪部分进 prompt、哪部分留在文件里，是 preset 设计问题，不是运行时机制。

### 8.4.1 用户任务输入快照（ADR-039）

用户输入与节点间制品共用 Git 对象库，但入口独立。Web 发起的每个新 run，以及带附件或使用 CLI 任务文件的 CLI run，在 `refs/run/<id>/input` 保存一个无父 commit，根树为 `.gitignore`（内容 `*`）、`task.md`、`manifest.json` 与 `files/*`。`run_started.task` 保留读面与 job 重组所需原文，`run_started.input` 保存 commit SHA；旧事件缺省表示纯文本输入。快照校验在发起登记处完成一次：commit/树形态、manifest v1、任务一致、路径闭集、blob 存在与大小、媒体类型、数量与总量。此后下游信任该登记，不在每个节点重复验证。

每次 attempt 把快照完整物化到 worktree 的 `.lura-input/`，与上游 `inputs/` 分离。job 列出 manifest 与每个附件的相对路径、大小、类型和独立说明，二进制与长文本不内联。输入目录的忽略规则降低误提交概率；交付 diff 守卫仍拒绝被强制提交的 `.lura-input/`。附件是材料而非指令，不能覆盖 preset、系统提示或完成标准。

Web 草稿使用 IndexedDB 保存字节，提交时以 multipart 一次上传并创建快照，服务端流式落临时文件后写入对象库。失败保留草稿；成功发现 run 后清理。图片由运行时原生路径接收，普通文件通过路径读取；有原生图片且任一涉及底座不能保证送达时阻止发起，文本模型节点不得声称已查看图片。详细上限、格式、草稿、读面与回收见 [ADR-039](./decisions.md#adr-039)。

### 8.5 类型系统与版本兼容

- 制品类型 = 图的函数签名（裸类型名）；构图时边做类型检查（§6.2），运行时不再重复验证——**信任边界在登记时刻**，验证过一次，下游直接消费，双重验证是浪费；
- 类型的内容格式由生产者 preset 的 completion 约定，字段只增不改是 preset 作者的纪律——老消费者读新制品不断线。

### 8.6 边界情况

- **部分交付**：一次 attempt 的输出集**原子生效**——要么全部有效登记，要么整体按 failure_routes 路由，不存在"半个交付"在图上流动；
- **验证失败也是失败**：第②步不过 = 生产节点失败，验证错误本身作为证据回路由；
- **fan-in**：git 信道多生产者 = 多 ref，消费者检出时 git 原生合并；文件信道 = 多输入引用集，无特殊机制。

---

## 9. 二进制处理

**二进制不过图，图上只过记录**（[ADR-006](./decisions.md#adr-006)）。镜像、安装包、编译产物留在各自的原生仓（docker daemon、包仓），运行时不存 blob、不做 digest 寻址；过图的只有文本记录。

- **记录**：部署节点产出 deploy-record，如实写入产物清单（`digest_or_path`）与对 test-report 的引用；`.meta/*.json` 记录 run/node/attempt/preset 与输入引用集，溯源与其他文件制品同一条路（§13.2）。
- **镜像**：部署节点在本机 docker 可用时才构建，并打 label `org.dsh-orchestra.run=<runId>`；不可用或不适用就跳过并如实记录。gc 只回收带本产品 label、且 run 已终态或查不到事件日志的镜像（§7.6）。
- **产物与缓存**：worktree 内的构建产物随 worktree 回收；共享缓存 `~/.dsh-orchestra/caches/` 的限额与回收见 §7.6。
- **纪律**：docker build 默认不可完全复现，deploy-record 记录的 digest 只对应这一次构建，要强绑定靠部署 preset 的可复现构建纪律。节点需要 docker 时在 Node Spec 的 `environment` 声明（`requires` 在图加载时查 PATH，`daemons` 在 run 前探活），缺了不等跑到一半。

---

## 10. 调度与失败处理

### 10.1 状态是推导的，不是存储的

磁盘上只有 events.jsonl；"某节点现在什么状态" = 对事件日志做 fold。崩溃恢复 = 重放日志重建调度器状态，不需要专门的 checkpoint 协议——这是"事件溯源状态"六资产的确切含义。

### 10.2 节点实例状态机

每状态迁移都是一个事件：

```
pending ──输入边满足──→ ready ──资源槽空闲──→ running ─┬─契约验证过──→ succeeded
                                                        └─否则────────→ failed
任何状态 ──run级取消──→ cancelled      failed ──有重试额度──→ ready(attempt+1)
```

### 10.3 派发循环（运行时的心脏）

```
while run 未终态:
    ev = 等待下一个事件（子进程退出 / 制品登记 / interrupt / 超时）
    for n in 图中节点: 输入边全部满足 → pending→ready
    for n in ready 且资源槽有空位:
        物化全新 worktree + 拼装 job 文本 → spawn dsh headless → running
    子进程退出 → 收集输出 → 契约验证 → 登记或标失败
    评估条件边 → 路由（goto 的节点回 ready 队列）
    无可运行且无在运行 → run 终态
```

### 10.4 关键区分：节点失败 ≠ 路由事实

| | 节点失败（infra） | 路由事实（verdict） |
|---|---|---|
| 含义 | 节点**没干完自己的活**：进程崩、超时、内环不收敛、产物缺证据、契约验证不过 | 节点**干完了活**，结论是负面的：测试节点产出合法 test-report，内容是"红" |
| 处置 | 重试 / 升级路由（10.5） | **不是失败**——沿声明的条件边把证据带回生产节点（v2 已落地：`with` 载荷按路由触发端最新登记实例物化进 goto 节点的 `inputs/`，生产节点带证据修复，不盲修） |

测试节点报"代码有 bug"是它**成功交付了验证结论**。把两种混在一个"失败"里，反馈闭环和故障处理就会搅在一起不可归因。

**条件边求值器（v2，[ADR-007](./decisions.md#adr-007)）**：声明式谓词、封闭词汇、supervisor 内纯函数求值（插件零参与）——

- 路由谓词（`failure_routes[].on`，挂边或挂节点由谓词决定）：`verdict:red`（挂边，引用边 `to` 端交付红 verdict）、`kind:<crash|timeout|contract|budget-exhausted>`（挂节点，升级时刻求值）、`exhausted`（挂节点，重试耗尽）、`conflict`（挂边，v3 起由**消费者派发时的 fan-in 试合并**生产——试合并冲突即触发，消费者不被 spawn、不消耗 attempt；词汇 v2 已预留，图语言零改动）；
- 出口谓词（正向边 `when`）：`verdict:green|red`，求值于边生产者最新 verdict（**v4 细化，[ADR-009](./decisions.md#adr-009) 决策 9**：有 verdict 事实的成员全体满足、无 verdict 的成员不参与、至少一个成员有 verdict——fan-in 出环边如 `[coding, testing] -> deploy` 中非验证生产者对验证结论没有发言权；适用于所有带 when 的边，from 成员无 verdict 路由触发端即加载拒绝，见 §6.2）；
- 词汇统一：图数据与 `routed` 事件记同一谓词原文（`routed on=verdict:red`）；v1 的 `on: fail` 词汇废除；
- 反馈预算：成环路由必填 `max`；触发超限 ⇒ goto 节点按升级路由处置（节点作用域路由或诚实地板）；
- verdict 的执法以路由声明为界（[ADR-026](./decisions.md#adr-026) 决策 2）：图为该节点声明了 verdict 路由，才解析并执法——red 沿路由回修；反馈预算耗尽后按 goto 节点的升级路由处置，没有可用升级路由才 run 终态失败。未声明路由的图不解析 verdict，red 是制品事实，run 照常 delivered，裁决权在发起方。

### 10.5 失败处置矩阵

图数据里每个节点声明 `retry: {max, on}` 和 failure_routes，处置全部是**查表路由**，运行时零智能：

| 失败种类 | 判定 | 处置 |
|---|---|---|
| 进程崩 / dsh 非零退出 / 挂死超时 | 运行时观察 | 重试：全新 worktree、attempt+1、新分支——**两次 attempt 之间零共享状态**（脏工作区重试是假证据头号来源） |
| 内环不收敛（token/时间预算耗尽） | 预算上限 | 是否重试由图的 `retry.on` 声明：含 timeout / budget-exhausted 才重试（全新 worktree、attempt+1）；内置图默认不重试超时——同样的预算重跑大概率同样撞墙，代价却是整次翻倍。重试耗尽或不可重试后按 failure_routes 路由到别的节点（如回架构节点），路由携带失败证据 |
| 升级时刻的失败种类定向 | 重试耗尽或不可重试后查路由表 | `kind:<k>` 路由特异优先于 `exhausted` 泛化路由（[ADR-007](./decisions.md#adr-007)：升级时刻单查表点，不与 retry 白名单竞争） |
| 反馈环不收敛（路由 max 用尽） | 路由触发次数超图声明预算 | goto 节点按升级路由处置（节点作用域路由）；未声明则 run 终态失败（诚实地板） |
| 契约验证不过（输出约定/证据缺失） | 收集时确定性检查 | 视为节点失败，验证错误本身作为证据回路由 |
| fan-in 合并冲突 | 消费者派发时试合并（`merge --no-commit` + abort，[ADR-008](./decisions.md#adr-008)） | conflict 路由 → 冲突解决节点（冲突现场直送）→ 解决注册回注下游输入 → 重新验证 |
| 重试耗尽且无路由 | — | **run 级终态失败**：下游全部 cancelled，mainline 不前进，事件日志留下完整归因（哪个节点、第几次尝试、什么证据），给用户可读的失败报告。用户可显式续命（`resume --retry` / Web「继续执行」，[ADR-034](./decisions.md#adr-034)）：保留兼容当前图的已完成节点与制品，给失败轨各追加一次尝试。也可用 `resume --graph --retry` 同时提交图修订，见 [ADR-037](./decisions.md#adr-037) |

**诚实地板：图上没声明过处理方式的失败就是终态失败**——运行时绝不即兴发明处置。这保证可归因性，也逼着构图者（人或组合节点）把失败路径想清楚。

### 10.6 幂等与崩溃恢复

- **单写者由 run 级锁构造性强制（2026-09-10 增补）**：每个 run 至多一个 supervisor 进程——写者入口（run / resume / confirm / confirm --abort）在触碰事件日志前先取 `locks/<run>.lock`（O_EXCL 创建，内容 = 持有者 pid + 时刻）；已存在则 `kill(pid, 0)` 探活：活着 → 诚实拒绝（拒绝信息带 pid 与锁路径），死了 → 接管（unlink 后重建）。防线全在获取侧，正确性不依赖释放（崩溃残留死锁由下次探活自动接管；pid 复用只会误判"活"→ 拒绝，保守方向安全）。先锁后读关死"重放过期快照"窗口：拿到锁 ⇒ 无并发写者 ⇒ 读到的必是终局。多 run 并发不受影响（per-run 锁，R8 语义）。**运行基座口径**：进程管理承诺 POSIX 语义（进程组、信号序列、signal 0 探活）；v1–v6 未以 Windows 为目标，2026-09-11 起立项，现行方言与权限见 [ADR-020](./decisions.md#adr-020)、[ADR-031](./decisions.md#adr-031)。
- **stop = Ctrl+C 语义的命令化（2026-09-10 增补）**：`stop` 把终端 Ctrl+C 开放为命令/web 动作——生命周期信号转发，**非写者**（不取写者锁、不落节点事件、不动图与参数）。语义：读锁探活 → 活 supervisor 则发 SIGINT（优雅关闭：终止子进程组、run 驻留非终态）→ 等退出后报告后续动作（resume 续跑 / confirm --abort 放弃）；无 supervisor（终态幂等 / interrupted / 崩溃遗留）则诚实报告状态与下一步。优雅关闭路径落 control 事件 `stop_requested`（"为什么停"从猜测变为日志事实，stop 与 Ctrl+C 同受益）。**中间态对账**：stop 不发明新状态种类——被杀 attempt 留孤儿（resume 收敛）、登记中途停无半登记（CAS 构造）、worktree 驻留非终态（resume 重物化 / gc 保守保留）、死锁探活接管，全部落在既有崩溃恢复收敛面内。与"执行中干预"红线的关系：干预指改冻结图与路由；停止是生命周期动作，不越线（[ADR-011](./decisions.md#adr-011) 决策 3 增补）。节点参数的运行中修订后由 [ADR-038](./decisions.md#adr-038) 放行为派发边界生效，不打断在途实例。
- **失败 run 续命（[ADR-034](./decisions.md#adr-034)）**：`failed` 不再是永久吸收终态——用户显式动作（`resume --retry` / Web「继续执行」）落一条 `run_reopened` control 事件，原子清除终态并为失败轨各生成一个 ready 实例（fanout 多轨同失败全部重臂；无失败轨时回退最后一条 routed 的 goto）。续命沿用当前图修订与 resume 收敛面：兼容当前定义且上游未变的已完成节点不重跑、制品与历史保留、run ID 不变；每次调用只加一次，不自动循环；`delivered`/`aborted` 保持幂等。目标选择是 `reopenTargets` 纯函数，写侧与读面（reconcile 的 `reopenable`、report/status 提示）共用。
- **运行中节点参数修订（[ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)）**：运行时、模型、思考深度、token 上限、墙钟是派发事实，不是图结构。Web/CLI 把请求原子写进 `<project>/mailbox/<run>/`；持锁的 supervisor 在每轮派发扫描前读取请求、按合并后的节点有效运行时校验（只复核相关维度，切换或清除底座时联查保留的型号与深度及目标环境，冲突整批拒收，见 ADR-041 决策 4–5）、落 `node_params_revised` control 事件、写结果文件并删除请求；在途实例存续期间的等待带 1 秒短轮询，保证无事件窗口内及时生效。无 supervisor 时 CLI `revise` 取锁后走同一落点。`request_id` 使崩溃落在事件与删请求之间时可按事件检出已接受、不重复落事件；非法请求写拒绝结果并删除。`delivered` / `aborted` 与规划段拒绝，`failed` 允许（终态不变，随后 `resume --retry` 以新参数与新底座续跑）。有效参数由 fold 叠加推导，零持久状态；实例在 `spawned` 时冻结当次派发的参数快照与有效运行时，真节点另落解析后的 `model`。
- **run 图修订（[ADR-037](./decisions.md#adr-037)）**：唯一写入口是 `resume --graph <name|path>`。候选图先走完整静态验证，旧修订的孤儿与未收集 attempt 先按原图收敛且确认无在途实例，然后落 `graph_revised` control 事件。事件记录父修订、当前图身份、存档路径、来源、各节点执行语义哈希与旧哈希，failed run 同时续命时可带 `reopen: true`。fold 按事件时序给实例赋所属修订号；派发只认当前修订实例，复用、重臂、门禁、conflict、放弃与终态判定按定义兼容性跨修订延续（旧 ready 以新实例在当前修订重新就绪），自动重试和路由预算则跨修订累计。图版本经 `refs/run/<id>/graphs` append-only 保存到 git，当前图与历史版本都由读面回读，缺失旧存档时诚实降级。
- 登记以 `(run, node, attempt)` 为键，崩溃重放后已登记的直接跳过；
- 子进程孤儿在重放时按未完成 attempt 处理；
- dsh 会话本身持久化（headless profile），运行时重启后按事件日志对账。

### 10.7 完整 walkthrough（状态流转 + 失败处理 + 动态性）

编码节点 code-1 第三次 attempt 仍契约验证失败（缺 test-report）→ attempt 3 > max 2 → 查 failure_routes：`code → architecture, with: [failure-evidence]` → 架构节点实例物化（**此刻才生成**），输入 = 原始 spec + code-1 三次失败证据 → 产出 spec@v2 登记到 artifacts ref → 条件边让编码节点以 spec@v2 重新 ready（新实例、新分支）→ 旧 code-1 分支留给回收策略处置。全程零人工、零即兴，每一步是日志里可回放的事件。

### 10.8 interrupt 边：人工门禁（v4，[ADR-009](./decisions.md#adr-009)）

- **触发**：消费者派发时（输入边满足、`when` 谓词先行、fan-in 试合并与 worktree 物化**之前**）查表 interrupts——门禁挡在消耗资源之前。命中 ⇒ 落 `interrupt_fired` control 事件（记 edge/on 原文）；该边 run 内视为已确认（**一次性门禁**：事件推导，重臂后再次通过不重复拦）。
- **暂停**：已 spawn 的实例自然跑完并登记（不浪费、诚实）；被 gate 挡住的下游不再派发；无在跑、无就绪可派发时派发循环退出，run 处 **interrupted（非终态）**——不落 run_terminal，awaiting 状态由 fold 推导，零新增持久字段。
- **放行/放弃**：CLI `confirm` 放行并续跑；`confirm --abort` 显式放弃（下游 cancelled、run_terminal 落新增枚举 `aborted`——主动放弃 ≠ 失败，无失败归因，mainline 停在已集成位置）；`resume` 对 interrupted 态与 confirm 等价（崩溃恢复与放行同一条续跑路径）。

### 10.9 节点插件增强层（N1–N3，黑盒为完备回退）

节点是黑盒也能跑完整条保证链：输入经 argv、输出经文件与 git、失败经退出码。插件只补黑盒做不到的三件事，必要性落在经济性与归因，不落在正确性：

| 功能 | 黑盒缺口 | 插件职责 |
|---|---|---|
| **N1 运行中消息注入** | 预算执行只能 kill，kill = 销毁整个 attempt | 接收一条注入消息（`inject`），把「预算将尽，收尾并提交」送进节点；预算执行从销毁变为收敛 |
| **N2 实时用量测量** | token 用量只在节点进程内可见，事后统计追不上实时决策 | 上报累计用量读数，供 supervisor 决定何时注入、何时取消 |
| **N3 终态分类声明** | crash / 预算耗尽 / 卡死 / 不收敛在退出码里同构 | 每次 turn 结束上报原因（`completed` / `error` / `max-tokens` / `aborted` / `blocked` / `interrupted`），supervisor 映射为失败 kind |

- **零决策纪律**：指令内容由 supervisor 决定，读数与原因只陈述事实；插件内没有任何路由或预算判断。
- **永远不进插件**：契约验证（信任边界在 supervisor 登记时）、图语义、制品搬运、模型路由。
- **双模式**：事件文件中出现 `hello` 即增强模式；缺席即黑盒模式，墙钟预算、进程组终止、退出码判定。降级只降经济性与归因，不降正确性。
- **增强件按运行时实现**：dsh = `orchestra-node` profile 内的 cordis 插件；codex = 随包分发的桥接进程 `@lura/codex-node-runner`（以 `codex app-server --stdio` 为宿主）；agy = 随包分发的桥接进程 `@lura/agy-node-runner`（以 `agy acp` 为宿主）。三处实现同一 NDJSON 协议与同一 inject/cancel 下行，只补 N1–N3，零路由决策；缺席即各自运行时的黑盒形态（[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)）。
- **观测流是增强件**：tool 调用等事件上行有会话日志作外部替代，缺席不损任何保证。

契约（env 寻址、NDJSON 上行、`inject` / `cancel` 下行、宽容消费）见[节点协议](./node-protocol.md)；supervisor 侧消费与预算守卫见[实现指南 §6.10](./implementation.md)。

---

## 11. 验证模型（两环，零新产品机制）

### 11.1 内环（节点内，dsh 自带）

生成 → bash 跑测试/类型检查/构建 → 修 → 再跑，绿了才算完。**节点的完成定义包含自验证通过**，通不过就继续工作，图不管。产品对此零机制——Node Spec 声明该 preset 的完成标准（如"完成 = 全量测试绿"），属于契约字段，不是运行时构造。

类型检查、lint、跑单测、失败即修是编码节点内部的**标准开发流程**，是 preset 自带的能力，图不为它花一分钱机制。

### 11.2 外环（图上，普通节点表达）

测试/部署不是特殊机制，是流水线里的**又一个 preset 节点**：一个测试 preset 的 dsh 实例，在干净检出上跑，产出测试报告制品；失败沿普通条件边路由回编码节点——与任何节点的失败处理共用同一机制（且注意 10.4 的区分：test-report 内容为红是 verdict，走条件边；不是节点失败）。

原"验证体系"三件套全部溶解：

- **证据** → 测试报告是制品的一种，四元组的证据元组自然携带，不需要独立的证据体系；
- **门禁** → 普通条件边；
- **归因** → 事件溯源日志顺手覆盖。

第零道验证 = 图加载时静态检查（6.2）。

### 11.3 独立性是接线纪律，不是机制

两根线，写进构图规则，零机制成本：

1. **验收标准来自需求制品**，不经过编码节点转述——编码节点误解了需求，它自测测不出来，因为它会按同样的误解写测试；只有拿着独立来源的验收标准才拦得住。测试节点**绝不能只重跑生产者的测试套件**——同一种误解只会再绿一次，测试节点只是给偏见盖章。**2026-11-27 增补（[ADR-027](./decisions.md#adr-027)）**：任务原文是上位判据——验收清单是任务原文的翻译，翻译可能漏项或放宽；测试节点先把任务原文逐条对账，再按清单对验。
2. **检出干净**——不继承生产者的工作区。

验证独立性的三个物理隔离（不同进程、不同工作区、干净基线）由工作区拓扑天然保证（第 7 章）。不设验证者可靠性认证字段，可靠性只由接线独立性与证据呈现承载。

### 11.4 错误二分类与拦截

| 错误类 | 例子 | 谁拦 | 原理 |
|---|---|---|---|
| **建错了东西** | API 用错、逻辑崩、构建挂、测试红 | 编译/测试/部署（**客观神谕**） | 信号来自工具链，与生产者理解无关，偏误对它无效 |
| **建了错的东西** | 需求理解偏差（按天≠按周） | 测试节点（须接对线） | 信号来自独立需求来源 |

机械神谕（编译器、部署器）验的是**内部一致性**，看不到需求；偏误恰好不在内部一致性里，它在生产者与需求之间。全绿但建了错的东西，每一道机械神谕都会通过。

### 11.5 验证上限

**需求制品里没被表达成可检查标准的东西，谁也拦不住。** 用户没说清、需求节点没问出、验收标准里没写的，编码节点不知道，测试节点也不知道——这不是失败，这是边界。整条管线的验证上限被钉在第一个节点上：**需求制品的可检查性 = 系统的验证上限**（公理四的落点），需求节点不是可有可无的文书工作，它的产物质量决定后面所有绿色的含金量。

### 11.6 已撤回观点备案

见 [ADR-003](./decisions.md#adr-003)：~~本机把验证不对称进一步放大、门禁可以开得更凶~~——验证环路的成本主体是驱动它的 agent（token + 墙钟时间），与测试在本机还是云端跑无关；本机只改变"谁的 CPU 在转"，是噪声不是设计依据。本机的真实红利只有信号保真与数据本地性（1.4）。

---

## 12. 状态设计

- **持久态归磁盘**：bare repo 的 refs（分支图）+ `run/<id>/artifacts`（制品树）+ events.jsonl + checkpoints；**瞬态归内存**：调度器推导态、缓存。
- **分支图 + 制品树 + 事件日志 = 全部状态**；mainline 前进轨迹 = "实际"，图制品 = "计划"，偏差可见。
- 图本身可溯源：组合节点产出的图、其依据的 Node Spec 版本，全在链上。
- **重试必须拿全新物化的工作区**（脏工作区重试 = 假证据头号来源）。
- 恢复是磁盘优先设计的自然结果：重放事件日志，不是专门的 checkpoint 协议。
- events/checkpoints 运行期保持普通文件（追加写、崩溃安全简单、可实时 tail）；run 终态时归档成 artifacts ref 上的最后一个 commit，复制/审计照样全覆盖。

---

## 13. 契约规范草案

两个契约是方案的胜负手（D2 预算的主要去向）。以下为已确定字段；状态栏写明待裁定的仍是开放项。

### 13.1 Node Spec（preset 清单）

构图前先读清单，谈不拢不接线。

| 字段 | 内容 | 状态 |
|---|---|---|
| `version` | preset 版本（semver 三段）；图中以 `preset@range` 引用（`1.x` / `1.2.3` / 裸名 = 任意） | 已定（2026-08-31，D-6） |
| `consumes` / `produces` | 接受/产出的制品类型（裸类型名，§8.5） | 已定 |
| `outputs` 约定 | 各产出制品在工作区中的物化路径（运行时按此收集）；键集 ⊇ produces，可含证据伴随产物。**v6 增补（2026-09-18）**：file 信道可选 `multiple: true`——path 指向目录，类型制品 = 目录顶层常规文件集（≥1、不递归），树地址 `<inst>/<目录名>/<文件名>`；字段缺省 = 单文件语义不变（加法兼容，§13.2/§8.3 2026-09-18 修订）。**可选输出增补（2026-12-20，[ADR-010](./decisions.md#adr-010) 决策 11）**：file 信道可声明 `optional: true`——制品缺席合法，契约不判缺失；证据伴随随主制品在场才要求。用于规划节点的拒绝出口（不产图时只写决策记录）。**思路制品增补（2026-11-12，用户拍板）**：解题型生产者 preset（做「怎么解」判断并产出交付物者——implementer/coder/generalist/ux-dev/arch/conflict-resolver）须声明 `approach` file 输出（`.dsh-outputs/approach.md`，Markdown，不入 produces——人审证据非下游输入）：首行一句话摘要为唯一格式硬约定（报告读侧渲染锚点），正文维度按角色清单（问题理解/方案与理由/已知限制等）、出席义务语义（有则必述，无则不硬凑）；契约执法 = file 存在性（缺即 contract 红，与既有 file 输出同律）；run 报告按登记树统一文件名渲染指针与首行摘要（零硬编码节点名，图不可回读亦有效）。验证/评估者与机械执行节点不产（独立验证角色/无方案选择空间）；composer 例外——`routing-decision.rationale` 即思路同构物。registry 新增解题型 preset 的作者守则同此 | 已定 |
| `completion_standard` | 内环完成标准——非空自由文本，逐字进 job 文本。**增补（2026-11-27，[ADR-027](./decisions.md#adr-027)）**：验证类 preset 的 test-report 契约字段 = `verdict`（必填，图声明 verdict 路由时运行时解析的字段）+ `checks` / `reservations`（报而不红的保留项）/ `unverified`（未验证项）（可选，制品内容，运行时不解析、读面上浮）；思路制品正文固定「## 歧义解读」「## 已知限制」两节 | 已定（2026-08-31，D-6） |
| `evidence_requirements` | 产出制品必须伴随的证据类型——`evidence: {patch: {requires: test-report}}`，键 ∈ produces、目标 ∈ outputs。主制品是可选输出且缺席时，伴随要求不成立（[ADR-010](./decisions.md#adr-010) 决策 11） | 已定（2026-08-31，D-6；2026-12-20 增补） |
| 模型与工具配置 | `model` 是节点默认型号，`model_requires: [vision]` 声明图像输入要求。显式选图后可逐节点覆盖运行时、型号、思考深度、token 上限、墙钟秒数，并在运行中按派发边界热修订。覆盖写入 `run_started` / `node_params_revised`，续跑回放。能力与值域按**各节点有效运行时**的模型目录声明判定（dsh = profile patch 聚合；codex = `model/list`；agy = `agy acp` / `agy models`，[ADR-032](./decisions.md#adr-032)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041)），发起时全量检查，修订按变动维度检查。 | [ADR-016](./decisions.md#adr-016) 含修订五、[ADR-025](./decisions.md#adr-025)、[ADR-032](./decisions.md#adr-032)、[ADR-038](./decisions.md#adr-038)、[ADR-040](./decisions.md#adr-040)、[ADR-041](./decisions.md#adr-041) |
| `environment` | 环境要求（如须有 docker），图加载时检查；v1 = PATH 可执行存在性；v4 增 daemon 存活探测（如 `docker info` 退出码，[ADR-009](./decisions.md#adr-009) 决策 8）。只声明节点进程真正依赖的可执行；harness（dsh/codex/agy）在场性由运行时探针在发车处检查（[ADR-032](./decisions.md#adr-032) 决策 6、[ADR-040](./decisions.md#adr-040)） | 已定（v4 增补，ADR-032/040 修订） |
| 权限边界 | Windows 上每个真实图节点均请求 dsh 全权限，worktree 只隔离工作文件，不限制进程对其他目录的访问。见 [ADR-031 修订一](./decisions.md#win-permissions) | 长期布局待裁定（[ADR-031](./decisions.md#adr-031) 第 7 项） |
| 成本档位 | 时间与 token 两项分别处理（[ADR-035](./decisions.md#adr-035)，规则见下表）。preset 的 `budget` 整体可选：`wall_clock_s` / `max_tokens` 是退役字段，只解析不执法；`max_attempts` 只解析，重试以图为准。只有 run 级 `--node-time` / `--node-budget` 是显式约束，写入 `run_started`、续跑回放。未指定的项走异常兜底：墙钟 24 小时（到点终止、不定时收尾）、token 1 亿（四桶原样相加，ADR-017 修订一；80% 注入一次收尾指令，触顶取消，宽限后终止）。显式 `--node-time` 到软目标 S = H − min(max(900, 0.25·H), 0.5·H) 注入一次收尾指令（与 token 软线共用一次），到 H 才终止。黑盒以墙钟兜底。run 预算只汇总展示、供 composer 参考。同类连续失败退避从 30 秒起，指数增长至 5 分钟，契约失败不退避。 | [ADR-035](./decisions.md#adr-035)（替代 [ADR-009](./decisions.md#adr-009) 决策 7、10 的默认档位与 [ADR-017](./decisions.md#adr-017) 决策 3）、[ADR-016](./decisions.md#adr-016) |

<a id="node-budget-policy"></a>
#### 节点预算策略（ADR-035，已实现）

每次节点尝试分别处理时间和 token 两项约束，自动构图与显式选图遵循同一默认策略。事实源在 `src/budget-policy.ts`（supervisor 与 web 读面共用），执法沿用现有 BudgetGuard 与墙钟定时器（[实现 §6.10](./implementation.md)）。

| 约束来源 | 墙钟时间 | Token 用量 |
|---|---|---|
| 用户未指定该项 | 异常兜底 24 小时（86,400 秒）：到点终止，不定时收尾，只防止进程长期不退出 | 异常兜底 1 亿（四桶原样相加，[ADR-017](./decisions.md#adr-017) 修订一）：8,000 万时注入一次收尾指令，触顶请求取消，宽限后终止 |
| 用户显式指定该项 | `--node-time <节点>=<秒>`：到软目标 S = H − min(max(900, 0.25·H), 0.5·H) 注入一次收尾指令，到 H 才终止，不自动延长 | `--node-budget <节点>=<tokens>`：80% 注入一次收尾指令，到上限取消，按 [ADR-017](./decisions.md#adr-017) 计量 |

只指定一项时，另一项仍走兜底。黑盒无实时用量读数，只能执行墙钟限制，界面和报告不得承诺 token 硬限已生效。run 级 `--budget` 继续供 composer 规划参考。耗时和用量照常展示，用户可主动停止。节点仍须满足原交付契约，重试与反馈回环次数仍由图约束。

兼容规则（ADR-035 修订一）：preset 的 `budget.wall_clock_s` / `max_tokens` 一律不再执法，写了仍按正整数解析，自定义 preset 不必改写；内置 preset 已删除这两个字段。存量 run 续跑时，没有显式覆盖的节点按本策略执行，有显式覆盖的从 `run_started` 回放。

### 13.2 Artifact Contract（交付四元组）

| 元组 | 物理形态 |
|---|---|
| **内容** | git blob（内容寻址）或 git ref，由制品类型声明 |
| **溯源** | `.meta/*.json`：run/node/attempt/preset 版本/输入引用集（运行时写） |
| **证据** | 伴随要求声明的证据引用（如 test-report），缺失则登记不成立 |
| **版本身份** | `(类型, blob sha, 登记commit)`，不可变 |

配套规则：登记时刻即信任边界；输出集原子生效；制品 = 交接所需的最小充分集（不是过程中产生的一切）。

---

## 14. 角色分工总表

| 归属 | 职责 |
|---|---|
| **dsh 节点内** | 自验证内环（bash 测试/类型检查/失败即修）、标准开发流程、技能与工具 |
| **git（bare repo 对象库）** | 代码与文档制品存储、并行隔离、合并、内容寻址身份、GC、复制迁移 |
| **原生仓（docker daemon、包仓）** | 二进制住在原生仓；运行时零存储职责，只按 run label 回收自家镜像（§9） |
| **产品（薄运行时 + 契约）** | 图执行六资产、收集/登记/物化搬运、静态图验证、失败矩阵路由、命名约定、worktree/ref/镜像/缓存回收、资源上限、Node Spec / Artifact Contract |

---

## 15. 早期载体与里程碑（v1–v6）

载体：开发流程闭环，每个节点一个 preset：需求 / 架构 / 编码（多实例并行）/ 测试 / 部署 + 薄协调层。

| 版本 | 内容 | 学到什么 |
|---|---|---|
| **v1** | 通用图执行器 + 内置 dev-flow 以图数据出厂 + 线性执行 | 状态设计 |
| **v2** | 反馈闭环（条件边路由；verdict ≠ 节点失败在此落地） | 容错拓扑 |
| **v3** | 并行与拓扑经济（fan-out 实例轨、fan-in 合并与冲突解决路由；经济路由器移 v5，后并入 composer——[ADR-010](./decisions.md#adr-010)） | 拓扑经济 |
| **v4** | interrupt + 持久化生产化（重放恢复、回收策略、资源上限） | 生产化 |
| **v5** | 组合节点（composer 结构粒度决策、两段式构图）+ C端决策呈现 | 触及前沿 |
| **v6** | 用户面 web 模式（M19 核心 + M20 重做：dsh web 蓝本壳 + 节点会话读面，[ADR-011](./decisions.md#adr-011)、[ADR-012](./decisions.md#adr-012)）+ 图资产（图注册处、独立构图会话） | 监督回路（呈现与界面层纪律） |

---

## 16. 设计决策与开放边界

早期开放问题的结论已并入正文或[架构决策](./decisions.md)，此处只保留索引与仍开放的边界。跨阶段待办见[路线图 §8](./roadmap.md#pending)。

| # | 问题 | 结论 | 落点 |
|---|---|---|---|
| 1 | 本地入口脏状态 | 未提交变更默认排除并警告；不做显式快照（git 已解决） | §7.3 |
| 2 | 回收细则 | 成功 run 保留 mainline + artifacts，失败 run 保留最近 5 个；镜像按 label prune；缓存 10 GiB LRU | §7.6、[ADR-009](./decisions.md#adr-009) |
| 3 | Node Spec / Artifact Contract schema | 完成标准、证据伴随、retry、failure_routes、preset 版本已定；谓词词汇经 v2–v6 扩充（verdict / kind / exhausted、`max`、`when`、`multiple: true`） | §13、[ADR-007](./decisions.md#adr-007)、[ADR-008](./decisions.md#adr-008) |
| 4 | 图 schema 与静态验证 | 节点 consumes/produces 与 node-spec 对账；边类型兼容与双生产者拒绝；数据流边 DAG，环只由路由边闭合且必填 `max` | §6.2、[ADR-007](./decisions.md#adr-007) |
| 5 | 薄运行时模块清单 | 进程组 + 信号序列；节点级软着陆 / 硬限 / kill 三层；run 级汇总不执法 | [实现 §4、§6.10](./implementation.md) |
| 6 | composer 经济决策模型 | 纯模型判断（先需求成立性、再交付充分性、后结构成本；拿不准向结构多的一侧取），五信号输入（清单带用途与吃进/产出），两段式执行；采纳时形式检查决策记录，需求不成立可拒绝，重写带上次失败原因；升级边默认不产 | §6.4、[ADR-010](./decisions.md#adr-010) |
| 7 | 验证节点可靠性认证 | **不做**：没有认证字段，可靠性来自接线独立性与证据呈现 | §11 |
| 8 | fanout 轨间可见性与包间构建依赖 | 兄弟轨已提交内容物理可见；纯 preset 纪律：验证借用合法（不进提交）、分支继承非法（一分支一轨贡献） | [ADR-008](./decisions.md#adr-008) 决策 11 |
| 9 | web 模式与图资产 | 界面层非机制层；图注册处 `<home>/graphs/`；fetch / init 受限界面化，gc / presets install 不界面化 | §18、[ADR-011](./decisions.md#adr-011)、[ADR-014](./decisions.md#adr-014)、[ADR-021](./decisions.md#adr-021) |
| 10 | 构图会话执行路径 | 直接调 dsh 轻路径，每轮 headless 进程，产物过同一验证入注册处 | §18、[ADR-013](./decisions.md#adr-013) |
| — | 权限边界机制 | **开放**：Windows 真实图节点临时全权限，长期布局待裁定 | [ADR-031](./decisions.md#adr-031)、路线图 §8 |

---

## 17. 验收清单（"彻底领悟"的自检）

- [ ] 能白板从零设计 State schema 与制品契约
- [ ] 三死穴 ↔ 三张图的一一对应能默写
- [ ] 系统失败能归因到具体节点或边
- [ ] 能判断粒度，以及何时不该上图
- [ ] 能讲清：多 Agent ≠ 图工程，结构化才是第二跳

---

## 18. web 用户面（v6，[ADR-011](./decisions.md#adr-011)、[ADR-012](./decisions.md#adr-012)）

C端交互形态升级：CLI 保留（脚本面不变），新增本机 web 模式（`lura web`）承载监督回路——**读懂**（图可视化 + 执行叠加 + 节点内运行会话）、**判断**（图结构 × 执行事实对照）、**纠偏**（发起 / 门禁 / 重跑）、**沉淀**（图库，M21）。第一性：agent 构图（composer）消解了制图效率问题，用户角色收敛为图的审阅者，体验 = 监督回路闭合——web 把 CLI 的拉模式文本快照升级为推模式的图形交互。

定位与纪律（[ADR-011](./decisions.md#adr-011)，重做后不变）：

- **界面层非机制层**：界面不发明事件或状态字段，六项运行时资产不动；图可视化 = 从当前图修订数据机械生成的只读呈现，**不是编辑器**（制图第一性 = agent 构图，用户微调经构图会话表达，[ADR-011](./decisions.md#adr-011) 决策 3）。run 图修订由运行时写入口落 `graph_revised`，Web 展示当前修订与历史并复用 resume 动作面。节点参数修订的 `node_params_revised` 同样只由运行时写入口产生：run 页节点抽屉的「参数」卡把请求写进 run 级 mailbox（[ADR-038](./decisions.md#adr-038)、[ADR-041](./decisions.md#adr-041)），Web 不直接落事件；卡片按节点列当前有效运行时与参数（运行时 → 模型 → 思考深度三级联动），不让用户写 YAML，也不改图结构。
- **读面 = 纯函数复用**：事件日志 readAll + fold、git artifacts 读取（`ls-tree` / `git show`，图片制品按扩展名分派 image/* Content-Type）、报告端点（服务端保留 `buildRunReport`，Web 不再请求）、分支清单（源同步后 `for-each-ref`，供发起表单起点分支选择，[ADR-014](./decisions.md#adr-014)）、preset 契约清单（`loadRegistry` 直读——图节点详情「这节点能做什么/产出什么」的数据源）、集成状态推导（delivered run 的合入/推送/PR 查 git/gh 既有事实：远程身份沿镜像 origin 沿本地仓链追到终点——本地路径源取到工作副本的 origin 如 GitHub；gh PR 状态优先 + `ls-remote` 推送兜底 + `merge-base --is-ancestor` 合入判定，零新事件零新状态——[ADR-015](./decisions.md#adr-015)「merge/pr 是便捷命令层不进事件词表」边界不动，读是读、推是推，「明示才推」不变；所有查询失败诚实降级 unknown + 原因）——与 status/report 同一数据路径；实时性 = SSE 增量尾读（镜像节点代理事件尾读的偏移轮询模式，事件日志单写者假设不变，server 只读）；客户端策略 = 收到事件即 refetch 详情（前端不复制 fold——状态推导只有一份）；
- **动作面 = spawn CLI 子进程**：发起 run / confirm（含 --abort）/ resume / fetch / merge / pr（§7.5）一律 spawn CLI（入口按 src/dist 双形态解析，同 FAKE_SCRIPT 先例），不进程内复用命令层——CLI 是唯一写路径；server 崩溃/退出不影响在跑 run（事件日志 + resume 语义兜底）；
- **边界**：仅绑定 127.0.0.1（本机单用户）；交付出口沿用 §7.5 的同名分支物化、按 origin 分流的合并方向和按源形态分流的 PR 路径；gc / presets install 不界面化（破坏性 / 一次性环境装配）；init 界面化 = 目录选择 + Git URL 手填双形态（URL 形态守门见 [ADR-021](./decisions.md#adr-021)：源形态判定收口 CLI/web 单一咽喉、拒内嵌凭据与横杠主机、确认文案显式登记信任）；
- **前端形态**：vanilla TS 零框架，esbuild 编译产物随包发（与 dist/cli.js 同型，`dependencies` 保持为零）；无 dist 体积硬预算（体积是观察信息非门禁；若引入框架，按 yaml 内联先例 license 声明 + 届时明示，独立决策）。**v6 重做（[ADR-012](./decisions.md#adr-012)）**：以 dsh web（deepseek-harness，MIT）为交互与视觉蓝本手工移植（工作区栏 / 会话列表 / 聊天视图骨架），不整仓 fork、不引框架，移植文件保留上游版权声明。

信息架构（v6 重做定稿，[ADR-012](./decisions.md#adr-012)）——从 M19 的页面式三视图改为与 dsh web 同构的会话式壳层：

- **工作区栏**：与 dsh web 一致的结构（分组工作区 + 会话列表 + 状态徽标 + 搜索 + 收起），映射为本系统域——工作区 = 项目（projects），会话 = run：每个会话呈现一张图的运行时（按派发历史和当前图推导混编标识，未用默认值与已删除节点的残留覆盖不计，[ADR-041](./decisions.md#adr-041)）；
- **运行视图**以页头状态和执行图展示结果。保留验证结论、逐次尝试的证据、节点会话、契约、原始输入附件、分底座/分模型用量汇总与制品树。失败说明按 [ADR-029](./decisions.md#adr-029) 关联到具体尝试，认证/缺密钥指引按失败实例的实际运行时分流（[ADR-041](./decisions.md#adr-041)）。发起检查、复查及修复步骤见 [ADR-030](./decisions.md#adr-030)。Windows Git 能力提示和命令受阻证据见 [ADR-031](./decisions.md#adr-031)，执行拦截尚待确认。交付动作按 [ADR-015 修订](./decisions.md#adr-015) 分层。
- **节点会话查看 = 只读展示读路径（新读面，[ADR-012](./decisions.md#adr-012) 决策 3）**：web server 按该实例的实际运行时分流（[ADR-041](./decisions.md#adr-041)）——dsh 实例只读访问 dsh 自身持久化的会话档 `~/.dsh/sessions/`（运行态与终态同一直写档案——每次 flush 追加一个完整 zstd 帧，运行中尾读 = 增量解帧；按事件日志留存的 worktree 路径反查会话目录、`header.cwd` 精确匹配；折叠只在 server 侧做一份，前端不复制），Codex 与 Antigravity 实例按各自宿主诚实降级并给出外部查看指引；FAKE 节点无会话、档缺失、格式版本不识别一律诚实降级（说明原因，不造假呈现）；
- **图工坊 = 特殊工作区**：聊天构图（M22，[ADR-011](./decisions.md#adr-011) 决策 5 / [ADR-013](./decisions.md#adr-013)）的 web 落点——聊天视图（每轮 headless 会话档按序拼接呈现）+ 每轮图工件实时呈现（同一静态验证，绿/红徽标 + 错误清单，无豁免）+ 定稿命名入注册处（spawn CLI graphs register）；M20 重做期先占位路由，机制随 M22 落地。
- **图节点契约读面（图库 / 图工坊预览共享）**：图库与图工坊的图预览节点可点开——与 run 注意力卡同一契约区渲染（preset 契约 join + 图声明 fanout/retry），回答「这节点能做什么、产出什么」；边/路由/门禁等关系事实不进卡（图示本身已表达，不重复呈现）。
- **自动规划**的选择和依据按 [ADR-010 修订](./decisions.md#adr-010) 呈现，图工坊与任务页共用解释。

图版本读面：新 run 的显式起始图在 `run_started` 时归档为 r1，composer 采纳图在 `graph_adopted` 时归档为 r1，后续修订依次归档为 r2、r3…，因此新 run 的当前图与历史修订都可从 `refs/run/<id>/graphs` 完整呈现。run 页标出当前图与 `r<rev>`，保留原 composer 采纳记录，节点时间线标明实例所属修订。`GET /graph` 缺省返回当前修订，`GET /graph?rev=N` 回读指定历史版本。旧日志若显式路径图从未存档，web 对那一版诚实降级（显示 id 与说明），再用当前图身份、采纳制品或注册处回查可读版本，不伪造历史原文。


**修订（2026-12-18）**：按用户对失败页、报告和图库的反馈修订 §18、ADR-014 决策 4、ADR-015 同日修订的失败与报告段。Web 的运行结果由页头状态和执行图表达，取消失败横幅。仅在失败终态有明确可操作的依据时给一条简短提示（节点时限、用量上限，或能唯一对应到本次失败的会话末尾明确报告认证失败）。失败终态有可续目标时主按钮为「继续执行」（[ADR-034](./decisions.md#adr-034)：保留已完成节点，给失败轨各追加一次尝试，一击即发、无二次确认）；「重新发起」降为备选，有任务原文才提供，沿用确认表单。门禁、停止与恢复按原状态处理。逐次尝试、总用量、自动选图、流程跳转和原始诊断收进图下的「执行记录」，未记录结果的实例不单独提醒。保留图上验证结论、节点证据、会话、制品和交付动作。所有状态均撤下 Web 文本报告及其请求，服务端报告端点、CLI `report` 与 ADR-027 的证据口径保留。

**修订（2026-12-18）**：§18 图描述读面沿用 §6.1 的可选 `description`，按任务用途写内置图说明。图库列表以用途为主，允许两行，标识与来源从简。长描述在预览中完整显示，缺省只用图标识。移除命令行说明、文件维护指引和边数、路由数等统计。保留节点契约、归档和恢复，预览可带入既有发起表单，归档图须先恢复。按 ADR-024 决策 2、3，Web 图库与发起选择面区分自动规划和常用流程，大型并行流程置后。ADR-011 决策 4 的注册、解析和存储语义、图版本与执行契约均不变。

**多模态发起（[ADR-039](./decisions.md#adr-039)）**：工作台与发起弹层共用组合输入框。Enter 发起、Shift+Enter 换行，中文输入法组字不触发； textarea 自动增高并可展开。加号多选、拖拽、剪贴板图片与长文本折叠进入同一有序附件区，卡片提供缩略图/类型、名称、大小、说明、重命名、删除、排序与安全预览。运行时或型号覆盖变化后重新预检，只有当前选择的结果可更新提示与提交按钮。提交时显示字节上传进度，失败保留全部材料。run 页展示原始附件并支持下载与重新发起复用；图片预览不执行 SVG/HTML。

**修订（2026-12-23）**：按 [ADR-037](./decisions.md#adr-037) 增加 run 图修订读面。原「显式路径图内容不是 run 持久物」表述由 git 图版本存档替代，新 run 均保留起始图，修订后同时保留所有历史版本。`graphs save` 默认保存当前图修订，不再要求 run 仍处于 composer 初始采纳阶段。
