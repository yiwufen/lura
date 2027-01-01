import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { fold } from '../src/events/fold.ts';
import type { Envelope, Event } from '../src/events/types.ts';
import {
  judgeSupervisor,
  localLiveness,
  groupPidsOf,
  reconcile,
  runView,
  type Liveness,
  type SupervisorVerdict,
} from '../src/report/reconcile.ts';
import { groupAddressingSupported, type GroupVerdict } from '../src/scheduler/process.ts';
import { INST_WORDS, RUN_WORDS, aggregatePhase, type InstPhaseWord, type RunStatusWord } from '../src/report/vocabulary.ts';
import { tmpRoot } from './helpers.ts';

/**
 * 读面 reconcile 层（ADR-019 / implementation §6.13）：呈现矩阵 golden 测试——事件流夹具 ×
 * 存活事实 → 期望 RunView。加状态维度 = 词表加词 + 此矩阵加行，不再人肉盘点消费面。
 * 探针注入（Liveness 桩）使推导确定可测；生产探针（localLiveness）的真实 /proc 路径单测覆盖。
 */

/** node-stubs 的 process 无 pid 字段——窄化取本进程 pid */
const myPid = (): number => (process as unknown as { pid: number }).pid;

let seq = 0;
const env = (e: Event): Envelope => ({ ...e, seq: ++seq, t: '2026-09-11T12:00:00Z' }) as Envelope;

/** 基线夹具：单实例已 spawn 未退出（fold=running，组活/组死由存活事实决定对账相位） */
const BASE: Event[] = [
  { type: 'run_started', run: 'r1', graph: 'g@1', base: 'b', task: '矩阵夹具' },
  { type: 'node_ready', node: 'dev', inst: 'dev-1', attempt: 1 },
  { type: 'spawned', inst: 'dev-1', pid: 111, job_sha: 'x' },
];
const REGISTERED: Event = { type: 'registered', inst: 'dev-1', commit: 'c1', blobs: [] };
const DELIVERED: Event = { type: 'run_terminal', status: 'delivered', mainline: 'm', why: '主线集成' };
const GATE_FIRED: Event = { type: 'interrupt_fired', edge: { from: 'dev', to: 'ux' }, on: 'manual-confirm' };
const STOPPED_EV: Event = { type: 'stop_requested', signal: 'SIGINT' };

interface Row {
  name: string;
  events: Event[];
  supervisor: SupervisorVerdict;
  groups: Record<number, GroupVerdict>;
  status: RunStatusWord;
  phases: [string, InstPhaseWord][];
  orphans?: string[];
  awaitingGate?: boolean;
  /** 缺省 false：只有 failed 终态且有可续目标才为 true（ADR-034） */
  reopenable?: boolean;
}

const MATRIX: Row[] = [
  {
    name: '在跑：锁活组活 → running / running',
    events: BASE,
    supervisor: 'alive',
    groups: { 111: 'alive' },
    status: 'running',
    phases: [['dev-1', 'running']],
  },
  {
    name: 'stop 收尾中：stop_requested 已落盘但 supervisor 仍活 → running（真过渡态，轮询纠正）',
    events: [...BASE, STOPPED_EV],
    supervisor: 'alive',
    groups: { 111: 'alive' },
    status: 'running',
    phases: [['dev-1', 'running']],
  },
  {
    name: '优雅 stop 后：无锁组死 → stopped / orphan（真孤儿）',
    events: [...BASE, STOPPED_EV],
    supervisor: 'dead',
    groups: { 111: 'dead' },
    status: 'stopped',
    phases: [['dev-1', 'orphan']],
    orphans: ['dev-1'],
  },
  {
    name: '崩溃遗留：死锁但组活 → stopped / running（分层准确：没人管了但机器还在转）',
    events: BASE,
    supervisor: 'dead',
    groups: { 111: 'alive' },
    status: 'stopped',
    phases: [['dev-1', 'running']],
  },
  {
    name: '组探活 unknown（平台能力缺席，Windows 原生形态）→ 不标 orphan，保持 running（证不出死）',
    events: BASE,
    supervisor: 'dead',
    groups: { 111: 'unknown' },
    status: 'stopped',
    phases: [['dev-1', 'running']],
  },
  {
    name: '自然交付：终态优先——探活误报 alive 也被吸收态覆盖（无结局性误报）',
    events: [...BASE, REGISTERED, DELIVERED],
    supervisor: 'alive',
    groups: {},
    status: 'delivered',
    phases: [['dev-1', 'succeeded']],
  },
  {
    name: '门禁驻留：gate 既存无在跑实例 → interrupted / awaitingGate',
    events: [...BASE, REGISTERED, GATE_FIRED],
    supervisor: 'alive',
    groups: {},
    status: 'interrupted',
    phases: [['dev-1', 'succeeded']],
    awaitingGate: true,
  },
  {
    name: '失败终态且有失败实例 → reopenable（ADR-034：与 resume --retry 同一目标选择）',
    events: [
      ...BASE,
      { type: 'exited', inst: 'dev-1', code: 1, wall_s: 3 },
      { type: 'attempt_failed', inst: 'dev-1', kind: 'contract', retry: false, detail: '缺 patch' },
      { type: 'run_terminal', status: 'failed', why: '重试耗尽' },
    ],
    supervisor: 'dead',
    groups: {},
    status: 'failed',
    phases: [['dev-1', 'failed']],
    reopenable: true,
  },
  {
    name: '规划拒绝（无失败实例、无路由）→ failed 但不可续命',
    events: [
      { type: 'run_started', run: 'r1', graph: 'g@1', base: 'b', task: '矩阵夹具' },
      { type: 'run_terminal', status: 'failed', why: '规划拒绝执行' },
    ],
    supervisor: 'dead',
    groups: {},
    status: 'failed',
    phases: [],
    reopenable: false,
  },
  {
    name: '探活证据不可读 → stopped-unknown（诚实降级不猜）',
    events: BASE,
    supervisor: 'unknown',
    groups: {},
    status: 'stopped-unknown',
    phases: [['dev-1', 'running']],
  },
  {
    name: '组事实缺失（无 pid 旧日志/未探）→ running 不误标 orphan',
    events: BASE,
    supervisor: 'alive',
    groups: {},
    status: 'running',
    phases: [['dev-1', 'running']],
  },
];

for (const row of MATRIX) {
  test(`呈现矩阵：${row.name}`, () => {
    const view = reconcile(fold(row.events.map(env)), { supervisor: row.supervisor, groups: row.groups });
    strictEqual(view.status, row.status, `run 级词：${JSON.stringify(view)}`);
    ok(RUN_WORDS.includes(view.status), '载荷闭集：status ∈ RUN_WORDS');
    for (const [inst, phase] of row.phases) {
      const i = view.insts.find((x) => x.inst === inst);
      ok(i !== undefined, `实例 ${inst} 存在`);
      strictEqual(i!.phase, phase, `实例 ${inst} 相位`);
      ok(INST_WORDS.includes(i!.phase), '载荷闭集：phase ∈ INST_WORDS');
    }
    deepStrictEqual(view.orphans, row.orphans ?? [], '真孤儿清单');
    if (row.awaitingGate !== undefined) strictEqual(view.awaitingGate, row.awaitingGate);
    strictEqual(view.reopenable, row.reopenable ?? false, '可续命：仅 failed 且有可续目标');
  });
}

test('判定阶梯 judgeSupervisor：三档纯函数（可测核，ADR-020 决策 4 修订——消 /proc）', () => {
  strictEqual(judgeSupervisor(null, { exists: true }), 'dead', '① 无锁 → dead');
  strictEqual(judgeSupervisor({ pid: 5, acquiredAt: 'x' }, { exists: false }), 'dead', '② pid 亡 → dead');
  strictEqual(
    judgeSupervisor({ pid: 5, acquiredAt: 'x', startMs: Date.now() }, { exists: true }),
    'alive',
    '③ 锁在 + pid 活 → alive（/proc 外部对账撤销：pid 复用窗口接受，误判方向被写侧保守拒绝兜底）',
  );
  // 旧锁（无 startMs）同判——startMs 是审计事实不参与判定
  strictEqual(judgeSupervisor({ pid: 5, acquiredAt: '未知时刻' }, { exists: true }), 'alive', '旧锁缺字段容忍');
});

/** 顺序契约注入测试：探针在探活时刻改写世界（模拟 t0 与 t1 之间的变化） */
function stubLive(onProbe: () => void): Liveness {
  return {
    supervisorAlive: () => {
      onProbe();
      return 'dead';
    },
    groupsAlive: () => ({}),
  };
}

test('顺序契约：探活后 run 恰好交付（终结族 t0<tx<t1）→ 终态覆盖探活，无结局性误报', async (t) => {
  const dir = tmpRoot(t);
  const eventsFile = join(dir, 'rord.jsonl');
  writeFileSync(eventsFile, BASE.slice(0, 2).map((e) => JSON.stringify(env(e))).join('\n') + '\n');
  const view = await runView({
    eventsFile,
    root: dir,
    live: stubLive(() => {
      appendFileSync(eventsFile, JSON.stringify(env(DELIVERED)) + '\n');
    }),
  });
  strictEqual(view.status, 'delivered', '日志读到终态 ⇒ delivered，探活的 dead 被覆盖');
});

test('顺序契约：探活后 resume 续写但无终态（复活族残余）→ stopped 对探活时刻为真', async (t) => {
  const dir = tmpRoot(t);
  const eventsFile = join(dir, 'rrev.jsonl');
  writeFileSync(eventsFile, BASE.slice(0, 2).map((e) => JSON.stringify(env(e))).join('\n') + '\n');
  const view = await runView({
    eventsFile,
    root: dir,
    live: stubLive(() => {
      appendFileSync(eventsFile, JSON.stringify(env(BASE[2]!)) + '\n');
    }),
  });
  strictEqual(view.status, 'stopped', '复活无终态：显示对 t0 为真（瞬态过时，下轮自纠）');
});

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(() => r(), ms));

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('reconcile test: condition not met in time');
    await sleep(50);
  }
}

test('生产探针 localLiveness：无锁 dead、活锁 alive、pid 亡 dead（ADR-020 决策 4——消 /proc，锁内 startMs 为审计事实）', async (t) => {
  const dir = tmpRoot(t);
  mkdirSync(join(dir, 'locks'), { recursive: true });
  strictEqual(localLiveness.supervisorAlive(dir, 'nolock'), 'dead', '无锁');

  const lockOf = (runId: string, content: unknown): void => {
    writeFileSync(join(dir, 'locks', `${runId}.lock`), JSON.stringify(content) + '\n');
  };
  lockOf('live', { pid: myPid(), acquiredAt: new Date().toISOString(), startMs: Date.now() });
  strictEqual(localLiveness.supervisorAlive(dir, 'live'), 'alive', '本进程持有锁（pid 活即 alive）');

  lockOf('reused', { pid: myPid(), acquiredAt: '2020-01-01T00:00:00Z' });
  strictEqual(
    localLiveness.supervisorAlive(dir, 'reused'),
    'alive',
    '旧 acquiredAt 不再判复用（/proc 外部对账撤销，ADR-020 决策 4）——误判方向被写侧保守拒绝兜底',
  );

  lockOf('legacy', { pid: myPid(), acquiredAt: 12345 });
  strictEqual(localLiveness.supervisorAlive(dir, 'legacy'), 'alive', '旧锁坏 acquiredAt 容忍（不参与判定）');

  const dead = spawn(process.execPath, ['-e', 'process.exit(0)']);
  const deadPid = dead.pid!;
  lockOf('gone', { pid: deadPid, acquiredAt: new Date().toISOString() });
  await until(() => localLiveness.supervisorAlive(dir, 'gone') === 'dead');
  strictEqual(localLiveness.supervisorAlive(dir, 'gone'), 'dead', 'pid 亡 → 崩溃遗留');
});

test('生产探针组探活三态：活 alive、确死 dead、非法 pid 保守 alive（吸收原 orphans.test）', async (t) => {
  // 夹具可移植：execPath 长睡子进程替代 sleep（C4 前的定向修复——本测试是刀 A 核心断言面）
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { detached: true, stdio: 'ignore', windowsHide: true });
  (child as unknown as { unref(): void }).unref();
  const pid = child.pid!;
  t.after(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // 组已死或平台无组寻址能力
    }
    try {
      child.kill('SIGKILL');
    } catch {
      // 已退出
    }
  });

  const bad = localLiveness.groupsAlive([0, -1, Number.NaN]);
  for (const p of [0, -1, Number.NaN]) strictEqual(bad[p], 'alive', `非法 pid ${p} 保守按存活（不误标）`);

  if (process.platform === 'win32') {
    // win32 方言（ADR-020）：树根存活映射——probePid 可用，无 unknown 档；
    // unknown 语义留在 POSIX 能力缺席分支（该分支 Linux CI 锚）
    strictEqual(localLiveness.groupsAlive([pid])[pid], 'alive', '树根活 → alive');
    child.kill();
    await until(() => localLiveness.groupsAlive([pid])[pid] === 'dead');
    strictEqual(localLiveness.groupsAlive([pid])[pid], 'dead', '树根确证亡 → dead');
    return;
  }

  if (!groupAddressingSupported()) {
    strictEqual(localLiveness.groupsAlive([pid])[pid], 'unknown', '平台无负 pid 组寻址能力 → unknown 不猜（§6.14）');
    child.kill();
    return;
  }

  strictEqual(localLiveness.groupsAlive([pid])[pid], 'alive', '存活组');
  process.kill(-pid, 'SIGKILL');
  await until(() => localLiveness.groupsAlive([pid])[pid] === 'dead');
  strictEqual(localLiveness.groupsAlive([pid])[pid], 'dead', 'SIGKILL 后组死透');
});

test('词表：闭集唯一无重复；聚合按优先序取词，词表外词不参与', () => {
  strictEqual(new Set(RUN_WORDS).size, RUN_WORDS.length);
  strictEqual(new Set(INST_WORDS).size, INST_WORDS.length);
  strictEqual(aggregatePhase(['succeeded', 'running']), 'running', 'running 先于 succeeded');
  strictEqual(aggregatePhase(['orphan', 'ready']), 'orphan');
  strictEqual(aggregatePhase(['delivered']), undefined, '词表外词（如 delivered）不参与实例聚合');
  strictEqual(aggregatePhase([]), undefined);
});

test('边界钉①：机制侧禁消费 reconcile（CQRS 读模型不回流写侧，ADR-019 决策 1）', () => {
  const srcRoot = join(import.meta.dirname, '..', 'src');
  const mechFiles = [
    ...readdirSync(join(srcRoot, 'scheduler'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join(srcRoot, 'scheduler', f)),
    ...readdirSync(join(srcRoot, 'events'))
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join(srcRoot, 'events', f)),
    join(srcRoot, 'gc.ts'),
  ];
  ok(mechFiles.length > 10, `机制侧文件盘点非空：${mechFiles.length}`);
  for (const f of mechFiles) {
    ok(
      !readFileSync(f, 'utf8').includes('report/reconcile'),
      `机制侧不得 import reconcile：${f}`,
    );
  }
});
test('reconcile（ADR-037）：旧修订 running、门禁与探活不污染当前修订', () => {
  const events: Envelope[] = [
    { type: 'run_started', run: 'r-rev', graph: 'g@1', base: 'b', task: '修订' },
    { type: 'node_ready', node: 'old', inst: 'old-1', attempt: 1 },
    { type: 'spawned', inst: 'old-1', pid: 111, job_sha: 'x' },
    { type: 'interrupt_fired', edge: { from: 'old', to: 'new' }, on: 'manual-confirm' },
    { type: 'graph_revised', rev: 2, parent: 1, graph: 'g@2', path: 'r2/graph.yml', by: 'user', source: 'g@2.yml', node_hashes: { new: 'n' }, prev_node_hashes: { old: 'o' } },
    { type: 'node_ready', node: 'new', inst: 'new-1', attempt: 1 },
    { type: 'spawned', inst: 'new-1', pid: 222, job_sha: 'y' },
  ].map(env);
  const state = fold(events);
  deepStrictEqual(groupPidsOf(state), [222]);
  const view = reconcile(state, { supervisor: 'alive', groups: { 111: 'dead', 222: 'alive' } });
  strictEqual(view.graphRev, 2);
  strictEqual(view.revisions.length, 1);
  strictEqual(view.awaitingGate, false, '旧修订门禁不再驻留');
  deepStrictEqual(view.orphans, [], '旧修订死组不冒充当前孤儿');
  const old = view.insts.find((i) => i.inst === 'old-1')!;
  const current = view.insts.find((i) => i.inst === 'new-1')!;
  strictEqual(old.rev, 1);
  strictEqual(current.rev, 2);
  strictEqual(old.phase, 'running');
  strictEqual(current.phase, 'running');
});

test('ADR-041 runtime read model follows dispatch order, current graph and historical terminal facts', () => {
  const events = ([
    { type: 'run_started', run: 'mixed', graph: 'known', base: 'b', runtime: 'codex',
      node_runtimes: { first: 'agy', second: 'dsh', removed: 'codex' } },
    { type: 'node_ready', node: 'first', inst: 'i1', attempt: 1 },
    { type: 'node_ready', node: 'second', inst: 'i2', attempt: 1 },
    { type: 'spawned', inst: 'i2', pid: 111, job_sha: 'job' },
    { type: 'spawned', inst: 'i1', pid: 112, job_sha: 'job', model: 'agy/test' },
    { type: 'node_params_revised', node_runtimes: { first: 'codex', second: null } },
  ] satisfies Event[]).map(env);
  const facts = { supervisor: 'dead', groups: {} } as const;
  const unnamed = reconcile(fold(events), facts, events);
  deepStrictEqual(unnamed.runtimes, ['dsh', 'agy']);
  const current = reconcile(fold(events), facts, events, ['first', 'second']);
  deepStrictEqual(current.runtimes, ['dsh', 'agy', 'codex']);
  deepStrictEqual(current.insts.map(i => [i.runtime, i.model]), [['agy', 'agy/test'], ['dsh', undefined]]);
  const terminal = [...events, env({ type: 'run_terminal', status: 'failed', why: 'stopped' })];
  deepStrictEqual(reconcile(fold(terminal), facts, terminal, ['first', 'second']).runtimes, ['dsh', 'agy']);

  const beforeDispatch = events.slice(0, 3);
  deepStrictEqual(reconcile(fold(beforeDispatch), facts, beforeDispatch, ['first']).runtimes, ['agy']);
  deepStrictEqual(reconcile(fold(beforeDispatch), facts, beforeDispatch).runtimes, ['codex']);
  deepStrictEqual(reconcile(fold([env(BASE[0]!)]), facts).runtimes, ['dsh']);
});
