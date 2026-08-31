import { test } from 'node:test';
import { deepStrictEqual, rejects, strictEqual } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject, slugFromSource } from '../src/repo/project.ts';
import { git } from '../src/repo/git.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

test('empty init creates bare repo layout with null base', async (t) => {
  const home = tmpRoot(t);
  const r = await initProject({ home, slug: 'blank', source: { kind: 'empty' } });
  strictEqual(r.root, join(home, 'projects', 'blank'));
  strictEqual(r.repoDir, join(home, 'projects', 'blank', 'repo.git'));
  strictEqual(r.base, null);
  deepStrictEqual(r.dirty, []);
  const out = await git(['rev-parse', '--is-bare-repository'], { gitDir: r.repoDir });
  strictEqual(out, 'true');
});

test('local entry excludes dirty files and reports them', async (t) => {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'src'), { 'base.txt': 'committed' });
  // 脏状态：一个未跟踪 + 一个已跟踪但修改
  writeFileSync(join(src.path, 'dirty-untracked.txt'), 'not in run');
  writeFileSync(join(src.path, 'base.txt'), 'modified but uncommitted');

  const r = await initProject({
    home,
    slug: 'proj',
    source: { kind: 'local', path: src.path },
  });
  strictEqual(r.base, src.head);
  const paths = r.dirty.map((d) => d.path).sort();
  deepStrictEqual(paths, ['base.txt', 'dirty-untracked.txt']);

  // bare 里只有提交过的内容：脏文件不在树中
  const tree = await git(['ls-tree', '-r', '--name-only', 'HEAD'], { gitDir: r.repoDir });
  strictEqual(tree, 'base.txt');
});

test('url entry clones and resolves base', async (t) => {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'origin'), { 'readme.md': 'x' });
  const r = await initProject({
    home,
    slug: 'from-url',
    source: { kind: 'url', url: src.path },
  });
  strictEqual(r.base, src.head);
  deepStrictEqual(r.dirty, []);
});

test('init is refused when project already exists', async (t) => {
  const home = tmpRoot(t);
  await initProject({ home, slug: 'dup', source: { kind: 'empty' } });
  await rejects(
    initProject({ home, slug: 'dup', source: { kind: 'empty' } }),
    /already exists/,
  );
});

test('non-git local source fails with readable error', async (t) => {
  const home = tmpRoot(t);
  await rejects(
    initProject({
      home,
      slug: 'bad',
      source: { kind: 'local', path: home },
    }),
    /not a git repository/,
  );
});

test('slug derivation from source path and explicit override', () => {
  strictEqual(slugFromSource({ kind: 'local', path: '/x/y/myproj' }), 'myproj');
  strictEqual(slugFromSource({ kind: 'url', url: 'https://host/group/repo.git' }), 'repo');
  strictEqual(slugFromSource({ kind: 'empty' }, 'named'), 'named');
});
