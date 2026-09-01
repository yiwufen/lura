import { join } from 'node:path';
import { mkdirSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { gcWorktrees } from '../src/gc.ts';
import { revParse } from '../src/repo/refs.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/** T4.1 gc 最小形态：worktree 层回收——无引用/终态残留/孤儿失败 attempt；活跃实例保留；ref 不动。 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

test('gc: 终态残留与无引用目录回收，活跃实例保留，dry-run 不动磁盘', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadBuiltinGraph('dev-flow@1.0.0', registry);

  // run1：delivered（终态自清），人为制造一个终态残留目录（已脱离 git 注册）
  const r1 = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '残留演示',
    fake: { behaviors: {} },
  });
  strictEqual(r1.status, 'delivered');
  const leftover = join(p.root, 'worktrees', `${r1.runId}-coding-1`);
  mkdirSync(leftover, { recursive: true });
  // 无引用目录：events 里根本没有这个 run
  const dangling = join(p.root, 'worktrees', 'rnope-coding-1');
  mkdirSync(dangling, { recursive: true });

  // run2：中断在 coding（requirement 已 succeeded、coding 孤儿在跑）
  const ac = new AbortController();
  const r2 = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '活跃演示',
    fake: { behaviors: { coding: 'timeout' } },
    signal: ac.signal,
    onSpawned: (info) => {
      if (info.inst === 'coding-1') ac.abort();
    },
  });
  strictEqual(r2.status, 'interrupted');

  const wts = readdirSync(join(p.root, 'worktrees')).sort();
  ok(wts.includes(`${r1.runId}-coding-1`) && wts.includes('rnope-coding-1'), wts.join(','));

  // dry-run：只报不动
  const dry = await gcWorktrees({ root: p.root, repoDir: p.repoDir, dryRun: true });
  ok(dry.removed.includes(`${r1.runId}-coding-1`) && dry.removed.includes('rnope-coding-1'));
  ok(dry.kept.some((k) => k.name === `${r2.runId}-requirement-1`), '非终态 run 的 succeeded 实例保留');
  strictEqual(readdirSync(join(p.root, 'worktrees')).length, wts.length, 'dry-run 不动磁盘');

  const real = await gcWorktrees({ root: p.root, repoDir: p.repoDir });
  ok(real.removed.includes(`${r1.runId}-coding-1`));
  ok(real.removed.includes('rnope-coding-1'));
  // 非终态 run 一律保留：fold 分不清"在跑"与"中断孤儿"（同为 running 无 exited），
  // 回收会与活跃 supervisor 竞争——孤儿收敛是 resume 的职责
  deepStrictEqual(readdirSync(join(p.root, 'worktrees')).sort(), [
    `${r2.runId}-coding-1`,
    `${r2.runId}-requirement-1`,
  ]);
  ok(real.kept.some((k) => k.name === `${r2.runId}-coding-1`));
  // ref 一律不动：终态 run 的实例分支仍在
  ok(await revParse(p.repoDir, `run/${r1.runId}/coding-1`));
});
