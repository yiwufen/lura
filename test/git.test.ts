import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { join } from 'node:path';
import { git, gitBuffer, gitOk, gitVersion, GitError } from '../src/repo/git.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

test('gitVersion returns a dotted version at or above 2.34', async () => {
  const v = await gitVersion();
  // git for windows 版本形如 2.46.0.windows.1——非数字段（windows）不入对账
  const parts = v.split('.').map((n) => Number.parseInt(n, 10)).filter((n) => Number.isFinite(n));
  ok(parts.length >= 2 && parts.every((n) => Number.isFinite(n)), `unexpected: ${v}`);
  ok(parts[0] > 2 || (parts[0] === 2 && parts[1] >= 34), `git too old: ${v}`);
});

test('GitError carries args, exit code and stderr', async (t) => {
  const root = tmpRoot(t);
  const src = await makeSrcRepo(join(root, 'src'), { 'a.txt': 'a' });
  let caught: unknown;
  try {
    await git(['rev-parse', 'HEAD~1'], { cwd: src.path, env: { GIT_CONFIG_NOSYSTEM: '1' } });
  } catch (e) {
    caught = e;
  }
  ok(caught instanceof GitError, 'should throw GitError');
  const err = caught as GitError;
  strictEqual(err.code, 128);
  ok(err.stderr.length > 0, 'stderr preserved');
  ok(err.args.includes('rev-parse'), 'args preserved');
  ok(err.message.includes('rev-parse'), 'message names the command');
});

test('gitOk swallows failure and returns false', async () => {
  strictEqual(await gitOk(['--version']), true);
  strictEqual(await gitOk(['rev-parse', '--verify', 'refs/heads/no-such-ref']), false);
});

test('git returns trimmed utf8 stdout; gitBuffer returns bytes', async (t) => {
  const root = tmpRoot(t);
  const src = await makeSrcRepo(root + '/src', { 'a.txt': 'hello\n' });
  const out = await git(['cat-file', 'blob', 'HEAD:a.txt'], { cwd: src.path });
  strictEqual(out, 'hello');
  const buf = await gitBuffer(['cat-file', 'blob', 'HEAD:a.txt'], { cwd: src.path });
  strictEqual(new TextDecoder().decode(buf), 'hello\n');
});
