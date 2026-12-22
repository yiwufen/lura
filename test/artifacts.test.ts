import { test } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject } from '../src/repo/project.ts';
import {
  assertTreePath,
  buildMetaJson,
  registerArtifacts,
} from '../src/repo/artifacts/registry.ts';
import { lsArtifacts, materialize, sortArtifactsByInst } from '../src/repo/artifacts/materialize.ts';
import { artifactsRef } from '../src/repo/refs.ts';
import { git, gitRaw } from '../src/repo/git.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

async function setup(t: TestContext) {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'src'), { 'base.txt': 'committed' });
  const proj = await initProject({
    home,
    slug: 'proj',
    source: { kind: 'local', path: src.path },
  });
  return { home, proj };
}

function artifact(t: TestContext, name: string, content: string): string {
  const dir = join(tmpRoot(t), 'artifacts');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

test('assertTreePath rejects traversal and absolute paths', () => {
  throws(() => assertTreePath(''));
  throws(() => assertTreePath('/abs'));
  throws(() => assertTreePath('../up'));
  throws(() => assertTreePath('a/../../b'));
  throws(() => assertTreePath('a//b'));
  throws(() => assertTreePath('back\\slash'));
  assertTreePath('.meta/coder.json');
  assertTreePath('test-report.json');
});

test('first registration starts from empty tree, second appends with parent chain', async (t) => {
  const { proj } = await setup(t);
  const f1 = artifact(t, 'spec.md', '# spec v1\n');
  const r1 = await registerArtifacts(
    proj.repoDir,
    'r1',
    [{ path: 'req-1/spec.md', file: f1 }],
    { run: 'r1', node: 'req', inst: 'req-1', attempt: 1 },
  );
  strictEqual(r1.blobs.length, 2, 'includes .meta');
  deepStrictEqual(
    r1.blobs.map((b) => b.p).sort(),
    ['.meta/req-1.json', 'req-1/spec.md'],
  );

  const f2 = artifact(t, 'test-report.json', '{"verdict":"pass"}\n');
  const r2 = await registerArtifacts(
    proj.repoDir,
    'r1',
    [{ path: 'coder-1/test-report.json', file: f2 }],
    { run: 'r1', node: 'coder', inst: 'coder-1', attempt: 1 },
  );

  // parent 链与 append-only：两登两 commit，第二登的 parent = 第一登
  const count = await git(['rev-list', '--count', artifactsRef('r1')], {
    gitDir: proj.repoDir,
  });
  strictEqual(count, '2');
  const parent = await git(['rev-parse', `${r2.commit}^`], { gitDir: proj.repoDir });
  strictEqual(parent, r1.commit);

  // 不可变：spec.md 在 tip 仍是 v1 的 blob
  const sha = r1.blobs.find((b) => b.p === 'req-1/spec.md')?.sha;
  const { stdout: specOut } = await gitRaw(['cat-file', 'blob', sha as string], {
    gitDir: proj.repoDir,
  });
  strictEqual(String(specOut), '# spec v1\n');
  // 树内容累计（append-only）
  const names = (await lsArtifacts(proj.repoDir, artifactsRef('r1'))).map((i) => i.path);
  deepStrictEqual(names.sort(), ['.meta/coder-1.json', '.meta/req-1.json', 'coder-1/test-report.json', 'req-1/spec.md']);
});

test('meta provenance lands in tree, written by runtime', async (t) => {
  const { proj } = await setup(t);
  const f = artifact(t, 'spec.md', 'content\n');
  await registerArtifacts(
    proj.repoDir,
    'r1',
    [{ path: 'req-1/spec.md', file: f }],
    { run: 'r1', node: 'req', inst: 'req-1', attempt: 1, preset: 'req-analyst@0.1', inputs: [] },
  );
  const { stdout } = await gitRaw(['show', `${artifactsRef('r1')}:.meta/req-1.json`], {
    gitDir: proj.repoDir,
  });
  const meta = String(stdout);
  const parsed = JSON.parse(meta) as Record<string, unknown>;
  strictEqual(parsed.run, 'r1');
  strictEqual(parsed.node, 'req');
  strictEqual(parsed.inst, 'req-1');
  strictEqual(parsed.attempt, 1);
  strictEqual(parsed.preset, 'req-analyst@0.1');
  strictEqual(meta, buildMetaJson({ run: 'r1', node: 'req', inst: 'req-1', attempt: 1, preset: 'req-analyst@0.1', inputs: [] }));
});

test('registration refuses invalid tree paths, foreign namespaces and empty batches', async (t) => {
  const { proj } = await setup(t);
  const f = artifact(t, 'x.md', 'x');
  await rejects(
    registerArtifacts(proj.repoDir, 'r1', [{ path: 'coder-1/../evil', file: f }], {
      run: 'r1',
      node: 'coder',
      inst: 'coder-1',
      attempt: 1,
    }),
    /invalid artifact tree path/,
  );
  await rejects(
    registerArtifacts(proj.repoDir, 'r1', [{ path: '/abs', file: f }], {
      run: 'r1',
      node: 'coder',
      inst: 'coder-1',
      attempt: 1,
    }),
    /invalid artifact tree path/,
  );
  // 跨命名空间：条目必须落在登记实例的 <inst>/ 下（design §8.3 单写者不变量）
  await rejects(
    registerArtifacts(proj.repoDir, 'r1', [{ path: 'other-1/x.md', file: f }], {
      run: 'r1',
      node: 'coder',
      inst: 'coder-1',
      attempt: 1,
    }),
    /must be namespaced under 'coder-1\/'/,
  );
  await rejects(
    registerArtifacts(proj.repoDir, 'r1', [], { run: 'r1', node: 'coder', inst: 'coder-1', attempt: 1 }),
    /no artifacts to register/,
  );
  // 失败的登记没有留下 ref
  const { refExists } = await import('../src/repo/refs.ts');
  strictEqual(await refExists(proj.repoDir, artifactsRef('r1')), false);
});

test('update-ref compare-and-swap rejects stale oldvalue (spike conclusion)', async (t) => {
  const { proj } = await setup(t);
  const f = artifact(t, 'x.md', 'x');
  const r = await registerArtifacts(
    proj.repoDir,
    'r1',
    [{ path: 'req-1/x.md', file: f }],
    { run: 'r1', node: 'req', inst: 'req-1', attempt: 1 },
  );
  // 假旧值（全零 = “必须不存在”）在 ref 已存在时被拒：append-only 不被覆盖
  await rejects(
    git(['update-ref', artifactsRef('r1'), r.commit, '0'.repeat(40)], {
      gitDir: proj.repoDir,
    }),
  );
  const tip = await git(['rev-parse', artifactsRef('r1')], { gitDir: proj.repoDir });
  strictEqual(tip, r.commit);
});

test('round-trip: materialize reproduces registered bytes', async (t) => {
  const { proj } = await setup(t);
  const binary = new Uint8Array([0, 159, 146, 150, 255, 10]);
  const dir = join(tmpRoot(t), 'src-artifacts');
  mkdirSync(dir, { recursive: true });
  const textFile = join(dir, 'spec.md');
  writeFileSync(textFile, 'spec body\n');
  const binFile = join(dir, 'blob.bin');
  writeFileSync(binFile, binary);

  await registerArtifacts(
    proj.repoDir,
    'r1',
    [
      { path: 'req-1/spec.md', file: textFile },
      { path: 'req-1/nested/blob.bin', file: binFile },
    ],
    { run: 'r1', node: 'req', inst: 'req-1', attempt: 1 },
  );

  const dest = join(tmpRoot(t), 'inputs');
  const written = await materialize(proj.repoDir, artifactsRef('r1'), dest);
  deepStrictEqual(written.map((w) => w.p).sort(), [
    '.meta/req-1.json',
    'req-1/nested/blob.bin',
    'req-1/spec.md',
  ]);
  const { readFileSync } = await import('node:fs');
  strictEqual(readFileSync(join(dest, 'req-1', 'spec.md'), 'utf8'), 'spec body\n');
  deepStrictEqual(
    new Uint8Array(readFileSync(join(dest, 'req-1', 'nested', 'blob.bin'))),
    binary,
  );

  // 按 path 子集物化
  const dest2 = join(tmpRoot(t), 'inputs2');
  const w2 = await materialize(proj.repoDir, artifactsRef('r1'), dest2, {
    paths: ['req-1/spec.md'],
  });
  deepStrictEqual(w2, [written.find((w) => w.p === 'req-1/spec.md')]);
});

test('sortArtifactsByInst：按实例派发序排列，未知实例殿后、组内原序不变', () => {
  const items = [
    { path: 'arch-1/approach.md' },
    { path: 'arch-1/arch.yml' },
    { path: '.meta/arch-1.json' },
    { path: 'req-1/spec.md' },
    { path: 'zzz-1/x.md' },
  ];
  deepStrictEqual(
    sortArtifactsByInst(items, ['req-1', 'arch-1']).map((i) => i.path),
    ['req-1/spec.md', 'arch-1/approach.md', 'arch-1/arch.yml', '.meta/arch-1.json', 'zzz-1/x.md'],
  );
});
