/**
 * 图库归档偏好（web 呈现层视图偏好，同 projectArchive 先例）：归档 = 该自制图从图库列表与
 * 发起表单图下拉等入口面隐藏，数据原样保留（<home>/graphs/ 文件不动、run 深链不受影响），
 * 可在图库「已归档」视图恢复。仅注册图（自制图）可归档——内置图是产品自带，不提供归档
 * （入口面只对 source==='registered' 出归档动作）。持久化落 localStorage（同项目归档/theme
 * 先例），变化经 window 事件广播（各消费面即时重绘）。纯函数供 node:test 直测。
 */
import { parseArchivedList } from './projectArchive.ts';

export const GRAPH_ARCHIVE_STORAGE_KEY = 'dsh-orchestra:archivedGraphs';
export const GRAPH_ARCHIVE_CHANGED_EVENT = 'dsh-orchestra:archived-graphs-changed';

/** 过滤出未归档图（纯函数；archived 为空集时原样返回） */
export function filterVisibleGraphs<T extends { id: string }>(items: T[], archived: ReadonlySet<string>): T[] {
  return items.filter((g) => !archived.has(g.id));
}

/** 读当前归档图 id 集合（非浏览器环境/存储不可用 = 空集；容错同 parseArchivedList） */
export function readArchivedGraphIds(): Set<string> {
  if (typeof localStorage === 'undefined') return new Set();
  try {
    return new Set(parseArchivedList(localStorage.getItem(GRAPH_ARCHIVE_STORAGE_KEY)));
  } catch {
    return new Set();
  }
}

function persist(ids: ReadonlySet<string>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(GRAPH_ARCHIVE_STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // 存储不可写（隐私模式等）：本会话内存集合仍生效，跨页刷新即失——不影响交互
  }
}

function notifyChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(GRAPH_ARCHIVE_CHANGED_EVENT));
}

export function isGraphArchived(id: string): boolean {
  return readArchivedGraphIds().has(id);
}

/** 归档/恢复一张图并广播变化（各消费面据此即时重绘） */
export function setGraphArchived(id: string, archived: boolean): void {
  const next = readArchivedGraphIds();
  if (archived) next.add(id);
  else next.delete(id);
  persist(next);
  notifyChanged();
}

/** 订阅归档变化（返回退订函数；发起表单等消费面在销毁时退订） */
export function onGraphArchiveChanged(fn: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(GRAPH_ARCHIVE_CHANGED_EVENT, fn);
  return () => window.removeEventListener(GRAPH_ARCHIVE_CHANGED_EVENT, fn);
}
