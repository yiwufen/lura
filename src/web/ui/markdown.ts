/**
 * 最小 markdown 子集（M20 T20.5 刀 2c）：assistant 文本的呈现层渲染——围栏代码块/行内代码/
 * 粗体/无序+有序列表/段落内换行。纯手写零依赖；安全模型 = 整文先 escapeHtml 再做子集替换
 * （注入字符已实体化，标记语法只作用于纯文本），行内代码内容以占位符保护不做任何替换。
 * 子集外语法原样呈现（诚实，不吞不猜）；未闭合围栏容忍到文末（流式输出中途态）。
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
  return masked
    .split(/\n{2,}/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.length > 0)
    .map(renderParagraph)
    .join('')
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => `<code>${codeSpans[Number(i)]}</code>`);
}

/** 段内：连续普通行合并为一个 <p>（单换行 → <br>）；列表行按序聚组，混合序打断分组 */
function renderParagraph(p: string): string {
  const parts: string[] = [];
  let plain: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPlain = (): void => {
    if (plain.length === 0) return;
    parts.push(`<p>${plain.map(inline).join('<br>')}</p>`);
    plain = [];
  };
  const flushList = (): void => {
    if (list === null) return;
    parts.push(`<${list.ordered ? 'ol' : 'ul'}>${list.items.map((it) => `<li>${inline(it)}</li>`).join('')}</${list.ordered ? 'ol' : 'ul'}>`);
    list = null;
  };
  for (const line of p.split('\n')) {
    const ul = /^[-*] /.exec(line);
    const ol = /^\d{1,3}\. /.exec(line);
    if (ul !== null || ol !== null) {
      flushPlain();
      if (list === null || list.ordered !== (ol !== null)) {
        flushList();
        list = { ordered: ol !== null, items: [] };
      }
      list.items.push(line.slice(ul !== null ? 2 : ol![0]!.length));
    } else {
      flushList();
      plain.push(line);
    }
  }
  flushPlain();
  flushList();
  return parts.join('');
}

/** 行内子集：粗体（作用于行内代码保护之后的文本） */
function inline(s: string): string {
  return s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
}
