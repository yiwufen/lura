# 多操作系统适配：耦合盘点与适配方案

> 定位：多 OS 适配的前期调研与方案稿。基于 2026-09-11 的全库耦合扫描（src + packages，122 个 TS 文件）与上游 dsh 源码调研（D:\dev-place\deepseek-harness，版本 0.1.0-rc.5 源码 + 本机实装 0.1.0-rc.7）。
> 状态：**方案稿（未定稿）**。本文修订 implementation.md §8.21-3（R6 Windows 评估）的一处事实认定，见 §2；落地动作与决策项见 §5、§6。设计与机制真理仍在 design.md，本文是准备材料，正式立项按 ADR 纪律走。
> 2026-09-11 增补：Windows 原生实测入库 + D-C 拍板（直接 Windows 立项）+ D-D stdio 否决（named pipe 定向），实测底账 = implementation.md §8.58；正式立项 ADR 随刀 C。
> 2026-09-12 增补：Windows 原生 build 断点实测 + 链接形态实验矩阵 + **WSL 编译定案**（编译全程 WSL、D: 树 npm-only、零代码改动，P0-7 补完标记），底账 = implementation.md §8.60。
> 2026-09-13 增补：§1.3「realpath 上溯找包根」断裂面修复（dshmodels 包根定位收口 pathenv npm shim 真身抽取，win32 模型目录聚合恢复），底账 = implementation.md §8.63。

---

## 0. 背景与结论摘要

项目运行时当前面向 Linux 开发与实测（WSL2 为 supported 形态，见 implementation.md §8.21-3）。为后续可能的多操作系统（macOS 原生 / Windows 原生）适配做前期准备，本文回答三个问题：

1. **代码里有哪些 OS 耦合？** —— 全库扫描结论：保证链中立、耦合集中在三个面（§1）；
2. **上游 dsh 是否支持其它平台？** —— 事实核查结论：dsh 已含 Windows 沙箱后端，implementation.md §8.21-3 记载的"dsh 上游沙箱无 Windows 方言——前置阻塞"**论据失效**（§2）；
3. **适配方案是什么？** —— 架构定型 + 三阶段任务（P0 收口刀 / P1 文档修正 / P2 平台立项），P0/P1 与"适配哪个平台"无关、净收益，P2 锁在平台立项决策后（§4、§5）；
4. **Windows 原生实测与立项拍板（2026-09-11）** —— 保证链成立、断裂面全量定位（implementation.md §8.58）；D-C 拍板直接 Windows、D-D stdio 否决 named pipe 定向（§6）。

---

## 1. orchestra 自身的 OS 耦合盘点

### 1.1 总体状况

- 全库（src/ + packages/）**没有任何 `process.platform` 分支**——不存在平台抽象层，代码按 POSIX 假设写成；
- **保证链是基座中立的**：制品契约落在 git 对象库（git 跨平台）、事件是 JSONL 文件 + fsync、图与 preset 是数据（YAML）、信任边界在登记时刻（runlock 用 `'wx'` O_EXCL 文件合同而非 OS 锁原语）。保证链上零 OS 泄漏，这是存量架构最重要的正面事实；
- 耦合集中在三个面：**执法面**（进程/信号/超时）、**呈现与边界面**（路径处理）、**工程面**（构建/测试/CI/技能文档）。

### 1.2 执法面（进程与信号，POSIX-only）

[src/scheduler/process.ts](../src/scheduler/process.ts) 是自我声明的"POSIX 进程词汇表收口点"（文件头注释："平台面变更只动这个文件"），实测纪律成立——全仓负 pid 组寻址只出现在此文件与测试。收口内容：

| 能力 | 位置 | POSIX 依赖 |
|---|---|---|
| 节点 spawn（`detached: true` 建组，组长 pid==pgid） | process.ts:34-39 | setsid 语义 |
| 组杀序列（SIGTERM → 宽限 → SIGKILL；墙钟超时与优雅关闭共用） | process.ts:47-84 | 负 pid 组寻址 |
| 组/单进程探活（signal 0，ESRCH 判死） | process.ts:90-112 | POSIX 惯例 |
| 孤儿歼灭（resume 断电收敛用） | process.ts:115-131；scheduler/resume.ts:69-77 | 同上 |
| 退出码 130/143（SIGINT/SIGTERM）映射 | cli.ts:202-226 | POSIX 惯例码 |
| stop 命令跨进程发 SIGINT | cli.ts:557 | Windows 上跨进程信号不可达 |

**三个旁路**（不走 process.ts，平台适配时易漏）：
- [src/studio/session.ts](../src/studio/session.ts):203-206 —— 构图会话轮超时只单发 SIGTERM，无 SIGKILL 升级、非组杀（与 process.ts 序列纪律不一致，属现存不一致而非纯平台问题）；
- [src/web/spawn.ts](../src/web/spawn.ts):37 —— detached spawn CLI 子进程（设计上故意成为孤儿、不依赖组杀，可移植；但全仓所有 spawn 均未设 `windowsHide`）；
- cli.ts:557（上述 SIGINT）。

**IPC**：节点代理协议（docs/node-protocol.md）下行信道是 unix domain socket 文件路径：
- 路径决策（Linux sun_path 108 字符上限，>100 回落 `os.tmpdir()`）：scheduler/loop.ts:807-815；
- supervisor 侧 connect（预算软着陆 inject/cancel）：scheduler/budget.ts:29-60；
- 插件侧 listen + 残留 unlink + EINVAL 降级：packages/node-plugin/src/index.ts:126-171；FAKE 桩同型实现 src/fake/node.ts:127-179 —— 同一协议物理层共三处实现。
- 上行信道是文件 NDJSON（`NODE_AGENT_EVENTS_FILE`），完全可移植。

**正面事实（2026-09-11 修订）**：~~无任何 /proc 读取~~——ADR-019（晚于本文调研）引入 `procStartMs` 读 `/proc/<pid>/stat` + `/proc/stat`（process.ts:120-134），Windows 上恒 null → supervisor 三态落 unknown（活 run 呈现 stopped-unknown），进刀 C C2 可移植化（supervisor 起始时刻入锁，全平台消 /proc）；无 fs.watch 不变（全部增量读为 200-500ms 轮询 + 字节偏移尾读，当初为规避 WSL inotify 不可靠，客观上成为跨平台正面资产）。

### 1.3 呈现与边界面（路径处理，Windows 全断、macOS 安全）

| 耦合点 | 位置 | 影响 |
|---|---|---|
| PATH 按 `':'` 切分解析 | graph/validate.ts:23（图环境检查）、gc.ts:253（docker 探测） | Windows 上 PATH 用 `';'`，环境检查恒 false → 图全被拒 |
| 同功能三种写法并存 | 上述两处 vs nodespec/dshmodels.ts:43（已正确用 `path.delimiter`） | 三处互不知晓，属现存不一致 |
| 裸名 spawn/execFile（`dsh`/`gh`/`pnpm`） | scheduler/exec.ts:24、cli.ts:1075、nodespec/profile.ts:81 | Windows 上 npm 装的是 `.cmd` shim，无 shell 的 execFile 解析不到（需 PATHEXT 处理） |
| `startsWith('/')` 判绝对/本地路径 | web/server.ts:410,433（API 校验）、repo/integration.ts:280（remote 追链）、nodespec/dshmodels.ts:53、web/ui/addProject.ts:35 | Windows 盘符路径被 400 拒绝 → web 添加项目全断 |
| `split('/').pop()` 提取项目 slug | repo/project.ts:34、web/ui/addProject.ts:61（两处重复实现） | Windows 路径得到整串含 `':'` 作目录名，创建失败 |
| 手工 `slice('file://'.length)` 剥 file URL | repo/integration.ts:279、web/server.ts:666 | 应换 `fileURLToPath` |
| realpath 后按 `/` 逐级上溯找包根 | nodespec/dshmodels.ts:53-64 | Windows 反斜杠路径上溯恒失败 → 模型目录聚合静默降级（2026-09-13 已修，§8.63：实测真因是 npm shim 脚本副本非符号链接、realpath 停在 shim 本体；定位收口 pathenv.commandEntryCandidates 后聚合恢复） |
| `$DSH_HOME ?? ~/.dsh` 三处重复实现 | nodespec/dshmodels.ts:33-35、nodespec/profile.ts:15-17、web/dshsessions-io.ts:23-25 | 改动需三处同步 |
| 字符串拼 `/`（src 内唯一非 join 拼接） | web/modelenv.ts:30 | 混合分隔符，字符串对账失真 |
| slug 未滤 Windows 非法字符/保留名 | repo/project.ts:31-41 | 源目录名含空格/`:`/CON 等时 home 目录创建失败 |
| 大小写不敏感文件系统无处理 | graph/resolve.ts:30-44 | Windows/macOS 默认卷上同名不同 case 的注册图互相遮蔽不报歧义 |

### 1.4 工程面（构建/测试/CI/技能文档，POSIX-only）

- package.json scripts：build 前缀已改 `node -e fs.rmSync`、test 引号形态已调（P0-7）；**残余**：`--banner:js` 单引号包参（Windows 原生 `npm run build` 实测炸于此，cmd 不认单引号）——由 WSL 编译定案覆盖不修（implementation §8.60）；
- 测试夹具：6 处 `#!/bin/sh` + `chmod 0o755` 可执行假体（假 dsh/假 gh，test/helpers.ts:29-34 等）、PATH 用 `':'` 前插、14 处 `/tmp/...` 绝对路径断言、`spawn('sleep')`、`process.kill(-pid, 0)` 组死断言——**测试套件整体 POSIX-only**；
- CI：两个 workflow 全 `ubuntu-latest`（作为 CI 环境自洽，无碍）；
- .dsh/skills/start-web-ui.md：运维验收手法全 Unix（pkill/pgrep/ss/ln -s/zstdgrep）。

### 1.5 外部工具链（调用形态自身可移植）

git（≥2.34，唯一出口 repo/git.ts，execFile 无 shell、单 argv 传参，含空格/中文路径安全）、gh、docker、pnpm 均有 Windows/macOS 版本，各调用点有诚实降级。细节差异：git.ts:71 的 `killedSignal: 'SIGTERM'` 超时杀在 Windows 走 TerminateProcess（语义可接受）；`status --porcelain` 与 `worktree list --porcelain` 未关 `core.quotepath`（repo/artifacts/materialize.ts:18-19 的 ls-tree 已关，是仓内正面样板，三处未对齐——中文路径带引号失真，属现存小 bug 不只是平台问题）。

---

## 2. 上游事实修正：R6 的"前置阻塞"论据失效

**implementation.md §8.21-3（R6，2026-09-03 定稿）记载："dsh 上游（0.1.1-rc.2）沙箱后端 bwrap/Landlock/Seatbelt/fs-fence 全部无 Windows 方言——前置阻塞"。经源码调研与本机实装核查，此认定已过时：**

1. **dsh 的 Windows 沙箱后端已存在**：`packages/sandbox/sandbox-windows-acl`（受限令牌 + DACL 方案，koffi FFI 直调 Win32）。上游设计笔记显示该后端于 **2026-08-08 落地**——早于 R6 定稿日期（2026-09-03）。旧认知有真实来源：dsh 2026-07-06 的原始沙箱决策确实把 win32 链留空（降级 danger-full-access），2026-08-08 的后续决策补上了它；
2. **本机实装核实**（2026-09-11）：WSL 内 npm 树中 `@deepseek-ai/dsh-sandbox-local@0.1.0-rc.7` 的构建产物含 `PLATFORM_CHAINS = { linux: ['bwrap','landlock'], darwin: ['seatbelt'], win32: ['windows-acl'] }`，且 `dsh-sandbox-windows-acl@0.1.0-rc.7` 同树在列；
3. **Windows 在 dsh 是一等公民**：有 Wine 阻断 CI + 自有原生 Windows runner 双轨测试，pwsh 工具栈替代 bash。

**保留项核验结果（2026-09-11，P1 文档刀；实测底账 implementation.md §8.58）**：
- windows-acl 强制级别 `partial` 影响评估：**仍开放，进刀 C C0 ADR 正式评估**（预期影响有限的论据按 §8.18 翻案后记更新口径——git 信道节点沙箱已收敛为 `--add-dir` 精确白名单且白名单覆盖 git 元数据写，主链路在白名单内自足，不再以「env 注入绕过沙箱」为论据；白名单 × windows-acl 方言交互如实待实测）；
- preset × bash/pwsh 门控：**已核验，零改造**——只读型（arch/req-analyst）自 M3 起同关 `tool-bash`+`tool-pwsh`，执行型不动 `tool-pwsh`（Windows 上放行 pwsh 等价物），与上游 `dsh-base/cordis.patch.yml` win32 门控（`tool-bash` disabled on win32 / `tool-pwsh` disabled unless win32）吻合；
- 版本对账：**已对账**——历史记载 0.1.1-rc.2（T3.1 时代）/ 0.1.0-rc.7（本文调研时）均为当时事实，现行实装 `@deepseek-ai/dsh@0.1.5-rc.1`（子包 0.1.5-rc.2，含 sandbox-windows-acl / pwsh-sandbox 在列），后续以实装为准。

**对平台矩阵的影响**：

| 平台 | R6 时判断 | 本文名义下判断 |
|---|---|---|
| Linux / WSL2 | supported | 不变 |
| macOS 原生 | 未评估 | **收口补完级**：进程组/信号/unix socket/轮询全部成立（socket 路径上限 104 已被现有 100 字符护栏兼容），dsh 沙箱有 Seatbelt 后端；剩余工作 ≈ 词汇统一收尾 + 测试桩跨平台化 + 真跑验证 |
| Windows 原生 | 前置阻塞（等上游） | **已立项（2026-09-11 D-C 拍板）**：上游阻塞解除 + 保证链实测成立（FAKE e2e delivered）+ 断裂面全量定位（implementation §8.58）+ 两项核验清零（preset 零改造 / 版本对账毕）；剩余 = 刀 A 坦白化降级 → 刀 C 执法方言（§5 P2） |

---

## 3. 上游 dsh 的适配做法（成熟参考）

dsh（deepseek-harness，本项目的节点执行体上游）对多平台已有生产级工程方案。其核心做法五条，本文按"借鉴/不借鉴"标注取舍——取舍理由统一为一条：**orchestra 是薄运行时（复杂性预算：产品层新机制零预算），平台适配的支出必须与"平台成为真实目标"的时机绑定，不为不存在的基座预付抽象**。

| # | dsh 做法 | 概要 | orchestra 取舍 |
|---|---|---|---|
| 1 | 能力缝隙（capability seam） | 接口定义在抽象包（如 `SubprocessRuntime` 仅 3 原语），实现分包（本地/沙箱/远程同接口替换） | **不采用多包结构**；采用其单文件版——即 process.ts 已有的"词汇表收口"模式，扩展到路径/PATH 词汇即可 |
| 2 | 平台静态分链 + 多候选才探测 + fail-closed + 诚实分级 | 一张 `PLATFORM_CHAINS` 单表集中全部平台分支；单候选平台零探测、多候选才探测仲裁；全部失败抛错绝不静默裸跑；每后端报告 `enforcement: full \| partial`（能力分级是后端必须报告的事实） | **借鉴语义**：orchestra 的平台方言选择照此形状（单表、fail-closed、降级如实上报不假装等价） |
| 3 | 平台分支可测试性 | 每个平台分支配 `internals.platform` 注入接缝（任何宿主可测任何平台分支）；分平台用例用 `it.skipIf(process.platform === ...)`；CI 双轨 | **借鉴前两条**；CI 双轨不建（多平台 CI 矩阵是 dsh 作为最终用户桌面工具的产品成本，orchestra 到平台立项时再议） |
| 4 | 路径身份收口 | 路径键为不透明类型（消费者无入口手解析）；绝对路径一律 `path.isAbsolute`；包含判定用 `relative() + '..'${sep}' + isAbsolute` 三判；file URL 产出/消费收口 `pathToFileURL`/`fileURLToPath` | **借鉴**：对齐 orchestra 既有"登记时刻即信任边界"原则——路径在进入系统的入口归一，内部流通规范形 |
| 5 | IPC 零平台载体 | 子进程控制走 stdio 上的换行分隔 JSON-RPC（全平台零方言），关闭 stdin（EOF）即优雅关闭第一级；浏览器面走回环 HTTP/WS。全仓无 unix socket / named pipe | **作为候选方案保留**：Windows 立项时 ctrl.sock 物理层在"named pipe vs stdio JSON-RPC"间决策（§6 D-D） |

另有可整体搬用的成熟件：PATH 解析（`path.delimiter` + Windows PATHEXT 展开 + 环境键大小写不敏感查找，约 100 行自制实现）；有界关闭控制器（首信号优雅、次信号立即强退、5s 上限）；进程树管理的工程细节（树存活守"树"不守直子、首次确认消失即永不再信令的 pid 复用边界、直子退出后管道排水宽限）。

---

## 4. 适配方案：架构定型

1. **保证链不动**。OS 是执行基座，不是保证链成员；适配 = 基座替换，制品契约/git/events fold/图数据零改动（§1.1 已验证现状如此）。
2. **词汇表收口**：每类 OS 能力一个唯一定义点（process.ts 先例；P0 扩展到路径与 PATH 词汇）。收口的含义是"平台词汇的唯一定义处"，不是接口层——第一个 `process.platform` 分支的出现必须伴随 ADR，且分支的合法居所只在词汇表模块内部。
3. **能力探测**：平台事实在边界采为事实（如沙箱后端可用性、传输层可用性），不做散落的静态分支。
4. **诚实降级**：能力缺失时降级执行 + 事实记录进事件/报告（沿用黑盒完备回退与"缺 docker 跳过并说明"的既有纪律）。**降级矩阵是复杂度的封顶机制**——每项能力声明 full/partial/不支持，可拒绝、可降级、有文档边界，避免"全有或全无"的承诺膨胀。
5. **不做清单**（复杂性预算裁决）：不建接口包+平台实现包的多包抽象层；不引入 FFI/native 依赖；不建多平台 CI 矩阵；不在平台立项前写任何第二方言代码。

---

## 5. 适配方案：三阶段任务

### P0 · 词汇收口刀（与"适配哪个平台"无关，纯修 bug 与去重，全程离线可回归）——已落地（2026-09-11，PR #56 `fix/os-vocab-unify`：新增 src/pathenv.ts 与 src/slug.ts 收口点 + 七项全数落地；334 套件 331 绿 + 1 个已对照 pristine main 的环境性失败 + build/dist-smoke 绿）

| # | 任务 | 现状 → 动作 |
|---|---|---|
| 1 | PATH 解析统一 | validate.ts:23 / gc.ts:253 的 `split(':')` → `path.delimiter`；与 dshmodels.ts:43 三处合一为单函数 |
| 2 | 绝对路径判定统一 | `startsWith('/')` ×5 → `path.isAbsolute` |
| 3 | file URL 剥离 | 手工 slice ×2 → `fileURLToPath` |
| 4 | `$DSH_HOME` 解析合一 | 三处重复 → 单函数 |
| 5 | slug 提取合一 | project.ts / addProject.ts 两处重复 → 单函数（并滤 Windows 非法字符，行为变化仅限当前报错的路径形态） |
| 6 | studio 超时对齐序列纪律 | session.ts 单发 SIGTERM → 补 SIGKILL 升级（修现存不一致） |
| 7 | 构建脚本跨平台 | `rm -rf` → `node -e fs.rmSync`；test 脚本引号形态调整（2026-09-12 补完标记：banner 引号残项经 WSL 编译定案免修，§8.60） |

### P1 · 文档与事实修正（docs-first）——已落地（2026-09-11，分支 `docs/r6-revision`：§8.21-3 修订标记 + R6 行更新 + §8.58 实测底账 + 本文件同步增补；任务 4 移入刀 C C0——ADR 框架内容取决于 D-C 选向，现已定 Windows）

| # | 任务 | 结果 |
|---|---|---|
| 1 | 修订 implementation.md §8.21-3（R6）：Windows 前置阻塞论据失效，附 §2 证据 | 落地（R6 风险行同步） |
| 2 | dsh 版本对账（0.1.1-rc.2 vs 实装 0.1.0-rc.7），统一记载口径 | 落地（再对账至 0.1.5-rc.1） |
| 3 | preset × bash/pwsh 门控核验：读各 preset node.patch.yml 与 dsh win32 工具行的引用关系（Windows 立项硬前置） | 落地（零改造，§2 保留项） |
| 4 | 多 OS 适配 ADR 框架起草（含降级矩阵草案） | 移入刀 C C0（随 Windows 立项 ADR） |

### P2 · 平台立项（D-C 已拍板：Windows，2026-09-11）

- **刀 A `fix/honest-degrade` 坦白化降级（先行，平台无关净收益）——已落地（2026-09-11，分支 `fix/honest-degrade`：能力探测判别式双向实证 + probeGroup 三态 + delivered + enforcement_gap 三通道；WSL 356/355 绿[唯一红 = 环境性，pristine main 同红] + Windows 定向 enforcement 6/6；实测结论 implementation §8.59）**：组寻址能力探测（牺牲品子进程一发 + 运行期缓存——§4.3 能力探测形态，零静态分支）+ probeGroup 三态（能力缺席返 unknown，"证不出死不标 orphan"，消费面对齐 ADR-019 三态词表）+ BudgetGuard 投递结果进事件载荷（Linux 插件 listen 降级时同 bug）+ kill/terminate/ensureGroupDead 能力缺席落事件（区分竞态 ESRCH 与能力缺席）。验收 = Linux 全量回归零变化 + Windows FAKE 读面诚实（stopped-unknown / delivered:false / 超时不可执法有事件）。
- **刀 C `feat/win32-enforcement` Windows 执法方言——**已落地（2026-09-12，implementation §8.62：Windows 串行全量 368/368 + WSL 368/368 双平台绿；真模型冒烟 = 用户真实使用 run delivered + gap=0；C0–C4 全数落地，弹窗/conhost 税/shim 直启/detached 根因四连修见 §8.62-2）**。C0 定稿（ADR-020 + §6.15）：C0 立项 ADR——全仓第一个 `process.platform` 分支合法性（居所收口词汇表模块）+ 降级矩阵（组杀 taskkill /T best-effort 起步、Job Object 硬保证为后续方言；windows-acl partial 影响正式评估）+ named pipe 细节（pipe 名生成、跳过 unlink 残留清理、108 护栏 POSIX-only 化）；C1 dsh spawn 解析（.cmd/PATHEXT，收口 pathenv.ts）；C2 procStartMs 可移植化（supervisor 起始时刻入锁，全平台消 /proc）；C3 named pipe 下行；C4 测试面跨平台化（夹具 sh→node 脚本、`/tmp` 清零、组断言按能力对齐/skipIf、run-stop 挂死修复，干净 cmd 矩阵验收）。gate = Windows 原生 FAKE 全链 + 离线矩阵绿 + 真模型冒烟（2026-09-12 拍板纳入，真跑前置 = C1）。
- **macOS 刀**：挂起（D-C 拍板 Windows 优先）；测试桩跨平台化（C4）与事件词汇语义归一等件随刀 C 共享沉淀，macOS 重启时复用。

---

## 6. 开放决策（待拍板）

| # | 决策 | 结果 |
|---|---|---|
| D-A | P0 是否启动 | 已落地（2026-09-11，PR #56）：pathenv/slug 收口点 + 七项任务，验收 grep 清零，零回归 |
| D-B | P1 是否启动 | 已落地（2026-09-11，`docs/r6-revision`）：四项全落（任务 4 移刀 C C0），另收编 Windows 原生实测与 D-C/D-D 拍板记录 |
| D-C | 平台优先级（macOS 先 / 直接 Windows / 挂起等触发） | **已拍板（2026-09-11，用户）：直接 Windows**——原建议 macOS 先的前提已变：本机即 Windows 原生开发、FAKE 已通、断裂面收敛已定位，"挂起等真实用户信号"条件事实上已出现；macOS 挂起 |
| D-D | ctrl.sock 下行物理层（Windows 立项时决） | **stdio JSON-RPC 已否决（2026-09-11，用户）**：穿宿主——信道存活性依赖"dsh headless 不读 stdin / EOF 即关机"宿主内部知识（违反 node-protocol 组合公理"互不内嵌对方内部知识"），且 `stdio:'ignore'`→`'pipe'` 夹带生命周期语义改写（supervisor 崩溃 = 管道 EOF = 按宿主惯例给节点发关机信号，动 resume/孤儿收敛已定稿设计，单此一条即出局）；**named pipe 为定向候选**（与 unix socket 同抽象两实现：内核中介 + 名字会合 + 可靠有序全双工字节流，Node net 同 API，协议词汇零改动），细则随刀 C C0 ADR |
| D-E | 分支安排 | P0 = `fix/os-vocab-unify`（已并）、P1 = `docs/r6-revision`（本刀）、刀 A = `fix/honest-degrade`（下一轮）、刀 C = `feat/win32-enforcement` |

---

## 7. 验收口径

- P0：全量测试零回归（334 基线）；各收口点无散布复写（grep 可验：`split(':')` PATH 解析、`startsWith('/')` 绝对路径判定清零）；✓
- P1：implementation.md 修订合入 + 版本口径统一；✓（2026-09-11）
- 刀 A：Linux 全量回归零变化 + Windows FAKE 读面诚实（stopped-unknown / `delivered:false` / 超时不可执法有事件）；
- 刀 C：立项 ADR 定稿（含降级矩阵）→ 实施 → 干净 cmd 环境离线矩阵绿 + FAKE 全链 + 真机冒烟（真模型消耗按 roadmap 授权点纪律）。

---

*文档版本：v0.6（2026-09-13——§1.3 包根上溯断裂面修复（§8.63，win32 模型目录聚合恢复）；v0.5：刀 C 全量落地收口（§8.62）；v0.4：C0 定稿：ADR-020 入库 + 墙钟收尾段/真模型冒烟拍板 + roadmap R6 行同步；v0.3：P0/P1 落地；Windows 原生实测入库（implementation §8.58）；D-C 拍板直接 Windows、D-D stdio 否决（named pipe 定向）；任务分刀刀 A/刀 C 见 §5 P2。v0.2：盘点与上游事实核查完成 + P0 落地 [PR #56](https://github.com/yiwufen/dsh-orchestra/pull/56)）。*
