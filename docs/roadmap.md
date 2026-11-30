# dsh-orchestra 总体实现规划

> 本文是实现前的总定稿：全版本路线、代码库结构、阶段任务分解、风险关卡、待拍板决策。实现开始后按本规划推进，重大偏差回本文修订。
> 输入：[design.md](./design.md)（设计定稿）、[implementation.md](./implementation.md)（技术选型与模块）、[node-plugin.md](./node-plugin.md)（插件必要功能 N1–N3）。

---

## 0. 规划原则

1. **每阶段交付一个可验收的能力增量**——阶段末系统处于"可演示、可测试"状态，不留半成品跨阶段；
2. **先地基后装饰**：存储与契约（确定性、可离线测）先于调度，调度先于智能（preset 质量），智能先于元智能（组合节点）；
3. **每阶段一个风险关卡（gate）**：验收不通过不进下一阶段；关卡同时检查该阶段风险项的实测结果；
4. **离线优先**：能用桩（FAKE_NODE）离线验证的绝不烧模型；真模型只出现在每阶段的冒烟点；
5. **文档-代码同步**：每阶段收口时把实测结论回写 implementation.md 对应章节。

---

## 1. 总路线（六段，每段一个主题）

| 段 | 主题 | 核心交付 | 验收（demo 形态） | 前置 |
|---|---|---|---|---|
| **v1** | 图执行器 + 线性流水线 | 通用图执行器、双信道交付协议、事件溯源、三个节点 preset（req/coder/tester，D-1）、CLI | `dsh-orchestra run "任务"` 在玩具仓库端到端产出 mainline + 制品树 + 证据报告 | 无（起点） |
| **v1.5** | 节点插件（增强层） | `@dsh-orchestra/node-runner`：N2 实时用量 + N3 终态分类（M5），N1 注入（M6） | 黑盒/增强双模式握手降级实测；预算软着陆演示 | v1 M4 |
| **v2** | 反馈闭环 | 条件边求值器、verdict 路由（测试红→回编码） | 注入一个必然失败的改动，图自动回路由收敛 | v1 |
| **v3** | 并行与拓扑经济 | `fanout` 实例数动态（显式 N 来源）、fan-in git 合并（含冲突条件边）、并发槽与资源档位 | 3 实例并行编码 → 合并 → 验证；冲突走解决路由演示 | v2 |
| **v4** | 生产化 | interrupt 边、resume 硬化、GC（worktree/ref/镜像/缓存）、预算执行、C端报告文案 | 断电重放恢复演示；磁盘回收演示 | v3（N1 已在 v1.5 就绪） |
| **v5** | 组合节点 + 评估 | composer 结构粒度决策（单节点图/内置图/现场构图，ADR-010）+ C端决策呈现与误路由重跑建议；图重版本对账、演化数据面挂起（D-9 实证 gate 重启） | composer 对不同粒度任务分别产出单节点图 / dev-flow，routing-decision 制品给出理由（§8.24 真模型轮已实证） | v4 |
| **v6** | 用户面 web 模式 + 图资产 | web server + 图可视化/执行叠加 + 发起/门禁交互（M19）；web 重做：dsh web 蓝本壳 + 节点会话读面（M20，ADR-012）；图注册处 + 图库（M21）；聊天构图（M22） | 浏览器全流程：工作区栏选项目 → 发起 run → 实时图监督 → 点开节点看运行会话 → 门禁确认 → 制品审阅（FAKE 级验收，真模型不新增消耗） | v5 |

**顺序理由**：v1 立契约与状态（一切的地基，design.md D2/D3 的兑现）；v1.5 插入插件因它是纯增强层，赶在 v2 反馈闭环之前使预算语义就绪；v2 是第一种非平凡拓扑（条件边），v3 在其上加基数，v4 收生产化债务，v5 才允许智能构图——严守"复杂性只花在契约与验证"。

---

## 2. 代码库结构（单包起步，插件出现时演进）

```
dsh-orchestra/
  docs/                     # design / implementation / node-plugin / roadmap（本文件）
  package.json              # 单包：CLI + 内嵌 preset 模板（v1 起步形态）
  src/
    cli.ts                  # init / presets-install / run / status / resume / report / gc
    graph/                  # schema + loader + 静态验证
    nodespec/               # node-spec.yml 发现与校验
    repo/                   # project / worktree / artifacts / refs（git 基座）
    contract/               # 收集时契约验证
    job/                    # job 文本组装（指针纪律）
    events/                 # JSONL 日志 + fold
    scheduler/              # 派发循环 + 进程管理
    report/  gc.ts
  presets/                  # 节点 preset 模板v1 三个：req-analyst/coder/tester；每个含 agent.cordis.yml + preset.yml + node-spec.yml
  test/                     # node:test 离线测试（含 FAKE_NODE 端到端）
packages/                   # （v1.5 引入）monorepo 拆分：
  node-plugin/              #   @dsh-orchestra/node-runner
```

- 起步单包的理由：运行时 2~3k 行、preset 是数据不是代码，拆包无收益；v1.5 插件有独立发布单元（npm 包给 profile 装），届时转 monorepo（pnpm workspace）；
- 运行时依赖保持：仅 YAML 解析器；dev 依赖零（Node ≥24 直跑 TS、内置 test runner）。

---

## 3. v1 阶段分解（M0–M4，任务级）

### M0 · 存储基座（离线，规模 S–M）——当前状态：已收口（2026-08-31，30 测试绿；实测结论见 implementation.md §8）

| 任务 | 依赖 |
|---|---|
| T0.1 git 包装（execFile、错误带 stderr、rev-parse 探测） | — |
| T0.2 project：bare init / 本地与 URL 入口、脏文件警告清单 | T0.1 |
| T0.3 worktree：出芽（worktree add -b）、回收（remove+prune）、commitAll 辅助 | T0.1 |
| T0.4 artifacts：plumbing 登记序列（hash-object→read-tree→update-index→write-tree→commit-tree→update-ref，临时 index）、文件物化（show/ls-tree） | T0.1 |
| T0.5 events：append+fsync、fold 状态机（控制/观测事件分离、attempt 键） | — |
| T0.6 测试：入口排除脏文件、worktree 提交落共享对象库、制品树 append-only/parent 链/不可变/round-trip、fold 重放确定性 | 全部 |

**验收**：全部离线测试绿；mini 流水线测试跑通一次完整交接（生产者登记→消费者物化+检出）。
**gate**：git 2.34 全序列实测通过（已预验证，见 §6）。

### M1 · 图语言与契约（离线，规模 M）——当前状态：已收口（2026-08-31，64 测试绿；实测结论见 implementation.md §8.2）

| 任务 | 依赖 |
|---|---|
| T1.1 图 schema（nodes/edges/failure_routes/interrupts/retry）+ 解析 | — |
| T1.2 Node Spec schema（consumes/produces/outputs/completion/evidence/environment/budget）| — |
| T1.3 preset 注册表：扫描 `~/.dsh/.agent-presets/*/node-spec.yml` | T1.2 |
| T1.4 静态验证器：边类型兼容、可达性、failure_routes 悬空、环出口、环境要求本机检查 | T1.1–T1.3 |
| T1.5 内置图 `dev-flow@1.0` 数据 + 校验通过的固定测试夹具 | T1.4 |

**验收**：非法图（类型断链/悬空路由/孤儿环）全部在加载时被拒且错误可读；dev-flow 通过。
**gate**：R4（preset 目录容忍 sidecar）待 M3 验证，M1 先按目录内约定实现。

### M2 · 假节点流水线（离线，规模 M–L）——当前状态：已收口（2026-08-31，79 测试绿；实测结论见 implementation.md §8.3）

| 任务 | 依赖 |
|---|---|
| T2.1 FAKE_NODE 桩：按 node-spec 约定写产物/提交/可注入失败的替代执行器 | M0 |
| T2.2 scheduler 派发循环：就绪判定、并发槽、spawn、退出处理、路由评估 | M0+M1 |
| T2.3 收集与契约验证：输出存在性/schema/证据伴随/分支非空 diff | M0+M1 |
| T2.5 事件接线：控制事件全落日志，status = 纯 fold 展示 | M0 |
| T2.6 失败矩阵：crash/timeout/contract 分类处置 + 重试额度 + failure_routes | T2.2/T2.3 |
| T2.7 run 主命令：`run --graph dev-flow --fake` 端到端 | 全部 |

**验收**：离线跑通线性 dev-flow（含一次 verdict 回路由 M3 语义预留）；人为注入超时/契约失败各一例，路由与归因正确；worktree 全回收。
**gate**：此阶段结束时"六项资产"全部有代码与测试对应。

### M3 · 真节点接入（冒烟 + 实测，规模 M）——当前状态：已收口（2026-09-01，84 测试绿；实测结论见 implementation.md §8.4）

| 任务 | 依赖 |
|---|---|
| T3.1 **前置冒烟**：裸 `dsh --profile headless` 单任务真跑——验证退出码/stdout/会话落盘/内存足迹（R2/R3 实测） | 无 |
| T3.2 R4 验证：preset 目录含 node-spec.yml 是否正常装配（否 → sidecar 移 `~/.dsh-orchestra/nodespecs/`） | T3.1 |
| T3.3 三个 preset 模板制作（req-analyst/coder/tester，D-1）（persona + 完成标准 + 工具裁剪）+ presets install（复制入 `.agent-presets`） | T3.2 |
| T3.4 spawn 接线：真节点替换 FAKE_NODE，worktree 为 cwd、env 注入、进程组超时 | M2+T3.1 |
| T3.5 单节点真跑：req-analyst 对玩具仓库产出 spec 并登记 | 全部 |

**验收**：单节点真跑成功且收集登记完整；并发 2 实例足迹实测值写入 implementation.md。

**收口备注（实测改写任务语义）**：T3.1 发现 headless 不组装 preset roster（无 `--preset` 旗标、runner 不挂载）——T3.2 的 R4 随之消解（dsh 不扫描模板目录），T3.3 的安装位置按预设回退方向落 `~/.dsh-orchestra/presets`，节点人格/工具裁剪经 dsh 原生 `--patch` 叠加送达（T3.4 spawn 形态 = `dsh --profile headless --patch <模型档> --patch <节点叠加> <job>`）。详见 implementation.md §2.2 修正与 §8.4。

### M4 · v1 收口（规模 M）——当前状态：已收口（2026-09-01，96 测试绿；真模型 dev-flow 全绿一轮 + 注入失败两例归因正确；实测结论见 implementation.md §8.5）

| 任务 | 依赖 |
|---|---|
| T4.1 CLI 全命令：init/presets-install/run/status/resume/report/gc | M2/M3 |
| T4.2 resume：kill supervisor → 重放 fold → 孤儿 attempt 处理 → 续跑 | M2 |
| T4.3 report：交付报告与失败归因的 C端可读文案 | M2 |
| T4.4 优雅关闭 + 崩溃安全审计（事件 fsync、git 原子性复核） | M2 |
| T4.5 端到端验收：真模型 dev-flow 全绿一轮 + 注入失败两例归因正确 | 全部 |

**验收**：即 §1 v1 行的验收。

**收口备注（实测改写认知）**：T4.5 真跑发现 dsh 沙箱（workspace-write 单可写根）锁死 git 信道节点的 worktree 外 commit——按节点注入 `DSH_PERMISSION_MODE` 修复（v4 生产化收敛；史实实录——该 env 注入已于 §8.18 翻案后记废止，现行态为 `--add-dir <repoDir>` 精确白名单）；coder completion 补交付纯度约束（inputs/ 与 .dsh-outputs/ 永不进分支）；dev-flow 图给 requirement/testing 补 crash 一轮重试（无 retry 节点被中断收敛即判死 run）。gc 收窄为 worktree 层（非终态 run 一律保留）。详见 implementation.md §8.5。

---

## 3.5 v1.5 阶段分解（M5–M6，节点插件增强层）——任务级扩排（2026-09-01）

> 插件与运行时**只经 `docs/node-protocol.md` 协议约束组合，不做集成**：双向零 import、env 激活、协议词汇纯物理事实、认协议不认包（v1 节点模型哲学在增强层的延伸）。

### M5 · N2+N3（离线为主 + 冒烟收口）——当前状态：已收口（2026-09-01，主包 104 + 插件 5 测试绿；真模型增强/黑盒双轮实测；实测结论见 implementation.md §8.6）

| 任务 | 依赖 |
|---|---|
| T5.0 monorepo 化：pnpm workspace + `packages/node-plugin` 骨架（运行时依赖零、tsup 构建；主包零构建纪律不破） | — |
| T5.1 插件实现：env 激活静默 + hello / N2 用量 / N3 turn 行 / 观测流；可脱离 orchestra 独立测试 | T5.0 |
| T5.2 supervisor 消费侧：`nodeevents.ts` 唯一翻译点（tail + 尾部折叠 + kind 映射）、`node_hello`/`node_usage` 事件、`budget-exhausted` kind 扩展、status/report 展示、`.node-agent/` git exclude | T5.0 |
| T5.3 安装与探测：orchestra-node 专有 profile（`dsh plugin` 官方装配路径）、spawn 探测切换、`--no-plugin` 黑盒强制 | T5.1+T5.2 |
| T5.4 FAKE 桩扩展为协议参考实现 + 离线测试矩阵（增强/黑盒回归/半写兜底/归因/展示） | T5.2 |
| T5.5 收口冒烟：真模型单节点增强轮（真握手，抓桩漂移）+ `--no-plugin` 黑盒对照轮；文档回写 | 全部 |

**验收**：离线测试全绿（96 既有不回归 + 新增）；真模型 hello/usage/终态全链路落事件；黑盒模式行为与 v1 完全一致。

### M6 · N1 注入（唯一控制语义，gate：P5 实测先行）——当前状态：已收口（2026-09-01，主包 108 + 插件 7 测试绿；P5 gate 三真样本通过；预算软着陆真跑演示 run `rmtikogtawwjm`；实测结论见 implementation.md §8.7）

| 任务 | 依赖 |
|---|---|
| T6.0 P5 前置降级实测：真节点注入收尾消息的行为样本评估；不合格即停下报告，不硬上 N1 | M5 收口 |
| T6.1 插件 socket 下行：`inject`/`cancel` 通用原语（协议词汇纯物理，收尾语义在 text） | T6.0 |
| T6.2 supervisor 预算软着陆：design.md §13.1 `budget.max_tokens` 先行、软线注入（幂等）+ 硬限 cancel + kill 兜底 | T6.1 |
| T6.3 桩 + 测试：软着陆成功路径 / 注入失败回退 kill / 黑盒不受注入影响 | T6.2 |
| T6.4 验收演示 + 文档回写（node-plugin.md §3 定稿、roadmap v1.5 收口） | T6.3 |

**验收**：即 §1 v1.5 行（黑盒/增强双模式握手降级实测 + 预算软着陆演示）。

---

## 3.6 v2 阶段分解（M7–M9，反馈闭环）——任务级扩排（2026-09-01）

> 设计依据 design §6.2/§10.4/§10.5 修订 + ADR-007（条件边谓词封闭词汇与反馈环终止性）。v1 已有窄核（verdict 红→单条声明边回路由），v2 泛化为声明式求值器并清偿三笔欠账：with 载荷断线（goto 节点盲修）、反馈迭代无预算、exhausted 升级后终态死锁（implementation §8.5-13）。

### M7 · v2 图语言与静态验证（离线）——当前状态：已收口（2026-09-01，119 测试绿；实测结论见 implementation.md §8.9）

| 任务 | 依赖 |
|---|---|
| T7.0 design.md 条件边语义修订（§6.1/§6.2/§10.4/§10.5/§16 增补 + ADR-007）+ 本节扩排，先行 docs commit | — |
| T7.1 schema：谓词封闭词汇解析校验（verdict:red / kind:* / exhausted / conflict 预留 / 正向边 when）、成环路由 `max`、未知谓词与 `on: fail` 拒绝；内置图升版 dev-flow@1.1.0（新词汇，语言升版随 schema 同 commit，裸名 latest 自动跟随） | T7.0 |
| T7.2 静态验证：数据边仍 DAG；环只允许由路由边闭合；成环路由 max 必填；环内节点出环边必须带 when；谓词-作用域绑定（verdict/conflict 挂边、kind/exhausted 挂节点）；同触发端同谓词路由唯一 | T7.1 |
| T7.3 非法图测试矩阵（无出口环/未知谓词/on:fail 拒绝/max 缺失/when 缺失/作用域错位/重复路由） | T7.2 |

**验收**：非法图全部在加载时被拒且错误可读；dev-flow@1.1.0 过验证。

### M8 · 求值器与调度执行（离线 + FAKE）——当前状态：已收口（2026-09-01，125 测试绿；实测结论见 implementation.md §8.10）

| 任务 | 依赖 |
|---|---|
| T8.1 条件边求值器（纯函数：契约 verdict + 失败 kind + fold 事实 → 命中路由）；`routed` 事件记谓词原文；verdict 进 contract_checked 事件（fold 可推导节点最新 verdict）；verdict:red 无路由认领 ⇒ 诚实地板 | M7 |
| T8.2 路由感知输入解析：goto 节点输入 = 边 consumes ∪ 已触发路由 with 载荷（按最新登记实例物化进 inputs/——证据回带断线修复） | T8.1 |
| T8.3 反馈预算执行：路由触发计数超 max ⇒ goto 节点升级路由或诚实地板；kind:<k> 升级时刻特异优先于 exhausted | T8.1 |
| T8.4 exhausted 终态定界：abandoned 自 routed 事件推导（零新增持久字段），delivered = 全部节点 succeeded 或 abandoned，消除 deadlock 抛错 | T8.1 |
| T8.5 FAKE 桩扩展：red-n-then-green 可配置轮次；预算×多轮回路观察（M6 结论「软着陆价值域是多轮任务」的实证点） | T8.2 |
| T8.6 离线 e2e 矩阵：多轮收敛循环 / 预算超限升级 / exhausted 放弃终态 / 回路由后中断 resume / with 物化断言 | T8.2–T8.4 |

**验收**：全部矩阵离线绿；既有 110 测试零回归。

### M9 · preset 纪律与 v2 收口（gate + 冒烟）——当前状态：已收口（2026-09-01，125 测试绿；FAKE 确定性收敛 gate demo + 真模型回归/观察两轮；实测结论见 implementation.md §8.11）

| 任务 | 依赖 |
|---|---|
| T9.1 tester 模板落 design §11.3 纪律一（验收标准来自 spec 制品、禁止只重跑生产者测试套件）；coder completion 补「按 test-report 失败要点修复」 | M8 |
| T9.2 CLI 裸名 latest 跟随与 status/report 路由展示核验（谓词原文呈现） | T9.1 |
| T9.3 gate demo：FAKE 确定性收敛——注入必然失败（red×N）→ 自动回路由 → 收敛 delivered（§1 v2 行验收） | T9.2 |
| T9.4 真模型冒烟一轮：真实红→绿反馈闭环（确定性触发：base 预置期望值错误的测试，coder 首轮正确实现必红，按 test-report 反馈修正后绿；flash 档单任务级消耗，D-5 授权内） | T9.3 |
| T9.5 文档回写：implementation §8.9–8.11 实测结论、roadmap v2 收口标记、design 如有实测偏差修订 | T9.4 |

**验收**：即 §1 v2 行（注入一个必然失败的改动，图自动回路由收敛）。

---

## 3.7 v3 阶段分解（M10–M12，并行与拓扑经济）——任务级扩排（2026-09-02）

> 设计依据 design ADR-008（fanout 实例轨与冲突路由）：fanout 字段显式声明 N 来源（`{source, count}`，拒绝裸 `auto`）、实例轨模型（定义不变、基数是派发参数、不扩图）、fan-in 消费者**派发时**试合并（冲突 abort 且不 spawn 消费者）、conflict 路由 goto = 冲突现场直送 + goto-only、解决产物回注下游输入解析、mainline 集成线、verdict 红重臂=全轨、并发内存档位、`ORCH_*` 命名空间注入。v2 的条件边求值器 / 反馈预算 / 事件溯源原样复用。

### M10 · v3 图语言与静态验证（离线）——当前状态：已收口（2026-09-02，132 测试绿；实测结论见 implementation.md §8.14）

| 任务 | 依赖 |
|---|---|
| T10.0 design.md 修订（ADR-008 + §6.1/§6.6/§7.4/§10.4/§10.5/§15/§16-3 增补）+ 本节扩排，先行 docs commit | — |
| T10.1 schema：拆 v1 fanout 闸门，`fanout: {source, count}` 解析校验（source 必须在该节点 consumes 内、count 非空标识符；裸值 `auto` 拒绝并提示显式形态） | T10.0 |
| T10.2 静态验证：fanout source 可解析（生产该类型的节点存在且非自身）；conflict 路由 goto 节点 goto-only（无数据入边）且 consumes 覆盖冲突边 git 信道类型、其 file 信道输入（含 with）在图内有唯一生产者；fanout × 反馈环规则复核（红重臂=全轨，max 语义不破坏） | T10.1 |
| T10.3 非法图测试矩阵（source 不在 consumes / source 自引用 / count 缺失 / conflict goto 带数据入边 / conflict goto 不可定位 / file 输入多生产者 / 裸 `auto` 拒绝） | T10.2 |

**验收**：非法图全部在加载时被拒且错误可读；含 fanout + conflict 路由的图形态过验证。

### M11 · 实例轨调度与 fan-in 合并（离线 + FAKE）——当前状态：已收口（2026-09-02，136 测试绿；实测结论见 implementation.md §8.15）

| 任务 | 依赖 |
|---|---|
| T11.1 N 解析与实例轨派发：fanout 节点首次物化时从 source 制品最新登记实例解析 N（一次、run 内固定；失败=诚实终态失败）→ N 个带 slot 的 node_ready → per-track 派发 / 重试 / 在途判定（替换「每节点单在途实例」假设）；inst 命名 `<node>-i<slot>a<attempt>`；job 文本分工事实行 + `ORCH_FANOUT_INDEX/TOTAL/PORT_OFFSET` env | M10 |
| T11.2 fold 泛化：nodeFacts 完备/新鲜度对 fanout 生产者按**全轨聚合**（全部轨最新 attempt 已登记才算完备）；routed 重臂全轨；`node_ready` 增可选 slot；登记幂等键扩 (run, node, slot, attempt)——状态全推导，零新增持久字段 | T11.1 |
| T11.3 fan-in 试合并（新 `src/repo/merge.ts`）：base 出芽 + 逐 git 生产者 `merge --no-commit`（单生产者退化=分支出芽，行为等价）；干净→合并提交；冲突→abort + fireRoute（`on: conflict`，dispatch 时点新触发路径，消费者不 spawn）；conflict goto 节点=冲突现场直送（merge 不 abort）；`merge_checked` 观测事件 | T11.1 |
| T11.4 解决产物回注（conflict 路由后下游对冲突类型的 git 输入解析改解决节点优先，fold 从 routed+图推导）+ mainline 集成线（多 git 生产者时 = 含全部生产者分支的最新成功实例 tip） | T11.2/T11.3 |
| T11.5 并发槽内存档位默认值：min(8, floor(总内存×50%÷300MB), max(1, cpus−1))，R3 基线（单实例 ≈217MB）；`--jobs` 覆盖优先级不变 | T11.1 |
| T11.6 FAKE 桩扩展（slot 分工行为：分文件=干净合并 / 指定 slot 对写同文件=冲突注入；`--inject` 语法扩展支持 slot 定向）+ 离线 e2e 矩阵：① 3 实例并行→合并→验证 delivered ② 注入冲突→conflict 路由→现场直送→回注→重验证 delivered ③ fanout × verdict 红共存（红回路由全轨重跑后收敛）④ 冲突路由后中断 → resume 收敛 ⑤ 既有 125 测试零回归 | T11.1–T11.4 |

**验收**：全部矩阵离线绿；既有 125 测试零回归。

### M12 · preset 与 v3 收口（gate + 冒烟）——当前状态：已收口（2026-09-02，138 测试绿；CLI 级 FAKE gate demo 两轮 + 真模型并行一轮 delivered（N=4 全并行，661s，967MB 峰值）；实测结论见 implementation.md §8.16，含发现修正五：下行 socket 路径 108 字符上限的双层修复）

| 任务 | 依赖 |
|---|---|
| T12.1 两个新 preset（D-1 欠账清偿）：architecture（consumes [spec]、produces [arch]：接口先行纪律 + `work_packages` 结构化输出形态写死进 completion）+ conflict-resolver（goto-only：现场解冲突、提交合并、登记合并 patch）；内置图升版 `dev-flow@1.2.0`（requirement → architecture → coding(fanout) → testing + conflict 路由 + 既有 verdict 环） | M11 |
| T12.2 gate demo（FAKE 确定性）：3 实例并行编码 → 合并 → 验证 delivered；注入冲突 → 解决路由 → 重验证 delivered | T12.1 |
| T12.3 真模型冒烟（flash，D-5 授权内）：并行 3 实例真跑一轮干净合并交付；冲突演示由 FAKE 承担（真冲突的非确定性构造在 §8.11-4 已证不可靠——红/冲突路径的确定性构造属桩层）；并行内存足迹实测回写并发档位定稿 | T12.2 |
| T12.4 文档回写：implementation §8.14–8.16 实测结论、roadmap §3.7 收口标记与 §1 状态、design 如有实测偏差修订 | T12.3 |

**验收**：即 §1 v3 行（3 实例并行编码 → 合并 → 验证；冲突走解决路由演示）。

---

## 3.8 v4 阶段分解（M13–M15，生产化）——任务级扩排（2026-09-03）

> 设计依据 design ADR-009（v4 生产化：interrupt 人工门禁、回收细则与预算执行）：interrupt `on` 封闭词汇（manual-confirm 生产 / env-changed 预留永假）、消费者派发时触发（试合并与物化之前）、在跑自然收尾后 run 停 interrupted 非终态、`confirm` 放行（resume 等价）、一次性门禁（interrupt_fired 事件推导）；回收细则定稿（成功 run 保 mainline+artifacts、失败 run 保最近 5 个、镜像 label `org.dsh-orchestra.run`、缓存 10 GiB LRU）；预算档位定值 + run 级只汇总不执法 + 同 kind 连续失败退避；deploy preset 最小形态 + daemon 存活检查。v2 条件边求值器 / v3 实例轨与 fan-in 原样复用。

### M13 · interrupt 边与 resume 硬化（离线 + FAKE）——当前状态：已收口（2026-09-03，147 测试绿；断电矩阵发现并修复两处 v1 起潜伏窗口漏洞（未收集 attempt/物化残留）+ FAKE 桩交付纯度修复；CLI 级 gate demo 四流；实测结论见 implementation.md §8.19）

| 任务 | 依赖 |
|---|---|
| T13.0 design.md 修订（ADR-009 + §6.1/§6.2/§7.6/§10.8/§13.1/§16-2 增补与关闭）+ 本节扩排，先行 docs commit | — |
| T13.1 schema 与静态验证：interrupts `on` 封闭词汇校验（manual-confirm 生产 / env-changed 预留）；只挂数据边 leg、同边重复拒绝、与 when 共存规则；非法图测试矩阵 | T13.0 |
| T13.2 执行语义：消费者派发时 gate 检查（when 先、试合并与物化之前）→ `interrupt_fired` control 事件 → 在跑自然收尾 → run interrupted 非终态（fold 推导 awaiting，零新增持久字段）；一次性门禁（重臂不再拦）；CLI `confirm`（含 `--abort`：下游 cancelled、run_terminal 新增 `aborted` 枚举）；resume 对 interrupted 等价放行 | T13.1 |
| T13.3 resume 硬化：断电矩阵扩展（fanout 半程 / 试合并前后 / 登记前后各时点 SIGKILL supervisor → resume 收敛 delivered）；interrupted 态重放（含已落 interrupt_fired 的 gate 边推导） | T13.2 |
| T13.4 gate demo（FAKE 确定性）：断电重放恢复演示（§1 v4 验收①）+ interrupt 暂停 → confirm → 续跑 delivered 演示 + `--abort` 终态演示 | T13.3 |

**验收**：全部矩阵离线绿；既有 138 测试零回归。

### M14 · GC 全量与预算执行（离线 + 实测）——当前状态：已收口（2026-09-03，154 测试绿；磁盘回收演示 repo.git 568KB→118KB（-79%）；实测发现 docker images 无 {{.Label}} 模板改两步法；实测结论见 implementation.md §8.20）

| 任务 | 依赖 |
|---|---|
| T14.1 ref 保留策略：gc 分层清理（成功 run 清实例分支保 mainline+artifacts；失败 run 保留最近 5 个、更早整清）；dry-run 明细先行；对象库/worktree 磁盘占用前后实测 | T13.0 |
| T14.2 缓存与镜像：`~/.dsh-orchestra/caches/` 限额 LRU（默认 10 GiB 可配置）；docker 存在性探测 + `org.dsh-orchestra.run` label prune 悬空镜像（无 docker 环境跳过并说明）；label 规范进 preset 纪律 | T14.1 |
| T14.3 预算执行：run 级 token 汇总（node_usage fold → status/report 展示，不执法）；各 preset max_tokens 落值（ADR-009 决策 7）；同 kind 连续失败重试退避（30s 起指数封顶 5min，contract 不退避） | T13.0 |
| T14.4 gate demo：磁盘回收演示（§1 v4 验收②）——多 run 积累 → gc dry-run 预览 → 实清 → 磁盘对比实测回写 | T14.1/T14.2 |

**验收**：分层清理实测与 ADR-009 决策 6 一致；断言 gc 永不触碰保留面（成功 run mainline/artifacts、在跑 run）。

### M15 · deploy preset、C端文案与 v4 收口（gate + 冒烟）——当前状态：已收口（2026-09-03，156 测试绿；FAKE 全链六节点 gate demo + 真模型一轮 delivered 含 confirm 交互（run `rmtl14wdywjgn`，965.4k tok，deploy-record 含 npm pack sha256 与 docker 不适用诚实论证）；ADR-009 决策 9 when 求值细化；R6 Windows 评估定稿 WSL2；实测结论见 implementation.md §8.21）

| 任务 | 依赖 |
|---|---|
| T15.1 deploy preset（D-1 欠账清偿，ADR-009 决策 8 最小形态：consumes [patch, test-report]、produces [deploy-record]、镜像 label 纪律）+ environment daemon 存活检查（PATH 存在 → 探活）+ 内置图升版 dev-flow@1.3.0（deploy 节点 + `interrupts: {edge: testing->deploy, on: manual-confirm}`——人工门禁示范落点） | M13/M14 |
| T15.2 C端文案：status 多 run 定位（§8.12-6）、report fanout 轨标识（§8.17-8）、run 消耗汇总呈现；fetch 便捷命令（mainline 拉取进用户工作副本，design §7.5） | T14.3 |
| T15.3 R6 Windows 评估（docs：unix socket 108 上限 / 进程组 / 信号 / 路径差异盘点，结论进 implementation.md，不做改造） | — |
| T15.4 收口：gate demo（FAKE 全链含 interrupt 暂停/confirm/断电/回收）+ 真模型冒烟一轮（flash 档，D-5 常设授权内，dev-flow@1.3.0 含 confirm 交互）+ 文档回写（implementation §8.19+、roadmap §3.8 收口标记与 §1 状态、design 如有实测偏差修订） | 全部 |

**验收**：即 §1 v4 行（断电重放恢复演示于 T13.4、磁盘回收演示于 T14.4，M15 汇总演示）+ 真模型一轮 delivered。

---

## 3.9 v5 阶段分解（M16–M18，组合节点与评估）——任务级扩排（2026-09-03）

> 设计依据 design ADR-010（v5 组合节点：结构粒度经济决策）：不设 loop 概念——composer 与经济路由器合一，选择空间 = 产一张图（单节点图 = 结构开销为零的基线）；判据 = 纯模型判断（原则进人格，不设硬规则/打分表，机器事实是输入不是门槛；routing-decision 制品是唯一审计锚点，「理由不充分 = 打回重写」）；输入四信号（任务文本/Node Spec 清单/资源档位/run 预算）+ 历史统计可选（有则附、无则照跑）；升级边默认不产（合法形态、误路由走诚实地板 + report 重跑建议，不做 D-7 消歧）；仅无显式图时路由（--graph = 用户已决策）+ composer 诚实失败（无静默回退）；两段式执行（无 --graph 先跑内置单节点图 compose@1，图制品过同一套静态验证，graph_adopted 事件冻结续跑；不合法 = contract 重试打回）。v2 条件边求值器 / v3 实例轨与 fan-in / v4 interrupt 与回收原样复用。
>
> **2026-09-04 范围剃刀评估（D-9，用户拍板）**：M17 与 T18.1 挂起（各带实证重启条件）、M18 收窄为 C端补齐 + fake 身份跟随 + 文档回写——判据三问（需求是否实测实证 / 收益是否已被覆盖 / 不做是否有界）逐任务过刀，依据与证据见 implementation §8.25。

### M16 · composer 契约与默认路径接线（离线 + FAKE）——当前状态：已收口（2026-09-03，164 测试绿；composer/generalist preset + compose@1.0.0 发货；采纳=重放推导动作断电位形定稿（矩阵⑥两时点实证）；mainline 推导零改动兼容两段；CLI 默认路径改 compose 两段式 + 图回查三级优先；实测结论见 implementation.md §8.23）

| 任务 | 依赖 |
|---|---|
| T16.0 design.md 修订（ADR-010 + §1.4-2/§4/§6.4/§6.6/§15/§16-1/§16-5/§16-6 增补与关闭）+ 本节扩排，先行 docs commit | — |
| T16.1 composer preset（consumes []/produces [graph, routing-decision]；人格 = 粒度经济原则，完成标准含三维理由硬标准）+ generalist preset（单节点图执行者，consumes []/produces [patch]，D-1 名单延伸）+ 内置单节点图 compose@1 | T16.0 |
| T16.2 run 两段式接线：无 --graph → compose@1 先行；graph_adopted 观测事件；图制品验证通过后冻结为执行图；resume 图回查扩展（内置 or run 命名空间图制品）；四信号注入（job 拼 Node Spec 清单 + env 资源档位/run 预算） | T16.1 |
| T16.3 打回重写语义：图制品不合法 = contract 失败重试（既有矩阵）；exhausted = 诚实地板；report 归因 composer 节点 | T16.2 |
| T16.4 FAKE 桩扩展（composer 决策可注入：单节点图/内置图/不合法图）+ 离线 e2e 矩阵：①默认路径 → 单节点图 delivered ②默认路径 → dev-flow delivered ③不合法图打回后重写通过 ④屡次不合法 → 诚实终态 ⑤--graph 显式跳过 composer ⑥compose 阶段前后断电 resume 收敛；既有 156 测试零回归 | T16.2/T16.3 |

**验收**：全部矩阵离线绿；既有 156 测试零回归。

### M17 · 图重版本对账（离线 + FAKE）——当前状态：挂起（2026-09-04，D-9 剃刀评估；重启条件见下，任务表原样保留备重启）

> **挂起依据（implementation §8.25）**：三个动机场景（长任务半程换图 / composer 误路由重跑全量重烧 / fanout 重分解）全部为推演，§8.5–§8.24 真模型轮无一实测触发；替代方案（新 run 全量重跑）正确性完备，M17 买的是纯经济性；"零成本记账"话术低估等价判据复杂度——preset@range 同版本 + consumes/produces 同型只是类型级等价，新图可接类型相同、来源不同的上游，复用旧制品 = 用过期输入洗白 delivered，安全判据需收紧为前缀闭包（复用锚点到根的输入链全部等价），比任务表"对账"重一档且未定稿。
> **重启条件（满足其一即恢复）**：真模型轮出现至少一次「计划修正导致的显著重烧」——以 per-run 报告数值 + incident 记录为准，不需要统计引擎（T18.1 不构成前置）。

| 任务 | 依赖 |
|---|---|
| T17.1 对账机制：图版本身份 + 节点等价判据（preset@range 命中同版本且 consumes/produces 同型）+ 复用 = 登记重指旧制品（reuse 观测事件，零重烧） | M16 |
| T17.2 CLI 入口（对既有 run 以新图重规划，入口形态实现时定稿回写）；类型不匹配 = 不复用（诚实） | T17.1 |
| T17.3 离线 e2e 矩阵：改图重跑半程复用（已完成节点无新 attempt 断言）+ 不匹配不复用 + 重规划中断 resume 收敛 | T17.2 |

**验收**：全部矩阵离线绿；零回归。

### M18 · C端补齐与 v5 收口（D-9 收窄版）——当前状态：已收口（2026-09-04，172 测试绿零回归；T18.2 report 路由决策块 + 误路由重跑建议、T18.5 run_started 记 fake 身份 + resume/confirm 缺省跟随；分层边界实测与回归矩阵见 implementation §8.26；收口后用户级测试见 §8.27——全场景 FAKE 级零 token 通过）

> 2026-09-04 剃刀评估后的存活任务与依据（implementation §8.25）：T18.2 三问全过（需求 grep 实证为零代码空白 + §8.24 用户级实测 C端缺口、无覆盖、M17 挂起后重跑建议成为误路由唯一补救）保留并升位；T18.5 为实测欠账折入（§8.24-5，已烧真钱实证）；T18.3/T18.4 收窄——粒度决策演示已被 T16.4 矩阵①② + §8.24 真跑双层证明、真模型冒烟已由 run `rmtligp3sdg3j` 等效完成；T18.1 挂起（见其重启条件）。

| 任务 | 依赖 |
|---|---|
| T18.2 C端呈现：report 呈现 routing-decision（选中形态/三维理由/否决项）；单节点图终态失败给 `--graph dev-flow` 重跑建议（M17 挂起后为误路由唯一补救） | — |
| T18.5 fake 身份跟随（§8.24-5 实测欠账折入，D-9 拍板）：`run_started` 事件记 fake 身份 + resume/confirm 缺省跟随（事件加法兼容） | — |
| T18.3 回归（收窄）：T18.2/T18.5 新代码常规离线回归；不单独办 CLI 级 gate demo（粒度决策已被 T16.4 矩阵①② + §8.24 真跑双层证明） | T18.2/T18.5 |
| T18.4 文档回写（留文档砍冒烟）：真模型冒烟不重办（`rmtligp3sdg3j` 已等效完成）；implementation §8.25+、roadmap v5 收口标记 | 全部 |
| T18.1 演化数据面（挂起，D-9）：events fold 统计（per preset@ver/graph 的 token 成本、成功率、轮次）→ composer 可选注入。**重启条件（满足其一）**：composer 自扫尽调成本反复超档（§8.24-2 形态再现）或市场前 | — |

**验收（收窄版）**：report 含决策理由与重跑建议；FAKE 级回归绿且既有测试零回归。§1 v5 行验收（composer 不同粒度任务分别产单节点图 / dev-flow + routing-decision 给理由）已由 §8.24 实证满足。

---

## 3.10 v6 阶段分解（M19–M22，用户面 web 模式与图资产）——任务级扩排（2026-09-04）

> 设计依据 design §18 + ADR-011（v6 用户面）：web = 界面层非机制层——零新事件类型、零新状态、六项资产不动；读面 = EventLog/fold/git 纯函数复用 + SSE 增量尾读 + 客户端 refetch（前端不复制 fold）；动作面 = spawn CLI 子进程（不进程内复用 cli.ts）；前端 vanilla TS 零框架、esbuild 产物随包发（`dependencies` 保持为零）、无 dist 体积硬预算；仅绑定 127.0.0.1。图注册处 `<home>/graphs/`（M21）、独立构图会话 B 架构（M22）。监督回路顺序 = 读懂（图可视化）→ 判断（执行叠加）→ 纠偏（门禁/重跑）→ 沉淀（图库）。**用户拍板（D-10）：web 先行**，M19 内部三刀拆分（server+API → 前端最小闭环 → 图可视化），每刀独立可验收。**2026-09-04 重排（ADR-012，D-11）**：M19 三视图 UI 经用户评估不符合会话式心智——插入新 M20「web 重做」（dsh web 蓝本壳 + 节点会话读面），原图注册处顺延 M21、聊天构图顺延 M22；M19 的 server/API 与图布局纯函数复用，三视图 UI 弃用。

### M19 · web 核心（离线 + FAKE）——当前状态：已收口（2026-09-04 三刀全收：刀 1 = T19.1 文档 + T19.2 server/API（web.test.ts 8 用例、curl 端到端门禁流、dist 形态实测，§8.28）；刀 2 = T19.3 前端最小闭环——`src/web/ui/` 十文件 vanilla TS（hash 路由三视图 / SSE 防抖 refetch / 发起表单 FAKE 默认勾选 / 门禁放行 / 制品树溯源内容）+ esbuild browser 构建入 dist/web + serveStatic isFile 守卫，API 契约零改动；浏览器全流程 10/10（§8.29）；刀 3 = T19.4 图可视化——`graph.ts` 纯函数三件 + 视觉三轮修缮 + 门禁标记语义修正，浏览器全流程 25/25（§8.30）；T19.5 收口 = usage.md「Web 界面」章节 + web 命令参考 + §8.27-7 自建图样例对齐（mini-flow 实测 delivered）+ README 同步（§8.31）。gate 三项逐刀验证：浏览器全流程 FAKE 零 token / 189 测试全绿 / dist 形态 web 可用。遗留：§8.27-6 compose-flow 注册表漂移待拍板（不阻塞本阶段，处置候选见 §8.31-4））

| 任务 | 依赖 |
|---|---|
| T19.1 文档前置：design「web 用户面」章节（§18）+ §6.4/§7.2/§15/§16-9 增补与关闭 + ADR-011 + 本节扩排，先行 docs commit | — |
| T19.2 server + API（第一刀）：`node:http` 手写路由——读端点（projects/runs/单 run 详情 fold JSON、graph 三形态[采纳图→内置→显式路径降级]、SSE 事件流、artifacts 树与内容、内置图清单、preset 契约清单）+ 动作端点（POST run/confirm/resume = spawn CLI）+ CLI `web` 命令 + web.test.ts 离线全链路 | T19.1 |
| T19.3 前端最小闭环（第二刀）：vanilla TS 骨架（hash 路由/fetch 封装/SSE 订阅 + 防抖 refetch）+ 项目列表 + run 列表 + 发起表单 + 基本详情（实例时间线/门禁按钮/制品查看）；esbuild 前端构建接入（产物入 dist/web，index.html 以 copy loader 随包）。路由表：`#/`=项目列表、`#/p/:slug`=run 列表+发起、`#/p/:slug/r/:id`=run 详情；样式经 TS 注入 `<style>`（零额外 loader）；API 契约以 `src/web/server.ts` 与 `test/web.test.ts` 为权威（代码即真理，不另立文档防双源漂移） | T19.2 |
| T19.4 图可视化（第三刀）：run 详情图 SVG——冻结图机械生成分层布局，节点（角色+preset）、数据边（when 标记）、路由回边（max）、门禁标记；执行叠加（节点着色 running/succeeded/failed、fanout 轨数、attempt、token）。布局 = 最长路径分层（节点层深 = 到入口节点的最长数据边距离，同层纵向排布；路由回边/门禁按其引用的边挂靠端点绘制） | T19.3 |
| T19.5 收口：usage.md/README 用户面同步 + implementation 实录回写 + roadmap 收口标记 | 全部 |

**验收**：浏览器全流程（选项目 → 发起 fake run → 实时状态 → 门禁 confirm → 制品审阅 → 终态）；`npm test` 全绿零回归；`npm run build` 后 `dist/cli.js web` 同样可用。gate：全程 FAKE 级（零 token；web 是呈现层，真模型消耗不新增授权点）。

### M20 · web 重做（离线 + FAKE）——当前状态：已收口（2026-09-04 五刀全收：T20.0 文档[ADR-012 + v6 重排] + T20.1 读面纯函数三件[201 绿] + T20.2 会话端点/SSE[204 绿] + T20.3 壳骨架刀 2a[205 绿，浏览器 17/17] + T20.4 交互图刀 2b[206 绿，浏览器 14/14] + T20.5 节点会话视图刀 2c[208 绿，浏览器 17/17 种档验收] + T20.6 收口[usage/README 重写 + gate 终验 11/11 dist 形态零报错]，见 implementation §8.32–§8.39。gate 三项：浏览器全流程 FAKE 零 token / 208 测试全绿 / dist 形态 web 可用。遗留：无）

> v6 重排（ADR-012 决策 4，D-11）：本阶段为插入的新 M20；原「图注册处与图库」顺延为 M21、原「聊天构图」顺延为 M22（任务实质不变，仅编号移动）。M19 交付的 server/API 面与 `src/web/ui/graph.ts` 布局纯函数复用，三视图 UI 弃用重写。壳层蓝本 = dsh web（`~/deepseek-harness`，MIT）：AppFrame / 工作区栏（WorkspaceBrowser+tree 分组推导）/ 会话列表徽标与相对时间 / 聊天视图骨架；「一致」= 结构与交互级，不承诺逐像素；移植文件保留上游版权声明。

| 任务 | 依赖 |
|---|---|
| T20.0 文档前置：design ADR-012 + §6.4/§15/§16-10/§18 修订 + 本节扩排与重编号 + implementation §8.32 调研事实回写，先行 docs commit | — |
| T20.1 读面纯函数三件：projectKey 复刻（对照 dsh session-persistence-jsonl/format.ts 规则：分隔符→`-`、`~XXXX` 转义、前导 `-` 剥离、`--slug--` 包裹、251 截断）；zstd 多帧切分解码（帧结构游走切分 + Node ≥24 `node:zlib` zstd API 逐帧——`zstdDecompressSync` 单帧限制绕行）；surface 事件折叠（`user/message`/`assistant/message`/`tool/result` → 渲染行模型，处理 `text-chunks` 等 chunk 打包行与 seq 连续性）+ node:test 单测 | T20.0 |
| T20.2 读面端点：run 详情 JSON 补 inst worktree path（fold 已有，未序列化）；`GET /api/projects/:slug/runs/:id/insts/:inst/session`（+ `/stream` SSE 快照）——运行态与终态同一 `~/.dsh/sessions/` 直写档案（§8.35 修正：无 worktree 明文文件），运行中 = 增量帧尾读 SSE / 终态 = 全量快照，折叠只在 server 侧；诚实降级（FAKE 无会话、档缺失、版本不识别、no-worktree）；web.test.ts 夹具用例（假 sessions 目录树 + 合成多帧 zstd/明文档案） | T20.1 |
| T20.3 壳骨架（刀 2a）：AppFrame 布局（侧栏 + 内容区 + 收起）+ 工作区栏（项目=工作区 → run=会话树、状态徽标 running/awaitingGate/delivered/failed、搜索、相对时间）+ 图工坊特殊工作区占位路由 + 发起表单迁入（FAKE 默认勾选保留）+ hash 嵌套路由 | T20.2 |
| T20.4 交互图（刀 2b）：run 会话主视图 = 交互式图——graph.ts 纯函数沿用，补节点点击/选中态/实例详情抽屉（attempt/slot/相位/用量 → 节点会话入口）；门禁动作与 SSE→refetch 节奏沿用 | T20.3 |
| T20.5 节点会话视图（刀 2c）：三事件气泡渲染器 + 最小 markdown 子集（代码块/列表/粗体，纯手写零依赖）；运行中（SSE 尾读）/终态（归档全量）两形态；FAKE inst 诚实降级占位 | T20.2/T20.4 |
| T20.6 收口：浏览器全流程（工作区栏 → 发起 → 实时图监督 → 点开节点看运行会话 → 门禁确认 → 制品审阅）+ usage.md/README Web 章节按新壳重写 + implementation 实录回写 + roadmap 收口标记 | 全部 |

**验收**：浏览器全流程在 dsh web 同构壳内完成（侧栏选会话 → 图监督 → 节点会话查看 → 门禁 → 制品）；`npm test` 全绿零回归；`npm run build` 后 dist 形态可用。gate：全程 FAKE 级零 token（节点会话读面对 FAKE inst 诚实降级）；MIT 移植文件带版权声明。

### M21 · 图注册处与图库（离线 + FAKE）——当前状态：已收口（2026-09-05 三刀全收：T21.1 机制[locations/resolve 多目录解析 + CLI graphs register/save + 回查免重传，215 绿] + T21.2 web 图库与沉淀[#/graphs 图库视图 + 单图预览 + 一键发起预选 + 沉淀按钮 + run graph 四形态，216 绿，浏览器 14/14 dist 形态] + T21.3 收口[usage graphs 命令参考 + --graph/resume 语义 + Web 章节图库段 + README]，见 implementation §8.40。gate：注册图按名/range 解析正确 / 采纳图可沉淀并被下次 run 引用 / 显式路径图降级面收窄；216 测试全绿 + FAKE 零 token + dist 形态可用。遗留：无——M22 图工坊定稿入库复用同一执法点）

| 任务 | 依赖 |
|---|---|
| T21.1 图注册处：`<home>/graphs/` 命名注册 + range 解析扩展到注册图 + 内置名保留（注册拒重名）+ resume/confirm 回查扩展（已注册图免重传） | M20 |
| T21.2 web 图库：注册图列表/图预览/一键发起（并入 M20 新壳的工作区形态）；run 采纳图命名沉淀入注册处 | T21.1 |
| T21.3 离线矩阵（注册/解析/回查/拒重名）+ 文档回写 | T21.2 |

**验收**：注册图按名/range 解析正确；采纳图可沉淀并被下次 run 引用；显式路径图降级面收窄（注册图按 id 可取）。

### M22 · 聊天构图（离线 + FAKE 为主）——当前状态：已收口（2026-09-05 四刀全收：T22.0 机制定稿[ADR-013：实测 dsh 无管道交互形态 → 每轮 headless 进程/上下文机械重组/多档拼接/FAKE 桩，§8.41] + T22.1 机制层[studio/session + fake/studio 桩 + listSessionArchives，219 绿] + T22.2 web 图工坊[/api/studio 六端点 + chat.ts 共用件 + 两形态视图 + 浏览器 15/15 dist 形态，220 绿] + T22.3 收口[usage/README 图工坊章节 + §8.42]。gate 三项：会话产物入注册处并可被 run 引用[FAKE 全链+M21 引用链] / 默认两段式路径行为不变[全量回归] / 每轮产物过静态验证无豁免[红徽标用例]；遗留呈报：真 dsh 会话端到端冒烟待授权——FAKE 矩阵全绿为前提，见 §8.42-4）

| 任务 | 依赖 |
|---|---|
| T22.0 构图会话机制文档定稿（执行路径已拍板 = A dsh 轻路径，D-12/design §16-10；本刀定稿 spawn 形态、轮次协议、产物落点与校验、定稿命名入库；先行 docs commit） | — |
| T22.1 构图会话：多轮意图 → 图制品 + 决策记录（每轮过同一静态验证）→ 定稿命名入注册处；聊天记录不成为状态源（产物 = 制品） | T22.0 |
| T22.2 web 图工坊视图（M20 占位路由转正：聊天 + 每轮图工件实时呈现 + 校验状态徽标 + 定稿入注册处）+ FAKE 矩阵（合法图/打回重写/定稿入注册处）+ 文档回写 | T22.1 |

**验收**：会话产物入注册处并可被 run 引用；默认两段式路径行为不变；每轮产物均过静态验证（无豁免）。

---

## 3.11 M23 · 交付出口 web 化与 run 基线显式化（离线 + FAKE）——任务级扩排（2026-09-06）

> 设计依据 design ADR-014（D-13，用户拍板）：ux-loop 真实使用实测交付闭环断裂——合并决策信息（制品/报告）在 web、决策动作（同步 mainline 进本地工作副本）只在 CLI；伴生坑 = repo.git 永不更新（用户手动 push 维持基线）+ run 无法指定起点分支。护栏：fetch 界面化受限形态（spawn CLI / ff-only 不代决 / `--into` 界面显式提供客户端记忆 / 仅 127.0.0.1）；读面补齐为纯函数复用，零机制新增。

### 当前状态：已收口（2026-09-06：C1 docs（ADR-014/D-13 + 本节扩排）→ C2 CLI（--base + syncMirror，实测发现 --bare clone 不写 fetch refspec 必须显式指定）→ C3 server 三端点 + 图片分派 + quotepath → C4 UI 五处 → C5 收口，全量 234 绿零回归；真实数据 API 级实测通过（branches/report/png）；**遗留呈报：浏览器级验收在本会话环境不可执行**（browser-use 后端为空 + chromium 缺 libnspr4 系统库），验收钩子已沉淀 `.dsh/skills/start-web-ui.md` 待下轮 ux-loop 执行；随刀清偿文档欠账 = 1a2a35b 演示模式下架未同步 usage.md 两处陈旧描述。实测结论见 implementation §8.46）

| 任务 | 依赖 |
|---|---|
| T23.0 文档前置：design ADR-014 + §7.3/§7.5/§16-9/§18 修订 + 本节扩排 + §8 D-13，先行 docs commit | — |
| T23.1 CLI：`run --base <ref>`（rev-parse 校验、拒 `-` 开头）+ `syncMirror`（run 启动前源同步，显式 refspec、不 prune、失败诚实报错）+ cli 测试（同步生效 / --base 钉死分支 tip） | T23.0 |
| T23.2 web 读面：GET branches（同步后 for-each-ref 排除 run/*）、GET report（buildRunReport 直用）、制品图片 Content-Type 分派 + quotepath 硬化 + web 测试矩阵 | T23.0 |
| T23.3 web 动作面与 UI：POST fetch（delivered 守卫 → spawn CLI）+ 同步块（into 输入 + localStorage 记忆 + spawn 轮询 + 手工指引呈现）+ 制品点击修复（re-click 收起/失败重试）+ 报告折叠块 + 发起表单起点分支 + web 测试 | T23.1/T23.2 |
| T23.4 收口：全量测试零回归 + 浏览器实测（点击开收重试/图片/报告/同步两路/带分支发起）+ usage/README 同步 + implementation 实录回写 + 本节收口标记 | T23.3 |

**验收**：web 端交付闭环成立（delivered run 页面：看报告与制品 → 点同步 → mainline 进本地工作副本，不可快进时界面给手工指引）；`run --base` 基线钉死指定分支 tip 且镜像同步后基线含源仓库最新提交；`npm test` 全绿零回归。gate：全程 FAKE 级零 token。

---

## 3.12 M24 · 验证结论上浮与图为中心的注意力呈现（离线 + FAKE）——任务级扩排（2026-09-06）

> 设计依据 D-14（用户拍板，多轮 ux-loop 讨论）：M23 补齐交付决策动作（fetch 按钮）但**决策依据缺席**——测试结论早在契约制品（`test-report.json` 的 verdict + summary），运行时只消费 verdict 比特供路由（contract/validate.ts 只解析 verdict 字段），summary 全文被丢弃，交付报告/制品树从不打开制品内容（信息在、通道断，与 M23 前的 fetch 闭环断裂同构）。设计原则：**设计决策围绕图来做**（图是 run 的地图，节点是注意力落点，内容进节点注意力卡，页面不按终态特化重排——用户否决前一版「delivered 特化第一屏」的以偏盖全方案）；**不做 diff 视图**（信任支点 = 独立验证结论，用户不重做代码审查）；**不加完成自述制品**（tester summary 够裁决）；**任务不作页面标题**（变长且将多模态的内容，标题锚点 = run id）。

### 当前状态：已收口（2026-09-06：T24.0 docs（77da657）→ T24.1–T24.3 一刀代码（0270a89）→ T24.4 收口，全量 240 绿零回归（+4：报告收集与节 / web detail+report 端到端 / 角标聚合与渲染）。实测结论见 implementation §8.47：登记树条目 = inst/basename（首跑撞出修正）；角标聚合取节点最新 attempt（中间轮红已被路由消费，不冒充终态红）；浏览器级验收仍受环境限制（M23 遗留呈报同款），验收钩子 `.dsh/skills/start-web-ui.md` 随下轮 ux-loop 执行；收口后迭代（同日用户反馈「图库/做出来的图点不开，看不到节点配置」）：图节点契约读面——`/api/presets` 扩全字段 + nodeinfo 契约卡共用件 + 图库/图工坊预览节点可点开 + 注意力卡增契约区（四区→五区），全量 247 绿，见 implementation §8.49；二轮迭代（2026-09-07，用户反馈「graph 节点任务描述不友好」）：契约卡人话行（`/api/presets` join preset.yml name/description）+ 指令原文中性标签深折叠，全量 249 绿，见 implementation §8.50）

| 任务 | 依赖 |
|---|---|
| T24.0 文档前置：design §7.3（run 会话主视图改写：图为中心/节点注意力卡/结论角标/标题锚点）+ §7.5（裁决依据面）+ 本节扩排 + D-14，先行 docs commit | — |
| T24.1 verdict 纯读：`collectVerdicts`（contract_checked 事件 verdict 比特 + `verdictOutputOf` 图反查载体 + 登记树 `git show` 读 summary；图不可回读诚实缺席）+ web detail 载荷补逐实例 verdict + web 测试 | T24.0 |
| T24.2 CLI 报告：buildRunReport 头部 verdict 一节（同一 collectVerdicts，报告只做渲染）+ report 测试 | T24.1 |
| T24.3 web UI：图节点结论角标（graphSVG，red 是路由事实不改相位色）+ 节点注意力卡四区（结论/制品/过程/会话，证据点击直达制品查看器）+ layout() 三态特化溶解（图全态打头，failed 留终态横幅）+ 标题锚点回归 run id + web-ui 测试 | T24.1 |
| T24.4 收口：全量测试零回归 + implementation §8 实录 + usage web 面同步 + 本节收口标记 | T24.2/T24.3 |

**验收**：delivered run 在 web 一图一卡内取得裁决依据（角标答方向、验证节点注意力卡答内容——summary 原文 + 证据直达）；CLI 报告头部含 verdict 一节；过程记账（attempt/token/时长）不再占据 delivered 态第一注意力层；FAKE verdict 夹具复用（桩已产 `{verdict, summary}` 制品）；零新机制、零新事件、零状态字段。gate：全程 FAKE 级零 token。

---

## 3.13 M25 · 交付闭环主干化：产出分支物化与两种集成出口（离线 + FAKE）——任务级扩排（2026-09-06）

> 设计依据 design ADR-015（D-15，用户拍板，多轮讨论收敛）：第一性拆解「用户仓库状态 = 事实 + 意图」——产品自动化**事实物化**、不代决**语义合并**；旧 fetch 把两者耦合（ff-only 借道用户当前分支）逼出「预开任务分支对冲 / fetch 前站对分支 / 分叉后手工 merge」三个手势。统一心智 = 主干开发：run 基于 main 起跑（缺省显式展示，非隐形协议）→ 产出分支物化 → 集成 = 分支合入 main（本地 `merge` 或托管 `pr`，同语义不同传输：merge commit 集成线、可整体 revert、人审 diff 为闸门）。护栏：物化只写运行时命名空间 `run/*` 分支、用户既有 ref 永不触碰；merge 冲突 abort 停摆不代决；pr 缺 gh/无 origin/失败诚实给手工命令；推远程仅显式命令内发生（「明示才推」不动）；run 启动零新增网络依赖。

### 当前状态：已收口（2026-09-06：T25.0 docs（4f38cf7）→ T25.1 CLI（1b38c34，cli 12 绿含 +4 新用例）→ T25.2 web（141e2fa，16 绿）→ T25.3 收口，全量 243 绿零回归。实测结论见 implementation §8.48：base 缺省 main 显式展示（无 main 诚实拒绝不静默回退）；fetch 物化同名分支（同 tip 幂等零退出、被移动不覆盖）；merge 冲突用例须显式 --base 旧基线制造 add/add（FAKE 产物内容定值，同基线二跑 commitAll 拒空提交）；pr gh 前置检查先于推送防悬置 + DSH_ORCHESTRA_GH 环境缝为 web 端点测试通道；tsc 非门禁（HEAD 既有 304 错误）以零新增自律。收口后二轮用户实测迭代：交付出口反馈条（动作行只放按钮/结果进正文轻量反馈条/按钮只表动作态）+ merge 目标语义修正（缺省合入 main 不借道当前检出分支，--branch 可选 + web ▾ 展开分支清单——主干闭环自洽，见 ADR-015 修订）；收口后三轮迭代（2026-09-08，用户报「web 看不出制品合并状态」）：集成状态读面——delivered run 页终态行下新增「集成」行（合入/推送/PR 徽章查 git/gh 既有事实：gh PR 优先 + ls-remote/ancestry 兜底 + into 副本本地对账，零新事件零新状态，D-14「信息在、通道断」范式；合入基线分支名缺省 main 与出口同源——run_started.base 存的是 sha；266 测试全绿，浏览器级验收仍受 M23 既有环境限制，见 implementation §8.54））

| 任务 | 依赖 |
|---|---|
| T25.0 文档前置：design ADR-015 + §7.5 交付出口改写（物化/两出口/base 缺省展示）+ 本节扩排 + D-15，先行 docs commit | — |
| T25.1 CLI 机制刀：base 缺省 main（启动行 `base: <ref>@<sha10>` 展示；无 main 诚实拒绝；显式 --base 原样）+ fetch 语义修订（物化同名分支，不 force、分歧拒绝不覆盖）+ `merge`（物化 + --no-ff 进当前检出，冲突 abort + 手工指引停摆）+ `pr`（物化 + origin 刷新落后警示 + push + gh pr create；`--gh` 可执行覆盖为测试缝）+ 命令清单/usage 行 + cli 测试（缺省解析与展示 / 物化幂等与分歧 / merge 成功-幂等-冲突 / pr 假 gh 成功-缺 gh 指引-无 origin 拒绝） | T25.0 |
| T25.2 web 面：POST `/runs/:id/merge`、`/runs/:id/pr`（delivered 预检 + into 必填，spawn CLI；pr 透传 base）+ delivered 动作区三按钮（同步到本地/合并进本地/推送并开 PR，共用 spawn 轮询与指引呈现）+ web fetch 既有用例改物化语义 + web 测试 | T25.1 |
| T25.3 收口：usage.md（快速上手循环改写 + fetch 语义 + merge/pr 命令参考 + 故障排查表）+ README 同步 + implementation §8.48 实录 + roadmap 收口标记 + `website/docs/usage.html` 重渲染（website-image 新鲜度门禁）+ 全量测试零回归 | T25.2 |

**验收**：delivered run 的完整集成路径全程无「预开分支/站对分支」手势——fetch 物化 `run/<id>/mainline` 进用户副本且当前分支/工作区零触碰；`merge` 在本地 main 上产出可整体 revert 的 --no-ff 合并提交（冲突停摆给指引）；`pr` 把分支推上 origin 并建 PR（离线可测：本地 bare origin + 假 gh 脚本；缺件诚实降级给手工命令）；run 启动行显式打印 base 解析结果。gate：全程 FAKE 级零 token、run 启动零网络。

---

## 3.14 M26 · 发起 run 体验重做与节点级覆盖（离线 + FAKE）——任务级扩排（2026-09-08）

> 设计依据 design ADR-016（用户发起，2026-09-08）：web 发起表单重做为 dsh 新建会话 hero 蓝本（前置条件 chip 化 + 输入卡主角 + 底部控件行，ADR-012 视觉纪律延伸）；选图后内嵌图可视化（复用 M19 布局纯函数与 data-node 点击锚点），节点可点开配置卡——**run 级节点覆盖**：模型档（值域 = `default` + MODEL_VARIANTS 封闭集合，install 全量物化变体档）+ token 上限（只覆盖 max_tokens，BudgetGuard 执法不变）；覆盖键 = 节点名、仅显式 `--graph`（现场构图节点未定即拒绝）；记入 run_started 事件（`node_models`/`node_budgets`），resume/confirm 从日志回放；web POST runs body 对称扩展 + 服务端封闭集合校验。护栏：只发送显式覆盖、未触碰节点走 preset 契约缺省；图选「agent 现场构图」时配置面隐藏；旧 home 未重装 → 覆盖档存在性 fail-fast 提示（不静默降级）。

### 当前状态：已收口（2026-09-08：T26.0 docs（fe365d6）→ T26.1 机制（cf77b3d）→ T26.2 web（e759581）→ T26.3 收口（f12f6b5），全量 263 绿零回归（+9）。实测结论见 implementation §8.53：型号目录以 dsh llm-deepseek 官方目录为事实源（v4-flash/v4-pro）+ vision 实验档；install 全量物化变体档与 preset 声明解耦；launchModelTags 首版 specs 缺席仍展示缺省型号被测试撞出误标风险（声明 vision 的节点会标 flash）→ 收紧与 run 读面同口径；dev-flow 门禁用例改断言门禁态 + confirm 放行顺带覆盖事件回放。**收口后二轮（用户验收迭代 + 设计修订）**：① 两处 UI 缺陷实测修复（c5c7604）——SVG 被 el() 挂成转义文本改 innerHTML 注入、chip 行 flex-wrap 换行改 grid 三列排定；② **用户拍板撤销档位制（D-16 修订）**——模型覆盖从档位变体（default/pro/vision）改为**具体型号直选 + 思考深度**（`--node-model <节点>=<型号>` + `--node-effort <节点>=<off|high|max>`），MODEL_VARIANTS 变体物化废弃、改 spawn 期按全局缺省档拷贝改写生成实例 settings+patch，node-spec `model:` 语义改节点默认型号，能力降级保护不做（用户拍板自由选择风险自担）；**三轮（同日，用户实测反馈）**：缺省项文案改 `default (xx)`、模型清单改 dsh 环境聚合（与 dsh web 同源，修 zai-coding-cn 缺失——硬编必漂移）、覆盖值改 `<provider>/<型号>` 复合、生成 settings 文档全量透传用户 settings（整文档替换语义下插件段必须随行）；浏览器级验收受环境限制（M23 遗留同款），钩子 `.dsh/skills/start-web-ui.md` 随下轮 ux-loop 执行）

| 任务 | 依赖 |
|---|---|
| T26.0 文档前置：design ADR-016 + §13.1 两行增补 + 本节扩排 + D-16，先行 docs commit | — |
| T26.1 机制刀：install.ts MODEL_VARIANTS 增 `pro` 档 + 全量物化变体档；events（RunStartedEvent 增 `node_models`/`node_budgets` + fold 透出）；loop.ts（RunGraphOptions 增覆盖、启动期校验[节点名∈图/变体档存在]、run_started 记录、resume 回放事件优先、exec modelVariant 覆盖[default→剥变体 patch]、BudgetGuard cap 覆盖）；cli.ts（`--node-model`/`--node-budget` 解析，要求 --graph、值域校验诚实拒绝）+ 机制测试 | T26.0 |
| T26.2 web 刀：server POST runs body 增 `nodeModels`/`nodeBudgets`（校验 + 旗标翻译）；前端 launchForm hero 重构（chip 行/输入卡/底部控件行，表单语义单源保留）+ 新 graphConfig 面板（图可视化 + 节点配置卡 + 覆盖 chip 清单，纯函数可直测）+ api/style/dashboard/launch 适配 + web 测试 | T26.1 |
| T26.3 收口：usage.md（run 命令参考新旗标 + Web 章节「发起 run」重写）+ README 同步 + implementation §8.51 实录 + roadmap 收口标记 + 全量测试零回归 + dist 构建 | T26.2 |

**验收**：显式选图发起 run 可按节点覆盖模型档与 token 上限且全程 FAKE 零 token 验证（事件记录/fold 回放/exec 参数组装断言/guard cap 生效）；未覆盖节点行为与现状逐字节一致（全量回归）；发起表单 hero 形态 + 选图即见图、点节点即配置；缺省路径（现场构图/未传覆盖/非法值/旧 home 缺档）全部诚实拒绝或隐藏入口，无静默降级。gate：浏览器级验收受环境限制则 API 级 + dist 形态验证，钩子沿用 `.dsh/skills/start-web-ui.md`。

---

## 3.15 M27 · merge 出口按有无 origin 分流（离线 + FAKE）——任务级扩排（2026-09-08）

### 当前状态：已收口（2026-09-08：T27.0 docs（ab9e973）→ T27.1 CLI（ad60c1a）→ T27.2 web（93aef05）→ T27.3 测试（a18b666）→ T27.4 收口，全量 292 绿零回归（+6）。实测结论见 implementation §8.55：clone 夹具自带 origin remote——旧形态回归锚须显式移除（ADR-018 后「into 仓有无 origin」是可观察行为分叉）；物化护栏与方向反转互斥（测试合并提交使本地 run 分支领先交付 ref 被快进护栏误拒、断掉 merge → pr 闭环）→ 改「含交付 sha 即不重物化」，真分叉仍拒绝；闭环第二程 e2e 锚定（merge 后 pr 推送含测试合并提交的分支）。gate 三项：既有无 origin 用例保持绿（回归锚）/ 有 origin 闭环 merge 后 main 未被写入且 pr 可推送 / 逃逸口显式 --branch 走旧形态且警示可见。**收口后一轮（同日，用户实测反馈）**：集成状态行按同一分流分发徽章分组——有 origin 只出远程组（合入/推送/PR）、无 origin 只出本地组、未探测全组（implementation §8.55-6）；**二轮（同日，用户 UX 反馈，两迭代定稿）**：有 origin merge 钮长文案「检出 run 分支并集成 main（测试）」→ 单钮「检出测试分支」（动作恒定：检出 run 分支并合入 main，无可选项——中间形态「切换分支 + ▾ 选集成分支」被否决：非 main 来源会把外来提交带进后续 PR；「集成 main」式主宾不清措辞同废；implementation §8.55-7；293 绿）；**三轮（同日）**：无 origin 纯本地形态下 pr 钮不出现（pr 需远程，死按钮收起；implementation §8.55-8）

> 设计依据 design ADR-018（用户拍板，2026-09-08）：本机实录——同一批 run 经 merge 出口合入本地 main、又经 pr 出口走 GitHub PR 合入远程 main，两处合并提交 SHA 必不同（时间戳/committer 参与决定），本地 main 与 origin/main 结构性分叉（`git pull` 报 divergent）。merge 出口按 `--into` 仓库有无 `origin` 分流（`git remote` 只读探测，零网络）：无 origin 纯本地形态现状不变（合入 main 即集成完成）；有 origin 方向反转——检出 `run/<id>/mainline`、main 合进 run 分支（测试集成在 run 分支），main 只由远程 PR 合入 + `git pull --ff-only` 写入；显式 `--branch` = 逃逸口（尊重 + 分叉警示）。web 交付出口按钮随分流（新无状态 GET exit-mode 探测端点，服务器零状态）。分叉检测护栏/自愈（B）与纯文档纪律（C）明确不做——A 在结构上消除分叉，护栏与文档只治标。

| 任务 | 依赖 |
|---|---|
| T27.0 文档前置：design ADR-018 + §7.5 分流表述 + ADR-015 修订注、usage.md merge/pr 两形态改写、roadmap §8 D-18 + 本节扩排，先行 docs commit | — |
| T27.1 CLI 刀：cmdMerge 分流（`git remote` 探测；有 origin 缺省 = 检出 run 分支 + main 合进 run 分支 + 收尾引导 + 落后 origin/main 零网络提示；显式 `--branch` 逃逸口走旧形态 + 警示；无 origin 现状逐项不动） | T27.0 |
| T27.2 web 刀：GET `/api/projects/:slug/exit-mode?into=` 探测端点（只读、失败降级 false）+ api.ts `exitMode` + view-run.ts merge 钮随分流（文案/隐藏 ▾/不传 branch/反馈条收尾提示） | T27.1 |
| T27.3 测试刀：cli.test.ts「有 origin」形态组（分流正形/幂等/冲突停摆/逃逸口警示/main 缺失跳过）+ 既有无 origin 用例零改动回归锚 + web 端点探测用例 | T27.2 |
| T27.4 收口：npm test 全绿 + implementation.md 回写实测 + roadmap 收口标记 | T27.3 |

**验收**：有 origin 仓库 merge 后 HEAD 驻留 `run/<id>/mainline`、`refs/heads/main` rev-parse 前后不变、main 是 run 分支祖先、合并提交 message = `orchestra: merge main into run <id>` 且双亲；幂等/冲突停摆/逃逸口警示/main 缺失跳过各有用例；纯本地仓库既有用例零改动保持绿（回归锚）。gate：全量测试零回归；有 origin 闭环 = run delivered → merge（main 未被写入）→ pr 推送链路不回归。

---

## 3.16 M28 · 发起期模型能力硬拦截（vision）+ spec.model 生效修复（2026-09-09）

### 当前状态：已收口（2026-09-09：T28.0 docs（cd27983）→ T28.1 契约（schema/聚合/解析/判定）→ T28.2 生效（install 裸 id 修复 + CLI 硬拦）→ T28.3 web 读面 → T28.4 收口，全量 309 绿零回归（+16）。实测结论见 implementation §8.56：dsh 模型接入实证收敛为官方两插件家族（deepseek + pi-ai，settings 级完全自定义且能力字段一等）→ 探针方案放弃、静态聚合分支固定 2 无增长税；dsh-llm-pi-ai 合并链（entry.input ?? 内置 ?? defaultInput + modelOverrides 补丁）必须整链复刻——漏读 modelOverrides 会把合法配置误判 text-only 造成拦截误杀；裸 id spec.model 此前被 spawn 期静默丢弃（splitComposite 裸 id = null 保持基线）——「显示 vision-exp、实际跑 flash」的显示与运行时不一致随本阶段修复；dist 产物滞后新 schema 会被 presets install 模板自检撞红（自检读源仓 presets/），dist 重建是发字段变更的固定动作）

> 设计依据 design ADR-016 修订四（用户拍板，2026-09-09）：**能力 = 声明，与型号本质无关**（vision 型号未声明 `inputModalities: image` 时 dsh 同样拒图）——判定零型号本质推断，orchestra 零自制能力事实。四层：① 事实层 = 既有 dsh 环境聚合目录扩展读取声明字段（`llm-deepseek.models[].inputModalities` / `llm-pi-ai` 的 `models[].input` + `modelOverrides` + 路由 `defaultInput` 合并链复刻 + pi-ai 内置数据 `input`；出口统一 `inputModalities`；兜底常量不带模态）；② 声明层 = node-spec 可选 `model_requires: [vision]`（显式字段，不从默认型号推断——推断双向都会错）；③ 执法层 = CLI 发起期 fail-fast（有效型号 = 覆盖 ?? spec.model ?? 全局缺省；目录命中且无 image 声明 → 拒；目录外 → 放行+提示 fail-open；resume 不改判）；④ 兜底 = dsh 请求期拒图既有行为不动。连带前置修复：`model:` 裸 id 在 spawn 期被静默丢弃（显示 vision-exp、实际跑全局缺省档）——裸 id 解析规则（目录命中优先全局缺省 provider 组 → 唯一命中 → 否则全局缺省 provider + 裸 id，fail-loud）。撤销修订一「能力降级保护不做」的 image 部分。

| 任务 | 依赖 |
|---|---|
| T28.0 文档前置：design ADR-016 修订四 + §13.1 行 v6 四修 + 本节扩排 + D-16 补记，先行 docs commit | — |
| T28.1 契约刀：schema.ts `model_requires`（词汇封闭 vision）+ ux-eval 声明 + dshmodels.ts 聚合扩展（input/inputModalities/合并链/出口归一）+ `resolveModelComposite` 解析函数 + `checkVisionRequirement` 纯函数（同步签名不变，四调用点零改动） | T28.0 |
| T28.2 生效刀：install.ts 裸 id 经解析函数改写（fail-loud）+ cli.ts 发起期硬拦（图加载后、run_started 前，fake 同拦——纯参数校验同 parseNodeModels 口径） | T28.1 |
| T28.3 web 刀：GET /api/models 透出 `inputModalities` + PresetSpecView 透出 `modelRequires` + 下拉 vision 后缀 + 配置卡 needs-vision 警示 + nodeinfo「需要视觉」行 + server parseNodeOverrides 同函数预检 400 | T28.2 |
| T28.4 收口：npm test 全绿 + usage.md/README 同步 + implementation.md 回写实测 + roadmap 收口标记 | T28.3 |

**验收**：needs-vision 节点被覆盖为无 image 声明型号 → CLI exit 1 且报因早于 run_started；覆盖为 image 声明型号 → 放行；spec.model 默认路径 → 目录外放行+提示（fail-open）；裸 id spec.model 生效回归（生成实例 settings 的 agent-default-model = 解析后复合形态，非全局缺省）；聚合合并矩阵（settings 声明/内置回落/defaultInput/modelOverrides/兜底常量 text）；293 基线零回归。gate：全量测试零回归；「档位/能力约束不做」相关既有断言（presets/web-ui vision 标注）保持绿或同口径更新。

---

## 3.17 M29 · agent skill 与插件壳：第三方 agent 操作面（离线 + FAKE）——任务级扩排（2026-11-04）

> 背景：CLI 的主要用户是第三方 agent（ZCode / Claude Code 等）。把命令面包成 agent skill（SKILL.md 手写层 + usage.md 生成 references + 插件壳分发）。**触发 = 手动 B 档**（用户点名产品或显式委托语义才触发；普通编码请求不自动触发——成本重力（误触发 = 1M 级 token）+ 模式切换决策归用户，「明示才发车」与 pr 出口「明示才推」同构）。skill 纪律内核：**发车单**（任务书原文 + 图选择（`graphs list` 清单 + agent 带理由推荐 + 用户拍板）+ base 缺省 main + 成本量级，一次确认；failed 不自动重跑）、**监控零轮询**（后台任务完成通知驱动；退出码 0 三义性——delivered/awaiting-confirm/aborted 都退出 0，判态读输出尾部；`stop` 是运行中合法中断入口）、**三道授权门**（G1 成本并入发车单 / G2 门禁永不代决 / G3 外发（init/merge/pr/装机）逐次明示）、**跨会话零记忆恢复**（projects 按 source 匹配 cwd → status → 探活 → resume）。`--fake` 不进 skill（演示是人面向 CLI/web 的入门路径，非委托语义）。compose 路径的采纳图回执在 run 退出通知时汇报（report routing-decision 块）；「采纳前人工把关」记开放问题（若做属产品机制，ADR 级）。配套 CLI 读侧三件（全只读薄层，零新事件零新状态，复用 fold/解析）：`projects`（slug 找回 + 跨项目概览）、`graphs list`（图清单元数据，发车单推荐数据源）、`--version`（版本探测）；顺带补账 `stop` 的 usage.md 命令参考（design §6.12 已定稿、手册滞后）。

### 当前状态：已收口（2026-11-04：T29.0–T29.5 全落。gate 双侧实证——机器侧四场景（主线生命周期三停点/S3 拒绝/S5 failed/S6 恢复，implementation §8.75）+ 用户侧真实会话三组（S1 负向不触发 / S2 B 档双形态触发进发车单 / S3 斜杠命令受理，实测通过）；收口后修正两轮（PR #102 版本探测三态+锚 0.4.0、PR #103 发车单节点配置+models 读口，锚 0.4.1 随 v0.4.1 发布解除）；CLI 侧 projects/graphs list/models/--version 随 v0.4.0/v0.4.1 发布；插件 0.1.2（本地 marketplace 形态）。**开放项后置**：marketplace 正式发布与 Claude Code 插件壳（方案 B 的分发增强层，待用户启动）

| 任务 | 依赖 |
|---|---|
| T29.0 docs：usage.md（projects/graphs list/--version + stop 补账 + 退出码表）+ README 命令一览 + 本节扩排，先行 docs commit | — |
| T29.1 CLI 读侧：`cmdProjects`（目录枚举 + origin 读取 + runView 复用）+ `graphs list`（graphCatalog + parseGraph 元数据）+ `--version`（package.json 就近读取）+ commands 行补 stop/projects + cli 测试 | T29.0 |
| T29.2 skill 手写层：SKILL.md（守门式 description 双语触发词 / 调用后校验边界 / 发车单 / 监控协议 / 三道门 / 恢复剧本 / 任务书撰写指导 / 汇报格式 / 失败三选项） | T29.1 |
| T29.3 references 生成管线：commands/errors/graphs 从 usage.md 对应节生成 + CI 漂移校验脚本 | T29.2 |
| T29.4 插件壳：plugin 结构 + `/dsh-orchestra` slash command（进受理流程，不直发）+ 本地 marketplace 安装 | T29.2 |
| T29.5 验收：场景矩阵 dogfood（负向触发 / B 档触发 / 非 git 仓库拒绝 / 生命周期含门禁 / 失败不自动重跑 / 跨会话恢复；`--fake` 由验收指令注入）+ implementation 实录回写 | T29.3/T29.4 |

**验收**：场景矩阵全过（负向不触发为关键项）；`npm test` 全绿零回归；生成件与 usage.md 零漂移（CI 校验）。gate：全程 FAKE 级零 token。

---

## 3.18 M30 · 插件分发通道：仓库即市场（三应用同装）——任务级扩排（2026-11-04）

> 背景：M29 开放项「marketplace 正式发布」启动（用户拍板；**DSH 适配整体搁置**——防递归红线随停，插件市场路径不触 `.agents/skills` 无递归暴露面）。事实修正（用户指正 + 文档/真实市场仓库核实）：**Codex v0.110+ 有完整插件系统**（`codex plugin marketplace add`、仓库根 `.agents/plugins/marketplace.json`、接受 Claude 兼容 manifest 与 hooks）——原通道 3（CLI `skill install` 自装命令）撤销，Codex 并入仓库即市场；长尾文件位仅剩 DSH（已搁置）。通道 2（官方市场提交：anthropics/claude-plugins-official PR + Codex 官方市场）观察一轮后启动。

### 当前状态：已收口（2026-11-04：T30.0–T30.2 全落。发布链 = 私有主仓唯一源 → plugins/** 变更合入 main 即 CI 快照同步公开仓 yiwufen/dsh-orchestra-plugins（纯产物、零历史暴露，快照式优于 subtree split 的评估见 implementation §8.76；PAT = PLUGINS_MARKETPLACE_TOKEN fine-grained 仅该仓 contents:write）。三端 git 形态实测全过：Claude Code / Codex（codex plugin marketplace add）/ ZCode（git 市场形态顺带验证）add → install → S1 负向不触发 / S2 B 档进发车单；一轮修正 = Claude Code marketplace schema 严于 ZCode（owner 必填对象），对齐官方清单字段集后过（PR #109）。**开放项后置**：T30.3 通道 2 官方市场提交（anthropics/claude-plugins-official PR + Codex 官方市场，待用户启动）；DSH 适配搁置（防递归红线随停）

| 任务 | 依赖 |
|---|---|
| T30.0 docs：roadmap 本节 + README「作为 agent 插件使用」安装节 | — |
| T30.1 通道 1：**市场面自包含于 `plugins/` 目录**（用户拍板：未来只公开该目录，仓库根零配置）——`plugins/.claude-plugin/marketplace.json`（Claude Code + Codex desktop 同一份双吃）+ `plugins/.agents/plugins/marketplace.json`（Codex CLI：source local + policy 形态）+ 插件目录 `.claude-plugin/plugin.json`（与 `.zcode-plugin/` 并存，物理共享 skills/commands）+ 一致性测试（清单交叉对账 + 仓库根零配置断言）；原 `plugins/marketplace.json`（ZCode 根级清单）冗余退役——.claude-plugin 形态即 ZCode 文档化本地市场主形态 | T30.0 |
| T30.2 公开市场仓 + 用户侧实测：plugins/ 快照自动发布管线（workflow plugins-marketplace：plugins/** 变更合入 main 即同步 yiwufen/dsh-orchestra-plugins——纯产物仓，快照式零历史暴露，优于 subtree split 的方案评估见 implementation §8.76）；三端以 git 形态（`marketplace add yiwufen/dsh-orchestra-plugins`）安装，跑 M29 同款 S1/S2 触发矩阵 | T30.1 |
| T30.3 通道 2（后置）：官方市场提交（质量门槛：README/严格 schema/示例；观察自有渠道一轮反馈后） | T30.2 稳定后 |

**验收**：三端 marketplace add → install → skill 触发行为与 M29 收口口径一致（负向不触发 / B 档触发进发车单）；一致性测试钉住清单零漂移。

---

## 3.19 M31 · 图形态重组前置：压力实测（D-20 立项 + 实测授权点）——任务级扩排（2026-11-06）

> 背景与提案全文：[proposal-loop-reorg.md](./proposal-loop-reorg.md)（D-20：方向立项 + 本阶段实测授权；dev 节点取型等其余决策点待实测后随 M32 拍板）。核心命题：交付环（loop）为主形态——code-loop 新旗舰、dev-flow 两步退役、fanout 三层处置、并行出运行时进对话层。**本阶段只做实证，不做重组**：code-loop 旗舰化的 gate = 实测二（tester 作为环预言机的偏差率）；不过关 → 先 preset 纪律修法（提案 §2.5）或提案回炉。

### 当前状态：已收口（2026-11-06：T31.1/T31.2 全落——实测一 aborted-fetch 事实确认；实测二 run `rmw4ddp9yncyx` delivered，tester 偏差 0（人工复核四步证实，§8.77），环路径 FAKE 补验过；T31.3 用户裁量 M32 启动，PR #112 合入）

| 任务 | 依赖 |
|---|---|
| T31.1 实测一（FAKE 级，零 token）：dev-flow 走到门禁 → `confirm --abort` → `fetch` 行为核对（aborted run 的取回路径事实——deploy 尾巴论证的知识补全，不阻塞主线） | — |
| T31.2 实测二（**真模型授权点**，flash 档单任务级，T9.4/T12.3 模式）：code-loop 试点图（夹具 preset `pilot-dev`：consumes [spec] → patch，不预支决策点 2 取型）真实复杂任务全链跑。观察点：① tester 红绿判定 vs 人工复核偏差率 ② spec 制品失真程度 ③ 失败/回环集中层。结论回写 implementation.md §8 | — |
| T31.3 结裁量：偏差可控 → M32 扩排提上日程（剩余决策点 2/3/5/6/7 随之拍板）；不可控 → preset 纪律修法前置（验收清单/测试代码伴随）或提案回炉 | T31.2 |

**验收**：实测二结论明确可裁决（偏差率数值 + 人工复核记录）；实测一行为事实入账；M32 启停有据。gate：实测二为唯一真模型消耗点（单任务级）。

---

## 3.20 M32 · 图形态重组：code-loop 旗舰化与内置清单重组（离线 + FAKE）——任务级扩排（2026-11-06）

> 设计依据 design ADR-024（D-20 立项；M31 实测 gate 通过：tester 偏差 0 / 环调度验证 / 成本 ≈1/6–1/13，implementation §8.77）。剩余决策点 ②–⑦ 经剃刀检验并入本扩排一次定稿：dev 节点取型 = 实施时定稿回写（T32.1）；dev-flow 降级第一步本阶段、第二步观察期后独立刀；fanout 观察窗默认 ≥2 版本或 60 天零引用（ADR-024 决策 4）；插件六项归 M33（§3.21）；M32–M33 划分即本两节。

### 当前状态：已收口（2026-11-06：T32.0–T32.5 全落含官网子刀——code-loop 旗舰 + implementer@1.0.0（决策点 2 收口 = 新 id）、纪律修法 req-analyst/tester@1.1.0、读面重组、叙事四面（README/usage/references/官网整站：hero SVG 重画交付环 + 动画时序重编 + 红线第 2 条随 ADR-024 修订）；全量 414/413/0/1 绿 + dist 重建；实录见 implementation §8.78。**遗留呈报：浏览器级视觉验收在本会话环境不可执行**——chromium 缺 libasound2/libnss3 家族 5 库且 sudo 需密码（M23 同款），文本级验证全过（JS 语法/动画 id 契约 10/10/SVG 锚点衔接/叙事一致性），用户侧装库后可补截图验收）

| 任务 | 依赖 |
|---|---|
| T32.0 docs 先行：design ADR-024 + 本节与 §3.21 扩排 + 提案状态行（→ 已立项实施中），先行 docs commit | — |
| T32.1 code-loop 落地：dev preset 转正（pilot-dev 夹具 → 正式 id，实施时定稿回写；夹具从 home 注册表退役）+ `graphs/code-loop@1.0.0` + usage.md 内置图节 + 测试矩阵（FAKE 端到端含红回环注入用例——复用 M31 注入形态 `verify=red-first@N`） | T32.0 |
| T32.2 preset 纪律修法（ADR-024 决策 6）：req-analyst 模板 completion 增「验收清单逐条可机检」硬要求 + tester/coder 模板 test-report 伴随测试代码；FAKE 桩契约适配（断言写不变量层） | T32.0 |
| T32.3 内置重组读面：dev-flow 描述行改写（适用条件标注）+ compose 选择面区分（graphs list 机制图标注 + web 图库/发起图下拉打标降权）+ mini-flow 文档示例退役（自建图指南换 code-loop 变体示例） | T32.1/T32.2 |
| T32.4 叙事重写：README（快速上手/命令一览/卖点行——"并行编码"退场，改"独立验证的交付环"）+ usage.md 快速上手 + 官网 index.html（机制/示例/上手屏，website 设计红线照守）+ 插件 references 重生成（CI 漂移校验）+ website-image 新鲜度联动 | T32.3 |
| T32.5 收口：全量测试零回归 + code-loop 发起/红回环 FAKE 级验收 + implementation §8 回写 + roadmap 收口标记 | 全部 |

**验收**：code-loop 为图下拉与发车单推荐主选项；FAKE 端到端含红回环用例绿（红 N 轮收敛 delivered）；dev-flow 选择面末位且描述含适用条件；compose 三选择面带机制图标注；叙事四面（README/usage/官网/插件 references）与内置清单一致；全量测试零回归。gate：全程 FAKE 级零 token（真跑实证 M31 已付，不重复；M32 期间真跑自然红样本作持续观察项积累）。

---

## 3.21 M33 · 插件发车单升级：委托顾问化（离线 + FAKE）——任务级扩排（2026-11-06）

> 设计依据 proposal-loop-reorg.md §2.6 + ADR-024 决策 5（多 run 编排）。六项全落 SKILL.md 手写层与既有读面，零新事件零新状态零机制变更；「装了本插件的 agent 交付类任务不自己动手」（委托隔离价值）与「评估是建议不是门禁」为两条体验红线。

### 当前状态：已收口·机器侧（2026-11-06：T33.1 六项 + T33.2 多 run 剧本全落 SKILL.md 与 slash command，references 零漂移、plugins.test 绿，实录 §8.80；**用户侧场景验收待执行**（M29 同款 dogfood：B 档触发看发车单三新栏/意图变更剧本/收车裁决包）——插件市场快照随 main 合入自动同步）

| 任务 | 依赖 |
|---|---|
| T33.1 SKILL.md 六项：发车单适配评估（绿黄红分级，真红旗四条）/ 任务书完成标准必填 / 多节点图 spec 制品登记后可跳过提醒 / 收车裁决依据包（verdict + summary + 拍板前看什么 + 集成选项）/ 意图变更剧本（stop → 评估 → 新 run/resume/abort 三选项）/ 形态量级对比（与 composer 词汇对齐） | M32 |
| T33.2 多 run 编排剧本：发车单拆任务 → N run 并发 → git 原生合并定序（对话层，不进运行时）；`graphs list` 推荐面随 M32 重组后的清单口径 | T33.1 |
| T33.3 验收：场景矩阵 dogfood（绿灯零打扰直发 / 红旗给替代 / 意图变更三选项 / 收车裁决包呈现）+ references 重生成 + implementation 回写 | T33.2 |

**验收**：场景矩阵全过（绿灯零打扰为关键项）；references 与 usage.md 零漂移；既有 M29 场景矩阵（负向不触发/B 档触发）零回归。gate：全程 FAKE 级零 token。

---

## 3.22 M34 · dsh ≥0.2 配置面适配：profile patch 事实源与版本窗口拒载（离线 + FAKE + canary）——任务级扩排（2026-11-06）

> 设计依据 design ADR-025（D-21）。触发 = 新机器实测：dsh 0.2.x（npm latest 0.2.2-rc.1）废弃 settings.yaml 机制，orchestra 读侧（模型目录聚合丢第三方组）与写侧（spawn 换档 patch 静默失效）双断（隔离安装逐环复现，implementation §1 缺口标注）。三次同根因（win32 shim / pi-ai 路径 / settings 机制）触发结构收口：dsh 事实源整体迁至文档化公开契约档。

### 当前状态：已收口（2026-11-06：T34.0–T34.5 全落。触发探查 + ADR-025 docs 先行（docs/adr-dsh-02x-settings）；实现六决策全落——读侧 profile patch 事实源（显式清单在场即聚合，pi-ai 数据降模态补充源）/ 写侧 agent-default-model 单 entry patch（透传机制删除，`<home>/dsh/` 资产废弃 + install 单次迁移旧资产）/ dshVersionInfo 窗口 ≥0.2 + run 前拒载 / dshEnvIssues 矛盾分级（版本外拒跑、配置在别处警告指路）/ doctor 只读命令含 --verify 换档核验 / dsh-canary.yml 每周零 token 五断言；usage/README 版本窗口声明同步。420 测试零失败（dshmodels/presets 重写 + 版本/矛盾/迁移矩阵）；隔离 0.2.2-rc.1 环境端到端验收五项（A 诚实缺席 / B 红灯指认 headless 迁移 / C 补 patch 后 glm 组回归 / C2 换档 dump-config 实证生效 / D 本机 0.1.5 拒载）。实录 implementation §8.82。观察项：node-plugin 依赖 dsh 0.1.x devDeps，0.2 机器增强模式实测留观）

| 任务 | 依赖 |
|---|---|
| T34.0 docs 先行：design ADR-025 + ADR-016 修订五指针 + implementation §1/§2 缺口标注 + 本节扩排，先行 docs commit（本节即含） | — |
| T34.1 读侧迁移：`dshmodels.ts` 聚合主事实源改 `<DSH_HOME>/profiles/orchestra-node/cordis.patch.yml`（llm-pi-ai entry `config.providers` + llm-deepseek 系 entry models 覆盖），pi-ai data 目录降级为 inputModalities 补充源；跨 profile 矛盾检测（他 profile patch 有 llm-pi-ai 而 orchestra-node 缺 = 红灯指路不代迁）；`settings.yaml` 读取路径删除（含 `userDshSettingsFile` 消费面四调用点） | T34.0 |
| T34.2 写侧迁移：spawn 换档改 `- id: agent-default-model` 单 entry patch（provider/model/reasoningEffort），废弃实例 settings 文档全量透传与 `settings` entry path 指向（`renderOverrideSettingsDoc` 机制删除）；orchestra-node profile 物化在 0.2.x 下的兼容性核实（bundle 组装/patch 叠加/profile 初始化）；凭据面核实（新版凭据存储位置，原位原则不变） | T34.0 |
| T34.3 版本窗口 + 拒载 + doctor：dsh 版本探测（findDshPackageRoot 包根 `package.json` version，零 spawn）+ run/spawn 前置检查（<0.2 拒载 + 矛盾红灯拒跑）+ `doctor` 只读命令（版本窗口/事实源健康度/凭据原位/patch 生效核验——dump-config 对比）；矛盾红灯 = `settings.yaml.imported` 迁移痕迹或 llm-pi-ai 痕迹在场而聚合缺组即显式报错，静默降级只留「无任何第三方配置痕迹」机器 | T34.1/T34.2 |
| T34.4 canary + 声明：CI schedule 对 npm 最新 dsh 跑零 token 冒烟（干净 DSH_HOME + 合成配置含 llm-pi-ai 段 + boot 至凭据报错 + readModelCatalog 断言 glm 组在场 + patch 生效断言）；usage.md/README 版本窗口声明；dist 重建 | T34.3 |
| T34.5 收口：全量测试零回归（dshmodels 单测迁移 + 新增 profile patch 解析矩阵/版本探测矩阵/矛盾红灯矩阵）+ implementation §1/§2 回写实测结论 + roadmap 收口标记 | 全部 |

**验收**：0.2.x 隔离安装环境下 models 命令/web 面板 glm 组在场；换档 patch 实际生效（dump-config 对比断言）；dsh <0.2 拒载文案正确；矛盾场景（迁移痕迹/他 profile 配置）红灯不静默；canary workflow 对 0.2.2-rc.1 全绿。gate：离线 + FAKE 级为主；canary 冒烟零 token（boot 至凭据报错即停，不调模型）。

---

## 3.23 M35 · 原子单节点图族与会话层动态派发（离线 + FAKE）——任务级扩排（2026-11-10）

> 设计依据 design ADR-026。触发 = 用户场景实证：①装插件的项目会话对小改动就地执行会占用主工作区阻塞并行任务，需要「隔离 + 最小结构」直通形态（单节点只能经缺省两段式获得，每次先付 composer 尽调 800k/1800s）；②会话层动态派发（coding 单发 → 基于 --base 叠加链单发验证 → 会话读 verdict 决策回炉）无形态与范式支撑。核心事实：运行时输入解析是图内边解析（loop.ts resolveInputs），可独立发车的原子节点必须 consumes [] 自足（generalist 先例）；无 failure_routes 时契约验证不解析 verdict（validate.ts:84），red 是制品事实、run delivered——零机制改动即成立。

### 当前状态：已收口（2026-11-10：T35.0–T35.5 一刀全落（docs 与实现同 PR——纯数据与消费侧变更，无机制刀口可拆）。verifier 三件套 + 两张原子图出厂；usage/README 决策表/SKILL/refs 五面同步；发布协调随版（主包 0.6.0 + 门槛八处同升，8.81 钉子防再发）。single.test 常驻回归（静态 + FAKE e2e 含 --base 接力链）+ contract 不变量断言（verdict 不执法）；424 测试 423 绿零回归；dist 重建 + dist 形态 graphs list 实测两新图在内置段。实录 implementation §8.83。**遗留**：~~npm 0.6.0 人工发布~~（已于 2026-11-10 发布，tag v0.6.0 → CI 全链绿，registry latest = 0.6.0，GitHub Release 含 tgz + SHA256SUMS）；真模型首跑与 skill 范式 dogfood 待自然发生）

| 任务 | 依赖 |
|---|---|
| T35.0 docs 先行：design ADR-026 + 本节扩排，先行 docs commit（本节即含） | — |
| T35.1 verifier preset 三件套（consumes [] / produces [test-report, verify-code]，验收标准来自任务书，验证目标经 base 链进工作树；1200s/800k 同 tester 档） | T35.0 |
| T35.2 原子图两张：`code-single@1.0.0`（generalist → patch）+ `verify-single@1.0.0`（verifier → test-report），纯图数据出厂零代码 | T35.1 |
| T35.3 usage.md：内置图表 +2 行 / preset 表 +1 行 / 会话层动态派发用法（接力 + 持环示例）；`npm run skill:refs` 再生成 references | T35.2 |
| T35.4 SKILL.md：推荐规则加原子图档（明确小改动 → code-single 直通）+「多任务并行」节扩为对话层编排（同 base 并行 / 串行接力 / 会话持环判据） | T35.3 |
| T35.5 收口：presets.test 闭集 + 新图加载断言 + 全量回归零失败；implementation 实录回写；dist 重建 | 全部 |

**验收**：`--graph code-single` / `--graph verify-single` 显式直通跳过 composer（发车即执行图）；verify-single FAKE 全链 delivered 且 red 结论经 test-report 制品可读（verdict 不执法不判失败）；graphs list 含两新图；整环/持环判据在 SKILL.md 与 usage.md 单源一致。gate：离线 + FAKE 级（涉及模型调用的测试一律不进套件）。

---

## 3.24 M36 · DSH 适配重启：委托操作面 dsh 原生插件（离线 + FAKE + 进程内集成）——任务级扩排（2026-11-20）

> 设计依据 [proposal-dsh-plugin.md](./proposal-dsh-plugin.md)（定稿：发车单即拍板，本节为扩排）。背景：M30 搁置的「DSH 适配」重启——搁置根因是防递归红线（orchestra 的节点本身就是 dsh 会话，节点侧误装委托 skill = 无限套娃），本阶段把红线从「搁置回避」翻成「三道闸显式设防」后放行：闸 1 = supervisor 真节点 spawn env 恒注入 `ORCH_NODE='1'` 使 delegate 在节点侧静默失效（闸在 supervisor 与插件两端各持一半）、闸 2 = 宿主前言红线行（兜底手工装配）、闸 3 = doctor 对 orchestra-node profile bundles 对账红灯。形态：新源包 `packages/delegate`（`@dsh-orchestra/delegate`，cordis 函数插件）把四宿主单源 skill 注册进 dsh 会话（`ctx.skills.register`），产物目录 `plugins/dsh-delegate/` 纯产物零构建脚本、git `#path:` 安装——不走 npm 发布、不登记 marketplace.json；SKILL.md 正文零改动（单源纪律），dsh 差异全部收敛进一段构建时前言，description 从 frontmatter 构建时抽取（不手写第二份）。

### 当前状态：已收口（2026-11-20：T36.0–T36.5 一刀全落（智能体团队三路并行交付——提案先行 commit 2908153 / delegate 源包+产物+AB 层 d28ee83 / 运行时两闸 4b449c8 / 文档+CI+静态钉子 1141d88+9cb6990+8f5fff3 / Lead 终审同步提案与收口）。全量零回归：根 437 测 433 绿 0 失败（4 skip 既有环境项）+ node-plugin 7/7 + delegate 6/6；产物双 build sha256 零漂移 + 提交后重建 git status 干净。cordis/dsh-skill 实测发现四条（effect disposer 语义/inject 硬约束/source 为 get() 校验面/sourcemap 相对路径）实录 implementation §8.89。**用户侧真机 dogfood 已补验**（2026-11-20：专用 profile 本地路径安装 + 三探针真会话——P1 目录可见 YES / P2 skill 工具加载且红线行逐字可见 / P3 `ORCH_NODE=1` 负向 NO；随刀修正安装命令 profile 语义——dsh 无 default 隐式回退，改指用户实际会话 profile，三面文档同步）。npm 发布/marketplace 登记按提案 §6 不做）

| 任务 | 依赖 |
|---|---|
| T36.0 docs 先行：proposal-dsh-plugin.md 定稿 + 本节扩排，先行 docs commit（本节即含） | — |
| T36.1 delegate 源包（A 层）：`packages/delegate` 工程件（tsup/tsconfig，devDeps 钉死 cordis 4.1.0 + dsh-skill/dsh-tool-skill 0.2.2-rc.1）+ `src/index.ts` apply()（ORCH_NODE 闸 + 服务缺席静默 + 读包内资产注册）+ `assets-src/preamble-dsh.md` 前言唯一源 + description 单源抽取 + A 层单测（mock ctx，提案 §4.1–4.3/§5.1） | T36.0 |
| T36.2 B 层进程内集成：真 cordis Context + 真 dsh-skill + 真 dsh-tool-skill 手动驱动 `agent/pre-step` waterfall，正负两用例（装 delegate 目录有条目 / 不装无条目——防递归断言的因果面），零 LLM 零 token（提案 §5.2） | T36.1 |
| T36.3 产物目录与 CI 漂移：`plugins/dsh-delegate/` 纯产物组装（dist + assets + 无 scripts 的 package.json + cordis.patch.yml）+ plugins-marketplace 触发面扩 `packages/delegate/**` 与发布前产物零漂移校验步 + npm-release 增 delegate 套件步 + test/plugins.test.ts 仓内静态钉子（提案 §4.4/4.5/§5.5） | T36.2 |
| T36.4 运行时两闸：`src/scheduler/loop.ts` 真节点分支 env 恒注入 `ORCH_NODE='1'`（FAKE 分支不注入）+ 根套件 spawn env 断言（黑盒/增强双路）；`cmdDoctor` orchestra-node profile bundles 误含 delegate → 红灯 + 卸载指引 + 夹具用例两枚（提案 §4.6/4.7/§5.3/5.4） | T36.0 |
| T36.5 收口：全量测试零回归（根套件 + node-plugin 套件 + delegate 套件）+ implementation §8 实录回写 + roadmap 收口标记 | 全部 |

**验收**：提案 §5 六条全过——A 层单测（注册载荷/闸 1 插件半边/服务缺席静默）、B 层进程内集成（目录条目在场与负向不在场）、spawn env 断言（黑盒/增强两路恒含 `ORCH_NODE=1`）、doctor 夹具（误含红灯 + 指引 / 不含无报错）、产物校验（CI 重建零漂移 + 仓内静态钉子全绿、包内无 prepare/build 脚本、package.json 与 patch 行 name 一致）、全量零回归。红线：`plugins/dsh-orchestra/` 四宿主单源零改动；npm 不发布、marketplace.json 不登记（明确不做项）。gate：离线 + FAKE + 进程内集成级，涉及模型调用的测试一律不进套件。

## 3.25 M37 · 旗舰交付质量：判据对账纪律与验证证据面（离线 + FAKE + 已执行的真模型负对照）——任务级扩排（2026-11-27）

> 设计依据 design ADR-027。触发 = 用户发起的研究「如何优化旗舰工作图、如何保证实现的就是对的」：五个立场两轮独立评审 + 两项离线实验（verify-code 差分重放、66 处变异）+ 一次用户授权的真模型负对照（15 个种子，2.30M token，`verify-single` + glm-5.3）。结论：已证实的漏验全部落在判据层（spec 是否忠于任务原文无人对账），验证者判断称职（验收点到的缺陷抓 10/12，没点到的 0/3），留下的验证证据弱于判断（同一批变异 verify-code 2/10 对验证者 8/10）。旗舰拓扑不动——不加节点、不加门禁、不加运行时机制，只补判据、证据纪律与读面。实录 implementation §8.90。

### 当前状态：已收口（2026-11-27：T37.0–T37.6 全落，本地分支 `feat/code-loop-criteria-reconciliation` 提交，**未推送、未发 PR**——推送与合入待用户明示。全量 443 测 442 过 / 0 失败 / 1 既有环境性 skip；delegate 6/6、node-plugin 7/7；skill refs 零漂移、delegate 资产重建一致。实录 implementation §8.90（研究与落地）、§8.91（落地效果实测）。**落地效果实测已收口**（§8.91，用户授权的真模型消耗，两天 5.59M 折算 token）：第一版纪律的判据链基线——构建破损类漏验能拦、两个干净交付 0 误红，范围缩窄与落点替换未拦住 → 纪律收紧（落点原样保留，451e4f7），收紧版复测——两个历史案例在验证者层面均判红且均为真红（M36 的红对照主仓历史核实：锁文件缺 `packages/delegate`、CI 工作流零改动，当时靠人工补救），四个干净交付零误红；真实任务端到端自然红回环闭环一次（红是真缺陷，返工后绿，独立行为复核通过）。过程发现三条待用户定（§8.91-10）：红回复验强度（契约缺口）、需求节点 crash 重试（图数据）、落点等价性自裁（规格层方差，验证者层已兜底）。实测顺带修掉一处读面缺陷（93f9715）；一处文档冲突已呈报待裁定（§8.90-9）；实测中途的服务端 1310 拦截触发条件未明（§8.91-9））

| 任务 | 依赖 |
|---|---|
| T37.0 docs 先行：design ADR-027（判据优先级、三类红因、报而不红、req-analyst 对账、验证代码纪律、思路制品两节、读面上浮、明确不做清单）+ §11.3 / §13.1 增补 + 本节扩排，先行 docs commit | — |
| T37.1 preset 纪律修法：req-analyst@1.2.0（任务原文对账表、歧义与假设节、不放宽原文、行为要求不降级为字符串存在性、标准检查默认入清单、需人审标注）+ tester@1.3.0（任务原文优先、对账首步与「对应」的尺子、三类限定红因、标准检查兜底、`reservations` / `unverified`、验证代码必须真的在检查）+ implementer@1.2.0（思路制品固定「歧义解读」「已知限制」两节）；presets.test 不变量层钉子 | T37.0 |
| T37.2 图数据：`graphs/code-loop@1.0.0.yml` 的 verify 节点 crash 重试 1 → 2；code-loop.test 钉子 | T37.0 |
| T37.3 读面：`src/report/verdicts.ts` 解析 checks / reservations / unverified（纯读登记树）+ report「验证结论」节上浮逐条验收计数、失败明细、保留项、未验证项 + 「解决思路」节上浮两节原文 + report 增「规格对账」节（规格制品两节原文，需求登记后即可读——发车 agent 的合法读口）+ web 节点卡证据行（零 DOM 纯函数）；单发验证（无 verdict 路由）的结论上浮——载体口径收口 `verdictCarrierOf`（FAKE 桩与读面共用，契约执法仍只认路由）；FAKE 桩同步产出新契约字段；回归用例 | T37.0 |
| T37.4 对话层与用户面：SKILL.md（发车单验收写事实不写测试 + 覆盖自检、监控协议增「规格对账」步并删去「不看也行」、收车读两节与保留 / 未验证项、main 前进过先跑仓库检查；插件版本随 skill 内容递增，CLI 门槛不动——新读口随下一个主包版本发布，旧版 CLI 诚实降级）+ usage.md（preset 表版本与描述、code-loop 细读、report 描述）+ references 再生成 + delegate 资产重建（零漂移） | T37.1 |
| T37.5 收口：全量测试零回归 + implementation §8.90 实录（研究、离线实验、真模型负对照、落地清单与未做项）+ roadmap 收口标记 | 全部 |
| T37.6 落地效果实测（用户另行授权的真模型消耗，隔离 home）：两版纪律的判据链各 4 个种子（M36 / fin-trace 原样交付 + 两个干净交付）、规格重写 ×2、真实任务端到端 ×1；结论与过程发现记实录 §8.91，不带修法（过程发现三条待用户定） | T37.1–T37.4 |

**验收**：三个 preset 的对账 / 报而不红 / 验证代码纪律成文于 completion 且版本全仓无漂移；code-loop 的 verify crash 重试钉为 2；report 与 web detail 对含新字段的 test-report 渲染出逐条验收、保留项、未验证项，对旧制品（无新字段）诚实不出现空节；思路制品两节按固定标题上浮；规格对账两节按固定标题上浮且需求登记后即可读；单发验证（verify-single）的 report / detail 显示验证结论与证据（verdict 不执法只呈现）；`skill:refs:check` 零漂移、delegate 产物重建后 `git status` 干净；全量测试零失败。gate：离线 + FAKE 级；真模型消耗仅限已执行的一次负对照（用户授权），落地后的真跑观察（对账表与保留项出场率、新红因的误红率、模型对新字段的遵从度）留后续自然积累。2026-11-27 增补：用户另行授权的落地效果实测已执行（T37.6，§8.91），这三项观察有了首轮样本。

## 3.26 M38 · 独立评估流水线：以用户裁决为锚点的提质飞轮（零 token 为主 + 常设日限内的真跑）——任务级扩排（2026-11-27）

> 设计依据 design ADR-028。触发 = 用户在 ADR-027 之后要求建一条与产品解耦、经 CLI 启动产品的评估流水线（提案 [proposal-eval-pipeline.md](./proposal-eval-pipeline.md)，三方多 agent 五轮讨论，用户逐项拍板：参考档 `glm-5.3-flash`、常设日限每日 ≤1 亿 token、其余按建议）。目标 = 提高交付质量：今天「交付有没有真的完成需求、有没有缺陷」是用户人审时判断的，这些判断是优化下一代 graph（结构 + 节点人格）的锚点。与 ADR-027 同向：判据链用纪律修，负对照方法在此变成可重复的资产；产品改动为零。立项实录 implementation §8.92。

### 当前状态：进行中——E1 首次评估已出数并经用户确认（2026-11-30：种子段 + 判据链探针 19 棵树 + 验收集首批 3 个锚点回放已裁决；拆段获用户认可）；E0 gate ② 部分达成（已确认裁决 44 条、待办 26 条）、③ 仍未达（没有带缺陷的裁决）；变异库已移植并复现 M37（2026-11-28；分支 `feat/m38-eval-pipeline` 已推送、**PR #143 已开**（2026-11-30，用户指示；合入待用户）。正式报告 [eval-e1-report.md](./eval-e1-report.md)，实录 implementation §8.93。**E1 读数（调优集，flash，n=1，单次观测）**：常规题交付率 5/5、完成需求率 5/5，全部一次判绿；验证代码交付上一致 5/5、base 上无一通过、反例 3/3 判红；**需求拦截率 0/4**（需求节点在 3/4 的题里标了「需人审」，图没有停，4 道全部交付）；探针 19 棵树：缺陷树判红 14/15、干净树判绿 4/4，**机械核实的真红 4/15**（10 棵带干净孪生树的里 6 棵的验证代码在干净交付上也失败——多数是把缺陷的字面写死进了测试），另 10 棵已由用户确认（2026-11-30：9 棵真红、`chain-m36` 核实为假）→ **已知漏验拦截率 13/15**（报告 §3.6）；同一棵树两次运行一红一绿；**验证代码逐条**（同一份代码放到验证者当时看到的缺陷树上 vs 干净孪生树）：判红时验证代码自己也红 8/10、至少一条判别用例 8/10；全部 19 棵上**验证代码与判色一致 16/19**，对不上 3 棵都是判了红而验证代码在那棵树上全绿（报告 §3.3）；验收集首批：3 个真实锚点回放交付 3/3、泄漏哨兵 3/3，验证代码三级回放前两级 3/3 · 3/3，**质量读数 3/3 · 0/3 · 3/3**（用户 2026-11-30 裁决 3 条 yes；锚点库已确认裁决 44 条，待办 26 条，`anchors worksheet` 出工作单）；变异库回放（零 token）复现 M37：应抓 42/51、规格外 0/15，66/66 逐条一致（按修正后的装配与隔离规则重放，读数与逐个 killedBy 不变）；字段遵从度四项 28/28；成本折算 5.3M / 原始 28M，零限流。候选（未证实，杠杆在产品侧）：问题被写下来但没有一环停下来；验证者对删掉断言原行为的既有用例不敏感；类型检查在节点沙箱里做不了；验证代码写死缺陷字面或检查过宽；n=1 有翻转。**E0 gate**：① 锚点建档——达成（真实 home 257 个锚点、338 条交付）；④ 全量测试绿且零模型调用——达成（须带 `DSH_HOME=<隔离>` 跑）；⑤ 真实 home 零写入——**真跑路径达成，回放路径此前不实、现已按机制收口**：评估器在检出树里起进程的位点（装配、验证代码回放、隐藏检查、矩阵回归检查、变异回放）只有一个环境出口 `replayEnv`，HOME / DSH_HOME 指进工作目录（§8.93-18）；**本会话写过真实 `~/.dsh` 两次**（一次是仓库测试套件的缺口——三个用例跑 `presets install` 不隔离 `DSH_HOME`；一次是评估器重放验证代码时没隔离——验证代码会在树里跑那三个用例），都把 orchestra-node profile 重链到临时检出，均已手工重链到全局安装包的 node-plugin（§8.93-10 / §8.93-15 / §8.93-18）；② 裁决确认——**部分达成**（用户 2026-11-30 裁决 3 条回放交付，并按口径「通过了就记 Yes」回填 41 条历史交付——只读核对当时的检查节点末次判绿才记；锚点库已确认裁决 44 条；待办 26 条 = FAKE 桩测试 5 + 没有验证记录 19 + 没交付完 2，`node eval/cli.ts anchors list --pending`）；③ 可回放且检查经反例验证的缺陷锚点——**未达**（已确认裁决 44 条、都没记缺陷 ⇒ 缺陷检查 0 条；`checks derive` 出反例矩阵 88 行（参考解 35 · 手修前 9 · base 44）× 22 列，未执行；照「通过了就记 Yes」的口径验收集里不会出现带缺陷的样本）。**T38.4**：`checks derive` 机械部分已做；M38.4 已全落：M37 资产 19 棵树入清单（闭集模式、钉提交）并已全部真跑；镜像仓、任务书与变异补丁在仓库外的评估资产库并带哈希清单；变异库以补丁形式移植（`mutants replay`，零 token，断网），验收达成（复现 42/51 与 0/15，66/66 一致）。**T38.8**：按用户 2026-11-28 的指示（「端到端完成…包括第一次的评估结果」）先跑了**种子段、判据链探针与验收集首批 3 个锚点的不计分回放**（真值来自隐藏检查与预注册预期，不等裁决）；**锚点段首批 3 个已裁决**（每个回放交付都有裁决；其余锚点未跑）；把 T38.8 拆段**用户已认可**（2026-11-30）；机械核实的判据**不改**（用户裁定，仍按整份通过 + 人工确认）；日限按**原始口径**计（用户裁定，ADR-028 决策 9 已改）；15 棵负对照树超出 roadmap 对 E1 的点名范围，不认可可整栏不计。**未做项**：锚点段其余锚点（每回放一个多一条待裁决）；`ux-loop`（真实使用的主流图）**先不纳入**评估集（用户 2026-11-30）——回放它要起本机 web 服务，隔离方式待定；通用变异算子（对任意交付自动生成变异，要另立设计）与 T38.9（E2）；检查的 LLM 起草（须另授权）。**顺带呈报**：维护者的真实注册表交付主链仍是 1.1.0（仓库已是 1.2.0 / 1.2.0 / 1.3.0）——重跑 `presets install` 即生效；产品测试套件的 `DSH_HOME` 缺口（`code-loop` / `dist-smoke` / `single` 三个用例）在产品侧，不在评估任务范围——在任意检出跑 `npm test` 都会重链真实 profile）

| 任务 | 依赖 |
|---|---|
| T38.0 docs 先行：design ADR-028（定位、评估集三层、锚点与裁决三通道、真值从裁决蒸馏、两种回放、三级回放、归因沿判据链、常设日限授权、不做清单）+ 本节扩排 + §5 第四层 + D-22 + implementation §8.92（立项实证）+ 提案定稿，先行 docs commit | — |
| T38.1 尺子：`eval/` 骨架（`cli.ts` 分发）；独立 reader（只读事件日志与镜像 ref，不 import `src/`；golden = M31 run 的 713.8s / 160,512.6 / 879,591）；隐藏测试预言机（检出 → scratch → 恢复受保护路径 → 叠加隐藏测试 → 解析 TAP）；三级回放；归因卡纯函数；FAKE 已知答案端到端（混淆矩阵四格与各失败类）；`NO_SHELL_ROOTS` 加 `eval`；`test/eval-*.test.ts` 进 `npm test` | T38.0 |
| T38.2 种子集：5 个自拟经典题（内联迷你仓、隐藏测试、参考解、陷阱案近失 mutant）+ **4 个该拦的需求问题题**（不可行、验收自相矛盾、决定性歧义、与仓库既有验收冲突；参考解为空，判「不交给 coding 节点」——ADR-028 增补决策 12）+ `validate`（常规题 base 必败、参考解必过、mutant 被隐藏测试判红；该拦的题声明闸与判断词；进 `npm test`） | T38.1 |
| T38.3 锚点：通道 A `anchors build`（按仓库 + 任务书归并、从源仓 git 历史推断处置、注册表对账）+ `anchors probe`（环境探测定 L0 / L1 / L2）+ 通道 B `verdict` + `anchors list --pending`；对真实 home 只读 | T38.1 |
| T38.4 检查与资产：`checks derive`（机械可导出的检查 + 反例矩阵）；收编 M37 实验资产（三套隔离 home 的 38 次真跑、15 个带预注册预期的种子、变异库；判据链探针图与占位 preset 收为评估侧数据） | T38.3 |
| T38.5 回访 `harvest`：待办两张、注册表对账、交付落地率、纪律遵循率、失败类别分层计数；只报计数不画趋势 | T38.3 |
| T38.6 隔离与治理：三个 home（注册表 = 仓库 `presets/` 直接拷贝；`DSH_HOME` 隔离方式实测）+ 真实两个 home 快照零变更 + 日限台账（每日 ≤1 亿，原始口径计——用户 2026-11-30 裁定；折算口径并列记录）+ 服务端限流熔断 | T38.1 |
| T38.7 E0 收口：全量测试零回归 + 实录回写（旗舰 9 个锚点与 M37 资产的建档结果、档位、需用户确认与补齐的裁决清单） | T38.1–T38.6 |
| T38.8 E1 首次真模型回放（常设日限内；前置 = 用户补齐裁决）：判据链探针 × M37 的 4 个链种子（`glm-5.3-flash`）+ 端到端 × 3–4 个锚点 × 现役 graph + 种子集 × 现役 graph；gate：每个交付都有裁决；拦截率、误红率、交付率、完成需求率、检出缺陷率与归因分布有数；ADR-027 留下的三个问题（新红因误红率、新字段遵从度、三条过程发现）各有证据 | T38.7 |
| T38.9 E2 一次被证实的提质：归因最大的一类 → 改节点或图 → 种子集上调 → 锚点集上探针 + 同会话配对验收 → 升版本重装 → 回访确认用上 | T38.8 |

**范围外（用户裁定 2026-11-27）**：产品侧的需求阶段拦截不在评估任务范围内。评估侧如实报数——现役图在 FAKE 下的已知答案是 4 道该拦题全部「没拦」（实录 §8.93-9）；图或 preset 怎么改归产品侧另案，不是 M38 的待决项，不占任何任务的依赖。已核实的运行时事实与候选形态留作交接备忘 [proposal-requirement-intercept.md](./proposal-requirement-intercept.md)。

**验收（E0）**：`npm test` 全绿且零模型调用；golden 逐位复现、FAKE 已知答案全中；9 个种子（5 常规 + 4 该拦）过 `validate`；旗舰 9 个锚点与 M37 资产建出且档位探明；裁决待办清单可执行；真实两个 home 快照零变更；eval 无 src import、无 shell、零新依赖。**gate**：E0 全程零 token；E1 起的真跑在常设日限内（D-22），不再逐批授权。

---

## 4. v1.5–v5 实现要点（到段即扩排任务）

- **v1.5（M5/M6）**：已扩排任务级分解，见 §3.5；协议契约独立成文 [node-protocol.md](./node-protocol.md)（约束式接入，M5 先于代码定稿）；
- **v2**：已扩排任务级分解，见 §3.6（设计定稿 design ADR-007：谓词封闭词汇/反馈预算 max/when 出口谓词/with 证据回带/exhausted 终态定界）；**已收口（2026-09-01，M7–M9 全收口，结论见 implementation §8.9–8.11；收口后用户级测试见 §8.12）**；
- **v3**：已扩排任务级分解，见 §3.7（设计定稿 design ADR-008：fanout `{source,count}` 显式 N 来源 / 实例轨 / 派发时试合并 / 冲突现场直送+回注 / mainline 集成线 / 并发内存档位 / `ORCH_*` 注入）；**已收口（2026-09-02，M10–M12 全收口，结论见 implementation §8.14–8.16；真模型并行轮 N=4 全实证；收口后用户级测试见 §8.17——发现六：fanout 轨间可见性与包间构建依赖，ADR-008 决策 11 定稿：需求层反链自检/验证借用合法/分支继承非法，arch@1.1.0 + coder@2.1.0 落地，真模型效果验证轮 `rmtkulkm4h5zs` 通过（§8.17-7））**；
- **v4**：已扩排任务级分解，见 §3.8（设计定稿 design ADR-009：interrupt `manual-confirm` 人工门禁 / 派发时触发 / interrupted 非终态 + confirm 放行；回收细则定稿——成功 run 保 mainline+artifacts、失败 run 保最近 5 个、镜像 label `org.dsh-orchestra.run`、缓存 10 GiB LRU；预算档位定值 + run 级汇总不执法 + 重试退避；deploy preset 最小形态 + daemon 存活检查 + fan-in 出环边 when 求值细化）；**已收口（2026-09-03，M13–M15 全收口，结论见 implementation §8.19–8.21；断电重放恢复演示（§8.19-6）与磁盘回收演示（§8.20-4）两验收达成；真模型轮 dev-flow@1.3.0 含 confirm 交互 delivered `rmtl14wdywjgn`（§8.21-5）；收口后用户级测试见 §8.22——真模型三轮两败一成（logkit/bkit budget-exhausted 诚实地板观察 + hellokit `rmtl7zv4sasjo` 全链 delivered 2162.3k tok 含门禁 confirm/deploy npm pack + docker 诚实跳过/fetch 最后一公里/gc 分层），发现修正一：status ⏸门禁标记对终态 run 残留（cli.ts 收紧为非终态∧无在跑∧有门禁））**；
- **v5**：已扩排任务级分解，见 §3.9（设计定稿 design ADR-010：不设 loop 概念——composer 与经济路由器合一、选择空间 = 产一张图，单节点图 = 结构开销为零的基线；纯模型判断（原则进人格，routing-decision 制品是唯一审计锚点）；四信号 + 历史统计可选；升级边默认不产（不做 D-7 消歧）；仅无显式图时路由 + composer 诚实失败；两段式 compose@1 → graph_adopted）；M16 已收口（2026-09-03，结论见 implementation §8.23；**收口后用户级测试见 §8.24——发现修正二：FAKE 零注入默认行为按结构角色分化（compose-single/arch-plan）+ composer 档位 400k/900s→800k/1800s（真 composer 尽调型超档实证）；真模型全链 delivered 486.0k tok ≈ dev-flow 全链 22%（单节点基线粒度经济首个真跑实证）；C端观察两条（confirm 忘 --fake 真跑收尾实例 / spec 自验证解读边界）**）；**2026-09-04 范围剃刀评估（D-9，implementation §8.25）**：M17 挂起（三场景皆推演零实测 + 替代方案正确性完备 + 等价判据复杂度被低估，安全判据需前缀闭包；重启条件 = 真模型轮出现计划修正导致的显著重烧）、T18.1 挂起（唯一消费者 composer 注入三重存疑：冷启动形同虚设 / §8.24-2 证明 composer 自扫能力已存在 / 未验证的统计注入是纯模型判断的新噪声锚点）、T18.3/T18.4 收窄（粒度决策已被 T16.4+§8.24 双层证明、真模型冒烟已由 `rmtligp3sdg3j` 等效完成）——v5 收口形态 = M16 + 瘦身 M18（T18.2 C端呈现 + T18.5 fake 身份跟随 + 回归 + 文档）；design §16-7 同刀关闭（市场前不固化）**。**M18 已收口（2026-09-04，结论见 implementation §8.26）：T18.2 report 渲染路由决策块（readDecision 读登记树制品，指针纪律）+ 单节点图终态失败给 `--graph dev-flow` 重跑建议；T18.5 事件加法 `run_started.fake` + CLI 三态缺省跟随（显式 --fake > 跟随记录 > 真跑；旧日志按真跑 + 提示）；回归编写期实测撞出策略/引擎分层边界（程序级 resumeRun 不传 fake 在装有 dsh 的机器会真跑，§8.26-3）——v5 整体收口：M16 + M18 落地，M17 / T18.1 挂起带实证重启条件**；**收口后用户级测试见 §8.27——T18.2 决策块/重跑建议可执行性 + T18.5 三态跟随全场景 FAKE 级通过（零 token，防烧护栏下复现 §8.24-5 事故场景）；侧发现：FAKE 桩 flow 图（compose-flow）与发行版注册表版本漂移、usage.md 进阶样例同型漂移，均待拍板**；
- **v6**：已扩排任务级分解，见 §3.10（设计定稿 design §18 + ADR-011：web = 界面层非机制层——node:http 手写路由 / 动作面 spawn CLI / 读面 SSE+fold 纯函数复用 / 前端零框架产物随包发、无体积硬预算；图注册处 `<home>/graphs/`；独立构图会话 B 架构；功能集裁剪与不做清单见 ADR-011 决策 3；用户拍板 D-10 = web 先行、M19 三刀拆分[server+API → 前端最小闭环 → 图可视化]）。**2026-09-04 重排（ADR-012/D-11）**：M19 三视图 UI 经用户评估不符合会话式心智，插入新 M20「web 重做」（dsh web 蓝本壳 + 节点会话只读读路径），原图注册处顺延 M21、聊天构图顺延 M22。

---

## 5. 测试策略（贯穿）

- **三层**：单元（模块级，M0/M1 起）→ 离线端到端（FAKE_NODE 图执行，M2 起）→ 冒烟（真模型，每阶段一次定点）；
- FAKE_NODE 是常驻测试设施而非临时脚手架——它是六项资产的回归载体；
- 每阶段的注入失败用例（超时/契约缺/verdict 红/合并冲突）与成功用例同等一等公民。
- **第四层（M38，ADR-028）评估层**：零 token 部分进套件——reader 的 golden 日志、FAKE 已知答案、种子集与检查的 `validate`；真模型部分（判据链探针、端到端回放）在常设日限内（D-22），结论回写 implementation.md。

---

## 6. 已验证的环境事实（预 spike 保留结论）

1. **Node ≥ 24 直跑 TS**（strip-only 模式）：可运行，但禁参数属性、枚举等非可擦除语法——代码风格须遵守；测试跑法 `node --test 'test/*.test.ts'`；
2. **git 2.34 序列全通过**：bare 本地 clone（自动硬链、天然排除未提交变更）、`--git-dir worktree add -b`、`read-tree --empty`、plumbing 登记——M0 的全部原语零障碍；
3. **dsh 侧**：headless spawn 协议、preset 复制创作、会话落盘布局均已按文档核实；**真跑冒烟（T3.1）是 v1 期内第一个真模型消耗点**。

---

## 7. 风险关卡映射

| 风险（implementation.md §9） | 关卡 |
|---|---|
| R1 git 老版本 | M0 已预验证 ✓（试合并兜底在 v3 实测） |
| R2 headless 无中途可观测 | T3.1 冒烟实测；v1.5 N2/N3 根治 |
| R3 内存足迹未知 | T3.1/T3.5 实测后定并发默认值 |
| R4 preset 目录容忍 sidecar | T3.2 首个验证项 |
| R5 worktree .env 语义 | 文档已明示；T3.4 env 注入走进程环境 |
| R6 Windows | **2026-09-12 修订（刀 C，ADR-020）**：Windows 原生执法方言实施中（D-C 拍板立项 2026-09-11，上游阻塞解除 + 断裂面定位 implementation §8.58；刀 A 坦白化已并）——~~v1 不做；v4 评估~~（§8.21-3 论据失效已修订）；WSL2 supported 形态不变 |
| R8 多 run 并发 | M2 命名空间实现即测 |

---

## 8. 决策记录（已拍板，2026-08-31）

| # | 决策 | 结果 |
|---|---|---|
| D-1 | v1 preset 范围 | **B：先做三个（requirement / coding / testing）**。architecture preset 随 v3 补入（并行编码需要接口先行），deploy preset 随 v4 补入（部署/二进制处理生产化时）。v1 线性图为 req→coding→testing |
| D-2 | 载体仓库 | **A：新建玩具仓库**（可控、可重置；路径与形态在 M4 验收时定） |
| D-3 | 包名与 CLI 名 | `dsh-orchestra`（默认） |
| D-4 | 分支策略 | **从 `docs/design` 拉 `feat/v1-m0` 起步、按阶段开分支**（已执行） |
| D-5 | 冒烟消耗授权 | **T3.1 起允许，使用本机已配凭据，模型选 flash 档**（具体模型 id 于 T3.1 在本机 dsh 配置/API 核实后写入 implementation.md） |
| D-6 | 版本语法（design §16-3 部分） | **按 design 图例带版本**：图节点引用 `preset@range`（`1.x` / `1.2.3` / 裸名=任意），node-spec.yml 增 `version`（semver 三段，必填）。制品类型 v1 仍用裸名，`name@schema版本` 规则留 v2/市场 |
| D-7 | 边类型兼容规则（design §16-4 部分） | **字面 per-edge ⊇（fan-in 并集语义）**：每条边 `union(from 集合各生产者 produces) ⊇ to.consumes`；同一 from 集合内两生产者产出同类型 = 输入歧义拒绝。design §6.1 示例边已同步修正为 fan-in 集合形态 |
| D-8 | 图节点声明形态（design §16-4 部分） | **内联声明 + 对账**：图节点写 consumes/produces，加载时与注册表命中版本的 node-spec 集合比对，不一致即拒（差异明细可读） |
| D-9 | v5 范围奥卡姆剃刀评估（2026-09-04） | **M17 挂起**（重启条件：真模型轮出现计划修正导致的显著重烧）+ **T18.1 挂起**（重启条件：composer 自扫尽调成本反复超档或市场前）+ **M18 收窄**为 T18.2 C端呈现 + T18.5 fake 身份跟随（§8.24-5 欠账折入，修法 = run_started 记 fake 身份 + resume/confirm 缺省跟随）+ 回归 + 文档；真模型冒烟不重办（§8.24 `rmtligp3sdg3j` 已等效完成）；design §16-7 关闭为市场前不固化。判据三问与证据见 implementation §8.25 |
| D-10 | v6 用户面方向与顺序（2026-09-04） | **web 先行**（图注册处/聊天构图随后）：M19 web 核心内部**三刀拆分**（刀 1 server+API 含文档前置 → 刀 2 前端最小闭环 → 刀 3 图可视化），每刀独立 commit/独立验收；技术形态与功能集见 ADR-011（node:http / spawn CLI / SSE / 零框架前端 / 无体积硬预算——「体积预算」提案被否决）；图注册处 = `<home>/graphs/`；构图会话 = 独立于 run（B 架构，否决 run 内暂停形态）。监督回路分析（agent 构图 = 制图第一性，用户角色 = 审阅者）为决策依据 |
| D-11 | v6 web 重做（2026-09-04） | **路径 B：vanilla TS 克隆 dsh web 信息架构与视觉**（否决整仓 fork 与引 React，ADR-012 决策 1）；**节点会话查看 = 只读 `~/.dsh/sessions` 读路径**（运行中 worktree 明文尾读 / 终态 zstd 反查解码，机制零新增，ADR-012 决策 3）；**v6 重排**：插入新 M20 = Web 重做，原图注册处顺延 M21、聊天构图顺延 M22（ADR-012 决策 4）。构图会话执行路径仍开放（提案倾向 dsh 轻路径，design §16-10，M22/T22.0 前置） |
| D-12 | 构图会话执行路径 + compose-flow 漂移处置（2026-09-04） | **构图执行路径 = A：直接调 dsh 轻路径**（spawn 交互式 dsh 会话承载构图对话，每轮读图工件过静态验证，定稿入注册处；否决 B 复用 run 模型——需为多轮交互扩 run 语义，design §16-10 已定稿）；**compose-flow 漂移处置 = ① 桩随发行版契约更新**（coder@2.x + architecture 节点；compose-flow 离线矩阵改用发行版契约内存注册表——fixtures 注册表一 id 一版本无法多版本共存，契约字段以随包 `presets/` 为准、environment 剥除以保无 dsh 环境可跑；落地见 implementation §8.33） |
| D-13 | 交付出口 web 化与 run 基线显式化（2026-09-06） | **fetch 界面化放行（修订 ADR-011 决策 3 不做清单，受限形态见 ADR-014）**：spawn CLI + ff-only 不代决 + `--into` 界面显式提供（客户端记忆，服务器零状态）+ 仅 delivered + 仅 127.0.0.1；**run 基线显式化**：`--base <ref>` + run 启动前镜像源同步（取代用户手动 push 进 bare 仓的隐性协议）；**读面补齐**：交付报告 / 图片制品 / 分支清单。依据 = ux-loop 真实使用实测：决策信息与决策动作分属 web 与终端则交付闭环断裂，大部分用户不用 CLI |
| D-14 | 裁决依据面：验证结论上浮与图为中心的注意力呈现（2026-09-06） | **验证结论（verdict + summary）上浮到决策发生处**：web 图节点结论角标 + 节点注意力卡（结论/制品/过程/会话四区）+ CLI 报告头部 verdict 节；载体定位 = 图数据反查（verdictOutputOf 查表，spec 数据驱动），summary = 登记树 `git show` 纯读（制品内容不走事件流）。**设计决策围绕图**（节点是注意力落点，内容进节点卡），否决按终态特化第一屏（以偏盖全）；**不做 diff 视图**（信任支点 = 独立验证，用户不重做代码审查）；**不加完成自述制品**；**任务不作页面标题**（变长且将多模态，锚点 = run id）。依据 = ux-loop 实测：测试结论在契约制品里但报告只有过程记账（attempt/token/时长），用户须手翻制品树才知道「凭什么信」 |
| D-15 | 交付闭环主干化：产出分支物化与两种集成出口（2026-09-06） | **fetch 修订 = 物化 `run/<id>/mainline` 同名分支进用户副本**（不触碰既有 ref 与工作区、分叉结构上不可能、同名分支被移动诚实拒绝不覆盖；修订 ADR-014 决策 1 的 ff-only 借道形态）；**base 缺省 = main 且显式展示**（启动行 `base: <ref>@<sha10>`，缺省不是隐形协议；无 main 诚实拒绝；显式 `--base` 保留任意 ref 含叠加链；run 启动零新增网络——本地源远程新鲜度由用户 pull 纪律 + pr 出口刷新警示兜底）；**集成出口两形态同语义**（merge commit 集成线、可整体 revert、人审 diff 为闸门）：`merge`（本地：物化 + `--no-ff` 进当前检出分支，冲突 abort 停摆不代决）/ `pr`（托管：物化 + push origin + `gh pr create`，缺 gh/无 origin/失败诚实给手工命令；推远程仅显式命令内发生，「明示才推」不动）；web 对称按钮。依据 = 第一性拆解：产品自动化「事实物化」、不代决「语义合并」——旧 fetch 把两者耦合（借道当前分支），逼出预开任务分支/站对分支/手工 merge 三个手势；用户补全：本地离线用户以 merge 进本地 main 等价完成同一流程（传输形态差异非流程差异） |
| D-16 | 发起 run 体验重做与节点级覆盖（2026-09-08；**同日修订：撤销档位制 + 目录聚合**；**2026-09-09 修订三：墙钟可覆盖**；**同日修订四：image 能力发起期硬拦截**） | **run 级节点覆盖**：模型（`--node-model <节点>=<provider>/<型号>`，值域 = dsh 环境聚合模型目录——与 dsh web 模型列表同源，deepseek-official + settings 配置的 llm-pi-ai providers 等）+ **思考深度**（`--node-effort <节点>=<off\|high\|max>`，dsh reasoningEffort 词汇）+ token 上限（`--node-budget`，只覆盖 max_tokens，BudgetGuard 执法不变且同 ADR-017 折算口径）+ **墙钟时限**（`--node-time <节点>=<正整数秒>`，替换 `budget.wall_clock_s` 进 launchNode，超时序列不变；起因 = ux-loop `rmttt5jernjsc` dev 节点 1800s 撞钟任务未竟，用户拍板放宽并开放 run 级覆盖；max_attempts 仍不覆盖——重试权威在图 retry）；覆盖键 = 节点名、仅显式 --graph（现场构图节点未定即拒绝）；`run_started` 记 `node_models`/`node_efforts`/`node_budgets`/`node_times`，resume/confirm 从日志回放（事件优先）。机制 = spawn 期生成实例 settings 文档 + patch（安装期零变体物化，MODEL_VARIANTS 废弃；文档全量透传用户 dsh settings 插件段）；node-spec `model:` = 节点默认型号（具体 id），覆盖替换之；~~档位/能力约束不做~~（修订一拍板，**修订四撤销 image 部分**：node-spec 可选 `model_requires: [vision]` 声明 + 发起期硬拦截——能力 = dsh 声明字段（目录聚合读 `inputModalities`/`input`），有效型号目录命中且无 image 声明即拒，目录外放行+提示；连带修复 `model:` 裸 id spawn 期被静默丢弃；型号/深度自由选择语义保留）。**web 发起面重做 = dsh 新建会话 hero 蓝本**（chip 行前置条件 + 输入卡主角 + 底部控件行；选图即见图可视化、点节点即配置模型/思考深度/token 上限/时限，只发送显式覆盖）。见 ADR-016 及其修订 |
| D-17 | 预算计量口径修订：缓存读折算 + composer 档位（2026-09-08，ADR-017） | **计量口径 = 未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1**：四桶 1:1 把最便宜的缓存读按全价计，长上下文会话有效预算远小于标称（两起实测：ux-loop `rmtpebui0t3jw` 800k 撞线→当时 60M 止损记另案 §8.45-7；默认构图 `rmtsabvf7mkds` 名义 845k 中 754k 为缓存读、真实增量仅 ~91k）；**不取 0**——纯缓存读失控循环仍由预算护栏接住；**显示同口径**（fmtTokens 总量折算、分项 ×0.1 标注，用量 vs 预算对照不失真）；**composer 档位 800k→1M**（默认路径第一跳容错身价）；**协议/插件零改动**（N2 仍报原始四桶，折算在 supervisor）；既有档位按旧口径校准普遍偏松，重校准留实测驱动。run 级预算不执法的边界不变（ADR-009 决策 7） |
| D-18 | merge 出口按有无 origin 分流：方向反转进产品（2026-09-08，ADR-018） | **merge 出口按 `--into` 仓库有无 `origin` 分流**（`git remote` 只读探测，零网络）：无 origin 纯本地形态现状不变（合入 main 即集成完成）；**有 origin 方向反转**——检出 `run/<id>/mainline`、本地 main 合进 run 分支（测试集成在 run 分支上），main 只由远程 PR 合入 + `git pull --ff-only` 写入（本地 merge 与远程 PR 合入是同一合并的两次执行、SHA 必不同——merge commit SHA 由时间戳/committer 等元数据参与决定，双 main 双写结构性必分叉，非使用纪律问题）；**显式 `--branch` = 逃逸口**（尊重显式指令走旧形态 + 分叉警示与对齐命令）；**web 交付出口按钮随分流**（无状态 GET exit-mode 探测端点，有 origin 钮文案改「检出 run 分支并集成 main（测试）」、隐藏 ▾ 分支清单、不传 branch）。**只做 A**：分叉检测护栏/自愈（B）与纯文档纪律（C）明确不做——A 在结构上消除分叉，护栏与文档只治标。依据实录 = 本机仓库 ahead 2/behind 9 分叉，本地仅有的提交全是 `orchestra: merge run` 双合并（同批 run 经 PR #39/#40 远程合入产生不同 SHA） |

| D-19 | 读面状态统一推导：reconcile 层（2026-09-11，ADR-019） | **纯读薄层收口状态呈现**：reconcile 纯函数（fold 推导态 + 存活事实快照 → RunView，探针 Liveness 注入、CLI/web 全消费面单点消费）+ 三态探活（alive/dead/unknown——无锁与 pid 亡 dead、进程起始 ≤ acquiredAt alive、pid 复用可判死、证据不可读 unknown 呈现 stopped-unknown）+ 采样顺序契约（supervisor 探活先于日志读取、终态优先——无结局性误报）+ 词表数据化（vocabulary.ts 零依赖叶模块：run/实例两级闭集词 + 聚合优先级，载荷闭集断言钉边界）；机制侧禁消费（CQRS 读模型不回流写侧）；trueOrphans 吸收、web/orphans.ts 撤销、cmdStop 豁免（动作反馈非呈现面）。明确不做：fold 混探活/心跳租约/status 快照/第二写者/物化视图。方案全文与两轮评审记录 = docs/read-reconcile.md |

| D-20 | 图形态重组方向立项 + M31 压力实测授权（2026-11-06） | **方向立项**（提案全文 = [proposal-loop-reorg.md](./proposal-loop-reorg.md)）：交付环（loop）为主形态——code-loop 新旗舰（req → dev ⇄ tester 环 + 惰性补丁交付）、dev-flow 两步退役（菜单末位 → 观察期后沉注册样例；1.4 修正案作废）、fanout 三层处置（默认形态废止 / 图语言保留为机械可分任务专用 / 机制资产观察期后 ADR 除名——六项资产叙事除名前不动）、并行新供给 = 对话层多 run + agent 编排（不进运行时）；preset 纪律修法与插件发车单六项见提案 §2.5/§2.6。**实测 gate**：M31 试点实测（code-loop 真跑，tester 预言机偏差率）过关 → M32 重组启动；不过关 → 纪律修法前置或提案回炉。其余决策点（dev 节点取型 coder@1.x 复活 vs 新 preset / 降级节奏细节 / fanout 观察窗口 / M32–M33 扩排 / 插件六项并入）待实测结论后随 M32 拍板。 |
| D-21 | dsh ≥0.2 配置面迁移：事实源切换 + 版本窗口拒载（2026-11-06，ADR-025） | **dsh 版本窗口 = ≥0.2.x，旧版显式拒载**（用户拍板：不留 0.1.x 双轨——维护成本随 dsh 升级翻倍）；**读侧主事实源 = orchestra-node profile 的 `cordis.patch.yml`**（llm-pi-ai entry `config.providers`，pi-ai data 目录降级为模态补充源；dsh 0.2.x 废弃 settings.yaml——插件删除/单向迁移/`id: settings` entry 顶名占用，三断点隔离安装复现）；**写侧换档 = agent-default-model 单 entry patch**（废弃整文档透传，透传约束结构性消失，换档从集成变组合）；**矛盾红灯**（迁移痕迹/他 profile 配置在场而聚合缺组 = 显式拒绝，静默降级只留无痕机器）；**doctor 只读命令 + run 前轻检**；**CI canary**（npm 最新 dsh 零 token boot 冒烟 + 聚合/patch 断言）+ 版本窗口声明。三次同根因（win32 shim/pi-ai 路径/settings 机制）结构收口：dsh 事实源全部迁至文档化公开契约档。扩排 = §3.22 M34 |
| D-22 | 独立评估流水线立项 + 常设日限授权（2026-11-27，ADR-028） | **立项**（提案全文 = [proposal-eval-pipeline.md](./proposal-eval-pipeline.md)，三方多 agent 五轮讨论）：评估流水线是产品之外的反馈机制，v1 产品改动为零，产出是被证实的提质改动及其证据；评估集三层——种子集调优、锚点集验证（默认不调优）、新到真实任务前瞻验证；锚点 = 真实任务的全部交付 + 用户裁决，身份 = 仓库 + 任务书；真值从裁决蒸馏、先用反例验证再交人；两种回放（判据链探针继承 M37 实测形态、端到端回放）；归因沿判据链。用户逐项拍板的决策点：参考模型档 **`glm-5.3-flash`**；**真模型消耗由逐批授权点改为常设日限——每日 ≤1 亿 token（原始口径计——用户 2026-11-30 裁定「全部原样相加」，ADR-017 折算口径并列记录），评估器台账强制，服务端限流熔断**；任务书失真纳入归因、暂不动插件模板；锚点库默认仓库外；检查起草的模型调用计入日限；真实验证代码回放允许（限环境可复现者）。与 ADR-027 同向：判据链用纪律修、负对照方法在此成为可重复资产。扩排 = §3.26 M38 |

---

*文档版本：v1.31（v1.30 增 M37——旗舰交付质量：判据对账纪律与验证证据面，ADR-027，实录 §8.90 / §8.91；v1.31 增 M38——独立评估流水线：以用户裁决为锚点，ADR-028，D-22，立项实录 §8.92）· 实现按 §3/§3.5/§3.6/§3.7/§3.8/§3.9/§3.10/§3.11/§3.12/§3.13/§3.14/§3.15/§3.16/§3.17/§3.18/§3.19/§3.20/§3.21/§3.22/§3.23/§3.24/§3.25/§3.26/§4 顺序推进，阶段 gate 按 §7 执行。*
