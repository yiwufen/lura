/**
 * `#/p/:slug/r/:id/n/:inst` 节点会话视图（M20 T20.5 刀 2c）：inst 内 dsh 会话档的只读呈现。
 * 行模型 = server 折叠好的 ChatRow（user/assistant/tool 三形态，折叠只在 server 一份）；
 * assistant 文本走最小 markdown 子集（markdown.ts，先转义后替换）；user/reasoning 纯文本
 * pre-wrap（不走 markdown）。两形态由 server 判 mode：live = SSE 增量快照流（原生重连，
 * rows 全量替换）、archived = 归档全量单次拉取。降级（FAKE/档缺失/版本不识别/档坏）=
 * 诚实面板只述原因。离开视图关订阅。
 */
import { api, sessionStreamUrl, type SessionResp } from './api.ts';
import { el, errorBar, relativeTimeLabel } from './util.ts';
import { chatRowNode } from './chat.ts';
import { hrefRun } from './router.ts';
import type { ChatRow } from '../dshsessions.ts';

export function renderSession(main: HTMLElement, slug: string, runId: string, inst: string): () => void {
  const errBox = el('div', {});
  const metaBox = el('div', {});
  const chatBox = el('div', { class: 'chat' });

  main.append(
    el('div', { class: 'contentHead' }, [
      el('h1', { class: 'mono' }, [inst]),
      el('a', { class: 'muted', href: hrefRun(slug, runId) }, [`← run ${runId}`]),
    ]),
    el('div', { class: 'contentScroll' }, [errBox, metaBox, chatBox]),
  );

  let alive = true;
  let es: EventSource | undefined;

  function drawRows(rows: ChatRow[]): void {
    chatBox.replaceChildren(...rows.map(chatRowNode));
  }

  function drawMeta(s: SessionResp): void {
    if (!s.available) {
      metaBox.replaceChildren(
        el('div', { class: 'kv' }, [
          el('span', { class: 'badge' }, ['会话不可用']),
          el('span', { class: 'muted' }, [s.reason]),
        ]),
      );
      return;
    }
    metaBox.replaceChildren(
      el('div', { class: 'kv' }, [
        el('span', { class: `badge ${s.mode === 'live' ? 'b-amber' : ''}` }, [s.mode === 'live' ? '运行中（live）' : '归档（archived）']),
        el('span', { class: 'muted' }, [
          `会话 ${s.header.id} · 开始于 ${relativeTimeLabel(s.header.createdAt)} · ${s.rows.length} 行`,
        ]),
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
