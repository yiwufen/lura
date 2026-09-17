/**
 * 图工坊输入草稿（浏览器缓存）：新建会话首条消息与会话内下一轮消息随填随存 localStorage，
 * 切视图/刷新/重开都回填上次输入；消息确认发出（会话已创建/轮已入队）后清空该键——
 * 消息已成事实，留底会诱发重复发送。storage 经 globalThis 结构化探测，不可用时静默降级
 * （语义同 launchDraft.ts）。
 */
export const STUDIO_DRAFT_KEY = 'dsh-orchestra:studioDraft';

/** 会话内输入的草稿键：每会话一份，互不串稿 */
export function studioDraftKey(id: string): string {
  return `${STUDIO_DRAFT_KEY}:${id}`;
}

/** 最小 storage 形状（浏览器 localStorage 及实现 alike；缺失或异常 = null，读写函数静默降级） */
interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function storage(): DraftStorage | null {
  try {
    const s: unknown = (globalThis as { localStorage?: unknown }).localStorage;
    return s !== null && typeof s === 'object' ? (s as DraftStorage) : null;
  } catch {
    return null;
  }
}

/** 读草稿原文（无草稿/非字符串/存储不可用 = 空串，即真空白） */
export function readStudioDraft(key: string): string {
  const s = storage();
  if (s === null) return '';
  try {
    const v = s.getItem(key);
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}

/** 保存草稿（随填随存；存储不可写（隐私模式等）时静默降级——本会话输入值仍在，跨页刷新即失） */
export function saveStudioDraft(key: string, text: string): void {
  const s = storage();
  if (s === null) return;
  try {
    s.setItem(key, text);
  } catch {
    // 存储不可写：不影响交互
  }
}

/** 清空草稿（消息确认发出后调用；存储不可用时无缓存可清，静默返回） */
export function clearStudioDraft(key: string): void {
  const s = storage();
  if (s === null) return;
  try {
    s.removeItem(key);
  } catch {
    // 存储不可写：不影响交互
  }
}
