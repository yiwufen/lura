/**
 * 制品固定小节的读侧约定（design §13.1 / ADR-027）：思路制品与规格制品的正文各固定几节、
 * 标题原样使用——报告按标题上浮。纯函数：零事件零状态。
 */

/** 思路制品（approach.md）固定两节：裁决者据此判断「是否建对了东西」 */
export const APPROACH_SECTIONS = ['歧义解读', '已知限制'] as const;

/** 规格制品（spec.md）固定两节：判据是否忠于任务原文——发车方在实现开始前读它，收车人也读它 */
export const SPEC_SECTIONS = ['任务原文对账表', '歧义与假设'] as const;

/**
 * 按固定标题截取一节正文（到下一个同级或更高级标题为止）。
 * 标题缺席返回 null（旧制品 / 角色不写该节的诚实缺席）；在场但正文为空返回空串。
 * 标题层级宽容（模型偶用 ###）：以「#… 标题」行为准，逐字匹配小节名；标题后允许带一段
 * 括号说明（实测模型会写成「## 歧义与假设（ADR-027）」），其余变形不算命中。
 */
export function fixedSection(text: string, name: string): string | null {
  const lines = text.split('\n');
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isTitle = (l: string): boolean => new RegExp(`^#{1,6}\\s*${escaped}\\s*(?:[（(][^（）()]*[）)])?\\s*$`).test(l);
  const start = lines.findIndex(isTitle);
  if (start < 0) return null;
  const level = lines[start]!.match(/^#+/)![0].length;
  const end = lines.findIndex(
    (l, i) => i > start && new RegExp(`^#{1,${level}}\\s+\\S`).test(l),
  );
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}
