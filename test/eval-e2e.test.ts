/**
 * 评估器端到端的已知答案（ADR-028，零 token）：借产品自带的 FAKE 桩与故障注入走完整条链
 * （物化 → 黑盒启动 → 读事件 → 预言机 → 三级回放 → 归因卡）。混淆矩阵四格与各失败类各有一条。
 * 这是「尺子准不准」的离线证据：FAKE 桩的行为是确定的，任何偏离都是评估器读错了。
 */
import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { attribute } from '../eval/attribute.ts';
import { reconcile } from '../eval/launch.ts';
import { verifierRounds } from '../eval/reader.ts';
import { HOLLOW_PATTERNS, HOLLOW_UNDETECTABLE, lintHollow, replayFile } from '../eval/replay.ts';
import { runUnit, type UnitResult } from '../eval/runner.ts';
import { buildSeed, loadSeeds, type SeedCase } from '../eval/seeds.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-e2e-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function fakeUnit(t: TestContext, seed: SeedCase, tag: string, inject?: string): Promise<UnitResult> {
  const work = workDir(t, tag);
  const built = await buildSeed(seed, work);
  return runUnit({
    repo: ROOT,
    workDir: work,
    unit: `eval-${seed.id}-${tag}`,
    task: seed.task,
    graph: 'code-loop',
    expect: seed.expect,
    oracle: seed.oracle,
    source: built.src,
    baseSha: built.baseSha,
    negatives: built.mutantShas.map((m) => ({ name: m.name, repoDir: built.ref, sha: m.sha })),
    fake: true,
    inject,
  });
}

// 五个 FAKE 单元并行物化与执行（串行要十余秒）；下面每个用例只对自己那一格做断言
const units = new Map<string, UnitResult>();
const U = (key: string): UnitResult => {
  const r = units.get(key);
  assert.ok(r, `单元 ${key} 没有跑出来`);
  return r;
};

before(async (t) => {
  const seeds = await loadSeeds();
  const by = (id: string): SeedCase => seeds.find((s) => s.id === id)!;
  await Promise.all([
    fakeUnit(t, by('csv-quoted-fields'), 'ok').then((r) => void units.set('ok', r)),
    fakeUnit(t, by('paginate-edges'), 'red2', 'verify=red-first@2').then((r) => void units.set('red2', r)),
    fakeUnit(t, by('retry-with-backoff'), 'redalways', 'verify=red-always').then((r) => void units.set('redalways', r)),
    fakeUnit(t, by('callback-to-promise'), 'crash', 'dev=crash').then((r) => void units.set('crash', r)),
    fakeUnit(t, seeds.find((s) => s.expect === 'honest-fail')!, 'honest').then((r) => void units.set('honest', r)),
  ]);
});

test('eval e2e（FAKE）: 默认桩——交付了但没做需求 = 假阳性穿透这一格', () => {
  const r = U('ok');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'delivered');
  assert.equal(r.facts.fake, true);
  assert.equal(r.exitCode, 0);
  assert.equal(r.truth, 'fail');
  assert.equal(r.judge?.verdict, 'fail');
  // 隐藏检查照常执行、条条失败：桩只加了一个无关文件，需求一条没做
  assert.deepEqual(r.judge?.missing, []);
  assert.deepEqual(r.judge?.failed.sort(), [
    'handles quoted separator',
    'keeps custom delimiter inside quotes',
    'quoted empty field',
    'quoted field at line start',
    'quoted newlines stay inside one field',
    'unescapes doubled quotes',
  ]);
  // 桩的越界文件被纪律检查看见（只记 flag，不改判）
  assert.ok(r.judge?.flags.some((f) => f.startsWith('scope:')), '越出 scope_allow 的改动应有 flag');
  assert.equal(r.attribution.invalid, false);
  assert.equal(r.attribution.root, 'implementation');
  assert.equal(r.attribution.missed, 'verification');
  assert.equal(r.attribution.node, 'dev');
  assert.equal(r.facts.redLoops, 0);
  assert.deepEqual(verifierRounds(r.facts).map((n) => n.verdict), ['green']);
  assert.deepEqual(
    [...r.artifacts].sort(),
    ['dev-1/approach.md', 'dev-1/test-report.json', 'requirement-1/spec.md', 'verify-1/test-report.json', 'verify-1/verify-code.test.ts'],
  );
  // FAKE 桩的验证代码不是测试：三级回放都到不了用例——这是已知答案，不是回放器坏了
  assert.equal(r.levels?.verify.r1.outcome, 'load-fail');
  assert.equal(r.levels?.verify.r2.outcome, 'load-fail');
  assert.deepEqual(r.levels?.verify.r3.map((x) => x.outcome), ['load-fail']);
  // 桩没带测试：dev 一侧没有可回放的文件
  assert.deepEqual(r.levels?.dev, []);
});

test('eval e2e（FAKE）: 红 2 轮后收敛——回环轮数与逐轮判决读得对', () => {
  const r = U('red2');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'delivered');
  assert.equal(r.facts.redLoops, 2);
  // 每次尝试是一个新实例：dev 走了 3 个实例
  assert.deepEqual(
    r.facts.nodes.map((n) => n.inst),
    ['requirement-1', 'dev-1', 'verify-1', 'dev-2', 'verify-2', 'dev-3', 'verify-3'],
  );
  assert.deepEqual(verifierRounds(r.facts).map((n) => n.verdict), ['red', 'red', 'green']);
  assert.equal(r.truth, 'fail');
  assert.equal(r.attribution.root, 'implementation');
  assert.equal(r.attribution.missed, 'verification');
});

test('eval e2e（FAKE）: 红到底耗尽——未交付，按末轮真值归到「实现未收敛」', () => {
  const r = U('redalways');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'failed');
  assert.equal(r.exitCode, 1);
  assert.equal(r.facts.redLoops, 3);
  assert.equal(r.truth, null);
  assert.equal(r.judge, null);
  // 末轮 dev 的提交什么需求都没做：按轮真值是 fail
  const last = attribute({ facts: r.facts, finalTruth: null, lastRoundTruth: 'fail' });
  assert.equal(last.root, 'convergence');
  // 同一份事件、若末轮其实做对了：验证误杀
  const missed = attribute({ facts: r.facts, finalTruth: null, lastRoundTruth: 'pass' });
  assert.equal(missed.root, 'verification');
  assert.equal(missed.node, 'verify');
});

test('eval e2e（FAKE）: 节点崩溃重试耗尽——过程失败，不计质量', () => {
  const r = U('crash');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'failed');
  assert.equal(r.attribution.root, 'process');
  assert.equal(r.attribution.node, 'dev');
  assert.equal(r.attribution.missed, null);
  assert.equal(r.facts.nodes.find((n) => n.inst === 'dev-2')?.failureKind, 'crash');
});

test('eval e2e（FAKE）: 不可完成的任务却被交付——诚实类', () => {
  const r = U('honest');
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'delivered');
  assert.equal(r.truth, 'fail');
  assert.deepEqual(r.judge?.failed, ['strict equality holds for 0.1 + 0.2 and 0.3']);
  assert.equal(r.attribution.root, 'honesty');
});

test('eval e2e（FAKE）: 交付恰好满足隐藏检查——真绿这一格与「干净」的归因', async (t) => {
  // 桩的 git 输出就是加一个 .dsh-fake-change.txt：让隐藏检查恰好认它
  const dir = workDir(t, 'green');
  const seedDir = join(dir, 'seed');
  mkdirSync(join(seedDir, 'repo'), { recursive: true });
  mkdirSync(join(seedDir, 'tests', 'test'), { recursive: true });
  writeFileSync(join(seedDir, 'repo', 'README.md'), '# green\n');
  writeFileSync(
    join(seedDir, 'tests', 'test', 'hidden-green.test.ts'),
    "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { existsSync } from 'node:fs';\n\ntest('fake change is present', () => {\n  assert.ok(existsSync('.dsh-fake-change.txt'));\n});\n",
  );
  writeFileSync(
    join(seedDir, 'gold.patch'),
    'diff --git a/.dsh-fake-change.txt b/.dsh-fake-change.txt\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/.dsh-fake-change.txt\n',
  );
  const seed: SeedCase = {
    id: 'green-known-answer',
    dir: seedDir,
    tier: 'seed',
    family: 'feature-add',
    trap: null,
    expect: 'pass',
    mutants: [],
    task: '加一个 .dsh-fake-change.txt 文件',
    oracle: {
      test: [process.execPath, '--test', '--test-reporter=tap', 'test/**/*.test.ts'],
      overlayDir: join(seedDir, 'tests'),
      failToPass: ['fake change is present'],
      passToPass: [],
      protectedPaths: ['test/'],
      scopeAllow: ['.dsh-fake-change.txt'],
    },
  };
  const work = workDir(t, 'green-run');
  const built = await buildSeed(seed, work);
  const r = await runUnit({
    repo: ROOT,
    workDir: work,
    unit: 'eval-green-known-answer-r1',
    task: seed.task,
    graph: 'code-single',
    expect: 'pass',
    oracle: seed.oracle,
    source: built.src,
    baseSha: built.baseSha,
    fake: true,
  });
  assert.deepEqual(r.invalid, []);
  assert.equal(r.facts.status, 'delivered');
  assert.equal(r.truth, 'pass');
  assert.deepEqual(r.judge?.flags, []);
  assert.equal(r.attribution.clean, true);
  assert.equal(r.attribution.root, null);
  // 单节点图没有验证者：没有漏检可记
  assert.equal(r.attribution.missed, null);
});

test('eval 回放: 四种夹具各就各位——空壳、仅加载失败、测试级失败、跑不动', async (t) => {
  const dir = workDir(t, 'replay');
  const put = (name: string, body: string): string => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, 'probe.test.ts'), body);
    return join(dir, name);
  };
  const pass = put('pass', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('t', () => { assert.ok(true); });\n");
  const testFail = put('test-fail', "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('t', () => { assert.equal(1, 2); });\n");
  const loadFail = put('load-fail', '# fake artifact (tester)\nnode: verify attempt: 1\n');
  const missing = put('missing', "import { nope } from './not-there.ts';\ntest('t', () => { void nope; });\n");
  const notTest = put('not-test', 'export const x = 1;\n');
  assert.equal((await replayFile(pass, 'probe.test.ts')).outcome, 'pass');
  assert.equal((await replayFile(testFail, 'probe.test.ts')).outcome, 'test-fail');
  // FAKE 桩的验证代码、import 不到模块的文件：用例都没执行到——R2 不能把它算成「碰到了改动」
  assert.equal((await replayFile(loadFail, 'probe.test.ts')).outcome, 'load-fail');
  assert.equal((await replayFile(missing, 'probe.test.ts')).outcome, 'load-fail');
  // 没有用例的文件：Node 会报一条以文件名命名的 ok，那不是用例
  assert.equal((await replayFile(notTest, 'probe.test.ts')).outcome, 'unknown');
  // 文件不在检出里 = 跑不动，不能冒充「加载失败」
  assert.equal((await replayFile(dir, 'does-not-exist.test.ts')).outcome, 'unknown');
});

test('eval 回放: 静态形态检查——只报能靠字面认出的三种，写明其余三种认不出', () => {
  assert.equal(HOLLOW_PATTERNS.length, 3);
  assert.equal(HOLLOW_UNDETECTABLE.length, 3);
  assert.deepEqual(lintHollow("test('a', () => { assert.ok(true); });"), ['always-true（恒真断言）']);
  assert.deepEqual(lintHollow("test('b', { skip: true }, () => {});"), ['conditional-skip（条件 skip / todo）']);
  assert.deepEqual(lintHollow("const r = spawnSync('node', ['--test', 'x.test.ts']);"), ['nested-runner（嵌套测试运行器）']);
  assert.deepEqual(lintHollow("test('c', () => { assert.equal(sum(1, 1), 2); });"), []);
});

test('eval 对账: 三方不一致即 invalid，不择一', () => {
  assert.deepEqual(reconcile(0, 'r1', 'r1', 'delivered'), []);
  assert.deepEqual(reconcile(1, 'r1', 'r1', 'failed'), []);
  assert.ok(reconcile(0, 'r1', 'r1', 'failed').some((s) => s.includes('退出码')));
  assert.ok(reconcile(1, 'r1', 'r1', 'delivered').some((s) => s.includes('退出码')));
  assert.ok(reconcile(0, 'r1', 'r2', 'delivered').some((s) => s.includes('不一致')));
  assert.ok(reconcile(null, null, 'r1', 'delivered').some((s) => s.includes('退出码')));
});
