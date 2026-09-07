/**
 * 项目归档偏好（web 呈现层视图偏好）：归档 = 该项目从各项目列表/入口面隐藏，数据原样保留，
 * 可在侧栏「项目 · 已归档」视图恢复。web 是本机单用户只读呈现面（server.ts 顶部注释），
 * 隐藏不触碰项目数据与 CLI 语义——持久化落 localStorage（同 sb-collapsed/theme 先例），
 * 变化经 window 事件广播（侧栏/工作台/发起表单各消费面即时重绘）。
 * 纯函数（parseArchivedList/filterVisible）供 node:test 直测，DOM/storage 只在函数体内触碰。
 */
export const ARCHIVE_STORAGE_KEY = 'dsh-orchestra:archivedProjects';
export const ARCHIVE_CHANGED_EVENT = 'dsh-orchestra:archived-changed';

/** localStorage 原文 → slug 清单（容错：坏 JSON/非数组/非字符串成员一律丢弃） */
export function parseArchivedList(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** 过滤出未归档项（纯函数；archived 为空集时原样返回） */
export function filterVisible<T extends { slug: string }>(items: T[], archived: ReadonlySet<string>): T[] {
  return items.filter((p) => !archived.has(p.slug));
}

/** 读当前归档集合（非浏览器环境/存储不可用 = 空集） */
export function readArchivedSlugs(): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    return new Set(parseArchivedList(localStorage.getItem(ARCHIVE_STORAGE_KEY)));
  } catch {
    return new Set();
  }
}

function persist(slugs: ReadonlySet<string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(ARCHIVE_STORAGE_KEY, JSON.stringify([...slugs]));
  } catch {
    // 存储不可写（隐私模式等）：本会话内存集合仍生效，跨页刷新即失——不影响交互
  }
}

function notifyChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ARCHIVE_CHANGED_EVENT));
}

export function isArchived(slug: string): boolean {
  return readArchivedSlugs().has(slug);
}

/** 归档/恢复一个项目并广播变化（各消费面据此即时重绘） */
export function setProjectArchived(slug: string, archived: boolean): void {
  const next = readArchivedSlugs();
  if (archived) next.add(slug);
  else next.delete(slug);
  persist(next);
  notifyChanged();
}

/** 订阅归档变化（返回退订函数；侧栏/工作台/发起表单各自在销毁时退订） */
export function onArchivedChanged(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(ARCHIVE_CHANGED_EVENT, fn);
  return () => window.removeEventListener(ARCHIVE_CHANGED_EVENT, fn);
}
