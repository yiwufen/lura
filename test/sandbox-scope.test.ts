import { delimiter, dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import type { NodeSpec } from '../src/nodespec/schema.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { graphNodePermissionMode, launchNode, setPlatformDialectOverride } from '../src/scheduler/process.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';
import { StudioSession } from '../src/studio/session.ts';
import { addWorktree, commitAll } from '../src/repo/worktree.ts';
import { registerArtifacts } from '../src/repo/artifacts/registry.ts';
import { materialize } from '../src/repo/artifacts/materialize.ts';
import { artifactsRef, revParse } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeFakeBin, makeSrcRepo, tmpRoot, writeDshHost } from './helpers.ts';
import type { TestContext } from 'node:test';

/**
 * 图节点权限边界（ADR-031 修订一）：Windows 上所有真实图节点经子进程 env
 * DSH_PERMISSION_MODE=danger-full-access 请求全权限，argv 省略 --add-dir；
 * 其他平台维持 --add-dir 白名单。独立图工坊无 workspace，不请求任何权限。
 * 全部桩级 / 单元级，零真模型；HOME / DSH_HOME 隔离。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

/** 文件节点先完成，混合输出节点因未提交而触发契约失败。 */
const GRAPH = `
graph: sandbox@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
  coder: { preset: coder@1.x, produces: [patch], consumes: [spec] }
edges:
  - { from: [requirement], to: coder }
`;

interface SpawnRecord {
  cwd: string;
  args: string[];
  permissionMode?: string;
}

/** 只记录参数和权限相关环境变量，文件交付成功，Git 交付因无提交而失败。 */
function installFakeDsh(t: TestContext, dump: string): string {
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  writeDshHost(root);
  makeFakeBin(bin, 'dsh', `
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(dump)}, JSON.stringify({
      cwd: process.cwd(), args: process.argv.slice(2), permissionMode: process.env.DSH_PERMISSION_MODE,
    }) + '\\n');
    fs.mkdirSync('.dsh-outputs', { recursive: true });
    fs.writeFileSync('.dsh-outputs/spec.md', 'spec');
  `);
  return bin;
}

/** 隔离 HOME / DSH_HOME（及 Windows 的 USERPROFILE）：真实路径只落在临时目录。 */
function isolateHomes(t: TestContext): { home: string; dshHome: string } {
  const home = tmpRoot(t);
  const dshHome = join(home, 'dsh');
  const keys = ['HOME', 'DSH_HOME', 'USERPROFILE'] as const;
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.HOME = home;
  process.env.DSH_HOME = dshHome;
  process.env.USERPROFILE = home;
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  return { home, dshHome };
}

test('sandbox: 假命令经真实启动路径保留多行参数与 worktree cwd', async t => {
  const cwd = tmpRoot(t);
  const dump = join(cwd, 'args.json');
  const bin = installFakeDsh(t, dump);
  const args = ['--add-dir', join(cwd, 'metadata dir'), '第一行\n第二行 含空格'];
  const result = await launchNode({ file: 'dsh', args }, {
    cwd, wallClockS: 10, env: { PATH: [bin, process.env.PATH].join(delimiter) },
  }).done;
  strictEqual(result.code, 0);
  const record: SpawnRecord = JSON.parse(readFileSync(dump, 'utf8'));
  deepStrictEqual(record.args, args);
  strictEqual(record.cwd, cwd);
});

test('sandbox: Windows 纯文件和混合输出节点都收到全权限，宿主不变，Git 缺提交仍失败', async t => {
  setPlatformDialectOverride('win32');
  t.after(() => setPlatformDialectOverride(undefined));
  const { home: root } = isolateHomes(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, dump);
  const oldPath = process.env.PATH;
  const oldMode = process.env.DSH_PERMISSION_MODE;
  delete process.env.DSH_PERMISSION_MODE;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldMode === undefined) delete process.env.DSH_PERMISSION_MODE;
    else process.env.DSH_PERMISSION_MODE = oldMode;
  });
  process.env.PATH = [bin, oldPath].join(delimiter);
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    task: '沙箱白名单',
    jobs: 1,
  });
  strictEqual(result.status, 'failed', '未提交 Git 输出不得交付');
  const records = readFileSync(dump, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as SpawnRecord);
  strictEqual(process.env.DSH_PERMISSION_MODE, undefined);
  strictEqual(records.length, 2);
  for (const [i, name] of ['requirement', 'coder'].entries()) {
    const record = records[i]!;
    strictEqual(dirname(record.cwd), join(proj.root, 'worktrees'));
    ok(record.cwd.includes(name));
    strictEqual(record.permissionMode, 'danger-full-access');
    ok(!record.args.includes('--add-dir') && !record.args.includes('--permission-mode'));
    ok(record.args.at(-1)?.includes('沙箱白名单'));
  }
});

test('sandbox unit: 黑盒与增强仅在非 Windows 平台为 Git 输出请求额外写根', t => {
  t.after(() => setPlatformDialectOverride(undefined));
  const jobText = '任务含空格\n下一行';
  const repoDir = join('a b', 'repo.git');
  const file = { channel: 'file', path: 'notes' } as const;
  const git = { channel: 'git' } as const;
  const cases: NodeSpec['outputs'][] = [{ file }, { git }, { file, git }, { git, another: git }];
  for (const platform of ['win32', 'linux', 'darwin'] as const) {
    setPlatformDialectOverride(platform);
    strictEqual(graphNodePermissionMode(), platform === 'win32' ? 'danger-full-access' : undefined);
    for (const profile of ['headless', 'orchestra-node'] as const) {
      for (const outputs of cases) {
        const exe = realNodeExecutable({ presetDir: join('templates', 'producer'), jobText, profile,
          overridePatch: 'model.yml', workspace: { spec: { outputs }, repoDir } });
        deepStrictEqual(exe.args, ['--profile', profile, '--patch', 'model.yml', '--patch',
          join('templates', 'producer', 'node.patch.yml'),
          ...(platform !== 'win32' && 'git' in outputs ? ['--add-dir', repoDir] : []), jobText]);
      }
    }
  }
});

test('sandbox: 独立图工坊真实 spawn——无 workspace 不提权（继承宿主权限，无 --add-dir）', async (t: TestContext) => {
  const homes = isolateHomes(t);
  setPlatformDialectOverride('win32');
  t.after(() => setPlatformDialectOverride(undefined));
  const dump = join(tmpRoot(t), 'studio-args.json');
  const bin = installFakeDsh(t, dump);
  const oldPath = process.env.PATH;
  t.after(() => { process.env.PATH = oldPath; });
  process.env.PATH = [bin, oldPath].join(delimiter);
  // 夹具注册表的 composer 是无 node.patch.yml 的定制副本；图工坊用随包 composer（用户层缺席 = 全部随包，ADR-036）
  const session = new StudioSession({
    id: 'st-sandbox',
    home: homes.home,
    registry: loadRegistry(join(tmpRoot(t), 'presets')),
    dshHome: homes.dshHome,
    fake: false,
  });
  const inherited = process.env.DSH_PERMISSION_MODE;
  await session.send('画一个图', { timeoutMs: 15_000 });
  strictEqual(process.env.DSH_PERMISSION_MODE, inherited);
  const record: SpawnRecord = JSON.parse(readFileSync(dump, 'utf8'));
  strictEqual(record.permissionMode, inherited, '独立图工坊不注入权限 env');
  strictEqual(record.args.indexOf('--permission-mode'), -1, '不使用 --permission-mode 旗标');
  strictEqual(record.args.indexOf('--add-dir'), -1, '独立图工坊不请求额外可写根');
  strictEqual(record.args[record.args.indexOf('--profile') + 1], 'headless');

  const before = session.turns();
  const first = tmpRoot(t);
  writeFileSync(join(first, process.platform === 'win32' ? 'dsh.cmd' : 'dsh'), '', { mode: 0o755 });
  const PATH = [first, bin, oldPath].join(delimiter);
  const exe = realNodeExecutable({ presetDir: homes.home, jobText: 'blocked' });
  throws(() => launchNode(exe, { cwd: homes.home, env: { PATH }, wallClockS: 10 }), /lura doctor/);
  process.env.PATH = PATH;
  await rejects(session.send('blocked'), /lura doctor/);
  strictEqual(session.turns(), before);
});

test('sandbox: 登记时刻即信任边界——registered 落盘后外部改写生产者分支，物化与登记 SHA 不漂移', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'app.js': 'function f() {}\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const log = new EventLog(join(proj.root, 'events.jsonl'));
  log.append({ type: 'run_started', run: 't1', graph: 'sandbox@1.0.0', base: proj.base as string });

  const wt = join(proj.root, 'worktrees', 't1-code-1');
  log.append({ type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 });
  await addWorktree(proj.repoDir, { path: wt, branch: 'run/t1/code-1', base: proj.base as string });
  log.append({ type: 'worktree_added', inst: 'code-1', path: wt, branch: 'run/t1/code-1' });
  writeFileSync(join(wt, 'app.js'), 'function f() { return 42; }\n');
  const report = join(wt, '.dsh-outputs', 'test-report.json');
  mkdirSync(join(wt, '.dsh-outputs'), { recursive: true });
  writeFileSync(report, '{"verdict":"pass"}\n');
  await commitAll(wt, 't1/coder#1: implement f()');

  const reg = await registerArtifacts(
    proj.repoDir,
    't1',
    [{ path: 'code-1/test-report.json', file: report }],
    { run: 't1', node: 'coder', inst: 'code-1', attempt: 1, preset: 'coder@0.1', inputs: [] },
  );
  log.append({
    type: 'registered',
    inst: 'code-1',
    commit: reg.commit,
    blobs: reg.blobs.filter((b) => b.p !== '.meta/code-1.json'),
  });

  // 外部改写：registered 落盘后生产者分支被 update-ref 指向他处
  const foreign = await revParse(proj.repoDir, proj.base as string);
  await git(['update-ref', 'refs/heads/run/t1/code-1', foreign], { gitDir: proj.repoDir });
  strictEqual(await revParse(proj.repoDir, 'run/t1/code-1'), foreign, '前置：外部改写生效');

  // 下游物化仍取登记制品（artifacts ref，非分支 tip）
  const consumerWt = join(proj.root, 'worktrees', 't1-test-1');
  await addWorktree(proj.repoDir, { path: consumerWt, branch: 'run/t1/test-1', base: foreign });
  const written = await materialize(proj.repoDir, artifactsRef('t1'), join(consumerWt, 'inputs'));
  ok(written.some((w) => w.p === 'code-1/test-report.json'));
  deepStrictEqual(JSON.parse(readFileSync(join(consumerWt, 'inputs', 'code-1', 'test-report.json'), 'utf8')), {
    verdict: 'pass',
  });

  // mainline / fold 推导仍取已登记 SHA
  const state = fold(log.readAll());
  strictEqual(state.registrations.get('t1/coder#0.1')?.commit, reg.commit);
  strictEqual(state.insts.get('code-1')?.phase, 'succeeded');
});
