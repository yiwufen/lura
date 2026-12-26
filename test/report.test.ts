import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { ok, strictEqual, deepStrictEqual, throws } from 'node:assert';
import { fixedSection } from '../src/report/sections.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { builtinGraphPath, loadBuiltinGraph } from '../src/graph/builtin.ts';
import { loadGraph } from '../src/graph/loader.ts';
import { repoPresetsDir } from '../src/nodespec/install.ts';
import { loadV2Graph } from './helpers.ts';
import { runGraph, type RunResult } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { buildRunReport } from '../src/report/run.ts';
import { collectVerdicts } from '../src/report/verdicts.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import { setCodexModelCatalogOverride } from '../src/nodespec/codexmodels.ts';
import { setAgyModelCatalogOverride } from '../src/nodespec/agymodels.ts';
import type { TestContext } from 'node:test';

/** T4.3：交付报告与失败归因的 C端可读文案（design §7.5/§10.5）。 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const registry = loadRegistry(FIXTURES);

interface Proj {
  root: string;
  repoDir: string;
  base: string;
}

async function setup(t: TestContext): Promise<Proj> {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });
  return { root: proj.root, repoDir: proj.repoDir, base: proj.base! };
}

async function reportOf(p: Proj, result: RunResult): Promise<string> {
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  return buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
}

test('report: 交付态——mainline、逐节点尝试与制品、溯源、路由记录', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '给玩具加乘方',
    fake: { behaviors: { testing: 'red-first' } },
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  ok(text.includes('状态：delivered'), text);
  ok(text.includes('任务：给玩具加乘方'), text);
  ok(text.includes(`mainline：${result.mainline}`), text);

  // 逐节点尝试数与制品（实例命名空间路径）
  ok(text.includes('coding（2 次尝试）'), text);
  ok(text.includes('requirement-1/spec.md'), text);
  ok(text.includes('coding-2/test-report.json'), text);
  ok(text.includes('testing-2/test-report.json'), text);

  // 制品树按实际流程顺序（requirement → coding → testing），不按 ls-tree 的路径字母序
  const treeBlock = text.slice(text.indexOf('── 制品树'));
  const flowIdx = ['requirement-1/spec.md', 'coding-2/test-report.json', 'testing-2/test-report.json'].map(
    (p) => treeBlock.indexOf(p),
  );
  ok(flowIdx.every((i) => i >= 0), `制品树条目齐全：${flowIdx}`);
  ok(flowIdx[0]! < flowIdx[1]! && flowIdx[1]! < flowIdx[2]!, `制品按流程顺序：${flowIdx}`);

  // 溯源：preset 与输入指针（运行时搬运工写的 .meta，非生产者自述）
  ok(text.includes('req-analyst@'), text);
  ok(text.includes('输入：spec:requirement-1'), text);

  // verdict 红 = 路由事实
  ok(text.includes('testing → coding（on: verdict:red，携 test-report）'), text);
});

test('report: 失败态——归因链（节点、尝试、kind、缺失明细、重试耗尽）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '失败归因演示',
    fake: { behaviors: { coding: 'contract-missing' } },
  });
  strictEqual(result.status, 'failed');

  const text = await reportOf(p, result);
  ok(text.includes('状态：failed'), text);
  ok(text.includes('── 失败归因 ──'), text);
  ok(text.includes(`  ${result.why}`), text);
  ok(text.includes('expected file missing at .dsh-outputs/test-report.json'), '契约缺失明细即证据');
  ok(text.includes('重试已耗尽'), result.why);

  // 归因链逐 attempt：第 1/2 次带重试标记，第 3 次（耗尽）不带
  const lineOf = (inst: string): string => text.split('\n').find((l) => l.includes(`  ${inst}（`)) ?? '';
  ok(lineOf('coding-1').includes('contract') && lineOf('coding-1').includes('已安排重试'), lineOf('coding-1'));
  ok(lineOf('coding-3').includes('contract') && !lineOf('coding-3').includes('已安排重试'), lineOf('coding-3'));
  // 显式图失败（无 composer 采纳）不属误路由——无重跑建议
  ok(!text.includes('重跑建议'), text);
});

test('report: 中断态——孤儿提示与 resume 指引', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const ac = new AbortController();
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '中断报告',
    fake: { behaviors: { requirement: 'timeout' } },
    signal: ac.signal,
    onSpawned: () => ac.abort(),
  });
  strictEqual(result.status, 'interrupted');

  const text = await reportOf(p, result);
  ok(text.includes('状态：running'), text);
  ok(text.includes('run 未终态，1 个 attempt 在跑未收敛：requirement-1'), text);
  ok(text.includes(`resume --run ${result.runId} 可续跑`), text);
});

test('report v5: 默认路径采纳——路由决策呈现（选中形态/三维理由/否决项）；delivered 无重跑建议', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '小任务一杆到底',
    fake: { behaviors: { compose: 'compose-single' } }, registry,
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  ok(text.includes('图采纳：compose-1 登记的图制品（compose-1/graph.yml）→ single@1.0.0'), text);
  ok(text.includes('路由决策（compose-1/routing-decision.json）：'), text);
  ok(text.includes('选中形态：single-node → single@1.0.0'), text);
  // 三维理由逐行（rationale entries 迭代渲染，维度名来自制品自身）
  for (const dim of ['token成本', '失败面', '归因难度']) {
    ok(text.includes(`理由·${dim}：fake compose#1 权衡`), text);
  }
  ok(text.includes('否决：builtin-graph——fake compose#1 否决理由'), text);
  ok(!text.includes('重跑建议'), 'delivered 不给重跑建议', text);
});

test('report v5: 采纳单节点图终态失败——失败归因给 --graph dev-flow 重跑建议（误路由唯一补救）', async (t: TestContext) => {
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '误路由演示',
    fake: { behaviors: { compose: 'compose-single', deliver: 'crash' } }, registry,
  });
  strictEqual(result.status, 'failed', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, slug: 'demo' });
  ok(text.includes('── 失败归因 ──'), text);
  ok(text.includes('deliver（2 次尝试）'), text);
  const advice = text.split('\n').find((l) => l.includes('重跑建议')) ?? '';
  ok(advice.includes('--graph dev-flow'), advice);
  ok(advice.includes('--project demo'), advice);
  ok(advice.includes('--task "误路由演示"'), advice);
  ok(advice.includes('误路由唯一补救'), advice);
});

test('report v5: Codex 运行时的采纳单节点图失败——重跑建议带 --runtime codex（照抄不再回落缺省 dsh 而 ENOENT）', async (t: TestContext) => {
  // 不碰本机 codex：目录经测试缝给空（fake 路径不读目录；钉住的是「将来有人读了也不会起外部进程」）
  setCodexModelCatalogOverride({ groups: [] });
  t.after(() => setCodexModelCatalogOverride(null));
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '误路由演示', runtime: 'codex',
    fake: { behaviors: { compose: 'compose-single', deliver: 'crash' } }, registry,
  });
  strictEqual(result.status, 'failed', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, slug: 'demo' });
  ok(text.includes('运行时：codex'), text);
  const advice = text.split('\n').find((l) => l.includes('重跑建议')) ?? '';
  ok(advice.includes('--graph dev-flow --runtime codex'), advice);
  ok(advice.includes('--project demo'), advice);
});

test('report v5: Antigravity 运行时的采纳单节点图失败——重跑建议带 --runtime agy', async (t: TestContext) => {
  setAgyModelCatalogOverride({ groups: [] });
  t.after(() => setAgyModelCatalogOverride(null));
  const p = await setup(t);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('compose', registry), task: '误路由演示', runtime: 'agy',
    fake: { behaviors: { compose: 'compose-single', deliver: 'crash' } }, registry,
  });
  strictEqual(result.status, 'failed', result.why);

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, slug: 'demo' });
  ok(text.includes('运行时：agy'), text);
  const advice = text.split('\n').find((l) => l.includes('重跑建议')) ?? '';
  ok(advice.includes('--graph dev-flow --runtime agy'), advice);
  ok(advice.includes('--project demo'), advice);
});

test('report M24: 验证结论上浮——collectVerdicts 图反查载体 + 登记树 summary + 报告头部一节（D-14）', async (t: TestContext) => {
  const p = await setup(t);
  const graph = loadV2Graph(registry);
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base, graph, task: '给玩具加乘方',
    fake: { behaviors: { testing: 'red-first' } },
  });
  strictEqual(result.status, 'delivered', result.why);
  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const graphText = readFileSync(join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml'), 'utf8');

  const verdicts = await collectVerdicts({ repoDir: p.repoDir, runId: result.runId, events, graphText, presetsDir: FIXTURES });
  ok(verdicts !== null, '图可回读 → 收集成立');
  // red-first：testing#1 red（路由事实，历史轮）→ coding 重试 → testing#2 green（终轮）
  const final = verdicts!.find((v) => v.node === 'testing' && v.inst === 'testing-2');
  ok(final !== undefined, '终轮 testing 在列：' + JSON.stringify(verdicts));
  strictEqual(final!.verdict, 'green');
  strictEqual(final!.summary, 'fake testing#2', 'summary 全文从登记树制品上浮');
  ok(final!.path.startsWith('testing-2/'), `证据路径在实例命名空间：${final!.path}`);
  // 载体 = 图数据反查（verdict 路由触发端）；coding 有 test-report 制品但非载体 → 不在列
  ok(verdicts!.every((v) => v.node === 'testing'), `仅 verdict 载体在列：${JSON.stringify(verdicts!.map((v) => v.node))}`);
  // 验证证据上浮（ADR-027 报而不红）：三个字段自同一份登记制品解析；checks 与 verdict 一致
  strictEqual(final!.checks?.length, 2, '逐条验收明细上浮');
  ok(final!.checks!.every((c) => c.pass), '绿轮次的 checks 全过（桩与 verdict 一致）');
  strictEqual(final!.reservations?.[0], 'fake reservation (testing#2)', '保留项上浮');
  strictEqual(final!.unverified?.[0], 'fake unverified (testing#2)', '未验证项上浮');
  const first = verdicts!.find((v) => v.inst === 'testing-1')!;
  deepStrictEqual(first.checks?.filter((c) => !c.pass).map((c) => c.item), ['A1'], '红轮次带一条失败明细');

  // 报告头部一节：结论行含 verdict 与 summary 原文
  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, verdicts });
  ok(text.includes('── 验证结论 ──'), text.slice(0, 400));
  ok(text.includes('testing testing-2 green——fake testing#2'), text);
  // 证据行：逐条验收计数 → 失败明细 → 保留项 → 未验证项（取舍在 evidenceRows 单点，web 节点卡同一份）
  ok(text.includes('    验收明细：2 条，2 过 0 败'), text);
  ok(text.includes('      ✗ A1：fake check A1 (testing#1)'), text);
  ok(text.includes('    保留项（报而不红）：\n      - fake reservation (testing#1)'), text);
  ok(text.includes('    未验证项：\n      - fake unverified (testing#1)'), text);
  const at = (marker: string): number => text.indexOf(marker);
  ok(
    at('验收明细：2 条，1 过 1 败') < at('✗ A1：fake check A1 (testing#1)') &&
      at('✗ A1：fake check A1 (testing#1)') < at('保留项（报而不红）：') &&
      at('保留项（报而不红）：') < at('未验证项：'),
    '证据行顺序：计数 → 失败明细 → 保留项 → 未验证项',
  );

  // 图不可回读（显式路径图同型）→ 诚实缺席；报告无该节
  const none = await collectVerdicts({ repoDir: p.repoDir, runId: result.runId, events, graphText: null, presetsDir: FIXTURES });
  strictEqual(none, null);
  const textBare = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events });
  ok(!textBare.includes('── 验证结论 ──'), 'verdicts 缺省时报告不出现空节');

  // 旧制品（ADR-027 之前的 test-report 没有 checks / reservations / unverified）：结论行照常，证据行不出现
  const { checks: _c, reservations: _r, unverified: _u, ...legacyFinal } = final!;
  const textLegacy = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, verdicts: [legacyFinal] });
  ok(textLegacy.includes('testing testing-2 green——fake testing#2'), textLegacy);
  for (const marker of ['验收明细', '保留项', '未验证项', '✗']) {
    ok(!textLegacy.includes(marker), `旧制品不出现「${marker}」`);
  }
});

test('report: 解决思路上浮——生产者 approach 制品按统一文件名渲染首行摘要与指针（design §13.1 2026-11-12）', async (t: TestContext) => {
  const p = await setup(t);
  const registry = loadRegistry(repoPresetsDir());
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('code-loop@1.0.0', registry, { checkEnv: () => [] }),
    task: '思路上浮演示', registry, fake: {},
  });
  strictEqual(result.status, 'delivered', result.why);

  const text = await reportOf(p, result);
  // 规格对账（ADR-027）：规格制品两节原文按固定标题上浮，置于解决思路之前——判据先于解法
  ok(text.includes('── 规格对账（requirement-1/spec.md）──'), text.slice(0, 900));
  ok(text.includes('  任务原文对账表：\n    - fake reconcile: requirement#1'), text);
  ok(text.includes('  歧义与假设：\n    - fake assumption: requirement#1'), text);
  ok(text.indexOf('── 规格对账') < text.indexOf('── 解决思路 ──'), '规格对账在解决思路之前');
  ok(text.includes('── 解决思路 ──'), text.slice(0, 400));
  // 首行摘要去 # 前缀（FAKE 桩产物首行 = "# fake artifact (implementer@…)"）+ 登记树指针
  ok(/dev dev-1：fake artifact \(implementer@/.test(text), text);
  ok(text.includes('全文：dev-1/approach.md'), text);
  // 两节原文按固定标题上浮（ADR-027）：裁决者据此判断「是否建对了东西」
  ok(text.includes('    歧义解读：\n      - fake ambiguity: dev#1'), text);
  ok(text.includes('    已知限制：\n      - fake limitation: dev#1'), text);
  // 生产者边界在节内成立：req-analyst/tester 不产思路，不出现
  const section = text.split('── 解决思路 ──')[1]!.split('──')[0]!;
  ok(!section.includes('requirement'), 'req 节点不在思路节');
  ok(!section.includes('verify'), '验证节点不在思路节');
});

test('制品固定小节截取（ADR-027）——按标题取正文到下一个同级标题；标题缺席 = null', () => {
  const text = [
    '# 一句话摘要', '', '## 方案', '- 方案说明', '', '## 歧义解读', '- 解读一', '- 解读二', '',
    '### 细节', '- 更深的子标题属于本节', '', '## 已知限制', '', '## 其他', '- 别的',
  ].join('\n');
  strictEqual(fixedSection(text, '歧义解读'), '- 解读一\n- 解读二\n\n### 细节\n- 更深的子标题属于本节');
  strictEqual(fixedSection(text, '已知限制'), '', '在场但正文为空 → 空串（与缺席可区分）');
  strictEqual(fixedSection('# 摘要\n\n正文没有小节\n', '已知限制'), null, '标题缺席 = null（旧制品诚实缺席）');
  strictEqual(fixedSection('### 歧义解读\n- x\n', '歧义解读'), '- x', '标题层级宽容');
  strictEqual(fixedSection('正文里提到 已知限制 但没有标题行\n', '已知限制'), null, '必须是整行标题');
  // 实测模型会在标题后加一段括号说明（「## 歧义与假设（ADR-027）」）——仍视为该节命中
  strictEqual(fixedSection('## 歧义解读（ADR-027）\n- 解读\n\n## 已知限制\n', '歧义解读'), '- 解读', '标题带括号说明');
  strictEqual(fixedSection('### 已知限制 (limitations)\n- x\n', '已知限制'), '- x', '半角括号说明同样命中');
  // 名字后面跟了别的词是另一节，不算命中
  strictEqual(fixedSection('## 已知限制与未覆盖项\n- x\n', '已知限制'), null, '变形标题不算命中');
  // 小节名里的正则特殊字符按字面匹配
  strictEqual(fixedSection('## A.B（x）\n- y\n', 'A.B'), '- y');
});

test('report: 只读回查不依赖执行工具，仍校验图与 preset，实际启动仍检查 PATH', async t => {
  const dir = tmpRoot(t);
  // ADR-032：内置 preset 不再声明 harness（dsh / codex 由运行时探针在发车处检查）；
  // 图加载的 PATH 检查只针对节点进程真正依赖的可执行——用声明了缺失命令的临时 preset 钉住
  const presetsDir = join(dir, 'presets');
  mkdirSync(join(presetsDir, 'needs-missing-exe'), { recursive: true });
  writeFileSync(
    join(presetsDir, 'needs-missing-exe', 'node-spec.yml'),
    'id: needs-missing-exe\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: .dsh-outputs/spec.md}}\ncompletion: x\nenvironment: {requires: [definitely-missing-cmd-dsh-test]}\nbudget: {wall_clock_s: 60}\n',
  );
  const graphText = 'graph: offline@1.0.0\nnodes:\n  b: { preset: needs-missing-exe, produces: [spec] }\nedges: []\n';
  const opts = { repoDir: dir, runId: 'offline', events: [], graphText, presetsDir };
  const previous = process.env.PATH;
  t.after(() => {
    if (previous === undefined) delete process.env.PATH;
    else process.env.PATH = previous;
  });
  process.env.PATH = dir;
  throws(() => loadGraph(graphText, loadRegistry(presetsDir)), /environment requires/);
  deepStrictEqual(await collectVerdicts(opts), []);
  strictEqual(await collectVerdicts({ ...opts, presetsDir: dir }), null);
  strictEqual(await collectVerdicts({ ...opts, graphText: 'nodes: {}' }), null);
});

test('report ADR-026/027: 单发验证（无 verdict 路由）的结论也上浮——载体按类型流回查；red 是制品事实，run 照常 delivered', async (t: TestContext) => {
  const p = await setup(t);
  const registry = loadRegistry(repoPresetsDir());
  const result = await runGraph({
    root: p.root, repoDir: p.repoDir, base: p.base,
    graph: loadBuiltinGraph('verify-single@1.0.0', registry, { checkEnv: () => [] }),
    task: '单发验证演示', registry, fake: { behaviors: { verify: 'red-always' } },
  });
  strictEqual(result.status, 'delivered', 'verdict 不执法（无 failure_routes）——red 照常交付');

  const events = new EventLog(join(p.root, 'events', `${result.runId}.jsonl`)).readAll();
  const graphText = readFileSync(builtinGraphPath('verify-single@1.0.0'), 'utf8');
  const verdicts = await collectVerdicts({ repoDir: p.repoDir, runId: result.runId, events, graphText, presetsDir: repoPresetsDir() });
  ok(verdicts !== null, '图可回读 → 收集成立');
  deepStrictEqual(verdicts!.map((v) => [v.node, v.verdict, v.path]), [['verify', 'red', 'verify-1/test-report.json']], '单发验证节点即载体');

  const text = await buildRunReport({ repoDir: p.repoDir, runId: result.runId, events, verdicts });
  ok(text.includes('── 验证结论 ──'), text.slice(0, 600));
  ok(text.includes('verify verify-1 red——fake verify#1'), 'ADR-026：发起方读 report 得到 verdict 与要点');
  ok(text.includes('      ✗ A1：fake check A1 (verify#1)'), '失败明细随结论上浮');
});

