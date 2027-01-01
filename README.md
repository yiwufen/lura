![Lura · Live Unbound, Roam Anywhere.](brand/readme.jpg)

# 把任务交给 Lura，回来审代码

Lura 在本机调度 dsh、Codex 或 Antigravity。选择 `code-loop` 时，一个 Agent 写代码，另一个按你的要求独立验收。如果测试没过，Lura 会把失败报告交回给写代码的 Agent，让它修好再试。

改动留在独立的 Git 分支里。你可以在当前工作区继续开发，等任务完成，再看代码差异和验证报告，决定是否合并。

**[快速开始](#快速开始)** · [90 秒演示](https://github.com/user-attachments/assets/76bb2f71-7016-4954-9732-47dc5acf6dd6) · [对话插件](https://github.com/yiwufen/lura-plugins) · [用户手册](docs/usage.md)

## 独立验收发现了什么

Lura 给自己的图库加了归档功能。第一版里，归档的流程会从列表消失，点恢复又能找回来。验收时，另一个 Agent 试了一个容易遗漏的场景。**如果用户已经在另一个标签页打开了任务表单呢？**

- **[初验未通过](website/cases/rmtu370x955ek/api/projects/orchestra/runs/rmtu370x955ek/artifacts/ux-1/ux-report.json)**　已归档的流程在旧表单中仍被选中，甚至还能用它发起任务。
- **[复验通过](website/cases/rmtu370x955ek/api/projects/orchestra/runs/rmtu370x955ek/artifacts/ux-2/ux-report.json)**　旧表单同步移除了该选项。恢复流程后，列表和表单里又能找到它。

这次用的是 `ux-loop`。Lura 把复现步骤和截图交给负责实现的 Agent，修完再验。[查看第二轮界面截图](website/cases/rmtu370x955ek/api/projects/orchestra/runs/rmtu370x955ek/artifacts/ux-2/screenshot.png)。

## 快速开始

准备好 **Node.js 24+**、**Git** 和一个至少有一次提交的仓库。Lura 从指定分支的提交开始工作，未提交的改动不会带进去。

### 1 · 选一个运行时

已装 dsh 请先核对[支持的版本](docs/usage.md#装-dsh-与配模型凭据)。已装 Codex CLI 或 Antigravity CLI 可直接到第 2 步。首次配置时，任选其一。

<details>
<summary><strong>dsh 0.4.0-rc.2</strong>（默认）</summary>

```bash
npm install -g @deepseek-ai/dsh@0.4.0-rc.2
dsh --version
dsh web
```

打开终端显示的网址，进入模型设置，登录或保存 API 密钥。另开终端继续。若装了多个 dsh，请把官方 npm 入口放在 PATH 最前，重启网页服务后用 `lura doctor` 检查。

</details>

<details>
<summary><strong>Codex CLI</strong>（可单独使用）</summary>

```bash
npm install -g @openai/codex
codex login
```

登录后，在 Lura 工作台把运行时切换到 Codex。

</details>

<details>
<summary><strong>Antigravity CLI（<code>agy</code>）</strong>（可单独使用）</summary>

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy login
```

登录后，在 Lura 工作台把运行时切换到 Antigravity（命令行带 `--runtime agy`）。

</details>

### 2 · 安装 Lura，打开工作台

```bash
npm install -g @lihangcz/lura
lura presets install                  # 首次装配：接入 dsh 增强模式、同步模型配置（官方 preset 随包，不需要安装）
lura web
```

打开 [本机工作台](http://127.0.0.1:8787)，点「＋ 添加项目」，选择仓库根目录。环境检查有提示时，按提示操作或运行 `lura doctor`。

从旧版升级：`npm i -g @lihangcz/lura@latest` 即可，不用重跑 `lura presets install`。官方 preset 随包直接读取，升级自动跟进；`<home>/presets/` 里你自己放进去的定制或自定义 preset 原样保留、照常优先生效。旧版本复制进去的官方副本不用管：没改过的自动由随包版本接管，改过的算你的定制（`doctor` 会提示）。详见[升级](docs/usage.md#升级)。

> [!WARNING]
> 提交任务会消耗模型额度。Windows 原生环境下，所有真实节点都请求 `danger-full-access`，可用当前账户权限修改工作区外的文件。只运行可信的仓库、任务和模板。[权限说明](docs/usage.md#windows-permissions)

### 3 · 写下任务和验收标准

选择刚才配置的运行时，确认起点分支（默认 `main`），在「图」里选 `code-loop`。下面以登录接口为例。

> 登录时，如果邮箱为空，返回 400，且不要查询数据库。补一条回归测试，并确认正常登录仍然成功。

有截图、设计稿或接口文档要一起交给它？任务框下方点「+」加附件，或直接把文件拖进卡片、粘贴剪贴板里的图片。图片会作为图片输入送给模型，其他文件放进节点工作区由它读取。

点开执行图中的「需求」看验收清单，点开「验证」看逐项结果。验证未通过会自动退回修改，最多 3 轮。即使通过，也请留意报告中的**保留项和未验证项**。

### 4 · 审阅分支

交付后点「更多 → 只取分支到本地」，仓库里会多出 `run/<id>/mainline`。当前分支和工作区保持原样。看过差异后，再决定本地合并还是推送并开 PR。

<details>
<summary><strong>更喜欢终端？用 CLI 发起任务</strong></summary>

安装并运行过 `lura presets install` 后，在仓库根目录执行。这里以 dsh 和 `main` 为例。使用 Codex 或 Antigravity 时在 `lura run` 命令末尾加上 `--runtime codex` 或 `--runtime agy`。

```bash
lura init . --name demo
lura run --project demo --graph code-loop --task "登录邮箱为空时返回 400，跳过数据库查询并补测试。"
```

显式选图时，CLI 可以给不同节点分配运行时。例如在上面的命令末尾加 `--node-runtime requirement=agy,dev=codex,verify=dsh`。运行中可用 `lura revise --project demo --run RUN_ID --node-runtime dev=dsh` 切换下次尝试。切换时如何处理已有型号和思考深度，见[运行中调整节点参数](docs/usage.md#运行中调整节点参数)。 网页发起时也可以点图中的节点，依次选运行时、模型和思考深度。失败后可在 run 的参数抽屉切换底座，再点「继续执行」。实例保留实际派发记录，网页与 CLI 都提供按运行时和型号的用量分项。

将 `RUN_ID` 替换为上一步输出的运行 ID。先看报告，确认已交付后再取回分支。

```bash
lura report --project demo --run RUN_ID
lura fetch --project demo --run RUN_ID --into .
git diff main...run/RUN_ID/mainline
```

</details>

## 按任务选流程

| 你想做什么 | 在工作台选什么 |
| --- | --- |
| 让 Lura 根据任务安排步骤 | **自动**，命令行省略 `--graph` |
| 做功能、修缺陷，并由另一个 Agent 验收 | `code-loop` |
| 改一个明确的小地方，只需实现者自检 | `code-single` |
| 只核验已有代码，先拿报告 | `verify-single` |
| 改网页，让视觉模型看截图再反馈 | `ux-loop` |
| 先定接口，再并行开发多个模块 | `dev-flow`，部署前等你确认 |

## 深入了解

- **日常使用**　[控制用量](docs/usage.md#花费与预算) · [附件与多模态输入](docs/usage.md#附件与多模态输入) · [中断与恢复](docs/usage.md#中断恢复与人工门禁) · [调整流程后继续](docs/usage.md#调整流程后继续) · [运行中调整参数](docs/usage.md#运行中调整节点参数) · [故障排查](docs/usage.md#故障排查) · [升级](docs/usage.md#升级)
- **定制流程**　[命令参考](docs/usage.md#命令参考) · [内置图](docs/usage.md#内置图) · [自建图](docs/usage.md#自建图指南) · [自建 preset](docs/usage.md#自建-preset-指南)
- **参与开发**　[设计](docs/design.md) · [架构决策](docs/decisions.md) · [实现](docs/implementation.md) · [节点协议](docs/node-protocol.md) · [评估](eval/README.md) · [路线图](docs/roadmap.md) · [协作约定](AGENTS.md)
- **社区与维护**　[参与贡献](CONTRIBUTING.md) · [发布流程](RELEASING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md) · [问题反馈](https://github.com/yiwufen/lura/issues/new/choose)

[@lihangcz/lura](https://www.npmjs.com/package/@lihangcz/lura) · [Apache-2.0](LICENSE) · 演示视频保留了更名前的界面。
