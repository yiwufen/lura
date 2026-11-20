import { join, dirname } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/**
 * 防递归闸 1（docs/proposal-dsh-plugin.md §2/§4.6）：真节点 spawn env 恒含 ORCH_NODE=1
 * ——黑盒（--profile headless）与增强（--profile orchestra-node）两路共经同一 else 支；
 * FAKE 桩不是 dsh 会话，不注入。手法 = sandbox-scope.test 的假 dsh（记录 argv+env 后退出）。
 * env 断言用记录值：launchNode 子进程 env = 父环境 + 注入项，继承面不产生假阴性。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

/** 单节点 file 信道图：假 dsh 落 .dsh-outputs/spec.md 即诚实 delivered */
const GRAPH = `
graph: orch-node-env@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;

interface SpawnRecord {
  cwd: string;
  args: string[];
  env: Record<string, string>;
}

/** 假 dsh：记录 argv + env 后落约定输出退出（零模型调用） */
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

/** DSH_HOME 隔离夹具：隔离目录本体 + 测试进程变量换装/还原（dshHome() 读 process.env） */
async function withDshHome(
  t: TestContext,
  dshHomeDir: string,
  fn: () => Promise<void>,
): Promise<void> {
  const oldDshHome = process.env.DSH_HOME;
  process.env.DSH_HOME = dshHomeDir;
  try {
    await fn();
  } finally {
    if (oldDshHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = oldDshHome;
  }
}

async function deliveredRun(proj: Awaited<ReturnType<typeof initProject>>): Promise<void> {
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    task: 'ORCH_NODE env 断言',
    jobs: 1,
  });
  strictEqual(result.status, 'delivered', `假 dsh 落约定输出——run 应 delivered（why: ${result.why}）`);
}

test('ORCH_NODE 闸 1 黑盒路：DSH_HOME 无 orchestra-node profile——argv --profile headless，env 恒含 ORCH_NODE=1', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# orch-node-env\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, dump);
  mkdirSync(join(root, 'dsh-home'), { recursive: true });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    await withDshHome(t, join(root, 'dsh-home'), () => deliveredRun(proj));
  } finally {
    process.env.PATH = oldPath;
  }

  const records = parseRecords(dump);
  strictEqual(records.length, 1, '单节点 spawn 一次');
  const rec = records[0]!;
  const profileIdx = rec.args.indexOf('--profile');
  ok(profileIdx >= 0, `argv 应含 --profile：${rec.args.join(' ')}`);
  strictEqual(rec.args[profileIdx + 1], 'headless', '无 profile 探测命中 = 黑盒路');
  strictEqual(rec.env.ORCH_NODE, '1', '黑盒路 env 恒含 ORCH_NODE=1');
});

test('ORCH_NODE 闸 1 增强路：种 node-runner 探测标记——argv --profile orchestra-node，env 恒含 ORCH_NODE=1', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# orch-node-env\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, dump);
  // 令 enhancedProfileReady() 真：探测只认 profile 内 node-runner dist 入口在场
  const runnerEntry = join(
    root, 'dsh-home', 'profiles', 'orchestra-node', 'node_modules', '@dsh-orchestra', 'node-runner', 'dist', 'index.js',
  );
  mkdirSync(dirname(runnerEntry), { recursive: true });
  writeFileSync(runnerEntry, '');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    await withDshHome(t, join(root, 'dsh-home'), () => deliveredRun(proj));
  } finally {
    process.env.PATH = oldPath;
  }

  const records = parseRecords(dump);
  strictEqual(records.length, 1, '单节点 spawn 一次');
  const rec = records[0]!;
  const profileIdx = rec.args.indexOf('--profile');
  ok(profileIdx >= 0, `argv 应含 --profile：${rec.args.join(' ')}`);
  strictEqual(rec.args[profileIdx + 1], 'orchestra-node', '探测命中 = 增强路');
  strictEqual(rec.env.ORCH_NODE, '1', '增强路 env 恒含 ORCH_NODE=1');
});

test('ORCH_NODE 闸 1 负向：--fake 桩不是 dsh 会话——stub env 无 ORCH_NODE', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# orch-node-env\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  // 观察缝：NODE_OPTIONS 预加载钩子给 node 子进程（=FAKE 桩）落 env 快照，桩本体零改动
  const dump = join(root, 'fake-node-env.log');
  const hook = join(root, 'env-hook.cjs');
  writeFileSync(
    hook,
    `try{if('FAKE_NODE_PLAN' in process.env){require('node:fs').appendFileSync(${JSON.stringify(dump)},` +
      `JSON.stringify({hasOrchNode:'ORCH_NODE' in process.env,orchNode:process.env.ORCH_NODE??null})+'\\n')}}catch{}`,
  );
  const oldNodeOptions = process.env.NODE_OPTIONS;
  process.env.NODE_OPTIONS = `${oldNodeOptions ? `${oldNodeOptions} ` : ''}--require ${hook}`;
  try {
    const result = await runGraph({
      root: proj.root,
      repoDir: proj.repoDir,
      base: proj.base,
      graph: loadGraph(GRAPH, registry),
      task: 'fake 路负向断言',
      jobs: 1,
      fake: {},
    });
    strictEqual(result.status, 'delivered', `FAKE ok 桩——run 应 delivered（why: ${result.why}）`);
  } finally {
    if (oldNodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = oldNodeOptions;
  }

  const lines = readFileSync(dump, 'utf8').split('\n').filter((l) => l !== '');
  strictEqual(lines.length, 1, '单节点 FAKE 桩 spawn 一次');
  strictEqual(JSON.parse(lines[0]!).hasOrchNode, false, '--fake 分支不注入 ORCH_NODE（桩无 skill 暴露面）');
  strictEqual(JSON.parse(lines[0]!).orchNode, null, 'env 无 ORCH_NODE 值（含继承面——父进程未设）');
});
