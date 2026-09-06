---
name: start-web-ui
description: Use when you need to build and serve this repository's web UI (dsh-orchestra) for visual inspection or testing. Covers install, build, serving the built bundle, plus the verified hash routes and the dark/light theme + sidebar session-list (5s-poll) flicker acceptance hooks.
invocation:
  modelInvocable: true
  userInvocable: true
---

# 构建并启动本仓库 web UI

前置：本机需 Node ≥ 24 与 npm（registry 走国内源即可，无需代理）。

1. 安装依赖（如 node_modules 缺失）：

       npm install

   （若提示 `esbuild postinstall blocked`，实测无害：esbuild 二进制已随 @esbuild/<platform> 包就位，`node_modules/.bin/esbuild --version` 可验证。）

2. 构建（esbuild 产出 dist/web/）：

       npm run build

3. 起服务（CLI 自带 web 命令，默认 8787，仅本机回环）：

       node dist/cli.js web --port 8788

   verify：`curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8788/` 应返回 200。

   页面入口：http://127.0.0.1:8788/

## 已验证的 hash 路由（用于浏览器直达验收）

| 路由 | 视图 |
|---|---|
| `#/` | 工作台（默认欢迎/发起表单 + 进行中 + 最近） |
| `#/p/<project>/r/<run>` | run 详情 |
| `#/p/<project>/r/<run>/n/<node>` | 节点会话（行 <a> 键盘可达） |
| `#/graphs` | 图库 |
| `#/graphs/<id>` | 图库深链（预选 + 预览） |
| `#/studio` | 图工坊（空态新建 / 会话列表） |
| `#/studio/<id>` | 会话视图（左聊天列 + 右工件列） |

run id / 图 id / 会话 id：`curl -s http://127.0.0.1:8788/api/projects`（projects[].runs[].run）、`GET /api/studio/sessions`（sessions[].id）。

## 暗/亮主题验收钩子（本轮实测）

- 缺省暗色；亮色由 `<html data-theme>` 驱动 `style.ts` 别名层 + 少量浅底微调块。
- 切换入口：侧栏 logo 行 `button.sbTheme`；按钮 `textContent` / `aria-label` / `title` 随态变化（`☀\uFE0E`=当前暗色→点按切亮；`☾\uFE0E`=当前亮色→点按切暗；`FE0E` 强制文字形态防 emoji 彩色渲染）。
- 状态读取：`document.documentElement.getAttribute('data-theme')`；持久化于 `localStorage.getItem('dsh-theme')`（缺省/异常回落暗色）。刷新后不闪暗（index.html 首帧内联脚本先落 data-theme，键与 ui/theme.ts THEME_KEY 一致）。
- 收起态（rail）时 `.frame[data-collapsed] .sbTheme{display:none}` —— 56px 单钮宽度让位隐藏，展开态随时可切（设计决定，非缺陷）。
- 亮色可读性关注点：`body`/`input`/`button`/`badge`/`.gsvg` 各级；主操作蓝在浅底换深档（`rgb(37,99,235)`）+ 白字；文字三档取深；`color-scheme: light/dark` 随主题声明（原生控件/滚动条跟随）。

## 工作台（#/）居中验收钩子（本轮实测确认）

- 内容列 `.dashCol { max-width:820px; margin:0 auto; }`（style.ts）把工作台内容收窄成居中阅读宽；`.contentHead`（"工作台"标题条，左右对齐 padding 14/28px）与 `.contentScroll` 不参与居中，仅 `.dashCol` 在内容区水平居中。
- 验收方法：用 `getBoundingClientRect()` 比较 `.dashCol` 与 `.centerCol` 的左右边距，两侧差值 ≤1px 即对称。实测：1600 视口两侧各 260px，1280 视口各 100px——均对称。
- 该修复已在 dev-1 基线内置（非本轮新增），ux-eval 只需实测确认生效。

## 验收时的坑（本轮实测）

- **旧服务可能不是你刚构建的产物**：`node dist/cli.js web` 运行后，`packageRoot()` 从 `dist/cli.js` 所在目录向上找首个含 package.json 的目录作为包根。若本工作树含已存在的旧 8787/8788 服务进程（来自其它 worktree/安装态），它读的是**别的包根的 dist/web**，`curl .../main.js | sha256sum` 会和你刚构建的 `dist/web/main.js` 不一致。验收前务必比对哈希；不一致就 kill 旧进程、用 `node dist/cli.js web --port <port>` 从本工作树重新起，避免拿到过期前端。
- **快照 ref 会被轮询失效**：工作台每 5s `api.projects()` 刷新并 `listBox.replaceChildren(...)`，Playwright 拿到的元素 ref 会在下一次轮询后失效（click 报 "Ref not found"）。交互测试改用 DOM 选择器点，例如 `a.dashRowMain[href*="/r/"]` 的 `element.click()`（browser_evaluate），不要依赖此前 snapshot 的 ref。
## 侧栏会话列表闪烁验收钩子（本轮实测）

- 左栏「项目/进行中」会话列表（`sidebar.ts` 的 `wbSessionRow`，即任务所称项目栏）每 5s 轮询 `/api/projects` 全量重绘一次；`curl http://127.0.0.1:8788/api/projects` 返回 `projects[].runs[]` 即为该数据源。
- 闪烁根因是 CSS 入场动画：`.wbSessionRow { animation: row-in 150ms ... }`，`@keyframes row-in { from { opacity: 0 } }`。整树 `replaceChildren()` 重建会把行节点移挂新容器而重放动画，遂每次轮询整列从透明淡入（可见闪烁）。
- 修复机制（验收对照点）：行按 key 跨轮询复用同个 DOM 节点（`rowCache`），对已上屏过的行加 `.wbSessionRow.seen { animation: none }` 抑制重放，仅真正新行做一次入场。
- 验证手法（闪烁是 150ms 瞬时态，单帧截图难卡点，用运行时量测作主证据、截图作旁证）：① 连续 ~7s（覆盖 ≥1 个轮询周期）以 requestAnimationFrame 采样所有 `.wbSessionRow` 的 `getComputedStyle().opacity` 最小值应恒为 1、且 `getAnimations()` 中无 `row-in` 在跑；② 标记某行再等 6s，`sameNodeReused` 应为 true 且 `classList.contains('seen')` 为 true、`animationName` 为 `none`；③ 网络面应有每 5s 一次 `GET /api/projects => 200`。

验收后停掉服务（记录 pid 后 kill）。
（出处：bootstrap 手写 2026-09-06；ux-loop 首轮实测后由 ux-eval 校验更新——路由表与主题钩子为 2026-09-06 实测确认；工作台居中钩子与「旧服务哈希比对 / ref 轮询失效」两个坑为 ux-1 轮实测后补充）
