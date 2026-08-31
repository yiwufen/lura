import type { Envelope } from './types.ts';

/** design §10.2 状态机的推导相位；cancelled 留给 M2+ 的 run 级取消事件 */
export type InstPhase = 'ready' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface InstState {
  node: string;
  attempt: number;
  phase: InstPhase;
  /** 进程退出码：undefined 且 phase=running ⇒ 孤儿 attempt */
  exitedCode?: number;
  worktree?: { path: string; branch: string };
}

export interface Registration {
  run: string;
  node: string;
  attempt: number;
  commit: string;
  blobs: { p: string; sha: string }[];
}

export interface FoldState {
  run: {
    id: string;
    status: 'running' | 'delivered' | 'failed';
    graph: string;
    base: string;
  } | null;
  insts: Map<string, InstState>;
  /** spawned 但无 exited：重放时按未完成 attempt 处理（design §10.6） */
  orphans: string[];
  /** 以 (run, node, attempt) 为键；重复登记幂等跳过 */
  registrations: Map<string, Registration>;
  routes: { from: string; to: string; on: string; with: string[] }[];
  terminal: { status: 'delivered' | 'failed'; mainline?: string; why: string } | null;
}

function regKey(run: string, node: string, attempt: number): string {
  return `${run}/${node}#${attempt}`;
}

/** 纯函数 fold：事件日志 → 调度推导态。无时钟、无随机，重放确定。 */
export function fold(events: Envelope[]): FoldState {
  const state: FoldState = {
    run: null,
    insts: new Map(),
    orphans: [],
    registrations: new Map(),
    routes: [],
    terminal: null,
  };

  for (const ev of events) {
    const inst = ev.inst !== undefined ? state.insts.get(ev.inst) : undefined;
    switch (ev.type) {
      case 'run_started':
        state.run = {
          id: ev.run,
          status: 'running',
          graph: ev.graph,
          base: ev.base,
        };
        break;
      case 'node_ready':
        state.insts.set(ev.inst, { node: ev.node, attempt: ev.attempt, phase: 'ready' });
        break;
      case 'worktree_added':
        if (inst) inst.worktree = { path: ev.path, branch: ev.branch };
        break;
      case 'spawned':
        if (inst) inst.phase = 'running';
        break;
      case 'exited':
        if (inst) inst.exitedCode = ev.code;
        break;
      case 'contract_checked':
        // 观测事实：终态判定由 registered / attempt_failed 控制
        break;
      case 'registered':
        if (inst && state.run) {
          const key = regKey(state.run.id, inst.node, inst.attempt);
          if (!state.registrations.has(key)) {
            state.registrations.set(key, {
              run: state.run.id,
              node: inst.node,
              attempt: inst.attempt,
              commit: ev.commit,
              blobs: ev.blobs,
            });
          }
          inst.phase = 'succeeded';
        }
        break;
      case 'routed':
        state.routes.push({ from: ev.from, to: ev.to, on: ev.on, with: ev.with });
        break;
      case 'attempt_failed':
        if (inst) inst.phase = 'failed';
        break;
      case 'run_terminal':
        if (state.run) state.run.status = ev.status;
        state.terminal = { status: ev.status, mainline: ev.mainline, why: ev.why };
        break;
      default:
        // 未知事件类型：向前兼容，忽略
        break;
    }
  }

  state.orphans = [...state.insts.entries()]
    .filter(([, s]) => s.phase === 'running' && s.exitedCode === undefined)
    .map(([inst]) => inst);
  return state;
}
