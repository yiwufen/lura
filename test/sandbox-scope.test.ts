import { delimiter, dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import type { NodeSpec } from '../src/nodespec/schema.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { launchNode } from '../src/scheduler/process.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';
import { addWorktree, commitAll } from '../src/repo/worktree.ts';
import { registerArtifacts } from '../src/repo/artifacts/registry.ts';
import { materialize } from '../src/repo/artifacts/materialize.ts';
import { artifactsRef, revParse } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeFakeBin, makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/**
 * git 信道节点文件沙箱收敛（§8.5-1 翻案后记）：dsh 0.2.2 --add-dir → additionalWritableRoots
 * 精确白名单（session cwd + repoDir），DSH_PERMISSION_MODE=danger-full-access 注入废止。
 * 全部 FAKE 桩级 / 单元级，零真模型。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

/** 双根图：requirement（file 信道）+ coder（git 信道）——同一 spawn 路径按输出信道分化 */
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
  permissionKeys: string[];
}

/** 只记录参数和权限相关环境变量名，文件交付成功，Git 交付因无提交而失败。 */
function installFakeDsh(t: TestContext, dump: string): string {
  const bin = join(tmpRoot(t), 'bin');
  makeFakeBin(bin, 'dsh', `
    const fs = require('node:fs');
    const permissionKeys = Object.keys(process.env).filter(k => /PERMISSION|FULL_ACCESS/.test(k));
    fs.appendFileSync(${JSON.stringify(dump)}, JSON.stringify({
      cwd: process.cwd(), args: process.argv.slice(2), permissionKeys,
    }) + '\\n');
    fs.mkdirSync('.dsh-outputs', { recursive: true });
    fs.writeFileSync('.dsh-outputs/spec.md', 'spec');
  `);
  return bin;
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

test('sandbox: git 信道节点 argv 含 --add-dir <repoDir> 且 env 无 DSH_PERMISSION_MODE；file 信道 argv 无 --add-dir', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, dump);
  const oldPath = process.env.PATH;
  const oldMode = process.env.DSH_PERMISSION_MODE;
  delete process.env.DSH_PERMISSION_MODE;
  t.after(() => {
    if (oldMode !== undefined) process.env.DSH_PERMISSION_MODE = oldMode;
  });
  process.env.PATH = [bin, oldPath].join(delimiter);
  try {
    const result = await runGraph({
      root: proj.root,
      repoDir: proj.repoDir,
      base: proj.base,
      graph: loadGraph(GRAPH, registry),
      task: '沙箱白名单',
      jobs: 1,
    });
    strictEqual(result.status, 'failed', '未提交 Git 输出不得交付');
  } finally {
    process.env.PATH = oldPath;
  }

  const records: SpawnRecord[] = readFileSync(dump, 'utf8').trim().split('\n').map(line => JSON.parse(line));
  for (const record of records) {
    strictEqual(dirname(record.cwd), join(proj.root, 'worktrees'));
    ok(!record.permissionKeys.includes('DSH_PERMISSION_MODE'));
    deepStrictEqual(record.permissionKeys.sort(), Object.keys(process.env).filter(k => /PERMISSION|FULL_ACCESS/.test(k)).sort());
  }
  strictEqual(records.length, 2, '两节点各 spawn 一次');
  const gitRec = records.find((r) => r.cwd.includes('coder'))!;
  const fileRec = records.find((r) => r.cwd.includes('requirement'))!;
  ok(gitRec && fileRec);

  // ① git 信道：--add-dir <repoDir> 白名单（profile/patch 之后、job 文本之前）
  const i = gitRec.args.indexOf('--add-dir');
  ok(i > 0, `git 信道 argv 应含 --add-dir：${gitRec.args.join(' ')}`);
  strictEqual(gitRec.args[i + 1], proj.repoDir);
  strictEqual(gitRec.args.indexOf('--add-dir', i + 1), -1, '单仓单 --add-dir');
  const jobIdx = gitRec.args.length - 1;
  ok(i < jobIdx && gitRec.args[jobIdx - 1] !== '--add-dir', '--add-dir 在 job 文本之前');
  ok(i > gitRec.args.lastIndexOf('--patch'), '--add-dir 在 profile/patch 旗标之后');
  strictEqual(gitRec.args[jobIdx - 1] === '--add-dir', false);
  ok(gitRec.args[jobIdx].includes('沙箱白名单'), 'job 文本仍是单个 argv 元素');
  // ② file 信道：argv/env 完全不变
  strictEqual(fileRec.args.indexOf('--add-dir'), -1, 'file 信道 argv 不含 --add-dir');
});

test('sandbox unit: 黑盒与增强按输出信道请求单一额外根，保留完整 job', () => {
  const jobText = '任务含空格\n下一行';
  const repoDir = join('a b', 'repo.git');
  const file = { channel: 'file', path: 'notes' } as const;
  const git = { channel: 'git' } as const;
  const cases: NodeSpec['outputs'][] = [{ file }, { git }, { file, git }, { git, another: git }];
  for (const profile of ['headless', 'orchestra-node'] as const) {
    for (const outputs of cases) {
      const exe = realNodeExecutable({ presetsDir: 'templates', presetId: 'producer', jobText, profile,
        workspace: { spec: { outputs }, repoDir } });
      deepStrictEqual(exe.args, ['--profile', profile, '--patch', join('templates', 'producer', 'node.patch.yml'),
        ...('git' in outputs ? ['--add-dir', repoDir] : []), jobText]);
    }
  }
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
