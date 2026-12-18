# 原始规划、仓库布局与早期风险关卡

> 历史记录，保留当时的状态、编号和判断。现行入口见[roadmap.md](../../roadmap.md)。旧文中的 implementation §8.x 见[实测索引](../experiments/README.md)，ADR 见[决策索引](../../adr/README.md)。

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

## 4. v1.5–v5 实现要点（到段即扩排任务）

- **v1.5（M5/M6）**：已扩排任务级分解，见 §3.5；协议契约独立成文 [node-protocol.md](../../node-protocol.md)（约束式接入，M5 先于代码定稿）；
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
