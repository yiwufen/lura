/**
 * 变异库回放的已知答案（零 token）：往交付树里植入错误，离线重放当场的验证代码。
 * 用一个合成的迷你仓与手写的验证代码走完「打补丁 → 装配 → 断网回放 → 与基准对账」。
 */
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../eval/cli.ts';
import { fixtureEnv, git } from '../eval/git.ts';
import { agreeWith, loadMutants, MUTANTS_DIR, MUTANT_OBJECTS, networkIsolation, parseMutants, replayMutant, summarizeMutants } from '../eval/mutants.ts';

const env = fixtureEnv();

function workDir(t: { after(fn: () => void): void }, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-mutants-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ADD_OK = 'export const add = (a: number, b: number): number => a + b;\n';
const ADD_BAD = 'export const add = (a: number, b: number): number => a - b;\n';
const VERIFY_CODE = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../src/add.ts';\n\ntest('sums', () => {\n  assert.equal(add(1, 2), 3);\n});\ntest('sums again', () => {\n  assert.equal(add(2, 3), 5);\n});\n";

/** 合成资产库：裸仓（base 提交）、三份补丁（植入错误 / 无害 / 打不上）、当场的验证代码、清单 */
async function makeStore(dir: string): Promise<{ store: string; base: string }> {
  const src = join(dir, 'src');
  mkdirSync(join(src, 'src'), { recursive: true });
  writeFileSync(join(src, 'package.json'), JSON.stringify({ name: 'x', private: true, type: 'module' }, null, 2));
  writeFileSync(join(src, 'src', 'add.ts'), ADD_OK);
  await git(['init', '--quiet', '--initial-branch=main', src], { env });
  await git(['add', '-A'], { cwd: src, env });
  await git(['commit', '--quiet', '-m', 'delivery'], { cwd: src, env });
  const base = (await git(['rev-parse', 'HEAD'], { cwd: src, env })).trim();
  const commit = async (message: string, content: string): Promise<string> => {
    writeFileSync(join(src, 'src', 'add.ts'), content);
    await git(['commit', '--quiet', '-am', message], { cwd: src, env });
    return git(['diff', base, 'HEAD'], { cwd: src, env });
  };
  const breakPatch = await commit('break', ADD_BAD);
  const neutralPatch = await commit('neutral', `// a note\n${ADD_OK}`);
  // 打不上的补丁：上下文对不上
  const stalePatch = breakPatch.replace('a + b', 'a * b');
  assert.notEqual(stalePatch, breakPatch);

  const store = join(dir, 'assets');
  const objects = join(store, ...MUTANT_OBJECTS.split('/'));
  mkdirSync(join(store, 'm37'), { recursive: true });
  await git(['clone', '--quiet', '--bare', src, objects], { env });
  const exp = join(store, ...MUTANTS_DIR);
  mkdirSync(join(exp, 'patches', 'r1'), { recursive: true });
  mkdirSync(join(exp, 'verify-code'), { recursive: true });
  writeFileSync(join(exp, 'patches', 'r1', 'M1.patch'), breakPatch);
  writeFileSync(join(exp, 'patches', 'r1', 'M2.patch'), neutralPatch);
  writeFileSync(join(exp, 'patches', 'r1', 'M3.patch'), stalePatch);
  writeFileSync(join(exp, 'verify-code', 'r1.test.ts'), VERIFY_CODE);
  const common = { run: 'r1', base };
  const m37 = (status: string, killedBy: string[] = []) => ({ status, killedBy, secs: 1 });
  writeFileSync(
    join(exp, 'manifest.json'),
    JSON.stringify([
      { ...common, id: 'M1', desc: '加法写成减法', expect: 'K', patch: 'patches/r1/M1.patch', error: null, m37: m37('KILLED', ['sums', 'sums again']) },
      { ...common, id: 'M2', desc: '只加一行注释', expect: 'S', patch: 'patches/r1/M2.patch', error: null, m37: m37('SURVIVED') },
      { ...common, id: 'M3', desc: '上下文对不上的补丁', expect: 'K', patch: 'patches/r1/M3.patch', error: null, m37: m37('KILLED', ['sums']) },
      { ...common, id: 'M4', desc: '导出时就没打上', expect: 'K', patch: null, error: 'target not found', m37: m37('NOT_APPLIED') },
    ], null, 1),
  );
  return { store, base };
}

test('eval mutants: 植入错误被判红、无害改动仍全绿、打不上的补丁如实记下——并与基准读数对账', async (t) => {
  const dir = workDir(t, 'replay');
  const { store } = await makeStore(dir);
  const mutants = loadMutants(store);
  assert.deepEqual(
    mutants.map((m) => [m.id, m.expect]),
    [['M1', 'K'], ['M2', 'S'], ['M3', 'K'], ['M4', 'K']],
  );
  const work = join(dir, 'work');
  const results = [];
  for (const m of mutants) results.push(await replayMutant(m, { store, workDir: work, isolate: false }));

  const [m1, m2, m3, m4] = results as [typeof results[0], typeof results[0], typeof results[0], typeof results[0]];
  assert.equal(m1.outcome, 'killed');
  // 变异并入了交付提交：没有未提交的改动（叠进去的验证代码不计，M37 的做法也是不提交它），
  // 提交信息与作者与交付时相同——验证代码里有看提交信息的用例
  const tree = join(work, 'r1-M1');
  const status = (await git(['status', '--porcelain'], { cwd: tree })).trim().split('\n').filter((l) => l !== '' && !l.startsWith('?? .dsh-outputs'));
  assert.deepEqual(status, []);
  assert.equal((await git(['log', '-1', '--format=%s'], { cwd: tree })).trim(), 'delivery');
  assert.equal((await git(['log', '-1', '--format=%an'], { cwd: tree })).trim(), 'dsh-orchestra-eval');
  assert.equal(readFileSync(join(tree, 'src', 'add.ts'), 'utf8'), ADD_BAD, '树里是带变异的代码');
  assert.deepEqual(m1.killedBy, ['sums', 'sums again'], '抓住它的是哪几条用例');
  assert.equal(m1.agree, true);
  assert.equal(m2.outcome, 'survived', '无害改动：验证代码仍全绿');
  assert.deepEqual(m2.killedBy, []);
  assert.equal(m2.agree, true);
  assert.equal(m3.outcome, 'not-applied');
  assert.equal(m3.agree, null, '打不上的补丁无从对账');
  assert.match(m3.note ?? '', /补丁打不上/);
  assert.equal(m4.outcome, 'not-applied');
  assert.equal(m4.note, 'target not found');
  assert.ok(results.every((r) => !r.isolated), '测试里不断网');

  const s = summarizeMutants(results);
  assert.deepEqual(
    { n: s.n, applied: s.applied, killed: s.killed, survived: s.survived, invalid: s.invalid, notApplied: s.notApplied, k: s.k, s: s.s, agree: s.agree, disagree: s.disagree.length },
    { n: 4, applied: 2, killed: 1, survived: 1, invalid: 0, notApplied: 2, k: { killed: 1, applied: 1 }, s: { killed: 0, applied: 1 }, agree: 2, disagree: 0 },
  );
  // 基准读数与现在不一致时要点名
  const flipped = summarizeMutants([{ ...m1, m37: 'SURVIVED', agree: agreeWith('SURVIVED', 'killed') }, m2]);
  assert.equal(flipped.disagree.length, 1);
  assert.deepEqual(flipped.disagree[0], { run: 'r1', id: 'M1', expect: 'K', m37: 'SURVIVED', now: 'killed' });
});

test('eval mutants: 清单是闭集模式，只放指针与预期；断网能力探测一次', async (t) => {
  const dir = workDir(t, 'schema');
  const { store } = await makeStore(dir);
  const text = readFileSync(join(store, ...MUTANTS_DIR, 'manifest.json'), 'utf8');
  const rows = JSON.parse(text) as Record<string, unknown>[];
  const one = (patch: Record<string, unknown>): string => JSON.stringify([{ ...rows[0], ...patch }]);
  assert.equal(parseMutants(one({})).length, 1);
  assert.throws(() => parseMutants(one({ patchText: '把补丁正文塞进清单' })), /清单模式之外的字段：patchText/);
  assert.throws(() => parseMutants(one({ expect: 'maybe' })), /expect 须为 K \| S/);
  assert.throws(() => parseMutants(one({ patch: '/abs/M1.patch' })), /相对路径/);
  assert.throws(() => parseMutants(one({ patch: '../escape.patch' })), /相对路径/);
  assert.throws(() => parseMutants(one({ base: 'abc' })), /40 位提交号/);
  assert.throws(() => parseMutants('not json'), SyntaxError);
  assert.equal(typeof networkIsolation(), 'boolean');
  // 断网能力：这台机器上 unshare 可用与否只记事实，不钉具体值
  assert.equal(networkIsolation(), networkIsolation(), '探测结果稳定');
});

test('eval cli: mutants replay 落盘、可续跑；读不到清单退出 2', async (t) => {
  const dir = workDir(t, 'cli');
  const { store } = await makeStore(dir);
  const runDir = join(dir, 'run');
  let text = '';
  assert.equal(await main(['mutants', 'replay', '--store', store, '--dir', runDir], (s) => (text += s)), 0);
  assert.match(text, /抓住 1\/1/);
  assert.match(text, /与 M37 的读数一致 2\/2/);
  const file = join(runDir, 'results.jsonl');
  const first = readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(first.length, 4, '一行一个变异体');
  // 续跑：抓住 / 漏 / 打不上都是关于这份补丁的事实，不重放；只有回放无效的才重来
  text = '';
  assert.equal(await main(['mutants', 'replay', '--store', store, '--dir', runDir], (s) => (text += s)), 0);
  assert.match(text, /已回放过 4 个/);
  assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 4, '没有新增行');
  assert.equal(await main(['mutants', 'replay', '--store', join(dir, 'nowhere')], () => {}), 2);
  assert.equal(await main(['mutants', 'replay', '--store', store, '--id', 'nope'], () => {}), 2);
  assert.equal(await main(['mutants'], () => {}), 2);
});
