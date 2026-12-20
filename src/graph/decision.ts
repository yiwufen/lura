/**
 * 规划决策记录（routing-decision）的词汇与形式检查——单一咽喉（ADR-010 决策 10）：
 * 调度器采纳时的形式检查与 Web 读面的渲染共用同一份形态/维度词汇。
 * 执法只在采纳时；读侧（report / web / 构图会话）继续容忍历史记录与坏 JSON。
 */

export const DECISION_FORMS = ['single-node', 'builtin-graph', 'composed-graph', 'rejected'] as const;
export type DecisionForm = (typeof DECISION_FORMS)[number];

export interface DecisionDimension {
  /** 完成标准里的规范键 */
  key: string;
  /** 兼容键：英文写法与历史记录——读侧与采纳检查同等接受 */
  aliases: readonly string[];
  /** 用户面标签 */
  label: string;
}

export const DECISION_DIMENSIONS: readonly DecisionDimension[] = [
  { key: 'token成本', aliases: ['token成本', 'tokenCost'], label: '预计用量' },
  { key: '失败面', aliases: ['失败面', 'failureSurface'], label: '可能遇到的问题' },
  { key: '归因难度', aliases: ['归因难度', '归因', 'attribution'], label: '定位问题的难易程度' },
  { key: '交付充分性', aliases: ['交付充分性', 'sufficiency'], label: '交付充分性' },
];

/** 原始记录的宽松形态：字段类型一律 unknown，取用走下面的函数 */
export interface RoutingDecision {
  form?: unknown;
  graph?: unknown;
  reason?: unknown;
  rationale?: unknown;
  rejected?: unknown;
}

export type ParsedDecision =
  | { ok: true; decision: RoutingDecision }
  | { ok: false; problems: string[] };

export function parseDecision(text: string): ParsedDecision {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, problems: ['决策记录不是合法 JSON'] };
  }
  if (!isRecord(raw)) return { ok: false, problems: ['决策记录须为 JSON 对象'] };
  return { ok: true, decision: raw };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function nonempty(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

/** 某一维度的理由原文（任一别名命中即取；缺该维度 = undefined）。键名比对忽略空白：正文写「token 成本」与模板键「token成本」同义 */
export function dimensionText(decision: RoutingDecision, dim: DecisionDimension): string | undefined {
  if (!isRecord(decision.rationale)) return undefined;
  const keys = Object.keys(decision.rationale);
  for (const alias of dim.aliases) {
    const want = alias.replace(/\s+/g, '');
    for (const key of keys) {
      if (key.replace(/\s+/g, '') !== want) continue;
      const v = decision.rationale[key];
      if (nonempty(v)) return v;
    }
  }
  return undefined;
}

export function decisionForm(decision: RoutingDecision): DecisionForm | undefined {
  return DECISION_FORMS.find((f) => f === decision.form);
}

/**
 * 采纳时的形式检查（ADR-010 决策 10）——只查形式不查实质：
 * 形态在闭集内；拒绝带 reason；非拒绝形态带 graph、四维理由非空、否决项带 why；
 * 记录的 graph 与采纳图一致，单节点形态的图制品恰一个节点。
 */
export function decisionProblems(decision: RoutingDecision, adopted?: { id: string; nodeCount: number }): string[] {
  const problems: string[] = [];
  const form = decisionForm(decision);
  if (form === undefined) {
    problems.push(`form 须为 ${DECISION_FORMS.join(' | ')}（现为 ${nonempty(decision.form) ? decision.form : '缺'}）`);
    return problems;
  }
  if (form === 'rejected') {
    if (!nonempty(decision.reason)) problems.push('拒绝须带非空 reason（卡在哪、需要补什么或改什么）');
    return problems;
  }
  if (!nonempty(decision.graph)) problems.push('缺 graph（产出图的 id）');
  for (const dim of DECISION_DIMENSIONS) {
    if (dimensionText(decision, dim) === undefined) problems.push(`理由缺维度「${dim.key}」或为空`);
  }
  if (decision.rejected !== undefined) {
    if (!Array.isArray(decision.rejected)) {
      problems.push('rejected 须为数组');
    } else {
      decision.rejected.forEach((r, i) => {
        if (!isRecord(r) || !nonempty(r.form)) problems.push(`rejected[${i}] 缺 form`);
        if (!isRecord(r) || !nonempty(r.why)) problems.push(`rejected[${i}] 缺 why（否决须给理由）`);
      });
    }
  }
  if (adopted !== undefined) {
    if (decision.graph !== adopted.id) {
      problems.push(`记录的 graph（${String(decision.graph)}）与采纳图 ${adopted.id} 不一致`);
    }
    if (form === 'single-node' && adopted.nodeCount !== 1) {
      problems.push(`记录为单节点形态但图制品有 ${adopted.nodeCount} 个节点（记录与制品不一致）`);
    }
  }
  return problems;
}
