/**
 * 检查蒸馏的机械部分与资产库哈希清单的已知答案（零 token）。
 * 真值从裁决蒸馏：没有确认裁决就没有缺陷检查、矩阵没有行——推断处置只是提案，不能升格。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Anchor, Delivery, Verdict } from '../eval/anchors.ts';
import { checkManifest, fingerprintTree, readManifest, writeManifest } from '../eval/assets.ts';
import { clausesOf, deriveChecks, renderDerived, roleOf } from '../eval/checks.ts';
import { fixtureEnv, git } from '../eval/git.ts';

const env = fixtureEnv();

function workDir(t: { after(fn: () => void): void }, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-checks-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const delivery = (run: string, base: string, mainline: string): Delivery => ({
  run,
  project: 'p',
  task: 't',
  graph: null,
  status: 'delivered',
  base,
  mainline,
  presets: {},
  tokens: null,
  wallS: 0,
  redLoops: 0,
  at: '2026-11-28T00:00:00.000Z',
  source: 'real',
});

const verdict = (run: string, patch: Partial<Verdict>): Verdict => ({
  run,
  requirementMet: 'yes',
  defects: [],
  action: 'merged-as-is',
  mergedBy: null,
  handFix: [],
  origin: 'confirmed',
  by: 'user',
  at: '2026-11-28T00:00:00.000Z',
  note: null,
  source: null,
  ...patch,
});

function anchor(deliveries: Delivery[], verdicts: Verdict[], testScript: string | null = 'test'): Anchor {
  return {
    id: 'acme--widgets--abc',
    repo: { identity: 'github.com/acme/widgets', origin: null, sources: [] },
    task: '给仓库加一个 hello 函数。\n- 导出 sayHello\n1. 返回带名字的问候\n\n## 备注\n顺带更新 README',
    deliveries,
    verdicts,
    tier: 'L1',
    env:
      testScript === null
        ? null
        : {
            kind: 'static',
            ecosystem: 'node',
            lockfile: false,
            testScript,
            buildScript: null,
            typecheckScript: null,
            workspaces: false,
            reproducible: 'likely',
            signals: [],
          },
    version: 1,
  };
}

test('eval checks: 任务原文切成条款——按行再按句读，去列表符号与编号，丢标题与碎片', () => {
  assert.deepEqual(clausesOf('给仓库加一个 hello 函数。\n- 导出 sayHello\n1. 返回带名字的问候\n\n## 备注\n顺带更新 README；重复的句子。重复的句子。'), [
    '给仓库加一个 hello 函数',
    '导出 sayHello',
    '返回带名字的问候',
    '顺带更新 README',
    '重复的句子',
  ]);
  assert.deepEqual(clausesOf(''), []);
  assert.deepEqual(clausesOf('## 只有标题\n- a'), []);
});

test('eval checks: 树的角色只认已确认裁决——推断处置与没有裁决的交付进不了矩阵', () => {
  assert.equal(roleOf(null), 'unconfirmed');
  assert.equal(roleOf(verdict('r', { origin: 'inferred', action: 'merged-as-is' })), 'unconfirmed');
  assert.equal(roleOf(verdict('r', {})), 'reference');
  // 验收了的版本就是参考解：怎么落地不改变它——回放交付没有处置，验收了还没合并的也一样
  assert.equal(roleOf(verdict('r', { action: 'unknown' })), 'reference');
  assert.equal(roleOf(verdict('r', { action: 'rerun' })), 'reference');
  assert.equal(roleOf(verdict('r', { action: 'merged-after-fix' })), 'pre-fix');
  assert.equal(roleOf(verdict('r', { defects: [{ category: 'regression', note: '旧用例红了' }], action: 'discarded' })), 'rejected');
  // 「原样合并」但需求只完成一部分：不是参考解
  assert.equal(roleOf(verdict('r', { requirementMet: 'partial' })), 'rejected');
});

test('eval checks: 没有确认裁决 ⇒ 缺陷检查 0、矩阵 0 行；有确认裁决才长出行与列', async () => {
  const empty = await deriveChecks([anchor([delivery('r1', 'b1', 'm1')], [verdict('r1', { origin: 'inferred' })])]);
  assert.equal(empty.confirmedVerdicts, 0);
  assert.equal(empty.drafts.filter((d) => d.kind === 'requirement').length, 4, '任务原文四条显式要求各一条草稿');
  assert.equal(empty.drafts.filter((d) => d.kind === 'defect').length, 0);
  assert.equal(empty.drafts.filter((d) => d.kind === 'regression').length, 1);
  assert.equal(empty.rows.length, 0, '推断处置的交付进不了矩阵');
  assert.equal(empty.columns.length, 0);
  assert.match(renderDerived(empty), /已确认裁决 0 条 ⇒ 缺陷检查 0 条、矩阵 0 行/);
  assert.ok(empty.drafts.filter((d) => d.kind === 'requirement').every((d) => d.status === 'draft' && !d.executable));

  const rich = await deriveChecks([
    anchor(
      [delivery('r1', 'b1', 'm1'), delivery('r2', 'b1', 'm2'), delivery('r3', 'b1', 'm3')],
      [
        verdict('r1', {}),
        verdict('r2', { defects: [{ category: 'edge-case', note: '空列表崩' }], action: 'discarded', requirementMet: 'no' }),
        verdict('r3', { origin: 'inferred' }),
      ],
    ),
  ]);
  assert.equal(rich.confirmedVerdicts, 2);
  assert.deepEqual(
    rich.drafts.filter((d) => d.kind === 'defect').map((d) => [d.text, d.status, d.run]),
    [['edge-case：空列表崩', 'confirmed', 'r2']],
  );
  assert.deepEqual(
    rich.rows.map((r) => [r.role, r.run, r.sha]),
    [
      ['reference', 'r1', 'm1'],
      ['base', 'r1', 'b1'],
      ['rejected', 'r2', 'm2'],
      ['base', 'r2', 'b1'],
    ],
  );
  assert.equal(rich.columns.length, 1);
  // 没带 --run：矩阵只列行列，格子留空并写明
  assert.deepEqual(rich.cells, [[null], [null], [null], [null]]);
  assert.match(renderDerived(rich), /反例矩阵 4 行 × 1 列：reference 1 · rejected 1 · pre-fix 0 · base 2/);
});

test('eval checks: --run 在行树上执行仓库标准检查——参考解通过、被否交付测试级失败、没有脚本的树不算通过', async (t) => {
  const dir = workDir(t, 'run');
  const src = join(dir, 'src');
  const home = join(dir, 'home');
  const mirror = join(home, 'projects', 'p', 'repo.git');
  mkdirSync(mirror, { recursive: true });
  await git(['init', '--quiet', '--initial-branch=main', src], { env });
  writeFileSync(join(src, 'README.md'), '# base\n');
  await git(['add', '.'], { cwd: src, env });
  await git(['commit', '--quiet', '-m', 'base'], { cwd: src, env });
  const base = (await git(['rev-parse', 'HEAD'], { cwd: src, env })).trim();
  const commit = async (message: string, files: Record<string, string>): Promise<string> => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(src, name, '..'), { recursive: true });
      writeFileSync(join(src, name), content);
    }
    await git(['add', '.'], { cwd: src, env });
    await git(['commit', '--quiet', '-m', message], { cwd: src, env });
    return (await git(['rev-parse', 'HEAD'], { cwd: src, env })).trim();
  };
  const pkg = JSON.stringify({ name: 'x', private: true, scripts: { test: 'node --test' } });
  const good = await commit('good', { 'package.json': pkg, 'a.test.ts': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('ok', () => { assert.equal(1, 1); });\n" });
  const bad = await commit('bad', { 'a.test.ts': "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('nope', () => { assert.equal(1, 2); });\n" });
  await git(['clone', '--quiet', '--bare', src, mirror], { env });

  const d = await deriveChecks(
    [anchor([delivery('r1', base, good), delivery('r2', base, bad)], [verdict('r1', {}), verdict('r2', { action: 'discarded', requirementMet: 'no' })])],
    { home, runRegression: true, workDir: join(dir, 'work') },
  );
  assert.deepEqual(d.cells, [['pass'], ['unknown'], ['test-fail'], ['unknown']], 'base 树没有 package.json 里的 test 脚本：不算通过');
  assert.match(renderDerived(d), /reference +r1 +[0-9a-f]{12} +test=pass/);

  // 要执行却没给镜像仓位置：如实留空并说明，不假装跑过
  const blind = await deriveChecks([anchor([delivery('r1', base, good)], [verdict('r1', {})])], { runRegression: true });
  assert.match(blind.notes.join('\n'), /必须给 --home/);
  assert.deepEqual(blind.cells, [[null], [null]]);
});

test('eval assets: 哈希清单——导入时的逐文件指纹，体检时报出不在了、大小变了、内容变了', (t) => {
  const dir = workDir(t, 'assets');
  mkdirSync(join(dir, 'm37', 'replay'), { recursive: true });
  writeFileSync(join(dir, 'm37', 'mutate.py'), 'print(1)\n');
  writeFileSync(join(dir, 'm37', 'replay', 'runs.tsv'), 'a\tb\n');
  const files = fingerprintTree(dir, ['m37/mutate.py', 'm37/replay', 'm37/absent']);
  assert.deepEqual(files.map((f) => [f.path, f.bytes]), [
    ['m37/mutate.py', 9],
    ['m37/replay/runs.tsv', 4],
  ]);
  assert.match(files[0]!.sha256, /^[0-9a-f]{64}$/);
  writeManifest(dir, { from: '/salvage', at: 'now', files });
  assert.deepEqual(readManifest(dir)?.files, files);
  assert.deepEqual(checkManifest(dir, readManifest(dir)!), []);

  writeFileSync(join(dir, 'm37', 'replay', 'runs.tsv'), 'c\td\n');
  writeFileSync(join(dir, 'm37', 'mutate.py'), 'print(2)\n\n');
  rmSync(join(dir, 'm37', 'replay', 'runs.tsv'));
  // 上一行删掉了文件：重新放一个只改内容的，再删另一个来覆盖三种情况
  writeFileSync(join(dir, 'm37', 'replay', 'runs.tsv'), 'c\td\n');
  rmSync(join(dir, 'm37', 'mutate.py'));
  assert.deepEqual(checkManifest(dir, readManifest(dir)!), [
    { path: 'm37/mutate.py', problem: '不在了' },
    { path: 'm37/replay/runs.tsv', problem: '内容变了' },
  ]);
  writeFileSync(join(dir, 'm37', 'mutate.py'), 'print(1)\n');
  writeFileSync(join(dir, 'm37', 'replay', 'runs.tsv'), 'longer\tcontent\there\n');
  assert.deepEqual(checkManifest(dir, readManifest(dir)!), [{ path: 'm37/replay/runs.tsv', problem: '大小变了（4 → 20）' }]);
  assert.equal(readManifest(join(dir, 'nowhere')), null);
});
