---
name: start-web-ui
description: Use when you need to build, serve, or visually inspect/test this repository's web UI (Lura), on Windows or POSIX. Covers install/build/serve, Windows build and detached-server workarounds, stale-artifact checks, verified hash routes and API endpoints, and per-view acceptance points (workbench, run detail, node session, studio, graphs, sidebar, add project, theme, token usage).
invocation:
  modelInvocable: true
  userInvocable: true
---

# 构建并启动本仓库 web UI（含视觉验收）

前置：Node ≥ 24 与 npm。

## 构建

1. 安装依赖（node_modules 缺失时）：`npm install`。提示 `esbuild postinstall blocked` 时可用 `node_modules/.bin/esbuild --version` 确认二进制可用。
2. POSIX 构建：`npm run build`，产出 `dist/` 与 `dist/web/`。
3. Windows 宿主上 `npm run build` 必失败：build script 用单引号包 `--banner:js=…`，cmd.exe 不剥单引号，esbuild 报 `Unexpected single quote character before flag`；npm 外层只显示 `Error: Command failed`，真因在 stderr 前几行。用 esbuild JS API 跑临时脚本（放 `.dsh-outputs/build.mjs`，验完删）：

```js
import { rmSync, copyFileSync } from 'node:fs';
import { build } from 'esbuild';
rmSync('dist', { recursive: true, force: true });
const banner = '/*! 内联依赖：yaml — ISC License, Copyright (c) 2018 Eemeli Aro, https://github.com/eemeli/yaml */ import{createRequire}from"node:module";const require=createRequire(import.meta.url);';
await build({ entryPoints: ['src/cli.ts','src/fake/node.ts','src/fake/studio.ts'], bundle: true, platform: 'node',
  format: 'esm', target: 'node24', minify: true, legalComments: 'inline', banner: { js: banner }, outdir: 'dist' });
await build({ entryPoints: ['src/web/ui/main.ts','src/web/ui/index.html'], bundle: true, platform: 'browser',
  format: 'esm', target: 'es2022', minify: true, loader: { '.html': 'copy' }, outdir: 'dist/web' });
copyFileSync('brand/svg/mark-badge.svg', 'dist/web/favicon.svg');
```

   不要在 PowerShell 里把 banner 拼成 esbuild 参数：pwsh 会吃掉内层 `"`，构建看似成功，起服务第一行报 `SyntaxError: Unexpected identifier 'fromnode'`。
   npm script 第三步（`packages/node-plugin` bundle）在干净 worktree 会因 `Could not resolve "@deepseek-ai/dsh-llm"` 失败；只做 web 验收不需要它，`dist/cli.js` + `dist/web/` 齐了即可。

## 起服务、探活、停止

- POSIX：`node dist/cli.js web --port 8788`。默认 8787，仅绑定 127.0.0.1；支持 `--port <n>`、`--home <dir>`、`--presets <dir>`；`web` 没有 `--help`，传了会按缺省端口起服务。
- Windows（后台服务要活过当前工具调用）：

```powershell
Start-Process node -ArgumentList 'dist/cli.js','web','--port','8791' -PassThru `
  -RedirectStandardOutput web.out.log -RedirectStandardError web.err.log -NoNewWindow   # 记下 PID
```

  探活只认 `curl.exe -s -o NUL -w "%{http_code}" http://127.0.0.1:8791/`（`000` = 没起来）。若探活 `000`，改用 WMI 脱离父 job 重起，`CommandLine` 首词必须是 node.exe 全路径：

```powershell
$node = (Get-Command node).Source
$r = ([wmiclass]'Win32_Process').Create("`"$node`" dist/cli.js web --port 8792", (Get-Location).Path)
```

  WMI 起法没有 stdout/stderr；判断生死只认探活。要读启动报错，单独用 `Start-Process -RedirectStandardError` 起一次。
- 页面入口：`http://127.0.0.1:<port>/`。验收完按记录的 PID 停服务（Windows `Stop-Process -Id <pid>`；POSIX `kill <pid>`）。别用 `pkill -f "cli.js web"`，`-f` 会匹配到自己这条命令。
- 数据隔离（POSIX）：`--home` 指临时 home，把不造的目录 symlink 到真实 home，只往临时 `graphs/`（或 `projects/`）灌合成数据：

```sh
H=/tmp/uxeval-home; mkdir -p $H/graphs
for d in projects presets dsh studio; do ln -s ~/.dsh-orchestra/$d $H/$d; done
node dist/cli.js web --port 8790 --home $H
```

  Windows 不用 symlink 那套：`--home` 指真实 home 做只读验收；只有必然写盘的动作（添加项目）才落真，做完删测试源目录与 `~/.dsh-orchestra/projects/<slug>`，并用 `/api/projects` 回读确认。
- 浏览器（Playwright）缺 chrome-for-testing 时：`npx --yes @playwright/mcp@latest install-browser chrome-for-testing`；直连 cdn 可能 ECONNRESET，改用镜像：

```powershell
$env:CI='1'; $env:PLAYWRIGHT_DOWNLOAD_HOST='https://cdn.npmmirror.com/binaries/playwright'
npx --yes @playwright/mcp@latest install-browser chrome-for-testing
```

## 陈旧产物三坑（页面不对先查这里）

1. 端口被残留进程占用：POSIX `ss -ltnp | grep :<port>`，Windows `Get-NetTCPConnection -State Listen -LocalPort <port>`；有 LISTEN 就换端口，别 kill 其他会话的 server。
2. 旧进程读别的包根：`packageRoot()` 从 `dist/cli.js` 向上找首个含 `package.json` 的目录；占端口的进程若来自别的 worktree，服务的是别的 `dist/web`。比对 `curl -s <host>/main.js | sha256sum` 与本地 `dist/web/main.js`，不一致就 kill 后从本工作树重起。
3. 缓存旧 bundle：静态响应带 `Cache-Control: no-cache`，但该头在 server 进程内存，改 server 代码后必须重启；浏览器已缓存的旧 `index.html/main.js` 要硬刷新（Ctrl+Shift+R）。确认法：`curl -sI <host>/main.js | grep -i cache` 有 `no-cache`，且页面能找到本轮改动的 DOM 锚点。bundle 内中文被转成 unicode 转义，grep 要用转义形式或 ASCII 锚点。

## 浏览器验收纪律

- 视觉判据以截图/snapshot 为准，亲自看图，不用 DOM 推断代替看。
- 截图交付位：`.dsh-outputs/screenshots/`（先 `mkdir -p`），按视图语义命名；散落在工作树根的临时 png 验收收尾删掉。
- snapshot ref 会过期：工作台/侧栏/run 详情每 5s 轮询 `/api/projects`（或 `/runs/<id>`）并整树重绘，旧 ref 会 `Ref not found`。交互用 DOM 选择器现查现点，不依赖旧 snapshot ref。
- 验「刷新后仍在/重开回填/首帧状态」必须真刷新：`page.goto` 到相同 URL（含相同 hash）是 no-op，SPA 不重载。用 `page.reload()` 或 `location.reload()`，并核对 `performance.getEntriesByType('navigation')[0].type === 'reload'`。
- 瞬时态（动画/闪烁）单帧截图卡不住：用运行时量测作主证据。连续多秒以 `requestAnimationFrame` 采样目标元素 computed style/`getAnimations()`；每帧 `document.querySelector` 重取目标，避免整树重绘后拿到 detached 元素（`getComputedStyle` 回空串）。
- `<details>` 是否真收起看 details 自身：`details.getBoundingClientRect().height ≈ summary` 高度，或 `details.open`；不要用子元素 rect（closed details 的子元素仍有布局盒）。
- `keepDetailsOpen` 验收：真实点击 summary 展开 → 在视图宿主挂 `MutationObserver` 数 `removedNodes.length>0`（整树重绘）→ 等 ≥2 次重绘 → 断言 `details.open` 仍为 true。注意 toggle 异步派发：程序化 `d.open=true` 后先 `await` >100ms 再触发重绘；对已 open 的折叠再 `summary.click()` 是收起，别把探针自身翻转当缺陷。
- 等 SSE 帧别干等：会话空闲（busy=false / run 停止）时服务端不发帧。拿正在产内容的会话当观察对象，或用图工坊点画布节点触发整树重绘作替代证据。
- 长列表布局量测三件套：① `document.documentElement.scrollHeight == innerHeight`（页高不随条目数增长）；② 内滚容器 `scrollHeight > clientHeight` 且 `scrollTop` 能到底，外层 `.contentScroll.scrollTop` 保持 0；③ `lastRow.getBoundingClientRect().bottom <= innerHeight`（底部可达性单独量）。
- 焦点态量测先确认 `:focus` 命中：`el.focus()` 后同一条 evaluate 立刻读 computed style 偶发读到旧值；先断言 `document.activeElement===el` 与 `el.matches(':focus')`，隔一拍再读。
- 合成事件代替不了真实输入：侧栏列宽拖拽（colresize）监听挂在把手元素上并 `setPointerCapture`，往 `window` 派发 `PointerEvent` 走不到监听器；用 Playwright 真实鼠标 `mouse.move/down/move/up`，第二步前按当前布局重取把手坐标。键盘步进用 `page.keyboard.press` 可靠，但改宽后有 300ms 网格轨过渡，按键后间隔 >400ms 再读 `gridTemplateColumns`。

## 已验证 hash 路由

| 路由 | 视图 |
|---|---|
| `#/` | 工作台（问候 + 发起表单 + 等待确认/进行中/最近） |
| `#/p/<slug>/r/<run>` | run 详情 |
| `#/p/<slug>/r/<run>/n/<inst>` | 节点会话 |
| `#/graphs` | 图库 |
| `#/graphs/<id>` | 图库深链（预选 + 预览） |
| `#/studio` | 图工坊（新建面板 + 会话列表） |
| `#/studio/<id>` | 图工坊会话（左聊天列 + 右工件列） |

## API 直查

- id 获取：`GET /api/projects`（`projects[].runs[].run`）、`GET /api/studio/sessions`（`sessions[].id`）。
- run 详情：`GET /api/projects/<slug>/runs/<id>`（summary/insts/tokens/verdicts/terminal）；`GET .../graph`；`GET .../events`（SSE）。
- 节点会话：`GET .../insts/<inst>/session` → `{available,mode:'live'|'archived',header,rows[]}`；`<inst>` 是实例名（如 `dev-1`），传节点名会 404。live 页面走 `.../session/stream` SSE。
- 制品：`GET .../artifacts`（树）；`GET .../artifacts/<inst>/screenshots/<文件名>.png` 返回 `image/png`，图片扩展名按类型直出。
- 契约/模型：`GET /api/presets`、`GET /api/models`（`{default, variants}`）。
- 项目：`GET /api/projects/<slug>/source`（local 源返回 `intoDefault`）、`GET .../branches`（先做源同步，排除 `run/*`）。
- 目录浏览：`GET /api/fs/list[?path=<绝对路径>]` → `{home, drives[{name,path}], path, entries[{name,path,hidden,repo}], truncated}`；缺省 home，相对路径 400，目录不存在 500，超大目录 `truncated:true`。
- 图：`GET /api/graphs`（`graphs[]{id,nodes,source}`，`source` = `registered`/`builtin`）、`GET /api/graphs/<id>`。
- 动作：`POST /api/projects`（`{path}` 或 `{url}`）、`POST /api/studio/sessions`、`POST /api/studio/sessions/<id>/messages|finalize`；`POST .../runs/<id>/confirm|resume|stop|save-graph|fetch|merge|pr` → `202 {pid}`，轮询 `GET /api/spawns/<pid>` 看 `exited/code/output`。
- `GET .../runs/<id>/report` 服务端仍在（与 CLI report 同源），但 web 已无报告 UI，不作为验收项。

## 工作台（#/）

- 居中阅读宽列：`.dashCol { max-width:768px; margin:0 auto }`，在 `.contentScroll.dashScroll` 内；验收比较 `.dashCol` 与 `.centerCol` 的左右边距，两侧差 ≤1px。
- 发起表单（工作台内嵌与「＋ 发起 run」弹层共用 `buildLaunchForm`）：
  - chip 顺序固定「项目 / 图 / 起点分支」（`.launchChips`，弹层 `.launchMask`）。
  - 预算在 `details`「任务预算」里，默认 `800000`，label 是「参考用量（token），仅用于自动规划，不限制实际消耗」；清空 = 走 CLI 默认。
  - 节点配置面板 `details.launchGraphFold`（summary「节点配置」）：图下拉为空（自动规划）时整块隐藏；选图后出现，含图预览 SVG（`g.gnode[data-node]`，点节点配模型档/思考深度/token 上限/时限）。
  - 起点分支随项目加载 `GET .../branches`；缺省项 `main（默认）`，镜像无 main 时显示「请选择分支」且禁用；显式选分支才传 `base`。
  - 输入草稿 `localStorage['dsh-orchestra:launchDraft']`，字段 `{task,slug,graph,base,budget}`；取消/ESC、刷新、切视图后重开都回填；显式预选（侧栏「新建任务」）优先；run 创建成功后 `clearLaunchDraft()`。
  - web 不提供演示模式；侧栏/工作台出现的「FAKE 轮」是历史 run 标题，不是控件。
- 「最近」每批 12 条，`button.dashMore`「显示更多（还有 N 个）」；等待确认行内联「放行/放弃」。
- 服务正常时 console 无 error、`/api/*` 全部 200。

## run 详情（#/p/<slug>/r/<run>）

- 头部：run id、`span.headTask`（长任务截断，`title` 持全文）、图 id；状态与动作区（放行/放弃、恢复、停止、交付出口）。
- 正文任务块：短任务 `div.taskBlock` 直接显示；长任务（>120 字符或 >3 行）收进 `details.taskBlock`（summary「任务原文」）。旧 `.task-fold` 已不存在。
- 图：`.gsvg` 原尺寸，`.gsvg-wrap` 内横向滚动；节点框内 `.gmodel` = 实际工作模型（来自 `/api/models`），不是 preset 变体名；图库/图工坊预览不标注型号。显式路径图（`--graph <文件>`）不存图内容，显示占位。
- 制品树：点开查看；markdown 按渲染后 HTML（`.artMd`），图片走 `img.artImg`，其余文本走 `pre`；再点已打开项收起，拉取失败再点重试。外层滚动容器是 `.contentScroll`（滚 window 无效），`.artMd` 是内滚盒（`max-height:70vh`）。
- 执行记录：`details.runHistory`（summary「执行记录」）含实例时间线、明细与诊断；5s 轮询重绘后滚动位置应保持。
- 失败原文：展开「执行记录」或选中失败节点时懒拉 `/insts/<inst>/session`；有 error 行才渲染 `.nodeErrHead`（「各次尝试的会话错误」）+ `.kv.nodeErr`（实例 + 错误码 + `.errText` 原文 + 「会话 →」）。无原文不占位。
- 节点抽屉：点图节点弹 `.nodeDrawer`（fixed 全高右栏，自身 `overflow-y:auto`）；验收真滚轮到底、跨 5s 轮询位置保持、已展开 details 保持 open。图工坊画布的契约卡走 `.studioCanvas` 滚动，不是这里。
- 交付出口：delivered 后头部按源形态给主操作（合并/推送开 PR/查看 PR/选择本地副本），`更多 ▾` 里含 fetch、合并目标等；动作走 `POST .../fetch|merge|pr` → `202 {pid}`，结果进正文反馈条（成功绿、停摆琥珀、失败红 + CLI 输出折叠）。本地路径源零输入直达；远程源才展开一次输入，按项目记住。
- 找失败样例：`GET /api/projects` 逐 run 拉 `/runs/<id>`，筛 `insts[]` 里 `phase==='failed' && exitReason==='error'`，再看会话档 error 行是否有原文。

## 节点会话（#/p/<slug>/r/<run>/n/<inst>）

- 会话档：`GET .../insts/<inst>/session`；live 走 `.../session/stream` SSE，archived 一次全量。
- 收敛规则 `convergeRows`：显示 user、有正文 assistant、error 行，以及 `isError && (errorCode || diagnosis)` 的 tool 行；普通工具调用与纯工具 assistant 回合折叠。头部如实注记消息数、`工具调用过程已收敛（M 条不显示）`、`节点错误 N 条`。
- error 行恒保留：`.msg.err` 红左边线 + 「节点错误」徽标 + `.ecode` + `.etext`（pre-wrap）。
- 记录列居中：`.chat.sessionChat`（当前 `max-width:780px`，`margin:0 auto`），在 `.contentMain` 内水平居中；图工坊聊天列没有 `sessionChat`，别混判。
- markdown（`.mbody`）：支持 ATX 标题、围栏代码、GFM 管道表格、引用、分隔线、有序/无序列表、行内代码、粗体；user 气泡与 reasoning 仍纯文本，子集外语法原样显示（既定策略，不吞不猜）。
- 已知观感缺陷（勿当新缺陷）：`.contentScroll h2` 的 `text-transform:uppercase` 会泄漏到 `.mbody h2`；全局 `scrollbar-width:none` 让 `.mdTable` 横滚没有滚动条提示。

## 图工坊（#/studio、#/studio/<id>）

- 空态：`.studioHome`（`max-width:720px; margin:0 auto`）内三件 `.studioIntro`/`.studioCreate`/`.studioList` 同列宽；`.studioCreate` 是 layer-2 面板，textarea 为首要创作面，CTA 在 `.studioCreateFoot`。
- 新建：空输入点「开始构图」→ `.contentScroll .error`「先写下首条消息」。首条消息草稿 `localStorage['dsh-orchestra:studioDraft']`，创建成功后清空。
- 会话：聊天按「构图会话第 N 轮」分组（`splitStudioTurns`）：`.studioTurnNo` 轮标 + `.studioTaskYou` 用户消息 + 有正文回复；组装上下文/环境注入/工具调用折叠进 `details.studioFold`「第 N 轮内部过程」。进行中那一轮默认展开内部过程。
- 多轮判定：第 2+ 轮组装任务行含「当前图」与「上轮静态验证」，后轮能召回前轮即真多轮。
- 规划记录：`artifact.decision` 存在且图验证通过时，画布下方出 `.planningNote`「流程安排：…」，`details`「规划依据」内是三维权衡与未采用方案；形状不符不渲染人话，回落原文/诚实标注。
- 会话内输入草稿 `localStorage['dsh-orchestra:studioDraft:<sessionId>']`，逐会话隔离；发送成功后清空。
- 画布点节点出契约卡（`renderNodeInfo`），走 `.studioCanvas` 滚动；再点同节点取消。
- 自动化造干净会话：`POST /api/studio/sessions` body `{message, fake:true, plan:['ok',…]}`；产品面不展示 fake，仅测试/自动化缝。

## 节点契约卡（图库 / 图工坊画布 / run 注意力卡共用）

- 入口：点 `g.gnode[data-node]` → `gsel` + 契约卡；再点同节点取消。点击委托在容器上（图库 `.gLibPreview .gsvg-wrap`、图工坊画布、run 图），派发 `MouseEvent('click',{bubbles:true})` 前要现查现取 gnode（选中会整树重渲染 SVG，旧引用已 detach）。
- 卡内结构：preset 人话行 → preset 引用 + 注册表命中版本 → 输入/输出（file/git 信道人话）→ 证据伴随 → 预算 → 图声明 fanout/retry → 「完成标准/指令原文」details 深折叠。preset 未命中/版本不符/清单不可得各有诚实标注。
- 数据源 `GET /api/presets`（模块级缓存）；边/路由/门禁关系不进卡（图示已表达）；型号不进卡，实际工作模型看 run 图 `.gmodel`。
- 卡由 `/api/presets` 异步补绘，读面板文本前留一拍。

## 图库（#/graphs）

- 列表 = `GET /api/graphs`；`source==='registered'` 是自制图（`<home>/graphs/<id>.yml`），`builtin` 是产品自带。归档是呈现层偏好，不是删除。
- 布局：左列表 `.gLibList` 内滚（`max-height:calc(100dvh - 112px)`；窄容器 `32dvh`），右预览 `.gLibPreview`；页高不随图数增长，列表滚到底最后一行可达。
- 预览：图 + 节点面板；头部有发起按钮（「用这张图发起」/「使用自动规划」），点击 `openLaunch(undefined, automatic ? '' : id)`。归档图预览显示「恢复后可使用」，不发起。
- 归档：未归档时仅 `source==='registered'` 行有 `.wbProjAct`「归档」，内置图无动作；已归档行统一出「恢复」。偏好 `localStorage['dsh-orchestra:archivedGraphs']`（JSON id 数组），事件 `dsh-orchestra:archived-graphs-changed`；归档后数据仍在，`/api/graphs/<id>` 仍 200。
- 深链 `#/graphs/<id>` 落在已归档图 = 首屏进归档视图（行选中 + 预览照常）。
- 发起表单图下拉同步隐藏已归档图；跨标签页不同步（未订阅 `storage`）。
- 验收：归档点击后行从常态列表消失、`.wbArchToggle`「已归档（N）」出现、localStorage 写入、发起表单下拉消失；恢复后四项还原。收尾清 `dsh-orchestra:archivedGraphs`。

## 侧栏（项目 / 进行中）

- 数据源：每 5s 轮询 `/api/projects` 全量重绘；行按 key 复用 DOM（`rowCache`），已上屏行加 `.wbSessionRow.seen { animation:none }` 抑制入场动画重放。
- 项目行操作 `.wbProjAct`：「新建任务」= `openLaunch(slug)` 打开发起弹层并预选项目；「归档」= `setProjectArchived(slug,true)`，项目从侧栏/进行中/工作台/发起下拉一致隐身，组顶出 `.wbArchToggle`「已归档（N）」，可恢复。偏好 `localStorage['dsh-orchestra:archivedProjects']`。
- 任务行：`a.wbSessionRow` + 外层 `button.wbRunAct`（归档/恢复）；归档偏好 `localStorage['dsh-orchestra:archivedRuns']`（`"<slug>|<run>"` 数组），事件 `dsh-orchestra:archivedRuns-changed`；深链仍可达。
- 渐进披露：每项目先 8 条（`RUN_PAGE_SIZE`），`button.wbMoreRuns`「显示更多（还有 N 个）」每点 +8；工作台「最近」每批 12 条 + `.dashMore`。
- 搜索命中 run id / 任务文本 / 图 id / 项目 slug；命中全在归档列时项目仍呈现，需展开「已归档任务」。
- 全归档空态：工作台「（暂无可见任务——已归档任务在左侧对应项目行的「已归档任务」可恢复）」，与「暂无 run」不同文案；验完把 `archivedRuns` 清回 `[]`。
- 添加项目入口：项目组头 `.wbAddProj`（`aria-label="添加项目"`），有项目/空列表都存在。
- 列宽拖拽：左栏 `.frame .colResizer.right`（200–460px，`dsh-orchestra:sidebarWidth`）；图工坊右聊天列 `.studioChat .colResizer.left`（280–640px，`dsh-orchestra:studioChatWidth`）。验收：拖拽实时跟手、松手写 localStorage、真刷新回填、越界钳制、收起成 rail 时把手隐藏；键盘 ←/→ 各 ±16px。收尾 removeItem 两个宽度键。
- 验收选择器：`.wbProjAct` 第一个是「新建任务」，归档/恢复用 `button.wbProjAct[aria-label^="归档"]` 前缀匹配；行按钮随轮询重建，evaluate 内缓存引用可能 detach，点击后核对 localStorage/DOM。

## 添加项目（侧栏「＋」）

- 弹层 `.apMask` + `.apCard`（`aria-label="添加项目"`）：`h2` + 形态切换（`.apMode`：本地目录 / Git URL）+ `.apSub` 说明 + `.apDirBody`（`.apDrives` 位置行、`.apCrumb` 面包屑、`.apPanes` 左右双栏）或 `.apUrlPane` + `.apStatus` + `.apFoot`（`.apOpt` 隐藏切换、`.apCancel`、`button.primary`）。
- 目录形态：`GET /api/fs/list[?path=绝对路径]` → `{home, drives[{name,path}], path, entries[{name,path,hidden,repo}], truncated}`；缺省 home，相对路径 400，目录不存在 500，>2000 子目录 `truncated:true`。`.apDrive` chips = 主目录 + 可达盘符（Windows 才有，POSIX 空表隐藏整行）；点 chip 回该卷根；面包屑 home 外形态「此电脑 › 盘符根 › 逐级」。
- 交互：点左列行选中并在右列预览子目录；点右列行下钻；双击左列行进入；点面包屑/盘符 chip 回跳；`.apOpt` 切换隐藏文件夹（`aria-pressed`）。repo 标 = 目录含 `.git`（worktree 的 `.git` 是文件也命中）→ `span.apRepo`「git」。
- URL 形态：`.apUrlInput` 填 `https://`、`git@`、`ssh://`、`file://` 前缀地址；项目名取 URL 尾段剥 `.git`；确认走 `POST /api/projects {url}`。
- 确认：目录 `POST /api/projects {path}`，URL `{url}` → `202 {pid}` → 每 400ms 轮询 `/api/spawns/<pid>`；退出 0 关窗 + `onAdded` 刷新侧栏；非零 `.apStatus .error` 回传 CLI 输出首个非空行，弹层保持；90s 超时提示「CLI 仍在后台继续」。在途 busy 时按钮「添加中…」、取消/遮罩/行禁用。
- 已注册识别（`dupStateOf`）：目录末段名 == 已注册 slug 即「已添加」（含已归档）。未归档：`.apNote` 绿边说明 + `button.primary` 置灰「已添加」；已归档：`.apNote` 指向「恢复」+ 按钮未禁用文案「恢复」，点击只去归档偏好不重跑 init。URL 形态按尾段 slug 同判。
- 验收：干净 git 仓库 + 非 git 目录各一；从主目录浏览到仓库 → 添加 → 轮询 → slug 出现在侧栏；非 git 目录报错且弹层仍在。跨盘要点：`/api/fs/list` 的 `drives` 与本机盘符一致；从非 home 盘选仓库登记成功才算走通。
- 收尾：添加会真实注册项目（`~/.dsh-orchestra/projects/<slug>`）；验完删测试源目录 + 注册目录，`curl /api/projects` 确认 slug 消失。

## 全局主题

- 启动缺省亮色；暗色仅随显式存储偏好命中。`<html data-theme>` 驱动样式；持久化 `localStorage['dsh-theme']`（仅存 `dark` 才回落暗色，无存储/异常一律亮色）。
- 切换入口：侧栏 `button.sbTheme`，当前亮色显示月亮图标（点按切暗），当前暗色显示太阳图标（点按切亮）；`title`/`aria-label` 随态变化。收起成 rail 时 `.frame[data-collapsed] .sbTheme{display:none}`。
- 验收：先 `localStorage.removeItem('dsh-theme')` 再整页刷新 → `data-theme==='light'`、body 白底、`color-scheme:light`；切暗后 `dark` 且持久，带 dark 偏好刷新仍 dark；切回亮色正常。亮色关注 body/input/button/badge/.gsvg 可读性，主操作蓝用深档 + 白字。

## token 用量

- `fmtTokens`（`src/scheduler/nodeevents.ts`）产 `N tok（in X / out Y / cacheR Z / cacheW W）`，总量 = 四桶原样相加（ADR-017 修订一）；数量级升档阈值 999,950（≥999,950 升 M、≥1000 升 k、否则原数），显示层不出现「1000.0k」。
- web `splitUsage`（`src/web/ui/util.ts`）反解 `[\d.]+[kM]?` 后缀；零值分项不呈现。
- 展示位：run 详情 meta 行、图节点叠加行（fanout 聚合）、实例时间线 token 列、实例卡。
- 预检：`GET /api/projects/<slug>/runs/<id>` 的 `tokens.total` 即 fmtTokens 串；扫全部 run 找 M 档样例。

## 收尾

- 停掉自己起的服务；删 `.dsh-outputs/build.mjs`、临时截图与测试项目。
- 清 localStorage 验收键：`dsh-orchestra:launchDraft`、`dsh-orchestra:studioDraft`、`dsh-orchestra:studioDraft:<id>`、`dsh-orchestra:archivedProjects`、`dsh-orchestra:archivedRuns`、`dsh-orchestra:archivedGraphs`、`dsh-orchestra:sidebarWidth`、`dsh-orchestra:studioChatWidth`、`dsh-theme`。
- 维护：按读者任务归并知识，不追加轮次日志；run id、当轮数据、阶段性状态不落盘（出处看 git 历史）。
