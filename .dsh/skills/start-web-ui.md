---
name: start-web-ui
description: Use when you need to build and serve this repository's web UI (dsh-orchestra) for visual inspection or testing. Covers install, build, and serving the built bundle.
invocation:
  modelInvocable: true
  userInvocable: true
---

# 构建并启动本仓库 web UI

前置：本机需 Node ≥ 24 与 npm（registry 走国内源即可，无需代理）。

1. 安装依赖（如 node_modules 缺失）：

       npm install

2. 构建（esbuild 产出 dist/web/）：

       npm run build

3. 起服务（CLI 自带 web 命令，默认 8787，仅本机回环）：

       node dist/cli.js web --port 8788

   页面入口：http://127.0.0.1:8788/ （hash 路由，`#/` 工作台、`#/studio` 图工坊）

验收后停掉服务（记录 pid 后 kill）。
（出处：bootstrap 手写 2026-09-06，ux-loop 首轮实测后将由 ux-eval 维护更新）
