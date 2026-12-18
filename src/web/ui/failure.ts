import type { RunDetail } from './api.ts';
import type { ChatRow } from '../dshsessions.ts';

type FailureData = Pick<RunDetail, 'terminal' | 'insts' | 'verdicts'>;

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

/** 终态没有实例指针。并行同轮有歧义时，不从某个会话推断整次任务的原因。 */
export function failureSummary(d: FailureData) {
  if (d.terminal?.status !== 'failed') return {};
  const why = d.terminal.why;
  const attempt = /^节点 '([^']+)' 第 (\d+) 次尝试失败（[^）]* (crash|timeout|contract|budget-exhausted)）/.exec(why);
  const exhausted = /^节点 '([^']+)' 的失败路由/.exec(why);
  const red = /^(?:节点 '([^']+)' 交付自评未通过|反馈预算耗尽：([^ ]+) --verdict:red-->)/.exec(why);
  const node = attempt?.[1] ?? exhausted?.[1] ?? red?.[1] ?? red?.[2];
  if (!node) return {};
  const candidates = d.insts.filter((i) => i.node === node && (red || i.phase === 'failed'));
  const round = attempt ? Number(attempt[2]) : Math.max(0, ...candidates.map((i) => i.attempt));
  const matches = candidates.filter((i) => i.attempt === round &&
    (!red || d.verdicts?.some((v) => v.inst === i.inst && v.verdict === 'red')));
  const instance = matches.length === 1 ? matches[0] : undefined;
  const kind = attempt?.[3];
  if (instance?.failedKind && kind && instance.failedKind !== kind) return {};
  return { node, instance, kind };
}

/** 仅使用会话最后一行的结构化错误码，历史报错和自由文本不构成行动依据。 */
export function authFailure(last: ChatRow | undefined): boolean {
  return last?.kind === 'error' && /^(AUTH|401|invalid_api_key|authentication_error)$/i.test(last.code ?? '');
}

export function failureHint(summary: ReturnType<typeof failureSummary>, auth: boolean): string {
  if (summary.kind === 'timeout') return `「${summary.node}」超时了。重新发起时，可以缩小任务范围，或选图后延长这一步的时限。`;
  if (summary.kind === 'budget-exhausted') return `「${summary.node}」已达到用量上限。重新发起时，可以缩小任务范围，或选图后调高这一步的 token 上限。`;
  if (summary.kind === 'crash' && summary.instance?.exitReason === 'error' && auth) {
    return '模型服务认证失败。请检查模型的登录状态或密钥，再重新发起。';
  }
  return '';
}
