# dsh-orchestra plugins

dsh-orchestra 的 agent 插件市场。本仓库是**自动发布的产物仓**（源在私有主仓，每次 sync 提交为当前文件快照，不含源仓历史）——可随时删除重建，请勿在此提交。

## 安装

```bash
# Claude Code（.claude-plugin/marketplace.json；Codex desktop 兼容同一份）
/plugin marketplace add yiwufen/dsh-orchestra-plugins

# Codex CLI（.agents/plugins/marketplace.json）
codex plugin marketplace add yiwufen/dsh-orchestra-plugins
# 浏览器：codex /plugins → 选择市场 → 安装

# ZCode
# Plugin Marketplace → Add → 粘贴本仓库地址
```

前置：`dsh-orchestra` CLI ≥ 0.5.0（`npm i -g @lihangcz/dsh-orchestra`；skill 发车前会探测版本，未装/过旧会征得同意后安装或升级）。

## 插件内容

**dsh-orchestra**（v0.2.0）——端到端交付运行时的 agent 操作手册 skill：把代码任务委托给多节点流水线（需求 → 架构 → 并行编码 → 独立验证 → 部署），产出经独立验证、可审阅可回退的 mainline 分支。**仅显式委托触发**（点名产品或明确委托语义）；agent 按手册走发车单确认、通知驱动监控、门禁与集成授权全流程。红线：永不代用户确认门禁、永不自动重跑、外发动作逐次征得同意。
