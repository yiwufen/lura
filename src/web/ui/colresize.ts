/**
 * 侧栏列宽拖拽（ui 交互件）：给固定宽的侧栏列挂一条拖拽把手，
 * 拖动改列宽并持久化到 localStorage；键盘 ←/→ 亦步亦趋（±16px）。
 * 左侧列把手贴右缘（右拉变宽），右侧列把手贴左缘（左拉变宽）。
 */
import { el } from './util.ts';

export interface ColResizeOptions {
  /** 被调宽的列元素（宽度真相来源：getBoundingClientRect） */
  target: HTMLElement;
  /** 把宽度落到布局（如 grid-template-columns / width） */
  apply: (width: number) => void;
  /** 把手贴在哪条边：'right' = 页面左侧列，'left' = 页面右侧列（反向拖拽） */
  edge: 'left' | 'right';
  storageKey: string;
  min: number;
  max: number;
  /** 拖拽是否可用（如侧栏收起成 rail 时禁用） */
  enabled?: () => boolean;
  /** 键盘步进时步长方向：'right' = → 变宽；'left' = ← 变宽 */
  label: string;
}

const STEP = 16;

function clamp(w: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, w));
}

/** 读持久化列宽；无存储/越界回落缺省值 */
export function readPaneWidth(key: string, fallback: number, min: number, max: number): number {
  const raw = Number(localStorage.getItem(key));
  return Number.isFinite(raw) && raw >= min && raw <= max ? raw : fallback;
}

export function attachColResize(opts: ColResizeOptions): HTMLElement {
  const handle = el('div', {
    class: `colResizer ${opts.edge}`,
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': opts.label,
    title: opts.label,
    tabindex: '0',
  });
  const enabled = (): boolean => (opts.enabled ? opts.enabled() : true);
  const commit = (w: number): void => {
    opts.apply(w);
    localStorage.setItem(opts.storageKey, String(Math.round(w)));
  };

  let startX = 0;
  let startW = 0;
  handle.addEventListener('pointerdown', (e: PointerEvent) => {
    if (!enabled()) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    startX = e.clientX;
    startW = opts.target.getBoundingClientRect().width || startW;
    handle.classList.add('active');
    document.body.classList.add('colResizing');
  });
  handle.addEventListener('pointermove', (e: PointerEvent) => {
    if (!handle.classList.contains('active')) return;
    const delta = e.clientX - startX;
    const w = clamp(opts.edge === 'right' ? startW + delta : startW - delta, opts.min, opts.max);
    opts.apply(w);
  });
  const endDrag = (e: PointerEvent): void => {
    if (!handle.classList.contains('active')) return;
    handle.releasePointerCapture(e.pointerId);
    handle.classList.remove('active');
    document.body.classList.remove('colResizing');
    localStorage.setItem(opts.storageKey, String(Math.round(opts.target.getBoundingClientRect().width)));
  };
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);

  handle.addEventListener('keydown', (e: KeyboardEvent) => {
    if (!enabled()) return;
    const cur = opts.target.getBoundingClientRect().width;
    // 键盘方向按视觉直觉：'→' 把页面左侧列拖宽、'←' 把页面右侧列拖宽
    const growKey = opts.edge === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const shrinkKey = opts.edge === 'right' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key === growKey) { e.preventDefault(); commit(clamp(cur + STEP, opts.min, opts.max)); }
    else if (e.key === shrinkKey) { e.preventDefault(); commit(clamp(cur - STEP, opts.min, opts.max)); }
  });
  return handle;
}
