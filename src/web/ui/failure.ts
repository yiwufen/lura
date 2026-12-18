import type { RunDetail } from './api.ts';
import { failureKindLabel, truncate } from './util.ts';

type FailureData = Pick<RunDetail, 'terminal' | 'insts' | 'verdicts'>;

export function orphanNote(count: number, terminal: boolean): string {
  if (!count) return '';
  const note = `${count} 个实例已退出，未记录结果。`;
  return terminal ? note + '这些记录不影响最终结果。' : note;
}

export function exitReasonLabel(reason?: string): string {
  switch (reason) {
    case 'aborted': return '执行被取消';
    case 'blocked': return '执行受阻';
    case 'interrupted': return '执行被中断';
    case 'max-tokens': return '已达到 token 上限';
    case 'error': return '节点报告了错误';
    case 'completed':
    case undefined: return '';
    default: return reason;
  }
}

/** terminal 没有 inst 指针。仅在终态原因与实例相符时关联会话，不用列表末项猜测因果。 */
export function failureSummary(d: FailureData) {
  const why = d.terminal?.why ?? '';
  const attempt = /^节点 '([^']+)' 第 (\d+) 次尝试失败/.exec(why);
  const exhausted = /^节点 '([^']+)' 的失败路由/.exec(why);
  const red = /^(?:节点 '([^']+)' 交付自评未通过|反馈预算耗尽：([^ ]+) --verdict:red-->)/.exec(why);
  const node = attempt?.[1] ?? exhausted?.[1] ?? red?.[1] ?? red?.[2];
  const candidates = d.insts.filter((i) => i.node === node && (red || i.phase === 'failed'));
  const round = attempt ? Number(attempt[2]) : Math.max(0, ...candidates.map((i) => i.attempt));
  const matches = candidates.filter((i) => i.attempt === round &&
    (!red || d.verdicts?.some((v) => v.inst === i.inst && v.verdict === 'red')));
  const instance = matches.length === 1 ? matches[0] : undefined;
  const verdict = red && instance ? d.verdicts?.find((v) => v.inst === instance.inst && v.verdict === 'red') : undefined;
  const kind = instance?.failedKind ?? /^节点 '[^']+' 第 \d+ 次尝试失败（[^）]* (crash|timeout|contract|budget-exhausted)）/.exec(why)?.[1];
  const step = node ? `「${node}」${round > 0 ? `第 ${round} 次尝试` : ''}` : '';
  let headline = '任务未能完成';
  let advice = '请先查看报告，确认原因后再发起。';
  let evidence = '';
  if (red) {
    headline = step + '未通过验证';
    evidence = verdict?.checks?.find((c) => !c.pass)?.detail || verdict?.summary || verdict?.reservations?.[0] || '';
    advice = '请核对未通过的检查，再调整任务要求或实现。';
  } else if (attempt || exhausted) {
    headline = step + '，' + failureKindLabel(kind ?? '', true);
    if (why.includes('孤儿 attempt 收敛') || why.includes('未收集 attempt 收敛')) {
      headline = step + '期间运行中断';
      evidence = '中断前未能记录这一步的完整结果。';
    } else if (kind === 'contract') {
      evidence = why.match(/次尝试失败（[^）]+）：(.+?)。重试已耗尽/s)?.[1] ?? '';
      advice = '请对照节点要求检查缺少或不合规的产出。';
    } else if (kind === 'timeout') {
      advice = '可拆小任务，或在选图后调整该节点的时限。';
    } else if (kind === 'budget-exhausted') {
      advice = '可缩小任务范围，或在选图后调整该节点的 token 上限。';
    } else {
      evidence = why.match(/；spawn 失败：(.+?)(?:；插件 |。重试已耗尽)/s)?.[1] ?? '';
      advice = '请先排查退出原因，再重新发起。';
    }
  } else if (/^(多个分支在合并时冲突|conflict 路由)/.test(why)) {
    headline = '并行改动发生冲突，无法自动合并';
    advice = '请检查各分支对同一文件的修改。';
  } else if (/^fanout /.test(why)) {
    headline = '无法根据任务清单分配并行工作';
    advice = '请检查上一步产出的清单及任务数量。';
  } else if (/^冲突解决节点/.test(why)) {
    headline = '解决冲突所需的输入不可用';
  }
  return { headline, advice, instance, evidence };
}

/** 简介只摘一条，完整错误与退出记录仍在技术细节中。 */
export function failureEvidence(summary: ReturnType<typeof failureSummary>, messages: string[]): string {
  const reason = summary.instance?.exitReason;
  const candidates = [
    summary.evidence,
    ...messages.toReversed(),
    reason && reason !== 'error' ? exitReasonLabel(reason) : '',
  ];
  const found = candidates.map((s) => s.trim()).find((s) => s && !/^(error|unknown|-)$|\b(?:exit|signal)=|refs\/heads\//i.test(s));
  return found ? truncate(found.replace(/\s+/g, ' '), 180) : '';
}
