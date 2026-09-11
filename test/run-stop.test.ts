import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { startWebServer } from '../src/web/server.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { initProject } from '../src/repo/project.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { loadGraph } from '../src/graph/loader.ts';
import type { TestContext } from 'node:test';

/** node-stubs 无 fetch 声明（web.test 同局面）——本文件用到的最小面 */
declare const fetch: (input: string, init?: { method?: string }) => Promise<{ status: number; text(): Promise<string> }>;

stubDshOnPath();

/**
 * stop 命令（implementation §6.12）：Ctrl+C 语义命令化——生命周期信号转发，非写者。
 * 覆盖：活 supervisor 停止全生命周期闭环（stop_requested 落盘 → 非终态 → resume 续走
 * delivered）、终态幂等、无锁/死锁非终态诚实报告、Ctrl+C 直发信号同路径（rig.fired 记录）、
 * web 端点（非终态 202 / 终态 400）。
 */

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const V2_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');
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

async function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('run-stop test: condition not met in time');
    await new Promise<void>((r) => setTimeout(() => r(), 50));
  }
}

function readEvents(root: string, runId: string): string[] {
  return readFileSync(join(root, 'events', `${runId}.jsonl`), 'utf8').split('\n').filter(Boolean);
}

interface Proj {
  root: string;
  home: string;
  runId: () => Promise<string>;
}

/** 后台起一个挂起中的 run（FAKE requirement=timeout）：supervisor 持锁驻留 */
async function bgHangingRun(t: TestContext, slug: string): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': `# ${slug}\n` });
  const home = join(root, 'home');
  const projRoot = join(home, 'projects', slug);
  const bg = spawn(process.execPath, [
    CLI, 'run', '--project', slug, '--task', `${slug} 任务`, '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES,
    '--fake', '--inject', 'requirement=timeout',
  ], { stdio: 'ignore' });
  t.after(() => bg.kill('SIGKILL'));
  const eventsDir = join(projRoot, 'events');
  await until(() => existsSync(eventsDir) && readdirSync(eventsDir).length > 0);
  const runId = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!.replace(/\.jsonl$/, '');
  await until(() => existsSync(join(projRoot, 'locks', `${runId}.lock`)));
  return { root: projRoot, home, runId: async () => runId };
}

test('cli e2e: stop 活 supervisor——优雅关闭、stop_requested 落盘、run 驻留非终态、resume 续走 delivered', async (t: TestContext) => {
  const p = await bgHangingRun(t, 'stoploop');
  const runId = await p.runId();

  const res = await sh(process.execPath, [
    CLI, 'stop', '--project', 'stoploop', '--run', runId, '--home', p.home,
  ]);
  strictEqual(res.code, 0, res.stderr + res.stdout);
  ok(res.stdout.includes('已停止'), `停止报告：${res.stdout}`);
  ok(res.stdout.includes('resume 续跑或 confirm --abort 放弃'), `后续动作指引：${res.stdout}`);

  const events = readEvents(p.root, runId);
  const stopEv = events.filter((l) => l.includes('"stop_requested"'));
  strictEqual(stopEv.length, 1, `恰好一条 stop_requested：${events.join(' | ')}`);
  ok(stopEv[0]!.includes('"SIGINT"'), `信号名记录（stop 命令 = SIGINT）：${stopEv[0]}`);
  ok(!events.some((l) => l.includes('"run_terminal"')), '停止后 run 驻留非终态（无 run_terminal）');

  const res2 = await sh(process.execPath, [
    CLI, 'resume', '--project', 'stoploop', '--run', runId,
    '--graph', V2_GRAPH, '--home', p.home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(res2.code, 0, res2.stderr + res2.stdout);
  ok(res2.stdout.includes('delivered'), `停止后 resume 续走应 delivered：${res2.stdout}`);
});

test('cli e2e: Ctrl+C 直发信号同路径——stop_requested(signal=SIGINT) 落盘', async (t: TestContext) => {
  const p = await bgHangingRun(t, 'stopsigint');
  const runId = await p.runId();

  // 模拟终端 Ctrl+C：直接对 supervisor 进程发 SIGINT（不走 stop 命令）
  const lockPid = (JSON.parse(readFileSync(join(p.root, 'locks', `${runId}.lock`), 'utf8')) as { pid: number }).pid;
  process.kill(lockPid, 'SIGINT');
  await until(() => {
    try {
      process.kill(lockPid, 0);
      return false;
    } catch {
      return true;
    }
  });

  const events = readEvents(p.root, runId);
  const stopEv = events.filter((l) => l.includes('"stop_requested"'));
  strictEqual(stopEv.length, 1, `Ctrl+C 同样落 stop_requested：${events.join(' | ')}`);
  ok(stopEv[0]!.includes('"SIGINT"'), stopEv[0]!);
  ok(!events.some((l) => l.includes('"run_terminal"')), '非终态驻留');
});

test('cli e2e: stop 对终态 run 幂等报告', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# stop terminal\n' });
  const home = join(root, 'home');
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'stopterm', '--task', '终态前置', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run:\s*(\S+)/.exec(runRes.stdout)?.[1]!;

  const res = await sh(process.execPath, [
    CLI, 'stop', '--project', 'stopterm', '--run', runId, '--home', home,
  ]);
  strictEqual(res.code, 0, res.stderr + res.stdout);
  ok(res.stdout.includes('delivered'), `终态幂等报告：${res.stdout}`);
});

test('cli e2e: stop 对无锁非终态（门禁驻留）诚实报告', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# stop idle\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'gate.yml');
  writeFileSync(graphFile, GATE_GRAPH);
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'stopidle', '--task', '门禁驻留', '--source', src,
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('awaiting-confirm'), runRes.stdout);
  const runId = /run:\s*(\S+)/.exec(runRes.stdout)?.[1]!;

  const res = await sh(process.execPath, [
    CLI, 'stop', '--project', 'stopidle', '--run', runId, '--home', home,
  ]);
  strictEqual(res.code, 0, '无 supervisor 可停 = 无事可做，正常退出');
  ok(res.stdout.includes('无 supervisor 在执行'), res.stdout);
  ok(res.stdout.includes('无锁'), `无锁归因：${res.stdout}`);
});

test('cli e2e: stop 对死锁非终态诚实报告（崩溃遗留归因）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# stop dead\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'gate.yml');
  writeFileSync(graphFile, GATE_GRAPH);
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'stopdead', '--task', '死锁驻留', '--source', src,
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run:\s*(\S+)/.exec(runRes.stdout)?.[1]!;

  // 植死锁（模拟崩溃残留：pid 已不存在）
  const dead = spawn(process.execPath, ['-e', 'process.exit(0)']);
  const deadPid = dead.pid!;
  await new Promise((r) => dead.on('exit', r));
  const projRoot = join(home, 'projects', 'stopdead');
  mkdirSync(join(projRoot, 'locks'), { recursive: true });
  writeFileSync(join(projRoot, 'locks', `${runId}.lock`), JSON.stringify({ pid: deadPid, acquiredAt: '2026-09-07T14:41:33Z' }) + '\n');

  const res = await sh(process.execPath, [
    CLI, 'stop', '--project', 'stopdead', '--run', runId, '--home', home,
  ]);
  strictEqual(res.code, 0, res.stderr + res.stdout);
  ok(res.stdout.includes('崩溃遗留'), `死锁归因：${res.stdout}`);
});

test('web: stop 端点——非终态 202 spawn、终态 400 预检', async (t: TestContext) => {
  const tmp = tmpRoot(t);
  const home = join(tmp, 'home');
  const dshHome = join(tmp, 'dshhome');
  mkdirSync(dshHome, { recursive: true });
  const src = await makeSrcRepo(join(tmp, 'src'), { 'README.md': 'hello\n' });
  const proj = await initProject({ home, slug: 'demo', source: { kind: 'local', path: src.path } });
  const registry = loadRegistry(FIXTURES);
  const { port, close } = await startWebServer({ home, presetsDir: FIXTURES, dshHome, port: 0 });
  t.after(() => close());
  const api = `http://127.0.0.1:${port}`;

  // 门禁驻留 run（非终态，无 supervisor）→ 202
  const graph = loadGraph(GATE_GRAPH, registry);
  const gated = await runGraph({
    root: proj.root, repoDir: proj.repoDir, base: src.head, graph,
    task: 'web stop 夹具', fake: { behaviors: {} }, registry, home, presetsDir: FIXTURES,
  });
  strictEqual(gated.status, 'interrupted');
  const r1 = await fetch(`${api}/api/projects/demo/runs/${gated.runId}/stop`, { method: 'POST' });
  strictEqual(r1.status, 202, `非终态应 202：${await r1.text()}`);

  // delivered run → 400 预检
  const graph2 = loadGraph(readFileSync(V2_GRAPH, 'utf8'), registry);
  const done = await runGraph({
    root: proj.root, repoDir: proj.repoDir, base: src.head, graph: graph2,
    task: 'web stop 终态夹具', fake: { behaviors: {} }, registry, home, presetsDir: FIXTURES,
  });
  strictEqual(done.status, 'delivered');
  const r2 = await fetch(`${api}/api/projects/demo/runs/${done.runId}/stop`, { method: 'POST' });
  strictEqual(r2.status, 400, '终态应 400（无 supervisor 可停止）');
});
