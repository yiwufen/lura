/** 前端工具：纯函数（escapeHtml/truncate/debounce 可 node:test 直测）+ 薄 DOM helper（调用时才触 DOM） */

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

export type Child = Node | string | null | undefined;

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
export function phaseClass(phase: string): string {
  if (phase === 'succeeded' || phase === 'delivered') return 'b-green';
  if (phase === 'failed') return 'b-red';
  if (phase === 'running') return 'b-amber';
  if (phase === 'ready') return 'b-blue';
  return '';
}

export function errorBar(msg: string): HTMLElement {
  return el('div', { class: 'error' }, [msg]);
}
