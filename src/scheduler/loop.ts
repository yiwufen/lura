import { existsSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { cpus } from 'node:os';
import type { FrozenGraph } from '../graph/loader.ts';
import { resolveInputs } from '../graph/loader.ts';
import type { FailureRouteDecl } from '../graph/schema.ts';
import { fold, type FoldState } from '../events/fold.ts';
import { EventLog } from '../events/log.ts';
import { addWorktree, removeWorktree } from '../repo/worktree.ts';
import { git } from '../repo/git.ts';
import { artifactsRef, instBranch, mainlineBranch, revParse } from '../repo/refs.ts';
import { materialize } from '../repo/artifacts/materialize.ts';
import { registerArtifacts } from '../repo/artifacts/registry.ts';
import { launchNode, type Launched, type NodeExecutable } from './process.ts';
import type { SpawnResult } from './process.ts';
import { NodeEventTail, refineFailureKind } from './nodeevents.ts';
import { BudgetGuard, tokensTotal } from './budget.ts';
import {
  escalationRoute,
  exitHolds,
  isAbandoned,
  routeFiredCount,
  verdictOutputOf,
  verdictRouteOf,
} from './routing.ts';
import { realNodeExecutable } from './exec.ts';
import { enhancedProfileReady } from '../nodespec/profile.ts';
import { validateContract } from '../contract/validate.ts';
import { composeJob, type JobInput } from '../job/compose.ts';
import type { FakePlan, FakePluginPlan } from '../fake/plan.ts';
import { parseBehavior } from '../fake/plan.ts';
import { defaultHome } from '../repo/project.ts';
import { defaultPresetsDir } from '../nodespec/registry.ts';

/**
 * 派发循环（roadmap T2.2，design §10.3）——运行时的心脏。
 * 每轮从磁盘全量重放 fold（日志小、确定性，崩溃恢复零额外机制）；
 * 就绪判定 = seq 比较规则（implementation §6.9）；失败处置 = 查表路由，零智能（design §10.5）。
 */

const FAKE_SCRIPT = join(import.meta.dirname, '..', 'fake', 'node.ts');

export interface RunGraphOptions {
  root: string;
  repoDir: string;
  base: string | null;
  graph: FrozenGraph;
  task: string;
  jobs?: number;
  runId?: string;
  fake?: { behaviors?: Record<string, string>; plugins?: Record<string, FakePluginPlan> } | null;
  /** 真节点解析 dsh 资产与节点 patch 的根（fake 路径不消费） */
  home?: string;
  presetsDir?: string;
  /** 强制黑盒（v1.5）：禁用 orchestra-node 增强探测——降级演示与对照用 */
  noPlugin?: boolean;
  /** 优雅关闭（implementation §4）：abort 后停派发、SIGTERM 全部在跑进程组后返回 interrupted；
   * 不落任何节点事件——被终止的 attempt 保持孤儿态（spawned 无 exited），
   * 与 kill -9 同路径，由 resume 统一收敛，run 不终态 */
  signal?: AbortSignal;
  /** 每次物化后、spawn 前回调（测试断言 inputs/检出内容用） */
  onSpawned?: (info: { inst: string; node: string; worktree: string }) => void;
}

export interface RunResult {
  runId: string;
  status: 'delivered' | 'failed' | 'interrupted';
  why: string;
  mainline?: string;
}

export function genRunId(): string {
  return `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

interface Inflight {
  inst: string;
  node: string;
  attempt: number;
  wt: string;
  branch: string;
  base: string;
  launched: Launched;
  job: ReturnType<typeof composeJob>;
  /** 节点代理协议上行 tail（v1.5）：usage/hello 实时落事件 + 退出归因 */
  tail: NodeEventTail;
  /** token 预算守卫（v1.5 M6）：node-spec 声明 max_tokens 时创建 */
  guard: BudgetGuard | null;
}

function latestSucceededBranch(state: FoldState, node: string): string | null {
  return latestSucceededInst(state, node)?.branch ?? null;
}

/** 生产节点最新成功实例（最新 attempt 胜出，与 mainline 快进同规则）；file 信道消费指针由此解析 */
function latestSucceededInst(state: FoldState, node: string): { inst: string; branch: string } | null {
  let best: { attempt: number; inst: string; branch: string } | null = null;
  for (const [name, s] of state.insts) {
    if (s.node !== node || s.phase !== 'succeeded' || !s.worktree) continue;
    if (!best || s.attempt > best.attempt) best = { attempt: s.attempt, inst: name, branch: s.worktree.branch };
  }
  return best;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function signalFired(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.onabort = () => resolve();
  });
}

/** 失败处置的共享上下文：runGraph 在线路径与 resume 孤儿收敛走同一语义（防分叉） */
export interface RunCtx {
  run: string;
  graph: FrozenGraph;
  repoDir: string;
  log: EventLog;
  /** resume 收敛时无进程在途，传空 Map */
  inflight: Map<string, Inflight>;
}

export interface AttemptRef {
  inst: string;
  node: string;
  attempt: number;
}

async function cleanupWorktreesOf(ctx: RunCtx): Promise<void> {
  const state = fold(ctx.log.readAll());
  for (const s of state.insts.values()) {
    if (s.worktree) {
      // force：inputs/ 物化副本与未跟踪产物留在工作区会让 remove 拒绝；
      // 已交付产出在制品树/分支上，工作区残留无保留价值（分支 ref 保留）
      // 回收失败不阻断终态（gc 兜底）
      await removeWorktree(ctx.repoDir, s.worktree.path, { force: true }).catch(() => undefined);
    }
  }
}

export async function failRunNow(ctx: RunCtx, why: string): Promise<RunResult> {
  await Promise.all([...ctx.inflight.values()].map((f) => f.launched.done.catch(() => undefined)));
  ctx.inflight.clear();
  ctx.log.append({ type: 'run_terminal', status: 'failed', why });
  await cleanupWorktreesOf(ctx);
  return { runId: ctx.run, status: 'failed', why };
}

/**
 * 路由触发（ADR-007）：预算内即发 routed（谓词原文进事件）；
 * 超限 ⇒ goto 节点升级单跳（升级路由自身同样受预算约束）或诚实地板。
 */
async function fireRoute(
  ctx: RunCtx,
  trigger: string,
  route: FailureRouteDecl,
  budgetWhy: string,
): Promise<RunResult | null> {
  const state = fold(ctx.log.readAll());
  if (route.max !== undefined && routeFiredCount(state, route, trigger) >= route.max) {
    const esc = escalationRoute(ctx.graph, route.goto, null);
    if (esc && esc !== route && (esc.max === undefined || routeFiredCount(state, esc, route.goto) < esc.max)) {
      ctx.log.append({ type: 'routed', from: route.goto, to: esc.goto, on: esc.on.raw, with: [...esc.with] });
      return null;
    }
    return failRunNow(ctx, budgetWhy);
  }
  ctx.log.append({ type: 'routed', from: trigger, to: route.goto, on: route.on.raw, with: [...route.with] });
  return null;
}

export async function failAttemptNow(
  ctx: RunCtx,
  f: AttemptRef,
  kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted',
  detail: string,
): Promise<RunResult | null> {
  const node = ctx.graph.nodes.find((n) => n.name === f.node)!;
  const failedCount =
    [...fold(ctx.log.readAll()).insts.values()].filter((s) => s.node === f.node && s.phase === 'failed').length + 1;
  const decl = node.retry;
  const willRetry = decl !== undefined && failedCount <= decl.max && decl.on.includes(kind);
  ctx.log.append({ type: 'attempt_failed', inst: f.inst, kind, retry: willRetry });
  if (willRetry) {
    const facts = fold(ctx.log.readAll()).nodeFacts.get(f.node);
    const attempt = (facts?.attempts ?? 0) + 1;
    ctx.log.append({ type: 'node_ready', node: f.node, inst: `${f.node}-${attempt}`, attempt });
    return null;
  }
  // 升级路由（ADR-007）：kind:<k> 特异优先于 exhausted 泛化
  const esc = escalationRoute(ctx.graph, f.node, kind);
  if (esc) {
    return fireRoute(
      ctx,
      f.node,
      esc,
      `节点 '${f.node}' 的升级路由（${esc.on.raw} → ${esc.goto}）预算耗尽，max=${esc.max ?? '∞'}——诚实地板（design §10.5 / ADR-007）`,
    );
  }
  return failRunNow(
    ctx,
    `节点 '${f.node}' 第 ${f.attempt} 次尝试失败（${kind}）：${detail}。` +
      `重试耗尽且图未声明升级路由——按诚实地板判 run 终态失败（design §10.5）`,
  );
}

export async function runGraph(opts: RunGraphOptions): Promise<RunResult> {
  const run = opts.runId ?? genRunId();
  const g = opts.graph;
  const jobs = opts.jobs ?? Math.max(1, Math.min(2, cpus().length - 1));
  const eventsDir = join(opts.root, 'events');
  mkdirSync(eventsDir, { recursive: true });
  const log = new EventLog(join(eventsDir, `${run}.jsonl`));

  // resume 幂等（T4.2）：日志非空 = 续跑既有 run——不重发 run_started，base 以日志为准
  const existing = existsSync(join(eventsDir, `${run}.jsonl`)) ? log.readAll() : [];
  const prior = existing.length > 0 ? fold(existing).run : null;
  if (existing.length > 0 && !prior) {
    throw new Error(`event log for run ${run} lacks run_started; cannot resume`);
  }
  const base = prior?.base ?? opts.base;
  if (base === null) {
    throw new Error(`runGraph: project has no base commit (empty entry); graph ${g.id} requires one`);
  }
  if (!prior) {
    log.append({ type: 'run_started', run, graph: g.id, base, task: opts.task });
  }

  const inflight = new Map<string, Inflight>();
  const ctx: RunCtx = { run, graph: g, repoDir: opts.repoDir, log, inflight };

  const cleanupWorktrees = (): Promise<void> => cleanupWorktreesOf(ctx);

  const failRun = (why: string): Promise<RunResult> => failRunNow(ctx, why);

  const failAttempt = (
    f: AttemptRef,
    kind: 'crash' | 'timeout' | 'contract' | 'budget-exhausted',
    detail: string,
  ): Promise<RunResult | null> => failAttemptNow(ctx, f, kind, detail);

  const handleExit = async (f: Inflight, res: SpawnResult): Promise<RunResult | null> => {
    // 协议终读（v1.5）：停止轮询、补落剩余事件后折叠尾部，增强归因（黑盒观察永远兜底）
    f.tail.stop();
    const flushed: Event[] = [];
    f.tail.flush((events) => {
      flushed.push(...events);
    });
    // 短命节点的读数可能只经 flush 到达：跑一次 guard 检查保证超限必有 node_injected 审计记录
    // （此时注入命令发给将退/已退进程必然无效果——事件仅作审计事实）
    if (f.guard) {
      const lastUsage = [...flushed].reverse().find((ev): ev is Extract<Event, { type: 'node_usage' }> => ev.type === 'node_usage');
      if (lastUsage) {
        const auditEv = await f.guard.onUsage(tokensTotal(lastUsage.tokens));
        if (auditEv) flushed.push(auditEv);
      }
    }
    for (const ev of flushed) log.append(ev);
    const facts = f.tail.facts();
    log.append({
      type: 'exited',
      inst: f.inst,
      code: res.code ?? -1,
      wall_s: Math.round(res.wallS * 1000) / 1000,
      detail: facts.sawHello
        ? { impl: facts.impl ?? undefined, reason: facts.lastTurn?.reason }
        : undefined,
    });
    if (res.timedOut || res.code !== 0) {
      const observed = res.timedOut ? ('timeout' as const) : ('crash' as const);
      // supervisor 主动 cancel（硬限）的退出归因为 budget-exhausted；插件 reason=aborted 佐证
      const kind =
        observed === 'crash' && f.guard?.didCancel
          ? ('budget-exhausted' as const)
          : refineFailureKind(observed, facts);
      const pluginDetail = facts.sawHello
        ? `；插件 ${facts.impl} 最后 turn reason=${facts.lastTurn?.reason ?? '-'}`
        : '';
      return failAttempt(f, kind, `exit=${res.code} signal=${res.signal ?? '-'}${pluginDetail}`);
    }

    const node = g.nodes.find((n) => n.name === f.node)!;
    const contract = await validateContract(opts.repoDir, {
      spec: node.spec,
      worktree: f.wt,
      branch: f.branch,
      baseCommit: f.base,
      verdictOutput: verdictOutputOf(g, node),
    });
    log.append({
      type: 'contract_checked',
      inst: f.inst,
      ok: contract.ok,
      missing: contract.problems,
      ...(contract.verdict !== null ? { verdict: contract.verdict } : {}),
    });
    if (!contract.ok) {
      return failAttempt(f, 'contract', contract.problems.join('; '));
    }

    const entries = Object.entries(node.spec.outputs)
      .filter(([, o]) => o.channel === 'file' && o.path)
      .map(([, o]) => ({ path: `${f.inst}/${basename(o.path as string)}`, file: join(f.wt, o.path as string) }));
    const metaInputs = Object.entries(f.job.inputs).map(([type, i]) => `${type}:${i.producerInst}`);
    let commit = '';
    let blobs: { p: string; sha: string }[] = [];
    if (entries.length > 0) {
      const reg = await registerArtifacts(opts.repoDir, run, entries, {
        run,
        node: f.node,
        inst: f.inst,
        attempt: f.attempt,
        preset: `${node.spec.id}@${node.spec.version}`,
        inputs: metaInputs,
      });
      commit = reg.commit;
      blobs = reg.blobs.filter((b) => !b.p.startsWith('.meta/'));
    } else {
      // 纯 git 信道节点：无文件制品可入树，登记事件记录分支 tip，保证下游就绪判定统一
      commit = (await revParse(opts.repoDir, f.branch)) ?? '';
    }
    log.append({ type: 'registered', inst: f.inst, commit, blobs });

    // verdict = red 是路由事实不是失败（design §10.4）；
    // 无路由认领 = 未收敛的交付不许 delivered；有路由则经 fireRoute 受反馈预算约束（ADR-007）
    if (contract.verdict === 'red') {
      const route = verdictRouteOf(g, node);
      if (!route) {
        return failRun(
          `节点 '${f.node}' 交付 verdict=red，但图未声明任何路由认领——未收敛的交付不许 delivered（design §10.4 / ADR-007 诚实地板）`,
        );
      }
      const out = await fireRoute(
        ctx,
        f.node,
        route,
        `反馈预算耗尽：路由 ${f.node} --${route.on.raw}--> ${route.goto} 的 max=${route.max} 已用尽，` +
          `且 ${route.goto} 无可用升级路由——诚实地板（design §10.5 / ADR-007）`,
      );
      if (out) return out;
    }
    return null;
  };

  const dispatch = async (state: FoldState, instName: string): Promise<void> => {
    const s = state.insts.get(instName)!;
    const node = g.nodes.find((n) => n.name === s.node)!;
    const wtPath = join(opts.root, 'worktrees', `${run}-${instName}`);
    const branch = instBranch(run, instName);

    // 输入指针解析（design §8.3）：git 信道 = 生产者最新成功实例的分支出芽；
    // file 信道 = 该实例命名空间下的树路径 <inst>/<basename>
    const inputs = resolveInputs(g, node.name);
    const jobInputs: Record<string, JobInput> = {};
    let sproutBase = base;
    for (const [type, input] of Object.entries(inputs)) {
      const p = latestSucceededInst(state, input.producer);
      if (!p) {
        throw new Error(`dispatch: producer '${input.producer}' of '${node.name}' has no succeeded instance`);
      }
      if (input.channel === 'git') {
        if (sproutBase === base) sproutBase = p.branch;
        jobInputs[type] = { channel: 'git', producerInst: p.inst };
      } else {
        jobInputs[type] = {
          channel: 'file',
          producerInst: p.inst,
          treePath: `${p.inst}/${basename(input.path as string)}`,
        };
      }
    }

    // 反馈载荷（ADR-007 with 证据回带）：指向本节点的路由 with 类型按触发端最新登记实例解析——
    // 生产节点带着验证证据修复，不盲修；旧报告即最新验证状态，如实携带（无新鲜度特判）
    for (const r of g.failureRoutes) {
      if (r.goto !== node.name) continue;
      const trigger = r.scope.kind === 'edge' ? r.scope.to : r.scope.node;
      const trigNode = g.nodes.find((n) => n.name === trigger);
      const p = trigNode ? latestSucceededInst(state, trigger) : null;
      if (!trigNode || !p) continue;
      for (const t of r.with) {
        if (jobInputs[t] !== undefined) continue;
        const out = trigNode.spec.outputs[t];
        if (out?.channel === 'file' && out.path) {
          jobInputs[t] = { channel: 'file', producerInst: p.inst, treePath: `${p.inst}/${basename(out.path)}` };
        }
      }
    }

    await addWorktree(opts.repoDir, { path: wtPath, branch, base: sproutBase });
    log.append({ type: 'worktree_added', inst: instName, path: wtPath, branch });

    const filePaths = Object.values(jobInputs)
      .filter((i): i is { channel: 'file'; producerInst: string; treePath: string } => i.channel === 'file')
      .map((i) => i.treePath);
    if (filePaths.length > 0) {
      await materialize(opts.repoDir, artifactsRef(run), join(wtPath, 'inputs'), { paths: filePaths });
    }

    const job = composeJob({ graph: g, node: node.name, branch, base: sproutBase, task: opts.task, inputs: jobInputs });

    // 节点代理协议（v1.5）：上行文件与下行 socket 地址经 env 交付——插件侧零路径知识（协议公理 2）
    const agentDir = join(wtPath, '.node-agent');
    const eventsFile = join(agentDir, 'events.jsonl');

    let exe: NodeExecutable;
    let env: Record<string, string | undefined> | undefined;
    if (opts.fake) {
      const behavior = parseBehavior(opts.fake.behaviors?.[node.name] ?? 'ok');
      const plan: FakePlan = {
        preset: `${node.spec.id}@${node.spec.version}`,
        node: node.name,
        attempt: s.attempt,
        outputs: node.spec.outputs as Record<string, { channel: 'git' | 'file'; path?: string }>,
        mode: behavior.mode,
        ...(behavior.redRounds !== undefined ? { redRounds: behavior.redRounds } : {}),
        verdictOutput: verdictOutputOf(g, node) ?? undefined,
        plugin: opts.fake.plugins?.[node.name],
      };
      exe = { file: process.execPath, args: [FAKE_SCRIPT] };
      env = { FAKE_NODE_PLAN: JSON.stringify(plan) };
    } else {
      // T3.4 真节点：dsh headless + 双 --patch；env 继承父环境（R5：编排变量不走 .env 走进程 env）
      // v1.5 增强探测：协议实现已在 orchestra-node profile 装配即切换（认协议不认包，缺席即黑盒）
      exe = realNodeExecutable({
        home: opts.home ?? defaultHome(),
        presetsDir: opts.presetsDir ?? defaultPresetsDir(),
        presetId: node.spec.id,
        jobText: job.text,
        profile: !opts.noPlugin && enhancedProfileReady() ? 'orchestra-node' : 'headless',
      });
      // git 信道节点必须在 worktree 内 commit，而 worktree 的 git 元数据在 repo.git（cwd 外）；
      // dsh sandbox-policy 的 workspace-write 每会话只有一个可写根（session cwd），
      // 无法加第二个根——按节点注入 DSH_PERMISSION_MODE 放开文件沙箱（T4.5 真跑实测发现，
      // 玩具场景接受；v4 生产化再收敛）
      if (Object.values(node.spec.outputs).some((o) => o.channel === 'git')) {
        env = { DSH_PERMISSION_MODE: 'danger-full-access' };
      }
    }
    env = { ...env, NODE_AGENT_EVENTS_FILE: eventsFile, NODE_AGENT_CTRL_SOCKET: join(agentDir, 'ctrl.sock') };

    const launched = launchNode(exe, {
      cwd: wtPath,
      env,
      wallClockS: node.spec.budget.wall_clock_s,
    });
    const sockPath = join(agentDir, 'ctrl.sock');
    const guard = node.spec.budget.max_tokens
      ? new BudgetGuard(sockPath, node.spec.budget.max_tokens, instName)
      : null;
    const tail = new NodeEventTail(eventsFile, instName);
    tail.start(async (events) => {
      for (const ev of events) {
        log.append(ev);
        if (guard && ev.type === 'node_usage') {
          const actionEv = await guard.onUsage(tokensTotal(ev.tokens));
          if (actionEv) log.append(actionEv);
        }
      }
    });
    log.append({ type: 'spawned', inst: instName, pid: launched.pid, job_sha: job.sha });
    inflight.set(instName, {
      inst: instName,
      node: s.node,
      attempt: s.attempt,
      wt: wtPath,
      branch,
      base: sproutBase,
      launched,
      job,
      tail,
      guard,
    });
    opts.onSpawned?.({ inst: instName, node: node.name, worktree: wtPath });
  };

  while (true) {
    let state = fold(log.readAll());
    if (state.terminal?.status) {
      // 已终态（resume 场景防御）：直接按既有终态返回
      return {
        runId: run,
        status: state.terminal.status,
        why: state.terminal.why,
        mainline: state.terminal.mainline,
      };
    }

    // 关闭信号且无在跑进程：run 保持非终态退出（事件日志完整，可 resume）
    if (opts.signal?.aborted && inflight.size === 0) {
      return {
        runId: run,
        status: 'interrupted',
        why: 'supervisor 收到关闭信号；run 未终态，可用 resume 续跑',
      };
    }

    // ① 就绪扫描：为满足 seq 规则且无在途尝试的节点发 node_ready（implementation §6.9）
    for (const node of g.nodes) {
      const fact = state.nodeFacts.get(node.name);
      const hasActive = [...state.insts.values()].some(
        (s) => s.node === node.name && (s.phase === 'ready' || s.phase === 'running'),
      );
      if (hasActive) continue;
      const lastReady = fact?.lastReadySeq ?? 0;
      // 路由重臂（ADR-007）：routed{to: N} 后未再派发 ⇒ when 门控豁免——
      // 路由是声明过的红路径（证据经 with 载荷直达），门控只拦未声明的红前进
      const routeArmed = lastReady === 0 && state.routes.some((r) => r.to === node.name);
      // 每条入边：全体生产者都已有产出（完备性）且至少一个晚于本节点上次尝试（新鲜度）——
      // 后者保证 verdict 回路由后只需重跑的生产者重新登记，静态生产者不算欠账；
      // when 出口谓词（v2）：全体 from 成员最新 verdict 满足才算边满足——红时不前进（ADR-007）
      const eligible =
        node.inEdges.length === 0
          ? lastReady === 0
          : node.inEdges.every((e) => {
              const regs = e.from.map((p) => state.nodeFacts.get(p)?.lastRegSeq ?? 0);
              if (!(Math.min(...regs) > 0 && Math.max(...regs) > lastReady)) return false;
              return e.when === undefined || routeArmed || exitHolds(state, e.from, e.when);
            });
      if (eligible) {
        const attempt = (fact?.attempts ?? 0) + 1;
        log.append({ type: 'node_ready', node: node.name, inst: `${node.name}-${attempt}`, attempt });
      }
    }
    state = fold(log.readAll());

    // ② 派发：每个节点取最高 attempt 的 ready inst，占满并发槽为止
    const readyByNode = new Map<string, string>();
    for (const [instName, s] of state.insts) {
      if (s.phase !== 'ready' || inflight.has(instName)) continue;
      const cur = readyByNode.get(s.node);
      if (!cur || s.attempt > (state.insts.get(cur)?.attempt ?? 0)) readyByNode.set(s.node, instName);
    }
    for (const instName of readyByNode.values()) {
      if (opts.signal?.aborted) break; // 收到关闭信号：不再派新节点
      if (inflight.size >= jobs) break;
      if ([...inflight.values()].some((f) => f.inst === instName || f.node === state.insts.get(instName)?.node)) continue;
      await dispatch(state, instName);
    }

    if (inflight.size === 0) {
      // v2 终态定界（ADR-007）：每个节点有终局 = 成功交付 或 被升级路由放弃（routed 事件推导，零新增持久字段）
      const settled = g.nodes.filter((n) => (state.nodeFacts.get(n.name)?.lastRegSeq ?? 0) > 0);
      const abandoned = g.nodes.filter(
        (n) => !settled.includes(n) && isAbandoned(state, n.name),
      );
      if (settled.length + abandoned.length === g.nodes.length) {
        const mainline = await advanceMainline(opts.repoDir, run, base, g, state);
        const why =
          abandoned.length === 0
            ? `图 ${g.id} 全部 ${g.nodes.length} 个节点成功交付`
            : `图 ${g.id} 收敛交付：${settled.length} 个节点成功，${abandoned.length} 个被升级路由放弃` +
              `（${abandoned.map((n) => n.name).join('、')}，证据链见路由记录）`;
        log.append({ type: 'run_terminal', status: 'delivered', mainline, why });
        await cleanupWorktrees();
        return { runId: run, status: 'delivered', why, mainline };
      }
      throw new Error(`scheduler deadlock in run ${run}: no inflight, no ready, nodes without terminal outcome`);
    }

    // ③ 等最早退出的进程，处理后再评估（失败终态由处理器经 failRun 直接返回）；
    // 关闭信号唤醒时只终止进程组、不落节点事件——attempt 留作孤儿由 resume 收敛
    if (opts.signal) {
      await Promise.race([
        Promise.race([...inflight.values()].map((f) => f.launched.done.catch(() => undefined))),
        signalFired(opts.signal),
      ]);
      if (opts.signal.aborted) {
        for (const f of inflight.values()) {
          f.launched.terminate();
          f.tail.stop();
        }
        await Promise.race([
          Promise.all([...inflight.values()].map((f) => f.launched.done.catch(() => undefined))),
          sleep(2500),
        ]);
        return {
          runId: run,
          status: 'interrupted',
          why: 'supervisor 收到关闭信号；run 未终态，可用 resume 续跑',
        };
      }
    }
    const doneInst = await Promise.race(
      [...inflight.keys()].map(async (name) => {
        const f = inflight.get(name)!;
        await f.launched.done.catch(() => undefined);
        return name;
      }),
    );
    const f = inflight.get(doneInst)!;
    inflight.delete(doneInst);
    const result = await handleExit(f, await f.launched.done);
    if (result) return result;
  }
}

/** mainline 前进（design §7.5）：v1 线性图 = 快进到唯一 git 信道生产者分支 tip */
async function advanceMainline(
  repoDir: string,
  run: string,
  base: string,
  g: FrozenGraph,
  state: FoldState,
): Promise<string | undefined> {
  const gitProducers = g.nodes.filter((n) =>
    Object.entries(n.spec.outputs).some(([name, o]) => o.channel === 'git' && n.spec.produces.includes(name)),
  );
  const target = gitProducers.length === 1 ? latestSucceededBranch(state, gitProducers[0]!.name) : null;
  const sha = target !== null ? await revParse(repoDir, target) : null;
  const tip = sha ?? base;
  await git(['update-ref', mainlineBranch(run), tip], { gitDir: repoDir });
  return target !== null ? `${mainlineBranch(run)}@${tip}` : undefined;
}
