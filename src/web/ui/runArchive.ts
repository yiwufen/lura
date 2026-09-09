/**
 * 任务（run）归档偏好（web 呈现层视图偏好）：归档 = 该 run 从侧栏任务列表（项目组 +
 * 跨项目「进行中」组）与工作台各分组一致隐藏，事件日志与 run 详情深链原样保留，
 * 可在侧栏对应项目行下的「已归档任务」视图恢复。与项目归档同构（projectArchive.ts）：
 * localStorage 持久化 + window 事件广播（各消费面即时重绘），不触碰 run 数据与 CLI 语义。
 * 纯函数（parseArchivedRunKeys/filterArchivedRuns/pageSlice/paginateRuns）供 node:test 直测，
 * DOM/storage 只在函数体内触碰。
 */
export const RUN_ARCHIVE_STORAGE_KEY = 'dsh-orchestra:archivedRuns';
export const RUN_ARCHIVE_CHANGED_EVENT = 'dsh-orchestra:archivedRuns-changed';

/** 任务列表每批条数：首屏 8 条，点一次「显示更多」再放 8 条（过长任务列表的渐进披露） */
export const RUN_PAGE_SIZE = 8;

/** run 归档键：run id 只在项目内唯一，故带 slug 前缀（`|` 分隔，与 slug/run 字符集不冲突） */
export function runArchiveKey(slug: string, run: string): string {
  return `${slug}|${run}`;
}

/** localStorage 原文 → run 归档键清单（容错：坏 JSON/非数组/非字符串成员一律丢弃） */
export function parseArchivedRunKeys(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** 过滤出未归档 run（纯函数；archived 为空集时原样返回；他项目的归档键不影响本项目） */
export function filterArchivedRuns<T extends { run: string }>(
  slug: string,
  runs: T[],
  archived: ReadonlySet<string>,
): T[] {
  return runs.filter((r) => !archived.has(runArchiveKey(slug, r.run)));
}

/**
 * 渐进披露切片（纯函数）：limit = pageSize ×（已点「显示更多」次数 + 1）。
 * revealed 为负/小数一律按 0 批算；返回本批展示项与剩余（未展示）条数。
 */
export function pageSlice<T>(items: T[], pageSize: number, revealed: number): { shown: T[]; hidden: number } {
  const batches = Math.max(0, Math.floor(revealed)) + 1;
  const limit = pageSize * batches;
  return { shown: items.slice(0, limit), hidden: Math.max(0, items.length - limit) };
}

/** 任务列表切片（pageSize = RUN_PAGE_SIZE 的便捷封装） */
export function paginateRuns<T>(runs: T[], revealed: number): { shown: T[]; hidden: number } {
  return pageSlice(runs, RUN_PAGE_SIZE, revealed);
}

/** 读当前 run 归档键集合（非浏览器环境/存储不可用 = 空集） */
export function readArchivedRunKeys(): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    return new Set(parseArchivedRunKeys(localStorage.getItem(RUN_ARCHIVE_STORAGE_KEY)));
  } catch {
    return new Set();
  }
}

function persist(keys: ReadonlySet<string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(RUN_ARCHIVE_STORAGE_KEY, JSON.stringify([...keys]));
  } catch {
    // 存储不可写（隐私模式等）：本会话内存集合仍生效，跨页刷新即失——不影响交互
  }
}

function notifyChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(RUN_ARCHIVE_CHANGED_EVENT));
}

/** 归档/恢复一个 run 并广播变化（各消费面据此即时重绘） */
export function setRunArchived(slug: string, run: string, archived: boolean): void {
  const next = readArchivedRunKeys();
  const key = runArchiveKey(slug, run);
  if (archived) next.add(key);
  else next.delete(key);
  persist(next);
  notifyChanged();
}

/** 订阅 run 归档变化（返回退订函数；侧栏/工作台各自在销毁时退订） */
export function onRunArchivedChanged(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(RUN_ARCHIVE_CHANGED_EVENT, fn);
  return () => window.removeEventListener(RUN_ARCHIVE_CHANGED_EVENT, fn);
}
