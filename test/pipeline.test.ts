import { join } from 'node:path';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { git } from '../src/repo/git.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { revParse } from '../src/repo/refs.ts';
import { artifactsRef } from '../src/repo/refs.ts';
import { lsArtifacts } from '../src/repo/artifacts/materialize.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';
import type { Envelope } from '../src/events/types.ts';
import type { FakeMode } from '../src/fake/plan.ts';

/**
 * M2 验收（roadmap §3）：离线跑通线性 dev-flow（含一次 verdict 回路由）；
 * 注入超时/契约失败各一例，路由与归因正确；worktree 全回收。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

interface Proj {
  home: string;
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'app.js': 'console.log(1);\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { home: join(root, 'home'), root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

function eventsOf(p: Proj, result: RunResult): Envelope[] {
  return new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
}

async function run(
  p: Proj,
  opts: { behaviors?: Record<string, FakeMode>; jobs?: number; graph?: ReturnType<typeof loadBuiltinGraph>; onSpawned?: Parameters<typeof runGraph>[0]['onSpawned'] },
): Promise<RunResult> {
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: opts.graph ?? loadBuiltinGraph('dev-flow@1.1.0', registry),
    task: '做一个玩具功能',
    jobs: opts.jobs,
    fake: { behaviors: opts.behaviors ?? {} },
    onSpawned: opts.onSpawned,
  });
}

test('e2e: 线性 dev-flow 全绿一轮——交接、登记、mainline、回收、可重放', async (t: TestContext) => {
  const p = await setup(t);
  const seen: string[] = [];
  const result = await run(p, {
    onSpawned: (info) => {
      seen.push(info.inst);
      if (info.inst === 'coding-1') {
        ok(existsSync(join(info.worktree, 'inputs', 'requirement-1', 'spec.md')), 'coding 应物化 requirement 的 spec');
        ok(readFileSync(join(info.worktree, 'inputs', 'requirement-1', 'spec.md'), 'utf8').includes('requirement'), 'spec 内容来自 fake requirement 产物');
      }
      if (info.inst === 'testing-1') {
        ok(existsSync(join(info.worktree, 'inputs', 'requirement-1', 'spec.md')), 'testing 应物化 spec');
        ok(existsSync(join(info.worktree, '.dsh-fake-change.txt')), 'testing 检出应从 coding 分支出芽（git 信道交接）');
      }
    },
  });
  strictEqual(result.status, 'delivered', result.why);
  deepStrictEqual(seen, ['requirement-1', 'coding-1', 'testing-1']);

  const events = eventsOf(p, result);
  const kinds = events.map((e) => e.type);
  ok(!kinds.includes('attempt_failed') && !kinds.includes('routed'), '全绿轮无失败无路由');
  strictEqual(kinds.filter((k) => k === 'registered').length, 3);

  // artifacts ref 逐 commit 增长：三次登记 = parent 链三次追加
  const items = await lsArtifacts(p.repoDir, artifactsRef(result.runId));
  const paths = items.map((i) => i.path).sort();
  // 实例命名空间（design §8.3）：coder 内环证据与 tester 产物同 basename 也在 tip 共存，互不覆写
  deepStrictEqual(paths, [
    '.meta/coding-1.json',
    '.meta/requirement-1.json',
    '.meta/testing-1.json',
    'coding-1/test-report.json',
    'requirement-1/spec.md',
    'testing-1/test-report.json',
  ]);

  // mainline = coding 分支 tip（唯一 git 信道生产者）；短名读回走 refs/heads/ 解析规则
  const mainline = await revParse(p.repoDir, `run/${result.runId}/mainline`);
  strictEqual(mainline, await revParse(p.repoDir, `run/${result.runId}/coding-1`));
  strictEqual(result.mainline, `refs/heads/run/${result.runId}/mainline@${mainline}`);

  // 通告面（用户级实测发现三回归）：mainline 必须落在 refs/ 树内被 for-each-ref/fetch 看见，
  // 不得游离为 $GIT_DIR/run/<id>/mainline 伪引用（update-ref 短名字面落盘的旧 bug 形态）
  const listed = (await git(['for-each-ref', '--format=%(refname)', 'refs/heads/'], { gitDir: p.repoDir })).split('\n');
  ok(listed.includes(`refs/heads/run/${result.runId}/mainline`), `mainline 不在通告面: ${listed.join(' ')}`);
  ok(!existsSync(join(p.repoDir, 'run')), 'gitdir 顶层不得存在游离 run/ 目录');

  // 用户路径本体：第二个仓库真 fetch，mainline 可达且 = coding-1 tip
  const mirror = join(p.root, 'fetch-check.git');
  await git(['init', '--bare', mirror]);
  await git(['fetch', p.repoDir, `refs/heads/run/${result.runId}/*:refs/remotes/t/${result.runId}/*`], { gitDir: mirror });
  strictEqual(await revParse(mirror, `refs/remotes/t/${result.runId}/mainline`), mainline);

  // 重放确定性
  deepStrictEqual(fold(events), fold(events));
  const state = fold(events);
  strictEqual(state.terminal?.status, 'delivered');
  strictEqual(state.insts.size, 3);

  // worktree 全回收、分支保留
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);
  ok(await revParse(p.repoDir, `run/${result.runId}/coding-1`));
});

test('e2e: verdict 回路由一轮（red-first）——routed 恰一次，coding/testing 各两轮', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { behaviors: { testing: 'red-first' } });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const routed = events.filter((e) => e.type === 'routed');
  strictEqual(routed.length, 1, '验收：恰一次 verdict 回路由');
  deepStrictEqual(
    routed[0] && { from: routed[0].from, to: routed[0].to, on: routed[0].on, with: routed[0].with },
    { from: 'testing', to: 'coding', on: 'verdict:red', with: ['test-report'] },
  );
  ok(!events.some((e) => e.type === 'attempt_failed'), '红 verdict 是路由事实不是失败（design §10.4）');

  const state = fold(events);
  ok(state.insts.has('coding-2') && state.insts.has('testing-2'));
  strictEqual(state.nodeFacts.get('coding')?.attempts, 2);
  strictEqual(state.nodeFacts.get('testing')?.attempts, 2);
  // 回路由后 tip 保留全部实例的证据：coding-1/2 与 testing-1/2 的 test-report 并存，无覆写
  const tipPaths = (await lsArtifacts(p.repoDir, artifactsRef(result.runId))).map((i) => i.path);
  for (const expect of [
    'coding-1/test-report.json',
    'coding-2/test-report.json',
    'testing-1/test-report.json',
    'testing-2/test-report.json',
  ]) {
    ok(tipPaths.includes(expect), `tip 应含 ${expect}: ${tipPaths.join(',')}`);
  }
  // mainline 跟到第二轮 coding
  strictEqual(
    await revParse(p.repoDir, `run/${result.runId}/mainline`),
    await revParse(p.repoDir, `run/${result.runId}/coding-2`),
  );
});

test('e2e: 注入超时——kind=timeout、不在 retry.on 内即不重试、run 失败归因可读', async (t: TestContext) => {
  const p = await setup(t);
  // coder 夹具墙钟改 1s：复制夹具到临时目录改预算
  const presets = join(p.home, '..', 'presets-fast');
  cpSync(FIXTURES, presets, { recursive: true });
  const coderYml = join(presets, 'coder', 'node-spec.yml');
  writeFileSync(coderYml, readFileSync(coderYml, 'utf8').replace('wall_clock_s: 1800', 'wall_clock_s: 1'));
  const reg = loadRegistry(presets);
  const graph = loadBuiltinGraph('dev-flow@1.1.0', reg);

  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: 't',
    fake: { behaviors: { coding: 'timeout' } },
  });
  strictEqual(result.status, 'failed');
  ok(result.why.includes('timeout') && result.why.includes('coding'), result.why);

  const events = eventsOf(p, result);
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1, 'dev-flow coding 的 on=[crash,contract] 不含 timeout：不重试');
  strictEqual(fails[0]!.kind, 'timeout');
  strictEqual(fails[0]!.retry, false);
  strictEqual(events.filter((e) => e.type === 'node_ready').length, 2, 'requirement + coding-1，无 coding-2');
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);
});

test('e2e: 注入契约失败——按额度重试三次后耗尽、无升级路由即终态失败', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { behaviors: { coding: 'contract-missing' } });
  strictEqual(result.status, 'failed');
  ok(result.why.includes('contract') && result.why.includes('coding') && result.why.includes('3'), result.why);

  const events = eventsOf(p, result);
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 3, 'retry max=2 ⇒ 初次 + 两次重试');
  ok(fails.every((f) => f.kind === 'contract'));
  deepStrictEqual(fails.map((f) => f.retry), [true, true, false]);
  ok(events.some((e) => e.type === 'contract_checked' && e.ok === false && e.missing.length > 0), '验证错误即证据');
  const state = fold(events);
  ok(state.insts.has('coding-3'), '第三次尝试发生过');
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);
});

test('e2e: crash 重试成功路径——两次 attempt 分支与 worktree 全新', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { behaviors: { coding: 'crash-first' } });
  strictEqual(result.status, 'delivered', result.why);

  const events = eventsOf(p, result);
  const fails = events.filter((e) => e.type === 'attempt_failed');
  strictEqual(fails.length, 1);
  strictEqual(fails[0]!.kind, 'crash');
  strictEqual(fails[0]!.retry, true);

  // attempt 之间零共享状态：两条不同分支，且都保留
  const b1 = await revParse(p.repoDir, `run/${result.runId}/coding-1`);
  const b2 = await revParse(p.repoDir, `run/${result.runId}/coding-2`);
  ok(b1 && b2 && b1 !== b2);
  strictEqual(await revParse(p.repoDir, `run/${result.runId}/mainline`), b2);
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')), []);
});

test('e2e: 并发槽——jobs=2 双根并行（spawned 先于任一 exited），jobs=1 串行', async (t: TestContext) => {
  const p = await setup(t);
  const presets = join(p.root, 'presets-par');
  for (const [id, spec] of [
    ['fa', 'id: fa\nversion: 1.0.0\nproduces: [ta]\noutputs: {ta: {channel: file, path: .dsh-outputs/ta.md}}\ncompletion: c\nbudget: {wall_clock_s: 60}\n'],
    ['fb', 'id: fb\nversion: 1.0.0\nproduces: [tb]\noutputs: {tb: {channel: file, path: .dsh-outputs/tb.md}}\ncompletion: c\nbudget: {wall_clock_s: 60}\n'],
    ['fc', 'id: fc\nversion: 1.0.0\nconsumes: [ta, tb]\nproduces: [tc]\noutputs: {tc: {channel: file, path: .dsh-outputs/tc.md}}\ncompletion: c\nbudget: {wall_clock_s: 60}\n'],
  ] as const) {
    mkdirSync(join(presets, id), { recursive: true });
    writeFileSync(join(presets, id, 'node-spec.yml'), spec);
  }
  const reg = loadRegistry(presets);
  const graphText = [
    'graph: par@1.0.0',
    'nodes:',
    '  a: { preset: fa, produces: [ta] }',
    '  b: { preset: fb, produces: [tb] }',
    '  c: { preset: fc, consumes: [ta, tb], produces: [tc] }',
    'edges:',
    '  - { from: [a, b], to: c }',
  ].join('\n');
  const graph = loadGraph(graphText, reg);

  const r2 = await run(p, { graph, jobs: 2 });
  strictEqual(r2.status, 'delivered', r2.why);
  const ev2 = eventsOf(p, r2);
  const spawned2 = ev2.filter((e) => e.type === 'spawned' && (e.inst === 'a-1' || e.inst === 'b-1'));
  const exitedA2 = ev2.find((e) => e.type === 'exited' && e.inst === 'a-1');
  strictEqual(spawned2.length, 2);
  ok(exitedA2 !== undefined, 'a-1 已退出');
  ok(
    spawned2.every((e) => e.seq < exitedA2!.seq),
    'jobs=2：a/b 的 spawned 都先于 a 的 exited（并行派发）',
  );

  const r1 = await run(p, { graph, jobs: 1 });
  strictEqual(r1.status, 'delivered', r1.why);
  const ev1 = eventsOf(p, r1);
  const spawnA1 = ev1.find((e) => e.type === 'spawned' && e.inst === 'a-1');
  const spawnB1 = ev1.find((e) => e.type === 'spawned' && e.inst === 'b-1');
  const exitA1 = ev1.find((e) => e.type === 'exited' && e.inst === 'a-1');
  ok(spawnA1 !== undefined && spawnB1 !== undefined && exitA1 !== undefined);
  ok(spawnA1!.seq < exitA1!.seq);
  ok(exitA1!.seq < spawnB1!.seq, 'jobs=1：b 在 a 退出后才 spawn（串行）');
});
