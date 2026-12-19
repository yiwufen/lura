/**
 * 发起 run 表单草稿（浏览器缓存）：表单输入随填随存 localStorage（键 dsh-orchestra:launchDraft），
 * 弹层与工作台内嵌两形态共用一份——关闭、刷新、重开都回填上次输入；run 确认创建后清空
 * （任务已成 run，留底会诱发重复发起）。节点级覆盖不进草稿（图配置面板的会话内状态，换图即清）。
 * 纯函数 parse 供 node:test 直测；storage 经 globalThis 结构化探测（不写裸 localStorage 标识符，
 * 非 DOM lib 的类型环境与 node:test 环境都零成本降级，容错语义同 projectArchive.ts）。
 */
import type { RuntimeId } from '../../nodespec/runtime.ts';

export const LAUNCH_DRAFT_KEY = 'dsh-orchestra:launchDraft';

/** 发起表单草稿快照：字段值 = 表单控件原文（空串 = 该项未填/被清空，原样回填） */
export interface LaunchDraft {
  task: string;
  slug: string;
  graph: string;
  base: string;
  budget: string;
  /** 节点运行时（ADR-032）；旧草稿无此字段 = dsh */
  runtime: RuntimeId;
}

const FIELDS: readonly (keyof LaunchDraft)[] = ['task', 'slug', 'graph', 'base', 'budget'];

/** localStorage 原文 → 草稿（容错：坏 JSON/非对象/任一字段非字符串一律整份弃用；未知字段丢弃） */
export function parseLaunchDraft(raw: string | null): LaunchDraft | null {
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (v === null || typeof v !== 'object') return null;
    const rec = v as Record<string, unknown>;
    const out = {} as LaunchDraft;
    for (const k of FIELDS) {
      if (typeof rec[k] !== 'string') return null;
      out[k] = rec[k] as string;
    }
    // 运行时：旧草稿缺席 = dsh；出现即须在闭集内（未知值整份弃用，不静默回落）
    if (rec.runtime === undefined) out.runtime = 'dsh';
    else if (rec.runtime === 'dsh' || rec.runtime === 'codex') out.runtime = rec.runtime;
    else return null;
    return out;
  } catch {
    return null;
  }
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

/** 读当前草稿（非浏览器环境/存储不可用 = 无草稿） */
export function readLaunchDraft(): LaunchDraft | null {
  const s = storage();
  if (s === null) return null;
  try {
    return parseLaunchDraft(s.getItem(LAUNCH_DRAFT_KEY));
  } catch {
    return null;
  }
}

/** 保存草稿（随填随存；存储不可写（隐私模式等）时静默降级——本会话表单值仍在，跨页刷新即失） */
export function saveLaunchDraft(draft: LaunchDraft): void {
  const s = storage();
  if (s === null) return;
  try {
    s.setItem(LAUNCH_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // 存储不可写：不影响交互
  }
}

/** 清空草稿（run 确认创建后调用；存储不可用时无缓存可清，静默返回） */
export function clearLaunchDraft(): void {
  const s = storage();
  if (s === null) return;
  try {
    s.removeItem(LAUNCH_DRAFT_KEY);
  } catch {
    // 存储不可写：不影响交互
  }
}
