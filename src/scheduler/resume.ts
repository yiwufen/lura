/**
 * T4.2 崩溃恢复（implementation §4）：事件日志是唯一权威，重放 fold 重建调度态。
 * 孤儿 attempt（spawned 无 exited）先确认进程组死透，再按 crash 走 failAttemptNow——
 * 与在路径径同一图语义（retry/exhausted/failRun），收敛后交 runGraph 续跑。
 * v4 断电硬化（ADR-009 背景）：exited 已落而收集登记未落（断电于退出与 contract 验证/登记之间）
 * 的 attempt 不在孤儿定义内（有 exited）但同样卡死重放（phase running 永不收敛）——
 * 同走 failAttemptNow（crash 语义：收集不完整 = 交付未发生）。
 * 已知残余风险：pid 复用可能误伤无关进程组（窗口小，v1 接受，§8.5 记录）。
 */
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import type { FrozenGraph } from '../graph/loader.ts';
import type { Registry } from '../nodespec/registry.ts';
import { fold } from '../events/fold.ts';
import { EventLog } from '../events/log.ts';
import { removeWorktree } from '../repo/worktree.ts';
import { runGraph, failAttemptNow, type RunCtx, type RunResult } from './loop.ts';
import { reopenTargets } from './reopen.ts';
import { ensureGroupDead } from './process.ts';
import { NodeEventTail, pluginTurnText, refineFailureKind } from './nodeevents.ts';

export interface ResumeOptions {
  root: string;
  repoDir: string;
  runId: string;
  graph: FrozenGraph;
  jobs?: number;
  fake?: { behaviors?: Record<string, string> } | null;
  /** 真节点解析 dsh 资产与节点 patch 的根（fake 路径不消费） */
  home?: string;
  /** 用户层 preset 目录（--presets）；与 runGraph 同语义 */
  presetsDir?: string;
  /** 强制黑盒（v1.5）：与 runGraph 同语义 */
  noPlugin?: boolean;
  /** preset 注册表（v5，ADR-010）：compose 阶段尚未采纳时 resume 重裁图制品用 */
  registry?: Registry;
  /** 重试退避基值 ms（v4）：透传 runGraph */
  backoffBaseMs?: number;
  signal?: AbortSignal;
  /** stop_requested 事件信号名来源（cli rig；缺省则事件不记 signal） */
  stopSignalName?: () => 'SIGINT' | 'SIGTERM' | null;
  /** ADR-034 失败 run 续命：对 failed 终态追加一次尝试（每次调用只加一次，不自动循环） */
  retry?: boolean;
}

export async function resumeRun(opts: ResumeOptions): Promise<RunResult> {
  mkdirSync(join(opts.root, 'events'), { recursive: true });
  const log = new EventLog(join(opts.root, 'events', `${opts.runId}.jsonl`));
  const existing = log.readAll();
  if (existing.length === 0) {
    throw new Error(`resume: no event log for run '${opts.runId}'`);
  }
  let state = fold(existing);
  // 续命只对用户动手时已 failed 的 run 生效：中断 run 带 --retry 若在收敛中判失败，按普通 resume 返回失败
  const reopenEligible = opts.retry === true && state.terminal?.status === 'failed';
  if (state.terminal?.status && !reopenEligible) {
    // 已终态：幂等返回既有结果（runGraph 的终态防御同款语义）。
    // ADR-034：只有 failed 可续（续命路径落到下方收敛 + 重开）；delivered/aborted 带 --retry 也幂等、零事件。
    return {
      runId: opts.runId,
      status: state.terminal.status,
      why: state.terminal.why,
      mainline: state.terminal.mainline,
    };
  }
  if (!state.run) {
    throw new Error(`resume: event log for run '${opts.runId}' lacks run_started`);
  }
  const task = state.run.task;
  if (task === undefined) {
    throw new Error(`resume: run_started has no task on record; cannot re-compose jobs`);
  }

  // 孤儿收敛（design §10.6）：先确保进程组死透（存活即杀），再落事件走图语义
  const ctx: RunCtx = { run: opts.runId, graph: opts.graph, repoDir: opts.repoDir, log, inflight: new Map() };
  // ADR-034：续命路径上孤儿收敛判出的 run 失败不止步——其余在途实例仍须收敛完（否则重开后
  // 遗留 running 相位落死锁判定），终态由随后的 run_reopened 清除；非续命路径保持终态后零事件。
  const stopOnFail = !opts.retry;
  const spawnedPid = new Map<string, number>();
  for (const ev of existing) {
    if (ev.type === 'spawned') spawnedPid.set(ev.inst, ev.pid);
  }
  for (const inst of state.orphans) {
    const s = state.insts.get(inst);
    if (!s) continue;
    const pid = spawnedPid.get(inst);
    let killGap = false;
    if (pid !== undefined) {
      killGap = (await ensureGroupDead(pid)) === 'incapable';
      if (killGap) {
        // 能力缺席（§6.14 刀 A）：未发任何信号、进程可能仍在——落审计缺口；收敛记账照旧（run 不悬置）
        log.append({ type: 'enforcement_gap', inst, op: 'orphan-convergence', pid });
      }
    }
    // 协议残留可读（v1.5）：孤儿被杀时插件无从写终态，但 NDJSON 尾部仍可归因
    const facts = s.worktree
      ? new NodeEventTail(join(s.worktree.path, '.node-agent', 'events.jsonl'), inst).facts()
      : { sawHello: false, impl: null as string | null, lastTurn: null };
    log.append({
      type: 'exited',
      inst,
      code: -1,
      wall_s: 0,
      detail: facts.sawHello
        ? { impl: facts.impl ?? undefined, reason: facts.lastTurn?.reason }
        : undefined,
    });
    const kind = refineFailureKind('crash', facts);
    const failed = await failAttemptNow(
      ctx,
      {
        inst,
        node: s.node,
        attempt: s.attempt,
        ...(s.slot !== undefined ? { slot: s.slot } : {}),
      },
      kind,
      `孤儿 attempt 收敛：supervisor 中断后重放（pid=${pid ?? '?'}，design §10.6）` +
        (facts.sawHello ? `；插件残留 ${pluginTurnText(facts)}` : '') +
        (killGap ? '；组杀不可用（平台无组寻址能力），进程可能仍在' : ''),
    );
    if (s.worktree) {
      await removeWorktree(opts.repoDir, s.worktree.path, { force: true }).catch(() => undefined);
    }
    if (failed && stopOnFail) return failed;
  }

  // 未收集 attempt（v4 硬化）：进程已退出但收集/登记未落——无需杀进程，
  // 尾部残留仍可归因；attempt 间零共享状态 ⇒ 重试全新物化
  for (const [inst, s] of state.insts) {
    if (s.phase !== 'running' || s.exitedCode === undefined) continue;
    const facts = s.worktree
      ? new NodeEventTail(join(s.worktree.path, '.node-agent', 'events.jsonl'), inst).facts()
      : { sawHello: false, impl: null as string | null, lastTurn: null };
    const failed = await failAttemptNow(
      ctx,
      { inst, node: s.node, attempt: s.attempt, ...(s.slot !== undefined ? { slot: s.slot } : {}) },
      refineFailureKind('crash', facts),
      `未收集 attempt 收敛：supervisor 断电于退出（exit=${s.exitedCode}）与收集登记之间——` +
        `交付未发生，按 crash 走图语义（design §10.6 / ADR-009 v4 硬化）` +
        (facts.sawHello ? `；插件残留 ${pluginTurnText(facts)}` : ''),
    );
    if (s.worktree) {
      await removeWorktree(opts.repoDir, s.worktree.path, { force: true }).catch(() => undefined);
    }
    if (failed && stopOnFail) return failed;
  }

  // ADR-034 续命：目标以收敛后的事件日志为准——每条失败轨各追加一次尝试（目标选择见 reopen.ts）。
  // 只对进入时已 failed 的 run 生效；非终态 run 带 --retry 等价普通 resume。
  if (reopenEligible) {
    state = fold(log.readAll());
    if (state.terminal?.status === 'failed') {
      const targets = reopenTargets(state);
      if (targets.length === 0) {
        throw new Error(
          `resume --retry：run '${opts.runId}' 没有可续的失败节点尝试（规划拒绝执行、fanout goto 或未派发过 goto 等）——按原因修任务或图后重新发起`,
        );
      }
      for (const target of targets) {
        if (state.insts.has(target.inst)) {
          throw new Error(
            `resume --retry：目标实例 '${target.inst}' 已存在——事件日志与 attempt 编号不一致，拒绝续命`,
          );
        }
        log.append({ type: 'run_reopened', by: 'user', ...target });
      }
    }
  }

  return runGraph({
    root: opts.root,
    repoDir: opts.repoDir,
    base: state.run.base,
    graph: opts.graph,
    task,
    jobs: opts.jobs,
    runId: opts.runId,
    fake: opts.fake,
    home: opts.home,
    presetsDir: opts.presetsDir,
    noPlugin: opts.noPlugin,
    registry: opts.registry,
    backoffBaseMs: opts.backoffBaseMs,
    signal: opts.signal,
    stopSignalName: opts.stopSignalName,
    // ADR-032：运行时是 run 的既定事实，续跑回放不切换
    runtime: state.run.runtime ?? 'dsh',
  });
}
