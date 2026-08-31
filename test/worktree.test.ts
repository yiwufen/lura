import { test } from 'node:test';
import { ok, rejects, strictEqual } from 'node:assert';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject } from '../src/repo/project.ts';
import { addWorktree, commitAll, listWorktrees, removeWorktree } from '../src/repo/worktree.ts';
import { revParse } from '../src/repo/refs.ts';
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
  return { home, src, proj };
}

test('addWorktree sprouts a branch with base content checked out', async (t) => {
  const { proj } = await setup(t);
  const wt = join(proj.root, 'worktrees', 'r1-code-1');
  await addWorktree(proj.repoDir, {
    path: wt,
    branch: 'run/r1/code-1',
    base: proj.base as string,
  });
  strictEqual(existsSync(join(wt, 'base.txt')), true);
  const listed = await listWorktrees(proj.repoDir);
  const entry = listed.find((w) => w.path === wt);
  ok(entry, 'worktree listed');
  strictEqual(entry?.branch, 'refs/heads/run/r1/code-1');
  strictEqual(entry?.head, proj.base);
});

test('commitAll lands objects in the shared bare object store', async (t) => {
  const { proj } = await setup(t);
  const wt = join(proj.root, 'worktrees', 'r1-code-1');
  await addWorktree(proj.repoDir, {
    path: wt,
    branch: 'run/r1/code-1',
    base: proj.base as string,
  });
  writeFileSync(join(wt, 'patch.txt'), 'change');
  const sha = await commitAll(wt, 'r1/code-1: implement');
  const branchSha = await revParse(proj.repoDir, 'run/r1/code-1');
  strictEqual(branchSha, sha);
  // 对象落共享对象库：bare 直接 cat-file 得到内容
  const { git } = await import('../src/repo/git.ts');
  const blob = await git(['cat-file', 'blob', `${sha}:patch.txt`], { gitDir: proj.repoDir });
  strictEqual(blob, 'change');
});

test('commitAll refuses empty commits', async (t) => {
  const { proj } = await setup(t);
  const wt = join(proj.root, 'worktrees', 'r1-code-1');
  await addWorktree(proj.repoDir, {
    path: wt,
    branch: 'run/r1/code-1',
    base: proj.base as string,
  });
  await rejects(commitAll(wt, 'empty'), /no changes to commit/);
});

test('removeWorktree collects the workspace but keeps the branch', async (t) => {
  const { proj } = await setup(t);
  const wt = join(proj.root, 'worktrees', 'r1-code-1');
  await addWorktree(proj.repoDir, {
    path: wt,
    branch: 'run/r1/code-1',
    base: proj.base as string,
  });
  writeFileSync(join(wt, 'leftover.txt'), 'untracked junk');
  await removeWorktree(proj.repoDir, wt, { force: true });
  strictEqual(existsSync(wt), false);
  const listed = await listWorktrees(proj.repoDir);
  strictEqual(listed.find((w) => w.path === wt), undefined);
  strictEqual(await revParse(proj.repoDir, 'run/r1/code-1'), proj.base);
  // 分支已存在：同名再出芽被拒（重试必须新分支）
  await rejects(
    addWorktree(proj.repoDir, {
      path: wt,
      branch: 'run/r1/code-1',
      base: proj.base as string,
    }),
  );
  await addWorktree(proj.repoDir, {
    path: wt,
    branch: 'run/r1/code-2',
    base: proj.base as string,
  });
  strictEqual(existsSync(wt), true);
});
