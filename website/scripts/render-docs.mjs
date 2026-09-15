// docs → website/docs 渲染器：把仓库 docs/*.md 生成为官网静态文档页。
// 零依赖；只覆盖本项目文档实际使用的 markdown 子集（标题/表格/围栏代码/列表/粗体/行内代码/链接/引用/分割线）。
// 文档新增语法时扩展本渲染器。用法：node website/scripts/render-docs.mjs [usage]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '..', '..');
const OUT_DIR = join(scriptDir, '..', 'docs');

const PAGES = [
  { source: 'usage.md', title: '使用手册 — dsh-orchestra' },
];

// ---------- 行内 ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// GitHub 风格 slug：保留字母/数字（含 CJK）/连字符/下划线，空格转连字符
function slug(text) {
  return text
    .replace(/[*_`]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\-_ ]/gu, '')
    .replace(/ /g, '-');
}

function inline(s, anchorMap) {
  const escaped = escapeHtml(s);
  // 行内代码先抽出保护
  const codes = [];
  let out = escaped.replace(/`([^`]+)`/g, (_, c) => {
    codes.push(`<code>${c}</code>`);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, text, href) => {
    if (href.startsWith('#')) {
      const target = href.slice(1);
      // 手写 TOC 锚点与实际 slug 可能有连字符数差异（如 --fake vs -fake）：折叠连字符后匹配
      const resolved = anchorMap && anchorMap[collapse(target)] ? anchorMap[collapse(target)] : target;
      return `<a href="#${resolved}">${text}</a>`;
    }
    if (/^https?:/.test(href)) return `<a href="${href}" target="_blank" rel="noopener">${text}</a>`;
    return `<span class="md-nolink" title="闭源仓库内文档，不在官网发布">${text}</span>`;
  });
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[Number(i)]);
}

// ---------- 块级 ----------
const collapse = (s) => s.replace(/-+/g, '-');

function render(md) {
  const lines = md.split('\n');
  const out = [];
  let i = 0;

  // 预扫标题 slug，建「折叠连字符 → 实际 id」映射，供 TOC 锚点解析
  const anchorMap = {};
  for (const l of lines) {
    const h = l.match(/^#{1,4}\s+(.*)$/);
    if (h) { const id = slug(h[1].trim()); anchorMap[collapse(id)] = id; }
  }

  const isTableRow = (l) => /^\s*\|/.test(l);
  const isSep = (l) => /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l) && l.includes('-');
  const isListItem = (l) => /^\s*[-*] /.test(l) || /^\s*\d+\. /.test(l);

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith('```')) {
      const buf = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { buf.push(lines[i]); i++; }
      i++; // 收尾 ```
      out.push(`<pre class="md-pre"><code>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      const text = h[2].trim();
      out.push(`<h${level} id="${slug(text)}">${inline(text, anchorMap)}</h${level}>`);
      i++;
      continue;
    }

    if (/^\s*---+\s*$/.test(line)) { out.push('<hr>'); i++; continue; }

    if (line.startsWith('> ') || line === '>') {
      const buf = [];
      while (i < lines.length && (lines[i].startsWith('> ') || lines[i] === '>')) {
        buf.push(lines[i].replace(/^> ?/, '')); i++;
      }
      out.push(`<blockquote>${inline(buf.join(' '), anchorMap)}</blockquote>`);
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const splitRow = (l) => {
        const protectedd = l.trim().replace(/^\|/, '').replace(/\|$/, '').replace(/\\\|/g, '\u0000');
        return protectedd.split('|').map((c) => c.trim().replace(/\u0000/g, '|'));
      };
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && isTableRow(lines[i])) { rows.push(splitRow(lines[i])); i++; }
      out.push('<div class="table-wrap"><table>');
      out.push(`<thead><tr>${head.map((c) => `<th>${inline(c, anchorMap)}</th>`).join('')}</tr></thead>`);
      out.push(`<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c, anchorMap)}</td>`).join('')}</tr>`).join('')}</tbody>`);
      out.push('</table></div>');
      continue;
    }

    if (isListItem(line)) {
      const ordered = /^\s*\d+\. /.test(line);
      const buf = [];
      while (i < lines.length && isListItem(lines[i])) {
        buf.push(lines[i].replace(/^\s*(?:[-*]|\d+\.) /, '')); i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${buf.map((c) => `<li>${inline(c, anchorMap)}</li>`).join('')}</${tag}>`);
      continue;
    }

    if (line.trim() === '') { i++; continue; }

    const buf = [];
    while (i < lines.length && lines[i].trim() !== '' && !lines[i].startsWith('```') &&
           !lines[i].startsWith('#') && !isTableRow(lines[i]) && !isListItem(lines[i]) &&
           !lines[i].startsWith('> ') && !/^\s*---+\s*$/.test(lines[i])) {
      buf.push(lines[i]); i++;
    }
    out.push(`<p>${inline(buf.join('\n'), anchorMap).replace(/\n/g, '<br>')}</p>`);
  }
  return out.join('\n');
}

// ---------- 页面壳 ----------
function page(title, body, sourceName) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>${title}</title>
  <link rel="icon" href="../assets/img/mark-badge.svg" type="image/svg+xml">
  <link rel="stylesheet" href="../assets/style.css">
  <link rel="stylesheet" href="../assets/docs.css">
</head>
<body>
<nav class="nav docs-nav">
  <div class="nav-inner">
    <a class="brand" href="../">← dsh-orchestra</a>
    <div class="nav-links"></div>
    <div class="nav-actions"><a class="btn primary" href="../#start">快速上手</a></div>
  </div>
</nav>
<main class="md">
${body}
</main>
<footer class="docs-foot">源文件 docs/${sourceName} · 由 website/scripts/render-docs.mjs 在镜像构建期自动渲染（产物不入 git）。</footer>
</body>
</html>
`;
}

mkdirSync(OUT_DIR, { recursive: true });
for (const p of PAGES) {
  const md = readFileSync(join(repoRoot, 'docs', p.source), 'utf-8');
  writeFileSync(join(OUT_DIR, p.source.replace(/\.md$/, '.html')), page(p.title, render(md), p.source));
  console.log(`rendered: docs/${p.source} -> website/docs/${p.source.replace(/\.md$/, '.html')}`);
}
