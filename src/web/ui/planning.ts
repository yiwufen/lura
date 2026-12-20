import { DECISION_DIMENSIONS, dimensionText, type RoutingDecision } from '../../graph/decision.ts';
import type { GraphDoc } from '../../graph/schema.ts';
import { el, type keepDetailsOpen } from './util.ts';

function choice(form: unknown): { summary: string; alternative?: string; single?: boolean } | undefined {
  switch (form) {
    case 'single':
    case 'single-node': return { summary: '只安排了一个步骤', alternative: '用一个步骤处理', single: true };
    case 'builtin-graph': return { summary: '沿用了内置流程', alternative: '沿用内置流程' };
    case 'composed-graph': return { summary: '为这次任务单独设计了流程', alternative: '单独设计流程' };
    case 'rejected': return { summary: '规划认为这个任务现在不该交付' };
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 规划是建议，不是执行证据。记录中的图不能代替实际采纳的图或已校验的草稿。 */
export function planningNote(value: unknown, graphId: string, graph?: GraphDoc) {
  if (!record(value)) return null;
  if (graph && graph.name + '@' + graph.version !== graphId) return null;
  if (nonempty(value.graph) && value.graph.trim() !== graphId && value.graph.trim() !== graphId.split('@')[0]) return null;
  const selected = choice(value.form);
  if (selected?.single && graph && Object.keys(graph.nodes).length !== 1) return null;
  const summary = selected?.summary;
  const reasons: { label: string; text: string }[] = [];
  // 维度取文与采纳检查同一咽喉（键名忽略空白）；读侧额外容忍用户面标签当键——只影响呈现，不是执法词汇
  if (record(value.rationale)) {
    const rationale = value.rationale;
    for (const dim of DECISION_DIMENSIONS) {
      const labelled = rationale[dim.label];
      const text = dimensionText(value as RoutingDecision, dim) ?? (nonempty(labelled) ? labelled : undefined);
      if (text) reasons.push({ label: dim.label, text });
    }
  }
  if (value.form === 'rejected' && nonempty(value.reason)) {
    reasons.unshift({ label: '拒绝理由', text: value.reason });
  }
  if (Array.isArray(value.rejected)) {
    for (const item of value.rejected) {
      if (!record(item) || !nonempty(item.why)) continue;
      const name = choice(item.form)?.alternative;
      reasons.push({ label: name ? '未采用：' + name : '未采用的方案', text: item.why });
    }
  }
  return summary || reasons.length ? { summary, reasons } : null;
}

export function renderPlanning(
  note: ReturnType<typeof planningNote>,
  applyFold: ReturnType<typeof keepDetailsOpen>,
  label: '自动规划' | '流程安排',
): HTMLElement | null {
  if (!note) return null;
  const row = el('div', { class: 'planningNote' });
  if (note.summary) row.append(el('span', {}, [label + '：' + note.summary + '。']));
  if (note.reasons.length) {
    const fold = el('details', {}, [
      el('summary', {}, ['规划依据']),
      el('div', { class: 'muted' }, ['以下是规划时的原文，不代表实际执行结果。']),
      el('dl', {}, note.reasons.flatMap(({ label, text }) => [el('dt', {}, [label]), el('dd', {}, [text])])),
    ]);
    applyFold(fold, 'planning');
    row.append(fold);
  }
  return row;
}
