# dsh-orchestra

AI 端到端交付运行时：以 dsh preset 为唯一节点形态，用「制品契约 + git 统一基座 + 薄运行时」把不可靠的智能单元组装成可保证交付质量的图系统。

你把一个任务交给它，它把任务组织成一张交付环（需求 → 实现 ⇄ 独立验证的红回环——验证不过关带着证据回炉重修；小任务收敛为单节点一杆到底，大型可分解任务走带并行轨的重型流水线），逐节点执行、按契约收集制品、合并成集成线，最后把交付主线物化进你的仓库（`run/<id>/mainline` 同名分支，本地 `merge` 或 `pr` 合入 main——每次交付是可整体回退的集成单元）。节点输出走文件与 git 提交（不是解析模型 stdout），状态由事件日志推导——交付质量由结构保证，不靠运气。

## ▶ 90s 看懂 dsh-orchestra

https://github.com/user-attachments/assets/76bb2f71-7016-4954-9732-47dc5acf6dd6

- npm 包：`@lihangcz/dsh-orchestra`，安装后可执行名为 `dsh-orchestra`
- 当前版本 0.0.x（早期阶段）：命令面已稳定，文档见 [docs/usage.md](docs/usage.md)
- 许可证：Apache-2.0（见 [LICENSE](LICENSE)）

## 什么时候用它

判断法则一句话：**值得开一个 PR 的变更，才值得走流水线**。

| 场景 | 用不用 |
|---|---|
| 功能 / 修复 / 重构交付，要独立验证证据与可整体回退的集成单元 | ✅ `code-loop`（旗舰交付环：需求 → 实现 ⇄ 独立验证红回环） |
| 影响面小的明确小改动，要隔离执行（不占当前工作区、不阻塞并行任务） | ✅ `code-single`（原子单节点直通，跳过 composer 尽调；要独立验证补一跳 `verify-single`） |
| 会话层分步交付：coding 与验证轮间要人工/agent 判断、逐轮审计或发散多验证 | ✅ 原子图 + `--base` 叠加交付链接力（verdict 决策在发起方，ADR-026） |
| 大型可分解任务（多模块 / 多页面），要并行推进 | ✅ `dev-flow`（架构冻结接口 → fanout 并行编码 → 部署前人工门禁） |
| 前端页面改进，要视觉验收 | ✅ `ux-loop`（vision 模型浏览器截图验收 + 经验沉淀） |
| 规模不确定 / 探索性任务 | ✅ 不选图缺省走 compose——composer 现场权衡结构粒度 |
| 无人值守过夜交付（run 10min–1h+） | ✅ 验证红自动回炉收敛、崩溃可 resume、门禁驻留可放行 |
| 分钟级微变更（热修、随手改） | ❌ 就地直接改更快 |
| 问答 / 调研 / 代码审阅（不产出代码变更） | ❌ 直接问你的 agent，不必过流水线 |
| 非 git 仓库 / 无 commit 基线 | ❌ 结构上不可交付——任务只认已提交内容 |

## 前置条件

| 依赖 | 要求 | 用途 |
|---|---|---|
| Node.js | ≥ 24 | 运行时 |
| git | 在 PATH | 项目基座与代码制品信道 |
| dsh | 在 PATH | 节点智能体的运行底座（要求 ≥ 0.2） |
| pnpm | 可选 | 节点代理增强模式（插件已随包，pnpm 仅用于 profile 装配）；缺失自动降级黑盒模式，不影响交付 |
| docker | 可选 | 仅 `gc` 的镜像回收 |

## 安装

```bash
npm install -g @lihangcz/dsh-orchestra
```

## 快速上手（Web 模式）

终端三步引导（安装、装 preset、注册项目），其余在浏览器里完成——发起、图监督、门禁放行、制品审阅（以下输出为实测）：

```bash
npm install -g @lihangcz/dsh-orchestra
dsh-orchestra presets install          # 内置 preset（10 个）；模型配置在 dsh profile patch（要求 dsh ≥0.2，凭据沿用 ~/.dsh 原位）
dsh-orchestra init /path/to/your-repo --name demo
dsh-orchestra web
# web: http://127.0.0.1:8787（Ctrl-C 停止；在跑 run 不受影响，可 resume）
```

浏览器里的第一次任务（真跑，耗真实 token）：工作台发起表单 → 图选 `code-loop`（旗舰交付环：需求 → 实现 ⇄ 独立验证；内嵌图示随之展开，点击节点可按需改模型、思考深度与 token 上限，不动 = 跟随缺省）、起点分支缺省 main → 提交后实时图监督、节点会话回放 → 终态 delivered 后制品审阅（验证结论角标答方向、节点注意力卡答内容——逐条验收明细、保留项与未验证项也在卡上，带保留的 green 不等于全绿）。最后取回交付：`dsh-orchestra fetch --project demo --into /path/to/your-repo`（物化为同名分支 `run/<id>/mainline`，不碰你的当前分支）→ `merge`（本地 `--no-ff` 合入 main，可整体 revert）或 `pr`（push + 开 PR 合入远程 main）。

## 命令行模式

CLI 与 web 同一运行时、同一命令面。直跑旗舰交付环（需求 → 实现 ⇄ 独立验证红回环；节点是真实 dsh preset。要求 dsh ≥0.2（ADR-025），模型配置读 `~/.dsh/profiles/orchestra-node/cordis.patch.yml`，凭据沿用 `~/.dsh` 原位；环境异常时 `dsh-orchestra doctor` 体检指路）：

```bash
dsh-orchestra run --project demo --task "实现用户登录接口" --graph code-loop
# 验证红则自动回炉重修（最多 3 轮），绿即交付：
# delivered: 图 code-loop@1.0.0 全部 3 个节点成功交付
# run: <run-id>
```

[重型] `dev-flow`（需求 → 架构 → 并行编码 → 部署）适合大型可分解任务——它带部署前人工门禁，跑到门禁会暂停等 `confirm` 放行（或 `confirm --abort` 显式放弃），见 [docs/usage.md](docs/usage.md) 的「中断、恢复与人工门禁」。

不传 `--graph` 时默认走 compose 两段式：composer 节点权衡「token 成本 × 失败面 × 归因难度」，在单节点图、内置图、现场构图之间做结构粒度决策。

## Web 界面

`dsh-orchestra web` 起本机图形操作面（仅绑定 `127.0.0.1:8787`），dsh web 同构的工作区式壳层。落地页 = **工作台**：发起表单常驻页首（hero 形态：项目/图/起点分支三个 pill chip + 任务输入卡；选具体图后内嵌**图配置面板**——分层图示标注各节点实际会用的模型，点击节点可覆盖**模型**（按 provider 分组列出 dsh 环境实际可用的全部型号——与 dsh web 同源，如 deepseek 与 zai-coding-cn 各系；带 image 输入声明的型号标 `· vision`，preset 声明 `model_requires: [vision]` 的节点选了无声明型号会即时警示并在发起时硬拦截——ADR-016 修订四）、**思考深度**（off/high/max）、**token 上限**与**时限**（秒，任务难时单独放宽墙钟），对应 CLI `--node-model` / `--node-effort` / `--node-budget` / `--node-time`；web 发起缺省真跑），「等待确认」区对停在门禁的 run 行内直接放行/放弃，进行中与最近 run（失败红标）一屏可见；侧栏「进行中」组跨项目置顶活跃 run，项目按最近活跃排序。run 会话 = 可交互的冻结图监督——布局随状态重排（失败 = 死因置顶、成功 = 制品打头、运行中 = 图打头；放行/放弃/resume 常驻内容头），分层布局 + 执行叠加（节点着色、fanout 轨数、门禁徽标、路由回边），点击节点看实例明细（attempt / 轨 / 相位 / token）与**节点契约**（能做什么、产出什么：一句话人话描述 + 产出信道 + 深折叠的完成标准指令原文），并可直接点开**节点会话**只读回放该实例里智能体的工作过程（聊天气泡 + markdown，运行中 SSE 实时 / 终态归档全量）；制品树带溯源与内容查看（截图等图片制品按图片渲染）。**交付出口闭环**：delivered run 页有「交付报告」折叠块（= CLI `report` 同一文案）与**交付出口三动作**——同步到本地（= `fetch`：物化 `run/<id>/mainline` 同名分支，当前分支零触碰）、合并进本地（= `merge`：`--no-ff` 合入检出分支，冲突停摆给手工指引不代决）、推送并开 PR（= `pr`：push + `gh pr create`）——决策信息与决策动作同在浏览器，不用回终端。**图库**视图（`#/graphs`）并列浏览注册图与内置图（结构预览 + 节点契约卡 + 一键发起），compose 两段式 run 的采纳图可一键沉淀入注册处。**图工坊**（`#/studio`）聊天式构图：图画布占主列（验证徽标 + 定稿按钮挂画布头），聊天退窄侧列，每轮图工件过与运行时完全相同的静态验证（绿/红徽标），定稿命名入图库。详见 [docs/usage.md](docs/usage.md) 的「Web 界面」章节。

## 命令一览

| 命令 | 用途 |
|---|---|
| `init <git-url\|本地路径>` | 注册项目（建立 bare 基座仓） |
| `projects` | 列全部已注册项目（slug、源、run 数、最新状态——slug 找回与跨项目概览读口） |
| `presets install` | 安装内置 preset 与模型配置 |
| `run --project --task` | 跑一个任务（默认 compose 两段式，可 `--graph` 指定、`--base` 选起点分支） |
| `resume --project --run` | 续跑被中断的 run（孤儿尝试按 crash 收敛） |
| `confirm --project --run` | 人工门禁放行续跑；`--abort` 显式放弃 |
| `stop --project --run` | 停止运行中的 run（Ctrl+C 语义命令化；run 驻留非终态，可 resume / confirm --abort） |
| `status --project [--run]` | 列项目全部 run / 看单个 run 逐节点状态 |
| `report --project --run` | 交付报告（时间线、制品树与溯源、token 成本、路由决策、失败归因与误路由重跑建议） |
| `fetch --project --into` | 把 run 的 mainline **物化**为工作副本同名分支 `run/<id>/mainline`（当前分支零触碰；web 端同语义按钮） |
| `merge --project --into` | 本地集成出口：物化 + `--no-ff` 合入目标分支（缺省 main；冲突停摆不代决；web 可展开分支清单改目标） |
| `pr --project --into` | 托管集成出口：物化 + push origin + `gh pr create --base main`（缺件给手工等价命令） |
| `gc --project` | 回收 worktree / ref / 缓存 / 镜像（`--dry-run` 先行） |
| `graphs list\|register\|save` | 图注册处：列可用图（内置 + 注册，含节点数/门禁/description）/ 注册本地图 / 沉淀 run 采纳图（`<home>/graphs/` 命名资产） |
| `models` | 列 dsh 环境聚合模型目录（`--node-model` 值域，provider 分组 + 全局缺省档/vision 标注） |
| `doctor` | dsh 集成面体检（版本窗口 / 配置矛盾 / 凭据；`--verify` 核验换档，`--fix` 配置同步） |
| `web` | 本机图形界面（工作台落地页 + 工作区栏 + 交互图监督 + 节点会话回放 + 图库 + 门禁交互 + 制品审阅 + 交付报告/交付出口三动作） |

帮助与版本：`dsh-orchestra -h`（或 `--help`）打印使用说明；`-v` / `--version` 打印版本；`<cmd> -h` 查看单命令用法。

各命令的完整参数、默认值、退出码与故障排查见 **[docs/usage.md](docs/usage.md)**。

## 作为 agent 插件使用

`plugins/` 目录是一个自包含插件市场，**快照自动发布**到公开仓 [yiwufen/dsh-orchestra-plugins](https://github.com/yiwufen/dsh-orchestra-plugins)（本仓为唯一源）——装上后你的 agent（Claude Code / Codex / ZCode / dsh）获得 dsh-orchestra 操作手册 skill（仅显式委托触发：发车单确认、通知驱动监控、门禁与集成授权）：

```bash
# Claude Code（Codex desktop 兼容同一份清单）
/plugin marketplace add yiwufen/dsh-orchestra-plugins

# Codex CLI（浏览器：codex /plugins）
codex plugin marketplace add yiwufen/dsh-orchestra-plugins

# ZCode：Plugin Marketplace → Add → 粘贴 yiwufen/dsh-orchestra-plugins 仓库地址

# dsh（委托操作面原生插件，git 子路径安装；<profile> = 你启动会话用的 profile 名，如 web）
dsh plugin --profile <profile> add github:yiwufen/dsh-orchestra-plugins#path:plugins/dsh-delegate
```

dsh 形态把 skill 注册进 dsh 会话目录（`ctx.skills.register`），触发语义与其余宿主同一单源；防递归三道闸（节点 spawn env 恒注入 `ORCH_NODE`、前言红线行、doctor 对账）使 orchestra 节点侧永不触发，详见 [plugins/README.md](plugins/README.md)。

前置：`dsh-orchestra` CLI ≥ 0.7.0（`npm i -g @lihangcz/dsh-orchestra`；skill 发车前会探测并征得同意后安装/升级；与 plugins/README 门槛口径同值）。本仓未公开，`plugins/**` 变更合入 main 即自动同步公开市场仓（workflow：plugins-marketplace）。

## 文档

- [docs/usage.md](docs/usage.md) — 用户手册（命令参考、内置图与 preset、自建图指南）
- [docs/design.md](docs/design.md) — 现行设计与[架构决策](docs/adr/README.md)
- [docs/implementation.md](docs/implementation.md) — 模块与实现约束，附[实测索引](docs/archive/experiments/README.md)
- [docs/roadmap.md](docs/roadmap.md) — 当前任务、验收条件与待决项
- [docs/usage.md § 评估流水线](docs/usage.md) — 仓库自带的独立评估器（`node eval/cli.ts`）：种子集、判据链探针、锚点与裁决、变异库回放；第一次评估读数见 [docs/reports/eval-e1-report.md](docs/reports/eval-e1-report.md)
