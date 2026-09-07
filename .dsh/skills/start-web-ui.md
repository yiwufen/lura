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

   ⚠️ 端口占用坑（本轮实测）：同 worktree 先前轮次可能残留 `node dist/cli.js web --port <P>`
   仍占着 8787/8788（`ss -ltnp | grep :8788` 有 LISTEN 即占用）。重新起服务会 EADDRINUSE 秒死；
   别去 kill 其他会话的 server——换个空闲端口即可（如 --port 8789），仅本机回环，`curl` 探 200。
   同 worktree 残留旧进程加载的是改动前的 dist，验收前务必用**新起**的这个服务进程，别复用旧端口进程。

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
节点会话档：`GET /api/projects/<slug>/runs/<runId>/insts/<inst>/session` → `{available,mode:'live'|'archived',header,rows[]}`（inst 即 URL `/n/<node>` 里的 node 名）。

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

## 发起表单契约钩子（fake 下架 + run 级预算默认 0.8M，本轮实测）
- run 级 token 预算字段藏在发起表单收起态的 `高级` `<details>` 里：点开 `高级` 后才能看到
  `run 级 token 预算（默认 0.8M）` 标签与 `800000` 的 number 输入（`.dsh/skills` 视觉验收要点开看，别只截首屏）。
  预算默认在共享的 `buildLaunchForm` 里设置（`budget.value = '800000'`），工作台内嵌紧凑形态与「＋ 发起 run」弹层
  （`#/p/<project>/r/<run>` 页左上角 `＋ 发起 run`）走同一函数，两处都应预填 800000。
- fake/演示模式已下架：发起表单（工作台内嵌 + 弹层）与图工坊 `#/studio` 新建会话表单都不再有「演示模式」复选框；
  run 详情（`#/p/<project>/r/<run>`）头部也不再有「演示模式（FAKE）/真模型」徽标，只显示状态徽标（delivered/running/失败）。
  侧栏/工作台里残存的「此时…有 fake 模式…」「FAKE 轮」等字样是**历史 run 标题**（数据行），不是 UI 控件，别误判为泄漏。
- 服务工作正常时 console 无 error、`/api/*` 全部 200；截图给 .dsh-outputs/screenshot.png。
- bundle 字符串检查坑：dist/web/main.js 经 esbuild minify，中文会被转成 unicode 转义（如 `\u9884\u7B97`=预算），
  grep 中文要用转义形式；而 ASCII 锚点 `0.8M`、`800000` 可直搜。浏览器 snapshot 才是权威视觉判据。

## 节点会话收敛验收钩子（本轮实测）
- `#/p/<project>/r/<run>/n/<node>` 节点会话视图按用户注意力收敛（`view-session.ts` `convergeRows`）：只呈现正文对话——
  `kind==='user'` 的行与**有正文**（`text!==''`）的 `assistant` 行；**工具调用行（`kind==='tool'`）与无正文的纯工具 assistant 回合一并折叠**。
  头部如实注记：`N 条消息`（N=收敛后行数），有折叠时追加 `工具调用过程已收敛（M 条不显示）`（M=原行数-N）。
- 收敛逻辑 = `rows.filter(r => !(r.kind==='tool' || (r.kind==='assistant' && r.text==='')))`；`textOf` 对 assistant 内容块的
  `tool-call` 块不再产 `[block:tool-call]` 占位（它与 tool/call 折叠出的独立工具行重复，是噪音）；未知块占位语义不变（fancy-block 用例留证）。
- 实测样例（归档）：run `rmtpitlwlbo47` / inst `dev-1`，原 121 条（user 4 / assistant 47 / tool 70）→ 收敛后 19 条（user 4 + assistant 15）、折叠 102；
  头部显示 `已归档 · 会话 <uuid> · 开始于 … · 19 条消息` + `工具调用过程已收敛（102 条不显示）`；`.chat` 内无任何 `msg tool` 行、无 bash/read/edit 等工具调用文本。
- 验证手法：`document.querySelector('.chat').children.length` 应 = 收敛行数；逐行 `className` 前缀只应是 `msg user`/`msg assistant`（无 tool）。
  live/archived 共用 `drawRows`→`convergeRows`（live SSE 增量帧同规则）；图工坊聊天列（`#/studio/<id>`）**另行**走「按轮分组」（见下节），工具行折叠进每轮「内部过程」，**不**保留在主行流。

## 构图会话按轮分组验收钩子（M22 构图聊天真多轮，本轮实测）
- `#/studio/<id>` 构图会话聊天按「构图会话第 N 轮」组装行分组（`view-studio.ts` `splitStudioTurns`/`studioTurnNodes`/`buildStudioChat`）：
  每轮 = 轮标（`第 N 轮`）+ 你的消息气泡（`.studioTaskYou`，从组装任务行末行 `用户消息：…` 提炼）+ 该轮回复（**有正文**的 assistant 行）为主流；
  组装上下文原文 / 环境注入 / 工具调用折叠进每轮 `details.studioFold` 的「第 N 轮内部过程（M 条：组装上下文 / 工具调用等）」（原文全保留可展开审计）。meta 如实注记
  `N 轮 · K 条消息`（K = 用户气泡数 + 有正文回复数；轮标/折叠不计）+ 有折叠时追加 `内部过程已折叠（R 条不显示）`（R = 折叠行数 + 无正文思考/用量行数，后者按 view-session 收敛纪律不呈现、只计入 R）。
- **真多轮判定（不是假多轮）**：上下文跨轮真实承接——第 2+ 轮的组装任务行含 `当前图（.dsh-outputs/graph.yml…）` + `上轮静态验证：…`；真实会话第 4 轮能逐条召回前 3 轮。
- 实测样例（归档）：真实 4 轮会话 `stmtoctel221mk`，原 252 行（user 8 / assistant 102 / tool 142）→ 按轮分组后 4 轮 · 24 条可见（4 用户气泡 + 20 有正文回复）、折叠 228（142 tool + 4 环境注入 + 82 无正文思考）；meta 显示
  `空闲 · 4 轮 · 24 条消息 · 内部过程已折叠（228 条不显示） · 只读`；`.chat` 主流 0 条 `msg tool`、0 条无正文 assistant。第 4 轮回复「记忆梳理：已把过去几轮固化进 …第 1 轮 … 第 2 轮 … 第 3 轮 …」即真多轮记忆实证。
- 验证手法：① DOM 计数——`document.querySelectorAll('.studioTurnNo').length` = 轮数；`.studioTaskYou` 各轮用户消息提炼正确；`.studioFold summary` 每轮一条；meta 的 `N 轮 · K 条消息`；② 泄漏检查——`[...document.querySelectorAll('.msg.tool')].filter(n=>!n.closest('.studioFold')).length` 应 = 0（工具行全部在折叠内）；
  ③ 折叠真收起判据——**用 `details.getBoundingClientRect().height ≈ summary 高度`（实战 foldHeight=26 vs 子元素高和 1871，即内容未被绘制）或 `details.open`，勿用子元素 getBoundingClientRect**：closed `<details>` 的子元素仍保留布局盒（rect 非零）会误判为「可见」，必须看 details 元素自身高度；④ FAKE 干净行形态——`fake=true` 会话（服务端 API 直发 `POST /api/studio/sessions` body `{message, fake:true, plan:['ok','ok',…]}`，缺省产品面不展示 fake、仅测试/自动化缝）每轮只 user+assistant 两行，折叠内恰 1 条（组装上下文原文）。

## 交付出口验收钩子（M23/ADR-014，本轮 API 级实测过、浏览器级待执行）
- run 详情（delivered）**内容头动作区**（与放行/放弃/resume 同位置）：**本地源项目 = 纯按钮零输入**——
  `button`「同步到本地」点击即同步回源仓库（目标 = `GET /api/projects/<slug>/source` 的 `intoDefault`，实测 orchestra
  自动取 `/home/wsl_ywf/dsh-orchestra`）；**无常驻输入框**（`input.syncInto` 仅在远程源点击按钮后展开一次，占位
  「本地工作副本路径（填一次，按项目记住）」，确认即同步并写 `localStorage['dsh-orchestra:fetchInto:<slug>']`，下次纯按钮）。
  远程源按钮文案「同步到本地…」（带省略号 = 需要一次输入）。
- 同步三路：① code 0 → 头部 note「已快进——mainline 落入本地工作副本」；② code 1（不可快进=真分叉或脏工作区）→
  note + 正文 `pre.syncGuide`（metaBox 之后）呈现 CLI 手工指引原文（合并策略不代决）；③ 其他 code → note「同步失败（退出码 N）」+ 输出原文。
  **注意「Already up to date」是 code 0**（FETCH_HEAD 为祖先），构造非快进必须 mainline 与 into 各有新提交（§8.46-3 坑）。
- 交付报告：终态 run 正文有 `details.fold`（summary 含「交付报告」），展开惰性拉取 `pre` 全文（与 CLI `report` 同一数据路径）；运行中 run 不出现。
- 制品点击三态：首次点击展开（文本走 `pre`，图片走 `img.artImg` 直连制品端点）；**再点已打开项 = 收起**；拉取失败后再点 = 重试（旧版挂在「读取 …」占位符的缺陷已修）。图片制品（png/jpg/jpeg/gif/webp/svg）server 按 `Content-Type: image/*` 返回，截图应显示为图片不是乱码文本。
- 发起表单「起点分支」：`.launchCard` 内 label「起点分支（缺省 = 源仓库默认分支）」的 `select`，选项随所选项目加载（`GET /api/projects/<slug>/branches`，端点先做源镜像同步）；缺省空 value = 跟随源仓库 HEAD。POST body 带 `base` → CLI `--base`。
- **旧 bundle 缓存坑（§8.46-6 实锤）**：静态响应已带 `Cache-Control: no-cache`，但 (a) no-cache 头在 server 进程内存——**改 server 代码后旧 web 进程必须重启**才发新头/新端点；(b) 浏览器里已缓存的旧 index.html/main.js 要**最后一次硬刷新（Ctrl+Shift+R）**才换掉，此后每次重建 dist 即时生效。验收前确认：`curl -sI <host>/main.js | grep -i cache` 有 `no-cache`，且页面里能找到 `input.syncInto`（找不到 = 还在跑旧 JS）。
- API 直查（不起浏览器也能验收）：`curl /api/projects/<slug>/source`（local 源返回 `intoDefault`）、`/api/projects/<slug>/branches`（含源仓库当前分支）、`.../runs/<id>/report`（`{"report":"交付报告 · run …"}`）、`.../runs/<id>/artifacts/<inst>/screenshot.png -o /dev/null -w '%{content_type}'`（应 `image/png`）、POST `.../runs/<id>/fetch` body `{"into":"<路径>"}` → 202 `{pid}`，轮询 `/api/spawns/<pid>` 看 exited/code/output。

## token 用量展示数量级升档验收钩子（本轮实测）
- 共享契约：`fmtTokens`（src/scheduler/nodeevents.ts）产 `N tok（in X / out Y / cacheR Z / cacheW W）`，数量级 k/M 升档——
  档位阈值 = 999,950（`≥999950` 升 M；`≥1000` 升 k；否则原数）。**显示层永不出现「1000.0k」**：999,949→"999.9k"、999,950→"1.0M"。
  web 侧 `splitUsage`（src/web/ui/util.ts）反解 `[\d.]+[kM]?` 后缀（总量为 M 时也识别，不再整体退回原文；零值分项不呈现）。
- 展示位（web）：run 详情 meta 行 `token <total> · 输入 · 输出 · 缓存读 · 缓存写`；图节点叠加行（fanout 聚合）`<N> tok`；实例时间线 token 列；实例卡。
- 快速 API 预检（不起浏览器）：`curl /api/projects/<slug>/runs/<id>` 的 `tokens.total` 即 fmtTokens 串；扫全部 run 找 M 档样例最省事。
- 实测样例（M 档）：logkit `rmtl6j9w3ghb5` → `3.2M tok（in 89.8k / out 131.4k / cacheR 3.0M / cacheW 0）`；图 coding 节点叠加 `1.1M tok`。
  边界样例（<1M 仍 k）：deploykit `rmtl14wdywjgn` → `965.4k tok（in 55.5k / out 56.4k / cacheR 853.4k / cacheW 0）`。

## 节点契约卡验收钩子（2026-09-06 本轮新增，浏览器级待执行）
- 三个图面共享同一契约卡（`src/web/ui/nodeinfo.ts` renderNodeInfo）：**图库** `#/graphs`（预览 SVG 下）、
  **图工坊** `#/studio/<id>`（画布 SVG 下）、**run 详情**（节点注意力卡内、preset 副行与实例卡之间）。
- 交互：点 SVG 节点（`g.gnode[data-node]`）→ 选中态 `gsel` + 契约卡出现；再点同节点取消；run 页 Esc 取消。
  图库未选节点时有占位提示 `.gNodeHint`（「点图上的节点，看它能做什么、产出什么。」）；换图重置选中。
- 卡内应见：**人话行打头**（preset.yml join，如 `架构师：读规格产出冻结接口与工作包分解 arch.yml；并行分工的唯一依据…`）、
  preset 引用 + 注册表命中版本（如 `coder@2.x · 注册表 coder@2.1.0`）、吃进/产出（逐产出类型信道：
  `patch = 实例分支上的提交（git 信道…）` / `test-report = 文件 .dsh-outputs/test-report.json（file 信道）`）、
  证据伴随（`patch ← test-report`）、预算（时限/尝试/token）、图声明 fanout·retry、「完成标准 / 指令原文」details
  深折叠（内衬块 ≤240px 滚动，摘要行是中性标签、不是指令首行——2026-09-07 §8.50）。preset 未命中/版本不符/清单不可得各有诚实标注徽标（不阻断图内声明展示）。
- 数据源：`GET /api/presets`（全字段：name/description/outputs/completion/evidence/budget…），会话级缓存一次拉取。
- 边/路由/门禁关系**不**进卡（图示已表达——用户明示取舍，别当缺陷报）。

验收后停掉服务（记录 pid 后 kill）。
（出处：bootstrap 手写 2026-09-06；ux-loop 各轮 ux-eval 实测持续更新——路由表/主题/居中/闪烁/发起表单契约钩子与实测坑按段落内标注）
