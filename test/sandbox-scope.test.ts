import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { realNodeExecutable } from '../src/scheduler/exec.ts';
import { addWorktree, commitAll } from '../src/repo/worktree.ts';
import { registerArtifacts } from '../src/repo/artifacts/registry.ts';
import { materialize } from '../src/repo/artifacts/materialize.ts';
import { artifactsRef, revParse } from '../src/repo/refs.ts';
import { git } from '../src/repo/git.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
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
  env: Record<string, string>;
}

/** 假 dsh：记录 argv + env 后 exit 1（crash，无 retry 额度 → run failed），零模型调用 */
function installFakeDsh(t: TestContext, dump: string): string {
  const bin = join(tmpRoot(t), 'bin');
  mkdirSync(bin, { recursive: true });
  const script = join(bin, 'dsh');
  writeFileSync(
    script,
    [
      '#!/bin/sh',
      `echo "===SPAWN===" >> "${dump}"`,
      `echo "cwd=$PWD" >> "${dump}"`,
      // argv 逐元素 base64 一行一个——job 文本含换行，明文会破坏记录边界
      `for a in "$@"; do printf '%s\\n' "$(printf '%s' "$a" | base64 -w 0)" >> "${dump}"; done`,
      `echo "===ENV===" >> "${dump}"`,
      `env >> "${dump}"`,
      'mkdir -p .dsh-outputs && echo spec > .dsh-outputs/spec.md',
      'exit 0',
    ].join('\n'),
    { mode: 0o755 },
  );
  return bin;
}

function parseRecords(dumpFile: string): SpawnRecord[] {
  const lines = readFileSync(dumpFile, 'utf8').split('\n');
  const records: SpawnRecord[] = [];
  let cur: Partial<SpawnRecord> & { args: string[]; envLines: string[] } = { args: [], envLines: [] };
  let section = 'args';
  for (const line of lines) {
    if (line === '===SPAWN===') {
      if (cur.cwd !== undefined) push();
      section = 'args';
      cur = { args: [], envLines: [] };
    } else if (line === '===ENV===') {
      section = 'env';
    } else if (section === 'args' && line !== '') {
      if (line.startsWith('cwd=')) cur.cwd = line.slice(4);
      else cur.args.push(Buffer.from(line, 'base64').toString('utf8'));
    } else if (section === 'env' && line.includes('=')) {
      cur.envLines.push(line);
    }
  }
  if (cur.cwd !== undefined) push();
  function push() {
    const env: Record<string, string> = {};
    for (const l of cur.envLines) {
      const i = l.indexOf('=');
      env[l.slice(0, i)] = l.slice(i + 1);
    }
    records.push({ cwd: cur.cwd!, args: cur.args, env });
  }
  return records;
}

test('sandbox: git 信道节点 argv 含 --add-dir <repoDir> 且 env 无 DSH_PERMISSION_MODE；file 信道 argv 无 --add-dir', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, join(root, 'dsh-spawns.log'));
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    const result = await runGraph({
      root: proj.root,
      repoDir: proj.repoDir,
      base: proj.base,
      graph: loadGraph(GRAPH, registry),
      task: '沙箱白名单',
      jobs: 1,
    });
    strictEqual(result.status, 'failed', '假 dsh 恒 crash——run 诚实地板为 failed');
  } finally {
    process.env.PATH = oldPath;
  }

  const records = parseRecords(dump);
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
  // ① env：无 DSH_PERMISSION_MODE，无任何沙箱放开等价物
  ok(!('DSH_PERMISSION_MODE' in gitRec.env), 'git 信道 env 不再注入 DSH_PERMISSION_MODE');
  ok(!Object.keys(gitRec.env).some((k) => k.includes('PERMISSION') || k.includes('FULL_ACCESS')), '无沙箱放开 env 等价物');

  // ② file 信道：argv/env 完全不变
  strictEqual(fileRec.args.indexOf('--add-dir'), -1, 'file 信道 argv 不含 --add-dir');
  ok(!('DSH_PERMISSION_MODE' in fileRec.env), 'file 信道 env 无 DSH_PERMISSION_MODE');
});

test('sandbox unit: realNodeExecutable 透传 addDirs（缺省调用面 argv 无 --add-dir）', () => {
  const base = {
    presetsDir: '/tmp/orch-home/presets',
    presetId: 'req-analyst',
    jobText: '任务：X。',
  };
  const file = realNodeExecutable(base);
  strictEqual(file.args.indexOf('--add-dir'), -1, '缺省 = file 信道行为不变');

  const git = realNodeExecutable({ ...base, presetId: 'coder', addDirs: ['/repo/mirror.git'] });
  const i = git.args.indexOf('--add-dir');
  strictEqual(git.args[i + 1], '/repo/mirror.git');
  ok(i > git.args.lastIndexOf('--patch'), '--add-dir 在 patch 旗标之后');
  strictEqual(i, git.args.length - 3, '紧邻 job 文本之前');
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
