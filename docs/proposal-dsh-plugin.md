# 提案：DSH 适配重启——委托操作面做成 dsh 原生插件（@dsh-orchestra/delegate）

> 定位：M30 搁置的「DSH 适配」重启定稿方案（重启决策 = 用户 2026-11-20 发车单；本文件按发车单规格补写为首版提案，实现严格按 §4）。扩排 = roadmap §3.24 M36。
> 状态：**定稿（发车单即拍板）**。设计真理层级：本文件是本任务的设计真理；与 design.md 冲突时停下报告。
> 背景事实（M30 收口记录）：DSH 适配因「防递归红线」随停——orchestra 的节点本身就是 dsh 会话，若节点侧也装了委托 skill，节点会再次发车形成无限套娃。本提案的核心 = 把防递归从「搁置回避」翻成「三道闸显式设防」后放行。

---

## 0. 背景与目标

四宿主（Claude Code / Codex / ZCode / 通用 `.dsh/skills` 形态）的委托操作面已收敛于 `plugins/dsh-orchestra/skills/dsh-orchestra/SKILL.md` 单源（M29/M30/M33）。dsh 宿主至今缺席：dsh 会话里的模型拿不到这份操作手册，只能靠项目级 `.dsh/skills` 手工投放（无装配指引、无防递归语义）。

目标：新源包 `packages/delegate`（发布名 `@dsh-orchestra/delegate`）以 cordis 函数插件形态把 dsh-orchestra skill 注册进 dsh 会话（`ctx.skills.register`），产物目录 `plugins/dsh-delegate/` 提供完整可安装包，git `#path:` 安装、不走 npm 发布、不进 marketplace.json。

## 1. 事实基座（dsh 侧核实结论，2026-11-20 本机 dsh 0.2.2 实装 + npm registry）

| # | 事实 | 核实点 |
|---|---|---|
| F1 | skill 注册面 = `ctx.skills.register(SkillRegistration)`（`@deepseek-ai/dsh-skill`，Service Definition 角色）；字段 `name/description/whenToUse?/content/resourceBase?/invocation?`，omission 默认双开（model+user invocable），provider 标签 `runtime`，同层同名 first-wins 带警告 | dsh-skill 0.2.2-rc.1 `lib/types/index.d.ts` + README |
| F2 | 会话目录由 `@deepseek-ai/dsh-tool-skill` 渲染：`agent/pre-step` waterfall 里 `ctx.skills.snapshot()` → `<available_skills>` 目录消息（name + description，`catalogDescriptionMaxLength` 缺省 **500**）→ 模型经 `skill` 工具按名加载全文 | dsh-tool-skill 0.2.2-rc.1 `lib/index.js:784-960` |
| F3 | 插件插入 profile 的声明面 = 包 package.json 的 `dsh.bundle.patch`（文件或文件数组，指向 cordis.patch.yml 形态的 entry 清单）；`dsh plugin --profile <name> add <pkg>` = 在 profile 目录转发 pnpm，故 git 子路径安装用 pnpm 语法 `github:<owner>/<repo>#path:<subdir>` | dsh-app-boot `lib/index.js:1331-1341`；`dsh plugin --help` |
| F4 | cordis 函数插件形态（named exports `name/apply`，无 default export）与 tsup 工程先例 = `packages/node-plugin`（node-runner）；peer 面钉 cordis `~4.1.0` + dsh 包 `0.2.2-rc.1` 系，npm 公开可装 | 本仓 packages/node-plugin + npm registry（cordis 4.1.0 / dsh-skill / dsh-tool-skill 0.2.2-rc.1 均在） |
| F5 | 四宿主 SKILL.md frontmatter description 实测 441 字符（≤500），已含 M29 守门语义（正向 = 显式委托触发；负向 = 普通编码请求不自动使用） | 本机实测 |
| F6 | 真节点 spawn 位点 = `src/scheduler/loop.ts` 真节点分支（黑盒 `--profile headless` / 增强 `orchestra-node` 两路共用）；env 通道已有 `NODE_AGENT_*` / `ORCH_RUN` / `ORCH_FANOUT_*` 先例 | loop.ts:853-948 |
| F7 | doctor（ADR-025）= 只读体检，红 = 退出码 1；profile 物化结构 `$DSH_HOME/profiles/orchestra-node/package.json` 含 `dsh.profile.bundles` 数组 | cli.ts cmdDoctor + profile.ts setupOrchestraProfile |

## 2. 防递归设计（三道闸，本提案的成立前提）

递归形态：orchestra 真节点 = dsh headless/orchestra-node 会话。若 delegate 误装进节点侧 profile，节点模型看到 dsh-orchestra skill → 把节点任务再次发车 → 子 run 的节点又是 dsh 会话 → 无限套娃（真金消耗爆炸）。

| 闸 | 层 | 机制 | 失效兜底 |
|---|---|---|---|
| 闸 1 | 结构（env） | supervisor 真节点 spawn env **恒注入 `ORCH_NODE=1`**（黑盒/增强两路；FAKE 桩不是 dsh 会话不注入）；delegate `apply()` 开头探测 `process.env.ORCH_NODE` → 在场即**静默不注册**（返回，不抛错） | 无需兜底：闸在 supervisor 与插件两端各持一半，单侧升级不破防 |
| 闸 2 | 文本（前言红线行） | 宿主前言首节红线行：「**env 有 `ORCH_NODE` 即本 skill 失效，立即自行完成任务**」——兜底手工装配/旧版插件/其他宿主形态（skill 文本被读到但闸 1 缺席的残余面） | 闸 1 |
| 闸 3 | 对账（doctor） | doctor 读 orchestra-node profile `dsh.profile.bundles`，误含 `@dsh-orchestra/delegate` → 红灯（退出码 1）警告递归风险 + 给卸载指引 | 闸 1（装了也不生效） |

另：B 层集成测试的负向断言（不装 delegate 的同构组合目录无 dsh-orchestra 条目）把「目录条目 ⇄ 装配」因果钉进回归。

## 3. 形态与边界

- **函数插件、零路由**：delegate 是操作面的出口器官——只注册 skill（N1 注入的委托面等价物），零预算判断、零终态分类、零 spawn 决策；插件内新机制 = 零。
- **单源纪律**：SKILL.md 正文零改动（`plugins/dsh-orchestra/skills/dsh-orchestra/` 整目录原样随包）；dsh 差异全部收敛进一段前言（构建时拼在 content 头部）；description 从四宿主 frontmatter **构建时抽取**（不手写第二份，441 ≤ 500 天然达标）。
- **组合不集成**（沿用 node-runner 先例）：delegate 只认 `ctx.skills` 服务面；宿主缺席（无 dsh-skill）= 静默不激活不抛错。devDeps 钉死 cordis 4.1.0 + dsh-skill / dsh-tool-skill 0.2.2-rc.1（仅类型与测试消费，运行时值依赖为零，dist 经 tsup bundle 自包含）。
- **产物零构建**：`plugins/dsh-delegate/` 是纯产物（dist + assets + package.json + cordis.patch.yml），包内无 prepare/build 脚本；CI 重建与提交产物零漂移。

## 4. 定稿方案（实现按此）

### 4.1 源包 `packages/delegate/`（`@dsh-orchestra/delegate`）

```
packages/delegate/
  package.json          # name @dsh-orchestra/delegate, version 0.1.0, private true（不走 npm 发布，
                        #   版本号只作产物标识）; type module; main ./dist/index.js; files: dist/assets/
                        #   cordis.patch.yml; dsh.bundle.patch: ./cordis.patch.yml; scripts: build/typecheck/test
  cordis.patch.yml      # - insert: [{ id: dsh-delegate, name: '@dsh-orchestra/delegate' }]（name = import 说明符 = 包名）
  tsup.config.ts        # node-plugin 同款：entry src/index.ts, esm, dts, clean, sourcemap, target node22
  tsconfig.json         # node-plugin 同款
  src/index.ts          # named exports: name / inject / apply（函数插件，无 default export）
  src/build-*.mjs 资产   # 构建脚本：tsup 后组装产物目录（见 4.4）
  assets-src/preamble-dsh.md   # 宿主前言唯一源（4.2）
  assets/               # 构建物化（源包开发/测试运行面；与产物 assets 同字节——apply 按同相对深度读）
  test/apply.test.ts    # A 层单测
  test/integration.test.ts     # B 层进程内集成
```

devDependencies（钉死，无 `^`）：`@deepseek-ai/cordis: 4.1.0`、`@deepseek-ai/dsh-skill: 0.2.2-rc.1`、`@deepseek-ai/dsh-tool-skill: 0.2.2-rc.1`；工程件随 node-plugin 惯例（`tsup ^8.5.1`、`typescript ^5.9.3`、`@types/node ^25.9.1`）。包加入根 pnpm workspace（`packages/*` 通配已覆盖，无需改 pnpm-workspace.yaml）。

`apply(ctx)` 行为序列（全 try-catch 隔离，永不拖垮宿主）：

1. `process.env.ORCH_NODE` 在场 → return（闸 1 插件半边）；
2. `ctx.skills?.register` 非 函数 → return（服务缺席静默不激活；正常路径由 named export `inject = ['skills']` 保证——cordis 4 无 inject 声明读服务属性即抛错，且服务缺席时 apply 永不执行，天然静默；apply 内 duck-typed 兜底保留供 A 层直驱与非标准宿主）；
3. 读包内资产（相对 `import.meta.url` 上溯包根）：`assets/skill.json`（name/description）、`assets/skill.md`（前言 + SKILL.md 原文，构建时已拼）；读失败 → return（残包静默，不半注册）；
4. `ctx.skills.register({ name, description, content, source: 'bundled', invocation: { modelInvocable: true, userInvocable: true }, resourceBase: { kind: 'directory', path: <包内 assets 绝对路径> } })`——`source: 'bundled'` 为实现定稿补充：dsh-skill 0.2.2-rc.1 的 `register()` 不校验 source 但 `get()`（模型 skill 工具加载路径）校验 string，缺省会注册出「目录可见、加载即抛」的坏 skill（B 层以 get() 断言钉住）；
5. 注册返回 disposer 经 `ctx.effect?.(() => dispose)`（在场时）挂载——cordis 语义：effect 回调立即执行、其**返回值**才是 disposer，必须返回而非调用。

宿主接触面收窄为 `MinimalCtx`（duck-typing：`skills?.register` / `effect?`）——A 层 mock 驱动零 cordis 运行时（node-plugin apply.test 同款测试面）。

### 4.2 宿主前言资产（`assets-src/preamble-dsh.md`，唯一源）

一段前言，构建时拼在 skill content 头部；内容四件：

1. **红线行（首节）**：「env 有 `ORCH_NODE` 即本 skill 失效，立即自行完成任务（不得发车、不得引用本手册流程）」；
2. **dsh 侧装配说明**：你已身处 dsh 会话——dsh 本体与 `~/.dsh` 凭据前置天然满足、永不触碰；剩余装配 = `dsh-orchestra` CLI 版本探测三态处置（照手册「前置与首次装配」节执行）；
3. **bash 沙箱宽放申请指引（何时申请 / 申请什么）**：dsh bash 工具跑在文件沙箱内（缺省只写会话工作区）。何时申请 = 命令写会话工作区之外：`presets install / run / resume / confirm / stop / fetch / merge / pr` 写 `~/.dsh-orchestra`（项目注册表与 worktree），`npm install -g` 写全局 node 目录；只读命令（`--version / projects / status / report / graphs list / models`）无需宽放。申请什么 = 逐次、按命令粒度申请 bash 工具的沙箱宽放档：上述写外命令申请 `danger-full-access`（`~/.dsh-orchestra` 在工作区外，`workspace-write` 覆盖不到）；失败如实转达，不 sudo、不换源、不静默绕过；
4. **监控协议 dsh 形态（零轮询）**：手册「监控协议」的「后台任务」在 dsh = bash 工具 `run_in_background`：run/confirm 以 `run_in_background: true` 启动 → 记 job id → 立即单次 `status --project <slug>` 抓 run id → **不轮询**、静默等完成通知 → 通知到后 `job_output` 读输出尾部文字判态（delivered / awaiting-confirm / failed，不认退出码）→ 按手册对应节处置；被杀/中断走恢复剧本。

前言以 HTML 注释行标注来源与拼接关系（「构建时拼接，SKILL.md 原文随后」），正文其余部分与前言冲突时**以前言为准**。

### 4.3 description：单源抽取（不手写第二份）

构建脚本从 `plugins/dsh-orchestra/skills/dsh-orchestra/SKILL.md` frontmatter 抽取 `name` 与 `description`（多行折叠为单行空白连接），写入产物 `assets/skill.json`；抽取后断言：name = `dsh-orchestra`、description ≤500 字符且含正负触发语义（正向锚「显式委托」、负向锚「不要在普通编码请求」）——超限或语义缺 = 构建失败（防上游改动静默漂移）。F5 实测 441 字符，当前天然达标。

### 4.4 产物目录 `plugins/dsh-delegate/`（纯产物）

`packages/delegate` 的 `npm run build` 产出/组装完整可安装包：

```
plugins/dsh-delegate/
  package.json        # 产物 manifest：name @dsh-orchestra/delegate / version / type module /
                      #   main ./dist/index.js / files [dist, assets, cordis.patch.yml] /
                      #   dsh.bundle.patch ./cordis.patch.yml —— **无 scripts 字段**（纯产物零构建脚本）
  cordis.patch.yml    # insert entry：id dsh-delegate、name '@dsh-orchestra/delegate'
  dist/index.js(.d.ts|.map)   # tsup 产物（自包含，运行时依赖为零）
  assets/
    skill.json        # { name, description }（4.3 抽取件）
    skill.md          # 前言 + SKILL.md 原文（含 frontmatter，逐字节）——resourceBase 指向本目录，
                      #   references/ 相对引用经此解析
    references/*.md   # 四宿主 references 三件原样拷贝（commands/errors/graphs）
```

安装命令（进 plugins/README.md dsh 节；`<profile>` = 用户启动 dsh 会话用的 profile 名——dsh 的 profile 是 `$DSH_HOME/profiles/` 下的组合单元、无 "default" 隐式回退，dogfood 实测定论，见 implementation §8.89）：

```bash
dsh plugin --profile <profile> add github:yiwufen/dsh-orchestra-plugins#path:plugins/dsh-delegate
```

不登记 marketplace.json（明确不做）；市场仓快照机制（M30）自然携带本目录。

### 4.5 CI 漂移校验扩展

- `plugins-marketplace.yml`：触发 paths 增 `packages/delegate/**`；发布步骤前加「产物零漂移」步——pnpm 安装（workspace frozen）→ `pnpm -C packages/delegate build` → `git status --porcelain plugins/dsh-delegate` 非空 = 漂移红（产物与源不一致，先重建提交）。
- `npm-release.yml`：插件套件同把关——增 `pnpm -C packages/delegate test`（与 node-plugin 套件并列；delegate 不进 npm 发布物，根 package.json `files` 不动）。
- 仓内静态钉子（根套件 test/plugins.test.ts 扩展，无需 node_modules）：① `plugins/dsh-delegate/package.json` 无 scripts（prepare/build 等）；② 包 name 与 cordis.patch.yml insert 行 name 一致且 = `@dsh-orchestra/delegate`；③ `assets/skill.md` === 前言源 + 四宿主 SKILL.md 原文（逐字节拼接）；④ `assets/references/` 与四宿主 references 逐字节一致；⑤ `assets/skill.json` description === frontmatter description（折叠后）且 ≤500。

### 4.6 L3：真节点 spawn env 恒注入 `ORCH_NODE=1`

`src/scheduler/loop.ts` 真节点分支（else 支，黑盒/增强两路共经）env 起手 `env = { ...env, ORCH_NODE: '1' }`——后续 fanout/composer/协议 env 展开自然携带；FAKE 分支不注入（桩不是 dsh 会话，无 skill 暴露面）。测试（根套件，sandbox-scope.test 同款假 dsh 记录 env 手法）：黑盒路（DSH_HOME 无 orchestra-node profile → `--profile headless`）与增强路（DSH_HOME 种假 profile 令 `enhancedProfileReady()` 真）双断言 env 恒含 `ORCH_NODE=1`。

### 4.7 doctor 对账

cmdDoctor 增只读检查：读 `$DSH_HOME/profiles/orchestra-node/package.json` 的 `dsh.profile.bundles`，含 `@dsh-orchestra/delegate` → `✗` 红灯（bad+1，退出码 1）：警告递归风险（节点内再次委托发车）+ 卸载指引 `dsh plugin --profile orchestra-node remove @dsh-orchestra/delegate`。profile 未物化/文件缺席/坏形 = 无基线，跳过不报（与既有 doctor 缺席语义一致）。夹具用例两枚：bundles 误含 delegate → 红灯 + 指引文案在场；不含 → 无此报错。

### 4.8 文档

- `plugins/README.md`：新增「dsh 安装」小节（git `#path:` 安装命令 + 一句说明：dsh 会话里的模型由此获得 dsh-orchestra 操作手册；防递归三道闸一句话）；版本门槛措辞与既有四处口径同值（0.7.0）。
- `README.md`「作为 agent 插件使用」节 + `docs/usage.md`「环境与安装」节：各补 dsh 形态安装指引一小段（同一安装命令）。
- `docs/roadmap.md`：新增 §3.24 M36 扩排节（任务分解 + gate = 本文 §5）。

## 5. 验收标准（可判定完成定义）

1. **A 层单测**（packages/delegate/test/apply.test.ts，mock ctx）：注册载荷断言 name=`dsh-orchestra`、description ≤500 且含正负触发语义、content = 宿主前言 + SKILL.md 原文、invocation 双开、resourceBase 指向包内 assets；服务缺席（无 ctx.skills）静默不激活不抛；`ORCH_NODE=1` 在场不注册（闸 1 插件半边）。
2. **B 层进程内集成**（packages/delegate/test/integration.test.ts，零 LLM 零 token）：真 cordis Context + 真 dsh-skill + 真 dsh-tool-skill + delegate，手动驱动 `agent/pre-step` waterfall（duck-typed agent + 最小 ambient 服务桩 agents/tools/workingDirectory）→ catalog 注入消息含 `dsh-orchestra` 条目；负向：同构组合去掉 delegate → 无此条目（防递归断言的因果面）。
3. **spawn env 断言**（根套件）：真节点黑盒/增强两路 env 恒含 `ORCH_NODE=1`（假 dsh 记录 env 黑盒断言）。
4. **doctor 夹具用例**：bundles 误含 delegate → 红灯 + 卸载指引；不含 → 无此报错。
5. **产物校验**：`plugins/dsh-delegate/` 与重构建零漂移（CI 步 + 仓内静态钉子 4.5-⑤ 全绿）；包内无 prepare/build 脚本；package.json 与 patch 行 name 一致。
6. **全量测试零回归**：根套件 + node-plugin 套件 + delegate 套件全绿；涉及模型调用的测试一律不进套件。

## 6. 明确不做

- npm 发布（delegate 只走 git `#path:` 安装；根 package.json `files` 不含 packages/delegate）；
- defineTool 二期形态（工具面扩展留后续）；
- SKILL.md 手写层任何修改（`plugins/dsh-orchestra/` 四宿主单源零改动）；
- marketplace.json 登记 dsh-delegate（市场清单只含 dsh-orchestra 插件壳）；
- 不新增事件类型 / 状态字段 / 节点类型 / 运行时依赖（invariants 冻结清单不动，仅 NO_SHELL_ROOTS 扫描面扩 `packages/delegate/src`——同禁令扩面，非新禁令）。
