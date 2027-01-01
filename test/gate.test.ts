import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { runGraph, abortRun, type RunResult } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

stubDshOnPath();

/**
 * v4 M13 验收（roadmap §3.8，ADR-009）：interrupt 人工门禁执行语义——
 * 消费者派发时触发（试合并与物化之前）、在跑自然收尾后 run 暂停（非终态）、
 * confirm/resume 等价放行、一次性门禁（重臂不再拦）、confirm --abort 终态 aborted。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');

/** 门禁图：coding->testing 是 fan-in 边的腿（静态合法），gate 挂该腿 */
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

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

function graphOf(): ReturnType<typeof loadGraph> {
  return loadGraph(GATE_GRAPH, registry);
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

test('e2e v4: 人工门禁暂停——消费者不 spawn 不物化、interrupt_fired 一次、awaitingConfirm', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: graphOf(),
    task: '门禁暂停',
    fake: { behaviors: {} },
  });
  strictEqual(result.status, 'interrupted', result.why);
  ok(result.awaitingConfirm, '图声明的预期暂停（非信号中止）');
  ok(result.why.includes('coding->testing'), result.why);

  const events = eventsOf(p, result);
  const fired = events.filter((e) => e.type === 'interrupt_fired');
  strictEqual(fired.length, 1, '门禁触发一次');
  strictEqual(fired[0]!.edge.from, 'coding');
  strictEqual(fired[0]!.edge.to, 'testing');
  strictEqual(fired[0]!.on, 'manual-confirm');
  // 门禁挡在消耗资源之前：testing 无 spawned/worktree_added，coding 已自然收尾登记
  ok(events.some((e) => e.type === 'registered' && e.inst === 'coding-1'));
  ok(!events.some((e) => (e.type === 'spawned' || e.type === 'worktree_added') && e.inst.startsWith('testing-')));
  // run 非终态（无 run_terminal），fold 推导 awaiting
  ok(!events.some((e) => e.type === 'run_terminal'));
  const state = fold(events);
  strictEqual(state.gates.length, 1);
  strictEqual(state.run?.status, 'running');
});

test('e2e v4: resume 放行续跑 delivered（confirm 等价）——门禁不重复触发', async (t: TestContext) => {
  const p = await setup(t);
  const graph = graphOf();
  const paused = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '放行续跑', fake: { behaviors: {} },
  });
  strictEqual(paused.status, 'interrupted');

  const done = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: paused.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(done.status, 'delivered', done.why);

  const events = eventsOf(p, done);
  strictEqual(events.filter((e) => e.type === 'interrupt_fired').length, 1, '一次性门禁：再入后事件既存即放行');
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'testing-1'), '放行后消费者物化派发');
});

test('e2e v4: 一次性门禁——放行后 verdict 红重臂再次到达不再拦（interrupt_fired 恒一次）', async (t: TestContext) => {
  const p = await setup(t);
  const redThenGate = `
graph: rearm@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coding: { preset: coder@1.x, consumes: [spec], produces: [patch] }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
edges:
  - { from: requirement, to: coding }
  - { from: [requirement, coding], to: testing }
failure_routes:
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
interrupts:
  - { edge: coding->testing, on: manual-confirm }
`;
  const graph = loadGraph(redThenGate, registry);
  const paused = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '重臂门禁', fake: { behaviors: { testing: 'red-first@1' } },
  });
  strictEqual(paused.status, 'interrupted', paused.why);

  // 放行：testing-1 红 → 回路由 coding-2 → testing-2 再次就绪，门禁不再拦 → 收敛 delivered
  const done = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: paused.runId, graph, fake: { behaviors: { testing: 'red-first@1' } },
  });
  strictEqual(done.status, 'delivered', done.why);

  const events = eventsOf(p, done);
  strictEqual(events.filter((e) => e.type === 'interrupt_fired').length, 1, '重臂后再次通过不重复拦');
  ok(events.some((e) => e.type === 'routed' && e.on === 'verdict:red'));
  const state = fold(events);
  strictEqual(state.nodeFacts.get('coding')?.attempts, 2, '红回路由重臂一次');
});

test('e2e v4: confirm --abort 终态 aborted——下游不物化、resume 幂等返回', async (t: TestContext) => {
  const p = await setup(t);
  const graph = graphOf();
  const paused = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '显式放弃', fake: { behaviors: {} },
  });
  strictEqual(paused.status, 'interrupted');

  const log = new EventLog(join(p.root, 'events', `${paused.runId}.jsonl`));
  const aborted = await abortRun(
    { run: paused.runId, graph, repoDir: p.repoDir, log, inflight: new Map() },
    '用户显式放弃（confirm --abort）：人工门禁 edge coding->testing（manual-confirm）待确认',
  );
  strictEqual(aborted.status, 'aborted');

  const events = eventsOf(p, aborted);
  const terminal = events.find((e) => e.type === 'run_terminal');
  ok(terminal && terminal.type === 'run_terminal' && terminal.status === 'aborted');
  ok(!events.some((e) => e.type === 'spawned' && e.inst.startsWith('testing-')), '下游 cancelled = 不再物化');

  const again = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: paused.runId, graph, fake: { behaviors: {} },
  });
  strictEqual(again.status, 'aborted', '终态幂等：resume 不复活已放弃 run');
});

function sh(
  file: string,
  args: readonly string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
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

test('cli v4: run 暂停 awaiting-confirm（退出码 0）→ confirm 续跑 delivered → abort 幂等', async (t: TestContext) => {  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# gate cli\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'gate.yml');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(graphFile, GATE_GRAPH);

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'gate-cli',
    '--task', '门禁 CLI 冒烟',
    '--source', src,
    '--graph', graphFile,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('awaiting-confirm'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, runRes.stdout);

  // 暂停态列表带 ⏸门禁待确认（v4 §8.12 观察清偿的定位标记）；终态后不再指使动作
  const pausedList = await sh(process.execPath, [
    CLI, 'status', '--project', 'gate-cli', '--home', home,
  ]);
  ok(pausedList.stdout.includes('⏸门禁待确认'), pausedList.stdout);

  const confirmRes = await sh(process.execPath, [
    CLI, 'confirm',
    '--project', 'gate-cli',
    '--run', runId!,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(confirmRes.code, 0, confirmRes.stderr + confirmRes.stdout);
  ok(confirmRes.stdout.includes('delivered'), confirmRes.stdout);

  const doneList = await sh(process.execPath, [
    CLI, 'status', '--project', 'gate-cli', '--home', home,
  ]);
  ok(doneList.stdout.includes('delivered'), doneList.stdout);
  ok(!doneList.stdout.includes('⏸门禁待确认'), 'delivered 终态不再显示待确认标记：' + doneList.stdout);

  // 终态 run 上 confirm --abort：幂等返回既有终态，不覆盖 delivered
  const abortRes = await sh(process.execPath, [
    CLI, 'confirm',
    '--project', 'gate-cli',
    '--run', runId!,
    '--abort',
    '--home', home,
    '--presets', FIXTURES,
  ]);
  strictEqual(abortRes.code, 0, abortRes.stderr + abortRes.stdout);
  ok(abortRes.stdout.includes('delivered'), abortRes.stdout);
});

test('cli: confirm --abort 不解析执行图——旧图不可回读的 run 也能放弃（ADR-037 修订一）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# abort without graph\n' });
  const home = join(root, 'home');
  const p = await initProject({ home, slug: 'gate-abort', source: { kind: 'local', path: src } });
  const runId = 'abort-unresolved';
  const { mkdirSync } = await import('node:fs');
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: 'ghost@1.0.0', base: p.base!, task: '图不可回读', fake: true });
  log.append({ type: 'node_ready', node: 'testing', inst: 'testing-1', attempt: 1 });
  log.append({ type: 'interrupt_fired', edge: { from: 'coding', to: 'testing' }, on: 'manual-confirm' });

  // 前提：该 run 的执行图确实不可回读——普通 resume 被拒
  const resumeRes = await sh(process.execPath, [
    CLI, 'resume', '--project', 'gate-abort', '--run', runId, '--home', home, '--presets', FIXTURES,
  ]);
  ok(resumeRes.code !== 0 && /neither archived, adopted, registered nor builtin/.test(resumeRes.stderr + resumeRes.stdout), resumeRes.stderr + resumeRes.stdout);

  const abortRes = await sh(process.execPath, [
    CLI, 'confirm', '--project', 'gate-abort', '--run', runId, '--abort', '--home', home, '--presets', FIXTURES,
  ]);
  strictEqual(abortRes.code, 0, abortRes.stderr + abortRes.stdout);
  ok(abortRes.stdout.includes('aborted'), abortRes.stdout);
  ok(new EventLog(log.file).readAll().some((e) => e.type === 'run_terminal' && e.status === 'aborted'));
});

test('cli v5: confirm 不带 --fake 缺省跟随 run_started 身份（T18.5 回归）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# gate follow\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'gate.yml');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(graphFile, GATE_GRAPH);

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'gate-follow', '--task', '身份跟随门禁', '--source', src,
    '--node-runtime', 'requirement=agy,coding=codex,testing=dsh',
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('awaiting-confirm'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, runRes.stdout);

  // 事故场景：confirm 忘带 --fake。修复前在此落真跑检查（model patch missing，exit 1）；
  // 修复后缺省跟随 run_started 记录的 fake 身份走桩收尾
  const confirmRes = await sh(process.execPath, [
    CLI, 'confirm', '--project', 'gate-follow', '--run', runId!,
    '--home', home, '--presets', FIXTURES,
  ]);
  strictEqual(confirmRes.code, 0, confirmRes.stderr + confirmRes.stdout);
  ok(confirmRes.stdout.includes('fake 身份跟随'), confirmRes.stdout);
  const events = new EventLog(join(home, 'projects', 'gate-follow', 'events', `${runId}.jsonl`)).readAll();
  const state = fold(events);
  strictEqual(state.insts.get('requirement-1')?.runtime, 'agy');
  strictEqual(state.insts.get('coding-1')?.runtime, 'codex');
  strictEqual(state.insts.get('testing-1')?.runtime, 'dsh');
  ok(confirmRes.stdout.includes('delivered'), confirmRes.stdout);
});

test('cli v4/v5: dev-flow 全链零注入（--fake 开箱即用：arch 默认 arch-plan）→ 门禁暂停 → confirm → delivered', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# gate zero-inject\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'gate-zero', '--task', '零注入全链', '--source', src,
    '--graph', 'dev-flow', '--home', home, '--presets', repoPresetsDir(), '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('awaiting-confirm'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, runRes.stdout);

  const confirmRes = await sh(process.execPath, [
    CLI, 'confirm', '--project', 'gate-zero', '--run', runId!,
    '--home', home, '--presets', repoPresetsDir(), '--fake',
  ]);
  strictEqual(confirmRes.code, 0, confirmRes.stderr + confirmRes.stdout);
  ok(confirmRes.stdout.includes('delivered'), confirmRes.stdout);
});

test('e2e v4: 内置图 dev-flow@1.3.0 全链——fanout 并行 → 测试绿 → 人工门禁暂停 → confirm → deploy delivered', async (t: TestContext) => {
  const p = await setup(t);
  // 发货模板注册表（1.3.0 引用 coder@2.x / conflict-resolver / deployer，夹具无此形态）；PATH 检查桩掉
  const graph = loadBuiltinGraph('dev-flow@1.3.0', loadRegistry(repoPresetsDir()), { checkEnv: () => [] });
  const behaviors = { architecture: 'arch-plan@2', coding: 'fanout-clean' };

  const paused = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: 'v4 内置图全链',
    fake: { behaviors }, jobs: 4,
  });
  strictEqual(paused.status, 'interrupted', paused.why);
  ok(paused.awaitingConfirm && paused.why.includes('testing->deploy'), paused.why);

  const events = new EventLog(join(p.root, "events", `${paused.runId}.jsonl`)).readAll();
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'testing-1'), '验证节点已交付');
  ok(!events.some((e) => e.type === 'spawned' && e.inst === 'deploy-1'), '门禁挡在 deploy 派发之前');

  const done = await resumeRun({
    root: p.root, repoDir: p.repoDir, runId: paused.runId, graph, fake: { behaviors }, jobs: 4,
  });
  strictEqual(done.status, 'delivered', done.why);

  const final = new EventLog(join(p.root, "events", `${paused.runId}.jsonl`)).readAll();
  ok(final.some((e) => e.type === 'registered' && e.inst === 'deploy-1'), 'deploy 交付 deploy-record');
  const state = fold(final);
  strictEqual(state.terminal?.status, 'delivered');
});
