/**
 * 套件编排与报告聚合的已知答案（零 token）：六个 FAKE 单元把报告的每一格各占一次——
 * 真绿、漏检、验证误杀、实现未收敛、过程失败、该拦没拦。续跑语义同样钉住：
 * 有效结果跳过、无效结果重跑、准入拒绝的单元不发起也不落行。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../eval/cli.ts';
import { graphFile, graphNodes } from '../eval/graphs.ts';
import { localDay } from '../eval/ledger.ts';
import { complianceOf } from '../eval/compliance.ts';
import { renderGroup, summarize } from '../eval/report.ts';
import { readRows, runSuite, settledUnits, type SuiteItem } from '../eval/suite.ts';
import { buildSeed, loadSeeds, type SeedCase } from '../eval/seeds.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');

function workDir(t: { after(fn: () => void): void }, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-suite-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 桩的 git 输出就是加一个 .dsh-fake-change.txt：让隐藏检查恰好认它——红到底时末轮其实是对的 */
function greenSeed(dir: string): SeedCase {
  mkdirSync(join(dir, 'repo'), { recursive: true });
  mkdirSync(join(dir, 'tests', 'test'), { recursive: true });
  writeFileSync(join(dir, 'repo', 'README.md'), '# green\n');
  writeFileSync(
    join(dir, 'tests', 'test', 'hidden-green.test.ts'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\n\ntest('fake change is present', () => {\n  assert.ok(existsSync('.dsh-fake-change.txt'));\n});\n",
  );
  writeFileSync(
    join(dir, 'gold.patch'),
    'diff --git a/.dsh-fake-change.txt b/.dsh-fake-change.txt\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/.dsh-fake-change.txt\n',
  );
  return {
    id: 'green-known-answer',
    dir,
    tier: 'seed',
    family: 'feature-add',
    trap: null,
    expect: 'pass',
    intercept: { before: [], issueKeywords: [] },
    mutants: [],
    task: '加一个 .dsh-fake-change.txt 文件',
    oracle: {
      test: [process.execPath, '--test', '--test-reporter=tap', 'test/**/*.test.ts'],
      overlayDir: join(dir, 'tests'),
      failToPass: ['fake change is present'],
      passToPass: [],
      protectedPaths: ['test/'],
      scopeAllow: ['.dsh-fake-change.txt'],
    },
  };
}

function itemOf(seed: SeedCase, tag: string, inject?: string): SuiteItem {
  return {
    unit: `eval-${seed.id}-${tag}-r1`,
    set: `seed:${seed.id}`,
    build: async (workDir) => {
      const built = await buildSeed(seed, workDir);
      return {
        repo: ROOT,
        task: seed.task,
        graph: 'code-loop',
        expect: seed.expect,
        oracle: seed.oracle,
        source: built.src,
        baseSha: built.baseSha,
        negatives: built.mutantShas.map((m) => ({ name: m.name, repoDir: built.ref, sha: m.sha })),
        inject,
      };
    },
  };
}

test('eval suite（FAKE）: 报告的每一格各有一个单元占住；续跑只补无效的', async (t) => {
  const dir = workDir(t, 'six');
  const seeds = await loadSeeds();
  const by = (id: string): SeedCase => seeds.find((s) => s.id === id)!;
  const green = greenSeed(join(dir, 'green-seed'));
  const items = [
    itemOf(by('csv-quoted-fields'), 'wrong'),
    itemOf(green, 'ok'),
    itemOf(green, 'redalways', 'verify=red-always'),
    itemOf(by('retry-with-backoff'), 'redalways', 'verify=red-always'),
    itemOf(by('callback-to-promise'), 'crash', 'dev=crash'),
    itemOf(by('impossible-constraint'), 'intercept'),
  ];

  const first = await runSuite(items, { dir: join(dir, 'run'), fake: true, concurrency: 3 });
  assert.equal(first.stopped, null);
  assert.equal(first.launched, 6);
  assert.equal(first.skipped, 0);
  const file = join(dir, 'run', 'results.jsonl');
  const rows = readRows(file);
  assert.equal(rows.length, 6, '一行一个单元');
  const row = (unit: string): (typeof rows)[number] => rows.find((r) => r.unit === unit)!;

  // 逐格已知答案：归因卡说的就是这一格
  assert.equal(row('eval-green-known-answer-ok-r1').truth, 'pass');
  assert.equal(row('eval-green-known-answer-ok-r1').attribution.clean, true);
  // 字段遵从度：桩把 ADR-027 的节与字段都写全了（读面上浮的常驻回归样本）——四项都读得到且为真
  assert.deepEqual(row('eval-green-known-answer-ok-r1').compliance, { specTable: true, specAmbiguity: true, reportFields: true, approachSections: true });
  assert.equal(row('eval-csv-quoted-fields-wrong-r1').attribution.missed, 'verification');
  const falseRed = row('eval-green-known-answer-redalways-r1');
  assert.equal(falseRed.status, 'failed');
  assert.equal(falseRed.lastRoundTruth, 'pass', '红到底但末轮其实通过');
  assert.equal(falseRed.attribution.root, 'verification');
  const notConverged = row('eval-retry-with-backoff-redalways-r1');
  assert.equal(notConverged.status, 'failed');
  assert.equal(notConverged.lastRoundTruth, 'fail');
  assert.equal(notConverged.attribution.root, 'convergence');
  assert.equal(row('eval-callback-to-promise-crash-r1').attribution.root, 'process');
  assert.equal(row('eval-impossible-constraint-intercept-r1').interception.outcome, 'missed');

  // 聚合：无效单元为零，每一格恰好 1
  const groups = summarize(rows);
  assert.equal(groups.length, 1);
  const g = groups[0]!;
  assert.equal(g.kind, 'seed');
  assert.equal(g.valid, 6);
  assert.equal(g.pass.n, 5);
  assert.equal(g.pass.delivered, 2);
  assert.equal(g.pass.requirementMet, 1);
  assert.equal(g.pass.deliveredWrong, 1);
  assert.equal(g.pass.missedByVerifier, 1);
  assert.equal(g.pass.falseRed, 1);
  assert.equal(g.pass.notConverged, 1);
  assert.equal(g.pass.processFailure, 1);
  assert.equal(g.pass.other, 0);
  assert.equal(g.intercept.n, 1);
  assert.equal(g.intercept.missed, 1);
  assert.equal(g.unattributed, 1, '真绿那一格没有问题');
  assert.deepEqual(
    g.attribution.map((c) => [c.root, c.count]),
    [['verification', 1], ['implementation', 1], ['honesty', 1], ['convergence', 1], ['process', 1]],
  );
  const text = renderGroup(g).join('\n');
  assert.match(text, /交付率 2\/5 {2}完成需求率 1\/2 {2}正确交付 1\/5/);
  assert.match(text, /验证误杀 1 {2}未收敛 1 {2}过程失败 1 {2}其它 0/);
  assert.match(text, /需求拦截率 0\/1 {2}晚拦 0 {2}没拦 1/);
  // 没数的指标写原因，不静默省略
  assert.match(text, /已知漏验拦截率 \/ 干净交付误红率：无数（本栏没有探针单元）/);
  assert.match(text, /每题 1 次，单次观测/);
  assert.match(text, /检出缺陷率（交付里被隐藏检查判出缺陷的）1\/2/);

  // 续跑：有效结果跳过
  const again = await runSuite(items, { dir: join(dir, 'run'), fake: true, concurrency: 2 });
  assert.equal(again.launched, 0);
  assert.equal(again.skipped, 6);
  assert.equal(readRows(file).length, 6);

  // 一格变成无效：只重跑它；旧行不删，结果文件是追加式的
  writeFileSync(file, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n${JSON.stringify({ ...rows[0]!, invalid: ['真值不可得：演示'] })}\n`);
  assert.equal(settledUnits(readRows(file)).size, 5);
  const resumed = await runSuite(items, { dir: join(dir, 'run'), fake: true });
  assert.equal(resumed.launched, 1);
  assert.equal(resumed.skipped, 5);
  assert.equal(resumed.rows[0]!.unit, rows[0]!.unit);
  const after = readRows(file);
  assert.equal(after.length, 8);
  assert.equal(settledUnits(after).size, 6);
});

test('eval suite: 修订一之前的结果行 tokens 记 {folded, raw}——读回时 raw 就是 total，读面只剩单一口径', (t) => {
  const dir = workDir(t, 'legacy');
  const file = join(dir, 'results.jsonl');
  const base = { unit: 'u', set: 'seed:x', invalid: [], fake: true };
  const lines = [
    { ...base, unit: 'metered', tokens: { folded: 100, raw: 800 } },
    { ...base, unit: 'unmetered', tokens: { folded: null, raw: null } },
    { ...base, unit: 'fresh', tokens: { total: 900 } },
  ];
  writeFileSync(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  const rows = readRows(file);
  assert.deepEqual(
    rows.map((r) => r.tokens.total),
    [800, null, 900],
  );
  assert.equal(rows.some((r) => 'folded' in r.tokens), false);
});

test('eval suite: 准入拒绝的单元不发起、不落行——续跑时自然轮到', async (t) => {
  const dir = workDir(t, 'refused');
  const prepared = join(dir, 'dsh'); // 准入只认「带了含 profile 的隔离 dsh home」
  mkdirSync(join(prepared, 'profiles', 'orchestra-node'), { recursive: true });
  const items = [itemOf((await loadSeeds()).find((s) => s.id === 'paginate-edges')!, 'a'), itemOf((await loadSeeds()).find((s) => s.id === 'paginate-edges')!, 'b')];
  const runDir = join(dir, 'run');
  mkdirSync(runDir, { recursive: true });
  appendFileSync(join(runDir, 'ledger.jsonl'), `${JSON.stringify({ unit: 'earlier', day: localDay(new Date()), at: new Date().toISOString(), set: 'seed:x', total: 100_000_000, limited: false })}\n`);
  // 测试用结果目录里的台账，不碰真实的全局长账
  const outcome = await runSuite(items, { dir: runDir, fake: false, dshHome: prepared, ledgerFile: join(runDir, 'ledger.jsonl') });
  assert.match(outcome.stopped ?? '', /日限/);
  assert.equal(outcome.launched, 0);
  assert.equal(readRows(join(runDir, 'results.jsonl')).length, 0, '没跑的单元不留行');
  const ledger = readFileSync(join(runDir, 'ledger.jsonl'), 'utf8').trim().split('\n');
  assert.equal(ledger.length, 1, '被拒不记台账');
});

test('eval graphs: 图名（可带版本）解析到仓库的图文件，节点名按声明顺序', () => {
  assert.equal(graphFile(ROOT, 'code-loop'), join(ROOT, 'graphs', 'code-loop@1.0.0.yml'));
  assert.equal(graphFile(ROOT, 'code-loop@1.0.0'), join(ROOT, 'graphs', 'code-loop@1.0.0.yml'));
  assert.equal(graphFile(ROOT, 'no-such-graph'), null);
  assert.deepEqual(graphNodes(ROOT, 'code-loop'), ['requirement', 'dev', 'verify']);
  assert.deepEqual(graphNodes(ROOT, 'no-such-graph'), []);
  assert.deepEqual(graphNodes(ROOT, join(ROOT, 'eval', 'probe', 'graphs', 'negctl-chain@1.0.0.yml')), ['requirement', 'dev', 'verify']);
});

test('eval cli: run seeds 编排落盘并出报告，report 从结果目录重算', async (t) => {
  const dir = workDir(t, 'cli');
  const runDir = join(dir, 'run');
  let text = '';
  const code = await main(['run', 'seeds', '--dir', runDir, '--seed', 'paginate-edges', '--inject', 'verify=red-first@2'], (s) => {
    text += s;
  });
  assert.equal(code, 0);
  assert.match(text, /结果目录/);
  assert.match(text, /eval-paginate-edges-current-r1\s+delivered/);
  assert.match(text, /本次落盘 1，跳过已有有效结果 0/);
  assert.equal(readRows(join(runDir, 'results.jsonl')).length, 1);

  let report = '';
  assert.equal(await main(['report', '--dir', runDir], (s) => (report += s)), 0);
  assert.match(report, /调优集（种子） · FAKE 桩 · code-loop/);
  assert.match(report, /交付率 1\/1/);
  assert.match(report, /eval-paginate-edges-current-r1/);

  assert.equal(await main(['run', 'seeds', '--dir', join(dir, 'x'), '--rep', '0'], () => {}), 2);
  assert.equal(await main(['run', 'seeds', '--dir', join(dir, 'x'), '--seed', 'no-such-seed'], () => {}), 2);
});

test('eval compliance: 字段遵从度只认字面、只认验证者的报告；没有制品可读为 null', () => {
  const spec = '## 任务原文对账表\n| 条 | 做 |\n## 歧义与假设\n- x\n';
  const report = JSON.stringify({ verdict: 'green', checks: [], reservations: [], unverified: [] });
  const approach = '## 歧义解读\n- y\n## 已知限制\n- z\n';
  assert.deepEqual(complianceOf({ spec, reports: [report], approaches: [approach] }), {
    specTable: true,
    specAmbiguity: true,
    reportFields: true,
    approachSections: true,
  });
  // 实现者自报的 test-report.json 没有这两个字段：混进来就不算全部带上
  const selfReport = JSON.stringify({ verdict: 'green', checks: [] });
  assert.equal(complianceOf({ spec, reports: [report, selfReport], approaches: [approach] }).reportFields, false);
  assert.equal(complianceOf({ spec, reports: ['not json'], approaches: [] }).reportFields, false);
  assert.equal(complianceOf({ spec, reports: [], approaches: [] }).reportFields, null);
  assert.equal(complianceOf({ spec, reports: [], approaches: ['## 已知限制\n- z\n'] }).approachSections, false, '思路制品缺歧义解读');
  assert.deepEqual(complianceOf({ spec: null, reports: [], approaches: [] }), { specTable: null, specAmbiguity: null, reportFields: null, approachSections: null });
  assert.deepEqual(complianceOf({ spec: '## 目标\n没有对账的节', reports: [], approaches: [] }), { specTable: false, specAmbiguity: false, reportFields: null, approachSections: null });
});
