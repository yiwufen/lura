/**
 * 最小 markdown 子集（M20 T20.5 刀 2c；M23 补块级构造）：assistant 文本的呈现层渲染——
 * 块级 = 标题（ATX）/围栏代码块/管道表格/引用/分隔线/有序·无序列表（含缩进嵌套与项内续行），
 * 行内 = 行内代码/粗体。纯手写零依赖；安全模型 = 整文先 escapeHtml 再做子集替换
 * （注入字符已实体化，标记语法只作用于纯文本），行内代码内容以占位符保护不做任何替换
 * （其中的 `|` 也因此不参与表格切分）。子集外语法原样呈现（诚实，不吞不猜）；
 * 未闭合围栏容忍到文末（流式输出中途态）。
 */
import { escapeHtml } from './util.ts';

export function renderMarkdown(text: string): string {
  const segs = escapeHtml(text.replace(/\u0000/g, '')).split('```');
  const out: string[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (i % 2 === 1) {
      let code = segs[i]!;
      const nl = code.indexOf('\n');
      // 围栏首行的语言标注（短词）不进呈现；紧随围栏的空行同此
      if (nl > 0 && /^[\w.+#-]{0,24}$/.test(code.slice(0, nl))) code = code.slice(nl + 1);
      out.push(`<pre><code>${code.replace(/\n$/, '')}</code></pre>`);
      continue;
    }
    out.push(renderProse(segs[i]!));
  }
  return out.join('');
}

function renderProse(chunk: string): string {
  if (chunk.length === 0) return '';
  const codeSpans: string[] = [];
  const masked = chunk.replace(/`([^`\n]+)`/g, (_, c: string) => {
    codeSpans.push(c);
    return `\u0000${codeSpans.length - 1}\u0000`;
  });
  return renderBlocks(masked.split('\n'))
    .join('')
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${codeSpans[Number(i)]}</code>`);
}

type ListItem = { html: string; sub: string };
type ListFrame = { ordered: boolean; indent: number; items: ListItem[] };

/**
 * 块级扫描：逐行线性分派（空行/表格/标题/分隔线/引用/列表项/续行与段落）。
 * 列表层级用缩进栈维护——缩进更深 = 上一项的子列表；回退到同级或更浅即封层，子列表挂回父项。
 * 非块首行落到最内层列表项后即项内续行（lazy continuation，如折行的长要点），否则并进当前段落
 * （段内单换行 → br）。
 */
function renderBlocks(lines: string[]): string[] {
  const parts: string[] = [];
  const stack: ListFrame[] = [];
  let para: string[] = [];

  const flushPara = (): void => {
    if (para.length === 0) return;
    parts.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };
  const closeFrame = (): void => {
    const f = stack.pop()!;
    const tag = f.ordered ? 'ol' : 'ul';
    const html = `<${tag}>${f.items.map((it) => `<li>${it.html}${it.sub}</li>`).join('')}</${tag}>`;
    const last = stack.at(-1)?.items.at(-1);
    if (last !== undefined) last.sub += html;
    else parts.push(html);
  };
  const flushList = (): void => {
    while (stack.length > 0) closeFrame();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.trim() === '') {
      flushPara();
      flushList();
      continue;
    }

    const table = tableAt(lines, i);
    if (table !== null) {
      flushPara();
      flushList();
      parts.push(table.html);
      i = table.next - 1;
      continue;
    }

    const head = /^(#{1,6})[ \t]+(.+)$/.exec(line.replace(/^ {0,3}/, ''));
    if (head !== null) {
      flushPara();
      flushList();
      const n = head[1]!.length;
      parts.push(`<h${n}>${inline(head[2]!.trim())}</h${n}>`);
      continue;
    }

    if (/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(line.trim())) {
      flushPara();
      flushList();
      parts.push('<hr>');
      continue;
    }

    // 引用标记在块级扫描时已是转义后的实体（`>` → `&gt;`）；用户原文里的字面 `&gt;` 会被二次转义成
    // `&amp;gt;`，不会误命中
    if (/^ {0,3}&gt;/.test(line)) {
      flushPara();
      flushList();
      const quote: string[] = [];
      while (i < lines.length && /^ {0,3}&gt;/.test(lines[i]!)) {
        quote.push(lines[i]!.replace(/^ {0,3}&gt;[ \t]?/, ''));
        i++;
      }
      i--;
      parts.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`);
      continue;
    }

    const li = /^([ \t]*)(?:[-*+]|(\d{1,3})\.)[ \t]+(.*)$/.exec(line);
    if (li !== null) {
      flushPara();
      const indent = li[1]!.replace(/\t/g, '    ').length;
      const ordered = li[2] !== undefined;
      while (stack.length > 0 && indent < stack.at(-1)!.indent) closeFrame();
      let top = stack.at(-1);
      // 同层换序标 = 另起一张列表，不并进上一张（`- a` 后紧跟 `1. b`）
      if (top !== undefined && indent === top.indent && top.ordered !== ordered) {
        closeFrame();
        top = stack.at(-1);
      }
      if (top === undefined || indent > top.indent) {
        stack.push({ ordered, indent, items: [] });
        top = stack.at(-1)!;
      }
      top.items.push({ html: inline(li[3]!), sub: '' });
      continue;
    }

    const open = stack.at(-1)?.items.at(-1);
    if (open !== undefined) {
      open.html += `<br>${inline(line.trim())}`;
      continue;
    }
    para.push(line);
  }
  flushPara();
  flushList();
  return parts;
}

/**
 * GFM 管道表格：当前行作表头、下一行必须是同列数的分隔行（`---` / `:--:`），否则整段按普通文本走
 * （正文里单个 `|` 不会被误判成表格）。列对齐由分隔行冒号决定，落到 CSS 类交给样式层。
 */
function tableAt(lines: string[], i: number): { html: string; next: number } | null {
  const head = splitRow(lines[i]!);
  const nextLine = lines[i + 1];
  const delim = nextLine === undefined ? null : splitRow(nextLine);
  if (head === null || delim === null || head.length === 0 || head.length !== delim.length) return null;
  const aligns: string[] = [];
  for (const c of delim) {
    const s = c.replace(/[ \t]/g, '');
    if (!/^:?-+:?$/.test(s)) return null;
    aligns.push(s.startsWith(':') && s.endsWith(':') ? 'ta-c' : s.endsWith(':') ? 'ta-r' : '');
  }
  const cells = (row: string[], tag: 'th' | 'td'): string =>
    row
      .map((c, k) => {
        const cls = aligns[k]!;
        return `<${tag}${cls === '' ? '' : ` class="${cls}"`}>${inline(c)}</${tag}>`;
      })
      .join('');
  const body: string[] = [];
  let j = i + 2;
  while (j < lines.length) {
    const row = splitRow(lines[j]!);
    if (row === null) break;
    body.push(`<tr>${cells(padCells(row, head.length), 'td')}</tr>`);
    j++;
  }
  const tbody = body.length > 0 ? `<tbody>${body.join('')}</tbody>` : '';
  return {
    html: `<div class="mdTable"><table><thead><tr>${cells(head, 'th')}</tr></thead>${tbody}</table></div>`,
    next: j,
  };
}

/** 管道行 → 单元格（剥外层竖线、逐格 trim）；不含竖线的行不是表格行 */
function splitRow(line: string): string[] | null {
  const t = line.trim();
  if (!t.includes('|')) return null;
  return t.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

/** 行列数与表头不等时按表头对齐（缺格补空、多格截断），不因畸形行丢整张表 */
function padCells(row: string[], n: number): string[] {
  if (row.length === n) return row;
  return [...row.slice(0, n), ...new Array<string>(Math.max(0, n - row.length)).fill('')];
}

/** 行内子集：粗体（作用于行内代码保护之后的文本） */
function inline(s: string): string {
  return s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
}
