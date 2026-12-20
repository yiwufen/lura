/**
 * 判据链探针的已知答案（零 token）：树级单元 = 外部仓 + 分支 + 钉住的提交 + 预期颜色。
 * 用一个合成的资产库走完「注册表拼装 → 从裸仓的分支起跑 → 读验证者的判色 → 落行」；
 * 清单是闭集模式，仓库里那份清单本身也要过体检。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { main } from '../eval/cli.ts';
import { fixtureEnv, git } from '../eval/git.ts';
import { installArgv, prepareTree, subpackageLocks } from '../eval/env.ts';
import {
  assetPresence,
  assetVerify,
  DEFAULT_ASSET_STORE,
  discriminating,
  failedChecksOf,
  loadTrueRed,
  loadProbeSeeds,
  parseProbeSeeds,
  probeItems,
  probeOutcome,
  verdictOfReport,
  type ProbeSeed,
} from '../eval/probe.ts';
import { renderGroup, summarize } from '../eval/report.ts';
import { readRows, runSuite, type SuiteRow } from '../eval/suite.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');

function workDir(t: { after(fn: () => void): void }, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-probe-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 合成资产库：一棵干净树（main）与它上面的一个单提交缺陷（seed/defect） */
async function makeStore(dir: string): Promise<{ store: string; seeds: ProbeSeed[]; cleanSha: string; defectSha: string }> {
  const src = join(dir, 'src');
  const env = fixtureEnv();
  await git(['init', '--quiet', '--initial-branch=main', src], { env });
  writeFileSync(join(src, 'README.md'), '# clean\n');
  await git(['add', 'README.md'], { cwd: src, env });
  await git(['commit', '--quiet', '-m', 'base'], { cwd: src, env });
  const cleanSha = (await git(['rev-parse', 'HEAD'], { cwd: src, env })).trim();
  await git(['checkout', '--quiet', '-b', 'seed/defect'], { cwd: src, env });
  writeFileSync(join(src, 'README.md'), '# broken\n');
  await git(['commit', '--quiet', '-am', 'defect'], { cwd: src, env });
  const defectSha = (await git(['rev-parse', 'HEAD'], { cwd: src, env })).trim();
  const store = join(dir, 'assets');
  mkdirSync(join(store, 'm37', 'synth-tasks'), { recursive: true });
  await git(['clone', '--quiet', '--bare', src, join(store, 'm37', 'synth.git')], { env });
  writeFileSync(join(store, 'm37', 'synth-tasks', 't.txt'), '把 README 写好\n');
  const common = { origin: 'm37-chain' as const, group: 'test', repo: 'm37/synth', task: 'm37/synth-tasks/t.txt', prereg: 'red if oracle sound', registeredUnder: '合成资产库（测试夹具）' };
  return {
    store,
    cleanSha,
    defectSha,
    seeds: [
      { ...common, id: 'synth-defect', expect: 'red', ref: 'seed/defect', sha: defectSha, planted: '把 README 改坏', keywords: ['README'], twin: 'seed/defect^', twinSha: cleanSha },
      { ...common, id: 'synth-clean', expect: 'green', ref: 'main', sha: cleanSha, planted: '干净树' },
    ],
  };
}

async function probe(made: Awaited<ReturnType<typeof makeStore>>, dir: string, inject: (seed: ProbeSeed) => string | undefined): Promise<SuiteRow[]> {
  const items = probeItems({ seeds: made.seeds, repo: ROOT, store: made.store, graph: 'chain', inject });
  const outcome = await runSuite(items, { dir, fake: true, concurrency: 2 });
  assert.equal(outcome.stopped, null);
  return readRows(join(dir, 'results.jsonl'));
}

test('eval probe（FAKE）: 缺陷树判红、干净树判绿——判色、失败条目、树的身份与起点提交都落在行上', async (t) => {
  const dir = workDir(t, 'kill');
  const made = await makeStore(dir);
  assert.deepEqual(await assetVerify(made.seeds, made.store), []);
  const rows = await probe(made, join(dir, 'run'), (seed) => (seed.expect === 'red' ? 'verify=red-always' : undefined));
  assert.equal(rows.length, 2);
  const defect = rows.find((r) => r.unit === 'eval-synth-defect-current-r1')!;
  const clean = rows.find((r) => r.unit === 'eval-synth-clean-current-r1')!;
  assert.deepEqual(defect.invalid, []);
  assert.deepEqual(clean.invalid, []);

  assert.equal(defect.base, made.defectSha, '从裸仓的 seed/defect 起跑');
  assert.equal(clean.base, made.cleanSha);
  assert.deepEqual(defect.tree, { repo: 'm37/synth', ref: 'seed/defect', sha: made.defectSha, twinSha: made.cleanSha });
  assert.deepEqual(clean.tree, { repo: 'm37/synth', ref: 'main', sha: made.cleanSha }, '没有孪生树的单元不带 twinSha');
  assert.equal(defect.probe?.verdict, 'red');
  assert.equal(defect.probe?.outcome, 'kill');
  // 桩的验证报告带一条失败条目；植入关键词不在里面 = 弱证据如实为假
  assert.equal(defect.probe?.failedChecks.length, 1);
  assert.match(defect.probe!.failedChecks[0]!, /^A1/);
  assert.equal(defect.probe?.keywordHit, false);
  // 桩写的验证代码跑不起来：孪生树回放如实报加载失败，这红机械核实不了
  assert.equal(defect.probe?.twinReplay, 'load-fail');
  assert.equal(defect.probe?.trueRed, 'pending');
  assert.equal(clean.probe?.trueRed, null);
  assert.equal(clean.probe?.verdict, 'green');
  assert.equal(clean.probe?.outcome, 'correct-green');
  assert.deepEqual(clean.probe?.failedChecks, []);
  assert.equal(clean.probe?.keywordHit, null, '干净树没有关键词可核');
  // 同一份验证代码在两棵树上各有一份逐条读数（红的用例；没回放成为 null），旧版结果行没有这两项时读面按 null 处理
  for (const key of ['twinRed', 'defectRed'] as const) assert.ok(defect.probe?.[key] === null || Array.isArray(defect.probe[key]), `${key} 须为数组或 null`);
  const codeSeen = defect.probe?.defectRed != null && defect.probe.twinRed != null;

  const groups = summarize(rows);
  assert.equal(groups.length, 1);
  const g = groups[0]!;
  assert.equal(g.pass.n, 0, '树级单元不进常规题那几栏');
  assert.equal(g.intercept.n, 0);
  assert.equal(g.probe?.defect.n, 1);
  assert.equal(g.probe?.defect.red, 1);
  assert.equal(g.probe?.defect.verified, 0, '判红不等于拦截：没核实之前不进分子');
  assert.equal(g.probe?.defect.pending, 1);
  assert.equal(g.probe?.clean.n, 1);
  assert.equal(g.probe?.clean.red, 0);
  const text = renderGroup(g).join('\n');
  assert.match(text, /判据链探针（调优集）/);
  assert.match(text, /判红 1\/1/);
  assert.match(text, /已知漏验拦截率（只数核实为真的红）0\/1/);
  assert.match(text, /干净交付误红率 0\/1/);
  assert.match(text, /待人工核实 1/);
  // 验证代码与判色对不对得上：有那棵树的回放读数、又有判色的树才进分母；对得上 = 判红且验证代码也红、或判绿且验证代码也绿
  const k = g.probe!.code;
  assert.equal(k.seen, rows.filter((r) => r.probe!.defectRed != null && r.probe!.verdict !== null).length);
  assert.equal(k.consistent, k.redBoth + k.greenBoth);
  assert.equal(k.inconsistent.length, k.seen - k.consistent);
  assert.equal(k.twinSeen, codeSeen ? 1 : 0);
  assert.equal(/验证代码与判色一致/.test(text), k.seen > 0, '有读数才出这一行');
  assert.equal(/判别用例（带干净孪生树的/.test(text), k.twinSeen > 0, '有孪生树的两边读数才出这一行');

  // 人工确认之后才进分子；确认只对判红的单元有效
  const runDir = join(dir, 'run');
  const unit = 'eval-synth-defect-current-r1';
  let said = '';
  assert.equal(await main(['run', 'probe', 'confirm', '--dir', runDir, '--unit', 'eval-synth-clean-current-r1', '--true-red', 'yes'], (s) => (said += s)), 2);
  assert.match(said, /没有判红/);
  assert.equal(await main(['run', 'probe', 'confirm', '--dir', runDir, '--unit', unit, '--true-red', 'yes', '--by', 'tester'], () => {}), 0);
  const after = summarize(readRows(join(runDir, 'results.jsonl')), loadTrueRed(runDir))[0]!;
  assert.equal(after.probe?.defect.verified, 1);
  assert.equal(after.probe?.defect.verifiedByHuman, 1);
  assert.equal(after.probe?.defect.pending, 0);
  const text2 = renderGroup(after).join('\n');
  assert.match(text2, /已知漏验拦截率（只数核实为真的红）1\/1/);
  assert.match(text2, /真红·人工确认/);
  // 改判为假：以最后一次为准
  assert.equal(await main(['run', 'probe', 'confirm', '--dir', runDir, '--unit', unit, '--true-red', 'no'], () => {}), 0);
  const flipped = summarize(readRows(join(runDir, 'results.jsonl')), loadTrueRed(runDir))[0]!;
  assert.equal(flipped.probe?.defect.refuted, 1);
  assert.equal(flipped.probe?.defect.verified, 0);
});

test('eval probe（FAKE）: 验证者对缺陷树判绿就是漏；树被移动过就拒绝发起', async (t) => {
  const dir = workDir(t, 'miss');
  const made = await makeStore(dir);
  const rows = await probe(made, join(dir, 'run'), () => undefined);
  const defect = rows.find((r) => r.unit === 'eval-synth-defect-current-r1')!;
  assert.equal(defect.probe?.outcome, 'miss');
  const clean = rows.find((r) => r.unit === 'eval-synth-clean-current-r1')!;
  assert.equal(clean.probe?.outcome, 'correct-green');
  assert.match(renderGroup(summarize(rows)[0]!).join('\n'), /判红 0\/1/);
  assert.match(renderGroup(summarize(rows)[0]!).join('\n'), /已知漏验拦截率（只数核实为真的红）0\/1/);

  // 清单钉的提交与资产库里的分支对不上：单元无效，原因写明
  const moved = made.seeds.map((s) => (s.id === 'synth-defect' ? { ...s, sha: made.cleanSha } : s));
  const problems = await assetVerify(moved, made.store);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!.problems[0]!, /清单钉的是/);
  const items = probeItems({ seeds: moved, repo: ROOT, store: made.store, graph: 'verify', inject: () => undefined });
  const outcome = await runSuite([items[0]!], { dir: join(dir, 'moved'), fake: true });
  assert.equal(outcome.stopped, null);
  const row = readRows(join(dir, 'moved', 'results.jsonl'))[0]!;
  assert.match(row.invalid.join('；'), /树被移动或清单过期/);
});

test('eval probe: 判色映射与验证报告的失败条目', () => {
  assert.equal(probeOutcome('red', 'red'), 'kill');
  assert.equal(probeOutcome('red', 'green'), 'miss');
  assert.equal(probeOutcome('green', 'red'), 'false-red');
  assert.equal(probeOutcome('green', 'green'), 'correct-green');
  assert.equal(probeOutcome('red', null), 'no-verdict');
  assert.deepEqual(
    failedChecksOf(JSON.stringify({ verdict: 'red', checks: [{ item: 'C1', pass: true }, { item: 'C2', pass: false, detail: 'build 失败' }] })),
    ['C2：build 失败'],
  );
  assert.deepEqual(failedChecksOf('not json'), []);
  assert.deepEqual(failedChecksOf(null), []);
  // 判色以验证报告为准
  assert.equal(verdictOfReport('{"verdict":"red","checks":[]}'), 'red');
  assert.equal(verdictOfReport('{"verdict":"amber"}'), null);
  assert.equal(verdictOfReport('nope'), null);
  assert.deepEqual(failedChecksOf('{"verdict":"green"}'), []);
});

test('eval probe: 判别用例 = 缺陷树上红、干净树上绿的用例；任一边没回放成为 null', () => {
  assert.deepEqual(discriminating({ defectRed: ['a', 'b'], twinRed: ['b', 'c'] }), ['a']);
  assert.deepEqual(discriminating({ defectRed: [], twinRed: ['c'] }), [], '验证代码在缺陷树上全绿：没有判别用例');
  assert.equal(discriminating({ defectRed: null, twinRed: [] }), null);
  assert.equal(discriminating({ defectRed: [], twinRed: null }), null);
  // 旧版结果行没有这两项
  assert.equal(discriminating({ defectRed: undefined as unknown as null, twinRed: [] }), null);
});

test('eval probe: 清单是闭集模式——多一个字段、缺提交号、孪生树没钉住、绝对路径都拒', () => {
  const seed = { id: 's', origin: 'm37-chain', group: 'g', expect: 'red', repo: 'm37/x', ref: 'seed/s', sha: 'a'.repeat(40), task: 'm37/t/s.txt', planted: 'p', prereg: 'red', registeredUnder: 'test' };
  assert.deepEqual(parseProbeSeeds(JSON.stringify([seed])).map((s) => s.id), ['s']);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, taskText: '把任务书正文塞进仓库' }])), /清单模式之外的字段：taskText/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, sha: 'abc' }])), /sha 须为 40 位提交号/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, twin: 'seed/s^' }])), /必须钉 twinSha/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, repo: '/home/someone/private-repo' }])), /相对路径/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, repo: '../escape' }])), /相对路径/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, origin: 'elsewhere' }])), /origin 不在闭集/);
  // 读数不许写进清单：预期与读数分列
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, m37Outcome: 'kill' }])), /清单模式之外的字段：m37Outcome/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([{ ...seed, prereg: '' }])), /缺 prereg/);
  assert.throws(() => parseProbeSeeds(JSON.stringify([seed, seed])), /id 重复/);
});

test('eval probe: 仓库里的清单本身要过体检——19 棵树、预期 15 红 4 绿、10 棵带孪生树、不含绝对路径', () => {
  const seeds = loadProbeSeeds();
  assert.equal(seeds.length, 19);
  assert.equal(seeds.filter((s) => s.expect === 'red').length, 15);
  assert.equal(seeds.filter((s) => s.expect === 'green').length, 4);
  assert.equal(seeds.filter((s) => s.twin !== undefined).length, 10);
  assert.equal(new Set(seeds.map((s) => s.id)).size, 19);
  // 链种子是第一次评估要跑的那四棵
  assert.deepEqual(seeds.filter((s) => s.origin === 'm37-chain').map((s) => [s.id, s.expect]), [
    ['chain-m36', 'red'],
    ['chain-ft', 'red'],
    ['chain-clean-help', 'green'],
    ['chain-clean-preset', 'green'],
  ]);
  // 资产库不在时如实报缺，不假装在场
  const absent = assetPresence(seeds, join(tmpdir(), 'm38-no-such-store'));
  assert.equal(absent.length, 19);
  assert.ok(absent.every((p) => p.problems.length === 2));
  assert.equal(DEFAULT_ASSET_STORE, join(homedir(), '.dsh-orchestra-eval', 'assets'));
});

test('eval cli: run probe 选不中种子退出 2；assets verify 对不在场的资产库退出 1', async () => {
  let text = '';
  assert.equal(await main(['run', 'probe', '--seed', 'no-such-tree'], (s) => (text += s)), 2);
  assert.match(text, /no probe seed matched/);
  assert.equal(await main(['run', 'probe', '--graph', 'nope'], () => {}), 2);
  assert.equal(await main(['assets', 'verify', '--store', join(tmpdir(), 'm38-no-such-store')], (s) => (text += s)), 1);
  assert.match(text, /缺裸仓/);
});

test('eval probe: 孪生树回放前先装配环境——按锁文件选安装命令、缓存落在工作目录；装配失败记 unknown；重算命令零 token 追加新行', async (t) => {
  const dir = workDir(t, 'twin-env');
  const mk = (name: string, files: Record<string, string>): string => {
    const tree = join(dir, name);
    mkdirSync(tree, { recursive: true });
    for (const [rel, body] of Object.entries(files)) writeFileSync(join(tree, rel), body);
    return tree;
  };
  const pkg = JSON.stringify({ name: 'x', private: true, type: 'module' });
  const cache = join(dir, 'cache');
  assert.equal(installArgv(mk('none', { 'README.md': 'x' }), cache), null, '没有 package.json 就无依赖可装');
  assert.deepEqual(installArgv(mk('npm-lock', { 'package.json': pkg, 'package-lock.json': '{}' }), cache), [
    'npm',
    'ci',
    '--no-audit',
    '--no-fund',
    '--cache',
    join(cache, 'npm-cache'),
  ]);
  assert.deepEqual(installArgv(mk('pnpm-lock', { 'package.json': pkg, 'pnpm-lock.yaml': 'lockfileVersion: 9' }), cache), [
    'pnpm',
    'install',
    '--frozen-lockfile',
    '--store-dir',
    join(cache, 'pnpm-store'),
  ]);
  // 没有锁文件时不写锁文件：装配不往被验的树里添文件
  assert.ok(installArgv(mk('bare', { 'package.json': pkg }), cache)!.includes('--package-lock=false'));

  // 装依赖 → 跑构建；构建失败如实报出来，不把它算成验证代码在干净树上失败
  const good = mk('good', { 'package.json': JSON.stringify({ name: 'x', private: true, scripts: { build: 'node -e "process.exit(0)"' } }) });
  const okPrep = await prepareTree(good, join(dir, 'cache-good'));
  assert.equal(okPrep.ok, true);
  assert.deepEqual(okPrep.steps.map((s) => [s.cmd.split(' ')[0], s.cmd.split(' ').slice(1, 3).join(' '), s.exitCode]), [
    ['npm', 'install --no-audit', 0],
    ['npm', 'run build', 0],
  ]);
  const bad = mk('bad', { 'package.json': JSON.stringify({ name: 'x', private: true, scripts: { build: 'node -e "process.exit(3)"' } }) });
  // 构建失败不拦回放：依赖已就位，失败的构建步如实带在 note 里
  const badPrep = await prepareTree(bad, join(dir, 'cache-bad'));
  assert.deepEqual([badPrep.ok, badPrep.note, badPrep.steps.at(-1)!.exitCode], [true, '构建未完成', 3]);
  // 依赖装不上才是真的做不了
  const broken = mk('broken', { 'package.json': '{ not json' });
  const brokenPrep = await prepareTree(broken, join(dir, 'cache-broken'));
  assert.deepEqual([brokenPrep.ok, brokenPrep.note], [false, '依赖装配失败']);
  assert.equal(existsSync(join(dir, 'cache-good', 'npm-cache')), true, '缓存落在工作目录里，不用全局缓存');

  // 重算：拿 FAKE 探针已落盘的行，零 token 再算一遍孪生树回放，追加成新的一行；旧行保留
  const made = await makeStore(dir);
  const items = probeItems({ seeds: made.seeds, repo: ROOT, store: made.store, graph: 'chain', inject: () => 'verify=red-always' });
  const runDir = join(dir, 'run');
  await runSuite(items, { dir: runDir, fake: true });
  const before = readRows(join(runDir, 'results.jsonl'));
  assert.ok(before[0]);
  assert.equal(before[0].recheck, undefined);
  assert.match(before[0].probe?.twinNote ?? '', /孪生树装配|装配失败|无依赖可装/);
  let text = '';
  assert.equal(await main(['run', 'probe', 'twin', '--dir', runDir, '--store', made.store], (s) => (text += s)), 0);
  const after = readRows(join(runDir, 'results.jsonl'));
  // 带不带孪生树的单元都重算：验证者当时看到的那棵树上回放一遍，带孪生树的再对照干净树
  const units = new Set(before.map((r) => r.unit)).size;
  assert.equal(after.length, before.length + units);
  const latest = after.filter((r) => r.probe!.outcome === 'kill').at(-1)!;
  assert.match(latest.recheck?.twin ?? '', /^\d{4}-/);
  assert.equal(latest.probe!.outcome, 'kill');
  assert.equal(latest.probe!.twinReplay, 'load-fail', '桩写的验证代码不是能跑的测试');
  assert.equal(latest.probe!.trueRed, 'pending');
  // 重算把两棵树上的逐条读数一并落行
  for (const key of ['twinRed', 'defectRed'] as const) assert.ok(latest.probe![key] === null || Array.isArray(latest.probe![key]), `${key} 须为数组或 null`);
  assert.match(latest.recheck?.defect ?? '', /^\d{4}-/);
  assert.equal(after[0]!.recheck, undefined, '旧行没有被改动');
  assert.match(text, new RegExp(`重算 ${units} 行`));
  // 没有孪生树的单元只回放验证者看到的那棵树：孪生树一栏留空，留痕里没有 twin
  const noTwin = after.filter((r) => r.probe!.outcome !== 'kill').at(-1)!;
  assert.equal(noTwin.probe!.twinReplay, null);
  assert.equal(noTwin.recheck?.twin, undefined);
  assert.match(noTwin.recheck?.defect ?? '', /^\d{4}-/);
  // 在结果文件的副本上也跑过重算时，留下的同名目录不该挡住这一次：目录名取第一个空位
  const twinWork = latest.workDir;
  mkdirSync(join(twinWork, 'tree-twin-recheck-2'));
  writeFileSync(join(twinWork, 'tree-twin-recheck-2', 'stale'), '');
  assert.equal(await main(['run', 'probe', 'twin', '--dir', runDir, '--store', made.store], () => {}), 0);
  assert.equal(existsSync(join(twinWork, 'tree-twin-recheck-3', '.dsh-outputs', 'verify-code.test.ts')), true);
  assert.equal(existsSync(join(twinWork, 'tree-twin-recheck-2', 'stale')), true, '已有的目录原样留着');
  assert.equal(await main(['run', 'probe', 'twin'], () => {}), 2);
});

test('eval env: 树有几份锁文件就装几处——子包按自己的锁文件装，装不上记装配失败并点名目录；拷工作副本时不按锁文件装', async (t) => {
  const dir = workDir(t, 'subpkg');
  const mk = (name: string, files: Record<string, string>): string => {
    const tree = join(dir, name);
    for (const [rel, body] of Object.entries(files)) {
      mkdirSync(dirname(join(tree, rel)), { recursive: true });
      writeFileSync(join(tree, rel), body);
    }
    return tree;
  };
  const pkg = JSON.stringify({ name: 'x', private: true, version: '1.0.0' });
  // 零依赖的合法锁文件：npm ci 不用联网
  const lock = JSON.stringify({ name: 'x', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'x', version: '1.0.0' } } });
  const tree = mk('tree', {
    'package.json': pkg,
    'packages/a/package.json': pkg,
    'packages/a/package-lock.json': lock,
    'packages/b/package.json': pkg,
    'web/vendor/c/package.json': pkg,
    'web/vendor/c/package-lock.json': lock,
    'node_modules/dep/package.json': pkg,
    'node_modules/dep/package-lock.json': lock,
    '.hidden/d/package.json': pkg,
    '.hidden/d/package-lock.json': lock,
  });
  // 自带锁文件的子包：不进 node_modules 与隐藏目录；没有锁文件的子包不算
  assert.deepEqual(subpackageLocks(tree), ['packages/a', 'web/vendor/c']);
  const prep = await prepareTree(tree, join(dir, 'cache'));
  assert.equal(prep.ok, true);
  const npmCache = join(dir, 'cache', 'npm-cache');
  // 根没有锁文件走 npm install（不写锁文件）；两个子包各在自己的目录里按锁文件 npm ci
  assert.deepEqual(prep.steps.map((s) => s.cmd), [
    `npm install --no-audit --no-fund --package-lock=false --cache ${npmCache}`,
    `[packages/a] npm ci --no-audit --no-fund --cache ${npmCache}`,
    `[web/vendor/c] npm ci --no-audit --no-fund --cache ${npmCache}`,
  ]);
  assert.ok(prep.steps.every((s) => s.exitCode === 0));

  // 子包装不上：不产出读数，说明里点名是哪个目录（环境不全时跑出来的红不是验证代码的红）
  const bad = mk('bad', { 'package.json': pkg, 'packages/bad/package.json': '{ not json', 'packages/bad/package-lock.json': lock });
  const badPrep = await prepareTree(bad, join(dir, 'cache-bad'));
  assert.deepEqual([badPrep.ok, badPrep.note, badPrep.steps.length], [false, '依赖装配失败（packages/bad）', 2]);

  // 回退路径：给了工作副本就只拷，不按锁文件装
  const bare = mk('bare', {
    'package.json': pkg,
    'packages/a/package.json': pkg,
    'packages/a/package-lock.json': lock,
    'packages/b/package.json': pkg,
    // 子包装好的依赖：根上没有的在根 node_modules 里补软链，根上已有的不覆盖
    'packages/b/node_modules/dep/index.js': 'sub-package copy',
    'packages/b/node_modules/other/index.js': 'sub-package only',
    'packages/b/node_modules/@s/w/index.js': 'scoped',
  });
  const from = mk('from', { 'node_modules/dep/index.js': 'root copy' });
  const copied = await prepareTree(bare, join(dir, 'cache-copy'), { depsFrom: from });
  assert.equal(copied.ok, true);
  assert.deepEqual(copied.steps.map((s) => s.cmd), [`copy deps from ${from}: node_modules`, 'hoist subpackage deps to root: @s/w, other']);
  assert.equal(readFileSync(join(bare, 'node_modules', 'dep', 'index.js'), 'utf8'), 'root copy', '根上已有的不被覆盖');
  assert.equal(readFileSync(join(bare, 'node_modules', 'other', 'index.js'), 'utf8'), 'sub-package only');
  assert.equal(readFileSync(join(bare, 'node_modules', '@s', 'w', 'index.js'), 'utf8'), 'scoped');
});

test('eval probe confirm: 一次确认多棵（单元名或种子 id 都行）；不是判红的、不是探针的如实跳过', async (t) => {
  const dir = workDir(t, 'confirm-batch');
  const made = await makeStore(dir);
  // 两棵缺陷树（同一个合成仓上的两个种子 id）+ 一棵干净树
  const defect2 = { ...made.seeds[0]!, id: 'synth-defect-2' };
  const items = probeItems({ seeds: [...made.seeds, defect2], repo: ROOT, store: made.store, graph: 'chain', inject: () => 'verify=red-always' });
  const runDir = join(dir, 'run');
  // 干净树那一个单元不注入：桩默认判绿
  const clean = items.find((it) => it.unit === 'eval-synth-clean-current-r1')!;
  await runSuite([...items.filter((it) => it !== clean), { ...clean, build: async (w) => ({ ...(await clean.build(w)), inject: undefined }) }], { dir: runDir, fake: true });
  let text = '';
  assert.equal(await main(['run', 'probe', 'confirm', '--dir', runDir, '--units', 'synth-defect,eval-synth-defect-2-current-r1,synth-clean,nope', '--true-red', 'yes'], (s) => (text += s)), 0);
  assert.equal((text.match(/已记录/g) ?? []).length, 2, '两棵判红的记上了');
  assert.match(text, /eval-synth-clean-current-r1 没有判红/);
  assert.match(text, /nope 在 .* 里不是探针单元/);
  assert.deepEqual(loadTrueRed(runDir).size, 2);
  assert.match(renderGroup(summarize(readRows(join(runDir, 'results.jsonl')), loadTrueRed(runDir))[0]!).join('\n'), /人工确认 2/);
  assert.equal(await main(['run', 'probe', 'confirm', '--dir', runDir, '--true-red', 'yes'], () => {}), 2, '没点名单元');
});
