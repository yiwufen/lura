/**
 * 跑树里代码的隔离（E0 gate ⑤ 的机制保证）：验证代码、隐藏测试、依赖的安装脚本与构建都是模型或仓库写的代码，
 * 评估器派生的这些进程一律把 HOME / DSH_HOME 重定向到工作目录——真实的 ~/.dsh 与 ~/.dsh-orchestra 够不着。
 * 来历：E1 里验证代码在树里跑仓库自己的测试套件，套件里跑 `presets install` 又不隔离 DSH_HOME 的用例，把真实的 profile 重链到了临时目录。
 * 探针写的都是独一份的标记路径：万一隔离退化，也只会在外面留下一个可清理的标记，不碰真实的 profile。
 */
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixtureEnv, git } from '../eval/git.ts';
import { prepareTree, REPLAY_HOME } from '../eval/env.ts';
import { judge } from '../eval/oracle.ts';
import { replayFile } from '../eval/replay.ts';

const MARK = 'eval-replay-env-probe';
/** 评估器进程自己的 TMPDIR（没设就不该出现在子进程的环境里） */
const tmpdirSeen = process.env.TMPDIR === undefined ? {} : { TMPDIR: process.env.TMPDIR };

/** 往两处 home 各写一个标记，并把它看到的路径记在树里 */
const PROBE = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
const { HOME, DSH_HOME, TMPDIR, USERPROFILE } = process.env;
test('env-probe', () => {
  mkdirSync(join(DSH_HOME, '${MARK}'), { recursive: true });
  writeFileSync(join(DSH_HOME, '${MARK}', 'dsh'), '');
  writeFileSync(join(HOME, '${MARK}'), '');
  writeFileSync('seen.json', JSON.stringify({ HOME, DSH_HOME, homedir: homedir(), ...(TMPDIR === undefined ? {} : { TMPDIR }), ...(process.platform === 'win32' ? { USERPROFILE } : {}) }));
  assert.ok(true);
});
`;

function workDir(t: TestContext, tag: string): string {
  const dir = mkdtempSync(join(tmpdir(), `m38-replay-${tag}-`));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 评估器进程自己的两处 home；隔离退化时探针的标记会落在这里，收尾时清掉 */
function ownHomes(t: TestContext): { HOME: string; DSH_HOME: string } {
  const ownHome = process.env.HOME ?? homedir();
  const own = { HOME: ownHome, DSH_HOME: process.env.DSH_HOME ?? join(ownHome, '.dsh') };
  t.after(() => {
    const profile = process.platform === 'win32' && process.env.USERPROFILE !== undefined ? [join(process.env.USERPROFILE, MARK)] : [];
    for (const p of [join(own.DSH_HOME, MARK), join(own.HOME, MARK), ...profile]) rmSync(p, { recursive: true, force: true });
  });
  return own;
}

function assertNowhere(own: { HOME: string; DSH_HOME: string }): void {
  assert.equal(existsSync(join(own.DSH_HOME, MARK)), false, `评估器进程自己的 DSH_HOME 被写了：${own.DSH_HOME}`);
  assert.equal(existsSync(join(own.HOME, MARK)), false, `评估器进程自己的 HOME 被写了：${own.HOME}`);
  if (process.platform === 'win32') {
    assert.equal(existsSync(join(process.env.USERPROFILE!, MARK)), false, `评估器进程自己的 USERPROFILE 被写了：${process.env.USERPROFILE}`);
  }
}

test('eval replay: 验证代码回放时 HOME / DSH_HOME 都在工作目录的隔离 home 里、TMPDIR 原样——写进去的东西落在那儿，不在检出树里', async (t) => {
  const own = ownHomes(t);
  const dir = workDir(t, 'replay');
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  writeFileSync(join(tree, 'probe.test.mjs'), PROBE);
  const home = join(dir, 'work');
  const r = await replayFile(tree, 'probe.test.mjs', { home });
  assert.equal(r.outcome, 'pass');
  const isolated = join(home, REPLAY_HOME);
  // TMPDIR 不重定向：结果目录路径很深，拿它当临时目录会让控制套接字的路径超过 Linux 的上限
  assert.deepEqual(JSON.parse(readFileSync(join(tree, 'seen.json'), 'utf8')), {
    HOME: isolated,
    DSH_HOME: join(isolated, 'dsh'),
    homedir: isolated,
    ...tmpdirSeen,
    ...(process.platform === 'win32' ? { USERPROFILE: isolated } : {}),
  });
  for (const rel of [MARK, join('dsh', MARK, 'dsh')]) assert.equal(existsSync(join(isolated, rel)), true, `隔离 home 里应有 ${rel}`);
  assert.equal(existsSync(join(tree, REPLAY_HOME)), false, '隔离 home 不落在检出树里面（验证代码里有看变更面的用例）');
  assertNowhere(own);
});

test('eval replay: 不给落点时隔离 home 取检出树的上一级', async (t) => {
  const own = ownHomes(t);
  const dir = workDir(t, 'default-home');
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  writeFileSync(join(tree, 'probe.test.mjs'), PROBE);
  assert.equal((await replayFile(tree, 'probe.test.mjs')).outcome, 'pass');
  const seen = JSON.parse(readFileSync(join(tree, 'seen.json'), 'utf8'));
  assert.equal(seen.HOME, join(dir, REPLAY_HOME));
  assert.equal(seen.homedir, join(dir, REPLAY_HOME));
  assertNowhere(own);
});

test('eval env: 装配（依赖的安装脚本与构建）也在隔离 home 里跑', async (t) => {
  const own = ownHomes(t);
  const dir = workDir(t, 'prep');
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  const record = "require('node:fs').writeFileSync('seen.json', JSON.stringify({ HOME: process.env.HOME, DSH_HOME: process.env.DSH_HOME, homedir: require('node:os').homedir(), ...(process.env.TMPDIR === undefined ? {} : { TMPDIR: process.env.TMPDIR }), ...(process.platform === 'win32' ? { USERPROFILE: process.env.USERPROFILE } : {}) }))";
  writeFileSync(join(tree, 'package.json'), JSON.stringify({ name: 'x', private: true, scripts: { build: `node -e "${record}"` } }));
  const cache = join(dir, 'cache');
  const prep = await prepareTree(tree, cache);
  assert.equal(prep.ok, true);
  assert.deepEqual(JSON.parse(readFileSync(join(tree, 'seen.json'), 'utf8')), {
    HOME: join(cache, REPLAY_HOME),
    DSH_HOME: join(cache, REPLAY_HOME, 'dsh'),
    homedir: join(cache, REPLAY_HOME),
    ...tmpdirSeen,
    ...(process.platform === 'win32' ? { USERPROFILE: join(cache, REPLAY_HOME) } : {}),
  });
  assertNowhere(own);
});

test('eval oracle: 隐藏检查在交付树里跑，同样够不着真实的 home', async (t) => {
  const own = ownHomes(t);
  const dir = workDir(t, 'oracle');
  const src = join(dir, 'src');
  mkdirSync(src);
  writeFileSync(join(src, 'probe.test.mjs'), PROBE);
  await git(['init', '--quiet', '--initial-branch=main', src], { env: fixtureEnv() });
  await git(['add', '-A'], { cwd: src, env: fixtureEnv() });
  await git(['commit', '--quiet', '-m', 'delivery'], { cwd: src, env: fixtureEnv() });
  const sha = (await git(['rev-parse', 'HEAD'], { cwd: src })).trim();
  const work = join(dir, 'work');
  mkdirSync(work);
  const r = await judge({
    repoDir: src,
    sha,
    spec: { test: [process.execPath, '--test', '--test-reporter=tap', 'probe.test.mjs'], failToPass: ['env-probe'], passToPass: [] },
    tree: join(work, 'tree'),
  });
  assert.equal(r.verdict, 'pass');
  const seen = JSON.parse(readFileSync(join(work, 'tree', 'seen.json'), 'utf8'));
  assert.equal(seen.HOME, join(work, REPLAY_HOME));
  assert.equal(seen.homedir, join(work, REPLAY_HOME));
  if (process.platform === 'win32') assert.equal(seen.USERPROFILE, join(work, REPLAY_HOME));
  assertNowhere(own);
});
