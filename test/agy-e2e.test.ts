/**
 * Antigravity（agy）运行时端到端（离线，ADR-040）：
 * runGraph(runtime=agy) → 运行时适配器 → 随包 runner（独立 node 进程）→ 假 agy（ACP 形态）
 * → 协议行回流事件日志 → 终态分类 → 制品契约 → delivered / failed。
 * 覆盖：run_started.runtime、node_hello/node_usage 透传、ORCH_NODE=1 防递归闸 1、
 * isDefault 钉住抗环境漂移、nodeModels/nodeEfforts 覆盖链、他域型号与非法深度拒绝、
 * max_tokens → budget-exhausted、中断 → resumeRun 回放 runtime=agy、原生图片端到端送达。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSrcRepo, runtimeFixturePath, tmpRoot } from './helpers.ts';
import { initProject } from '../src/repo/project.ts';
import { createTaskInput } from '../src/repo/task-input.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { fold } from '../src/events/fold.ts';
import {
  setAgyAuthOverride,
  setAgyModelCatalogOverride,
  setAgyVersionOverride,
} from '../src/nodespec/agymodels.ts';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-agy.mjs');
const registry = loadRegistry(FIXTURES);

const GRAPH = `
graph: agy-e2e@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;

const GRAPH_RETRY = `
graph: agy-e2e-resume@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
retry: { requirement: { max: 1, on: [crash] } }
`;

interface Ev {
  type: string;
  [k: string]: unknown;
}

function readEvents(root: string, run: string): Ev[] {
  return readFileSync(join(root, 'events', `${run}.jsonl`), 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Ev);
}

interface Rec {
  kind: string;
  params: unknown;
}

function readRecord(path: string): Rec[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as Rec);
}

function withFakeAgy(t: TestContext, env: Record<string, string>): void {
  setAgyModelCatalogOverride({
    groups: [
      {
        provider: 'agy',
        models: [
          { id: 'gemini-3.1-pro-high', inputModalities: ['text', 'image'], reasoningEfforts: ['low', 'medium', 'high', 'max'], isDefault: true },
          { id: 'gemini-3-flash', inputModalities: ['text'], reasoningEfforts: ['low', 'high'] },
        ],
      },
    ],
  });
  setAgyVersionOverride({ version: '0.0.0-fake' });
  setAgyAuthOverride(true);
  const saved: Record<string, string | undefined> = {};
  const all = {
    ORCH_AGY_CMD_JSON: JSON.stringify([process.execPath, FAKE]),
    FAKE_AGY_WRITE: '.dsh-outputs/spec.md',
    FAKE_AGY_AMBIENT_MODEL: 'gemini-ambient-drift',
    ...env,
  };
  for (const [k, v] of Object.entries(all)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  saved['ORCH_NODE'] = process.env['ORCH_NODE'];
  delete process.env['ORCH_NODE'];
  t.after(() => {
    setAgyModelCatalogOverride(null);
    setAgyVersionOverride(undefined);
    setAgyAuthOverride(undefined);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

async function setup(t: TestContext, env: Record<string, string> = {}) {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# agy-e2e\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const record = join(root, 'agy-record.jsonl');
  withFakeAgy(t, {
    PATH: runtimeFixturePath(join(root, 'bin'), 'agy', FAKE),
    FAKE_AGY_RECORD: record,
    ...env,
  });
  return { root, proj, record };
}

test('agy 运行时 e2e：delivered——run_started.runtime、协议行、ORCH_NODE=1、isDefault 钉住、file 契约', async (t) => {
  const { proj, record } = await setup(t);
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: '写一份需求规格',
    jobs: 1,
    runtime: 'agy',
  });
  assert.equal(result.status, 'delivered', `why: ${result.why}`);

  const ev = readEvents(proj.root, result.runId);
  const started = ev.find((e) => e.type === 'run_started') as { runtime?: string };
  assert.equal(started.runtime, 'agy');
  const hello = ev.find((e) => e.type === 'node_hello') as { impl: string; proto: number };
  assert.match(hello.impl, /^@lura\/agy-node-runner@/);
  assert.equal(hello.proto, 1);
  const usage = ev.find((e) => e.type === 'node_usage') as { tokens: Record<string, number> };
  assert.deepEqual(usage.tokens, { uncachedInputTokens: 60, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5 });
  const exited = ev.find((e) => e.type === 'exited') as { code: number; detail?: { impl?: string; reason?: string } };
  assert.equal(exited.code, 0);
  assert.equal(exited.detail?.impl, hello.impl);
  assert.equal(exited.detail?.reason, undefined);

  const rec = readRecord(record);
  assert.ok(rec.some((r) => r.kind === 'write' && r.params === '.dsh-outputs/spec.md'));
  const host = rec.find((r) => r.kind === 'acp')!.params as { orchNode: string | null };
  assert.equal(host.orchNode, '1', '防递归闸 1 经随包 runner 继承到达 agy 宿主进程');
  const prompt = rec.find((r) => r.kind === 'session/prompt')!.params as { resolvedModel: string; prompt: { type: string; text?: string }[] };
  assert.equal(prompt.resolvedModel, 'gemini-3.1-pro-high', '无覆盖 = 钉目录 isDefault，压过宿主环境漂移');
  assert.match(prompt.prompt[0]?.text ?? '', /写一份需求规格/);
});

test('agy 运行时 e2e：nodeModels / nodeEfforts 覆盖链与他域型号/词表外深度拒绝', async (t) => {
  const { proj, record } = await setup(t);
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: 't',
    jobs: 1,
    runtime: 'agy',
    nodeModels: { requirement: 'agy/gemini-3-flash' },
    nodeEfforts: { requirement: 'max' },
  });
  assert.equal(result.status, 'delivered', result.why);
  const rec = readRecord(record);
  const prompt = rec.find((r) => r.kind === 'session/prompt')!.params as { resolvedModel: string; resolvedEffort: string };
  assert.equal(prompt.resolvedModel, 'gemini-3-flash');
  assert.equal(prompt.resolvedEffort, 'max');

  await assert.rejects(
    runGraph({
      root: proj.root,
      repoDir: proj.repoDir,
      base: proj.base,
      graph: loadGraph(GRAPH, registry),
      presetsDir: FIXTURES,
      task: 't',
      jobs: 1,
      runtime: 'agy',
      nodeModels: { requirement: 'codex/gpt-5' },
    }),
    /节点 requirement（运行时 agy）：未知模型 'codex\/gpt-5'.*--node-model requirement=/,
  );
  await assert.rejects(
    runGraph({
      root: proj.root,
      repoDir: proj.repoDir,
      base: proj.base,
      graph: loadGraph(GRAPH, registry),
      presetsDir: FIXTURES,
      task: 't',
      jobs: 1,
      runtime: 'agy',
      nodeEfforts: { requirement: 'off' },
    }),
    /节点 requirement（运行时 agy）：未知思考深度 'off'.*--node-effort requirement=/,
  );
});

test('agy 运行时 e2e：ACP stopReason=max_tokens → budget-exhausted → run failed', async (t) => {
  const { proj } = await setup(t, { FAKE_AGY_MODE: 'max-tokens' });
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: 't',
    jobs: 1,
    runtime: 'agy',
  });
  assert.equal(result.status, 'failed');
  const ev = readEvents(proj.root, result.runId);
  const exited = ev.find((e) => e.type === 'exited') as { code: number; detail?: { reason?: string } };
  assert.equal(exited.code, 1);
  assert.equal(exited.detail?.reason, 'max-tokens');
  const failed = ev.find((e) => e.type === 'attempt_failed') as { kind: string };
  assert.equal(failed.kind, 'budget-exhausted');
});

test('agy 运行时 e2e：原生图片附件经输入快照物化并通过 ACP image block 原样送达', async (t) => {
  const { root, proj, record } = await setup(t);
  const imgPath = join(root, 'ui.png');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  writeFileSync(imgPath, png);
  const snapshot = await createTaskInput(proj.repoDir, 'run-agy-img', '根据截图写规格', [
    { filePath: imgPath, name: 'ui.png', mediaType: 'image/png' },
  ]);
  const result = await runGraph({
    runId: 'run-agy-img',
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: snapshot.task,
    input: snapshot.commit,
    jobs: 1,
    runtime: 'agy',
  });
  assert.equal(result.status, 'delivered', result.why);
  const rec = readRecord(record);
  const prompt = rec.find((r) => r.kind === 'session/prompt')!.params as { prompt: { type: string; data?: string; mimeType?: string }[] };
  const imgBlock = prompt.prompt.find((b) => b.type === 'image');
  assert.deepEqual(imgBlock, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' });
});

test('agy 运行时 e2e：中断 → resumeRun 回放 run_started.runtime，续跑重试仍走 agy 桥接', async (t) => {
  const { proj, record } = await setup(t, { FAKE_AGY_MODE: 'hang' });
  const graph = loadGraph(GRAPH_RETRY, registry);
  const ac = new AbortController();
  const first = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph,
    presetsDir: FIXTURES,
    task: '续跑仍是 agy',
    jobs: 1,
    runtime: 'agy',
    signal: ac.signal,
    onSpawned: () => ac.abort(),
  });
  assert.equal(first.status, 'interrupted', first.why);

  process.env.FAKE_AGY_MODE = '';
  const result = await resumeRun({ root: proj.root, repoDir: proj.repoDir, runId: first.runId, graph, presetsDir: FIXTURES, jobs: 1 });
  assert.equal(result.status, 'delivered', result.why);

  const ev = readEvents(proj.root, result.runId);
  assert.equal(fold(ev).run?.runtime, 'agy');
  const hellos = ev.filter((e) => e.type === 'node_hello') as { inst: string; impl: string }[];
  assert.ok(hellos.some((h) => h.inst === 'requirement-2' && h.impl.startsWith('@lura/agy-node-runner@')));
  assert.ok(readRecord(record).some((r) => r.kind === 'session/new'));
});
