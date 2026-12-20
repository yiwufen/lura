import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DECISION_DIMENSIONS,
  DECISION_FORMS,
  decisionProblems,
  dimensionText,
  parseDecision,
  type RoutingDecision,
} from '../src/graph/decision.ts';

/**
 * 决策记录形式检查的执法分支（ADR-010 决策 10 / 11）——逐分支钉住，防「删掉检查套件仍绿」。
 * 断言落在问题列表的语义（关键词 / 条数）上，不钉中文整句。
 */

const GRAPH = 'single@1.0.0';
const ADOPTED = { id: GRAPH, nodeCount: 1 };

const RATIONALE: Record<string, string> = {
  交付充分性: '规格与验收由同一节点保证',
  token成本: '单节点最省',
  失败面: '无跨节点交接',
  归因难度: '责任单一',
};

/** 合格基线：single-node、全 id、四维齐备 */
const BASE: RoutingDecision = { form: 'single-node', graph: GRAPH, rationale: RATIONALE, rejected: [] };

function d(over: Record<string, unknown> = {}): RoutingDecision {
  return { ...BASE, ...over };
}

function problems(over: Record<string, unknown> = {}, adopted?: { id: string; nodeCount: number }): string[] {
  return decisionProblems(d(over), adopted);
}

test('form 闭集外的形态 → 只报 form，后续维度不再检查', () => {
  for (const form of ['single', 'auto', '', '  ', 42, null, undefined]) {
    const ps = problems({ form });
    assert.equal(ps.length, 1, `form=${String(form)} → ${ps.join('；')}`);
    assert.match(ps[0]!, /form/);
  }
});

test('闭集内三种非拒绝形态过形式检查', () => {
  for (const form of DECISION_FORMS) {
    if (form === 'rejected') continue;
    assert.deepEqual(problems({ form }), [], form);
  }
});

test('非拒绝形态缺 graph（缺席 / 空 / 空白 / 非字符串）→ 报 graph', () => {
  for (const form of ['single-node', 'builtin-graph', 'composed-graph'] as const) {
    for (const graph of [undefined, '', '   ', 42]) {
      const ps = problems({ form, graph });
      assert.equal(ps.length, 1, `${form} graph=${String(graph)} → ${ps.join('；')}`);
      assert.match(ps[0]!, /graph/);
    }
  }
});

test('四个维度任一缺或空白 → 恰好一条该维度的问题', () => {
  for (const dim of DECISION_DIMENSIONS) {
    const missing: Record<string, unknown> = { ...RATIONALE };
    delete missing[dim.key];
    const cases: Record<string, unknown>[] = [
      missing,
      { ...RATIONALE, [dim.key]: '' },
      { ...RATIONALE, [dim.key]: ' \t ' },
    ];
    for (const rationale of cases) {
      const ps = problems({ rationale });
      assert.equal(ps.length, 1, `${dim.key} → ${ps.join('；')}`);
      assert.ok(ps[0]!.includes(dim.key), `${dim.key}: ${ps[0]}`);
    }
  }
});

test('英文别名同等接受：任一维度只用任一别名 → 无问题', () => {
  for (const dim of DECISION_DIMENSIONS) {
    for (const alias of dim.aliases) {
      const rationale: Record<string, unknown> = {};
      for (const other of DECISION_DIMENSIONS) rationale[other === dim ? alias : other.key] = '占位理由';
      assert.deepEqual(problems({ rationale }), [], `${dim.key} 用别名 ${alias}`);
    }
  }
});

test('英文别名空白同样算缺维度', () => {
  for (const dim of DECISION_DIMENSIONS) {
    for (const alias of dim.aliases) {
      const rationale: Record<string, unknown> = {};
      for (const other of DECISION_DIMENSIONS) rationale[other === dim ? alias : other.key] = '占位理由';
      rationale[alias] = '   ';
      const ps = problems({ rationale });
      assert.equal(ps.length, 1, `${dim.key}/${alias} → ${ps.join('；')}`);
      assert.ok(ps[0]!.includes(dim.key), `${dim.key}/${alias}: ${ps[0]}`);
    }
  }
});

test('rejected：graph 缺席合法，reason 缺 / 空白 → 契约失败', () => {
  assert.deepEqual(decisionProblems({ form: 'rejected', reason: '验收自相矛盾，需要用户澄清' }), []);
  for (const reason of [undefined, '', '   ']) {
    const ps = decisionProblems({ form: 'rejected', reason });
    assert.equal(ps.length, 1, `reason=${String(reason)} → ${ps.join('；')}`);
    assert.match(ps[0]!, /reason/);
  }
});

test('rejected[] 每项须带 form 与 why', () => {
  assert.deepEqual(problems({ rejected: [{ form: 'single-node', why: '任务需要独立验证' }] }), []);

  const noWhy = problems({ rejected: [{ form: 'single-node' }] });
  assert.equal(noWhy.length, 1, noWhy.join('；'));
  assert.match(noWhy[0]!, /why/);

  const noForm = problems({ rejected: [{ why: 'x' }] });
  assert.equal(noForm.length, 1, noForm.join('；'));
  assert.match(noForm[0]!, /form/);

  const emptyItem = problems({ rejected: [{}] });
  assert.equal(emptyItem.length, 2, emptyItem.join('；'));

  const notArray = problems({ rejected: 'x' });
  assert.equal(notArray.length, 1, notArray.join('；'));
  assert.match(notArray[0]!, /rejected/);

  const mixed = problems({
    rejected: [{ form: 'single-node', why: 'ok' }, { form: 'builtin-graph' }],
  });
  assert.equal(mixed.length, 1, mixed.join('；'));
  assert.ok(mixed[0]!.includes('rejected[1]'), mixed[0]);
  assert.match(mixed[0]!, /why/);
});

test('记录的 graph 与采纳图 id 精确相等（含版本）', () => {
  assert.deepEqual(problems({}, ADOPTED), []);

  for (const graph of ['single', 'single@1.0.1', 'other@1.0.0']) {
    const ps = problems({ graph }, ADOPTED);
    assert.equal(ps.length, 1, `graph=${graph} → ${ps.join('；')}`);
    assert.match(ps[0]!, /不一致/);
  }
});

test('single-node 采纳图节点数 ≠ 1 → 报不一致', () => {
  const ps = problems({}, { id: GRAPH, nodeCount: 2 });
  assert.equal(ps.length, 1, ps.join('；'));
  assert.match(ps[0]!, /节点/);
  assert.deepEqual(problems({}, { id: GRAPH, nodeCount: 1 }), []);
  // 节点数检查只约束 single-node
  assert.deepEqual(problems({ form: 'builtin-graph' }, { id: GRAPH, nodeCount: 3 }), []);
});

test('parseDecision：坏 JSON / 非对象 → ok:false', () => {
  for (const text of ['{', 'not json', '[]', 'null', '42', '"x"']) {
    const parsed = parseDecision(text);
    assert.equal(parsed.ok, false, text);
    if (!parsed.ok) assert.equal(parsed.problems.length, 1, text);
  }
});

test('parseDecision：历史记录与坏字段不抛（读侧容忍）', () => {
  for (const text of ['{}', '{"form":42}', '{"rationale":[]}', '{"form":"single"}', '{"rejected":{}}', '{"graph":null,"reason":7}']) {
    const parsed = parseDecision(text);
    assert.equal(parsed.ok, true, text);
    if (parsed.ok) assert.equal(typeof parsed.decision, 'object');
  }
});

test('维度键忽略空白：「token 成本」「token　成本」都能取到文本', () => {
  const dim = DECISION_DIMENSIONS.find((x) => x.key === 'token成本')!;
  const value = '单节点最省';
  for (const key of ['token成本', 'token 成本', 'token　成本', 'token\t成本', ' token 成本 ', 'tokenCost', 'token Cost']) {
    assert.equal(dimensionText({ rationale: { [key]: value } }, dim), value, key);
  }
  assert.equal(dimensionText({ rationale: {} }, dim), undefined);
  assert.equal(dimensionText({ rationale: [] }, dim), undefined);
  // 归一化不会把别的维度错认成 token 成本
  assert.equal(dimensionText({ rationale: { '失败 面': value } }, dim), undefined);
  // 采纳检查同样接受正文写法
  assert.deepEqual(
    problems({ rationale: { 交付充分性: 'x', 'token 成本': 'x', 失败面: 'x', 归因难度: 'x' } }),
    [],
  );
});