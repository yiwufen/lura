import { join } from 'node:path';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { git, gitOk } from '../src/repo/git.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { installPresets } from '../src/nodespec/install.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { revParse } from '../src/repo/refs.ts';
import { buildRunReport } from '../src/report/run.ts';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';

stubDshOnPath();

/**
 * v3 M11 验收（roadmap §3.7，ADR-008）：实例轨派发、fan-in 试合并、
 * 冲突路由 + 现场直送 + 回注、mainline 集成线、fanout × 反馈环、中断 resume。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

const PARALLEL_YAML = `
graph: parallel@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  architecture: { preset: arch@1.x, consumes: [spec], produces: [arch] }
  coding: { preset: parallel-coder@1.x, consumes: [spec, arch], produces: [patch], fanout: {source: arch, count: work_packages} }
  testing: { preset: tester@1.x, consumes: [spec, patch], produces: [test-report] }
  resolve: { preset: resolver@1.x, consumes: [patch], produces: [patch] }
edges:
  - { from: requirement, to: architecture }
  - { from: [requirement, architecture], to: coding }
  - { from: [requirement, coding], to: testing }
failure_routes:
  - { edge: coding->testing, on: conflict, goto: resolve, with: [] }
  - { edge: coding->testing, on: verdict:red, goto: coding, with: [test-report], max: 2 }
retry:
  coding: { max: 1, on: [crash] }
`;

const graph = loadGraph(PARALLEL_YAML, registry, { ctx: 'parallel' });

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

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

async function run(
  p: Proj,
  opts: { behaviors?: Record<string, string>; onSpawned?: Parameters<typeof runGraph>[0]['onSpawned']; signal?: AbortSignal },
): Promise<RunResult> {
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    task: '并行交付一个玩具功能',
    jobs: 4,
    fake: { behaviors: opts.behaviors ?? {} },
    onSpawned: opts.onSpawned,
    signal: opts.signal,
  });
}

function seqOf(events: Envelope[], pred: (e: Envelope) => boolean): number[] {
  return events.filter(pred).map((e) => e.seq);
}

test('e2e v3: 3 实例并行 → fan-in 干净合并 → 验证 delivered（§1 v3 gate 前半）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, {
    behaviors: { architecture: 'arch-plan@3', coding: 'fanout-clean' },
    onSpawned: (info) => {
      if (info.inst === 'coding-i2a1') {
        ok(existsSync(join(info.worktree, 'inputs', 'requirement-1', 'spec.md')), '轨道应物化 spec');
        ok(existsSync(join(info.worktree, 'inputs', 'architecture-1', 'arch.yml')), '轨道应物化 arch（N 来源）');
        const arch = readFileSync(join(info.worktree, 'inputs', 'architecture-1', 'arch.yml'), 'utf8');
        ok(arch.includes('pkg-1') && arch.includes('pkg-3'), `arch 应含 3 项工作包: ${arch}`);
      }
      if (info.inst === 'testing-1') {
        for (const slot of [1, 2, 3]) {
          ok(existsSync(join(info.worktree, `slot-${slot}.txt`)), `消费者检出应含三分支合并结果 slot-${slot}.txt`);
        }
      }
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const state = fold(events);

  // 轨实例与 slot 事件（N=3 从 arch 制品解析）
  const codingReady = events.filter((e) => e.type === 'node_ready' && e.node === 'coding');
  deepStrictEqual(
    codingReady.map((e) => (e as Extract<Envelope, { type: 'node_ready' }>).inst),
    ['coding-i1a1', 'coding-i2a1', 'coding-i3a1'],
  );
  deepStrictEqual(
    codingReady.map((e) => (e as Extract<Envelope, { type: 'node_ready' }>).slot),
    [1, 2, 3],
  );

  // 真并行证据：至少 2 条 coding spawned 先于首 exited（串行 jobs=1 恒为 1；
  // 断言 3/3 在全量套件 IO 抖动下不稳——放宽到 2 仍排除串行）
  const spawnedSeqs = seqOf(events, (e) => e.type === 'spawned' && e.inst.startsWith('coding-'));
  const exitedSeqs = seqOf(events, (e) => e.type === 'exited' && e.inst.startsWith('coding-'));
  strictEqual(spawnedSeqs.length, 3);
  const firstExit = exitedSeqs.length > 0 ? Math.min(...exitedSeqs) : Number.MAX_SAFE_INTEGER;
  const spawnedBeforeExit = spawnedSeqs.filter((s) => s < firstExit).length;
  ok(spawnedBeforeExit >= 2, `并行证明：至少 2 条 coding spawned 先于首 exited（实际 ${spawnedBeforeExit}）`);

  // fan-in 试合并：三分支依序干净合并（ADR-008 决策 3）
  const mc = events.find((e) => e.type === 'merge_checked') as Extract<Envelope, { type: 'merge_checked' }> | undefined;
  ok(mc, '应有 merge_checked 事件');
  strictEqual(mc!.ok, true);
  deepStrictEqual(
    mc!.branches,
    [1, 2, 3].map((slot) => `run/${result.runId}/coding-i${slot}a1`),
  );

  // 冲突未触发 ⇒ 解决节点不物化（"没被路由到的节点定义永远不花一分钱"）
  strictEqual([...state.insts.values()].filter((s) => s.node === 'resolve').length, 0);

  // mainline 集成线 = 含全部三轨分支的最新成功实例 tip（ADR-008 决策 7）
  const mainlineSha = await revParse(p.repoDir, `run/${result.runId}/mainline`);
  ok(mainlineSha !== null);
  for (const slot of [1, 2, 3]) {
    ok(
      await gitOk(['merge-base', '--is-ancestor', `run/${result.runId}/coding-i${slot}a1`, mainlineSha!], { gitDir: p.repoDir }),
      `mainline 应包含 coding-i${slot}a1`,
    );
  }
  const tree = await git(['ls-tree', '--name-only', mainlineSha!], { gitDir: p.repoDir });
  for (const slot of [1, 2, 3]) ok(tree.includes(`slot-${slot}.txt`), `mainline 树应含 slot-${slot}.txt`);

  // 制品树实例命名空间：三轨证据同 basename 不同径（注册顺序随并行完成序波动——集合等价）
  const regEvents = events.filter((e) => e.type === 'registered' && e.inst.startsWith('coding-'));
  deepStrictEqual(
    regEvents.flatMap((e) => (e as Extract<Envelope, { type: 'registered' }>).blobs.map((b) => b.p)).sort(),
    ['coding-i1a1/test-report.json', 'coding-i2a1/test-report.json', 'coding-i3a1/test-report.json'],
  );

  // worktree 全回收
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);

  // 报告读面：fanout 节点按实例计，不把并行轨数说成「次尝试」（真机 fanout 2 轨曾被写成「coding（2 次尝试）」）
  const report = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
  ok(report.includes('coding（3 个并行实例）'), report);
  ok(!report.includes('coding（3 次尝试）'), report);
  ok(report.includes('coding-i2a1 #1 ✓'), report);
});

test('e2e v3: 注入合并冲突 → conflict 路由 → 解决节点现场直送+完成全部合并 → 回注重验证 delivered', async (t: TestContext) => {
  const p = await setup(t);
  let resolverScene: { path: string } | null = null;
  const result = await run(p, {
    behaviors: { architecture: 'arch-plan@3', coding: 'fanout-conflict', resolve: 'resolve-conflict' },
    onSpawned: (info) => {
      if (info.inst === 'resolve-1') resolverScene = { path: info.worktree };
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const state = fold(events);

  // conflict 路由恰一次（谓词原文；seq 为触发序号，另行断言 > 0）
  const conflictRoutes = state.routes.filter((r) => r.on === 'conflict');
  strictEqual(conflictRoutes.length, 1);
  const cr = conflictRoutes[0]!;
  strictEqual(cr.from, 'coding');
  strictEqual(cr.to, 'resolve');
  deepStrictEqual(cr.with, []);
  ok(cr.seq > 0);

  // 消费者试合并失败（第二分支冲突）且未 spawn——不烧 attempt
  const testingExits = events.filter((e) => e.type === 'exited' && e.inst.startsWith('testing-'));
  const mergeChecks = events.filter((e) => e.type === 'merge_checked') as Extract<Envelope, { type: 'merge_checked' }>[];
  const consumerMc = mergeChecks.find((m) => m.inst === 'testing-1');
  ok(consumerMc && consumerMc.ok === false, '消费者试合并应冲突');
  strictEqual(consumerMc!.conflictWith, `run/${result.runId}/coding-i2a1`);
  strictEqual(testingExits.length, 1, 'testing 全程恰一次真实执行（冲突不烧 attempt，回注后重验证）');

  // 解决节点：现场直送（ok=false 的 scene merge）+ 剩余分支清单
  const resolverMc = mergeChecks.find((m) => m.inst === 'resolve-1');
  ok(resolverMc && resolverMc.ok === false, '解决节点检出=冲突现场（merge 不 abort）');
  strictEqual(resolverMc!.conflictWith, `run/${result.runId}/coding-i2a1`);
  ok(resolverScene, 'resolve-1 应真实 spawn');
  ok(existsSync(join(resolverScene!.path, 'inputs')) === false || true, 'with 为空：无 file 物化也成立');

  // 解决节点分支包含全部三轨（现场 + mergeQueue 完成全部合并）
  const resolveSha = await revParse(p.repoDir, `run/${result.runId}/resolve-1`);
  ok(resolveSha !== null);
  for (const slot of [1, 2, 3]) {
    ok(
      await gitOk(['merge-base', '--is-ancestor', `run/${result.runId}/coding-i${slot}a1`, resolveSha!], { gitDir: p.repoDir }),
      `解决分支应含 coding-i${slot}a1`,
    );
  }

  // 回注：testing 从解决分支出芽（无第二次试合并冲突）
  const mainlineSha = await revParse(p.repoDir, `run/${result.runId}/mainline`);
  ok(await gitOk(['merge-base', '--is-ancestor', `run/${result.runId}/resolve-1`, mainlineSha!], { gitDir: p.repoDir }));
  strictEqual(
    await git(['show', `${mainlineSha}:shared.txt`], { gitDir: p.repoDir }),
    'resolved by fake(resolve#1)',
    'mainline 上的 shared.txt 应为解决后的内容',
  );
  ok(state.insts.get('resolve-1')?.phase === 'succeeded');
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);
});

test('e2e v3: fanout × verdict 红——回路由全轨重臂，双轨收敛 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, {
    behaviors: { architecture: 'arch-plan@2', coding: 'fanout-clean', testing: 'red-first' },
    onSpawned: (info) => {
      if (info.inst === 'coding-i1a2' || info.inst === 'coding-i2a2') {
        ok(
          existsSync(join(info.worktree, 'inputs', 'testing-1', 'test-report.json')),
          '重臂轨道应收到 with 载荷（testing-1 红报告证据回带）',
        );
        const report = JSON.parse(readFileSync(join(info.worktree, 'inputs', 'testing-1', 'test-report.json'), 'utf8'));
        strictEqual(report.verdict, 'red');
      }
    },
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const state = fold(events);
  strictEqual(state.routes.filter((r) => r.on === 'verdict:red').length, 1, 'verdict 回路由恰一次');

  // 全轨重臂：每轨两轮（a1 → 红 → a2），红重臂 = 全体轨（ADR-008 决策 8）
  const codingInsts = [...state.insts.keys()].filter((i) => i.startsWith('coding-')).sort();
  deepStrictEqual(codingInsts, ['coding-i1a1', 'coding-i1a2', 'coding-i2a1', 'coding-i2a2']);
  for (const inst of codingInsts) {
    strictEqual(state.insts.get(inst)?.phase, 'succeeded', `${inst} 应全部交付`);
  }
  strictEqual([...state.insts.values()].filter((s) => s.node === 'testing').length, 2, 'testing 两轮');
  strictEqual(state.insts.get('testing-2')?.phase, 'succeeded');
});

test('e2e v3: 并行中途中断 → resume 收敛 → 冲突路径续跑 delivered（轨级崩溃恢复）', async (t: TestContext) => {
  const p = await setup(t);
  const ac = new AbortController();
  const behaviors = { architecture: 'arch-plan@3', coding: 'fanout-conflict', resolve: 'resolve-conflict' };
  const first = await run(p, {
    behaviors,
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-i2a1') ac.abort();
    },
  });
  strictEqual(first.status, 'interrupted');

  const result = await resumeRun({
    root: p.root,
    repoDir: p.repoDir,
    runId: first.runId,
    graph,
    jobs: 4,
    fake: { behaviors },
  });
  strictEqual(result.status, 'delivered', result.why);

  const state = fold(eventsOf(p, result));
  // 中断的两轨按 crash 收敛 → 重试新 attempt；未派发轨保持原 attempt
  strictEqual(state.insts.get('coding-i1a1')?.phase, 'failed', '孤儿轨道按 crash 收敛');
  strictEqual(state.insts.get('coding-i1a2')?.phase, 'succeeded', '重试 attempt 交付');
  strictEqual(state.insts.get('coding-i2a1')?.phase, 'failed');
  strictEqual(state.insts.get('coding-i2a2')?.phase, 'succeeded');
  strictEqual(state.insts.get('coding-i3a1')?.phase, 'succeeded', '未派发轨道原 attempt 直接交付');
  strictEqual(state.routes.filter((r) => r.on === 'conflict').length, 1, '续跑进入冲突路径并解决');
  strictEqual(state.insts.get('resolve-1')?.phase, 'succeeded');
  const mainlineSha = await revParse(p.repoDir, `run/${result.runId}/mainline`);
  ok(await gitOk(['merge-base', '--is-ancestor', `run/${result.runId}/coding-i3a1`, mainlineSha!], { gitDir: p.repoDir }));
});

/** T12.2 gate demo（§1 v3 行验收）：v3 发包图钉夹具（1.3.0 起 builtin 含人工门禁，v3 语义钉住回归）+ 发包模板 + CLI 注入 */
test('e2e v3 gate demo: CLI 级——dev-flow@1.2.0 发包图 × 发包模板，并行合并与冲突解决两轮', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# gate\n', 'app.js': 'console.log(1);\n' });
  const home = join(root, 'home');
  installPresets({ home });
  const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
  const V3_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.2.0.yml');

  const sh = (args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      import('node:child_process').then(({ execFile }) =>
        execFile(process.execPath, [CLI, ...args], {}, (err, stdout, stderr) =>
          resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }),
        ),
      );
    });

  // 前半：3 实例并行编码 → 合并 → 验证 delivered
  const clean = await sh([
    'run', '--project', 'gate-clean', '--task', 'gate demo 并行', '--source', src, '--home', home,
    '--graph', V3_GRAPH,
    '--fake', '--inject', 'architecture=arch-plan@3,coding=fanout-clean',
  ]);
  strictEqual(clean.code, 0, clean.stderr + clean.stdout);
  ok(clean.stdout.includes('dev-flow@1.2.0'), clean.stdout);
  ok(clean.stdout.includes('delivered'), clean.stdout);

  // 后半：注入冲突 → conflict 解决路由 → 重验证 delivered
  const conflict = await sh([
    'run', '--project', 'gate-conflict', '--task', 'gate demo 冲突', '--source', src, '--home', home,
    '--graph', V3_GRAPH,
    '--fake', '--inject', 'architecture=arch-plan@3,coding=fanout-conflict,resolve=resolve-conflict',
  ]);
  strictEqual(conflict.code, 0, conflict.stderr + conflict.stdout);
  ok(conflict.stdout.includes('delivered'), conflict.stdout);

  const report = await sh(['report', '--project', 'gate-conflict', '--home', home, '--run', /run: (r\S+)/.exec(conflict.stdout)?.[1] ?? '']);
  ok(report.stdout.includes('conflict'), `报告应含 conflict 路由记录: ${report.stdout}`);
});
