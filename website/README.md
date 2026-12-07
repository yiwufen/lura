# dsh-orchestra 官网

产品官网，纯静态、零依赖、无构建链——官网即「薄运行时」哲学的现场演示。

## 结构

```
website/
  index.html              # 主页（单页）：首屏 + 交付环示意 / 为什么 / 机制 / 示例 / 上手 / 边界 / 收尾
  docs/                   # 使用手册产物目录（生成物不入 git，镜像构建期自动渲染）
  cases/                  # 案例回放（生成物入 git，采集器产物；真 UI + API 快照，见下文）
  scripts/render-docs.mjs     # 零依赖 md→html 渲染器 + 文档页页面壳（共用件从 index.html 现取）+ 构建期自检
  scripts/build-font.py       # 标题字体子集重建（开发机工具，需要 fontTools；不参与站点构建）
  scripts/snapshot-case.mjs   # 案例回放采集器（真跑 run → 静态快照 + shim 注入）
  scripts/verify-case-replay.mjs  # 案例回放 shim 端到端校验
  assets/style.css        # 两页共用：令牌 / 基座 / 按钮 / 导航 / 页脚（缺省浅色，深色是 :root 的覆盖）
  assets/home.css         # 主页专属样式
  assets/docs.css         # 文档页专属样式（两栏版式、正文排版、窄屏目录弹层）
  assets/main.js          # 两页共用脚本：主题切换 / 复制 / 导航与阅读进度 / 主页交付环示意 / 文档页大纲
  assets/fonts/noto-serif-sc-web.woff2      # 标题字体子集（只含两页标题用字，wght 600）
  assets/fonts/noto-serif-sc-web.chars.txt  # 子集的字表（渲染器构建期拿它核对标题用字）
  assets/fonts/LICENSE-NotoSerifSC.txt      # 字体的 SIL Open Font License 1.1 全文
  assets/img/mark.svg        # 品牌微 logo 裸标（与 brand/ 主文件一致的静态副本，test/brand.test.ts 钉住）
  assets/img/mark-badge.svg  # 品牌微 logo 徽标版，favicon 用（同上）
  assets/img/icon-180.png    # apple-touch-icon（同上）
  assets/img/launch-poster.jpg        # 产品视频封面（1280×720，取自成片里「一张交付环」那一帧）
  assets/img/case-*.jpg               # 案例回放卡的截图
  assets/video/launch.mp4   # 产品视频（90 秒产品秀亮色版，1080p 网页编码，约 9.3 MB）
  Dockerfile            # nginx:alpine 多阶段：builder（node）渲染 docs，nginx 层交付
  nginx.conf            # utf-8 + gzip + 协商缓存
  DEPLOY.md             # 部署文档
```

页面里的品牌徽标是随主题取色的内联 SVG（圆 = 智能单元、方 = 交付制品）；`assets/img/mark.svg` 是与 `brand/svg/mark.svg` 一致的静态副本，`test/brand.test.ts` 的品牌漂移守卫同时钉着静态副本、页面内联徽标的几何和两套主题的取色。

## 主题与标题字体

- **缺省浅色，深色可切换**（缺省浅色为用户 2026-12-04 拍板）。令牌在 `assets/style.css`：浅色在 `:root`，深色在 `:root[data-theme="dark"]` 覆盖；判定规则「没写 dark 就算浅色」，与产品 web 面（`src/web/ui/theme.ts`）同一规则。选择存在 localStorage 的 `dsh-site-theme`，主页与文档页互通。主题在首帧前落定（两页 `<head>` 里各有一段内联脚本），没有脚本时是浅色。
- **标题用品牌宋体**：Noto Serif SC 的子集，字重 600，内部改名 "Noto Serif SC Web"（OFL 对修改版的要求），许可全文随字体放在 `assets/fonts/`。
- 用这款字体的位置：主页的 h1 / h2 与「为什么」一节的引语，使用手册的一、二级标题。**标题改了用字要重跑**：

  ```bash
  python website/scripts/build-font.py   # 需要 fontTools + brotli；找不到字体文件时用 --font 指定路径
  ```

  新字不在子集里会掉到系统宋体，所以 `render-docs.mjs` 在镜像构建期拿字表核对，缺字就让构建停下并点名是哪几个字。

## 文档同步（闭源：无公开仓库，文档住官网）

源文件是仓库 `docs/usage.md`；**改文档零手工步**——镜像构建期由 Dockerfile builder 阶段自动渲染
（`.dockerignore` 白名单只放行 `website/` 与 `docs/usage.md`），产物不入 git，无新鲜度门禁可违反。
本地预览渲染效果时才需要手工跑：

```bash
node website/scripts/render-docs.mjs   # 产物 website/docs/usage.html（已 gitignore）
```

文档页的页面壳（导航、主题按钮、右侧大纲、页脚）写在 `render-docs.mjs` 里。其中与主页共用的件——徽标、主题按钮、阅读进度线、页脚事实、npm 链接——构建时从 `index.html` 现取，两页不各存一份；所以版本号只在 `index.html` 里改（首屏、页脚各一处），文档页页脚会跟着变。

渲染器每页自检三件事，任何一件不过，镜像构建就停下：

1. markdown 里的块数 = 渲染出的块数（渲染器没丢内容）；
2. 页内链接逐个有落点（标题一改名，断链第一时间现形）；
3. 标题用字都在字体子集的字表里（见「主题与标题字体」）。

`design.md` / `implementation.md` 默认**不发布**（内部设计真理；闭源策略下公开全套设计推导是独立决策，要发布时在脚本 PAGES 里加一行）。

## 设计红线（改站前必读）

1. **证据区只放真产物**：逐字输出、带 run id 的运行数据，全部来自真模型真跑（README / usage.md / implementation.md 实录）。演示模式（`--fake`）相关的任何内容不上站——首次体验被空转流水线污染是劝退主力（用户拍板）。
2. **上手区 Web 模式优先 + 单轨真跑**（用户拍板：多数用户第一选择是 web，CLI 受众少；**2026-11-06 随 ADR-024 修订**：旗舰易主 dev-flow → code-loop）：三条 CLI 命令引导（安装 / presets install / init）+ `web` 进浏览器，发起/监督/审阅全在浏览器；图下拉选 code-loop 保旗舰交付环首体验（红回环自动收敛、无需值守——无门禁交互首体验）；情绪终点在 `fetch` 落库，不在 report。CLI 直跑降为次级注脚；[重型] dev-flow（含门禁）作注脚形态保留于文档。
3. **欲望叙事主线**：主标「把任务交出去，把经过验证的交付收回来」——卖目的地，不卖病；痛点区是可信性桥段（「为什么裸 agent 兑现不了」），不是开场。
4. **没有的数据不冒充**：star 数、用户数、录屏未就绪时不放占位假图，用文字实录顶位。
5. **无「证据区」**（用户拍板）：访客不对声明逐条开庭，挂「证据」招牌的专区是防御性排版。可信度织进全页——机制讲透（看懂即信一半）、文案嵌具体数字、npm 分发面可验证；真跑素材以「一次交付，长这样」示例区呈现，叙事是产品展示，不是法庭抗辩。
6. **闭源策略**（用户拍板）：代码不公开、无公开仓库——官网**零 GitHub 链接**；使用手册住官网 `/docs/`（`design.md`/`implementation.md` 不发布）；事实徽标只说真话（不放「文档全公开」「源码可通读」类假话）。
   - **2026-11-12 补注（发布视频挂载裁决）**：示例区发布视频的落版画面含插件市场 URL——属**视频内容**而非站内链接，站点自身仍零 GitHub 链接/文字引用；视频自托管 `assets/video/launch.mp4`，不外链任何 GitHub 资源。
   - **2026-11-23 补注（解说版换装）**：示例区视频换为 60 秒原速解说版（原挂的 35.7s 为同一支片的加速版；画面同源，新增解说与垫乐音轨），同名自托管文件整体替换——落版画面仍含插件市场 URL（同上条：属视频内容，站点自身仍零 GitHub 链接）；主 README / 插件 README 的公开直链随版换新。
   - **2026-12-04 补注（网页编码）**：同一支 60 秒解说版换为网页编码——1080p H.264（CRF 23）+ AAC 128 kbps，7.4 MB，moov 前置；内容不变，57.7 MB 的母版不再入库（需要时从 git 历史取）。
   - **2026-12-07 补注（产品秀换装）**：示例区视频换为 90 秒产品秀亮色版——全新制作，不是前一支的再剪；界面镜头取自两条真实交付记录（未发起任务，0 token），开场、交付环示意与结尾是动画；旁白与字幕烧在片子里，没有外挂字幕轨；同名自托管文件整体替换，1080p H.264（CRF 24）+ AAC 128 kbps，9.3 MB（CRF 23 是 10.3 MB，超出 10 MB 线，降一档；对母版 SSIM 0.998）。落版画面含插件市场名 `yiwufen/dsh-orchestra-plugins`（只有名称，没有链接——同前几条：属视频内容，站点自身仍零 GitHub 链接）。主 README / 插件 README 的公开直链随片换新——同一个 9.3 MB 网页版作为 GitHub 附件上传（附件只能人工在网页上传，不在 git 里）；站点自身不引用这条链接。
7. **案例回放只放真跑终态**（用户拍板，2026-09-14）：回放页 = 产品原 UI bundle + 只读 API 快照，只收**非 fake、已终态**的真跑（采集器强制断言）；写操作一律只读拒绝、不冒充可操作；快照内本地路径/用户名脱敏为占位符；回放里的 UI bundle 与 npm 发行版同一构建出片（生成物与 `dist/web` 同 commit 原子再生成），避免「官网演示与装到的不一致」。
8. **2026-12-04 重设计落地后的三条事实**：① 首屏「运行面板」是**机制示意**——节点与路由规则取自 `graphs/code-loop@1.0.0.yml`，时序为叙述编排，面板内已如实标注并指向示例区（延续旧站首屏图动画「机制示意」的先例，不属于证据区）；② 旧站页脚的「414 项离线测试」与问答的「0.0.x 早期阶段」两条文案，按用户 2026-12-04 的建议删除，新版里没有；③ 示例区的「真实交付记录」表（四条 run 的墙钟 / token / 交付物）按用户同日的决定删除——没有展示意义。

## 案例回放（生成物）

`cases/<runId>/` 是「真 UI 静态回放」：`index.html`（`dist/web/index.html` 注入只读 shim）+ `main.js`（产品 bundle 副本）+ `api/`（server 只读 GET 快照，镜像 URL 路径）。访客看到的就是产品界面本身——图监督、节点会话实录、制品审阅、交付报告全部可点；fetch/EventSource/DOM 三处被 shim 接管为只读，写操作返回诚实提示。

再生成（UI 或数据更新后必须整体重跑，bundle 与快照同 commit 原子更新）：

```bash
npm run build                                   # ① 产物 dist/web（bundle 源）
node dist/cli.js web --port 8799 &              # ② 起读面（真数据 home；仅 127.0.0.1）
node website/scripts/snapshot-case.mjs <slug> <runId> --base http://127.0.0.1:8799   # ③ 每案例一条
(cd website && python3 -m http.server 8123) &   # ④ 起静态预览
node website/scripts/verify-case-replay.mjs     # ⑤ shim 端到端校验（52 项断言，退出码即结果）
```

采集器红线落地：非 fake 断言（演示模式拒收）、非终态拒收、`/api/projects` 与 `/api/graphs` 过滤成本案例世界观、用户名/家目录路径脱敏、敏感串扫描（命中即退出码 1，人工复核后再发布）。案例页入口在示例区「案例回放」卡。

## 本地预览

```bash
node website/scripts/render-docs.mjs          # 先渲染文档页（在仓库根目录跑）
cd website
python3 -m http.server 8123   # http://127.0.0.1:8123
```

## Docker 部署

本地构建（上下文 = 仓库根，docs 源文件现场渲染进镜像）：

```bash
docker build -f website/Dockerfile -t dsh-orchestra-web .
docker run -d -p 8080:80 dsh-orchestra-web   # http://127.0.0.1:8080
```

拉取 CI 镜像（push main 自动构建推送，`.github/workflows/website-image.yml`）；**完整部署文档**（ghcr 登录 / Caddy 域名绑定 / compose / 更新回滚 / 排查）见 [DEPLOY.md](DEPLOY.md)：

```bash
# 私有 package：首次用 PAT（read:packages）登录
echo <PAT> | docker login ghcr.io -u yiwufen --password-stdin
docker pull ghcr.io/yiwufen/dsh-orchestra-web:latest
docker run -d -p 80:80 ghcr.io/yiwufen/dsh-orchestra-web:latest
```

标签语义：`latest`（跟随指针）/ `sha-<短哈希>`（不可变锚点）——官网版本 = commit，npm 版本号不进镜像标签。

## 与主仓的隔离

- npm 发布白名单 `files: ["dist", "graphs", "presets"]` 不包含 website/（`npm pack --dry-run` 可复核）；
- 测试里只有两份读本目录：`test/brand.test.ts`（品牌资产漂移守卫）与 `test/website.test.ts`（文档渲染器在镜像构建期的出页 / 停建行为）；其余测试扫不到本目录；
- 本目录无 package.json（文档渲染零依赖、在镜像构建期完成），不触碰主仓零依赖纪律。`scripts/build-font.py` 需要 fontTools，是开发机上重建字体时才跑的工具。

## 待办资产

- [ ] code-loop 真跑完整录屏（可选：示例区已上线两个 ux-loop 交互回放（2026-09-14），录屏降为锦上添花；再上视频沿用现有做法——1080p 网页编码，单文件控制在 10 MB 以内）
- [ ] 域名定后：根 `README.md` 的文档链接从仓库相对路径改为官网 `/docs/` 绝对地址（闭源后仓库路径外网不可达），website 补 canonical / og:url
- [ ] i18n（中文首发；出现真实英文受众需求时再引入，不为可能性付复杂度）
