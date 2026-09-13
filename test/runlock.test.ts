import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { test } from 'node:test';
import { deepStrictEqual, match, ok, rejects, strictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { acquireRunLock } from '../src/scheduler/runlock.ts';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

stubDshOnPath();

/**
 * run 级单写者锁（implementation §6.11）：单测覆盖获取/探活/接管/幂等/释放语义；
 * CLI e2e 覆盖 2026-09-07 双 supervisor 事故场景——活锁拒绝（resume 与 confirm --abort
 * 两条写者入口）、死锁接管续走；末两例为真实时序（真活 supervisor 并发 resume、
 * SIGKILL 崩溃后接管续跑到终态）。语义基线：探活只会把死判活（保守），永不会把活判死。
 */

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const V2_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');
/** 门禁图（gate.test 同款）：跑到 testing 前暂停为 interrupted（awaitingConfirm） */
const GATE_GRAPH = `
graph: gate@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
interrupts:
  - { edge: coding->testing, on: manual-confirm }
`;

async function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('runlock test: condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

function lockPath(root: string, run: string): string {
  return join(root, 'locks', `${run}.lock`);
}

function plant(root: string, run: string, content: string): void {
  mkdirSync(join(root, 'locks'), { recursive: true });
  writeFileSync(lockPath(root, run), content);
}

function readPid(root: string, run: string): number {
  return (JSON.parse(readFileSync(lockPath(root, run), 'utf8')) as { pid: number }).pid;
}

/** 已退出子进程的 pid（复用窗口毫秒级，测试内安全） */
async function deadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', 'process.exit(0)']);
  const pid = child.pid!;
  await new Promise((r) => child.on('exit', r));
  return pid;
}

function sh(file: string, args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 120_000 }, (err, stdout, stderr) => {
      resolve({
        code: err && typeof err.code === 'number' ? err.code : 0,
        stdout: String(stdout),
        stderr: String(stderr),
      });
    });
  });
}

test('runlock: 首登创建 + 同进程幂等 + 释放可重取', async (t: TestContext) => {
  const root = tmpRoot(t);
  const lock = await acquireRunLock(root, 'rlock-a1');
  ok(existsSync(lock.path));
  strictEqual(readPid(root, 'rlock-a1'), process.pid);

  // 起始时刻入锁（ADR-020 决策 4）：startMs ≈ Date.now() − uptime×1000，秒级内自洽
  const content = JSON.parse(readFileSync(join(root, 'locks', 'rlock-a1.lock'), 'utf8')) as { startMs?: number };
  const now = Date.now();
  ok(
    typeof content.startMs === 'number' && content.startMs > now - 60_000 && content.startMs <= now,
    `startMs 入锁且自洽：${content.startMs}`,
  );

  // 同进程重复 acquire 放行（库层链路不自我死锁——承重语义）
  const again = await acquireRunLock(root, 'rlock-a1');
  strictEqual(again.path, lock.path);

  lock.release();
  ok(!existsSync(lock.path));
  const renewed = await acquireRunLock(root, 'rlock-a1');
  ok(existsSync(renewed.path), '释放后可重新获取');
  renewed.release();
});

test('runlock: 活锁拒绝（信息带 pid 与锁路径）', async (t: TestContext) => {
  const root = tmpRoot(t);
  // 本测试进程活着；该 run 未在本进程持有（无进程内记账）→ 必须走文件层拒绝
  plant(root, 'rlock-a2', JSON.stringify({ pid: process.pid, acquiredAt: '2026-09-07T14:00:00Z' }) + '\n');
  await rejects(
    acquireRunLock(root, 'rlock-a2'),
    (e: Error) => {
      match(e.message, /正在被 pid \d+ 执行/);
      ok(e.message.includes(lockPath(root, 'rlock-a2')), '拒绝信息须带锁路径（人工逃生口）');
      return true;
    },
  );
  strictEqual(readPid(root, 'rlock-a2'), process.pid, '拒绝不得改写既有锁（不抢）');
});

test('runlock: 死锁接管（重写为接管者 pid）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const pid = await deadPid();
  plant(root, 'rlock-a3', JSON.stringify({ pid, acquiredAt: '2026-09-07T14:00:00Z' }) + '\n');
  const lock = await acquireRunLock(root, 'rlock-a3');
  strictEqual(readPid(root, 'rlock-a3'), process.pid, '接管后锁内容 = 接管者身份');
  lock.release();
});

test('runlock: 空文件与坏 JSON 均按写一半崩溃接管', async (t: TestContext) => {
  const root = tmpRoot(t);
  plant(root, 'rlock-a4', '');
  const l4 = await acquireRunLock(root, 'rlock-a4');
  strictEqual(readPid(root, 'rlock-a4'), process.pid);
  l4.release();

  plant(root, 'rlock-a5', 'not-json{');
  const l5 = await acquireRunLock(root, 'rlock-a5');
  strictEqual(readPid(root, 'rlock-a5'), process.pid);
  l5.release();
});

test('runlock: 无 pid 字段的坏锁不采信、判死接管', async (t: TestContext) => {
  const root = tmpRoot(t);
  plant(root, 'rlock-a6', JSON.stringify({ note: 'no pid here' }) + '\n');
  const lock = await acquireRunLock(root, 'rlock-a6');
  strictEqual(readPid(root, 'rlock-a6'), process.pid);
  lock.release();
});

test('runlock: 幂等 release 双调用不炸', async (t: TestContext) => {
  const root = tmpRoot(t);
  const lock = await acquireRunLock(root, 'rlock-a7');
  lock.release();
  lock.release(); // 幂等：文件已不在，无事可做
  ok(!existsSync(lock.path));
});

async function setupRun(t: TestContext, slug: string): Promise<{ home: string; projRoot: () => string; runId: string }> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': `# ${slug}\n` });
  const home = join(root, 'home');
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', slug, '--task', `${slug} 前置`, '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run:\s*(\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, `输出应含 run id：${runRes.stdout}`);
  ok(!existsSync(lockPath(join(home, 'projects', slug), runId)), 'run 正常收尾应释放锁');
  return { home, projRoot: () => join(home, 'projects', slug), runId: runId! };
}

test('cli e2e: resume 对活锁诚实拒绝（9/7 双 supervisor 场景回归）', async (t: TestContext) => {
  const { home, projRoot, runId } = await setupRun(t, 'lockrefuse');
  plant(projRoot(), runId, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }) + '\n');
  const res = await sh(process.execPath, [
    CLI, 'resume', '--project', 'lockrefuse', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res.code, 1, '活锁下 resume 必须非零退出');
  ok(res.stdout.includes(process.pid.toString()), `拒绝原因须带持有者 pid：${res.stdout}`);
  deepStrictEqual(readPid(projRoot(), runId), process.pid, '拒绝不得破坏既有锁（不抢）');
});

test('cli e2e: confirm --abort 对活锁诚实拒绝', async (t: TestContext) => {
  const { home, projRoot, runId } = await setupRun(t, 'abortrefuse');
  plant(projRoot(), runId, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }) + '\n');
  const res = await sh(process.execPath, [
    CLI, 'confirm', '--project', 'abortrefuse', '--run', runId, '--abort',
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res.code, 1, '活锁下 confirm --abort 必须非零退出（abort 是独立写者）');
  ok(res.stdout.includes(process.pid.toString()), res.stdout);
  deepStrictEqual(readPid(projRoot(), runId), process.pid, '拒绝不得破坏既有锁');
});

test('cli e2e: 死锁自动接管，run 照常续走（终态幂等返回）', async (t: TestContext) => {
  const { home, projRoot, runId } = await setupRun(t, 'locktakeover');
  const pid = await deadPid();
  plant(projRoot(), runId, JSON.stringify({ pid, acquiredAt: '2026-09-07T14:41:33Z' }) + '\n');
  const res = await sh(process.execPath, [
    CLI, 'resume', '--project', 'locktakeover', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res.code, 0, res.stderr + res.stdout);
  ok(res.stdout.includes('delivered'), `终态幂等返回：${res.stdout}`);
  ok(!existsSync(lockPath(projRoot(), runId)), '接管后续走收尾应释放锁');
});

test('cli e2e: 真活 supervisor 期间 resume 被拒，SIGKILL 崩溃后接管续跑到 delivered', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# live race\n' });
  const home = join(root, 'home');
  const projRoot = join(home, 'projects', 'liverace');

  // 后台起 run：requirement 注入 timeout 行为（FAKE 桩挂死）→ supervisor 持锁驻留
  const bg = spawn(process.execPath, [
    CLI, 'run', '--project', 'liverace', '--task', '真实时序', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES,
    '--fake', '--inject', 'requirement=timeout',
  ], { stdio: 'ignore' });
  t.after(() => bg.kill('SIGKILL'));

  const eventsDir = join(projRoot, 'events');
  await until(() => existsSync(eventsDir) && readdirSync(eventsDir).length > 0);
  const runId = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!.replace(/\.jsonl$/, '');
  await until(() => existsSync(lockPath(projRoot, runId)));
  const holderPid = readPid(projRoot, runId);
  ok(Number.isInteger(holderPid) && holderPid !== process.pid, '锁持有者 = 后台 supervisor 进程');

  // 9/7 场景真实复刻：supervisor 活着时 resume → 拒绝，信息带真实 pid，锁不被破坏
  const res = await sh(process.execPath, [
    CLI, 'resume', '--project', 'liverace', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res.code, 1, '活 supervisor 期间 resume 必须非零退出');
  ok(res.stdout.includes(holderPid.toString()), `拒绝原因须带真实持有者 pid：${res.stdout}`);
  strictEqual(readPid(projRoot, runId), holderPid, '拒绝不得破坏既有锁（不抢）');

  // 模拟崩溃：SIGKILL supervisor → 锁残留（正确性不依赖释放）
  bg.kill('SIGKILL');
  await new Promise((r) => bg.on('exit', r));
  ok(existsSync(lockPath(projRoot, runId)), 'SIGKILL 后锁残留，由接管路径消化');

  // 死锁接管续走：孤儿收敛（requirement attempt 1 按 crash）→ retry attempt 2 走 ok → delivered
  const res2 = await sh(process.execPath, [
    CLI, 'resume', '--project', 'liverace', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res2.code, 0, res2.stderr + res2.stdout);
  ok(res2.stdout.includes('delivered'), `崩溃恢复续跑应 delivered：${res2.stdout}`);
  ok(!existsSync(lockPath(projRoot, runId)), '续跑收尾释放锁');
});

test('cli e2e: interrupted run 植死锁，resume 接管放行到 delivered', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# gate takeover\n' });
  const home = join(root, 'home');
  const projRoot = join(home, 'projects', 'gatetakeover');
  const graphFile = join(root, 'gate.yml');
  writeFileSync(graphFile, GATE_GRAPH);

  // 跑到人工门禁暂停：supervisor 退出（interrupted 非终态）、锁已释放
  const r1 = await sh(process.execPath, [
    CLI, 'run', '--project', 'gatetakeover', '--task', '门禁接管', '--source', src,
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(r1.code, 0, r1.stderr + r1.stdout);
  ok(r1.stdout.includes('awaiting-confirm'), `应停在门禁：${r1.stdout}`);
  const runId = /run:\s*(\S+)/.exec(r1.stdout)?.[1];
  ok(runId, r1.stdout);

  // 植死锁（模拟上个 supervisor 崩溃残留）→ resume 接管 = confirm 放行 → 过门禁到 delivered
  const pid = await deadPid();
  plant(projRoot, runId, JSON.stringify({ pid, acquiredAt: '2026-09-07T14:41:33Z' }) + '\n');
  const r2 = await sh(process.execPath, [
    CLI, 'resume', '--project', 'gatetakeover', '--run', runId,
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(r2.code, 0, r2.stderr + r2.stdout);
  ok(r2.stdout.includes('delivered'), `接管放行应 delivered：${r2.stdout}`);
  ok(!existsSync(lockPath(projRoot, runId)), '续跑收尾释放锁');
});
