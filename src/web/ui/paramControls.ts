/**
 * 节点参数的两个「人话单位」控件（发起面板节点配置卡与 run 页参数卡共用）：用户不必先懂 token 计量口径
 * （四桶累计、触顶即取消实例）——token 上限 = 档位下拉（默认 / 低中高 / 自定义，自定义按 tokens 填、下拉文案即时显示缩写）；
 * 时限 = 数字 + 单位（小时 / 分钟 / 秒）。控件只产出 tokens / 秒的正整数：校验、提交、事件形态都不变，档位只是输入预设。
 */
import { SAFETY_MAX_TOKENS, SAFETY_WALL_CLOCK_S } from '../../budget-policy.ts';
import { fmtTokenCap } from './nodeinfo.ts';
import { el, fmtDuration } from './util.ts';

/** token 档位：读面预设，量级依据 ADR-035 修订一（116 实例峰值 1,530 万——「高」留三成余量） */
export const TOKEN_BUDGET_TIERS: ReadonlyArray<{ tokens: number; label: string }> = [
  { tokens: 1_000_000, label: '低' },
  { tokens: 5_000_000, label: '中' },
  { tokens: 20_000_000, label: '高' },
];
const TIME_UNITS: ReadonlyArray<{ seconds: number; label: string }> = [
  { seconds: 3600, label: '小时' },
  { seconds: 60, label: '分钟' },
  { seconds: 1, label: '秒' },
];
const CUSTOM = 'custom';

export interface ParamField {
  /** 控件容器（input / change 冒泡，调用方在容器上监听） */
  root: HTMLElement;
  /** 当前值（tokens / 秒）；undefined = 默认（清除覆盖）或非法 */
  value(): number | undefined;
  /** 非默认态（有值，或自定义档已选但还没填完）——读面据此转信息色 */
  active(): boolean;
  /** 非法输入的人话；null = 合法（含「默认」） */
  error(): string | null;
  set(v: number | undefined): void;
}

/** 正数读取：空 = null（默认）；非正数 / 非数 = 'bad' */
function readPositive(input: HTMLInputElement): number | null | 'bad' {
  if (input.value.trim().length === 0) return null;
  const n = Number(input.value);
  return Number.isFinite(n) && n > 0 ? n : 'bad';
}

/** token 上限：档位下拉 + 自定义（tokens）。当前值不在档位内 → 落到「自定义 · N」；自定义态下拉文案随输入即时刷新缩写 */
export function tokenBudgetField(ariaLabel: string, initial?: number): ParamField {
  const sel = el('select', { 'aria-label': ariaLabel }) as HTMLSelectElement;
  const follow = el('option', {}, [`默认（兜底 ${fmtTokenCap(SAFETY_MAX_TOKENS)}）`]);
  follow.value = '';
  const custom = el('option', {}, ['自定义…']);
  custom.value = CUSTOM;
  sel.append(follow);
  for (const t of TOKEN_BUDGET_TIERS) {
    const o = el('option', {}, [`${t.label} · ${fmtTokenCap(t.tokens)}`]);
    o.value = String(t.tokens);
    sel.append(o);
  }
  sel.append(custom);
  const input = el('input', { type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': `${ariaLabel}（tokens）` }) as HTMLInputElement;
  const root = el('span', { class: 'pField pToken' }, [sel, input]);
  let lastTier = 0; // 上次选中的档位：进自定义时作起点，不从零猜

  const value = (): number | undefined => {
    if (sel.value === '') return undefined;
    if (sel.value !== CUSTOM) return Number(sel.value);
    const n = readPositive(input);
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : undefined;
  };
  const active = (): boolean => sel.value !== '';
  const sync = (): void => {
    const on = sel.value === CUSTOM;
    input.hidden = !on;
    root.classList.toggle('pDefault', !active());
    const v = value();
    custom.textContent = on && v !== undefined ? `自定义 · ${fmtTokenCap(v)}` : '自定义…';
  };
  sel.addEventListener('change', () => {
    if (sel.value === CUSTOM) {
      if (input.value.length === 0 && lastTier > 0) input.value = String(lastTier);
    } else {
      if (sel.value !== '') lastTier = Number(sel.value);
      input.value = ''; // 档位 / 默认态下清掉自定义框：再进自定义从上次档位起步，不翻出旧输入
    }
    sync();
  });
  input.addEventListener('input', sync);

  const error = (): string | null => {
    if (sel.value !== CUSTOM) return null;
    const n = readPositive(input);
    if (n === null) return '自定义 token 上限须填数';
    if (n === 'bad' || !Number.isInteger(n) || n < 1) return 'token 上限须为正整数';
    return null;
  };
  const set = (v: number | undefined): void => {
    const tier = v === undefined ? undefined : TOKEN_BUDGET_TIERS.find((t) => t.tokens === v);
    if (v === undefined) {
      sel.value = '';
      input.value = '';
    } else if (tier !== undefined) {
      sel.value = String(v);
      input.value = '';
    } else {
      sel.value = CUSTOM;
      input.value = String(v);
    }
    lastTier = tier?.tokens ?? 0;
    sync();
  };
  set(initial);
  return { root, value, active, error, set };
}

/** 时限：数字 + 单位（小时 / 分钟 / 秒）；给定秒数按能整除的最大单位回显 */
export function timeLimitField(ariaLabel: string, initial?: number): ParamField {
  const num = el('input', { type: 'number', min: '0', step: 'any', inputmode: 'decimal', 'aria-label': ariaLabel }) as HTMLInputElement;
  num.placeholder = `默认（兜底 ${fmtDuration(SAFETY_WALL_CLOCK_S)}）`;
  const unit = el('select', { 'aria-label': `${ariaLabel}单位` }) as HTMLSelectElement;
  for (const u of TIME_UNITS) {
    const o = el('option', {}, [u.label]);
    o.value = String(u.seconds);
    unit.append(o);
  }
  const root = el('span', { class: 'pField pTime' }, [num, unit]);
  let unitS = 3600;
  const value = (): number | undefined => {
    const n = readPositive(num);
    return typeof n === 'number' ? Math.round(n * unitS) : undefined;
  };
  const active = (): boolean => value() !== undefined;
  const sync = (): void => {
    root.classList.toggle('pDefault', !active());
  };
  unit.addEventListener('change', () => {
    const n = readPositive(num);
    const next = Number(unit.value);
    if (typeof n === 'number') num.value = String(Number(((n * unitS) / next).toFixed(3)));
    unitS = next;
    sync();
  });
  num.addEventListener('input', sync);
  const error = (): string | null => {
    const n = readPositive(num);
    if (n === null) return null;
    return n === 'bad' || Math.round(n * unitS) < 1 ? '时限须为正数' : null;
  };
  const set = (v: number | undefined): void => {
    if (v === undefined) {
      num.value = '';
      unitS = 3600;
    } else {
      unitS = TIME_UNITS.find((u) => v % u.seconds === 0)?.seconds ?? 1;
      num.value = String(Number((v / unitS).toFixed(3)));
    }
    unit.value = String(unitS);
    sync();
  };
  set(initial);
  return { root, value, active, error, set };
}