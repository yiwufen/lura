import { join } from 'node:path';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { gcWorktrees, gcRefs, gcCache, gcImages, type DockerOps } from '../src/gc.ts';
import { revParse, mainlineBranch, artifactsRef, graphsRef, instBranch } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { EventLog } from '../src/events/log.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/** T4.1 gc 最小形态：worktree 层回收——无引用/终态残留/孤儿失败 attempt；活跃实例保留；ref 不动。 */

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
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { home: join(root, 'home'), root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

test('gc: 终态残留与无引用目录回收，活跃实例保留，dry-run 不动磁盘', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);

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
  // gcWorktrees 层 ref 不动（ref 层回收由 gcRefs 承担，v4 分层）
  ok(await revParse(p.repoDir, `run/${r1.runId}/coding-1`));
});

/** 手造一个终态 run：事件日志（run_started + run_terminal）+ 三个 ref 指向 base */
async function seedRun(
  p: Proj,
  runId: string,
  status: 'delivered' | 'failed',
  mtime: number,
): Promise<void> {
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const log = new EventLog(join(p.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: 'dev-flow@1.1.0', base: p.base, task: 'gc seed' });
  log.append({ type: 'run_terminal', status, why: 'seed' });
  utimesSync(log.file, mtime, mtime);
  for (const ref of [mainlineBranch(runId), `refs/heads/${instBranch(runId, 'coding-1')}`, artifactsRef(runId)]) {
    await git(['update-ref', ref, p.base], { gitDir: p.repoDir });
  }
}

test('gc-refs: 成功 run 清实例分支、保 mainline+artifacts；dry-run 不动盘（ADR-009 决策 6）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const r = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: 'ref 分层',
    graphText: readFileSync(join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml'), 'utf8'),
    fake: { behaviors: {} },
  });
  strictEqual(r.status, 'delivered');

  const dry = await gcRefs({ root: p.root, repoDir: p.repoDir, dryRun: true });
  const instRefs = dry.removed.filter((ref) => ref !== mainlineBranch(r.runId) && ref !== artifactsRef(r.runId));
  ok(instRefs.length >= 3, `实例分支全部入清单: ${dry.removed.join(', ')}`);
  ok(dry.kept.some((k) => k.ref === mainlineBranch(r.runId) && k.why.includes('交付历史')));
  ok(dry.kept.some((k) => k.ref === artifactsRef(r.runId)));
  ok(await revParse(p.repoDir, `run/${r.runId}/coding-1`), 'dry-run 不动盘');

  const real = await gcRefs({ root: p.root, repoDir: p.repoDir });
  ok(!await revParse(p.repoDir, `run/${r.runId}/coding-1`), '实例分支已清（已并入 mainline）');
  ok(await revParse(p.repoDir, mainlineBranch(r.runId)), 'mainline 保留（交付历史）');
  ok(await revParse(p.repoDir, artifactsRef(r.runId)), 'artifacts ref 保留（证据）');
  ok(await revParse(p.repoDir, graphsRef(r.runId)), 'graphs ref 保留（图版本历史）');
  ok(real.kept.some((k) => k.ref === graphsRef(r.runId)));
  ok(real.compacted, '实清后对象库压实');
});

test('gc-refs: 失败 run 保留最近 5 个、更早整清；非终态与无日志 run 处置', async (t: TestContext) => {
  const p = await setup(t);
  // 6 个失败 run（mtime 递增，rbo1 最旧）+ 1 个非终态 run + 1 组无日志悬空 ref
  // utimesSync 单位是秒（非毫秒）：递增秒数控制 recency，rbog1 最旧
  for (let i = 1; i <= 6; i++) await seedRun(p, `rbog${i}`, 'failed', 1_700_000_000 + i);
  await seedRun(p, 'rboact', 'failed', 1_700_000_000 + 99);
  // rboact 改成非终态：抹掉 run_terminal 不可行（append-only），直接造只含 run_started 的日志
  {
    const log = new EventLog(join(p.root, 'events', 'rboact.jsonl'));
    // EventLog 追加式；重写文件为仅 run_started
    writeFileSync(log.file, JSON.stringify({ type: 'run_started', run: 'rboact', graph: 'g', base: p.base, task: 't', seq: 0, t: '2026-09-03T00:00:00Z' }) + '\n');
  }
  await git(['update-ref', mainlineBranch('rbodang'), p.base], { gitDir: p.repoDir });

  const r = await gcRefs({ root: p.root, repoDir: p.repoDir });
  // 最旧失败 run 整清（含 mainline/artifacts）
  for (const ref of [mainlineBranch('rbog1'), artifactsRef('rbog1'), `refs/heads/${instBranch('rbog1', 'coding-1')}`]) {
    ok(r.removed.includes(ref), `${ref} 应整清`);
    ok(!await revParse(p.repoDir, ref));
  }
  // 最近 5 个失败 run 全量保留
  for (let i = 2; i <= 6; i++) {
    ok(await revParse(p.repoDir, mainlineBranch(`rbog${i}`)), `rbog${i} mainline 保留（最近 5 内）`);
  }
  // 非终态 run 一律不碰；无日志悬空 ref 整清
  ok(await revParse(p.repoDir, mainlineBranch('rboact')), '非终态 run 不碰（不与活跃面竞争）');
  ok(r.kept.some((k) => k.ref === mainlineBranch('rboact')));
  ok(r.removed.includes(mainlineBranch('rbodang')), '无事件日志 = 无状态，整清');
  strictEqual(r.removed.filter((ref) => ref.startsWith('refs/heads/run/rbog')).length, 2, 'rbog 桶只动 rbog1（mainline+实例分支）');
});

test('gc-cache: 超限按 atime LRU 清顶层条目到限额下；dry-run 不动盘；目录不存在容忍', async (t: TestContext) => {
  const p = await setup(t);
  const caches = join(p.home, 'caches');
  mkdirSync(caches, { recursive: true });
  // 三个条目：old(2MiB)、mid(2MiB)、new(2MiB)，限额 5MiB ⇒ 淘汰最旧的 old
  const mb = (n: number) => Buffer.alloc(n * 1024 * 1024, 1);
  writeFileSync(join(caches, 'old-pnpm-store'), mb(2));
  writeFileSync(join(caches, 'mid-cargo'), mb(2));
  writeFileSync(join(caches, 'new-layer'), mb(2));
  utimesSync(join(caches, 'old-pnpm-store'), 1_700_000_000, 1_700_000_000);
  utimesSync(join(caches, 'mid-cargo'), 1_700_000_100, 1_700_000_100);
  utimesSync(join(caches, 'new-layer'), 1_700_000_200, 1_700_000_200);

  const dry = gcCache({ home: p.home, limitBytes: 5 * 1024 * 1024, dryRun: true });
  deepStrictEqual(dry.removed.map((e) => e.name), ['old-pnpm-store']);
  ok(existsSync(join(caches, 'old-pnpm-store')), 'dry-run 不动盘');

  const real = gcCache({ home: p.home, limitBytes: 5 * 1024 * 1024 });
  ok(!existsSync(join(caches, 'old-pnpm-store')), '最旧条目被清');
  strictEqual(real.keptBytes, 4 * 1024 * 1024);

  const absent = gcCache({ home: join(p.home, 'nowhere') });
  ok(absent.absent, '缓存目录不存在 = 从未使用');
});

test('gc-images: 只清终态 run 的 label 镜像；未终态保留；无 docker 跳过（ADR-009 决策 6）', async (t: TestContext) => {
  const p = await setup(t);
  // img-done 挂终态 run、img-live 挂非终态 run、img-foreign 无 run label
  mkdirSync(join(p.root, 'events'), { recursive: true });
  const logDone = new EventLog(join(p.root, 'events', 'rimgdone.jsonl'));
  logDone.append({ type: 'run_started', run: 'rimgdone', graph: 'g', base: p.base, task: 't' });
  logDone.append({ type: 'run_terminal', status: 'delivered', why: 'seed' });
  const logLive = new EventLog(join(p.root, 'events', 'rimglive.jsonl'));
  logLive.append({ type: 'run_started', run: 'rimglive', graph: 'g', base: p.base, task: 't' });

  const rmiCalls: string[] = [];
  const ops: DockerOps = {
    images: async () => [
      { id: 'img-done', run: 'rimgdone' },
      { id: 'img-live', run: 'rimglive' },
      { id: 'img-foreign', run: '' },
    ],
    rmi: async (id) => {
      rmiCalls.push(id);
    },
  };

  const dry = await gcImages({ home: p.home, ops, dryRun: true });
  deepStrictEqual(dry.removed, ['img-done']);
  strictEqual(rmiCalls.length, 0, 'dry-run 不动 docker');
  ok(dry.kept.some((k) => k.id === 'img-live' && k.why.includes('未终态')));

  const real = await gcImages({ home: p.home, ops });
  deepStrictEqual(rmiCalls, ['img-done']);
  ok(!real.removed.includes('img-live'), '未终态 run 镜像保留');
  ok(!real.removed.includes('img-foreign'), '无 label 值的镜像不碰（用户自己的镜像）');

  const skipped = await gcImages({ home: p.home, ops: null });
  ok(skipped.skipped.includes('跳过'), '无 docker 环境跳过并说明');
});
