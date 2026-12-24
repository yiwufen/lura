/**
 * 独立读面：只读事件日志，不 import 产品代码（ADR-028）。依赖的是被守护的磁盘 schema——
 * 20 类事件闭集被 test/invariants.test.ts 钉死，漂移必在 diff 现形。
 *
 * 准确性靠钉子而不是靠继承：golden 日志（M31 run 的文档数）与 FAKE 已知答案。
 * 纪律：每新读一个字段，同步在 test/eval-reader.test.ts 加一条 golden 断言。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** 事件类型闭集（implementation §6.5）。不在此列的事件 = 产品 schema 已漂移，整份判 invalid */
export const EVENT_TYPES: readonly string[] = [
  'attempt_failed',
  'contract_checked',
  'enforcement_gap',
  'exited',
  'graph_adopted',
  'graph_revised',
  'interrupt_fired',
  'merge_checked',
  'node_hello',
  'node_injected',
  'node_ready',
  'node_usage',
  'registered',
  'routed',
  'run_reopened',
  'run_started',
  'run_terminal',
  'spawned',
  'stop_requested',
  'worktree_added',
];

const EVENT_TYPE_SET: ReadonlySet<string> = new Set(EVENT_TYPES);
const TERMINAL_STATUSES: ReadonlySet<string> = new Set(['delivered', 'failed', 'aborted']);
export const TERMINAL: readonly ('delivered' | 'failed' | 'aborted')[] = ['delivered', 'failed', 'aborted'];

/** 节点级过程失败：产品自己的失败分类，不是质量失败 */
export const PROCESS_KINDS: readonly string[] = ['crash', 'timeout', 'contract', 'budget-exhausted'];

const USAGE_KEYS = ['uncachedInputTokens', 'outputTokens', 'cacheWriteTokens', 'cacheReadTokens'] as const;
export type UsageKey = (typeof USAGE_KEYS)[number];
export type UsageRaw = Record<UsageKey, number>;

export function emptyUsage(): UsageRaw {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheWriteTokens: 0, cacheReadTokens: 0 };
}

/** ADR-017 修订一：四桶原样相加，缓存读不折算。评估器的日限与成本读数同此口径 */
export function bill(tokens: UsageRaw): number {
  return tokens.uncachedInputTokens + tokens.outputTokens + tokens.cacheWriteTokens + tokens.cacheReadTokens;
}

export interface NodeFacts {
  inst: string;
  node: string | null;
  /** 实例所属图修订；旧日志缺省 r1 */
  rev: number;
  attempts: number;
  registered: boolean;
  exitCode: number | null;
  wallS: number;
  exitReason: string | null;
  verdict: 'green' | 'red' | null;
  failureKind: string | null;
  /** 增强模式：该实例发过 node_hello */
  enhanced: boolean;
  /** 每 inst 的末值（node_usage 是累计量表，逐条求和会放大一个数量级） */
  usage: UsageRaw | null;
}

export interface RouteFact {
  from: string;
  to: string;
  on: string;
}

export interface AttemptFailure {
  inst: string;
  kind: string;
  retry: boolean;
}

export type RunStatus = (typeof TERMINAL)[number];

export interface RunFacts {
  runId: string | null;
  graph: string | null;
  /** 当前图修订与显式修订次数；旧日志分别为 r1 / 0 */
  graphRev: number;
  graphRevisions: number;
  base: string | null;
  task: string | null;
  /** run_started 记的 fake 身份；未记录为 false（旧日志按真跑处理） */
  fake: boolean;
  status: RunStatus | null;
  nonterminal: boolean;
  why: string | null;
  mainlineRef: string | null;
  mainlineSha: string | null;
  nodes: NodeFacts[];
  routes: RouteFact[];
  /** routed on verdict:red 的次数 = 红回环轮数 */
  redLoops: number;
  /** run_reopened 条数 = 失败后续命轮数（ADR-034）；续命即清终态，status 以其后新的 run_terminal 为准 */
  reopened: number;
  failures: AttemptFailure[];
  enhanced: boolean;
  /** 无任何 node_usage 时为 null（FAKE 与黑盒模式） */
  tokens: { total: number; raw: UsageRaw } | null;
  /** 非空 = 这份日志读不可靠，单元判 invalid，不计产品失败 */
  invalid: string[];
}

interface MutableNode {
  inst: string;
  node: string | null;
  rev: number;
  attempts: number;
  registered: boolean;
  exitCode: number | null;
  wallS: number;
  exitReason: string | null;
  verdict: 'green' | 'red' | null;
  failureKind: string | null;
  enhanced: boolean;
  order: number;
}

const MAINLINE_RE = /^(refs\/heads\/run\/[^/]+\/mainline)@([0-9a-f]{7,40})$/;

function str(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/** 解析 mainline 引用：`refs/heads/run/<id>/mainline@<sha>` */
export function parseMainline(ref: unknown): { ref: string; sha: string } | null {
  const s = str(ref);
  if (s === null) return null;
  const m = MAINLINE_RE.exec(s);
  return m ? { ref: m[1]!, sha: m[2]! } : null;
}

function usageOf(v: unknown, invalid: string[], where: string): UsageRaw | null {
  if (typeof v !== 'object' || v === null) {
    invalid.push(`${where}: node_usage.tokens 不是对象`);
    return null;
  }
  const raw = v as Record<string, unknown>;
  const out = emptyUsage();
  for (const key of USAGE_KEYS) {
    const n = raw[key];
    if (n === undefined) continue;
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
      invalid.push(`${where}: tokens.${key} 不是非负数`);
      continue;
    }
    out[key] = n;
  }
  return out;
}

export function foldEvents(lines: readonly string[]): RunFacts {
  const facts: RunFacts = {
    runId: null,
    graph: null,
    graphRev: 1,
    graphRevisions: 0,
    base: null,
    task: null,
    fake: false,
    status: null,
    nonterminal: true,
    why: null,
    mainlineRef: null,
    mainlineSha: null,
    nodes: [],
    routes: [],
    redLoops: 0,
    reopened: 0,
    failures: [],
    enhanced: false,
    tokens: null,
    invalid: [],
  };
  const nodes = new Map<string, MutableNode>();
  const lastUsage = new Map<string, UsageRaw>();
  let order = 0;

  const node = (inst: unknown): MutableNode | null => {
    const id = str(inst);
    if (id === null) {
      facts.invalid.push('inst-keyed event without inst');
      return null;
    }
    let n = nodes.get(id);
    if (!n) {
      n = {
        inst: id,
        node: null,
        rev: facts.graphRev,
        attempts: 0,
        registered: false,
        exitCode: null,
        wallS: 0,
        exitReason: null,
        verdict: null,
        failureKind: null,
        enhanced: false,
        order: order++,
      };
      nodes.set(id, n);
    }
    return n;
  };

  for (const raw of lines) {
    if (raw.trim() === '') continue;
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      facts.invalid.push('malformed event line');
      continue;
    }
    const type = str(e.type);
    if (type === null) {
      facts.invalid.push('event without type');
      continue;
    }
    if (!EVENT_TYPE_SET.has(type)) {
      facts.invalid.push(`unknown event type: ${type}`);
      continue;
    }
    switch (type) {
      case 'run_started': {
        facts.runId = str(e.run);
        facts.graph = str(e.graph);
        facts.base = str(e.base);
        facts.task = str(e.task) ?? null;
        facts.fake = e.fake === true;
        break;
      }
      case 'node_ready': {
        const n = node(e.inst);
        if (!n) break;
        n.node = str(e.node) ?? n.node;
        n.rev = facts.graphRev;
        n.attempts = Math.max(n.attempts, num(e.attempt));
        break;
      }
      case 'node_hello': {
        const n = node(e.inst);
        if (!n) break;
        n.enhanced = true;
        facts.enhanced = true;
        break;
      }
      case 'exited': {
        const n = node(e.inst);
        if (!n) break;
        n.exitCode = num(e.code);
        n.wallS = num(e.wall_s);
        const detail = e.detail;
        n.exitReason = detail !== null && typeof detail === 'object' ? str((detail as Record<string, unknown>).reason) : null;
        break;
      }
      case 'contract_checked': {
        const n = node(e.inst);
        if (!n) break;
        if (e.verdict === 'green' || e.verdict === 'red') n.verdict = e.verdict;
        break;
      }
      case 'registered': {
        const n = node(e.inst);
        if (n) n.registered = true;
        break;
      }
      case 'attempt_failed': {
        const n = node(e.inst);
        if (!n) break;
        n.failureKind = str(e.kind);
        facts.failures.push({ inst: n.inst, kind: str(e.kind) ?? '', retry: e.retry === true });
        break;
      }
      case 'routed': {
        facts.routes.push({ from: str(e.from) ?? '', to: str(e.to) ?? '', on: str(e.on) ?? '' });
        break;
      }
      case 'graph_revised': {
        const rev = num(e.rev);
        if (!Number.isInteger(e.rev) || rev < 1 || num(e.parent) !== facts.graphRev) {
          facts.invalid.push(`graph_revised 修订序非法: r${num(e.parent)} → r${rev}`);
          break;
        }
        facts.graph = str(e.graph);
        facts.graphRev = rev;
        facts.graphRevisions += 1;
        if (e.reopen === true) {
          facts.status = null;
          facts.why = null;
          facts.mainlineRef = null;
          facts.mainlineSha = null;
        }
        break;
      }
      case 'run_reopened': {
        // ADR-034 续命：终态不是永久吸收——清掉旧终态，run 回到未终态，直到新的 run_terminal
        const n = node(e.inst);
        if (!n) break;
        n.node = str(e.node) ?? n.node;
        n.rev = facts.graphRev;
        n.attempts = Math.max(n.attempts, num(e.attempt));
        facts.reopened += 1;
        facts.status = null;
        facts.why = null;
        facts.mainlineRef = null;
        facts.mainlineSha = null;
        break;
      }
      case 'run_terminal': {
        const status = str(e.status);
        if (status !== null && TERMINAL_STATUSES.has(status)) facts.status = status as RunStatus;
        else facts.invalid.push(`run_terminal.status 不在闭集: ${String(status)}`);
        facts.why = str(e.why);
        const mainline = parseMainline(e.mainline);
        if (mainline) {
          facts.mainlineRef = mainline.ref;
          facts.mainlineSha = mainline.sha;
        }
        break;
      }
      case 'node_usage': {
        const n = node(e.inst);
        if (!n) break;
        const usage = usageOf(e.tokens, facts.invalid, `node_usage(${n.inst})`);
        if (!usage) break;
        const prev = lastUsage.get(n.inst);
        // 累计量表只能增不能减：回落 = 日志被截断或交错，读数不可信
        if (prev && USAGE_KEYS.some((k) => usage[k] < prev[k])) {
          facts.invalid.push(`node_usage(${n.inst}): 累计用量回落`);
        }
        lastUsage.set(n.inst, usage);
        break;
      }
      default:
        // worktree_added / spawned / interrupt_fired / stop_requested / graph_adopted /
        // node_injected / enforcement_gap / merge_checked：闭集内但本读面不消费字段
        break;
    }
  }

  const sorted = [...nodes.values()].sort((a, b) => a.order - b.order);
  const raw = emptyUsage();
  let anyUsage = false;
  facts.nodes = sorted.map((n): NodeFacts => {
    const usage = lastUsage.get(n.inst) ?? null;
    if (usage) {
      anyUsage = true;
      for (const key of USAGE_KEYS) raw[key] += usage[key];
    }
    return {
      inst: n.inst,
      node: n.node,
      rev: n.rev,
      attempts: n.attempts,
      registered: n.registered,
      exitCode: n.exitCode,
      wallS: n.wallS,
      exitReason: n.exitReason,
      verdict: n.verdict,
      failureKind: n.failureKind,
      enhanced: n.enhanced,
      usage,
    };
  });
  facts.tokens = anyUsage ? { total: bill(raw), raw } : null;
  facts.redLoops = facts.routes.filter((r) => r.on.includes('verdict:red')).length;
  facts.nonterminal = facts.status === null;
  if (facts.runId === null) facts.invalid.push('missing run_started');
  return facts;
}

export function readEventLog(file: string): RunFacts {
  return foldEvents(readFileSync(file, 'utf8').split('\n'));
}

/** 墙钟：各实例 exited.wall_s 之和（与 M31 文档的 714s 同口径） */
export function wallSeconds(facts: RunFacts): number {
  return facts.nodes.reduce((sum, n) => sum + n.wallS, 0);
}

/** 给出裁决的那个验证者实例：取最后一次给出 verdict 的实例（重试成功时登记在 verify-2 之类） */
export function lastVerifier(facts: RunFacts): NodeFacts | null {
  let hit: NodeFacts | null = null;
  for (const n of facts.nodes) if (n.verdict !== null) hit = n;
  return hit;
}

/** 验证者逐轮：按实例出现序给出每个带 verdict 的实例（按轮配对的左侧） */
export function verifierRounds(facts: RunFacts): NodeFacts[] {
  return facts.nodes.filter((n) => n.verdict !== null);
}

/** 节点名 → 实例列表（按出现序） */
export function instancesOf(facts: RunFacts, node: string): NodeFacts[] {
  return facts.nodes.filter((n) => n.node === node);
}

/** 末次过程失败：run 因节点重试耗尽而失败时的归因依据 */
export function lastProcessFailure(facts: RunFacts): AttemptFailure | null {
  for (let i = facts.failures.length - 1; i >= 0; i--) {
    const f = facts.failures[i]!;
    if (PROCESS_KINDS.includes(f.kind)) return f;
  }
  return null;
}

/** 该 run 是否因节点过程失败而终止（而非环耗尽） */
export function failedByProcess(facts: RunFacts): boolean {
  return facts.status === 'failed' && lastProcessFailure(facts) !== null;
}

export interface ProjectScan {
  project: string;
  runs: { runId: string; file: string; facts: RunFacts }[];
}

/** 一个项目下全部事件日志的 fold 结果，新在前（run id 是 base36 时间序）；读到一半的日志跳过而不冒充完整事实 */
export function scanProject(eventsDir: string, project: string): ProjectScan {
  let files: string[] = [];
  try {
    files = readdirSync(eventsDir).filter((f) => f.endsWith('.jsonl'));
  } catch {
    files = [];
  }
  const runs: ProjectScan['runs'] = [];
  for (const f of files.sort().reverse()) {
    const file = join(eventsDir, f);
    try {
      runs.push({ runId: f.slice(0, -'.jsonl'.length), file, facts: readEventLog(file) });
    } catch {
      // 正在写入或已删除：下一轮扫描再说
    }
  }
  return { project, runs };
}
