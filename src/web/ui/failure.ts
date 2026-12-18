import type { RunDetail } from './api.ts';
import type { ChatRow } from '../dshsessions.ts';
import { failureKindLabel } from './util.ts';

type FailureData = Pick<RunDetail, 'terminal' | 'insts' | 'verdicts'>;
type Attempt = RunDetail['insts'][number];
export type NodeError = Extract<ChatRow, { kind: 'error' }>;
export type SessionEvidence = { errors: NodeError[]; last?: NodeError } | { reason: string } | null;

/** 诊断保留所有错误，解释本次失败只看末行，避免把已恢复的错误当作死因。 */
export function sessionEvidence(rows: ChatRow[]) {
  const last = rows.at(-1);
  return {
    errors: rows.filter((r): r is NodeError => r.kind === 'error'),
    last: last?.kind === 'error' ? last : undefined,
  };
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
  const detail = attempt && instance?.failedKind === kind ? why.slice(attempt[0].length) : '';
  return { node, instance, kind, detail };
}

type Summary = ReturnType<typeof failureSummary>;

/** 只匹配 validateContract 的检查项，不搜索路径、会话或诊断正文。 */
function contractProblem(problem: string, branch?: string): string {
  const diff = /^outputs\.[^:\s]+: branch (\S+) has empty diff vs base (?:[a-f0-9]{40}|[a-f0-9]{64})$/.exec(problem);
  if (diff && diff[1] === branch) return '这一步未检测到可交付的文件改动。';
  if (/^outputs\.[^:\s]+: expected (?:file|directory) missing at .+/.test(problem) ||
      /^outputs\.[^:\s]+: directory .+ is empty \(multiple output requires at least one file\)$/.test(problem)) {
    return '未找到这一步需要交付的文件。';
  }
  if (/^evidence\.[^:\s]+: companion '[^']+' expected (?:file|directory) missing at .+/.test(problem)) {
    return '未找到这一步需要附上的证明文件。';
  }
  if (/^verdict: .+ (?:must carry verdict ∈ \{green, red\}|is not parseable JSON with a verdict field)$/.test(problem)) {
    return '无法从验证报告中读出是否通过。';
  }
  return '';
}

function contractNote(i: Attempt, summary: Summary): string {
  const terminal = summary.kind === 'contract' && summary.instance?.inst === i.inst;
  // 旧端点只有最终失败有检查明细。只取开头的第一项，不从后文猜测。
  const first = terminal && summary.detail?.startsWith('：') ? summary.detail.slice(1).split(/; |。/, 1) : [];
  for (const problem of i.contractProblems ?? first) {
    const note = contractProblem(problem, i.branch);
    if (note) return note;
  }
  return '';
}

export function failureResult(summary: Summary): string {
  const i = summary.instance;
  return summary.kind === 'contract' && i?.failedKind === 'contract' ? contractNote(i, summary) : '';
}

/** 仅识别调度器在归因开头写入的固定格式，不在插件或错误原文中搜索。 */
function executionNote(i: Attempt, summary: Summary): string {
  const detail = summary.instance?.inst === i.inst ? summary.detail : '';
  if (i.exit?.stopRequested) return '执行期间收到了停止请求，这次尝试未完成。';
  if (detail?.startsWith('：孤儿 attempt 收敛：')) return '恢复运行时，系统找不到这次尝试的结束记录。';
  if (detail?.startsWith('：未收集 attempt 收敛：') || i.exit?.code === 0) return '这一步已结束，但结果未能登记。';
  if (detail?.startsWith('：exit=null signal=-；spawn 失败：')) return '这一步未能启动。';
  if (/^：exit=null signal=SIG[A-Z0-9]+(?:；|。|$)/.test(detail ?? '')) return '这一步收到了终止信号，未能完成。';
  return '';
}

export function canCheckAuth(summary: Summary): boolean {
  const i = summary.instance;
  if (summary.kind !== 'crash' || i?.failedKind !== 'crash' || executionNote(i, summary)) return false;
  if (i.exitReason !== undefined && i.exitReason !== 'error') return false;
  if (i.exit) return i.exit.code > 0;
  // 旧服务端不投影 exit。缺协议时仍须在唯一匹配的终态开头确认退出，不能从报错正文取证。
  if (summary.detail?.startsWith('：exit=')) return /^：exit=[1-9]\d* signal=-(?:；|。|$)/.test(summary.detail);
  return i.exitReason === 'error';
}

function sessionIssue(last: NodeError): { message: string; action?: string } | undefined {
  switch (last.code?.toUpperCase()) {
    case 'MISSING_CREDENTIAL':
      return { message: '这次运行缺少模型密钥。', action: '请在 dsh 中配置后重新发起。' };
    case 'AUTH':
    case '401':
    case 'INVALID_API_KEY':
    case 'AUTHENTICATION_ERROR':
      return { message: '这次运行的模型服务认证失败。', action: '请检查 dsh 的登录状态或密钥，再重新发起。' };
    case 'TRANSPORT': return { message: '与模型服务的连接失败，详情见「执行记录」中的「诊断原文」。' };
    case 'INVALID_REQUEST': return { message: '模型服务未接受这次请求，详情见「执行记录」中的「诊断原文」。' };
  }
}

function unavailableSession(reason: string): string {
  if (reason.startsWith('no-worktree：')) return '缺少查找这次会话所需的信息。';
  if (reason.startsWith('session-not-found：')) return '未找到会话记录，可能未生成或已清理。';
  if (reason.startsWith('unsupported-version：')) return '当前版本不支持这种会话格式。';
  if (reason.startsWith('unreadable：')) return '已找到会话记录，但无法读取。';
  return '无法读取会话记录，暂时无法确认原因。';
}

/** 抽屉与执行记录共用。诊断原文、路径及生产方的未知词汇只进执行记录。 */
export function attemptExplanation(i: Attempt, summary: Summary, fake: boolean, session: SessionEvidence | undefined): string {
  if (!i.failedKind) return '';
  if (i.failedKind === 'contract') return contractNote(i, summary) || failureKindLabel(i.failedKind, true);
  if (i.failedKind !== 'crash') return failureKindLabel(i.failedKind, true);
  const note = executionNote(i, summary);
  if (note) return note;
  if (i.exit?.code === -1 && i.exit.wallS === 0) return '记录中缺少执行结果，无法确认中断原因。';
  if (i.exitReason === 'aborted' || i.exitReason === 'blocked' || i.exitReason === 'max-tokens') {
    return exitReasonLabel(i.exitReason);
  }
  if (fake) return '模拟运行没有会话，未记录具体原因。';
  if (session === null) return '正在读取会话记录…';
  if (session && 'reason' in session) return unavailableSession(session.reason);
  const last = session?.last;
  if (last && (i.exitReason === undefined || i.exitReason === 'error')) {
    const issue = sessionIssue(last);
    if (!issue) return '会话报错，错误详情见「执行记录」中的「诊断原文」。';
    return i.exitReason === 'error' && i.exit?.code !== -1 ? issue.message : '会话记录显示：' + issue.message;
  }
  if (i.exitReason === 'error') return '这一步报告了错误，记录中没有具体原因。';
  if (i.exitReason === 'interrupted') return '会话中途停止，没有记录具体原因。';
  if (i.exit?.code === -1) return '记录中没有退出码，无法确认中断原因。';
  return '这一步结束时，没有留下具体的失败原因。';
}

export function failureHint(summary: Summary, last?: NodeError): string {
  if (summary.kind === 'timeout') return `「${summary.node}」超时了。重新发起时，可以缩小任务范围，或选图后延长这一步的时限。`;
  if (summary.kind === 'budget-exhausted') return `「${summary.node}」已达到用量上限。重新发起时，可以缩小任务范围，或选图后调高这一步的 token 上限。`;
  const issue = last && canCheckAuth(summary) ? sessionIssue(last) : undefined;
  return issue?.action ? issue.message + issue.action : '';
}
