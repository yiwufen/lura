/**
 * 亮/暗主题切换（纯前端呈现层）：<html data-theme> 驱动 style.ts 别名层。
 * 缺省暗色；用户选择持久于 localStorage（键与 index.html 首帧预置脚本一致）。
 */

export type Theme = 'dark' | 'light';

export const THEME_KEY = 'dsh-theme';

/** 持久偏好（无存储或异常一律回落缺省暗色） */
export function readTheme(): Theme {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    // 隐私模式等存储不可用 → 缺省
  }
  return stored === 'light' ? 'light' : 'dark';
}

/** 当前生效主题（读 DOM 属性，首帧预置/运行时切换后均一致） */
export function currentTheme(): Theme {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export function applyTheme(t: Theme): void {
  document.documentElement.setAttribute('data-theme', t);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    // 存储不可用不影响本次会话
  }
}

export function toggleTheme(): Theme {
  const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}
