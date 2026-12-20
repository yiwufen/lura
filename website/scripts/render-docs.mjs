// docs → website/docs 渲染器：把仓库 docs/*.md 生成为官网静态文档页，在镜像构建期运行（产物不入 git）。
// 零依赖；只覆盖本项目文档实际使用的 markdown 子集（标题/表格/围栏代码/列表/粗体/行内代码/链接/引用/分割线）。
// 文档新增语法时扩展本渲染器。
//
// 页面壳与主页共用一套令牌、徽标、主题按钮、阅读进度线和页脚本：共用件从 website/index.html 现取，两页不各存一份。
// 渲染后自检三件事，任何一件不过就让构建停下：
//   1. markdown 里的块数 = 渲染出的块数（渲染器没丢内容）；
//   2. 页内链接逐个有落点（标题一改名，断链第一时间现形）；
//   3. 两页标题的用字都在标题字体子集里（不在的字会掉到系统宋体；重跑 website/scripts/build-font.py）。
// 用法：node website/scripts/render-docs.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, '..', '..');
const siteDir = join(scriptDir, '..');
const OUT_DIR = join(siteDir, 'docs');

const PAGES = [
  { source: 'usage.md', title: '使用手册 — dsh-orchestra' },
];

function die(msg) { console.error(`render-docs: ${msg}`); process.exit(1); }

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
      // 手写 TOC 锚点与实际 slug 可能有连字符数差异：折叠连字符后匹配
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
  const lines = md.split(/\r?\n/);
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

// ---------- 自检 ----------
const isSepLine = (l) => /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(l ?? '') && (l ?? '').includes('-');
// 一级、二级标题的用字（拿去核对标题字体子集）。手册贴的是真实命令输出，围栏里有以 # 开头的行——那些不是标题。
function titleChars(md) {
  let fence = false;
  const out = [];
  for (const l of md.split(/\r?\n/)) {
    if (l.startsWith('```')) { fence = !fence; continue; }
    if (fence) continue;
    const h = l.match(/^#{1,2}\s+(\S.*)$/);
    if (h) out.push(h[1].replace(/[*_`]/g, ''));
  }
  return out.join('');
}
// markdown 里的块数：围栏代码 / 标题 / 分割线 / 表格 / 引用
function expected(md) {
  const c = { h1: 0, h2: 0, h3: 0, h4: 0, table: 0, pre: 0, blockquote: 0, hr: 0 };
  const lines = md.split(/\r?\n/);
  let fence = false;
  lines.forEach((l, i) => {
    if (l.startsWith('```')) { if (!fence) c.pre++; fence = !fence; return; }
    if (fence) return;
    const h = l.match(/^(#{1,4})\s+\S/);
    if (h) { c['h' + h[1].length]++; return; }
    if (/^\s*---+\s*$/.test(l)) { c.hr++; return; }
    if (/^\s*\|/.test(l) && isSepLine(lines[i + 1])) { c.table++; return; }
    if ((l.startsWith('> ') || l === '>') && !(lines[i - 1] || '').startsWith('>')) c.blockquote++;
  });
  return c;
}
function rendered(html) {
  const n = (re) => (html.match(re) || []).length;
  return {
    h1: n(/<h1 /g), h2: n(/<h2 /g), h3: n(/<h3 /g), h4: n(/<h4 /g),
    table: n(/<table>/g), pre: n(/<pre class="md-pre">/g), blockquote: n(/<blockquote>/g), hr: n(/<hr>/g),
  };
}

// ---------- 页面壳：共用件从主页现取 ----------
function between(src, start, end, what) {
  const a = src.indexOf(start);
  if (a < 0) die(`website/index.html 里找不到：${what}`);
  const b = src.indexOf(end, a + start.length);
  if (b < 0) die(`website/index.html 里找不到 ${what} 的结尾`);
  return src.slice(a, b + end.length);
}
const plainText = (s) => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const DISPLAY_TAGS = /<(?:h1|h2)\b[^>]*>(.*?)<\/(?:h1|h2)>|<\w+\b[^>]*class="[^"]*\bfail-quote\b[^"]*"[^>]*>(.*?)<\/\w+>/gs;

function homeShell() {
  const html = readFileSync(join(siteDir, 'index.html'), 'utf-8').replace(/\r\n/g, '\n');
  const npmLink = (html.match(/<a href="https:\/\/www\.npmjs\.com\/[^"]+"[^>]*>npm 包<\/a>/) || [])[0];
  if (!npmLink) die('website/index.html 里找不到：npm 包链接');
  return {
    brandSvg: between(html, '<svg viewBox="0 0 64 64"', '</svg>', '品牌徽标'),
    themeButton: between(html, '<button type="button" class="icon-btn" id="themeToggle"', '</button>', '主题按钮'),
    progress: between(html, '<div class="progress"', '</div>', '阅读进度线'),
    facts: between(html, '<ul class="facts">', '</ul>', '页脚事实'),
    npmLink,
    display: plainText([...html.matchAll(DISPLAY_TAGS)].map((m) => m[1] || m[2] || '').join('')),
  };
}

function page(title, body, sourceName, shell) {
  return `<!doctype html>
<html lang="zh-CN" data-theme="light" data-zcode-design>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${title}</title>
<link rel="icon" href="../assets/img/mark-badge.svg" type="image/svg+xml">
<link rel="stylesheet" href="../assets/style.css">
<link rel="stylesheet" href="../assets/docs.css">
<script>
/* 主题先于首帧落定（与主页同一做法）：缺省浅色，显式选择持久于 localStorage */
(function(){try{var t=localStorage.getItem('dsh-site-theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t)}}catch(e){}})();
</script>
</head>
<body>
<a class="skip" href="#main">跳到内容</a>
<p class="sr-only" data-copy-status aria-live="polite"></p>

<header class="nav" id="nav" data-od-id="nav">
  <div class="wrap nav-inner">
    <a class="brand" href="../" aria-label="dsh-orchestra 官网">
      ${shell.brandSvg}
      <span>dsh-orchestra</span>
    </a>
    <div class="nav-actions">
      ${shell.themeButton}
      <a class="btn btn-ghost btn-sm" href="../">官网</a>
      <details class="toc" id="toc">
        <summary>目录</summary>
        <div class="toc-pop" id="tocPop"></div>
      </details>
      <a class="btn btn-key btn-sm nav-cta" href="../#start">快速上手</a>
    </div>
  </div>
  ${shell.progress}
</header>

<main class="wrap docs" id="main">
  <article class="md" data-od-id="article">
    <p class="kicker"><span class="track" aria-hidden="true"></span>文档</p>
${body}
  </article>
  <aside class="side" data-od-id="outline">
    <nav class="outline" id="outline" aria-label="本页目录"></nav>
  </aside>
</main>

<footer class="footer" data-od-id="footer">
  <div class="wrap footer-grid">
    <div class="footer-brand">
      <a class="brand" href="../" aria-label="回到官网">
        ${shell.brandSvg}
        <span>dsh-orchestra</span>
      </a>
      <p>把不可靠的智能单元，组装成可保证交付质量的图系统。</p>
    </div>
    <div>
      ${shell.facts}
      <ul class="flinks">
        <li><a href="../">返回官网</a></li>
        <li>${shell.npmLink}</li>
      </ul>
    </div>
  </div>
  <div class="wrap"><p class="foot-note">源文件 docs/${sourceName} · 由 website/scripts/render-docs.mjs 在镜像构建期自动渲染（产物不入 git）。</p></div>
</footer>

<script src="../assets/main.js"></script>
</body>
</html>
`;
}

// ---------- 主流程 ----------
mkdirSync(OUT_DIR, { recursive: true });
const shell = homeShell();
const covered = new Set(readFileSync(join(siteDir, 'assets', 'fonts', 'noto-serif-sc-web.chars.txt'), 'utf-8'));
for (const p of PAGES) {
  const md = readFileSync(join(repoRoot, 'docs', p.source), 'utf-8');
  const body = render(md);

  const want = expected(md), got = rendered(body);
  const diff = Object.keys(want).filter((k) => want[k] !== got[k]);
  if (diff.length) die(`docs/${p.source} 对账不上（markdown → 渲染）：${diff.map((k) => `${k} ${want[k]}→${got[k]}`).join('，')}`);

  const ids = new Set([...body.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  const dangling = [...new Set([...body.matchAll(/\shref="#([^"]+)"/g)].map((m) => m[1]).filter((h) => !ids.has(h)))];
  if (dangling.length) die(`docs/${p.source} 页内链接没有落点：${dangling.join('，')}`);

  const missing = [...new Set(shell.display + titleChars(md))].filter((ch) => !covered.has(ch));
  if (missing.length) die(`标题用字不在字体子集里：${missing.join('')}——跑 python website/scripts/build-font.py 重建 website/assets/fonts/`);

  const out = join(OUT_DIR, p.source.replace(/\.md$/, '.html'));
  writeFileSync(out, page(p.title, body, p.source, shell));
  const summary = Object.keys(got).map((k) => `${k} ${got[k]}`).join(' · ');
  console.log(`rendered: docs/${p.source} -> website/docs/${p.source.replace(/\.md$/, '.html')}（对账一致：${summary}）`);
}
