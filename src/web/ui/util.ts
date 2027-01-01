/** 前端工具：纯函数（escapeHtml/truncate/debounce 可 node:test 直测）+ 薄 DOM helper（调用时才触 DOM） */
import type { RuntimeId } from '../../nodespec/runtime.ts';

export function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/** 节点运行时的用户面短名（ADR-032 / ADR-040）：run 页头行读面；旧日志缺席 = dsh（与 status 读面同口径） */
export function runtimeLabel(runtime: RuntimeId | undefined): string {
  if (runtime === 'codex') return 'Codex';
  if (runtime === 'agy') return 'Antigravity';
  return 'dsh';
}

/** run 列表行的运行时标记：缺省 dsh 不标（与发起表单缺省一致），非 dsh 标出；旧日志缺席按 dsh */
export function runtimeTag(runtime: RuntimeId | undefined, runtimes?: readonly RuntimeId[]): string | null {
  if (runtimes && runtimes.length > 1) return runtimes.map(id => id === 'agy' ? 'AGY' : runtimeLabel(id)).join(' · ');
  runtime = runtimes?.[0] ?? runtime;
  if (runtime === 'codex') return 'Codex';
  if (runtime === 'agy') return 'Antigravity';
  return null;
}

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number): (...args: A) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wrapped = (...args: A): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      fn(...args);
    }, ms);
  };
  return wrapped;
}

/**
 * 跨「整树 replaceChildren 式全量重绘」保持 <details> 展开态：宿主上捕获 toggle 记账
 * （按 foldKey），重绘后用返回的 apply 按键回放；用户没碰过的折叠回落 defaultOpen。
 */
export function keepDetailsOpen(
  host: HTMLElement,
): (d: HTMLDetailsElement, key: string, defaultOpen?: boolean) => void {
  const openState = new Map<string, boolean>();
  host.addEventListener(
    'toggle',
    (ev) => {
      const t = ev.target;
      if (!(t instanceof HTMLDetailsElement)) return;
      const k = t.dataset.foldKey;
      if (k === undefined || k === '') return;
      openState.set(k, t.open);
    },
    true,
  );
  return (d, key, defaultOpen = false) => {
    d.dataset.foldKey = key;
    d.open = openState.has(key) ? openState.get(key)! : defaultOpen;
  };
}

export type Child = Node | string | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | boolean>,
  children?: Child[],
): HTMLElementTagNameMap[K];
export function el(tag: string, attrs?: Record<string, string | boolean>, children?: Child[]): HTMLElement;
export function el(
  tag: string,
  attrs: Record<string, string | boolean> = {},
  children: Child[] = [],
): HTMLElement {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === true) node.setAttribute(k, '');
    else if (typeof v === 'string' && v.length > 0) node.setAttribute(k, v);
  }
  for (const c of children) {
    if (c === null || c === undefined) continue;
    node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return node;
}

/** run/节点相位 → 徽标色（对齐 style.ts 状态色约定） */
/** run/实例状态的界面用词（原始值留 title/日志；界面不说 delivered/succeeded 这类内部枚举名） */
export function statusLabel(status: string, awaitingGate = false): string {
  if (awaitingGate) return '等待确认';
  switch (status) {
    case 'delivered':
      return '已交付';
    case 'succeeded':
      return '成功';
    case 'failed':
      return '失败';
    case 'running':
      return '运行中';
    case 'ready':
      return '就绪';
    case 'interrupted':
      return '已中断';
    case 'stopped':
      return '已停止';
    case 'stopped-unknown':
      return '运行状态待确认';
    case 'aborted':
      return '已放弃';
    case 'cancelled':
      return '已取消';
    case 'orphan':
      return '未记录结果';
    default:
      return status;
  }
}

export function phaseClass(phase: string): string {
  if (phase === 'succeeded' || phase === 'delivered') return 'b-green';
  if (phase === 'failed') return 'b-red';
  if (phase === 'running') return 'b-amber';
  if (phase === 'ready') return 'b-blue';
  return '';
}

/** 会话行状态点（对齐 dsh web StateDot 词表映射本系统域）：run=进行 gate=门禁 ok=绿 fail=红 stopped/stopped-unknown=中性灰（无脉冲） */
export function dotClass(status: string, awaitingGate: boolean): string {
  if (awaitingGate) return 'dot-gate';
  if (status === 'delivered' || status === 'succeeded') return 'dot-ok';
  if (status === 'failed' || status === 'aborted') return 'dot-fail';
  if (status === 'stopped' || status === 'stopped-unknown') return '';
  if (status === 'running' || status === 'interrupted') return 'dot-run';
  return '';
}

/**
 * 相对时间分桶（移植自 deepseek-harness ui-workspace/tree.ts，MIT）：now/minutes/hours/days/months/years。
 */
export type RelativeTimeUnit = 'now' | 'minutes' | 'hours' | 'days' | 'months' | 'years';

export function relativeTime(updatedAt: number, now: number): { unit: RelativeTimeUnit; n: number } {
  const MIN = 60_000;
  const HOUR = 3_600_000;
  const DAY = 86_400_000;
  const diff = Math.max(0, now - updatedAt);
  if (diff < MIN) return { unit: 'now', n: 0 };
  if (diff < HOUR) return { unit: 'minutes', n: Math.floor(diff / MIN) };
  if (diff < DAY) return { unit: 'hours', n: Math.floor(diff / HOUR) };
  if (diff < 30 * DAY) return { unit: 'days', n: Math.floor(diff / DAY) };
  if (diff < 365 * DAY) return { unit: 'months', n: Math.floor(diff / (30 * DAY)) };
  return { unit: 'years', n: Math.floor(diff / (365 * DAY)) };
}

export function relativeTimeLabel(updatedAt: number, now = Date.now()): string {
  const { unit, n } = relativeTime(updatedAt, now);
  if (unit === 'now') return '刚刚';
  if (unit === 'minutes') return `${n}分钟`;
  if (unit === 'hours') return `${n}小时`;
  if (unit === 'days') return `${n}天`;
  if (unit === 'months') return `${n}个月`;
  return `${n}年`;
}

export function errorBar(msg: string): HTMLElement {
  return el('div', { class: 'error' }, [msg]);
}

/**
 * 构图任务文本 → 人类可读摘要：取末行「用户消息：…」（buildTaskText 机械组装的用户话术），
 * 无标记则退回首行。server 列表与前端会话标题共用（同一函数避免双侧语义漂移）。
 */
export function taskExcerpt(text: string, max = 40): string {
  const lines = text.split('\n').map((l) => l.trim());
  const marked = lines.filter((l) => l.startsWith('用户消息：')).at(-1);
  const line = marked !== undefined ? marked.slice('用户消息：'.length) : lines.find((l) => l.length > 0) ?? '';
  return truncate(line, max);
}

/**
 * fmtTokens 产物（如 `3225.5k tok（in 89.8k / out 131.4k / cacheR 3004.3k / cacheW 0）`
 * 或大额升档后 `3.2M tok（in 89.8k / out 131.4k / cacheR 3.0M / cacheW 0）`）
 * → 拆回总量 + 非零分项。格式化函数是共享契约（scheduler/nodeevents），此处只做呈现层反解，
 * 总量后缀 k/M 皆可（随数量级升档），零值分项不呈现（全零 → parts 空）。
 */
export function splitUsage(s: string): { total: string; parts: { label: string; value: string }[] } {
  const m = /^([\d.]+[kM]?) tok（in (.+?) \/ out (.+?) \/ cacheR (.+?) \/ cacheW (.+?)）$/.exec(s.trim());
  if (m === null) return { total: s, parts: [] };
  const raw: [string, string][] = [
    ['输入', m[2]!],
    ['输出', m[3]!],
    ['缓存读', m[4]!],
    ['缓存写', m[5]!],
  ];
  return { total: m[1]!, parts: raw.filter(([, v]) => v !== '0').map(([label, value]) => ({ label, value })) };
}

/** 秒 → 人读时长（45s / 15m11s / 1h5m）；零值段不呈现 */
export function fmtDuration(s: number): string {
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rm = s % 60;
  if (s < 3600) return rm === 0 ? `${m}m` : `${m}m${rm}s`;
  const h = Math.floor(s / 3600);
  const hm = Math.floor((s % 3600) / 60);
  return hm === 0 ? `${h}h` : `${h}h${hm}m`;
}

/** run 级实例统计文案：含并行轨时按「实例」计（轨数单列），否则即「次尝试」 */
export function instsStatLabel(insts: readonly { slot?: number }[]): string {
  const tracks = insts.filter((i) => i.slot !== undefined).length;
  return tracks > 0 ? `${insts.length} 个实例（${tracks} 轨并行）` : `${insts.length} 次尝试`;
}

/** git 引用的人读短形：去 refs/heads/ 前缀；`ref@sha` 的 sha 截 8 位（全文留在 title） */
export function shortRef(ref: string): string {
  const at = ref.lastIndexOf('@');
  const base = at > 0 ? ref.slice(0, at) : ref;
  const sha = at > 0 ? ref.slice(at + 1) : '';
  const short = base.replace(/^refs\/heads\//, '').replace(/^refs\//, '');
  return sha.length > 8 ? `${short} @${sha.slice(0, 8)}` : sha.length > 0 ? `${short} @${sha}` : short;
}

export function failureKindLabel(kind: string, compact = false): string {
  const map: Record<string, string> = {
    'budget-exhausted': '节点用量达到上限',
    crash: '执行中断',
    timeout: '超过时限',
    contract: '产出不符合要求',
  };
  const label = Object.hasOwn(map, kind) ? map[kind] : undefined;
  if (compact) return label ?? '执行失败';
  return label !== undefined ? `${label}（${kind}）` : kind;
}
