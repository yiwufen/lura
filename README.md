# Lura

**Lura** · *Live Unbound, Roam Anywhere.* 让工作继续，让生活自由。

AI 端到端交付运行时：以 preset 为唯一节点形态（底下可以是 dsh 或 Codex 两种运行时），用「制品契约 + git 统一基座 + 薄运行时」把不可靠的智能单元组装成可保证交付质量的图系统。

你把一个任务交给它，它把任务组织成一张交付环（需求 → 实现 ⇄ 独立验证的红回环——验证不过关带着证据回炉重修；小任务收敛为单节点一杆到底，大型可分解任务走带并行轨的重型流水线），逐节点执行、按契约收集制品、合并成集成线，最后把交付主线物化进你的仓库（`run/<id>/mainline` 同名分支，本地 `merge` 或 `pr` 合入 main——每次交付是可整体回退的集成单元）。节点输出走文件与 git 提交（不是解析模型 stdout），状态由事件日志推导——交付质量由结构保证，不靠运气。

## ▶ 90s 看懂 Lura

https://github.com/user-attachments/assets/76bb2f71-7016-4954-9732-47dc5acf6dd6

- npm 包：`@lihangcz/lura`，安装后可执行名为 `lura`
- 当前版本 0.8.x：命令面已稳定，文档见 [docs/usage.md](docs/usage.md)
- 许可证：Apache-2.0（见 [LICENSE](LICENSE)）

## 什么时候用它

判断法则一句话：**值得开一个 PR 的变更，才值得走流水线**。

| 场景 | 用不用 |
|---|---|
| 功能 / 修复 / 重构交付，要独立验证证据与可整体回退的集成单元 | ✅ `code-loop`（旗舰交付环：需求 → 实现 ⇄ 独立验证红回环） |
| 影响面小的明确小改动，要隔离执行（不占当前工作区、不阻塞并行任务） | ✅ `code-single`（原子单节点直通，跳过自动规划；要独立验证补一跳 `verify-single`） |
| 会话层分步交付：coding 与验证轮间要人工/agent 判断、逐轮审计或发散多验证 | ✅ 原子图 + `--base` 叠加交付链接力（verdict 决策在发起方，ADR-026） |
| 大型可分解任务（多模块 / 多页面），要并行推进 | ✅ `dev-flow`（架构冻结接口 → fanout 并行编码 → 部署前人工门禁） |
| 前端页面改进，要视觉验收 | ✅ `ux-loop`（vision 模型浏览器截图验收 + 经验沉淀） |
| 规模不确定 / 探索性任务 | ✅ 不选图缺省走 compose——先确认任务成立、再看结构够不够、最后比成本；需求不成立时拒绝并带出理由 |
| 无人值守过夜交付（run 10min–1h+） | ✅ 验证红自动回炉收敛、崩溃可 resume、门禁驻留可放行 |
| 分钟级微变更（热修、随手改） | ❌ 就地直接改更快 |
| 问答 / 调研 / 代码审阅（不产出代码变更） | ❌ 直接问你的 agent，不必过流水线 |
| 非 git 仓库 / 无 commit 基线 | ❌ 结构上不可交付——任务只认已提交内容 |

## 前置条件

| 依赖 | 要求 | 用途 |
|---|---|---|
| Node.js | ≥ 24 | 运行时 |
| git | 在 PATH | 项目基座与代码制品信道 |
| dsh | 在 PATH（与 Codex 至少装一个） | 节点智能体的运行底座之一，缺省运行时（要求 ≥ 0.2） |
| Codex CLI | 在 PATH（与 dsh 至少装一个） | 第二运行时，也可以是唯一的运行时：`run --runtime codex` 把同一套 preset 跑在 Codex 上（`npm install -g @openai/codex` 并 `codex login`；桥接随包，不需 pnpm；节点会话由 Codex 自己落盘，`codex resume` 可查）。只装 Codex 时 `presets install` / `doctor` 自动跳过 dsh 侧；图工坊仍需 dsh |
| pnpm | 可选 | 节点代理增强模式（插件已随包，pnpm 仅用于 profile 装配）；缺失自动降级黑盒模式，不影响交付 |
| docker | 可选 | deploy 节点构建镜像（本机有 daemon 时）与 `gc` 回收镜像 |

## 安装

```bash
npm install -g @lihangcz/lura
```

## 快速上手（Web 模式）

第一次使用先装 dsh（要求 ≥0.2）。在终端运行 `dsh web`，打开它显示的网址，在模型设置里为要用的服务登录或保存 API 密钥。也可以让启动 Web 的终端提供模型要求的环境变量。密钥只交给 dsh，不要填进任务。

```bash
npm install -g @deepseek-ai/dsh@latest
npm install -g @lihangcz/lura
dsh web                               # 完成模型设置后，另开终端继续
lura presets install                  # 首次装配：接入 dsh 增强模式、同步模型配置（官方 preset 随包，不需要安装）
lura init /path/to/your-repo --name demo
lura web
# web: http://127.0.0.1:8787（Ctrl-C 停止；在跑 run 不受影响，可 resume）
```

从旧版升级：`npm i -g @lihangcz/lura@latest` 即可。官方 preset 随包直接读取，升级自动跟进；`<home>/presets/` 里你自己放进去的定制或自定义 preset 原样保留、照常优先生效。旧版本复制进去的官方副本不用管：没改过的自动由随包版本接管，改过的算你的定制（`doctor` 会提示）。详见[升级](docs/usage.md#升级)。

> **Windows 安全提示**　所有真实任务节点（含规划和验证）都会请求 `danger-full-access`，可用当前账户权限修改工作区外的文件。仅运行可信的任务、仓库和模板。详见[使用手册](docs/usage.md#windows-permissions)。

发起表单会检查本机环境。有问题就展开提示，按步骤处理后点「重新检查」，不用重填任务。检查不调用模型，找不到凭据文件也不代表密钥不可用。实际认证失败时，任务页有配置方法。第三方模型在 dsh 中改过后，用 `lura doctor --fix` 同步配置。详见[模型与凭据](docs/usage.md#模型与凭据)。

浏览器里的第一次任务（真跑，耗真实 token）：工作台发起表单 → 图选 `code-loop`（旗舰交付环：需求 → 实现 ⇄ 独立验证；内嵌图示随之展开，点击节点可按需改模型、思考深度与 token 上限，不动 = 跟随缺省）、起点分支缺省 main → 提交后实时图监督、节点会话回放 → 终态 delivered 后制品审阅（验证结论角标答方向、节点注意力卡答内容——逐条验收明细、保留项与未验证项也在卡上，带保留的 green 不等于全绿）。最后取回交付：`lura fetch --project demo --into /path/to/your-repo`（物化为同名分支 `run/<id>/mainline`，不碰你的当前分支）→ `merge`（本地 `--no-ff` 合入 main，可整体 revert）或 `pr`（push + 开 PR 合入远程 main）。

## 命令行模式

CLI 与 web 同一运行时、同一命令面。直跑旗舰交付环（需求 → 实现 ⇄ 独立验证红回环；节点是真实 preset，缺省跑在 dsh 上：要求 dsh ≥0.2（ADR-025），模型配置读 `~/.dsh/profiles/orchestra-node/cordis.patch.yml`，凭据沿用 `~/.dsh` 原位。装了 Codex CLI 并 `codex login` 后，加 `--runtime codex` 就把同一套节点跑在 Codex 上（ADR-032）；环境异常时 `lura doctor` 体检指路）：

```bash
lura run --project demo --task "实现用户登录接口" --graph code-loop
# 验证红则自动回炉重修（最多 3 轮），绿即交付：
# delivered: 图 code-loop@1.0.0 全部 3 个节点成功交付
# run: <run-id>
```

[重型] `dev-flow`（需求 → 架构 → 并行编码 → 部署）适合大型可分解任务——它带部署前人工门禁，跑到门禁会暂停等 `confirm` 放行（或 `confirm --abort` 显式放弃），见 [docs/usage.md](docs/usage.md) 的「中断、恢复与人工门禁」。

不传 `--graph` 时默认走 compose 两段式：composer 先确认任务成立，再看结构够不够（谁出规格与验收、谁独立验证、验证不过沿哪条回环），最后才权衡「token 成本 × 失败面 × 归因难度」，在单节点图、内置图、现场构图之间做结构粒度决策。需求不成立时不产图，run 诚实失败并带出理由。

## Web 界面

`lura web` 启动本机界面，仅绑定 `127.0.0.1:8787`。在**工作台**写下任务，选择项目和起点分支（默认 `main`）。图保留「自动」即可让系统安排步骤。「运行时」缺省 dsh，装好 Codex 并登录后可切成 Codex。选定具体图后，可以逐个节点设置模型、思考深度、token 上限和时限（型号与深度值域随运行时）；不设的节点按任务需要一直跑，只保留异常兜底（24 小时 / 1 亿 token）。自动规划的依据按预计用量、可能的问题、定位难易和交付充分性四个维度记录；需求不成立时任务直接失败并说明原因。网页提交会实际调用模型。

- **跟进任务**。侧栏可以搜索项目和任务。打开任务后，在执行图上点一个步骤，查看验证结论、制品和会话。需要人工确认时可以放行或放弃。任务因未检测到可交付的文件改动等原因失败时，图上方会说明原因。只有需要你处理时才提示操作。有任务原文时可以点「重新发起」核对后再提交。页尾「执行记录」列出各次尝试和用量，排查问题可展开「诊断原文」。使用自动规划时，还能看到任务是怎么安排的，有理由时可展开「规划依据」查看四个维度的考虑和未选方案；规划拒绝执行时，任务页直接给出原因。
- **取回交付**。纯本地仓可「合并进 main」，有远程仓库时可「推送并开 PR」。在「更多」中可按仓库情况检出测试分支或只取分支到本地。
- **选择流程**。在**图库**（`#/graphs`）按用途浏览，点开步骤看输入和产出，从预览直接打开已选好流程的发起表单。自建图可以归档和恢复。自动规划采用的图可以从任务页存入图库，也可以在**图工坊**（`#/studio`）通过对话创建、检查并定稿。

详见 [Web 界面](docs/usage.md#web-界面)。

## 命令一览

| 命令 | 用途 |
|---|---|
| `init <git-url\|本地路径>` | 注册项目（建立 bare 基座仓） |
| `projects` | 列全部已注册项目（slug、源、run 数、最新状态——slug 找回与跨项目概览读口） |
| `presets install` | 首次环境装配：接入 dsh 增强模式、同步模型配置，不改动用户 preset；`--reset-official` 显式把官方同名副本对齐随包并保留备份（官方 preset 随包直接读取，升级不需要重跑） |
| `run --project --task` | 跑一个任务（默认 compose 两段式，可 `--graph` 指定、`--base` 选起点分支、`--runtime codex` 换运行时） |
| `resume --project --run [--retry]` | 续跑被中断的 run（孤儿尝试按 crash 收敛）；`--retry` 对失败的 run 追加一次尝试，已完成节点不重跑 |
| `confirm --project --run` | 人工门禁放行续跑；`--abort` 显式放弃 |
| `stop --project --run` | 停止运行中的 run（Ctrl+C 语义命令化；run 驻留非终态，可 resume / confirm --abort） |
| `status --project [--run]` | 列项目全部 run / 看单个 run 逐节点状态 |
| `report --project --run` | 交付报告（时间线、制品树与溯源、token 成本、路由决策、失败归因与误路由重跑建议） |
| `fetch --project --into` | 把 run 的 mainline **物化**为工作副本同名分支 `run/<id>/mainline`（当前分支零触碰；web 端同语义按钮） |
| `merge --project --into` | 本地集成出口：物化 + `--no-ff` 合入目标分支（缺省 main；冲突停摆不代决；web 可展开分支清单改目标） |
| `pr --project --into` | 托管集成出口：物化 + push origin + `gh pr create --base main`（缺件给手工等价命令） |
| `gc --project` | 回收 worktree / ref / 缓存 / 镜像（`--dry-run` 先行） |
| `graphs list\|register\|save` | 图注册处：列可用图（内置 + 注册，含节点数/门禁/description）/ 注册本地图 / 沉淀 run 采纳图（`<home>/graphs/` 命名资产） |
| `models [--runtime dsh\|codex]` | 列所选运行时的模型目录（`--node-model` 值域，provider 分组 + 缺省档/vision 标注） |
| `doctor` | 运行时集成面体检（dsh 版本窗口 / 配置矛盾 / 凭据；Codex 在场 / 登录态 / 桥接；`--verify` 核验换档，`--fix` 配置同步） |
| `web` | 本机图形界面（工作台落地页 + 工作区栏 + 交互图监督 + 节点会话回放 + 图库 + 门禁交互 + 制品审阅 + 执行记录 + 交付操作） |

帮助与版本：`lura -h`（或 `--help`）打印使用说明；`-v` / `--version` 打印版本；`<cmd> -h` 查看单命令用法。

各命令的完整参数、默认值、退出码与故障排查见 **[docs/usage.md](docs/usage.md)**。

## 作为 agent 插件使用

`plugins/` 目录是一个自包含插件市场，**快照自动发布**到公开仓 [yiwufen/lura-plugins](https://github.com/yiwufen/lura-plugins)（本仓为唯一源）——装上后你的 agent（Claude Code / Codex / ZCode / dsh）获得 Lura 操作手册 skill（仅显式委托触发：发车单确认、通知驱动监控、门禁与集成授权）：

```bash
# Claude Code（Codex desktop 兼容同一份清单）
/plugin marketplace add yiwufen/lura-plugins

# Codex CLI（浏览器：codex /plugins）
codex plugin marketplace add yiwufen/lura-plugins

# ZCode：Plugin Marketplace → Add → 粘贴 yiwufen/lura-plugins 仓库地址

# dsh（委托操作面原生插件，git 子路径安装；web 换成你启动会话用的 profile 名）
dsh plugin --profile web add github:yiwufen/lura-plugins#path:dsh-delegate
```

dsh 形态把 skill 注册进 dsh 会话目录（`ctx.skills.register`），触发语义与其余宿主同一单源；防递归三道闸（节点 spawn env 恒注入 `ORCH_NODE`、前言红线行、doctor 对账）使 Lura 节点侧永不触发，详见 [plugins/README.md](plugins/README.md)。

前置：`lura` CLI ≥ 0.8.1（`npm i -g @lihangcz/lura`；skill 发车前会探测并征得同意后安装/升级；与 plugins/README 门槛口径同值）。本仓未公开，`plugins/**` 变更合入 main 即自动同步公开市场仓（workflow：plugins-marketplace）。

## 文档

- [docs/usage.md](docs/usage.md) — 用户手册（命令参考、内置图与 preset、自建图指南）
- [docs/design.md](docs/design.md) — 现行设计
- [docs/decisions.md](docs/decisions.md) — 架构决策记录（ADR-001 起，按主题，含修订与状态）
- [docs/implementation.md](docs/implementation.md) — 模块与实现约束
- [docs/node-protocol.md](docs/node-protocol.md) — 节点代理协议契约
- [docs/roadmap.md](docs/roadmap.md) — 当前任务、验收条件与待决项
- [eval/README.md](eval/README.md) — 独立评估器（`node eval/cli.ts`）：命令、口径、首批结果与限制
- [AGENTS.md](AGENTS.md) — agent 会话工作规则
