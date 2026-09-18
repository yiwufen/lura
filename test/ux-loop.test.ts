import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { ok, strictEqual } from 'node:assert/strict';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';

stubDshOnPath();

/**
 * v6 后续（feat/ux-loop）：视觉迭代环——模拟用户体验（视觉验收）⇄ 页面改进。
 * 机制锚点：契约非空性对照 run 起点（design §8.4② 2026-09-06 修订——安静传递轮合法）、
 * with 证据回带、max 诚实地板、经验沉淀落 .dsh/skills/（ux-eval 唯一执笔）。
 * preset 契约用随包发行版（比 fixtures 更接近用户真实面，对齐 web.test 惯例）。
 */

const PRESETS = join(import.meta.dirname, '..', 'presets');
const registry = loadRegistry(PRESETS);

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n', 'index.html': '<h1>hello</h1>\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

function run(p: Proj, behaviors: Record<string, string>, onSpawned?: Parameters<typeof runGraph>[0]['onSpawned']): Promise<RunResult> {
  return runGraph({
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph: loadBuiltinGraph('ux-loop@1.0.0', registry),
    task: '把页面标题做得更醒目',
    fake: { behaviors },
    onSpawned,
  });
}

function git(repoDir: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', repoDir, ...args], (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout as string);
    });
  });
}

test('ux-loop: 红回环收敛——verdict red 回带报告与截图，dev 修复后绿交付', async (t: TestContext) => {
  const p = await setup(t);
  const seen: Record<string, string[]> = {};
  const shots: Record<string, string[]> = {};
  const result = await run(p, { ux: 'red-first@1' }, (info) => {
    const dir = join(info.worktree, 'inputs');
    seen[info.inst] = existsSync(dir) ? readdirSync(dir) : [];
    const sdir = join(dir, 'ux-1', 'screenshots');
    shots[info.inst] = existsSync(sdir) ? readdirSync(sdir).sort() : [];
  });
  strictEqual(result.status, 'delivered', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const routed = events.filter((e) => e.type === 'routed');
  strictEqual(routed.length, 1, '一轮红回路由');
  ok(routed[0]!.on === 'verdict:red', '事件记谓词原文');

  const state = fold(events);
  strictEqual(state.nodeFacts.get('dev')?.attempts, 2, 'dev 修复一轮');
  strictEqual(state.nodeFacts.get('ux')?.attempts, 2);
  // 证据回带：修复轮 inputs/ 含上一轮 ux-1 的报告与截图
  ok(seen['dev-2']?.includes('ux-1'), `dev-2 应物化 ux-1 的证据: ${seen['dev-2']}`);
  // 多文件截图（ux-eval@1.1.0，design §8.3 2026-09-18 修订）：登记树 ux-1/screenshots/ 下 ≥2 blob，
  // with 回带按集解析——修复轮 inputs/ 物化全部截图，一张不落
  const uxReg = events.find((e) => e.type === 'registered' && (e as { inst?: string }).inst === 'ux-1') as
    | { blobs: { p: string }[] }
    | undefined;
  const regShots = uxReg?.blobs.filter((b) => b.p.startsWith('ux-1/screenshots/')) ?? [];
  ok(regShots.length >= 2, `登记树应含 ux-1/screenshots/ 下至少 2 个截图 blob: ${regShots.map((b) => b.p).join(', ')}`);
  ok(
    shots['dev-2']?.includes('1.png') && shots['dev-2']?.includes('2.png'),
    `dev-2 应物化全部截图（实得 ${shots['dev-2']}）`,
  );
});

test('ux-loop: 反馈预算耗尽——max=3 诚实地板终态失败', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { ux: 'red-always' });
  strictEqual(result.status, 'failed', result.why);
  ok(result.why.includes('反馈预算耗尽'), result.why);
  ok(result.why.includes('max=3'), result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  strictEqual(fold(events).nodeFacts.get('dev')?.attempts, 4, 'max=3 ⇒ 三轮修复后第四红到顶');
});

test('ux-loop: 安静传递轮合法——ux 零自有提交，契约对照 run 起点通过（2026-09-06 规则回归）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { ux: 'ux-quiet' });
  strictEqual(result.status, 'delivered', result.why);

  // ux 分支零自有提交：run 起点之上只有 dev 的提交
  const uxRef = `refs/heads/run/${result.runId}/ux-1`;
  const count = Number((await git(p.repoDir, ['rev-list', '--count', `${p.base}..${uxRef}`])).trim());
  strictEqual(count, 1, `安静轮 ux 分支应只含 dev 的提交，实得 ${count}`);
  // mainline 同样不含技能文件
  const tree = await git(p.repoDir, ['ls-tree', '-r', '--name-only', `refs/heads/run/${result.runId}/mainline`]);
  ok(!tree.includes('.dsh/skills/'), '稳态无技能沉淀');
});

test('ux-loop: 沉淀轮——ux 在 .dsh/skills/ 落技能并随 mainline 交付', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { ux: 'ux-precip' });
  strictEqual(result.status, 'delivered', result.why);

  const tree = await git(p.repoDir, ['ls-tree', '-r', '--name-only', `refs/heads/run/${result.runId}/mainline`]);
  ok(tree.includes('.dsh/skills/ux-1.md'), `mainline 应含技能条目: ${tree.split('\n').join(', ')}`);
});

test('ux-loop: blocked（crash）——重试一轮后诚实终态失败，死因可归因', async (t: TestContext) => {
  const p = await setup(t);
  const result = await run(p, { ux: 'crash' });
  strictEqual(result.status, 'failed', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const state = fold(events);
  strictEqual(state.nodeFacts.get('ux')?.attempts, 2, 'crash 重试 max=1');
  ok(state.terminal?.status === 'failed');
});
