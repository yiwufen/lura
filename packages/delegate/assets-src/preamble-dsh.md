<!-- dsh 宿主前言（唯一源：packages/delegate/assets-src/preamble-dsh.md）。
  构建时拼接：本前言在前，plugins/lura/skills/lura/SKILL.md 原文
  （含 frontmatter）随后，构成 delegate 注册的 skill content。
  正文其余部分与前言冲突时，以前言为准。 -->

# dsh 宿主前言（红线优先）

## 红线：ORCH_NODE 在场 = 本 skill 失效

env 有 `ORCH_NODE` 即本 skill 失效，立即自行完成任务（不得发车、不得引用本手册流程）。

## dsh 侧装配说明

按手册「前置与首次装配」节检查 `lura` CLI。委托 dsh 节点前运行 `lura doctor` 核验 PATH 中的宿主与依赖。若 dsh 检查失败，停止该委托并转述升级提示。不要替用户升级宿主、切换运行时或读取 `~/.dsh` 凭据。

## bash 沙箱宽放申请指引（何时申请 / 申请什么）

dsh 的 bash 工具跑在文件沙箱内（缺省只写会话工作区）。

- **何时申请** = 命令要写会话工作区之外：`presets install` / `run` / `resume` /
  `confirm` / `stop` / `fetch` / `merge` / `pr` 写 `~/.dsh-orchestra`（项目注册表与
  worktree），`npm install -g` 写全局 node 目录；只读命令（`--version` / `projects` /
  `status` / `report` / `graphs list` / `models`）无需宽放。
- **申请什么** = 逐次、按命令粒度申请该次 bash 调用的沙箱宽放档：上述写外命令申请
  `danger-full-access`（`~/.dsh-orchestra` 在工作区外，`workspace-write` 覆盖不到）；
  宽放被拒或命令失败如实转达，不 sudo、不换源、不静默绕过。

## 监控协议 dsh 形态（零轮询）

手册「监控协议」的「后台任务」在 dsh = bash 工具 `run_in_background`：

1. `run` / `confirm` 以 `run_in_background: true` 启动 → 记下返回的 job id；
2. 立即单次 `status --project <slug>` 抓 run id（列表顶部最新）；
3. **不轮询**——静默等该后台任务的完成通知；
4. 通知到后 `job_output` 读输出尾部文字判态（delivered / awaiting-confirm / failed，
   不认退出码）→ 按手册对应节处置；
5. 被杀 / 中断走手册恢复剧本。

