/**
 * Codex 运行时端到端（离线，ADR-032）：runGraph(runtime=codex) → 运行时适配器 → 随包 runner（独立 node 进程）
 * → 假 codex（app-server 形态）→ 协议行回流事件日志 → 终态分类 → 制品契约 → delivered / failed。
 * 覆盖：run_started.runtime、node_hello/node_usage 透传、exited.detail 归因、job 文本与 persona/型号/深度
 * 经 thread/start、turn/start 到达宿主、node 级覆盖链、max-tokens → budget-exhausted。零模型调用。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeSrcRepo, runtimeFixturePath, tmpRoot } from './helpers.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { resumeRun } from '../src/scheduler/resume.ts';
import { fold } from '../src/events/fold.ts';
import {
  setCodexAuthOverride,
  setCodexModelCatalogOverride,
  setCodexVersionOverride,
} from '../src/nodespec/codexmodels.ts';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
const registry = loadRegistry(FIXTURES);

/** 单节点 file 信道图：假 codex 落 .dsh-outputs/spec.md 即诚实 delivered */
const GRAPH = `
graph: codex-e2e@1.0.0
nodes:
  requirement: { preset: req-analyst@1.x, produces: [spec] }
edges: []
`;

/** 带一次 crash 重试的单节点图：中断留下的孤儿 attempt 经收敛后按图语义重派 */
const GRAPH_RETRY = `
graph: codex-e2e-resume@1.0.0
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
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as Rec);
}

/** 运行时隔离：假 codex 命令 + 目录/版本/登录态覆盖；测试结束全部还原 */
function withFakeCodex(t: TestContext, env: Record<string, string>): void {
  setCodexModelCatalogOverride({
    groups: [
      {
        provider: 'codex',
        models: [
          { id: 'gpt-fake', inputModalities: ['text', 'image'], reasoningEfforts: ['low', 'high', 'xhigh'], isDefault: true },
          { id: 'gpt-fake-mini', inputModalities: ['text'] },
        ],
      },
    ],
  });
  setCodexVersionOverride({ version: '0.0.0-fake' });
  setCodexAuthOverride(true);
  const saved: Record<string, string | undefined> = {};
  const all = {
    ORCH_CODEX_CMD_JSON: JSON.stringify([process.execPath, FAKE]),
    FAKE_CODEX_WRITE: '.dsh-outputs/spec.md',
    // 宿主自身配置的缺省型号故意 ≠ 目录 isDefault：钉住失效时宿主就会落到它——复现「展示 GLM、实跑 astra」的漂移
    FAKE_CODEX_AMBIENT_MODEL: 'gpt-ambient-drift',
    ...env,
  };
  for (const [k, v] of Object.entries(all)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }

  // 父环境若带 ORCH_NODE（套件自身跑在节点内），闸 1 断言会被继承面蒙混——先摘掉，能断言到的只能是适配器注入
  saved['ORCH_NODE'] = process.env['ORCH_NODE'];
  delete process.env['ORCH_NODE'];
  t.after(() => {
    setCodexModelCatalogOverride(null);
    setCodexVersionOverride(undefined);
    setCodexAuthOverride(undefined);
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

async function setup(t: TestContext, env: Record<string, string> = {}): Promise<{
  proj: Awaited<ReturnType<typeof initProject>>;
  record: string;
}> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# codex-e2e\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  const record = join(root, 'codex-record.jsonl');
  withFakeCodex(t, {
    PATH: runtimeFixturePath(join(root, 'bin'), 'codex', FAKE),
    FAKE_CODEX_RECORD: record,
    ...env,
  });
  return { proj, record };
}

test('codex 运行时 e2e：delivered——run_started.runtime、协议行入事件、job/persona/沙箱到达宿主、file 信道契约', async (t) => {
  const { proj, record } = await setup(t);
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: '写一份需求规格',
    jobs: 1,
    runtime: 'codex',
  });
  assert.equal(result.status, 'delivered', `why: ${result.why}`);

  const ev = readEvents(proj.root, result.runId);
  const started = ev.find((e) => e.type === 'run_started') as { runtime?: string };
  assert.equal(started.runtime, 'codex', 'run_started 记录运行时（resume 沿用）');
  const hello = ev.find((e) => e.type === 'node_hello') as { impl: string; proto: number };
  assert.match(hello.impl, /^@lura\/codex-node-runner@/);
  assert.equal(hello.proto, 1);
  const usage = ev.find((e) => e.type === 'node_usage') as { tokens: Record<string, number> };
  assert.deepEqual(usage.tokens, { uncachedInputTokens: 60, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 5 }, 'Codex tokenUsage 四桶原样入事件');
  const exited = ev.find((e) => e.type === 'exited') as { code: number; detail?: { impl?: string; reason?: string } };
  assert.equal(exited.code, 0);
  assert.equal(exited.detail?.impl, hello.impl);
  assert.equal(exited.detail?.reason, undefined, 'completed 无 reason');
  const contract = ev.find((e) => e.type === 'contract_checked') as { ok: boolean };
  assert.equal(contract.ok, true, '假 codex 落的文件过 file 信道契约');
  assert.equal((ev.find((e) => e.type === 'run_terminal') as { status: string }).status, 'delivered');

  const rec = readRecord(record);
  assert.ok(rec.some((r) => r.kind === 'write' && r.params === '.dsh-outputs/spec.md'), '宿主 cwd = 物化 worktree');

  const host = rec.find((r) => r.kind === 'app-server')!.params as { orchNode: string | null };
  assert.equal(host.orchNode, '1', '防递归闸 1 在 codex 路径端到端生效：ORCH_NODE 经随包 runner 继承到达 codex 宿主进程');
  const ts = rec.find((r) => r.kind === 'thread/start')!.params as Record<string, unknown>;
  assert.equal(ts['approvalPolicy'], 'never');
  assert.equal(ts['ephemeral'], undefined, '会话落盘（ADR-032 修订四）：不传 ephemeral');
  assert.equal(ts['model'], 'gpt-fake', '无覆盖 = 钉目录缺省档（isDefault，与发起期展示/校验同一事实源），不交宿主自解析');
  assert.deepEqual(rec.find((r) => r.kind === 'thread-model')!.params, { requested: 'gpt-fake', resolved: 'gpt-fake' }, '宿主实际执行的型号 = Lura 钉住的型号（夹具宿主自身缺省是 gpt-ambient-drift）');
  assert.equal(ts['developerInstructions'], undefined, 'fixture preset 无人格 = 不传 developerInstructions');
  assert.match(String(ts['cwd']), /[/\\]worktrees[/\\]/, 'thread cwd = worktree');
  if (process.platform === 'win32') assert.equal(ts['sandbox'], 'danger-full-access', 'Windows 全权限（ADR-031 修订一）');
  else assert.equal(ts['sandbox'], 'workspace-write', 'POSIX workspace-write + writable_roots');
  const turn = rec.find((r) => r.kind === 'turn/start')!.params as { input: { type: string; text: string }[]; effort?: string };
  assert.equal(turn.input.length, 1);
  assert.equal(turn.input[0]!.type, 'text');
  assert.match(turn.input[0]!.text, /写一份需求规格/, '任务文本进入 job');
  assert.match(turn.input[0]!.text, /需求规格完成并写入约定位置/, 'preset 完成标准进入 job（与 dsh 同一 job 组装）');
  assert.equal(turn.effort, undefined);
});

test('codex 运行时 e2e：节点级覆盖链——复合 nodeModels/nodeEfforts 经适配器到 thread/start.model 与 turn/start.effort', async (t) => {
  const { proj, record } = await setup(t);
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base,
    graph: loadGraph(GRAPH, registry),
    presetsDir: FIXTURES,
    task: 't',
    jobs: 1,
    runtime: 'codex',
    nodeModels: { requirement: 'codex/gpt-fake-mini' },
    nodeEfforts: { requirement: 'xhigh' },
  });
  assert.equal(result.status, 'delivered', `why: ${result.why}`);
  const rec = readRecord(record);
  const ts = rec.find((r) => r.kind === 'thread/start')!.params as { model?: string };
  assert.equal(ts.model, 'gpt-fake-mini', '复合 id 取型号段下发宿主（provider 由运行时担保）');
  const turn = rec.find((r) => r.kind === 'turn/start')!.params as { effort?: string };
  assert.equal(turn.effort, 'xhigh', '运行时词表内的深度原样透传');
  const started = readEvents(proj.root, result.runId).find((e) => e.type === 'run_started') as { node_models?: Record<string, string>; node_efforts?: Record<string, string> };
  assert.deepEqual(started.node_models, { requirement: 'codex/gpt-fake-mini' }, 'run_started 记录复合 id（读面同源）');
  assert.deepEqual(started.node_efforts, { requirement: 'xhigh' });
});

test('codex 运行时 e2e：他域型号在发起期拒绝（不静默换底座）；词表外深度拒绝', async (t) => {
  const { proj } = await setup(t);
  await assert.rejects(
    runGraph({
      root: proj.root, repoDir: proj.repoDir, base: proj.base, graph: loadGraph(GRAPH, registry), presetsDir: FIXTURES,
      task: 't', jobs: 1, runtime: 'codex', nodeModels: { requirement: 'deepseek-official/deepseek-v4-pro' },
    }),
    /节点 requirement（运行时 codex）：未知模型 'deepseek-official\/deepseek-v4-pro'.*--node-model requirement=/,
  );
  await assert.rejects(
    runGraph({
      root: proj.root, repoDir: proj.repoDir, base: proj.base, graph: loadGraph(GRAPH, registry), presetsDir: FIXTURES,
      task: 't', jobs: 1, runtime: 'codex', nodeEfforts: { requirement: 'max' },
    }),
    /节点 requirement（运行时 codex）：未知思考深度 'max'.*--node-effort requirement=/,
  );
});

test('codex 运行时 e2e：宿主 turn failed（token 语义）→ exited.detail.reason=max-tokens → attempt_failed budget-exhausted → run failed', async (t) => {
  const { proj } = await setup(t, { FAKE_CODEX_MODE: 'failed', FAKE_CODEX_ERROR: 'token limit reached' });
  const result = await runGraph({
    root: proj.root, repoDir: proj.repoDir, base: proj.base, graph: loadGraph(GRAPH, registry), presetsDir: FIXTURES,
    task: 't', jobs: 1, runtime: 'codex',
  });
  assert.equal(result.status, 'failed');
  const ev = readEvents(proj.root, result.runId);
  const exited = ev.find((e) => e.type === 'exited') as { code: number; detail?: { reason?: string; message?: string } };
  assert.equal(exited.code, 1);
  assert.equal(exited.detail?.reason, 'max-tokens');
  assert.equal(exited.detail?.message, 'token limit reached', '宿主错误文本透出到 exited.detail.message（读面不丢事实）');
  assert.ok(result.why.includes('reason=max-tokens：token limit reached'), `归因文案带宿主错误文本：${result.why}`);
  const failed = ev.find((e) => e.type === 'attempt_failed') as { kind: string; retry: boolean };
  assert.equal(failed.kind, 'budget-exhausted', 'dsh 同一终态分类：max-tokens 细化为预算耗尽');
  assert.equal((ev.find((e) => e.type === 'run_terminal') as { status: string }).status, 'failed');
});

test('codex 运行时 e2e：中断 → resume 回放 run_started.runtime，续跑重试实例仍走 codex 桥接（不切回 dsh）', async (t) => {
  const { proj, record } = await setup(t, { FAKE_CODEX_MODE: 'hang' });
  const graph = loadGraph(GRAPH_RETRY, registry);
  const ac = new AbortController();
  const first = await runGraph({
    root: proj.root, repoDir: proj.repoDir, base: proj.base, graph, presetsDir: FIXTURES,
    task: '续跑仍是 codex', jobs: 1, runtime: 'codex', signal: ac.signal,
    onSpawned: () => ac.abort(),
  });
  assert.equal(first.status, 'interrupted', first.why);
  assert.ok(readEvents(proj.root, first.runId).some((e) => e.type === 'spawned'), '中断现场：实例已 spawn 且无 exited（孤儿）');

  // 续跑：假 codex 不再 hang——resume 不传 runtime，只能从 run_started 回放；收敛后的重试实例自然完成
  process.env.FAKE_CODEX_MODE = '';
  const result = await resumeRun({ root: proj.root, repoDir: proj.repoDir, runId: first.runId, graph, presetsDir: FIXTURES, jobs: 1 });
  assert.equal(result.status, 'delivered', result.why);

  const ev = readEvents(proj.root, result.runId);
  assert.equal(fold(ev).run?.runtime, 'codex', 'fold 读面：run_started.runtime 原样回放');
  const hellos = ev.filter((e) => e.type === 'node_hello') as { inst: string; impl: string }[];
  const retried = hellos.find((h) => h.inst === 'requirement-2');
  assert.ok(retried !== undefined, '续跑重试实例 requirement-2 经桥接握手');
  for (const h of hellos) {
    assert.match(h.impl, /^@lura\/codex-node-runner@/, `实例 ${h.inst} 走 codex 桥接，不是 dsh 插件`);
  }
  const rec = readRecord(record);
  assert.ok(rec.filter((r) => r.kind === 'thread/start').length >= 1, '重试实例到达 codex 宿主 thread/start');
  assert.equal((ev.find((e) => e.type === 'run_terminal') as { status: string }).status, 'delivered');
});
