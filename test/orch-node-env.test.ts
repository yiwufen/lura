import { delimiter, dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { makeFakeBin, makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/**
 * 防递归闸 1（docs/implementation.md §10.6 闸 1）：真节点 spawn env 恒含 ORCH_NODE=1
 * ——黑盒（--profile headless）与增强（--profile orchestra-node）两路共经同一 else 分支；
 * FAKE 桩不是 dsh 会话，不注入。
 * 假 dsh 走跨平台夹具 makeFakeBin（C4），PATH 前插分隔符按平台取：win32 上手写 `#!/bin/sh`
 * 假体 spawn 不到，`:` 拼 PATH 会把整条 PATH 粘成一个坏目录——裸名 dsh 落到宿主真 dsh 上，
 * 断言量到的是别人的进程。env 断言用记录值；launchNode 子进程 env = 父环境 + 注入项，
 * 父进程先摘 ORCH_NODE，继承面不产生假阴性/假阳性。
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
  orchNode: string | null;
}

/** 假 dsh：记录 argv + ORCH_NODE 后落约定输出退出（零模型调用）；返回应前插 PATH 的目录 */
function installFakeDsh(t: TestContext, dump: string): string {
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '0.3.0' }));
  makeFakeBin(bin, 'dsh', `
    const fs = require('node:fs');
    fs.appendFileSync(${JSON.stringify(dump)}, JSON.stringify({
      cwd: process.cwd(), args: process.argv.slice(2), orchNode: process.env.ORCH_NODE ?? null,
    }) + '\\n');
    fs.mkdirSync('.dsh-outputs', { recursive: true });
    fs.writeFileSync('.dsh-outputs/spec.md', 'spec');
  `);
  return bin;
}

function readRecords(dump: string): SpawnRecord[] {
  return readRecordsLines(dump).map((line) => JSON.parse(line) as SpawnRecord);
}

function readRecordsLines(dump: string): string[] {
  return readFileSync(dump, 'utf8').split('\n').filter((line) => line !== '');
}

/** 测试进程摘掉继承的 ORCH_NODE：子进程 env 继承父环境，父带值时「恒注入」会被继承面蒙混 */
function dropInheritedOrchNode(t: TestContext): void {
  const previous = process.env.ORCH_NODE;
  delete process.env.ORCH_NODE;
  t.after(() => {
    if (previous === undefined) delete process.env.ORCH_NODE;
    else process.env.ORCH_NODE = previous;
  });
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

/** 隔离 DSH_HOME 下跑图，假 dsh 目录前插 PATH（分隔符按平台取），返回 spawn 记录 */
async function runWithFakeDsh(
  t: TestContext,
  root: string,
  dshHomeDir: string,
): Promise<{ proj: Awaited<ReturnType<typeof initProject>>; records: SpawnRecord[] }> {
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# orch-node-env\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const dump = join(root, 'dsh-spawns.log');
  const bin = installFakeDsh(t, dump);
  dropInheritedOrchNode(t);
  const oldPath = process.env.PATH;
  process.env.PATH = [bin, oldPath].join(delimiter);
  try {
    await withDshHome(t, dshHomeDir, () => deliveredRun(proj));
  } finally {
    process.env.PATH = oldPath;
  }
  const records = readRecords(dump);
  strictEqual(records.length, 1, '单节点 spawn 一次');
  return { proj, records };
}

test('ORCH_NODE 闸 1 黑盒路：DSH_HOME 无 orchestra-node profile——argv --profile headless，env 恒含 ORCH_NODE=1', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dshHomeDir = join(root, 'dsh-home');
  mkdirSync(dshHomeDir, { recursive: true });
  const { records } = await runWithFakeDsh(t, root, dshHomeDir);
  const rec = records[0]!;
  const profileIdx = rec.args.indexOf('--profile');
  ok(profileIdx >= 0, `argv 应含 --profile：${rec.args.join(' ')}`);
  strictEqual(rec.args[profileIdx + 1], 'headless', '无 profile 探测命中 = 黑盒路');
  strictEqual(rec.orchNode, '1', '黑盒路 env 恒含 ORCH_NODE=1');
});

test('ORCH_NODE 闸 1 增强路：种 node-runner 探测标记——argv --profile orchestra-node，env 恒含 ORCH_NODE=1', async (t: TestContext) => {
  const root = tmpRoot(t);
  const dshHomeDir = join(root, 'dsh-home');
  // 令 enhancedProfileReady() 真：探测只认 profile 内 node-runner dist 入口在场
  const runnerEntry = join(
    dshHomeDir, 'profiles', 'orchestra-node', 'node_modules', '@lura', 'node-runner', 'dist', 'index.js',
  );
  mkdirSync(dirname(runnerEntry), { recursive: true });
  writeFileSync(runnerEntry, '');
  const { records } = await runWithFakeDsh(t, root, dshHomeDir);
  const rec = records[0]!;
  const profileIdx = rec.args.indexOf('--profile');
  ok(profileIdx >= 0, `argv 应含 --profile：${rec.args.join(' ')}`);
  strictEqual(rec.args[profileIdx + 1], 'orchestra-node', '探测命中 = 增强路');
  strictEqual(rec.orchNode, '1', '增强路 env 恒含 ORCH_NODE=1');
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
  dropInheritedOrchNode(t);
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

  const lines = readRecordsLines(dump);
  strictEqual(lines.length, 1, '单节点 FAKE 桩 spawn 一次');
  strictEqual(JSON.parse(lines[0]!).hasOrchNode, false, '--fake 分支不注入 ORCH_NODE（桩无 skill 暴露面）');
  strictEqual(JSON.parse(lines[0]!).orchNode, null, 'env 无 ORCH_NODE 值（含继承面——父进程未设）');
});
