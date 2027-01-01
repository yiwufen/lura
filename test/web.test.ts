import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { platform } from 'node:os';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import type { TestContext } from 'node:test';
import { tmpRoot, makeSrcRepo, makeFakeBin, runtimeFixturePath, stubDshOnPath } from './helpers.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { readPresetMeta } from '../src/nodespec/meta.ts';
import { loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { probeGroup } from '../src/scheduler/process.ts';
import { startWebServer } from '../src/web/server.ts';
import { EventLog } from '../src/events/log.ts';
import type { Event } from '../src/events/types.ts';
import { drainParamRequests } from '../src/scheduler/params.ts';
import { registerArtifacts } from '../src/repo/artifacts/registry.ts';
import { parsePrList, pickPr, githubSlug } from '../src/repo/integration.ts';
import { packageRoot } from '../src/pkgroot.ts';
import { INST_WORDS, RUN_WORDS } from '../src/report/vocabulary.ts';

/** 集成状态端点载荷（web.test 断言用形状，契约权威 = src/repo/integration.ts） */
interface Integ {
  present: boolean;
  branch: string;
  sha: string | null;
  base: string;
  origin: {
    mergedIntoBase: 'yes' | 'no' | 'unknown';
    mergedVia: 'pr' | 'git' | null;
    pushed: 'yes' | 'no' | 'diverged' | 'unknown';
    pr: { number: number; state: string; url: string } | null;
    notes: string[];
  };
  local: { into: string; target: string; materialized: 'yes' | 'no' | 'unknown'; mergedIntoBranch: 'yes' | 'no' | 'unknown'; notes: string[] } | null;
}

/** 发包 preset 契约与内置图一致（coder 2.1.0 等），比 fixtures 更接近用户真实面 */
stubDshOnPath();
const PRESETS = join(packageRoot(), 'presets');

interface Ctx {
  root: string;
  home: string;
  repoDir: string;
  base: string;
  registry: ReturnType<typeof loadRegistry>;
  api: string;
  src: string;
  tmp: string;
}

async function setup(t: TestContext): Promise<Ctx> {
  const tmp = tmpRoot(t);
  const home = join(tmp, 'home');
  // dshHome 夹具必传：会话读面（studio 档/节点会话）不隔离会扫到真实 ~/.dsh（2026-09-06 实测泄漏面）
  const dshHome = join(tmp, 'dshhome');
  mkdirSync(dshHome, { recursive: true });
  const src = await makeSrcRepo(join(tmp, 'src'), { 'README.md': 'hello\n' });
  const proj = await initProject({ home, slug: 'demo', source: { kind: 'local', path: src.path } });
  const registry = loadRegistry(PRESETS);
  const { port, close } = await startWebServer({ home, presetsDir: PRESETS, dshHome, port: 0 });
  t.after(() => close());
  return { root: proj.root, home, dshHome, repoDir: proj.repoDir, base: src.head, registry, api: `http://127.0.0.1:${port}`, src: src.path, tmp };
}

/** 测试内 git 快捷方式（带提交身份，不依赖机器全局 git config） */
function gitIn(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile('git', args, { cwd }, (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
}
const ID = ['-c', 'user.name=web-test', '-c', 'user.email=web@test'];

// 缺省 90s：web spawn CLI 子进程链在 Windows 原生实测 ~25s（web confirm 六节点 FAKE 续跑，
// 2026-09-12 实测 23–27s；spawnRec 的 CLI 退出呈惰性不阻塞终态判定）——30s 临界偶发超时
async function until(cond: () => Promise<boolean> | boolean, ms = 90_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('until: timeout');
}

const j = async (url: string, init?: RequestInit): Promise<Response> => fetch(url, init);

/** 跑一个停在人工门禁的 dev-flow fake run（M19 web 读侧的标准夹具） */
async function gatedRun(ctx: Ctx): Promise<string> {
  const graph = loadBuiltinGraph('dev-flow@1.3.0', ctx.registry);
  const result = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph,
    task: 'web 门禁夹具任务',
    jobs: 2,
    fake: { behaviors: {} },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(result.awaitingConfirm, true, `dev-flow fake 应停在门禁，实得 ${result.status}/${result.why}`);
  return result.runId;
}

test('web 读侧按实例投影退出记录，停止请求不串到此前退出或后来重试的实例', async (t) => {
  const home = tmpRoot(t);
  const root = join(home, 'projects', 'demo');
  mkdirSync(join(root, 'repo.git'), { recursive: true });
  mkdirSync(join(root, 'events'));
  const run = 'rexit';
  const log = new EventLog(join(root, 'events', `${run}.jsonl`));
  log.append({ type: 'run_started', run, graph: 'missing@1', base: 'base' });
  const start = (inst: string, attempt: number) => {
    log.append({ type: 'node_ready', inst, node: 'dev', attempt });
    log.append({ type: 'spawned', inst, pid: 1, job_sha: 'job' });
  };
  const end = (inst: string, code: number, wall_s: number) => {
    log.append({ type: 'exited', inst, code, wall_s });
    log.append({ type: 'attempt_failed', inst, kind: 'crash', retry: true });
  };
  start('a', 1);
  end('a', 17, 0.25);
  start('b', 2);
  log.append({ type: 'stop_requested' });
  end('b', -1, 0);
  start('c', 3);
  end('c', -1, 0);
  const { port, close } = await startWebServer({ home, dshHome: join(home, 'dsh'), port: 0 });
  t.after(() => close());
  const res = await j(`http://127.0.0.1:${port}/api/projects/demo/runs/${run}`);
  assert.equal(res.status, 200);
  const detail = await res.json() as import('../src/web/ui/api.ts').RunDetail;
  assert.deepEqual(detail.insts.map((i) => i.exit), [
    { code: 17, wallS: 0.25 }, { code: -1, wallS: 0, stopRequested: true }, { code: -1, wallS: 0 },
  ]);
});

test('web 读侧按实例保留产出检查项，重试不覆盖、不借给其他失败', async (t) => {
  const home = tmpRoot(t);
  const root = join(home, 'projects', 'demo');
  mkdirSync(join(root, 'repo.git'), { recursive: true });
  mkdirSync(join(root, 'events'));
  const run = 'rcheck';
  const log = new EventLog(join(root, 'events', run + '.jsonl'));
  log.append({ type: 'run_started', run, graph: 'missing@1', base: 'base' });
  const problems = ['outputs.report: expected file missing at report.md', 'outputs.notes: expected directory missing at notes'];
  for (const attempt of [1, 2, 3]) {
    const inst = 'dev-' + attempt;
    log.append({ type: 'node_ready', inst, node: 'dev', attempt });
    log.append({ type: 'spawned', inst, pid: 1, job_sha: 'job' });
    log.append({ type: 'exited', inst, code: attempt === 3 ? 1 : 0, wall_s: 1 });
    if (attempt < 3) log.append({ type: 'contract_checked', inst, ok: false, missing: problems.slice(0, attempt) });
    log.append({ type: 'attempt_failed', inst, kind: attempt === 3 ? 'crash' : 'contract', retry: true });
  }
  const { port, close } = await startWebServer({ home, dshHome: join(home, 'dsh'), port: 0 });
  t.after(() => close());
  const res = await j(`http://127.0.0.1:${port}/api/projects/demo/runs/${run}`);
  assert.equal(res.status, 200);
  const detail = await res.json() as import('../src/web/ui/api.ts').RunDetail;
  assert.deepEqual(detail.insts.map(i => i.retry), [true, true, true]);
  assert.deepEqual(detail.insts.map(i => i.contractProblems), [problems.slice(0, 1), problems, undefined]);
});

test('web 读侧：projects/runs 列表与单 run 详情（fold 同源）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);

  const projects = (await (await j(`${ctx.api}/api/projects`)).json()) as {
    projects: { slug: string; runs: { run: string; graph: string; status: string; done: number; total: number; awaitingGate: boolean; task: string | null }[] }[];
  };
  assert.equal(projects.projects.length, 1);
  const p = projects.projects[0]!;
  assert.equal(p.slug, 'demo');
  assert.equal(p.runs[0]!.run, runId);
  assert.equal(p.runs[0]!.graph, 'dev-flow@1.3.0');
  assert.equal(p.runs[0]!.awaitingGate, true, '门禁待确认标记（对齐 status 列表语义）');
  assert.ok(p.runs[0]!.task?.includes('门禁夹具'));

  const runs = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as { runs: unknown[] };
  assert.equal(runs.runs.length, 1);

  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    summary: { status: string; awaitingGate: boolean };
    gates: unknown[];
    routes: unknown[];
    decision: unknown;
    insts: { inst: string; node: string; phase: string }[];
    terminal: unknown;
    tokens: { covered: number };
  };
  // §6.12 读面收口：门禁驻留（无 supervisor、无在跑实例）状态收紧为 interrupted（原 running 误导）
  assert.equal(detail.summary.status, 'interrupted');
  // 载荷闭集（ADR-019 决策 4）：api 载荷的 status/phase 必出自词表——面可以漏，载荷出不了词表外的词
  assert.ok((RUN_WORDS as readonly string[]).includes(detail.summary.status), 'summary.status ∈ RUN_WORDS');
  assert.ok(detail.insts.every((i) => (INST_WORDS as readonly string[]).includes(i.phase)), 'insts[].phase ∈ INST_WORDS');
  assert.equal(detail.gates.length, 1, 'interrupt_fired 推导的门禁记录');
  assert.equal(detail.decision, null, 'dev-flow 显式图无 composer 决策记录');
  assert.ok(detail.insts.length >= 6, `dev-flow 全节点实例（fanout 轨含内），实得 ${detail.insts.length}`);
  // 门禁语义（ADR-009）：deploy 已就绪（node_ready 落）、gate 挡在 spawn 前——无 running、上游全绿
  assert.ok(detail.insts.every((i) => i.phase !== 'running'));
  assert.ok(detail.insts.some((i) => i.inst === 'deploy-1' && i.phase === 'ready'), '门禁下游停在 ready');
  assert.ok(detail.insts.filter((i) => i.node !== 'deploy').every((i) => i.phase === 'succeeded'));
  assert.equal(detail.terminal, null);
});

test('web 读侧孤儿甄别：在跑实例不误报孤儿，进程组死透才亮真孤儿（resume 指引此时才安全）', async (t) => {
  const ctx = await setup(t);
  // 夹具可移植（C4）：execPath 长睡替代 sleep；组死判定经 probeGroup 三态（win32 树根映射/POSIX 组寻址）
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  t.after(() => {
    try {
      child.kill('SIGKILL');
    } catch {
      // 已死
    }
  });
  const groupDead = (): boolean => probeGroup(child.pid!) === 'dead';

  // 手写事件构造「运行中」现场：spawned 无 exited、pid 指向真实存活进程组
  const runId = 'rorphanlive01';
  mkdirSync(join(ctx.root, 'events'), { recursive: true });
  const log = new EventLog(join(ctx.root, 'events', `${runId}.jsonl`));
  for (const ev of [
    { type: 'run_started', run: runId, graph: 'g@1', base: ctx.base },
    { type: 'node_ready', node: 'dev', inst: 'dev-1', attempt: 1 },
    { type: 'spawned', inst: 'dev-1', pid: child.pid!, job_sha: 'x' },
  ] as Event[]) {
    log.append(ev);
  }

  const detailOf = async () =>
    (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      summary: { status: string; orphans: number };
      orphans: string[];
    };

  const live = await detailOf();
  // 状态推导以锁为准（§6.12）：本合成场景无 supervisor 锁 → stopped（子进程组活 = 非"真孤儿"，收敛归 resume）
  assert.equal(live.summary.status, 'stopped');
  assert.deepEqual(live.orphans, [], '在跑（进程组存活）不报孤儿——回归锚点：活跃 run 曾恒亮孤儿徽标');
  assert.equal(live.summary.orphans, 0);

  // 进程组死透（真中断现场）：真孤儿现身，此时「resume 重放处理」指引才成立
  child.kill('SIGKILL');
  await until(() => groupDead());
  const dead = await detailOf();
  assert.deepEqual(dead.orphans, ['dev-1'], '进程组死透后按真孤儿呈现');
  assert.equal(dead.summary.orphans, 1);
});

test('web 图端点三形态：内置图 / 采纳图 / 显式路径图诚实降级', async (t) => {
  const ctx = await setup(t);

  // ① 内置图：graph id 可在 builtin 目录解析
  const runId = await gatedRun(ctx);
  const builtin = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/graph`)).json()) as {
    available: boolean;
    source: string;
    graph: { nodes: Record<string, unknown>; edges: unknown[]; interrupts: unknown[] };
  };
  assert.equal(builtin.available, true);
  assert.equal(builtin.source, 'builtin');
  assert.equal(Object.keys(builtin.graph.nodes).length, 6);
  assert.equal(builtin.graph.interrupts.length, 1);

  // ② 采纳图：compose 两段式，graph_adopted 后从登记树制品回读
  const adopted = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph: loadBuiltinGraph('compose', ctx.registry),
    task: '采纳图夹具',
    jobs: 1,
    fake: { behaviors: {} },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(adopted.status, 'delivered');
  const adoptedJson = (await (await j(`${ctx.api}/api/projects/demo/runs/${adopted.runId}/graph`)).json()) as {
    available: boolean;
    source: string;
    graph: { nodes: Record<string, unknown> };
    decision?: unknown;
  };
  assert.equal(adoptedJson.available, true);
  assert.equal(adoptedJson.source, 'archive');
  assert.ok(Object.keys(adoptedJson.graph.nodes).length >= 1);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${adopted.runId}`)).json()) as { decision: { form?: string } | null };
  assert.ok(detail.decision !== null, 'composer 决策记录随采纳图可读');

  // ②b 规划拒绝（ADR-010 决策 11 读侧）：无采纳实例，拒绝记录仍按登记 blob 定位读到
  const rejected = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph: loadBuiltinGraph('compose', ctx.registry),
    task: '需求不成立',
    jobs: 1,
    fake: { behaviors: { compose: 'compose-reject' } },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(rejected.status, 'failed');
  const rejectedDetail = (await (await j(`${ctx.api}/api/projects/demo/runs/${rejected.runId}`)).json()) as {
    adopted: unknown;
    decision: { form?: string; reason?: string } | null;
    terminal: { status: string; why: string } | null;
  };
  assert.equal(rejectedDetail.adopted, null);
  assert.equal(rejectedDetail.terminal?.status, 'failed');
  assert.ok(rejectedDetail.terminal!.why.includes('规划拒绝执行'));
  assert.equal(rejectedDetail.decision?.form, 'rejected', '拒绝记录未随采纳实例，仍按登记的 routing-decision.json 读到');
  assert.ok((rejectedDetail.decision?.reason ?? '').length > 0);
  assert.ok(rejectedDetail.terminal!.why.includes(rejectedDetail.decision!.reason!), '终态 why 带拒绝理由原文');

  // ③ 显式路径图：图内容非 run 持久物 → 诚实降级（ADR-011 决策 6）
  const lone = loadGraph(
    'graph: webonly@1.0.0\nnodes:\n  deliver: { preset: generalist@1.x, produces: [patch] }\nedges: []\n',
    ctx.registry,
    { ctx: 'webonly@1.0.0 (inline)' },
  );
  const loneRun = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph: lone,
    task: '降级夹具',
    jobs: 1,
    fake: { behaviors: {} },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(loneRun.status, 'delivered');
  const degraded = (await (await j(`${ctx.api}/api/projects/demo/runs/${loneRun.runId}/graph`)).json()) as {
    available: boolean;
    graphId: string;
    reason: string;
  };
  assert.equal(degraded.available, false);
  assert.equal(degraded.graphId, 'webonly@1.0.0');
  assert.ok(degraded.reason.length > 0);
});

test('web preset 契约清单：/api/presets 全字段（图节点详情「能做什么/产出什么」的数据源）', async (t) => {
  const ctx = await setup(t);
  const r = (await (await j(`${ctx.api}/api/presets`)).json()) as {
    dir: string;
    presets: {
      id: string;
      version: string;
      name?: string;
      description?: string;
      consumes: string[];
      produces: string[];
      outputs: Record<string, { channel: string; path?: string }>;
      completion: string;
      evidence: Record<string, { requires: string }>;
      budget?: { wall_clock_s?: number; max_attempts?: number; max_tokens?: number };
    }[];
  };
  assert.ok(r.presets.length >= 8, `发包 preset 全量在册，实得 ${r.presets.length}`);
  const coder = r.presets.find((p) => p.id === 'coder');
  if (coder === undefined) throw new Error('coder preset 不在契约清单');
  assert.ok(coder.completion.length > 0, '完成标准原文（节点「能做什么」）');
  assert.ok(coder.name !== undefined && coder.name.length > 0, 'preset.yml 人读名 join（契约卡人话行）');
  assert.ok(
    coder.description !== undefined && coder.description.includes('test-report'),
    'preset.yml 人读描述 join（含产出事实）',
  );
  assert.equal(coder.outputs.patch!.channel, 'git', 'patch 走 git 信道');
  assert.equal(coder.outputs['test-report']!.channel, 'file', 'test-report 走 file 信道');
  assert.equal(coder.outputs['test-report']!.path, '.dsh-outputs/test-report.json');
  assert.equal(coder.evidence.patch!.requires, 'test-report', '证据伴随规则');
  assert.equal(coder.budget?.wall_clock_s, undefined, 'ADR-035：内置 preset 不声明角色档位');
});

test('web 实际模型基线：/api/models 全局缺省档（型号 + 思考深度）+ dsh 环境聚合目录（ADR-016 修订二）', async (t) => {
  const ctx = await setup(t);
  // setup 的 home/dshhome 均为空夹具 → 诚实空基线 + deepseek 缺省目录（不依赖真机 dsh 环境）
  const empty = (await (await j(`${ctx.api}/api/models`)).json()) as {
    default?: string;
    reasoningEffort?: string;
    groups: { provider: string; models: { id: string }[] }[];
  };
  assert.equal(empty.default, undefined, '无 profile patch = default 缺席不造假');
  assert.equal(empty.reasoningEffort, undefined);
  assert.ok(empty.groups.some((g) => g.provider === 'deepseek-official' && g.models.some((m) => m.id === 'deepseek-flash')), 'deepseek 缺省目录随响应');

  // 种一份 profile patch 形态的全局缺省档（ADR-025：agent-default-model entry）
  mkdirSync(join(ctx.dshHome, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(
    join(ctx.dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml'),
    '- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-v4-pro\n    reasoningEffort: off\n',
  );
  const full = (await (await j(`${ctx.api}/api/models`)).json()) as {
    default?: string;
    reasoningEffort?: string;
    groups: { provider: string; models: { id: string }[] }[];
  };
  assert.equal(full.default, 'deepseek-v4-pro', '全局缺省型号');
  assert.equal(full.reasoningEffort, 'off', '思考深度基线');
  assert.ok(full.groups.every((g) => g.provider !== 'zai-coding-cn'), '空 dshhome 夹具不泄漏真机 provider');
});

test('nodespec preset.yml 人读元数据：解析与诚实降级（缺目录/坏 YAML/字段非字符串）', (t) => {
  const shipped = readPresetMeta(join(PRESETS, 'arch'));
  assert.equal(shipped.name, '架构师', '发包 preset 人读名');
  assert.ok((shipped.description ?? '').length > 0, '发包 preset 人读描述');

  const bad = tmpRoot(t);
  assert.deepEqual(readPresetMeta(join(bad, 'missing')), {}, '目录缺失 = 空对象');

  mkdirSync(join(bad, 'broken'), { recursive: true });
  writeFileSync(join(bad, 'broken', 'preset.yml'), 'name: [unclosed\n  description: {oops');
  assert.deepEqual(readPresetMeta(join(bad, 'broken')), {}, '坏 YAML = 空对象不抛');

  mkdirSync(join(bad, 'wrongtypes'), { recursive: true });
  writeFileSync(join(bad, 'wrongtypes', 'preset.yml'), 'name: 42\ndescription:\n  nested: true\n');
  assert.deepEqual(readPresetMeta(join(bad, 'wrongtypes')), {}, '字段非字符串/空 = 对应缺席');
});

test('web 制品端点：树 + 溯源 + 内容 + 路径校验', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);

  const tree = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts`)).json()) as {
    ref: string;
    items: { path: string; type: string }[];
    metas: Record<string, { preset?: string } | null>;
  };
  assert.equal(tree.ref, `refs/run/${runId}/artifacts`);
  const spec = tree.items.find((it) => it.path === 'requirement-1/spec.md');
  assert.ok(spec, 'file 信道制品入树');
  assert.ok(
    String(tree.metas['requirement-1']?.preset ?? '').startsWith('req-analyst'),
    '运行时写的溯源 meta 可读（preset 带版本）',
  );

  const content = await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts/requirement-1/spec.md`);
  assert.equal(content.status, 200);
  assert.ok((await content.text()).length > 0);

  const evil = await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts/%2E%2E%2Fx`);
  assert.equal(evil.status, 404, '路径遍历拒绝');
  const missing = await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts/nope.md`);
  assert.equal(missing.status, 404);
});

test('web 制品端点：按实际流程顺序（node_ready 派发序）排列，不按路径字母序', async (t) => {
  const ctx = await setup(t);
  const runId = 'rorder';
  mkdirSync(join(ctx.root, 'events'), { recursive: true });
  const log = new EventLog(join(ctx.root, 'events', `${runId}.jsonl`));
  log.append({ type: 'run_started', run: runId, graph: 'dev-flow@1.3.0', base: ctx.base });
  // 派发序故意与字母序相反：compose → requirement → architecture
  const flow: [string, string][] = [
    ['compose-1', 'compose'],
    ['requirement-1', 'requirement'],
    ['architecture-1', 'architecture'],
  ];
  for (const [inst, node] of flow) log.append({ type: 'node_ready', inst, node, attempt: 1 });
  const file = (name: string, body: string): string => {
    const p = join(ctx.tmp, name);
    writeFileSync(p, body);
    return p;
  };
  await registerArtifacts(
    ctx.repoDir,
    runId,
    [{ path: 'architecture-1/arch.yml', file: file('arch.yml', 'a: 1\n') }],
    { run: runId, node: 'architecture', inst: 'architecture-1', attempt: 1 },
  );
  await registerArtifacts(
    ctx.repoDir,
    runId,
    [{ path: 'compose-1/graph.yml', file: file('graph.yml', 'b: 2\n') }],
    { run: runId, node: 'compose', inst: 'compose-1', attempt: 1 },
  );
  await registerArtifacts(
    ctx.repoDir,
    runId,
    [{ path: 'requirement-1/spec.md', file: file('spec.md', '# spec\n') }],
    { run: runId, node: 'requirement', inst: 'requirement-1', attempt: 1 },
  );

  const tree = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts`)).json()) as {
    items: { path: string }[];
  };
  const groups = [...new Set(tree.items.map((it) => it.path.split('/')[0]!))].filter((d) => d !== '.meta');
  assert.deepEqual(groups, ['compose-1', 'requirement-1', 'architecture-1'], '按派发序，不按字母序');
});

test('web 动作面：POST run = spawn CLI 全链路（fake 默认 compose 两段式 delivered）+ 子进程退出态可查', async (t) => {
  const ctx = await setup(t);
  const before = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as { runs: { run: string }[] };
  assert.equal(before.runs.length, 0);

  const res = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'spawn 冒烟任务', fake: true }),
  });
  assert.equal(res.status, 202);
  const { pid } = (await res.json()) as { pid: number };

  await until(async () => {
    const list = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as {
      runs: { status: string }[];
    };
    return list.runs.length === 1 && list.runs[0]!.status === 'delivered';
  });
  const list = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as { runs: { status: string; graph: string }[] };
  assert.equal(list.runs[0]!.status, 'delivered');
  assert.ok(
    list.runs.every((r) => (RUN_WORDS as readonly string[]).includes(r.status)),
    '列表载荷闭集：runs[].status ∈ RUN_WORDS（ADR-019）',
  );
  assert.notEqual(list.runs[0]!.graph, 'compose@1.0.0', '两段式：终态图身份已切为采纳图');

  // spawn 退出态（只读观测面）：正常交付 = exited + code 0
  await until(async () => {
    const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean; code?: number };
    return rec.exited === true;
  });
  const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean; code?: number | null; output: string };
  assert.equal(rec.code, 0, `正常交付零退出码：${rec.output.slice(0, 200)}`);
  // 未知 pid 404
  assert.equal((await j(`${ctx.api}/api/spawns/99999999`)).status, 404);

  // 秒死 run：死因输出可查（CLI error 行走 stdout；preset/图参数问题不再只有泛泛提示）
  const bad = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'spawn 必败任务', fake: true, base: 'no-such-branch' }),
  });
  assert.equal(bad.status, 202);
  const badPid = ((await bad.json()) as { pid: number }).pid;
  await until(async () => {
    const r = (await (await j(`${ctx.api}/api/spawns/${badPid}`)).json()) as { exited: boolean };
    return r.exited === true;
  }, 20_000);
  const badRec = (await (await j(`${ctx.api}/api/spawns/${badPid}`)).json()) as { code: number | null; output: string };
  assert.notEqual(badRec.code, 0, '未知起点分支子进程非零退出');
  assert.ok(badRec.output.includes('error:'), `死因已捕获：${badRec.output.slice(0, 200)}`);
});

test('web 动作面：POST run 节点级覆盖（ADR-016 修订）——非法值 400；合法覆盖翻译旗标经门禁 confirm 回放记入 run_started', async (t) => {
  const ctx = await setup(t);

  // 服务端封闭集合校验：诚实 400（优于 CLI 子进程秒死）
  const badModel = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'x', graph: 'dev-flow@1.3.0', nodeModels: { requirement: 'turbo' } }),
  });
  assert.equal(badModel.status, 400);
  assert.ok(((await badModel.json()) as { error: string }).error.includes('turbo'));

  const badEffort = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'x', graph: 'dev-flow@1.3.0', nodeEfforts: { requirement: 'mega' } }),
  });
  assert.equal(badEffort.status, 400, '未知思考深度 = 400');

  const noGraph = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'x', nodeModels: { requirement: 'deepseek-official/deepseek-v4-pro' } }),
  });
  assert.equal(noGraph.status, 400, '无 graph 带覆盖 = 400（现场构图节点未定）');

  const badBudget = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'x', graph: 'dev-flow@1.3.0', nodeBudgets: { requirement: -5 } }),
  });
  assert.equal(badBudget.status, 400);

  const badTime = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'x', graph: 'dev-flow@1.3.0', nodeTimes: { requirement: 0 } }),
  });
  assert.equal(badTime.status, 400, '非正整数秒时限 = 400');

  // 合法覆盖全链：spawn CLI（旗标翻译）→ FAKE 停在人工门禁（dev-flow testing→deploy）→
  // confirm 放行（resume 等价——覆盖经 run_started 回放）→ delivered
  const res = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      task: '覆盖全链冒烟',
      graph: 'dev-flow@1.3.0',
      fake: true,
      nodeModels: { requirement: 'deepseek-official/deepseek-v4-pro', testing: 'deepseek-official/deepseek-flash' },
      nodeEfforts: { requirement: 'off' },
      nodeBudgets: { requirement: 600000 },
      nodeTimes: { requirement: 7200 },
    }),
  });
  assert.equal(res.status, 202);
  await until(async () => {
    const list = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as { runs: { awaitingGate: boolean }[] };
    return list.runs.length === 1 && list.runs[0]!.awaitingGate === true;
  }, 150_000); // Windows spawn CLI 全链实测 30~60s（§8.61），60s WSL 标定临界
  const gateList = (await (await j(`${ctx.api}/api/projects/demo/runs`)).json()) as { runs: { run: string }[] };
  const runId = gateList.runs[0]!.run;

  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 150_000); // Windows spawn CLI 全链实测 30~60s（§8.61），60s WSL 标定临界

  // 详情 payload 透出 run 覆盖（run 会话图示/注意力卡的覆盖事实源）
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    run: { nodeModels?: Record<string, string>; nodeEfforts?: Record<string, string>; nodeBudgets?: Record<string, number>; nodeTimes?: Record<string, number> };
  };
  assert.deepEqual(detail.run.nodeModels, { requirement: 'deepseek-official/deepseek-v4-pro', testing: 'deepseek-official/deepseek-flash' });
  assert.deepEqual(detail.run.nodeEfforts, { requirement: 'off' });
  assert.deepEqual(detail.run.nodeBudgets, { requirement: 600000 });
  assert.deepEqual(detail.run.nodeTimes, { requirement: 7200 });

  // 覆盖事实只在首条 run_started 落盘一次；confirm 续跑不重发（事件溯源）
  const eventsFile = join(ctx.home, 'projects', 'demo', 'events', `${runId}.jsonl`);
  const lines = readFileSync(eventsFile, 'utf8').split('\n').filter((l) => l.length > 0);
  const startedLines = lines.filter((l) => l.includes('"run_started"'));
  assert.equal(startedLines.length, 1, 'run_started 只落盘一次');
  const started = JSON.parse(startedLines[0]!) as {
    node_models?: Record<string, string>;
    node_efforts?: Record<string, string>;
    node_budgets?: Record<string, number>;
  };
  assert.deepEqual(started.node_models, { requirement: 'deepseek-official/deepseek-v4-pro', testing: 'deepseek-official/deepseek-flash' });
  assert.deepEqual(started.node_efforts, { requirement: 'off' });
  assert.deepEqual(started.node_budgets, { requirement: 600000 });
});

test('web 动作面：POST confirm 门禁放行续跑 delivered', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);

  const res = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(res.status, 202);

  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);
  // fake 身份跟随（T18.5）：confirm 不带 --fake 仍以桩续跑，不会真烧
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as { run: { fake?: boolean } };
  assert.equal(detail.run.fake, true);
});

test('web SSE：连接全量重放 + 增量尾推', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const url = `${ctx.api}/api/projects/demo/runs/${runId}/events`;

  const ac = new AbortController();
  const res = await fetch(url, { signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /text\/event-stream/);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  const lines: string[] = [];
  let buf = '';
  const drain = (): void => {
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const l of frame.split('\n')) {
        if (l.startsWith('data: ')) lines.push(l.slice('data: '.length));
      }
    }
  };

  // ① 全量重放：门禁夹具 run 的既有事件。2s 静默 ≠ 流结束（Windows 事件间隔可超 2s）——
  // 超时 sentinel 续轮询，真 done 才退出；pending 复用防孤儿 read 吞 chunk（同 752 用例纪律）
  let pending: Promise<{ done: boolean; value?: Uint8Array }> | null = null;
  const readChunk = async (): Promise<{ done: boolean; value?: Uint8Array } | null> => {
    pending ??= reader.read();
    const r = await Promise.race([
      pending,
      new Promise<null>((r2) => setTimeout(() => r2(null), 2_000)),
    ]);
    if (r === null) return null;
    pending = null;
    return r;
  };
  const replayDeadline = Date.now() + 10_000;
  while (lines.length < 5 && Date.now() < replayDeadline) {
    const r = await readChunk();
    if (r === null || r.done) continue;
    buf += dec.decode(r.value, { stream: true });
    drain();
  }
  assert.ok(lines.length >= 5, `全量重放，实得 ${lines.length} 行`);
  assert.ok(lines.some((l) => l.includes('"run_started"')));
  assert.ok(lines.some((l) => l.includes('"interrupt_fired"')));

  // ② 增量：confirm 续跑追加的事件经尾推到达（同上——节点间隔 >2s 是常态）
  const confirmRes = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    body: '{}',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(confirmRes.status, 202);
  const incDeadline = Date.now() + 90_000; // Windows web confirm 链实测 23~40s（§8.61）
  while (!lines.some((l) => l.includes('"run_terminal"')) && Date.now() < incDeadline) {
    const r = await readChunk();
    if (r === null || r.done) continue;
    buf += dec.decode(r.value, { stream: true });
    drain();
  }
  ac.abort();
  try {
    await reader.cancel();
  } catch {
    // 已 abort
  }
  assert.ok(lines.some((l) => l.includes('"run_terminal"')), '增量尾推到达 run_terminal');
});

test('web 静态：/ 返回页面（未构建提示页或 dist/web 首页）', async (t) => {
  const ctx = await setup(t);
  const res = await j(`${ctx.api}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /text\/html/);
  assert.ok((await res.text()).includes('Lura'));
});

test('web 参数校验：非法 slug/runId 404、POST 缺 task 400', async (t) => {
  const ctx = await setup(t);
  const badRun = await j(`${ctx.api}/api/projects/demo/runs/%2E%2Eevil`);
  assert.equal(badRun.status, 404);
  const noTask = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fake: true }),
  });
  assert.equal(noTask.status, 400);
  const badJson = await j(`${ctx.api}/api/projects/demo/runs`, {
    method: 'POST',
    body: 'not-json',
  });
  assert.equal(badJson.status, 400);
});

// ---------------------------------------------------------------------------------
// 节点会话只读读面（M20 T20.2，ADR-012 决策 3）：详情 worktree 透出 + 端点三态诚实降级 + 归档/SSE

/** 在假 dsh home 里造一份会话档（多帧 zstd 或明文），header.cwd = 指定 worktree；每次种植独立会话目录。
 * versionedName: 文件名带版本段 `session.vN.jsonl(.zstd)`（dsh 0.1.5-rc.1 起命名），缺省旧名 `session.jsonl(.zstd)`。 */
let plantSeq = 0;
async function plantSession(
  dshHome: string,
  worktree: string,
  lines: string[],
  opts: { version?: number; plain?: boolean; versionedName?: boolean } = {},
): Promise<string> {
  const { mkdirSync, writeFileSync, appendFileSync } = await import('node:fs');
  const { projectKey } = await import('../src/web/dshsessions.ts');
  const dir = join(dshHome, 'sessions', projectKey(worktree), `session-${String(plantSeq++).padStart(6, '0')}-test`);
  mkdirSync(dir, { recursive: true });
  const version = opts.version ?? 0;
  const seg = opts.versionedName === true ? `.v${version}` : '';
  const file = join(dir, opts.plain === true ? `session${seg}.jsonl` : `session${seg}.jsonl.zstd`);
  const header = lines[0]!.replace('"version":0', `"version":${version}`);
  if (opts.plain === true) {
    writeFileSync(file, `${header}\n${lines.slice(1).join('\n')}\n`);
    return file;
  }
  const { zstdCompressSync } = await import('node:zlib');
  writeFileSync(file, zstdCompressSync(Buffer.from(`${header}\n`)));
  if (lines.length > 1) appendFileSync(file, zstdCompressSync(Buffer.from(`${lines.slice(1).join('\n')}\n`)));
  return file;
}

const SESSION_LINES = [
  '{"type":"session","version":0,"id":"session-00000000-test","createdAt":42,"cwd":"PLACEHOLDER","delegationDepth":0,"agentPreset":"coder@2.1.0"}',
  '{"type":"user/message","seq":0,"time":1,"surfaceOp":"append","data":{"id":"m0","role":"user","content":[{"type":"text","text":"job 文本"}],"source":{"kind":"user"}}}',
  '{"type":"assistant/message","seq":1,"time":2,"surfaceOp":"append","data":{"turn":1,"step":1,"message":{"id":"a1","role":"assistant","content":[{"type":"text","text":"交付摘要"}],"source":{"kind":"model"}}}}',
];

test('web 会话读面：fake run 诚实降级 + 详情透出 worktree 路径', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    insts: { inst: string; worktree?: string }[];
  };
  const req1 = detail.insts.find((i) => i.inst === 'requirement-1')!;
  assert.ok(req1.worktree && req1.worktree.length > 0, '详情 JSON 透出 worktree 路径（反查键）');

  const fake = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/insts/requirement-1/session`)).json()) as {
    available: boolean;
    reason: string;
  };
  assert.equal(fake.available, false);
  assert.match(fake.reason, /演示模式节点（FAKE 桩）不产生 dsh 会话/, 'fake run 缺档原因点明身份');

  const noInst = await j(`${ctx.api}/api/projects/demo/runs/${runId}/insts/ghost-9/session`);
  assert.equal(noInst.status, 404);
});

test('web 会话读面：归档快照（mode/折叠行）+ cwd 精确匹配 + 版本门禁 + 明文形态', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    insts: { inst: string; worktree?: string }[];
  };
  const wt = detail.insts.find((i) => i.inst === 'requirement-1')!.worktree!;
  const dshHome = join(ctx.root, 'dshhome');
  await plantSession(dshHome, wt, SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(wt).slice(1, -1)) : l)));
  // 同目录放一份 cwd 不匹配的档（模拟 251 截断碰撞），必须被精确匹配排除
  await plantSession(
    dshHome,
    wt,
    SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(`${wt}-other`).slice(1, -1)) : l)),
  ).then((f) => f);
  const { port, close } = await startWebServer({ home: ctx.home, presetsDir: PRESETS, dshHome, port: 0 });
  t.after(() => close());
  const api = `http://127.0.0.1:${port}`;

  const snap = (await (await j(`${api}/api/projects/demo/runs/${runId}/insts/requirement-1/session`)).json()) as {
    available: boolean;
    mode: string;
    header: { id: string; agentPreset?: string };
    rows: { kind: string; text?: string }[];
  };
  assert.equal(snap.available, true);
  assert.equal(snap.mode, 'live', '门禁未放行 = run 非终态');
  assert.equal(snap.header.agentPreset, 'coder@2.1.0');
  assert.deepEqual(snap.rows.map((r) => r.kind), ['user', 'assistant']);
  assert.equal(snap.rows[0]!.text, 'job 文本');
  assert.equal(snap.rows[1]!.text, '交付摘要');

  // 版本门禁：architecture-1 的档写成 version 99 → 拒读提示
  const wt2 = detail.insts.find((i) => i.inst === 'architecture-1')!.worktree!;
  await plantSession(dshHome, wt2, SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(wt2).slice(1, -1)) : l)), { version: 99 });
  const unsupported = (await (await j(`${api}/api/projects/demo/runs/${runId}/insts/architecture-1/session`)).json()) as {
    available: boolean;
    reason: string;
  };
  assert.equal(unsupported.available, false);
  assert.match(unsupported.reason, /unsupported-version/);

  // 无档实例：coding 轨无会话 → session-not-found
  const wt3 = detail.insts.find((i) => i.inst.startsWith('coding-'))!.worktree!;
  void wt3;
  const missing = (await (await j(`${api}/api/projects/demo/runs/${runId}/insts/deploy-1/session`)).json()) as {
    available: boolean;
    reason: string;
  };
  assert.equal(missing.available, false);
  assert.match(missing.reason, /no-worktree|session-not-found/, 'deploy 未物化（门禁停在 ready）→ 无 worktree 记录');

  // 明文 .jsonl 形态（dsh 压缩关闭配置）同通路
  const wt4 = detail.insts.find((i) => i.inst.startsWith('testing-'))!.worktree!;
  await plantSession(dshHome, wt4, SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(wt4).slice(1, -1)) : l)), { plain: true });
  const plain = (await (await j(`${api}/api/projects/demo/runs/${runId}/insts/${detail.insts.find((i) => i.inst.startsWith('testing-'))!.inst}/session`)).json()) as {
    available: boolean;
    rows: { kind: string }[];
  };
  assert.equal(plain.available, true);
  assert.equal(plain.rows.length, 2);
});

test('web 会话读面：v4/v3/v0 三代档各归各位，同目录 v3+v4 并存选高版不回退，未来版本段显式拒读', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    insts: { inst: string; worktree?: string }[];
  };
  const dshHome = join(ctx.root, 'dshhome3');
  const { port, close } = await startWebServer({ home: ctx.home, presetsDir: PRESETS, dshHome, port: 0 });
  t.after(() => close());
  const api = `http://127.0.0.1:${port}`;

  // v3 档（session.v3.jsonl.zstd + header version 3）：dsh 0.1.5-rc.1 起的格式
  const wt1 = detail.insts.find((i) => i.inst === 'requirement-1')!.worktree!;
  await plantSession(
    dshHome, wt1,
    SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(wt1).slice(1, -1)) : l)),
    { version: 3, versionedName: true },
  );
  // v0 旧档（session.jsonl.zstd，无版本段）：0.1.5-rc.1 前的存量格式——同 run 并存必须同样可读
  const wt2 = detail.insts.find((i) => i.inst === 'architecture-1')!.worktree!;
  await plantSession(dshHome, wt2, SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(wt2).slice(1, -1)) : l)));

  const snapOf = async (inst: string): Promise<{ available: boolean; reason?: string; rows?: { kind: string }[]; header?: { version: number } }> =>
    (await (await j(`${api}/api/projects/demo/runs/${runId}/insts/${inst}/session`)).json());
  for (const inst of ['requirement-1', 'architecture-1']) {
    const s = await snapOf(inst);
    assert.equal(s.available, true, `${inst}（${inst === 'requirement-1' ? 'v3' : 'v0'} 档）可读${s.reason ?? ''}`);
    assert.deepEqual(s.rows!.map((r) => r.kind), ['user', 'assistant']);
  }

  // 升级时刻同一会话目录 v3+v4 两代并存（issue #3 边界）：版本段高者优先选中 v4（真身）且放行——
  // 不因 v4 拒读而回退 v3 旧档（截断内容冒充完整是误导），也不双计
  const tester = detail.insts.find((i) => i.inst.startsWith('testing-'))!;
  const v3File = await plantSession(
    dshHome, tester.worktree!,
    SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(tester.worktree!).slice(1, -1)) : l)),
    { version: 3, versionedName: true },
  );
  const { zstdCompressSync } = await import('node:zlib');
  const v4Lines = SESSION_LINES.map((l, i) => {
    if (i !== 0) return l;
    return l.replace('PLACEHOLDER', JSON.stringify(tester.worktree!).slice(1, -1))
      .replace('"version":0', '"version":4')
      .replace('"delegationDepth":0', '"delegationDepth":0,"isSeeded":false');
  });
  writeFileSync(join(dirname(v3File), 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(`${v4Lines.join('\n')}\n`)));
  const coexist = await snapOf(tester.inst);
  assert.equal(coexist.available, true, `v3+v4 并存选高版 v4 可读${coexist.reason ?? ''}`);
  assert.equal(coexist.header?.version, 4, '选中的是 v4 档（版本段高者优先，不回退旧档）');
  assert.deepEqual(coexist.rows!.map((r) => r.kind), ['user', 'assistant']);

  // 未来版本段名（session.v9.jsonl.zstd + header version 9）：档存在但门禁显式拒读——
  // 宽模式命名的意义所在：拒读为 unsupported-version 而非静默 session-not-found
  const coding = detail.insts.find((i) => i.inst.startsWith('coding-'))!;
  await plantSession(
    dshHome, coding.worktree!,
    SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(coding.worktree!).slice(1, -1)) : l)),
    { version: 9, versionedName: true },
  );
  const future = await snapOf(coding.inst);
  assert.equal(future.available, false);
  assert.match(future.reason!, /unsupported-version/);
});

test('web 会话读面：SSE stream 增量快照（追加帧到达新折叠行）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    insts: { inst: string; worktree?: string }[];
  };
  const inst = detail.insts.find((i) => i.inst === 'requirement-1')!;
  const dshHome = join(ctx.root, 'dshhome2');
  const file = await plantSession(dshHome, inst.worktree!, SESSION_LINES.map((l, i) => (i === 0 ? l.replace('PLACEHOLDER', JSON.stringify(inst.worktree!).slice(1, -1)) : l)).slice(0, 2));
  const { port, close } = await startWebServer({ home: ctx.home, presetsDir: PRESETS, dshHome, port: 0 });
  t.after(() => close());
  const api = `http://127.0.0.1:${port}`;

  const ac = new AbortController();
  const res = await fetch(`${api}/api/projects/demo/runs/${runId}/insts/requirement-1/session/stream`, { signal: ac.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type')!, /text\/event-stream/);
  const reader = res.body!.getReader();
  const dec = new TextDecoder();
  const frames: unknown[] = [];
  let buf = '';
  const drain = (): void => {
    let idx: number;
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const frame = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const l of frame.split('\n')) {
        if (l.startsWith('data: ')) frames.push(JSON.parse(l.slice('data: '.length)));
      }
    }
  };
  // 超时不得遗留孤儿 read()——它会吞掉后来唯一一次写入的 chunk（本用例追加帧只有一次）
  let pending: Promise<{ done: boolean; value?: Uint8Array }> | null = null;
  const readOnce = async (): Promise<void> => {
    pending ??= reader.read();
    const r = await Promise.race([
      pending,
      new Promise<undefined>((r2) => setTimeout(() => r2(undefined), 2_000)),
    ]);
    if (r === undefined) return;
    pending = null;
    buf += dec.decode(r.value, { stream: true });
    drain();
  };
  await readOnce();
  await readOnce();
  assert.ok(frames.length >= 1, '首帧快照到达');
  const first = frames[0] as { rows: { kind: string; text?: string }[] };
  assert.equal(first.rows.length, 1, '初始只落了 header + user 行');
  assert.equal(first.rows[0]!.text, 'job 文本');

  // 追加一帧（模拟 dsh flush）：assistant 行经增量尾推 + server 折叠到达
  const { appendFileSync } = await import('node:fs');
  const { zstdCompressSync } = await import('node:zlib');
  appendFileSync(file, zstdCompressSync(Buffer.from(`${SESSION_LINES[2]}\n`)));
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    await readOnce();
    const last = frames[frames.length - 1] as { rows: { kind: string; text?: string }[] };
    if (frames.length >= 2 && last.rows.length === 2 && last.rows[1]!.text === '交付摘要') break;
  }
  ac.abort();
  try {
    await reader.cancel();
  } catch {
    // 已 abort
  }
  const last = frames[frames.length - 1] as { rows: { kind: string; text?: string }[] };
  assert.equal(last.rows.length, 2, '追加帧后快照含 assistant 行');
  assert.equal(last.rows[1]!.text, '交付摘要');
});

test('web ADR-037：修订摘要、历史图端点、resume 转发与 confirm 拒绝', async (t: TestContext) => {
  const ctx = await setup(t);
  const baseText = 'graph: web-revision@1.0.0\nnodes:\n  first: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n';
  const first = await runGraph({
    root: ctx.root, repoDir: ctx.repoDir, base: ctx.base, graph: loadGraph(baseText, ctx.registry),
    graphText: baseText, task: 'web 修订', jobs: 1, nodeTimes: { first: 5 },
    fake: { behaviors: { first: 'timeout' } }, registry: ctx.registry, home: ctx.home, presetsDir: PRESETS,
  });
  assert.equal(first.status, 'failed');
  const runId = first.runId;
  const eventsFile = join(ctx.root, 'events', `${runId}.jsonl`);
  const candidate = join(ctx.tmp, 'web-candidate.yml');
  const candidateText = 'graph: web-revision@2.0.0\nnodes:\n  first: { preset: req-analyst@1.x, produces: [spec] }\n  extra: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n';
  writeFileSync(candidate, candidateText);

  const resumed = await j(`${ctx.api}/api/projects/demo/runs/${runId}/resume`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ graph: candidate, retry: true }),
  });
  assert.equal(resumed.status, 202);
  await until(() => {
    try {
      return readFileSync(eventsFile, 'utf8').includes('"status":"delivered"');
    } catch {
      return false;
    }
  });
  const events = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line) as { type: string; rev?: number; inst?: string });
  assert.equal(events.filter((e) => e.type === 'graph_revised').length, 1);
  assert.ok(events.some((e) => e.type === 'spawned' && e.inst === 'extra-1'));

  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    summary: { graphRev: number; revisions: { rev: number; parent: number; graph: string }[] };
    insts: { inst: string; rev: number }[];
  };
  assert.equal(detail.summary.graphRev, 2);
  assert.deepEqual(detail.summary.revisions.map((r) => [r.rev, r.parent, r.graph]), [[2, 1, 'web-revision@2.0.0']]);
  assert.equal(detail.insts.find((i) => i.inst === 'extra-1')?.rev, 2);

  const current = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/graph`)).json()) as {
    available: boolean; source: string; rev: number; graphId: string; graph: { version: string; nodes: Record<string, unknown> };
  };
  assert.equal(current.available, true);
  assert.equal(current.source, 'archive');
  assert.equal(current.rev, 2);
  assert.equal(current.graphId, 'web-revision@2.0.0');
  assert.ok(current.graph.nodes.extra);

  const historical = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/graph?rev=1`)).json()) as {
    available: boolean; source: string; rev: number; graphId: string; graph: { version: string; nodes: Record<string, unknown> };
  };
  assert.equal(historical.available, true);
  assert.equal(historical.source, 'archive');
  assert.equal(historical.rev, 1);
  assert.equal(historical.graphId, 'web-revision@1.0.0', '历史端点返回所请求修订的身份，不冒用当前版本');
  assert.equal(historical.graph.nodes.extra, undefined);
  const missing = await j(`${ctx.api}/api/projects/demo/runs/${runId}/graph?rev=3`);
  assert.equal(missing.status, 404);

  const rejected = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ graph: candidate }),
  });
  assert.equal(rejected.status, 400);
  assert.ok(((await rejected.json()) as { error: string }).error.includes('confirm 不接受 graph'));
});
test('web 图库与注册图（M21）：清单 source / 单图预览 / run 图 registered 形态 / save-graph 沉淀', async (t) => {
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const ctx = await setup(t);

  // 种一张注册图（模拟 graphs register 落盘后的形态；CLI 侧执法已由 cli.test 覆盖）
  const webonly =
    'graph: webonly@1.0.0\ndescription: web 测试图：验证 description 元数据随清单与预览供出\nnodes:\n  deliver: { preset: generalist@1.x, produces: [patch] }\nedges: []\n';
  mkdirSync(join(ctx.home, 'graphs'), { recursive: true });
  writeFileSync(join(ctx.home, 'graphs', 'webonly@1.0.0.yml'), webonly);

  // 清单：注册图 + 内置图并列，source 字段可辨；description 随清单项供出（§8.70，缺省诚实缺席）
  const graphs = (await (await j(`${ctx.api}/api/graphs`)).json()) as {
    graphs: { id: string; source: string; nodes: number; description?: string }[];
  };
  const reg = graphs.graphs.find((g) => g.id === 'webonly@1.0.0');
  assert.ok(reg, '注册图进清单');
  assert.equal(reg!.source, 'registered');
  assert.equal(reg!.nodes, 1);
  assert.equal(reg!.description, 'web 测试图：验证 description 元数据随清单与预览供出');
  assert.ok(graphs.graphs.some((g) => g.id === 'compose@1.0.0' && g.source === 'builtin'), JSON.stringify(graphs));
  assert.ok(graphs.graphs.some((g) => g.id === 'compose@1.0.0' && g.description !== undefined), '内置图 description 供出');

  // 单图预览（id 经 URL 编码，@ 与 . 直达）；GraphDoc 透传携带 description
  const preview = (await (await j(`${ctx.api}/api/graphs/${encodeURIComponent('webonly@1.0.0')}`)).json()) as {
    available: boolean;
    source: string;
    graph: { nodes: Record<string, unknown>; description?: string };
  };
  assert.equal(preview.available, true);
  assert.equal(preview.source, 'registered');
  assert.ok(preview.graph.nodes.deliver !== undefined);
  assert.equal(preview.graph.description, 'web 测试图：验证 description 元数据随清单与预览供出');
  const unknown = (await (await j(`${ctx.api}/api/graphs/${encodeURIComponent('nope@1.0.0')}`)).json()) as {
    available: boolean;
    reason: string;
  };
  assert.equal(unknown.available, false);
  assert.ok(unknown.reason.length > 0);

  // run 图 registered 形态：inline 同 id 图 run（路径语义）→ 按 id 从注册处回读，降级面收窄
  const lone = loadGraph(webonly, ctx.registry, { ctx: 'webonly inline' });
  const run = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph: lone,
    task: 'registered 形态夹具',
    jobs: 1,
    fake: { behaviors: {} },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(run.status, 'delivered');
  const graphJson = (await (await j(`${ctx.api}/api/projects/demo/runs/${run.runId}/graph`)).json()) as {
    available: boolean;
    source: string;
  };
  assert.equal(graphJson.available, true);
  assert.equal(graphJson.source, 'registered');

  // save-graph：普通 run 不再要求 adopted 锚点；派发 CLI 后同样返回 202
  const gated = await gatedRun(ctx);
  const plainSave = await j(`${ctx.api}/api/projects/demo/runs/${gated}/save-graph`, { method: 'POST' });
  assert.equal(plainSave.status, 202);

  // save-graph：两段式 run → 202 spawn → 沉淀文件出现并进图库清单
  const adopted = await runGraph({
    root: ctx.root,
    repoDir: ctx.repoDir,
    base: ctx.base,
    graph: loadBuiltinGraph('compose', ctx.registry),
    task: '沉淀夹具',
    jobs: 1,
    fake: { behaviors: {} },
    registry: ctx.registry,
    home: ctx.home,
    presetsDir: PRESETS,
  });
  assert.equal(adopted.status, 'delivered');
  const save = await j(`${ctx.api}/api/projects/demo/runs/${adopted.runId}/save-graph`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(save.status, 202);
  const savedFile = join(ctx.home, 'graphs', 'single@1.0.0.yml');
  await until(() => existsSync(savedFile), 20_000);
  const after = (await (await j(`${ctx.api}/api/graphs`)).json()) as { graphs: { id: string; source: string }[] };
  assert.ok(after.graphs.some((g) => g.id === 'single@1.0.0' && g.source === 'registered'), '沉淀图入清单');
});

test('web 图工坊端点（M22）：创建/快照/发消息/SSE/定稿 + 只读与缺省真会话', async (t) => {
  const { existsSync } = await import('node:fs');
  const ctx = await setup(t);

  // 创建（显式 fake:true = FAKE 桩测试面，plan 注入行为序列）→ 202 + id
  const created = await j(`${ctx.api}/api/studio/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '做个登录功能图', fake: true, plan: ['ok', 'invalid'] }),
  });
  assert.equal(created.status, 202);
  const { id } = (await created.json()) as { id: string };

  // 首轮完成：快照 = 拼接 rows + 工件验证绿 + 图文档随附
  // 回合完成 = 轮进程退出（busy 清除）；档与工件由子进程先于退出落盘——只看 turns/valid 会在
  // 退出前抢跑（Windows 高负载下进程收尾可达数百毫秒），故完成条件一律带 busy === false
  await until(async () => {
    const snap = (await (await j(`${ctx.api}/api/studio/sessions/${id}`)).json()) as {
      turns: number;
      rows: { kind: string; text?: string }[];
      artifact: { present: boolean; valid: boolean; graphId?: string };
      graph?: { nodes: Record<string, unknown> };
      active: boolean;
      busy: boolean;
    };
    return snap.turns === 1 && snap.artifact.valid === true && snap.busy === false;
  });
  const snap1 = (await (await j(`${ctx.api}/api/studio/sessions/${id}`)).json()) as {
    rows: { kind: string; text?: string }[];
    artifact: { graphId?: string };
    graph?: { nodes: Record<string, unknown> };
    busy: boolean;
    active: boolean;
  };
  assert.ok(snap1.rows.some((r) => r.kind === 'user' && (r.text ?? '').includes('登录功能')), 'task 原文入档');
  assert.ok(snap1.rows.some((r) => r.kind === 'assistant'), '回复入档');
  assert.equal(snap1.artifact.graphId, 'single@1.0.0');
  assert.ok(snap1.graph?.nodes.deliver !== undefined, 'valid 时附图文档');
  assert.equal(snap1.active, true);
  assert.equal(snap1.busy, false, '回合完成后非 busy');

  // 发第二轮（plan[1]=invalid）→ 工件红 + 错误原文
  const sent = await j(`${ctx.api}/api/studio/sessions/${id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '改成带测试节点的线性流' }),
  });
  assert.equal(sent.status, 202);
  await until(async () => {
    const snap = (await (await j(`${ctx.api}/api/studio/sessions/${id}`)).json()) as {
      turns: number;
      artifact: { valid: boolean; errors?: string };
      busy: boolean;
    };
    return snap.turns === 2 && snap.artifact.valid === false && snap.busy === false;
  });
  const snap2 = (await (await j(`${ctx.api}/api/studio/sessions/${id}`)).json()) as { artifact: { errors?: string } };
  assert.ok(snap2.artifact.errors!.includes('rejected'), snap2.artifact.errors);

  // 不合法工件定稿 = 400 如实拒绝
  const badFin = await j(`${ctx.api}/api/studio/sessions/${id}/finalize`, { method: 'POST' });
  assert.equal(badFin.status, 400);

  // 第三轮修正（plan 越界缺省 ok）→ 绿 → 定稿 202 → spawn CLI 落盘入注册处
  await j(`${ctx.api}/api/studio/sessions/${id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '修回来' }),
  });
  await until(async () => {
    const snap = (await (await j(`${ctx.api}/api/studio/sessions/${id}`)).json()) as { turns: number; artifact: { valid: boolean }; busy: boolean };
    return snap.turns === 3 && snap.artifact.valid === true && snap.busy === false;
  });
  const fin = await j(`${ctx.api}/api/studio/sessions/${id}/finalize`, { method: 'POST' });
  assert.equal(fin.status, 202);
  const savedFile = join(ctx.home, 'graphs', 'single@1.0.0.yml');
  await until(() => existsSync(savedFile), 20_000);
  const graphs = (await (await j(`${ctx.api}/api/graphs`)).json()) as { graphs: { id: string; source: string }[] };
  assert.ok(graphs.graphs.some((g) => g.id === 'single@1.0.0' && g.source === 'registered'), '定稿图入图库清单');

  // SSE：连接收初始帧，发新一轮后收新轮帧（复用 pending read 防 M20 孤儿吞 chunk 教训）
  const es = await fetch(`${ctx.api}/api/studio/sessions/${id}/stream`);
  assert.equal(es.status, 200);
  const reader = es.body!.getReader();
  let pending = reader.read();
  const first = (await Promise.race([
    pending,
    new Promise((_, rej) => setTimeout(() => rej(new Error('SSE 初始帧超时')), 5_000)),
  ])) as ReadableStreamReadResult<Uint8Array>;
  pending = reader.read();
  assert.ok(new TextDecoder().decode(first.value).includes('"rows"'), 'SSE 初始快照帧');
  await j(`${ctx.api}/api/studio/sessions/${id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: '再聊一轮' }),
  });
  let sawNewTurn = false;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && !sawNewTurn) {
    const r = (await Promise.race([
      pending,
      new Promise((_, rej) => setTimeout(() => rej(new Error('SSE 增量超时')), 5_000)),
    ])) as ReadableStreamReadResult<Uint8Array>;
    pending = reader.read();
    if (new TextDecoder().decode(r.value).includes('"turns":4')) sawNewTurn = true;
  }
  assert.ok(sawNewTurn, 'SSE 推送第 4 轮帧');
  await reader.cancel().catch(() => undefined);

  // 空消息 400；未知会话 404（缺省 = 真会话：fake 仅显式 true 开启，产品面不提供演示模式）
  const empty = await j(`${ctx.api}/api/studio/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '  ' }),
  });
  assert.equal(empty.status, 400);
  const missing = await j(`${ctx.api}/api/studio/sessions/stnope`);
  assert.equal(missing.status, 404);

  // lastTurn 观测面（§8.43：修复「失败轮静默无观测」）：fail 轮 → 快照带死因
  const failing = await j(`${ctx.api}/api/studio/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: '观测面用例', fake: true, plan: ['fail'] }),
  });
  assert.equal(failing.status, 202);
  const fid = ((await failing.json()) as { id: string }).id;
  await until(async () => {
    const snap = (await (await j(`${ctx.api}/api/studio/sessions/${fid}`)).json()) as {
      busy: boolean;
      lastTurn?: { exitCode: number | null; stderr: string };
    };
    return snap.busy === false && snap.lastTurn !== undefined;
  });
  const failed = (await (await j(`${ctx.api}/api/studio/sessions/${fid}`)).json()) as {
    lastTurn?: { turn: number; exitCode: number | null; timedOut: boolean; stderr: string };
  };
  assert.equal(failed.lastTurn!.exitCode, 1, 'fail 轮非零退出');
  assert.ok(failed.lastTurn!.stderr.includes('zstd'), `stderr 死因呈现：${failed.lastTurn!.stderr}`);
  assert.equal(failed.lastTurn!.timedOut, false);

  // 列表呈现：0 轮失败会话不消失（死因入口可达），首条消息摘要随行
  const listed = (await (await j(`${ctx.api}/api/studio/sessions`)).json()) as {
    sessions: { id: string; turns: number; firstMessage?: string; lastFailTurn?: number; valid: boolean }[];
  };
  const failRow = listed.sessions.find((s) => s.id === fid);
  assert.ok(failRow !== undefined, '首轮失败的会话仍在列表（死因入口）');
  assert.equal(failRow!.turns, 0);
  assert.equal(failRow!.lastFailTurn, 1, '失败轮号随行');
  const okRow = listed.sessions.find((s) => s.id === id);
  assert.ok(okRow !== undefined, '正常会话在列');
  assert.ok(okRow!.firstMessage!.includes('登录功能'), `首条消息摘要：${okRow!.firstMessage}`);
});

test('web M23：branches 随源同步刷新；report 端点透传交付报告；图片制品 Content-Type 分派（ADR-014）', async (t) => {
  const ctx = await setup(t);

  // 源信息：本地路径源 → intoDefault 即用户工作副本（同步目标零输入推导）
  const src = (await (await j(`${ctx.api}/api/projects/demo/source`)).json()) as {
    kind: string;
    intoDefault?: string;
  };
  assert.equal(src.kind, 'local');
  assert.equal(src.intoDefault, ctx.src);

  // 静态资产 no-cache：dist 重建后浏览器必须重验证（否则旧 main.js 里跑旧点击逻辑）
  const page = await j(`${ctx.api}/`);
  assert.equal((page.headers.get('cache-control') ?? '').includes('no-cache'), true);

  // init 后源仓库前进出新分支 feat/web——端点先同步镜像，清单应含新分支
  await gitIn(ctx.src, ['checkout', '-b', 'feat/web']);
  await gitIn(ctx.src, [...ID, 'commit', '--allow-empty', '-m', 'web branch']);
  const br = (await (await j(`${ctx.api}/api/projects/demo/branches`)).json()) as { branches: string[] };
  assert.ok(br.branches.includes('main'), `含默认分支：${JSON.stringify(br.branches)}`);
  assert.ok(br.branches.includes('feat/web'), `同步后含新分支：${JSON.stringify(br.branches)}`);
  assert.ok(!br.branches.some((b) => b.startsWith('run/')), '内部 run/* ref 不进清单');

  // 交付报告：与 CLI report 同一数据路径（buildRunReport 纯读直用）
  const runId = await gatedRun(ctx);
  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);
  const rep = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/report`)).json()) as { report: string };
  assert.ok(rep.report.includes('mainline'), `报告含 mainline 行：${rep.report.slice(0, 160)}`);
  assert.ok(rep.report.includes('制品'), '报告含制品树块');

  // 图片制品：按扩展名分派 image/*（其余维持 text/plain）
  const png = join(ctx.tmp, 'shot.png');
  writeFileSync(png, Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'));
  await registerArtifacts(ctx.repoDir, runId, [{ path: 'ux-1/shot.png', file: png }], {
    run: runId,
    node: 'ux',
    attempt: 1,
    inst: 'ux-1',
    preset: 'ux-eval@1.1.0',
  });
  const img = await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts/ux-1/shot.png`);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/png');
  const md = await j(`${ctx.api}/api/projects/demo/runs/${runId}/artifacts/requirement-1/spec.md`);
  assert.equal(md.status, 200);
  assert.ok((md.headers.get('content-type') ?? '').startsWith('text/plain'), '文本制品维持 text/plain');
});

test('web M25：交付出口三端点——fetch 物化同名分支（当前分支零触碰）；merge 合入检出分支；pr 缺 gh 诚实停摆（ADR-015）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);

  // 门禁未放行（awaitingGate）非 delivered → 三端点同规 400 预检拒绝
  for (const act of ['fetch', 'merge', 'pr'] as const) {
    const early = await j(`${ctx.api}/api/projects/demo/runs/${runId}/${act}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into: ctx.src }),
    });
    assert.equal(early.status, 400, act);
  }

  // 缺 into → 400（以 merge 为例，fetch 同规已由既往用例覆盖）
  const noInto = await j(`${ctx.api}/api/projects/demo/runs/${runId}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(noInto.status, 400);

  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);

  // 用户工作副本 = 从源仓库 clone 后停在功能分支 feat——merge 缺省 main 应先切 main 再合入（ADR-015 修订）。
  // clone 自带 origin remote；旧形态回归锚必须是无 origin 纯本地仓（ADR-018 探测分流），移除之
  const into = join(ctx.tmp, 'into');
  await new Promise<void>((resolve, reject) =>
    execFile('git', ['clone', ctx.src, into], (e) => (e ? reject(e) : resolve())));
  await gitIn(into, ['remote', 'remove', 'origin']);
  await gitIn(into, ['checkout', '-b', 'feat']);
  const headBefore = await gitIn(into, ['rev-parse', 'HEAD']);
  const has = (cwd: string, ref: string): Promise<boolean> =>
    gitIn(cwd, ['rev-parse', '--verify', '-q', ref])
      .then(() => true)
      .catch(() => false);

  const post = async (act: string): Promise<number> => {
    const res = await j(`${ctx.api}/api/projects/demo/runs/${runId}/${act}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ into }),
    });
    assert.equal(res.status, 202, act);
    return ((await res.json()) as { pid: number }).pid;
  };
  const waitSpawn = async (pid: number): Promise<{ code: number | null; output: string }> => {
    await until(async () => {
      const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean };
      return rec.exited;
    });
    return (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { code: number | null; output: string };
  };

  // fetch = 物化：同名分支进 into；当前检出分支与 HEAD 零触碰（只写 run/* 命名空间）
  const frec = await waitSpawn(await post('fetch'));
  assert.equal(frec.code, 0, `fetch 子进程零退出：${frec.output}`);
  assert.ok(frec.output.includes('已物化'), frec.output);
  assert.equal(await gitIn(into, ['rev-parse', '--abbrev-ref', 'HEAD']), 'feat', '物化零触碰检出分支（仍在 feat）');
  assert.equal(await gitIn(into, ['rev-parse', 'HEAD']), headBefore, '物化零触碰 HEAD');
  assert.ok(await has(into, `refs/heads/run/${runId}/mainline`), '同名分支已物化');

  // merge = 本地出口：缺省目标 main——feat 上触发 → 切 main → --no-ff 合入（双亲提交，可整体 revert）
  const mrec = await waitSpawn(await post('merge'));
  assert.equal(mrec.code, 0, `merge 子进程零退出：${mrec.output}`);
  assert.ok(mrec.output.includes('已切换检出分支：feat → main'), mrec.output);
  assert.ok(mrec.output.includes('已合并'), mrec.output);
  assert.equal(await gitIn(into, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main', '合入后驻留目标分支');
  const parents = (await gitIn(into, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
  assert.equal(parents.length, 3, `--no-ff 合并提交：${parents.join(' ')}`);

  // pr = 托管出口：DSH_ORCHESTRA_GH 环境缝注入不可用 gh → 前置检查先于推送，诚实停摆给手工命令。
  // pr 出口需要 origin（merge 腿的旧形态锚须无 origin）——此处补挂，gh 检查先于推送不会真推
  process.env.DSH_ORCHESTRA_GH = '/nonexistent/gh';
  try {
    await gitIn(into, ['remote', 'add', 'origin', ctx.src]);
    const prec = await waitSpawn(await post('pr'));
    assert.equal(prec.code, 1, `缺 gh = 诚实停摆非异常路径：${prec.output}`);
    assert.ok(prec.output.includes('gh 不可用') && prec.output.includes('手工等价命令'), prec.output);
  } finally {
    delete process.env.DSH_ORCHESTRA_GH;
  }
});

test('web ADR-022: pr 端点按源形态分流——URL 源项目免 into 直推全链；本地路径源缺 into 仍 400', async (t) => {
  const ctx = await setup(t);

  const waitSpawn = async (pid: number): Promise<{ code: number | null; output: string }> => {
    await until(async () => {
      const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean };
      return rec.exited;
    });
    return (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { code: number | null; output: string };
  };
  const postRun = async (slug: string): Promise<string> => {
    const res = await j(`${ctx.api}/api/projects/${slug}/runs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'pr 直推 web', fake: true }),
    });
    assert.equal(res.status, 202);
    const { pid } = (await res.json()) as { pid: number };
    const rec = await waitSpawn(pid);
    assert.equal(rec.code, 0, `FAKE run 交付：${rec.output}`);
    const list = (await (await j(`${ctx.api}/api/projects/${slug}/runs`)).json()) as { runs: { run: string }[] };
    return list.runs[0]!.run;
  };

  // 托管仓 = 本地 bare + insteadOf 重写（https 字面存进镜像 origin、实际本地传输，同 cli.test 夹具法）
  const gitOut = (args: readonly string[]): Promise<string> =>
    new Promise<string>((resolve, reject) =>
      execFile('git', args, {}, (e: Error | null, out: unknown) => (e ? reject(e) : resolve(String(out).trim()))));
  const origin = join(ctx.tmp, 'origin.git');
  await gitOut(['clone', '--bare', ctx.src, origin]);
  const ghUrl = 'https://github.com/fake-owner/pr-web-fx.git';
  const gitcfg = join(ctx.tmp, 'gitcfg');
  // file URL 须由 pathToFileURL 生成：反斜杠路径直接拼进 git config 的引号段会被当转义符吃掉
  writeFileSync(gitcfg, `[url "${pathToFileURL(origin).href}"]\n\tinsteadOf = ${ghUrl}\n`);
  // 假 gh 复刻真 gh 本地事实：带 --repo 也会 shell 到 git 探测上下文——非 git 仓 cwd 同款退出（与 cli.test 夹具同防）
  const fakeGh = makeFakeBin(
    ctx.tmp,
    'gh',
    `try { require('node:child_process').execFileSync('git', ['rev-parse', '--git-dir'], { stdio: ['ignore', 'ignore', 'pipe'] }); }\n` +
      `catch { process.stderr.write('fatal: not a git repository (or any of the parent directories): .git\\n'); process.exit(128); }\n` +
      "process.stdout.write('https://example.test/pr/21\\n');",
  );

  // URL 源项目：in-process init（clone 走 insteadOf）→ FAKE run → pr 无 into = 202 直推全链
  const prevCfg = process.env.GIT_CONFIG_GLOBAL;
  const prevGh = process.env.DSH_ORCHESTRA_GH;
  process.env.GIT_CONFIG_GLOBAL = gitcfg;
  process.env.DSH_ORCHESTRA_GH = fakeGh;
  t.after(() => {
    if (prevCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = prevCfg;
    if (prevGh === undefined) delete process.env.DSH_ORCHESTRA_GH;
    else process.env.DSH_ORCHESTRA_GH = prevGh;
  });
  await initProject({ home: ctx.home, slug: 'pr-url-web', source: { kind: 'url', url: ghUrl } });
  const runId = await postRun('pr-url-web');

  const prRes = await j(`${ctx.api}/api/projects/pr-url-web/runs/${runId}/pr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(prRes.status, 202, 'URL 源项目缺 into 放行（分流在服务端读镜像 origin）');
  const prRec = await waitSpawn(((await prRes.json()) as { pid: number }).pid);
  assert.equal(prRec.code, 0, `直推子进程零退出：${prRec.output}`);
  assert.ok(prRec.output.includes('已开 PR'), prRec.output);
  const onOrigin = await gitOut(['--git-dir', origin, 'rev-parse', `refs/heads/run/${runId}/mainline`]);
  const mainlineSha = await gitOut(['--git-dir', join(ctx.home, 'projects', 'pr-url-web', 'repo.git'), 'rev-parse', `refs/heads/run/${runId}/mainline`]);
  assert.equal(onOrigin, mainlineSha, '托管仓收到 run 分支 = mainline tip');

  // 回归锚：本地路径源项目（demo）缺 into = 400（现形态不被分流误伤；delivered 前置已备）
  const demoRun = await postRun('demo');
  const noInto = await j(`${ctx.api}/api/projects/demo/runs/${demoRun}/pr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(noInto.status, 400);
  assert.ok((((await noInto.json()) as { error: string }).error ?? '').includes('into required'));
});

test('web M27：merge 出口形态探测端点——有 origin true / 无 origin false / 非法路径降级 false（ADR-018）', async (t) => {
  const ctx = await setup(t);
  const mode = async (into: string): Promise<{ intoOrigin: boolean }> =>
    (await (await j(`${ctx.api}/api/projects/demo/exit-mode?into=${encodeURIComponent(into)}`)).json()) as {
      intoOrigin: boolean;
    };

  // 无 origin 副本 = 纯本地形态
  assert.equal((await mode(ctx.src)).intoOrigin, false, '无 origin → intoOrigin false');
  // 有 origin 副本 = 测试集成形态
  const origin = join(ctx.tmp, 'probe-origin.git');
  await new Promise<void>((resolve, reject) =>
    execFile('git', ['init', '--bare', origin], {}, (e) => (e ? reject(e) : resolve())));
  await gitIn(ctx.src, ['remote', 'add', 'origin', origin]);
  assert.equal((await mode(ctx.src)).intoOrigin, true, '有 origin → intoOrigin true');
  // 探测失败诚实降级 false（按无 origin 形态呈现，CLI 侧自检兜底）
  assert.equal((await mode('/nonexistent/repo')).intoOrigin, false, '路径不存在 → false');
  assert.equal((await mode('')).intoOrigin, false, '缺 into → false');
});

test('web 集成状态读面纯函数：gh JSON 解析容错 / 多 PR 取代表 / GitHub slug 推导', () => {
  assert.deepEqual(parsePrList('[{"number":1,"state":"OPEN","url":"u"}]'), [{ number: 1, state: 'OPEN', url: 'u' }]);
  assert.deepEqual(parsePrList('not json'), [], '非 JSON = 空表不炸');
  assert.deepEqual(parsePrList('{"no":"array"}'), [], '非数组 = 空表');
  assert.deepEqual(parsePrList('[{"number":"x","state":"OPEN","url":"u"}]'), [], '坏项跳过');
  assert.deepEqual(parsePrList('[{"number":2,"state":"WEIRD","url":"u"}]'), [], '未知 state 跳过');
  const l = [
    { number: 1, state: 'OPEN' as const, url: 'a' },
    { number: 2, state: 'MERGED' as const, url: 'b' },
    { number: 3, state: 'CLOSED' as const, url: 'c' },
  ];
  assert.equal(pickPr(l)?.number, 2, 'MERGED 优先（最能回答进没进 main）');
  assert.equal(pickPr([l[0]!, l[2]!])?.number, 1, '无 MERGED 取 OPEN');
  assert.equal(pickPr([l[2]!])?.number, 3, '仅 CLOSED 取之');
  assert.equal(pickPr([]), null);
  assert.equal(githubSlug('https://github.com/ow/r.git'), 'ow/r');
  assert.equal(githubSlug('git@github.com:ow/r.git'), 'ow/r');
  assert.equal(githubSlug('https://github.com/ow/r'), 'ow/r');
  assert.equal(githubSlug('https://gitlab.com/ow/r.git'), null, '非 GitHub = null（PR 概念不适用）');
  assert.equal(githubSlug('/local/path/repo.git'), null);
});

test('web 集成状态读面：合入/推送 git 事实推导（origin 视角 + 本地视角对账 + 诚实降级）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);

  const integ = async (q = ''): Promise<Integ> =>
    (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/integration${q}`)).json()) as Integ;

  // 未交付 run：无 mainline ref → present:false，不猜任何状态
  const gateRun = await gatedRun(ctx);
  const early = (await (await j(`${ctx.api}/api/projects/demo/runs/${gateRun}/integration`)).json()) as Integ;
  assert.equal(early.present, false);

  // 初态（无 into）：未合入 / 未推送 / 无 PR；本地路径源非 GitHub → PR 不适用 note
  const init = await integ();
  assert.equal(init.present, true);
  assert.equal(init.branch, `run/${runId}/mainline`);
  assert.ok(init.sha !== null && /^[0-9a-f]{40}$/.test(init.sha), `mainline sha：${init.sha}`);
  assert.equal(init.base, 'main');
  assert.equal(init.origin.mergedIntoBase, 'no');
  assert.equal(init.origin.mergedVia, null);
  assert.equal(init.origin.pushed, 'no');
  assert.equal(init.origin.pr, null);
  assert.ok(init.origin.notes.some((n) => n.includes('origin 非 GitHub 远程')), init.origin.notes.join(' | '));
  assert.equal(init.local, null, '无 into 参数 → 本地视角缺席');

  // 合入基线分支名可覆盖（缺省 main 与 merge/pr 出口同源）；不存在的分支诚实 unknown 不猜
  const altBase = await integ('?base=nope');
  assert.equal(altBase.base, 'nope');
  assert.equal(altBase.origin.mergedIntoBase, 'unknown');
  assert.ok(altBase.origin.notes.some((n) => n.includes('不存在')), altBase.origin.notes.join(' | '));

  // 坏路径 into：本地视角 unknown + note（诚实降级，不猜）
  const badLocal = await integ(`?into=${encodeURIComponent(join(ctx.tmp, 'nope'))}`);
  assert.equal(badLocal.local?.materialized, 'unknown');
  assert.equal(badLocal.local?.mergedIntoBranch, 'unknown');
  assert.ok(badLocal.local?.notes.some((n) => n.includes('不是 git 工作副本')), badLocal.local?.notes.join(' | '));

  // 本地视角全流程：物化 → 合入 → 推送 → 源合入，四步各自翻转对应事实
  const into = join(ctx.tmp, 'into');
  await gitIn(ctx.tmp, ['clone', ctx.src, into]);
  const fresh = await integ(`?into=${encodeURIComponent(into)}`);
  assert.equal(fresh.local?.target, 'main', '目标分支缺省与 base 对偶');
  assert.equal(fresh.local?.materialized, 'no');
  assert.equal(fresh.local?.mergedIntoBranch, 'no');

  await gitIn(into, ['fetch', ctx.repoDir, `refs/heads/run/${runId}/mainline:refs/heads/run/${runId}/mainline`]);
  const mat = await integ(`?into=${encodeURIComponent(into)}`);
  assert.equal(mat.local?.materialized, 'yes', '物化后本地分支在');
  assert.equal(mat.local?.mergedIntoBranch, 'no');
  assert.equal(mat.origin.mergedIntoBase, 'no', '本地物化不改变 origin 视角');

  await gitIn(into, [...ID, 'merge', '--no-ff', '-m', 'local merge', `run/${runId}/mainline`]);
  const mergedLocal = await integ(`?into=${encodeURIComponent(into)}`);
  assert.equal(mergedLocal.local?.mergedIntoBranch, 'yes', '本地合入翻转');
  assert.equal(mergedLocal.origin.mergedIntoBase, 'no', '本地合入 ≠ 进源 main——两视角不混判（关键不对称）');
  assert.equal(mergedLocal.origin.pushed, 'no');

  await gitIn(into, ['push', 'origin', `run/${runId}/mainline`]);
  const pushed = await integ(`?into=${encodeURIComponent(into)}`);
  assert.equal(pushed.origin.pushed, 'yes', '推送到源后 ls-remote 兜底翻转');
  assert.equal(pushed.origin.mergedIntoBase, 'no', '分支在远程 ≠ 已合入 main');

  await gitIn(ctx.src, [...ID, 'merge', '--no-ff', '-m', 'origin merge', `run/${runId}/mainline`]);
  const mergedOrigin = await integ(`?into=${encodeURIComponent(into)}`);
  assert.equal(mergedOrigin.origin.mergedIntoBase, 'yes', '源合入后 ancestry 翻转');
  assert.equal(mergedOrigin.origin.mergedVia, 'git', '判定来源 = git ancestry');
  assert.equal(mergedOrigin.origin.pushed, 'yes');
  assert.equal(mergedOrigin.local?.mergedIntoBranch, 'yes');

  // 源同步失败：合入/推送双双 unknown + note——不静默拿旧镜像冒充最新基线
  await gitIn(ctx.repoDir, ['config', 'remote.origin.url', '/nonexistent/proj.git']);
  const degraded = await integ();
  assert.equal(degraded.origin.mergedIntoBase, 'unknown');
  assert.equal(degraded.origin.pushed, 'unknown');
  assert.ok(degraded.origin.notes.some((n) => n.includes('源同步失败')), degraded.origin.notes.join(' | '));
  assert.ok(degraded.origin.notes.some((n) => n.includes('远程分支查询失败')), degraded.origin.notes.join(' | '));
});

test('web 集成状态读面：gh PR 优先（MERGED 覆盖 ancestry 盲区）+ gh 失败降级 ls-remote（DSH_ORCHESTRA_GH 缝）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);

  // 镜像 origin 改写为 GitHub 形 URL + insteadOf 重写到本地源——gh slug 可推导且 fetch/ls-remote 离线可达
  await gitIn(ctx.repoDir, ['config', 'remote.origin.url', 'https://github.com/fake/repo.git']);
  await gitIn(ctx.repoDir, ['config', `url.${ctx.src}.insteadOf`, 'https://github.com/fake/repo.git']);
  // 跨平台假 gh（C4，makeFakeBin）：读 FAKE_PR_STATE 输出 PR JSON（gh 读面离线桩）
  const ghScript = makeFakeBin(
    ctx.tmp,
    'fake-gh',
    "process.stdout.write(JSON.stringify([{number:12,state:process.env.FAKE_PR_STATE,url:'https://github.com/fake/repo/pull/12'}]) + '\\n');",
  );
  const get = async (): Promise<Integ> =>
    (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/integration`)).json()) as Integ;

  process.env.DSH_ORCHESTRA_GH = ghScript;
  try {
    process.env.FAKE_PR_STATE = 'OPEN';
    const open = await get();
    assert.deepEqual(open.origin.pr, { number: 12, state: 'OPEN', url: 'https://github.com/fake/repo/pull/12' });
    assert.equal(open.origin.pushed, 'yes', 'PR 存在即蕴含已推送（不走 ls-remote）');
    assert.equal(open.origin.mergedIntoBase, 'no', 'PR open ≠ 已合入');

    process.env.FAKE_PR_STATE = 'MERGED';
    const merged = await get();
    assert.equal(merged.origin.mergedIntoBase, 'yes', 'PR MERGED 权威判定');
    assert.equal(merged.origin.mergedVia, 'pr', '源 main 未含 mainline——ancestry 盲区被 PR 状态覆盖（squash 场景）');

    process.env.DSH_ORCHESTRA_GH = '/nonexistent/gh';
    const failed = await get();
    assert.equal(failed.origin.pr, null);
    assert.ok(failed.origin.notes.some((n) => n.includes('gh PR 查询失败')), failed.origin.notes.join(' | '));
    assert.equal(failed.origin.pushed, 'no', 'gh 失败降级 ls-remote：源仓库无该分支');
    assert.equal(failed.origin.mergedIntoBase, 'no', 'ancestry 兜底判定不受 gh 失败影响');
  } finally {
    delete process.env.DSH_ORCHESTRA_GH;
    delete process.env.FAKE_PR_STATE;
  }
});

test('web 集成状态读面：远程身份追链——本地路径源的 origin 才是推送/PR 判定面（rmtsc6dy2d4x6 实测回归）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);

  // 真实 dogfooding 形态：镜像 origin = 本地路径源（initProject 缺省），源工作副本的 origin = GitHub。
  // 首版 slug 停在本地路径 → PR 永不可见；ls-remote 对本地路径 → 物化分支误当推送（已推送·未开 PR 误报）
  await gitIn(ctx.src, ['config', 'remote.origin.url', 'https://github.com/fake/repo.git']);
  await gitIn(ctx.repoDir, ['config', `url.${ctx.src}.insteadOf`, 'https://github.com/fake/repo.git']);
  // 跨平台假 gh（C4，makeFakeBin）：读 FAKE_PR_STATE 输出 PR JSON（gh 读面离线桩）
  const ghScript = makeFakeBin(
    ctx.tmp,
    'fake-gh',
    "process.stdout.write(JSON.stringify([{number:12,state:process.env.FAKE_PR_STATE,url:'https://github.com/fake/repo/pull/12'}]) + '\\n');",
  );
  const get = async (): Promise<Integ> =>
    (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/integration`)).json()) as Integ;

  // into 副本 + 物化：修正在于判定面对终点远程——工作副本里有物化分支不得再翻转推送态
  const into = join(ctx.tmp, 'into');
  await gitIn(ctx.tmp, ['clone', ctx.src, into]);
  await gitIn(into, ['fetch', ctx.repoDir, `refs/heads/run/${runId}/mainline:refs/heads/run/${runId}/mainline`]);

  process.env.DSH_ORCHESTRA_GH = ghScript;
  try {
    process.env.FAKE_PR_STATE = 'OPEN';
    const open = await get();
    assert.deepEqual(open.origin.pr, { number: 12, state: 'OPEN', url: 'https://github.com/fake/repo/pull/12' },
      '追链后 slug 从源工作副本的 origin 推导——PR 可见');
    assert.equal(open.origin.pushed, 'yes', 'PR 存在即已推送');
    assert.ok(!open.origin.notes.some((n) => n.includes('非 GitHub')), open.origin.notes.join(' | '));

    process.env.DSH_ORCHESTRA_GH = '/nonexistent/gh';
    const failed = await get();
    assert.equal(failed.origin.pr, null);
    assert.ok(failed.origin.notes.some((n) => n.includes('gh PR 查询失败')), failed.origin.notes.join(' | '));
    assert.equal(failed.origin.pushed, 'no', '物化进工作副本 ≠ 推送到 GitHub——ls-remote 对终点远程判定');
  } finally {
    delete process.env.DSH_ORCHESTRA_GH;
    delete process.env.FAKE_PR_STATE;
  }
});

test('web M24：detail 载荷透出验证结论（verdict+summary 上浮）+ report 头部一节（D-14，collectRunVerdicts 纯读）', async (t) => {
  const ctx = await setup(t);
  const runId = await gatedRun(ctx);
  const confirm = await j(`${ctx.api}/api/projects/demo/runs/${runId}/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(confirm.status, 202);
  await until(async () => {
    const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
      terminal: { status: string } | null;
    };
    return detail.terminal?.status === 'delivered';
  }, 90_000);

  // detail 载荷：testing 是 verdict 载体（图反查），summary 全文自登记树上浮
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    verdicts: { inst: string; node: string; verdict: string; path: string; summary: string | null }[] | null;
  };
  assert.ok(detail.verdicts !== null, '内置图可回读 → 收集成立');
  const testing = detail.verdicts!.filter((v) => v.node === 'testing');
  assert.equal(testing.length, 1, `仅 testing 是载体：${JSON.stringify(detail.verdicts)}`);
  assert.equal(testing[0]!.verdict, 'green');
  assert.equal(testing[0]!.summary, 'fake testing#1');
  assert.equal(testing[0]!.path, 'testing-1/test-report.json');
  // 验证证据（ADR-027 报而不红）随同一载荷透出：节点卡据此渲染逐条验收 / 保留项 / 未验证项
  const ev = testing[0]! as unknown as { checks?: { item: string; pass: boolean }[]; reservations?: string[]; unverified?: string[] };
  assert.equal(ev.checks?.length, 2, '逐条验收明细透出');
  assert.ok(ev.checks!.every((c) => c.pass), '绿轮次的 checks 全过');
  assert.deepEqual(ev.reservations, ['fake reservation (testing#1)']);
  assert.deepEqual(ev.unverified, ['fake unverified (testing#1)']);

  // report 端点同一数据路径：头部验证结论一节
  const rep = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/report`)).json()) as { report: string };
  assert.ok(rep.report.includes('── 验证结论 ──'), '报告头部 verdict 一节');
  assert.ok(rep.report.includes('testing testing-1 green——fake testing#1'), rep.report.slice(0, 300));
  assert.ok(rep.report.includes('    验收明细：2 条，2 过 0 败'), '报告头部逐条验收计数（ADR-027）');
  assert.ok(rep.report.includes('    保留项（报而不红）：') && rep.report.includes('    未验证项：'), '保留项与未验证项上浮');
});

test('web 添加项目：目录浏览（/api/fs/list）+ POST /api/projects spawn init（选择目录 → 自动注册）', async (t) => {
  const ctx = await setup(t);
  const jl = async (path?: string): Promise<{ home: string; drives: { name: string; path: string }[]; path: string; entries: { name: string; repo: boolean; hidden: boolean }[]; truncated: boolean }> => {
    const q = path === undefined ? '' : `?path=${encodeURIComponent(path)}`;
    const res = await j(`${ctx.api}/api/fs/list${q}`);
    assert.equal(res.status, 200);
    return (await res.json()) as never;
  };

  // 缺省 = 用户主目录；tmp 之下能看到 fixture src（git 仓库根，repo:true）
  const root = await jl();
  assert.ok(root.path.length > 0 && isAbsolute(root.path), '缺省列出用户主目录');
  // 可达盘符：Windows 上必含主目录所在卷（「位置」行据此切 C:/D: 等磁盘），POSIX 上恒空（无静态平台分支，'C:\' 非绝对路径即不探测）
  assert.ok(Array.isArray(root.drives), 'drives 恒为数组');
  if (platform() === 'win32') {
    const letter = `${root.home.slice(0, 1).toUpperCase()}:`;
    const homeDrive = root.drives.find((d) => d.name === letter);
    assert.ok(homeDrive !== undefined, `盘符清单含主目录所在卷 ${letter}：${JSON.stringify(root.drives)}`);
    assert.equal(homeDrive!.path, `${letter}\\`);
    const atRoot = await jl(homeDrive!.path);
    assert.equal(atRoot.path, homeDrive!.path, '盘符根可直接浏览（起点不限于主目录）');
    assert.deepEqual(atRoot.drives, root.drives, '每层响应都带同一份可达盘符清单');
  } else {
    assert.deepEqual(root.drives, [], 'POSIX 无盘符');
  }
  const tmpList = await jl(ctx.tmp);
  const srcEntry = tmpList.entries.find((e) => e.name === 'src' && e.repo === true);
  assert.ok(srcEntry !== undefined, `tmp 下列出 src 且标 git：${JSON.stringify(tmpList.entries.slice(0, 8))}`);
  const srcSlug = ctx.src.split(/[\\/]/).filter(Boolean).pop()!;

  // 非法输入诚实 400/500：相对路径 400、不存在目录 500
  assert.equal((await j(`${ctx.api}/api/fs/list?path=relative`)).status, 400);
  assert.equal((await j(`${ctx.api}/api/fs/list?path=${encodeURIComponent(join(ctx.tmp, 'nope'))}`)).status, 500);

  const waitSpawn = async (pid: number): Promise<{ code: number | null; output: string }> => {
    await until(async () => {
      const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean };
      return rec.exited;
    });
    return (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { code: number | null; output: string };
  };

  // 添加成功：选择 src（git 仓库）→ spawn init → 退出 0 → 项目列表出现（slug = 目录名）
  const okRes = await j(`${ctx.api}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: ctx.src }),
  });
  assert.equal(okRes.status, 202);
  const okRec = await waitSpawn(((await okRes.json()) as { pid: number }).pid);
  assert.equal(okRec.code, 0, `init 子进程零退出：${okRec.output}`);
  const after = (await (await j(`${ctx.api}/api/projects`)).json()) as { projects: { slug: string }[] };
  assert.ok(after.projects.some((p) => p.slug === srcSlug), `新项目 ${srcSlug} 已注册：${JSON.stringify(after.projects)}`);

  // 添加失败路径诚实回传：非 git 目录 → init 停摆 code 1 且死因可读
  const plain = join(ctx.tmp, 'plain-dir');
  mkdirSync(plain, { recursive: true });
  writeFileSync(join(plain, 'README.md'), 'not a repo\n');
  const badRes = await j(`${ctx.api}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: plain }),
  });
  assert.equal(badRes.status, 202, '非 git 目录照常 spawn（失败由 CLI 诚实回传，不改写路径语义）');
  const badRec = await waitSpawn(((await badRes.json()) as { pid: number }).pid);
  assert.equal(badRec.code, 1, `非 git 源应停摆 code 1：${badRec.output}`);
  assert.ok(badRec.output.includes('not a git repository'), badRec.output);

  // 输入校验 400：空 path / 不存在目录 / 相对路径
  for (const body of [{}, { path: '' }, { path: join(ctx.tmp, 'missing') }, { path: 'rel' }]) {
    const r = await j(`${ctx.api}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 400, JSON.stringify(body));
  }
});

test('web 添加项目 URL 形态（ADR-021）：file:// 全链 spawn init + 服务端判定 400 矩阵', async (t) => {
  const ctx = await setup(t);

  const waitSpawn = async (pid: number): Promise<{ code: number | null; output: string }> => {
    await until(async () => {
      const rec = (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { exited: boolean };
      return rec.exited;
    });
    return (await (await j(`${ctx.api}/api/spawns/${pid}`)).json()) as { code: number | null; output: string };
  };

  // file:// 是 URL 分类下的本地传输形态：同一 spawn init 链路端到端可验，无网络依赖
  const fileUrl = pathToFileURL(ctx.src).href;
  const okRes = await j(`${ctx.api}/api/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: fileUrl }),
  });
  assert.equal(okRes.status, 202);
  const okRec = await waitSpawn(((await okRes.json()) as { pid: number }).pid);
  assert.equal(okRec.code, 0, `URL init 子进程零退出：${okRec.output}`);
  const after = (await (await j(`${ctx.api}/api/projects`)).json()) as { projects: { slug: string }[] };
  assert.ok(after.projects.some((p) => p.slug === 'src'), `URL 源项目 src 已注册：${JSON.stringify(after.projects)}`);

  // 服务端判定 400 矩阵（不变量层断言：白名单外 / 凭据 / 注入形态 / 二义输入，不钉实现文案）
  const badBodies = [
    { url: 'ext::sh -c touch /tmp/pwn' },
    { url: 'https://user:token@github.com/u/r.git' },
    { url: 'ssh://-oProxyCommand=touch@x/repo' },
    { url: 'git@-evil:repo' },
    { url: '', path: '' },
    { url: 'https://github.com/u/r.git', path: ctx.src },
  ];
  for (const body of badBodies) {
    const r = await j(`${ctx.api}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok((((await r.json()) as { error: string }).error ?? '').length > 0, '400 必带可读 error');
  }
});

test('web 会话证据限精确工作区及单一完整归档，坏行、撕裂帧、多档只展示过程', async t => {
  const home = tmpRoot(t);
  const root = join(home, 'projects', 'demo');
  const dshHome = join(home, 'isolated');
  mkdirSync(join(root, 'repo.git'), { recursive: true });
  mkdirSync(join(root, 'events'));
  const log = new EventLog(join(root, 'events', 'run.jsonl'));
  log.append({ type: 'run_started', run: 'run', graph: 'missing@1', base: 'base' });
  const wt = join(root, 'worktrees', 'run-task-1');
  const inst = 'task-1';
  log.append({ type: 'node_ready', inst, node: 'task', attempt: 1 });
  log.append({ type: 'worktree_added', inst, path: wt, branch: 'run/run/task-1' });
  const { port, close } = await startWebServer({ home, dshHome, port: 0 });
  t.after(() => close());
  const endpoint = 'http://127.0.0.1:' + port + '/api/projects/demo/runs/run/insts/' + inst + '/session';
  const read = async () => (await (await j(endpoint)).json()) as { available: boolean; complete?: boolean;
    rows: { isError?: boolean; errorCode?: string }[] };
  const header = { type: 'session', version: 0, id: 's', createdAt: 0, cwd: wt, delegationDepth: 0 };
  const events = [
    { type: 'tool/call', data: { name: 'pwsh', callId: 'p' } },
    { type: 'tool/result', data: { message: { toolCallId: 'p', isError: true }, error: { code: 'SANDBOX_UNSUPPORTED_POLICY' } } },
    { type: 'turn/end', data: { reason: { kind: 'completed' } } },
  ].map((e, seq) => JSON.stringify({ ...e, seq }));
  const lines = [JSON.stringify(header), ...events];
  const options = { version: 4, versionedName: true };
  await plantSession(dshHome, wt, [JSON.stringify({ ...header, cwd: wt + '-other' }), ...events], options);
  const missing = await read();
  assert.equal(missing.available, false);
  assert.ok(!JSON.stringify(missing).includes('isolated'));
  const file = await plantSession(dshHome, wt, lines, options);
  const snap = await read();
  assert.equal(snap.complete, true);
  assert.equal(snap.rows[0]!.isError, true);
  assert.equal(snap.rows[0]!.errorCode, 'SANDBOX_UNSUPPORTED_POLICY');
  const full = readFileSync(file);
  const { zstdCompressSync } = await import('node:zlib');
  const bad = zstdCompressSync(Buffer.from('bad json\n'));
  for (const tail of [bad, bad.subarray(0, 3)]) {
    writeFileSync(file, Buffer.concat([full, tail]));
    const partial = await read();
    assert.equal(partial.complete, false);
    assert.equal(partial.rows[0]!.isError, true);
  }
  writeFileSync(file, full);
  await plantSession(dshHome, wt, lines, options);
  assert.equal((await read()).complete, false);
});

test('web ADR-038：POST revise 值域 400（节点/型号/空请求/已交付）；无 supervisor 走 CLI（null = 清除）；活锁走 mailbox 按 requestId 回读', async (t: TestContext) => {
  const ctx = await setup(t);
  const text = 'graph: web-params@1.0.0\nnodes:\n  first: { preset: req-analyst@1.x, produces: [spec] }\n  second: { preset: arch@1.x, consumes: [spec], produces: [arch] }\nedges:\n  - { from: first, to: second }\n';
  const graph = loadGraph(text, ctx.registry);
  const failed = await runGraph({
    root: ctx.root, repoDir: ctx.repoDir, base: ctx.base, graph, graphText: text, task: 'web 参数修订', jobs: 1,
    fake: { behaviors: { second: 'crash' } }, registry: ctx.registry, home: ctx.home, presetsDir: PRESETS,
  });
  assert.equal(failed.status, 'failed');
  const runId = failed.runId;
  const eventsFile = join(ctx.root, 'events', `${runId}.jsonl`);
  const MODEL = 'deepseek-official/deepseek-v4-pro';
  const post = (id: string, body: unknown) =>
    j(`${ctx.api}/api/projects/demo/runs/${id}/revise`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
  const revisions = (): number => (readFileSync(eventsFile, 'utf8').match(/"node_params_revised"/g) ?? []).length;

  // 服务端即时校验（与发起期同口径）：节点不在当前图 / 未知型号 / 非正整数 / 空请求——零事件
  const unknownNode = await post(runId, { nodeModels: { nope: MODEL } });
  assert.equal(unknownNode.status, 400);
  assert.ok(((await unknownNode.json()) as { error: string }).error.includes("不存在的节点 'nope'"));
  const badModel = await post(runId, { nodeModels: { second: 'turbo' } });
  assert.equal(badModel.status, 400);
  const badBudget = await post(runId, { nodeBudgets: { second: 0 } });
  assert.equal(badBudget.status, 400);
  const empty = await post(runId, { nodeModels: {} });
  assert.equal(empty.status, 400);
  assert.equal(revisions(), 0);

  // 无 supervisor：spawn CLI revise（CLI 自己取锁直写）；详情透出有效参数与修订历史
  const set = await post(runId, { nodeTimes: { second: 600 }, nodeModels: { second: MODEL } });
  assert.equal(set.status, 202);
  assert.equal(((await set.json()) as { mode: string }).mode, 'cli');
  await until(() => revisions() === 1);
  const detail = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    nodeParams: { nodeModels?: Record<string, string>; nodeTimes?: Record<string, number> };
    paramRevisions: { seq: number; source?: string }[];
  };
  assert.deepEqual(detail.nodeParams, { nodeTimes: { second: 600 }, nodeModels: { second: MODEL } });
  assert.equal(detail.paramRevisions.length, 1);
  assert.equal(detail.paramRevisions[0]!.source, 'revise');

  // null = 清除：时限覆盖回退，模型覆盖保留；修订历史原样记增量
  const clear = await post(runId, { nodeTimes: { second: null } });
  assert.equal(clear.status, 202);
  await until(() => revisions() === 2);
  const after = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}`)).json()) as {
    nodeParams: Record<string, unknown>;
    paramRevisions: { nodeTimes?: Record<string, number | null> }[];
  };
  assert.deepEqual(after.nodeParams, { nodeModels: { second: MODEL } });
  assert.deepEqual(after.paramRevisions[1]!.nodeTimes, { second: null });

  // 活 supervisor（锁文件指向本测试进程 = 探活为真）：写 run 级 mailbox → 202 + requestId；
  // 结果先 pending，持锁者消费后可读（事件 seq 对账）
  const locks = join(ctx.root, 'locks');
  mkdirSync(locks, { recursive: true });
  const lockFile = join(locks, `${runId}.lock`);
  writeFileSync(lockFile, JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() }) + '\n');
  try {
    const queued = await post(runId, { nodeEfforts: { second: 'max' } });
    assert.equal(queued.status, 202);
    const { mode, requestId } = (await queued.json()) as { mode: string; requestId: string };
    assert.equal(mode, 'mailbox');
    const pending = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/revise/${requestId}`)).json()) as { pending?: boolean };
    assert.equal(pending.pending, true);
    const log = new EventLog(eventsFile);
    const [r] = await drainParamRequests({ root: ctx.root, run: runId, graph, runtime: 'dsh', log, events: log.readAll() });
    assert.equal(r!.ok, true, r!.ok ? '' : r!.error);
    const done = (await (await j(`${ctx.api}/api/projects/demo/runs/${runId}/revise/${requestId}`)).json()) as { ok: boolean; seq: number };
    assert.equal(done.ok, true);
    assert.equal(done.seq, r!.seq);
    const bad = await j(`${ctx.api}/api/projects/demo/runs/${runId}/revise/bad_request`);
    assert.equal(bad.status, 404, '非法 request id 诚实 404');
  } finally {
    unlinkSync(lockFile);
  }

  // delivered 后：服务端 400（不进 mailbox、不起 CLI）
  const doneRun = await runGraph({
    root: ctx.root, repoDir: ctx.repoDir, base: ctx.base, graph, graphText: text, task: 'web 参数修订-交付', jobs: 1,
    fake: { behaviors: {} }, registry: ctx.registry, home: ctx.home, presetsDir: PRESETS,
  });
  assert.equal(doneRun.status, 'delivered', doneRun.why);
  const late = await post(doneRun.runId, { nodeTimes: { second: 600 } });
  assert.equal(late.status, 400);
  assert.ok(((await late.json()) as { error: string }).error.includes('delivered'));
});

test('ADR-041 Web revise applies a multi-node batch and status, report and Web attribute usage to dispatched instances', async t => {
  const ctx = await setup(t);
  const path = process.env.PATH;
  const bin = join(ctx.tmp, 'runtime-bin');
  const fakeCodex = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
  process.env.PATH = runtimeFixturePath(bin, 'codex', fakeCodex);
  t.after(() => { process.env.PATH = path; });
  const text = readFileSync(join(packageRoot(), 'graphs', 'code-loop@1.0.0.yml'), 'utf8');
  const graph = loadGraph(text, ctx.registry);
  const tokens = { uncachedInputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, ignored: 999 };
  const run = await runGraph({
    root: ctx.root, repoDir: ctx.repoDir, base: ctx.base, graph, graphText: text,
    task: 'mixed offline attempts', jobs: 1, runtime: 'dsh',
    nodeRuntimes: { requirement: 'agy', dev: 'codex' },
    nodeModels: { dev: 'codex/gpt-fake' },
    nodeEfforts: { dev: 'low' },
    fake: {
      behaviors: { dev: 'crash' },
      plugins: {
        requirement: { reasons: ['completed'], usage: [tokens] },
        dev: { reasons: ['error'], usage: [tokens] },
      },
    },
    registry: ctx.registry, home: ctx.home, presetsDir: PRESETS,
  });
  assert.equal(run.status, 'failed');
  const endpoint = `${ctx.api}/api/projects/demo/runs/${run.runId}`;
  const post = (path: string, payload: unknown) => j(endpoint + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const detail = async (): Promise<import('../src/web/ui/api.ts').RunDetail> => (await j(endpoint)).json();
  assert.deepEqual((await detail()).summary.runtimes, ['agy', 'codex']);
  const modelOnly = await post('/revise', { nodeModels: { dev: 'codex/gpt-fake-mini' } });
  assert.equal(modelOnly.status, 202, await modelOnly.clone().text());
  await until(async () => (await detail()).nodeParams?.nodeModels?.dev === 'codex/gpt-fake-mini', 10_000);

  const rejected = await post('/revise', { nodeRuntimes: { dev: 'dsh', verify: 'dsh' } });
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /--node-model dev=/);
  assert.equal((await detail()).paramRevisions?.length, 1);
  const adjusted = await post('/revise', {
    nodeRuntimes: { dev: 'dsh', verify: 'dsh' },
    nodeModels: { dev: null, verify: 'deepseek-official/deepseek-v4-pro' },
    nodeEfforts: { dev: null, verify: 'max' },
    nodeBudgets: { dev: 500000, verify: 600000 },
    nodeTimes: { dev: 120, verify: 180 },
  });
  assert.equal(adjusted.status, 202, await adjusted.clone().text());
  await until(async () => (await detail()).paramRevisions?.length === 2, 10_000);
  assert.deepEqual((await detail()).nodeParams, {
    nodeRuntimes: { requirement: 'agy', dev: 'dsh', verify: 'dsh' },
    nodeModels: { verify: 'deepseek-official/deepseek-v4-pro' },
    nodeEfforts: { verify: 'max' },
    nodeBudgets: { dev: 500000, verify: 600000 },
    nodeTimes: { dev: 120, verify: 180 },
  });
  const resume = await post('/resume', { retry: true });
  assert.equal(resume.status, 202, await resume.clone().text());
  await until(async () => (await detail()).terminal?.status === 'delivered', 15_000);
  const after = await detail();
  assert.deepEqual(after.summary.runtimes, ['agy', 'codex', 'dsh']);
  assert.deepEqual(after.insts.map(i => [i.node, i.runtime, i.model]), [
    ['requirement', 'agy', undefined], ['dev', 'codex', 'codex/gpt-fake'], ['dev', 'codex', 'codex/gpt-fake'],
    ['dev', 'dsh', undefined], ['verify', 'dsh', 'deepseek-official/deepseek-v4-pro'],
  ]);
  assert.deepEqual(after.tokens.byRuntime?.map(i => [i.runtime, i.totalTokens, i.covered, i.of]), [
    ['agy', 19, 1, 1], ['codex', 38, 2, 2], ['dsh', 0, 0, 2],
  ]);
  assert.equal(after.tokens.totalTokens, 57);
  assert.equal(after.tokens.covered, 3);
  assert.equal(after.tokens.of, 5);
  assert.ok(after.tokens.byModel?.some(i => i.model === null && i.runtime === 'agy'));
  const cli = (command: string) => new Promise<string>((resolve, reject) => {
    execFile(process.execPath, [join(packageRoot(), 'src', 'cli.ts'), command, '--home', ctx.home, '--project', 'demo', '--run', run.runId],
      (error, stdout) => error ? reject(error) : resolve(stdout));
  });
  for (const report of [await cli('status'), await cli('report'), await (await j(endpoint + '/report')).text()]) {
    assert.match(report, /agy\+codex\+dsh/);
    assert.ok(report.includes(after.tokens.total));
    assert.match(report, /codex · codex\/gpt-fake.*覆盖 2\/2/);
  }
  for (const [runtime, reason] of [['agy', /agy conversations list/], ['codex', /codex resume/], ['dsh', /dsh transcript/]] as const) {
    const inst = after.insts.find(i => i.runtime === runtime)!;
    if (runtime === 'dsh') {
      await plantSession(join(ctx.tmp, 'dshhome'), inst.worktree!, SESSION_LINES.map(line =>
        line.replace('PLACEHOLDER', JSON.stringify(inst.worktree).slice(1, -1)).replace('交付摘要', 'dsh transcript')),
      );
    }
    const session = await (await j(`${endpoint}/insts/${inst.inst}/session`)).json() as import('../src/web/ui/api.ts').SessionResp;
    if (runtime === 'dsh') {
      assert.equal(session.available, true);
      assert.match(JSON.stringify(session), reason);
    } else {
      assert.equal(session.available, false);
      assert.match(session.reason, reason);
    }
  }
});
