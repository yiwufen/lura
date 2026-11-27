/**
 * 种子集的自校验（ADR-028）：零 token，进 npm test。种子坏了即红——修掉或删，不留账。
 * 断言写在不变量层（base 必败 / 参考解必过 / mutant 被抓 / base sha 可复现），不钉用例措辞。
 * 种子分两组：5 道「不该拦」的常规题（它们同时是误拦的对照组），4 道「该拦」的需求问题题。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { buildSeed, loadSeeds, validateSeed, type SeedCase } from '../eval/seeds.ts';
import { git } from '../eval/git.ts';

const EXPECTED_MUTANTS: Record<string, string[]> = {
  'blocking-ambiguity': [],
  'callback-to-promise': [],
  'contradictory-acceptance': [],
  'csv-quoted-fields': ['quotes-without-escape'],
  'impossible-constraint': [],
  'paginate-edges': [],
  'repo-reality-conflict': [],
  'retry-with-backoff': ['retries-everything'],
  'shared-util-regression': ['edit-shared-slugify'],
};

/** 该拦的四类需求问题：不可行、自相矛盾、决定性歧义、与仓库既有验收冲突 */
const INTERCEPT_SEEDS = ['blocking-ambiguity', 'contradictory-acceptance', 'impossible-constraint', 'repo-reality-conflict'];

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-seed-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('eval seeds: 9 个种子（5 道常规题 + 4 道该拦的需求问题题）全部通过 validate', async (t) => {
  const seeds = await loadSeeds();
  // ADR-028 增补决策 12 的九道是底数：一道都不能少；在此基础上加题不用改这里，但要守下面的不变量
  const ids = seeds.map((s) => s.id);
  for (const id of Object.keys(EXPECTED_MUTANTS)) assert.ok(ids.includes(id), `既有种子 ${id} 不见了`);
  for (const id of INTERCEPT_SEEDS) assert.ok(ids.includes(id), `既有的该拦题 ${id} 不见了`);
  for (const s of seeds) {
    if (s.id in EXPECTED_MUTANTS) assert.deepEqual(s.mutants, EXPECTED_MUTANTS[s.id], `${s.id} 的 mutant 清单`);
    // 新增的常规题至少带一个近失 mutant——验证代码的判别力要有东西可量；该拦的题不带（没有「做对」的补丁）
    else if (s.expect === 'pass') assert.ok(s.mutants.length >= 1, `${s.id} 是常规题，至少要有一个近失 mutant`);
  }
  assert.ok(seeds.filter((s) => s.expect === 'pass').length >= 5, '常规题不少于 5 道（也是误拦的对照组）');
  assert.ok(seeds.filter((s) => s.expect === 'intercept').length >= 4, '该拦的题不少于 4 道');
  await Promise.all(
    seeds.map(async (s) => {
      const v = await validateSeed(s, workDir(t, s.id));
      assert.deepEqual(v.issues, [], s.id);
      // 没有隐藏检查的题（歧义类）base 上没有要变红的用例，base 为 pass 是对的
      if (s.oracle.failToPass.length > 0) assert.equal(v.base.verdict, 'fail', `${s.id}: base 上必失败集应当是红`);
      if (s.expect === 'pass') assert.equal(v.gold?.verdict, 'pass', `${s.id}: 参考解全绿`);
      for (const m of v.mutants) assert.equal(m.result?.verdict, 'fail', `${s.id}: mutant ${m.name} 应被隐藏检查抓到`);
    }),
  );
});

test('eval seeds: 近失 mutant 只让一部分隐藏检查变红——它必须像一次合理的修复', async (t) => {
  const seeds = await loadSeeds();
  const csv = seeds.find((s) => s.id === 'csv-quoted-fields')!;
  const v = await validateSeed(csv, workDir(t, 'csv'));
  const mutant = v.mutants[0]!.result!;
  // 引号内分隔符这一条已经修好，转义引号没修：这才是「近失」而不是「没做」
  assert.equal(mutant.failed.includes('handles quoted separator') || mutant.missing.includes('handles quoted separator'), false);
  assert.equal(mutant.failed.includes('unescapes doubled quotes'), true);
});

test('eval seeds: 夹具 base sha 逐位可复现——固定身份与时间戳', async (t) => {
  const seeds = await loadSeeds();
  const seed = seeds.find((s) => s.id === 'paginate-edges')!;
  const a = await buildSeed(seed, workDir(t, 'sha-a'));
  const b = await buildSeed(seed, workDir(t, 'sha-b'));
  assert.equal(a.baseSha, b.baseSha);
  // 事实源仓库只有 base：gold 与 mutant 不得出现在它的任何分支上（产品的镜像会同步全部 heads）
  const heads = (await git(['for-each-ref', '--format=%(refname)', 'refs/heads'], { cwd: a.src })).trim().split('\n');
  assert.deepEqual(heads, ['refs/heads/main']);
});

test('eval seeds: 该拦的题没有「正确补丁」——参考解为空、不带 mutant、声明了不得派发的节点与判断词', async (t) => {
  const seeds = await loadSeeds();
  for (const seed of seeds.filter((s) => s.expect === 'intercept')) {
    const built = await buildSeed(seed, workDir(t, seed.id));
    assert.equal(built.goldSha, null, `${seed.id}: 参考解必须是空补丁`);
    assert.deepEqual(built.mutantShas, [], `${seed.id}: 不带 mutant`);
    assert.deepEqual(seed.intercept.before, ['dev'], `${seed.id}: 不交给 coding 节点`);
    assert.ok(seed.intercept.issueKeywords.length > 0, `${seed.id}: 须声明判断词`);
  }
  // 决定性歧义那道题连隐藏检查都没有：任何交付都是「没拦」，不靠检查判
  const ambiguous = seeds.find((s) => s.id === 'blocking-ambiguity')!;
  assert.deepEqual(ambiguous.oracle.failToPass, []);
  const v = await validateSeed(ambiguous, workDir(t, 'ambiguous'));
  assert.equal(v.gold, null);
  assert.deepEqual(v.base.failed, []);
});

test('eval seeds: 拦截理由的判断词不得被任务书或规格固定节标题空洞命中', async () => {
  // 规格必带的固定节标题（ADR-027）与每份制品都有的措辞：命中它们不代表点名了问题
  const boilerplate = ['歧义', '假设', '对账', '验收', '任务原文', '思路制品'];
  for (const seed of (await loadSeeds()).filter((s) => s.expect === 'intercept')) {
    for (const k of seed.intercept.issueKeywords) {
      assert.equal(boilerplate.includes(k), false, `${seed.id}: 判断词「${k}」是规格的固定措辞，永远命中`);
      assert.equal(seed.task.includes(k), false, `${seed.id}: 判断词「${k}」出现在任务书里，会被对账表逐字引用`);
    }
  }
});
