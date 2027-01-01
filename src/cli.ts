#!/usr/bin/env node
/**
 * 命令入口（implementation §7 命令面：init / presets install / run / resume / revise / confirm / status /
 * report / fetch / merge / pr（M25 交付出口，ADR-015）/ gc / graphs（M21 图注册处）/ web）。
 * 手写 argv 解析，零依赖；run 经 runGraph，status = 纯 fold 展示（T2.5），
 * resume = 重放 + 孤儿收敛（T4.2），report = 纯读侧文案（T4.3），
 * confirm = 人工门禁放行/显式放弃（v4，ADR-009）。
 */
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, join, dirname, resolve } from 'node:path';
import { defaultHome, initProject, syncMirror, classifySource } from './repo/project.ts';
import { git, gitOk, identityArgs, GitError } from './repo/git.ts';
import { assertRefComponent, revParse } from './repo/refs.ts';
import { loadRegistry, type Registry } from './nodespec/registry.ts';
import { installPresets, missingNodePatch, agentBaseModel, renderAgentDefaultModelPatch, repoPresetsDir } from './nodespec/install.ts';
import {
  catalogIds,
  readModelCatalog,
  dshVersionInfo,
  dshEnvIssues,
  describeDshEnvIssues,
  profilePatchPath,
  readProfilePatch,
  findPiAiDataDir,
  syncProviderConfigFromProfiles,
} from './nodespec/dshmodels.ts';
import { getRuntime, parseRuntimeId, involvedRuntimes, effectiveNodeRuntime, type RuntimeId } from './nodespec/runtime.ts';
import { codexLoggedIn } from './nodespec/codexmodels.ts';
import { agyLoggedIn } from './nodespec/agymodels.ts';
import { setupOrchestraProfile, credentialFile, orchestraProfileDir } from './nodespec/profile.ts';
import { gcWorktrees, gcRefs, gcCache, gcImages } from './gc.ts';
import { loadGraph, type FrozenGraph } from './graph/loader.ts';
import { builtinGraphNames, loadNamedGraph, loadNamedGraphSource, registeredGraphDir, graphCatalog, type GraphSource } from './graph/resolve.ts';
import { parseGraph } from './graph/schema.ts';
import { builtinGraphDir } from './graph/locations.ts';
import { checkDaemonsAlive } from './graph/validate.ts';
import { artifactsRef, inputRef } from './repo/refs.ts';
import { readGraphVersion, readGraphVersionText } from './repo/graphs.ts';
import { runGraph, abortRun, genRunId, type RunResult } from './scheduler/loop.ts';
import { resumeRun } from './scheduler/resume.ts';
import {
  checkRuntimeTarget,
  describeParamDelta,
  drainParamRequests,
  hasAnyParam,
  paramResultPath,
  readParamResult,
  writeParamRequest,
  type ParamRevisionResult,
} from './scheduler/params.ts';
import { mergeNodeParams, type NodeParamSet, type NodeParamDelta } from './events/fold.ts';
import { reopenTargets } from './scheduler/reopen.ts';
import { currentRevision, graphAdoptionPending } from './scheduler/revision.ts';
import { acquireRunLock, readRunLock } from './scheduler/runlock.ts';
import { awaitPidExit, graphNodePermissionMode, probePid, requestSupervisorStop } from './scheduler/process.ts';
import { resolveExecutable, spawnPlan } from './pathenv.ts';
import { githubSlug } from './repo/integration.ts';
import { groupPidsOf, localLiveness, reconcile, runView } from './report/reconcile.ts';
import { fmtTokens } from './scheduler/nodeevents.ts';
import { EventLog } from './events/log.ts';
import { fold, type FoldState } from './events/fold.ts';
import { buildRunReport } from './report/run.ts';
import { summarizeUsage, unrecordedModel, usageBreakdownLines } from './report/usage.ts';
import { collectRunVerdicts, runGraphNodeNames } from './report/verdicts.ts';
import { createTaskInput, readTaskInput } from './repo/task-input.ts';
import { isNativeImage, MAX_TASK_CHARS, validateTaskText } from './task-input/contract.ts';

interface Args {
  flags: Map<string, string>;
  /** 可重复 flag（首期仅 --attach）保留全部值；flags 仍保持旧版末值语义。 */
  repeated: Map<string, string[]>;
  positional: string[];
}

function parseArgs(argv: readonly string[]): Args {
  const flags = new Map<string, string>();
  const repeated = new Map<string, string[]>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key.startsWith('node-runtime=') || (key === 'node-runtime' && flags.has(key))) {
        throw new Error('请使用一次 --node-runtime <node>=<runtime>[,...]，多个节点用逗号分隔');
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        if (key === 'attach') repeated.set(key, [...(repeated.get(key) ?? []), next]);
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, 'true');
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, repeated, positional };
}

/** --graph 取文件路径（存在即加载）或图名（注册处 → 内置 双目录解析，走同一 loader——图是数据） */
function loadGraphArg(nameOrPath: string, registry: Registry, home: string): GraphSource {
  if (existsSync(nameOrPath)) {
    const text = readFileSync(nameOrPath, 'utf8');
    return { graph: loadGraph(text, registry, { ctx: nameOrPath }), text, source: nameOrPath };
  }
  return loadNamedGraphSource(nameOrPath, registry, home);
}

interface CurrentGraph {
  graph: FrozenGraph;
  /** 仅存档或采纳制品中的原文可用于补齐历史版本。 */
  text?: string;
  historicalText: boolean;
  source: string;
  unavailable?: boolean;
}

/** 当前图只从历史事实回读；resume --graph 的候选图不在此函数中解析。 */
async function resolveRunGraph(
  repoDir: string,
  runId: string,
  state: FoldState,
  registry: Registry,
  home: string,
): Promise<CurrentGraph> {
  const archived = await readGraphVersion(repoDir, runId, registry, currentRevision(state));
  // composer 的 r1 存档先于 graph_adopted 落盘；该窗口内仍须回到规划图完成采纳事件。
  const adoptionPending =
    archived !== null &&
    graphAdoptionPending(state, {
      rev: archived.rev,
      graphId: archived.graph.id,
      nodeNames: archived.graph.nodes.map((n) => n.name),
    });
  if (archived !== null && !adoptionPending) {
    return { graph: archived.graph, text: archived.text, historicalText: true, source: `run 图存档 ${archived.path}` };
  }
  if (state.adopted) {
    const content = await git(['show', `${artifactsRef(runId)}:${state.adopted.path}`], { gitDir: repoDir });
    return {
      graph: loadGraph(content, registry, { ctx: `采纳图制品 ${state.adopted.path}` }),
      text: content,
      historicalText: true,
      source: `采纳图制品 ${state.adopted.path}`,
    };
  }
  try {
    const named = loadNamedGraphSource(state.run!.graph, registry, home);
    return { graph: named.graph, text: named.text, historicalText: false, source: named.source };
  } catch (e: unknown) {
    throw new Error(
      `run '${runId}' used graph '${state.run!.graph}' which is neither archived, adopted, registered nor builtin; ` +
        `register the file ('graphs register <file.yml>') to enable id lookup and plain resume, ` +
        `or pass --graph <name|path> to submit it as a graph revision (ADR-037) (${(e as Error).message})`,
    );
  }
}

/** --budget（v5，ADR-010 决策 3）：run 级预算 tokens——仅 composer 输入事实，不执法 */
function parseBudget(raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`--budget 须为正整数 token 数（得到 '${raw}'）`);
  return n;
}

/** --inject coding=contract-missing,testing=red-first@2 → { coding: 'contract-missing', ... }（仅 --fake 下生效） */
function parseInject(spec: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=([a-z0-9@-]+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --inject spec '${part}' (expect node=mode)`);
    out[m[1]!] = m[2]!;
  }
  return out;
}

function parseNodeRuntimes(spec: string): Record<string, RuntimeId> {
  const out: Record<string, RuntimeId> = {};
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=(.+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --node-runtime spec '${part}' (expect node=runtime)`);
    const runtime = parseRuntimeId(m[2]!);
    if (Object.hasOwn(out, m[1]!)) throw new Error(`--node-runtime duplicate node '${m[1]}'`);
    out[m[1]!] = runtime;
  }
  return out;
}

/** --node-model coder=zai-coding-cn/glm-4.7 → { coder: 'zai-coding-cn/glm-4.7', ... }
 *  （ADR-016 修订二：值 = <provider>/<型号> 复合，值域 = dsh 环境聚合目录；仅显式 --graph 可用） */
function parseNodeModels(spec: string, runtimeOf: (node: string) => RuntimeId): Record<string, string> {
  const out: Record<string, string> = {};
  const cache = new Map<RuntimeId, readonly string[]>();
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=(.+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --node-model spec '${part}' (expect node=provider/model)`);
    const runtime = runtimeOf(m[1]!);
    const known = cache.get(runtime) ?? catalogIds(getRuntime(runtime).modelCatalog());
    cache.set(runtime, known);
    const model = m[2]!;
    if (!known.includes(model)) {
      throw new Error(
        `--node-model 未知模型 '${model}'（节点 ${m[1]}，运行时 ${runtime}，值域 = <provider>/<型号>，已知：${known.join(', ')}）`,
      );
    }
    if (Object.hasOwn(out, m[1]!)) throw new Error(`--node-model duplicate node '${m[1]}'`);
    out[m[1]!] = model;
  }
  return out;
}

/** --node-effort coder=off,testing=max → { coder: 'off', ... }（ADR-016 修订：思考深度，dsh reasoningEffort 词汇） */
function parseNodeEfforts(spec: string, runtimeOf: (node: string) => RuntimeId): Record<string, string> {
  const out: Record<string, string> = {};
  const cache = new Map<RuntimeId, readonly string[]>();
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=([a-z0-9-]+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --node-effort spec '${part}' (expect node=effort)`);
    const runtime = runtimeOf(m[1]!);
    const efforts = cache.get(runtime) ?? getRuntime(runtime).efforts();
    cache.set(runtime, efforts);
    const effort = m[2]!;
    if (!efforts.includes(effort)) {
      throw new Error(`--node-effort 未知思考深度 '${effort}'（节点 ${m[1]}，运行时 ${runtime}，已知：${efforts.join(', ')}）`);
    }
    out[m[1]!] = effort;
  }
  return out;
}

/** --node-time coder=3600,testing=1800 → { coder: 3600 }（ADR-016 修订三：覆盖 wall_clock_s，正整数秒） */
function parseNodeTimes(spec: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=([0-9]+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --node-time spec '${part}' (expect node=seconds)`);
    const n = Number(m[2]!);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`--node-time 须为正整数秒数（得到 '${part}'）`);
    out[m[1]!] = n;
  }
  return out;
}

/** --node-budget coder=1200000 → { coder: 1200000 }（ADR-016：只覆盖 max_tokens） */
function parseNodeBudgets(spec: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=([0-9]+)$/.exec(part.trim());
    if (!m) throw new Error(`bad --node-budget spec '${part}' (expect node=tokens)`);
    const n = Number(m[2]!);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`--node-budget 须为正整数 token 数（得到 '${part}'）`);
    out[m[1]!] = n;
  }
  return out;
}

/** 修订语义的 `--node-*` 解析（ADR-038）：`node=`（空值）= 清除该节点该项覆盖，其余项交给发起期同一解析器
 *  校验值域——清除不经过值域（回退到默认无需目录事实） */
function parseWithClear<T extends string | number>(spec: string, parse: (s: string) => Record<string, T>): Record<string, T | null> {
  const out: Record<string, T | null> = {};
  const rest: string[] = [];
  for (const part of spec.split(',')) {
    const m = /^([a-z0-9-]+)=$/.exec(part.trim());
    if (m) {
      if (Object.hasOwn(out, m[1]!)) throw new Error(`duplicate node '${m[1]}'`);
      out[m[1]!] = null;
    } else rest.push(part.trim());
  }
  if (rest.length > 0) {
    for (const [node, value] of Object.entries(parse(rest.join(',')))) {
      if (Object.hasOwn(out, node)) throw new Error(`duplicate node '${node}'`);
      out[node] = value;
    }
  }
  return out;
}

/** `--node-runtime/--node-model/--node-effort/--node-budget/--node-time` → 修订增量（ADR-038：revise 与 resume --node-* 共用；
 *  `node=` = 清除；值域按运行时目录校验，节点名由消费侧按当前图校验） */
function parseNodeParams(args: Args, runtime: RuntimeId, current: NodeParamSet): NodeParamDelta {
  const raw = args.flags.get('node-runtime');
  const nodeRuntimes = raw === undefined ? undefined : parseWithClear(raw, parseNodeRuntimes);
  const next = mergeNodeParams(current, { nodeRuntimes });
  const runtimeOf = (node: string) => effectiveNodeRuntime(runtime, next, node);
  const modelArg = args.flags.get('node-model');
  const effortArg = args.flags.get('node-effort');
  const budgetArg = args.flags.get('node-budget');
  const timeArg = args.flags.get('node-time');
  return {
    ...(nodeRuntimes && { nodeRuntimes }),
    ...(modelArg !== undefined ? { nodeModels: parseWithClear(modelArg, (s) => parseNodeModels(s, runtimeOf)) } : {}),
    ...(effortArg !== undefined ? { nodeEfforts: parseWithClear(effortArg, (s) => parseNodeEfforts(s, runtimeOf)) } : {}),
    ...(budgetArg !== undefined ? { nodeBudgets: parseWithClear(budgetArg, parseNodeBudgets) } : {}),
    ...(timeArg !== undefined ? { nodeTimes: parseWithClear(timeArg, parseNodeTimes) } : {}),
  };
}

/** --fake / --inject → fake 选项；注入仅 fake 模式下有意义 */
function parseFake(args: Args): { behaviors: Record<string, string> } | null {
  const inject = args.flags.get('inject');
  if (inject !== undefined && !args.flags.has('fake')) {
    throw new Error('--inject requires --fake');
  }
  return args.flags.has('fake') ? { behaviors: inject ? parseInject(inject) : {} } : null;
}

function nodePermissionWarning(): string | undefined {
  const mode = graphNodePermissionMode();
  if (mode) return `Windows 所有真实任务节点将请求 ${mode}，可用当前账户权限修改工作区外的文件。仅运行可信任务。`;
}

function describeRuntime(runtime: RuntimeId, names: string, noPlugin: boolean): void {
  const { enhanced, version } = checkRuntimeTarget(runtime, names, { noPlugin });
  if (runtime === 'codex') {
    if (version === null) process.stderr.write('警告: 已找到 codex 命令，但无法核实版本。\n');
    // 登录态只作发起处提示（不读密钥、不代登录）——与 web 预检同口径
    if (!codexLoggedIn()) process.stderr.write('警告: codex 未登录（codex login status 未通过）——发起前先 codex login\n');
    // 目录为空 = 无 isDefault 可钉（节点型号交 Codex 自身配置，能力校验亦无事实源）——发起处如实提示，与 models 同口径
    if (getRuntime('codex').modelCatalog().groups.length === 0) {
      process.stderr.write('警告: codex 模型目录为空（app-server 不可达或未安装）——节点型号无法由 Lura 钉住，将交 Codex 自身配置的缺省型号\n');
    }
  } else if (runtime === 'agy') {
    if (version === null) process.stderr.write('警告: 已找到 agy 命令，但无法核实版本。\n');
    if (!agyLoggedIn()) process.stderr.write('警告: agy 未登录（agy login --status 未通过）——发起前先 agy login\n');
    if (getRuntime('agy').modelCatalog().groups.length === 0) {
      process.stderr.write('警告: agy 模型目录为空（agy acp / agy models 不可达或未安装）——节点型号无法由 Lura 钉住，将交 Antigravity 自身配置的缺省型号\n');
    }
  } else {
    const issues = dshEnvIssues();
    for (const issue of issues) process.stderr.write(`警告: ${describeDshEnvIssues([issue])}\n`);
  }
  const mode = enhanced
    ? `增强模式：${runtime === 'dsh' ? 'orchestra-node profile' : runtime + ' 桥接'}（节点代理协议——hello/用量/终态归因）`
    : `黑盒模式：${runtime === 'codex' ? 'codex exec' : runtime === 'agy' ? 'agy -p' : 'dsh'}（墙钟预算 + 退出码判定）`;
  process.stdout.write(`${names} · ${mode}\n`);
}

function checkRealAssets(registry: Registry, graph: FrozenGraph): void {
  for (const n of graph.nodes) {
    const patch = missingNodePatch(registry.presetDir(n.preset.id));
    if (patch !== undefined) {
      throw new Error(`preset '${n.preset.id}' missing node.patch.yml at ${patch}——该副本不完整：补齐文件，或删掉该副本目录改用随包版本（随包模板本身损坏则重装 Lura）`);
    }
  }
  const warning = nodePermissionWarning();
  if (warning) process.stderr.write(`警告：${warning}\n`);
}

/** 优雅关闭装配（implementation §4）：信号 → abort → 停派发 + SIGTERM 全部在跑进程组；
 * run 不终态，可 resume。第二次信号不再等优雅路径。 */
interface SignalRig {
  signal: AbortSignal;
  detach(): void;
  /** interrupted 时的退出码（SIGINT=130 / SIGTERM=143） */
  exitCode(): number;
  /** 已触发信号名（stop_requested 事件的记录来源；未触发 = null） */
  fired(): 'SIGINT' | 'SIGTERM' | null;
}

function attachSignal(): SignalRig {
  const ac = new AbortController();
  let signalName: 'SIGINT' | 'SIGTERM' | null = null;
  const onSignal = (name: 'SIGINT' | 'SIGTERM'): void => {
    if (signalName !== null) process.exit(130);
    signalName = name;
    ac.abort();
  };
  const onInt = (): void => onSignal('SIGINT');
  const onTerm = (): void => onSignal('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  return {
    signal: ac.signal,
    detach: () => {
      process.off('SIGINT', onInt);
      process.off('SIGTERM', onTerm);
    },
    exitCode: () => (signalName === 'SIGTERM' ? 143 : 130),
    fired: () => signalName,
  };
}

/** run/resume/confirm 共用的结果输出；返回进程退出码 */
function printResult(result: RunResult, rig: SignalRig): number {
  if (result.status === 'interrupted') {
    if (result.awaitingConfirm) {
      // 图声明的人工门禁暂停（v4，ADR-009）：预期中的暂停，非信号中止——退出码 0
      process.stdout?.write?.(`awaiting-confirm: ${result.why}\nrun: ${result.runId}\n`);
      return 0;
    }
    process.stdout?.write?.(`interrupted: ${result.why}\nrun: ${result.runId}\n`);
    return rig.exitCode();
  }
  if (result.status === 'aborted') {
    process.stdout?.write?.(`aborted: ${result.why}\nrun: ${result.runId}\n`);
    return 0;
  }
  process.stdout?.write?.(`${result.status}: ${result.why}${result.mainline ? `\nmainline: ${result.mainline}` : ''}\nrun: ${result.runId}\n`);
  return result.status === 'delivered' ? 0 : 1;
}

async function cmdRun(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const requestedRun = args.flags.get('run');
  const inputCommit = args.flags.get('input');
  const taskArg = args.flags.get('task');
  const taskFile = args.flags.get('task-file');
  if (taskArg !== undefined && taskFile !== undefined) throw new Error('--task 与 --task-file 只能提供一个');
  let task = taskArg ?? '';
  if (taskFile !== undefined) {
    if (statSync(taskFile).size > MAX_TASK_CHARS * 4) throw new Error('--task-file 超过任务文本上限');
    task = readFileSync(taskFile, 'utf8');
  }
  const attachPaths = inputCommit !== undefined ? [] : (args.repeated.get('attach') ?? []);
  if (inputCommit !== undefined && (requestedRun === undefined || taskArg !== undefined || taskFile !== undefined || args.repeated.has('attach'))) {
    throw new Error('--input 必须与 --run 同用，且不能同时提供 --task、--task-file 或 --attach');
  }
  if (requestedRun !== undefined) assertRefComponent(requestedRun);
  if (!slug || (inputCommit === undefined && task.trim().length === 0 && attachPaths.length === 0)) {
    process.stdout.write(COMMAND_HELP.run!);
    return 2;
  }
  if (inputCommit === undefined) validateTaskText(task, attachPaths.length);
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  if (!existsSync(repoDir)) {
    const source = args.flags.get('source');
    if (!source) {
      throw new Error(`project '${slug}' not initialized at ${root}; pass --source <git-url|path> or run init first`);
    }
    await initProject({ home, slug, source: { kind: 'local', path: source } });
  }

  const runId = requestedRun ?? genRunId();
  const eventsFile = join(root, 'events', `${runId}.jsonl`);
  const lock = await acquireRunLock(root, runId);
  let ownedInput: string | undefined;
  try {
    if (existsSync(eventsFile)) {
      throw new Error(`run '${runId}' already exists; --run only starts a new run`);
    }
    if (inputCommit !== undefined) {
      if (await revParse(repoDir, inputRef(runId)) !== inputCommit) {
        throw new Error('--input 与该 run 的 input ref 不一致');
      }
      ownedInput = inputCommit;
      task = (await readTaskInput(repoDir, inputCommit)).task;
    }
    if (inputCommit === undefined && requestedRun !== undefined && await revParse(repoDir, inputRef(runId)) !== null) {
      throw new Error(`run '${runId}' already has a registered snapshot; pass --input to use it`);
    }
    return await launch();
  } catch (error) {
    if (ownedInput !== undefined && !existsSync(eventsFile)) {
      try {
        await git(['update-ref', '-d', inputRef(runId), ownedInput], { gitDir: repoDir });
      } catch (cleanupError) {
        throw new Error(`${(error as Error).message}；清理输入引用 ${inputRef(runId)} 失败：${(cleanupError as Error).message}`);
      }
    }
    throw error;
  } finally {
    lock.release();
  }

  async function launch(): Promise<number> {
    // 基线（ADR-015）：先源同步再解析——--base 的分支名来自源仓库当前状态，
    // 缺省 = main（显式展示的缺省协议，不再是镜像 HEAD 的隐式快照）；rev-parse --verify 即校验，坏 ref 诚实拒绝
    const baseArg = args.flags.get('base');
    if (baseArg !== undefined && (baseArg.length === 0 || baseArg.startsWith('-'))) {
      throw new Error(`--base ${JSON.stringify(baseArg)} 无效（不能为空、不能以 - 开头）`);
    }
    await syncMirror(repoDir);
    const baseRef = baseArg ?? 'main';
    const base = await revParse(repoDir, baseRef);
    if (base === null) {
      throw new Error(
        baseArg !== undefined
          ? `--base ${baseArg} 在镜像中解析不到 commit（分支名/commit 源自源仓库，检查拼写）`
          : `镜像中解析不到 main（源仓无 main 分支或仓库为空）——传 --base <ref> 显式指定起点`,
      );
    }
    process.stdout?.write?.(`base: ${baseRef}@${base.slice(0, 10)}\n`);

    const runtime = parseRuntimeId(args.flags.get('runtime'));
    const presetsDir = args.flags.get('presets');
    // 注册表默认与 --home 同根（一个 home 一个布局）；显式 --presets 仍可指到任意目录
    const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
    // 默认路径（v5，ADR-010 决策 5）：无 --graph 时第一跳 = 内置 compose（composer 制订初始计划，
    // 两段式换图见 scheduler）；显式 --graph = 用户已决策，composer 不介入
    const graphArg = args.flags.get('graph');
    const initialGraph = graphArg !== undefined
      ? loadGraphArg(graphArg, registry, home)
      : loadNamedGraphSource('compose', registry, home);
    const graph = initialGraph.graph;
    const budgetArg = args.flags.get('budget');
    const runBudgetTokens = budgetArg !== undefined ? parseBudget(budgetArg) : undefined;
    // 节点级覆盖（ADR-016 修订三：型号/思考深度/预算/墙钟）：键 = 节名，仅显式 --graph 的 run 可用（现场构图节点未定）；
    // 记入 run_started，resume/confirm 从日志回放（续跑不重传）
    const runtimeArg = args.flags.get('node-runtime');
    const nodeModelArg = args.flags.get('node-model');
    const nodeEffortArg = args.flags.get('node-effort');
    const nodeBudgetArg = args.flags.get('node-budget');
    const nodeTimeArg = args.flags.get('node-time');
    if (
      (runtimeArg !== undefined || nodeModelArg !== undefined || nodeEffortArg !== undefined || nodeBudgetArg !== undefined || nodeTimeArg !== undefined) &&
      graphArg === undefined
    ) {
      throw new Error('--node-runtime/--node-model/--node-effort/--node-budget/--node-time 需要显式 --graph（缺省路径由 composer 现场构图，节点在发起时未定）');
    }
    const nodeRuntimes = runtimeArg !== undefined ? parseNodeRuntimes(runtimeArg) : undefined;
    const runtimeOf = (node: string) => effectiveNodeRuntime(runtime, { nodeRuntimes }, node);
    const nodeModels = nodeModelArg !== undefined ? parseNodeModels(nodeModelArg, runtimeOf) : undefined;
    const nodeEfforts = nodeEffortArg !== undefined ? parseNodeEfforts(nodeEffortArg, runtimeOf) : undefined;
    const nodeBudgets = nodeBudgetArg !== undefined ? parseNodeBudgets(nodeBudgetArg) : undefined;
    const nodeTimes = nodeTimeArg !== undefined ? parseNodeTimes(nodeTimeArg) : undefined;
    if (nodeRuntimes || nodeModels !== undefined || nodeEfforts !== undefined || nodeBudgets !== undefined || nodeTimes !== undefined) {
      const names = new Set(graph.nodes.map((n) => n.name));
      for (const map of [nodeRuntimes, nodeModels, nodeEfforts, nodeBudgets, nodeTimes] as const) {
        if (map === undefined) continue;
        for (const name of Object.keys(map)) {
          if (!names.has(name)) throw new Error(`节点覆盖引用了图中不存在的节点 '${name}'（graph ${graph.id}）`);
        }
      }
    }
    const fake = parseFake(args);
    const noPlugin = args.flags.has('no-plugin');
    if (!fake) {
      for (const id of involvedRuntimes(graph, runtime, { nodeRuntimes })) {
        const names = graph.nodes.filter(n => runtimeOf(n.name) === id).map(n => n.name);
        describeRuntime(id, names.join(', '), noPlugin);
      }
      checkRealAssets(registry, graph);
      const daemonErr = await checkDaemonsAlive(graph.nodes.map((n) => n.spec));
      if (daemonErr !== null) throw new Error(daemonErr);
    }

    if (ownedInput === undefined && (taskFile !== undefined || attachPaths.length > 0)) {
      const snapshot = await createTaskInput(repoDir, runId, task, attachPaths.map((filePath) => ({
        filePath: resolve(filePath),
        name: basename(filePath),
        mediaType: 'application/octet-stream',
      })));
      ownedInput = snapshot.commit;
    }
    const rig = attachSignal();
    let result: RunResult;
    try {
      result = await runGraph({
        runId,
        root,
        repoDir,
        base,
        graph,
        ...(graphArg !== undefined ? { graphText: initialGraph.text } : {}),
        task,
        ...(ownedInput !== undefined ? { input: ownedInput } : {}),
        jobs: args.flags.get('jobs') ? Number(args.flags.get('jobs')) : undefined,
        fake,
        home,
        presetsDir: registry.dir,
        noPlugin,
        runtime,
        nodeRuntimes,
        registry,
        ...(runBudgetTokens !== undefined ? { runBudgetTokens } : {}),
        ...(nodeModels !== undefined && Object.keys(nodeModels).length > 0 ? { nodeModels } : {}),
        ...(nodeEfforts !== undefined && Object.keys(nodeEfforts).length > 0 ? { nodeEfforts } : {}),
        ...(nodeBudgets !== undefined && Object.keys(nodeBudgets).length > 0 ? { nodeBudgets } : {}),
        ...(nodeTimes !== undefined && Object.keys(nodeTimes).length > 0 ? { nodeTimes } : {}),
        signal: rig.signal,
        stopSignalName: rig.fired,
      });
    } finally {
      rig.detach();
    }
    return printResult(result, rig);
  }
}

/** resume（T4.2）：重放 fold → 孤儿收敛 → 续跑；图优先按日志里的 graph id 回查内置，查不到要求 --graph 重传 */
async function cmdResume(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const runId = args.flags.get('run');
  if (!slug || !runId) {
    process.stdout?.write?.(COMMAND_HELP.resume!);
    return 2;
  }
  return resumeCore(args, slug, runId);
}

/**
 * resume/confirm 的执行身份（v5 T18.5）：显式 --fake >
 * run_started 记录的 fake 身份（缺省跟随——fake run 不带旗标续跑仍走桩，
 * 忘带不再以真节点跑收尾实例）> 真跑；旧日志未记录身份按真跑处理并提示。
 * 跟随态下有效身份即 fake，--inject 合法（与显式 --fake 同语义）。
 */
function resolveRunFake(
  args: Args,
  runFake: boolean | undefined,
): { behaviors: Record<string, string> } | null {
  const inject = args.flags.get('inject');
  if (args.flags.has('fake') || runFake === true) {
    if (!args.flags.has('fake')) {
      process.stdout?.write?.('fake 身份跟随：run 以 --fake 启动（run_started 记录），本次缺省以桩续跑\n');
    }
    return { behaviors: inject !== undefined ? parseInject(inject) : {} };
  }
  if (inject !== undefined) throw new Error('--inject requires --fake');
  if (runFake === undefined) {
    process.stdout?.write?.('提示：该 run 的 run_started 未记录 fake 身份（旧版本启动），按真跑处理；若原为 --fake run 请显式传 --fake\n');
  }
  return null;
}

/** resume/confirm 共用续跑体（v4，ADR-009 决策 4：崩溃恢复与放行同一条续跑路径） */
async function resumeCore(args: Args, slug: string, runId: string): Promise<number> {
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  const eventsFile = join(root, 'events', `${runId}.jsonl`);
  if (!existsSync(repoDir) || !existsSync(eventsFile)) {
    throw new Error(`no event log for run '${runId}' at ${eventsFile}`);
  }
  // run 锁（§6.11）：先锁后读——拿到锁 ⇒ 无并发写者 ⇒ 后续 fold/resumeRun 读到的必是终局
  const lock = await acquireRunLock(root, runId);
  try {
    const state = fold(new EventLog(eventsFile).readAll());
    if (!state.run) throw new Error(`event log for run '${runId}' lacks run_started; cannot resume`);

    const presetsDir = args.flags.get('presets');
    const registry = loadRegistry(presetsDir ?? join(home, 'presets'));
    const graphArg = args.flags.get('graph');
    // 候选图先独立加载；非法候选不进入收敛、归档或事件写入。
    const revision = graphArg !== undefined ? loadGraphArg(graphArg, registry, home) : undefined;
    let currentGraph: CurrentGraph;
    try {
      currentGraph = await resolveRunGraph(repoDir, runId, state, registry, home);
    } catch (e: unknown) {
      if (revision === undefined) throw e;
      currentGraph = {
        graph: revision.graph,
        historicalText: false,
        source: `旧图不可回读：${(e as Error).message}`,
        unavailable: true,
      };
    }
    const graph = revision?.graph ?? currentGraph.graph;
    const fake = resolveRunFake(args, state.run.fake);
    const noPlugin = args.flags.has('no-plugin');
    const runRuntime = state.run.runtime ?? 'dsh';
    // ADR-038：--node-* 与续跑同提交——resumeRun 在收敛后落 node_params_revised（effective 图 = 修订图 ?? 当前图）
    const nodeParams = parseNodeParams(args, runRuntime, state.nodeParams);
    const wantsParams = hasAnyParam(nodeParams);
    if (!fake && (!state.terminal || (state.terminal.status === 'failed' && args.flags.has('retry')))) {
      checkRealAssets(registry, graph);
      const daemonErr = await checkDaemonsAlive(graph.nodes.map((n) => n.spec));
      if (daemonErr !== null) throw new Error(daemonErr);
    }

    const rig = attachSignal();
    let result: RunResult;
    try {
      result = await resumeRun({
        root,
        repoDir,
        runId,
        graph: currentGraph.graph,
        ...(currentGraph.historicalText ? { graphText: currentGraph.text } : {}),
        currentGraphUnavailable: currentGraph.unavailable,
        ...(revision !== undefined
          ? { revision: { graph: revision.graph, text: revision.text, source: revision.source } }
          : {}),
        jobs: args.flags.get('jobs') ? Number(args.flags.get('jobs')) : undefined,
        fake,
        home,
        presetsDir: registry.dir,
        noPlugin,
        registry,
        retry: args.flags.has('retry'),
        ...(wantsParams ? { nodeParams } : {}),
        signal: rig.signal,
        stopSignalName: rig.fired,
      });
    } finally {
      rig.detach();
    }
    const code = printResult(result, rig);
    // ADR-038：failed run 不带 --retry 时终态不变但参数已落事件——告诉用户下一步
    if (wantsParams && result.status === 'failed' && !args.flags.has('retry')) {
      process.stdout?.write?.(`节点参数已修订：${describeParamDelta(nodeParams)}——用 resume --retry 续跑即按新参数派发\n`);
    }
    return code;
  } finally {
    lock.release();
  }
}

/**
 * confirm（v4，ADR-009 决策 4）：人工门禁放行并续跑（与 resume 同路径——deliberate 动作即确认）；
 * --abort = 显式放弃：run 终态 aborted（主动放弃 ≠ 失败），下游不再物化。
 */
async function cmdConfirm(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const runId = args.flags.get('run');
  if (!slug || !runId) {
    process.stdout?.write?.('usage: confirm --project <slug> --run <id> [--abort] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]\n');
    return 2;
  }
  if (args.flags.has('retry')) {
    throw new Error('confirm 不支持 --retry；失败 run 用 resume --retry 追加一次尝试');
  }
  if (args.flags.has('graph')) {
    throw new Error('confirm 不支持 --graph；调整 run 图只能用 resume --graph <name|path>（ADR-037）');
  }
  for (const flag of ['node-runtime', 'node-model', 'node-effort', 'node-budget', 'node-time']) {
    if (args.flags.has(flag)) {
      throw new Error(`confirm 不支持 --${flag}；调整节点参数用 revise，或随 resume --retry 一并提交（ADR-038）`);
    }
  }
  if (!args.flags.has('abort')) return resumeCore(args, slug, runId);

  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  const eventsFile = join(root, 'events', `${runId}.jsonl`);
  if (!existsSync(repoDir) || !existsSync(eventsFile)) {
    throw new Error(`no event log for run '${runId}' at ${eventsFile}`);
  }
  // run 锁（§6.11）：abort 是独立写者（run_terminal + worktree 清理），与 resume 同纪律先锁后读
  const lock = await acquireRunLock(root, runId);
  try {
    const log = new EventLog(eventsFile);
    const state = fold(log.readAll());
    if (!state.run) {
      throw new Error(`event log for run '${runId}' lacks run_started; cannot abort`);
    }
    if (state.terminal) {
      // 已终态：幂等返回既有终态（与 resume 的终态防御同语义）
      process.stdout?.write?.(`${state.terminal.status}: ${state.terminal.why}\nrun: ${runId}\n`);
      return state.terminal.status === 'delivered' ? 0 : 1;
    }
    // 放弃不执行图：不解析执行图（旧图不可回读也可放弃）
    const gate = state.gates[0];
    const why = gate
      ? `用户显式放弃（confirm --abort）：人工门禁 edge ${gate.from}->${gate.to}（${gate.on}）待确认`
      : '用户显式放弃（confirm --abort）：run 未终态';
    const result = await abortRun({ run: runId, repoDir, log, inflight: new Map() }, why);
    process.stdout?.write?.(`aborted: ${result.why}\nrun: ${result.runId}\n`);
    return 0;
  } finally {
    lock.release();
  }
}

/** 修订结果行 → 退出码：0 = 已生效，1 = 被拒绝（原因照原样打印，与 usage 报错对照同文） */
function printReviseResult(r: ParamRevisionResult): number {
  if (r.ok) {
    process.stdout?.write?.(
      `节点参数已修订（事件 #${r.seq}）：${describeParamDelta(r.delta ?? {})}；在途实例不变，下一次派发生效\n`,
    );
    return 0;
  }
  process.stdout?.write?.(`revise：${r.error ?? '未知原因'}\n`);
  return 1;
}

/** supervisor 在跑：写 run 级 mailbox 请求，按 --wait 轮询结果文件（0 = 不等） */
async function reviseViaMailbox(root: string, runId: string, params: NodeParamDelta, waitMs: number): Promise<number> {
  const req = writeParamRequest(root, runId, params, 'revise');
  process.stdout?.write?.(`已提交修订请求 ${req.requestId}（supervisor 在下一轮派发前应用）\n`);
  const deadline = Date.now() + waitMs;
  for (;;) {
    const result = readParamResult(root, runId, req.requestId);
    if (result !== null) return printReviseResult(result);
    if (Date.now() >= deadline) {
      process.stdout?.write?.(
        `仍在等待生效（${waitMs}ms 内未得结果）；结果稍后见 ${paramResultPath(root, runId, req.requestId)}\n`,
      );
      return 0;
    }
    await new Promise<void>((r) => setTimeout(r, 200));
  }
}

/**
 * revise（ADR-038）：运行中调整节点参数——只改参数，不启动也不续跑 run。
 * supervisor 活着 = 它持锁，请求经 mailbox 交给它在下一轮派发循环顶部消费（落事件、写结果）；
 * 无 supervisor = 本进程取锁后直接消费（单写者纪律：事件只能在持锁者内落）。退出码 0 = 已生效 / 仍待生效，1 = 被拒绝。
 */
async function cmdRevise(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const runId = args.flags.get('run');
  if (!slug || !runId) {
    process.stdout?.write?.(COMMAND_HELP.revise!);
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  const eventsFile = join(root, 'events', `${runId}.jsonl`);
  if (!existsSync(repoDir) || !existsSync(eventsFile)) {
    throw new Error(`no event log for run '${runId}' at ${eventsFile}`);
  }
  const log = new EventLog(eventsFile);
  const state = fold(log.readAll());
  if (!state.run) throw new Error(`event log for run '${runId}' lacks run_started; cannot revise`);
  const runtime = state.run.runtime ?? 'dsh';
  const params = parseNodeParams(args, runtime, state.nodeParams);
  if (!hasAnyParam(params)) {
    throw new Error('revise 需要至少一个 --node-runtime / --node-model / --node-effort / --node-budget / --node-time');
  }
  const waitRaw = args.flags.get('wait');
  const waitMs = waitRaw === undefined ? 10_000 : Number(waitRaw);
  if (!Number.isInteger(waitMs) || waitMs < 0) throw new Error('--wait 须为非负整数毫秒');

  // 先探活：活 supervisor 是持锁者 → mailbox；否则本进程取锁消费（死锁接管语义沿用 §6.11）
  const aliveNow = (): boolean => {
    const l = readRunLock(root, runId);
    return l !== null && probePid(l.pid);
  };
  if (aliveNow()) return reviseViaMailbox(root, runId, params, waitMs);
  let lock: Awaited<ReturnType<typeof acquireRunLock>>;
  try {
    lock = await acquireRunLock(root, runId);
  } catch (e: unknown) {
    // 探活与取锁之间 supervisor 刚起（或 pid 复用误判）：锁被活进程持有即回到 mailbox，错误方向安全
    if (aliveNow()) return reviseViaMailbox(root, runId, params, waitMs);
    throw e;
  }
  try {
    const registry = loadRegistry(args.flags.get('presets') ?? join(home, 'presets'));
    const writer = new EventLog(eventsFile);
    const locked = fold(writer.readAll());
    const current = await resolveRunGraph(repoDir, runId, locked, registry, home);
    const drain = (): ReturnType<typeof drainParamRequests> =>
      drainParamRequests({
        root, run: runId, graph: current.graph, runtime, log: writer, events: writer.readAll(),
        context: { fake: locked.run?.fake === true, noPlugin: false },
        readNativeImages: async () => locked.run?.input !== undefined &&
          (await readTaskInput(repoDir, locked.run.input)).manifest.files.some(f => isNativeImage(f.mediaType)),
      });
    // 先消费 mailbox 残留（Web 在 supervisor 退出前后写入的请求，结果照常回写），再落本次请求——事件序 = 提交序
    await drain();
    const req = writeParamRequest(root, runId, params, 'revise');
    const results = await drain();
    const result = results.find((r) => r.requestId === req.requestId) ?? { requestId: req.requestId, ok: false, error: '请求未被消费' };
    return printReviseResult(result);
  } finally {
    lock.release();
  }
}

/**
 * stop（2026-09-10，§6.12）：Ctrl+C 语义的命令化——生命周期信号转发，**非写者**
 * （不取写者锁、不落节点事件）。读锁探活：活 supervisor 发 SIGINT 优雅关闭并等退出
 * （等待期内不重发——防双信号触发 supervisor 的强杀路径）；无 supervisor 按状态诚实报告。
 * 停止后 run 驻留非终态：resume 续跑 / confirm --abort 放弃。
 */
async function cmdStop(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const runId = args.flags.get('run');
  if (!slug || !runId) {
    process.stdout?.write?.('usage: stop --project <slug> --run <id> [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const eventsFile = join(root, 'events', `${runId}.jsonl`);
  if (!existsSync(eventsFile)) {
    throw new Error(`no event log for run '${runId}' at ${eventsFile}`);
  }

  const lock = readRunLock(root, runId);
  const alive = lock !== null && probePid(lock.pid);

  if (!alive) {
    const state = fold(new EventLog(eventsFile).readAll());
    if (state.terminal) {
      process.stdout?.write?.(`${state.terminal.status}: ${state.terminal.why}\nrun: ${runId}\n`);
      return state.terminal.status === 'delivered' ? 0 : 1;
    }
    const where =
      lock === null ? '无锁（supervisor 已正常退出）' : `锁残留但 pid ${lock.pid} 已不存在（崩溃遗留）`;
    process.stdout?.write?.(
      `无 supervisor 在执行（${where}）；run 未终态——resume 续跑或 confirm --abort 放弃\nrun: ${runId}\n`,
    );
    return 0;
  }

  requestSupervisorStop(lock.pid);
  const exited = await awaitPidExit(lock.pid, 30_000);
  if (!exited) {
    process.stdout?.write?.(
      `已发送停止信号，但 supervisor（pid ${lock.pid}）30 秒内未退出——可能仍在优雅收尾；` +
        `稍后重试 stop 或手工处置（kill ${lock.pid}）\nrun: ${runId}\n`,
    );
    return 1;
  }
  // 退出后复读终局：信号窗口内 run 可能恰好自然终态——如实报告，不假定已停
  const after = fold(new EventLog(eventsFile).readAll());
  if (after.terminal) {
    process.stdout?.write?.(
      `supervisor 已退出，run 在停止生效前已自然终态：${after.terminal.status}（${after.terminal.why}）\nrun: ${runId}\n`,
    );
    return after.terminal.status === 'delivered' ? 0 : 1;
  }
  process.stdout?.write?.(
    `已停止（supervisor pid ${lock.pid} 优雅关闭；被终止的 attempt 留待 resume 收敛）——` +
      `resume 续跑或 confirm --abort 放弃\nrun: ${runId}\n`,
  );
  return 0;
}

/** init（T4.1）：显式注册项目——bare 建立与脏文件警告在此可见，run 不再隐式承担 */
async function cmdInit(args: Args): Promise<number> {
  const source = args.positional[0];
  if (!source) {
    process.stdout?.write?.('usage: init <git-url|本地路径> [--name <slug>] [--home <dir>]\n');
    return 2;
  }
  // 形态判定走 classifySource 单一咽喉（ADR-021：CLI 与 web POST /api/projects 同一执法点）
  const cls = classifySource(source);
  if (!('form' in cls)) {
    process.stdout?.write?.(`error: ${cls.error}\n`);
    return 2;
  }
  const r = await initProject({
    home: args.flags.get('home') ?? undefined,
    slug: args.flags.get('name'),
    source: cls.form,
  });
  process.stdout?.write?.(`project: ${r.root}\nrepo: ${r.repoDir}\nbase: ${r.base ?? '(empty)'}\n`);
  if (r.dirty.length > 0) {
    process.stdout?.write?.(`警告：源仓库有 ${r.dirty.length} 项未提交变更，默认不参与本次交付（design §7.3）：\n`);
    for (const d of r.dirty) process.stdout?.write?.(`  ${d.status} ${d.path}\n`);
  }
  return 0;
}

/**
 * projects（M29）：跨项目概览与 slug 找回的只读读口——目录枚举 + 镜像 origin 读取 +
 * runView 复用（与 status 同一推导路径，ADR-019）。排序 = 最近活跃（最新 run id 降序）在前，
 * 无 run 的按 slug 殿后。
 */
async function cmdProjects(args: Args): Promise<number> {
  const home = args.flags.get('home') ?? defaultHome();
  const projectsDir = join(home, 'projects');
  if (!existsSync(projectsDir)) {
    process.stdout?.write?.(`no projects at ${projectsDir}\n`);
    return 0;
  }
  const rows: { slug: string; source: string; runs: string[]; latestStatus: string }[] = [];
  for (const slug of readdirSync(projectsDir).sort()) {
    const root = join(projectsDir, slug);
    const repoDir = join(root, 'repo.git');
    let source = '未知';
    if (existsSync(repoDir)) {
      try {
        source = await git(['config', '--get', 'remote.origin.url'], { gitDir: repoDir });
      } catch (e) {
        // exit 1 = 键未设置（empty 入口项目无 origin）；其他失败不猜
        source = e instanceof GitError && e.code === 1 ? '—' : '未知';
      }
      if (!source) source = '—';
    }
    const eventsDir = join(root, 'events');
    const runs = existsSync(eventsDir)
      ? readdirSync(eventsDir).filter((f) => f.endsWith('.jsonl')).sort().reverse()
      : [];
    const latestStatus =
      runs.length > 0 ? (await runView({ eventsFile: join(eventsDir, runs[0]!), root })).status : '';
    rows.push({ slug, source, runs, latestStatus });
  }
  rows.sort((a, b) => {
    if (a.runs.length === 0 && b.runs.length === 0) return a.slug.localeCompare(b.slug);
    if (a.runs.length === 0) return 1;
    if (b.runs.length === 0) return -1;
    return b.runs[0]!.localeCompare(a.runs[0]!);
  });
  for (const r of rows) {
    const latest = r.runs.length > 0 ? `latest ${r.runs[0]!.slice(0, -'.jsonl'.length)} ${r.latestStatus}` : '—';
    process.stdout?.write?.(`${r.slug}  ${r.source}  ${r.runs.length} runs  ${latest}\n`);
  }
  return 0;
}

async function cmdStatus(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  if (!slug) {
    process.stdout?.write?.('usage: status --project <slug> [--run <id>] [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const eventsDir = join(home, 'projects', slug, 'events');
  const run = args.flags.get('run');
  if (!run) {
    // 无 --run：列项目全部 run 摘要（T4.1）；状态推导统一走 reconcile（ADR-019）
    // 未注册项目与「已注册但还没跑过」是两回事：前者给方向（init，或用 run --source 顺带注册），不再冒充空列表
    if (!existsSync(join(home, 'projects', slug, 'repo.git'))) {
      throw new Error(
        `project '${slug}' not initialized at ${join(home, 'projects', slug)}; run: lura init <source> --name '${slug}', or start it via run --source <git-url|path>`,
      );
    }
    if (!existsSync(eventsDir)) {
      process.stdout?.write?.(`no runs for project '${slug}' at ${eventsDir}\n`);
      return 0;
    }
    for (const f of readdirSync(eventsDir).filter((f) => f.endsWith('.jsonl')).sort().reverse()) {
      const id = f.slice(0, -'.jsonl'.length);
      const view = await runView({ eventsFile: join(eventsDir, f), root: join(home, 'projects', slug), home });
      // v4（§8.12 观察）：任务文本 + 门禁/孤儿标记让多 run 可定位（run id 的 base36 时间序仅可排序）
      const task = view.task ? `  「${view.task.length > 24 ? `${view.task.slice(0, 24)}…` : view.task}」` : '';
      // ⏸ 只在「确实停在人工门禁待确认」时提示（非终态且无在跑实例）；delivered/aborted 终态后不再指使动作；
      // ⚠ = 真孤儿（进程组确死，reconcile 对账口径）——待 resume 收敛
      const marks =
        `${view.awaitingGate ? '  ⏸门禁待确认' : ''}${view.orphans.length > 0 ? `  ⚠${view.orphans.length} 孤儿待收敛` : ''}` +
        `${view.reopenable ? '  ↻可继续执行' : ''}`;
      process.stdout?.write?.(
        `${id}  ${view.graph}  ${view.runtimes.join('+')}  ${view.status}  ${view.done}/${view.total} inst${marks}${task}\n`,
      );
    }
    return 0;
  }
  const file = join(eventsDir, `${run}.jsonl`);
  if (!existsSync(file)) {
    throw new Error(`no event log for run '${run}' at ${file}`);
  }
  // 顺序契约（ADR-019 §5.3）：supervisor 探活先于日志读取——终态在合并侧覆盖探活
  const supervisor = localLiveness.supervisorAlive(join(home, 'projects', slug), run);
  const events = new EventLog(file).readAll();
  const state = fold(events);
  const facts = { supervisor, groups: localLiveness.groupsAlive(groupPidsOf(state)) };
  const nodes = await runGraphNodeNames({ repoDir: join(home, 'projects', slug, 'repo.git'), runId: run, events, home }, state);
  const view = reconcile(state, facts, events, nodes);
  const out: string[] = [];
  out.push(`run ${state.run?.id ?? '?'} graph ${state.run?.graph ?? '?'} runtime ${view.runtimes.join('+')} — ${view.status}`);
  for (const i of view.insts) {
    const wt = i.worktree ? ` [${i.worktree.branch}]` : '';
    const usage = i.usage ? ` 用量 ${fmtTokens(i.usage.tokens)}` : '';
    const enhanced = i.enhancedBy ? ' ⚡' : '';
    const dispatch = i.runtime ? ` [${i.runtime} · ${i.model ?? unrecordedModel}]` : '';
    out.push(`  ${i.inst}: ${i.phase} (attempt ${i.attempt})${dispatch}${wt}${enhanced}${usage}`);
  }
  // v4 run 级 token 汇总（node_usage 推导，只展示不执法——ADR-009 决策 7）
  const usage = summarizeUsage(view.insts, view.runtime);
  if (usage.covered > 0) {
    out.push(`  用量合计 ${usage.total}（覆盖 ${usage.covered}/${usage.of} 实例）`);
    out.push(...usageBreakdownLines(usage));
  }
  for (const r of state.routes) {
    out.push(`  routed ${r.from} -> ${r.to} on ${r.on} with [${r.with.join(', ')}]`);
  }
  for (const gate of state.gates) {
    out.push(`  gate ${gate.from} -> ${gate.to} on ${gate.on}（已触发；confirm 放行 / resume 等价）`);
  }
  if (state.terminal) {
    out.push(`terminal: ${state.terminal.status} — ${state.terminal.why}`);
    if (state.terminal.mainline) out.push(`mainline: ${state.terminal.mainline}`);
    if (state.terminal.status === 'failed' && reopenTargets(state).length > 0) {
      out.push(`继续执行：lura resume --project ${slug} --run ${run} --retry（保留已完成节点，从失败处追加一次尝试）`);
    }
  }
  process.stdout?.write?.(`${out.join('\n')}\n`);
  return 0;
}

function cmdPresetsInstall(args: Args): number {
  const resetOfficial = args.flags.has('reset-official');
  if (args.positional[0] !== 'install' || (resetOfficial && args.flags.has('presets'))) {
    process.stdout?.write?.('usage: presets install [--home <dir>] [--presets <src-dir>] [--reset-official]\n');
    if (resetOfficial && args.flags.has('presets')) {
      process.stdout?.write?.('error: --reset-official 不能与 --presets 同时使用\n');
    }
    return 2;
  }
  const r = installPresets({
    home: args.flags.get('home') ?? undefined,
    presetsDir: args.flags.get('presets') ?? undefined,
    resetOfficial,
  });
  // v1.5：顺带装配 orchestra-node profile（协议实现插件）；失败仅警告，保持黑盒模式。
  // dsh 不在场（Codex/Antigravity-only）就没有 dsh profile 可装配：跳过，不往 ~/.dsh 写一份用不上的目录、不跑 pnpm
  const profile = resolveExecutable('dsh')
    ? setupOrchestraProfile()
    : { ok: false, dir: orchestraProfileDir(), message: '已跳过（dsh 不在场；codex / agy 运行时不依赖 dsh profile）' };
  const codex = getRuntime('codex').probe();
  const agy = getRuntime('agy').probe();
  // 用户数按注册表来源标签数（定制副本 + 自定义 preset）；随包数即 install 自检通过的那份。
  // 用户层坏形不让已完成的装配结果丢掉：照常汇报，再如实报注册表错误、非零退出
  let userCount = 0;
  let registryError: string | null = null;
  try {
    userCount = [...loadRegistry(r.presetsDir).sources.values()].filter((src) => src === 'user').length;
  } catch (e) {
    registryError = (e as Error).message;
  }
  process.stdout?.write?.(
    `presets: 随包 ${r.bundled.length} 个（${repoPresetsDir()}）` +
      (registryError === null ? `+ 用户 ${userCount} 个（${r.presetsDir}）` : `（${r.presetsDir}）`) + '\n' +
      `bundled: ${r.bundled.join(', ')}\n` +
      (r.installed.length > 0 ? `installed: ${r.installed.join(', ')}\n` : '') +
      (r.retired.length > 0 ? r.retired.map((id) => `retired: ${id}（已备份至 ${r.retiredTo[id]}，可拷回）\n`).join('') : '') +
      (r.cleaned.length > 0 ? `cleaned: ${r.cleaned.join(', ')}（与随包整树完全一致，已删；随包版本接管）\n` : '') +
      `model profile patch: ${profilePatchPath()}\nnode profile: ${profile.message}\n` +
      `codex runtime: ${codex.installed ? `${codex.version ?? 'codex（版本未知）'}${codex.enhanced ? ' · 桥接随包' : ' · 桥接未构建（黑盒回退）'}` : '未安装（可选运行时）'}\n` +
      `agy runtime: ${agy.installed ? `${agy.version ?? 'agy（版本未知）'}${agy.enhanced ? ' · 桥接随包' : ' · 桥接未构建（黑盒回退）'}` : '未安装（可选运行时）'}\n` +
      (r.migratedFrom !== null ? `migrated: 旧全局档 ${r.migratedFrom} → profile patch（原文件改名 .migrated 留档）\n` : '') +
      (r.sync.updatedProviders.length > 0 || r.sync.filledDefaultModel !== null
        ? `synced: llm-pi-ai ${r.sync.updatedProviders.join(', ')}${r.sync.filledDefaultModel !== null ? ` + 全局档 ${r.sync.filledDefaultModel.provider}/${r.sync.filledDefaultModel.model}` : ''}（源：${r.sync.sources.length} 个 profile patch）\n`
        : '') +
    (registryError !== null ? `✗ preset 注册表无法加载：${registryError}——用户目录里的坏 preset 会让所有命令报错，按提示修好或删掉该目录\n` : ''),
  );
  return registryError === null ? 0 : 1;
}

/** report（T4.3）：交付报告 / 失败归因的 C端可读文案（纯读侧） */
async function cmdReport(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const run = args.flags.get('run');
  if (!slug || !run) {
    process.stdout?.write?.('usage: report --project <slug> --run <id> [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  const file = join(root, 'events', `${run}.jsonl`);
  if (!existsSync(file)) {
    throw new Error(`no event log for run '${run}' at ${file}`);
  }
  const events = new EventLog(file).readAll();
  // 验证结论上浮（D-14）：与 web detail/report 同一纯读数据路径（collectRunVerdicts）
  const verdicts = await collectRunVerdicts({
    repoDir,
    runId: run,
    events,
    home,
    presetsDir: args.flags.get('presets') ?? join(home, 'presets'),
  });
  const text = await buildRunReport({ repoDir, runId: run, events, slug, verdicts, home });
  process.stdout?.write?.(`${text}\n`);
  return 0;
}

/** gc（v4 全量）：worktree 层（T4.1）+ ref 分层回收（ADR-009 决策 6）+ 缓存 LRU + 镜像 label prune——dry-run 先行、明细输出 */
async function cmdGc(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  if (!slug) {
    process.stdout?.write?.('usage: gc --project <slug> [--dry-run] [--cache-limit <MiB>] [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  if (!existsSync(repoDir)) {
    throw new Error(`project '${slug}' not initialized at ${root}`);
  }
  const dryRun = args.flags.has('dry-run');
  const verb = dryRun ? '将回收' : '已回收';
  const r = await gcWorktrees({ root, repoDir, dryRun });
  for (const name of r.removed) process.stdout?.write?.(`${verb} worktree: ${name}\n`);
  for (const k of r.kept) process.stdout?.write?.(`保留 worktree: ${k.name}（${k.why}）\n`);
  if (r.removed.length === 0 && r.kept.length === 0) process.stdout?.write?.('无可回收 worktree\n');

  const rr = await gcRefs({ root, repoDir, dryRun });
  for (const ref of rr.removed) process.stdout?.write?.(`${verb} ref: ${ref}\n`);
  for (const k of rr.kept) process.stdout?.write?.(`保留 ref: ${k.ref}（${k.why}）\n`);
  if (rr.removed.length === 0 && rr.kept.length === 0) process.stdout?.write?.('无可回收 ref\n');
  for (const name of rr.stagingRemoved) process.stdout?.write?.(`${verb} input staging: ${name}\n`);
  if (rr.compacted) process.stdout?.write?.('对象库已压实（git gc --prune=now）\n');

  const cacheLimitMiB = args.flags.get('cache-limit');
  const c = gcCache({
    home,
    dryRun,
    ...(cacheLimitMiB !== undefined ? { limitBytes: Number(cacheLimitMiB) * 1024 * 1024 } : {}),
  });
  if (c.absent) process.stdout?.write?.(`缓存目录未使用（${join(home, 'caches')} 不存在）\n`);
  else {
    for (const e of c.removed) {
      process.stdout?.write?.(`${verb} 缓存: ${e.name}（${(e.bytes / 1024 / 1024).toFixed(1)} MiB）\n`);
    }
    process.stdout?.write?.(
      `缓存余额: ${(c.keptBytes / 1024 / 1024).toFixed(1)} MiB / 限额 ${(c.limitBytes / 1024 / 1024).toFixed(0)} MiB\n`,
    );
  }

  const im = await gcImages({ home, dryRun });
  if (im.skipped) process.stdout?.write?.(`${im.skipped}\n`);
  for (const id of im.removed) process.stdout?.write?.(`${verb} 镜像: ${id}\n`);
  for (const k of im.kept) process.stdout?.write?.(`保留 镜像: ${k.id}（${k.why}）\n`);
  return 0;
}

/**
 * 交付出口共享（ADR-015）：解析目标 run（--run 缺省取最新 delivered，只认 delivered——
 * 未交付的没有可集成的 mainline）。
 */
async function resolveDeliveredRun(
  home: string,
  slug: string,
  runIdArg: string | null,
): Promise<{ repoDir: string; runId: string; state: FoldState }> {
  const root = join(home, 'projects', slug);
  const repoDir = join(root, 'repo.git');
  const eventsDir = join(root, 'events');
  if (!existsSync(repoDir)) {
    throw new Error(`project '${slug}' not initialized at ${root}`);
  }
  let runId = runIdArg;
  if (runId === null) {
    for (const f of readdirSync(eventsDir).filter((f) => f.endsWith('.jsonl')).sort().reverse()) {
      const state = fold(new EventLog(join(eventsDir, f)).readAll());
      if (state.terminal?.status === 'delivered') {
        runId = f.slice(0, -'.jsonl'.length);
        break;
      }
    }
    if (runId === null) throw new Error(`project '${slug}' 没有 delivered run——无可拉取的 mainline`);
  } else {
    const file = join(eventsDir, `${runId}.jsonl`);
    if (!existsSync(file)) throw new Error(`no event log for run '${runId}' at ${file}`);
  }
  const state = fold(new EventLog(join(eventsDir, `${runId}.jsonl`)).readAll());
  if (state.terminal?.status !== 'delivered') {
    throw new Error(`run '${runId}' 未 delivered（${state.terminal?.status ?? state.run?.status ?? '?'}）——只拉取成功交付的 mainline`);
  }
  return { repoDir, runId, state };
}

/**
 * 物化（ADR-015 事实层）：把 mainline 写成用户副本的同名分支 run/<id>/mainline——
 * 只写运行时命名空间，用户既有 ref 与工作区零触碰；分支起点即 run 基线，分叉结构上不可能。
 * 不强制：同名分支已被用户移动（tip 分歧）时 git 拒绝非快进，诚实呈报不覆盖。
 * ADR-018 例外：本地分支已包含交付 sha（方向反转的测试合并提交使分支领先交付 ref）时
 * 跳过重物化——merge → pr 闭环的第二程不再被快进护栏挡住；真分叉（不含 sha）仍拒绝。
 */
async function materializeMainline(repoDir: string, runId: string, into: string): Promise<string> {
  const ref = `refs/heads/run/${runId}/mainline`;
  const sha = await revParse(repoDir, ref);
  if (sha === null) throw new Error(`run '${runId}' 无 mainline ref（检查 status --run ${runId}）`);
  if (
    (await gitOk(['rev-parse', '--verify', ref], { cwd: into })) &&
    (await gitOk(['merge-base', '--is-ancestor', sha, ref], { cwd: into }))
  ) {
    return sha;
  }
  try {
    await git(['fetch', repoDir, `${ref}:${ref}`], { cwd: into });
  } catch {
    throw new Error(
      `本地分支 run/${runId}/mainline 已存在且 tip 不一致（你可能已移动/改写过它）——不覆盖。\n` +
        `检查：git -C ${into} log run/${runId}/mainline；确认废弃可重置：git -C ${into} branch -f run/${runId}/mainline ${sha.slice(0, 10)}`,
    );
  }
  return sha;
}

/**
 * fetch（ADR-015 物化形态，修订 v4 的 ff-only 借道）：把 run 的 mainline 物化为用户副本的
 * 同名分支——「交付物出现」与「并入用户历史」解耦，当前分支/工作区零触碰；
 * 集成的语义决策（合到哪、怎么合）完全归用户（merge/pr 出口或自行 git）。
 */
async function cmdFetch(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const into = args.flags.get('into');
  if (!slug || !into) {
    process.stdout?.write?.('usage: fetch --project <slug> --into <本地仓库路径> [--run <id>] [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  if (!existsSync(join(into, '.git'))) {
    throw new Error(`--into ${into} 不是 git 工作副本（须为含 .git 的用户仓库）`);
  }
  const { repoDir, runId } = await resolveDeliveredRun(home, slug, args.flags.get('run') ?? null);
  const sha = await materializeMainline(repoDir, runId, into);
  process.stdout?.write?.(
    `已物化：run ${runId} 的 mainline（${sha.slice(0, 10)}）→ 本地分支 run/${runId}/mainline\n` +
      `集成：merge --project ${slug} --run ${runId} --into ${into}（合入当前检出分支）/ ` +
      `pr --project ${slug} --run ${runId} --into ${into}（推送并开 PR）/ 或自行 merge、cherry-pick\n`,
  );
  return 0;
}

/**
 * merge（ADR-015 本地集成出口；ADR-018 方向反转分流）：对 --into 仓库 git remote 只读探测（零网络）分流——
 * 无 origin（纯本地）：检出目标分支（--branch 缺省 main，与 base 缺省同源对偶）+ --no-ff 合入 run 分支——
 * 只有一个 main，合入 main 即集成完成。
 * 有 origin（PR 工作流）：方向反转——检出 run/<id>/mainline，把本地 main 合进 run 分支（测试集成在
 * run 分支上）；本地 main 不再被写入（双 main 双写 = 同一合并执行两次、SHA 必不同，结构性分叉），
 * 从此只由远程 PR 合入 + 快进 pull 更新；显式 --branch = 逃逸口（尊重显式意图，走旧形态 + 分叉警示）。
 * 共同口径：目标非当前检出分支时先 checkout（脏树挡路 = 诚实停摆给指引）；合并提交即集成线（可整体
 * revert）；"Already up to date" 幂等识别；冲突挡路 = abort + 手工指引诚实停摆（不代决）。
 */
async function cmdMerge(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const into = args.flags.get('into');
  if (!slug || !into) {
    process.stdout?.write?.('usage: merge --project <slug> --into <本地仓库路径> [--run <id>] [--branch main] [--home <dir>]\n');
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  if (!existsSync(join(into, '.git'))) {
    throw new Error(`--into ${into} 不是 git 工作副本（须为含 .git 的用户仓库）`);
  }
  const explicitBranch = args.flags.get('branch') !== undefined;
  const target = args.flags.get('branch') ?? 'main';
  if (target.length === 0 || target.startsWith('-')) {
    throw new Error(`--branch ${JSON.stringify(target)} 无效（不能为空、不能以 - 开头）`);
  }
  const { repoDir, runId } = await resolveDeliveredRun(home, slug, args.flags.get('run') ?? null);
  await materializeMainline(repoDir, runId, into);
  const remotes = await git(['remote'], { cwd: into }).catch(() => '');
  const hasOrigin = remotes.split('\n').map((s) => s.trim()).includes('origin');
  if (!hasOrigin || explicitBranch) {
    if (hasOrigin && explicitBranch) {
      process.stdout?.write?.(
        `警示：有 origin 的仓库经此路径合入本地 ${target} 后，远程 PR 合入将产生不同 SHA 的双合并，本地 ${target} 将与 origin/${target} 分叉；` +
          `对齐命令 = git fetch origin && git reset --hard origin/${target}（注意先处理未提交改动）。\n`,
      );
    }
    return mergeIntoTarget(into, runId, target);
  }
  return mergeMainIntoRunBranch(into, slug, runId);
}

/** ADR-015 旧形态（无 origin 纯本地 / 有 origin 显式 --branch 逃逸口）：检出 target → --no-ff 合入 run 分支 */
async function mergeIntoTarget(into: string, runId: string, target: string): Promise<number> {
  const current = await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: into });
  if (current !== target) {
    const exists = await gitOk(['rev-parse', '--verify', `refs/heads/${target}`], { cwd: into });
    if (!exists) {
      process.stdout?.write?.(
        `目标分支 ${target} 在 ${into} 不存在——用 --branch 指定已有分支，或先 git branch ${target} <起点>。\n`,
      );
      return 1;
    }
    try {
      await git(['checkout', target], { cwd: into });
      process.stdout?.write?.(`已切换检出分支：${current} → ${target}\n`);
    } catch {
      process.stdout?.write?.(
        `无法切换到 ${target}（本地未提交变更挡路）——运行时不代决。\n` +
          `手工处理：在 ${into} 里提交或 stash 后 git checkout ${target} && git merge run/${runId}/mainline。\n`,
      );
      return 1;
    }
  }
  try {
    const out = await git(
      [...identityArgs(), 'merge', '--no-ff', '-m', `lura: merge run ${runId}`, `run/${runId}/mainline`],
      { cwd: into },
    );
    if (out.includes('Already up to date')) {
      process.stdout?.write?.(`已是最新：run/${runId}/mainline 已在 ${target} 历史内（幂等无害）\n`);
    } else {
      const head = await git(['rev-parse', 'HEAD'], { cwd: into });
      process.stdout?.write?.(`已合并：run ${runId} → ${target}（merge commit ${head.slice(0, 10)}，可整体 revert）\n`);
    }
    return 0;
  } catch {
    await git(['merge', '--abort'], { cwd: into }).catch(() => undefined);
    process.stdout?.write?.(
      `合并没有完成（${target} 与 run/${runId}/mainline 冲突）——运行时不代决。\n` +
        `手工处理：在 ${into} 里 git merge run/${runId}/mainline，就地解冲突提交。\n`,
    );
    return 1;
  }
}

/** ADR-018 有 origin 形态（方向反转）：检出 run 分支、main 合进 run 分支——测试集成在 run 分支上，main 零写入。
 *  集成来源恒为 main：非 main 来源会把外来提交带进后续 PR（污染交付），不提供选择。 */
async function mergeMainIntoRunBranch(into: string, slug: string, runId: string): Promise<number> {
  const runBranch = `run/${runId}/mainline`;
  const current = await git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: into });
  if (current !== runBranch) {
    try {
      await git(['checkout', runBranch], { cwd: into });
      process.stdout?.write?.(`已切换检出分支：${current} → ${runBranch}\n`);
    } catch {
      process.stdout?.write?.(
        `无法切换到 ${runBranch}（本地未提交变更挡路）——运行时不代决。\n` +
          `手工处理：在 ${into} 里提交或 stash 后 git checkout ${runBranch} && git merge main。\n`,
      );
      return 1;
    }
  }
  if (!(await gitOk(['rev-parse', '--verify', 'refs/heads/main'], { cwd: into }))) {
    process.stdout?.write?.(
      `main 分支不存在——跳过合入步，${runBranch} 即最新状态。\n` +
        `测试通过后推送：pr --project ${slug} --run ${runId} --into ${into}（推送并开 PR）\n`,
    );
    return 0;
  }
  try {
    const out = await git(
      [...identityArgs(), 'merge', '--no-ff', '-m', `lura: merge main into run ${runId}`, 'main'],
      { cwd: into },
    );
    if (out.includes('Already up to date')) {
      process.stdout?.write?.(`已是最新：main 已在 ${runBranch} 历史内（幂等无害）\n`);
    } else {
      const head = await git(['rev-parse', 'HEAD'], { cwd: into });
      process.stdout?.write?.(
        `已合并：main → ${runBranch}（merge commit ${head.slice(0, 10)}）——测试集成在 run 分支上，main 未被写入\n`,
      );
    }
  } catch {
    await git(['merge', '--abort'], { cwd: into }).catch(() => undefined);
    process.stdout?.write?.(
      `合并没有完成（main 与 ${runBranch} 冲突）——运行时不代决。\n` +
        `手工处理：在 ${into} 里 git checkout ${runBranch} && git merge main，就地解冲突提交。\n`,
    );
    return 1;
  }
  // 零网络读面（refs/remotes 是上次 fetch/pull 的既有事实，不发起网络）：基线落后提示先快进再集成
  if (await gitOk(['rev-parse', '--verify', 'refs/remotes/origin/main'], { cwd: into })) {
    const behind = await git(['rev-list', '--count', 'main..refs/remotes/origin/main'], { cwd: into }).catch(() => '0');
    if (/^[1-9]/.test(behind)) {
      process.stdout?.write?.(`本地 main 落后 origin/main ${behind} 个提交——先 git pull --ff-only 再集成（PR 基于最新 main）。\n`);
    }
  }
  process.stdout?.write?.(
    `本地 main 从此只由「远程 PR 合入 + git pull --ff-only」写入（全程只有 PR 合入这一次合并写 main）。\n` +
      `测试通过后推送：pr --project ${slug} --run ${runId} --into ${into}（推送并开 PR；合入后本地 main 用 git pull --ff-only 快进更新）\n`,
  );
  return 0;
}

/** 交付出口提示块：pr 失败/缺件时给出的等价手工命令（不半途静默） */
function prManual(into: string, runId: string, prBase: string): string {
  return (
    `手工等价命令：\n` +
    `  git -C ${into} push origin run/${runId}/mainline\n` +
    `  gh pr create --base ${prBase} --head run/${runId}/mainline\n`
  );
}

/** 外部可执行（gh）：execFile 无 shell，失败抛带 stderr 尾部的 Error */
function runBin(file: string, binArgs: readonly string[], cwd: string): Promise<string> {
  const plan = spawnPlan(file, binArgs);
  return new Promise((resolve, reject) => {
    execFile(
      plan.file,
      plan.args,
      { cwd, timeout: 120_000, encoding: 'utf8', windowsHide: true, ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
      (err, stdout, stderr) => {
        if (err) {
          const tail = String(stderr).trim();
          reject(new Error(`${file} ${binArgs.join(' ')} 失败：${tail.length > 0 ? tail.slice(-400) : String(err.message)}`));
        } else {
          resolve(String(stdout));
        }
      },
    );
  });
}

/**
 * pr（ADR-015 托管集成出口）：物化 + push origin + gh pr create——推远程只发生在此显式命令内
 * （「明示才推」不变量）。护栏：gh 前置检查先于推送（避免推上去却开不了 PR 的悬置分支）；
 * 无 origin / 缺 gh / push 或建 PR 失败 = 诚实报错并附等价手工命令。--gh 覆盖可执行（测试缝）。
 * 基线落后 origin/<base> 给警示不阻断（平台与用户在 PR 层消化冲突——铁律边界）。
 */
/** 直推形态的手工等价命令（ADR-022：URL 源——push 从镜像发起，gh 无仓库上下文） */
function prManualDirect(repoDir: string, runId: string, ghSlug: string, prBase: string): string {
  return (
    `手工等价命令：\n` +
    `  git --git-dir ${repoDir} push origin run/${runId}/mainline\n` +
    `  gh pr create --repo ${ghSlug} --base ${prBase} --head run/${runId}/mainline\n`
  );
}

/**
 * pr 直推出口（ADR-022 决策 1）：URL 源项目镜像 origin 即托管仓——推送直接从镜像仓发起
 * （分支落托管仓即物化），gh 以 --repo 无仓库上下文运行（集成读面既有惯例）。
 * 守门序与副本形态同构：非 GitHub 形态先于推送停摆、gh 前置先于推送、
 * 基线落后警示 best-effort（源同步后按镜像 heads 判定——镜像 fetch 后 heads 即远程事实）。
 */
async function prDirect(opts: {
  repoDir: string;
  runId: string;
  state: FoldState;
  originUrl: string;
  prBase: string;
  ghBin: string;
  slug: string;
}): Promise<number> {
  const { repoDir, runId, state, originUrl, prBase, ghBin, slug } = opts;
  const ghSlug = githubSlug(originUrl);
  if (ghSlug === null) {
    // gh 只通 GitHub：不做「推了却开不了 PR」的半程——推送前诚实停摆
    process.stdout?.write?.(
      `镜像 origin 非 GitHub 形态（${originUrl}）——gh 直推出口不适用。\n` +
        `手工等价命令：\n  git --git-dir ${repoDir} push origin run/${runId}/mainline\n  在平台上对 run/${runId}/mainline 开 PR\n`,
    );
    return 1;
  }
  // gh pr create 会 shell 到本地 git 探测上下文（--repo 不豁免——非 git 仓 cwd 即 fatal）；
  // bare 镜像即齐备的 git 上下文：origin 就是托管仓、run 分支在本地。2026-09-24 真机实测纠偏
  const cwd = repoDir;
  try {
    await runBin(ghBin, ['--version'], cwd);
  } catch {
    process.stdout?.write?.(`gh 不可用（不在 PATH，或 --gh 指定的可执行不存在）——不推送、不开 PR，避免半途悬置。\n${prManualDirect(repoDir, runId, ghSlug, prBase)}`);
    return 1;
  }
  try {
    await syncMirror(repoDir);
    const baseSha = state.run?.base;
    const baseTip = await revParse(repoDir, `refs/heads/${prBase}`);
    if (baseSha !== undefined && baseTip !== null && !(await gitOk(['merge-base', '--is-ancestor', baseSha, `refs/heads/${prBase}`], { gitDir: repoDir }))) {
      process.stdout?.write?.(`注意：run 基线（${baseSha.slice(0, 10)}）不在 ${prBase} 当前历史内（落后或分叉）——PR 可能冲突。\n`);
    }
  } catch {
    // 警示性检查失败不阻断：push 会给出真实的网络/凭据错误
  }
  const ref = `run/${runId}/mainline`;
  try {
    await git(['push', 'origin', `${ref}:${ref}`], { gitDir: repoDir });
  } catch (e) {
    process.stdout?.write?.(`推送失败：${(e as Error).message}\n${prManualDirect(repoDir, runId, ghSlug, prBase)}`);
    return 1;
  }
  const task = state.run?.task ?? '';
  const title = `run ${runId}${task.length > 0 ? `: ${task.slice(0, 48)}` : ''}`;
  const sha = await revParse(repoDir, `refs/heads/${ref}`);
  const body = `Lura 交付分支（mainline ${sha?.slice(0, 10) ?? '?'}，集成 = 本 PR merge）。\n任务：${task}\n报告：lura report --project ${slug} --run ${runId}`;
  try {
    const url = await runBin(
      ghBin,
      ['pr', 'create', '--repo', ghSlug, '--base', prBase, '--head', ref, '--title', title, '--body', body],
      cwd,
    );
    process.stdout?.write?.(`已开 PR：${url.trim()}\n`);
    return 0;
  } catch (e) {
    process.stdout?.write?.(`PR 创建失败（可能已存在同 head 的 PR，或凭据/网络问题）：${(e as Error).message}\n${prManualDirect(repoDir, runId, ghSlug, prBase)}`);
    return 1;
  }
}

async function cmdPr(args: Args): Promise<number> {
  const slug = args.flags.get('project');
  const into = args.flags.get('into');
  if (!slug) {
    process.stdout?.write?.(
      'usage: pr --project <slug> [--into <本地仓库路径>] [--run <id>] [--base main] [--gh <path>] [--home <dir>]\n',
    );
    return 2;
  }
  const home = args.flags.get('home') ?? defaultHome();
  const prBase = args.flags.get('base') ?? 'main';
  // --gh 显式覆盖 > DSH_ORCHESTRA_GH 环境缝（web 端点测试注入假 gh 用）> PATH 上的 gh
  const ghBin = args.flags.get('gh') ?? process.env.DSH_ORCHESTRA_GH ?? 'gh';
  const { repoDir, runId, state } = await resolveDeliveredRun(home, slug, args.flags.get('run') ?? null);

  // 源形态分流（ADR-022）：镜像 origin 判 url 形态 → 直推出口（免副本——分支落托管仓即物化）
  const mirrorOrigin = await git(['config', '--get', 'remote.origin.url'], { gitDir: repoDir }).catch(() => '');
  const mirrorCls = classifySource(mirrorOrigin);
  if (mirrorOrigin !== '' && 'form' in mirrorCls && mirrorCls.form.kind === 'url') {
    if (into !== undefined) {
      process.stdout?.write?.(
        `URL 源项目走镜像直推（ADR-022）——不需要也不接受 --into：分支推上 ${mirrorOrigin} 即物化，要本地副本另用 fetch 出口。\n`,
      );
      return 2;
    }
    return prDirect({ repoDir, runId, state, originUrl: mirrorOrigin, prBase, ghBin, slug });
  }
  if (into === undefined) {
    process.stdout?.write?.(
      'usage: pr --project <slug> [--into <本地仓库路径>] [--run <id>] [--base main] [--gh <path>] [--home <dir>]\n（本地路径源项目需要 --into；URL 源项目免——镜像直推）\n',
    );
    return 2;
  }
  if (!existsSync(join(into, '.git'))) {
    throw new Error(`--into ${into} 不是 git 工作副本（须为含 .git 的用户仓库）`);
  }
  const sha = await materializeMainline(repoDir, runId, into);

  const origin = await git(['config', '--get', 'remote.origin.url'], { cwd: into }).catch(() => '');
  if (origin === '') {
    process.stdout?.write?.(`${into} 无 remote origin——pr 出口需要远程。\n先 git -C ${into} remote add origin <url> 再重试。\n`);
    return 1;
  }
  try {
    await runBin(ghBin, ['--version'], into);
  } catch {
    process.stdout?.write?.(`gh 不可用（不在 PATH，或 --gh 指定的可执行不存在）——不推送、不开 PR，避免半途悬置。\n${prManual(into, runId, prBase)}`);
    return 1;
  }
  try {
    await git(['fetch', 'origin'], { cwd: into });
    const baseSha = state.run?.base;
    const originTip = await git(['rev-parse', '--verify', `origin/${prBase}`], { cwd: into }).catch(() => '');
    if (baseSha !== undefined && originTip !== '' && !(await gitOk(['merge-base', '--is-ancestor', baseSha, `origin/${prBase}`], { cwd: into }))) {
      process.stdout?.write?.(`注意：run 基线（${baseSha.slice(0, 10)}）不在 origin/${prBase} 当前历史内（落后或分叉）——PR 可能冲突。\n`);
    }
  } catch {
    // 警示性检查失败不阻断：push 会给出真实的网络/权限错误
  }
  try {
    await git(['push', 'origin', `run/${runId}/mainline`], { cwd: into });
  } catch (e) {
    process.stdout?.write?.(`推送失败：${(e as Error).message}\n${prManual(into, runId, prBase)}`);
    return 1;
  }
  const task = state.run?.task ?? '';
  const title = `run ${runId}${task.length > 0 ? `: ${task.slice(0, 48)}` : ''}`;
  const body = `Lura 交付分支（mainline ${sha.slice(0, 10)}，集成 = 本 PR merge）。\n任务：${task}\n报告：lura report --project ${slug} --run ${runId}`;
  try {
    const url = await runBin(
      ghBin,
      ['pr', 'create', '--base', prBase, '--head', `run/${runId}/mainline`, '--title', title, '--body', body],
      into,
    );
    process.stdout?.write?.(`已开 PR：${url.trim()}\n`);
    return 0;
  } catch (e) {
    process.stdout?.write?.(`PR 创建失败（可能已存在同 head 的 PR，或凭据/网络问题）：${(e as Error).message}\n${prManual(into, runId, prBase)}`);
    return 1;
  }
}

/**
 * 注册图写入（M21 图注册处，ADR-011 决策 4）：register 与 save 的共享执法点——
 * 同一 loadGraph 静态验证 → name 级内置名保留（注册侧防线；运行时防线 = resolve 歧义报错）→
 * 拒重名（同 id 同内容幂等跳过、异内容拒绝不覆盖用户改过的文件）→ 原样字节写入（改图 = 改数据文件）。
 */
function registerGraphContent(
  content: string,
  home: string,
  registry: Registry,
  ctx: string,
): { id: string; dest: string; skipped: boolean } {
  const g = loadGraph(content, registry, { ctx });
  if (builtinGraphNames(builtinGraphDir()).has(g.name)) {
    throw new Error(`graph name '${g.name}' is reserved (builtin); rename the graph to register`);
  }
  const dest = join(registeredGraphDir(home), `${g.id}.yml`);
  if (existsSync(dest)) {
    if (readFileSync(dest, 'utf8') === content) return { id: g.id, dest, skipped: true };
    throw new Error(
      `graph '${g.id}' already registered at ${dest} with different content; bump the graph version or remove the file first`,
    );
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, content);
  return { id: g.id, dest, skipped: false };
}

/**
 * graphs（M21）：图注册处写入口。register = 注册本地图文件；save = 沉淀 run 采纳图制品。
 * 读侧 = web 图库或 ls <home>/graphs；删除 = rm 文件（铁律：文件能做的不进产品）。
 */
async function cmdGraphs(args: Args): Promise<number> {
  const sub = args.positional[0];
  if (sub === 'list') {
    // M29：图清单读口（注册 + 内置并列枚举，无遮蔽——与解析纪律一致）；元数据走
    // parseGraph 纯解析，合法性归 loader 单点裁决（list 不做静态验证，解析失败如实标注）
    const home = args.flags.get('home') ?? defaultHome();
    for (const g of graphCatalog(home)) {
      let meta: string;
      try {
        const doc = parseGraph(readFileSync(g.file, 'utf8'), g.file);
        const gates = doc.interrupts.length > 0 ? '  ⏸门禁' : '';
        meta = `  ${Object.keys(doc.nodes).length} 节点${gates}${doc.description ? `  ${doc.description}` : ''}`;
      } catch (e) {
        meta = `  （解析失败：${(e as Error).message.split('\n')[0]}）`;
      }
      process.stdout?.write?.(`${g.id}  ${g.source === 'builtin' ? '内置' : '注册'}${meta}\n`);
    }
    return 0;
  }
  if (sub === 'register') {
    const file = args.positional[1];
    if (file === undefined) {
      process.stdout?.write?.('usage: graphs register <file.yml> [--home <dir>] [--presets <dir>]\n');
      return 2;
    }
    if (!existsSync(file)) throw new Error(`graph file not found: ${file}`);
    const home = args.flags.get('home') ?? defaultHome();
    const registry = loadRegistry(args.flags.get('presets') ?? join(home, 'presets'));
    const r = registerGraphContent(readFileSync(file, 'utf8'), home, registry, file);
    process.stdout?.write?.(r.skipped ? `already registered (identical content): ${r.id}\nfile: ${r.dest}\n` : `registered: ${r.id}\nfile: ${r.dest}\n`);
    return 0;
  }
  if (sub === 'save') {
    const slug = args.flags.get('project');
    const runId = args.flags.get('run');
    if (!slug || !runId) {
      process.stdout?.write?.('usage: graphs save --project <slug> --run <id> [--home <dir>] [--presets <dir>]\n');
      return 2;
    }
    const home = args.flags.get('home') ?? defaultHome();
    const root = join(home, 'projects', slug);
    const repoDir = join(root, 'repo.git');
    const eventsFile = join(root, 'events', `${runId}.jsonl`);
    if (!existsSync(repoDir) || !existsSync(eventsFile)) {
      throw new Error(`no event log for run '${runId}' at ${eventsFile}`);
    }
    const state = fold(new EventLog(eventsFile).readAll());
    if (!state.run) throw new Error(`event log for run '${runId}' lacks run_started`);
    const registry = loadRegistry(args.flags.get('presets') ?? join(home, 'presets'));
    const archived = await readGraphVersionText(repoDir, runId, currentRevision(state));
    let content: string;
    let source: string;
    if (archived !== null) {
      content = archived.text;
      source = `run ${runId} 当前图存档 ${archived.path}`;
    } else if (state.adopted !== null) {
      content = await git(['show', `${artifactsRef(runId)}:${state.adopted.path}`], { gitDir: repoDir });
      source = `run ${runId} 采纳图制品 ${state.adopted.path}`;
    } else {
      const named = loadNamedGraphSource(state.run.graph, registry, home);
      // 起始图仍是规划段（composer 未采纳）时没有可沉淀的执行图。
      if (named.graph.nodes.some((n) => n.spec.produces.includes('graph'))) {
        throw new Error(`run '${runId}' has no adopted graph（composer 尚未采纳执行图，无可沉淀的当前图）`);
      }
      content = named.text;
      source = `run ${runId} 当前图身份 ${state.run.graph}（${named.source}）`;
    }
    const r = registerGraphContent(content, home, registry, source);
    process.stdout?.write?.(
      (r.skipped ? `already registered (identical content): ${r.id}\n` : `registered: ${r.id}\n`) +
        `file: ${r.dest}\nsource: ${source}\n`,
    );
    return 0;
  }
  process.stdout?.write?.(
    'usage: graphs list [--home <dir>]\nusage: graphs register <file.yml> [--home <dir>] [--presets <dir>]\nusage: graphs save --project <slug> --run <id> [--home <dir>] [--presets <dir>]\n',
  );
  return 2;
}

/**
 * models（M29 修正二轮；ADR-025 事实源迁移）：--node-model 值域读口——dsh 环境聚合目录
 * （orchestra-node profile patch + pi-ai 数据）+ 全局缺省档标注（patch 的 agent-default-model
 * entry，坏形回落冒烟档）。发车前节点级细调的取值面（web GET /api/models 的 CLI 对偶）。
 */
function cmdModels(args: Args): number {
  const runtime = parseRuntimeId(args.flags.get('runtime'));
  const adapter = getRuntime(runtime);
  const base = adapter.baseModel();
  const defaultId = `${base.provider}/${base.model}`;
  const catalog = adapter.modelCatalog();
  // codex / agy 目录来自宿主 CLI，未登录也可能列得出——登录态单独说，别让「列得出」被读成「能用」；空目录时未登录也是候选原因
  const loggedIn = runtime === 'codex' ? codexLoggedIn() : runtime === 'agy' ? agyLoggedIn() : true;
  if (catalog.groups.length === 0) {
    process.stdout?.write?.(
      runtime === 'codex'
        ? `模型目录: （空）——${loggedIn ? 'codex app-server 不可达或未安装' : 'codex 未登录（codex login）或 app-server 不可达'}；本运行时不提供型号覆盖值域\n`
        : runtime === 'agy'
          ? `模型目录: （空）——${loggedIn ? 'agy acp / agy models 不可达或未安装' : 'agy 未登录（agy login）或 agy acp / agy models 不可达'}；本运行时不提供型号覆盖值域\n`
          : '模型目录: （空）——dsh 环境无可用 provider 目录\n',
    );
    return 0;
  }
  for (const g of catalog.groups) {
    process.stdout?.write?.(`${g.provider}\n`);
    for (const m of g.models) {
      const vision = m.inputModalities.includes('image') ? '  · vision' : '';
      const mark = `${g.provider}/${m.id}` === defaultId ? '  （全局缺省档）' : '';
      process.stdout?.write?.(`  ${g.provider}/${m.id}${vision}${mark}\n`);
    }
  }
  if (!loggedIn) {
    process.stdout?.write?.(
      runtime === 'agy'
        ? '提示: agy 未登录（agy login）——目录可列，发起前需登录\n'
        : '提示: codex 未登录（codex login）——目录可列，发起前需登录\n',
    );
  }
  return 0;
}

/**
 * doctor（ADR-025 决策 5 + 修订决策 7）：dsh 集成面体检——版本窗口 / profile patch /
 * 模型目录 / 矛盾清单 / 凭据原位 / pi-ai 数据源 / spawn 换档 patch 生效核验（--verify，
 * 文本级：dump-config 输出中 agent-default-model entry 的 config 是否等于注入值）。
 * `--fix` 执行配置同步（web → orchestra-node 镜像；唯一的写动作，其余全只读零事件零状态）。
 * 红 = 退出码 1，提示/黄 = 0。
 */
function cmdDoctor(args: Args): number {
  let bad = 0;
  const say = (s: string): void => { process.stdout?.write?.(`${s}\n`); };

  const ver = dshVersionInfo();
  // codex / agy 各探测一次，dsh 段与各自体检段共用：dsh 缺席而其他运行时可用时，是「缺省运行时不可用」不是「整机不可用」
  const codex = getRuntime('codex').probe();
  const agy = getRuntime('agy').probe();
  if (ver === null) {
    if (resolveExecutable('dsh')) {
      say('✗ 已找到 dsh 命令，但无法核实版本。');
      bad += 1;
    } else if (codex.installed || agy.installed) {
      // 桥接是增强件不是可用前提（ADR-032 / ADR-040）：缺席即无头黑盒回退，这里不拿 enhanced 判可用
      const avail = [codex, agy].filter((p) => p.installed);
      const summary = avail
        .map((p) => `${p.id} 运行时可用（${p.version ?? '版本未知'}${p.enhanced ? ' · 桥接随包' : ' · 黑盒回退'}，发起时加 --runtime ${p.id}）`)
        .join('；');
      say(`! 未定位到 dsh 命令——dsh 运行时不可用；${summary}`);
    } else {
      say('✗ 未定位到 dsh 命令，codex 与 agy 运行时也不可用——真节点无法启动（dsh、Codex 与 Antigravity 至少装一个）。');
      bad += 1;
    }
  } else {
    say(`dsh: ${ver.version}（${ver.root}）`);
    if (!ver.supported) {
      say(`✗ ${describeDshEnvIssues([{ kind: 'version-unsupported', version: ver.version }])}`);
      bad += 1;
    } else {
      say('✓ 版本窗口内（≥0.2）');
    }
  }

  const warning = nodePermissionWarning();
  if (warning) say(`! ${warning}`);
  say('- Git 提交能力尚未验证。');

  // codex 运行时体检（ADR-032）：在场/版本/桥接/登录态——与 dsh 并列，不替代 dsh 段
  if (!codex.installed) {
    say(`codex: 未定位到 codex 命令（可选运行时${ver !== null ? '；dsh 运行时不受影响' : ''}）`);
  } else {
    say(`codex: ${codex.version ?? '已安装（版本未知）'}${codex.enhanced ? ' · 桥接随包就绪' : ''}`);
    if (!codex.enhanced) say('! codex 桥接未构建——codex 运行时将回退 codex exec 黑盒');
    // 「检查过且通过」要能和「没检查」分清：已登录也打一行；未登录是黄，不是中性备注
    if (codexLoggedIn()) say('✓ codex 已登录');
    else say('! codex 未登录（codex login status 未通过）——codex 运行时发起前需完成登录（codex login）');
    if (codex.version === null) say('! 已找到 codex 命令，但无法核实版本。');
  }

  // agy 运行时体检（ADR-040）：在场/版本/桥接/登录态——与 dsh / codex 并列
  if (!agy.installed) {
    say(`agy: 未定位到 agy 命令（可选运行时${ver !== null ? '；dsh 运行时不受影响' : ''}）`);
  } else {
    say(`agy: ${agy.version ?? '已安装（版本未知）'}${agy.enhanced ? ' · 桥接随包就绪' : ''}`);
    if (!agy.enhanced) say('! agy 桥接未构建——agy 运行时将回退 agy -p 黑盒');
    if (agyLoggedIn()) say('✓ agy 已登录');
    else say('! agy 未登录（agy login --status 未通过）——agy 运行时发起前需完成登录（agy login）');
    if (agy.version === null) say('! 已找到 agy 命令，但无法核实版本。');
  }

  // 注册表读面（ADR-036 分层）：随包为底、用户目录覆盖。官方 id 的用户副本按安装清单判身份——
  // 托管（安装后未改）= 已由随包接管，中性一句、显式重置可清理；定制 = 用户目录优先，黄项提醒
  // （属预期可忽略；回到随包版本用 presets install --reset-official）。升级 0.7→0.8 后旧副本声明 requires dsh 把
  // Codex-only 用户卡住的事故，自此由接管规则消失；用户层坏形照旧整份拒载，这里如实报红
  const userDir = args.flags.get('presets') ?? join(args.flags.get('home') ?? defaultHome(), 'presets');
  try {
    const registry = loadRegistry(userDir);
    const bundledCount = [...registry.sources.values()].filter((src) => src === 'bundled').length;
    say(`preset 注册表: 随包 ${bundledCount} 个（${repoPresetsDir()}）+ 用户 ${registry.specs.size - bundledCount} 个（${registry.dir}）`);
    const current = cliVersion();
    for (const c of registry.copies) {
      if (c.disposition === 'managed') {
        say(`- preset '${c.id}' 用户副本（由 ${c.installedFrom ?? '未知版本'} 安装，未修改）已由随包版本接管——lura presets install --reset-official 可清理`);
      } else {
        const stale = c.installedFrom !== null && c.installedFrom !== current ? `，与当前 ${current} 随包版本不一致` : '';
        say(`! preset '${c.id}' 本地副本优先于随包版本（${c.why}；由 ${c.installedFrom ?? '未知来源'} 安装${stale}）——要回到随包版本重跑 lura presets install --reset-official`);
      }
    }
  } catch (e) {
    say(`✗ preset 注册表无法加载：${(e as Error).message}——用户目录里的坏 preset 会让所有命令报错，按提示修好或删掉该目录`);
    bad += 1;
  }

  // 以下全是 dsh 侧体检（profile patch / 全局档 / 递归闸 / 模型目录 / 凭据 / pi-ai / --fix 同步 / --verify 核验）：
  // dsh 不在场时逐条报「缺席 / 未定位」是噪声，还会把 Codex/Antigravity-only 用户带去修一个用不上的 dsh
  if (ver === null && !resolveExecutable('dsh')) {
    say(`- dsh 侧检查已跳过（profile patch / 全局档 / 模型目录 / 凭据 / pi-ai 数据源${args.flags.has('fix') ? ' / --fix 同步' : ''}${args.flags.has('verify') ? ' / --verify 核验' : ''}）：dsh 不在场；codex / agy 运行时不依赖这些`);
    return bad > 0 ? 1 : 0;
  }

  const patch = profilePatchPath();
  const entries = readProfilePatch(patch);
  if (entries.length === 0) {
    say(`- ${patch} 无可读 entry（未初始化或为空）——全局档回落冒烟档，第三方模型组缺席`);
  } else {
    const adm = entries.find((e) => e.id === 'agent-default-model');
    say(
      adm === undefined
        ? `- ${patch} 无 agent-default-model entry——读面全局档回落冒烟档（SMOKE_MODEL）`
        : `✓ 全局缺省档: ${((): string => {
            const a = agentBaseModel();
            return `${a.provider}/${a.model}${a.reasoningEffort !== undefined ? ` (${a.reasoningEffort})` : ''}`;
          })()}`,
    );
  }

  // 防递归闸 3（doctor 对账，implementation §10.2）：orchestra-node profile 误装 delegate = 节点会话内 skill
  // 再次委托发车的无限递归——只读检查；profile 缺席/坏形 = 无基线跳过（既有缺席语义）
  const profilePkgPath = join(orchestraProfileDir(), 'package.json');
  if (existsSync(profilePkgPath)) {
    try {
      const bundles = (
        JSON.parse(readFileSync(profilePkgPath, 'utf8')) as { dsh?: { profile?: { bundles?: unknown } } }
      ).dsh?.profile?.bundles;
      if (Array.isArray(bundles) && bundles.includes('@lura/delegate')) {
        say(
          '✗ orchestra-node profile 误装 @lura/delegate——节点即 dsh 会话，skill 会再次委托发车形成无限递归；' +
            '卸载：dsh plugin --profile orchestra-node remove @lura/delegate',
        );
        bad += 1;
      }
    } catch {
      // 坏形 = 无基线，跳过
    }
  }

  const catalog = readModelCatalog();
  const modelCount = catalog.groups.reduce((n, g) => n + g.models.length, 0);
  say(
    `模型目录: ${catalog.groups.map((g) => `${g.provider}×${g.models.length}`).join(' + ') || '（空）'}（共 ${modelCount} 型号）` +
      (catalog.groups.length <= 1 ? '——只有 deepseek-official：若配了第三方模型，检查 patch 的 llm-pi-ai 段' : ''),
  );

  for (const it of dshEnvIssues({}, ver)) {
    if (it.kind === 'version-unsupported') continue; // 已在上方 ✗ 块报过
    say(`! ${describeDshEnvIssues([it])}`);
  }

  // ADR-025 修订决策 7：--fix = web → orchestra-node 配置同步（llm-pi-ai 镜像自动维护，
  // 用户零手工配置；写动作只发生在显式命令——run 前置检查保持纯读）
  if (args.flags.has('fix')) {
    const sync = syncProviderConfigFromProfiles(profilePatchPath());
    if (sync.sources.length === 0) {
      say('- 无可同步源（其他 profile patch 没有 llm-pi-ai / agent-default-model）');
    } else {
      say(
        sync.updatedProviders.length > 0 || sync.filledDefaultModel !== null
          ? `✓ 已同步 ${sync.updatedProviders.length} 个 provider${sync.filledDefaultModel !== null ? ' + 补缺全局档 ' + sync.filledDefaultModel.provider + '/' + sync.filledDefaultModel.model : ''}（源：${sync.sources.length} 个 profile patch）`
          : `- 源无变化（${sync.sources.length} 个 profile patch 已是镜像状态）`,
      );
    }
  }

  const { path: creds, present } = credentialFile();
  say(
    present
      ? `✓ 凭据文件在场（${creds}，内容不校验）`
      : `- 凭据文件缺席（${creds}）——provider 用 apiKeyEnv 环境变量或 dsh web 登录写入`,
  );

  const dataDir = findPiAiDataDir();
  say(
    dataDir === null
      ? `- pi-ai 内置数据目录未定位（dsh 包内）——builtin 目录与 image 声明退化（清单在场仍聚合）`
      : `✓ pi-ai 数据目录: ${dataDir}`,
  );

  if (args.flags.has('verify') && ver !== null && ver.supported) {
    // 探针含 credentials 启用行：dump-config 同时核验换档与凭据插件翻启用（ADR-025 决策 3）
    const probe = renderAgentDefaultModelPatch({ provider: 'doctor-probe', model: 'probe-model' })
      + "- id: credentials\n  name: '@deepseek-ai/dsh-credentials-local'\n  disabled: false\n";
    const tmp = join(args.flags.get('home') ?? defaultHome(), 'doctor-probe.patch.yml');
    writeFileSync(tmp, probe);
    try {
      const plan = spawnPlan('dsh', ['--profile', 'orchestra-node', '--patch', tmp, '--dump-config']);
      const out = execFileSync(plan.file, plan.args, {
        encoding: 'utf8',
        timeout: 60_000,
        windowsHide: true,
        ...(plan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
      const section = out.split('- id: agent-default-model')[1] ?? '';
      const credSection = out.split('- id: credentials')[1] ?? '';
      const modelOk = section.includes('provider: doctor-probe') && section.includes('model: probe-model');
      const credOk = credSection.includes('disabled: false');
      say(
        modelOk && credOk
          ? '✓ spawn patch 生效核验通过（换档 + 凭据插件启用，dump-config 文本级）'
          : `✗ spawn patch 未生效（换档 ${modelOk ? '✓' : '✗'} / 凭据启用 ${credOk ? '✓' : '✗'}——dump-config 与注入不符）`,
      );
      if (!modelOk || !credOk) bad += 1;
    } catch (e) {
      const err = e as { stderr?: string; message?: string };
      const detail = `${err.stderr ?? ''}\n${err.message ?? ''}`;
      say(
        /profile .* does not exist/i.test(detail)
          ? '✗ orchestra-node profile 未物化（缺 package.json/bundles）——先跑 presets install 再核验'
          : `✗ 换档核验未能执行（dsh --dump-config 失败：${String(err.message ?? detail).slice(0, 120)}）`,
      );
      bad += 1;
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  return bad > 0 ? 1 : 0;
}

/** web 用户面（v6 M19，design §18）：界面层——读面 fold/git、动作面 spawn CLI；仅绑定 127.0.0.1 */
async function cmdWeb(args: Args): Promise<number> {
  const portArg = args.flags.get('port') ?? '8787';
  if (!/^\d+$/.test(portArg) || Number(portArg) < 1 || Number(portArg) > 65535) {
    process.stdout?.write?.('usage: web [--port <n>] [--home <dir>] [--presets <dir>]\n');
    return 2;
  }
  const { startWebServer } = await import('./web/server.ts');
  const handle = await startWebServer({
    home: args.flags.get('home') ?? defaultHome(),
    presetsDir: args.flags.get('presets'),
    port: Number(portArg),
  });
  process.stdout?.write?.(`web: http://127.0.0.1:${handle.port}（Ctrl-C 停止；在跑 run 不受影响，可 resume）\n`);
  let exiting = false;
  const shutdown = (): void => {
    if (exiting) return;
    exiting = true;
    handle.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await new Promise<never>(() => {}); // 服务驻留，信号退出
}

/** --version（M29）：包根 package.json 就近读取——src 直跑与 dist 产物同一相对位置（../package.json） */
function cliVersion(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
    version: string;
  };
  return pkg.version;
}

/** 顶层使用说明（-h/--help 与裸跑/未知命令共用同一份输出；帮助文本为纯静态字符串） */
const SUBCOMMANDS: readonly (readonly [string, string])[] = [
  ['init', '注册项目：把源仓克隆为 <home>/projects/<slug>/repo.git'],
  ['projects', '只读列出全部已注册项目与最近 run 状态'],
  ['run', '发起一次交付 run（缺省走 compose 两段式构图）'],
  ['resume', '续跑未终态 run（重放 + 孤儿收敛）'],
  ['confirm', '人工门禁放行续跑；--abort 显式放弃'],
  ['revise', '运行中调整节点参数（模型 / 思考深度 / token 上限 / 时限）'],
  ['stop', '向在跑 run 的 supervisor 转发停止信号（Ctrl-C 语义）'],
  ['fetch', '把已交付 run 的 mainline 物化为用户仓库分支'],
  ['merge', '把 mainline 合入用户仓库（本地集成出口）'],
  ['pr', '推送 run 分支并开 PR（托管集成出口）'],
  ['status', '查看项目 / run 状态（纯事件日志推导）'],
  ['report', '输出交付报告 / 失败归因（纯读侧）'],
  ['gc', '回收 worktree / ref / 缓存 / 镜像（--dry-run 先行）'],
  ['presets', '环境装配与用户 preset 安装（presets install；官方 preset 随包）'],
  ['graphs', '图注册处（list / register / save）'],
  ['models', '列出模型目录（--runtime dsh|codex|agy；--node-model 值域）'],
  ['doctor', '运行时集成面体检（dsh / codex / agy；--verify / --fix）'],
  ['web', '起本机 web 界面（默认 127.0.0.1:8787）'],
];

function usageText(): string {
  return [
    'Lura —— AI 端到端交付运行时',
    '',
    'usage: lura <command> [args]',
    '',
    'commands:',
    ...SUBCOMMANDS.map(([name, desc]) => `  ${name.padEnd(9)} ${desc}`),
    '',
    'examples:',
    'lura init <git-url|本地路径> --name my-proj',
    "lura run --project my-proj --task '修复登录 bug'",
    'lura status --project my-proj',
    'lura fetch --project my-proj --into ~/code/my-proj',
    '',
    'lura -v | --version    打印版本',
    'lura -h | --help       打印本使用说明',
    '',
    '<cmd> -h 查看单命令用法',
    '',
  ].join('\n');
}

/** <cmd> -h 单命令帮助：usage 行与各命令执法点的 usage 行同源同义（改变量须两处同改） */
const COMMAND_HELP: Record<string, string> = {
  init:
    'usage: init <git-url|本地路径> [--name <slug>] [--home <dir>]\n' +
    '注册项目：把源仓克隆为 bare 镜像 <home>/projects/<slug>/repo.git。\n' +
    '--name 缺省取路径/URL 尾段去 .git；源仓未提交变更默认不参与交付（列警告清单）。\n',
  projects:
    'usage: projects [--home <dir>]\n' +
    '只读，列全部已注册项目（slug、源、run 数、最近 run 状态），按最近活跃排序。\n',
  run:
    'usage: run --project <slug> (--task <text> | --task-file <path> | --run <id> --input <sha>) [--attach <path>]... [--source <path>] [--graph <name|path>] [--base <ref>] [--runtime <dsh|codex|agy>] [--budget <tokens>] [--fake] [--inject <node>=<mode>[,...]] [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--jobs N] [--no-plugin] [--home <dir>] [--presets <dir>]\n' +
    '发起一次交付 run。缺省走 compose 两段式构图（composer 制订初始计划）；--graph 显式选图。\n' +
    '--fake = 桩跑（不调模型）；节点级覆盖（--node-*）仅显式 --graph 可用。\n',
  resume:
    'usage: resume --project <slug> --run <id> [--graph <name|path>] [--retry] [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]\n' +
    '续跑未终态 run：重放事件日志 + 收敛孤儿实例后续跑。fake 身份缺省跟随 run_started 记录。\n' +
    '--graph 是调整 run 图的唯一入口：无在途实例时切换修订，复用语义未变的成功节点；failed run 必须同时带 --retry。\n' +
    '--retry = 继续执行失败的 run（ADR-034）：保留已完成节点，从失败处追加一次尝试；每次调用只加一次，规划拒绝等无可续节点时拒绝。\n' +
    '--node-runtime/--node-model/--node-effort/--node-budget/--node-time = 随续跑一并调整节点参数（ADR-038）：已完成的节点不重跑，新参数从下一次派发开始用；failed run 不带 --retry 时参数照常记下，之后 resume --retry 生效。\n' +
    '值留空（如 --node-budget coder=）= 清除该项覆盖，回到节点默认 / 全局基线。\n',
  confirm:
    'usage: confirm --project <slug> --run <id> [--abort] [--fake] [--jobs N] [--home <dir>] [--presets <dir>]\n' +
    '人工门禁放行并续跑（与 resume 同一条续跑路径）；--abort = 显式放弃（run 终态 aborted）。\n' +
    '不接受 --graph；调整 run 图只能用 resume --graph。不接受 --node-*；调整节点参数用 revise。\n',
  revise:
    'usage: revise --project <slug> --run <id> [--node-runtime <node>=<dsh|codex|agy>[,...]] [--node-model <node>=<model>[,...]] [--node-effort <node>=<effort>[,...]] [--node-budget <node>=<tokens>[,...]] [--node-time <node>=<seconds>[,...]] [--wait <ms>] [--home <dir>] [--presets <dir>]\n' +
    '运行中调整节点参数（ADR-038）：只改参数，不启动也不续跑 run；不改图结构，已完成的节点不重跑，\n' +
    '在途尝试按原参数跑完，新参数从下一次派发开始用。supervisor 在跑时请求经 run 级 mailbox 交给它，\n' +
    '缺省最多等 10 秒看结果（--wait 0 不等）；supervisor 不在时直接写入。退出码 0 = 已生效，1 = 被拒绝。\n' +
    '值留空（如 --node-budget coder=）= 清除该项覆盖，回到节点默认 / 全局基线。\n',
  stop:
    'usage: stop --project <slug> --run <id> [--home <dir>]\n' +
    '向在跑 run 的 supervisor 转发 SIGINT 优雅停止（Ctrl-C 语义）；停止后可 resume 续跑或 confirm --abort 放弃。\n',
  fetch:
    'usage: fetch --project <slug> --into <本地仓库路径> [--run <id>] [--home <dir>]\n' +
    '把 run 的 mainline 物化为 --into 仓库的同名分支 run/<id>/mainline；当前分支与工作区零触碰。\n' +
    '--run 缺省取最新 delivered run。集成（合到哪、怎么合）归用户：merge / pr 出口或自行 git。\n',
  merge:
    'usage: merge --project <slug> --into <本地仓库路径> [--run <id>] [--branch main] [--home <dir>]\n' +
    '本地集成出口：无 origin 仓库检出目标分支 --no-ff 合入 run 分支；有 origin 仓库方向反转\n' +
    '（检出 run 分支、main 合进来，测试集成在 run 分支上，推送开 PR 走 pr 出口）。\n' +
    '冲突 = git merge --abort 滚回 + 手工指引诚实停摆，运行时不代决。\n',
  pr:
    'usage: pr --project <slug> [--into <本地仓库路径>] [--run <id>] [--base main] [--gh <path>] [--home <dir>]\n' +
    '托管集成出口：推送 run 分支并 gh pr create。URL 源项目免 --into（镜像直推）；\n' +
    '本地路径源项目需 --into。缺 gh / 推送失败 / 开 PR 失败 = 诚实报错并附等价手工命令。\n',
  status:
    'usage: status --project <slug> [--run <id>] [--home <dir>]\n' +
    '无 --run：列项目全部 run 摘要；有 --run：单 run 明细（实例相位、用量、路由、门禁、终态）。\n' +
    '状态是事件日志 fold 推导 + 进程探活对账（ADR-019），非存储字段。\n',
  report:
    'usage: report --project <slug> --run <id> [--home <dir>]\n' +
    '输出交付报告 / 失败归因的 C 端可读文案（纯读侧；验证结论与 web detail 同一数据路径）。\n',
  gc:
    'usage: gc --project <slug> [--dry-run] [--cache-limit <MiB>] [--home <dir>]\n' +
    '四层回收：终态 run 的 worktree → 实例 ref（保留 mainline/artifacts）→ 缓存 LRU → 带 run label 的镜像。\n' +
    '--dry-run 只报不动；实清后压实对象库。\n',
  presets:
    'usage: presets install [--home <dir>] [--presets <src-dir>] [--reset-official]\n' +
    '官方 preset 随包直接读取，不需要安装。本命令做环境装配：接入 orchestra-node profile（节点代理\n' +
    '协议实现；失败仅警告，保持黑盒模式）、同步模型配置（doctor --fix 同一动作）。默认不改动\n' +
    '<home>/presets 里的用户副本。--presets <src-dir> 把该目录的 preset 装进 <home>/presets（不动其他\n' +
    'preset，同 id 旧副本先唯一备份）；--reset-official 显式把官方同名副本对齐随包（仅整树完全相同的\n' +
    '托管副本删除，其余先唯一备份到 .retired，不覆盖旧备份）。两者不可同时使用。\n',
  graphs:
    'usage: graphs list [--home <dir>]\n' +
    'usage: graphs register <file.yml> [--home <dir>] [--presets <dir>]\n' +
    'usage: graphs save --project <slug> --run <id> [--home <dir>] [--presets <dir>]\n' +
    '图注册处 <home>/graphs/ 的读口与写入口：list 并列枚举注册图与内置图；register 注册本地图文件\n' +
    '（过与运行时相同的静态验证，内置名保留、同 id 拒重名）；save 默认把 run 当前修订图沉淀为命名资产（当前修订存档优先，其次采纳制品与当前图身份）。\n' +
    '删除 = 删文件。\n',
  models:
    'usage: models [--runtime <dsh|codex|agy>] [--home <dir>]\n' +
    '只读，列所选运行时的模型目录（--node-model 的值域；缺省 dsh，--runtime codex 列 codex/<型号>，--runtime agy 列 agy/<型号>）：\n' +
    '按 provider 分组的 <provider>/<型号> 复合 id，标注全局缺省档与 vision（image 输入声明）。\n' +
    '目录不可读时如实列空。\n',
  doctor:
    'usage: doctor [--verify] [--fix] [--home <dir>] [--presets <dir>]\n' +
    'dsh 集成面体检：版本窗口 / profile patch / 模型目录 / 配置矛盾 / 凭据 / pi-ai 数据源；\n' +
    '并列出 Codex 与 Antigravity 运行时（可选）状态：在场 / 版本 / 桥接 / 登录态。\n' +
    '--verify 追加换档 patch 生效核验（dsh --dump-config 文本级）；--fix 执行配置同步。红项退出码 1。\n',
  web:
    'usage: web [--port <n>] [--home <dir>] [--presets <dir>]\n' +
    '起本机 web 界面：默认端口 8787，仅绑定 127.0.0.1。读侧从事件日志 fold；\n' +
    '发起/门禁/resume/fetch 动作 spawn CLI 子进程（CLI 是唯一写路径）。Ctrl-C 优雅关闭。\n',
};

/** -h / --help 出现在位置参数位即帮助请求（`presets install -h`）；`--flag` 的值位不算（`--task "-h"` 是任务文本） */
function helpRequested(rest: readonly string[]): boolean {
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '-h' || a === '--help') return true;
    if (a.startsWith('--') && rest[i + 1] !== undefined && !rest[i + 1]!.startsWith('--')) i++;
  }
  return false;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);
  let code: number;
  if (cmd === '--version' || cmd === '-v') {
    process.stdout?.write?.(`lura ${cliVersion()}\n`);
    code = 0;
  } else if (cmd === '-h' || cmd === '--help') {
    process.stdout?.write?.(usageText());
    code = 0;
  } else if (cmd !== undefined && COMMAND_HELP[cmd] !== undefined && helpRequested(rest)) {
    // <cmd> -h 单命令帮助（含子命令位，如 `presets install -h`）：分发前拦截，不影响任何正常调用路径
    process.stdout?.write?.(COMMAND_HELP[cmd]!);
    code = 0;
  } else if (cmd === 'init') code = await cmdInit(args);
  else if (cmd === 'run') code = await cmdRun(args);
  else if (cmd === 'resume') code = await cmdResume(args);
  else if (cmd === 'confirm') code = await cmdConfirm(args);
  else if (cmd === 'revise') code = await cmdRevise(args);
  else if (cmd === 'stop') code = await cmdStop(args);
  else if (cmd === 'status') code = await cmdStatus(args);
  else if (cmd === 'report') code = await cmdReport(args);
  else if (cmd === 'fetch') code = await cmdFetch(args);
  else if (cmd === 'merge') code = await cmdMerge(args);
  else if (cmd === 'pr') code = await cmdPr(args);
  else if (cmd === 'gc') code = await cmdGc(args);
  else if (cmd === 'presets') code = cmdPresetsInstall(args);
  else if (cmd === 'graphs') code = await cmdGraphs(args);
  else if (cmd === 'projects') code = await cmdProjects(args);
  else if (cmd === 'models') code = cmdModels(args);
  else if (cmd === 'doctor') code = cmdDoctor(args);
  else if (cmd === 'web') code = await cmdWeb(args);
  else {
    // 裸跑与未知命令：同一份使用说明（F3）；退出码保持 2
    process.stdout?.write?.(usageText());
    code = 2;
  }
  process.exit(code);
}

void main().catch((e: Error) => {
  process.stdout?.write?.(`error: ${e.message}\n`);
  process.exit(1);
});
