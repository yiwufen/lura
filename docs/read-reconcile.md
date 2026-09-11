# 读侧 reconcile 层方案（提案）

> **状态：开放决策提案，未立项**——待用户拍板。立项后本方案转正：设计定稿进 design.md（ADR-017 候选编号），实测记录进 implementation.md，本文档随之归档。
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
- 采样偏斜窗口收窄到「零假态」：任何显示出来的状态都是某个采样时刻的真话（§5.3）。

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

### 5.1 模块形态：纯函数 + 探活注入

探活是环境依赖，注入后 reconcile 对给定输入确定，可测试（呈现矩阵的前提）：

```ts
interface Liveness {
  supervisorAlive(root: string, runId: string): boolean;  // readRunLock + probePid
  groupAlive(pid: number): boolean;                       // isGroupAlive
}

/** 纯函数：事件流推导态 + 存活事实快照 → 呈现态。无时钟、无副作用、无 IO。 */
function reconcile(state: FoldState, facts: LivenessSnapshot, live: Liveness): RunView;

/** 一次性读取编排（CLI / web detail 共用）：采样顺序契约在此内化（§5.3）。 */
function runView(input: { eventsFile: string; root?: string; live: Liveness }): RunView;
```

`RunView` 是唯一呈现载荷形态：run 级词 + awaitingGate + insts[]（词表化相位）+ done/total/orphans 统计。落点建议 `src/report/reconcile.ts`（report 目录已是「纯读组装」语义，buildRunReport 同族）；词表同文件或 `vocabulary.ts`。

### 5.2 状态词表（数据化 + Unknown 三态）

词表单表定义：词 → {推导条件, 聚合优先级, CLI 呈现, web 视觉类}，并标注单调性性质（终态吸收、死亡单调）——这两条保证正常生命周期内无翻覆。

**run 级词表（草案）**

| 词 | 推导条件 | 优先级 | 性质 |
|---|---|---|---|
| delivered / failed / aborted | terminal 既存（对应枚举） | 1 | 吸收态，覆盖一切探活 |
| interrupted | gates 非空 ∧ 非终态 ∧ 无 running 实例 | 2 | 门禁驻留 |
| running | 非终态 ∧ 锁活 | 3 | — |
| stopped | 非终态 ∧ 无锁/死锁（stop 与崩溃遗留同形） | 4 | — |
| stopped-unknown | 探活不确定（如死锁 pid 疑被复用） | — | **本方案新增**：诚实降级不猜 |

**实例级词表（草案）**

| 词 | 推导条件 | 性质 |
|---|---|---|
| ready | node_ready 后未 spawned | — |
| running | spawned ∧ 无 exited ∧（组活 ∨ 无 pid 旧日志） | — |
| orphan | running ∧ 组确死 | 死亡单调（死组不复活） |
| succeeded | registered | 吸收 |
| failed | attempt_failed | 吸收 |
| cancelled | （预留，M2+ run 级取消事件） | 词表占位 |

图聚合优先级沿用现行（graph.ts）：failed > running > orphan > ready > succeeded；崩溃遗留分层态（run stopped + 节点 running）保留——「没人管了但机器还在转」是准确陈述，不是要消灭的中间态。

### 5.3 采样顺序契约（可证明的零假态窗口）

一次读取内：**先采易逝事实（锁、进程组），后读持久事实（事件日志）；合并时持久事实优先（终态/吸收态覆盖探活推断）**。

情形穷举（probe 在 t0、读日志在 t1，run 于 tx 终结并释放锁）：

- tx < t0：探到无锁，但日志见终态 → 终态优先 → 正确；
- t0 < tx < t1：探到锁活，日志见终态 → 终态优先 → 正确；
- tx > t1：日志无终态，探活为真 → running，在 t1 时刻为真；
- 反序（现行实现：先读日志后探锁）在 t0 < tx < t1 会显示 stopped——真中间态假象，下一轮轮询才纠正。

顺序契约 + 终态优先 ⇒ 每种情形都落在正确侧。此契约必须内化在 `runView` 编排里（构造保证），不靠调用方自觉。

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
| pid 复用疑义 | — | 死锁但 pid 被占 | — | stopped-unknown | — |
| 旧日志无 pid | spawned 无 pid 字段 | — | — | 按存活不误标 orphan | — |

## 6. 一致性边界声明（保证 / 不保证）

**保证**：单载荷一致（构造性——同一次推导渲染所有面）；词表单调性内无翻覆（终态吸收、死组不复活）；探活不确定落 Unknown，不造假。

**不保证（残余窗口，如实清单）**：stop 呈现 0–5s 滞后（stop_requested 是最后一条事件，锁释放后靠 5s 轮询纠正——现行已知并接受）；相邻两次采样之间世界变化导致的跨请求差异（不同消费面各自读取时刻不同）；pid 复用的理论翻覆（落 stopped-unknown 兜底）。

## 7. 消费面收口清单（接线范围）

| 消费面 | 现位置 | 接线后 |
|---|---|---|
| web 列表/详情 run 级状态 | server.ts summarize（三态推导内联） | reconcile 输出 |
| web 详情实例相位 | server.ts detail insts 映射（对账内联） | reconcile 输出 |
| CLI status 列表 + 单 run | cli.ts 两分支（三态 + 相位对账内联） | reconcile 输出 |
| 前端 run 徽标 / 图聚合 / 注意力卡 / 实例表 / done 统计 | view-run.ts、graph.ts、util.ts（各自消费） | 只渲染 RunView，不自行推导（前端不复制推导的既有纪律延伸） |

**机制侧消费者不接入**（继续直接 fold）：scheduler/loop、scheduler/resume、gc、report/verdicts、report/run（交付报告是终态叙事，无探活需求）、web server 内部判定（awaitingGate 等）。

## 8. 边界纪律（四条）与钉法

1. **机制侧禁消费 reconcile**（CQRS「读模型不回流写侧」纪律）：调度决策只认 fold 原始推导态，呈现词与探活事实不得渗入；
2. **前端不复制推导**：只渲染 RunView，不从 insts 自行推 status；
3. **ui/cli 载荷中的状态字符串必须出自词表**：扫描回归测试钉住，防新消费面绕层裸用 fold 相位；
4. **reconcile 纯读零写**：不落任何文件、不增任何持久字段；探活不确定 → Unknown。

钉法：① import 图断言（scheduler/resume/gc 源码不出现 reconcile import）；③ 载荷状态词扫描断言（现 web.test/cli.test 既有断言迁入矩阵）。

## 9. 落地物、规模与分期

**一期（立项即做）**：`src/report/reconcile.ts`（~100–150 行）+ 词表 + 五消费面接线 + 呈现矩阵 golden 测试 + 两条边界测试。机制预算零消耗。

**二期（可选）**：§5.4 单采样点 SSE 快照推送。

**备选（性能触发才做）**：listRuns 对每 run 全量 fold 的 memoization——(文件 size, mtime) 键的纯派生缓存，可随时丢弃重建，不违反「推导的」纪律。

**文档回写（转正时）**：design.md ADR-017（决策记录：六候选取舍 + 顺序契约 + 边界纪律）；implementation.md 实测节；usage.md 若 stopped-unknown 需用户面文案则同步。

## 10. 前例映射

- **CQRS/ES 读模型**：读投影天然最终一致，正确性靠「读模型状态永不回流写侧决策」维持——§8-① 的行业版本；
- **Kubernetes conditions**：True/False/**Unknown** 三态词表、「最近观测事实」与「推导判定」分离——§5.2 Unknown 词的直接先例；
- **systemd / 经典 stale pidfile**：pid 复用使探活不可断言（sd_notify 归因竞态同源）——§5.2 stopped-unknown 的兜底依据。

## 11. 风险与开放问题

- 「全部消费面走 reconcile」仍是约定非构造——靠 §8-③ 扫描测试钉住，残余风险 = 测试覆盖外的裸用；
- 二期推送节奏与既有 SSE events 流 / 5s 轮询的合并策略待设计；
- stopped-unknown 的用户面呈现文案（出现频率极低，立项时定）；
- cancelled 词表占位与 M2+ 取消事件的衔接；
- gc/resume 归类机制侧已明确；report/run.ts 维持 fold 直读（终态叙事无探活需求），若未来报告需要非终态状态再议。
