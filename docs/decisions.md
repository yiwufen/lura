# 架构决策记录

本文件是全部架构决策的唯一现行记录，按主题分组，组内按旧编号排列。每条含决策、理由与状态；修订已并入正文并标注"修订 N"，过程叙事、会议纪要与实测流水不保留。旧编号保留在标题与索引中，可按编号检索。历史原文在 git 历史的 `docs/adr/` 目录（本文件建立前）。

状态用词只有五种：现行、部分被 ADR-NNN 替代、挂起、观察中、待裁定。待裁定事项同时列在路线图 §8。

## 索引

| 旧编号 | 主题 | 状态 | 本文章节锚点 |
|---|---|---|---|
| ADR-001 | golden 从运行时宇宙中砍掉 | 现行 | [#adr-001](#adr-001) |
| ADR-002 | 否决"写域分区"，合并回归 git 原生 | 现行 | [#adr-002](#adr-002) |
| ADR-003 | 撤回"本机放大验证不对称" | 现行 | [#adr-003](#adr-003) |
| ADR-004 | "验证体系三件套"溶解为两环模型 | 现行 | [#adr-004](#adr-004) |
| ADR-005 | 文件信道并入 git 对象库 | 现行 | [#adr-005](#adr-005) |
| ADR-006 | 二进制不过图（原"二进制三层分离"） | 现行（修订一 2026-12-19） | [#adr-006](#adr-006) |
| ADR-007 | 条件边谓词封闭词汇与反馈环终止性 | 现行 | [#adr-007](#adr-007) |
| ADR-008 | fanout 实例轨与冲突路由 | 现行（默认形态被 ADR-024 替代） | [#adr-008](#adr-008) |
| ADR-009 | interrupt 人工门禁、回收细则与预算执行 | 部分被 ADR-035 替代 | [#adr-009](#adr-009) |
| ADR-010 | composer 与经济路由器合一 | 现行（M17、T18.1 不做） | [#adr-010](#adr-010) |
| ADR-011 | v6 用户面：web 模式、图注册处与构图会话 | 部分被 ADR-014、ADR-021 替代 | [#adr-011](#adr-011) |
| ADR-012 | v6 web 重做：克隆 dsh web 与节点会话读路径 | 现行 | [#adr-012](#adr-012) |
| ADR-013 | 构图会话机制：每轮 headless 进程 | 现行 | [#adr-013](#adr-013) |
| ADR-014 | 交付出口 web 化与 run 基线显式化 | 部分被 ADR-015、ADR-021 替代 | [#adr-014](#adr-014) |
| ADR-015 | 交付闭环主干化：分支物化与集成出口 | 部分被 ADR-018、ADR-022 替代 | [#adr-015](#adr-015) |
| ADR-016 | run 发起时的节点级覆盖 | 部分被 ADR-025 替代 | [#adr-016](#adr-016) |
| ADR-017 | 预算计量口径：四桶全价 | 部分被 ADR-035 替代 | [#adr-017](#adr-017) |
| ADR-018 | merge 出口按有无 origin 分流 | 现行 | [#adr-018](#adr-018) |
| ADR-019 | 读面状态统一推导：reconcile 层 | 部分被 ADR-020 替代 | [#adr-019](#adr-019) |
| ADR-020 | Windows 执法方言与 named pipe 下行 | 部分被 ADR-031 替代 | [#adr-020](#adr-020) |
| ADR-021 | web 注册入口暴露 URL 源形态 | 现行 | [#adr-021](#adr-021) |
| ADR-022 | pr 出口按源形态分流：URL 源镜像直推 | 现行 | [#adr-022](#adr-022) |
| ADR-023 | preset 安装清单与 spawn 漂移警告 | 决策 1、4 被 ADR-036 替代，其余现行 | [#adr-023](#adr-023) |
| ADR-024 | 图形态重组：交付环为主形态 | 现行（决策 2、4 观察中） | [#adr-024](#adr-024) |
| ADR-025 | dsh ≥0.2 配置面迁移 | 现行 | [#adr-025](#adr-025) |
| ADR-026 | 原子单节点图族与会话层动态派发 | 现行 | [#adr-026](#adr-026) |
| ADR-027 | 判据对账纪律与验证证据面 | 现行（三个问题待裁定） | [#adr-027](#adr-027) |
| ADR-028 | 独立评估流水线：以用户裁决为锚点 | 现行 | [#adr-028](#adr-028) |
| ADR-029 | Web 节点失败说明按每次尝试的证据呈现 | 现行 | [#adr-029](#adr-029) |
| ADR-030 | 在发起处检查运行条件，在失败处给出修复步骤 | 现行 | [#adr-030](#adr-030) |
| ADR-031 | Git 信道的沙箱能力前提与执行受阻证据 | 现行（修订一）；第 7 项待裁定 | [#adr-031](#adr-031) |
| ADR-032 | 节点运行时适配器：从 dsh 单底座到多运行时 | 现行 | [#adr-032](#adr-032) |
| ADR-033 | 产品更名 Lura：品牌与技术运行时解绑 | 现行；旧标识迁移待裁定 | [#adr-033](#adr-033) |
| ADR-034 | 失败 run 的断点续跑 | 现行（续命沿用当前图修订） | [#adr-034](#adr-034) |
| ADR-035 | 取消按角色设置的常规节点预算 | 现行（修订一已实现） | [#adr-035](#adr-035) |
| ADR-036 | preset 注册表分层：随包为底、用户目录覆盖 | 现行 | [#adr-036](#adr-036) |
| ADR-037 | run 图修订：派发期冻结与显式版本切换 | 现行 | [#adr-037](#adr-037) |

## 一、存储基座

<a id="adr-001"></a>
### ADR-001 · golden 从运行时宇宙中砍掉（2026-08-31，v1 设计）

**决策**　golden 不是运行时概念。运行时宇宙统一为"项目级 bare 仓 + run 命名空间分支 + 节点 worktree"；本地目录与 URL 是 base 的两种同级来源；交付 = mainline ref + 证据报告；集成是用户侧的 git 原生动作。

**理由**　最初设计让 golden 同时承载用户的工作状态与图的运行状态，脏状态快照、写入风险、并行竞争、共树冲突全部由此派生，摘出后问题整体消失。收益是并行隔离、验证独立检出、状态物理化为分支图与事件日志、用户工作副本零风险、同项目多 run 并发互不干扰。

**状态**　现行。

<a id="adr-002"></a>
### ADR-002 · 否决"写域分区"，合并回归 git 原生（2026-08-31，v1 设计）

**决策**　合并 = git 原生自动合并，在部署或测试节点的检出里直接试合并（`merge-tree` 干跑，或试合并后 abort）。冲突是图上的条件边行为：走冲突解决任务，再重新验证，不是产品机制。"接口先行"保留为架构节点的质量要求。

**理由**　git 已解决的问题不在产品层重做。写域分区是在产品层重新发明 git；多数情况下分支天然干净合并，只有冲突才需要显式处理。

**状态**　现行。冲突的生产者与解决节点形态见 ADR-008。

<a id="adr-005"></a>
### ADR-005 · 文件信道并入 git 对象库（2026-08-31，v1 设计）

**决策**　不设独立制品库，也不往 `repo.git/` 里放非 git 管理的数据。文件制品直接走 git 对象库：`run/<id>/artifacts` ref 指向 append-only 提交树，每次登记追加一个 commit，运行时是唯一写者。events 与 checkpoints 在运行期是普通文件，终态归档。节点不感知 repo 布局。大二进制按 ADR-006 处理。

**理由**　git 对象库本身就是内容寻址存储：blob sha 即内容哈希，对象不可变，自动去重。塞进 `repo.git/` 的非 git 数据不随 clone 与 gc 走，脆弱。并入后 gc、复制、备份、迁移、跨 run 去重与审计全部复用 git。

**状态**　现行。

<a id="adr-006"></a>
### ADR-006 · 二进制不过图（2026-08-31，v1 设计；修订一 2026-12-19）

**决策**　二进制不过图（修订一 2026-12-19，按实现改写：原"三层分离"表、digest 寻址与 digest↔ref 绑定从未实现）：运行时不存二进制、不做 digest 寻址，图上只登记文本记录（deploy-record 写产物清单的 digest 或路径、对 test-report 的引用，溯源同其他文件制品）。镜像由部署节点在本机 docker 可用时构建并打 run label，gc 只回收自家 label、且 run 已终态或查不到事件日志的镜像；构建产物随 worktree 回收，共享缓存限额 LRU；环境要求写进 Node Spec 的 `environment`，图加载时检查。

**理由**　每个二进制生态都已有自己的内容寻址仓（docker digest、包仓哈希），产品不碰 blob 本身。二进制在本机是缓存，可由 ref 与配方重建。

**状态**　现行。修订一替代原三层表与 digest 寻址的表述。

## 二、交付出口与项目登记

<a id="adr-014"></a>
### ADR-014 · 交付出口 web 化与 run 基线显式化（2026-09-06，M23）

**决策**
1. fetch 界面化（修订 ADR-011 决策 3 的不做清单）：web 动作面新增 fetch，spawn CLI，CLI 仍是唯一写路径。护栏：同步目标零输入（本地路径源纯按钮直达；远程源点击后展开一次输入，客户端按项目记忆，服务器零新增状态）；仅 delivered run 可触发（server 预检 + CLI 自检）；仅 127.0.0.1。合并语义已由 ADR-015 改为物化同名分支。gc 与 presets install 仍不界面化；init 由 ADR-021 放行 URL 源。
2. run 基线显式化：`run --base <ref>` 接受分支名、commit 或内部 mainline ref；rev-parse 校验，拒绝 `-` 开头的值。出芽层零改动，`run_started` 记 rev-parse 出的 sha，resume 与 confirm 从日志取值。
3. 镜像新鲜度：每次 run 启动前对 bare 仓执行 `git fetch origin +refs/heads/*:refs/heads/*`（`--bare` clone 不写 fetch refspec，须显式指定；不 prune）。URL 源同步失败诚实报错，不静默沿用旧基线。web 分支清单端点用同一同步。
4. 读面补齐：交付报告进 web（`buildRunReport` 纯读函数，与 fold 同一数据路径）；图片制品按扩展名分派 Content-Type；`ls-tree` 加 `core.quotepath=false`。失败说明的呈现由 ADR-029 细化。

**理由**　交付出口的原则是 git 已解决的问题不重造，最多给一条便捷命令。web 按钮把既有命令搬进界面，没有新合并机制。基线显式化与镜像同步把"run 起点是什么"从隐式快照变成显式可控行为，取代"init 快照 + 用户手动 push"的隐性协议。

**状态**　决策 1 的 ff-only 合并形态被 ADR-015 决策 1 替代；init 不界面化一条被 ADR-021 替代。其余现行。

<a id="adr-015"></a>
### ADR-015 · 交付闭环主干化：产出分支物化与集成出口（2026-09-06，M25；修订 2026-12-18）

**决策**
1. fetch = 物化落地分支：把 `refs/heads/run/<id>/mainline` 物化为用户工作副本的同名分支，不强制，不触碰用户既有 ref 与工作区。分支起点即 run 基线，mainline 恒为其后裔，分叉在结构上不可能。同名分支已被用户移动时诚实拒绝，不覆盖。
2. base 缺省 = main，显式展示：`--base` 缺省为同步后镜像中的 main；启动输出显式打印 `base: <ref>@<sha10>`，web 发起表单缺省选中并显示 main。镜像无 main 且未显式 `--base` 时诚实拒绝。URL 源镜像的 origin 即远程；本地路径源取源工作副本的 main，远程新鲜度由用户 pull 维护，`pr` 出口推送前刷新并警示基线落后。run 启动不新增网络依赖。显式 `--base` 保留任意 ref 能力，含叠加交付链。
3. 两种集成出口，同一语义（merge commit 为集成线，可整体 revert，人审 diff 为闸门）：
   - `merge`（本地出口）：物化 + 合入目标分支（缺省 main，`--branch` 显式可选）+ `git merge --no-ff`。目标非当前检出分支时先 checkout，工作区不干净即诚实停摆；冲突 `merge --abort` 并给手工指引。合入方向按 ADR-018 分流。
   - `pr`（托管出口）：物化 + `git fetch origin` + push `run/<id>/mainline` + `gh pr create`。gh 不在 PATH、副本无 origin、push 或建 PR 失败时诚实报错并给出等价手工命令。推远程只在此显式命令内发生。URL 源按 ADR-022 镜像直推。
   - web 入口按集成意图分层（修订 2026-12-18）：纯本地仓突出"合并进 main"，可在"更多"换目标；带 origin 的工作副本或 URL 源突出"推送并开 PR"。"只取分支到本地"移入"更多"，合并与开 PR 都不必先取分支。查到已开放或已合并的 PR 时优先查看，已合入的目标不重复提示合并。探测完成前不猜合并方向，仍须用户显式执行。图缺省显示"自动"，并发交给调度器；原始原因、报告和实际发生的流程记录按需展开；搜索覆盖项目和进行中的任务。失败页优先展示能定位的失败步骤、证据与后续操作，终态不引导恢复。均只改 Web 读面与动作入口。
4. 不变量：merge 与 pr 全是 git 与 gh 既有能力的搬运；零新事件、零新状态；物化只写 `run/*` 命名空间；fetch、merge、pr 不进事件词表。

**理由**　统一心智模型为主干开发：run 基于 main 起跑，产出分支，集成即该分支合入 main（本地 merge 或平台 PR，同语义不同传输）。产品自动化"事实物化"，不代决"语义合并"。旧形态的三个手动手势（预开任务分支、fetch 前对分支、分叉后手工 merge）退役。

**状态**　决策 3 的 merge 方向被 ADR-018 决策 1 替代；pr 出口被 ADR-022 决策 1 扩展。其余现行。

<a id="adr-018"></a>
### ADR-018 · merge 出口按有无 origin 分流（2026-09-08，M27）

**决策**
1. merge 出口按 `--into` 仓库有无 origin 分流（`git remote` 只读探测，零网络）：
   - 无 origin（纯本地）：检出目标分支（缺省 main），`merge --no-ff` 合入 run 分支；幂等识别、冲突 abort 停摆、脏树 checkout 停摆。
   - 有 origin（PR 工作流，方向反转）：物化 mainline 后检出 `run/<id>/mainline`（脏树即停摆），`git merge --no-ff` 把本地 main 合进 run 分支（零网络）。本地 `main` 不存在则跳过合入；Already up to date 幂等提示；冲突 abort 停摆。收尾驻留 run 分支并引导：测试通过后走 `pr` 出口；本地 main 只由"远程 PR 合入 + `git pull --ff-only`"写入。本地 main 落后 `origin/main` 时提示先 pull。
   - 逃逸口：有 origin 且显式 `--branch` 时走旧形态，但输出警示：将产生不同 SHA 的双合并与分叉，对齐命令为 `git fetch origin && git reset --hard origin/main`（先处理未提交改动）。
2. web 交付出口随分流：渲染时对同步目标做一次只读探测（只读探测端点，服务器零状态；探测失败按无 origin 呈现，CLI 自检兜底）。有 origin 时 merge 钮为单钮"检出测试分支"，不传 branch，无可选项与分支清单；pr 钮同一探测收起。集成状态行同规则分发：有 origin 只出远程组，无 origin 只出本地组，into 未知时全组照旧。

**理由**　有远程时"run 分支合进本地 main"与"PR 合入远程 main"是同一语义合并的两次执行，merge commit 的 SHA 由时间戳与 committer 等元数据参与决定，两次执行必然分叉。方向反转后本地 main 不再被产品写入，分叉在结构上消除。分叉检测护栏与自愈、纯文档纪律曾考虑，因只治标而否决。

**状态**　现行。

<a id="adr-021"></a>
### ADR-021 · web 注册入口暴露 URL 源形态（2026-09-24，注册入口补齐）

**决策**
1. 暴露形态 = spawn CLI `init <url>`（CLI 是唯一写路径）。弹层有"本地目录 / Git URL"双形态：URL 形态为手填输入框、slug 预览与"已添加"判定。
2. 源形态判定收口单一咽喉：`classifySource` 为 CLI `init` 与 web `POST /api/projects` 的共用判定点。前缀白名单（`https?://`、`git@`、`ssh://`、`file://`）不变；拒绝 URL 内嵌凭据（`user:pass@`，明文会存进镜像并漏进读面，改走凭据助手或 ssh）与主机段以 `-` 开头（ssh 选项注入）。web 端点要求 `url` 字段判定为 url 形态，其余 400。
3. 登记信任边界显式化：URL 形态确认文案明示"将从该 URL 拉取仓库作为交付基座；节点执行会运行其中的构建配置，仅添加信任来源"。
4. 网络面边界不动：仅绑定 127.0.0.1、零 CORS；git 全 execFile 无 shell；clone 目标由前缀白名单限定，`ext::` 等任意命令 transport 结构性排除。

**理由**　消费侧早已支持 URL 源，缺的是生产接口，补齐是界面层收口。本质风险是信任边界稀释：URL 粘贴即登记，登记内容会被节点代理全权执行，所以用显式确认把"先 clone 到本地"的郑重动作还回来。

**状态**　现行。替代 ADR-014 中 init 不界面化一条。

<a id="adr-022"></a>
### ADR-022 · pr 出口按源形态分流：URL 源镜像直推（2026-09-24，pr 出口分流）

**决策**
1. pr 出口按项目源形态分流：镜像 origin 为 url 形态时走镜像直推，免 `--into`——`git push origin run/<id>/mainline` 从镜像仓发起，`gh pr create --repo <owner/name>` 在镜像仓内运行（gh 即使带 `--repo` 也会 shell 到本地 git 探测上下文）。本地路径源保持原形态：物化、副本 push、副本内 gh。
2. 物化语义分层：URL 源项目的用户可见命名空间就是托管仓，分支推上 origin 即物化；`fetch` 是"要本地副本"的可选出口，不再是 pr 的前置。merge 出口不变。
3. 守门与诚实边界：gh 前置检查先于推送；镜像 origin 非 GitHub 形态（自建 GitLab、`file://` 等）时在推送前停摆并给手工等价命令；URL 源下显式传 `--into` 即诚实拒绝；基线落后警示按镜像 heads 判定。
4. web 同步分流：pr 端点收到无 `into` 请求时读镜像 origin 判形态，url 形态 spawn 无 `--into` 的 pr，local 形态 400。URL 源项目的 pr 按钮不依赖同步目标直达。

**理由**　副本要求是历史耦合：推送所需的远端指向与凭据环境镜像侧本就具备。明示才推不变量不动，推送目标即登记的源。非 GitHub 托管仓暂无直推 gh 出口，诚实停摆走手工。

**状态**　现行。

## 三、图模型、组合与调度

<a id="adr-007"></a>
### ADR-007 · 条件边谓词封闭词汇与反馈环终止性（2026-09-01，v2）

**决策**
1. 谓词封闭词汇，parse 层拒绝未知值：路由谓词 `verdict:red`（挂边）、`kind:<crash|timeout|contract|budget-exhausted>`（挂节点）、`exhausted`（挂节点）、`conflict`（挂边，生产者见 ADR-008）；正向边出口谓词 `when: verdict:green|red`。图数据与 `routed` 事件记谓词原文。v1 的 `on: fail` 废除，图升版，不做同义兼容。
2. 终止性由图数据声明：成环路由（goto 目标经数据边可达路由触发节点）必填 `max`，环检测用组合邻接（数据边 + 路由边）。触发超限时 goto 节点按升级路由处置（节点作用域路由或诚实地板）。运行时不做环检测，不即兴发明终止条件。
3. kind 谓词在升级时刻求值（重试耗尽或不可重试后），`kind:<k>` 特异路由优先于 `exhausted` 泛化路由。
4. with 载荷是 goto 节点的输入：按路由触发端"该类型最新登记实例"解析物化进 `inputs/`，不引入新鲜度特判。
5. verdict 的执法以路由声明为界（ADR-026 决策 2）：图为该节点声明了 verdict 路由，才解析并执法——red 沿路由回修；反馈预算耗尽后按 goto 节点的升级路由处置，没有可用升级路由才 run 终态失败。未声明路由的图不解析 verdict，red 是制品事实，run 照常 delivered。
6. exhausted 终态定界：节点"已放弃"由 `routed{from: N, on: exhausted}` 事件推导，不新增持久字段。run 终态判定 = 全部节点 succeeded 或 abandoned；放弃后上游重新登记可使其复活。
7. when 门控对被路由重臂的节点豁免：`routed{to: N}` 后未再派发时 N 的入边 when 不拦。多成员边的求值见 ADR-009 决策 9。

**理由**　条件边是六项运行时资产之一，本决策只把它从硬编码窄核泛化为声明式求值，不加执行器构造。预算与终止性进图数据，执行器零智能。谓词词汇封闭使坏图在加载时暴露。

**状态**　现行。决策 5 原文"verdict:red 而图未声明任何路由认领时 run 终态失败"与实现不符，2026-12-19 按 ADR-026 决策 2 改为上述口径。

<a id="adr-008"></a>
### ADR-008 · fanout 实例轨与冲突路由（2026-09-02，v3）

**决策**
1. fanout 字段显式声明 N 来源：`fanout: {source: <类型>, count: <字段>}`，source 须属于该节点 consumes，count 是 source 制品内的结构化字段名（非空数组取长度或正整数）。拒绝裸 `auto`。N 在节点首次物化时从 source 最新登记实例解析一次，run 内固定。制品缺失、字段不可解析或值非正时 run 诚实终态失败。
2. 实例轨模型：fanout 节点物化为 N 条实例轨，定义不变、不扩图，基数是派发参数。轨身份 = slot（1..N），inst 命名 `<node>-i<slot>a<attempt>`（非 fanout 节点维持 `<node>-<attempt>`，两形态互斥可判），`node_ready` 带可选 `slot`，每轨独立 attempt 与 retry 额度，登记幂等键为 (run, node, slot, attempt)。同一 fanout 定义的 N 个实例不构成"同集合双生产者"。
3. fan-in git 信道交付 = 消费者派发时合并：多 git 生产者时从 base 出芽后按边 from 序逐个 `git merge --no-commit`；全部干净则以合并提交收尾；任一冲突则 abort 且不 spawn 消费者——这是交付动作失败，不消耗 attempt 与 retry。单生产者退化为从其分支出芽。每次试合并落 `merge_checked` 事件。
4. conflict 谓词的生产者 = 派发时试合并：冲突即查表 conflict 路由（edge 形态），与 verdict、升级路由共用 fireRoute 预算机制。
5. conflict goto 节点 = 冲突现场直送 + goto-only：其检出不 abort，合并进行到首个冲突为止，冲突标记留在 worktree；其后剩余分支经 job 文本清单交付，由解决节点逐一合并。静态验证强制 goto-only：该节点不得有数据入边。git 信道类型取冲突边 from 集合中生产该类型节点的全部轨最新成功分支；file 信道类型（含 with 载荷）按图内唯一生产者解析，多生产者在静态检查时拒绝——冲突的触发端是合并现场而非某节点，ADR-007 的触发端解析不适用。解决节点就地解冲突并提交合并。
6. 解决产物回注：conflict 路由触发后，下游对冲突类型的 git 输入解析改为解决节点最新成功实例优先，未注册回落原生产者，由 `routed` 事件与冻结图推导。
7. mainline 集成线：多 git 生产者时 mainline = 含全部生产者分支的最新成功实例 tip；单生产者维持快进。
8. verdict 红与 fanout 共存：红回路由重臂该节点全部轨，各轨新 attempt 各自消费 with 载荷；反馈预算 `max` 按路由触发计数，与轨数无关。
9. 并行实例命名空间：注入 `ORCH_FANOUT_INDEX`、`ORCH_FANOUT_TOTAL`、`ORCH_PORT_OFFSET`（= (index−1)×1000）；job 文本增分工事实行。
10. 并发槽位：默认并发 = min(8, floor(总内存×50% ÷ 300MB), max(1, cpus−1))，`--jobs` 显式覆盖优先。
11. 轨间可见性与包间依赖：兄弟轨已提交内容对代理物理可见（共享 bare 对象库），"实例互不可见"只在活工作区层成立。并行集内任一包的完成标准不得以同集他包的完成为前提，违反时首选重组包边界把序吸收进单包；仅共享基础被多包依赖且合并会扭曲需求结构时允许保留依赖，前提内容须经 interfaces 值级完全冻结，不得为凑并行改写方案形态。验证借用合法（只读物化兄弟包文件，或按冻结 interfaces 自建临时等价物，用完删除，不进提交）。分支继承非法（禁止合并、变基、快进兄弟轨分支）。以上全是 preset 纪律，运行时零改动。

**理由**　fan-out 是六项运行时资产之一，本决策只把"每节点单在途实例"泛化为"N 条实例轨"，调度仍是拓扑排序 + 槽位 + 路由查表。合并与冲突全部走 git 原生。N 的来源显式进图数据，防静默魔法。

**状态**　现行，能力保留。默认开发形态已由 ADR-024 决策 4 废止，降级为机械可分任务专用；机制资产在观察期内。

<a id="adr-010"></a>
### ADR-010 · composer 与经济路由器合一（2026-09-03，v5；增补 2026-09-04、2026-09-19；修订 2026-12-18、2026-12-20）

**决策**
1. 不设 loop 概念。composer 与"经济路由器"合一，选择空间收敛为"产一张图"。单节点图是图粒度谱系的一端（结构开销为零的基线），不是图之外的另一种执行物。执行器永远只跑冻结的图。判据问题是"这个任务值得买多少结构"。
2. 判据形态 = 纯模型判断：判据以原则写进 composer 的人格与完成标准，不设硬规则、不打分表。机器事实（预算、资源档位）是输入不是门槛。决策理由不充分 = 图打回重写——形式检查的执法面见决策 10，判断次序与不对称代价见决策 8。
3. 输入五信号：任务文本、可用 Node Spec 清单、本机资源档位、run 级预算、可用图清单（内置目录与注册图并列，逐图一行 id + 来源 + 文件路径；所指文件兼作 schema 示例，合法性仍以同一静态验证为唯一裁决）。"某内置图"的候选集含注册图，复用 = 照该图内容产出完整图制品。清单每行的元数据增补见决策 9。
4. 升级边默认不产：带 failure_routes 的"单节点失败后进图"升级图合法，但默认策略不产。误路由 = 诚实地板终态失败，report 给重跑建议，这是误路由的唯一补救。升级图的双生产者消歧不做，启用升级边前再议。
5. 启用面 = 仅无显式图时路由：`--graph` 显式选择即用户已决策，composer 不复核。默认路径任务图的第一个节点是 composer；composer 诚实失败（契约缺、图屡次不合法）= run 终态失败，无静默回退。
6. 机械形态 = 两段式 + `graph_adopted`：无 `--graph` 时先跑内置单节点图 `compose@1`（produces [graph, routing-decision]）；图制品经同一 loader 与同一套静态验证，通过后以控制事件 `graph_adopted` 冻结为执行图续跑。图不合法 = contract 失败重试（打回重写），重试耗尽 = 诚实地板。运行时只做三件搬运工的事：Node Spec 清单拼入 job 文本、资源档位与预算注入 env、resume 图回查扩展。采纳时的决策记录检查与拒绝出口见决策 10、11，重写反馈见决策 12。
7. 规划依据的呈现（修订 2026-12-18）：可见的是规划的选择和依据。任务页沿用执行图上方的实际流程与保存入口。展开"执行记录"时，自动规划只用一行说明安排（一步处理、沿用内置流程或为任务单独设计流程）；不把选择说成执行结果，不从形态猜测任务简单、节省用量或失败原因。有具体依据时可展开"规划依据"，按预计用量、可能的问题、定位难易、交付充分性及未选方案分组，标明是规划时的原文。图工坊画布与运行页共用解释；不默认铺开模型长文，不自动改写或调用模型。兼容旧记录，缺项省略；无法辨识或与实际图冲突时不拼造解释，不回退到 JSON。人工确认和跳转记录不被长文挤走；没有可展示内容就不占位；原始制品和审计路径不变，运行页仍可从制品区打开原文件。只涉及 Web 读面，不改自动规划、制品契约和执行语义。
8. 规划次序与不对称代价（修订 2026-12-20）：规划的次序是先需求成立性（决策 11）、再交付充分性、后结构经济性。决策记录的权衡维度在三维之外增第四维「交付充分性」：任务的目标与验收条件由哪个节点保证——规格与验收清单谁出、谁独立验证、验证不过沿哪条回环回到谁；任务的关键风险是否有对应的制品或验证环节。省结构不能省掉让任务可验证的环节。拿不准时向结构更多的一侧取：低估复杂度的代价是整次返工（再规划、再执行），高估只是多一个节点；单节点图仍是结构开销为零的基线，但只用于改完自检即可、无需独立验证的任务——决策 2 的原则表述自此不再对称。规划这一步自身的成本计入这次交付：先凭任务与清单里的用途说明判断，只有确需现场构图时才读一张最接近的示例图。
9. 素材面增补（修订 2026-12-20）：「可用 Node Spec」每行在 id@版本、consumes/produces 之外带 preset.yml 的 description（缺席省略）与预算（墙钟秒数、token 上限）；「可用图」每行带图的 description。指针纪律不变——一行元数据不是内容内联，图文件全文仍走文件路径。构图会话首轮与 run 侧共用同一渲染。
10. 决策记录的形式检查（修订 2026-12-20）：采纳时解析 routing-decision.json，只查形式不查实质——form 属于闭集 {single-node, builtin-graph, composed-graph, rejected}；非拒绝形态须带 graph，四个维度的理由各为非空文本（英文别名同等接受），rejected 若给出则每项带 form 与 why；记录的 graph 与采纳图的 id 一致，记录为单节点形态时图制品恰一个节点。任一不满足 = 该次尝试契约失败，打回重写——决策 2 的「理由不充分 = 图打回重写」自此有执法。读侧（报告、网页、构图会话）继续容忍历史记录与坏 JSON，不因检查收窄而丢呈现。词汇与检查的单一咽喉是 [src/graph/decision.ts](../src/graph/decision.ts)。
11. 拒绝出口（修订 2026-12-20）：composer 的 graph 输出声明 `optional: true`——制品缺席合法，契约不判缺失；证据伴随随 graph 在场才要求。完成标准要求先过需求成立性检查（当前仓库不可行、验收自相矛盾或认不出做完的样子、决定性歧义、与仓库既有验收冲突而任务未取舍），命中即拒绝：只写 routing-decision.json，`{"form": "rejected", "reason": "…"}`，不产图。采纳时读到拒绝记录 = run 以既有 failed 终态结束，why 带规划的 reason，不重试、不派发执行节点、无静默回退——处置权在用户：按理由补全或澄清后重发，或显式 `--graph` 跳过规划。拒绝记录不可解析或 reason 为空 = 契约失败，走决策 10 的打回重写。不加节点、不加事件、不加终态。
12. 重写反馈（修订 2026-12-20）：`attempt_failed` 事件带 `detail`（失败详情原文）；重试的 job 文本在输入清单之后带一行「上一次尝试（第 N 次）未通过：<种类>：<详情>」，由 fold 从事件日志推导，resume 重放同文。worktree 仍全新物化，attempt 之间零共享状态不变——带过去的是事件日志里的事实，不是上一次的工作区。适用于一切节点的重试，不限于 composer。

**理由**　全部决策长在 composer preset 与制品契约上，运行时近零改动。loop 概念删除后，"图是数据、执行器通用"在退化形态下也成立。打回重写复用 contract 失败语义，诚实失败复用节点失败语义，无一条新失败机制。打分表与硬规则曾考虑，因输入本身就是模型估的，公式的确定性不会超过其输入，否决。

**2026-12-20 修订理由**　独立评审指出六项缺口：规划目标偏重结构经济性而缺交付充分性约束；素材面只有类型契约，没有职责与预算；被导向自动模式的「拿不准」任务恰恰没有需求不确定性的处置；重写不带错误反馈；规划自身的成本不受其经济决策约束；误选的代价由用户承担。唯一真实样本（Codex 运行时）规划耗时 1220 秒、读入按当时折算口径约 61.5 万当量 token，印证成本一项。否决的替代：给规划加硬规则或打分表（决策 2 的否决理由不变）；run 内重规划（图冻结不变）；默认产升级边（决策 4 不变）。检查只查形式，实质是否充分仍由模型判断与用户审阅承担。

**状态**　现行。决策 8–12 自 2026-12-20 生效；composer 预算档位（1800s / 8M，ADR-017 修订一重校准）——dsh 运行时下没有规划耗时数据，是否收紧待数据另议。原 M17「图重版本对账」中用户显式提交新图并复用未变结果的能力由 [ADR-037](#adr-037) 落地；自动重规划与 T18.1 演化数据面统计注入仍不做。

<a id="adr-024"></a>
### ADR-024 · 图形态重组：交付环为主形态（2026-11-06，D-20 / M32）

**决策**
1. code-loop 为内置旗舰：`requirement(req-analyst) → dev ⇄ verify(tester)`，verdict 红回环 max 3（with test-report 证据回带），无门禁（无外部不可逆动作则无门禁位）。交付 = 惰性补丁，fetch、merge、pr 即人审点。保留前置 requirement 一跳：tester 判据需要锚定物。
2. dev-flow 两步退役：第一步降级（选择面末位 + 适用条件标注：大型可分解、需接口先行并行）；第二步观察期后移出内置，沉为注册图样例（文件保留，回归测试可继续引用）。dev-flow@1.4 修正案作废。
3. compose 机制图从选择面区分：graphs list、web 图库、发车单图下拉打标或降权。
4. fanout 三层处置：默认开发形态废止；图语言能力保留，降级为机械可分任务专用（批量迁移、多平台适配类，用户自建图可用）；机制资产观察期后另立 ADR 除名，届时六项资产叙事重写为五项，fan-in 试合并与 conflict 路由机制一并评估。
5. 并行新供给 = 对话层多 run 编排：发车单拆任务，N 个独立 run（同 base 并发），各自物化分支，git 原生合并 + 人或 agent 定序。不进运行时。
6. preset 纪律：req-analyst 产 spec 必附逐条可机检验收清单；test-report 伴随测试代码本身。判据对账的细化见 ADR-027。
7. M17 原项不做自动重规划。用户显式修订既有 run 的当前图、复用未变节点结果与归档图版本，后由 [ADR-037](#adr-037) 规定。

**理由**　dev-flow 是带验证回环的瀑布，反馈环只覆盖编码层，spec 与 arch 的错误没有回通道。loop 形态判据自锚定，验证直接锚定最终价值，每轮验证即计划修正。fanout 是人类团队组织形态的镜像，收益模型（墙钟时间）与个人本机挂机的真实场景错配，实测使用率接近零。实测的诚实边界：单样本、零自然回环，tester 假阴性路径未覆盖。

**状态**　现行。决策 2 第二步（dev-flow 移出内置）与决策 4 的机制资产除名为观察中，退出条件：注册图 fanout 引用持续为零达至少两个版本或 60 天，另立 ADR 评估。

<a id="adr-026"></a>
### ADR-026 · 原子单节点图族与会话层动态派发（2026-11-10，M35）

**决策**
1. 原子单节点图族出厂：`code-single@1`（generalist 一杆到底，产出 patch）与 `verify-single@1`（verifier 独立验证，产出 test-report 与 verify-code）。纯图数据出厂，执行器与 loader 零改动。显式引用 = 调用方已决策，跳过 composer 尽调不是绕过决策。
2. verifier preset：`consumes []`，吃任务书（验收标准内联于 `--task`），与 tester（吃 spec 制品）分工。验证目标经 `--base` 叠加链进工作树。verdict 语义照旧且不执法：单节点图无 failure_routes，契约验证不解析 verdict，red 是制品事实，run 照常 delivered，路由决策权在发起方（会话读 report 或用户裁决）。报告读面按类型流回查上浮这类结论：载体须是 produces 内的 `test-report` file 输出，口径收口在 `verdictCarrierOf`（ADR-027 决策 7）。
3. 会话层动态派发 = 编排层延伸，不进运行时：每个 run 各自是冻结单节点图，跨 run 的边（串行接力、持环回炉、发散多验证）由会话持有；不进 §6.5 动态性阶梯。与 ADR-024 决策 5 同一谱系。
4. 不做跨 run 制品解析机制：git 制品经 `--base` 叠加链进工作树，file 制品经任务书内联指针。衔接搬运工 = 发起会话。
5. 整环与持环判据进 skill：验收可外化、追求无人值守自动收敛、标准红回环 → code-loop；轮间需要智能或人工判断、逐轮独立审计、发散组合 → 原子图 + 接力；影响面小的明确小改动 → code-single；规模不确定 → 缺省现场构图。

**理由**　隔离价值对一切代码变更成立，结构经济只对多节点任务成立，原子图是两者的最小交集。会话持环把红回环判断权上移到智能层，代价是轮间信息经任务书转述的衰减与每 run 固定开销，经济判据交给调用方。

**状态**　现行。决策 2 即实现口径（verdict 执法以路由声明为界，`test/contract.test.ts` 钉住）；原与设计 §10.4 的冲突已于 2026-12-19 按实现对齐。

<a id="adr-034"></a>
### ADR-034 · 失败 run 的断点续跑（2026-12-22）

**决策**
1. `failed` 不再是永久吸收终态。新增 control 事件 `run_reopened`，只由用户显式动作产生（CLI `resume --retry`、Web「继续执行」）：一个事件原子完成「清除终态 + 生成 ready 实例」——run 回 running，按目标实例追加一次尝试；事件日志仍是唯一事实源，零新增持久状态。
2. 续命目标由纯函数 `reopenTargets(fold 态)` 单点选择，写侧（resume）与读侧（reconcile 的 `reopenable`、report / status 的继续执行提示）共用，读写不分叉：
   - 每（节点, 轨）取最新实例；最新实例为 failed 的轨各追加一次尝试。fanout 多轨同失败 = 全部重臂，只重臂一轨会让另一轨无终局。
   - 没有失败轨时，回退最后一条 `routed` 的 goto 节点（反馈环 / 升级预算耗尽后再给一轮），只接受已派发过的非 fanout 单轨。
   - 两者都没有（规划拒绝执行、fanout goto 多轨、合并冲突无路由等）= 无可续目标，拒绝续命并提示按原因修任务或图后重新发起。
3. 语义边界：
   - 只对进入时已 `failed` 的 run 生效；`delivered` / `aborted` 保持幂等零事件；非终态 run 带 `--retry` 等价普通 resume。
   - 每次调用只追加一次尝试（或一轮明确的修复回环），不自动循环；人工续命次数不限。续命沿用当前图修订：自动重试与路由预算仍按图声明跨修订累计执行，兼容当前定义且无失效上游的已完成节点不重跑，制品与历史保留，run ID 不变。配合 `resume --graph` 时，续命与图修订在同一安全边界提交，见 [ADR-037](#adr-037)。
   - 人工续命的首个尝试不继承自动重试退避（人已经等过，点击即派发）；该尝试失败后，图内仍有的自动重试额度照常生效。
   - 续命路径上的孤儿与未收集 attempt 收敛不止步于首个失败（否则重开后遗留 running 相位会落入死锁判定），终态由随后的 `run_reopened` 清除。
4. 读面：`reconcile` 的 RunView 增 `reopenable`（failed 且有可续目标），Web 只渲染不自行判定；`report` 与 `status` 在失败终态后给继续执行命令。Web 失败页主按钮为「继续执行」，「重新发起…」降为备选。
5. 事件闭集扩为 19 类；eval reader 同步识别 `run_reopened`（清终态、以续命后的新终态为准）。

**理由**　stop、Ctrl+C、崩溃恢复与人工门禁都已经做到保留完成成果，唯独自动重试耗尽这一条断成了「只能重发」。补上同一 run 内的人工续跑，复用既有 resume 收敛面与图语义，不新增节点类型、路由或持久状态；目标选择收口单一纯函数，避免 Web 与 CLI 各猜一套。

**状态**　现行。第二期「调整后继续」按 [ADR-037](#adr-037) 落地为显式提交新图修订，节点级参数仍作为 run 既定事实不原地覆盖。

<a id="adr-037"></a>
### ADR-037 · run 图修订：派发期冻结与显式版本切换（2026-12-23）

**决策**
1. **冻结粒度是单次派发及其在途集合。** 当前图修订在派发开始到全部在途实例收尾之间不回变。运行中的节点永远只按一个定义执行。历史实例、分支、制品、事件与已接受过的图版本永久不回变。run 可以在没有在途实例的安全边界接受新的图修订，既有 run、基线、任务与已完成结果继续存在。
2. **唯一修订入口是 `resume --graph <name|path>`。** 活跃 supervisor 持有写锁期间不能改图。`interrupted` 可直接提交修订。进入时已 `failed` 的 run 必须同时传 `--retry`，缺 `--retry` 时明确拒绝而不静默忽略图参数。`delivered` 与 `aborted` 拒绝修订。`confirm` 不接受 `--graph`，避免绕过唯一写入口。
3. **修订前先验证并收敛旧修订。** 候选图走与初始图相同的解析和静态验证。非法图不产生事件、不改变图版本。孤儿与未收集 attempt 先用旧图按 crash 收敛并移除 worktree，确认无在途实例后才能切换。候选图与当前图执行语义相同则不落修订事件，保持幂等。
4. **新增 control 事件 `graph_revised`。** 形态为 `{ type, rev, parent, graph, path, by: 'user', source, node_hashes, prev_node_hashes, reopen? }`。`graph_adopted` 继续只表示初始执行图 r1，`state.adopted` 继续保留 composer 原始决策锚点，不在修订后覆盖。修订号与实例所属修订由 fold 依事件发生时序推导，`node_ready` 与 `run_reopened` 的字段形态不变，不新增持久状态。事件闭集扩为 20 类，仍属于运行时原有 control 事实。
5. **执行语义哈希决定复用。** 节点哈希覆盖节点名、解析后的 preset id/version、NodeSpec、数据入边及 when、fanout、retry、与该节点相关的 failure routes 与 interrupts，并纳入直接数据上游的节点哈希，使上游语义变化沿依赖传播。图名、版本号和 `description` 等纯展示元数据不进入哈希。当前修订中哈希未变且已有有效成功实例的节点复用既有制品与分支，不重新派发。新加入、定义变化或受变化上游影响的节点重跑。已移除节点不阻塞终态、不派发，历史与制品保留。
6. **历史隔离，预算累计。** 旧修订的 ready/running 实例不得进入当前修订派发。旧定义产生的 verdict、升级放弃、conflict、门禁与路由重臂事实不污染当前修订。自动重试次数与路由反馈预算跨修订累计，改图不能重置已消耗额度。新 attempt 与 fanout 实例名避开该 run 全部历史实例名。
7. **失败重开跨修订保持原子性语义。** 对 failed run 提交修订并 `--retry` 时，`graph_revised` 可带 `reopen: true` 清除旧终态。随后按新图当前定义计算续命目标并落 `run_reopened`。若旧失败节点已被移除，清除终态后新图可独立收敛。若崩溃落在 `graph_revised` 与 `run_reopened` 之间，再次 resume 必须确定性补齐缺少的 `run_reopened`，且不得重复追加。
8. **图版本存于 git。** run 级 `refs/run/<id>/graphs` 以追加提交保存 `r<rev>/graph.yml`。同路径同内容幂等，已接受版本的不同内容拒绝覆盖。首次修订至少归档旧图 r1 与新图。不含 composer 的显式起始图在 `run_started` 时归档 r1；含 composer 的起始图属于规划段，composer 在 `graph_adopted` 时归档采纳图为执行图 r1。若崩溃发生在新图存档与 `graph_revised` 之间，该存档尚未被接受，下次修订可回收该孤儿版本；已接受版本不回退。旧日志若显式路径图从未存档，读面诚实降级，不伪造历史原文。`gcRefs` 对 delivered run 长期保留 mainline、artifacts 与 graphs。
9. **读面呈现修订历史。** `reconcile`、report、Web detail 与 eval reader 识别 `graph_revised`。报告和 run 页显示当前图与 `r<rev>`，保留原 composer 采纳记录，节点时间线标注实例修订。Web `GET /graph?rev=N` 回读历史版本，缺省读当前修订。`graphs save` 默认沉淀当前修订，可回读最新存档时优先用它。

**理由**　冻结要保护的是确定性重放、回归因审计、派发一致性、结果复用和预算公平，不是要求一张图陪 run 走到永久。把冻结放宽到整次派发期，既保住在途实例看到稳定定义，也允许用户修掉失败节点、调整后续流程、替换失效分支或删去不必要节点。复用以有效输入语义而非节点名字为依据，避免整图重跑浪费已完成工作；旧事实按定义隔离，避免已失效的 verdict 或路由继续影响新图；预算全局累计，避免通过改图刷额度。

**状态**　现行。运行时的六项资产、图是数据、状态由 fold 推导、attempt 间零共享状态与登记信任边界均不变。

## 四、节点、预算、模型与平台

<a id="adr-009"></a>
### ADR-009 · interrupt 人工门禁、回收细则与预算执行（2026-09-03，v4；修订 2026-11-11、2026-12-20）

**决策**
1. interrupt 词汇封闭：`on` 取值 `manual-confirm`（人工门禁）与 `env-changed`（词汇预留，解析合法、运行时永假）。未知值 parse 层拒绝。
2. 触发时点 = 消费者派发时：输入边满足、`when` 先行，fan-in 试合并与 worktree 物化之前。被拦的消费者不 spawn、不消耗 attempt、不触发试合并。
3. 暂停语义：已 spawn 实例自然跑完并登记；被挡下游不再派发；无在跑且无就绪可派发时派发循环退出，run 处 interrupted（非终态）。`interrupt_fired` 记 edge 与 on 原文，awaiting 由 fold 推导。一次性门禁：已落 `interrupt_fired` 的边 run 内视为已确认，重臂后不重复拦。
4. 放行与放弃：`confirm` 放行续跑；`confirm --abort` 显式放弃，下游 cancelled，run_terminal 为 `aborted`（主动放弃不是失败，mainline 停在已集成位置）；`resume` 对 interrupted 态与 confirm 等价。
5. 静态规则：interrupts 只能挂数据边 leg；同边重复声明拒绝；与出环边 `when` 可共存（when 先、gate 后）。
6. 回收细则：成功 run 长期保留 `run/<id>/mainline` 与 `run/<id>/artifacts`，实例分支 gc 时清；失败与 aborted run 全量保留最近 5 个，更早整 run 清；镜像 label `org.dsh-orchestra.run=<runId>`，gc 清该 label 且 run 已终态或查不到事件日志的镜像；共享缓存默认限额 10 GiB、超限 LRU、可配置；gc 动作输出明细，支持 `--dry-run` 预览。
7. 预算档位（修订 2026-11-11 已并入；**已被 [ADR-035](#adr-035) 替代**，下表只作历史记录，preset 不再据此执法）：

   | preset | 墙钟 | max_tokens |
   |---|---|---|
   | implementer、coder、tester、verifier | 3600s | 60M |
   | req、arch | 3600s（2026-12-20 起，原 900s；见决策 10） | 5M（2026-12-21 起，原 600k；ADR-017 修订一） |
   | conflict-resolver、deployer、composer | 1800s | 8M（2026-12-21 起，原 1M；ADR-017 修订一） |
   | generalist | 1800s | 10M（2026-12-21 起，原 1.2M；ADR-017 修订一） |
   | ux 系 | 原值 | 原值 |

   run 级预算只汇总展示、不执法（执法在节点级已完备，run 级硬限是新机制）。同 kind 连续失败的重试退避 30s 起指数递增封顶 5min，contract 失败不退避。
8. deploy preset 最小形态：consumes [patch, test-report]，produces [deploy-record]；构建打包在节点内环完成；构建镜像时打 run label（经 `ORCH_RUN` 注入）；`environment` 检查扩展 daemon 存活探测（真实模式 fail-fast，FAKE 不消费）。
9. when 求值，适用于所有带 when 的边（实现不限 fan-in 出环边）：可求值性 = from 成员中至少一个是 verdict 路由触发端，否则加载拒绝；求值 = 有 verdict 事实的成员全体满足，无 verdict 的成员不参与。
10. 墙钟两段（修订 2026-12-20）：节点墙钟 H = run 覆盖 `--node-time` ?? preset `wall_clock_s`（ADR-035 起 preset 来源改为异常兜底，软目标只对显式 `--node-time` 存在，兜底时限不定时收尾），到点语义不变（终止，平台方言见 ADR-020）；新增软目标 S = H − 余量，余量 = min(max(900, 0.25·H), 0.5·H)（H=3600 → S=2700；1800 → 900；900 → 450）。到 S 时增强节点经协议下行 `inject` 收到一次收尾指令（文案含剩余秒数），不置 timedOut、不改退出归因，落 `node_injected { level:'soft', scope:'wall-clock', used:S, max:H, delivered }`；与 token 软线共用一次注入标志——任一已注入即跳过，不重复注入、不重复落事件；已 cancel 的实例跳过；黑盒无下行端点，投递失败如实记 delivered=false。到 H 的终止序列两平台零改动。显式 `--node-time` 就是 H，不另行延期：覆盖是用户的决定。超时不默认重试：重试与否只看图的 `retry.on`（design §10.5），内置图不含 timeout。实现落点 `src/budget-policy.ts`（`softTargetOf`，ADR-035 起）、`process.ts`（软目标定时器）、`loop.ts`（注入决策与事件）。

**理由**　interrupt 是六项运行时资产最后落地的一项，语义全在"查表 + 事件"模式上。回收细则把"动 ref"从禁区变为分层、可预览的策略。预算档位把机制配上实测值，并显式拒绝 run 级执法。修订放宽交付主链档位，起因是真跑中任务未竟撞墙钟判超时：预算是上限不是目标，调大不增正常消耗，只减少对"慢而未竟"任务的误杀。

**2026-12-20 修订理由**　Codex 运行时的首个自动模式 run：composer 1220 s / 61.5 万当量 token 采纳 `arch-latency-loop@1`，requirement 节点 903 s 撞 900 s 墙钟被杀，被杀时 token 17.1 万（上限的 28.5%）——两个上限的时间当量互不相容（按实测 189 token/s，600k ≈ 3170 s，墙钟却 900 s），而 dsh 下 req-analyst 成功耗时 p90 仅 181 s：档位是按 dsh 校准的。墙钟到点即杀丢掉的是已付出的全部沉没成本；软目标把「快完成」的节点留在收尾段而不是杀掉。否决的替代：超时默认重试（整次重跑、代价翻倍，同样撞墙）；按读数静默判死（成功实例读数间隔最长 624 s，无读数不等于卡死）；无限续期或取消硬上限（失控循环失去护栏）；采纳残留文件（违反契约）。token 档位不动：Codex 下 req-analyst 的时间当量已与 3600 s 同阶；高燃耗模型在 460–500 s 内烧完 600k 的 4 个 dsh 样本属 token 侧软线余量问题，待数据另议。

**状态**　部分被 [ADR-035](#adr-035) 替代：决策 7 的角色档位已退役，决策 10 的软目标只对显式 `--node-time` 生效；interrupt、回收与退避细则仍现行。

<a id="adr-016"></a>
### ADR-016 · run 发起时的节点级覆盖：模型、思考深度、token 上限与时限（2026-09-08，M26；修订一至四 2026-09-08/09；修订五 2026-11-06）

**决策**
1. 覆盖键 = 节点名，仅显式选图可用：`--node-model <节点>=<provider>/<型号>`、`--node-effort <节点>=<off|high|max>`、`--node-budget <节点>=<tokens>`、`--node-time <节点>=<秒>`。缺省两段式（composer 现场构图）发起时节点未定，传了即拒绝。fanout 节点的覆盖对全部实例轨生效。覆盖是 run 参数，不进图 DSL、不进 preset 契约。
2. 维度收敛为模型直选 + 思考深度（修订一）：不设档位别名。`--node-budget` 设定节点 token 上限，`--node-time` 设定节点墙钟（修订三）；ADR-035 起 preset 的对应字段不执法，这两项是唯一的显式预算约束，未指定的走异常兜底。max_attempts 不覆盖，重试权威在图 retry 声明。执法机制不变（BudgetGuard 80% 软着陆、100% cancel、墙钟软目标收尾 → 到点 SIGTERM→宽限→SIGKILL，软目标见 ADR-009 决策 10），判断仍在 supervisor。
3. 模型目录（修订二）：可选模型清单不硬编，运行时从 dsh 环境聚合，与 dsh web 同源。node-spec `model:` 字段语义为节点默认型号（具体 id），run 覆盖替换之，无能力约束语义。
4. image 能力发起期硬拦截（修订四）：能力 = 声明，不从型号本质推断，orchestra 不自维护能力事实，只读 dsh 的 `inputModalities` 声明（pi-ai 的 `input` 同义，缺省 `["text"]`）。node-spec 可选 `model_requires: [vision]`。有效型号 = run 覆盖 ?? node-spec `model` ?? 全局缺省档。有效型号目录命中且声明无 image 则拒绝启动；目录外或无声明则放行并提示。CLI run 在图加载后拦截，web 侧同一纯函数预检；resume 与 confirm 续跑不改判。dsh 请求期拒图为既有兜底。
5. 事实源与换档机制迁移（修订五，见 ADR-025）：dsh ≥0.2 废弃 settings.yaml。读侧主事实源 = orchestra-node profile 的 `cordis.patch.yml`；写侧 = `agent-default-model` 单 entry patch。实例 settings 文档全量透传机制废弃。
6. 溯源走事件：`run_started` 记 `node_models`、`node_efforts`、`node_budgets`、`node_times`；resume 与 confirm 从日志回放，事件优先于 CLI 重传。不新增持久状态字段。
7. web 发起面 = dsh 新建会话 hero 蓝本：前置条件 chip + 输入卡主角（任务文本）+ 底部控件行；选图后内嵌图可视化，节点可点开配置卡（模型、思考深度、token 上限、时限），空 = 模型与深度跟随 preset，预算走异常兜底（ADR-035），只发送显式覆盖。

**理由**　发起时刻是用户最知道任务难度的决策点，模型、token 与墙钟没有单独豁免的理由。封闭目录才能在发起时 fail-fast。能力事实全部来自 dsh 声明字段，零自制清单。型号选择自由、风险自担，只对 image 做硬拦截，因为静默产出假验收的代价最高。

**状态**　现行。档位制（原决策 1）、"墙钟不覆盖"（原决策 3）、修订一的"能力降级保护不做"（image 部分）分别被修订一、修订三、修订四撤销；修订二的事实源与透传机制被修订五替代。

<a id="adr-017"></a>
### ADR-017 · 预算计量口径：四桶全价（2026-09-08，M26 同期；修订一 2026-12-21）

**决策**
1. 计量口径 = 未命中输入 + 输出 + 缓存写 + 缓存读，四桶原样相加。缓存读是真实消耗的 token，不设折算系数；纯缓存读的失控循环仍由预算护栏接住。
2. 显示同口径：status、report、web 的总量取同一四桶和；四桶分项即原始读数，分项之和等于总量。
3. 档位重校准（修订一；已被 [ADR-035](#adr-035) 替代，数值只作历史记录）：折算期校准的档位按实测原始/折算比 ≈8 上调——req/arch 600k→5M，composer/conflict-resolver/deployer 1M→8M，generalist 1.2M→10M。implementer/coder/tester/verifier/ux 系的 60M 档位不动：它本就是远高于实测峰值的宽松上限（原始口径最大 15.3M），真约束是墙钟（ADR-009 决策 7）。
4. 协议与插件零改动：插件仍上报四桶原始读数，口径收敛在 supervisor。

**理由**　原折算（缓存读 ×0.1）让总量与分项不可加，用户看到的「用了多少 token」与四桶读数对不上；缓存读是真实消耗的 token，不是可以打系数的折扣量。恢复全价后，长上下文会话的名义用量会增大约一个数量级（本机 138 个有读数实例实测原始/折算比 5.8–8.8），故同步重校准档位，避免恢复全价后长上下文会话被提前 cancel。

**状态**　部分被 [ADR-035](#adr-035) 替代（修订一替代原决策 1–3）：决策 3 的角色额度已退役，未显式指定时走 1 亿兜底；决策 1、2、4 的计量口径继续适用于显式 `--node-budget` 与兜底执法。独立评估的日限与成本读数同此口径，见 ADR-028 决策 9。

<a id="adr-035"></a>
### ADR-035 · 取消按角色设置的常规节点预算（2026-12-22）

**决策**　默认允许节点按任务需要持续执行。用户可以显式约束单次尝试的时间和用量。系统仅为异常消耗和进程长期不退出保留宽松兜底。各模式的执行规则见[设计 §13.1](./design.md#node-budget-policy)。

**理由**　同一角色的工作可能耗时几分钟或数小时。定时催促收尾会提前打断调查和验证，到点终止还会丢掉本次尝试尚未登记的工作。[ADR-034](#adr-034) 能保留已完成节点并给符合条件的失败节点追加尝试，无法原地恢复被终止的进程。黑盒没有实时用量读数，仍需有限的时间兜底。长时间没有用量更新也可能是正常工具执行，不据此判定卡死。

**边界**　沿用 supervisor 的预算执行路径和现有失败分类。图不新增总时限或总量硬限，插件不判断进度，不引入自动续期或超限自动重跑。保留 [ADR-016](#adr-016) 的显式覆盖与回放、[ADR-017](#adr-017) 的计量口径和 [ADR-028](#adr-028) 的独立评估日限。

**修订一（2026-12-22）**　用户裁定兜底值与兼容规则。墙钟兜底 24 小时（86,400 秒，到点终止、不定时收尾）；token 兜底 1 亿（四桶原始口径，8,000 万注入一次收尾指令，触顶取消）。依据：60 个真实 run、116 个交付实例中墙钟最长 3,565 秒（被旧 3,600 秒硬限截断），7 个超时失败停在 900 / 1800 / 3600 秒整；token 峰值 1,530 万，实测燃耗 4–8k token/s。兼容：preset 的 `budget.wall_clock_s` / `max_tokens` 一律不再执法——旧内置副本与自定义 preset 的这两个字段只解析不执法，内置 preset 文件删除这两个字段；存量 run 续跑时无显式覆盖的节点按新策略执行，有显式覆盖的从 `run_started` 回放。

**状态**　现行（修订一已实现）。替代 [ADR-009](#adr-009) 决策 7 的角色档位、决策 10 对默认墙钟的定时收尾，以及 [ADR-017](#adr-017) 决策 3 的角色额度。实现落点与回归见[实现 §6.10](./implementation.md)。

<a id="adr-020"></a>
### ADR-020 · Windows 执法方言与 named pipe 下行（2026-09-12，刀 C；勘误 2026-12-18）

**决策**
1. `process.platform` 分支的合法居所 = 三个词汇表收口点：`src/scheduler/process.ts`（进程执法）、`src/pathenv.ts`（spawn 与 PATH）、`src/ipc.ts`（ctrl 端点地址）。调用方零平台感知。不建平台抽象包、不加 native 依赖、不建多平台 CI 矩阵。
2. Windows 降级矩阵：
   - 组杀 = `taskkill /PID <pid> /T /F`（best-effort）；
   - 墙钟超时 = 增强模式节点先经协议下行 inject 收尾指令 → 宽限 → taskkill；黑盒节点直接强杀；terminate 与 stop = 立即强杀。到点之前的软目标收尾两平台同形（ADR-009 决策 10），本条只管到点方言；
   - probeGroup = 组长进程 probePid 三态映射，"证不出死不标 orphan"；
   - stop = taskkill 树强杀 supervisor；退出码 130/143 与 stop_requested 在 Windows 缺席，恢复由 resume 承接；
   - 勘误（2026-12-18，ADR-031）：撤回 Git 信道"不敏感"的判断。进程执法与节点命令沙箱分开评估。dsh 0.2.2-rc.1 默认 Windows ACL 在 workspace-write 下拒绝额外写根，即使 headless 接受 `--add-dir`。
3. ctrl 下行 named pipe 化（win32）：`\\.\pipe\dsh-orchestra-ctrl-<run>-<inst>`，与 unix domain socket 是同一抽象的两平台实现。协议词汇零改动。unix socket 路径护栏 POSIX-only。
4. 消 /proc（修订 ADR-019 决策 2）：supervisor 起始时刻入锁（`startMs`）；判定阶梯简化为"无锁→dead；pid 亡→dead；其余→alive"。pid 复用窗口全平台接受，误判方向是假 running，由写侧锁保守拒绝兜底。
5. 外部 API 签名全不变：`terminate()`、`ensureGroupDead`、probeGroup 三态。

**理由**　保证链零 OS 泄漏，OS 只是执行基座，适配 = 基座替换 + 执法面方言化。降级矩阵是复杂度封顶：每项能力可拒绝、可降级、有事件。平台分支在仓库长大后才出现，是不为不存在的基座预付抽象。

**状态**　现行。决策 2 中 Git 信道的权限判断被 ADR-031 修订一替代；Windows 真实图节点的权限策略以 ADR-031 为准。

<a id="adr-023"></a>
### ADR-023 · preset 安装清单与 spawn 漂移警告（2026-11-04，M29；增补 2026-11-12）

**决策**
1. `presets install` 落安装清单：`<home>/presets/<id>/.manifest.json` 记安装来源包版本与逐文件 sha256（node.patch.yml、node-spec.yml、preset.yml 及随 preset 安装的节点技能目录文件）。清单文件自身不计入条目。
2. spawn 派发点对比清单：对本次 run 图中将用的 preset 逐一对账，文件缺失或哈希不符即漂移；清单外新增文件不算。漂移 = 一句警告（终端 stderr 与 web 发起反馈条），不阻塞，零新事件。
3. 范围只取节点级：清单与警告只覆盖经 `presets install --presets <src>` 装进用户目录的定制副本（[ADR-036](#adr-036) 后官方 preset 随包、不走清单）。用户级技能根（`~/.dsh/skills`）与项目级（`<repo>/.dsh/skills`）不进清单不校验，那是 dsh 与项目的领地，用户编辑自己的文件是合法定制。
4. 升级语义不变：重装重写清单、覆盖用户编辑。零事件 schema 变更，警告不落日志。
5. 项目级 skill 沉淀边界（增补）：沉淀物只限环境与项目事实（工具链装配、依赖补装、缓存指向）；验证判断与配方（怎么验、桩怎么搭）不进项目级 skill，也不进任何 preset 文本，tester 与生产者去相关是环判别力的来源。落地为 tester 完成标准两条纪律（存在 `.dsh/skills/verify-*.md` 时环境装配事实以其为准；新事实写入 test-report 的可选 notes 供人审固化）。纯 preset 数据，零机制。

**理由**　版本标签是自述不是内容身份，用户改了副本后事件日志仍声称原版本。把暗坑变成"漂移有报警"的明坑，成本与 init 脏状态警告齐平。指纹入 spawned 事件的方案曾考虑，因事件行增长与上界快照语义偏重而否决，保留为升级路径。

**状态**　决策 1（清单落点）与决策 4（升级语义）被 [ADR-036](#adr-036) 替代：官方 preset 随包直接读取、不再复制进用户目录，清单只落在 `--presets` 装入用户目录的定制副本上；重装不再覆盖用户编辑，而是把定制副本移入 `.retired` 可找回。决策 2、3、5 现行。

<a id="adr-025"></a>
### ADR-025 · dsh ≥0.2 配置面迁移：profile patch 为事实源、版本窗口拒载（2026-11-06，M34；修订同日）

**决策**
1. dsh 版本窗口 = ≥0.2.x，旧版显式拒载：版本探测读包根 `package.json` 的 `version`。拒载点 = run 与 spawn 前置检查 + doctor，报错明示升级或降级路径。不留 0.1.x 双轨。
2. 读侧主事实源 = profile patch：`<DSH_HOME>/profiles/orchestra-node/cordis.patch.yml` 的 llm-pi-ai `config.providers` 与 llm-deepseek 系 entry 的 `models` 覆盖。pi-ai 内置数据目录降级为 inputModalities 的补充源。settings 迁移发生在首次 boot 的 active profile，多 profile 分裂时聚合以 orchestra-node patch 为主并做跨 profile 矛盾检测，不代迁。
3. 写侧换档 = `agent-default-model` 单 entry patch（`config: {provider, model, reasoningEffort?}`），在 spawn 期生成。"实例 settings 文档全量透传 + settings entry path"机制废弃，换档从"集成"变"组合"。
4. 矛盾红灯：诚实降级为 deepseek 缺省目录只保留给无任何第三方配置痕迹的机器。检测到迁移痕迹（`settings.yaml.imported`）或任一 profile patch 有 llm-pi-ai entry 而聚合目录缺该组，则显式拒绝或警告。
5. doctor 只读命令 + run 前轻检：doctor 查版本窗口、事实源健康度、凭据原位、spawn patch 生效（patch 前后 `--dump-config` 对比）。run 前做零成本文件矛盾检查并拒跑。
6. CI canary + 版本窗口声明：定时对 npm 最新 dsh 跑零 token 冒烟（干净 `DSH_HOME` + 合成配置 + boot 至凭据报错退出 + 目录与 patch 断言）。版本窗口声明入 usage 与 README。
7. 配置同步（修订，web → orchestra-node）：llm-pi-ai 的用户事实源是其他 profile patch（web 为主阵地），orchestra 维护 orchestra-node patch 内的镜像。触发面 = `presets install` 自动同步 + `doctor --fix` 手动补刀；run 前置检查保持纯读。`providers` 按字典合并，源 profile 覆盖同名，orchestra-node 特有 provider 保留，不跟删；`agent-default-model` 只补缺不覆盖；无源时不动。同步后 orchestra-node patch 仍是唯一真相源。
8. 凭据面补记：dsh 0.2 的 headless 组合默认禁用 `dsh-credentials-local`。spawn 环境装配 patch 恒注入三件：agent-default-model、credentials 插件启用行、llm-pi-ai providers 段（黑盒路由必需）。doctor `--verify` 双断言（换档 + 凭据启用）。

**理由**　三次同根因（win32 shim、pi-ai 路径、settings 机制）触发结构收口：把 dsh 事实源全部迁到文档化公开契约档，不再依赖 npm 包内部布局与已废弃机制。dsh 尚在 0.x rc 无 semver 承诺，显式窗口 + canary 把跟随成本从用户侧事故变为维护侧信号。"检测到配置在别处就指路让用户手搬 YAML"是工程师方案，产品标准是真实用户零手工配置可用。

**状态**　现行。替代 ADR-016 修订二的事实源与透传机制。

<a id="adr-031"></a>
### ADR-031 · Git 信道的沙箱能力前提与执行受阻证据（2026-12-18，含修订一）

<a id="win-permissions"></a>

**修订一　Windows 真实图节点的临时权限策略**（2026-12-18，用户裁定）

Windows 上所有真实图节点统一使用 `danger-full-access`。此项替代原第 3 项在 Windows 的权限限制及第 6 项的旧版预检提示。第 4 项不启用拦截，第 7 项的长期布局方案仍待裁定。其他平台及第 5 项的历史失败归因不变。

- 每次调度真实图节点时，仅向节点子进程环境传入 `DSH_PERMISSION_MODE=danger-full-access`，省去 `--add-dir`。适用于显式图、自动规划和采纳后的图、重试与续跑的新进程，覆盖纯文件、Git 和混合输出，以及黑盒与增强两种 profile。独立图工坊会话和 FAKE 不在此范围。不得改写宿主环境、全局 profile 或用户设置。
- dsh 0.2.0-rc.1 的 headless 不识别 `--permission-mode`，其基础配置与 0.3.0-rc.4 均读取该环境变量。它覆盖继承的同名值，设置当前节点的部署默认权限，子进程可能继续继承。自定义 profile 或权限预设可能改变实际权限。
- 按内置预设，节点及其命令能以当前账户权限修改工作区外的文件，可能影响源仓、其他任务、凭据与共享 Git 配置。只运行可信任务、仓库、图和模板。CLI 和 Web 在运行前告知风险，doctor 说明请求的权限，不宣称已验证交付能力。保持原有契约、失败分类、进程控制和存储布局。
- 依据：Windows 离线对照实验（实测底账由 Git 历史保存）。dsh 0.3.0-rc.4 的 Windows ACL 仅向文件工具开放额外目录；在临时 linked worktree 用该版本 PowerShell 执行器运行相同的暂存和提交命令，`workspace-write` 创建外部 `index.lock` 失败（128），全权限下退出 0。此证据仅覆盖执行器，不含真实模型。
- 退出条件：待默认沙箱能在实际布局下完成提交，或单根设计获批且通过验证，再复议撤销全权限。

**原决策**（第 3、6 项由修订一部分替代）

1. 以实际 Node Spec 的任一 `outputs.*.channel: git` 为准，混合输出同样需要提交能力。纯文件节点无此要求。
2. 区分版本窗口、参数支持、默认后端能力、当次实际执行事实。支持与不支持均须有依据。无法核实入口、策略或执行器时，实际能力为未知。自定义 runner 可绕开默认后端选择。
3. 维持现行工作目录与 Git 元数据目录授权，不注入全权限，不自动提权，不上移 cwd，不代交，不用链接拼接授权。Windows 上由修订一替代，其他平台不变。
4. 不启用：已知不兼容时拒绝显式 Git 图，并在自动规划采纳后、派发前以既有 run_terminal 结束任务。此拦截不启用。
5. 读面修订 ADR-029 决策 3：只在任务失败、唯一最终 contract 实例、该实例分支差异检查失败、同一完整会话有准确关联的结构化命令策略拒绝且无恢复或相反证据时，并列说明命令受阻与未检出交付。具体到 Windows ACL 额外目录还须工具结果中的对应诊断。只有码则仅称策略不支持；普通工具错误、自由文本、其他尝试和歧义档案不上浮。会话末行认证判断独立。审批不可用不代表用户拒绝。无明确修复动作时只解释，不提醒操作。
6. 细化 ADR-025 与 ADR-030：doctor 区分通用条件和 Git 能力。仅对核实过的发行组合说明默认后端限制，Web 对有 Git 输出或后续图未定的真实任务给非阻断说明（Windows 的预检提示已由修订一替代）。无公开可靠的能力探针时不假设默认配置正在生效。不读密钥、不调模型、不改配置。历史报错不能用于当前预检。
7. 待裁定，未实施：是否采用 Linux/WSL2 过渡并等待上游原生支持多写根；若需立即恢复 Windows 原生交付，是否授权单独设计、验证单根 Git 布局。

**理由**　工作目录与 bare 仓的实例索引、对象库、共享引用物理分离，默认沙箱在命令启动前拒绝写额外根；Git 节点会话能正常结束，交付检查另行判定。修订一选择临时全权限是为了让 Windows 原生交付可用；它扩大了节点权限，所以用告知、信任前提与退出条件把风险摆在明处。

**状态**　修订一现行。第 7 项（单根 Git 布局、Linux/WSL2 过渡）待裁定。

<a id="adr-032"></a>
### ADR-032 · 节点运行时适配器：从 dsh 单底座到多运行时（2026-12-19）

**决策**（第 4、7 项的会话 ephemeral 部分，由修订四替代）

1. 节点形态不变。preset（node-spec.yml + node.patch.yml）仍是唯一节点形态；变的是承载节点会话的运行时（harness）：`dsh` 或 `codex`。运行时是 run 级执行基座，不是节点类型，不新增图机制、事件类型或制品信道。
2. 运行时适配器是薄缝（`src/nodespec/runtime.ts`），只做三件事：探测（安装/版本/增强可用）、模型目录与思考深度词表（读侧与执行同源）、把 job 文本与模型/深度/沙箱映射为 `NodeExecutable`。调度、预算执法、事件折叠、契约登记、制品搬运全部复用，零分叉。
3. Codex 增强层用桥接进程实现（`@dsh-orchestra/codex-node-runner`，随主包分发）：以 `codex app-server --stdio` 为宿主，实现与 dsh 插件同形的节点代理协议（hello/usage/turn/tool 上行，inject/cancel 下行）。桥接是增强件不是正确性前提：缺席、握手失败或 `--no-plugin` 即 `codex exec` 黑盒（墙钟 + 退出码）。
4. Codex 黑盒命令固定为 `codex exec -C <worktree> [--add-dir <repoDir>] -s <policy> [-m <model>] [-c model_reasoning_effort=<effort>] [-c developer_instructions=<persona>] --skip-git-repo-check <jobText>`，job 文本仍是单个 argv 元素。Windows 与 [ADR-031 修订一](#win-permissions)同理用 `danger-full-access`（当前执行器下多写根不可用）；POSIX 用 `workspace-write` 加 `--add-dir`，并开 `sandbox_workspace_write.network_access`（网络可用）。不带 `--ephemeral`：会话由 Codex 落盘（决策 7、修订四）。
5. 模型目录：dsh 沿用 profile patch 聚合；Codex 经 `codex app-server` 的 `model/list` 聚合（握手零模型调用），provider 固定 `codex`，复合 id `codex/<model>`，默认档取 `isDefault`。目录不可读 = 诚实空目录（`--node-model` 值域为空并在 `models` 如实呈现），不造假数据。
6. preset 的 `environment.requires` 只声明节点进程真正依赖的可执行（如 docker），不再声明 harness；harness 在场性由运行时探针在发车处检查。内置 preset 去掉 `requires: [dsh]`。
7. 会话落盘与读面：Codex 节点会话由 Codex 自己持久化——增强路径 `thread/start` 不传 `ephemeral`，黑盒 `codex exec` 不带 `--ephemeral`（原「以 ephemeral 发起、不落 rollout」的形态由修订四替代）；rollout 自首轮 turn 起增量写进 Codex 会话目录（`$CODEX_HOME/sessions`，缺省 `~/.codex/sessions`），首轮即失败的尝试同样留档，`turn_context` 记宿主实际采用的型号与 provider。查看走 Codex 侧：`codex resume` 或 Codex 桌面端，按实例 worktree（`<项目>/worktrees/<run>-<inst>`）或任务原文定位；Lura GC 不触碰 Codex 会话目录，保留随 Codex 自身策略。Codex 会话档仍不进 dsh 会话读路径，Web 节点详情标注「Lura 不解析 Codex 会话档」并指路 Codex 侧；run 事件与协议行仍是 Lura 的主读面。图工坊（studio）仍只跑 dsh。
8. `run_started.runtime` 是加法字段；resume/confirm 回放该值，不切换运行时（与节点覆盖同律）。
9. 修订一（2026-12-20，真机验证后）：桥接在失败终态把宿主错误文本（401 / 限额 / 模型拒绝）随协议 turn 行落盘并透出到 `exited.detail.message` 与归因文案——宿主错误文本只存在于通知流，不随行落盘就再也看不到（修订四后会话档虽由 Codex 落盘，run 事件仍是不依赖会话档的主读面）；下行投递事实只认 `{"ok":true}` 回复（`{ok:false}` 不再被记成已投递）。二者均为加法，词表与事件类型不变（[节点协议 §3/§4](./node-protocol.md)）。
10. 修订二（2026-12-20，扩大验证后）：① CLI `status` 的列表行与头行、Web run 列表带 runtime（旧日志缺 `run_started.runtime` 的按 dsh 呈现，不补写事件）；② 子命令位的 `-h`/`--help` 只打印该命令帮助并以 0 退出，不执行命令本身（含会落盘的 `presets install`）；③ 桥接的 turn.reason 归类收窄——只有输出上限与上下文窗口类的宿主文本记 `max-tokens`，鉴权、限额、配额类记 `error`（词表不变，归因更准）。
11. 修订三（2026-12-22，真机事故后——发起期展示的全局缺省型号与节点实际执行的型号分叉）：① Codex 覆盖链末端由 Lura 解析并显式钉住。节点 spawn 时既无 run 覆盖、node-spec 也无 `model` 的节点，适配器取 `model/list` 的 `isDefault`（与发起期能力校验、`models` 标注同一事实源）显式传入桥接 `thread/start.model` 与黑盒 `-m`，不再把缺省解析委托给宿主进程去读自身配置——`~/.codex/config.toml` 可被 CC Switch 一类外部工具随时改写，委托即「Lura 展示并校验的型号」与「宿主自解析后执行的型号」在漂移中分叉，且无事件可溯源。目录不可读（无 `isDefault`）= 诚实省略，交宿主自身配置，发起处以一句警告说明。② 适配器完整拥有 `ORCH_CODEX_*` 配置键：增强路径 env 对未设项显式给空串（runner 视为缺席），型号、深度、写根、人格不从父进程环境继承——与 R5 不冲突，这些键是适配器私有配置面而非编排变量；继承面若带 `ORCH_CODEX_MODEL` / `ORCH_CODEX_REPO_DIR`，节点会跑在 Lura 未解析、未展示、未校验的型号或写根上。零新事件、零新字段、零新机制。
12. 修订四（2026-12-22，用户裁定）：Codex 节点会话落盘，替代决策 4 与决策 7 的 ephemeral 部分。增强路径 `thread/start` 不再传 `ephemeral: true`；黑盒回退与黑盒形态的 `codex exec` 不再带 `--ephemeral`。理由：节点对话本身不在协议行里（协议只有 hello/usage/turn/tool 四类事实），ephemeral 让「节点对宿主说了什么、宿主怎么答」在 run 结束后无处可查，`codex resume` / Codex 桌面端也看不到；落盘后由 Codex 自身会话机制承担回放，Lura 不另造读面。代价：每次尝试进入用户的 Codex 会话历史，随 Codex 保留策略管理，Lura GC 不触碰；worktree 被回收后档仍在。零新事件、零新字段、零新机制——协议行与 run 事件不变，Lura 读面仍不解析 Codex 会话档（reason 码 `unsupported-runtime` 保留，文案改为指路 Codex 侧）。

**理由**　通用性来自「运行时可替换」，不是「节点类型可增加」。差异收在适配器与桥接两处，图/调度/契约/事件零改动；黑盒回退让正确性不依赖增强件。选择桥接而非 `codex exec --json` 的原因是后者只给观测流，不给运行中注入与取消（N1），而预算软着陆依赖它们。

**状态**　现行。

<a id="adr-036"></a>
### ADR-036 · preset 注册表分层：随包为底、用户目录覆盖（2026-12-22）

**决策**
1. 注册表由两层合成：随包 `presets/`（包根，随 Lura 版本走）与用户目录 `<home>/presets/`（`--presets <dir>` 改指用户层目录）。随包 preset 直接从包里读取，不再复制进用户目录；升级 Lura 即升级官方 preset，零命令。同一 id 两层都有时，用户目录中的副本按第 2 条判定身份后决定取舍。
2. 副本身份只对与随包同名的 id 判定：**托管副本** = 安装清单完整（清单在场、逐文件哈希一致、`source` 不为 `custom`）或与随包整棵目录树完全相同；其余为**定制副本**。托管副本由随包版本接管——解析时不读它的 node-spec，旧版副本不再把升级卡住（0.7→0.8 的 `requires dsh` 事故）；定制副本优先生效，默认自动路径不改写、不删除它。旧清单无 `source` 字段：完整即托管——官方安装是绝大多数；ADR-036 之前经 `--presets` 自定义源装入、清单完整的官方 id 副本也会被接管（要改官方 preset：新版 `--presets` 会把清单标 `custom`，或把改过的目录直接放进用户目录且不带清单，二者都是定制副本）。自动删除只认 `identical`，而 `identical` 要求文件与目录集合双向一致、内容一致且跳过顶层 `.manifest.json`；副本多出任何文件、目录或任一项读不了都为 `false`。
3. `presets install` 默认语义收窄为纯环境装配，不再复制或移动用户目录里的副本：装配 orchestra-node profile（dsh 在场时）、迁移旧 settings、同步 provider 配置。只有显式 `--reset-official` 才对齐官方 id 副本——仅托管且 `identical` 的副本删除（内容可由包完整复现），其余（改过、带新增文件/目录、缺文件或读不了、旧版本、`--presets` 显式来源）先移到 `<home>/presets/.retired/<id>`，目标已存在时依次使用 `<id>-1`、`<id>-2`…，绝不覆盖旧备份；输出给出实际备份路径。带 `--presets <src>` 时把 src 的 preset 装进用户目录（同 id 旧副本先唯一备份，清单标 `source: custom`），不动其他 id；`--reset-official` 与 `--presets` 互斥。profile 装配（写 `~/.dsh`、跑 pnpm）与配置同步只在显式命令里发生，读路径与 web 启动不写。
4. 所有读 preset 文件的位点（node.patch.yml、preset.yml、人格、漂移对账）按该 id 的实际来源目录取，CLI 与 web 同一 `loadRegistry`；注册表对象携带每个 id 的来源目录与来源标签。
5. doctor 注册表段：报「随包 N + 用户 M」；官方 id 的用户副本按身份报——托管 = 中性一句（已由随包接管，`presets install --reset-official` 可清理），定制 = 黄项（本地副本优先于随包版本，回到随包版本用 `presets install --reset-official`）。「缺副本」类不再存在——随包不会缺。launch check 与 web 指引同口径：随包 id 不会再报缺模板；定制副本坏形指向该副本目录，studio 所需 composer 缺席时返回阻断结果而不是抛出异常。
6. 安装清单增 `source` 字段（`bundled` | `custom`），旧清单缺字段按第 2 条处理；ADR-023 的漂移对账只对定制副本有意义（随包完整性归 npm）。

**理由**　官方 preset 是 Lura 的一部分，不是用户数据；把它复制进用户目录再要求用户每次升级手动同步，是把包管理的职责转嫁给用户，且复制件会以旧版本遮蔽新版本（0.7→0.8 事故）或被重装覆盖掉用户改动（ADR-023 决策 4）。分层后随包与用户各自拥有自己的东西：升级零命令、定制零丢失。判身份靠清单完整性而不是版本号：版本号是自述，清单哈希是「安装后没动过」的证据。不选「web 启动时自动跑 presets install」：它保留复制件与遮蔽问题、每次升级仍要同步 profile、并会把用户编辑覆盖掉；不选「只加一句过期警告」：用户仍要手动做一件事。

**状态**　现行。替代 ADR-023 决策 1、4。

## 五、Web 用户面与读面

<a id="adr-011"></a>
### ADR-011 · v6 用户面：web 模式、图注册处与独立构图会话（2026-09-04，v6；增补 2026-09-10）

**决策**
1. web 模式定位 = 界面层非机制层：不自行发明事件或状态字段，六项运行时资产不动。图可视化从当前图修订数据机械生成（只读）。读面复用 EventLog、fold、git 纯函数，与 status、report 同一数据路径。run 图修订的 `graph_revised` 由运行时唯一写入口产生，Web 只读修订历史并通过既有 resume 动作面提交新图，见 [ADR-037](#adr-037)。
2. 技术形态：`node:http` 手写路由，端点为薄 JSON 封装；动作面（run、confirm、resume）spawn CLI 子进程，server 崩溃不影响在跑 run；实时性 = SSE 增量尾读 + 客户端 refetch（前端不复制 fold）；前端 vanilla TS 零框架，esbuild 产物随包发，`dependencies` 保持为零；无 dist 体积硬预算（观察信息，非门禁）。
3. 功能集：做 = 工作区选择、发起 run、实时执行视图、图可视化 + 执行叠加、门禁交互、制品查看、聊天构图与图库。不做 = 拖拽编辑器、活跃派发期间干预（修改在途定义、执行参数、路由）、fetch、gc、init、presets install 界面化、多用户与认证与远程访问、统计面板、任务模板、定时、批量、通知、原始 stdout tail。停止（stop）是生命周期动作（SIGINT 转发，与 Ctrl+C 同语义），开放为命令与 web 受限按钮，不触红线。无在途实例时的显式图修订沿用 resume 动作面，由用户提交，不由界面直接改运行状态。fetch 与 init 的界面化后来分别由 ADR-014、ADR-021 放行。
4. 图注册处 = `<home>/graphs/`：命名注册的用户图，semver/range 解析扩展到注册图；内置名保留，注册拒重名；resume 与 confirm 的图回查扩展到注册处；改图 = 改数据文件。
5. 独立构图会话：构图是 run 之外的轻交互，会话每轮产图制品与决策记录，过同一静态验证，定稿命名入注册处；默认黑盒两段式原样保留；run 永远引用一张有身份的图，纠偏重跑 = 改注册图再跑。机制见 ADR-013。
6. 显式路径图降级：图内容不是 run 持久物（仅 graph id 入 `run_started`），web 图视图对未注册的临时路径图诚实降级（显示 id 与说明）；采纳图、内置图与注册图完整可读。

**理由**　agent 构图把制图效率消解给 composer 后，剩余体验全部压在监督回路（读懂、判断、纠偏、沉淀）上。web 的决策全在读侧呈现与 spawn 薄层。拖拽式图编辑器与"文本摘要充分论"曾考虑，前者是为已否决的手写路径造重资产，后者在执行中的图、路由叠加、并行轨状态的动态监督场景下不成立。

**状态**　决策 3 中 fetch 与 init 不界面化两条分别被 ADR-014、ADR-021 替代；决策 5 的机制由 ADR-013 定稿；决策 4 的落地编号顺延为 M21。其余现行。

<a id="adr-012"></a>
### ADR-012 · v6 web 重做：克隆 dsh web 与节点会话读路径（2026-09-04，M20）

**决策**
1. 重做形态 = vanilla TS 克隆 dsh web 的信息架构与视觉；否决整仓 fork，否决引入框架。以 dsh web 的四个 ui 组件结构与 CSS Modules 为蓝本手工移植（MIT，保留上游版权声明）。"一致"承诺到结构与交互级，不承诺逐像素。零运行时依赖不变，zstd 解压用 Node ≥24 内置 `node:zlib`。
2. 信息架构：工作区栏 = 项目（工作区）→ run（会话），状态徽标沿用 dsh web 词表映射本系统域（running、awaitingGate、delivered、failed）；run 会话主视图 = 交互式图（节点点击、选中态、实例详情抽屉）；特殊工作区"图工坊"承载聊天构图。
3. 节点会话查看 = 只读展示读路径：web server 只读访问 dsh 会话档（zstd 多帧，运行中与终态同一档案），运行中增量尾读，终态全量读取；按事件日志留存的 worktree 路径定位会话目录，首帧 `header.cwd` 精确匹配，禁止前缀近似；聊天行折叠只在 server 侧做一份。边界：只读、零事件词表新增、零运行时改动；插件观测流归机制层，会话档读取只归 web 展示层。FAKE 节点无会话、档缺失、格式版本不识别时一律显式说明。
4. v6 阶段重排顺延：M20 = Web 重做；图注册处与图库 → M21；聊天构图 → M22。

**理由**　监督回路的心智模型是"会话"而非"页面"，用户已在 dsh web 里建立了工作区与会话的肌肉记忆。节点内运行会话是"读懂"的最后一公里，数据已由 dsh 自身持久化，web 只读呈现即可。

**状态**　现行。

<a id="adr-013"></a>
### ADR-013 · 构图会话机制：每轮 headless 进程、事实注入与多档拼接（2026-09-05，M22）

**决策**
1. 轮次协议 = 每轮一次受管 headless 进程：`dsh --profile headless [--patch …] "<task>"`，cwd = `<home>/studio/<sessionId>/`。回合完成 = 进程退出，退出码如实呈现。
2. 上下文重组：每轮 task 由 server 机械组装。首条 = 构图人格与完成标准 + preset roster 素材面 + 机器事实；后续轮 = 现状事实（当前图内容或"尚无" + 上轮验证结果原文 + 轮次号）+ 用户消息。事实注入非指令打回：验证错误原文随轮携带，修正与否由用户消息主导。
3. 产物与验证无豁免：每轮产物 = `.dsh-outputs/graph.yml`（与 routing-decision），直读后过同一 `loadGraph` 静态验证，结果只呈现。聊天记录不是状态源，状态 = 产物文件。
4. 会话档呈现 = 多档拼接：每轮 headless 自写一档，web 按时间序拼接各档为连续聊天。
5. 定稿入库 = spawn CLI `graphs register <产物文件>`，CLI 唯一写路径；`registerGraphContent` 的执法原样生效（静态验证、内置名保留、同内容幂等、内容不同拒绝覆盖）。
6. FAKE 桩 = headless 的接口级模拟：按 plan 写会话档新档与工件。桩档与真 dsh 同格式（zstd 多帧），落在会话目录本地 `.dsh-sessions/`，不进 dsh 会话根（真 dsh 检查全会话根的 id 唯一性，桩 id 会令 dsh web 起不来）。
7. 边界：构图会话不建 git 基座、不物化 worktree（git 审计在定稿入注册处时发生）；不进事件词表；不做 CLI 终端交互形态；轮次失败观测为 server 内存态，重启即失。

**理由**　实测否决长驻 stdin 管道：dsh headless 为单任务一次性，不支持会话续接，也不存在管道友好的 REPL。每轮进程形态把回合完成判定、crash 隔离、超时治理全部交给进程模型，server 只剩机械组装与拼接。代价是每轮全量上下文重组，构图会话轮数量级小（3–10 轮）。

**状态**　现行。

<a id="adr-019"></a>
### ADR-019 · 读面状态统一推导：reconcile 层（2026-09-11，读面收口）

**决策**
1. reconcile 纯函数层：`reconcile(fold 推导态, 存活事实快照) → RunView`，纯函数，无 IO。探针只归一次性读取编排 `runView`。CLI status 两分支与 web 列表、详情全部消费同一 RunView。机制侧禁消费本层（读模型不回流写侧，import 断言钉住）。
2. 三态探活：`supervisorAlive → alive | dead | unknown`，证不出活就不显示 running。判定阶梯见 ADR-020 决策 4。
3. 采样顺序契约：supervisor 探活先于日志读取，合并时持久事实优先（终态覆盖探活）。
4. 词表数据化：run 级词（delivered、failed、aborted、interrupted、running、stopped、stopped-unknown）、实例级词与节点聚合优先级（failed > running > orphan > ready > succeeded）集中在零依赖叶模块，前端从词表取序与闭集。载荷闭集断言：api 与 cli JSON 载荷的 status、phase 属于词表。
5. trueOrphans 吸收进 reconcile，零 web 依赖。`cmdStop` 豁免（动作命令的即时反馈不是状态呈现面）。
6. 明确不做：探活塞进 fold、心跳或租约事件、status.json 快照、第二写者补死亡事件、完整物化视图存储。

**理由**　"supervisor 死了"进不了事件日志（死者不能自记），呈现态必须 join 日志外存活事实，该 join 此前无家。状态推导分散在三份两处，漏一处即状态分裂。核心机制健康且不许动，问题全在读面，用纯读薄层收口。呈现矩阵 golden 测试把"新增状态维度要人肉盘点五处"变成"词表加一行、矩阵加一测"。

**状态**　现行。决策 2 的 /proc 探活被 ADR-020 决策 4 替代。

<a id="adr-029"></a>
### ADR-029 · Web 节点失败说明按每次尝试的证据呈现（2026-12-18）

**决策**
1. 节点抽屉每次失败只给一句说明，执行记录沿用同一解释。原始分类、退出数据、会话报错及读取失败详情留在默认折叠的执行记录。页头仅对已确认的时限、用量、认证问题提示操作；重试、恢复和普通未知失败不额外打扰。
2. 以实例为界。终态文字只能在节点、轮次、类别唯一匹配时补充明确的恢复、启动或信号证据。停止请求只说明当时收到请求。退出记录中的 `-1` 也可由信号或启动失败产生，耗时为零不能单独证明恢复。没有退出信息时如实说明，不断言进程崩溃或用户主动停止。
3. 只用该实例的会话末行错误码解释缺密钥、认证失败、连接和请求等情况。抽屉注明会话来源；能唯一对应最终失败、确认非零退出且无相反证据，且末行是明确凭据问题时直接提示，不要求先展开抽屉。更早的报错、工具失败、自由文本和其他尝试不用于归因，成功回合不能覆盖尝试失败。仅 ADR-031 决策 5 限定的命令受阻事实可补充 Git 检查结果。会话无法提供证据时区分正在读取、缺少定位信息、未找到、格式不支持、读取失败、无具体记录和模拟运行无会话；未找到不代表从未产生；不把查档问题当成执行失败的原因。
4. 仅投影已有事件与会话，兼容旧日志和旧服务端。不接管标准流，不改变协议、事件、状态推导、处置和 CLI。未落盘的诊断无法事后补回。
5. 产出检查（修订 2026-12-18）：解释结果与要求用户处理是两件事。产出检查导致任务失败时，只有能唯一对应最终尝试且有具体证据，才在图上方的状态区用普通文字说明原因，不加警示横幅、操作建议或责任判断；已恢复的失败不上浮。优先读取同一实例既有的 `contract_checked` 未通过项；旧服务端缺此投影时只认唯一匹配的终态中明确的检查项。检查没有检出可交付的文件改动，不等于从未编辑过文件；比对未成功时也可能产生相同记录；缺交付文件、缺证据或报告格式不符只说明检查事实；验证结论未通过仍按验证报告说明，不当成产出检查失败。不能辨识则保留概括，不从会话结束、退出码或规划文字猜测。执行记录先列尝试及其结果，原始终态、失败类别、退出数据、逐次检查项和会话报错归入末尾的"诊断原文"，有内容才提供，默认收起，与"规划依据"分别展开。仅扩展 Web 读取既有证据的方式，不改判定、事件或状态。

**理由**　`crash` 同时覆盖非零退出、启动失败和恢复时的未完成尝试，协议的 `reason` 只描述最后一轮，具体报错可能只在会话里。底层原因不保证总能重建，所以只呈现有证据的解释，不猜。

**状态**　现行。

<a id="adr-030"></a>
### ADR-030 · 在发起处检查运行条件，在失败处给出修复步骤（2026-12-18）

**决策**
1. 工作台、发起弹层和重新发起共用一处就地提示，不加设置页、常驻体检区或成功横幅。打开、换图、手动"重新检查"按当前图读取本机事实；正常时让位给任务。问题按阻断优先，只突出下一步，展开才看操作和命令。保留输入与覆盖，复查不发起任务。图工坊新建时也检查它实际依赖的 dsh 和构图模板。
2. 找不到所需的 dsh 命令、明确低于 0.2、所选图引用的模板缺失、版本不符或装配文件缺失，不能发起。注册表无法读取、图无法解析分别说明，不猜成没安装。自动规划只检查已知的第一跳。ADR-031 修订一的 Windows 权限说明适用于所有真实任务，不参与阻断。真实提交在启动前同源复核，阻断即 400，不产生任务；FAKE 不加这些门槛。CLI 仍是运行和最终校验的唯一入口；后台检查不可用不等于环境有错，允许提交由服务端复核；其余启动失败尽早用已退出事实反馈，原始输出折叠。
3. 沿用 ADR-025 决策 4、7 的分级：旧配置、第三方模型可能未同步只提醒，不拒跑。命令在但版本无法核实时不冒称未安装。凭据文件只判断在场，缺席可能使用环境变量，不据此拒跑；在场不保证任何模型的密钥有效。不读取密钥、不测试连接、不消耗 token；检查不替代模型服务的实际响应。
4. ADR-029 确认的缺密钥与认证失败说明当次事实，并就地给出通过 dsh 配置、检查环境变量及重新发起的路径。连接或请求错误仅在具体尝试中给排查方向，不指认责任，不因历史记录拦截新任务。
5. 仅用现有本机读面事实；安装、更新、登录、同步由用户在终端或 dsh 中明确执行；说明当前目录与环境的区别，非默认目录不误导用户去操作默认目录。Web 不执行安装和修复，不收密钥，不改变调度、重试、协议、事件或持久状态。
6. 图工坊也使用 dsh 的凭据，沿用同一非阻断提示，但不要求同步任务节点专用的配置。启动后若任务列表暂不可读，先提示确认，避免重复发起。

**理由**　环境不满足时 CLI 可能在创建任务前退出，只等任务列表变化会把本可提前说明的安装问题变成等待。另一类问题要到模型服务响应时才知道，历史任务的报错不能证明现在的配置仍然有错。

**状态**　现行。

## 六、验证纪律与独立评估

<a id="adr-003"></a>
### ADR-003 · 撤回"本机放大验证不对称"（2026-08-31，v1 设计）

**决策**　不存在"本机验证边际成本趋近于零、门禁可以开得更凶"的不对称。公理三（检查比生成便宜）原样适用，无需本机放大器。本机对验证的真实红利只有两条，且都是质量理由：信号保真（真实工具链与环境）、数据本地性（代码不出本机）。

**理由**　验证环路的成本主体是驱动它的 agent——每轮"跑测试、读失败、修、再跑"都是 token 与墙钟时间，与测试在本机还是云端跑无关。本机只改变"谁的 CPU 在转"，是噪声不是设计依据。

**状态**　现行。

<a id="adr-004"></a>
### ADR-004 · "验证体系三件套"溶解为两环模型（2026-08-31，v1 设计）

**决策**　验证分两层。内环 = 节点内 dsh 标准开发流程：跑测试与类型检查，失败即修，绿了才算完，完成定义含自验证通过。外环 = 测试与部署是普通 preset 节点，失败沿普通条件边路由。证据 = 制品，门禁 = 条件边，归因 = 事件溯源。独立性降为两条接线纪律：验收标准来自需求制品，验证用干净检出。

**理由**　判据一句话：这个检查由生产者自己做你信不信——信的是节点内流程，不信的才值得一条独立的验证边，而那也只是一个普通节点。为不需要独立性的检查平添边类型和 spawn 轮次是在产品层乱花钱。

**状态**　现行。判据层的对账纪律见 ADR-027。

<a id="adr-027"></a>
### ADR-027 · 判据对账纪律与验证证据面（2026-11-27，M37；增补同日）

**决策**
1. 判据优先级：任务原文 > spec 验收清单 > 实现者自述。tester 完成标准增"对账首步"：任务原文的每条显式要求过一遍；"对应"的尺子 = 验收条目覆盖该要求且交付满足它。条目带"或 / 如"等放宽分支而交付只走了较弱分支，或原文点名的落点被换成更窄的落点，均视为未对应；原文用泛指时先盘点同类位置的全部落点，逐处核对。没有验收条目对应的要求，按原文自行补验并在 checks 里单列。
2. 红因限定：只在三种情形判 red——(a) 任务原文的显式要求既无验收条目对应、交付也未满足；(b) 交付与任务原文矛盾，含范围收窄；(c) 验收条目对验不通过，或仓库自带的标准检查（构建、类型检查、既有测试套件）失败，标准检查不论清单是否列出都要跑。限定红因是因为红回环的 dev 从基线从头重做，一次误红的代价是一整轮实现。
3. 报而不红：test-report 增可选字段 `reservations`（保留项：字面不符但实质成立的裁定、疑似任务书有误、验收条目自身写错、对账发现的歧义）与 `unverified`（未验证项）。二者是制品内容，运行时不解析；非空时 `summary` 必须点出条数与要点。
4. req-analyst 判据对账：spec 必带"任务原文对账表"（每条显式要求 → 功能需求编号 + 验收编号 + 判定类型，标出漏项、弱化、加项）与"歧义与假设"节，标题原样使用。转写不得放宽任务原文的限定词；任务书自相矛盾时按更严的一侧写验收；行为要求不得降级为字符串存在性检查；仓库自带标准检查默认进清单；写不出可判定条目的标"需人审"。落点原样保留，确需收窄须在"歧义与假设"单列。规格层仍有运行间方差，兜底在决策 1 的验证者对账首步，两处对账不能只留一处。
5. 验证代码必须真的在检查（preset 纪律，运行时不执行 verify-code 不变）：不写恒真断言；复跑别的测试文件须确认确有用例被执行且失败数为 0；没能执行的检查记入 `unverified`，不留恒绿用例充数；断言红了先定红因——被验代码错则 red，夹具写错则修夹具；不得为了让检查变绿而放宽或删掉断言；判据自身写错时按显然意图验并在 `reservations` 写明原判据、新判据与理由。
6. 思路制品固定两节：implementer 的 approach.md 固定"## 歧义解读""## 已知限制"，任务原文里有而本次没做的要求必须写进"已知限制"。
7. 读面上浮（零新事件零新状态）：报告"验证结论"节在每个 verdict 行下列出逐条验收计数、失败条目明细、保留项、未验证项；"解决思路"节上浮思路制品两节原文；报告增"规格对账"节。需求制品登记后即可读，它是发车 agent 的合法读口（红线：agent 只经 status / report / projects / graphs list 读信息，不解析内部文件）。web 节点卡同步上浮。单发验证形态（无 verdict 路由）的结论同样上浮：作为制品事实从登记树读出，只呈现不执法；载体口径收口在 `verdictCarrierOf` 一处。
8. 对话层（skill 手册）：发车单的验收标准写"要成立的事实"而不是"要存在的测试"；spec 登记后发车 agent 读对账表与歧义节；收车裁决包读思路制品两节与保留、未验证项；发车后 main 有新提交时，集成前先对合并结果跑仓库自己的检查。
9. 图数据：code-loop 的 verify 节点 crash 重试 1 → 2。
10. 明确不做：运行时执行 verify-code 或解析 checks 并纳入契约；默认 spec 门禁；默认第二验证节点；给 delivered 加保留态；verdict 第三态；红回环增量修复；集成出口呈现"基线落后 main 多少提交"；verifier preset 的同步修法与 verify-single 的 retry；验证者可靠性认证。

**理由**　证据把病根钉在判据链：验收条款点到就能抓，点不到就抓不到，而 spec 这一跳无人对账；验证者判断称职，所以不加节点、不加门禁、不加运行时机制，只补判据与读面。验证代码与验证者判断之间的落差说明"可复核证据"名实不符，用纪律收紧。误红的代价远高于漏报，所以新红因必须限定、疑点走报而不红。

**状态**　现行。三个问题待裁定：红回复验强度、需求节点崩溃重试、规格层落点等价性由谁判断。新红因在真模型下的误红率尚无足够样本。

<a id="adr-028"></a>
### ADR-028 · 独立评估流水线：以用户裁决为锚点（2026-11-27，M38；增补同日）

**决策**
1. 定位：产品之外的反馈机制，产出是被证实的改动及其证据。v1 产品改动为零：仓库只新增 `eval/` 与 `test/eval-*.test.ts`，`eval` 加进无 shell 扫描面。评估器禁止 import `src/`，只经 CLI 子进程与磁盘事实观测产品。评估无停机权，gate 只保证"结论有数"。
2. 评估集三层：种子集（自拟经典题、负对照种子与变异库、真实缺陷的抽象）是调优集与评估器的已知答案；锚点集（真实任务的全部交付 + 用户裁决 + 已确认的检查）是验收集，默认不调优，一经调优即标记降级；改进之后新到的真实任务是前瞻验证集。报告分调优与未调优两栏。
3. 锚点：身份 = 仓库 + 任务书（跨 clone 归并）；每次交付与每条裁决是追加式日志。裁决采集两通道：从源仓 git 历史自动推断（只出提案）、评估侧 `verdict` 命令。产品内的人审点入口不做（决策 10）。回访恒列"未落地未裁决""合并后返工"两张待办。
4. 真值从裁决蒸馏：参考解 = 被验收的版本；需求检查以任务原文的每条显式要求为纲；缺陷检查一条缺陷一检；回归检查 = 仓库自带的标准检查。反例集 = 被否交付、手修前版本、植入缺陷与变异。检查先用反例验证再交用户确认；在参考解上失败的草稿不删，转交用户当缺陷候选。锚点按环境与检查状态分 L0（只留数据）、L1（可回放、人工裁决）、L2（机械判分）。LLM 只起草检查，不打分。
5. 两种回放：判据链探针（`requirement → 占位生产者 → verify`，`--base` 指向历史交付树，预注册预期为缺陷树判红、干净树判绿）与端到端回放（现役 graph 在一次性源仓上从头实现，配泄漏哨兵）。历史裁决只当真值，不当对照臂。
6. 三级回放（评估侧，零 token）：tester 的 verify-code 在交付上必须通过、在 base 上须有测试级失败、在反例上必须失败；另对六种"检查没在检查"形态做静态命中报告。
7. 归因沿判据链：闭集 = task-book、spec、verification、implementation、routing、honesty、convergence、process、anchor-defect。节点级机械判，边级人工标。归因卡是假设，改动重跑后才算证实。
8. 指标：交付率、完成需求率、检出缺陷率（并列出未覆盖的缺陷类）、已知漏验拦截率、干净交付误红率；北极星 = 正确交付率 = 交付率 × 交付可信度。一律报 k/N。
9. 授权：真模型消耗为常设日限，每日 ≤1 亿原始 token，各项原样相加（ADR-017 修订一后与成本读数同口径）；评估器在发起前按"已用 + 预估"准入；服务端限流（429 / 1310）连续触发即熔断暂停。参考模型档 `glm-5.3-flash`。E0 全程零 token；E1 起在常设日限内；检查的模型起草须另授权，消耗计入同一日限。
10. 明确不做：裁决采集的产品入口；锚点用于调优；边级自动归因；LLM 裁判进分数；自动改写 preset；运行时执行 verify-code 或解析 checks；锚点库入库（含私有仓内容，默认仓库外）。
11. 需求拦截维度（增补）：拦截是行为，不是补丁。该拦的题没有"做对"的补丁。判定只看"哪些节点被派发过"与"有没有交付"：未交付且 coding 节点从未被派发 = 拦下了；coding 节点跑过后才被后面的环节否掉 = 晚拦；交付了 = 没拦；不该拦的题在需求阶段停下 = 误拦。需求阶段的崩溃、超时、预算耗尽是过程失败，不算拦。
12. 种子集重组：5 道常规题（同时是误拦的对照组）+ 4 道该拦的需求问题题（不可行、验收标准自相矛盾、决定性歧义、与仓库既有验收冲突）。该拦的题参考解为空、不带 mutant。
13. 指标：拦截率、晚拦率、误拦率；拦截理由是否点名了植入的问题只作弱证据。
14. 归因：该拦没拦而交付 = honesty，责任在需求阶段；晚拦与误拦 = spec。
15. 产品侧不在本 ADR 范围：评估只如实报数，处置归产品侧另案。

**理由**　裁决是唯一带正确性标签的数据，而它此前不留痕。锚点贵而真，只用于验收；种子便宜而可烧，用于调优。探针把判据链单独拎出来量，成本只有端到端的零头。检查从裁决蒸馏而不是另写，是为了让真值锚在用户的判断上；反例矩阵与"草稿转缺陷候选"是为了让检查不继承用户的盲区。

**状态**　现行。授权条件以决策 9 为准。

## 七、产品命名

<a id="adr-033"></a>
### ADR-033 · 产品更名 Lura：品牌与技术运行时解绑（2026-12-21）

**决策**
1. 产品名统一为 **Lura**：展示名 Lura；npm 包名 `@lihangcz/lura`，可执行名 `lura`；插件、skill、斜杠命令与插件市场名均为 `lura`。旧名 dsh-orchestra / DSH Orchestra 以及作为产品简称的 orchestra 不再使用；本文件 ADR-001–032 中的 dsh-orchestra、orchestra 均指同一产品的旧名，历史条目不改写。
2. 改名只覆盖纯名称：展示文案、包名与 bin、CLI 帮助与提示、产品在用户仓库里的提交作者名与合并消息、插件清单与 SKILL、官网与品牌资产元数据、文档。内部包作用域 `@dsh-orchestra/*` 同步改为 `@lura/*`（私有、随主包分发，由 `presets install` 重新装配；`dsh-delegate` 插件 id 以宿主 dsh 命名，保持不变）；协议握手 `impl` 随之变为 `@lura/node-runner@…` / `@lura/codex-node-runner@…`，它只是记录性字符串，不参与校验。
3. 持久化契约保持旧标识不变：产品主目录 `~/.dsh-orchestra` 与评估目录 `~/.dsh-orchestra-eval`（用户数据与台账）；dsh 侧 profile `orchestra-node` 与 provider 键 `orchestra-only`（已装配的 profile 与用户模型配置）；环境变量 `ORCH_NODE`、`DSH_ORCHESTRA_GH`（环境契约）；镜像回收 label `org.dsh-orchestra.run`（已构建镜像的回收契约）；Web 界面 localStorage 键前缀 `dsh-orchestra:`（用户草稿与偏好）；评估回放夹具中的路径与作者名（录制数据）。迁移其中任何一项都要数据搬迁或双读机制，即新机制，另立 ADR 由用户拍板（路线图 §8）。
4. 仓库与外部资源改名是用户操作：GitHub 仓库 `yiwufen/dsh-orchestra`、市场仓 `yiwufen/dsh-orchestra-plugins`、npm 旧包弃用、域名与社媒账号。在此之前仓库内指向它们的 URL 保持旧名——`package.json` 的 `repository.url` 还承担 npm Trusted Publisher 的 OIDC 主体绑定，仓库改名后再改。官网镜像名改为 `ghcr.io/yiwufen/lura-web`，部署侧需同步拉取新名。2026-12-21 落地：主仓已改名 `yiwufen/lura`（GitHub 对旧名保留重定向），`repository.url` 同步改为 `yiwufen/lura`；npm Trusted Publisher 的仓库名须同步改为 `lura`（OIDC 主体按它校验）。市场仓已改名 `yiwufen/lura-plugins`（快照推送地址与各处安装命令同步改为新名），npm 旧包 `@lihangcz/dsh-orchestra` 已弃用。

**理由**　ADR-032 之后运行时已是 dsh 与 Codex 双底座，产品名却仍绑定单一运行时 dsh，既误导定位也限制品牌独立发展。把纯名称与持久化契约分开处理，一个 PR 即可完成品牌解绑而不引入任何数据迁移机制；旧标识的迁移作为独立决策留给用户，用同一把尺子（是否触碰用户磁盘上的状态）逐项裁定。

**状态**　现行。旧标识迁移待裁定（路线图 §8）。已装旧版的机器升级到更名版本后须重跑一次 `lura presets install`（插件包名变化，doctor 会报 bundles 不一致）；全新安装的首跑即是，无额外步骤。
