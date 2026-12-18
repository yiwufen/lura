# 读侧 reconcile 层方案（提案）

> **状态：已立项转正（2026-09-11 用户拍板）**——见 [ADR-019](./adr/019.md)、[D-19](./archive/milestones/decisions.md)、[实现 §6.13](./implementation.md)。其中 supervisor 探活以 [ADR-020 决策 4](./adr/020.md) 的修订为准。本文档转为方案存档（含两轮评审记录），后续迭代以 ADR/implementation 为准。
>
> 起因：2026-09-11 读面状态两连击（d23db83 徽标仍 running / 9b02827 图节点仍呼吸 running）+ implementation §8 教训沉淀「读侧组装器（reconcile 层）+ 相位词表数据化的统一架构作为独立开放决策待用户立项（§6.12 之外另立）」。
>
> 约束前提：纯读零机制（ADR-011「界面层非机制层」）；不变量 6「状态是推导的」不动（零新事件类型、零新持久字段、零调度改动）。

## 1. 问题（现状证据）

核心机制（写侧）健康：fold 纯函数、重放确定、状态演进恒为加法。问题全部隔离在读面/呈现层：

1. **推导逻辑物理重复三份**，靠注释「同源同修」纪律维持同步，不是共享代码：
   - run 级三态推导（终态 > 门禁 interrupted > 锁探活 running/stopped）：`src/web/server.ts` summarize（§6.12 一轮实现）、`src/cli.ts` status 列表分支、`src/cli.ts` status 单 run 分支；
   - 实例相位呈现对账（`running` + 进程组确死 → 呈现 `orphan`）：`src/web/server.ts` detail 组装与 `src/cli.ts` 实例行各一份。
2. **状态消费面分散，新增维度要人肉盘点**：§6.12 二轮实测教训——实例相位共五处消费面（run 徽标 / 图相位 / 注意力卡 / 实例表 / done 统计），一轮修复只接通一处即产生状态分裂。
3. **词表四层两命名空间，映射规则活在注释里**：fold 相位（ready/running/succeeded/failed/cancelled）、run 级状态（running/delivered/failed/aborted）、读面推导词（interrupted/stopped）、呈现层词（orphan）。
4. **fold 输出对呈现结构性不充分，join 层无家**：「supervisor 死了」原则上进不了事件日志（死者写不了自己的死亡），读面必须 join 日志外事实（锁探活、进程组探活）；该 join 现为各消费点内联散落逻辑。

## 2. 目标 / 非目标

**目标**

- 单一推导点：CLI 与 web 全部状态呈现消费同一模块的输出；
- 词表数据化：加状态维度从「人肉盘点五处」变为「词表加一行 + 矩阵加一测」；
- 单载荷构造性一致：一次读取内所有消费面出自同一次推导；
- 采样偏斜收窄：任何显示出来的状态都对某个采样时刻为真，无结局性误报（§5.3 时序家族分析）。

**非目标（明确不做）**

- 不消灭时间维度的中间态——物理不可消除（§3），只做到「窄 + 真」；
- 不做跨请求线性一致——多文件多事实源无原子读，不引入串行化点；
- 不进机制层——scheduler/resume/gc 决策路径不消费本层（§8）；
- 不做物化视图存储——单用户本机无查询规模问题，derive-on-read 恒新鲜更简单。

## 3. 不可约减性（为什么必须有日志外探活）

supervisor 崩溃时写不了自己的死亡事件 → 「存活」事实原则上永远在事件日志之外 → 任何架构都是「持久日志 fold + 易逝事实」的 join。让存活成为日志事实的三条路全部走不通：死者自记（不可能）、心跳/租约事件（日志膨胀 + 读路径引入时钟 + 锁文件已是带显式取消的租约，显式释放严格优于超时推断）、第二写者代写（破坏单写者公理，属机制层改动）。

因此设计自由度只有三个：**join 放在哪、推导有几份、一致性边界怎么划**。本方案 = join 收进一个模块、推导单份、一致性边界成文（§6）。

## 4. 设计空间与拒绝清单

| 候选 | 判定 | 理由 |
|---|---|---|
| reconcile 纯函数层（本方案） | ✅ | 单推导点 + 词表数据化；§5 四点升级后才完整 |
| 探活塞进 fold：`fold(events, probes)` | ❌ | 污染唯一久经考验的推导点——对同一事件流不再确定，机制消费者（scheduler/resume/gc）全部被牵连 |
| 心跳/租约事件进日志 | ❌ | 见 §3 |
| 终态/退出时写 status.json 快照 | ❌ | 违反不变量 6；崩溃路径绕过，照样要探活兜底 |
| 第二写者补死亡事件（stop 命令代写） | ❌ | 破坏单写者公理 |
| 完整 CQRS 物化视图存储 | ❌ 过度 | 无查询规模问题；物化只在列表性能吃紧时回本（备选缓存见 §9） |

## 5. 方案

### 5.1 模块形态：纯函数 + 三态探活注入

探活是环境依赖，注入后推导对给定输入确定，可测试（呈现矩阵的前提）。探针返回**三态**——boolean 表达不出「不确定」：pid 复用时探到「活」会误显示 running，比 unknown 更糟的假态：

```ts
type SupervisorVerdict = 'alive' | 'dead' | 'unknown';

interface Liveness {
  supervisorAlive(root: string, runId: string): SupervisorVerdict;
  groupsAlive(pids: number[]): Record<number, boolean>;   // 组探活（v1 二态，见 §11）
}

/** 存活事实快照：编排层一次采样所得；reconcile 只收快照，不碰探针（层不混）。 */
interface LivenessSnapshot {
  supervisor: SupervisorVerdict;
  groups: Record<number, boolean>;
}

/** 纯函数：事件流推导态 + 存活事实快照 → 呈现态。无时钟、无副作用、无 IO。 */
function reconcile(state: FoldState, facts: LivenessSnapshot): RunView;

/** 一次性读取编排（CLI / web detail 共用）：采样顺序契约在此内化（§5.3）。 */
function runView(input: { eventsFile: string; root?: string; live: Liveness }): RunView;
```

**supervisorAlive 三态判定法**（与 runlock 获取侧「pid 复用只会把死判活 → 保守拒绝」哲学同向——读侧对称：证不出活就不显示 running）：

1. 无锁文件 → `dead`（不在执行）；
2. 锁在 + pid 不存在 → `dead`（崩溃遗留，现行 stopped 语义）；
3. 锁在 + pid 存在 + 进程起始时刻 ≤ `LockContent.acquiredAt` → `alive`——合法 supervisor 必然先启动后拿锁；起始时刻取 `/proc/<pid>/stat` 字段 22（starttime），经 `/proc/stat` btime 换算墙钟，秒级容差；
4. 锁在 + pid 存在 + 起始时刻 > acquiredAt → `dead`——pid 被复用的前提是原占用者已退出，锁主**可判死**（非 unknown）；
5. 证据不可读（旧锁无 acquiredAt / `/proc` 读取失败）→ `unknown`（诚实残余，呈现 stopped-unknown）。

误判方向闭环：读侧假 stopped（实活）触发用户 resume 时，写侧 runlock 探活拒绝接管（O_EXCL + pid 活）——读侧假态无写路径放大，动作安全由单写者锁兜底。

`RunView` 是唯一呈现载荷形态：run 级词 + awaitingGate + insts[]（词表化相位）+ done/total/orphans 统计。

**落点与依赖**：`src/report/reconcile.ts`（report 目录已是「纯读组装」语义，buildRunReport 同族）；依赖仅 `events/fold` + `scheduler/process.ts`（probePid/probeGroup）+ `scheduler/runlock.ts`（readRunLock）——**零 web 依赖**：不用 web/orphans.ts 的 isGroupAlive/trueOrphans，后者吸收进 reconcile 后该文件撤销，消灭 report→web 层次倒置。词表同文件或 `vocabulary.ts`。

### 5.2 状态词表（数据化 + Unknown 三态）

词表单表定义：词 → {推导条件, 聚合优先级, CLI 呈现, web 视觉类}，并标注单调性性质（终态吸收、死亡单调）——这两条保证正常生命周期内无翻覆。

**run 级词表（草案）**

| 词 | 推导条件 | 优先级 | 性质 |
|---|---|---|---|
| delivered / failed / aborted | terminal 既存（对应枚举） | 1 | 吸收态，覆盖一切探活 |
| interrupted | gates 非空 ∧ 非终态 ∧ 无 running 实例 | 2 | 门禁驻留 |
| running | 非终态 ∧ supervisor 判 alive | 3 | — |
| stopped | 非终态 ∧ supervisor 判 dead（无锁 / pid 亡 / pid 复用可判死——§5.1 判定法；stop 与崩溃遗留同形） | 4 | — |
| stopped-unknown | 非终态 ∧ supervisor 判 unknown（证据不可读，§5.1 第 5 档） | — | **本方案新增**：诚实降级不猜 |

**实例级词表（草案）**

| 词 | 推导条件 | 性质 |
|---|---|---|
| ready | node_ready 后未 spawned | — |
| running | spawned ∧ 无 exited ∧（组活 ∨ 无 pid 旧日志） | — |
| orphan | running ∧ 组确死 | 死亡单调（死组不复活） |
| succeeded | registered | 吸收 |
| failed | attempt_failed | 吸收 |
| cancelled | （预留，M2+ run 级取消事件） | 词表占位 |

图聚合优先级沿用现行（graph.ts）：failed > running > orphan > ready > succeeded；崩溃遗留分层态（run stopped + 节点 running）保留——「没人管了但机器还在转」是准确陈述，不是要消灭的中间态。组探活 v1 二态：不可读 / spawnPid 复用按存活处理（不误标 orphan，与「无 pid 旧日志按存活」同纪律），必要时以 spawned 事件时刻同 §5.1 法升级三态（§11）。（2026-09-11 增注：刀 A 已先行落地三态的**平台能力维度**——无负 pid 组寻址能力的平台（Windows 原生）groupsAlive 返 unknown、不标 orphan；下述 spawned-时刻升级钩子保留，覆盖 pid 复用维度，两者正交。见 implementation §6.14。）

### 5.3 采样顺序契约（时序家族分析）

一次读取内：**先采易逝事实（锁、进程组），后读持久事实（事件日志）；合并时持久事实优先（终态/吸收态覆盖探活推断）**。按「终结」（tx：run 落终态并释放锁）与「复活」（tr：resume 重新拿锁续写日志）两族分析（probe 在 t0、读日志在 t1）：

**终结族**——三种时序全部落正确侧：

- tx < t0：探到无锁，日志见终态 → 终态优先 → 正确；
- t0 < tx < t1：探到锁活，日志见终态 → 终态优先 → 正确；
- tx > t1：日志无终态，探活为真 → running，对采样时刻为真。

**复活族**——残余在此：

- tr ∈ (t0, t1)：t0 探到无锁，t1 读日志无终态 → 显示 stopped。**对 t0 为真、对 t1 过时**——良性残余：下轮自纠；resume 是用户刚做的动作、用户自知；用户若据假 stopped 再动作（再 resume），写侧锁保守拒绝，无放大。

**与反序的对比（择优依据）**：现行实现先读日志后探锁，在 t0 < tx < t1 会显示 stopped 而实际已 delivered——**结局性谎言**（把既成交付误报为中断，直接影响用户决策）。顺序契约把失败模式从「结局误报」降为「瞬态过时」。

**保证的准确表述**：显示态要么对探活时刻 t0 为真（存活主导），要么被 t1 读到的终态修正到 t1 为真（终态主导）；不存在结局性误报。此契约内化在 `runView` 编排里（构造保证），不靠调用方自觉。

### 5.4 web 单采样点推送（二期可选）

每 run 一个采样循环：读日志 + 探活在同一 tick 产一份 RunView 快照，SSE 推送，侧栏/详情/图全部渲染同一快照——把跨面一致从「单载荷」粒度提升到「单快照」粒度。CLI 维持一次性读取。与既有 SSE events 尾读流、5s 保险轮询的合并节奏立项时定。

### 5.5 呈现矩阵 golden 测试（核心交付物）

`事件流夹具 × 存活事实桩 → 期望 RunView` 的表测试——把「加状态维度要人肉盘点五处消费面」永久转化为「改一行、测一行」。矩阵骨架（立项后补全断言）：

| 场景 | 事件流要点 | 锁 | 组 | 期望 run 词 | 期望实例词 |
|---|---|---|---|---|---|
| 在跑 | spawned 无 exited | 活 | 活 | running | running |
| 优雅 stop 后 | 尾事件 stop_requested | 无 | 死 | stopped | orphan |
| 崩溃遗留（节点组仍活） | spawned 无 exited | 死 | 活 | stopped | running（分层准确） |
| 自然交付 | run_terminal delivered | 任意 | — | delivered（终态优先） | 各自吸收态 |
| 门禁驻留 | interrupt_fired | 活 | — | interrupted | — |
| stop 收尾中 | stop_requested | 活 | — | running（真过渡，轮询纠正） | — |
| 复活采样间隙 | resume 于探活后、读日志前重新拿锁 | 探时无锁 | — | stopped（对 t0 为真，下轮自纠——§5.3 复活族） | — |
| 锁 pid 被复用 | — | 锁在但 pid 起始 > acquiredAt | — | stopped（可判死，§5.1 第 4 档） | — |
| 探活证据不可读 | — | 旧锁无 acquiredAt / proc 读失败 | — | stopped-unknown（§5.1 第 5 档） | — |
| 旧日志无 pid | spawned 无 pid 字段 | — | — | 按存活不误标 orphan | — |

## 6. 一致性边界声明（保证 / 不保证）

**保证**：单载荷一致（构造性——同一次推导渲染所有面）；词表单调性内无翻覆（终态吸收、死组不复活）；终结/复活两族时序下无结局性误报（§5.3）；探活证不出活就不显示 running（三态判定 + Unknown，不造假）。

**不保证（残余窗口，如实清单）**：stop 呈现 0–5s 滞后（stop_requested 是最后一条事件，锁释放后靠 5s 轮询纠正——现行已知并接受）；复活采样间隙的瞬态过时（resume 落在探活与读日志之间 → 显示 stopped 对探活时刻为真，下轮自纠，误动作由写侧锁保守拒绝兜底）；相邻两次采样之间世界变化导致的跨请求差异（不同消费面各自读取时刻不同）；探活证据不可读档（旧锁无 acquiredAt、/proc 读失败 → stopped-unknown；组探活不可读按存活、不误标 orphan）。

## 7. 消费面收口清单（接线范围）

| 消费面 | 现位置 | 接线后 |
|---|---|---|
| web 列表/详情 run 级状态 | server.ts summarize（三态推导内联） | reconcile 输出 |
| web 详情实例相位 | server.ts detail insts 映射（对账内联） | reconcile 输出 |
| CLI status 列表 + 单 run | cli.ts 两分支（三态 + 相位对账内联） | reconcile 输出 |
| 前端 run 徽标 / 图聚合 / 注意力卡 / 实例表 / done 统计 | view-run.ts、graph.ts、util.ts（各自消费） | 只渲染 RunView，不自行推导（前端不复制推导的既有纪律延伸） |
| 前端仪表盘/侧栏状态点 | view-dashboard.ts、sidebar.ts（渲染 run.status / dotClass） | 纯渲染面，接线后自动受益 |

**机制侧消费者不接入**（继续直接 fold）：scheduler/loop、scheduler/resume、gc、report/verdicts、report/run（交付报告是终态叙事，无探活需求）、web server 内部判定（awaitingGate 等）。

**豁免**：CLI `stop` 命令（cli.ts cmdStop）——其内联「探活 + 终态优先复读」是同一模式的正确实践（先探活发信号、await 退出后复读日志，天然符合 §5.3 顺序），但它是**动作命令的即时反馈**（对刚执行的动作作答），不是状态呈现面，保留内联不接线。

> 本清单初版漏了仪表盘/侧栏两处——「新增状态维度要人肉盘点」的老问题在盘点表里重演了一次。这正是 §8-③ 钉在载荷边界而非面盘点的原因：面可以漏，载荷出不了词表外的词。

## 8. 边界纪律（四条）与钉法

1. **机制侧禁消费 reconcile**（CQRS「读模型不回流写侧」纪律）：调度决策只认 fold 原始推导态，呈现词与探活事实不得渗入；
2. **前端不复制推导**：只渲染 RunView，不从 insts 自行推 status；
3. **ui/cli 载荷中的状态字符串必须出自词表**：钉在 JSON 载荷边界——断言 api/cli 输出的 status/phase ∈ 词表闭集（现 web.test/cli.test 既有断言迁入矩阵）。不扫源码——词表词在 reconcile.ts 自身与测试中合法出现，扫描必误报；
4. **reconcile 纯读零写**：不落任何文件、不增任何持久字段；探活不确定 → Unknown。

钉法：① import 图断言（scheduler/resume/gc 源码不出现 reconcile import）；③ 载荷闭集断言（JSON 边界，见上）。

## 9. 落地物、规模与分期

**一期（立项即做）**：`src/report/reconcile.ts`（~100–150 行，三态探活 + 词表 + trueOrphans 吸收——web/orphans.ts 随之撤销）+ 消费面接线（§7 清单）+ 呈现矩阵 golden 测试 + 两条边界测试。机制预算零消耗（fold 不动，探活判定全在编排层）。

**二期（可选）**：§5.4 单采样点 SSE 快照推送。

**备选（性能触发才做）**：listRuns 对每 run 全量 fold 的 memoization——(文件 size, mtime) 键的纯派生缓存，可随时丢弃重建，不违反「推导的」纪律。

**文档回写（转正时）**：design.md **ADR-019**（决策记录：六候选取舍 + 三态判定法 + 顺序契约 + 边界纪律）+ roadmap **D-19**；implementation.md 实测节；usage.md 若 stopped-unknown 需用户面文案则同步。

## 10. 前例映射

- **CQRS/ES 读模型**：读投影天然最终一致，正确性靠「读模型状态永不回流写侧决策」维持——§8-① 的行业版本；
- **Kubernetes conditions**：True/False/**Unknown** 三态词表、「最近观测事实」与「推导判定」分离——§5.2 Unknown 词的直接先例；
- **systemd / 经典 stale pidfile**：pid 复用使探活不可断言（sd_notify 归因竞态同源）——§5.2 stopped-unknown 的兜底依据。

## 11. 风险与开放问题

- 「全部消费面走 reconcile」仍是约定非构造——靠 §8-③ 载荷闭集断言钉住，残余风险 = 断言覆盖外的裸用；
- 二期推送节奏与既有 SSE events 流 / 5s 轮询的合并策略待设计；
- 三态判定依赖 `/proc/<pid>/stat` 可读（单用户本机同 uid，失败面极小；失败即落 unknown，方向安全——证不出活不显示 running）；acquiredAt 为锁内容墙钟、starttime 经 btime 换算，秒级容差取值立项时定；
- 组探活 v1 保持二态：spawnPid 复用时按存活处理（漏报 orphan，自纠于 resume/gc，与「无 pid 旧日志按存活」同纪律）；实测若见此漏报，以 spawned 事件时刻同 §5.1 法升级三态（需 fold 增派生 spawnT——纯加法推导字段，非持久状态）。（2026-09-11 增注：刀 A 已先行落地平台能力维度的三态——能力缺席返 unknown 不标 orphan；本条 spawned-时刻钩子保留，覆盖 pid 复用维度，正交不冲突。）；
- stopped-unknown 的用户面呈现文案（出现频率极低，立项时定）；
- cancelled 词表占位与 M2+ 取消事件的衔接；
- gc/resume 归类机制侧已明确；report/run.ts 维持 fold 直读（终态叙事无探活需求），若未来报告需要非终态状态再议。
