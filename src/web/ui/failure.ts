import type { RunDetail } from './api.ts';
import type { ChatRow, ToolRow } from '../dshsessions.ts';
import { failureKindLabel, runtimeLabel } from './util.ts';

type FailureData = Pick<RunDetail, 'terminal' | 'insts' | 'verdicts'>;
type Attempt = RunDetail['insts'][number];
export type NodeError = Extract<ChatRow, { kind: 'error' }>;
export type SessionEvidence = ReturnType<typeof sessionEvidence> | { reason: string } | null;

export function toolDiagnostic(row: ToolRow): string {
  if (row.diagnosis === 'approval-unavailable') return '审批通道不可用';
  if (row.errorCode === 'SANDBOX_UNSUPPORTED_POLICY') {
    const detail = row.diagnosis === 'acl-extra-root'
      ? 'Windows ACL 沙箱不支持额外可写目录' : '运行环境不支持这次命令所需的沙箱策略';
    return detail + ' · ' + row.errorCode;
  }
  return '';
}

/** 工具失败独立计数，不挤占认证等末行诊断。只保留受控文字，不传递参数。 */
export function sessionEvidence(rows: ChatRow[], source?: { inst: string; complete: boolean }) {
  const last = rows.at(-1);
  const tools = rows.filter((r): r is ToolRow => r.kind === 'tool');
  const toolFailures = tools.filter(t => t.isError).map(t => ({
    code: t.errorCode, diagnosis: t.diagnosis, detail: toolDiagnostic(t),
  }));
  const commands = tools.filter(t => t.name === 'pwsh' || t.name === 'bash');
  let blocked: 'acl-extra-root' | 'policy' | undefined;
  if (source?.complete && !tools.some(t => t.name === '?') &&
      commands.every(t => !!t.callId && t.hasResult && t.resultOrder !== undefined)) {
    for (const t of commands.sort((a, b) => a.resultOrder! - b.resultOrder!)) {
      if (!t.isError) blocked = undefined;
      else if (t.errorCode === 'SANDBOX_UNSUPPORTED_POLICY') {
        blocked = t.name === 'pwsh' && t.diagnosis === 'acl-extra-root' ? 'acl-extra-root' : 'policy';
      }
    }
  }
  return {
    inst: source?.inst, toolFailures, blocked,
    edited: tools.some(t => (t.name === 'edit' || t.name === 'write') && t.resultOrder !== undefined && t.isError === false),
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

/** 规划拒绝出口（ADR-010 决策 11）：run 因 composer 的拒绝记录终止——未采纳图、终态 failed、
 *  决策记录为 rejected。reason 取决策记录原文（缺席则退回终态 why 去前缀）；处置提示取 why 里
 *  「——」之后的建议，缺席时给同一句话的固定形态——不从别处拼造 */
export function planningRejection(
  d: Pick<RunDetail, 'adopted' | 'terminal' | 'decision'>,
): { reason: string; suggestion: string } | null {
  if (d.adopted !== null || d.terminal?.status !== 'failed') return null;
  const v = d.decision;
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = v as { form?: unknown; reason?: unknown };
  if (r.form !== 'rejected') return null;
  // 终态 why 的固定形态（scheduler 规划拒绝出口）：规划拒绝执行：<reason>。任务未进入执行——<处置>
  const body = d.terminal.why.replace(/^规划拒绝执行：/, '');
  const cut = body.lastIndexOf('——');
  const head = (cut >= 0 ? body.slice(0, cut) : body).replace(/。任务未进入执行$/, '').trim();
  const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim() : head;
  const suggestion = cut >= 0 ? body.slice(cut + 2).trim() : '按理由补全或澄清后重新发起；也可以用显式 --graph 跳过规划。';
  return { reason, suggestion };
}

/** 终态没有实例指针。并行同轮有歧义时，不从某个会话推断整次任务的原因。 */
export function failureSummary(d: FailureData): Summary {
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
  const superseded = instance && d.insts.some(i => i.node === node && i.slot === instance.slot && i.attempt > round);
  return { node, instance, kind, detail, superseded };
}

type Summary = { node?: string; instance?: Attempt; kind?: string; detail?: string; superseded?: boolean };

/** 只匹配 validateContract 的检查项，不搜索路径、会话或诊断正文。 */
function gitCheck(problem: string, branch?: string): boolean {
  const diff = /^outputs\.[^:\s]+: branch (\S+) has empty diff vs base (?:[a-f0-9]{40}|[a-f0-9]{64})$/.exec(problem);
  return !!diff && diff[1] === branch;
}

function contractProblem(problem: string, branch?: string): string {
  if (gitCheck(problem, branch)) return '这一步未检测到可交付的文件改动。';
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

export function canCheckGit(summary: Summary): boolean {
  const i = summary.instance;
  return summary.kind === 'contract' && i?.failedKind === 'contract' && !summary.superseded &&
    !i.retry && !i.exit?.stopRequested && (!i.exit || i.exit.code === 0) &&
    (!i.exitReason || i.exitReason === 'completed') &&
    !!i.contractProblems?.some(p => gitCheck(p, i.branch));
}

function commandNote(i: Attempt, summary: Summary, session: SessionEvidence | undefined, detail: boolean): string {
  if (summary.instance?.inst !== i.inst || !canCheckGit(summary) || !session || !('blocked' in session) ||
      session.inst !== i.inst || !session.blocked || session.last) return '';
  const edit = detail && session.edited ? '文件编辑已完成。' : '';
  const issue = session.blocked === 'policy' ? '运行环境不支持这次命令所需的沙箱策略'
    : detail ? 'Windows 沙箱拒绝了命令所需的额外目录授权' : '当前运行环境限制了命令执行';
  return edit + issue + (detail ? '，未检测到可交付的 Git 改动。' : '，未检测到可交付的代码改动。');
}

export function failureResult(summary: Summary, session?: SessionEvidence): string {
  const i = summary.instance;
  return summary.kind === 'contract' && i?.failedKind === 'contract'
    ? commandNote(i, summary, session, false) || contractNote(i, summary) : '';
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

function sessionIssue(last: Pick<NodeError, 'code'>, runtime?: Attempt['runtime']): { message: string; action?: string } | undefined {
  const label = runtimeLabel(runtime);
  switch (last.code?.toUpperCase()) {
    case 'MISSING_CREDENTIAL':
      return { message: '这次运行缺少模型密钥。', action: `请在 ${label} 中配置后重新发起。` };
    case 'AUTH':
    case '401':
    case 'INVALID_API_KEY':
    case 'AUTHENTICATION_ERROR':
      return { message: '这次运行的模型服务认证失败。', action: `请检查 ${label} 的登录状态或密钥，再重新发起。` };
    case 'TRANSPORT': return { message: '与模型服务的连接失败，详情见「执行记录」中的「诊断原文」。' };
    case 'INVALID_REQUEST': return { message: '模型服务未接受这次请求，详情见「执行记录」中的「诊断原文」。' };
  }
}

/** 会话不可用的人话（抽屉/执行记录与节点会话页共用）；生产方的词汇原文只进 title 与执行记录 */
export function unavailableSession(reason: string): string {
  if (reason.startsWith('no-worktree：')) return '缺少查找这次会话所需的信息。';
  if (reason.startsWith('session-not-found：')) return '未找到会话记录，可能未生成或已清理。';
  if (reason.startsWith('unsupported-version：')) return '当前版本不支持这种会话格式。';
  if (reason.startsWith('unsupported-runtime：')) {
    if (reason.includes('Antigravity')) {
      return '这个节点由 Antigravity 运行时执行，Lura 不读取 Antigravity 的会话档。会话由 Antigravity CLI 自己保存，可在终端运行 agy conversations list 或 agy --conversation <id> 查看。工具调用与用量见运行记录。';
    }
    return '这个节点由 Codex 运行时执行，Lura 不读取 Codex 的会话档。会话由 Codex 自己保存，可在 Codex 桌面端或 codex resume 中按工作目录（worktrees/<run>-<节点>）找到；早期运行的会话是一次性的，没有保存。工具调用与用量见运行记录。';
  }
  if (reason.startsWith('unreadable：')) return '已找到会话记录，但无法读取。';
  return '无法读取会话记录，暂时无法确认原因。';
}

/** 抽屉与执行记录共用。诊断原文、路径及生产方的未知词汇只进执行记录。 */
export function attemptExplanation(i: Attempt, summary: Summary, fake: boolean, session: SessionEvidence | undefined): string {
  if (!i.failedKind) return '';
  if (i.failedKind === 'contract') {
    return (!fake && commandNote(i, summary, session, true)) || contractNote(i, summary) || failureKindLabel(i.failedKind, true);
  }
  if (i.failedKind !== 'crash') return failureKindLabel(i.failedKind, true);
  const note = executionNote(i, summary);
  if (note) return note;
  if (i.exit?.code === -1 && i.exit.wallS === 0) return '记录中缺少执行结果，无法确认中断原因。';
  if (i.exitReason === 'aborted' || i.exitReason === 'blocked' || i.exitReason === 'max-tokens') {
    return exitReasonLabel(i.exitReason);
  }
  if (fake) return '模拟运行没有会话，未记录具体原因。';
  if (i.authIssue && i.runtime !== 'dsh') {
    return sessionIssue({ code: i.authIssue === 'missing-credential' ? 'MISSING_CREDENTIAL' : 'AUTH' }, i.runtime)?.message ?? '';
  }
  if (session === null) return '正在读取会话记录…';
  if (session && 'reason' in session) return unavailableSession(session.reason);
  const last = session?.last;
  if (last && (i.exitReason === undefined || i.exitReason === 'error')) {
    const issue = sessionIssue(last, i.runtime);
    if (!issue) return '会话报错，错误详情见「执行记录」中的「诊断原文」。';
    return i.exitReason === 'error' && i.exit?.code !== -1 ? issue.message : '会话记录显示：' + issue.message;
  }
  if (i.exitReason === 'error') return '这一步报告了错误，记录中没有具体原因。';
  if (i.exitReason === 'interrupted') return '会话中途停止，没有记录具体原因。';
  if (i.exit?.code === -1) return '记录中没有退出码，无法确认中断原因。';
  return '这一步结束时，没有留下具体的失败原因。';
}

export function failureHint(summary: Summary, last?: NodeError, defaultRuntime?: Attempt['runtime']): string {
  if (summary.kind === 'timeout') return `「${summary.node}」超时了。重新发起时，可以缩小任务范围，或选图后延长这一步的时限。`;
  if (summary.kind === 'budget-exhausted') return `「${summary.node}」已达到用量上限。重新发起时，可以缩小任务范围，或选图后调高这一步的 token 上限。`;
  if (!canCheckAuth(summary)) return '';
  const instance = summary.instance;
  const runtime = instance?.runtime ?? defaultRuntime;
  const auth = instance?.authIssue;
  const error = last ?? (auth ? { code: auth === 'missing-credential' ? 'MISSING_CREDENTIAL' : 'AUTH' } : undefined);
  const issue = error ? sessionIssue(error, runtime) : undefined;
  return issue?.action ? issue.message + issue.action : '';
}
