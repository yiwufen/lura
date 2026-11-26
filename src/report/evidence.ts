/**
 * 验证证据（ADR-027 报而不红）：test-report 里 checks / reservations / unverified 三项的读侧纯函数。
 * 零依赖叶模块（浏览器 bundle 可引，同 vocabulary.ts）。它们是制品内容——契约仍只读 verdict
 * 一个字段，运行时不解析；这里只做「事实已在登记树里、只是没呈现」的上浮。
 */

export interface CheckRow {
  item: string;
  pass: boolean;
  detail: string;
}

export interface VerdictEvidence {
  /** 逐条验收明细；制品没有 checks = 缺席（旧制品诚实缺席） */
  checks?: CheckRow[];
  /** 保留项（报而不红）：字面不符但实质成立的裁定、疑似任务书有误、验收条目自身写错、对账发现的歧义 */
  reservations?: string[];
  /** 未验证项：被跳过的条目、环境或沙箱不允许的检查 */
  unverified?: string[];
}

/** 宽容解析：形态不对的字段整体忽略（缺席而非抛错——读侧不因制品坏形崩） */
export function parseVerdictEvidence(raw: unknown): VerdictEvidence {
  if (typeof raw !== 'object' || raw === null) return {};
  const rec = raw as Record<string, unknown>;
  const out: VerdictEvidence = {};
  if (Array.isArray(rec.checks)) {
    const rows: CheckRow[] = [];
    for (const c of rec.checks) {
      if (typeof c !== 'object' || c === null) continue;
      const { item, pass, detail } = c as Record<string, unknown>;
      if (typeof item !== 'string' || typeof pass !== 'boolean') continue;
      rows.push({ item, pass, detail: typeof detail === 'string' ? detail : '' });
    }
    if (rows.length > 0) out.checks = rows;
  }
  for (const key of ['reservations', 'unverified'] as const) {
    const list = rec[key];
    if (!Array.isArray(list)) continue;
    const lines = list.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    if (lines.length > 0) out[key] = lines;
  }
  return out;
}

export type EvidenceKind = 'count' | 'fail' | 'reservation' | 'unverified';

export interface EvidenceRow {
  kind: EvidenceKind;
  text: string;
}

/** 呈现行（CLI 报告与 web 节点卡同一份判定）：计数 → 失败明细 → 保留项 → 未验证项；没有证据 = 空数组 */
export function evidenceRows(v: VerdictEvidence): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  const checks = v.checks ?? [];
  if (checks.length > 0) {
    const failed = checks.filter((c) => !c.pass).length;
    rows.push({ kind: 'count', text: `验收明细：${checks.length} 条，${checks.length - failed} 过 ${failed} 败` });
    for (const c of checks) {
      if (!c.pass) rows.push({ kind: 'fail', text: `${c.item}：${c.detail}`.replace(/：$/, '') });
    }
  }
  for (const r of v.reservations ?? []) rows.push({ kind: 'reservation', text: r });
  for (const u of v.unverified ?? []) rows.push({ kind: 'unverified', text: u });
  return rows;
}
