/**
 * 项目 slug 词汇（纯字符串模块：repo 侧与 web UI 共用，禁止 node:* 导入——UI 走浏览器 bundle）。
 * 尾段提取兼容 '/' 与 '\'；Windows 文件名非法字符清洗（POSIX 合法但罕见的形态一并折中）。
 */

/** 路径尾段（'/' 与 '\' 均按分隔符；无尾段 = ''） */
export function pathTail(path: string): string {
  return path.split(/[\/\\]/).filter(Boolean).pop() ?? '';
}

/** Windows 文件名非法字符 → '-'，剥结尾点/空格（结尾点/空格在 Windows 上非法） */
export function sanitizeSlug(name: string): string {
  return name.replace(/[<>:"|?*\u0000-\u001f]/g, '-').replace(/[. ]+$/, '');
}

/** 本地目录路径 → slug（无尾段 = ''，调用方按需兜底） */
export function slugOfPath(path: string): string {
  return sanitizeSlug(pathTail(path));
}

/** URL → slug（尾段剥 .git 后缀） */
export function slugOfUrl(url: string): string {
  return sanitizeSlug(pathTail(url).replace(/\.git$/, ''));
}
