# dsh-orchestra

AI 端到端交付运行时：以 dsh preset 为唯一节点形态，用「制品契约 + git 统一基座 + 薄运行时」把不可靠的智能单元组装成可保证交付质量的图系统。

你把一个任务交给它，它把任务组织成一张节点图（需求分析 → 架构分解 → 并行编码 → 独立验证 → 部署，小任务则收敛为单节点一杆到底），逐节点执行、按契约收集制品、合并成集成线，最后把交付结果快进回你的仓库。节点输出走文件与 git 提交（不是解析模型 stdout），状态由事件日志推导，验证不过关会被路由回生产节点重修——交付质量由结构保证，不靠运气。

- npm 包：`@lihangcz/dsh-orchestra`，安装后可执行名为 `dsh-orchestra`
- 当前版本 0.0.x（早期阶段）：命令面已稳定，文档见 [docs/usage.md](docs/usage.md)
- 许可证：Apache-2.0（见 [LICENSE](LICENSE)）

## 前置条件

| 依赖 | 要求 | 用途 |
|---|---|---|
| Node.js | ≥ 24 | 运行时 |
| git | 在 PATH | 项目基座与代码制品信道 |
| dsh | 在 PATH | 真实运行（`--fake` 离线模式不需要） |
| pnpm | 可选 | 节点代理增强模式；缺失自动降级黑盒模式，不影响交付 |
| docker | 可选 | 仅 `gc` 的镜像回收 |

## 安装

```bash
npm install -g @lihangcz/dsh-orchestra
```

## 五分钟上手（`--fake` 离线试跑）

不需要 dsh、不消耗模型 token，先用桩节点把全链路跑通（以下输出为实测）：

```bash
# 1. 安装内置 preset 与模型配置到编排 home（默认 ~/.dsh-orchestra）
dsh-orchestra presets install
# installed: arch, coder, composer, conflict-resolver, deployer, generalist, req-analyst, tester, ux-dev, ux-eval
# model patch: ~/.dsh-orchestra/dsh/model.patch.yml

# 2. 注册项目：任选一个本地 git 仓库作为交付基座
dsh-orchestra init /path/to/your-repo --name demo
# project: ~/.dsh-orchestra/projects/demo
# base: 5ee2dae059effde7b5724bebe08be1520a9bac3e

# 3. 跑一个任务（默认两段式：composer 先决定这个任务值得买多少结构，再按图执行）
dsh-orchestra run --project demo --task "给仓库加一个 hello 函数" --fake
# delivered: 图 single@1.0.0 全部 1 个节点成功交付
# mainline: refs/heads/run/rmtmgg0ou1kyp/mainline@ba16ec0f8b…
# run: rmtmgg0ou1kyp

# 4. 查看状态与交付报告
dsh-orchestra status --project demo
dsh-orchestra report --project demo --run rmtmgg0ou1kyp

# 5. 把交付结果快进回你的仓库
dsh-orchestra fetch --project demo --into /path/to/your-repo
# 已快进：run rmtmgg0ou1kyp 的 mainline（ba16ec0f8b）已落入 /path/to/your-repo
```

不传 `--graph` 时默认走 compose 两段式：composer 节点权衡「token 成本 × 失败面 × 归因难度」，在单节点图、内置图、现场构图之间做结构粒度决策；本例任务很小，它选择了单节点图。

## 真实运行

去掉 `--fake` 即真跑：节点是真实 dsh preset（模型凭据沿用 `~/.dsh` 原位配置，`presets install` 会写入冒烟档模型 `deepseek-official/deepseek-v4-flash`）。内置 `dev-flow` 图是一条完整交付流水线（需求 → 架构 → 并行编码 → 独立验证 → 部署前人工确认）：

```bash
dsh-orchestra run --project demo --task "实现用户登录接口" --graph dev-flow
# …跑完 requirement/architecture/coding 并行轨与 testing 后，部署前暂停：
# awaiting-confirm: 人工门禁：edge testing->deploy（manual-confirm）已触发…
dsh-orchestra confirm --project demo --run <run-id>        # 放行续跑
# dsh-orchestra confirm --project demo --run <run-id> --abort   # 或显式放弃
```

## Web 界面

`dsh-orchestra web` 起本机图形操作面（仅绑定 `127.0.0.1:8787`），dsh web 同构的工作区式壳层。落地页 = **工作台**：发起表单常驻页首（含起点分支选择；离线试跑走 CLI `--fake`，web 发起缺省真跑），「等待确认」区对停在门禁的 run 行内直接放行/放弃，进行中与最近 run（失败红标）一屏可见；侧栏「进行中」组跨项目置顶活跃 run，项目按最近活跃排序。run 会话 = 可交互的冻结图监督——布局随状态重排（失败 = 死因置顶、成功 = 制品打头、运行中 = 图打头；放行/放弃/resume 常驻内容头），分层布局 + 执行叠加（节点着色、fanout 轨数、门禁徽标、路由回边），点击节点看实例明细（attempt / 轨 / 相位 / token），并可直接点开**节点会话**只读回放该实例里智能体的工作过程（聊天气泡 + markdown，运行中 SSE 实时 / 终态归档全量）；制品树带溯源与内容查看（截图等图片制品按图片渲染）。**交付出口闭环**：delivered run 页有「交付报告」折叠块（= CLI `report` 同一文案）与「同步到本地」动作（= CLI `fetch`：`--into` 界面填写按项目记忆，ff-only 快进；不可快进时呈现手工指引，合并策略不代决）——决策信息与决策动作同在浏览器，不用回终端。**图库**视图（`#/graphs`）并列浏览注册图与内置图（结构预览 + 一键发起），compose 两段式 run 的采纳图可一键沉淀入注册处。**图工坊**（`#/studio`）聊天式构图：图画布占主列（验证徽标 + 定稿按钮挂画布头），聊天退窄侧列，每轮图工件过与运行时完全相同的静态验证（绿/红徽标），定稿命名入图库。详见 [docs/usage.md](docs/usage.md) 的「Web 界面」章节。

## 命令一览

| 命令 | 用途 |
|---|---|
| `init <git-url\|本地路径>` | 注册项目（建立 bare 基座仓） |
| `presets install` | 安装内置 preset 与模型配置 |
| `run --project --task` | 跑一个任务（默认 compose 两段式，可 `--graph` 指定、`--base` 选起点分支） |
| `resume --project --run` | 续跑被中断的 run（孤儿尝试按 crash 收敛；执行身份缺省跟随 `--fake` 记录） |
| `confirm --project --run` | 人工门禁放行续跑；`--abort` 显式放弃 |
| `status --project [--run]` | 列项目全部 run / 看单个 run 逐节点状态 |
| `report --project --run` | 交付报告（时间线、制品树与溯源、token 成本、路由决策、失败归因与误路由重跑建议） |
| `fetch --project --into` | 把 run 的 mainline 快进回你的工作副本（web 端 delivered run 页有同语义按钮） |
| `gc --project` | 回收 worktree / ref / 缓存 / 镜像（`--dry-run` 先行） |
| `graphs register\|save` | 图注册处：注册本地图 / 沉淀 run 采纳图（`<home>/graphs/` 命名资产） |
| `web` | 本机图形界面（工作台落地页 + 工作区栏 + 交互图监督 + 节点会话回放 + 图库 + 门禁交互 + 制品审阅 + 交付报告/同步到本地） |

各命令的完整参数、默认值、退出码与故障排查见 **[docs/usage.md](docs/usage.md)**。

## 文档

- [docs/usage.md](docs/usage.md) — 用户手册（命令参考、内置图与 preset、自建图指南）
- [docs/design.md](docs/design.md) — 设计定稿与 ADR
- [docs/implementation.md](docs/implementation.md) — 技术选型与实测结论
