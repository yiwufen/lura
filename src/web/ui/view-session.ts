/**
 * `#/p/:slug/r/:id/n/:inst` 节点会话视图（M20 T20.5 刀 2c）：inst 内 dsh 会话档的只读呈现。
 * 行模型 = server 折叠好的 ChatRow（user/assistant/tool/error 四形态，折叠只在 server 一份）；
 * 记录按用户注意力收敛（convergeRows）：显示正文对话、节点错误与带诊断的工具失败，
 * 普通工具调用与纯工具调用回合（无正文的过程行）不显示；assistant 文本走 markdown 子集
 * （markdown.ts：标题/表格/代码块/列表/行内标记，先转义后替换）；user/reasoning 纯文本 pre-wrap（不走 markdown）。
 * 两形态由 server 判 mode：live = SSE 增量快照流（原生重连，rows 全量替换）、
 * archived = 归档全量单次拉取。降级（FAKE/档缺失/版本不识别/档坏）= 诚实面板只述原因。
 * 离开视图关订阅。
 */
import { api, sessionStreamUrl, type SessionResp } from './api.ts';
import { el, errorBar, keepDetailsOpen, relativeTimeLabel } from './util.ts';
import { unavailableSession } from './failure.ts';
import { chatRowNode } from './chat.ts';
import { hrefRun } from './router.ts';
import type { ChatRow } from '../dshsessions.ts';

/**
 * 保留正文和可核实的失败诊断，工具过程及无正文回合继续折叠。
 * 节点自报错误行（error）是死因事实，不是过程噪音，**恒保留**——模型不可达/鉴权失败
 * 等失败的原文只在这里。
 */
export function convergeRows(rows: ChatRow[]): ChatRow[] {
  return rows.filter((r) => {
    if (r.kind === 'tool') return !!r.isError && !!(r.errorCode || r.diagnosis);
    if (r.kind === 'assistant' && r.text === '') return false;
    return true;
  });
}

export function renderSession(main: HTMLElement, slug: string, runId: string, inst: string): () => void {
  const errBox = el('div', {});
  const metaBox = el('div', {});
  const chatBox = el('div', { class: 'chat sessionChat' });

  main.append(
    el('div', { class: 'contentHead' }, [
      el('h1', { class: 'mono' }, [inst]),
      el('a', { class: 'muted', href: hrefRun(slug, runId) }, [`← run ${runId}`]),
    ]),
    el('div', { class: 'contentScroll' }, [errBox, metaBox, chatBox]),
  );

  let alive = true;
  let es: EventSource | undefined;

  // live 增量帧整树重绘：点开的「思考过程」折叠按行位记账，跨帧保持展开态
  const applyFold = keepDetailsOpen(chatBox);

  function drawRows(rows: ChatRow[]): void {
    const shown = convergeRows(rows);
    chatBox.replaceChildren(
      ...shown.map((r, i) => {
        const node = chatRowNode(r);
        const fold = node.querySelector('details.reasoning');
        if (fold !== null) applyFold(fold as HTMLDetailsElement, `reasoning:${i}`);
        return node;
      }),
    );
  }

  function drawMeta(s: SessionResp): void {
    if (!s.available) {
      metaBox.replaceChildren(
        el('div', { class: 'kv' }, [
          el('span', { class: 'badge' }, ['会话不可用']),
          el('span', { class: 'muted', title: s.reason }, [unavailableSession(s.reason)]),
        ]),
      );
      return;
    }
    const shown = convergeRows(s.rows);
    const folded = s.rows.length - shown.length;
    const errCount = shown.filter((r) => r.kind === 'error').length;
    metaBox.replaceChildren(
      el('div', { class: 'kv' }, [
        el('span', { class: `badge ${s.mode === 'live' ? 'b-amber' : ''}` }, [s.mode === 'live' ? '运行中（实时）' : '已归档']),
        el('span', { class: 'muted' }, [
          `会话 ${s.header.id} · 开始于 ${relativeTimeLabel(s.header.createdAt)} · ${shown.length} 条消息`,
        ]),
        ...(errCount > 0 ? [el('span', { class: 'badge b-red' }, [`节点错误 ${errCount} 条`])] : []),
        ...(folded > 0 ? [el('span', { class: 'muted' }, [`工具调用过程已收敛（${folded} 条不显示）`])] : []),
        ...(s.header.agentPreset !== undefined ? [el('span', { class: 'badge' }, [s.header.agentPreset])] : []),
      ]),
    );
  }

  async function load(): Promise<void> {
    try {
      const s = await api.session(slug, runId, inst);
      if (!alive) return;
      drawMeta(s);
      if (!s.available) {
        chatBox.replaceChildren(el('div', { class: 'muted' }, ['该实例没有可呈现的会话内容——原因见上。']));
        return;
      }
      drawRows(s.rows);
      if (s.mode === 'live') {
        es = new EventSource(sessionStreamUrl(slug, runId, inst));
        es.onmessage = (ev: MessageEvent<string>) => {
          if (!alive) return;
          try {
            const d = JSON.parse(ev.data) as { rows?: ChatRow[] };
            if (Array.isArray(d.rows)) drawRows(d.rows);
          } catch {
            // 坏帧跳过：下一帧即全量快照，自愈
          }
        };
      }
    } catch (e) {
      if (alive) errBox.replaceChildren(errorBar((e as Error).message));
    }
  }

  void load();
  return () => {
    alive = false;
    es?.close();
  };
}
