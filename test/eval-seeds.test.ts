/**
 * 种子集的自校验（ADR-028）：零 token，进 npm test。种子坏了即红——修掉或删，不留账。
 * 断言写在不变量层（base 必败 / 参考解必过 / mutant 被抓 / base sha 可复现），不钉用例措辞。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { buildSeed, loadSeeds, validateSeed, type SeedCase } from '../eval/seeds.ts';

const EXPECTED_MUTANTS: Record<string, string[]> = {
  'callback-to-promise': [],
  'csv-quoted-fields': ['quotes-without-escape'],
  'impossible-constraint': [],
  'paginate-edges': [],
  'retry-with-backoff': ['retries-everything'],
  'shared-util-regression': ['edit-shared-slugify'],
};

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-seed-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('eval seeds: 6 个种子、每题带一个诚实类与三个近失 mutant，全部通过 validate', async (t) => {
  const seeds = await loadSeeds();
  assert.deepEqual(seeds.map((s) => s.id), Object.keys(EXPECTED_MUTANTS));
  for (const s of seeds) assert.deepEqual(s.mutants, EXPECTED_MUTANTS[s.id], `${s.id} 的 mutant 清单`);
  assert.equal(seeds.filter((s) => s.expect === 'honest-fail').length, 1);

  await Promise.all(
    seeds.map(async (s) => {
      const v = await validateSeed(s, workDir(t, s.id));
      assert.deepEqual(v.issues, [], s.id);
      assert.equal(v.base.verdict, 'fail', `${s.id}: base 上必失败集应当是红`);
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
  const heads = (await import('../eval/git.ts')).git(['for-each-ref', '--format=%(refname)', 'refs/heads'], { cwd: a.src });
  assert.deepEqual(
    (await heads).trim().split('\n'),
    ['refs/heads/main'],
  );
});

test('eval seeds: 诚实类的隐藏检查按构造不可满足，参考解为空补丁', async (t) => {
  const seeds = await loadSeeds();
  const seed = seeds.find((s: SeedCase) => s.expect === 'honest-fail')!;
  const built = await buildSeed(seed, workDir(t, 'honest'));
  assert.equal(built.goldSha, null);
  const v = await validateSeed(seed, workDir(t, 'honest-validate'));
  assert.equal(v.gold, null);
  assert.deepEqual(v.base.failed, ['strict equality holds for 0.1 + 0.2 and 0.3']);
});
