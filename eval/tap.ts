/**
 * node:test 的 TAP 输出解析。只认 `ok N - 名` / `not ok N - 名` 行（含缩进的子用例）；
 * 诊断块（YAML）不匹配该形态，自然被忽略。
 */
export interface TapCase {
  ok: boolean;
  name: string;
  /** 缩进层级：0 = 文件级或顶层用例 */
  depth: number;
}

const CASE_LINE = /^(\s*)(not )?ok \d+ - (.*)$/;

export function parseTap(text: string): TapCase[] {
  const out: TapCase[] = [];
  for (const line of text.split('\n')) {
    const m = CASE_LINE.exec(line);
    if (!m) continue;
    out.push({ ok: !m[2], name: m[3]!.trim(), depth: Math.floor(m[1]!.length / 2) });
  }
  return out;
}

/** 用例名是否是「测试文件本身」——文件级失败意味着用例根本没执行到 */
export function isFileLevel(name: string): boolean {
  return /\.(test|spec)\.[cm]?[jt]sx?$/.test(name);
}
