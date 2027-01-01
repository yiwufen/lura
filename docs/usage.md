# Lura 用户手册

你把一个任务交给 Lura，它组织几个智能体分着做完（分析需求、写代码、独立验证；底座可以是 dsh、Codex 或 Antigravity），结果是一条 git 分支，由你取回自己的仓库。第一次用，照[快速上手](#快速上手web-模式)走；其余章节当参考查。命令行和网页界面是同一个程序的两个入口，两边都写。

## 从哪读起

- 第一次装、想尽快跑通一个任务：先看[环境与安装](#环境与安装)，再照[快速上手（Web 模式）](#快速上手web-模式)做。
- dsh / Codex / Antigravity 怎么装、模型凭据怎么配、想用自己的模型、只给某个节点换模型，或者切换节点运行时：[环境与安装](#环境与安装)、[模型与凭据](#模型与凭据)。
- 只在终端里用：[命令行模式](#命令行模式)。挑哪张图，看[内置图](#内置图)。
- 一次要花多少 token、怎么设上限：[花费与预算](#花费与预算)。
- run 跑到一半停了、断了，或者停下来等人确认：[中断、恢复与人工门禁](#中断恢复与人工门禁)。
- 跑完了，想把结果拿回自己的仓库：[取回交付](#取回交付)。
- 跑失败了：[故障排查](#故障排查)。开头是「失败之后怎么办」，重试规则和规划拒绝执行的处置也在那里。
- 磁盘满了，或者想知道它在硬盘上放了什么：[产物与目录布局](#产物与目录布局)。
- 自己写图、写 preset：[自建图指南](#自建图指南)、[自建 preset 指南](#自建-preset-指南)。
- 查某个命令的参数：[命令参考](#命令参考)。
- 从旧版升级（官方 preset 自动跟进，你的定制副本保留）：[升级](#升级)。

## 目录

- [环境与安装](#环境与安装)
- [模型与凭据](#模型与凭据)
- [快速上手（Web 模式）](#快速上手web-模式)
- [核心概念](#核心概念)
- [命令行模式](#命令行模式)
- [Web 界面](#web-界面)
- [命令参考](#命令参考)
- [退出码](#退出码)
- [内置图](#内置图)
- [内置 preset 一览](#内置-preset-一览)
- [花费与预算](#花费与预算)
- [自建图指南](#自建图指南)
- [自建 preset 指南](#自建-preset-指南)
- [中断、恢复与人工门禁](#中断恢复与人工门禁)
- [取回交付](#取回交付)
- [产物与目录布局](#产物与目录布局)
- [故障排查](#故障排查)
- [评估流水线（仓库自带的独立评估器）](#评估流水线仓库自带的独立评估器)

---

## 环境与安装

需要：

- Node.js 24 或更高
- git，在 PATH 里
- 节点运行时至少装一个，发起时选默认运行时（`--runtime`，缺省 dsh）：
  - dsh 在 PATH 里。支持 0.2.2-rc.2 至 rc.5、0.3.0-rc.1 至 rc.5、0.4.0-rc.1 至 rc.2，见下一小节。
  - Codex CLI，在 PATH 里（可选的第二运行时；只装它不装 dsh 也能跑，发起时带 `--runtime codex`）。装法见[装 Codex](#装-codex可选第二运行时)；没装不影响 dsh 运行时
  - Antigravity CLI（`agy`），在 PATH 里（可选的第三运行时；只装它不装 dsh 也能跑，发起时带 `--runtime agy`）。装法见[装 Antigravity](#装-antigravity可选第三运行时)；没装不影响其他运行时
- 可选：pnpm。装了它，`presets install` 会把节点代理插件接进 dsh（dsh 运行时的增强模式）；没装也能用，只是退回黑盒模式，按退出码和时限判断节点成败，用量归因没那么细。Codex 与 Antigravity 运行时不用它——桥接随 Lura 发布包一起装
- 可选：docker。deploy 节点构建镜像时用，`gc` 回收镜像时也要用

Windows 上推荐用 WSL2。Windows 原生已适配，但不稳定，存在潜在弹窗等影响体验的风险，暂不推荐。

### 装 dsh 与配模型凭据

```bash
npm install -g @deepseek-ai/dsh@0.4.0-rc.2
dsh --version
lura doctor
```

dsh 0.2.2-rc.1 的核心组件依赖受影响的 Zod 4.4.3。Lura 只检查 PATH 首个 dsh 命令对应的官方 npm 入口及其生产依赖图中各消费方解析的 Zod（4.6.6 及以上 4.x 正式版）。派发时用 Lura 当前的 Node 直启该入口，不传递 NODE_OPTIONS 或 NODE_PATH。版本未知、未经核验或依赖不符时，dsh 节点、图工坊和 dsh profile 装配会被阻止。升级后重启网页服务，运行 `lura presets install` 再续跑原任务。只用 Codex 或 Antigravity 的图无需 dsh。

API key 也归 dsh 管，怎么配见[模型与凭据](#模型与凭据)。

### 装 Codex（可选，第二运行时）

```bash
npm install -g @openai/codex
codex login          # 按提示用 ChatGPT 账号登录；走 API key 的话见 codex login --help
codex --version
codex login status   # 应显示已登录
```

装好以后 Lura 就能把同一套 preset 跑在 Codex 上：命令行发起时带 `--runtime codex`，网页上在发起表单的「运行时」里选 Codex。节点还是那些节点（preset、人格、预算、制品契约都不变），换的只是底下执行它的 agent。Codex 侧的桥接（把 `codex app-server` 接进节点代理协议）随 Lura 发布包一起装，不需要 pnpm，也不用再跑别的安装命令；`lura doctor` 会报告 Codex 在不在、版本、登录态和桥接状态。模型和凭据都归 Codex CLI 自己管，见[模型与凭据](#模型与凭据)。还有一点和 dsh 不同：Codex 节点的会话由 Codex 自己保存（写进 `~/.codex/sessions`，每次尝试一条，首轮就失败的也留档），用 `codex resume` 或 Codex 桌面端按工作目录（`worktrees/<run>-<节点>`）或任务原文找；网页的节点会话页不解析 Codex 会话档，只指路 Codex 侧，过程看 run 页的事件与协议行。

只装 Codex、不装 dsh 也能用：命令行发起时带 `--runtime codex`，网页上在发起表单的「运行时」里选 Codex。`presets install` 会跳过 dsh profile 的装配，`doctor` 把 dsh 侧那几项整段跳过、只看其他运行时段。忘了带 `--runtime` 时缺省仍是 dsh，涉及 dsh 的节点会在发车前报错，不会先建任务再失败。图工坊（聊天构图）只支持 dsh。

### 装 Antigravity（可选，第三运行时）

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy login            # 按提示登录 Google 账号；无浏览器环境用 agy login --no-browser
agy --version
agy login --status   # 应退出 0（已登录）
```

装好以后 Lura 就能把同一套 preset 跑在 Antigravity 上：命令行发起时带 `--runtime agy`，网页上在发起表单的「运行时」里选 Antigravity。Antigravity 侧的桥接（通过 `agy acp` 接进节点代理协议）随 Lura 发布包一起装，不需要 pnpm，也不用再跑别的安装命令；`lura doctor` 会报告 `agy` 在不在、版本、登录态和桥接状态。模型与凭据归 Antigravity CLI 自己管（支持 Google 账号登录、`GEMINI_API_KEY` 或 `AGY_ADC_AUTH`），见[模型与凭据](#模型与凭据)。节点会话由 Antigravity CLI 自己保存（写进 `~/.gemini/antigravity-cli/brain/`），用 `agy conversations list` 或 `agy --conversation <id>` 查看；网页的节点会话页不解析其会话档，只指路 `agy` 侧，过程看 run 页的事件与协议行。只装 Antigravity、不装 dsh 也能单独使用；图工坊（聊天构图）仍只支持 dsh。

### 装 Lura

```bash
npm install -g @lihangcz/lura
```

官方 preset（`arch`、`coder`、`composer` 等 12 个）随这个包一起装，Lura 直接从包里读，不复制到你的目录——以后升级 Lura，preset 自动跟着升级，不用再做别的。`lura presets install` 只在第一次装配环境时跑一次（接入 dsh 的增强模式、把 dsh web 里配好的模型抄过来），见[快速上手](#快速上手web-模式)。

想在 dsh 会话里让 agent 也能操作 Lura，再装一份它的 skill 插件（`web` 换成你启动 dsh 时用的 profile 名，细节见 [plugins/README.md](../plugins/README.md)）：

```bash
dsh plugin --profile web add github:yiwufen/lura-plugins#path:dsh-delegate
```

### 升级

```bash
npm install -g @lihangcz/lura@latest
lura --version          # 核对版本
```

升级只换 CLI，preset 跟着包走：12 个官方 preset 直接从新包里读；`<home>/presets/` 里你自己放进去的定制或自定义 preset 原样保留、照常优先生效。升级后不需要再跑任何命令。

0.9.1 及更早的版本会把官方 preset 复制进 `<home>/presets/`，这些旧副本不用管：安装后没改过的，自动由随包版本接管（`doctor` 用一行中性提示告诉你它们还在；想清理就跑 `lura presets install --reset-official`，只有整棵目录树与随包完全一致的副本才会直接删除，旧版本或带新增文件的副本会备份到 `.retired/`，且不会覆盖旧备份）。改过的算你的定制，优先生效；`doctor` 报黄项 `! preset '<id>' 本地副本优先于随包版本（…）——要回到随包版本重跑 lura presets install --reset-official`。显式重置后，副本会备份到 `<home>/presets/.retired/`，输出会给出实际备份目录，需要时按原样拷回即可。

例外是 dsh profile 层面的变化（比如 0.9.x 更名后插件包名变了）：`doctor` 报 bundles 不一致时重跑一次 `lura presets install` 重新装配 profile。另外 0.7.x 不认识 `--runtime`，带了也不报错、照 dsh 跑；如果你在旧版上带过 `--runtime codex`，那次实际是在 dsh 上跑的——`status --run <id>` 和 `report` 的头部都标运行时，以那里为准。

## 模型与凭据

API key 由 dsh 管，Lura 不复制也不代管任何密钥。key 在 `~/.dsh/.credentials.yaml` 里，来源有两种：在 `dsh web` 里登录一次（它会写这个文件），或者在模型配置里用 `apiKeyEnv` 指向一个环境变量，这时启动 Lura 的终端里要有这个变量。不确定配好没有，跑 `lura doctor`，它会告诉你凭据文件在不在。

没特别配置时，所有节点用 `deepseek-official/deepseek-flash`（DeepSeek-V4.1-Flash）。全局缺省模型写在 dsh 的 orchestra-node profile 里（`~/.dsh/profiles/orchestra-node/cordis.patch.yml` 的 `agent-default-model`，有 provider、model 和思考深度三个字段），想换就改这一项。`lura models` 列出你这里实际能用的全部型号。

想用自己的模型或第三方 API：先在 dsh 里把 provider 配好（在 `dsh web` 的设置里配最方便），再跑 `lura doctor --fix`，它把 dsh web 那边的模型配置抄给 orchestra-node profile（重跑 `presets install` 也会同步）。这一步不能省，在 dsh web 里配的模型属于 web profile，不抄过来 Lura 读不到；`doctor` 会检查这一点。

只想给某个节点换模型：发起时先选一张具体的图，再逐节点覆盖。网页上是在发起表单的图配置面板里点节点，改模型、思考深度、token 上限或时限；命令行用 `--node-model <节点>=<provider>/<型号>`（另有 `--node-effort`、`--node-budget`、`--node-time`）。不选图的时候节点还没定下来，所以没法逐节点覆盖。run 跑起来以后也能改，见[运行中调整节点参数](#运行中调整节点参数)。

用 Codex 运行时（`--runtime codex`）时，模型和凭据都归 Codex CLI 管：登录靠 `codex login`，型号来自 Codex 自己的配置，上面 dsh 的 profile、patch 和 `doctor --fix` 都跟它无关。`lura models --runtime codex` 列出 Codex 这边当前能选的型号，每行是 `codex/<型号>`，Codex 自己配置的缺省型号会标出来。没写 `--node-model` 的节点就用这个缺省档，派发时把解析出的型号交给 Codex，已派发的尝试不随配置变化。给单个节点换型号写 `--node-model <节点>=codex/<型号>`：型号必须带 `codex/` 前缀，dsh 那边的 `deepseek-official/…`、`zai-coding-cn/…` 在 Codex 运行时下会被拒绝，反过来也一样——不会静默换底座。思考深度写 `--node-effort <节点>=<深度>`，值域是 `none | minimal | low | medium | high | xhigh` 再并上型号目录里声明的档位，网页下拉里列的就是当前可选的值。没装 Codex 或 `codex app-server` 起不来时，`models --runtime codex` 如实列空并说明原因，这时不能做型号覆盖，节点用 Codex 自己的缺省型号跑；没登录不影响列目录，只是末尾多一行提示（`codex login`），发起前得先登录。还有一点：preset 里写死型号的节点（目前只有 ux-eval 的视觉型号）在 Codex 运行时下会按 `codex/<那个型号>` 去解析，Codex 目录里没有它时发起期只提示不拦（和 dsh 下目录外型号同口径），到 Codex 那边能不能跑由它自己定——跑 ux-loop 前用 `--node-model` 给它换成 Codex 这边支持图片输入的型号。

用 Antigravity 运行时（`--runtime agy`）时，模型和凭据都归 Antigravity CLI 管：登录靠 `agy login`（或按 Antigravity 文档配置 `GEMINI_API_KEY` / `AGY_ADC_AUTH`），与 dsh 的 profile、patch 和 `doctor --fix` 无关。`lura models --runtime agy` 列出 Antigravity 当前可选的型号，每行是 `agy/<型号>`（优先经 `agy acp` 握手读取，不可达时回落 `agy models`）；思考深度值域为 `low | medium | high | xhigh | max` 并上目录声明档位。给单个节点换型号写 `--node-model <节点>=agy/<型号>`，其他运行时的 provider 前缀会被拒绝。图片附件在增强路径（`agy acp`）下按原生图片块送达（单图 ≤ 20 MiB、单次内联媒体合计 ≤ 30 MiB）；`agy -p` 黑盒模式不支持原生送图，含图片附件时会在发起期拒绝。

## 快速上手（Web 模式）

下面从 dsh、Lura 都装好、模型 key 也配好之后开始，见[环境与安装](#环境与安装)和[模型与凭据](#模型与凭据)。中间的步骤会真的调用模型。只装 Codex 或 Antigravity、不装 dsh 也可以：发起时把运行时切到 Codex 或 Antigravity（命令行加 `--runtime codex` 或 `--runtime agy`），其余步骤一样。

```bash
lura presets install      # 首次装配：接入 dsh 增强模式、同步模型配置（官方 preset 随包，不需要安装）
# presets: 随包 12 个（<npm 全局目录>/@lihangcz/lura/presets）+ 用户 0 个（~/.dsh-orchestra/presets）
# model profile patch: ~/.dsh/profiles/orchestra-node/cordis.patch.yml
# node profile: 增强模式就绪（profile orchestra-node）
# codex runtime: 0.179.0 · 桥接随包
# agy runtime: 1.6.3 · 桥接随包

lura web
# web: http://127.0.0.1:8787
```

### 添加项目

打开 http://127.0.0.1:8787，点侧栏的「＋ 添加项目」，选一个本地 git 仓库，目录浏览器里标「git」的是仓库根。项目出现在侧栏的「项目」组里，标着「无 run」。仓库里有未提交的改动时，界面会列出警告，这些改动不参与交付。

用远程仓库也行：切到「Git URL」填地址。确认框会提醒你，注册之后节点会执行这个仓库里的构建配置。这样注册的项目，每次 run 启动时都要能连上那个远程。

### 发起第一个任务

工作台顶部就是发起表单。项目选刚才加的那个，图选 `code-loop`，任务写一句，量级是「一个小功能，带上测试」，比如：

> 给登录接口补上参数校验，并加两条测试。

发起表单里的「运行时」缺省是 dsh；装了 Codex 或 Antigravity 并登录以后，也可以切过去跑同一张图。提交。页面会跳到这次 run，图上是三个节点：需求、实现、验证。验证不过时，它带着测试报告回去重修，最多 3 轮，中间不需要你操作。跑完，状态变成 delivered。图上能看到每个节点的状态、验证结论和 token 用量，点一个节点能看它做了什么。花多少见[花费与预算](#花费与预算)。

有截图、设计稿、接口文档或数据文件要一起交给它，点任务框下方的「+」加附件，或者直接把文件拖进卡片、在任务框里粘贴剪贴板里的图片。图片（PNG / JPEG / WebP / GIF）会作为图片输入送给模型，其他文件按原样放进节点工作区由它读取。细节见[附件与多模态输入](#附件与多模态输入)。

### 取回结果

交付后，纯本地项目可以直接「合并进 main」，有远程的项目可以「推送并开 PR」。如果想先看看改动，点「更多」里的「只取分支到本地」。本地目录项目无需再填路径，成功后回到你的仓库：

```bash
git log --oneline main..run/<id>/mainline
```

能看到这次交付的提交。怎么合进 main，见[取回交付](#取回交付)。

### 继续

- [取回交付](#取回交付)：怎么先看改动、合并或开 PR
- [命令行模式](#命令行模式)：同样的事在终端里怎么做
- [Web 界面](#web-界面)：其余页面
- [核心概念](#核心概念)：project、run、制品、图这几个词

## 核心概念

后文反复用到这几个词：

- project：交付对象，一个仓库注册成一个 project。`init` 把仓库克隆成编排目录下的一个 bare 仓库（下文叫基座仓），每次 run 都从基座仓出发。
- run：一次任务执行。过程写成事件日志（`events/<run>.jsonl`），状态、报告、恢复都是从这份日志算出来的。
- preset：节点用的 agent 角色。一个目录，里面有一份人格和工具清单，和一份 `node-spec.yml`（它吃进什么、产出什么、预算多少、要什么环境）。
- 运行时（runtime）：preset 底下真正执行它的 agent 进程。现在有三种：`dsh`（DeepSeek harness，缺省）、`codex`（OpenAI Codex CLI）和 `agy`（Google Antigravity CLI）。run 默认值与初始节点覆盖记在 `run_started` 事件里，resume 和 confirm 回放后续修订；同一个 home 里不同运行时的 run 可以并存。
- 制品：节点的产出，只有两种形式：写进工作区 `.dsh-outputs/` 的文件，或者提交到这个节点自己的分支上的代码。运行时按 `node-spec.yml` 里的声明去收集。
- 图：一个 YAML 文件，写明有哪些节点、制品怎么传、失败了转到哪、哪里停下来等人确认。加载时完整校验一遍。一次派发及其在途实例运行期间，使用的图修订不会变；需要调整时，在没有在途实例的安全边界用 `resume --graph` 显式提交新版本，见[调整流程后继续](#调整流程后继续)。
- 现场构图（compose）：发起时不选图，就由 composer 读任务：先确认任务成立，再看结构够不够（谁出规格与验收、谁独立验证、验证不过沿哪条回环），最后才比成本（用量、可能的问题、定位难易），决定这次用哪种结构（一个节点、某条内置图，或者现场写一张图），再照它交付。拿不准时偏向结构更多的一侧；单节点图只用于改完自检即可、无需独立验证的任务。需求不成立（当前仓库不可行、验收自相矛盾或说不出做完长什么样、决定性歧义、与仓库既有验收冲突而任务未取舍）时不产图，run 诚实失败，原因以「规划拒绝执行：」开头，不进入执行、不重试；按理由补全或澄清后重新发起，或显式 `--graph` 跳过规划。规划时能看到每个 preset 的用途说明和预算、每张图的描述。想自己定流程，发起时选图，或者去图工坊画一张。
- mainline：run 成功后得到的那条分支（`refs/heads/run/<id>/mainline`），也就是你要取回的东西。`fetch` 把它变成你仓库里的同名分支，`merge` 和 `pr` 把它合进 main。

几个目录别搞混：

| 路径 | 归属 | 内容 |
|---|---|---|
| `~/.dsh-orchestra`（`--home` 可覆盖） | 编排运行时 | projects、presets 注册表、图、缓存 |
| `$DSH_HOME`（默认 `~/.dsh`） | dsh 本体 | 模型凭据与模型配置（orchestra-node profile，见[模型与凭据](#模型与凭据)） |
| `~/.codex` | Codex 本体（可选运行时） | 登录凭据与模型配置；Lura 不读不写，只用 `codex login status` 看登录态 |
| `~/.gemini/antigravity-cli` | Antigravity 本体（可选运行时） | 登录凭据、配置与会话存档；Lura 不读不写，只用 `agy login --status` 看登录态 |

## 命令行模式

网页界面做的每一步，命令行都有对应的命令。下面是用命令行跑一个任务的过程。

### 真实运行

发起前会先检查两件事，不过就直接报错：每个节点的 `node.patch.yml` 得在（随包自带；`<home>/presets/` 里的定制副本得完整），以及所选运行时在不在 PATH 里（缺省 dsh；`--runtime codex` 时是 Codex CLI；`--runtime agy` 时是 Antigravity CLI）、图里要求的守护进程在不在。CLI 只检查各节点实际涉及的运行时。自动规划先检查规划节点，续跑会复用兼容结果，检查仍可能派发的节点，包括可能因回环再次执行的节点。

启动时会打一行当前是哪种模式。dsh 运行时装了节点代理插件（需要 pnpm）是增强模式，每个节点的用量和结束原因统计得更细；没装就是黑盒模式，按退出码和时限判断节点成败。Codex 与 Antigravity 运行时分别用随包发布的桥接（`codex app-server` / `agy acp`）走同一条节点代理协议，是增强模式；桥接文件缺失或带 `--no-plugin` 时分别回退 `codex exec` / `agy -p` 黑盒。各种模式的交付结果一样。

dsh 运行时模型没配的话用的是 `deepseek-official/deepseek-flash`；Codex 与 Antigravity 运行时用各自模型目录的缺省型号（发起时读取并固定）。换模型见[模型与凭据](#模型与凭据)。

```bash
# 需求 → 实现 → 独立验证；验证不过带着测试报告回去重修，最多 3 轮
lura run --project demo --task "实现用户登录接口" --graph code-loop
# delivered: 图 code-loop@1.0.0 全部 3 个节点成功交付
# mainline: refs/heads/run/rmtmggnvcv1r8/mainline@…
# run: rmtmggnvcv1r8
```

`dev-flow` 是六个节点的流水线：需求、架构、并行编码、验证、冲突解决、部署。跑到部署之前它会停下（退出码 0），等你 `confirm` 放行或者 `confirm --abort` 放弃，见[中断、恢复与人工门禁](#中断恢复与人工门禁)。任务能拆成互不干扰的几块时用它；一般写代码，`code-loop` 就够。

### 拆成多次 run（原子图接力）

`code-loop` 把「写完再验证、不过再修」放在一次 run 里自动循环。你也可以把它拆成几次 run，一轮一轮自己发起（或者交给你的 agent 会话）：先用 `code-single` 交付，再用 `verify-single` 对着这次交付做独立验证，红了就再发一轮修复。每次 run 有自己的工作树和报告，上一轮的代码通过 `--base` 接进来。

改动很小、范围明确时，可以不用 composer 先去判断，直接一个节点做完：

```bash
lura run --project demo --task "把超时从 3s 调到 10s 并补一条用例" --graph code-single
```

要独立验证，就接着发第二轮：

```bash
# 第一轮：交付
lura run --project demo --task "实现 X，验收：…逐条可判定…" --graph code-single
# delivered: mainline = run/<id1>/mainline

# 第二轮：对着第一轮的交付做独立验证（待验证的代码经 --base 进工作树；验收标准写进任务）
lura run --project demo --task "独立验证当前检出的 X 实现。验收标准：…逐条…。
  结论必须写入 test-report，red 时逐条列失败要点" --graph verify-single --base run/<id1>/mainline

# 看结论再决定下一步。run 是 delivered 只说明验证跑完了，不代表验证通过：
lura report --project demo --run <id2>
#   green → fetch / merge / pr
#   red   → 再发一轮修复，把报告里的失败要点写进任务：
lura run --project demo --task "修复 <id2> 报告的失败要点：…（逐条），改完跑通相关测试"
  --graph code-single --base run/<id1>/mainline
```

什么时候用哪种：

| 你的情况 | 用什么 |
|---|---|
| 验收标准能写清楚，希望它自己修到过为止 | `code-loop`，最多自动重修 3 轮 |
| 每一轮之间要自己看一眼、单独审一次，或者想从几个角度各验一遍 | 拆成多次 run；同一次交付可以并行发几个 `verify-single` |
| 改动很小 | `code-single`，需要的话再补一轮 `verify-single` |
| 拿不准 | 不选图，让 composer 判断 |

拆开以后有一点要注意：上一轮的测试报告、规格摘要不会自动传给下一轮，要把要点写进下一轮的任务描述里；代码靠 `--base` 接续。

## Web 界面

```bash
lura web
# web: http://127.0.0.1:8787（Ctrl-C 停止；在跑 run 不受影响，可 resume）
```

只监听本机的 127.0.0.1，没有登录，不要暴露到外网。项目可以在界面上加，也可以用 `init`。

打开发起表单、切换图、改运行时或型号时，网页检查当前图实际使用的运行时和节点模板。「自动」只检查已知的第一步。缺少执行命令、dsh 版本不符合要求、模板不齐或节点必需的视觉能力不满足时，页面给出对应运行时和节点，处理完点「重新检查」。登录状态无法确认时会提示。检查保留任务与覆盖，提交时服务端再校验一次。图工坊新建会话时检查 dsh 和构图模板。

<a id="windows-permissions"></a>

**Windows 权限提示**　为让节点能在独立工作树中提交 Git 变更，CLI 对所有真实任务节点设置子进程环境变量 `DSH_PERMISSION_MODE=danger-full-access`（Codex 运行时不用这个变量，改为给 `codex` 传 `-s danger-full-access`，效果相同）。即使只生成文件、自动规划、测试、重试或续跑，也会使用该模式。节点环境中的同名值会被覆盖，子进程可能继续继承。自定义 dsh 配置可能影响实际权限。全局配置保持不变。按 dsh 内置预设，节点及其命令可用当前账户权限修改工作区以外的文件，包括源仓、其他任务和本地配置。仅运行可信的任务、仓库、图和模板。Web 界面不展示该底层权限说明，实际执行策略不变。

独立的图工坊会话和模拟运行（`--fake`）不注入此变量。Linux 和 macOS 的权限策略保持不变。历史任务仍按当次执行记录解释权限错误。

配置提示不拦截发起。dsh 运行时的任务和图工坊使用 dsh 的凭据；Codex 和 Antigravity 分别用 `codex login` 和 `agy login` 配置各自的登录。失败页按该次失败实际使用的运行时给出步骤。用环境变量提供密钥时，没有凭据文件也可以运行。否则，在终端运行 `dsh web`，打开它显示的网址，在模型设置里选择服务，登录或保存 API 密钥。改过第三方模型配置后，用 `lura doctor --fix` 同步到任务节点。务必和启动 Web 的终端使用同一个 `DSH_HOME`；若更改了环境变量，要从新环境重启 Web。模板装在编排目录，启动时指定过 `--home` 则安装也要用同一目录。详见[模型与凭据](#模型与凭据)。

界面左边是工作区栏，右边是内容区。地址栏的 hash 可以直接访问、刷新和回退；侧栏能收成一条窄条，收起后留着发起 run、图工坊、图库三个图标。

工作区栏上方有「发起 run」、搜索框和「资产」（图工坊、图库）。下面按项目列出任务，每 5 秒刷新。正在跑或等确认的任务也会置顶在「进行中」。按 Ctrl+K（Mac 上按 ⌘K）聚焦搜索框，输入项目名、任务内容、run id 或图 id 即可筛选，按 Esc 清空。搜索范围是侧栏可见项目及每个项目最近 50 条任务，也能找到还没有任务的项目。搜索时，命中的活跃任务只在「进行中」显示一次，按回车打开第一条可见的任务。

| 路由 | 视图 |
|---|---|
| `#/` | 工作台（发起 + 等待确认 + 进行中 + 最近） |
| `#/graphs` | 图库（注册图 + 内置图） |
| `#/graphs/<图id>` | 图库深链：直达该图的预览 |
| `#/p/<slug>/r/<run-id>` | run 会话（图监督） |
| `#/p/<slug>/r/<run-id>/n/<inst>` | 节点会话（按该实例实际运行时分流，见[节点会话](#节点会话)） |
| `#/studio` | 图工坊（聊天构图） |
| `#/studio/<会话id>` | 构图会话（左边图画布，右边聊天） |

### 工作台

落地页 `#/`，从上到下四块：发起表单、等待确认、进行中、最近。

发起表单（侧栏按钮打开的是同一张）以任务框打头，下面一排是项目、图、起点分支、运行时四个选择。运行时默认 `dsh`，也可以选 `codex` 或 `agy`。起点分支显示 `main（默认）`，与命令行一致。如果分支列表中没有 main，请选一个已有分支。若草稿中的分支已不存在，请重新确认起点。图默认选「自动」，系统会根据任务安排步骤。只有想调整规划这一步的模型或用量时，才需要选「配置自动规划」。选了一张具体的图，才会出现图配置面板，点节点可以先选运行时，再从对应目录选模型和思考深度，也可调整 token 上限和时限。运行时默认跟随整个 run。换某个节点的运行时会重置该节点不兼容的型号和深度，其他节点的设置照常保留；token 上限选档位（低 / 中 / 高，或自定义填数），时限填数字再选单位。改回「默认」或清空数字框就回到 preset 的默认值，改过的节点会高亮。这些覆盖会记进 run 的事件，resume 时不用重填。并发数由系统安排，命令行仍可用 `--jobs` 指定。展开「任务预算」能填 run 级的 token 预算（默认 0.8M），它只是给 composer 的参考，不是硬上限，见[花费与预算](#花费与预算)。选「自动」时，规划依据按预计用量、可能的问题、定位难易和交付充分性四个维度记录；需求不成立时不会产图，run 会直接失败并说明原因。提交后页面自动跳到新的 run。

等待确认里是停在人工门禁的 run，每一行直接有「放行」「放弃」按钮。进行中是还没结束的 run。最近是最多 12 条已结束的 run，按时间倒序，新失败的排在最上面。任务列表里的混编 run 显示组合标记，例如「AGY · Codex · dsh」。单用 Codex 或 Antigravity 时显示对应标记。什么都没有的时候显示介绍页。

### 附件与多模态输入

任务框下方的「+」添加附件；把文件拖到发起卡片上也行，工作台整页都可以落；截图后在任务框里直接粘贴，图片就变成一张附件卡。一次最多 20 个，单个不超过 50 MiB，合计不超过 100 MiB。超出的那几个会被拒掉并在卡片下方说明原因，同一批里其余文件照常加入。

每张卡片有缩略图（图片）或类型缩写、文件名、类型和大小。文件名可以改；说明框可以补充这份材料的用途或上下文（可选），节点会连同文件名一起看到。上下箭头调顺序，顺序就是清单顺序，也是节点看到的顺序。眼睛图标预览：图片直接看，文本类文件显示前 64 KiB；下载图标取回原文件。HTML、SVG 这类可执行内容只给下载，不内联显示。只带附件、不写任务也能发起，列表里显示为「附件任务」。

PNG、JPEG、WebP、GIF 四种图片作为图片输入送给模型；PDF、Office、SVG、压缩包、代码、数据等一律按普通文件交付，节点拿到的是工作区里的路径和你的说明，模型不会「看到」它们的版面。dsh 和 agy 需要各自的节点增强组件才能送图，Codex 也支持直接送图。任一涉及的运行时无法送图时，发起会被阻断，提示会标明对应节点。复用原附件时同样会核对实际图片。选了具体的图以后，如果其中有节点的模型不支持图片输入，预检会提示你改选支持图片的模型或移除图片。

任务和附件一起存草稿：刷新、关掉页面再回来都还在，文件字节存在浏览器的 IndexedDB 里。发起时附件和任务在同一个请求里上传，进度条走完、run 确认建立后才清草稿；上传被拒或启动失败，材料原样留着，改完再发。run 页面的任务区列出这次发起的全部附件，预览和下载与发起时一样。失败或想换参数重跑时点「重新发起…」，原附件自动带入并标「复用原附件」：不复制文件，直接引用原快照，所以不能切换项目；可以改名、改说明、删掉几个，也可以再加新文件。命令行对应 `run --attach` 与 `--task-file`，见 [run](#run)。

### 图库

在 `#/graphs` 按用途选流程。比如改一处文案可以选 `code-single`，开发功能还要独立验证可以选 `code-loop`。点一行看完整说明和流程图，再点图上的步骤，看它需要什么、产出什么、用哪个 preset、预算多少。没有说明的图只显示标识和来源。

点「用这张图发起」会打开已选好图的表单。拿不准时，在 `compose` 的预览中点「使用自动规划」，或者在工作台保留「自动」。提交前可以修改项目、任务和起点分支。自建图可以归档，归档后会从列表和发起表单中隐藏，在「已归档」中恢复后即可再次使用。

### 图工坊（聊天构图）

`#/studio`，和 agent 聊天把图画出来。左边是图，右边是对话。你描述想要的图，agent 每轮改一版，改完立刻用和运行时一样的规则校验，画布顶上显示「验证通过」或者「静态验证未通过」，没通过的错误就列在图下面。首轮也会带上可用 preset 的用途说明、预算和可用图的描述。有规划说明时，可在画布下方展开「规划依据」。满意了点「定稿入图库」，等于命令行的 `graphs register`。

每一轮都会真的调用模型，所以 dsh 的凭据也得在（composer 随包自带，不需要安装）。每一轮都带着之前所有轮的内容，轮数越多越费 token。server 重启以后，以前的会话只能看，要接着聊得开新的。会话存在 `<home>/studio/<id>/` 下，删掉目录就是删会话。

### run 会话（图监督）

`#/p/<slug>/r/<run-id>`。页面顶部是 run id、任务摘要、图与涉及的节点运行时、状态和动作按钮：运行中可以「停止」，等确认时可以「放行 / 放弃」，停止后可以「恢复」，交付后多出取回交付的按钮（见[取回交付](#取回交付)）。点了按钮，结果条会出现在正文顶部，命令行的原始输出默认折叠在里面。

较长的任务可以展开「任务原文」查看。需要你确认的操作、交付后的集成状态或自动规划采用的图会显示在执行图上方。页面主体是这次 run 的图。节点按执行的先后分层排，一张张小卡片；右上角的标记是状态（绿点成功、蓝点运行中、空心圈就绪、红菱失败），验证节点那里是绿色对勾或红色叉，一眼能看出验证过没过。边上的条件、门禁和失败回边都写成带底色的小标签（比如「验证通过」「人工门禁」「验证未过 · 最多 2 次」），鼠标放上去能看到原始条件；虚线是失败回边。图比内容列宽时在图内横向滚动。

任务失败时，先看执行图，点开相关步骤就能看验证结论和产出。如果是交付检查发现了具体问题，比如未检测到可交付的文件改动，图上方会直接说明原因。这并不表示你需要修改任务。超时、达到用量上限或有确切的模型认证错误时，页面会提示可以怎么处理。缺密钥或认证失败时，展开「如何配置」查看具体步骤。这里说的是当次失败，不代表现在仍有问题。检查只看凭据文件在不在，不能验证密钥、网络或模型服务。

需要排查时，在页尾「执行记录」里查看各次尝试，展开「诊断原文」核对具体报错。任务原文还在时，可以点右上角「重新发起」核对预填的项目与任务。图、分支和预算回到默认值，确认后才会创建新 run，原有发起草稿不受影响。即使原任务是模拟运行，在网页重新发起也会实际调用模型。

点一个节点，右边展开一张卡：它每次尝试的结论、登记的制品（点开就地看内容）、过程信息（第几次尝试、分支、token、失败原因、工作树路径、当次派发使用的运行时、已记录型号与参数覆盖）和 preset 契约；有会话记录的话，可以从这里进节点会话。

run 没结束的时候，点执行图里的节点，右侧抽屉顶部的「参数」卡可以直接改这个节点的运行时、模型、思考深度、token 上限和时限，新参数从下一次派发生效，见[运行中调整节点参数](#运行中调整节点参数)。图上被调过参数的节点会多一行蓝色标注。

有制品时，图下面按实例分组展示。每组列出用过的制品和产出的文件，点开就能看，图片直接显示，超过 512KB 的文本会截断。时长、总用量、每次尝试、人工确认和流程跳转都在「执行记录」里。用过多个运行时或型号时，展开「分项用量」可看各自的上报用量与覆盖率。

使用自动规划时，「执行记录」会简要说明任务是怎么安排的。有具体理由时，展开「规划依据」可以看当时按预计用量、可能的问题、定位难易、交付充分性四个维度的考虑和没有采用的方案。这些是规划时的判断，不是实际用量或失败原因。规划拒绝执行时没有图，执行记录直接给出拒绝原因。要核对原文件，可在制品区打开 `routing-decision.json`。要复用这次当前的图，点「流程」行的「沉淀入图库」，等于命令行的 `graphs save`，默认保存当前修订。修订过的 run 会显示当前修订号和版本记录，原自动规划记录保留为历史。

交付后的 run 在状态卡的「集成」行显示有没有合进 main、推送了没有、PR 是什么状态。仓库有 `origin` 的看远程这一组，没有的看本地这一组；查不到的时候显示「未知」，鼠标放上去能看到原因。

有一种情况画不出图：run 用的是按文件路径加载的图（`--graph /path/to/x.yml`）。这时页面只给一句说明和一个到图库同名图的链接。以后想看图，先用 `graphs register` 把它注册进去。

### 节点会话

`…/n/<inst>`，只读回放这个节点里 agent 的工作过程：你给它的任务和它的回复（markdown 渲染，思考过程默认折叠）。工具调用不显示，只在顶部注明收起了多少条。实例还在跑时内容实时更新。会话记录不存在或者格式认不出来时，页面只显示原因。记录从 `$DSH_HOME`（默认 `~/.dsh`）读，web 只读不写。Codex 运行时的节点没有网页回放：页面会直接写明原因并指路——会话由 Codex 自己保存在 `~/.codex/sessions`，用 `codex resume` 或 Codex 桌面端打开（按工作目录 `worktrees/<run>-<节点>` 或任务原文找；worktree 被 Lura 回收后档仍在）；它做了什么也可以看运行记录和它交付的制品。Antigravity 会话由其 CLI 保存，可用 `agy conversations list` 或 `agy --conversation <id>` 查看。混编 run 中的 dsh 实例仍可在网页回放。

### 实时性与边界

页面靠服务器推送自动刷新，每 5 秒轮询兜底。可继续执行的失败 run 保持刷新，便于看到修订和续跑结果。

网页界面做不到的几件事：图不能在上面拖拽修改（要改图去图工坊），也没法打断正在跑的那次尝试（改参数从下一次派发生效）；`presets install` 和 `gc` 只有命令行。加项目时填的 Git URL 只接受 `https://`、`git@`、`ssh://`、`file://` 这几种开头，地址里带着账号密码的会被拒绝。

## 命令参考

下面的 `usage:` 行和命令自己的帮助文本一致。`-v` 看版本，`-h` 看全部子命令，`<cmd> -h` 看单个命令，它们的退出码都是 0。`-h` 只打帮助、不执行命令本身，连会落盘的 `presets install -h` 也一样。不带参数、命令拼错或者缺必填参数时，会打印用法并以退出码 2 退出。

### init

```
usage: init <git-url|本地路径> [--name <slug>] [--home <dir>]
```

注册项目：把源仓库克隆成 `<home>/projects/<slug>/repo.git`（bare）。源可以是本地路径或 git URL（`https://`、`git@`、`ssh://`、`file://`），本地源必须已经是 git 仓库。`--name` 默认取路径或 URL 的最后一段，去掉 `.git`。

- 输出 `project:`、`repo:`、`base:` 三行，base 是这次交付的起点 commit。
- 源仓库有未提交的改动时会列出警告，这些改动不参与交付。
- 基座仓里的提交身份固定是 `lura <lura@local>`，不用你的全局 git 配置。
- 以后每次 run 启动前，基座仓都会先从源同步一次，所以本地的新提交、新分支不用手动弄进来。URL 源同步失败时 run 会报错。
- 不 `init` 也能直接 `run --source <本地路径>`，顺手注册；URL 源必须先 `init`。

### projects

```
usage: projects [--home <dir>]
```

只读，列出全部已注册的项目，一行一个，按最近活跃排序（最新 run 在前的靠前，没跑过 run 的排最后）：

```
demo    /home/user/proj            12 runs  latest rmtmgg0ou1kyp delivered
webapp  git@github.com:acme/w.git   3 runs  latest rmtxxxx1234 awaiting-confirm
old     /home/user/legacy           0 runs  —
```

slug 是 `<home>/projects/` 下的目录名。source 是 `init` 时记下的本地路径或 git URL，读不到时显示「未知」。runs 是事件日志的个数；latest 是最新一次 run 的状态，算法和 `status` 一样，没跑过显示 `—`。忘了项目名的时候，按 source 那一栏找到你的仓库目录就行。

### presets install

```
usage: presets install [--home <dir>] [--presets <src-dir>] [--reset-official]
```

官方 preset 不需要安装：它们随 npm 包一起装，Lura 直接从包里读（升级 Lura 即升级）。这条命令默认只做环境装配，不改动 `<home>/presets/` 里的任何用户副本；第一次装好 Lura 后跑一次即可，升级后一般不用再跑，重复执行没问题。它做这些事：

- 在 `$DSH_HOME/profiles/orchestra-node` 装 orchestra-node profile（用 pnpm link 到随包的插件，最多等 180 秒）。失败只是警告（警告里带 pnpm 的错误码；Windows 上常见原因是没有符号链接权限——开「开发者模式」后重跑），退回黑盒模式。本机没装 dsh（只用 Codex 或 Antigravity）时这一步整个跳过：不往 `$DSH_HOME` 写东西，也不跑 pnpm。
- 把别的 dsh profile（比如 dsh web）里已经配好的模型配置，同步到这个 profile 的 `cordis.patch.yml`。旧版本留在 `<home>/dsh/settings.yaml` 里的全局配置会被一次性迁移过来，原文件改名成 `.migrated` 留着。模型和凭据见[模型与凭据](#模型与凭据)。

`--reset-official` 是显式对齐开关：检查 `<home>/presets/` 里和官方同名的副本，只有整棵目录树与随包完全一致的托管副本才直接删除；改过的、带新增文件或空目录的、缺文件或读不了的、旧版内容的、以及用 `--presets` 显式装入的副本，都会先放进 `<home>/presets/.retired/` 保留，再由随包版本接管。备份目录使用 `<id>`、`<id>-1`、`<id>-2`… 中第一个空位，绝不覆盖旧备份；命令会打印每个副本的实际备份路径，需要继续使用时把它拷回 `<home>/presets/<id>` 即可。

`--presets <src-dir>` 是另一种用法：把 `<src-dir>` 里的每个 preset 装进 `<home>/presets/`；同 id 的已有目录会先备份到唯一的 `.retired/` 路径，不覆盖历史备份，其他 preset 不动。自定义 preset 放进用户目录就是耐久的，不会被执行默认安装清掉。从 src 装进去的副本清单标 `custom`，即使和官方同 id 也算你的定制、优先生效。`--reset-official` 与 `--presets` 不能同时使用。

输出 `presets:`（随包数 + 用户数）、`bundled:`（随包 id）、`retired:`（保留的备份及实际目录，一条一个 id）、`cleaned:`（仅 `--reset-official` 删除的整树完全一致副本）、`installed:`（`--presets` 装入的 id）、`model profile patch:`、`node profile:`、`codex runtime:`、`agy runtime:` 几行；没有对应动作的行不打印。

### run

```
usage: run --project <slug> (--task <text> | --task-file <path> | --run <id> --input <sha>) [--attach <path>]... [--source <path>] [--graph <name|path>] [--base <ref>] [--runtime <dsh|codex|agy>] [--budget <tokens>] [--fake] [--inject <node>=<mode>[,...]] [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--jobs N] [--no-plugin] [--home <dir>] [--presets <dir>]
```

| 选项 | 说明 |
|---|---|
| `--project` / `--task` | `--project` 必填；任务原文由 `--task`、`--task-file` 之一提供（二选一），网页服务则用 `--run` 加 `--input` 带入已建好的快照。task 原样发给每个节点；只带附件、不写文字也能发起。 |
| `--source` | 项目还没注册时，用这个本地路径顺手注册。 |
| `--attach <path>` | 可重复。把本地文件按给出顺序登记为附件，每次 run 最多 20 个、单个 50 MiB、合计 100 MiB。附件连同任务原文一起存成这次 run 的输入快照（`refs/run/<id>/input`），每个节点工作区里的 `.lura-input/` 都有同一份：PNG / JPEG / WebP / GIF 作为图片输入送给模型，其他文件由节点按路径读取。dsh 与 agy 黑盒模式下带图片会被拒绝；agy 增强路径（ACP）另受单图 20 MiB / 合计 30 MiB 限制。 |
| `--task-file <path>` | 任务原文来自一个 UTF-8 文本文件，与 `--task` 二选一；用它或 `--attach` 都会建输入快照。 |
| `--run <id>` / `--input <sha>` | 网页服务内部使用：`lura web` 先建好快照，再用这两个参数让 CLI 以指定的 run id 发起；`--input` 必须等于该 run 的 `refs/run/<id>/input`，不能与 `--task`、`--task-file`、`--attach` 同用。手工发起不需要它们。 |
| `--graph` | 用哪张图，见下。不填就是现场构图（内置的 `compose`）：先确认任务成立，再看结构够不够，最后比成本；需求不成立时不产图，run 直接失败并说明原因，不重试（见[失败之后怎么办](#失败之后怎么办)）。 |
| `--base` | 起点分支或 commit，默认 main，也可以写 `run/<id>/mainline`。解析结果会打在启动行里（`base: <ref>@<sha10>`）；镜像里没有 main 又没指定时报错。每次 run 启动前会先从源同步镜像，所以本地路径源直接写你当前的分支名，就能拿到最新的提交。基线 commit 记在 `run_started` 事件里，之后分支再动，不影响 resume 和 confirm。 |
| `--runtime` | 节点运行时：`dsh`（缺省）、`codex` 或 `agy`。作为 run 默认值，未单独指定运行时的节点使用它。图工坊（聊天构图，`#/studio`）恒为 dsh。Codex 或 Antigravity 要先装好并登录，见[装 Codex](#装-codex可选第二运行时)与[装 Antigravity](#装-antigravity可选第三运行时)；不认识的值直接报错，不会静默回落到 dsh。 |
| `--budget` | 正整数，单位 token。只是 composer 决定结构时的一个参考，运行时不会拿它卡任何节点。节点默认只有异常兜底，想真正卡住某个节点用 `--node-budget` 或 `--node-time`，见[花费与预算](#花费与预算)。 |
| `--node-runtime` | 显式选图时按节点覆盖运行时，例如 `--graph code-loop --node-runtime requirement=agy,dev=codex,verify=dsh`。每个节点按自己的运行时校验型号、思考深度和图像要求。失败不会自动换运行时。 |
| `--node-model` | 给单个节点换模型：`<节点>=<provider>/<型号>[,...]`，比如 `zai-coding-cn/glm-4.7`。型号必须在所选运行时的 `models` 目录里（`models --runtime <运行时>`；Codex 形如 `codex/<型号>`，Antigravity 形如 `agy/<型号>`），不在会报「未知模型」并列出你能选的。没写的节点用它 preset 里的默认型号，preset 也没写就用全局缺省。还有一个限制：preset 声明了 `model_requires: [vision]` 的节点（比如 ux-eval），选的型号没有声明支持图片输入时，发起时就会拒绝。要用它，发起时得用 `--graph` 选定一张图；节点名不在图里会报错。覆盖会记进 `run_started`，resume 和 confirm 时自动沿用。 |
| `--node-effort` | 单个节点的思考深度：`<节点>=<深度>[,...]`。值域随运行时：dsh 是 `off\|high\|max`，默认 high；Codex 是 `none\|minimal\|low\|medium\|high\|xhigh`；Antigravity 是 `low\|medium\|high\|xhigh\|max`（型号目录里声明了别的档位也认），不写就用运行时缺省。其余和 `--node-model` 一样。 |
| `--node-budget` | 单个节点的 token 上限：`<节点>=<正整数>[,...]`，这是唯一的节点 token 约束（preset 里的 `budget.max_tokens` 已不生效）。用到 80% 时提醒收尾，到上限取消这个实例；不填就只有 1 亿的异常兜底。重试次数不归它管。其余和 `--node-model` 一样。 |
| `--node-time` | 单个节点的时限，单位秒：`<节点>=<正整数>[,...]`，这是唯一的节点时限（preset 里的 `budget.wall_clock_s` 已不生效）。用到最后四分之一（至少留 15 分钟）时提醒收尾，到点才终止；不填就只有 24 小时的异常兜底，不定时收尾。其余和 `--node-model` 一样。 |
| `--jobs` | 并发数，默认 `max(1, min(8, 总内存/2/300MB, CPU数-1))`。 |
| `--no-plugin` | 强制用黑盒模式，不用节点代理插件。 |
| `--presets` | preset 注册表目录，默认 `<home>/presets`。 |

`--graph` 的值如果是存在的文件路径，就按路径加载；否则当图名找，注册到 `<home>/graphs/` 的和内置图都在范围内。`dev-flow` 取最高的版本，`dev-flow@1.x` 取 1.x 里最高的，`dev-flow@1.0.0` 要精确对上。同一个名字在注册图和内置图里都有，会报歧义。想让自建的图能按名字引用，先 `graphs register`。

结束时打印终态、`mainline` 和 run id。`delivered` 退出 0，`failed` 退出 1，停在门禁（`awaiting-confirm`）也退出 0。

### resume

```
usage: resume --project <slug> --run <id> [--graph <name|path>] [--retry] [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]
```

接着跑一个没结束的 run（中断、崩溃、断电之后）。不传 `--graph` 时，当前执行图按这个顺序找：当前修订存档；现场构图那次采纳的图；run 日志里记的图 id，去注册图和内置图里找。新 run 会在发起或采纳时把起始执行图存进 git，所以通常不用重传。旧日志里按临时路径加载、没注册且没有存档的图，需要重传 `--graph` 并将其作为新修订接受，或者先 `graphs register`。

中断时还在跑的那些实例按崩溃处理：节点有崩溃重试额度就重试，没有就判失败。对已经 `delivered` 或 `aborted` 的 run，`resume` 不做任何修改，直接返回原来的终态。run 所在进程仍持有写锁时，不能从另一边改图。

`--graph <name|path>` 是提交图修订的唯一入口，见[调整流程后继续](#调整流程后继续)。`--retry` 对已失败的 run 追加一次尝试，已完成且仍适配当前图的节点不重跑。`--node-runtime` 等五个 `--node-*` 旗标在续跑的同时修订节点参数（见[运行中调整节点参数](#运行中调整节点参数)），可以和 `--graph` 一起提交；run 已 `delivered` 或 `aborted` 时和 `--graph` 一样被拒绝。

### confirm

```
usage: confirm --project <slug> --run <id> [--abort] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]
```

处理停在人工门禁的 run。不带参数是放行，接着往下跑；`--abort` 是放弃，run 的终态是 `aborted`（不算失败），退出码 0，后面的节点不再执行。对已经结束的 run 什么都不做。`confirm` 不接受 `--graph`，要调整当前图请用 `resume --graph`。

### 调整流程后继续

run 停住或中断后，可以保留同一个 run，显式提交一份新图：

```bash
lura resume --project demo --run <run-id> --graph my-flow@1.1.0
# 已 failed 的 run 必须同时明确重试：
lura resume --project demo --run <run-id> --graph ./my-flow.yml --retry
```

`resume --graph <name|path>` 是修订当前图的唯一入口。新图先走与发起时相同的解析和静态校验，非法候选不会写事件或改变图版本。supervisor 仍在运行时不能改图；孤儿和未收集的尝试会先按旧图收敛，只有全部在途实例收尾后才切换。`interrupted` 可以直接修订，进入时已经 `failed` 必须带 `--retry`，`delivered` 与 `aborted` 不接受修订，`confirm` 也不接受 `--graph`。收敛过程中如果某个在途实例按崩溃判死、又没有重试或路由可走，run 会转为 `failed`，这次修订不会被接受，带上 `--retry` 重新提交即可。run 还在规划段（现场构图尚未采纳执行图）时不能修订，修订候选也不能再包含构图节点：规划只在发起时做一次。

切换后，节点定义、preset 与直接上游语义都未变的有效成功结果会直接复用，原有分支和制品不重跑。新增节点、定义变化的节点，以及上游语义变化的下游节点会重新执行。候选图与当前图只有名称、版本或排列顺序等展示差异时，不追加修订事件。移除节点不会阻塞新图收敛，它的历史实例、分支、制品和事件仍保留。定义没变的节点按原来的节奏继续：已就绪但还没派发的工作包会重新排队；验证红之后还没来得及跑的修复会接着跑并重新验证；已确认过的人工门禁不再询问，门禁两端的节点定义变了才需要重新确认。

修订历史保存在 run 的 git 存档中，已接受版本不可覆盖。`report` 和网页 run 页显示当前图及 `r<修订号>`，节点时间线标出实例所属修订；网页图接口可用 `rev=N` 回读历史版本。`graphs save` 默认沉淀当前修订。自动重试与路由预算按 run 跨修订累计，改图不会清零已经消耗的额度。

### 运行中调整节点参数

CLI 可以在同一个 run 里换运行时。以 `code-loop` 为例，若 dev 节点失败，要改用 dsh 重试并撤销旧型号和思考深度覆盖，可以执行

```bash
lura resume --project demo --run RUN_ID --retry --node-runtime dev=dsh --node-model dev= --node-effort dev=
```

用 `revise --node-runtime dev=` 可恢复 run 默认运行时。切换时未指定的型号与深度覆盖会保留，若与目标运行时不兼容，整批修改都会被拒绝，请在同一条命令里改选或清除。带原生图片时，dsh 和 agy 需要增强模式，Codex 黑盒也能送图。分轨节点的切换适用于全部轨的后续尝试。规划图尚未采纳、已交付或已放弃时不能修改。`confirm` 不接受节点参数。

run 跑着的时候想换模型、改思考深度、放宽或收紧 token 上限和时限，不用停下来重发。参数不是流程结构：改它不换图版本，已经完成的节点不重跑，正在跑的那次尝试也按原来的参数跑完；**新参数从下一次派发开始用**——还没轮到的节点、失败后的自动重试、点「继续执行」补的那次尝试。

网页上，run 页点执行图里的节点，右侧抽屉顶部的「参数」卡包括运行时、模型、思考深度、token 上限和时限。换运行时时，表单会把不兼容的旧型号和深度重置为「默认」，点击「应用」时一并撤销这些覆盖；token 上限是档位下拉——默认、低（1M）、中（5M）、高（20M）或自定义（按 token 填，旁边即时显示缩写），不必先弄清 token 的计量单位；时限填数字再选小时、分钟或秒。选回「默认」或清空数字框，就是撤销那项覆盖，回到节点默认值。有改动时「应用」才亮起，点下去后卡片里会显示等待生效、已生效，或者被拒绝的原因。命令行：

```bash
# supervisor 还在跑：写进这个 run 的请求箱，它在下一轮派发前应用
lura revise --project demo --run <run-id> --node-model coder=zai-coding-cn/glm-4.7 --node-effort coder=high
lura revise --project demo --run <run-id> --node-time testing=1800 --node-budget coder=2000000
# 撤销某项覆盖：值留空，回到节点默认
lura revise --project demo --run <run-id> --node-budget coder=
```

```
usage: revise --project <slug> --run <id> [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--wait <ms>] [--home <dir>] [--presets <dir>]
```

`revise` 只改参数，不启动也不续跑 run。supervisor 不在时（已停止、等门禁、崩溃之后），它直接写入，之后 `resume` 或「继续执行」按新参数派发；supervisor 在时，它把请求交给 run，缺省最多等 10 秒看结果（`--wait 0` 不等）。退出码 0 表示已生效或仍在等待生效，1 表示被拒绝，原因照原样打印。五个 `--node-*` 的值留空（如 `--node-budget coder=`）就是清除那项覆盖。

停着的 run 也可以在续跑时一步改好：

```bash
lura resume --project demo --run <run-id> --retry --node-model coder=zai-coding-cn/glm-4.7
```

这些情况会被拒绝：run 已经 `delivered` 或 `aborted`；还在自动规划、执行图没定下来；节点不在当前图里；型号或思考深度不在当前运行时的目录里；要看图的节点选了不支持图片的型号。被拒绝的修订不写事件，页面和命令行都会说明原因。失败的 run 可以改参数（终态不变），改完点「继续执行」或 `resume --retry`，重试就按新参数跑。

想马上换掉正在跑的那个节点：参数修订不打断在途尝试，要等它跑完或失败。先 `stop`（被终止的尝试按崩溃收敛），再 `resume`，重试就用新参数了。

每次修订都记在 run 的事件里：「流程」行的修订历史列出改了什么，节点卡上能看到每次尝试实际用的参数。

### stop

```
usage: stop --project <slug> --run <id> [--home <dir>]
```

停掉一个正在跑的 run，相当于在终端里按 Ctrl+C。从网页发起的 run 没有终端可以按，就用这个命令。停了以后 run 不算结束，之后可以 `resume` 接着跑，或者 `confirm --abort` 放弃。

supervisor 还活着时，它发 SIGINT 让进程组退出，退了以后报告一声。supervisor 已经不在了（比如崩溃留下的残留锁），会告诉你现在的状态和下一步。30 秒还没退出，就提示你稍后再试，或者自己 `kill <pid>`，退出码 1。

### status

```
usage: status --project <slug> [--run <id>] [--home <dir>]
```

不带 `--run`：列出项目全部 run，新的在前，每行是：

```
<run-id>  <图>  <运行时>  <状态>  <完成>/<总数> inst  [⏸门禁待确认][⚠N 孤儿待收敛]  「任务截断24字」
```

`<运行时>` 显示该 run 涉及的运行时。混编时用 `+` 连接，例如 `agy+codex+dsh`；已结束且有派发记录时只列实际派发过的运行时。旧日志缺省使用 `dsh`。

带 `--run`：每个实例一行（状态、第几次尝试、当次运行时和型号、分支、用量），后面是 token 合计与分账、路由记录、门禁记录和终态。例：

```
run rmtmgg0ou1kyp graph single@1.0.0 runtime dsh — delivered
  compose-1: succeeded (attempt 1) [dsh · 默认模型 / 未记录] [run/rmtmgg0ou1kyp/compose-1]
  deliver-1: succeeded (attempt 1) [dsh · 默认模型 / 未记录] [run/rmtmgg0ou1kyp/deliver-1]
terminal: delivered — 图 single@1.0.0 全部 1 个节点成功交付
mainline: refs/heads/run/rmtmgg0ou1kyp/mainline@ba16ec0f8b…
```

### report

```
usage: report --project <slug> --run <id> [--home <dir>]
```

打印一次 run 的报告，只读，不改任何状态。里面有：任务、图、运行时、状态、总时长；composer 选结构的记录；规格对账（需求节点把任务原文逐条对了一遍，列出它做的假设，需求节点一跑完就能看，发现理解偏了可以及时停）；解决思路（实现节点写了它怎么想的，还有它标出来的歧义解读和已知限制）；验证结论（每个验证节点的结论和原话，逐条验收的计数、失败明细、保留项和未验证项；带着保留项的 green 不等于全绿）；每个节点每次尝试的结果和制品；token 花费；失败的话还有归因和重跑建议，如果是 composer 选了单节点图之后失败的，会建议用 `--graph code-loop` 重跑。单独发的 `verify-single`，结论也在这里。run 没结束时提示可以 `resume`。报告、`status --run` 与网页按同一口径汇总已上报的四桶 token，显示上报覆盖率，并按实际运行时和型号分项。旧日志或宿主自决且未记录的型号显示为「默认模型 / 未记录」。

### fetch

```
usage: fetch --project <slug> --into <本地仓库路径> [--run <id>] [--home <dir>]
```

把 run 的 `mainline` 写成你仓库里的同名分支 `run/<id>/mainline`。只加这一条分支，你当前检出的分支和工作区都不动。同名分支已经存在、又指向别的 commit 时，会拒绝覆盖；确实不要旧的，用 `git branch -f run/<id>/mainline <sha>` 重置后再来。`--run` 默认取最近一次 delivered 的 run；没交付的 run 没有 mainline，所以只认 delivered。拿到分支之后怎么合，由你决定。

网页上点「更多」里的「只取分支到本地」即可执行这个命令。用本地路径注册的项目不用填路径；用 Git URL 注册的要填一次，界面会记住。

### merge

```
usage: merge --project <slug> --into <本地仓库路径> [--run <id>] [--branch main] [--home <dir>]
```

把 mainline 合进你的仓库。按仓库有没有远程分两种：

- 没有 `origin`：合入目标分支（默认 main，`--branch` 可改）。目标不是当前分支时会先 `git checkout` 过去，再用 `--no-ff` 合并，所以这个合并提交可以整体 `git revert -m 1`。目标分支不存在会报错。
- 有 `origin`：方向反过来。它检出 `run/<id>/mainline`，把本地 main 合进这条 run 分支（提交信息 `lura: merge main into run <id>`，不走网络），让你在 run 分支上测试。你的本地 main 不会被这个命令改写，之后它只通过远程 PR 合入后的 `git pull --ff-only` 更新。不然同一个合并会发生两次，SHA 不同，本地和远程的 main 必然分叉。测试通过后用 `pr` 推送开 PR。本地 main 落后 `origin/main` 时，会提示先 `git pull --ff-only`。没有 main 分支时跳过合并这一步，不挡路。
- 有 `origin`、但你明确写了 `--branch`：按第一种方式做，不过会警告，因为这样本地 main 和 `origin/main` 会分叉。想对齐回去用 `git fetch origin && git reset --hard origin/main`，先把未提交的改动处理掉。

三种情况相同的地方：工作区有未提交的改动挡住了 checkout，就停下并给提示，退出码 1；要合的内容已经在目标分支的历史里，什么都不做，退出码 0；冲突时 `git merge --abort` 回滚，停下来给出手工处理的提示，不会替你决定怎么解。

网页上的按钮也跟着分：没有 `origin` 时点「合并进 main」，可在「更多」中换目标分支；有 `origin` 时在「更多」中点「检出测试分支」。URL 项目如需本地测试，先在「更多」中选择本地副本，再按该副本的情况操作。

### pr

```
usage: pr --project <slug> [--into <本地仓库路径>] [--run <id>] [--base main] [--gh <path>] [--home <dir>]
```

把 run 分支推到远程并开 PR。按项目是怎么注册的分两种：

- 用 Git URL 注册的项目：镜像仓库的 origin 就是托管仓库，直接从镜像推（`git push origin run/<id>/mainline`），不需要本地副本，也不要传 `--into`，传了会被拒绝。推完用 `gh pr create --repo <owner/name> --base <main> --head run/<id>/mainline` 开 PR。
- 用本地路径注册的项目：先 fetch 到 `--into` 那个副本，再从副本 `git push origin`，在副本里 `gh pr create`。

只有这个命令会推远程。推之前先检查 `gh` 在不在，没有 `gh` 就不推也不开 PR，免得远程留一条没开 PR 的分支。没有 origin、推送失败、开 PR 失败（比如同一个 head 的 PR 已经存在）、镜像的 origin 不是 GitHub（自建 GitLab、`file://` 等），都会报错并给出等价的手工命令，退出码 1。推送前会先刷新对基线的视角；run 的基线落后于 `<base>` 时给警告但不拦，冲突留到 PR 里解决。`--base` 默认 main；`--gh` 指定 gh 的路径，也可以用环境变量 `DSH_ORCHESTRA_GH`。有远程时，网页上的主按钮「推送并开 PR」执行这个命令，无需先取分支。

有 `origin` 的仓库，推荐的顺序是 `merge`（在 run 分支上测）、`pr`（推送开 PR）、在 GitHub 上合并、`git pull --ff-only` 更新本地 main，这样全程不会分叉。

### gc

```
usage: gc --project <slug> [--dry-run] [--cache-limit <MiB>] [--home <dir>]
```

清理运行产物、释放磁盘空间用 `gc`。它分四层回收，每一项都打印「将回收」还是「保留（原因）」：

1. 已经结束的 run 的执行 worktree。
2. 分支。成功的 run 长期保留 `mainline` 和 `artifacts`，只回收各节点的实例分支；失败或放弃的 run，分支全量保留最近 5 个的。
3. `<home>/caches/` 里的缓存，按最近使用情况清，默认最多 10 GiB（`--cache-limit` 改，单位 MiB）。
4. docker 镜像，只回收带 `org.dsh-orchestra.run` 标签的（deploy 节点构建出来的镜像都带）。

`--dry-run` 只看不删。真删之后会跑一次 `git gc --prune=now` 压实对象库。哪些东西放在哪，见[产物与目录布局](#产物与目录布局)。

### graphs

```
usage: graphs list [--home <dir>]
usage: graphs register <file.yml> [--home <dir>] [--presets <dir>]
usage: graphs save --project <slug> --run <id> [--home <dir>] [--presets <dir>]
```

管 `<home>/graphs/` 下的图。删图就是删文件。

- `list`：列注册图和内置图。同一个名字在两处都有会各列一行，用来源标签区分。每行是 `name@version  来源  N 节点  [⏸门禁]  description`。节点数、门禁和 description 读的是图文件本身；`list` 不做完整校验，YAML 坏了的行会标出来。
- `register`：把一个图文件注册成能按名字引用的图。先过和运行时一样的静态校验；内置图的名字（`compose`、`dev-flow` 等）不能占用；同一个 id 同内容重复注册会跳过，内容不同会拒绝，提示你改版本号或者先删旧文件。通过后原样写到 `<home>/graphs/<名>@<版本>.yml`。注册以后 `--graph <名>` 就能用，resume 和 confirm 能自动找到，图库里能预览。
- `save`：把 run 当前的图修订存成命名图，校验和重名规则同 `register`。优先取当前修订的存档原文，没有存档时回退到现场构图采纳的制品或按当前图身份回查。拿不到原始图文本时诚实拒绝。网页 run 页的「沉淀入图库」按钮就是这个命令。

### models

```
usage: models [--runtime <dsh|codex|agy>] [--home <dir>]
```

列出你能用的全部型号，按 provider 分组，每行是 `<provider>/<型号>`，也就是 `--node-model` 要写的样子。会标出哪个是全局缺省、哪些支持图片输入。缺省列 dsh 运行时的目录；`--runtime codex` 列 Codex 的（`codex/<型号>`）；`--runtime agy` 列 Antigravity 的（`agy/<型号>`）：

```
deepseek-official
  deepseek-official/deepseek-flash      （全局缺省档）
  deepseek-official/deepseek-v4-pro
zai-coding-cn
  zai-coding-cn/glm-4.7
  zai-coding-cn/glm-4.7v                · vision
```

- 目录来自两处：orchestra-node profile 的 patch（`~/.dsh/profiles/orchestra-node/cordis.patch.yml` 里的 `llm-pi-ai`、`llm-deepseek`）和 dsh 包里内置的数据。在 dsh web 里配的第三方模型属于 web profile，这里看不到，`doctor` 会提醒。
- 全局缺省是同一个 patch 里的 `agent-default-model`；没写或者写坏了，就是 `deepseek-official/deepseek-flash`。
- `· vision` 只在明确声明了图片输入时才标，没声明的一律当纯文本。想让某个视觉型号被认出来，在 patch 里给它声明 `inputModalities` 或 `input`（和 dsh web 设置里是同一个字段）。
- `--runtime codex`：目录来自 `codex app-server` 的 `model/list`，由随包桥接去问（零模型调用，和节点真正启动时走同一条路）。没装 Codex 或 app-server 起不来时如实列空并说明原因，不会拿 dsh 的目录顶上；没登录照列，末尾加一行 `提示: codex 未登录（codex login）`；空目录意味着这时不能做型号覆盖，缺省档也钉不住（发起时有一句警告），节点会用 Codex 自己的缺省型号。
- `--runtime agy`：目录优先经随包 helper 与 `agy acp` 握手读取（零模型调用），不可达时回落解析 `agy models`。没装 `agy` 或均不可达时如实列空并说明原因；未登录时在末尾提示 `agy login`。

换模型的做法见[模型与凭据](#模型与凭据)。

### doctor

体检不执行 Git 提交，提交能力标为尚未验证。Windows 上还会显示真实图节点请求的全权限及写入工作区外文件的风险。

```
usage: doctor [--verify] [--fix] [--home <dir>]
```

检查节点运行时配好没有：dsh 这边逐项查，再依次报告 Codex 与 Antigravity 运行时的状态。装完先跑一次，几秒钟跑完，不花 token。dsh 这边查的是：找不找得到 dsh、版本是不是 已核验版本且核心依赖符合要求（没装 dsh 但 Codex 或 Antigravity 可用是黄项——缺省运行时不可用，发起时加 `--runtime codex` 或 `--runtime agy`；三者都没有才是红项）；注册表先报一行随包几个 + 用户几个，再把 `<home>/presets/` 里和官方同名的副本逐个判身份——安装后没改过的报一行中性提示（已由随包接管，`presets install --reset-official` 可清理），改过的报 `! preset '<id>' 本地副本优先于随包版本（…）——要回到随包版本重跑 lura presets install --reset-official`；orchestra-node profile 的 patch 和全局缺省模型；模型目录；有没有互相矛盾的配置（0.1.x 时代留下的 settings、配在别的 profile 里的第三方模型）；凭据文件在不在；pi-ai 的数据源。有问题退出码 1。本机没装 dsh 时，dsh 侧那几项整段跳过，不算问题（`--fix` / `--verify` 同样跳过）——这时退出码只看其余运行时段和注册表对账。

- `--verify`：再跑一次 `dsh --dump-config`，核对上面那些模型配置真的被注进去了。
- `--fix`：把别的 profile（主要是 dsh web）里的 `llm-pi-ai` 配置抄进 orchestra-node 的 patch。provider 合并，同名的以源为准，Lura 自己有的保留，源里删掉的不跟着删；全局缺省只补空缺，不覆盖已有值。`presets install` 也会做同样的同步，所以在 dsh web 里改过模型配置以后，跑一次 `doctor --fix` 就行。
- Codex 段：Codex CLI 在不在 PATH、版本、随包桥接在不在、`codex login status` 过没过。没装 Codex 不算红项；登录态单独一行：`✓ codex 已登录`，或者 `! codex 未登录`（黄项，不是红项）——真要用 `--runtime codex` 发起前先 `codex login`。
- Antigravity 段：`agy` 在不在 PATH、版本、随包桥接在不在、`agy login --status` 过没过。没装 `agy` 不算红项；登录态单独一行：`✓ agy 已登录`，或者 `! agy 未登录`（黄项，不是红项）——真要用 `--runtime agy` 发起前先 `agy login`。

### web

```
usage: web [--port <n>] [--home <dir>] [--presets <dir>]
```

启动网页界面，默认端口 8787，只绑定 127.0.0.1。端口被占时不启动，直接报 `端口 8787 已被占用——换一个：--port <n>`。页面上的数据都是从事件日志算出来的，和 `status`、`report` 一致；发起、放行、恢复和取回交付等操作都调用相应的命令行命令。Ctrl-C 停掉 web 不影响正在跑的 run，重启以后接着看。界面说明见[Web 界面](#web-界面)。

## 退出码

| 码 | 含义 |
|---|---|
| 0 | `delivered`；`awaiting-confirm`（停在门禁是正常的）；`aborted`；`status`、`report`、`gc`、`presets install`、`init`、`fetch`、`merge`、`pr`、`projects`、`graphs list`、`models` 成功，以及各种帮助命令；`stop` 停完了或者报告了状态 |
| 1 | `failed`；运行时出错（输出 `error: <原因>`）；`merge` 冲突（附手工处理的提示）；`pr` 缺东西或失败（附手工等价命令）；`fetch` 同名分支冲突；`stop` 等 30 秒 supervisor 没退出 |
| 2 | 用法错误或未知命令：会打印用法，见[命令参考](#命令参考)开头 |
| 130 / 143 | 被 SIGINT / SIGTERM 打断，run 没结束，可以 resume |

## 内置图

| 名字 | 版本 | 是什么 |
|---|---|---|
| `compose` | 1.0.0 | 不确定选哪种流程时保留「自动」：先确认任务成立、再看结构够不够、最后比成本；需求不成立时拒绝并说明原因。 |
| `code-loop` | 1.0.0 | 开发新功能或修复问题，改完后独立验证，没通过就继续修。 |
| `code-single` | 1.0.0 | 直接完成范围明确的小改动，不另做独立验证。 |
| `verify-single` | 1.0.0 | 按你的验收标准检查现有代码，列出问题，留给你决定怎么改。 |
| `dev-flow` | 1.3.0 | 大型任务先定好接口，再分头开发和验证，部署前等你确认。 |
| `ux-loop` | 1.0.0 | 改进网页界面，查看实际截图，找出问题再调整。 |

### code-loop@1.0.0 细读

```
requirement(req-analyst) → dev(implementer) ⇄ verify(tester)
                              ↑ verdict:red 反馈环(max 3，证据回带 test-report)
```

req-analyst 先把任务写成一份规格（`spec`），tester 拿它当验收依据。实现和验证来回：verify 判红时，把 test-report 带回给 dev 重修，最多 3 轮。中间没有人工确认，你审代码的时候就是取回的时候。

req-analyst 的规格里有「任务原文对账表」和「歧义假设」两节，`report` 里能看。tester 以你的任务原文为准，只有原文的要求没做到、交付和原文矛盾（包括悄悄缩小了范围）、验收不过，或者构建和已有测试跑不过，才判红。拿不准的写进 test-report 的保留项和未验证项，不判红。

重试：dev 崩溃重试 1 次，verify 崩溃重试 2 次。verify 多给一次，是因为验证节点更容易因为限流、断连这类原因崩，而这时 dev 的产出已经登记好了，多重试一次只多花一次 verify 的钱。

### dev-flow@1.3.0 细读

```
requirement(req-analyst) → architecture(arch) → coding(coder, fanout=工作包数) → testing(tester) → deploy(deployer)
                                                    ↑ verdict:red 反馈环(max 2) | conflict → resolve(conflict-resolver)
门禁：testing->deploy on manual-confirm
```

`coding` 按 `architecture` 产出的工作包清单（`work_packages`）拆成并行轨，每轨一个实例、一个分支，最后由流水线合并。`testing` 判红时把 test-report 带回给 `coding` 各轨修，最多 2 轮。并行轨合并冲突时转给 `resolve`（conflict-resolver）解决。部署前停下等 `confirm`。重试：`coding` 2 次（崩溃或契约问题），其余节点崩溃 1 次。

### ux-loop@1.0.0 细读（视觉迭代环）

```
dev(ux-dev) → ux(ux-eval)
   ↑ verdict:red 反馈环(max 3) · with 回带 screenshot + ux-report
```

两个节点来回，没有人工确认，取回的时候审页面和技能文件的改动。ux-eval 用能看图的模型，借助 mcp-playwright 在浏览器里操作、截图，产出 `ux-report.json`（green 或 red）和一组截图（`.dsh-outputs/screenshots/`，至少一张）。页面服务起不来这类情况算 blocked：节点以非零退出码结束并留下原因，不写成 red。

它还会把这次学到的、以后用得上的东西写进项目仓库的 `.dsh/skills/`，合并进已有的技能文件，不另起一篇流水账；没东西可写就不提交。这些文件取回、合进你的仓库以后，下一次 run 的所有节点都能看到。第一条技能建议你自己手写，比如「怎么构建并启动本项目的页面」，之后交给它维护。

### code-single@1.0.0 / verify-single@1.0.0 细读（原子图族）

```
code-single:   code(generalist) → patch
verify-single: verify(verifier) → test-report
```

这两个只有一个节点的图叫原子图。各一个节点，没有边，没有门禁，崩溃重试 1 次。`code-single` 由 generalist 产 `patch`；`verify-single` 由 verifier 产 `test-report`，验证时写的代码（`verify-code`）也一起收集，方便你复核。显式写 `--graph` 选它们，等于你已经决定不用 composer 先去判断，省掉这一步的时间和 token。`verify-single` 的结论不会触发任何路由，这张图没有 `failure_routes`：green 或 red 都只是报告里的事实，run 照样是 delivered。重修、放行还是再验一次，由你看报告决定。把它们和 `--base` 连起来用，见[拆成多次 run（原子图接力）](#拆成多次-run原子图接力)。

## 内置 preset 一览

| preset | 版本 | 干什么 | 吃进 / 产出 |
|---|---|---|---|
| `req-analyst` | 1.3.0 | 需求分析师。按任务需要调查工作区写出需求规格，验收标准是逐条可检查的清单，另附任务原文对账表和歧义假设两节 | 无 / `spec`（file） |
| `implementer` | 1.2.0 | 交付工程师。按规格实现，用 git 提交交付，附一份测试报告和思路说明（固定写「歧义解读」「已知限制」两节）；验证判红时按报告修 | `spec` / `patch`（git）+ test-report |
| `arch` | 1.3.0 | 架构师。定下共享接口，拆工作包，并行分工就按它拆的来 | `spec` / `arch`（file） |
| `coder` | 2.2.0 | 编码工程师。按规格实现，git 提交交付，附一份自己跑的测试报告 | `spec`、`arch` / `patch`（git）+ test-report |
| `tester` | 1.3.0 | 测试工程师，独立验证。以任务原文为准，按 spec 的验收清单逐条对验；构建或已有测试跑不过就判 red，其余疑点写进保留项和未验证项。项目里 `.dsh/skills/verify-*.md` 记着这个项目怎么验证，照着做，不重复踩坑；新发现的经验通过 test-report 的 notes 带回来，由你决定要不要写进技能文件 | `spec`、`patch` / `test-report` + `verify-code`（file） |
| `conflict-resolver` | 1.1.0 | 冲突解决者。在冲突现场解决合并，提交剩下的分支 | `patch` / `patch`（git） |
| `deployer` | 1.0.0 | 部署工程师。构建、打包、写部署记录；test-report 不是 green 就不部署 | `patch`、`test-report` / `deploy-record`（file） |
| `composer` | 1.4.0 | 读任务，先确认任务成立，再看结构够不够（谁出规格与验收、谁独立验证、验证不过沿哪条回环），最后比成本，产出图和决策记录；需求不成立时拒绝并带出理由，不产图 | 无 / `graph`、`routing-decision`（file） |
| `generalist` | 1.1.0 | 通用交付工程师。单节点图里从头做到尾 | 无 / `patch`（git） |
| `verifier` | 1.0.0 | 独立验证者。按任务里写的验收标准验证当前检出的代码。和 tester 的区别：tester 读 spec（在图里），verifier 读任务书（单独发） | 无 / `test-report` + `verify-code`（file） |
| `ux-dev` | 1.2.0 | 前端开发。按视觉验收报告改页面 | 无 / `page`（git） |
| `ux-eval` | 1.1.0 | 视觉验收，要用能看图的模型。在浏览器里模拟用户操作、截图验收；`.dsh/skills/` 只由它写 | `page` / `page`（git）+ `ux-report`、`screenshot`（目录） |

随包 preset 都不要求 dsh 在 PATH 里：`--runtime` 设置 run 默认值，`--node-runtime` 可覆盖单个节点，运行中修订从下一次派发生效。历史实例保留当次运行时与已记录的型号。在场性由运行时自己检查。0.8 以前复制进用户目录的旧副本已由随包版本接管（升级零命令，见[升级](#升级)）；只有你自己改过、还要求 dsh 的定制副本会保留这条要求。

token 怎么计：没命中缓存的输入、输出、缓存写、缓存读四桶全算，不做折算（ADR-017 修订一）。`status`、`report` 和网页上显示的用量都是这个算法，分项之和等于总量。

## 花费与预算

一次 run 花多少，取决于任务大小和用哪张图。两个实测的例子，都用 flash 档模型：

- `code-loop`（试点版，需求、实现、验证三个节点）：给 `status` 加一个 `--json` 旗标并补测试，12 分钟，16 万 token。
- `dev-flow`：实现一个计算器模块（`calc.py`，带 141 行测试），6 分钟，78 万 token。

这是 2026 年 9 月和 11 月的数字，之后 preset 改过，只当量级参考。

真正会卡住 run 的上限只有节点这一级，而且默认只有异常兜底：单个节点最多跑 24 小时（到点终止，不会提前催收尾）、最多用 1 亿 token（用到 8,000 万时提醒收尾，触顶取消这个实例）。preset 不再自带预算，角色相同的节点几分钟或几小时跑完都按任务需要来。想给某个节点单独设限，选一张具体的图，用 `--node-budget` 或 `--node-time`，网页上是在发起表单的图配置面板里改：token 用到 80% 提醒收尾、到上限取消；时间用到最后四分之一（至少留 15 分钟收尾）时提醒收尾，到点才终止。黑盒模式只看时间，到点直接结束。

发起时的 `--budget`（网页「任务预算」里，默认 0.8M）不是上限，只是交给 composer 的一个参考数字，运行时不拿它卡任何东西。

## 自建图指南

图是一个 YAML 文件，顶层七个字段（description 可选）。加载时会完整校验一遍：preset 版本对不对得上、上游的产出够不够下游用、有没有成环、成环的路由带没带次数上限、环境要求。节点产出什么、预算多少，这些写在 preset 的 `node-spec.yml` 里，图只管节点之间怎么传。

最小的图，一个节点：

```yaml
graph: spec-only@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
```

字段说明：

```yaml
graph: mygraph@1.0.0        # 必填：<名>@<semver>
description: 一句话写图的用途与适用场景   # 可选，给人看的：图库清单和预览里显示，不影响执行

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

再复杂一点的例子，三个节点加一个验证不过就回去重修的环，和 `code-loop` 是同一个形状：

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

和 `code-loop` 相比，这里的环最多只转 1 次，重试多了超时这一类。`implementer` 的 `consumes` 里有 `spec`，所以少了 `requirement` 节点会被校验拒绝，错误清单会逐条告诉你缺什么。`code-loop` 的原图在 `graphs/code-loop@1.0.0.yml`；要并行（`fanout`）参考 `graphs/dev-flow@1.3.0.yml`。

用法：`lura run --graph /path/to/mygraph.yml …`，路径存在就按路径加载。想按名字引用，先 `lura graphs register /path/to/mygraph.yml` 注册进 `<home>/graphs/`，之后 `--graph mygraph` 就行，见 [graphs](#graphs)。

## 自建 preset 指南

内置的 preset 都是写代码这一路的。要加新角色，或者新的产出类型（文档、迁移脚本之类），就自己写一个 preset。它是一个目录，图里用 `preset: <id>@<版本区间>` 引用，和内置的走同一套加载、校验和预算规则。

### 目录三件套

| 文件 | 必需性 | 作用 |
|---|---|---|
| `node-spec.yml` | 必需 | 契约：身份、产出什么、预算、环境。注册表只读这个文件，图的校验和运行时的预算都按它来 |
| `preset.yml` | 可选，建议有 | 给人看的：`name`（中文名）和 `description`（一句话职责），图库里节点卡片第一行显示的就是它。没有也不报错，卡片上显示 id |
| `node.patch.yml` | 必需 | 给 dsh 的装配动作：人格（`system-prompt`）和禁用哪些工具。每个节点启动前都会检查，缺了就不加载 |

### node-spec.yml 字段（闭集，未知字段拒绝）

| 字段 | 必需 | 说明 |
|---|---|---|
| `id` | ✓ | preset id，必须等于目录名，只能用小写字母、数字和连字符，且以字母或数字开头 |
| `version` | ✓ | semver `X.Y.Z`。图里的 `@1.x`、`@1.2.x`、`@1.2.3` 按它来对 |
| `consumes` | — | 吃进的制品类型清单，缺省为空 |
| `produces` | ✓ 非空 | 产出的制品类型清单 |
| `outputs` | ✓ | 每种产出怎么收集。`{ channel: git }`：实例分支上的提交就是制品，没有别的字段。`{ channel: file, path: <工作区相对路径> }`：路径不能有 `..`、不能是绝对路径、不能用反斜杠。file 还可以加 `multiple: true`，表示一个目录（只算顶层的普通文件，不递归）。文件名撞了，或者落进 `multiple` 目录里，都会拒绝，制品树里每个位置只能有一样东西 |
| `completion` | ✓ 非空 | 作业指令原文，逐字进节点的任务文本，写给节点里的模型看。怎么写见[写好 completion 与人格](#写好-completion-与人格) |
| `evidence` | — | 证据伴随：`{ <产出类型>: { requires: <outputs 键> } }`。比如 ux-eval 出报告必须连带截图 |
| `environment` | — | `requires`：PATH 里要有的可执行文件，只写节点进程自己依赖的（如 docker）——不要写 dsh、codex 或 agy，每次派发使用当时的节点覆盖或 run 默认运行时，在场性由运行时自己检查；`daemons`：要先跑起来的守护进程，run 前用 `<exe> info` 探活 |
| `budget` | — | 整体可选。`wall_clock_s`、`max_tokens`：已退役，写了也只按正整数解析、不执法（ADR-035），节点时限与 token 上限只认发起时的 `--node-time` / `--node-budget`，未指定走异常兜底。`max_attempts`：只解析，不管重试，重试次数以图的 `retry` 为准 |
| `model` | — | 这个节点的默认型号；没写就用全局缺省 |
| `model_requires` | — | 节点要的输入能力，现在只有 `[vision]`。发起时会检查实际用的型号有没有声明图片输入 |

### 最小可用 preset

一个目录三个文件，加一张单节点的图：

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
```

没有 `environment`：dsh / codex / agy 不是节点的环境要求，每次派发按当时的 `--node-runtime` 覆盖或 run 默认的 `--runtime` 选择运行时（见[核心概念](#核心概念)的「运行时」）；`requires` 只写节点进程自己依赖的可执行（如 docker）。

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
description: 教学样例：一个节点写一份文档
nodes:
  writer: { preset: doc-writer@1.x, produces: [doc] }
edges: []
```

```bash
lura run --project demo --source /path/to/repo --task "写一份项目结构说明" \
  --graph /path/to/docs-only.yml --presets <源目录>
```

跑它之前同样要 dsh 在 PATH 里、凭据配好（随包 preset 不需要安装）。

### 安装：放进注册表

注册表分两层：官方 preset 随包（Lura 直接从包里读，升级即更新）；用户目录 `<home>/presets/`（`run --presets <dir>` 可以指到别的目录）放你的 preset，一个目录一个 preset，目录名就是 `id`。两层同 id 时，用户目录里的副本优先。三件事容易踩坑：

- 自定义 preset 直接放进 `<home>/presets/` 就是耐久的：默认 `presets install` 不会改动用户副本，只有显式 `--reset-official` 才会对齐和官方同名的副本。源目录建议进版本控制；想一次装齐，把源目录当 `--presets <src-dir>` 传给 `presets install`，它把 src 里的每个 preset 复制进用户目录。
- 想改官方 preset：把它的目录从包里复制到 `<home>/presets/<id>`（包的位置：`$(npm root -g)/@lihangcz/lura/presets/<id>`），不要带 `.manifest.json`——清单完整的副本会被当成「安装后没改过」的托管副本，由随包版本接管，你的改动不生效。没有清单（或清单和文件对不上）的副本就是定制副本，优先生效；想改回官方版本，删掉该目录，或跑 `lura presets install --reset-official`（副本先备份到唯一的 `.retired/` 路径，输出会给出位置）。
- 注册表下每个子目录都必须是完整的 preset。缺 `node-spec.yml`、id 和目录名对不上、字段不合法，整个注册表都加载不了，所有命令都会报错。错误会逐条带字段定位，照着改。

### 做「验证者」preset

想让一个节点的验证结论能被图拿来路由（`failure_routes` 里的 `on: verdict:red`、边上的 `when: verdict:green`），它的报告必须是一个文件，JSON 顶层有 `"verdict"` 字段，值是 `"green"` 或 `"red"`。运行时只读这一个字段，其余字段随你。节点产出多种类型时，以路由 `with` 清单里属于它的最后一个类型为准。内置的参考实现是 `tester`（`test-report.json`：verdict、summary、逐条 checks，另有可选的 `reservations` 和 `unverified`）和 `ux-eval`（`ux-report.json` 加截图）。图里没声明 verdict 路由时，运行时不读这个字段：red 只是报告里的事实，run 照常 delivered，要不要回炉由你看报告决定。

### 写好 completion 与人格

`completion` 最影响交付质量。不知道怎么写，就照内置的 preset 改。要写到的东西：产出的路径和非空要求；内容结构；verdict 的意思（red 是一份有效的交付，不是节点失败，该红就写红）；还有这句「交付 = 写进 `.dsh-outputs/` 即完成，不要执行 git commit」。最后这句能省不少钱，实测过一个验证节点：结论早就写出来了，之后又花了约 16 万 token（占它那次用量的 53%）在两次失败的 `git commit` 和排查上，因为沙箱不允许写 git 元数据。

`node.patch.yml` 里的人格用一句话说清三件事：角色、独立性（不向用户提问）、工具边界。只读分析型的照 req-analyst 来，把 bash、pwsh、web 全禁掉；要写代码的留着 bash 和 editor，让它能跑测试（参考 coder）。

## 中断、恢复与人工门禁

按 Ctrl-C（或者收到 SIGTERM）会停掉正在跑的进程。run 不算结束，退出码 130 或 143；再按一次立刻退出。之后用 `lura resume --project <slug> --run <id>` 接着跑：中断时在跑的实例按崩溃处理，节点有崩溃重试额度就重试。图不用重传，现场构的图、内置图和注册过的自定义图都能自动找回来。旧日志中按临时路径加载、又没有存档的图，需要用 `--graph` 重传并接受为当前修订。

失败的 run 也能接着跑：自动重试和路由额度用完后，用 `lura resume --project <slug> --run <id> --retry` 给失败的节点追加一次尝试。已完成的节点不重跑，制品、历史和累计用量都保留，run ID 不变；每次调用只追加一次，不自动循环。网页上同一位置的主按钮是「继续执行」。规划拒绝执行、fanout goto 多轨等没有可续目标的普通续命会被拒绝。需要调整流程时，在同一 run 上用 `resume --graph <name|path> --retry` 提交新图并继续；新图移除原失败节点时可以从其余节点继续收敛。

人工门禁是图里声明的一处暂停，只有带部署前确认的图才有，比如 `dev-flow`。run 会打印 `awaiting-confirm`（退出码 0）然后停住，等你 `confirm` 放行，或者 `confirm --abort` 放弃（终态 `aborted`，退出码 0）。网页上这一栏叫「等待确认」，按钮是「放行 / 放弃」。门禁只拦一次，之后验证判红绕回来，不会再停。

## 取回交付

run 交付以后，结果是一条分支 `run/<id>/mainline`。网页按仓库情况显示主按钮。合并和开 PR 都可以直接做，无需先取分支。只有「推送并开 PR」会推送到远程。查到已有的开放或已合并 PR 时，主按钮改为查看该 PR。目标分支已合入时无需再合并。

| 你的目的 | 网页操作 | 命令与效果 |
|---|---|---|
| 合进纯本地仓库 | 合并进 main | `merge` 用 `--no-ff` 合入目标分支。可在「更多」里换目标，再点合并 |
| 提交远程评审 | 推送并开 PR | `pr` 推送交付分支并用 `gh` 创建 PR，需要 GitHub 和 `gh` |
| 先在有 origin 的副本测试 | 更多 → 检出测试分支 | `merge` 检出 run 分支，把 main 合进来，本地 main 不动 |
| 只想查看改动 | 更多 → 只取分支到本地 | `fetch` 写入同名分支，当前分支和工作区不动 |

如需先测试，可检出测试分支，测试通过后再开 PR。在 GitHub 合并后，用 `git pull --ff-only` 更新本地 main。run 页的「集成」行显示合入、推送或 PR 状态。

用 Git URL 注册的项目没有本地副本，`pr` 直接从镜像推，不用填路径；`fetch` 和 `merge` 需要你填一次本地路径，界面会记住。冲突了怎么办、各个参数什么意思，见 [fetch](#fetch)、[merge](#merge)、[pr](#pr)。

## 产物与目录布局

`init` 把你的仓库克隆成 `<home>/projects/<slug>/repo.git`（bare），节点在旁边的 `worktrees/` 里干活，交付物先落在基座仓的 run 分支上，等你取回。编排器不会自动把交付物写回你的工作副本。Windows 上的真实节点拥有[工作区外写权限](#windows-permissions)，仍可能修改源仓。

npm 包里带四样东西：`dist/`（编译产物）、`graphs/`（内置图）、`presets/`（preset 模板）、`packages/node-plugin/`（节点代理插件）。运行期生成的东西都在 `~/.dsh-orchestra/` 下：

```
~/.dsh-orchestra/                  # 编排 home（--home 可覆盖）
├── projects/<slug>/
│   ├── repo.git/                  # bare 基座仓（fetch 的来源）
│   ├── events/<run>.jsonl         # 事件日志，状态都从这里算出来
│   ├── input-tmp/                 # 上传暂存（请求结束即清，残留目录由 gc 回收 24 小时前的）
│   └── worktrees/                 # 节点执行 worktree（run 结束后由 gc 回收）；每次 attempt 在其中物化 .lura-input/（任务原文 + 附件）
├── graphs/                        # 图注册处（graphs register / save 写入；--graph 按名引用）
├── presets/                       # 用户层 preset：定制副本与自定义 preset（官方 preset 随包直接读取；.retired/ 放带唯一位次的备份）
└── caches/                        # 节点缓存（gc 按大小清理，默认限额 10 GiB）
```

基座仓里和 run 有关的 ref：

```
refs/heads/run/<id>/mainline     # 集成线，fetch 拉的就是它
refs/heads/run/<id>/<inst>       # 各节点实例分支（如 coding-i1a1 = fanout 轨 1）
refs/run/<id>/artifacts          # 制品树（文件制品 + 溯源，report 的数据源）
refs/run/<id>/input             # 用户输入快照：task.md + manifest.json + files/（ADR-039）
```

`status` 和 `report` 随时可以跑，它们只读事件日志。磁盘紧了用 `gc`：它回收已经结束的 run 的 worktree 和超限的缓存；成功的 run 的 mainline、制品树和输入快照不删，24 小时前的上传暂存目录也会被清掉。

## 故障排查

### 失败之后怎么办

1. 网页上先看执行图。点开节点看验证结论和会话，展开页尾「执行记录」查具体原因。命令行用 `lura report --project <slug> --run <id>` 查看失败归因和重跑建议。
2. 它自己会不会重试，看图里 `retry` 字段给这个节点声明了几次，没声明的节点不重试。内置图的额度写在[内置图](#内置图)每张图的细读里，比如 code-loop 的 dev 崩溃重试 1 次、verify 2 次。重试时节点会收到一行「上一次尝试（第 N 次）未通过：<种类>：<详情>」，照着上次的失败原因改；工作区仍是全新的。
3. 额度用完，图里给这个节点声明了后续路由（`failure_routes`）就转过去；没声明，run 就失败了。
4. 验证判红（verdict red）不是节点崩溃，是另一条路：带着验证报告回去重修，最多图里声明的轮数（code-loop 是 3 轮）。轮数用完还是红，又没有别的路由，run 同样失败。
5. 接着跑：失败的 run 还没作废。`lura resume --project <slug> --run <id> --retry` 给失败的节点追加一次尝试，已完成的节点不重跑，制品、历史和用量都保留（网页上点「继续执行」）。每次调用只追加一次；验证红回环额度用完时，续命会带着报告再给一轮修复。规划拒绝执行这类没有可续目标的普通续命会被拒绝；需要保留当前 run 时，用 `resume --graph <name|path> --retry` 提交新图并继续。想彻底重做就重新发起一个新 run；需要接着上次某个成功节点的产出，用 `--base` 指到该实例分支（`run/<id>/<inst>`），见[拆成多次 run（原子图接力）](#拆成多次-run原子图接力)。
6. 规划拒绝执行：不选图时，composer 发现需求不成立（当前仓库不可行、验收自相矛盾或说不出做完长什么样、决定性歧义、与仓库既有验收冲突而任务未取舍）就不产图，run 以 failed 结束，原因以「规划拒绝执行：」开头，不重试、不进入执行。按原因补全或澄清任务后重新发起，或者显式 `--graph` 选一张图跳过规划；不要原样重发。

### 报错对照

运行时出错都是 `error: <原因>` 这一种格式，退出码 1。常见的几类：

| 报错 | 怎么办 |
|---|---|
| `dsh … 未通过宿主或 Zod 依赖检查` | 用 `npm install -g @deepseek-ai/dsh@0.4.0-rc.2` 安装已核验版本，运行 `dsh --version` 和 `lura doctor` 检查 PATH，重启网页服务 |
| `检测到 llm-pi-ai 配置在别处…` / `检测到 dsh 0.1.x 时代的 ~/.dsh/settings.yaml` | dsh 0.2 以后模型配置按 profile 存。跑 `presets install` 或 `doctor --fix`，它会把 dsh web 那边的模型配置抄过来，再跑 `doctor` 确认 |
| `preset '<id>' missing node.patch.yml at …` | 这个副本不完整，多半是 `<home>/presets/<id>` 里的定制副本：补齐 `node.patch.yml`，或删掉该副本目录改用随包版本 |
| `preset '<id>' not installed (looked in <用户目录> + 随包)` | 图引用的 preset 既不在随包也不在用户目录：自定义 preset 放进 `<home>/presets/`，或用 `--presets` 指到正确目录 |
| `graph <名>@<版本> rejected (N errors): …` | 图没过校验，错误会全列出来，带节点和边的位置：类型接不上（`type break — …`）、成环（`cycle in edges …`）、路由缺 `max`、preset 版本对不上等。照着清单改 |
| `environment requires 'dsh' not found on PATH（随包 preset 已不要求 dsh 在 PATH；报错来自用户目录里的定制副本时，改该副本或删掉它）` | 要求 dsh 的是 `<home>/presets/<id>` 里你自己改过的定制副本（随包 preset 不要求 dsh）。改该副本的 `environment`，或删掉它改用随包版本；确实要用 dsh 运行时而没装 dsh，再去[环境与安装](#环境与安装)装，或者发起时带 `--runtime codex` / `--runtime agy` |
| `! preset '<id>' 本地副本优先于随包版本（…）——要回到随包版本重跑 lura presets install --reset-official`（doctor） | `<home>/presets/<id>` 是你改过的副本，它优先于随包版本。属预期就忽略；要回到随包版本跑 `presets install --reset-official`，副本先备份到唯一的 `.retired/` 目录并打印实际路径，可原样找回 |
| `node '<节点>' 需要 vision（model_requires），有效型号 '…' 无 image 输入声明…--node-model <节点>=<provider>/<型号>` | 这个节点要能看图，它的型号却只声明了文本输入。用 `--node-model` 换成 `models` 里标 `· vision` 的型号，或者改用不带 `model_requires: [vision]` 的 preset |
| `codex 环境检查未过：未定位到 codex 命令…` / `agy 环境检查未过：未定位到 agy 命令…` | 报错节点使用的 CLI 不在 PATH。按[装 Codex](#装-codex可选第二运行时)或[装 Antigravity](#装-antigravity可选第三运行时)装好；本机装有其他运行时也可以换用 |
| `dsh 环境检查未过：未定位到 dsh 命令` | 报错节点需要 dsh。按[装 dsh 与配模型凭据](#装-dsh-与配模型凭据)安装，或用 `--node-runtime` 指定已安装的运行时。新任务也可用 `--runtime codex` 或 `--runtime agy` 设置默认值。 |
| `unknown runtime '<值>'（已知：dsh, codex, agy）` | `--runtime` 只认 `dsh`、`codex` 和 `agy`，检查拼写。不会静默回落到 dsh |
| `codex 运行时不提供 provider '<provider>'（型号 '…'）…` / `agy 运行时不提供 provider '<provider>'（型号 '…'）…` | 这个节点的型号属于别的运行时（preset 写死的 dsh 型号，或 `--node-model` 没带前缀）。用 `--node-model <节点>=<codex|agy>/<型号>` 换成当前运行时的型号 |
| `environment daemons '<exe>' not alive ('<exe> info' failed) — 启动守护进程后重试` | 图里要求的守护进程没在跑 |
| `project '<slug>' not initialized at …; pass --source <git-url\|path> or run init first` | 先 `init`，或者 run 时带 `--source` |
| `no event log for run '<id>' at <path>` | 这个 run id 不属于该项目。用 `status --project <slug>` 查所有的 run id |
| `run '<id>' used graph '…' which is neither archived, adopted, registered nor builtin; …` | 找不到这个 run 的当前图。用 `resume --graph` 重传并作为新修订接受，或者先 `graphs register`，注册后按 id 就能自动找到 |
| `project '<slug>' 没有 delivered run——无可拉取的 mainline` | fetch、merge、pr 只认 delivered 的 run |
| `本地分支 run/<id>/mainline 已存在且 tip 不一致…不覆盖` | 你动过这条分支。确定不要旧的，`git branch -f run/<id>/mainline <sha>` 重置后重试 |
| `镜像中解析不到 main…传 --base <ref> 显式指定起点` | 源仓库没有 main 分支（或者是空仓库），又没写 `--base`。默认起点就是 main，不会自动换成别的分支 |
| `目标分支 <branch> 在 … 不存在` | merge 的 `--branch` 写了一个不存在的分支。指定已有的分支，或者先 `git branch <branch> <起点>` |
| `无法切换到 <branch>（本地未提交变更挡路）` | merge 要切到目标分支，但工作区不干净。先提交或者 stash，再重试；也可以手工 `git checkout <branch> && git merge run/<id>/mainline` |
| `合并没有完成（<target> 与 run/<id>/mainline 冲突）——运行时不代决` | 在 `--into` 里手工 `git merge run/<id>/mainline`，就地解冲突、提交 |
| `gh 不可用（不在 PATH…）——不推送、不开 PR` | 装 gh，或者按输出里的手工命令来（`git push` 加 `gh pr create`）；也可以用 `--gh <path>` 指定可执行文件 |
| `节点 '<node>' 第 N 次尝试失败（<kind>）… 按诚实地板判 run 终态失败` | 重试次数用完，图里也没声明接下来的路由。看 `report` 的失败归因，修任务或者图以后重跑 |
| `--budget 须为正整数 token 数…` | 参数写错了，见 usage 行 |
| `--node-model/--node-effort/--node-budget/--node-time 需要显式 --graph…` | 逐节点覆盖只在显式选图时可用。不选图时由 composer 现场构图，发起时节点还没定 |
| `节点参数修订引用了当前图 '…' 中不存在的节点 '…` | `revise` / `resume --node-*` 的节点名写错了。用图里的节点名（不是 preset id），页面图上或 `report` 能看到 |
| `revise：run '<id>' 已 delivered，节点参数修订被拒绝…` / `…已 aborted…` | 已交付或已放弃的 run 不再改参数。要重做就重新发起 |
| `revise：run '<id>' 仍在规划段…` | 自动规划还没产出执行图，等规划采纳后再改 |
| `未知模型 '<模型>'` / `未知思考深度 '<深度>'` | 模型写成 `<provider>/<型号>`，可选的见 `models`（值域随 `--runtime`：Codex 写 `codex/<型号>`，Antigravity 写 `agy/<型号>`）；深度 dsh 是 off、high、max，Codex 与 Antigravity 以报错里列出的值为准。检查拼写 |
| 网页：「找不到 Codex / Antigravity 命令行工具」/「未确认登录状态」 | 发起表单选了对应运行时。按[装 Codex](#装-codex可选第二运行时)或[装 Antigravity](#装-antigravity可选第三运行时)装好并登录（`codex login` / `agy login`）后点「重新检查」（不用重启网页服务），或切换其他运行时 |
| `节点 '<node>' 声明的默认型号 '…' 不在模型清单…` | 这个 preset 写的型号本机模型目录里没有。用 `--node-model` 换一个 `models` 里列出的型号；若是 `<home>/presets/` 里的定制副本，改它的 `model:` |
| `节点覆盖引用了图中不存在的节点 '<node>'` | 覆盖的键是图里的节点名，检查拼写。在发起表单里点图选节点不会出这个错 |
| `git <args> failed (exit N): …` | git 命令失败了，后面跟着 stderr 的最后几行，多半是源仓库的状态有问题 |

## 评估流水线（仓库自带的独立评估器）

这一节写给要给本仓库贡献图或 preset 的开发者：评估器拿一批固定任务去跑图，出质量报告，不参与日常交付。只是拿 Lura 干活的话，可以跳过。

评估器在 `eval/`，和产品是分开的：它只通过命令行启动产品，只读事件日志和镜像里的 ref，不 import 产品的代码，也不是产品的子命令。入口 `node eval/cli.ts`，不带参数会打印全部用法。命令、回放口径、日限与隔离规矩、首批结果、限制和加题步骤统一见 [eval/README.md](../eval/README.md)；设计见 [ADR-028](./decisions.md#adr-028)。
