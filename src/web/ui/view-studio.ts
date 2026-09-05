/**
 * `#/studio` 图工坊（M22，ADR-011 决策 5 / ADR-013）：聊天构图的工作区落点。
 * 两形态：无会话 = 新建表单（FAKE 默认勾选防烧）+ 历史会话列表；`#/studio/:id` = 会话视图——
 * 左聊天列（每轮 headless 会话档多档拼接，server 折叠行）+ 发送框（回合完成 = 进程退出，
 * busy 期禁发）+ 右工件列（同一静态验证徽标 + 图预览 + 决策记录折叠 + 定稿入注册处）。
 * 验证结果只呈现不自动打回（事实注入在 task 组装侧，ADR-013 决策 2）。
 */
import {
  api,
  studioStreamUrl,
  type StudioSnapshot,
  type StudioSummary,
} from './api.ts';
import { el, errorBar } from './util.ts';
import { chatRowNode } from './chat.ts';
import { graphSVG } from './graph.ts';
import { hrefStudio, hrefStudioSession } from './router.ts';
import type { GraphDoc } from '../../graph/schema.ts';

export function renderStudio(main: HTMLElement, id?: string): (() => void) | undefined {
  return id === undefined ? renderStudioHome(main) : renderStudioSession(main, id);
}

function renderStudioHome(main: HTMLElement): undefined {
  const errBox = el('div', {});
  const listBox = el('div', { class: 'studioList' });
  const message = el('textarea', { placeholder: '想要一张什么样的图？描述任务形态与节点分工（首条消息）' }) as HTMLTextAreaElement;
  const fake = el('input', { type: 'checkbox' }) as HTMLInputElement;
  fake.checked = true; // 防烧护栏：默认 FAKE 桩（真会话走 composer 人格 + 真模型）
  const create = el('button', { class: 'primary' }, ['开始构图会话']);
  const card = el('div', { class: 'instCard', style: 'max-width:640px' }, [
    el('div', { class: 'kv' }, [message]),
    el('div', { class: 'kv' }, [
      el('span', { class: 'check' }, [fake, 'FAKE 桩（默认勾选——离线可测；真会话消耗 token）']),
      create,
    ]),
  ]);
  create.addEventListener('click', () => {
    const text = message.value.trim();
    if (text.length === 0) {
      errBox.replaceChildren(errorBar('先写下首条消息'));
      return;
    }
    create.disabled = true;
    errBox.replaceChildren(el('div', { class: 'muted' }, ['会话创建中…']));
    void api
      .studioCreate({ message: text, fake: fake.checked })
      .then((r) => {
        location.hash = hrefStudioSession(r.id);
      })
      .catch((e: Error) => {
        create.disabled = false;
        errBox.replaceChildren(errorBar(e.message));
      });
  });

  main.append(
    el('div', { class: 'contentHead' }, [el('h1', {}, ['图工坊'])]),
    el(
      'div',
      { class: 'contentScroll' },
      [
        errBox,
        el('div', { class: 'muted', style: 'margin:4px 0 10px' }, [
          '聊天式构图：每轮消息后 agent 更新图工件，产物过与运行时完全相同的静态验证（绿/红徽标）；',
          '验证错误原文随下一轮携带（agent 可见），修不修由你的消息主导；定稿命名入图库（graphs register）。',
        ]),
        card,
        el('h2', { style: 'margin-top:20px' }, ['会话']),
        listBox,
      ],
    ),
  );

  void api
    .studioSessions()
    .then((data: { sessions: StudioSummary[] }) => {
      const rows: HTMLElement[] = [];
      for (const s of data.sessions) {
        const row = el(
          'div',
          { class: 'gLibRow', role: 'link' },
          [
            el('span', { class: 'mono title' }, [s.id]),
            el('span', { class: `badge ${s.valid ? 'b-green' : 'b-red'}` }, [s.valid ? `图 ${s.graphId ?? '?'} 验证通过` : '工件未过验证']),
            el('span', { class: 'muted' }, [`${s.turns} 轮${s.busy ? ' · 进行中' : ''}${s.active ? '' : ' · 只读'}`]),
          ],
        );
        row.addEventListener('click', () => {
          location.hash = hrefStudioSession(s.id);
        });
        rows.push(row);
      }
      listBox.replaceChildren(...(rows.length > 0 ? rows : [el('div', { class: 'wbEmpty' }, ['暂无构图会话'])]));
    })
    .catch((e: Error) => {
      listBox.replaceChildren(errorBar(e.message));
    });
  return undefined;
}

function renderStudioSession(main: HTMLElement, id: string): () => void {
  const errBox = el('div', {});
  const metaBox = el('div', {});
  const chatBox = el('div', { class: 'chat' });
  const artifactBox = el('div', {});
  const input = el('textarea', { placeholder: '下一轮消息（如：改成带测试节点的线性流 / preset 引用写错了，修回来）' }) as HTMLTextAreaElement;
  const send = el('button', { class: 'primary' }, ['发送']);
  let busy = false;
  let finalized = '';

  send.addEventListener('click', () => {
    const text = input.value.trim();
    if (text.length === 0 || busy) return;
    send.disabled = true;
    void api
      .studioSend(id, text)
      .then(() => {
        input.value = '';
      })
      .catch((e: Error) => {
        errBox.replaceChildren(errorBar(e.message));
      })
      .finally(() => {
        send.disabled = busy;
      });
  });

  main.append(
    el('div', { class: 'contentHead' }, [
      el('h1', { class: 'mono' }, [id]),
      el('a', { class: 'muted', href: hrefStudio }, ['← 图工坊']),
    ]),
    el(
      'div',
      { class: 'contentScroll' },
      [
        errBox,
        el('div', { class: 'gLib' }, [
          el('div', { style: 'min-width:0' }, [metaBox, chatBox, el('div', { class: 'kv', style: 'margin:10px 0' }, [input]), el('div', { class: 'kv' }, [send])]),
          el('div', { class: 'gLibPreview' }, [artifactBox]),
        ]),
      ],
    ),
  );

  let alive = true;
  let es: EventSource | undefined;

  function draw(s: StudioSnapshot): void {
    busy = s.busy;
    send.disabled = s.busy || !s.active;
    send.textContent = s.busy ? '本轮进行中…' : '发送';
    if (!s.active) input.placeholder = '该会话不在活跃表（server 重启后只读）——请开新会话继续';
    metaBox.replaceChildren(
      el('div', { class: 'kv' }, [
        el('span', { class: `badge ${s.busy ? 'b-amber' : ''}` }, [s.busy ? '本轮进行中' : '空闲']),
        el('span', { class: 'muted' }, [`${s.turns} 轮 · ${s.rows.length} 行`]),
        ...(s.active ? [] : [el('span', { class: 'badge' }, ['只读'])]),
      ]),
    );
    const lt = s.lastTurn;
    if (lt !== undefined && (lt.exitCode !== 0 || lt.timedOut)) {
      metaBox.append(
        el('div', { class: 'kv' }, [
          el('span', { class: 'badge b-red' }, [`第 ${lt.turn} 轮失败${lt.timedOut ? '（超时）' : `（退出码 ${lt.exitCode ?? '?'}）`}`]),
          ...(lt.stderr.length > 0
            ? [
              el('details', {}, [
                el('summary', { class: 'muted' }, ['死因（stderr）']),
                el('pre', { class: 'studioErrors' }, [lt.stderr]),
              ]),
            ]
            : []),
        ]),
      );
    }
    chatBox.replaceChildren(...s.rows.map(chatRowNode));

    const a = s.artifact;
    const parts: HTMLElement[] = [];
    if (!a.present) {
      parts.push(el('div', { class: 'muted' }, ['尚无图工件——首轮回合完成后出现']));
    } else if (!a.valid) {
      parts.push(
        el('div', { class: 'kv' }, [el('span', { class: 'badge b-red' }, ['静态验证未通过'])]),
        el('pre', { class: 'studioErrors' }, [a.errors ?? '']),
      );
    } else {
      parts.push(
        el('div', { class: 'kv' }, [
          el('span', { class: 'badge b-green' }, ['验证通过']),
          el('span', { class: 'mono' }, [a.graphId ?? '']),
        ]),
      );
      const finalize = el('button', { class: 'primary' }, [finalized !== '' ? '已定稿' : '定稿入图库']);
      finalize.disabled = finalized !== '' || busy;
      finalize.addEventListener('click', () => {
        finalize.disabled = true;
        void api
          .studioFinalize(id)
          .then((r) => {
            finalized = r.graphId;
            finalize.textContent = `已定稿（${r.graphId}）——图库可见`;
          })
          .catch((e: Error) => {
            finalize.disabled = false;
            errBox.replaceChildren(errorBar(e.message));
          });
      });
      parts.push(el('div', { class: 'kv', style: 'margin:6px 0' }, [finalize]));
      if (s.graph !== undefined) {
        const holder = el('div', { class: 'gsvg-wrap' });
        holder.innerHTML = graphSVG(s.graph as GraphDoc, new Map(), { gates: [], routes: [] });
        parts.push(holder);
      }
      if (a.decision !== undefined) {
        parts.push(
          el('details', { style: 'margin-top:8px' }, [
            el('summary', { class: 'muted' }, ['决策记录（routing-decision）']),
            el('pre', { class: 'studioErrors' }, [JSON.stringify(a.decision, null, 2)]),
          ]),
        );
      }
    }
    artifactBox.replaceChildren(...parts);
  }

  void api
    .studioSnapshot(id)
    .then((snap) => {
      if (!alive) return snap;
      draw(snap);
      es = new EventSource(studioStreamUrl(id));
      es.onmessage = (ev: MessageEvent<string>) => {
        if (!alive) return;
        try {
          draw(JSON.parse(ev.data) as StudioSnapshot);
        } catch {
          // 坏帧跳过：下一帧即全量快照，自愈
        }
      };
      return snap;
    })
    .catch((e: Error) => {
      if (alive) errBox.replaceChildren(errorBar(e.message));
    });

  return () => {
    alive = false;
    es?.close();
  };
}
