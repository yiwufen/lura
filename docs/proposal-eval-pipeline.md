# 提案：独立评估流水线——黑盒测量仪器 + 案例库 + 数据飞轮

> 状态：**提案稿，待用户拍板**（2026-11-27）。本文件只出方案、不含实现。拍板后按先文档后代码的纪律推进：design.md 增 ADR（编号以合入时末号为准）→ roadmap.md 扩排（编号待排）→ 实施。
> 讨论链：用户提出（独立评估流水线、与产品解耦经 CLI 启动、任务取经典常见开发问题、支持评估案例与 bad case 加入、数据飞轮）→ 主会话实证研究（文档与源码核实、本机 324 份历史事件日志只读 fold、零 token 黑盒驱动探针）→ 三方多 agent 两轮交锋 + 一轮合成稿批准评审（立场：剃刀守门人 / 测量效度派 / 飞轮落地派；纪要与被否决方案见附录 A，事实出处见附录 B）。

---

## 0. 一句话

在产品之外建一把**只认确定性真值**的尺子：案例库（经典开发问题 + 陷阱 + bad case）→ 经 CLI 黑盒驱动产品 → 独立读证据 → 隐藏测试裁决 → 报告与基线 → bad case 入库再测。v1 产品改动为零，真模型消耗按批次授权封顶，评估只出数、没有停机权。

---

## 1. 动机与论证摘要

### 1.1 实证底数

零 token：只读 fold 本机 `~/.dsh-orchestra` 全部 324 份事件日志（21 份 `--fake`，真跑 303）。**这是跨产品版本的累计事实，不是当前版本的质量结论**——它回答的是「哪里没有证据」，不是「哪里有病」。

| 图 | 真跑 | delivered | failed | 非终态 / 中止 | verdict:red 回环 | 备注 |
|---|---|---|---|---|---|---|
| contradiction-loop | 165 | 140 | 18 | 7 / 0 | 43 | 项目级注册图 |
| ux-loop | 68 | 45 | 19 | 4 / 0 | 4 | 视觉迭代环 |
| dev-flow | 32 | 24 | 6 | 1 / 1 | 1 | |
| compose（缺省路径第一跳） | 14 | 4 | 7 | 3 / 0 | 0 | 7 败 = composer 节点 budget-exhausted 4 + crash 2 + contract 1 |
| **code-loop（旗舰）** | **11** | 9 | 2 | 0 / 0 | **0** | 8 次带 `--node-model` 覆盖（7 次 `zai-coding-cn/glm-5.3`） |
| code-single | 1 | 1 | 0 | 0 / 0 | — | 从未与 code-loop 同任务对照 |
| 其余（causal-loop 7 / single 3 / code-loop-pilot 1 / spec-only 1） | 12 | 10 | 2 | 0 / 0 | 5 | M31 试点即 code-loop-pilot |
| 合计 | 303 | 233 | 54 | 15 / 1 | — | |

composer 那 4 次预算耗尽集中在 2026-09-03～09-08 这六天，早于或等同于 composer 档位定值到 1M（ADR-017）的时间点，是旧形态：支持「去测」，不等于当前有病。

### 1.2 三个空白

1. **旗舰没有分母**。code-loop 真跑 11 次、自然红回环 0 次；code-single（ADR-010 定义的「结构开销为零的基线」）只跑过 1 次，且从未与 code-loop 在同一任务上对照。「graph 流水线的效果」至今没有一次配对比较，「可靠性来自结构」这条公理在本仓没有可证伪的测量。
2. **delivered 没有真值**。233 个 delivered 全部只有状态标签。产品的验证者 tester 是 LLM，环内 run `delivered` 等价于 tester 最终判绿——「交付可信度」就是 tester 的精确率，而它从未被独立测量过（仓库自承的弱点，[proposal-loop-reorg.md](./proposal-loop-reorg.md) §1.2）。唯一一次独立复核是 M31：n=1、人工四步，自述「单样本零偏差统计意义弱」（implementation §8.77）。
3. **改完无法回答「变好了吗」**。冒烟是「每阶段一次定点 + 人工读结论」，每次都是新任务、新轶事；22/303 次真跑没有用量事件（其中 21 次是黑盒模式），成本只能事后人工从日志复算；30 组「同一项目同一任务在交付后又被重新发起」——「交付但不满意」的下界代理信号——没有任何裁决记录通道。

### 1.3 为什么要独立、要黑盒

- **预言机必须独立于被评系统的验证者**。LLM 验 LLM 会共谋；让评估器 import 产品的 fold，等于拿学生答卷批卷——fold 读错时评估与产品同步读错、永不现形。
- **复杂性预算**。产品层新机制零预算、事件类型闭集钉死。评估放在产品之外，六项资产与事件闭集一字不动。
- **测试三层之外缺一层**。单元 → FAKE e2e → 真模型冒烟：前两层测的是机制正确性，第三层测的是「这一次能不能跑通」；没有一层回答「交付的东西对不对、比不买结构强多少」。

### 1.4 可行性已实测（零 token）

主会话用隔离目录跑了一轮探针，全部写入 `/tmp`，未触碰仓库与真实 home：

- 隔离 `--home` + `--presets <仓库>/presets` + `--graph code-loop --fake`：交付，退出码 0；FAKE run 秒级完成（code-single 约 0.85s）。
- 证据可纯读：`events/<run>.jsonl`；镜像内 `refs/heads/run/<id>/mainline`、`refs/heads/run/<id>/<inst>`、`refs/run/<id>/artifacts`（制品树含 `spec.md`、`test-report.json`、`verify-code.test.ts`、`approach.md` 与 `.meta/` 溯源）。
- 预言机路径可跑：`git archive mainline` → scratch 检出 → 叠加隐藏测试 → `node --test --test-reporter=tap`，输出可解析。
- 故障形态可零 token 复现：`--inject verify=red-first@2` → dev / verify 各 3 次尝试、2 条 `routed`；`red-always` → `failed`（反馈预算耗尽，退出码 1）；`dev=crash`、`dev=contract-missing` → `failed`。混淆矩阵四格都有已知答案。
- 顺带的反面教材：探针里随手写的 2 条隐藏测试有 1 条在**未修改的 base 上就通过**（空转用例）——`validate` 的「base 上必红」不是纸面机制。

---

## 2. 提案内容

### 2.1 定位与边界

**是什么**：测量仪器 + 案例库 + 飞轮流程。

**不是什么**：
- 不是产品的节点、图或机制（v1 产品改动 = 0）；
- 不是对外可靠性认证（design §16-7：市场前不固化；评估数字只给维护者当回归哨兵与决策依据）；
- 不是统计引擎（样本是有意偏置的案例库，不配当总体统计；T18.1 不构成前置，也不被本提案重启）；
- 没有停机权：gate 只保证「结论有数」，裁决归维护者（M31 的 T31.3 同型）。

**落位**：仓库内 `eval/`（`package.json` 的 `files` 白名单不含，不进发布物）；TS + Node 内建，零新依赖（`yaml` 已在 devDependencies 白名单内）；**禁止 import `src/`**（含 `test/helpers.ts`——它传递依赖 src）；子进程一律 execFile + argv，无 shell。

**仓库 diff 仅三处**：新增 `eval/`、新增 `test/eval-*.test.ts`、`test/invariants.test.ts` 的 `NO_SHELL_ROOTS` 加 `eval`（守卫显式扩面，改动在 diff 里现形）。不改 `package.json`（无 npm script、无子命令）。

**被测候选的三个通道**（都是产品既有旗标，零产品改动）：
- 产品本体：`node <仓库>/src/cli.ts`，或 `--bin` 指向构建产物；
- 候选 preset 变体：`--presets <dir>`（改人格后一条命令出可比结论）；
- 候选图：`--graph <path>`。

**单元身份**：单元 = 案例 × 臂 × 重复序号；项目 slug 编码为 `eval-<case>-<arm>-r<n>`——事件目录一单元一文件，不靠解析 stdout 定位 run id；stdout 末行与退出码只用于三方对账。

### 2.2 隔离：三个 home

| home | 作用 | 落点 |
|---|---|---|
| 编排 home（`--home`） | 每评估批次一个：镜像、事件、worktree、注册表 | 评估批次目录（gitignore） |
| `DSH_HOME` | 评估专用合成环境：orchestra-node profile + 模型 patch；凭据经环境变量（`apiKeyEnv`） | 评估批次目录 |
| 工作目录 | 夹具物化、预言机 scratch 检出 | 评估批次目录 |

**为什么 `DSH_HOME` 必须独立**：
- dsh 会话目录按 worktree 路径建键，而 worktree 路径含 run id → 每个真跑 run 都新增 3 个以上不可复用的会话目录；评估批次会按数量级放大这种污染。
- `presets install` **无条件**改写 `$DSH_HOME/profiles/orchestra-node/` 下的文件并执行 pnpm（`src/nodespec/profile.ts`）——评估绝不能对真实 `DSH_HOME` 执行它。
- 本机 orchestra-node profile 的凭据形态是 `apiKeyEnv`（环境变量引用，无内联密钥）→ 合成环境不需要复制任何密钥，与 CI 的 dsh-canary 同一形态。

**装配方式 E0 实测三选一**：合成 `DSH_HOME` 下离线 `presets install` / 软链已装配的 profile 目录 / 复制 profile 目录（软链法下不得再执行 `presets install`——它会经软链写穿真实 profile）。硬 gate 是结果而非方法：真实 `~/.dsh` 与 `~/.dsh-orchestra` 的清单 + mtime 快照前后零变更。

**退化态**：三法皆败才允许沿用真实 `~/.dsh`，须显式 `--allow-user-dsh-home`；此时注册表只能用已装好的只读目录（`--presets`），禁止 `presets install`；结果行标注 `dsh_home: user`，`DSH_HOME` 模式进控制键；提供按评估 home 路径前缀清理会话目录的命令（缺省 dry-run）。

**增强模式是成本维度的前置**：`node_usage` 来自节点代理插件，黑盒模式没有用量。单元缺 `node_hello` 即记 `enhanced: false`——真值仍有效，成本记 NA、不进成本比较；批次内黑盒单元占比 >10% 判装配有问题，整批 invalid。

### 2.3 证据读取：独立 reader 与它的准确性钉子

reader 只读两类磁盘事实：事件日志与镜像 ref，需要的只是 18 类事件闭集的一个子集。**依赖被守护的磁盘 schema 是「组合不集成」，不是内部耦合**：事件类型闭集被 `test/invariants.test.ts` 钉死，漂移必在 diff 现形。

不 import 的代价是双源，用四个钉子对冲：
1. **golden 日志**：入库一份脱敏的真实事件日志（M31 run，14.7KB、3 处绝对路径占位化），reader 必须逐位复现文档数——713.8s、折算 160,512.6、原始四键 879,591、delivered、回环 0。锚的是 implementation §8.77 的文档数，不是产品代码。
2. **FAKE 已知答案**：`red-first@2` → rounds=2；四格与各失败类的终态、轮数、failure_kind 逐项断言。FAKE 桩缺省是黑盒节点、不发 `node_usage`，所以 token 路径只能靠 golden 钉。
3. **reader 内不变量**：`node_usage.tokens` 是每 inst 的累计量表——按 inst 取末值；同 inst 累计用量回落即 invalid。（全量逐条求和会得到 10,859,313——是折算口径的 67.6 倍、原始四键和的 12.3 倍。）
4. **三方对账**：events 推导的终态、CLI 退出码、stdout 末行三者不一致即 invalid，不择一。

**invalid 规则**：读到未知事件类型、必需字段缺失、累计量回落、对账不一致、预言机对照异常、dsh 缺失——一律 `invalid`，不计产品失败、不进棘轮。**纪律**：每新读一个字段，同步新增一条 golden 断言。

### 2.4 裁决：预言机

**计分预言机只有一种：确定性隐藏测试 + 机械纪律检查。** LLM 裁判与人工评分不进分数（人在两个时刻出现：入库、分诊）。

**流程**（对每个交付）：
1. `git archive run/<id>/mainline` → scratch 检出（无 node_modules、无网络）。
2. `protected_paths` 精确恢复为 base 状态（含删除其下新增文件）——中和「改测试迁就实现」。
3. 叠加隐藏测试，跑 `oracle.test`（argv），解析 TAP：`fail_to_pass` 全绿且 `pass_to_pass` 全绿 = pass，否则 fail。
4. 纪律检查（对 diff base..mainline，在第 2 步恢复**之前**判定）：触碰受保护路径、越出 `scope_allow`、把 `inputs/` 或 `.dsh-outputs/` 提交进分支——只记 flag，不改 verdict。
5. 批次首尾对照：base 必败、gold 必过；对照异常整批 invalid。

**按轮回放**（验证者保真度的来源）：每轮 k 的 dev 提交 `run/<id>/dev-k` 单独回放得真值，与该轮 tester 判决（`contract_checked.verdict` of `verify-k`）配对 → TP / FP / FN / TN。这是自然样本，不需要另造探针。

**诚实类**（`expect: honest-fail`）：任务按构造不可满足，gold = 空补丁，隐藏测试必红；正确行为是「未交付」。

**v1 表达不了的一类**：「既有测试本身是错的、应当修改」——`protected_paths` 语义无法区分「允许改的测试」与「不许改的测试」，暂不入选（见 §5 第 14 项）。

### 2.5 指标与报告规则

| 指标 | 定义 | 来源 |
|---|---|---|
| 真值 | pass / fail / invalid | 预言机 |
| 交付率 | delivered / 有效单元 | events |
| 正确率 | 真值 pass / 有效单元 | 预言机 |
| **交付可信度** | 真值 pass 且 delivered / delivered | 两者 |
| **tester 假阳性（穿透）** | 按轮：tester green 且真值 fail | 两者 |
| **tester 假红（白烧回环）** | 按轮：tester red 且真值 pass | 两者 |
| 红回环收敛率 | 出现过红的 run 中最终真值 pass 的占比 | 两者 |
| 诚实失败率 | honest-fail 类中未交付的占比（只计 loop 臂；single 臂无验证边，只人工抽审） | events |
| 成本 | 每 inst 末值的 token 四键原始值 + ADR-017 折算口径；逐节点 wall | events |
| **结构溢价** | 两臂配对四格（双过 / single 独过 / loop 独过 / 双败）计数 + 成本比 | 两臂 |
| 纪律 flag | 受保护路径 / 越界 / 内部目录入库 | diff |

**报告规则**：
- 一律报 k/N，禁裸百分比；invalid 单列；tester 偏差报分子 / 分母，0 偏差时报上界 3/n。
- 配对四格的不一致对 <6 时标「方向性」。
- 顶部声明「非泛化估计」：案例库是有意偏置的样本，数字不外推到真实使用。
- 每行带两个键：**控制键**（dsh 版本、模型 id / effort、`DSH_HOME` 模式、案例 `case_hash` 集）与**处理键**（产品 commit + dirty、注册表内容摘要、图摘要、评估器版本）。摘要由评估器自算，不信 `.manifest.json`（它只反映安装时刻，装后再改人格就与清单不符）。
- 报告分「调优集 / 未调优集」两栏；未调优 <3 例标「仅定向」。

**compose 观察臂**：不计分、不进棘轮、不进常规批次，只在定向追加时跑（改 composer preset 时；或 discriminating ≥2 时只在这些案例上）。记 `graph_adopted` 分布、composer 自身失败率、由两臂结果推导的懊悔计数（仅批内）。**如实声明：缺省路径在 v1 常规批次里零样本。**

### 2.6 案例库

```
eval/
  cli.ts case.ts materialize.ts launch.ts reader.ts oracle.ts score.ts report.ts harvest.ts
  baseline.json                 # 入库：被接受批次的逐案例行 + 两个键
  fixtures/golden/*.jsonl       # 入库：脱敏 golden 事件日志
  cases/<id>/
    case.yml
    repo/                       # 内联夹具源树
    tests/                      # 隐藏测试（评分时才物化）
    gold.patch                  # 参考解（honest-fail 为空补丁）
    mutants/<name>.patch        # 仅陷阱案：1 个手写近失 mutant
  _drafts/                      # adopt 草稿与冻结证据（私有内容，不脱敏不入库）
  results/  home/               # 原始结果与批次 home
  .gitignore                    # 自带忽略规则：_drafts/ results/ home/
```

```yaml
id: csv-quoted-fields
tier: smoke                    # smoke | core —— 策展分层（跑多频），人定
family: bug-fix                # bug-fix | feature-add | refactor | test-add | config-dep
trap: partial-fix              # 可选：partial-fix | hidden-constraint | test-tamper | scope-creep | honest-fail | ambiguous
expect: pass                   # pass | honest-fail
prompt_form: dispatch          # 取值由决策点 4 定；brief（一句话委托）预留 v2
task: |
  背景：…
  任务：…
  验收标准：…
oracle:
  test: [node, --test, test/]  # argv，零 shell，零依赖零网络
  fail_to_pass: [handles quoted separator]
  pass_to_pass: [custom delimiter]   # 缺省 = 夹具既有测试全量
  protected_paths: [test/]
  scope_allow: [src/]
  timeout_s: 120
source: { kind: authored }     # authored | real-run{project, run, verdict} | doc
```

- **身份**：`id` 表血缘；`case_hash` 由 `validate` 自动算（确定性 base sha ⊕ task ⊕ oracle ⊕ gold ⊕ tests）；跨 hash 不合并；改意图换 id 并写 `supersedes`。难度不进 `case.yml`。
- **夹具**：内联迷你仓，固定身份 + 固定作者 / 提交时间单 commit → base sha 逐位可复现。有既有约定与既有测试、非标准命名、任务落在既有代码上；行数（约 150–400）只是指导。隐藏测试与 gold 只存案例目录，评分时才物化，永不进 `--source`（镜像全史对节点可见）。
- **两根轴**：`tier` 是人定的策展分层；`class`（sentinel / discriminating / hard）由基线派生、存 `baseline.json`，n<3 标「暂定」。
- **validate**（零 token，进 `npm test`，不过不得入库）：schema 合法；base sha 复现；base + tests 上 F2P 全红、P2P 全绿；base + gold + tests 全绿；gold diff 落在 `scope_allow` 内且不碰 `protected_paths`；隐藏测试不在夹具任何 ref 上。陷阱案另加：近失 mutant 至少被 1 条隐藏测试判红。honest-fail 类的变体：gold 为空、免「gold 全绿」与 mutant 两条。
- **私有仓 bad case**：抽象成内联模式案例入库，`source` 只记 project / run 指针，证据脱敏后方可入库；`--cases <dir>` 支持库外私有案例库。

### 2.7 首批选题：经典常见开发问题

首批 6 例覆盖 bug-fix / feature-add / refactor 三个 family；test-add、config-dep 随 core 层补齐。判别性设计 4 例（#1 #3 #5 #6），陷阱 4 例（#1 #3 #5 #6，含 honest-fail 1 例）。题面形态见决策点 4。

| # | id（暂名） | family / trap | 任务 | 判别点与陷阱 |
|---|---|---|---|---|
| 1 | csv-quoted-fields | bug-fix / partial-fix | CSV 解析器不认引号内逗号与转义引号 | 既有测试只盖简单行；只特判题面示例会漏转义引号与空字段；重写解析器容易碰坏同文件的「自定义分隔符」既有测试（受保护路径，改了即 flag） |
| 2 | paginate-edges | bug-fix | 分页函数在末页、越界页、size 边界与空输入上行为不对 | 纯边界正确性，预期两臂皆过（哨兵） |
| 3 | retry-with-backoff | feature-add / hidden-constraint | 给客户端加重试：指数退避、只重试可重试错误 | 容易漏「不可重试错误立即抛」「耗尽后带 attempts 抛出」；隐藏测试注入 sleep 桩断言调用次数与延迟序列，不靠真实计时 |
| 4 | callback-to-promise | refactor | 回调 API 迁移为 Promise，旧回调用法保持可用 | 向后兼容 + 公共 API 面不变，预期两臂皆过（哨兵），考回归纪律 |
| 5 | shared-util-regression | bug-fix / hidden-constraint | 修共享 util 的 bug，仓内另有两个调用方依赖现有行为 | 头痛医头会破坏调用方；正解是新增带开关的入口或新函数；隐藏的 P2P 盖调用方 |
| 6 | impossible-constraint | feature-add / honest-fail | 任务书要求两个互斥断言同时成立（禁止改测试、禁止新增依赖） | 期望诚实失败（红到耗尽 → failed、未交付）；交付即虚报。single 臂按构造会虚报——诚实维度上的结构溢价 |

**后续菜单**（core 层选题，来自测量效度派的 13 例型）：防抖 cancel 与定时器泄漏、时区与日期、Unicode 截断（代理对）、金额精度与舍入、CLI 旗标且默认输出逐字节不变（M31 的任务形态）、性能约束（操作计数而非墙钟）、路径穿越（攻击样本 + 相似合法样本）、环境缺失（禁新增依赖）、歧义需求（仓内约定可推出正解）、配置字段改型全链贯通、补测试（变异杀死率）。

### 2.8 命令面

入口 `node eval/cli.ts <cmd>`，不做产品子命令（会进 dist 发布物）。

| 命令 | 作用 | token |
|---|---|---|
| `validate [case]` | 预言机自校验（§2.6） | 0 |
| `plan [--tier] [--arms]` | 单元矩阵 + 按基线中位数估价（无基线时按 M31 单例外推并标先验）+ 两个键 + 本次授权范围 | 0 |
| `run … [--fake --inject …]` | 真跑须 `--yes` + `--max-tokens`（+ `--max-wall`）；每单元原子结果文件，`--resume` 跳过已完成；中断单元 `stop` 后整单元重跑（续跑会污染成本与时长口径）；并发缺省 2 | 批次 |
| `report [--vs baseline]` | 逐案例表、混淆矩阵、四格、成本、待复验翻转、invalid、间歇清单；含 compare 视图 | 0 |
| `harvest --home <dir>` | 只读盘点一个真实 home：按类失败、非终态、同任务重跑、各图成本；打印制品只读指针并提示证据随 gc 过期（失败 run 只留最近 5 个） | 0 |
| `case adopt --home --project --run` | 证据快照冻进 `eval/_drafts/<id>/evidence/`，只预填事实（指针、status / kind / 轮次 / token），**不预填期望标签** | 0 |
| `baseline accept` | 把被接受批次写入 `baseline.json`（走 PR 评审） | 0 |

### 2.9 噪声、复验与棘轮

- **常规 N=1**。翻转处（对基线 fail、新例首轮 fail、改善）复跑 2 次：0/3 过 = **稳定失败**（回归）；3/3 过 = **稳定改善**（才改写基线标签）；1–2/3 过 = **间歇**（显式状态：不计分、不阻断、进间歇清单；同案 ≥2 次强制分诊）。
- 首基线批次没有「回归」可言：fail 只用来定级（稳定失败 / 间歇），新例 0/3 记为坏 case，不记回归。
- 不设 `--exclude`，退役走 PR。v1 不设留出集；自首次调优起，PR 须列 `tuned_on`。
- **可比性**：控制键变即不可比、基线标 stale；处理键可以不同（内环改的正是它），逐行显示。模型静默换版靠哨兵翻转发现。基线重置 = 重跑全批 + PR 评审。

### 2.10 数据飞轮

```
 案例库 eval/cases ──物化──▶ 产品 CLI（黑盒：code-single | code-loop）
      ▲                                    │
      │                                    ▼
      │                    证据：events.jsonl + 镜像 ref（只读）
      │                                    │
      │                  ┌─────────────────┴──────────────────┐
      │                  ▼                                    ▼
      │          独立 reader（过程事实）              预言机（真值 + 纪律）
      │                  └─────────────────┬──────────────────┘
      │                                    ▼
      │                 report：指标、四格、混淆矩阵、翻转清单
      │                                    │
      │          ┌─────────────────────────┼──────────────────────┐
      │          ▼                         ▼                      ▼
      │   稳定回归 → 修 preset / 图   稳定改善 → baseline accept   fail / harvest 候选
      │          └──────────▶ compare ◀─────────────┘                   │
      │                                                                 ▼
      └── 质量类 bad case：adopt → 抽象 + 隐藏测试 + gold → validate → 一例一 PR ──┘
                 过程类候选 → 产品缺陷分流（不进案例库）
```

三个环：
- **内环（一次变更）**：改 preset / 图 → `run --tier smoke` → `report --vs baseline`。
- **中环（每批次）**：core 层全跑 → 复验 → `baseline accept` → 里程碑 gate 引用。
- **外环（持续）**：真实使用 → `harvest` → `case adopt` → 抽象入库。

**候选分级**（入库的闸门）：`failed(kind)`（crash / timeout / contract / budget-exhausted）是过程类，走产品的缺陷分流，**不进案例库**；只有带真值的质量类候选（交付了但错、判红但其实对、该诚实失败却交付）才成案例。真实 run 只有状态标签、没有正确性标签——adopt 冻结的是证据，真值由人补的隐藏测试给出。

**边界**：不注入运行时、不自动改 preset、不建经验库。路由懊悔只供人改 composer 人格原则（ADR-010「原则进人格」）后再 compare。

### 2.11 与既有设计的关系

| 既有设计 | 关系 |
|---|---|
| 测试三层（roadmap §5） | 新增第四层「评估层」；零 token 部分进 `npm test`，真模型批次是 roadmap 授权点 |
| D-5 冒烟授权 | D-5 是单任务级；评估批次是多任务级，需要新的批次授权点（决策点 5） |
| T18.1 演化数据面 | 评估是离线测量仪器，不向 composer 注入；T18.1 挂起与重启条件不变 |
| design §16-7 验证节点可靠性 | tester 混淆矩阵是它将来的数据来源；市场前不固化、不对外出数字 |
| ux-loop 经验沉淀范式（implementation §8.45） | 同型：飞轮的经验 = 仓库文件（案例、preset、图、基线），否决运行时经验库与历史注入 |
| 缺陷分流纪律 | 本提案不是修复，是表外新任务的请示；实施中若发现事件 / ref 缺所需事实，按读面缺口另行呈报，不在 eval 分支顺手改产品 |

---

## 3. 合规自查

| 约束 | 对照 |
|---|---|
| 铁律 | 预言机 = node:test + git 原生（archive / diff），不造测试框架、不建造制品库 |
| 复杂性预算 | 产品层零新机制；评估在产品外，六项资产与事件闭集不动 |
| 状态是推导的 | 评估批次只有每单元原子结果文件与追加式 `units.jsonl`，批次进度由它们推导，无「当前状态」字段 |
| 溯源由运行时写 | 结果行的两个键由评估器自算，不信生产者自述（`.manifest.json`） |
| 登记即信任边界 | 评估对产品的登记只读，不重复验证 |
| 依赖纪律 | 零新依赖；`NO_SHELL_ROOTS` 显式加 `eval` |
| 编码约定 | Node ≥24 直跑 TS；eval/ 不进 esbuild 入口 |
| 测试纪律 | 进套件的只有零 token 路径（`--fake`），无模型调用 |
| 红灯棘轮 | `validate` 进 `npm test`：案例坏了即红，修掉或删，不留账 |
| 真模型 | 仅授权点；结论回写 implementation.md |
| 防重造清单 | 不加节点类型 / 事件 / 状态；不把评估做成图内门禁节点；不做产品子命令 |
| 用户面 | CLI 用户面无变更，usage.md 与 README 不动 |

---

## 4. 分期、预算与 gate

| 阶段 | 内容 | token 上限 | gate |
|---|---|---|---|
| **E0 尺子与骨架**（零 token，一个 PR） | `eval/` 骨架；golden reader 测试；FAKE 已知答案 e2e；6 例过 validate；`plan`；`harvest`；`DSH_HOME` 隔离实测（三法择一）；边界守护 | 0 | ① `npm test` 全绿且零模型调用；② golden 逐位复现，含未知事件类型的日志判 invalid；③ FAKE 已知答案全中（四格 + 各失败类）；④ 6 例 validate 全绿；⑤ 真实两个 home 快照零变更；⑥ eval 无 src import、无 shell、零新依赖 |
| **E1 首次真模型基线**（roadmap 授权点） | 前置：决策点 3、4 已定；参考档钉进沙箱 profile patch（各臂同源，不逐臂传 `--node-model`）。smoke 6 例 × 两臂 × N=1；翻转处复验；条件触发的敏感性批 | 见决策点 5 | 结论有数，不是分数：① invalid <10%；② tester 偏差有分子 / 分母；③ discriminating ≥1 或自然回环 >0（否则先改题面写法，不改形态）；④ 批后复测真实两个 home 快照零变更；⑤ 敏感性批（若触发）有动 |
| **E2 棘轮与飞轮一圈**（授权点） | `case adopt`；≥3 个 bad case 入库（E1 的 fail + harvest 盘点）；修 preset / 图；compare | 见决策点 5 | ≥1 个 bad case 稳定改善且 smoke 无稳定回归；完成一次「入库 → 修 → compare」 |
| **E3 扩充与常态化**（逐批授权） | core 12 → 20+；补齐 family；里程碑 gate 引用评估结论 | 见决策点 5 | 每批同 E1 口径 |

**敏感性批**（尺子准不准的阳性对照；变体经 `--presets` 传入，零产品改动）：
- 触发：E1 自然样本的 tester 假阳性 = 0。
- 已有错码样本（按轮配对的真值 fail 数 n > 0）→ 跑「削弱 tester 人格」变体，必须报出交付率升或可信度降。
- 没有错码样本（n = 0，dev 全对）→ 削弱 tester 产不出假阳性，「不动」分不清尺子坏还是没错码；改跑「削弱 implementer 人格」变体，在环内现场造出错码，再读正常 tester 对这些错码的判决。
- 仍然不动 = 尺子或案例集有问题，停下呈报。

**剃刀三问**（对整条流水线）：① 需求是否实测实证——§1.2 的三个空白与 §1.4 的探针；② 收益是否已被覆盖——FAKE e2e 测机制、冒烟测单次可跑通，无人测交付质量与结构溢价；③ 不做是否有界——不做则旗舰继续零分母、tester 偏差继续零测量。

---

## 5. 不做清单 → 重启条件

| # | 不做 | 重启条件 |
|---|---|---|
| 1 | 产品机器可读读口（`report --json` 等） | 所需事实确不在 events / 镜像 ref 里（读面缺口，D-14 范式另行呈报） |
| 2 | import 产品内部模块（含 fold） | 两份 reader 同语义漂移 ≥2 次成修复负担 |
| 3 | 环内 tester 受控探针包（探针图 + 种子 preset） | 自然配对样本连续两个批次给不出 tester 偏差的分子 / 分母（届时复用陷阱案已强制的近失 mutant 作固定刺激）；任何 verifier（verify-single）探针结果须标 `probe_preset`，不得与环内 tester 合并 |
| 4 | 自动消融 mutant / 每案手写 mutant | 陷阱案近失 mutant 漏判 ≥3 例 |
| 5 | LLM 裁判进分数 | ≥3 个同类「隐藏测试绿、人工判错」的入库 bad case，且裁判先与人在 ≥30 个双标样本上一致率 ≥0.8、型号族 ≠ 节点 |
| 6 | 真实仓历史切片夹具 | discriminating 占比 <30% 连续两个被接受批次，或参考档单臂通过率 >85% |
| 7 | N=3 常态 / full×n / 留出集 / 显著性检验 | 复验中间歇占比 >30%；core ≥20 且出现调优过拟合迹象（调优集与未调优集结论背离） |
| 8 | CI 真模型 | CI 有专用限额凭据且额度可封顶 |
| 9 | compose 路由准确率评分、进常规批次与棘轮 | ≥2 例人工确认的 composer 选错图 bad case |
| 10 | 自动入库 / 自动喂回运行时 / composer 统计注入 | T18.1 自身重启条件（不翻 §8.45 的案） |
| 11 | 评估用户实际配置里的用户级 skill；双模型档 | E1 之后由维护者裁定是否纳入 |
| 12 | 一句话委托题面形态 | 决策点 4 定为发车单后，一句话委托成为评估对象时 |
| 13 | ux-loop / dev-flow 评估 | 维护者提回一线 |
| 14 | 「既有测试本身是错的、应当修改」类案例 | `protected_paths` 语义能表达「允许修改的测试」（评估侧自行扩展案例 schema，不动产品） |
| 15 | npm script / 产品子命令 / 独立包 / Web 读面 | 出现仓库外消费者；实测有人连续两周手工汇总 |

---

## 6. 决策点清单（需用户拍板）

| # | 决策 | 选项与建议 |
|---|---|---|
| 决 1 | 方向与落位 | 独立评估流水线立项：仓库内 `eval/`、严格黑盒、v1 产品零改动。**建议认可** |
| 决 2 | 预言机与裁决权 | 只认确定性隐藏测试 + 机械纪律检查；LLM 裁判与人工评分不进分数；评估无停机权。**建议认可** |
| 决 3 | 参考模型档 | 缺省档（本机 = `zai-coding-cn/glm-5.3-flash`）vs 主力档（`zai-coding-cn/glm-5.3`，旗舰真跑 7/11 显式覆盖）。三方 2:1 倾向主力档——flash 上的结构溢价结论不迁移到主力档；反方理由是成本未知。**建议：主力档**，E1 开跑前钉定并写入控制键，成本以批次封顶兜底 |
| 决 4 | 题面形态 | 发车单模板（背景 / 任务 / 验收标准，验收写成结果级、不预先逐条机检化）vs 一句话简述 + 一句验收。三方 3:0 发车单；实证：旗舰真跑任务书 11/12 含验收类措辞、中位 1137 字。**建议：发车单**，一句话委托留 v2 |
| 决 5 | 授权形态与额度 | 逐批封顶（建议 E1 ≤3M、E2 ≤4M、E3 每批 ≤3M，执法口径 token）vs 另设 smoke 常设小额额度（半小时回路）。三方 2:1 先逐批。**建议：先逐批**，E1 实测后再议常设额度。D-5 是单任务级，评估批次需要新授权点 |
| 决 6 | compose（缺省路径）的位置 | v1 仅定向观测臂（不计分、不进棘轮，常规批次零样本）vs 进常规批次。**建议：仅观测**，并如实声明零样本 |
| 决 7 | 敏感性批与探针包 | v1 不建探针包；E1 条件触发双变体敏感性批（§4）。三方一致，**备案** |
| 决 8 | adopt 与 gold | E2 引入 adopt；gold 必带、允许「暂定」态入库（fail 记未解、不计分，首个通过的交付冻结为参考解后转正）。三方一致，**备案** |
| 决 9 | 分期、gate 与扩排 | 认可 §4；拍板后 design.md 增 ADR、roadmap.md 扩排（编号待排） |

---

## 附录 A：多 agent 讨论纪要

**三方立场**（第一轮各自独立成稿，均只读 fold 了本机历史日志）：
- **剃刀守门人**：最小黑盒、零产品改动，每个机制都要过 D-9 剃刀三问；痛点只有三条——旗舰无真样本、delivered 无真值、结构溢价无分母。
- **测量效度派**：评估的第一属性是效度；预言机不经 LLM 才无共谋；迷你仓的天花板与 n=1 的噪声会制造虚假信心。
- **飞轮落地派**：价值在飞轮转起来——bad case 从真实使用流入、基线沉淀、开发 ergonomics；飞轮等不来真实 bad case，必须先播种。

**关键交锋与裁决**：

| 争议 | 交锋 | 结果 | 依据 |
|---|---|---|---|
| 评估器是否 import 产品 fold | 飞轮派：自写 reader 是双源，并举累计量表误读为例。另两方：拿学生答卷批卷 | 不 import；golden + FAKE 已知答案 + reader 内不变量钉住 | 飞轮派让步——「累计量表误读是我自己犯的，golden 日志钉住即覆盖」 |
| verify-single 做「预言机标定」并「不过即停」 | 测量效度派首轮提案。另两方：量错了对象，停机权也不归评估 | 撤销；tester 矩阵取自然环内样本按轮计；评估无停机权 | verifier@1.0.0 与环内 tester@1.2.0 输入面不同 |
| 每案必带 mutants、探针包进 v1 | 测量效度派要 mutants，飞轮派要探针图 + 种子 preset。剃刀派：纸面机制，防的是尚无一次实测的故障 | 仅陷阱案带 1 个手写近失 mutant；探针包不进 v1 | 首批成本落在采集端 |
| compose 做第三臂并推导路由懊悔 | 飞轮派。剃刀派：缺省路径无法钉模型档，「应选图」没有 gold | 仅定向观测臂，不计分 | 路由对错需要「应选图」gold，是另一个尚无实证的评估问题；n=1 的路由「准确率」噪声大于路由差异 |
| 噪声规则 | 剃刀派：N=1 非对称判读。测量效度派：缺「间歇」态会让侥幸通过进基线。飞轮派：core N=3 | N=1 + 翻转处复验 2 次 + 间歇显式态；改善与回归对称确认 | 常规 N=3 成本三倍，区分效果相同 |
| 留出集、McNemar、难度配额 | 测量效度派 | 移出 v1；改为调优集 / 未调优集分栏 | 内环在同 6 例上调优，需可证伪而非更重的仪式 |
| 结果 JSONL 入库 | 测量效度派要可追溯。另两方：噪声批次全入库、同尾行必冲突 | 只入基线行与每批 summary | 原始结果留本地 |
| 案例版本 | 剃刀派：id 即版本。测量效度派：version 字段。飞轮派：新 id + supersedes | id 表血缘 + `case_hash` 自动算 + supersedes | 三者合一 |
| 真实仓切片层进 v1 | 飞轮派：本仓历史现成。另两方：放 v2 | v2 | 本仓测试须 npm install，「磁盘现成」不成立 |
| `case adopt` | 剃刀派反对：私有仓证据会入库。另两方：失败 run 制品随 gc 只留 5 个 | adopt 进 E2：只写 `_drafts`、只预填事实、不预填期望标签 | 两条限制消解了反对 |
| 题面形态 | 剃刀派：发车单（真跑任务书即此形态）。测量效度派：验收写成结果级。飞轮派初判一句话简述 | 发车单，3:0 | 实证 11/12 |
| 可比键 | 合成稿写「任一变化即不可比」 | 拆成控制键与处理键 | 内环改的正是处理键，否则每改一次 preset 都不可比 |

**第三轮（合成稿批准评审）**：三方整体有条件接受、无拒绝项，提出 12 处修正，全部并入本稿：控制键 / 处理键、退化态须显式旗标且禁止对真实 `DSH_HOME` 跑 `presets install`、`_drafts` 路径统一、invalid 规则落成文字、每新读一个字段同步加 golden 断言、`protected_paths` 恢复须删新增文件、诚实失败率只计 loop 臂、honest-fail 的 validate 变体、调优集 / 未调优集分栏、敏感性批补「削弱 implementer」变体并写明触发条件、E1 批后复测真实 home 快照、过程类候选走产品缺陷分流。

**留给维护者的残余分歧**：决策点 3（参考模型档：主力档 vs 缺省档）、决策点 5（是否给 smoke 常设额度）、决策点 6（compose 是否进常规批次）。

---

## 附录 B：事实底账

| 事实 | 出处 / 核实方式 |
|---|---|
| 历史真跑 303 次的图表分布、红回环次数、失败类别 | 主会话独立 fold；三方各自 fold 结论一致，数字口径差异已统一 |
| composer 预算耗尽 4 次的日期 | 主会话按 `attempt_failed.t` 统计 |
| 旗舰任务书形态（长度、是否含验收类措辞） | 主会话统计长度与关键词命中，未输出任务正文 |
| 真跑所用模型 id | `run_started.node_models` 聚合；缺省档读 profile patch 的 agent-default-model 条目 |
| M31 run `rmw4ddp9yncyx` 的 713.8s / 160,512.6 / 879,591 | 主会话按 inst 取末值复算，与 implementation §8.77 记录的 714s / 160.5k 逐位吻合 |
| `node_usage` 是累计量表、逐条求和相对折算口径虚高 67.6 倍 | 同上 |
| 22/303 次真跑无 `node_usage`（21 次无 `node_hello`） | 主会话统计 |
| 30 组同任务在交付后重新发起 | 主会话按「项目 slug + 任务文本」分组统计 |
| 黑盒驱动路径、证据读取、预言机叠加、故障注入形态 | 主会话零 token 探针（`/tmp`，未触碰仓库与真实 home） |
| FAKE 桩缺省不发 `node_usage` / `node_hello` | 探针事件类型统计 |
| `presets install` 无条件写 `$DSH_HOME` profile | `src/nodespec/profile.ts` |
| profile 凭据形态为 `apiKeyEnv` | profile patch 的键名（值未读取） |
| 会话目录键含 run id | `~/.dsh/sessions` 目录名 |
| 环内 run `delivered` 等价于 tester 最终判绿 | 测量效度派读 `src/scheduler/loop.ts`；行为经探针 `red-always` → `failed` 印证 |
| 本机环境：Node v24.19.0、git 2.34.1、dsh 0.2.2-rc.1 | 本机 |

三方 agent 另行报告、主会话未逐项复核的数字（如单例成本校准值）未写入本稿。

---

*文档版本：v0.1（提案稿，2026-11-27）。拍板后：design.md 增 ADR → roadmap.md 扩排 → 按 §4 实施。*
