import { test } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifySource, initProject, slugFromSource } from '../src/repo/project.ts';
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

// ADR-021：源形态判定单一咽喉（CLI init 与 web POST /api/projects 共用执法点）
test('classifySource：前缀白名单内即 URL 形态，其余回落本地路径', () => {
  for (const u of [
    'https://github.com/u/r.git',
    'http://insecure.example/r',
    'git@github.com:u/r.git',
    'ssh://git@github.com/u/r',
    'file:///srv/repos/r',
  ]) {
    const cls = classifySource(u);
    ok('form' in cls && cls.form.kind === 'url', `${u} 应判 URL 形态：${JSON.stringify(cls)}`);
    if ('form' in cls && cls.form.kind === 'url') strictEqual(cls.form.url, u);
  }
  // 白名单外一律本地路径（ext:: 等任意命令 transport 结构性排除，由本地源校验诚实失败）
  const local = classifySource('/abs/path');
  ok('form' in local && local.form.kind === 'local');
  if ('form' in local && local.form.kind === 'local') strictEqual(local.form.path, '/abs/path');
  const ext = classifySource('ext::sh -c touch /tmp/pwn');
  ok('form' in ext && ext.form.kind === 'local', 'ext:: 不在白名单 = 本地路径回落');
});

test('classifySource：内嵌凭据 URL 拒绝（明文不入镜像 remote 配置）；端口/裸 user 不误伤', () => {
  for (const bad of [
    'https://user:token@github.com/u/r.git',
    'http://oauth2:SECRET@gitlab.example/group/r',
  ]) {
    ok(!('form' in classifySource(bad)), `${bad} 应拒：${JSON.stringify(classifySource(bad))}`);
  }
  // 端口号与 user@host（无密码）是合法形态，不得被凭据正则误伤
  for (const good of ['https://host:8443/r.git', 'ssh://git@github.com/u/r', 'git@github.com:u/r.git']) {
    const cls = classifySource(good);
    ok('form' in cls && cls.form.kind === 'url', `${good} 不应误伤：${JSON.stringify(cls)}`);
  }
});

test('classifySource：authority 用户/主机段横杠开头拒绝（ssh 选项注入形态）', () => {
  for (const bad of [
    'ssh://-oProxyCommand=touch@x/repo',
    'ssh://git@-evilhost/repo',
    'git@-evil:repo',
  ]) {
    ok(!('form' in classifySource(bad)), `${bad} 应拒：${JSON.stringify(classifySource(bad))}`);
  }
  // 路径段含横杠是常态，不受影响
  const goodUrl = classifySource('https://host/my-repo-name.git');
  ok('form' in goodUrl && goodUrl.form.kind === 'url');
});
