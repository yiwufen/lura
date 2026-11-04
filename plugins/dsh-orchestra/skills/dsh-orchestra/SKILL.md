---
name: dsh-orchestra
description: >-
  dsh-orchestra 端到端交付运行时（CLI）的 agent 操作手册：把代码任务委托给多节点流水线
  （需求→架构→并行编码→独立验证→部署），产出经独立验证、可审阅可回退的 mainline 分支。
  仅当用户显式委托时使用：点名 dsh-orchestra / 交付流水线，或明确表达委托交付语义——
  "把这个任务端到端交付掉，要独立验证"、"交给流水线做"、"走完整交付流水线"。
  Use only on explicit delegation: the user names dsh-orchestra or explicitly asks for
  end-to-end delivery with independent verification. 不要在普通编码请求（"实现 X / 修 Y /
  重构 Z"）上自动使用本 skill——那类任务直接编码完成；是否从"自己写代码"切换为"委托
  流水线交付"是用户的决策，不由触发器猜测。不适用：代码问答/讲解/审阅/调研、非 git
  仓库、用户要求就地快改工作副本的微变更。
---

# dsh-orchestra：端到端交付操作手册

## 心智模型（先读这个）

你把一个代码任务交给 dsh-orchestra，它组织一张节点图（需求分析 → 架构分解 → 并行编码
→ 独立验证 → 部署；小任务自动收敛为单节点一杆到底）逐节点执行，产出一条**经独立验证的
mainline 分支**。你的角色是**操作员**：注册项目、发车、等通知、门禁时找人、交付后汇报
与集成。你不替节点写代码，不干预执行中的图——独立验证正是交付质量的来源。

- 命令面：`dsh-orchestra <cmd>`；裸跑打印命令清单（退出码 2）；版本探测
  `dsh-orchestra --version`
- 真跑耗真实 token（全链 0.5M–1M 量级）、时长 10min–1h+；`web` 起本机图形界面（给人看）
- 命令参数拿不准 → 读 references/commands.md；报错对照 references/errors.md；
  内置图/preset 背景与预算档 → references/graphs.md

## 边界（被调用后先校验）

显式委托到达后仍需校验形态；不匹配就诚实说明并给替代，不要硬跑：

| 校验 | 不满足时 |
|---|---|
| 任务 = 在 git 仓库里产出代码变更（功能+测试 / 修复 / 重构 / 页面改进） | 解释本工具面向代码交付；问答/审阅/调研你直接做 |
| 目标仓库是 git 仓库且有 commit 基线 | 非 git / 空仓结构上不可交付；建议先 init + commit |
| 任务不依赖未提交变更（基线只认已提交内容） | 列未提交清单，让用户先提交或明确放弃这部分 |
| 环境就绪（见下节） | 缺件如实报告，装不装用户定 |

参考法则：值得开一个 PR 的变更才值得走流水线；分钟级微变更（热修、随手改）就地直接改
更快——向用户说清这一点后由用户定。

## 前置与首次装配（每台机一次）

1. 版本探测 `dsh-orchestra --version`，三态处置（本 skill 依赖 ≥ 0.4.1 的读口
   projects / graphs list / models / --version）：
   - 输出 `dsh-orchestra <版本>` 且 ≥ 0.4.1 → 就绪；
   - 命令不在 PATH（`command -v` 无果）→ 未安装；
   - 裸跑打印命令清单、退出 2（旧版无 `--version` 旗标）或版本 < 0.4.1 → 版本过旧。
   未安装 / 版本过旧**都先向用户呈现检测结果**（现版本、需要的版本、缺的读口），
   **征得同意后**才执行 `npm install -g @lihangcz/dsh-orchestra@latest`（装机与升级
   同属外发动作，逐次征得同意；网络或权限失败如实转达，不自行换源、不 sudo）。
2. 真跑前一次性装配：`dsh-orchestra presets install`（幂等；装内置 preset 与模型配置）
3. dsh 在 PATH、模型凭据在 `~/.dsh` 原位即可——**你永远不碰、不复制、不要求用户提供
   `~/.dsh` 的内容**

## 发车单（发车前一次确认）

把以下内容呈给用户，确认后才发车；用户回「行/就这样」= 采纳你的推荐项：

```
📋 发车单
- 项目：已注册 <slug> ｜ 新注册（克隆为基座仓，节点将执行仓库中的构建配置——需用户同意）
- 任务书：<你起草的 --task 原文，见「任务书撰写」>
- 图：推荐 <name> —— <一句理由>（其余可选项各带一行说明）
- 起点分支：main（缺省；用户可改）
- 节点配置：全部跟随缺省（preset 契约的节点默认型号与预算档）——要细调可说一声
- 成本量级：全链约 <0.5M–1M> token（按图与任务规模给区间）
```

- 图清单现场取：`dsh-orchestra graphs list`（每行 name@version、来源、节点数、⏸门禁
  标记、description）。**不要硬编码图清单**——注册图因用户而异。
- 推荐规则：完整功能交付（要测试 + 部署）→ `dev-flow`（⏸部署前人工门禁，预告用户）；
  前端视觉迭代 → `ux-loop`；规模不确定 / 探索性 → `compose`（现场构图，composer 自主
  决策粒度）；注册图 description 命中任务域 → 荐之。
- **节点级细调（用户要求时）**：仅显式选图可用（compose 现场构图节点未定，如实说明
  不可覆盖）。展开该图逐节点配置表（图节点清单 + 缺省姿态），四个维度**按节点单独**
  覆盖——模型 / 思考深度 / token 上限 / 时限；可选模型以 `dsh-orchestra models`
  输出为值域（· vision 标注；preset 声明 vision 需求的节点选无标注型号会被发起期
  拒绝），收集后翻译为 `--node-model` / `--node-effort` / `--node-budget` /
  `--node-time` 旗标进发车命令。未被点名的节点全部跟随缺省；fanout 并行轨共用
  节点契约，不可轨级分别配置。
- 发车前先 `status --project <slug>` 扫一眼：有等门禁的旧 run 先处理再开新的。
- 新项目注册：`dsh-orchestra init <path|url> --name <slug>`；已注册项目纪律 =
  **先提交，再发车**（每次 run 启动自动从源仓库同步基线，本地新提交无需手动推送）。
- 发车：`dsh-orchestra run --project <slug> --task "<任务书>" --graph <name> --base <ref>`。

## 监控协议（通知驱动，零轮询）

发车后你**没有任何合法的中途动作**（不能干预节点、图已冻结、预算与超时执法在运行时），
唯一等待的两个事件——门禁与终态——都由 run 进程退出表达，所以 run 命令本身就是 watch：

1. `run` 以后台任务启动（真跑可达小时级，绝不同步等）。
2. 立刻 `status --project <slug>` 一次抓 run id（列表顶部最新；`run: <id>` 行要命令结束
   才打印，这是中途唯一发现手段）。
3. 静默等后台任务的退出通知；期间可建议用户开 `dsh-orchestra web` 盯实时图（监督是
   人的注意力活，你只管终态）。
4. 退出后**读输出尾部文字判态，不认退出码**（delivered / awaiting-confirm / aborted
   都退出 0）：
   - `awaiting-confirm` → 人工门禁：立即向用户呈现门禁上下文（停在哪条边、已交付节点、
     report 摘要），等用户说放行/放弃 → `confirm --project <slug> --run <id>`
     （或 `--abort` 放弃，终态 aborted ≠ 失败）。confirm 也后台起，回到第 4 步。
   - `delivered` → 交付汇报（下节）。
   - `failed` → 失败处置（下下节）。
   - 中断 / 进程消失（退出码 130/143 或后台任务被杀）→ 探活后 resume（见恢复剧本）。
5. 用户中途问进度 → 单次 `status --project <slug> --run <id>`，摘要一行（N/M 实例、
   token、时长）。
6. 用户要求停止 → `stop --project <slug> --run <id>`（Ctrl+C 语义，run 驻留非终态），
   停后问用户：`resume` 续跑还是 `confirm --abort` 放弃。

## 交付汇报与集成（delivered 后）

1. `report --project <slug> --run <id>` 读报告。若发车时未显式选图（compose 现场构图），
   汇报第一节 = **采纳图回执**：composer 构的图形态 + 三维理由 + 否决项（report 的
   routing-decision 块原文摘要）。
2. `fetch --project <slug> --into <仓库路径>` 物化同名分支 `run/<id>/mainline`（不碰
   当前分支与工作区），然后你自己做只读审查：`git log/diff <base>..run/<id>/mainline`
   给用户变更范围摘要。
3. 汇报顺序：验证结论（verdict + summary 原文——这是"凭什么信"）→ 变更范围 → 集成
   选项。三个出口**全部用户明示才执行**：
   - `fetch`（安全，已做完）→ `merge`（本地集成：无 origin 仓库合入 main；有 origin
     自动分流为检出 run 分支测试集成——CLI 自己分流，你把结果讲清楚）→ `pr`
     （推远程 + 开 PR，最重的外发动作）。
   - merge 冲突停摆：呈现 CLI 给的手工指引，不代决。

## 失败处置（failed 不自动重跑）

重跑 = 新的 0.5M–1M 级消耗，永远用户拍板。读 report 归因后给三选项：

1. 改任务书重跑（描述不清 / 验收标准缺失类归因）；
2. 显式 `--graph dev-flow` 重跑（composer 误选单节点图的唯一补救，report 会提示）；
3. 放弃（失败归因已在 report 留档）。

## 跨会话恢复（零记忆依赖）

run 是小时级的，会话大概率活不过它。新会话里一切从命令推导，不追问用户要信息：

1. `dsh-orchestra projects` → 按 source 匹配当前工作目录定位 slug；
2. `status --project <slug>` → 找到目标 run（等门禁的、在跑的、最近的都在列）；
3. 非终态且无进程在跑 → `resume --project <slug> --run <id>`（探活与孤儿收敛 CLI 自己
   处理）。**绝不并行出第二个 supervisor**——resume 前先 status 确认没有活进程。

## 任务书撰写（--task 原文逐字进节点，质量 = 交付质量）

- 用用户的语言写清三件事：做什么（范围）、为什么（背景一行）、验收标准（可判定的
  完成定义）；
- 明确要求附带测试——否则独立验证无从谈起；
- 首任务参考「一个功能 + 附带测试」量级；
- 不写实现指令（节点自己读仓库决定怎么改）；一个 run 一个任务，不夹带。

## 红线

- 永不代 confirm、永不代决定门禁（awaiting-confirm 永远交用户）。
- 永不自动重跑 failed run。
- 永不在用户明示外执行 pr / merge / init / npm 全局安装（一次授权不外溢到下一次）。
- 永不碰 `~/.dsh` 凭据；永不解析 `~/.dsh-orchestra` 内部文件（events jsonl、worktree
  目录）——status / report / projects / graphs list 是唯一合法读口。
- 永不解析 run 进程的中间输出猜状态——等退出通知，读尾部文字。
