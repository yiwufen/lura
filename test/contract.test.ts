import { join } from 'node:path';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { parseNodeSpec } from '../src/nodespec/schema.ts';
import { validateContract } from '../src/contract/validate.ts';
import { addWorktree } from '../src/repo/worktree.ts';
import { initProject } from '../src/repo/project.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

const coderSpec = parseNodeSpec(readFileSync(join(import.meta.dirname, 'fixtures/agent-presets/coder/node-spec.yml'), 'utf8'));

async function setup(t: TestContext): Promise<{ repoDir: string; base: string; wt: string; branch: string; root: string }> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const wt = join(root, 'wt-coder-1');
  const branch = 'run/t1/coder-1';
  await addWorktree(proj.repoDir, { path: wt, branch, base: proj.base! });
  return { repoDir: proj.repoDir, base: proj.base!, wt, branch, root };
}

function writeCoderOutputs(wt: string, opts: { report?: string | null } = {}): void {
  mkdirSync(join(wt, '.dsh-outputs'), { recursive: true });
  if (opts.report !== null) {
    writeFileSync(join(wt, '.dsh-outputs/test-report.json'), opts.report ?? '{"verdict":"green","summary":"ok"}\n');
  }
  writeFileSync(join(wt, 'app.js'), 'console.log("change");\n');
}

test('contract: 合法产出通过（文件+git diff+证据+verdict）', async (t: TestContext) => {
  const s = await setup(t);
  writeCoderOutputs(s.wt);
  await git0(s.wt);
  const r = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: null });
  ok(r.ok, r.problems.join('; '));
  strictEqual(r.verdict, null);

  const v = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: 'test-report' });
  ok(v.ok, v.problems.join('; '));
  strictEqual(v.verdict, 'green');
});

test('contract: 文件输出缺失被拒', async (t: TestContext) => {
  const s = await setup(t);
  writeCoderOutputs(s.wt, { report: null });
  await git0(s.wt);
  const r = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: null });
  ok(!r.ok);
  ok(r.problems.some((p) => p.includes('test-report') && p.includes('missing')), r.problems.join('; '));
  // 证据伴随同时命中：patch 的证据 test-report 缺失（2026-09-18 起 file 输出满足性统一判定，文案随之统一）
  ok(r.problems.some((p) => p.includes("companion 'test-report' expected file missing")), r.problems.join('; '));
});

test('contract: git 信道空 diff 被拒', async (t: TestContext) => {
  const s = await setup(t);
  writeCoderOutputs(s.wt);
  // 不提交：分支 tip == base，diff 为空
  const r = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: null });
  ok(!r.ok);
  ok(r.problems.some((p) => p.includes('empty diff')), r.problems.join('; '));
});

test('contract: verdict 载体非 JSON / 缺 verdict 字段被拒，green/red 合法', async (t: TestContext) => {
  const s = await setup(t);
  writeCoderOutputs(s.wt, { report: 'not json' });
  await git0(s.wt);
  const bad = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: 'test-report' });
  ok(!bad.ok && bad.problems.some((p) => p.includes('not parseable JSON')), bad.problems.join('; '));

  writeCoderOutputs(s.wt, { report: '{"summary":"no verdict field"}\n' });
  const noField = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: 'test-report' });
  ok(!noField.ok && noField.problems.some((p) => p.includes('verdict ∈ {green, red}')), noField.problems.join('; '));

  writeCoderOutputs(s.wt, { report: '{"verdict":"red","summary":"1 failing"}\n' });
  const red = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: 'test-report' });
  ok(red.ok, red.problems.join('; '));
  strictEqual(red.verdict, 'red');

  // ADR-026 决策 2：无路由图（原子 verify-single）不解析不执法 verdict——载体写 red 也只是制品事实
  const noRoute = await validateContract(s.repoDir, { spec: coderSpec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput: null });
  ok(noRoute.ok, noRoute.problems.join('; '));
  strictEqual(noRoute.verdict, null, 'verdictOutput 为 null 时载体内容不被解析——red 是制品事实不是失败');
});

test('contract: multiple 目录输出——缺失/空/含子目录被拒，≥1 文件通过；verdict 载体 multiple 被拒', async (t: TestContext) => {
  const s = await setup(t);
  const spec = parseNodeSpec(
    'id: m\nversion: 1.0.0\nproduces: [report, shot]\n' +
      'outputs:\n' +
      '  report: { channel: file, path: .dsh-outputs/r.json }\n' +
      '  shot: { channel: file, path: .dsh-outputs/screenshots, multiple: true }\n' +
      'evidence: { report: { requires: shot } }\n' +
      'completion: c\nbudget: { wall_clock_s: 10 }\n',
  );
  const shotsDir = join(s.wt, '.dsh-outputs', 'screenshots');
  const check = (verdictOutput: string | null) =>
    validateContract(s.repoDir, { spec, worktree: s.wt, branch: s.branch, baseCommit: s.base, verdictOutput });

  const missing = await check(null);
  ok(!missing.ok && missing.problems.some((p) => p.includes('expected directory missing')), missing.problems.join('; '));
  ok(missing.problems.some((p) => p.includes("companion 'shot'")), '证据伴随同判');

  mkdirSync(shotsDir, { recursive: true });
  const empty = await check(null);
  ok(!empty.ok && empty.problems.some((p) => p.includes('is empty')), empty.problems.join('; '));

  mkdirSync(join(shotsDir, 'nested'), { recursive: true });
  const sub = await check(null);
  ok(!sub.ok && sub.problems.some((p) => p.includes('must contain only regular files')), sub.problems.join('; '));
  rmSync(join(shotsDir, 'nested'), { recursive: true });

  writeFileSync(join(shotsDir, 'home.png'), 'png1');
  writeFileSync(join(shotsDir, 'detail.png'), 'png2');
  writeFileSync(join(s.wt, '.dsh-outputs', 'r.json'), '{"verdict":"green"}\n');
  const good = await check(null);
  ok(good.ok, good.problems.join('; '));
  const badVerdict = await check('shot');
  ok(!badVerdict.ok && badVerdict.problems.some((p) => p.includes('must be a single-file output')), badVerdict.problems.join('; '));
});

/** 在 worktree 里做一次提交（git 信道产出存在） */
function git0(wt: string): Promise<void> {
  const id = ['-c', 'user.name=dsh-orchestra', '-c', 'user.email=orchestra@local'];
  const run = (args: string[]): Promise<void> =>
    new Promise((resolve, reject) => {
      execFile('git', [...id, ...args], { cwd: wt }, (e) => (e ? reject(e) : resolve()));
    });
  return run(['add', '-A']).then(() => run(['commit', '-m', 'coder out']));
}
