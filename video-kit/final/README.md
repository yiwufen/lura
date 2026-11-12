# 成片分发说明

成片：`dsh-orchestra-launch.mp4`（39MB，v4 脚本，明亮风格委托即梦设计）。

## 公开直链（已验证：公开可达 · video/mp4 · 支持 Range 拖动）

```
https://github.com/user-attachments/assets/6705a631-da9d-452d-9694-ab2cca2d0dcd
```

## 三段嵌入（粘贴即用）

**① GitHub README 内嵌播放（主仓 / 插件仓 markdown 通用）**——裸链接独占一行即自动渲染为内嵌播放器：

```markdown
## ▶ 60s 看懂 dsh-orchestra

https://github.com/user-attachments/assets/6705a631-da9d-452d-9694-ab2cca2d0dcd
```

**② 官网 / 任意网页 HTML**：

```html
<video
  src="https://github.com/user-attachments/assets/6705a631-da9d-452d-9694-ab2cca2d0dcd"
  controls playsinline preload="metadata"
  style="width:100%;max-width:960px;border-radius:8px">
</video>
```

## 落点指引

- **插件 README**：编辑落在公开仓 `yiwufen/dsh-orchestra-plugins`（网页直接编辑或那边走 PR）——本分支的 plugins/ 编辑到不了公开仓
- **主仓 README**：本分支不合并主线，主 README 的更新需另开最小分支走 PR（或 GitHub 网页直接编辑 main）
- 以上嵌入段随时从本文件复制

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
