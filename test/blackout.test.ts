import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

/**
 * v4 M13 断电硬化矩阵（roadmap T13.3，ADR-009 背景）：supervisor 在事件落盘缝隙处被杀
 * （kill -9 语义：事件日志停在任意行），重放 fold 必须收敛续跑 delivered。
 * 覆盖窗口：fanout 半程 / 试合并前后 / 退出与收集登记之间 / 物化与 spawn 之间。
 * 精确缝隙用手写事件文件构造（append-only 事实是唯一权威），粗粒度窗口用真 SIGKILL。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

const BLACKOUT_YAML = `
graph: blackout@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  architecture: { preset: arch@1.x, consumes: [spec], produces: [arch] }
  coding: { preset: parallel-coder@1.x, consumes: [spec, arch], produces: [patch], fanout: {source: arch, count: work_packages} }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: architecture }
  - { from: [requirement, architecture], to: coding }
  - { from: [requirement, coding], to: testing }
retry:
  coding: { max: 2, on: [crash] }
  architecture: { max: 1, on: [crash] }
  # kill 落在 testing spawn 之后时其 attempt 成孤儿 → 收敛 crash；不给重试则 run 合法地 failed，用例就成了赌 kill 时机
  testing: { max: 1, on: [crash] }
`;

interface Proj {
  home: string;
  root: string;
  repoDir: string;
  base: string;
  src: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { home: join(root, 'home'), root: proj.root, repoDir: proj.repoDir, base: proj.base!, src };
}

function eventsFileOf(p: Proj, runId: string): string {
  return join(p.root, 'events', `${runId}.jsonl`);
}

test('blackout: 断电于 exited 与 registered 之间 → 未收集 attempt 收敛 crash 重试 → delivered', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  // 在途中断（真实跑到 coding-1 spawned），随后手写补 exited(code 0)——
  // 等价于 supervisor 观察到干净退出后、收集登记前断电
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '未收集窗口',
    fake: { behaviors: {} },
    signal: ac.signal,
    onSpawned: (info) => { if (info.inst === 'coding-1') ac.abort(); },
  });
  strictEqual(first.status, 'interrupted');
  const log = new EventLog(eventsFileOf(p, first.runId));
  log.append({ type: 'exited', inst: 'coding-1', code: 0, wall_s: 1.5 });
  const state0 = fold(log.readAll());
  ok(!state0.orphans.includes('coding-1'), '有 exited 不属孤儿——v4 前此态重放死锁');

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = log.readAll();
  const state = fold(events);
  ok(events.some((e) => e.type === 'attempt_failed' && e.inst === 'coding-1' && e.kind === 'crash' && e.retry));
  ok(state.insts.has('coding-2'), '按 crash 图语义重派 coding-2');
  ok(!state.orphans.length, '无残留孤儿');
});

test('blackout: 断电于物化与 spawn 之间 → 重派发清残留 worktree/分支 → delivered', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

  // 真实跑到 coding-1 spawned 后中断：requirement 已登记、coding-1 worktree 在盘；
  // 重写事件文件抹掉 spawned——等价于断电在 worktree_added 与 spawned 之间
  const ac = new AbortController();
  const first = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '物化窗口',
    fake: { behaviors: {} },
    signal: ac.signal,
    onSpawned: (info) => { if (info.inst === 'coding-1') ac.abort(); },
  });
  strictEqual(first.status, 'interrupted');
  const file = eventsFileOf(p, first.runId);
  const kept = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.length > 0 && !(/"type":"spawned"/.test(l) && /"inst":"coding-1"/.test(l)));
  writeFileSync(file, kept.join('\n') + '\n');
  const state0 = fold(new EventLog(file).readAll());
  const s0 = state0.insts.get('coding-1');
  ok(s0 && s0.phase === 'ready' && s0.worktree, 'ready + 已物化未 spawn');
  ok(existsSync(s0!.worktree!.path), '残留 worktree 在盘');

  const result = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: first.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(result.status, 'delivered', result.why);

  const state = fold(new EventLog(file).readAll());
  strictEqual(state.insts.get('coding-1')?.phase, 'succeeded', '同一 inst 重派发收敛（残留被清后重新物化）');
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), [], '终态后 worktree 全回收');
});

type CliChild = ReturnType<typeof spawn>;
interface CliExit {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** CLI 子进程在用例结束（含失败/超时）时先于 tmpRoot 的目录回收被终止并等至退出：
 *  Windows 上 cwd 句柄随进程退出才释放，残留的 supervisor 会与 rmSync 及后续用例竞争。
 *  须在 setup(t)（登记 rmSync 的钩子）之前调用——after 钩子按登记顺序执行。 */
function killOnTeardown(t: TestContext): CliChild[] {
  const children: CliChild[] = [];
  t.after(async () => {
    for (const c of children) {
      if (c.exitCode !== null || c.signalCode !== null) continue;
      const gone = new Promise<void>((resolve) => c.once('exit', () => resolve()));
      c.kill();
      await Promise.race([gone, new Promise<void>((resolve) => setTimeout(resolve, 5_000))]);
    }
  });
  return children;
}

/** 观察窗轮询：条件满足即返回当时的事件快照；CLI 先退出 = 窗口不可能再出现，立即带其输出失败。
 *  不设固定墙钟预算——慢机上到达窗口的时刻不可预知，总预算由用例 timeout 兜底。 */
async function untilEvent(
  child: CliChild,
  exited: Promise<CliExit>,
  file: string,
  cond: (events: Envelope[]) => boolean,
): Promise<Envelope[]> {
  for (;;) {
    if (existsSync(file)) {
      const events = new EventLog(file).readAll();
      if (cond(events)) return events;
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      const r = await exited;
      throw new Error(`blackout test: CLI 先于观察窗口退出（code=${r.code}）：${r.stdout}${r.stderr}`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

function runCli(args: readonly string[]): CliChild {
  return spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
}

function collect(child: CliChild): Promise<CliExit> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (d) => (stdout += d));
    child.stderr?.on('data', (d) => (stderr += d));
    child.on('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

async function newRunFile(child: CliChild, exited: Promise<CliExit>, dir: string): Promise<{ runId: string; file: string }> {
  for (;;) {
    const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jsonl')) : [];
    if (files.length > 0) {
      const runId = files[0]!.slice(0, -'.jsonl'.length);
      return { runId, file: join(dir, `${runId}.jsonl`) };
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      const r = await exited;
      throw new Error(`blackout test: CLI 未创建 run 事件文件即退出（code=${r.code}）：${r.stdout}${r.stderr}`);
    }
    await new Promise((r) => setTimeout(r, 10));
  }
}

test('blackout: 真 SIGKILL fanout 半程（≥2 轨在途）→ CLI resume 收敛 delivered', { timeout: 600_000 }, async (t: TestContext) => {
  const children = killOnTeardown(t);
  const p = await setup(t);
  const graphFile = join(p.root, 'blackout.yml');
  writeFileSync(graphFile, BLACKOUT_YAML);
  const child = runCli([
    'run', '--project', 'bo-fanout', '--task', '断电半程',
    '--source', p.src, '--graph', graphFile,
    '--home', p.home, '--presets', FIXTURES, '--fake',
    '--inject', 'architecture=arch-plan@3,coding=fanout-clean',
    '--jobs', '2',
  ]);
  children.push(child);
  const exited = collect(child);
  const { runId, file } = await newRunFile(child, exited, join(p.home, 'projects', 'bo-fanout', 'events'));
  const atKill = await untilEvent(
    child,
    exited,
    file,
    (events) => events.filter((e) => e.type === 'spawned' && e.inst.startsWith('coding-')).length >= 2,
  );
  const tracksAtKill = atKill.filter((e) => e.type === 'spawned' && e.inst.startsWith('coding-')).length;
  child.kill('SIGKILL');
  const killed = await exited;
  ok(killed.code !== 0, 'SIGKILL 的 supervisor 非零退出（信号）');

  const resume = runCli([
    'resume', '--project', 'bo-fanout', '--run', runId, '--graph', graphFile,
    '--home', p.home, '--presets', FIXTURES, '--fake',
    '--inject', 'architecture=arch-plan@3,coding=fanout-clean',
    '--jobs', '2',
  ]);
  children.push(resume);
  const done = await collect(resume);
  strictEqual(done.code, 0, done.stderr + done.stdout);
  ok(done.stdout.includes('delivered'), done.stdout);
  ok(tracksAtKill >= 2, `kill 时应有 ≥2 轨在途（实际 ${tracksAtKill}）——fanout 半程窗口`);

  const state = fold(new EventLog(file).readAll());
  ok(!state.orphans.length, '孤儿全收敛');
  strictEqual(state.terminal?.status, 'delivered');
  deepStrictEqual(readdirSync(join(p.home, 'projects', 'bo-fanout', 'worktrees')), [], 'worktree 全回收');
});

test('blackout: 真 SIGKILL 试合并前后（merge_checked 已落）→ CLI resume 收敛 delivered', { timeout: 600_000 }, async (t: TestContext) => {
  const children = killOnTeardown(t);
  const p = await setup(t);
  const graphFile = join(p.root, 'blackout.yml');
  writeFileSync(graphFile, BLACKOUT_YAML);
  const child = runCli([
    'run', '--project', 'bo-merge', '--task', '断电合并窗口',
    '--source', p.src, '--graph', graphFile,
    '--home', p.home, '--presets', FIXTURES, '--fake',
    '--inject', 'architecture=arch-plan@3,coding=fanout-clean',
    '--jobs', '4',
  ]);
  children.push(child);
  const exited = collect(child);
  const { runId, file } = await newRunFile(child, exited, join(p.home, 'projects', 'bo-merge', 'events'));
  await untilEvent(
    child,
    exited,
    file,
    (events) =>
      events.some((e) => e.type === 'merge_checked') ||
      events.some((e) => e.type === 'spawned' && e.inst.startsWith('testing-')),
  );
  child.kill('SIGKILL');
  await exited;

  const resume = runCli([
    'resume', '--project', 'bo-merge', '--run', runId, '--graph', graphFile,
    '--home', p.home, '--presets', FIXTURES, '--fake',
    '--inject', 'architecture=arch-plan@3,coding=fanout-clean',
    '--jobs', '4',
  ]);
  children.push(resume);
  const done = await collect(resume);
  strictEqual(done.code, 0, done.stderr + done.stdout);
  ok(done.stdout.includes('delivered'), done.stdout);

  const state = fold(new EventLog(file).readAll());
  ok(!state.orphans.length);
  strictEqual(state.terminal?.status, 'delivered');
});
