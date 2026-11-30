/**
 * 把任意文本转成 URL 片段：小写、空白转连字符。
 * 标签页 URL（tagUrl）依赖这个行为，且已被外部收录——任何改动都会让已收录的标签链接失效。
 */
export function slugify(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, '-');
}
