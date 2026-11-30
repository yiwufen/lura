/**
 * 锚点通道 A / B 的已知答案（ADR-028，零 token）：用一个合成的「真实使用」走完
 * 建档 → 归并 → 处置推断 → 待办 → 裁决 → 重建保留。合成的使用史由产品 FAKE 桩真跑出来，
 * 合并由真实 git 完成，所以推断规则对的是真 git 历史而不是 mock。
 */
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  anchorId,
  buildAnchors,
  latestVerdicts,
  loadAnchors,
  normalizeOrigin,
  parseDefect,
  pendingOf,
  recordVerdict,
  scanDeliveries,
  tierOf,
  type Anchor,
  type Delivery,
  type EnvProbe,
} from '../eval/anchors.ts';
import { main } from '../eval/cli.ts';
import { fixtureEnv, git } from '../eval/git.ts';
import { launchProduct } from '../eval/launch.ts';
import { mirrorDir } from '../eval/refs.ts';
import { stubDshOnPath } from './helpers.ts';
import { readRows } from '../eval/suite.ts';
import { leakSentinel, materializeAnchorSource, shortAnchorId, startingDelivery } from '../eval/anchorReplay.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');
const ORIGIN = 'https://github.com/acme/widgets.git';
const T1 = '给仓库加一个 hello 函数';
const T2 = '给仓库加一个 world 函数';
const T3 = '给仓库加一个 hi 函数';

interface Scenario {
  home: string;
  store: string;
  srcA: string;
  srcB: string;
  runs: Record<string, string>;
}

let S: Scenario;

async function fakeRun(home: string, project: string, task: string, source?: string, inject?: string): Promise<string> {
  const r = await launchProduct({
    repo: ROOT,
    home,
    project,
    task,
    graph: 'code-loop',
    source,
    fake: true,
    inject,
    cwd: home,
    timeoutMs: 120_000,
  });
  assert.ok(r.runId, `run 没有发起成功：${r.stderrTail}${r.stdoutTail}`);
  return r.runId;
}

/** 把一次交付的 mainline 合进源仓主线；fix = 合并前在交付之上追加的提交 */
async function mergeInto(home: string, project: string, run: string, src: string, fixFile?: string): Promise<void> {
  const env = fixtureEnv();
  await git(['fetch', '--quiet', mirrorDir(home, project), `refs/heads/run/${run}/mainline`], { cwd: src, env });
  if (fixFile) {
    await git(['checkout', '--quiet', '-b', `fix-${run}`, 'FETCH_HEAD'], { cwd: src, env });
    writeFileSync(join(src, fixFile), 'hand fix\n');
    await git(['add', '-A'], { cwd: src, env });
    await git(['commit', '--quiet', '-m', `fix after ${run}`], { cwd: src, env });
    await git(['checkout', '--quiet', 'main'], { cwd: src, env });
    await git(['merge', '--no-ff', '--quiet', '-m', `Merge run ${run}`, `fix-${run}`], { cwd: src, env });
  } else {
    await git(['merge', '--no-ff', '--quiet', '-m', `Merge run ${run}`, 'FETCH_HEAD'], { cwd: src, env });
  }
}

// 顶层 before 钩子拿到的是套件上下文，没有逐用例的 after：基目录在文件级 after 里回收
let base: string;
after(() => rmSync(base, { recursive: true, force: true }));
before(async () => {
  base = mkdtempSync(join(tmpdir(), 'm38-anchors-'));
  const home = join(base, 'home');
  const store = join(base, 'store');
  const srcA = join(base, 'src-a');
  const srcB = join(base, 'src-b');
  const env = fixtureEnv();
  // 源仓 A：node 项目，带锁文件与测试脚本（静态信号 → 很可能可复现）
  mkdirSync(srcA, { recursive: true });
  for (const [rel, body] of [
    ['package.json', JSON.stringify({ name: 'widgets', type: 'module', private: true, scripts: { test: 'node --test' } }, null, 2)],
    ['package-lock.json', '{ "lockfileVersion": 3 }\n'],
    ['README.md', '# widgets\n'],
  ] as const) {
    writeFileSync(join(srcA, rel), body);
  }
  await git(['init', '--quiet', '--initial-branch=main'], { cwd: srcA, env });
  await git(['add', '-A'], { cwd: srcA, env });
  await git(['commit', '--quiet', '-m', 'base'], { cwd: srcA, env });
  await git(['remote', 'add', 'origin', ORIGIN], { cwd: srcA, env });
  // 源仓 B：同一仓库的另一个 clone——身份必须靠 origin 归并，本地路径不是身份
  await git(['clone', '--quiet', srcA, srcB], { cwd: base, env });
  await git(['remote', 'set-url', 'origin', ORIGIN], { cwd: srcB, env });

  const runs: Record<string, string> = {};
  runs.r1 = await fakeRun(home, 'p1', T1, srcA);
  await mergeInto(home, 'p1', runs.r1, srcA);
  runs.r2 = await fakeRun(home, 'p1', T1);
  runs.r3 = await fakeRun(home, 'p1', T2);
  await mergeInto(home, 'p1', runs.r3, srcA, 'extra.txt');
  runs.r4 = await fakeRun(home, 'p1', T3, undefined, 'dev=crash');
  runs.r5 = await fakeRun(home, 'p2', T1, srcB);
  S = { home, store, srcA, srcB, runs };
});

const anchorOf = (task: string): Anchor => {
  const id = anchorId('github.com/acme/widgets', '', task);
  const a = loadAnchors(S.store).find((x) => x.id === id);
  assert.ok(a, `锚点 ${id} 不存在`);
  return a;
};

test('eval anchors: 仓库身份归一化——同仓多个 clone 靠 origin 归并，本地路径不是身份', () => {
  assert.equal(normalizeOrigin('https://github.com/acme/widgets.git'), 'github.com/acme/widgets');
  assert.equal(normalizeOrigin('git@github.com:acme/widgets.git'), 'github.com/acme/widgets');
  assert.equal(normalizeOrigin('git@github.com:acme/widgets'), 'github.com/acme/widgets');
  assert.equal(anchorId('github.com/acme/widgets', '', T1).startsWith('github.com--acme--widgets--'), true);
});

test('eval anchors: 通道 A 建档——三个任务四个锚点外的事都不多：同任务跨 clone 归并', async () => {
  const deliveries = await scanDeliveries({ home: S.home, includeFake: true });
  assert.equal(deliveries.length, 5);
  const anchors = await buildAnchors({ store: S.store, deliveries });
  assert.equal(anchors.length, 3);
  const t1 = anchorOf(T1);
  // R1、R2 来自 clone A，R5 来自 clone B：同一个任务
  assert.deepEqual(
    t1.deliveries.map((d) => d.run),
    [S.runs.r1, S.runs.r2, S.runs.r5],
  );
  assert.deepEqual(
    t1.deliveries.map((d) => d.project),
    ['p1', 'p1', 'p2'],
  );
  assert.deepEqual(t1.repo.sources, [S.srcA, S.srcB]);
  assert.equal(t1.task, T1);
});

test('eval anchors: 处置推断——原样合并、重跑、手修后合并、未交付各就各位', async () => {
  const t1 = anchorOf(T1);
  const v1 = latestVerdicts(t1);
  assert.equal(v1.get(S.runs.r1)?.action, 'merged-as-is');
  assert.equal(v1.get(S.runs.r1)?.mergedBy, 'dsh-orchestra-eval');
  assert.equal(v1.get(S.runs.r1)?.requirementMet, 'yes');
  // R2 未落地，其后同一任务又发起过（在另一个 clone 上）→ 重跑；R5 之后没有同任务 run → 丢弃
  assert.equal(v1.get(S.runs.r2)?.action, 'rerun');
  assert.equal(v1.get(S.runs.r5)?.action, 'discarded');
  assert.equal(v1.get(S.runs.r5)?.requirementMet, 'unknown');

  const t2 = anchorOf(T2);
  const v3 = latestVerdicts(t2).get(S.runs.r3);
  assert.equal(v3?.action, 'merged-after-fix');
  assert.deepEqual(v3?.handFix, ['extra.txt']);
  assert.equal(v3?.requirementMet, 'unknown');

  const t4 = anchorOf(T3);
  assert.equal(latestVerdicts(t4).get(S.runs.r4)?.action, 'not-delivered');
  // 推断只出提案
  assert.equal(v3?.origin, 'inferred');
  assert.equal(v3?.by, null);
});

test('eval anchors: 交付记录带运行时写的溯源——每个节点的 preset@版本', () => {
  const t1 = anchorOf(T1);
  const presets = t1.deliveries[0]!.presets;
  assert.deepEqual(Object.keys(presets).sort(), ['dev', 'requirement', 'verify']);
  for (const v of Object.values(presets)) assert.match(v, /^[\w-]+@\d+\.\d+\.\d+$/);
  assert.equal(t1.deliveries[0]!.source, 'real');
  // FAKE 桩是黑盒节点：没有用量可记
  assert.equal(t1.deliveries[0]!.tokens, null);
});

test('eval anchors: 环境静态信号定档——node + 锁文件 + 测试脚本 = 很可能可复现 = L1', () => {
  const t1 = anchorOf(T1);
  assert.equal(t1.env?.kind, 'static');
  assert.equal(t1.env?.ecosystem, 'node');
  assert.equal(t1.env?.lockfile, true);
  assert.equal(t1.env?.testScript, 'node --test');
  assert.equal(t1.env?.workspaces, false);
  assert.equal(t1.env?.reproducible, 'likely');
  assert.equal(t1.tier, 'L1');
});

test('eval anchors: 待办两张 + 预填待确认；已确认的不再出现', async () => {
  const t1 = anchorOf(T1);
  const t2 = anchorOf(T2);
  assert.deepEqual(
    pendingOf(t1).map((p) => [p.run, p.why]),
    [
      [S.runs.r2, '未落地且未裁决'],
      [S.runs.r5, '未落地且未裁决'],
    ],
  );
  assert.deepEqual(
    pendingOf(t2).map((p) => p.why),
    ['合并后有返工'],
  );
  // 过程失败不是裁决待办
  assert.deepEqual(pendingOf(anchorOf(T3)), []);

  recordVerdict({ store: S.store, anchorId: t1.id, run: S.runs.r5, met: 'no', defects: [parseDefect('requirement-gap:只做了管理端，用户端没做')], action: 'discarded', by: 'tester' });
  const after = anchorOf(T1);
  const v5 = latestVerdicts(after).get(S.runs.r5);
  assert.equal(v5?.origin, 'confirmed');
  assert.equal(v5?.by, 'tester');
  assert.equal(v5?.requirementMet, 'no');
  assert.deepEqual(v5?.defects, [{ category: 'requirement-gap', note: '只做了管理端，用户端没做' }]);
  assert.deepEqual(
    pendingOf(after).map((p) => p.run),
    [S.runs.r2],
  );
  // 重建只覆盖派生文件：已确认的裁决原样保留
  await buildAnchors({ store: S.store, deliveries: await scanDeliveries({ home: S.home, includeFake: true }) });
  assert.equal(latestVerdicts(anchorOf(T1)).get(S.runs.r5)?.origin, 'confirmed');
});

test('eval anchors: 预填只是带出处的提案，--adopt 才确认；闭集外的值被拒', async () => {
  await buildAnchors({
    store: S.store,
    deliveries: await scanDeliveries({ home: S.home, includeFake: true }),
    prefill: [{ run: S.runs.r3, requirementMet: 'partial', defects: [{ category: 'scope', note: '用户端范围缩窄' }, { category: 'build-break', note: 'web 构建被未使用 import 阻断' }], action: 'merged-after-fix', note: '实录里的已知缺陷', source: 'implementation §8.90' }],
  });
  const t2 = anchorOf(T2);
  assert.ok(pendingOf(t2).some((p) => p.run === S.runs.r3 && p.why === '预填待确认'));
  const adopted = recordVerdict({ store: S.store, anchorId: t2.id, run: S.runs.r3, adopt: true, by: 'owner' });
  assert.equal(adopted.requirementMet, 'partial');
  assert.equal(adopted.action, 'merged-after-fix');
  assert.deepEqual(adopted.handFix, ['extra.txt']);
  assert.equal(adopted.source, 'adopted: implementation §8.90');
  assert.deepEqual(pendingOf(anchorOf(T2)), []);

  assert.throws(() => parseDefect('made-up:随便'), /缺陷类别 不在闭集/);
  assert.throws(() => parseDefect('没有冒号'), /须写成/);
  assert.throws(() => recordVerdict({ store: S.store, anchorId: t2.id, run: S.runs.r3, met: 'sort-of' }), /完成需求 不在闭集/);
  assert.throws(() => recordVerdict({ store: S.store, anchorId: 'no-such-anchor', run: S.runs.r3 }), /锚点不存在/);
  assert.throws(() => recordVerdict({ store: S.store, anchorId: t2.id, run: 'rmnotintask' }), /不在锚点/);
});

test('eval anchors: 档位诚实——静态信号「不确定」（如带 workspace 的 monorepo）留在 L0，只有「很可能可复现」才给 L1', async () => {
  const likely: EnvProbe = { kind: 'static', ecosystem: 'node', lockfile: true, testScript: 'node --test', buildScript: null, typecheckScript: null, workspaces: false, reproducible: 'likely', signals: [] };
  const uncertain: EnvProbe = { ...likely, workspaces: true, reproducible: 'uncertain', signals: ['workspaces'] };
  assert.equal(tierOf(likely, false), 'L1');
  assert.equal(tierOf(uncertain, false), 'L0');
  assert.equal(tierOf(null, false), 'L0');
  assert.equal(tierOf(uncertain, true), 'L2');
});

test('eval anchors: 分多次建档是累加的——后一次扫描没覆盖到的既有交付不会被抹掉', async () => {
  const store = join(S.store, '-', 'incremental');
  const all = await scanDeliveries({ home: S.home, includeFake: true });
  await buildAnchors({ store, deliveries: all });
  // 第二次只带来一个新 home 里的一个 run：其余交付必须还在
  const one = all.filter((d) => d.run === S.runs.r1).map((d) => ({ ...d, project: 'p9', run: 'rmnewcomer0001' }));
  await buildAnchors({ store, deliveries: one });
  const t1 = loadAnchors(store).find((a) => a.task === T1)!;
  assert.deepEqual(
    t1.deliveries.map((d) => d.run),
    [S.runs.r1, S.runs.r2, 'rmnewcomer0001', S.runs.r5].sort(),
  );
  // 没被这次扫描碰到的锚点原样不动
  assert.equal(loadAnchors(store).length, 3);
  assert.equal(loadAnchors(store).find((a) => a.task === T2)!.deliveries.length, 1);
  // 保留下来的旧交付，其推断提案也在——否则它们会没有裁决记录
  const again = loadAnchors(store).find((a) => a.task === T1)!;
  for (const d of again.deliveries) assert.ok(again.verdicts.some((v) => v.run === d.run), `${d.run} 没有裁决记录`);
  assert.equal(latestVerdicts(again).get(S.runs.r1)?.action, 'merged-as-is');
});

test('eval anchors: 身份上溯——镜像 → 实验 clone → 本地仓 → 远端，链到顶不清空', async (t) => {
  const { repoIdentity } = await import('../eval/anchors.ts');
  const base = mkdtempSync(join(tmpdir(), 'm38-chain-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  // 链：远端身份 ← clone1 ← clone2 ← 裸镜像
  await git(['clone', '--quiet', S.srcB, join(base, 'clone1')], { cwd: base, env: fixtureEnv() });
  await git(['remote', 'set-url', 'origin', ORIGIN], { cwd: join(base, 'clone1'), env: fixtureEnv() });
  await git(['clone', '--quiet', join(base, 'clone1'), join(base, 'clone2')], { cwd: base, env: fixtureEnv() });
  await git(['clone', '--quiet', '--bare', join(base, 'clone2'), join(base, 'mirror.git')], { cwd: base, env: fixtureEnv() });
  assert.deepEqual(await repoIdentity(join(base, 'mirror.git')), { identity: 'github.com/acme/widgets', origin: ORIGIN, source: join(base, 'clone2') });
  // 链到顶还是本地路径（顶是一个没有 origin 的仓）：身份为 null，调用方可用 --origin 强制
  await git(['init', '--quiet', '--initial-branch=main', join(base, 'lonely')], { cwd: base, env: fixtureEnv() });
  await git(['remote', 'set-url', 'origin', join(base, 'lonely')], { cwd: join(base, 'clone1'), env: fixtureEnv() });
  assert.equal((await repoIdentity(join(base, 'mirror.git'))).identity, null);
  assert.equal((await repoIdentity(join(base, 'mirror.git'), 'https://github.com/acme/forced')).identity, 'github.com/acme/forced');
});

test('eval anchors（CLI）: anchors build / list --pending / verdict 经 main 可用', async () => {
  const store = join(S.store, '-', 'cli-store');
  const out: string[] = [];
  const sink = (s: string): void => void out.push(s);
  assert.equal(await main(['anchors', 'build', '--home', S.home, '--anchors', store, '--include-fake'], sink), 0);
  assert.match(out.join(''), /真跑 5 次 → 锚点 3 个/);
  out.length = 0;
  assert.equal(await main(['anchors', 'list', '--anchors', store, '--pending'], sink), 0);
  assert.match(out.join(''), /待办 3 条/);
  out.length = 0;
  assert.equal(await main(['verdict', '--anchors', store, '--run', S.runs.r5, '--met', 'no', '--defect', 'scope:越界改动', '--defect', 'regression:既有测试红', '--action', 'discarded', '--note', '复核结论'], sink), 0);
  assert.match(out.join(''), /confirmed\s+\S+\s+discarded\s+完成需求 no\s+缺陷 scope, regression/);
  out.length = 0;
  assert.equal(await main(['verdict', '--anchors', store, '--run', S.runs.r5, '--met', 'kinda'], sink), 2);
  assert.match(out.join(''), /完成需求 不在闭集/);
  out.length = 0;
  assert.equal(await main(['anchors', 'list', '--anchors', store], sink), 0);
  assert.match(out.join(''), new RegExp(`${S.runs.r5}\\s+delivered\\s+p2\\s+real\\s+discarded\\s+confirmed`));
});

test('eval anchors: 端到端回放——一次性源仓只到起点交付的 base、泄漏哨兵为空、新交付并回锚点库成为待裁决', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'm38-anchor-replay-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let text = '';
  // 验收集不整批跑：必须逐个点名
  assert.equal(await main(['run', 'anchor', '--anchors', S.store], (s) => (text += s)), 2);
  assert.match(text, /逐个点名/);
  const before = anchorOf(T1);
  const runDir = join(dir, 'run');
  assert.equal(await main(['run', 'anchor', '--anchors', S.store, '--anchor', before.id, '--dir', runDir], (s) => (text += s)), 0);
  const rows = readRows(join(runDir, 'results.jsonl'));
  assert.equal(rows.length, 1);
  const row = rows[0]!;
  assert.equal(row.set, `anchor:${before.id}`);
  assert.equal(row.status, 'delivered');
  assert.equal(row.truth, null, '锚点回放不打分：真值是用户对这次新交付的裁决');
  assert.equal(row.interception.outcome, 'n/a');
  assert.deepEqual(row.invalid, []);
  // 起点 = 真实使用里最早一次已交付的交付（后来的交付 base 里可能已含有前一次的解）
  const first = before.deliveries.find((d) => d.source === 'real' && d.status === 'delivered' && d.base !== null)!;
  assert.deepEqual(row.anchor, { id: before.id, delivery: first.run, base: first.base, leak: [] });

  // 一次性源仓：只剩一条引用，指着起点提交——源仓 main 上后来合进去的那一版解不可达
  const src = join(row.workDir, 'tree-src');
  assert.deepEqual((await git(['for-each-ref', '--format=%(refname)'], { cwd: src })).trim().split('\n'), ['refs/heads/eval-base']);
  assert.equal((await git(['rev-parse', 'eval-base'], { cwd: src })).trim(), first.base);
  assert.equal(row.base, first.base, '从起点提交发起');

  // 新交付共用一个编排 home：anchors build 扫得出来、并得回去，然后等用户裁决
  await main(['anchors', 'build', '--home', join(runDir, 'home'), '--anchors', S.store, '--run-source', 'replay', '--include-fake'], () => {});
  const after = loadAnchors(S.store).find((a) => a.id === before.id)!;
  const replayed = after.deliveries.filter((d) => d.source === 'replay');
  assert.equal(replayed.length, 1);
  assert.equal(replayed[0]!.status, 'delivered');
  assert.ok(after.deliveries.length > before.deliveries.length, '既有的交付都还在');
  assert.deepEqual(
    pendingOf(after).filter((p) => p.run === replayed[0]!.run).map((p) => p.why),
    ['回放交付待裁决'],
  );
  assert.match(text, /anchors build --home .* --run-source replay/);
  // 报告：锚点回放单列，不进常规题的完成需求率
  assert.match(text, /锚点回放 1 个（验收集，未裁决）：交付 1\/1/);
  assert.match(text, /完成需求率 \/ 检出缺陷率 \/ 正确交付：无数——真值是用户对每次新交付的裁决，待裁决 1 条/);
  assert.match(text, /交付率 \/ 完成需求率 \/ 检出缺陷率：无数（本栏没有常规题单元）/);
  // 不计分的回放也做三级回放的前两级（验证代码在交付原样上一致、在 base 上有测试级失败）：不需要真值，
  // 是验收集在没有裁决之前仅有的机械读数；第三级要等裁决给出被否的交付
  const hasCode = row.artifacts.some((p) => p.endsWith('/verify-code.test.ts'));
  assert.equal(row.levels != null, hasCode, '有验证代码就有前两级的读数');
  if (hasCode) {
    assert.ok(row.levels!.verify.r1.outcome);
    assert.ok(row.levels!.verify.r2.outcome);
    assert.deepEqual(row.levels!.verify.r3, [], '锚点回放没有反例：第三级为空');
    assert.match(text, /验证代码三级回放的前两级（零 token，不需要裁决）：交付原样上一致/);
  }
  // 早先落盘的行没有这一项：补算命令零 token 补上，旧行保留；已有读数的行不重算
  const again = join(dir, 'run-again');
  mkdirSync(again);
  writeFileSync(join(again, 'results.jsonl'), `${JSON.stringify({ ...row, levels: null })}\n`);
  let said = '';
  assert.equal(await main(['run', 'levels', '--dir', again], (x) => (said += x)), 0, said);
  assert.match(said, /补算 1 行/);
  const filled = readRows(join(again, 'results.jsonl'));
  assert.equal(filled.length, 2);
  assert.equal(filled[0]!.levels, null, '旧行没有被改动');
  assert.deepEqual(filled[1]!.levels?.verify.r1.outcome, row.levels?.verify.r1.outcome);
  assert.match(filled[1]!.recheck?.levels ?? '', /^\d{4}-/);
  assert.equal(await main(['run', 'levels', '--dir', again], () => {}), 1);
  assert.equal(await main(['run', 'levels'], () => {}), 2);
  // 验收集的质量读数只来自已确认的裁决：裁决一进来就出数；推断处置只是提案，不进分母
  assert.equal(await main(['verdict', '--anchors', S.store, '--run', row.runId!, '--met', 'yes', '--defect', 'scope:越界改动'], () => {}), 0);
  said = '';
  assert.equal(await main(['report', '--dir', runDir, '--anchors', S.store], (x) => (said += x)), 0);
  assert.match(said, /锚点回放 1 个（验收集，已裁决 1 条）/);
  assert.match(said, /已裁决 1 条，未裁决 0 条不进分母/);
  assert.match(said, /完成需求率 1\/1.*检出缺陷率 1\/1 · 正确交付率 0\/1/);
  assert.match(said, /缺陷类：scope 1；未覆盖的缺陷类：.*requirement-gap/);
  assert.match(said, /裁决：完成需求 yes · 缺陷 1/);
  assert.doesNotMatch(said, /锚点回放的新交付（待裁决/);
  // 报告缺省读默认锚点库；这次裁决记在测试库里，不指定库时仍是无数（不替用户编数）
  said = '';
  assert.equal(await main(['report', '--dir', runDir, '--anchors', join(dir, 'no-such-store')], (x) => (said += x)), 0);
  assert.match(said, /无数——真值是用户对每次新交付的裁决，待裁决 1 条/);

test('eval anchors: 待办裁决的工作单——落在仓库外，按原因分节，每节带现成的裁决命令', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'm38-anchor-sheet-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'sheet.md');
  let text = '';
  assert.equal(await main(['anchors', 'worksheet', '--anchors', S.store, '--out', file], (s) => (text += s)), 0);
  const sheet = readFileSync(file, 'utf8');
  const pending = loadAnchors(S.store).flatMap(pendingOf);
  assert.match(text, new RegExp(`工作单 .*（${pending.length} 条）`));
  assert.match(sheet, new RegExp(`^# 待办裁决工作单（${pending.length} 条）`));
  // 每条待办都有一行上下文和一条确认命令
  for (const p of pending) {
    assert.ok(sheet.includes(`\`${p.run}\``), `${p.run} 有上下文行`);
    assert.ok(sheet.includes(`node eval/cli.ts verdict --run ${p.run} --adopt`), `${p.run} 有裁决命令`);
  }
  assert.match(sheet, /自动推断的处置只是提案/);
  assert.ok(!sheet.includes('| ' + 'x'.repeat(500)), '任务被截短');
});
});

test('eval anchors: 端到端回放的泄漏哨兵——一次性源仓里出现起点之后的引用就报出来', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'm38-anchor-sentinel-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'repo'), { recursive: true });
  writeFileSync(join(dir, 'repo', 'a.txt'), 'base\n');
  await git(['init', '--quiet', '--initial-branch=main', join(dir, 'repo')], { env: fixtureEnv() });
  await git(['add', '-A'], { cwd: join(dir, 'repo'), env: fixtureEnv() });
  await git(['commit', '--quiet', '-m', 'base'], { cwd: join(dir, 'repo'), env: fixtureEnv() });
  const base = (await git(['rev-parse', 'HEAD'], { cwd: join(dir, 'repo') })).trim();
  writeFileSync(join(dir, 'repo', 'a.txt'), 'the accepted solution\n');
  await git(['commit', '--quiet', '-am', 'solution'], { cwd: join(dir, 'repo'), env: fixtureEnv() });
  // 源仓上有后来的提交；物化出来的源仓不该够得着
  const oneOff = join(dir, 'one-off');
  await materializeAnchorSource(join(dir, 'repo'), base, oneOff);
  assert.deepEqual(await leakSentinel(oneOff, base), []);
  // 人为造一个指向后来提交的引用：哨兵报出来
  const later = (await git(['rev-parse', 'main'], { cwd: join(dir, 'repo') })).trim();
  await git(['update-ref', 'refs/heads/leak', later], { cwd: oneOff });
  assert.deepEqual(await leakSentinel(oneOff, base), ['refs/heads/leak']);
  // 短名去斜杠、不留首尾连字符；过长的留尾段（区分度在尾部）
  assert.equal(shortAnchorId('github.com--acme--widgets--abc123'), 'github.com-acme-widgets-abc123');
  assert.equal(shortAnchorId('github.com--acme--widgets--abc123/with/slash'), 'github.com-acme-widgets-abc123-with-slash');
  assert.ok(shortAnchorId('x'.repeat(80)).length <= 48);
  const noBase: Delivery = { run: 'r0', project: 'p', task: 't', graph: null, status: 'delivered', base: null, mainline: 'm', presets: {}, tokens: null, wallS: 0, redLoops: 0, at: '', source: 'real' };
  const bare: Anchor = { id: 'x', repo: { identity: null, origin: null, sources: [] }, task: 't', deliveries: [noBase, { ...noBase, run: 'r1', base }], verdicts: [], tier: 'L0', env: null, version: 1 };
  // 没有带 base 的真实交付就回放不了；探针与实验的 run 不算起点
  assert.throws(() => startingDelivery({ ...bare, deliveries: [noBase] }), /没有可作起点的(真实)?交付/);
  assert.throws(() => startingDelivery({ ...bare, deliveries: [{ ...noBase, run: 'probe-1', base: 'deadbeef', source: 'probe' }] }), /没有可作起点的真实交付/);
  assert.throws(() => startingDelivery(bare, 'no-such-run'), /没有可作起点的(真实)?交付/);
  assert.equal(startingDelivery(bare).run, 'r1');
  // 点名一条没有 base 的交付也不行
  assert.throws(() => startingDelivery(bare, 'r0'), /没有可作起点的(真实)?交付/);
});
