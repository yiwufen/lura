---
name: start-web-ui
description: Use when you need to build, serve, or visually inspect/test this repository's web UI (dsh-orchestra), on Windows or POSIX. Covers install/build/serve (incl. the Windows build/ detached-server/browser-install workarounds) and the stale-artifact pitfalls, verified hash routes with API-level fallbacks, per-view acceptance hooks (workbench incl. launch-form input draft persistence, run detail & delivery exits, node session incl. session markdown block rendering, studio, graphs/contract card, theme, sidebar incl. the add-project directory browser with cross-drive switching, token usage), and browser-verification techniques.
invocation:
  modelInvocable: true
  userInvocable: true
---

# 构建并启动本仓库 web UI（含视觉验收）

前置：本机需 Node ≥ 24 与 npm（registry 走国内源即可，无需代理）。

## 构建、起服务、探活

1. 安装依赖（如 node_modules 缺失）：

       npm install

   （若提示 `esbuild postinstall blocked`，实测无害：esbuild 二进制已随 @esbuild/<platform> 包就位，
   `node_modules/.bin/esbuild --version` 可验证。）

2. 构建（esbuild 产出 dist/web/）：

       npm run build          # POSIX shell

   **Windows 宿主上 `npm run build` 必失败**——package.json 里 `--banner:js=…` 用单引号包着，Windows 的
   npm 脚本 shell 是 cmd.exe、不剥单引号，esbuild 报
   `✘ [ERROR] Unexpected single quote character before flag: '--banner:js=…`；npm 只回显
   `Error: Command failed` + `status: 1`（stdout/stderr 皆 null），**真因在 stderr 前几行，先看 stderr 再猜**。
   等价构建 = 用 esbuild 的 **JS API** 跑一个临时脚本（放 `.dsh-outputs/`，属流水线内部目录，不落分支；验完删）：

       // .dsh-outputs/build.mjs  →  node .dsh-outputs/build.mjs
       import { rmSync } from 'node:fs';
       import { build } from 'esbuild';
       rmSync('dist', { recursive: true, force: true });
       const banner = '/*! 内联依赖：yaml — ISC License, Copyright (c) 2018 Eemeli Aro, https://github.com/eemeli/yaml */ import{createRequire}from"node:module";const require=createRequire(import.meta.url);';
       await build({ entryPoints: ['src/cli.ts','src/fake/node.ts','src/fake/studio.ts'], bundle: true, platform: 'node',
         format: 'esm', target: 'node24', minify: true, legalComments: 'inline', banner: { js: banner }, outdir: 'dist' });
       await build({ entryPoints: ['src/web/ui/main.ts','src/web/ui/index.html'], bundle: true, platform: 'browser',
         format: 'esm', target: 'es2022', minify: true, loader: { '.html': 'copy' }, outdir: 'dist/web' });

   **别在 PowerShell 里把 banner 拼成参数传给 esbuild**：pwsh 会吃掉内层 `"`，`from"node:module"` 变成
   `fromnode:module`，构建「成功」但起服务第一行就 `SyntaxError: Unexpected identifier 'fromnode'`。

   构建第三步（`packages/node-plugin` bundle）在干净 worktree 必失败：`Could not resolve "@deepseek-ai/dsh-llm"`
   （宿主提供的依赖，不在 package.json）。**只做 web 验收不需要它**：前两步产出 dist/ + dist/web/ 即可起服务。

3. 起服务（CLI 自带 web 命令，默认 8787，仅本机回环）：

       node dist/cli.js web --port 8788                      # POSIX

   Windows 用（实测服务跨后续多次工具调用存活，探活始终 200；把 stdout/stderr 落文件，起失败的真因就在里面）：

       Start-Process node -ArgumentList 'dist/cli.js','web','--port','8791' -PassThru `
         -RedirectStandardOutput out.log -RedirectStandardError err.log -NoNewWindow    # 记下 PID

   verify：`curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8788/` 应返回 200
   （Windows：`(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:8791/).StatusCode`）。
   页面入口：http://127.0.0.1:8788/。`web` 无 `--help`（传了会直接按缺省 8787 起、撞端口 EADDRINUSE）；
   支持 `--port <n>` `--home <dir>` `--presets <dir>`（缺省 home = `~/.dsh-orchestra`）。

4. 验收完停掉自己起的服务（记录 pid 后 kill）。**别用 `pkill -f "cli.js web --port <P>"`**——`-f` 会匹配到
   你自己这条 bash 命令行，把自己一起 SIGTERM 掉；先 `pgrep -af "dist/cli.js web"` 看清 pid 再 `kill <pid>`。
   Windows：`Get-Process -Id <pid>` 查活、`Stop-Process -Id <pid>` 收尾。

5. **造大量数据验收（不污染真实环境）**：`--home` 可指到临时 home，把不造的目录 symlink 到真实 home：

       H=/tmp/uxeval-home; mkdir -p $H/graphs
       for d in projects presets dsh studio; do ln -s ~/.dsh-orchestra/$d $H/$d; done
       node dist/cli.js web --port 8790 --home $H

   只往临时 home 的 `graphs/`（或 `projects/`）灌合成数据，真实 `~/.dsh-orchestra` 一个字节不动；
   验收完 `kill` 服务 + `rm -rf $H`。合成图 yml 的坑：`/api/graphs` 按文件内容取 `graph:` 作 id、
   解析失败的条目**静默跳过**（清单少条目、无报错）——单节点/空图必须显式写 `edges: []`，
   写裸 `edges:`（YAML null）会被 parseGraph 拒掉，白造一批图还看不出来。

## Windows 宿主（本仓库常在 Windows 上被验收）

上面 1–5 的主体逻辑通用，但 shell 与进程模型不同，逐条替换：

- **`npm run build` 在 Windows 上必失败**（不是代码问题）：build script 用单引号包 `--banner:js=…`，
  cmd.exe 不剥单引号 → esbuild 报 `Unexpected single quote character before flag`（该报错被
  `esbuild/bin/esbuild` 的 execFileSync 吞掉，外层只看到 `Command failed: …\esbuild.exe` 与一个空
  stderr，别去猜是源码坏）。绕法 = 用 esbuild **JS API** 脚本重建，与 npm script 逐参数等价：

      // 放 <worktree>/.dsh-outputs/uxbuild.mjs（.dsh-outputs 不入分支；放 %TEMP% 会 ERR_MODULE_NOT_FOUND: esbuild）
      import { build } from 'esbuild';
      const banner = '/*! 内联依赖：yaml — ISC License, Copyright (c) 2018 Eemeli Aro, https://github.com/eemeli/yaml */ import{createRequire}from"node:module";const require=createRequire(import.meta.url);';
      await build({ entryPoints:['src/cli.ts','src/fake/node.ts','src/fake/studio.ts'], bundle:true,
        platform:'node', format:'esm', target:'node24', minify:true, legalComments:'inline',
        banner:{js:banner}, outdir:'dist' });
      await build({ entryPoints:['src/web/ui/main.ts','src/web/ui/index.html'], bundle:true,
        platform:'browser', format:'esm', target:'es2022', minify:true,
        loader:{'.html':'copy'}, outdir:'dist/web' });

  npm script 的第三段（`packages/node-plugin`）本机装不上——它 import `@deepseek-ai/dsh-llm`，
  该依赖不在 devDependencies 里，esbuild 报 `Could not resolve`。**web 验收不需要它**，
  dist/cli.js + dist/web/ 齐了就够，别为此卡住。
- **起的服务必须脱离 pwsh 调用**（09-12 实测口径；2026-09-13 同机对照实验未复现，语境绑定——见本条末裁决）：
  `Start-Process -PassThru` 起的孩子进程在本次 pwsh 调用结束（job 对象回收）
  即被杀，下一轮 curl 就 ECONNREFUSED；本 agent 也没有 `run_in_background`（无 job controller）。用 WMI
  脱离父 job，**CommandLine 首词必须给 node.exe 全路径**（写裸 `node` 返回 `returnValue=9`＝路径找不到）：

      $node = (Get-Command node).Source
      $r = ([wmiclass]'Win32_Process').Create("`"$node`" dist/cli.js web --port 8792", (Get-Location).Path)
      # returnValue=0 成功；下线：Stop-Process -Id <pid> -Force（或 Get-Process node 里认自己的那个）

  日志别指望抓：WMI 起法没有 stdout/stderr 可重定向，**判断服务是否起来只认
  `curl.exe -s -o NUL -w "%{http_code}" http://127.0.0.1:8792/`**（`000` = 没起来，配 `Get-Process -Id <pid>` 看是不是秒死）；
  要读启动报错就单独用 `Start-Process -RedirectStandardError dsh-web-err.log`（该调用内进程尚存活，能落日志），
  验完把日志文件删掉，别混进分支。

  **2026-09-13 对照实验裁决**（同机，当前 agent 工具调用语境 = bash → 瞬态 Windows PowerShell 5.1，本机无
  pwsh）：上段 09-12「调用结束即被杀」**未复现**——`Start-Process` + redirect + `-NoNewWindow` 三试、
  `-WindowStyle Hidden`（独立 console）两试，隔一轮工具调用探活 5/5 全 200，且父 pwsh 已死（父死子活，
  job 回收与 console 收摊两机制都未现身）；WMI 上法对照 3/3 存活。凶手身份无工具直接观测，只钉了生死事实。
  **结论**：当前语境 `Start-Process` 即可（还白拿 stdout/stderr 落盘）：

      Start-Process node -ArgumentList 'dist/cli.js','web','--port','8795' -PassThru `
        -RedirectStandardOutput web.out.log -RedirectStandardError web.err.log -NoNewWindow

  09-12 的被杀语境（dsh 节点内调用链，无法从会话外重建）若再遇——判据就是探活 `000`——按本条 WMI 形态
  重起即可；两法零冲突，**探活先行、死则换 WMI**。
- **浏览器（Playwright）也要装**：缺 chrome-for-testing 时 `browser_navigate` 报
  `expected executable at %LOCALAPPDATA%\ms-playwright\chromium-1243\chrome-win64\chrome.exe`。
  `npx @playwright/mcp install-browser chrome-for-testing` 直连 cdn.playwright.dev 会 ECONNRESET（205MB 半途断）；
  换镜像即可（playwright 三个下载 host 同布局，npmmirror 实测通）：

      $env:CI='1'; $env:PLAYWRIGHT_DOWNLOAD_HOST='https://cdn.npmmirror.com/binaries/playwright'
      npx --yes @playwright/mcp@latest install-browser chrome-for-testing

- **隔离数据手法在 Windows 上换成「只读验收 + 动作后回滚」**：`ln -s` + 临时 home 那套是 POSIX 手法，Windows 上
  别折腾；实测可行的是 `--home` 指真实 home 做只读面验收（开弹层、浏览目录、切视图都不写盘），只有**必然写盘**
  的动作（添加项目）才落真，做完逐项回滚（源目录 + `~/.dsh-orchestra/projects/<slug>`），并以
  `curl /api/projects` 回读确认已还原。
- 探活/清环境用 `curl.exe`（PowerShell 里 `curl` 是 `Invoke-WebRequest` 别名，`-o NUL -w "%{http_code}"`
  这类 GNU 参数得走 `curl.exe`）；查占用 `Get-NetTCPConnection -LocalPort 8792 -State Listen`。

## 陈旧产物三坑（「页面不对」先查这里）

同族根因：你看到的不是你刚构建的 dist。验收前按序排查：

- **端口被残留进程占用**：同 worktree 先前轮次可能残留 `node dist/cli.js web --port <P>` 仍占着
  8787/8788（POSIX `ss -ltnp | grep :8788`、Windows `Get-NetTCPConnection -State Listen -LocalPort 8788`
  有 LISTEN 即占用），重起服务 EADDRINUSE 秒死。别去 kill 其他
  会话的 server——换个空闲端口（如 --port 8789）重起；验收只认**自己新起**的这个进程，别复用旧端口进程。
- **旧进程读别的包根**：`packageRoot()` 从 dist/cli.js 所在目录向上找首个含 package.json 的目录作包根。
  若占端口的进程来自其它 worktree/安装态，它服务的是**别的包根的 dist/web**——
  `curl -s http://127.0.0.1:8788/main.js | sha256sum` 与本地 `dist/web/main.js` 比对（Windows 快速判据：
  `(Invoke-WebRequest -UseBasicParsing <host>/main.js).RawContentLength` == `(Get-Item dist/web/main.js).Length`），
  不一致就 kill 后从本工作树重起。
- **缓存旧 bundle**：静态响应已带 `Cache-Control: no-cache`，但 (a) 该头在 server 进程内存——
  改 server 代码后旧 web 进程必须重启才发新头/新端点；(b) 浏览器已缓存的旧 index.html/main.js 要
  最后一次硬刷新（Ctrl+Shift+R）才换掉，此后每次重建 dist 即时生效。确认法：
  `curl -sI <host>/main.js | grep -i cache` 有 `no-cache`，且页面里能找到本轮改动的 DOM 锚点
  （找不到 = 还在跑旧 JS）。

另：dist/web/main.js 经 esbuild minify，中文被转成 unicode 转义（如 `\u9884\u7B97`=预算），
grep bundle 要用转义形式，ASCII 锚点（如 `800000`）可直搜。

## 浏览器验收操作纪律

- **视觉判据以截图/snapshot 为准**：亲自看图，不要用 DOM 推断代替看，不要脑补。
- **截图落盘位置**：`browser_take_screenshot` 的相对 `filename` 落在 Playwright 服务进程的 cwd（= 本工作树根）
  （如 `filename:"a.png"` → `<worktree>/a.png`，**不是** `.playwright-mcp/a.png`）；不传 filename 时默认写
  `.playwright-mcp/page-<ts>.png`（那里只有 snapshot yml）。找不到截图文件先 `ls <worktree 根>`，别满盘 find。
  交付位 = `.dsh-outputs/screenshots/` 目录（ux-eval@1.1.0 起）：可多张，每张按视图语义命名
  （如 `home.png`、`detail-cart.png`），结论涉及的关键视图都应有图；**目标目录必须先存在**，否则报
  `ENOENT: no such file or directory`（先 `mkdir -p .dsh-outputs/screenshots`）。交付目录只放交付截图；
  散落在别处的临时 png（工作树根等）验收收尾删掉，别混进工作树。
- **snapshot ref 会过期**：工作台每 5s 轮询 `/api/projects` 全量重绘（`replaceChildren`），此前拿到的
  元素 ref 在下一轮询后失效（click 报 "Ref not found"）。交互测试用 DOM 选择器点
  （如 `a.dashRowMain[href*="/r/"]` 的 `element.click()`），不依赖旧 snapshot 的 ref。
- **瞬时态（动画/闪烁）单帧截图卡不住**：用运行时量测作主证据、截图作旁证——连续多秒（覆盖至少一个
  轮询/动画周期）以 requestAnimationFrame 采样目标元素的 computed style / `getAnimations()`，
  再配 DOM 节点复用标记断言。**每帧重取元素**：采样窗口常跨过被测容器的整树重绘（run 详情图 / 侧栏
   每 5s 或 SSE 重建），缓存下来的元素引用会被 detach——对已 detach 元素 `getComputedStyle` 回空串
   （`parseFloat('')=NaN`），采样尾部会整段变 null。每帧 `document.querySelector` 重取目标再测就不会被
   重绘打断，且能顺带看到 `animation-delay` 被回拨、`currentTime` 连续不归零（相位对齐生效的证据）。
- **验「刷新后仍在/重开回填/首帧状态」必须真刷新**：`browser_navigate`/`page.goto` 到与当前完全相同的 URL
  （含相同 hash，如 `http://127.0.0.1:8788/#/`）是 no-op——SPA 不重载，DOM 仍是旧实例，会把「localStorage
  持久化」误判成失效（实测踩过：storage 已清空却仍见归档态）。用 `page.reload()`（`browser_run_code_unsafe` 里
  `await page.reload()` 后再 evaluate）或 `location.reload()`，并在断言里核对
  `performance.getEntriesByType('navigation')[0].type === 'reload'` 证明这一帧真来自导航；只改 hash 才走路由
  （SPA 内跳转，不等价于刷新）。
- **`<details>` 是否真收起，看 details 元素自身**：`details.getBoundingClientRect().height ≈ summary`
  高度（内容未被绘制）或 `details.open`；勿用子元素 getBoundingClientRect——closed `<details>` 的
  子元素仍保留布局盒（rect 非零），会误判为「可见」。
- **点开的折叠跨重绘保持展开态（keepDetailsOpen）的验收判据**：会话类视图（节点会话 `details.reasoning`、
  图工坊 `details.studioFold`/死因/`构图决策记录`）走 SSE 帧全量 `replaceChildren` 重绘，util.ts 的
  `keepDetailsOpen(host)` 以 `dataset.foldKey` 按键记账、重绘时回放 open 态。验法：真实点击 summary 展开 →
  在 `.chat`（或视图宿主）挂 MutationObserver 数 `removedNodes.length>0`（= 一次整树重绘）→ 等 ≥2 次重绘 →
  断言各 `details.open` 仍为 true。判定与两点坑：① **open 态记账靠 toggle 事件，而 toggle 是异步派发**——
  evaluate 里直接 `d.open=true` 后立刻触发重绘（或紧接着断言），状态还没记账就被重绘覆盖，会误判成「不保持」；
  程序化置位后先 `await` 一拍（>100ms）再触发重绘。② 顺序探针自身会翻转折叠态：对已 open 的折叠再
  `summary.click()` 是收起（记账成 false），重绘后它保持收起——这不是缺陷；探针要在已知初态上操作，
  或读 toggle 事件日志核对方向。
- **等不到 SSE 帧时别干等**：会话空闲（busy=false / run 停止）时服务端不发帧，30s 也等不到一次重绘；
  拿真实在产内容的会话（正在跑的 run 的末端节点实例，如 ux 节点自己）当观察对象，通常一两分钟内就有帧；
  或用同机制的另一条重绘路径（图工坊点画布节点触发 `draw(lastSnap)` 整树重绘）做替代证据。
- **「长列表不撑页面」类布局验收的量测三件套**（改内滚/粘顶/折叠区时通用）：①
  `document.documentElement.scrollHeight == innerHeight` 证页高不随条目数增长（先造足量数据，几条看不出差异）；
  ② 内滚容器 `scrollHeight > clientHeight` 且 `scrollTop` 能到 `scrollHeight - clientHeight`，同时外层
  `.contentScroll` 的 `scrollTop` 保持 0（滚的是内层不是页面）；③ **底部可达性要单独量**——
  `lastRow.getBoundingClientRect().bottom <= innerHeight`：内滚容器的底边常按
  `calc(100vh - <常数>)` 固定，而内容起始会随页首文案折行变化，二者不一致时最后一行会落在折线下
  （须再滚外层才看全），只看「页面不滚」会漏掉这个缺陷。
- **焦点态量测先确认 `:focus` 命中再信 computed style**：`el.focus()` 后同一条 evaluate 里立刻读
  `getComputedStyle(el).borderColor/boxShadow`，偶发读到**未应用焦点规则的旧值**（border 不变、
  box-shadow none），误判成「焦点态没实现」。可靠做法 = 先断言 `document.activeElement===el` 与
  `el.matches(':focus')` 为真、隔一拍再读 computed style，或用 CSSOM（`document.styleSheets` 扫
  `:focus` 规则）核对声明存在；焦点态判据只认这两者同时为真后的量测。
- **派发合成事件代替不了真实输入的两处**：① 侧栏列宽拖拽（colresize）的 pointer 监听挂在把手元素上并
  `setPointerCapture`——往 `window` 派发 `PointerEvent` 走不到监听器，且 pointerdown 落下的 `colResizing`
  类不会被清掉，残留假象；必须用 Playwright 真实鼠标（`mouse.move/down/move/up`，坐标取把手 rect 中点）。
  ② 键盘步进用 `page.keyboard.press` 可靠，但改宽后有 300ms 网格轨过渡（拖拽期间才临时关掉）——按键后
  立即读 `gridTemplateColumns` 会读到过渡起点旧值，**间隔 >400ms 再读**，否则误判「键盘没生效」。
  另：拖第二步前要按当前布局**重取把手坐标**（第一步已把把手挪走了，用旧坐标点空处，拖拽静默不发生）。

### 侧栏列宽拖拽（colresize）验收契约

- 两处可调列：应用壳左侧栏（`.frame .colResizer.right`，贴右缘，200–460px，localStorage
  `dsh-orchestra:sidebarWidth`，落 `.frame` 内联 `grid-template-columns: Npx 1fr`）；图工坊会话右聊天列
  （`.studioChat .colResizer.left`，贴左缘、**左拉变宽**，280–640px，`dsh-orchestra:studioChatWidth`）。
- 判据五连：①拖拽过程列宽实时跟手（`body.colResizing` 置位、网格轨过渡 none）②松手写 localStorage
  ③真刷新后宽度回填 ④越界钳制（拖到屏幕远端仍停在 min/max）⑤侧栏收起成 rail 时把手 `display:none`
  且展开后恢复上次宽度。键盘 ←/→ 各 ±16px 同样走钳制与持久化。
- 收尾把两个宽度键 removeItem，避免非默认宽度留在环境里。

## 已验证的 hash 路由（浏览器直达）

| 路由 | 视图 |
|---|---|
| `#/` | 工作台（默认欢迎/发起表单 + 进行中 + 最近） |
| `#/p/<project>/r/<run>` | run 详情 |
| `#/p/<project>/r/<run>/n/<node>` | 节点会话（行 <a> 键盘可达） |
| `#/graphs` | 图库 |
| `#/graphs/<id>` | 图库深链（预选 + 预览） |
| `#/studio` | 图工坊（空态新建 / 会话列表） |
| `#/studio/<id>` | 会话视图（左聊天列 + 右工件列） |

## API 直查（不起浏览器也能验收）

- id 获取：`curl -s http://127.0.0.1:8788/api/projects`（projects[].runs[].run）、
  `GET /api/studio/sessions`（sessions[].id）。
- 节点会话档：`GET /api/projects/<slug>/runs/<runId>/insts/<inst>/session` →
  `{available,mode:'live'|'archived',header,rows[]}`（`<inst>` 是**实例名**如 `dev-1`，
  即 URL `/n/<inst>` 的那一段；传节点名 `dev` 会 404 `no inst 'dev'`）。
  `rows[].kind` ∈ user/assistant/tool/**error**；error 行 = 节点自报死因（`{code,text}`，见「失败实例的节点自报错误」）。
- preset 契约：`GET /api/presets`（全字段 name/description/outputs/completion/evidence/budget）。
- 模型档：`GET /api/models` → `{default, variants:{变体名:型号}}`（读 `<home>/dsh/settings*.yaml` 的
  `agent-default-model`）；run 图节点 `.gmodel` 行接它标注实际工作模型（default=未声明变体、variants[变体]=声明者）。
- 交付出口：`GET /api/projects/<slug>/source`（local 源返回 `intoDefault`）、
  `GET /api/projects/<slug>/branches`、`.../runs/<id>/report`、
  `.../runs/<id>/artifacts/<inst>/screenshots/<文件名>.png -o /dev/null -w '%{content_type}'`（应 `image/png`）。
- 动作端点：POST `.../runs/<id>/fetch` / `/merge` / `/pr`（body 可带 `{"into":"<路径>"}`）→
  202 `{pid}`，轮询 `/api/spawns/<pid>` 看 exited/code/output。

## 全局外观：暗/亮主题

- **启动缺省亮色**；暗色仅随显式存储偏好命中（readTheme/首帧预置均为「仅存 dark 回落暗色，无存储/异常一律
  亮色」）。`<html data-theme>` 驱动 style.ts 别名层 + 少量浅底微调块；`style.ts` 的暗色 :root 基座保留为
  无 data-theme 时的兜底（运行期首帧预置即落 data-theme，恒被覆盖）。
- 切换入口：侧栏 logo 行 `button.sbTheme`；按钮 textContent / aria-label / title 随态变化
  （`☾\uFE0E`=当前亮色→点按切暗；`☀\uFE0E`=当前暗色→点按切亮；`FE0E` 强制文字形态防 emoji 彩色渲染）。
- 状态读取：`document.documentElement.getAttribute('data-theme')`；持久化于 `localStorage.getItem('dsh-theme')`
  （缺省/异常回落亮色）。刷新后不闪暗（index.html 首帧内联脚本先落 data-theme，键与 ui/theme.ts THEME_KEY 一致）。
- 验「启动缺省 = 亮色」：**先 `localStorage.removeItem('dsh-theme')` 再整页刷新**（模拟全新档案无偏好），
  断言 `data-theme==='light'`、`body` 背景白（`rgb(255,255,255)`）、`color-scheme:light`、切换钮 `☾\uFE0E`；
  另三态对照：点按切暗→`dark` 且持久，带 dark 偏好刷新仍 dark（持久化），切回亮色正常。
- 收起态（rail）时 `.frame[data-collapsed] .sbTheme{display:none}` —— 56px 单钮宽度让位隐藏，
  展开态随时可切（设计决定，非缺陷）。
- 亮色可读性关注点：body/input/button/badge/.gsvg 各级；主操作蓝在浅底换深档（`rgb(37,99,235)`）+ 白字；
  文字三档取深；`color-scheme: light/dark` 随主题声明（原生控件/滚动条跟随）。

## 工作台（#/）

- **居中**：内容列 `.dashCol { max-width:820px; margin:0 auto; }` 把工作台收窄成居中阅读宽；
  `.contentHead`（标题条）与 `.contentScroll` 不参与居中。验收：`getBoundingClientRect()` 比较
  `.dashCol` 与 `.centerCol` 左右边距，两侧差 ≤1px 即对称（参考量级：1600 视口两侧各 260px、1280 各 100px）。
- **发起表单契约**（工作台内嵌与「＋ 发起 run」弹层共用 buildLaunchForm，两处同验）：
  - run 级 token 预算藏在收起态的 `高级` `<details>` 里（label「run 级 token 预算（默认 0.8M）」+
    `800000` number 输入）——**要点开「高级」看，别只截首屏**。
  - **节点配置面板按图显隐**（内嵌 = `details.launchGraphFold`，弹层 = 同内容直出 div）：图下拉为空
    （缺省「agent 现场构图」）时面板整体不渲染/`display:none`（内嵌折叠 summary 也不可见，弹层无该 details）；
    选中图后出现——含图预览 SVG（`g.gnode[data-node]`，点节点出模型档/思考深度/token 上限/时限控件，
    点击是委托在容器的 toggle 语义）与说明行 `.launchGraphTitle`。验显隐别只查文本存在（节点在 DOM 但
    `display:none` 会误判），要看 `getComputedStyle` 的 display 与 offsetWidth/Height。
  - 「起点分支」：label「起点分支（缺省 = 源仓库默认分支）」的 select，选项随所选项目加载
    （`GET /api/projects/<slug>/branches`，端点先做源同步）；缺省项空 value = 不传 base，
    CLI 缺省解析 main（镜像无 main 诚实拒绝）；显式选分支 = POST body 带 `base`。
  - fake/演示模式已下架：发起表单与图工坊新建会话表单无「演示模式」复选框，run 详情无
    「演示模式（FAKE）」徽标。侧栏/工作台残存的「FAKE 轮」等字样是**历史 run 标题**（数据行），
    不是 UI 控件，别误判为泄漏。
  - **输入草稿（浏览器缓存，launchDraft）**：输入随填随存 `localStorage['dsh-orchestra:launchDraft']`，
    快照六字段 `{task,slug,graph,base,budget,jobs}` = 各控件原文（空串原样回填——用户清空预算即走 CLI
    默认，不被缺省 800000 覆盖）。工作台内嵌表单与「＋ 发起 run」弹层**共用一份**：取消/ESC、刷新、
    新标签页、切视图后重开都回填。优先级与回落：显式预选 > 草稿（`openLaunch(slug)` 的项目预选——侧栏
    「新建任务」；`openLaunch(slug, graphId)` 的图预选参数仍在，但**图库已不再是调用方**，图选择只从下拉来，
    草稿的图照常静默回填；任务文本仍来自草稿）；草稿里的项目/图已不在清单（归档/删除）= 回落缺省；
    起点分支因选项异步到达，等 branches 清单回来只回填一次且仅当清单含该分支。无草稿时不写键（首开空白
    是真空白）；run 确认创建后 `clearLaunchDraft()` 清空（防旧任务诱发重复发起）。
  - 草稿验收法（实测通过）：① `localStorage.removeItem('dsh-orchestra:launchDraft')` + 真刷新 → 任务空、
    预算 800000、默认项目/图，且 localStorage 无该键；② 填六字段 → 真刷新逐项回填（含弹层同址打开）；
    ③ 清空任务/预算再刷新保持为空（尊重显式清空，不复活旧值）；④ 归档草稿项目后刷新 → 该项目从下拉
    消失、回落到首个可见项目而任务文本保留。
  - 已知小疵（P3，不阻断）：内嵌表单与弹层**各自持有输入状态**、只共享草稿——在弹层改完点「取消」，
    工作台内嵌表单仍显示旧值（草稿已是新值，8s 轮询也不重建它），此时点内嵌表单的「发起」会用旧值
    创建并清空草稿；刷新/切视图后一致。
- 服务正常时 console 无 error、`/api/*` 全部 200。

## run 详情（#/p/<project>/r/<run>）

- **交付报告**：终态 run 正文有 `details.fold`（summary「交付报告（mainline · 节点时间线 · 制品溯源 ·
  token 成本…）」），展开惰性拉取 pre 全文（与 CLI `report` 同一数据路径）；运行中 run 不出现。
- **制品三态**：首次点击展开（markdown 制品按渲染后 HTML 显示——标题/列表/表格，不再是裸 pre 原文；
  其余文本走 pre，图片走 `img.artImg` 直连制品端点）；**再点已打开项 = 收起**；
  拉取失败后再点 = 重试。图片制品（png/jpg/jpeg/gif/webp/svg）按 `Content-Type: image/*` 渲染为图片，
  不是乱码文本。验「md 已渲染」看 `.artView` 内 `h1/h2/h3/table` 数 > 0 且无裸 pre 包整文。
- **滚动位置跨 5s 轮询保持**：run 详情滚动容器是 `.contentScroll`（`documentElement` 高恒等于视口、
  `window.scrollY` 恒 0，验滚动必须滚并读 `.contentScroll.scrollTop`，滚 window 会误判「滚不动」）。
  轮询整树重绘不回顶——验收法：设 `scrollTop` 后等 >6s（覆盖 ≥1 个轮询周期）再读，位置不变且
  制品渲染内容仍在即通过。两个滚动面都要验：外层 `.contentScroll` 之外，制品查看器 `.artMd`
  是**内滚**盒（约 500px 高、scrollHeight 随文档长度），读 md 交付文档滚到后半部分时动的是它——
  只验外层会漏掉「查看器内滚每周期归零、阅读被拨回开头」这类缺陷。
- **验「md 交付文档的阅读位置保持」没有长文档可用的造数手法**：运行中 run 的 artifacts ref 通常尚未
  发布（`/api/artifacts` 空树）、历史 md 制品常只有几十字节滚不动——按「造大量数据验收」的临时 home
  手法（`projects/<slug>` **拷贝**真实项目目录、其余 symlink），在拷贝的 repo.git 里往目标 run 的
  `refs/run/<id>/artifacts` 注入一个超长 md（`hash-object -w` + `update-index --add --cacheinfo` +
  `write-tree` + `update-ref`，注意路径带 `/` 时 API 用 `%2F`），再用 `--home` 临时 home 起独立端口
  服务，真实运行时零污染。headless 下 `requestAnimationFrame` 被节流（13s 只跑一帧），采样滚动位置
  用 setTimeout 循环（每 500ms 重查元素），断言 scrollTop 恒定且元素保持 connected。
- **失败实例的节点自报错误**（死因原文的读面；view-run.ts `nodeErrBlock`/`instNodeErrLines`）：runtime 事件对
  节点侧失败只记 `kind=crash` + 插件 `reason=error`——页面上那是**归因类别**；「模型不可达 / 鉴权失败 / 额度」
  的具体原文只在节点内 dsh 会话档（`turn/end reason=error`，或回合未收尾即死时的最后一次 finish 错误）。
  view-run 对每个 `phase==='failed'` 实例懒拉一次 `/insts/<inst>/session` 并缓存（5s 轮询不重拉），把
  `rows[].kind==='error'` 折叠成两个呈现位：
  - 失败终态 run 正文死因块 `.outcomeFailed` 内：`.nodeErrHead`（「节点自报错误（节点内 dsh 会话档原文——
    runtime 的「进程崩溃」只是归因类别）」）+ 每实例一行 `.kv.nodeErr`（实例 + `.badge.b-red` 错误码 +
    `.errText` 原文 + 「会话 →」链接到 `#/p/<slug>/r/<run>/n/<inst>`）；
  - 图节点抽屉实例卡 `.instCard .nodeErr`（「节点自报错误：」+ 码 + 原文），同卡另有 `节点终端归因：<exitReason>` 行。
  无原文（会话档无 error 行 / 档不可得 / FAKE 无档）**不渲染任何占位**；回归对照 = 拿一个没有错误原文的失败
  run（契约失败、孤儿收敛等）验 `.nodeErrHead` 与 `.nodeErr` 均为 0，页面不出空壳。
  判据与量测：`.outcomeFailed .nodeErr` 条数 == 该 run `exitReason==='error'` 实例数；`.errText` 用
  `textContent.includes(...)` 而**不要全等**（原文是 provider 原样串，如
  `401: {"code":"401","message":"令牌已过期或验证不正确"}`）；长原文不溢出看 `.nodeErr` 行与 `.nodeErrHead`
  的 `scrollWidth == clientWidth`（行长文本靠 `overflow-wrap:anywhere` 换行），页面
  `documentElement.scrollWidth == clientWidth` 佐证无横向滚动。
  已知边界：error 行只在这两处露出——**delivered run 的「实例时间线」表对失败 attempt 仍只写「进程崩溃 (crash)」
  且无会话链接**；该 run 若用显式路径图（图内容未入存档、页面显示「图不可回看」占位）就没有抽屉，run 页正文
  无任何原文入口（只能手敲 `#/p/<slug>/r/<run>/n/<inst>` 到会话页看红条）。
- **节点抽屉（`.nodeDrawer`，点图节点弹出，fixed 全高右栏）滚动契约**：抽屉自身 `overflow-y:auto`
  （内容不超视口时 `scrollHeight == clientHeight` 本来就滚不动，先展开卡内 details 深折叠再验）；
  验收四连：①真滚轮滚动 scrollTop 跟随且能到 `scrollHeight - clientHeight`（逐节点换选，内容多的节点如
  coding 通常 600px+ 可滚）；②跨 5s 轮询周期滚动位置不归零（设 `scrollTop` → 等 >6s → 复读）；
  ③已展开的 details 折叠跨周期保持 open；④没实例的节点抽屉也是完整契约卡（不为空壳）。
  图工坊画布（#/studio/<id>）点节点出契约卡走的是**画布列滚动**（`.studioCanvas` overflow-y:auto），
  同样按「内容 > 视口 + 滚轮到底 + 位置保持」三步验，别在 run 抽屉的选择器里找。
- **找真失败样例（模型不可达/鉴权失败）**：`curl /api/projects` 逐 run 拉 `/runs/<id>`，筛 `insts[]` 里
  `phase==='failed' && exitReason==='error'`；再 `curl .../insts/<inst>/session` 看 `rows[].kind==='error'`
  是否带原文。按原文直接找可扫会话档：`zstdgrep -h '"reason":{"kind":"error"' ~/.dsh/sessions/*/*/session*.jsonl.zstd`
  （会话档是 zstd 压缩，目录名 = worktree 的 cwd 编码）。**注意面比 run 级 `status==='failed'` 宽**：
  delivered run 里「失败后重试成功」的实例同样带节点错误原文。
- **交付出口三钮**（delivered 内容头动作区，与放行/放弃/resume 同位置；ADR-015）：
  - 「同步到本地」（fetch）= 物化 `run/<id>/mainline` 为用户副本**同名分支**（不触碰用户既有 ref 与
    工作区，分叉结构上不可能）；同名分支已被用户移动时诚实拒绝不覆盖。
  - 「合并进 <分支>」（merge）= 物化 + `git merge --no-ff` 合入**目标分支（缺省 main）**；钮身标签
    随目标变，旁 `▾` 展开分支清单（惰性 GET branches）点选改目标后收起——缺省零点击。
  - 「推送并开 PR」（pr）= 物化 + `git push origin run/<id>/mainline` + `gh pr create --base main`；
    推远程仅发生在此显式出口。gh 不在 PATH / 副本无 origin / 失败 = 诚实报错给等价手工命令。
  - 三钮同权重、目标推导共用：本地路径源 = 纯按钮零输入直达源仓库；**无常驻输入框**，
    `input.syncInto` 仅在目标不可得时点击后才展开一次（占位「本地工作副本路径（填一次，按项目记住）」，
    写 `localStorage['dsh-orchestra:fetchInto:<slug>']`，下次回纯按钮）。目标 = localStorage 记忆 >
    `GET /api/projects/<slug>/source` 的 `intoDefault`。
  - 在途：动作钮显示进行中文案（同步中…/合并中…/推送开 PR 中…），其余置灰；结果进**正文反馈条**
    （状态点 + 「标签：摘要」+ details「CLI 输出」折叠原文 + 可关闭）——按钮不是状态显示器。
    结果三路：code 0 → 绿色轻声一行；code 1 → 琥珀停摆（摘要 = CLI 输出首行，展开看手工指引，
    合并策略不代决）；其他 → 红「失败（退出码 N）」+ 输出原文。

- **任务全文默认展开常显 + 图可视化居中**（view-run.ts taskBlock/headTask + style.ts `.gsvg`）：
  - 正文 meta 打头 `div.taskBlock`（label「任务」在框外打头；`div.task-quote` 全文只留左右边线、
    上下不封口——不是整盒包裹的文本框），`white-space: pre-wrap`、`max-height: none`、
    `overflow: visible`——**不折叠不截断**；内容头 h1 后另有一条 `span.headTask`（文本定长截断
    `truncate(task, 26)` 同侧栏会话标题机制，`title` 属性持全文，CSS ellipsis 只是窄口兜底；
    滚动中仍能认出在追哪个 run，全文在正文引言块）。旧「任务全文」`details.task-fold` 已删：
    断言 `.task-fold` 不存在、正文 `details` 只剩「交付报告」「细节」两条。
  - 验「全文」要拿**长任务** run 对照 `task-quote.textContent.length == run.task.length`（短任务看不出截断）；
    headTask 断言 `textContent.length <= 27`（26 字 + …）且 `title == run.task`；
    无任务记录的旧日志诚实标「（旧日志无任务记录）」且 headTask 隐藏。
  - 图隔离层：`.gsvg { display:block; margin:0 auto; max-width:100% }` 落在
    `.gsvg-wrap { width:fit-content; min-width:100%; padding:8px }` 内——图比容器窄时 wrap=100%、svg 居中，
    宽过容器回落贴边 + 容器内滚。**量测勿信 computed margin**（`margin: 0 auto` 计算值 462px 与真实
    bounding-box 出入约 8px 是 padding）：用 `getBoundingClientRect()` 比较 `.gsvg` 与 `.gsvg-wrap`
    左右边距，两侧差 ≤1px 即居中（单节点图实测 471/471、diff 0）。
  - 陷阱：a11y snapshot 把 `.gsvg`（`<svg role="img">`）显示成 `img` 节点——那就是同一个 graph，不是
    `<img>` 图片，别误判。
  - 只有**图内容已入 run 存档**的 run 才渲染 `.gsvg`；`--graph <本地文件>`（显式路径图）发起的 run 只记
    图 id、不存档图内容，run 详情显示占位（「这次 run 用的是显式路径图…这里画不出执行图」）不渲染图。
    验居中要挑图已存档的 delivered run（如 bkit `single@*`），别在显式路径图 run 上验。
  - **图节点实际工作模型行**（`.gmodel`，graphSVG `modelTags`）：run 详情图每个节点在 preset 行下
    多绘一行 `.gmodel` = 该节点**实际工作模型**型号（如 `deepseek-v4-flash` / `deepseek-v4-flash-vision-exp`），
    **不是** preset 声明的变体名（`vision`）。数据源 = `GET /api/models`（读 `<home>/dsh/settings*.yaml`
    的 `agent-default-model`）：节点声明 `model` 变体取 `variants[变体名]`（如 ux-eval 的 `vision`），
    未声明取 `default`。**图库/图工坊不标注**（预览图无固定模型），无标注时节点几何保持 150×50 且无 `.gmodel`。
    有标注时节点框**随图内最长型号动态放宽**（`nodeW = clamp(最长型号字符数×6+18, 150, 150+72-24)`，宽 186）
    且增高 50→64（`boxH=64`，文字行 y=19/32/45/57）。`.gmodel` **不截断**（型号=用户要看的完整事实，
    截断会吞掉区分后缀如 `-vision-exp`）；图例补一行「框内型号行（如 deepseek-v4-flash）= 节点实际工作模型」。
  - 验模型标注：`.gmodel.textContent` 是真实型号且非变体名；图库预览节点 `g.gnode .gmodel` 应为 0 且框
    仍为 150×50。验溢出：`getBBox()` 量 `.gmodel` 文本右端 vs 该 `g.gnode > rect` 框右端，
    `textRight - boxRight ≤ 0` 即不越界（实测 ux `deepseek-v4-flash-vision-exp` 文本右 392.84 < 框右 424，
    余量 ~31px；未放宽前框右 388 会 +4.8px 越界）。

## token 用量读面（共享契约，跨视图一致）

- `fmtTokens`（src/scheduler/nodeevents.ts）产 `N tok（in X / out Y / cacheR Z / cacheW W）`，
  数量级 k/M 升档：阈值 999,950（≥999950 升 M、≥1000 升 k、否则原数）。**显示层永不出现「1000.0k」**
  （999,949→"999.9k"、999,950→"1.0M"），总量与 in/out/cacheR/cacheW 分项各自按量级升档。
- web 侧 `splitUsage`（src/web/ui/util.ts）反解 `[\d.]+[kM]?` 后缀（总量为 M 时也识别，不再整体退回
  原文；零值分项不呈现）。
- 展示位：run 详情 meta 行 `token <total> · 输入 · 输出 · 缓存读 · 缓存写`；图节点叠加行（fanout 聚合）
  `<N> tok`；实例时间线 token 列；实例卡。
- 快速预检：`curl /api/projects/<slug>/runs/<id>` 的 `tokens.total` 即 fmtTokens 串；扫全部 run 找
  M 档样例最省事。M 档样例形态：`3.2M tok（in 89.8k / out 131.4k / cacheR 3.0M / cacheW 0）`；
  边界（<1M 仍 k）：`965.4k tok`。

## 节点会话（#/p/<project>/r/<run>/n/<node>）

- 会话按用户注意力收敛（view-session.ts `convergeRows`）：只呈现 `kind==='user'` 的行与**有正文**
  （`text!==''`）的 assistant 行；工具调用行（`kind==='tool'`）与无正文的纯工具 assistant 回合一并折叠。
  头部如实注记：`N 条消息`（收敛后行数），有折叠时追加 `工具调用过程已收敛（M 条不显示）`。
- 收敛逻辑 = `rows.filter(r => !(r.kind==='tool' || (r.kind==='assistant' && r.text==='')))`；
  `textOf` 对 assistant 内容块的 tool-call 块不产占位行（与独立工具行重复，是噪音）。
- **节点自报错误行恒保留**（死因事实不是过程噪音）：`kind==='error'` 不被收敛折叠，头部在有错误时追加红徽标
  `节点错误 N 条`（N = 收敛后 error 行数）。渲染件 `chat.ts` 的 `.msg.err` = 红左边线 + 「节点错误」徽标 +
  `.ecode` 错误码 + `.etext` 原文（pre-wrap 常显）；模型不可达/鉴权失败的原文只在这里与 run 页错误块出现。
- **记录列居中**：节点会话的聊天容器是 `.chat.sessionChat`（`max-width:880px; margin-left/right:auto`），
  宽视口下在 `.contentMain` 内水平居中（验收：`getBoundingClientRect` 比较左右留白差 ≤1px，1280/1720/1024
  三档都量、且 `scrollWidth==clientWidth` 无横向溢出）；图工坊聊天列的 `.chat` 无 `sessionChat` 类、
  `margin` 仍是 `10px 0 0`（右列贴边布局，别把两处混判）。
- 验证：`document.querySelector('.chat').children.length` = 收敛行数；逐行 className 只应是
  `msg user`/`msg assistant`/`msg err`（无 tool）。live SSE 增量帧与归档全量同规则。
- 图工坊聊天列**另行**走「按轮分组」（见下节）——两处纪律不同，别混用判据。

### 会话正文的 markdown 呈现（assistant `.mbody`）

- **支持面**（markdown.ts，纯手写零依赖、整文先 escapeHtml）：块级 = ATX 标题/围栏代码/**GFM 管道表格**
  （要求下一行是同列数分隔行，正文里单个 `|` 不成表）/引用/分隔线/有序·无序列表（含缩进嵌套与项内续行）；
  行内 = 行内代码/粗体。**既定不渲染**：user 气泡与 reasoning 仍纯文本 pre-wrap、子集外语法原样呈现
  （诚实策略，不吞不猜）——别把这些当缺陷报。
- **挑样例：真实 home 里块级构造稀疏，扫全量才挑得出**（逐 run `GET /runs/<id>` 取 `insts[]`，逐 inst
  `GET /insts/<inst>/session`，对 `rows[].kind==='assistant'` 的 `text` 正则统计 `(?m)^ {0,3}#{1,6} `、
  管道行、缩进列表项；命中最多的那条当样例）。**归档（`mode:archived`）与 live（`mode:live`，页面走
  `…/session/stream` SSE）两种都要看**——同一条 markdown 在两态走不同取数路径。真实档里 `##` 是绝对
  主力的标题级、`hr`/引用/围栏代码常为 0（没有样例就先不定性，别把「没渲染」当缺陷）。
- **判据**：`.mbody h1..h6`/`.mbody table`/`.mbody li ul`/`.mbody ol` 计数与原文构造一致；
  **字面语法零残留**（`mbody.textContent` 里不应再出现 `^#{1,6} ` 或 `|---`）；窄视口与宽视口都要
  `documentElement.scrollWidth == clientWidth`（宽表不撑页宽）。
- **已知缺陷一：`##` 标题被全站大写**。`style.ts` 的 `.contentScroll h2` 章节标题规则声明了
  `text-transform:uppercase` + `letter-spacing:0.5px`，而 `.msg .mbody h2` 只覆盖 font/margin/color，
  这两个属性从上层泄漏 → 消息内 h2 的拉丁词全大写（`## 实测过程（Windows 宿主…）` 显示成
  「WINDOWS 宿主」）。h1/h3–h6 干净（规则只写 h2），而真实会话标题几乎全是 `##`，故命中率接近 100%。
  复现判据：`getComputedStyle(document.querySelector('.mbody h2')).textTransform === 'uppercase'`（期望 none）。
  textContent 无损，属观感缺陷。
- **已知缺陷二：宽表静默裁切、无横滚提示**。`.mdTable{overflow-x:auto}` 容器内滚**内容可达**
  （`scrollLeft = scrollWidth - clientWidth` 时末列完整可见、页面宽度不变），但全局
  `* { scrollbar-width: none }` + `*::-webkit-scrollbar { display:none; width:0; height:0 }`（style.ts 顶部）
  让滚动条厚度实测 0 → 超宽表的右侧列被截断半个字却零提示，只能靠触控板/Shift+滚轮猜到。
  判据：`d.scrollWidth > d.clientWidth && d.offsetHeight - d.clientHeight === 0`。属全局策略与新面叠加，报 P3。

## 图工坊新建会话面板（#/studio 空态）

- 布局 = **同列宽三件**（`.studioIntro` 介绍文案 + `.studioCreate` 新建面板 + `.studioList` 会话列表）全部
  `max-width:720px`，左缘与宽度三件一致（验收拿三者的 `getBoundingClientRect().left/.width` 比对 ≤1px）。
- **内容列居中契约**：三件的宿主 `.studioHome`（`.contentScroll` 唯一子元素）= `max-width:720px; margin:0 auto`，
  在 `.contentScroll` 内容盒内水平居中——注意参照系是**中心区**（右缘 = 视口右缘，左缘让位 280px 侧栏），
  别拿整视口宽判对称。量测判据：`(rect.left - centerColRect.left) === (innerWidth - rect.right)`（≤1px；
  1280 视口两侧各 112px、1600 各 300px），与工作台 `.dashCol` 的居中判法同构。
- `.studioCreate` 是**首要验收对象**（曾作「demo 化」整改）：layer-2 面板——`background: var(--dsw-alias-bg-layer-2)` +
  `border:1px solid var(--dsw-alias-border-l2)` + 圆角 16 + 内衬 `16px 18px 14px` + `display:flex; flex-direction:column; gap:12px`；
  textarea 为首要创作面（min-height 108 / max-height 300 / resize vertical / 内衬 12×14 / 圆角 12 / 字 14·行高 22），
  CTA 收进底部动作行 `.studioCreateFoot`（`display:flex; justify-content:flex-end`）。
- 三个构建 CTA（开始构图会话 / 发送 / 定稿入图库）同规格：`.studioCreate button.primary`、
  `.studioChat .composerBar button.primary`、`.studioCanvasHead button.primary`
  = `min-height:38px; padding:7px 18px; border-radius:10px; font-size:14px; font-weight:500`。
- 焦点态（暗/亮两档）：`textarea:focus` → `border-color:var(--dsw-static-deepseek-450)`(暗 rgb(86,134,254))
  + `box-shadow:0 0 0 3px rgba(103,158,254,0.18)`；`button.primary:focus-visible` → `rgba(103,158,254,0.38)`。
  亮色主题覆盖块（`:root[data-theme='light']`）换深档：按钮底 `rgb(37,99,235)`+白字，焦点边 `rgb(37,99,235)`+
  光晕 `rgba(37,99,235,0.15/0.3)`。占位色统一 `.studioCreate textarea::placeholder` 等 →
  `var(--dsw-alias-label-tertiary)`（暗 rgb(173,178,184)·亮 rgb(101,103,107)）。
- 空输入校验：点「开始构图会话」且 textarea 为空 → `.contentScroll .error` 出红条「先写下首条消息」
  （注意 **不是** `.studioErrors`——那是会话视图的错误盒类名）。
- **输入草稿缓存（浏览器，studioDraft）**：新建首条消息存 `localStorage['dsh-orchestra:studioDraft']`；
  会话内下一轮消息（`.studioChat .composerBar textarea`）按会话各存一份 `dsh-orchestra:studioDraft:<sessionId>`
  （逐会话隔离，互不串扰）。随填随存（input 事件），切视图/hash 往返、真刷新都回填；**发出成功后清空**
  （textarea 复位 + 对应键删除，防重复发送），与发起表单 launchDraft 的「创建成功清空」同语义。
  验收手法：evaluate 内设 value + 派发 input 事件后读 localStorage 键；切走（`location.hash='#/graphs'`）
  再切回、以及 `page.reload()` 后断言 textarea 回填；隔离性用两个会话各填一条再互查对方键；发送后清空
  在 FAKE 会话上验（见下节），不污染真实会话。

## 图工坊会话（#/studio/<id>）

- 聊天按「构图会话第 N 轮」分组（view-studio.ts `splitStudioTurns`）：每轮 = 轮标（`.studioTurnNo`）
  + 你的消息气泡（`.studioTaskYou`，从组装任务行末行「用户消息：…」提炼）+ 该轮**有正文**回复为主流；
  组装上下文原文 / 环境注入 / 工具调用折叠进每轮 `details.studioFold`「第 N 轮内部过程」（原文全保留
  可展开审计）。meta 如实注记 `N 轮 · K 条消息`（K = 用户气泡数 + 有正文回复数）+ 有折叠时
  `内部过程已折叠（R 条不显示）`。
- **真多轮判定**：上下文跨轮真实承接——第 2+ 轮的组装任务行含 `当前图（.dsh-outputs/graph.yml…）` +
  `上轮静态验证：…`；后轮能逐条召回前轮即真多轮，不是假多轮。
- 验证：① `.studioTurnNo` 数 = 轮数；`.studioTaskYou` 各轮用户消息提炼正确；`.studioFold summary`
  每轮一条；meta 计数正确。② 泄漏检查——`.chat` 主流 `.msg.tool` 应为 0（工具行全在折叠内）。
  ③ 折叠真收起用 details 自身高度或 `.open`（见「操作纪律」）。
- FAKE 干净行形态：`fake=true` 会话（服务端 API 直发 `POST /api/studio/sessions` body
  `{message, fake:true, plan:['ok',…]}`，缺省产品面不展示 fake、仅测试/自动化缝）每轮只
  user+assistant 两行，折叠内恰 1 条（组装上下文原文）。
- **「构图决策记录」折叠（画布下方 `details.fold`，仅 `artifact.decision` 存在且图验证通过时渲染）**
  是 routing-decision 制品的读面，已按 schema 人话渲染（view-studio.ts `renderDecision`）：
  「决策形态：」行（single-node/single→单节点图、builtin-graph→内置图、composed-graph→现场构图，
  未知值原样显示）+ 图 id +「三维权衡（token 成本 × 失败面 × 归因难度）」逐条（中文键定稿，
  旧档英文别名 tokenCost/failureSurface/attribution 兼容，**键名原样作标题**——英文键标题是既定
  兼容形态，别当缺陷）+「否决项」逐条（form 加粗 + why）。
  - 验收法：展开折叠读内容即可；数据直查 `GET /api/studio/sessions/<id>` 的 `artifact.decision`
    （注意 rows[].text 里大量 "routing-decision.json" 字样，grep `"decision"` 会误命中，认 `artifact.decision`）。
  - 回落契约：形状不符（非对象 / 缺 `form` / 无实质权衡内容）回落 `pre.studioErrors` 的 JSON 原文，
    审计锚点不丢——这是设计行为，别报成「没渲染人话」的缺陷。

## 节点契约卡（三图面共用：图库 / 图工坊画布 / run 注意力卡）

- 入口：点 SVG 节点（`g.gnode[data-node]`）→ 选中态 `gsel` + 契约卡出现；再点同节点取消；run 页 Esc
  取消。图库未选节点时有占位提示 `.gNodeHint`（「点图上的节点，看它能做什么、产出什么。」）；换图重置选中。
  点击是**委托在容器上**的（图库 = `.gLibPreview .gsvg-wrap` 的 click 监听，`closest('g.gnode')`），
  evaluate 里在 gnode 上派发 `MouseEvent('click',{bubbles:true})` 即可触发（派发前**现查现取**该次点击的
  gnode——选中/取消会整树重渲染 SVG，上一次 evaluate 里缓存的元素已 detach，往它派发事件冒泡不到活容器，
  静默无效果，会呈现「隔次选中成功/失败」的假规律，别误判成节点点不开）；注意是**切换**语义——
  一次 evaluate 里连派两次会看到 `gsel` 却只有 `.gNodeHint`（第二次把自己关掉了），别误判成「卡没渲染」；
  卡由 `GET /api/presets` 异步补绘（`loadSpecs()` 到位后重绘面板），读面板文本前留一拍。
- 卡内结构：**人话行打头**（preset.yml join，如「架构师：读规格产出冻结接口与工作包分解 arch.yml…」）→
  preset 引用 + 注册表命中版本（如 `coder@2.x · 注册表 coder@2.1.0`）→ 吃进/产出（逐产出类型信道人话：
  `patch = 实例分支上的提交（git 信道…）` / `test-report = 文件 .dsh-outputs/test-report.json（file 信道）`）→
  证据伴随（`patch ← test-report`）→ 预算（时限/尝试/token）→ 图声明 fanout·retry →
  「完成标准 / 指令原文」details 深折叠（内衬块 ≤240px 滚动，摘要行是中性标签、不是指令首行）。
  preset 未命中/版本不符/清单不可得各有诚实标注徽标（不阻断图内声明展示）。
- 数据源：`GET /api/presets`，会话级缓存一次拉取。
- 边/路由/门禁关系**不**进卡（图示已表达——既定取舍，别当缺陷报）。
- 型号**不**进契约卡：卡内只展示 preset 能力/产出（`GET /api/presets`），人话行可能带「vision 模型档」
  之类是 preset 作者文本、非实际型号标注；节点**实际工作模型**在 run 图节点框 `.gmodel` 行（见 run 详情节），
  别在契约卡里找型号（既定版「契约卡不动」，找错地方会误判模型没展示）。

## 图库（#/graphs）：读面 + 自制图归档 + 长列表布局

图库列表 = `GET /api/graphs` → `graphs[]{id,nodes,source}`；`source==='registered'` = **自制图**
（`<home>/graphs/<id>.yml`），`builtin` = 产品自带（仓库 `graphs/`）。归档是**呈现层视图偏好**
（graphArchive.ts，同项目归档语义），不是删除机制。

- **本页是纯读面，没有发起入口**：预览 `previewBox` 只放 meta + 图（`.gsvg-wrap`）+ 节点面板，
  任何图（含归档图）预览里的 `button` 数都是 0——「用此图发起 run」按钮已删，别在预览里找它，
  也别把「预览没按钮」当缺陷。页首说明如实指路：「要用某张图发起 run，在「＋ 发起 run」表单的图下拉里选它」。
  发起路径改走**发起表单图下拉**：`.launchChips select`（工作台内嵌）/ `.launchMask select`（弹层）第 2 个，
  顺序固定「项目 / 图 / 起点分支」；验可达性 = 选图后工作台内嵌表单展开「节点配置（选图后可配模型档 /
  token 上限）」面板（`.launchChips` 内那张图 + 可编辑行）且草稿 `dsh-orchestra:launchDraft.graph` 落成该 id。
  工作台提示仍写「或到图库挑一张现成的。」（view-dashboard.ts）——图库已无动作，到那里只能看，两处口径不齐。
- **长列表布局契约（图越攒越多时的验收对象）**：`.gLibList` 是**滚动区、不是页面长度来源**——
  `position:sticky; top:0; align-self:flex-start; max-height:calc(100vh - 132px); overflow-y:auto;
  scrollbar-gutter:stable`；`.gLibList .wbArchToggle` 也 `position:sticky; top:0; flex:none`
  （缺 `flex:none` 会被 flex 压到 22px，正常 30px；列表滚到中段时它粘在列表顶不掉队）。
  量测判据：① `document.documentElement.scrollHeight == innerHeight`（页高不随图数增长；100 张图时仍是视口高，
  而改动前列表会把页面顶长）② `list.scrollHeight > list.clientHeight`，`list.scrollTop` 可到
  `scrollHeight - clientHeight`，且外层 `.contentScroll` 的 `scrollTop` 保持 0（滚的是列表，不是页面）
  ③ 两列 `getBoundingClientRect().top` 差 ≤1px（列表与预览**顶部对齐**）④ `.gLibRow` 高恒 42px；
  图少时列表高度自适应内容（4 张图 = 180px，不高过预览列）。
  已知小疵（P3，如实记不为通过/阻断）：列表底边 = contentTop + (100vh−132px)，而 contentTop 随页首说明折行变化
  （1600 宽实测 137px、≤1280 宽 159px）→ 列表底边超出视口 5～27px；把列表滚到底后最后一行仍有 ~27px 在屏幕外
  （1024×768 实测 last row bottom 795 > 768），须再滚外层 `.contentScroll`（其 `scrollHeight - clientHeight`
  ≈ 超出量 + 48px padding）才看全。验「列表底行完整可达」要同时量 `innerHeight` 与最后一行的 `rect.bottom`。
- **归档入口**：仅注册图行有 `.gLibRow button.wbProjAct`「归档」（title/aria-label 含「从图列表与发起表单隐藏，
  数据保留」）；内置行**无任何动作按钮**——内置图不提供归档是既定规格，别报成缺陷。点按钮 `stopPropagation`，
  不触发行选中。
- **偏好面**：localStorage `dsh-orchestra:archivedGraphs`（JSON id 数组）+ window 事件
  `dsh-orchestra:archived-graphs-changed`。数据保留可证：归档后 `<home>/graphs/<id>.yml` 仍在、
  `curl /api/graphs/<id>` 仍 200 返回图、`/api/graphs` 仍列出该 id（过滤只发生在浏览器侧）。
- **图库行为**：常态列表过滤已归档图；有归档时列表顶 `.wbArchToggle`「已归档（N）」（`aria-expanded`）
  → 换列归档行，行上 `.wbProjAct`「恢复」；归档集合里的行**一律**渲染「恢复」（含内置图被手工写入偏好的
  防御态）；全部恢复后 toggle 自动消失回图列表；全归档空态 = 列表文案「（无可见图——已全部归档，上方
  「已归档」可恢复）」+ 预览清空。归档图预览另出一条 `.muted` 提示「已归档——已从发起表单的图下拉隐藏，
  在「已归档」视图恢复后可再选用」（归档视图内切换行文案为「‹ 返回图列表」，属既定措辞，别当缺陷）。
- **深链** `#/graphs/<id>` 落在已归档图 = 首屏直接进归档视图（行选中 + 预览照常渲染，数据保留）。
- **发起表单消费**：已归档图从图下拉隐身、原选中被归档回落空值「（agent 现场构图——缺省）」。
  归档/恢复变化经 window 事件同页即时重拉——**跨标签页不会同步**（未订阅 `storage` 事件，与项目归档同现状，
  勿误判）。
- **验收手法**：归档点击用
  `[...document.querySelectorAll('.gLibRow')].find(r => r.textContent.includes('<id>')).querySelector('button.wbProjAct').click()`
  （列表随 `load()` 重绘，别缓存 ref；点击后 `load()` 是异步的，读计数前留一拍）。主流程判据四连：
  ①行从常态列表消失 ②`.wbArchToggle` 出现且计数对 ③localStorage 写入 id ④发起表单图下拉该选项消失；
  反向恢复后四项各自还原。持久化判据用 `page.reload()`（见「操作纪律」：同 URL `goto` 不重载）。
  全归档边界 = localStorage 写全量 id 后刷新。**长列表演收**要造图（见「造大量数据验收」的临时 home 手法），
  4 张图看不出布局差异。
- **收尾**：把 localStorage `dsh-orchestra:archivedGraphs` 清掉（`[]` 或 `removeItem` 均可），否则误归档的图
  留在环境里。

## 侧栏会话列表（项目/进行中）

- 数据源 = 每 5s 轮询 `/api/projects` 全量重绘（sidebar.ts `wbSessionRow`）。
- 闪烁根因（已修，验收对照点）：CSS 入场动画 `.wbSessionRow { animation: row-in 150ms … }`
  （`@keyframes row-in { from { opacity: 0 } }`）会被整树 `replaceChildren` 重放；修复 = 行按 key
  跨轮询复用同个 DOM 节点（`rowCache`），已上屏过的行加 `.wbSessionRow.seen { animation: none }`
  抑制重放，仅真正新行入场一次。
- 验证（150ms 瞬时态，用「操作纪律」的运行时量测法）：① 连续 ~7s（覆盖 ≥1 个轮询周期）rAF 采样所有
  `.wbSessionRow` 的 opacity 最小值恒为 1、`getAnimations()` 无 row-in 在跑；② 标记某行再等 6s，
  sameNodeReused = true 且 classList 含 `seen`、`animationName` 为 `none`；③ 网络面每 5s 一次
  `GET /api/projects => 200`。

### 侧栏项目行操作（新建任务 / 归档）

侧栏「项目」组每行常驻两个小字按钮 `.wbProjAct`（点击 `stopPropagation`，不触发行折叠切换）：

- `新建任务` = `openLaunch(p.slug)` 打开发起弹层并预选该项目。验收：`.launchMask select` 的 value == 该项目、
  任务文本框获焦；用 `button[aria-label^="在 <slug> 发起新 run"]` 选择器点（ref 随 5s 轮询过期，勿用旧 snapshot ref）。
- `归档` = `setProjectArchived(slug, true)`：项目从侧栏项目组、**进行中组**、工作台 run 分组、发起表单项目下拉
  **一致隐身**（数据保留，run 详情深链不受影响）；组顶出按钮 `.wbArchToggle`「已归档（N）」。
  `已归档（N）` 视图换列归档项目，行上 `恢复`（`setProjectArchived(slug,false)`）回列，全部恢复后自动回项目列表。
- 归档偏好 = localStorage `dsh-orchestra:archivedProjects`（JSON slug 数组），**跨页刷新保持**；各消费面
  （侧栏/工作台/发起表单）订阅 `dsh-orchestra:archived-changed` window 事件即时重绘。
  验收完把 localStorage 该键清回 `[]`，否则误归档的项目会留在环境里。
- 全归档边界：侧栏项目组「（无可见项目——已全部归档，上方「已归档」可恢复）」+ `已归档（14）`；工作台正文
  「（项目已全部归档——左侧「项目 · 已归档（N）」可恢复…）」；发起表单项目下拉空。用 localStorage 全量写 slug 再刷新即可触发。
- 侧栏宽 260→280px 为常驻行操作让位（`.frame` 的 `grid-template-columns: 280px 1fr`）；`.pname` 超长项目名
  ellipsis + `title` 兜底。

### 侧栏任务行操作（归档 / 显示更多）

任务行结构 = `.wbRunRowWrap`（`a.wbSessionRow` 链接 + 贴行右 `button.wbRunAct`）；按钮挂在 `<a>` 外层
（`<a>` 内嵌交互元素非法），点击 `stopPropagation` 不触发行导航，行仍按 key 跨 5s 轮询复用。

- **归档**：`归档` = `setRunArchived(slug, run, true)`（runArchive.ts）——该 run 从侧栏项目组、跨项目
  「进行中」组、工作台各分组**一致隐身**；事件日志与 run 详情深链 `#/p/<slug>/r/<run>` 原样可达（真数据验过）。
  归档偏好 = localStorage `dsh-orchestra:archivedRuns`（JSON 数组，元素 `"<slug>|<run>"`，`|` 分隔因 run id
  仅项目内唯一），跨页刷新保持；各消费面订阅 `dsh-orchestra:archivedRuns-changed` 即时重绘。
  项目内出 `button.wbArchToggle`「已归档任务（N）」：点开在可见行下方**追加**归档行（行上 `恢复`），
  按钮文案变「‹ 返回任务列表」，全部恢复后自动收起（与项目级归档同款 `.wbArchToggle` 类名——**同一选择器
  两处用**：组级切换在「项目」组头 section 内，任务级切换在某个项目 section 内，取值前先按所在 section 限定）。
  折叠态与归档态下恢复入口均可达：项目折叠后「已归档任务」toggle 照常渲染（不随折叠消失）；**项目已归档**
  时进侧栏「已归档（N）」视图、展开该项目行，run 行的「归档」与项目内「已归档任务」toggle 照常工作
  （归档 run → 展开 → 恢复，交叉场景闭环已实测）。工作台在有归档任务时页尾出 `.dashHint`
  「另有 N 个已归档任务——在左侧对应项目行的「已归档任务」可恢复」（注意 `.dashHint` 同时用于发起表单下
  的提示行，断言按文本匹配不要只取首个）。
- **渐进披露**：每个项目先列 `RUN_PAGE_SIZE`=8 条，`button.wbMoreRuns`「显示更多（还有 N 个）」每点一次
  +8 条（纯视图状态 `revealedBatches`，跨 5s 轮询保持、整页刷新复位）；放完按钮消失。工作台「最近」同语义，
  每批 12 条 + `button.dashMore`「显示更多（还有 N 个）」。
- **搜索态**：命中规则 = run id / 任务文本 / 图 id；归档 run 与可见 run 同规则，命中全在归档列时项目仍呈现
  （只显示「已归档任务（N）」一行，需展开才见命中）——设计取舍，别当缺陷。
- **全归档空态**（验收法：读 `/api/projects` 拼全部 `slug|run` 写进 localStorage 后整页刷新）：
  工作台正文「（暂无可见任务——已归档任务在左侧对应项目行的「已归档任务」可恢复）」——与「暂无 run」是
  两条不同文案（区分真无 run 与全被归档）；侧栏各项目 0 行 + 「已归档任务（N）」，进行中组消失。
  **验完把该键清回 `[]`**，否则任务会一直隐身。
- **验收选择器与量测**（ref 随 5s 轮询过期，一律 evaluate 内 DOM 查询）：
  - 项目行操作按钮要按语义定位：`.wbProjAct` 的**第一个是「新建任务」**，取「归档/恢复」用
    `button.wbProjAct[aria-label^="归档"]` 之类前缀匹配——误点「新建任务」会打开发起弹层，
    `.launchMask` 遮罩拦截其后一切真实点击（locator click 报 "intercepts pointer events" 反复重试），
    Esc 关闭即可，别误判成页面卡死。
  - **rowCache 节点复用会让 evaluate 内 click 静默无效**：侧栏行/按钮按 key 复用 DOM 节点，重绘后
    `querySelector` 拿到的引用可能已 detach，对它 `.click()` 不报错也不生效（看似点了、状态没变）。
    可靠做法 = Playwright locator（`.filter({has: …})` + 每次自动重查）点击，或点击后核对 localStorage/
    DOM 状态，无效就重查再点。
  - 项目 section 定位：`.wbList > .wbSection` 按 `.wbProjectRow .pname` 文本匹配。**别用
    `document.querySelectorAll('.wbSection')`**——`.wbSectionGrow`（wbList 的父容器）也是同类名，其
    `querySelectorAll('.wbRunRowWrap')` 会递归把全项目行都数进来（曾把 orchestra 8 条误读成 53 条）。
  - 计数断言样例（orchestra 35 run）：8 →（点）16 → 24 → 32 → 35 且按钮消失；bkit 9 run：8 +
    「还有 1 个」→ 点一次 9 且按钮消失。工作台 78 条最近：12 → 24 → … → 78 按钮消失。
  - 布局量测：行高 32；`.title` 右缘 < `.time` 左缘、`.time` 右缘 < `.wbRunAct` 左缘（归档钮不遮时间戳）、
    按钮右缘 ≤ wrap 右缘；1440/1024 视口 `documentElement.scrollWidth == clientWidth`（无横向溢出）。
  - 键盘：`.wbRunAct` / `.wbMoreRuns` 均可 focus + Enter 触发。**但 5s 轮询 draw() 首行
    `list.replaceChildren()` 会摘下重挂整树，聚焦后停顿 >1 个周期即掉到 BODY（`.wbMoreRuns` 节点本身每轮
    重建，dataset 探针都不留）**——验键盘可达性必须「focus 后立即 Enter/点击」，不能按「焦点保持」判。
  - 工作台分组不是侧栏那套类名：容器 `.dashCol .dashSection`、标题 `h2`、行 `.dashRow`、展开按钮 `.dashMore`；
    别拿 `.wbSection`/`.wbGroupLabel` 去查工作台（查不到会误判成没渲染）。

### 添加项目（目录浏览器 / spawn CLI init 自动注册）

入口 = 侧栏「项目」组头行右端常驻 `.wbAddProj` 按钮（文本「＋」，`aria-label="添加项目"`）——**有项目/空列表
都存在**；点开 `openAddProject`（addProject.ts）的目录浏览弹层。无项目空态文案指该入口。**验收用
`button.wbAddProj` 选择器点**（随 5s `/api/projects` 轮询重绘，ref 过期）。

弹层结构（`.apMask` 遮罩 + `.apCard` dialog `aria-label="添加项目"`；对齐 dsh web 添加工作区 = WorkspacePicker +
DirectoryBrowser）：`h2`「添加项目」+ `.apSub` 说明 → `.apDrives` 位置行（主目录 + 可达盘符 chip）→
`.apCrumb` 路径面包屑 → `.apPanes`（左 `.apPane` = 当前层行，右 `.apPane` = 选中行子目录预览，无选中时右列
不渲染）→ `.apStatus`（错误任务条/在途提示）→ `.apFoot`（`.apOpt` 隐藏切换 | `.apCancel` | `button.primary`「添加」）。

- 数据面：`GET /api/fs/list[?path=绝对路径]` → `{home, drives[{name,path}], path, entries[{name,path,hidden,repo}], truncated}`；
  `path` 缺省 = 用户主目录（`homedir()`）；相对路径 400、目录不存在 500（如 `?path=E:\` 在不存在的盘上 → 500，
  UI 不会产出该请求）、超大目录（>2000 子目录）诚实截断
  `truncated:true`（界面标注「（目录过大，仅显示开头部分）」）；点开头目录 `hidden:true`（缺省隐藏）。
- **跨盘可达（Windows 多盘符）**：`drives` = 服务端 A:–Z: **能力探测**结果（`isAbsolute('C:\\')` 在 POSIX 为假
  → 空表，故无静态平台分支），每次请求重算（U 盘/网络盘随插随见）。界面侧：
  - `.apDrives` 行 = `button.apDrive` chips：`主目录` + 每个盘符（`title` = 卷根路径）；当前所在卷的盘符带 `.cur`
    （`aria-current="true"`）。`drives` 为空（POSIX）时整行加 `.apDrivesEmpty` 隐藏、`.apSub` 里的
    `.apDrivesHint` 留空——POSIX 行为与从前逐字一致，别当回归。
  - 点 chip = `load(该卷根)`：浏览起点不再限于用户主目录所在卷（原缺陷：只能从 home 下行，C:/D: 等其它盘进不去）。
    实测「主目录 → D: → D:\<某仓库> → 点 主目录 chip 回 home」四步闭合，chip 是回 home 的唯一近路。
  - 面包屑随之出卷根形态：home 内仍是「主目录 › 逐级」；**home 外**（另一盘符）是「`此电脑`（不可点定位标签
    `button.apCrumbTag`，`disabled`）› 盘符根 › 逐级」；UNC 等不可解析形态整段显示（`volumeRootOf` 返回 null）。
    `within()` 按分隔符边界判定，`C:\a` 不再误配 `C:\ab`。
  - 不用 `showDirectoryPicker` 是既定取舍（File System Access 的 DirectoryHandle 不给绝对路径，而注册项目必须
    spawn `init <绝对路径>`）——别按「没用浏览器原生选择框」报缺陷。
- 交互：点左列行 = 选中并在右列预览其子目录；点右列行 = 下钻（该行成新左列并选中）；双击左列行 =
  直接 `load(entry.path)` 进入；点面包屑 / 盘符 chip = 回跳；`.apOpt` 切换「显示隐藏文件夹」（`aria-pressed`，勾选后文案
  变「✓ 显示隐藏文件夹」）。repo 标 = 目录含 `.git`（`existsSync(join(p,'.git'))`，**git worktree 的 `.git`
  是文件也命中**）→ `span.apRepo`「git」。
- 确认 = `selected.path ?? level.path`。在途 `busy`：按钮变「添加中…」、`取消`/遮罩/行全禁用（防止「看似取消
  实则继续」），成功路径才关窗。`POST /api/projects {path}` → `202 {pid}` → 每 400ms 轮询 `/api/spawns/<pid>`：
  退出 0 = 关窗 + `onAdded` 回调刷新侧栏项目组；非零 = `.apStatus .error` 红条回传 **CLI 输出首个非空行**
  （如 `error: source is not a git repository: <path>`），弹层保持开启、按钮复位；90s 超时诚实提示「CLI 仍在
  后台继续」。动作面走 `spawnCli(['init', path, '--home', home])`（detached），项目名 = 目录名。
- **已注册识别（dup 判定，addProject.ts `dupStateOf`/`dupTargetOf`）**：选中目录的**末段目录名 == 已注册 slug** 即判为
  「已添加」（`slugOfDir` 取末段，与 CLI init 本地源同名规则一致）。判据面 = `GET /api/projects` 全量 `registered` 集
  （**含已归档**——归档只是 web localStorage `dsh-orchestra:archivedProjects` 呈现偏好，项目数据仍注册，所以已归档项目
  也能被识别为 dup）。打开弹层即拉 `registered`，就绪后重绘，选中即出判据。
  - 未归档已添加：`.apStatus .apNote`（**绿边说明条**，非 `.error` 红条）「\<slug\> 已在项目列表——无需重复添加。」；
    `button.primary` **置灰**且文案「已添加」（`addBtn.disabled=true`，防御性 `confirmAdd` 直接返回）。
  - 已归档已添加：`.apNote`「\<slug\> 之前已添加、目前处于已归档——点「恢复」直接放回项目列表，无需重新初始化。」；
    `button.primary` **未禁用**且文案「**恢复**」；点击 = `setProjectArchived(slug,false)`（只去归档偏好，不重跑 init），
    关窗 + `onAdded` 回列表。
  - 未注册目录不受影响：无 `.apNote`、`button.primary` 仍「添加」可用（回归对照点）。
  - 验收选择器：目录行 `button.apRow:has-text("\<name\>")`（同层名可能重名，如 mem0 目录与子项，先用 `browser_find` 定位 dialog 内的行）；
    foot 主按钮 `.apFoot button.primary`（**不是**嵌套的 `button.apFoot button.primary`）。
- **验收法**：造一个干净 git 仓库（`git init`+commit）与一个非 git 目录，从主目录浏览到仓库目录 → 选它 →
  点「添加」→ 等轮询 → 项目 slug 出现在侧栏项目组；`curl /api/projects` 验证新 slug；非 git 目录点添加 →
  观察错误条 + 弹层仍在。选中非 git 目录时右列显示「（空文件夹）」。
  验跨盘要点：`curl /api/fs/list` 的 `drives` 与本机实际盘符一致（`Get-PSDrive -PSProvider FileSystem` 对照）；
  点另一个盘符 chip 后左列 `button.apRow` 的 `title` 换成该盘根下的绝对路径、面包屑首个可点项变成盘符根；
  从**非 home 盘**选仓库登记成功才算走通（只验「能切过去列目录」不够——登记走 `init <绝对路径>`，
  路径拼错会在这一步才暴露）。
- **已知小疵（P3，不阻断）**：位置行「当前所在」高亮语义重叠——浏览路径在 home 内且 home 在某盘上时，
  `主目录` 与 `C:` 两个 chip **同时**带 `.cur`（computed color/border 完全相同），用户看到两个并列的「当前位置」；
  切到另一盘时只有一个高亮。非阻断，仅视觉歧义。
- 坑：`.apCrumb` **同名**用于面包屑条容器 div 与每个面包屑 button——`document.querySelectorAll('.apCrumb')`
  会把容器也算进去（曾误读成「双份面包屑」），精确数面包屑要 `filter(b => b.tagName==='BUTTON')` 或只在
  容器内查。
- 收尾：添加成功会**真实注册项目**（`~/.dsh-orchestra/projects/<slug>`，bare 镜像）。验完删除测试源目录 +
  删注册目录（`rm -rf ~/.dsh-orchestra/projects/<slug>`；Windows：`Remove-Item -Recurse -Force
  "$env:USERPROFILE\.dsh-orchestra\projects\<slug>"`），再用 `curl /api/projects` 确认该 slug 已消失，
  避免把测试项目留在运行时。

---

维护纪律：本文件按**读者的任务**组织，不是轮次日志——新知识归纳进对应章节（合并去重），
不追加「本轮实测」式段落；run id、当轮数据、阶段性状态不落盘（出处看 git 历史）。
