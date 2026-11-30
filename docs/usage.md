# dsh-orchestra 用户手册

面向使用者视角。命令行为以源码为准（`src/cli.ts` 及各模块），本文所有示例输出均为实测。

> CLI 帮助与版本入口：`-v` / `--version` 打印 `dsh-orchestra <版本>`（退出码 0）；`-h` / `--help` 打印多行使用说明（全部子命令各一行说明 + 常用示例，退出码 0）；裸调用或输入未知命令打印同一份使用说明（退出码 2）；`<cmd> -h`（或 `<cmd> --help`）打印单命令用法（`graphs -h` 为子子命令清单），退出码 0。各命令缺必填参数时仍打印各自的 usage 行（退出码 2）。

## 目录

- [核心概念](#核心概念)
- [环境与安装](#环境与安装)
- [快速上手（Web 模式）](#快速上手web-模式)
- [命令行模式](#命令行模式)
- [Web 界面](#web-界面)
- [命令参考](#命令参考)
- [退出码](#退出码)
- [内置图](#内置图)
- [内置 preset 一览](#内置-preset-一览)
- [自建图指南](#自建图指南)
- [自建 preset 指南](#自建-preset-指南)
- [中断、恢复与人工门禁](#中断恢复与人工门禁)
- [产物与目录布局](#产物与目录布局)
- [故障排查](#故障排查)
- [高级：故障注入（--inject）](#高级故障注入-inject)

---

## 核心概念

| 概念 | 说明 |
|---|---|
| **project** | 一次注册对应一个交付对象。`init` 把你的仓库克隆成编排 home 下的 bare 基座仓，之后所有 run 都从基座出发，你的工作副本不被直接触碰。 |
| **run** | 一次任务执行。事件日志（`events/<run>.jsonl`）是唯一事实来源，所有状态、报告、恢复都从日志推导；run id 是 base36 时间序字符串。 |
| **preset 节点** | 图的节点是 dsh preset：一个带人格与工具禁用清单的 agent 角色（需求分析师、编码工程师……），外加一份 `node-spec.yml` 契约侧车（消耗/产出制品、预算、环境要求）。 |
| **制品契约** | 节点输出只有两种信道：**file 信道**（写进工作区 `.dsh-outputs/` 约定路径的文件）与 **git 信道**（提交到节点分支的代码）。运行时按契约收集并登记，不解析模型 stdout。 |
| **图** | 图是 YAML 数据（`graph/description/nodes/edges/failure_routes/interrupts/retry`——description 为可选人读元数据），加载时过完整静态验证，执行器只跑冻结后的图。 |
| **mainline** | run 成功后的集成线（`refs/heads/run/<id>/mainline`）。`fetch` 把它物化为你仓库的**同名分支**，`merge` / `pr` 出口把它合入 main（本地合并或 PR，同一集成语义）。 |

两个「home」不要混淆：

| 路径 | 归属 | 内容 |
|---|---|---|
| `~/.dsh-orchestra`（`--home` 可覆盖） | 编排运行时 | projects、presets 注册表、模型配置、缓存 |
| `$DSH_HOME`（默认 `~/.dsh`） | dsh 本体 | 模型凭据（原位沿用）、orchestra-node profile |

## 环境与安装

| 依赖 | 要求 | 说明 |
|---|---|---|
| 运行环境 | 推荐 WSL2 | 全程开发与实测的主形态。Windows 原生已适配，但不稳定，存在潜在弹窗等影响体验的风险，暂不推荐 |
| Node.js | ≥ 24 | 运行时基线 |
| git | 在 PATH | 基座仓、代码制品信道、fetch/gc 全部依赖 |
| dsh | 在 PATH，**≥ 0.2** | 仅真实运行需要；`--fake` 离线模式不检查。orchestra 仅支持 dsh ≥0.2（0.2 起配置存 profile patch，旧 settings.yaml 机制已废弃——ADR-025）；更旧版本会在真跑前被显式拒载并提示升级 |
| pnpm | 可选 | 装配节点代理增强模式 profile（插件本体已随 npm 包发布，无需本地构建）；缺失或失败仅警告并保持黑盒模式 |
| docker | 可选 | 仅 `gc` 的镜像回收使用 |

```bash
npm install -g @lihangcz/dsh-orchestra
```

安装物四块：`dist/`（编译产物）、`graphs/`（内置图）、`presets/`（preset 模板）、`packages/node-plugin/`（节点代理插件，增强模式用）。

在 dsh 会话里还可装**委托操作面原生插件**（dsh-orchestra skill 注册进 dsh 会话目录，触发语义与四宿主单源一致；不走 npm、不进市场清单，git 子路径安装——`<profile>` 换成你启动会话用的 profile 名，详见 [plugins/README.md](../plugins/README.md) 的 dsh 安装节）：

```bash
dsh plugin --profile <profile> add github:yiwufen/dsh-orchestra-plugins#path:plugins/dsh-delegate
```

## 快速上手（Web 模式）

多数操作在浏览器里完成；终端只负责两条引导命令与启动操作面，项目注册、发起、监督、门禁放行、交付取回全在浏览器里完成。以下输出为实测。

```bash
# 1. 安装
npm install -g @lihangcz/dsh-orchestra

# 2. 装入内置 preset 与模型配置（幂等，可重复执行）
dsh-orchestra presets install
# installed: arch, coder, composer, conflict-resolver, deployer, generalist, req-analyst, tester, ux-dev, ux-eval
# presets: ~/.dsh-orchestra/presets
# model patch: ~/.dsh-orchestra/dsh/model.patch.yml
# node profile: 增强模式就绪（profile orchestra-node）

# 3. 打开操作面（本机图形界面）
dsh-orchestra web
# web: http://127.0.0.1:8787（Ctrl-C 停止；在跑 run 不受影响，可 resume）
```

添加项目时（界面「＋ 添加项目」，等价 CLI `init`）源仓库有未提交变更会打警告清单——未提交内容默认不参与交付，只有已提交的基线进入基座仓。

浏览器里的第一次任务（真跑，耗真实 token）：

1. 侧栏「＋ **添加项目**」：目录浏览器选中本地 git 仓库（标「git」的是仓库根），确认即自动注册为交付基座——项目名取目录名，工作副本不被直接触碰；或切「Git URL」形态手填远程地址（等价 CLI `init <url>`，ADR-021——拉取远程仓库作基座，此后每次 run 启动需连通该远程；登记即信任，确认文案会明示节点将执行其中的构建配置）；
2. 工作台页首**发起表单**：填任务描述，图下拉选 `code-loop`——旗舰交付环：需求 → 实现 ⇄ 独立验证红回环，验证不过关自动带证据回炉；提交即真跑（耗真实 token，模型凭据沿用 `~/.dsh` 原位）；
3. 提交后自动跳转 run 会话：实时图监督（节点着色、验证结论角标、token 用量），点击节点看实例明细，可点开**节点会话**只读回放智能体的工作过程；
4. 验证红回环自动收敛（最多 3 轮）——run 直达 delivered，无需值守；[重型] `dev-flow` 的部署前人工门禁除外：工作台「等待确认」区行内**放行**（或放弃）；
5. run 会话页审阅**制品树**（逐件 `.meta` 溯源、内容就地展开），然后取回交付——delivered 页三动作「同步到本地 / 合并进本地 / 推送并开 PR」（语义与 `fetch` / `merge` / `pr` 一致，ADR-015），起点是缺省 main，产出分支合入 main 是完整主干闭环：

```bash
dsh-orchestra fetch --project demo --into /path/to/your-repo
# 已物化：run rmtmgg0ou1kyp 的 mainline（ba16ec0f8b）→ 本地分支 run/rmtmgg0ou1kyp/mainline
# 集成：merge …（合入当前检出分支）/ pr …（推送并开 PR）/ 或自行 merge、cherry-pick
dsh-orchestra merge --project demo --into /path/to/your-repo   # 本地出口：--no-ff 合入当前检出分支
```

`presets install` / `gc` 走 CLI（项目注册走界面「＋ 添加项目」，CLI `init` 同样可用）；`fetch` / `merge` / `pr` 是交付出口便捷命令（web delivered run 页有同语义三按钮）；`pr` 需要副本有 origin 与 `gh`（**URL 源项目免副本——镜像直推，ADR-022**）。首任务建议「一个功能 + 附带测试」量级；过小的任务在缺省「现场构图」（compose 两段式）下会被收敛为单节点一杆到底。界面全景与各视图细节见[Web 界面](#web-界面)。

## 命令行模式

CLI 与 web 同一运行时、同一命令面；习惯终端的用户可全程 CLI。

### 真实运行

真跑前的 fail-fast 检查（不通过直接报错，不派发）：

1. `presets install` 已执行（模型 patch 与各节点 `node.patch.yml` 就位）；
2. 图里声明的 `environment.requires`（内置 preset 均要求 dsh 在 PATH）与 `environment.daemons` 探活通过。

启动时打印模式行：

- `增强模式：orchestra-node profile（节点代理协议…）` —— 节点代理插件就绪，用量/终态归因更准；
- `黑盒模式：墙钟预算 + 退出码判定（v1 语义）` —— 插件缺失（或 `--no-plugin` 强制）时的完备回退，交付语义不变。

模型配置：`presets install` 写入冒烟档模型 `deepseek-official/deepseek-v4-flash`（`<home>/dsh/settings.yaml`），凭据沿用 `~/.dsh` 原位，不在编排 home 里复制任何密钥。

```bash
# 旗舰交付环（需求 → 实现 ⇄ 独立验证红回环；验证红自动回炉重修，最多 3 轮）
dsh-orchestra run --project demo --task "实现用户登录接口" --graph code-loop
# delivered: 图 code-loop@1.0.0 全部 3 个节点成功交付
# mainline: refs/heads/run/rmtmggnvcv1r8/mainline@…
# run: rmtmggnvcv1r8
```

[重型] `dev-flow`（需求 → 架构 → 并行编码 → 部署，含 fanout 与冲突解决路由）适合大型可分解任务——跑到部署前人工门禁会暂停（退出码 0）等 `confirm` 放行或 `--abort` 放弃，见[中断、恢复与人工门禁](#中断恢复与人工门禁)。

### 桩执行（--fake，开发设施）

`--fake` 用内置桩节点替代真实 dsh preset：不检查 dsh、不消耗 token，全链路（含制品收集、合并、mainline、fetch）真实执行。定位是开发调试设施——自建 preset/图的作者离线验证契约与路由（配 `--inject` 故障注入，见[高级](#高级故障注入-inject)），测试套件与 canary 同款桩；不是面向使用者的演示模式。以下输出为实测。

```bash
dsh-orchestra run --project demo --task "给仓库加一个 hello 函数" --fake
# delivered: 图 single@1.0.0 全部 1 个节点成功交付
# mainline: refs/heads/run/rmtmgg0ou1kyp/mainline@ba16ec0f8b…
# run: rmtmgg0ou1kyp

dsh-orchestra status --project demo
# rmtmgg0ou1kyp  single@1.0.0  delivered  2/2 inst  「给仓库加一个 hello 函数」
dsh-orchestra report --project demo --run rmtmgg0ou1kyp
dsh-orchestra fetch --project demo --into /path/to/your-repo   # 取回与真跑同一条命令
```

不传 `--graph` 时的默认路径是**两段式**——先跑 composer 节点，它读任务与机器事实，在「单节点图 / 内置图 / 现场构图」之间做结构粒度经济决策（本例任务小，选了单节点图），产出的图制品过与内置图完全相同的静态验证后冻结为执行图，再继续执行。传 `--graph` 即跳过 composer，用户已决策。

### 会话层动态派发（原子图接力与持环）

原子图（`code-single` / `verify-single`）+ `--base` 叠加交付链组合使用，把「coding 完成后再验证、验证红了再修」的环拆成由你（或 agent 会话）逐轮调度的多个独立 run——每个 run 各自冻结、各自独立 worktree、各自完整报告，跨 run 的「边」由发起方持有，不进运行时（ADR-026）。两个典型用法：

**直通**——影响面小的明确小改动，跳过 composer 尽调一杆到底：

```bash
dsh-orchestra run --project demo --task "把超时从 3s 调到 10s 并补一条用例" --graph code-single
```

**接力与持环**——coding 单发交付后，基于该交付单发独立验证；verdict 红，读报告要点再发一轮修复：

```bash
# 第一跳：交付
dsh-orchestra run --project demo --task "实现 X，验收：…逐条可判定…" --graph code-single
# delivered: mainline = run/<id1>/mainline

# 第二跳：基于交付独立验证（待验证代码经 --base 进工作树；验收标准写进任务书）
dsh-orchestra run --project demo --task "独立验证当前检出的 X 实现。验收标准：…逐条…。
  结论必须写入 test-report，red 时逐条列失败要点" --graph verify-single --base run/<id1>/mainline

# 读结论决定下一步（verdict 是制品事实，run delivered ≠ 验证通过）：
dsh-orchestra report --project demo --run <id2>
#   green → fetch/merge/pr 集成（人审点不变）
#   red   → 再发一轮修复，证据转述进任务书：
dsh-orchestra run --project demo --task "修复 <id2> 报告的失败要点：…（逐条），改完跑通相关测试"
  --graph code-single --base run/<id1>/mainline
```

何时整环（`code-loop`）何时持环（原子图接力）：

| 场景 | 选择 | 理由 |
|---|---|---|
| 验收可外化、追求无人值守自动收敛 | `code-loop` | 图内红回环 max 3 自动回炉，零轮间人力 |
| 轮间要人工/智能判断、逐轮独立审计、发散多验证 | 原子图接力 | 每轮零结构、判断权在发起方；一交付可并行发多个不同视角的 verify run |
| 影响面小的明确小改动 | `code-single` 直通 | 跳过尽调最省；需要独立验证就再补一跳 verify-single |
| 规模不确定 | 缺省两段式 | composer 现场决策粒度 |

边界：file 证据（test-report 要点、spec 摘录）跨 run 靠任务书转述，git 交付靠 `--base` 链——不建跨 run 制品解析机制（复杂性预算，ADR-026 决策 4）；轮间信息衰减由任务书撰写纪律对冲（要点逐条转述，不写「看上轮报告」这类无指针引用）。

## Web 界面

`web` 命令起本机图形操作面——dsh web 同构的工作区式壳层（仅绑定 `127.0.0.1`，无认证无远程访问，本机自用）：

```bash
dsh-orchestra web
# web: http://127.0.0.1:8787（Ctrl-C 停止；在跑 run 不受影响，可 resume）
```

前置与 CLI 一致：项目已在册（侧栏「＋ 添加项目」图形化注册，等价 `init`；或首个 run 带 `--source`），真跑/自建图前先 `presets install`——**注册表缺 preset 时从 web 发起的 run 会立即失败且不出现在列表**（CLI 子进程起不来、无事件日志；表单 15s 未发现新 run 会查询子进程退出态并如实给根因——如「preset 缺失，先 presets install」，不再只有泛泛提示）。

界面 = 左侧**工作区栏** + 右侧内容区（hash 路由，可直达、刷新、回退；侧栏可收起为窄条，收起态保留「发起 run」「图工坊」「图库」图标入口）：

- **工作区栏**：顶部「发起 run」按钮与搜索框；下方三组自上而下——**「进行中」**（跨项目的活跃 run：等门禁/运行中，状态点脉冲，打开侧栏即看到「谁在跑、谁等我」）、**「构图」**（图工坊 / 图库两个入口）、**「项目」**（按项目分组列出 run 会话，项目按最近活跃排序——每行一个 run，状态点（运行中/等门禁/已交付/失败；失败为菱形，不靠颜色也能认）+ 任务摘要 + 相对时间，5s 轮询刷新新 run；零 run 的项目也列出（标注「无 run」））。搜索态下「进行中」组隐去、只留命中项目。
- **发起 run**：两个入口同一张表单（语义单源）——工作台页首的**紧凑内嵌表单**（打开即填）与侧栏按钮的**弹层**（可从任意页呼出）。表单为 hero 形态（M26，蓝本 = dsh 新建会话）：**前置条件做成标题下的小 chip 行**——项目 / 图 / 起点分支三个 pill 选择器（图下拉缺省 = agent 现场构图、两段式交付；起点分支**缺省 = main 并显式展示**——缺省不是隐形协议，选项随所选项目加载，发起即 CLI `--base`，解析结果随 run 启动行 `base: <ref>@<sha>` 展示，见 [run](#run)）；**任务输入卡是主角**（大号文本域）；底部控件行收「高级」折叠（run 级 token 预算默认 0.8M——仅构图节点的决策输入事实，不对节点执法；节点级执法 = preset 预算档位，可经节点级覆盖调整，ADR-009 决策 7 / ADR-016 / 并发槽）与「发起」按钮。提交后自动发现新 run 并跳转。
- **节点级覆盖（M26，ADR-016 修订二/修订三）**：选了具体图（非现场构图）后，表单内嵌**图配置面板**——分层 SVG 图示各节点当前**实际会用的模型**（节点默认型号或全局缺省档），**点击任一节点**展开配置卡：**模型**下拉（`default (…)` = 有效缺省；其余按 **provider 分组**列出 dsh 环境实际可用的全部型号——与 dsh web 模型列表同源，如 deepseek-official 的 flash/pro、zai-coding-cn 的 glm 系列）、**思考深度**下拉（`default (…)` / off / high / max）、**token 上限**输入（placeholder = preset 契约上限，清空 = 跟随）与**时限**输入（单位秒，placeholder = preset 契约墙钟折算，清空 = 跟随）。已覆盖节点在图上高亮并显示 `≤N`（token）/ `⏱N`（时限）标注，配置卡下方 chip 清单可单条清除。发起即 CLI `--node-model` / `--node-effort` / `--node-budget` / `--node-time`（只带显式覆盖项）；覆盖事实记入 run 事件，resume/confirm 自动回放。紧凑形态下图配置折叠收起（选图后自动展开，控制落地页首屏高度）。


| 路由 | 视图 |
|---|---|
| `#/` | 工作台（落地页：发起 + 等待确认 + 进行中 + 最近） |
| `#/graphs` | 图库（注册图 + 内置图，M21） |
| `#/graphs/<图id>` | 图库深链：直达该图的预览 |
| `#/p/<slug>/r/<run-id>` | run 会话（图监督） |
| `#/p/<slug>/r/<run-id>/n/<inst>` | 节点会话（该实例内的 dsh 会话档） |
| `#/studio` | 图工坊（聊天构图，M22） |
| `#/studio/<会话id>` | 构图会话（图画布 + 聊天列实时呈现） |

**工作台**（`#/` 落地页）：打开即用的任务面，排版原则 = 「对象先撞进眼睛，动作贴着对象」。自上而下：**发起表单**（页首常驻，见上）→ **等待确认**（停在人工门禁的 run，行内直接给「放行 / 放弃」按钮——处理门禁不用进 run 页滚动寻找）→ **进行中**（未终态 run）→ **最近**（终态 run 按时间倒序，上限 12 条；新失败天然置顶、红徽标 + 失败菱形标）。全部为空时回落产品介绍空态。

**图库**（侧栏「图库」入口）：注册图（`<home>/graphs/`）与内置图并列成清单（来源徽标 + 节点数 + 描述行——图文件里可选的 `description` 字段，一句话用途/适用场景，没写则不显示），点击预览图结构（分层 SVG + 元信息：节点/边/路由/门禁 + 描述全文），预览里**点击任一节点**展开**节点契约卡**——一句话人话行打头（preset 中文名 + 职责描述，如「架构师：读规格产出冻结接口与工作包分解 arch.yml」），后跟这节点能做什么（preset 引用与注册表命中版本）、产出什么（逐产出类型的信道：git = 实例分支提交 / file = 输出文件路径）、吃进什么、证据伴随、预算，以及完成标准/指令原文（写给节点内模型的作业指令，深折叠按需展开）；边/路由/门禁等关系不重复呈现（图上已可见）。图库是**读面**（有哪些图、长什么样），不带发起按钮——要拿某张图发起 run，在「发起 run」表单的图下拉里选它；图多了由列表自身内滚，页面高度不随图数增长。路径与命令行说明收在「数据与命令行」折叠里。注册图的写入口在 CLI（`graphs register` / run 详情沉淀按钮 / 图工坊定稿）——web 是呈现面。preset 注册表未命中或版本不在引用范围时契约卡如实标注、按图内声明展示。

**图工坊**（侧栏「构图」组入口，`#/studio`）：与 agent 聊天制作和调整图。会话视图排版 = **图画布占主列**（草稿图就是对象）：验证徽标（绿「验证通过」/ 红「静态验证未通过」）与「定稿入图库」按钮挂画布头，图结构预览占主视口（预览里点击节点可展开**节点契约卡**——看这节点能做什么、产出什么，与图库预览同一呈现），红态错误清单原文贴画布下方，构图决策记录画布下折叠；**聊天退窄侧列**（气泡按轮拼接，你的消息为主行、组装上下文全文折叠可展开），发送框贴聊天列底部不随聊天滚动。流程：写首条消息（描述想要的图）→ 每轮消息后 agent 更新图工件 → 工件过**与运行时完全相同的静态验证** → 满意后「定稿入图库」（= CLI `graphs register`，幂等）→ 图库可预览，发起 run 时在图下拉里选它。机制（ADR-013）：每轮一次受管 headless 进程（composer 人格，双 `--patch`），会话由 dsh 自身持久化；上一轮的图现状与验证结果原文会随下一轮携带（agent 可见），但修正与否由你的消息主导——系统不自动打回。**会话列表**行 = 首条消息摘要 + 轮数/验证态/失败轮标记 + 相对时间（首轮即失败的会话也在列——降透明弱化并标注「未完成首轮」，点开可看死因 stderr）。创建即真会话（消耗真模型 token，且需 `presets install` 已装、dsh 凭据在位）。边界：server 重启后历史会话只读（继续对话开新会话），失败轮死因属内存观测面、重启后不可回看；每轮全量上下文重组，token 随轮线性增长（构图会话轮数量级小）；会话产物就是 `<home>/studio/<id>/.dsh-outputs/graph.yml` 文件——删目录即删会话（演示模式的对话档也在该目录 `.dsh-sessions/` 下，随目录一并删除；真会话的对话档由 dsh 存于 `~/.dsh/sessions/`）。

**run 会话**以图为中心（图对全部运行状态打头，正文不按终态重排；失败 run 在图前保留一条终态横幅——死因与 mainline 是 run 级事实）：内容头常驻 = **run id**（标题锚点；任务是变长的内容不作标题，全文在概要行折叠）+ 状态徽标 + **动作按钮**（等待门禁时「放行 / 放弃」、否则「resume」、delivered 时「同步到本地」——不用滚动就能拍板）。头部下方的概要行：实例进度「N/M 实例结束（含失败数）」+ 人读时长 + token 总量/分项 + 任务全文折叠；**合入决策的依据在图与节点卡里**（见下），交付报告为完整存档。

- **图（冻结图 + 执行叠加，可交互)**：从冻结图数据机械生成的只读 SVG——最长路径分层布局（层深 = 到入口的最长数据边距离），节点标 preset 与 fanout 声明，数据边标 `when` 出口谓词，人工门禁徽标与路由回边（`on/goto/max/with`）挂靠其引用边绘制；执行随事件流实时叠加：节点着色（绿=成功、黄=进行、蓝=就绪、红=失败、无实例不着色）、fanout 轨数（×N）、attempt、token（叠加行只留总量，四桶分项悬停该行可见全文，明细仍在节点卡过程区）；**验证节点带结论角标**（右上角绿/红实心圆——扫图即答「验证过没过」；红 = 独立验证报告 red，是路由事实不改相位色；角标取节点最新 attempt，修复环的中间轮红不冒充终态红）。图来源三形态：采纳图制品 / 内置图可完整呈现；**显式路径图诚实降级**——不画假图，给一句人话解释 + 图库同名图跳转（注明另一版本仅供参考）+「为什么画不出？以后怎么看？」折叠（含 `graphs register` 注册指引）。**点击节点**：选中高亮 + 右侧**节点注意力卡**（fanout 多轨/重试多 attempt 逐实例成卡，五区按序）——**结论区**（验证节点才有：green/red 徽标 + summary 原文 + 「证据」直达测试报告制品）、**制品区**（该实例登记的制品，点击在卡内就地展开——内容不出右栏；正文制品树的点击仍在原位展开）、**过程区**（attempt / fanout 轨 / 相位 / 分支 / token / 失败原因 / worktree 路径）、**会话入口**（「查看会话」进入节点会话视图）、**契约区**（preset 契约：能做什么/产出什么——与图库预览同一张节点契约卡，无实例的未调度节点也有完整内容）；再点同一节点或按 Esc 取消。
- **实例时间线**（相位/attempt/分支/token/失败原因一列）与**制品**树（按实例分组 + `.meta` 溯源 + 点击文件就地展开内容并滚入视口，超 512KB 截断；**截图等图片制品按图片渲染**，png/jpg/jpeg/gif/webp/svg；再点已打开的制品收起，拉取失败再点重试）。compose 两段式的 run 在概要区「采纳切换」行有**「沉淀入图库」**按钮（= CLI `graphs save`，幂等）——把 composer 现场构的图沉淀为可复用的命名资产。
- **交付报告**（折叠，终态 run）：`report` 命令的同一份文案（头部**规格对账一节**（需求制品的任务原文对账表与歧义假设原文——判据是否忠于任务原文）、**解决思路一节**（生产者 approach 首行摘要与指针，另上浮歧义解读 / 已知限制两节原文）与**验证结论一节**（verdict + summary 原文，验证节点的独立结论；其下逐条验收计数、失败明细、保留项（报而不红）与未验证项）/ mainline / 节点时间线 / 制品溯源 / token 成本 / 失败归因与重跑建议），展开时按需拉取——合并决策的完整存档面。
- **交付出口三动作**（delivered run 内容头，与放行/放弃/resume 同一位置；均 spawn CLI 同语义命令，ADR-015）：**同步到本地**（= `fetch`：物化 `run/<id>/mainline` 同名分支，只写运行时命名空间，当前分支/工作区零触碰）→ **合并进 main**（= `merge`：合入目标分支——缺省 main 与 run 起点对偶，按钮旁 `▾` 展开分支清单可改目标；`--no-ff` 合并 commit 可整体 revert；冲突 abort 停摆给手工指引不代决）→ **推送并开 PR**（= `pr`：push origin + `gh pr create --base main`；缺 gh/无 origin/失败诚实给出手工等价命令。**钮随分流出现**（ADR-018 同一探测）：纯本地副本（无 `origin`）无远程可推，此钮不出现）。目标推导**零输入**——本地路径注册的项目按钮直达源仓库；远程源的项目点击后才展开一次路径输入（按项目记住，之后又是纯按钮）；**URL 源项目的 pr 钮不问路径直达**（镜像直推免副本，ADR-022——fetch/merge 仍按上述输入流，它们真的需要本地路径）。在途动作在各自按钮上显示进行中文案；结果以**轻量反馈条**呈现于正文顶部（状态点 + 一行摘要，CLI 原文默认折叠，可关闭）——成功不打扰，停摆/失败才提高存在感。
- **集成状态行**（delivered run 概要区，紧随终态行）：三出口做完后「进 main 没、推没推、PR 咋样」的持续对账面。**徽章按 merge 出口同一分流分发**（ADR-018，探测你的工作副本有无 `origin`）：**有 `origin`（PR 工作流形态）只显示远程组**——**已合入 main**（绿，悬停注明判定来源：PR 已合并或 git ancestry）/ **未合入 main**（灰）/ **PR #N open / 已合并 / 已关闭**（蓝/绿/红，可直接点开）/ **已推送·未开 PR**（蓝，含 pr 出口 push 成功而建 PR 失败的悬置态）/ **未推送**（灰——推送只发生在显式 pr 出口，「明示才推」）；本地 main 只是快进镜像，物化/合入对账对它无意义。**无 `origin`（纯本地形态）只显示本地组**——**本地 main 已合入**（绿）/ **已物化本地分支**（蓝，尚未合入目标）/ **未同步本地**（灰）；origin/PR 概念对无 origin 副本不适用。工作副本路径未知（未探测）时全组呈现——远程组按项目源远程判定恒可得，本地组那枚「本地未知」是指路徽章（用一次交付出口动作即有本地视角）。判定来源：远程身份沿镜像 origin 追链取终点——本地路径源的项目会取到工作副本的 origin（如 GitHub），推送/PR 按它判定（物化进工作副本不算推送）；合入基线分支缺省 main（与 merge/pr 出口同源）。判定全部查 git/gh 既有事实（gh PR 状态优先，`ls-remote` / `merge-base` 兜底；web 服务进程需能访问该远程——gh 与网络可达时 PR 徽章才可见），源同步失败、gh 缺失、远程不可达一律如实显示「未知」并在悬停给原因——不猜不造假；交付出口动作完成后自动重拉对账。
- **细节**（折叠）：决策记录（composer 现场构图的产物；直接指定图时如实说明没有）、人工门禁与路由触发记录。

**节点会话**（`…/n/<inst>`）：只读回放该实例里 dsh 智能体的工作过程——记录按用户注意力收敛，呈现正文对话：user 任务与 assistant 回复（assistant 走 markdown 渲染：标题/表格/代码块/列表（含缩进嵌套）/引用/粗体；思考过程折叠可展开），**工具调用不显示**（工具行与无正文的纯工具回合一并折叠，头部注明收敛条数）。运行中的实例走 SSE 增量推送（live），终态走归档全量。**诚实降级**：演示模式（FAKE 桩）节点不产生 dsh 会话；真跑实例若会话档缺失（未产生/被清理）或格式版本不识别，只显示原因不显示内容。会话档读取尊重 `$DSH_HOME`（缺省 `~/.dsh`），web 对其只读。

**实时性**：run 会话与节点会话均 SSE 驱动自动刷新（防抖合并），5s 保险轮询兜底断连；run 终态即停订阅；图工坊会话视图 SSE 快照流（每轮一帧）。

**边界**：web 是呈现面不是机制层——图不可拖拽编辑（构图走图工坊的构图会话），不能干预执行中的节点；**交付出口已界面化**（delivered run 页三动作：同步到本地 / 合并进本地 / 推送并开 PR，语义与 `fetch` / `merge` / `pr` 完全一致，ADR-014/015）；**项目注册已界面化**（侧栏「＋ 添加项目」，服务端代为执行 CLI `init`；目录选择与 Git URL 手填双形态——URL 形态经服务端前缀白名单判定并拒绝内嵌凭据，确认文案显式登记信任，ADR-021）；`presets install` / `gc` 仍走 CLI。

## 命令参考

usage 行即源码原文；缺必填参数时 CLI 打印同一行并退出 2；`<cmd> -h` 打印该命令的单命令帮助（含 usage 行与说明，退出码 0）。

### init

```
usage: init <git-url|本地路径> [--name <slug>] [--home <dir>]
```

注册项目：把源仓克隆为 `<home>/projects/<slug>/repo.git`（bare）。源可以是本地路径或 git URL（`https://`、`git@`、`ssh://`、`file://`）；本地源必须是已有 git 仓库。`--name` 缺省取路径/URL 尾段去 `.git`。

- 输出 `project:` / `repo:` / `base:` 三行；base 是本次交付的起点 commit。
- 源仓未提交变更会列警告清单（默认不参与交付）。
- 基座仓自动写提交身份 `dsh-orchestra <orchestra@local>`，不依赖你的全局 git 配置。
- init 之后基座仓会在**每次 run 启动前自动从源同步**（`git fetch origin`，本地路径源零成本；URL 源失败诚实报错）——基线永远是源仓库当前状态，本地新提交/新分支无需手动 push 进基座仓。
- 不 `init` 也能直接 `run --source <本地路径>` 隐式注册（URL 源必须先 `init`）。

### projects

```
usage: projects [--home <dir>]
```

只读，列全部已注册项目，每项目一行，按最近活跃排序（最新 run id 降序；无 run 的排最后按 slug）：

```
demo    /home/user/proj            12 runs  latest rmtmgg0ou1kyp delivered
webapp  git@github.com:acme/w.git   3 runs  latest rmtxxxx1234 awaiting-confirm
old     /home/user/legacy           0 runs  —
```

- slug 来自 `<home>/projects/` 目录名；source = 镜像仓 `repo.git` 的 origin remote（init 时记录的本地路径或 git URL；empty 入口项目无 origin 显示 `—`，remote 不可读显示「未知」，不猜）；
- runs = `events/*.jsonl` 计数；latest = 最新 run 的 fold 状态（与 `status` 同一推导路径），无 run 显示 `—`。
- 用途：跨项目概览与 slug 找回的 CLI 读口（web 侧栏「进行中」组的对偶）——跨会话恢复时按 source 匹配工作目录即可定位项目。

### presets install

```
usage: presets install [--home <dir>] [--presets <src-dir>]
```

把随包 `presets/` 8 个模板整目录复制到 `<home>/presets/`（先清空旧副本，幂等），并写 dsh 运行资产：

- `<home>/dsh/settings.yaml`：冒烟档模型选择（凭据仍在 `~/.dsh` 原位）；
- `<home>/dsh/model.patch.yml`：把 dsh settings 文档指向 orchestra 自有副本的 patch；
- 顺带装配 orchestra-node profile 到 `$DSH_HOME/profiles/orchestra-node`（pnpm link 到随包插件，最多 180s）；失败仅警告，保持黑盒模式。

`--presets <src-dir>` 在这里是**安装源**目录覆盖（默认随包 `presets/`）。输出 `installed:` / `presets:` / `model patch:` / `node profile:` 四行。

### run

```
usage: run --project <slug> --task <text> [--source <path>] [--graph <name|path>] [--base <ref>] [--budget <tokens>] [--fake] [--inject <node>=<mode>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<off|high|max>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--jobs N] [--no-plugin] [--home <dir>] [--presets <dir>]
```

| 选项 | 说明 |
|---|---|
| `--project` / `--task` | 必填。task 是任务原文，会作为节点任务文本送达各节点。 |
| `--source` | 项目不存在时的隐式注册源（仅本地路径）。 |
| `--graph` | 图选择（见下）。缺省 = 内置 `compose` 两段式。 |
| `--base` | 起点分支 / commit（rev-parse 可解析即可，含内部 `run/<id>/mainline`——叠加交付链）。**缺省 = main（ADR-015 显式缺省，不是隐形协议）**：解析结果随启动行 `base: <ref>@<sha10>` 打印，镜像无 main（源仓无 main / 仓库为空）且未显式指定时诚实拒绝。**每次 run 启动前先从源同步镜像**——本地路径源写你本地当前分支名即可拿到最新 tip；基线 commit 钉进 `run_started` 事件，resume/confirm 不受后续分支移动影响。 |
| `--budget` | 正整数 token 数。**只是 composer 决策的输入事实，运行时不执法**——真正的墙钟/token 上限在每个 preset 的 `budget:` 段。 |
| `--node-model` | **节点级模型覆盖（ADR-016 修订二）**：`<节点>=<provider>/<型号>[,...]`，直选具体型号，值域 = **dsh 环境聚合目录**（与 dsh web 模型列表同源：deepseek-official + 你 settings 里配置的 llm-pi-ai providers 等），如 `zai-coding-cn/glm-4.7`。未覆盖节点走「节点默认型号（preset `model:` 声明）或全局缺省档（flash）」；spawn 时生成实例 settings 文档（**你 dsh settings 的其余段全量透传**——llm-pi-ai 等插件配置随之生效）+ patch。型号选择自由，**唯一约束 = 能力拦截（ADR-016 修订四）**：preset 声明 `model_requires: [vision]` 的节点（如 ux-eval），有效型号（覆盖 ?? 节点默认 ?? 全局缺省）在目录内可解析且**无 image 输入声明**时发起即拒（dsh 运行时本就拒图，拦截只是把它提前到发起时刻）；型号不在目录内 = 无声明事实，放行并提示。想让某 vision 型号可选且被正确判定，在 dsh settings 里为它声明 `inputModalities`/`input`（dsh web 设置面同款）。**要求显式 `--graph`**；节点名须在图中、未知型号诚实拒绝。覆盖记入 `run_started`，resume/confirm 从日志回放。 |
| `--node-effort` | **节点级思考深度覆盖（ADR-016 修订）**：`<节点>=<off\|high\|max>[,...]`（dsh reasoningEffort 词汇，缺省 high）。约束同 `--node-model`。 |
| `--node-budget` | **节点级 token 上限覆盖（ADR-016）**：`<节点>=<正整数>[,...]`，替换该节点 `budget.max_tokens` 进入预算执法（软线 80% 收尾注入 / 硬限 cancel，机制不变）；max_attempts 不覆盖。约束同 `--node-model`（显式 `--graph`、节点名在图中）。 |
| `--node-time` | **节点级墙钟时限覆盖（ADR-016 修订三）**：`<节点>=<正整数秒>[,...]`，替换该节点 `budget.wall_clock_s`（到点 SIGTERM→宽限→SIGKILL 序列不变）。任务难时单独放宽某节点时限用，如 `dev=3600`。约束同 `--node-model`（显式 `--graph`、节点名在图中）；覆盖记入 `run_started`，resume/confirm 从日志回放。 |
| `--fake` | 桩执行（离线、不耗 token）。run 级身份：记入 `run_started` 事件，后续 `resume`/`confirm` 缺省跟随（见下）。 |
| `--inject` | 故障注入，必须伴随 `--fake`，见[高级](#高级故障注入-inject)。 |
| `--jobs` | 并发槽位。缺省 = `max(1, min(8, 总内存/2/300MB, CPU数-1))`。 |
| `--no-plugin` | 强制黑盒模式（不用节点代理插件）。 |
| `--presets` | preset 注册表目录（默认 `<home>/presets`）。 |

`--graph` 解析语义：**参数值是存在的文件路径就按路径加载，否则按图名解析（注册处 `<home>/graphs/` → 内置图，同一套语义）**——裸名取最高版本（`dev-flow`）、`@1.x` 区间内最高（`dev-flow@1.x`）、`@1.0.0` 精确。注册图与内置图走同一条加载与静态验证路径；同名同时出现在两处会以解析歧义如实报错（不静默择一）。自定义图用 `graphs register` 命名注册后即可按名引用。

结束时打印终态与 `mainline`、`run` id；`delivered` 退出 0，`failed` 退出 1，门禁暂停（`awaiting-confirm`）退出 0。

### resume

```
usage: resume --project <slug> --run <id> [--graph <name|path>] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]
```

续跑未终态的 run（中断、崩溃、断电后）。图回查优先级：显式 `--graph` > 采纳图制品（compose 两段式冻结的现场图，从 run 登记树重载）> 日志里的 graph id 回查注册处/内置（已注册的自定义图免重传；未注册的临时路径图会要求重传 `--graph` 或先 `graphs register`）。

执行身份缺省跟随：`--fake` 启动的 run，resume 不带 `--fake` 也以桩续跑（会打一行「fake 身份跟随」提示，此态下 `--inject` 合法）；真跑 run 同理按真跑续跑。旧版本启动的 run（`run_started` 未记录身份）按真跑处理并提示——若原为 `--fake` run 请显式传 `--fake`。

中断时还在跑的实例（孤儿 attempt）统一按 crash 收敛——有 crash 重试额度的节点自动重试，无额度的按诚实地板判死。对已终态 run 幂等：直接返回既有终态。

### confirm

```
usage: confirm --project <slug> --run <id> [--abort] [--graph <name|path>] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]
```

人工门禁的处置：

- 不带 `--abort`：放行并续跑（与 `resume` 同一条续跑路径——刻意动作即确认；执行身份同样缺省跟随 `run_started` 记录，`--fake` run 忘带旗标不会再以真节点收尾）。
- `--abort`：显式放弃，run 终态 `aborted`（主动放弃 ≠ 失败），退出码 0；下游节点不再执行。

对已终态 run 幂等。

### stop

```
usage: stop --project <slug> --run <id> [--home <dir>]
```

运行中 run 的停止入口——Ctrl+C 语义的命令化（design §6.12）：**生命周期信号转发，非写者**（不取写者锁、不改图与参数）。web 发起的 run 无终端可 Ctrl+C，stop 是运行中任务的合法中断入口。

- 读锁探活：supervisor 活着 → 发 SIGINT 优雅关闭（终止在跑进程组）→ 等退出后如实报告。run **驻留非终态**：后续 `resume` 续跑，或 `confirm --abort` 放弃（对非门禁的非终态 run 同样合法）。
- 无 supervisor：已终态幂等返回既有终态；崩溃遗留（锁残留 pid 已亡）诚实报告状态与下一步。
- 30 秒内未退出 → 提示稍后重试 `stop` 或手工处置（`kill <pid>`），退出码 1。

### status

```
usage: status --project <slug> [--run <id>] [--home <dir>]
```

不带 `--run`：列项目全部 run（新在前），行格式：

```
<run-id>  <图>  <状态>  <完成>/<总数> inst  [⏸门禁待确认][⚠N 在跑未收敛]  「任务截断24字」
```

带 `--run`：逐实例 `phase (attempt N) [分支] ⚡用量`，run 级 token 合计、路由记录（`routed …`）、门禁（`gate …`）、`terminal:` 与 `mainline:`。例：

```
run rmtmgg0ou1kyp graph single@1.0.0 — delivered
  compose-1: succeeded (attempt 1) [run/rmtmgg0ou1kyp/compose-1]
  deliver-1: succeeded (attempt 1) [run/rmtmgg0ou1kyp/deliver-1]
terminal: delivered — 图 single@1.0.0 全部 1 个节点成功交付
mainline: refs/heads/run/rmtmgg0ou1kyp/mainline@ba16ec0f8b…
```

### report

```
usage: report --project <slug> --run <id> [--home <dir>]
```

交付报告 / 失败归因的可读文案（纯读侧，不改任何状态）：头部（任务、图、状态、总时长、图采纳、**路由决策**——composer 决策记录的选中形态、三维理由、否决项，从 run 登记树制品读出）、**规格对账**（需求制品 `spec.md` 的任务原文对账表与歧义假设两节原文，ADR-027——需求节点登记后即可读，发车方据此判断要不要停）、**解决思路**（生产者节点的 `approach.md` 首行摘要与登记树指针——人审判断交付合理性的依据；另上浮「歧义解读」「已知限制」两节原文）、**验证结论**（每个验证节点的 verdict + summary 原文，其下逐条验收计数、失败明细、**保留项**（报而不红）与**未验证项**——带保留的 green 不等于全绿；单发验证 `verify-single` 的结论同在此节，verdict 不执法只呈现）、节点时间线（每次尝试的 ✓交付 / ✗失败类别 / 制品清单）、制品树与逐件溯源、token 成本、路由记录、失败归因（composer 选中单节点图后诚实失败时附**重跑建议**：以显式图 `--graph code-loop` 重跑是误路由唯一补救）；未终态时提示可 `resume`。

### fetch

```
usage: fetch --project <slug> --into <本地仓库路径> [--run <id>] [--home <dir>]
```

**物化**（ADR-015）：把 run 的 mainline 写成你工作副本的**同名分支** `run/<id>/mainline`——只写运行时命名空间，你的当前分支与工作区零触碰；分支起点即 run 基线，分叉结构上不可能。同名分支已被你移动/改写时诚实拒绝不覆盖（重置：`git branch -f run/<id>/mainline <sha>`）。`--run` 缺省取最新 delivered run；只认 delivered（未交付的没有可集成的 mainline）。集成决策（合到哪、怎么合）完全归你——`merge` / `pr` 出口，或自行 git。**web 端 delivered run 页「同步到本地」按钮即此命令**（目标推导：本地源项目零输入直达源仓库；远程源界面填一次并按项目记忆）。

### merge

```
usage: merge --project <slug> --into <本地仓库路径> [--run <id>] [--branch main] [--home <dir>]
```

**本地集成出口**：物化 + 按你工作副本**有无 `origin` 分流**（ADR-018）：

- **无 `origin`（纯本地仓库）**：合入**目标分支（缺省 main，`--branch` 可选）**——缺省与 run 的 base 缺省同源对偶（run 从 main 起跑 → 交付合回 main），不借道你当前所在的分支；目标非当前检出分支时先 `git checkout <目标>`（检出成功后驻留目标分支），再 `git merge --no-ff`——合并提交即集成线（可整体 `git revert -m 1`）。目标分支不存在时诚实报错。纯本地只有一个 main，合入 main 本身就是集成的完成。
- **有 `origin`（维护远程、走 PR 工作流）**：方向反转——检出 `run/<id>/mainline`，把**本地 main 合进 run 分支**（合并提交 `orchestra: merge main into run <id>`，零网络），测试集成在 run 分支上进行；**本地 main 不再被此命令写入**——它从此只由「远程 PR 合入 + `git pull --ff-only`」更新（本地与远程两个 main 都可写 = 同一份内容合并两次、SHA 必不相同，分叉是结构性必然）。收尾提示：测试通过后走 `pr` 出口推送开 PR；本地 main 落后 `origin/main` 时提示先 `git pull --ff-only` 再集成。`main` 分支不存在时跳过合入步不挡路（run 分支即最新状态）。
- **逃逸口**：有 `origin` 时显式 `--branch` 尊重你的指令走上一条旧形态，但输出警示——此路径会产生不同 SHA 的双合并、本地 main 与 origin/main 分叉，对齐命令 = `git fetch origin && git reset --hard origin/main`（注意先处理未提交改动）。

两形态共同口径：检出被本地未提交变更挡路 = 诚实停摆给指引（退出码 1）；幂等（已在历史内 = 已是最新，退出 0）；冲突 = `merge --abort` 回滚 + 手工指引诚实停摆（不代决）。**web 端按钮随分流**：无 origin 形态为「合并进 main」钮（旁 `▾` 展开分支清单可改目标）；有 origin 形态为「检出测试分支」单钮（动作恒定：检出 run 分支并把 main 合进来，main 不会被写入——无可选项，动作详情在悬停与反馈条里，测试通过后推送并开 PR）。

### pr

```
usage: pr --project <slug> [--into <本地仓库路径>] [--run <id>] [--base main] [--gh <path>] [--home <dir>]
```

**托管集成出口，按项目源形态分流（ADR-022）**：

- **URL 源项目（镜像 origin 即托管仓）——镜像直推，免 `--into`**：`git push origin run/<id>/mainline` 直接从镜像仓发起（分支落托管仓即物化；`fetch` 同步到本地降为可选出口），随后 `gh pr create --repo <owner/name> --base <main> --head run/<id>/mainline`。显式传 `--into` 会被拒绝（该形态不需要也不接受副本）。
- **本地路径源项目——现形态**：物化 + 从 `--into` 副本 `git push origin` + 副本内 `gh pr create`。

推远程只发生在此显式命令内（「明示才推」）。两形态共同护栏：`gh` 前置检查**先于推送**（缺 gh 不推、不开 PR，避免悬置分支）；无 origin / 推送失败 / 建 PR 失败（如同 head 的 PR 已存在、凭据/网络）/ URL 源镜像 origin 非 GitHub 形态（自建 GitLab、file:// 等）= 诚实报错并给出等价手工命令，退出码 1。推送前刷新对基线的视角（副本形态 = fetch origin；直推形态 = 源同步镜像），run 基线落后 `<base>` 时给警示不阻断（冲突在 PR 层消化）。`--base` 缺省 main；`--gh` 覆盖 gh 可执行路径（或环境变量 `DSH_ORCHESTRA_GH`）。**web 端「推送并开 PR」按钮即此命令**（URL 源项目免路径直达；gh 可执行继承运行 `web` 的环境）。

与 merge 出口的分流（ADR-018）配套：有 origin 仓库的推荐闭环 = `merge`（测试集成在 run 分支）→ `pr`（推送并开 PR）→ GitHub 合入后 `git pull --ff-only` 更新本地 main——全程无分叉。

### gc

```
usage: gc --project <slug> [--dry-run] [--cache-limit <MiB>] [--home <dir>]
```

四层回收，逐项打印「将回收 / 保留（原因）」：

1. **worktree**：终态 run 的执行 worktree；
2. **ref**：成功 run 长期保留 `mainline` 与 `artifacts`（交付历史/证据），回收实例分支；失败/aborted run 的 ref 全量保留最近 5 个；
3. **缓存**：`<home>/caches/` LRU，默认限额 10 GiB（`--cache-limit` 单位 MiB）；
4. **镜像**：docker 镜像中只回收带 `org.dsh-orchestra.run` label 的（deploy 节点的构建产物按此契约登记）。

`--dry-run` 只报不动；实清后跑 `git gc --prune=now` 压实对象库。

### graphs

```
usage: graphs list [--home <dir>]
usage: graphs register <file.yml> [--home <dir>] [--presets <dir>]
usage: graphs save --project <slug> --run <id> [--home <dir>] [--presets <dir>]
```

图注册处 `<home>/graphs/` 的清单读口与写入口（删除 = 删文件）：

- `list`：只读，列注册图与内置图（**并列枚举**，同名多目录都列出、来源标签区分——与解析的「不遮蔽」纪律一致），每行 `name@version  来源  N 节点  [⏸门禁]  description`。节点数/门禁/description 从图文件 YAML 元数据读取（description 缺席则空；YAML 解析失败的行如实标注，合法性归 loader 单点裁决——list 不做静态验证）。
- `register`：把本地图文件注册为命名资产——过与运行时完全相同的静态验证 → 内置名保留（`compose`/`dev-flow` 等 name 级保留字，不论版本都拒）→ 同 id 拒重名（同内容重复注册幂等跳过；异内容拒绝，提示改版本或先删文件）→ 原样字节写入 `<home>/graphs/<名>@<版本>.yml`。注册后 `--graph <名>` 按名引用、resume/confirm 自动回查、web 图库可预览与一键发起。
- `save`：把 compose 两段式 run 采纳的图制品沉淀为命名资产（composer 现场构图的可复用化）——从 run 登记树读图制品，同样过验证与重名执法；幂等同 register。非 composer 路径或尚未采纳的 run 如实拒绝。web run 详情的「沉淀入图库」按钮即此命令。

### models

```
usage: models [--home <dir>]
```

只读，列 **dsh 环境聚合模型目录**（`--node-model` 的值域，与 dsh web 模型列表同源：deepseek-official 官方目录 + 你 settings 配置的 llm-pi-ai providers 等）。按 provider 分组，每行 `<provider>/<型号>` 复合 id（即 `--node-model` 取值形态），标注全局缺省档与 vision（image 输入声明）：

```
deepseek-official
  deepseek-official/deepseek-v4-flash   （全局缺省档）
  deepseek-official/deepseek-v4-pro
zai-coding-cn
  zai-coding-cn/glm-4.7
  zai-coding-cn/glm-4.7v                · vision
```

- 模型目录聚合自 orchestra-node profile patch（`~/.dsh/profiles/orchestra-node/cordis.patch.yml` 的 `llm-pi-ai`/`llm-deepseek` entry）+ dsh 包内 pi-ai 内置数据（ADR-025：dsh ≥0.2 配置 per-profile，无全局 settings.yaml——在 dsh web 里配的第三方模型属于 web profile，orchestra 读不到，`doctor` 会检测并指路）。
- 全局缺省档取同一 patch 的 `agent-default-model` entry（坏形/缺席回落冒烟档 `deepseek-official/deepseek-v4-flash`）——未被覆盖且无节点默认型号的节点用它。
- 能力 = 声明（ADR-016 修订四）：`· vision` 仅在 patch/目录数据显式声明 image 输入时标注；未声明一律按 text 对待。
- 想让某 vision 型号可选且被正确判定，在 profile patch 里为它声明 `inputModalities`/`input`（dsh web 设置面同款字段）。

### doctor

```
usage: doctor [--verify] [--fix] [--home <dir>]
```

dsh 集成面体检（ADR-025）：dsh 定位与版本窗口（≥0.2）、orchestra-node profile patch 与全局缺省档、模型目录聚合结果、配置矛盾清单（0.1.x 残留 settings / 第三方配置落在其他 profile）、凭据文件原位、pi-ai 数据源。发现红项退出码 1。

- `--verify`：追加换档 patch 生效核验（跑一次 `dsh --dump-config` 文本级比对注入值，秒级、零 token）。
- `--fix`：**配置同步**（ADR-025 修订）——把其他 profile（dsh web 为主阵地）的 llm-pi-ai 配置自动镜像进 orchestra-node patch：provider 字典合并（源覆盖同名、orchestra 特有保留、源删不跟删）、全局档只补缺不覆盖。`presets install` 也会自动做同一同步；在 dsh web 里改过模型配置后跑一次 `doctor --fix` 即可跟上。

### web

```
usage: web [--port <n>] [--home <dir>] [--presets <dir>]
```

起本机 web 界面（见[Web 界面](#web-界面)）：默认端口 8787，仅绑定 `127.0.0.1`。读侧从事件日志 fold（与 status/report 同源；交付报告、制品内容、分支清单为只读端点），节点会话视图另只读 `$DSH_HOME/sessions`（缺省 `~/.dsh`，只读不写）；发起 / 门禁 / resume / 同步到本地（fetch）动作 spawn CLI 子进程——CLI 是唯一写路径。Ctrl-C 优雅关闭——在跑 run 不受影响，重启 web 后可继续查看或 resume。

## 退出码

| 码 | 含义 |
|---|---|
| 0 | `delivered`；`awaiting-confirm`（门禁暂停是预期暂停）；`aborted`；status/report/gc/presets install/init/fetch 物化成功/merge 成功或已是最新/pr 成功开 PR/projects/graphs list/models/--version 与 -v/-h/--help 及 `<cmd> -h`/stop 已停止或状态报告 |
| 1 | `failed`；运行时异常（输出 `error: <原因>`）；merge 冲突停摆（不代决，附手工指引）；pr 缺件/失败停摆（附手工等价命令）；fetch 同名分支冲突拒绝；stop 30 秒内 supervisor 未退出 |
| 2 | usage 错误 / 未知命令（裸跑与未知命令打印使用说明，见引言） |
| 130 / 143 | SIGINT / SIGTERM 中断（run 未终态，可 resume） |

## 内置图

| 名字 | 版本 | 形态 |
|---|---|---|
| `compose` | 1.0.0 | [机制图] 默认路径第一跳：composer 做结构粒度经济决策——不选图时自动走它，无需手动选择 |
| `code-loop` | 1.0.0 | **旗舰**·通用代码交付环：需求 → 实现 ⇄ 独立验证红回环；惰性补丁交付，fetch/merge 即人审点（ADR-024） |
| `code-single` | 1.0.0 | [原子] 单节点直通：generalist 一杆到底（→ `patch`）——影响面小的明确小改动跳过 composer 尽调直通执行（ADR-026） |
| `verify-single` | 1.0.0 | [原子] 单节点独立验证：verifier 按任务书验收标准对验当前检出（→ `test-report`）——verdict 是制品事实不执法，回炉决策权在发起方（ADR-026） |
| `dev-flow` | 1.3.0 | [重型] 完整流水线：需求 → 架构 → 并行编码（fanout）→ 独立验证 → 部署 + 门禁 + 冲突路由——适合大型可分解、需接口先行冻结的任务；常规交付用 code-loop 更经济 |
| `ux-loop` | 1.0.0 | 视觉迭代环：页面改进 ⇄ 模拟用户体验（视觉验收）红回环 + `.dsh/skills/` 经验沉淀 |

### code-loop@1.0.0 细读（旗舰）

```
requirement(req-analyst) → dev(implementer) ⇄ verify(tester)
                              ↑ verdict:red 反馈环(max 3，证据回带 test-report)
```

- **交付环**（ADR-024，M31 实测 gate 通过）：一次轻规格翻译（requirement 产 spec 作为验证判据锚定物）+ 实现 ⇄ 独立验证的红回环——每轮验证即一次计划修正机会，不要求前置完美计划；
- **红回环**：verify 交付 red 时，test-report 证据回带 dev 重修，最多 3 轮；
- **无门禁**：无外部不可逆动作则无门禁位——人审点 = 集成出口（fetch 物化后 merge/pr，PR 形态人审 diff 为闸门）；
- **判据对账**（ADR-027）：req-analyst 的 spec 必带任务原文对账表与歧义假设两节（`report` 的「规格对账」节可读）；tester 以任务原文为上位判据，只在原文要求未满足、交付与原文矛盾（含范围收窄）、验收不过或仓库标准检查（构建 / 既有测试）失败时判红，其余疑点进 test-report 的保留项 / 未验证项（报而不红，`report` 原样上浮）；
- **retry**：dev crash 1 次；verify crash 2 次（ADR-027——验证节点首次尝试的崩溃率高：服务端限流、连接错误、模型吐出格式坏的工具调用参数都会让 dsh 以错误结束整轮；dev 产出已登记，多重试一次只多付一次 verify）。

### dev-flow@1.3.0 细读

```
requirement(req-analyst) → architecture(arch) → coding(coder, fanout=工作包数) → testing(tester) → deploy(deployer)
                                                    ↑ verdict:red 反馈环(max 2) | conflict → resolve(conflict-resolver)
门禁：testing->deploy on manual-confirm
```

- **fanout**：`coding` 按 `architecture` 产出的 `work_packages` 清单展开为并行轨（每轨独立实例、独立分支，合并由流水线负责）；
- **verdict 反馈环**：`testing` 交付 red 时，test-report 证据回带 `coding` 全轨修复，最多 2 轮；
- **conflict 路由**：fan-in 试合并冲突时现场直送 `resolve` 节点解决；
- **人工门禁**：部署前暂停等 `confirm`；
- **retry**：`coding` 2 次（crash/contract），其余节点 crash 1 次。

### ux-loop@1.0.0 细读（视觉迭代环）

```
dev(ux-dev) → ux(ux-eval)
   ↑ verdict:red 反馈环(max 3) · with 回带 screenshot + ux-report
```

- **形态** = 终端验证者 + verdict 红回路由（v1 dev-flow@1.0 原始骨架换预言机）；无人工门禁——交付是惰性补丁分支，`fetch` 时人审页面 diff 与技能 diff；
- **ux-eval**：vision 模型档 + mcp-playwright（浏览器截图看图，模拟用户操作验收）；报告 `ux-report.json` 出 green/red，截图集伴随（`.dsh-outputs/screenshots/` 目录，多张按视图语义命名，至少一张）；服务起不来等 blocked = 非零退出 + stderr 死因（不冒充 red）；
- **经验沉淀**：项目仓库 `.dsh/skills/` 下的技能文件（dsh 原生项目级技能发现，每个节点会话开工自动广告）——ux-eval 是唯一执笔者，沉淀 = **归纳维护**：把实测中可复用的知识融入现有技能（合并去重、按读者的任务组织，不追加「本轮实测」式轮次日志）、失效当场修正、**没有可写的就零提交（稳态安静合法）**；fetch 合入后下个 run 的所有节点自动携带；
- 首条技能建议手写 bootstrap（如「如何构建并启动本项目页面」），之后由环维护。

### code-single@1.0.0 / verify-single@1.0.0 细读（原子图族）

```
code-single:   code(generalist) → patch
verify-single: verify(verifier) → test-report
```

- **原子形态**（ADR-026）：各一个节点，无图内边、无门禁、retry crash 1 次。`code-single` = generalist 一杆到底产 `patch`；`verify-single` = verifier 独立验证产 `test-report`（+ 验证代码 `verify-code` 随制品收集，人审可复核）；
- **直通语义**：显式 `--graph` = 调用方已决策，跳过 composer 尽调（对比缺省两段式先付 800k/1800s 档尽调）——适合调用方（用户或 agent 会话）自己就能判断「结构开销为零最经济」的任务；
- **verify-single 的 verdict 不执法**：单节点图无 failure_routes，green/red 结论是 `test-report` 制品里的事实，run 照常 delivered——回炉、放行还是发散多验证，由发起方读 report 决定（「插件零路由、判断在 supervisor」的会话层版本）；
- **会话层动态派发**：原子图 + `--base` 叠加交付链 = 跨 run 编排的原材料，见[会话层动态派发](#会话层动态派发原子图接力与持环)。

## 内置 preset 一览

| preset | 版本 | 角色 | 消耗 → 产出 | 预算（墙钟 / token） |
|---|---|---|---|---|
| `req-analyst` | 1.2.0 | 需求分析师：通读工作区产需求规格（验收标准 = 逐条可机检清单，ADR-024；附任务原文对账表与歧义假设两节，ADR-027） | — → `spec`（file） | 900s / 600k |
| `implementer` | 1.2.0 | 交付工程师：交付环实现节点（ADR-024），按规格实现，git 提交交付 + test-report 伴随 + 思路制品（固定「歧义解读」「已知限制」两节，ADR-027），红回环按报告修复 | `spec` → `patch`（git）+ test-report | 3600s / 60M，2 attempts |
| `arch` | 1.1.0 | 架构师：冻结共享接口 + 工作包分解（并行分工唯一依据） | `spec` → `arch`（file） | 900s / 600k |
| `coder` | 2.1.0 | 编码工程师：按规格实现，git 提交交付，伴随内环测试报告 | `spec`,`arch` → `patch`（git）+ test-report | 3600s / 60M，2 attempts |
| `tester` | 1.3.0 | 测试工程师：独立验证——任务原文为上位判据，按 spec 验收清单逐条对验并对账原文，仓库标准检查失败即 red，其余疑点进保留项 / 未验证项（报而不红，ADR-027）；green/red 结论（red 是路由事实不是失败）；环境事实纪律：项目级 `.dsh/skills/verify-*.md` 为准不重复试错，新事实经 test-report notes 回写供人审固化 | `spec`,`patch` → `test-report` + `verify-code`（file，验证代码随制品收集——人审可复核） | 3600s / 60M |
| `conflict-resolver` | 1.0.0 | 冲突解决者：在冲突现场解决合并并提交剩余分支 | `patch` → `patch`（git） | 1800s / 1M |
| `deployer` | 1.0.0 | 部署工程师：构建打包 + 部署记录，test-report 非 green 拒部署 | `patch`,`test-report` → `deploy-record`（file） | 1800s / 1M |
| `composer` | 1.0.0 | 组合节点：结构粒度经济决策，产图 + 决策记录 | — → `graph`,`routing-decision`（file） | 1800s / 1M |
| `generalist` | 1.0.0 | 通用交付工程师：单节点图一杆到底 | — → `patch`（git） | 1800s / 1.2M |
| `verifier` | 1.0.0 | 自足验证者：按任务书验收标准独立验证当前检出（单发形态，ADR-026）——与 tester 分工：tester 吃 spec 制品（图内环），verifier 吃任务书 | — → `test-report` + `verify-code`（file，验证代码随制品收集） | 3600s / 60M |
| `ux-dev` | 1.0.0 | 前端体验开发：按视觉验收报告改进页面 | — → `page`（git） | 3600s / 60M |
| `ux-eval` | 1.1.0 | 视觉体验验收（vision 档）：模拟用户操作看图验收 + `.dsh/skills/` 唯一执笔 | `page` → `page`（git 传递）+ `ux-report`,`screenshot`（目录集） | 1800s / 60M |

全部 preset `requires: [dsh]`（`--fake` 模式不消费该检查）。

token 预算口径（ADR-017）：**未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1**——缓存读的边际成本远低于未命中输入，按 0.1 折算使预算贴近真实成本（全额计入曾使长上下文会话的名义用量远超真实消耗）。status/report/web 显示的用量总量同口径（分项中缓存读标注 ×0.1，仍为原始读数）；预算软着陆（80% 注入收尾 / 硬限取消）与显示用同一数字。

## 自建图指南

图是 YAML 数据，顶层只允许六个字段，加载时全量静态验证（preset 版本命中、类型流覆盖、DAG、成环路由必须带反馈预算、环境检查）。**制品契约（输出路径、信道、预算）不在图里声明——它来自 preset 的 `node-spec.yml`**，图只声明节点间的类型流。

最小可用图（单节点，实测 delivered）：

```yaml
graph: spec-only@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
```

字段说明：

```yaml
graph: mygraph@1.0.0        # 必填：<名>@<semver>
description: 一句话写图的用途与适用场景   # 可选人读元数据：图库清单/预览与图下拉悬停展示，不影响执行

nodes:                       # 必填，至少一个
  <节点名>:
    preset: <id | id@1.x | id@1.2.x | id@1.2.3>   # 版本区间，缺省 = 任意已装版本
    consumes: [<制品类型>…]     # 上游需提供的类型
    produces: [<制品类型>…]    # 必填非空
    fanout: { source: <制品类型>, count: <字段名> }  # 可选：按上游制品清单里的字段数展开并行实例

edges:                       # 数据流边；from 可以是数组（fan-in 汇聚）
  - { from: [<a>, <b>], to: <c>, when: verdict:green }   # when 可选出口谓词（verdict:green / verdict:red）
# 静态规则：每条边 from 集合的产出类型并集必须覆盖 to 的 consumes

failure_routes:              # 可选，失败/异常路由
  - { edge: a->b, on: verdict:red | conflict, goto: <节点>, with: [<制品>], max: N }
  - { node: <n>, on: exhausted | kind:<crash|timeout|contract|budget-exhausted>, goto: <节点>, with: […], max: N }
# 成环路由必须带 max（反馈预算）

interrupts:                  # 可选，人工门禁：触发即暂停等 confirm
  - { edge: a->b, on: manual-confirm }    # env-changed 是预留词（当前永假）

retry:                       # 可选，每节点重试额度；on 省略 = 全类别
  <节点名>: { max: 2, on: [crash, timeout, contract, budget-exhausted] }
```

进阶样例（交付环变体：多节点 + 反馈环 + retry，与随包 preset 契约一致——旗舰 code-loop 改名收紧预算的教学版）：

```yaml
graph: review-loop@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  dev: { preset: implementer@1.x, consumes: [spec], produces: [patch] }
  audit: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: dev }
  - { from: [requirement, dev], to: audit }
failure_routes:
  - { edge: dev->audit, on: verdict:red, goto: dev, with: [test-report], max: 1 }
retry:
  dev: { max: 2, on: [crash, timeout] }
```

改动点对照旗舰：反馈预算 max 3→1（验收严的任务收紧回环成本）、retry 扩到 timeout——环形态的旋钮就这两个。注意 `implementer` 的 `consumes` 含 `spec`——自建环若少了 `requirement` 节点会被静态验证拒绝（错误清单会逐条指出：preset 版本未命中 / 类型流缺 `spec`），按清单补节点或调版本即可。旗舰原图见 `graphs/code-loop@1.0.0.yml`；`fanout` 并行声明留给 [重型] 场景自建（参考 `graphs/dev-flow@1.3.0.yml`）；仓库测试里的内联图（`test/gate.test.ts` 等）走 fixtures 注册表（`coder@1.x`），契约以随包 `presets/` 为准。

用法：`dsh-orchestra run --graph /path/to/mygraph.yml …`（存在即按路径加载）。要按名引用：`dsh-orchestra graphs register /path/to/mygraph.yml` 注册进 `<home>/graphs/`，之后 `--graph mygraph` 即可（详见 [graphs](#graphs)）。

## 自建 preset 指南

内置 preset 覆盖「代码交付」的角色谱系（见[内置 preset 一览](#内置-preset-一览)）；要扩场景——新角色、新产出类型（文档、规格、迁移脚本……）——就自建 preset。preset = 一个目录，图节点经 `preset: <id>@<版本区间>` 引用；自建 preset 与内置同权：同一注册表解析、同一静态验证、同一契约收集与预算执法。

### 目录三件套

| 文件 | 必需性 | 作用 |
|---|---|---|
| `node-spec.yml` | **必需** | 契约侧车（身份、制品契约、预算、环境）——注册表唯一读取的文件，图静态验证与运行时执法全以它为准 |
| `preset.yml` | 可选（建议） | 人读元数据：`name`（中文名）+ `description`（一句话职责）——web 节点契约卡「人话行」的数据源；缺席不报错，契约卡按 id 展示 |
| `node.patch.yml` | 真跑必需 | dsh 组装叠加：`system-prompt` 人格 + 工具裁剪清单；真跑 spawn 前逐节点检查（`--fake` 不检查），缺失即拒载 |

### node-spec.yml 字段（闭集，未知字段拒绝）

| 字段 | 必需 | 说明 |
|---|---|---|
| `id` | ✓ | preset id，**必须等于目录名**，词法 `[a-z0-9][a-z0-9-]*` |
| `version` | ✓ | semver `X.Y.Z`——图里 `@1.x` / `@1.2.x` / `@1.2.3` 区间按它命中 |
| `consumes` | — | 消耗的制品类型清单（缺省空） |
| `produces` | ✓ 非空 | 产出的制品类型清单 |
| `outputs` | ✓ | 逐产出类型的收集约定：`{ channel: git }`（实例分支提交即制品，无其他字段）或 `{ channel: file, path: <工作区相对路径> }`（过安全校验：无 `..`/绝对路径/反斜杠）；file 可加 `multiple: true` = 目录形态（顶层常规文件集，不递归）；basename 互相碰撞 / 落在 multiple 目录内 = 拒绝（制品树地址必须唯一） |
| `completion` | ✓ 非空 | 作业指令原文，逐字进节点任务文本——写给节点内模型的完成标准（见下[写好 completion 与人格](#写好-completion-与人格)） |
| `evidence` | — | 证据伴随：`{ <产出类型>: { requires: <outputs 键> } }`——产报告必须连带产出证据（如 ux-eval 报告必伴随截图） |
| `environment` | — | `requires`（PATH 可执行名清单）+ `daemons`（须存活守护进程，run 前探活 `<exe> info`） |
| `budget` | ✓ | `wall_clock_s`（必填正整数秒）+ `max_tokens`（可选，ADR-017 口径：未命中输入 + 输出 + 缓存写 + 缓存读 × 0.1）+ `max_attempts`（仅解析不执法——重试权威在图 `retry`） |
| `model` | — | 节点默认型号 id（ADR-016）；缺席走全局缺省档 |
| `model_requires` | — | 节点所需输入能力，封闭词汇 `[vision]`——发起期对有效型号做 image 声明硬拦截 |

### 最小可用 preset（实测 delivered）

单目录三件套 + 一张单节点图：

```yaml
# <源目录>/doc-writer/node-spec.yml
id: doc-writer
version: 1.0.0
produces: [doc]
outputs:
  doc: { channel: file, path: .dsh-outputs/doc.md }
completion: |-
  通读工作区内的代码与文档，把一份项目结构说明写入 .dsh-outputs/doc.md（Markdown，非空），
  内容至少包含：目录结构一览、各目录职责、从哪里开始读。
  交付 = 把文件写进 .dsh-outputs/ 即完成，不要执行 git commit——收集与登记由运行时负责。
environment:
  requires: [dsh]
budget: { wall_clock_s: 900, max_tokens: 600000 }
```

```yaml
# <源目录>/doc-writer/preset.yml——人读元数据（可选但建议）
name: 文档撰写者
description: 通读工作区产出项目结构说明 doc.md；无执行/网络工具。
```

```yaml
# <源目录>/doc-writer/node.patch.yml——人格 + 工具裁剪（只读型角色按 req-analyst 保守清单）
- id: system-prompt
  config:
    persona: >-
      你是文档撰写者（doc-writer），交付流水线中的文档节点。你独立工作，不向用户提问；
      通过读取工作区文件理解现状，产出结构化文档。你不修改业务代码、不执行命令、不访问网络。
      所有产出必须写入任务文本指定的约定位置，完成后即结束，不要等待反馈。
- id: tool-bash
  disabled: true
- id: tool-pwsh
  disabled: true
- id: tool-web
  disabled: true
# jobs/goal/ralph/workflow/subagent 系列同禁——全量清单直接抄内置 presets/req-analyst/node.patch.yml
```

```yaml
# docs-only.yml——引用它的最小图
graph: docs-only@1.0.0
description: 教学样例：单文档节点一杆到底
nodes:
  writer: { preset: doc-writer@1.x, produces: [doc] }
edges: []
```

```bash
dsh-orchestra run --project demo --source /path/to/repo --task "写一份项目结构说明" \
  --graph /path/to/docs-only.yml --fake --presets <源目录>
# base: main@f80467a235
# delivered: 图 docs-only@1.0.0 全部 1 个节点成功交付
# run: rmw5y38bcky5j
```

`--fake` 桩按 node-spec 输出约定替节点写产物，零 token 全链路验证契约与图；真跑去掉 `--fake`（前置同[命令行模式](#命令行模式)：`presets install`、dsh 在 PATH、凭据在位）。

### 安装：放进注册表

注册表 = `<home>/presets/`（`run --presets <dir>` 可指向别的目录），**一目录一 preset，目录名 = `id`**。两点纪律：

- **`presets install` 先清空注册表再复制随包模板**——自定义 preset 直接放 `<home>/presets/` 会在下次 install 被清掉。耐久做法二选一：
  1. 自定义 preset 源放自己的目录（建议版本控制），每次 install 后重新拷入：`cp -r <源目录>/doc-writer ~/.dsh-orchestra/presets/`；
  2. 维护**合并源目录**（内置模板 + 自定义 preset），一条命令装齐：`presets install --presets <合并源目录>`（install 以该目录为唯一安装源）。
- 注册表下**每个子目录都必须是完整 preset**——缺 `node-spec.yml`、id 与目录名不符、字段不合法，注册表整体加载失败，所有命令当场报错（错误逐条带字段定位，按清单修）。

### 做「验证者」preset（进红回环）

要参与 verdict 红回环（`failure_routes` 的 `on: verdict:red`、边的 `when: verdict:green`），验证报告必须是**单文件 file 信道**输出，且 JSON 顶层带 `"verdict": "green" | "red"` 字段——运行时从该文件读结论（`checks`/`defects` 等其余字段自定）。verdict 载体类型 = 路由 `with` 清单中最后一个属于触发节点 outputs 的类型（静态验证保证存在）。内置参考实现：`tester`（`test-report.json`：verdict + summary + checks 逐条对验，另有可选 `reservations` / `unverified`——报而不红的保留项与未验证项，`report` 原样上浮，ADR-027）与 `ux-eval`（`ux-report.json` + 截图证据伴随）。注意：图未声明任何 verdict 路由而节点交付 red = run 直接判失败——未通过的交付不能按成功处理。

### 写好 completion 与人格

- `completion` 是交付质量的主要杠杆，逐字对照内置 preset 是最快的上手方式。必备要素：产出路径与非空要求、内容结构、verdict 语义（red = 有效交付不是节点失败，仍必须如实写报告）、「交付 = 写进 `.dsh-outputs/` 即完成，不要执行 git commit——沙箱不允许写 git 元数据，commit 必然失败」纪律。
- `node.patch.yml` 人格一句话说清三件事：角色、独立性（不向用户提问）、工具边界；只读分析型按 req-analyst 全禁 bash/pwsh/web，编码型保留 bash/editor 满足内环测试（参考 coder）。

## 中断、恢复与人工门禁

- **Ctrl-C / SIGTERM**：优雅停派发并终止在跑进程组；run 不终态，退出码 130/143。第二次信号立即退出。
- **resume**：`dsh-orchestra resume --project <slug> --run <id>`；中断时在跑的实例按 crash 收敛，有 crash 重试额度的自动重试。图不用重传（compose 采纳图、内置图与已注册的自定义图都能自动回查；未注册且文件已移动的需重传 `--graph`）。
- **人工门禁**：run 打印 `awaiting-confirm`（退出码 0）后停住；`confirm` 放行续跑，`confirm --abort` 显式放弃（终态 `aborted`，退出码 0）。门禁是一次性的：verdict 红重臂后不再重复拦截。

## 产物与目录布局

```
~/.dsh-orchestra/                  # 编排 home（--home 可覆盖）
├── projects/<slug>/
│   ├── repo.git/                  # bare 基座仓（fetch 的来源）
│   ├── events/<run>.jsonl         # 事件日志——状态的唯一事实来源
│   └── worktrees/                 # 节点执行 worktree（run 终态后由 gc 回收）
├── graphs/                        # 图注册处（graphs register / save 写入；--graph 按名引用）
├── presets/                       # preset 注册表（presets install 装入）
├── dsh/                           # settings.yaml + model.patch.yml（编排自有的 dsh 资产）
└── caches/                        # 节点缓存（gc LRU 回收，默认限额 10 GiB）
```

基座仓内的 run 相关 ref：

```
refs/heads/run/<id>/mainline     # 集成线——fetch 拉取的目标
refs/heads/run/<id>/<inst>       # 各节点实例分支（如 coding-i1a1 = fanout 轨 1）
refs/run/<id>/artifacts          # 制品树（file 信道制品 + 溯源，report 的数据源）
```

`status`/`report` 随时可跑（纯读侧，从事件日志推导）；成功 run 的 mainline 与制品树长期保留。

## 故障排查

所有运行时异常统一输出 `error: <原因>` 并退出 1。常见类别：

| 报错 | 含义与处置 |
|---|---|
| `dsh <版本> < 0.2：orchestra 仅支持 dsh ≥0.2…` | dsh 版本窗口拒载（ADR-025）——升级 dsh（`npm install -g @deepseek-ai/dsh@latest`）或降级 dsh-orchestra |
| `检测到 llm-pi-ai 配置在别处…` / `检测到 dsh 0.1.x 时代的 ~/.dsh/settings.yaml` | dsh ≥0.2 配置 per-profile：跑 `presets install` 或 `doctor --fix` 自动把 dsh web 等处的模型配置镜像进 orchestra-node patch（`doctor` 可复检） |
| `preset '<id>' missing node.patch.yml at …; run 'presets install' first` | 真跑前先 `presets install` |
| `preset '<id>' not installed (looked in <dir>)` | 图引用的 preset 不在注册表；`presets install` 或 `--presets` 指向正确目录 |
| `graph <名>@<版本> rejected (N errors): …` | 图静态验证失败，错误全量列出（节点/边定位）：类型流缺口（`type break — …`）、环（`cycle in edges …`）、路由缺 `max`、preset 版本未命中等；按清单修图 |
| `environment requires 'dsh' not found on PATH` | 真跑需要 dsh；或加 `--fake` 离线跑 |
| `environment daemons '<exe>' not alive ('<exe> info' failed) — 启动守护进程后重试` | 图声明的守护进程未运行 |
| `project '<slug>' not initialized at …; pass --source <git-url\|path> or run init first` | 先 `init`（或 run 带 `--source`） |
| `no event log for run '<id>' at <path>` | run id 不属于该项目（`status --project <slug>` 查全部 run id） |
| `run '<id>' used graph '…' which is neither registered nor builtin; …` | resume/confirm 找不到 run 用的自定义图——重传 `--graph`，或先 `graphs register` 注册（之后按 id 自动回查） |
| `project '<slug>' 没有 delivered run——无可拉取的 mainline` | fetch/merge/pr 只认 delivered run |
| `本地分支 run/<id>/mainline 已存在且 tip 不一致…不覆盖` | 你移动过该物化分支——确认废弃可 `git branch -f run/<id>/mainline <sha>` 重置后重试 |
| `镜像中解析不到 main…传 --base <ref> 显式指定起点` | 源仓无 main 分支（或空仓）而 `--base` 未显式指定（ADR-015 缺省 = main 不静默回退） |
| `目标分支 <branch> 在 … 不存在` | merge 的 `--branch` 写了不存在的分支——指定已有分支或先 `git branch <branch> <起点>` |
| `无法切换到 <branch>（本地未提交变更挡路）` | merge 要切到目标分支但工作区不干净——先提交或 stash，再重试或手工 `git checkout <branch> && git merge run/<id>/mainline` |
| `合并没有完成（<target> 与 run/<id>/mainline 冲突）——运行时不代决` | 在 `--into` 里手工 `git merge run/<id>/mainline`，就地解冲突提交 |
| `gh 不可用（不在 PATH…）——不推送、不开 PR` | 装 gh 或用输出里的手工等价命令（`git push` + `gh pr create`）；也可 `--gh <path>` 指定可执行 |
| `节点 '<node>' 第 N 次尝试失败（<kind>）… 按诚实地板判 run 终态失败` | 重试耗尽且图未声明升级路由——不静默降级；看 `report` 的失败归因，修任务或图后重跑 |
| `--inject requires --fake` / `--budget 须为正整数 token 数…` / `bad --inject spec …` | 参数错误，见 usage 行 |
| `--node-model/--node-effort/--node-budget/--node-time 需要显式 --graph…` | 节点级覆盖仅显式选图可用——缺省路径由 composer 现场构图，节点在发起时未定（ADR-016） |
| `未知模型 '<模型>'` / `未知思考深度 '<深度>'` | 模型值域 = `<provider>/<型号>`（dsh 环境聚合目录）；深度 = off/high/max，检查拼写 |
| `节点 '<node>' 声明的默认型号 '…' 不在模型清单…重跑 presets install` | 旧 home 的 preset 未刷新——重跑 `presets install` |
| `节点覆盖引用了图中不存在的节点 '<node>'` | 覆盖键 = 图内节点名，检查拼写（发起表单经图示点击选择不会触发） |
| `git <args> failed (exit N): …` | git 调用失败，附 stderr 尾部；多为源仓状态问题 |

## 高级：故障注入（--inject）

仅 `--fake` 模式下可用，同属开发设施——离线验证图的路由/重试/门禁设计（测试套件同款桩）：

```bash
dsh-orchestra run --project demo --task "…" --fake \
  --inject testing=red-first@2,architecture=arch-plan@3
```

mode 词汇（`@N` 后缀按 mode 含义不同）：`ok`、`crash`、`crash-first`、`timeout`、`contract-missing`、`red-first@N`（红 N 轮再绿）、`red-always`、`fanout-clean`、`fanout-conflict`、`resolve-conflict`、`arch-plan@N`（写 N 个工作包）、`compose-single`、`compose-flow`、`compose-invalid`、`compose-invalid-first`。

## 评估流水线（仓库自带的独立评估器）

评估器在 `eval/`，与产品解耦：只经 CLI 子进程启动产品，只读事件日志与镜像 ref，不 import 产品代码，也不是产品的子命令。
入口 `node eval/cli.ts`（不带参数打印全部用法）。目标是提高交付质量——产出「被证实的改动及证据」，设计见 design ADR-028。

| 想做什么 | 命令 |
|---|---|
| 自检种子集（零 token） | `node eval/cli.ts validate` |
| 备料隔离环境（跑真模型之前一次；零 token） | `node eval/cli.ts isolate` |
| 种子集 × 图，出报告 | `node eval/cli.ts run seeds`（缺省 FAKE 桩；`--real` 真模型，过日限台账） |
| 判据链探针：给定一棵历史交付树，看验证者判什么颜色 | `node eval/cli.ts assets verify` → `node eval/cli.ts run probe --real --graph chain --seed <id>...` |
| 锚点（验收集）：建档、列待办、出工作单、裁决、回放 | `anchors build --home <dir>` · `anchors list --pending` · `anchors worksheet` · `verdict --run <id> --met yes\|partial\|no` · `run anchor --real --anchor <id>` |
| 探针回放重算（零 token）：装配规则改了之后不必重跑模型 | `node eval/cli.ts run probe twin --dir <结果目录>`（同一份验证代码放到验证者当时看到的那棵树上跑一遍，看判色与验证代码对不对得上；带干净孪生树的再对照孪生树；逐条读数落进行里。环境按树自己的锁文件装配，锁文件装不出来时 `--deps-from <工作副本>` 回退） |
| 变异库回放（零 token） | `node eval/cli.ts mutants replay`（同上；断网、HOME / DSH_HOME 重定向） |
| 三级回放前两级补算（零 token）：验证代码在交付原样上一致、在 base 上有测试级失败 | `node eval/cli.ts run levels --dir <结果目录>`（只补没有这一项的行；`--rerun` 连已有的也重算） |
| 从已确认的裁决机械导出检查 | `node eval/cli.ts checks derive` |
| 真实使用回访（只读） | `node eval/cli.ts harvest --home <dir>` |
| 重算报告 | `node eval/cli.ts report --dir <结果目录>`（验收集的质量读数读锚点库里已确认的裁决，`--anchors <dir>` 指定库） |

纪律：

- 真模型消耗受日限台账约束（每日 ≤1 亿 token，按原始口径计——全部原样相加；折算口径只记录），撞服务端限流即停，恢复后带 `--try-resume` 续。
- 三个 home 全隔离；评估器对真实的 `~/.dsh` 与 `~/.dsh-orchestra` 只读。评估器在检出树里起的进程（装配、验证代码回放、隐藏检查）一律 `HOME` / `DSH_HOME` 指进工作目录——不靠被验的代码自觉。
- 锚点库、资产库与结果目录都在仓库外（`~/.dsh-orchestra-eval/`），因为它们含有你仓库的内容。
- 验收集的质量读数只来自你的裁决；自动推断的处置只是提案。

加题见 `eval/seeds/README.md`；第一次评估的读数与怎么读它在 `docs/eval-e1-report.md`。
