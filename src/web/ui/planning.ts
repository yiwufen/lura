import type { GraphDoc } from '../../graph/schema.ts';
import { el, type keepDetailsOpen } from './util.ts';

const axes = [
  ['预计用量', 'token成本', 'tokenCost'],
  ['可能遇到的问题', '失败面', 'failureSurface'],
  ['定位问题的难易程度', '归因难度', '归因', 'attribution'],
] as const;

function choice(form: unknown) {
  switch (form) {
    case 'single':
    case 'single-node': return { summary: '只安排了一个步骤', alternative: '用一个步骤处理', single: true };
    case 'builtin-graph': return { summary: '沿用了内置流程', alternative: '沿用内置流程' };
    case 'composed-graph': return { summary: '为这次任务单独设计了流程', alternative: '单独设计流程' };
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
  const rationale = value.rationale;
  if (record(rationale)) {
    for (const [label, ...keys] of axes) {
      const text = keys.map(k => rationale[k]).find(nonempty);
      if (text) reasons.push({ label, text });
    }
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
