# 成片分发说明

成片：`dsh-orchestra-launch.mp4`（39MB，v4 脚本，明亮风格委托即梦设计）。

## 分发架构（2026-11-12 裁决）

- **存档**：本私有仓 `video-kit/final/`——原件在私有侧留档，分支 `docs/video-launch-kit` 不合并主线
- **公开分发**：一律走**公开插件仓（yiwufen/dsh-orchestra-plugins）的 issue 附件**：

  1. 在插件仓开 issue（标题 launch video），把 mp4 拖进评论框 → 生成 `user-attachments` 直链
  2. 提交并**关闭 issue（不要删除）**——附件随 issue 存活
  3. 该链接三处通吃：插件 README（GitHub 官方内嵌播放）、私有仓 README（授权用户可见）、官网（匿名可达）

- **为何不用私有仓 issue 生成链接**：附件链接可达性跟随上传所在仓库的公开性——私有仓附件对匿名访客不可达，贴公开处会「外人看不到视频」
- **为何不把 mp4 放进 `plugins/` 目录**：plugins/** 自动同步公开市场仓，39MB 会拖进市场仓且每次同步累积
- **Release 附件**：官网备用直链（`<video>` 标签自控播放器）；裸链在 GitHub README 中不内嵌播放（强制下载），不用于 README

## 公开前自查

issue 在公开仓，拖入即永久公开、不可撤回：确认成片无地址栏残留、用户名等脱敏遗漏。
