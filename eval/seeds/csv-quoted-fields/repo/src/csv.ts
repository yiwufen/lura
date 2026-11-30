/** 极简 CSV：只认单字符分隔符，不处理引号。 */
export function parseCsvLine(line: string, delimiter = ','): string[] {
  if (line.length === 0) return [];
  return line.split(delimiter);
}

/** 解析整段 CSV 文本，首行为表头；空行跳过。 */
export function parseCsv(text: string, delimiter = ','): Record<string, string>[] {
  const lines = text.split(/\r?\n/).filter((line) => line.length > 0);
  if (lines.length === 0) return [];
  const header = parseCsvLine(lines[0]!, delimiter);
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line, delimiter);
    const row: Record<string, string> = {};
    header.forEach((key, i) => {
      row[key] = cells[i] ?? '';
    });
    return row;
  });
}
