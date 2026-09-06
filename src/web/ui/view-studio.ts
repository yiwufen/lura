/**
 * `#/studio` 图工坊（M22，ADR-011 决策 5 / ADR-013）：聊天构图的工作区落点。
 * 两形态：无会话 = 新建表单 + 历史会话列表（web 不再提供演示模式——缺省真会话）；`#/studio/:id` = 会话视图——
 * 布局按「对象先撞进眼睛」：当前草稿图 = 画布主列（验证徽标/定稿按钮挂画布头，错误原文贴画布下，
 * 决策记录画布下折叠），聊天退窄侧列（每轮 headless 会话档多档拼接，server 折叠行）+ 发送框贴聊天列底。
 * 验证结果只呈现不自动打回（事实注入在 task 组装侧，ADR-013 决策 2）。
 */
import {
  api,
  studioStreamUrl,
  type StudioSnapshot,
  type StudioSummary,
} from './api.ts';
import { el, errorBar, relativeTimeLabel, taskExcerpt } from './util.ts';
import { chatRowNode } from './chat.ts';
import { graphSVG } from './graph.ts';
import { nodeDeclCard } from './graphDecl.ts';
import { hrefStudio, hrefStudioSession } from './router.ts';
import type { ChatRow } from '../dshsessions.ts';
import type { GraphDoc } from '../../graph/schema.ts';

export function renderStudio(main: HTMLElement, id?: string): (() => void) | undefined {
  return id === undefined ? renderStudioHome(main) : renderStudioSession(main, id);
}

function renderStudioHome(main: HTMLElement): undefined {
  const errBox = el('div', {});
  const listBox = el('div', { class: 'studioList' });
  const message = el('textarea', { placeholder: '想要一张什么样的图？描述任务形态与节点分工（首条消息）' }) as HTMLTextAreaElement;
  const create = el('button', { class: 'primary' }, ['开始构图会话']);
  const card = el('div', { class: 'instCard', style: 'max-width:640px' }, [
    el('div', { class: 'kv' }, [message]),
    el('div', { class: 'kv' }, [create]),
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
      .studioCreate({ message: text })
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
          '和 agent 聊天做图：每轮消息后它更新图，并当场过与运行时相同的静态验证——绿徽标可定稿入图库，',
          '红徽标附错误原文（也会随下一轮带给 agent 参考）；改不改由你的消息说了算。',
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
        // 行标题 = 首条消息摘要（人类记忆锚点）；id 退为悬停提示。首轮失败的会话（0 轮）也呈现，
        // 但降透明 + 人话说明（裸 id 与正常会话平起平坐会淹没列表）
        const dead = s.turns === 0;
        const row = el(
          'a',
          {
            class: `gLibRow${dead ? ' studioRowDead' : ''}`,
            role: 'link',
            href: hrefStudioSession(s.id),
            title: s.id,
          },
          [
            el('span', { class: 'title' }, [
              s.firstMessage !== undefined && s.firstMessage.length > 0 ? s.firstMessage : '未发出首条消息',
            ]),
            ...(s.lastFailTurn !== undefined
              ? [el('span', { class: 'badge b-red' }, [`第 ${s.lastFailTurn} 轮失败`])]
              : []),
            ...(s.turns > 0
              ? [el('span', { class: `badge ${s.valid ? 'b-green' : 'b-red'}` }, [s.valid ? `图 ${s.graphId ?? '?'} 验证通过` : '工件未过验证'])]
              : []),
            el('span', { class: 'muted' }, [
              dead
                ? `未完成首轮${s.active ? '' : '（server 重启前中断，死因点开看）'}${s.active ? '' : ' · 只读'}`
                : `${s.turns} 轮${s.busy ? ' · 进行中' : ''}${s.active ? '' : ' · 只读'}`,
              ...(s.updatedAt !== undefined && !dead ? [` · ${relativeTimeLabel(s.updatedAt)}`] : []),
            ]),
          ],
        );
        rows.push(row);
      }
      listBox.replaceChildren(...(rows.length > 0 ? rows : [el('div', { class: 'wbEmpty' }, ['暂无构图会话'])]));
    })
    .catch((e: Error) => {
      listBox.replaceChildren(errorBar(e.message));
    });
  return undefined;
}

/**
 * 构图任务行 → 聊天气泡：用户消息前置加粗，组装上下文全文折叠（机械重组的提示词对用户是噪音，
 * 但保持可审计——ADR-013 诚实呈现语义不变，只是视觉降噪）。非模板文本原样走共用件。
 */
function studioChatNode(r: ChatRow): HTMLElement {
  if (r.kind !== 'user') return chatRowNode(r);
  const lines = r.text.split('\n').map((l) => l.trim());
  const you = lines.filter((l) => l.startsWith('用户消息：')).at(-1)?.slice('用户消息：'.length);
  if (you === undefined || you.length === 0) return chatRowNode(r);
  const turn = /构图会话第 (\d+) 轮/.exec(r.text)?.[1];
  return el('div', { class: 'msg user studioTask' }, [
    el('div', { class: 'studioTaskYou' }, [you]),
    el('details', {}, [
      el('summary', {}, [turn !== undefined ? `第 ${turn} 轮组装上下文全文` : '组装上下文全文']),
      el('pre', { class: 'studioErrors' }, [r.text]),
    ]),
  ]);
}

function renderStudioSession(main: HTMLElement, id: string): () => void {
  const errBox = el('div', {});
  const metaBox = el('div', { class: 'studioChatMeta' });
  const chatBox = el('div', { class: 'chat' });
  const chatScroll = el('div', { class: 'studioChatScroll' }, [chatBox]);
  const canvasHead = el('div', { class: 'studioCanvasHead' });
  const canvasBody = el('div', { class: 'studioCanvasBody' });
  const canvasCol = el('div', { class: 'studioCanvas' }, [errBox, canvasHead, canvasBody]);
  const chatCol = el('div', { class: 'studioChat' }, [metaBox, chatScroll, el('div', { class: 'composerBar' }, [])]);

  const headTitle = el('h1', { class: 'mono', title: id }, [id]);
  const input = el('textarea', { placeholder: '下一轮消息（如：改成带测试节点的线性流 / preset 引用写错了，修回来）' }) as HTMLTextAreaElement;
  const send = el('button', { class: 'primary' }, ['发送']);
  chatCol.querySelector('.composerBar')?.append(input, send);
  let busy = false;
  let finalized = '';
  let seenTurns = -1;
  const drawer = el('div', { class: 'nodeDrawer off' }); // 画布节点点开 → 声明配置（与 run 页抽屉同壳）
  let canvasSel: string | null = null; // 画布中被点开的节点（跨轮重绘保留，节点消失即收起）
  let lastSnap: StudioSnapshot | null = null; // 最近一帧快照：节点点开/Esc 用它在原状态上重绘画布
  let lastGraph: GraphDoc | null = null;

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

  // 画布主列 + 聊天窄列（发送框贴聊天列底，不随聊天滚动）
  main.append(
    el('div', { class: 'contentHead' }, [
      headTitle,
      el('span', { class: 'mono muted' }, [id]),
      el('a', { class: 'muted', href: hrefStudio }, ['← 图工坊']),
    ]),
    el('div', { class: 'studioShell' }, [canvasCol, chatCol]),
    drawer,
  );

  let alive = true;
  let es: EventSource | undefined;

  function draw(s: StudioSnapshot): void {
    lastSnap = s;
    busy = s.busy;
    send.disabled = s.busy || !s.active;
    send.textContent = s.busy ? '本轮进行中…' : '发送';
    if (!s.active) input.placeholder = '该会话不在活跃表（server 重启后只读）——请开新会话继续';
    // 标题 = 首条消息摘要（id 退为旁注，见 contentHead）
    const firstUser = s.rows.find((r) => r.kind === 'user');
    if (firstUser !== undefined && firstUser.kind === 'user') {
      const excerpt = taskExcerpt(firstUser.text);
      if (excerpt.length > 0) {
        headTitle.textContent = excerpt;
        headTitle.title = firstUser.text;
        headTitle.classList.remove('mono');
      }
    }
    metaBox.replaceChildren(
      el('div', { class: 'kv' }, [
        el('span', { class: `badge ${s.busy ? 'b-amber' : ''}` }, [s.busy ? '本轮进行中' : '空闲']),
        el('span', { class: 'muted' }, [`${s.turns} 轮 · ${s.rows.length} 条消息`]),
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
    // 0 轮空会话：没有档、没有内存观测（重启后）——如实解释而非空白
    const emptyHint =
      s.turns === 0 && s.rows.length === 0
        ? [
          el('div', { class: 'muted', style: 'margin:4px 0 10px' }, [
            s.active
              ? '该会话尚无已完成轮次——首轮失败时死因见上方徽标，可直接重发一条消息重试。'
              : '该会话尚无已完成轮次；若首轮失败且 server 已重启，死因（内存观测面）不可回看——可开新会话继续。',
          ]),
        ]
        : [];
    chatBox.replaceChildren(...emptyHint, ...s.rows.map(studioChatNode));
    // 新轮次落地（含首帧）→ 滚到聊天末端（最新状态）
    if (s.turns !== seenTurns) {
      seenTurns = s.turns;
      chatScroll.scrollTop = chatScroll.scrollHeight;
    }

    // 画布：草稿图 = 对象。徽标/定稿挂画布头；错误原文与决策记录贴画布（它们描述的是图，不是聊天）
    if (s.graph === undefined) {
      // 本轮工件不可读/未过验证 → 画布没有可点的节点，选中与声明源一并清掉
      canvasSel = null;
      lastGraph = null;
    }
    const a = s.artifact;
    const headParts: HTMLElement[] = [];
    const bodyParts: HTMLElement[] = [];
    if (!a.present) {
      headParts.push(el('span', { class: 'muted' }, ['草稿图']));
      bodyParts.push(el('div', { class: 'studioCanvasEmpty muted' }, ['尚无图工件——首轮回合完成后出现在这里。']));
    } else if (!a.valid) {
      headParts.push(el('span', { class: 'badge b-red' }, ['静态验证未通过']));
      bodyParts.push(el('pre', { class: 'studioErrors' }, [a.errors ?? '']));
    } else {
      headParts.push(
        el('span', { class: 'badge b-green' }, ['验证通过']),
        el('span', { class: 'mono' }, [a.graphId ?? '']),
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
      headParts.push(finalize);
      if (s.graph !== undefined) {
        lastGraph = s.graph as GraphDoc;
        if (canvasSel !== null && lastGraph.nodes[canvasSel] === undefined) canvasSel = null; // 图更新后节点消失 → 收起选中
        const holder = el('div', { class: 'gsvg-wrap' });
        holder.innerHTML = graphSVG(lastGraph, new Map(), { gates: [], routes: [] }, canvasSel);
        holder.addEventListener('click', (ev) => {
          const hit = (ev.target as Element).closest('g.gnode');
          const name = hit?.getAttribute('data-node') ?? null;
          if (name === null || lastSnap === null) return;
          canvasSel = canvasSel === name ? null : name;
          draw(lastSnap); // 原快照上重绘（选中态随画布重建）
          paintDrawer();
        });
        bodyParts.push(holder);
        headParts.push(el('span', { class: 'muted' }, ['· 点节点看声明']));
      }
      if (a.decision !== undefined) {
        bodyParts.push(
          el('details', { class: 'fold', style: 'margin-top:10px' }, [
            el('summary', { class: 'muted' }, ['构图决策记录']),
            el('pre', { class: 'studioErrors' }, [JSON.stringify(a.decision, null, 2)]),
          ]),
        );
      }
    }
    canvasHead.replaceChildren(...headParts);
    canvasBody.replaceChildren(...bodyParts);
    paintDrawer(); // 每帧同步抽屉（图更新/节点消失即收起）
  }

  /** 节点声明抽屉（与 run 页同壳 .nodeDrawer）：只读呈现该节点的配置声明 */
  function paintDrawer(): void {
    if (canvasSel === null || lastGraph === null || lastGraph.nodes[canvasSel] === undefined) {
      drawer.classList.add('off');
      drawer.replaceChildren();
      return;
    }
    drawer.classList.remove('off');
    const close = el('button', {}, ['关闭']);
    close.addEventListener('click', () => {
      canvasSel = null;
      if (lastSnap !== null) draw(lastSnap);
      paintDrawer();
    });
    const card = nodeDeclCard(lastGraph, canvasSel);
    drawer.replaceChildren(
      el('div', { class: 'head' }, [el('h3', { class: 'mono' }, [canvasSel]), close]),
      ...(card !== null ? [card] : []),
    );
  }

  const onEsc = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || canvasSel === null) return;
    canvasSel = null;
    if (lastSnap !== null) draw(lastSnap);
    paintDrawer();
  };
  window.addEventListener('keydown', onEsc);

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
    window.removeEventListener('keydown', onEsc);
  };
}
