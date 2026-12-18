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
  type PresetSpecView,
} from './api.ts';
import { el, errorBar, keepDetailsOpen, relativeTimeLabel, taskExcerpt } from './util.ts';
import { launchNotice } from './launchCheck.ts';
import { chatRowNode } from './chat.ts';
import { graphSVG } from './graph.ts';
import { loadSpecs, renderNodeInfo } from './nodeinfo.ts';
import { hrefStudio, hrefStudioSession } from './router.ts';
import type { ChatRow } from '../dshsessions.ts';
import { clearStudioDraft, readStudioDraft, saveStudioDraft, studioDraftKey, STUDIO_DRAFT_KEY } from './studioDraft.ts';
import { attachColResize, readPaneWidth } from './colresize.ts';
import type { GraphDoc } from '../../graph/schema.ts';

export function renderStudio(main: HTMLElement, id?: string): (() => void) | undefined {
  return id === undefined ? renderStudioHome(main) : renderStudioSession(main, id);
}

function renderStudioHome(main: HTMLElement): () => void {
  const errBox = el('div', {});
  const listBox = el('div', { class: 'studioList' });
  const message = el('textarea', { placeholder: '想要一张什么样的图？描述任务形态与节点分工（首条消息）' }) as HTMLTextAreaElement;
  // 首条消息草稿（浏览器缓存）：随填随存，切走/刷新/重开回填；确认创建会话后清空
  message.value = readStudioDraft(STUDIO_DRAFT_KEY);
  message.addEventListener('input', () => saveStudioDraft(STUDIO_DRAFT_KEY, message.value));
  const create = el('button', { class: 'primary' }, ['开始构图']);
  let creating = false;
  const env = launchNotice({ studio: true, update: syncCreate });
  function syncCreate(): void {
    create.disabled = creating || env.disabled();
  }
  void env.inspect('');
  // 新建会话面板：与发起 run 面板同一设计语法（layer-2 面板 + 底部动作行），输入框是首要创作面
  const card = el('div', { class: 'studioCreate' }, [
    message,
    env.node,
    el('div', { class: 'studioCreateFoot' }, [create]),
  ]);
  create.addEventListener('click', () => {
    const text = message.value.trim();
    if (text.length === 0) {
      errBox.replaceChildren(errorBar('先写下首条消息'));
      return;
    }
    creating = true;
    syncCreate();
    errBox.replaceChildren(el('div', { class: 'muted' }, ['会话创建中…']));
    void api
      .studioCreate({ message: text })
      .then((r) => {
        clearStudioDraft(STUDIO_DRAFT_KEY);
        location.hash = hrefStudioSession(r.id);
      })
      .catch((e: Error) => {
        creating = false;
        if (env.handle(e)) errBox.replaceChildren();
        else errBox.replaceChildren(errorBar(e.message));
        syncCreate();
      });
  });

  main.append(
    el('div', { class: 'contentHead' }, [el('h1', {}, ['图工坊'])]),
    el(
      'div',
      { class: 'contentScroll' },
      [
        // 居中阅读宽列（与工作台 .dashCol 同语义）：内容不再靠左横贯整屏
        el('div', { class: 'studioHome' }, [
          errBox,
          el('div', { class: 'studioIntro' }, [
            el('h1', {}, ['想设计怎样的流程？']),
            el('p', {}, ['描述任务形态与节点分工。agent 会画出图，并当场用与运行时相同的规则验证。']),
          ]),
          card,
          el('h2', { style: 'margin-top:20px' }, ['会话']),
          listBox,
        ]),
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
  return env.dispose;
}

/**
 * 构图会话聊天呈现（按轮组织成真对话）：会话档多档拼接出的行流里，每轮开头是机械重组的
 * 组装任务行、运行时环境注入行，中间是工具调用与思考过程——全部平铺时每轮都像一段独立
 * 任务记录（「每次都是一个新会话任务」的观感来源）。这里按轮重组：轮标 + 你的消息气泡 +
 * 该轮回复为主流；组装上下文原文、环境注入、工具调用折叠进每轮的「内部过程」（原文全保留
 * 可展开审计，ADR-013 诚实呈现语义不变；无正文思考/用量过程行按 view-session 收敛纪律
 * 不呈现）。无轮次标记的异常档退回逐行平铺（chatRowNode）。
 */
const TURN_MARK_RE = /^（构图会话第 (\d+) 轮/;
const YOU_MARK = '用户消息：';

interface StudioTurn {
  turn?: number;
  start: ChatRow & { kind: 'user' };
  rest: ChatRow[];
}

/** 行流 → 每轮一块：组装任务行（buildTaskText 首行带「构图会话第 N 轮」标记）起轮。 */
function splitStudioTurns(rows: ChatRow[]): { head: ChatRow[]; turns: StudioTurn[] } {
  const head: ChatRow[] = [];
  const turns: StudioTurn[] = [];
  let cur: StudioTurn | undefined;
  for (const r of rows) {
    if (r.kind === 'user' && TURN_MARK_RE.test(r.text)) {
      const m = TURN_MARK_RE.exec(r.text);
      cur = { ...(m !== null ? { turn: Number(m[1]) } : {}), start: r, rest: [] };
      turns.push(cur);
    } else if (cur !== undefined) cur.rest.push(r);
    else head.push(r);
  }
  return { head, turns };
}

/** 组装任务行里的人类消息（buildTaskText 末行「用户消息：…」）。 */
function userWordsOf(start: ChatRow & { kind: 'user' }): string | undefined {
  const you = start.text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith(YOU_MARK))
    .at(-1)?.slice(YOU_MARK.length);
  return you !== undefined && you.length > 0 ? you : undefined;
}

/**
 * 一轮 → 对话节点列（轮标 / 你的消息 / 内部过程折叠 / 回复气泡）。
 * inFlight = 该轮在跑且尚无回复——内部过程默认展开（过程行实时可见），并给出进行中占位。
 */
function studioTurnNodes(
  t: StudioTurn,
  inFlight: boolean,
  applyFold?: (d: HTMLDetailsElement, key: string, defaultOpen?: boolean) => void,
): { nodes: HTMLElement[]; shown: number; folded: number } {
  const you = userWordsOf(t.start);
  const nodes: HTMLElement[] = [];
  if (t.turn !== undefined) nodes.push(el('div', { class: 'studioTurnNo muted' }, [`第 ${t.turn} 轮`]));
  nodes.push(el('div', { class: 'msg user studioTask' }, [el('div', { class: 'studioTaskYou' }, [you ?? t.start.text])]));
  const folds: HTMLElement[] = [];
  const replies: HTMLElement[] = [];
  let folded = 0;
  for (const r of t.rest) {
    if (r.kind === 'assistant' && r.text !== '') {
      replies.push(chatRowNode(r));
      continue;
    }
    folded += 1;
    if (r.kind === 'user') folds.push(el('pre', { class: 'studioErrors' }, [r.text])); // 环境注入等非对话行
    else if (r.kind === 'tool') folds.push(chatRowNode(r));
    else if (r.kind === 'error') folds.push(chatRowNode(r)); // 节点自报错误（组装节点死因原文）随过程折叠，计数不虚
    // 无正文 assistant（纯思考/用量过程行）按收敛纪律不呈现
  }
  // 组装上下文原文作为审计首项（你看到的消息已提炼为主行，原文进折叠）
  if (you !== undefined && t.start.text.length > 0) folds.unshift(el('pre', { class: 'studioErrors' }, [t.start.text]));
  if (folds.length > 0) {
    const label = t.turn !== undefined ? `第 ${t.turn} 轮内部过程` : '内部过程';
    const fold = el('details', { class: 'studioFold' }, [
      el('summary', {}, [`${label}（${folds.length} 条：组装上下文 / 工具调用等）`]),
      ...folds,
    ]);
    applyFold?.(fold, `studio-turn:${t.turn ?? 'head'}`, inFlight);
    nodes.push(fold);
  }
  if (inFlight && replies.length === 0) {
    replies.push(el('div', { class: 'studioPending muted' }, ['本轮回合进行中…']));
  }
  nodes.push(...replies);
  return { nodes, shown: replies.length + 1, folded };
}

/** 全部行 → 对话节点列 + 可见/折叠计数（meta 用）。 */
function buildStudioChat(
  rows: ChatRow[],
  busy: boolean,
  applyFold?: (d: HTMLDetailsElement, key: string, defaultOpen?: boolean) => void,
): { nodes: HTMLElement[]; shown: number; folded: number } {
  const { head, turns } = splitStudioTurns(rows);
  const nodes: HTMLElement[] = [];
  let shown = 0;
  let folded = 0;
  for (const r of head) {
    nodes.push(chatRowNode(r));
    shown += 1;
  }
  turns.forEach((t, i) => {
    const v = studioTurnNodes(
      t,
      busy && i === turns.length - 1 && t.rest.every((r) => !(r.kind === 'assistant' && r.text !== '')),
      applyFold,
    );
    nodes.push(...v.nodes);
    shown += v.shown;
    folded += v.folded;
  });
  return { nodes, shown, folded };
}

// routing-decision 制品（composer node-spec 定义的 schema）的读面：人话渲染，
// 形状不符（非对象/缺关键字段）回落 JSON 原文——审计锚点不丢。
const DECISION_FORM_LABEL: Record<string, string> = {
  'single-node': '单节点图',
  single: '单节点图',
  'builtin-graph': '内置图',
  'composed-graph': '现场构图',
};
// 三维权衡的键名既有中文（node-spec 定稿）也有旧档英文别名，按优先序取
const DECISION_AXIS_KEYS = [
  'token成本', 'tokenCost',
  '失败面', 'failureSurface',
  '归因难度', '归因', 'attribution',
];

function renderDecision(d: unknown): HTMLElement {
  const obj = d as Record<string, unknown>;
  const fallback = (): HTMLElement =>
    el('pre', { class: 'studioErrors' }, [JSON.stringify(d, null, 2)]);
  if (typeof obj !== 'object' || obj === null || typeof obj.form !== 'string') return fallback();
  const nodes: HTMLElement[] = [];
  nodes.push(
    el('div', { class: 'foldLabel' }, [
      '决策形态：',
      el('span', { class: 'mono' }, [DECISION_FORM_LABEL[obj.form] ?? obj.form]),
      ...(typeof obj.graph === 'string' && obj.graph !== ''
        ? ['（图 ', el('span', { class: 'mono' }, [obj.graph]), '）']
        : []),
    ]),
  );
  const rationale = obj.rationale;
  let rationaleRendered = 0;
  if (typeof rationale === 'object' && rationale !== null) {
    nodes.push(el('div', { class: 'foldLabel' }, ['三维权衡（token 成本 × 失败面 × 归因难度）']));
    const r = rationale as Record<string, unknown>;
    const keys = [
      ...DECISION_AXIS_KEYS.filter((k) => typeof r[k] === 'string' && r[k] !== ''),
      ...Object.keys(r).filter((k) => !DECISION_AXIS_KEYS.includes(k)),
    ];
    for (const axis of keys) {
      const text = r[axis];
      if (typeof text !== 'string' || text === '') continue;
      rationaleRendered += 1;
      nodes.push(el('div', { style: 'margin:6px 0 0' }, [el('b', {}, [axis]), '：', text]));
    }
  }
  if (Array.isArray(obj.rejected) && obj.rejected.length > 0) {
    nodes.push(el('div', { class: 'foldLabel' }, ['否决项']));
    for (const rej of obj.rejected) {
      const r = rej as Record<string, unknown>;
      if (typeof r !== 'object' || r === null || typeof r.why !== 'string') continue;
      nodes.push(
        el('div', { style: 'margin:6px 0 0' }, [
          el('b', {}, [typeof r.form === 'string' ? r.form : '（未知形态）']),
          '：',
          r.why,
        ]),
      );
    }
  }
  if (nodes.length === 1 || rationaleRendered === 0) return fallback(); // 实质内容不在 schema 内，回落原文
  return el('div', { style: 'margin-top:6px' }, nodes);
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
  // 下一轮消息草稿（浏览器缓存，按会话各存一份）：随填随存，切走/刷新/重开回填；确认发出后清空
  const draftKey = studioDraftKey(id);
  input.value = readStudioDraft(draftKey);
  input.addEventListener('input', () => saveStudioDraft(draftKey, input.value));
  const send = el('button', { class: 'primary' }, ['发送']);
  chatCol.querySelector('.composerBar')?.append(input, send);
  let busy = false;
  let finalized = '';
  let seenTurns = -1;

  send.addEventListener('click', () => {
    const text = input.value.trim();
    if (text.length === 0 || busy) return;
    send.disabled = true;
    void api
      .studioSend(id, text)
      .then(() => {
        input.value = '';
        clearStudioDraft(draftKey);
      })
      .catch((e: Error) => {
        errBox.replaceChildren(errorBar(e.message));
      })
      .finally(() => {
        send.disabled = busy;
      });
  });

  // 画布主列 + 聊天窄列（发送框贴聊天列底，不随聊天滚动）
  const shell = el('div', { class: 'studioShell' }, [canvasCol, chatCol]);
  // SSE 每帧全量重绘：点开的折叠（内部过程/死因/决策记录）按键记账，跨帧保持展开态
  const applyFold = keepDetailsOpen(shell);
  main.append(
    el('div', { class: 'contentHead' }, [
      headTitle,
      el('span', { class: 'mono muted' }, [id]),
      el('a', { class: 'muted', href: hrefStudio }, ['← 图工坊']),
    ]),
    shell,
  );

  // 右侧聊天列列宽可拖拽（贴左缘，左拉变宽），宽度持久化
  chatCol.append(
    attachColResize({
      target: chatCol,
      apply: (w) => { chatCol.style.width = `${Math.round(w)}px`; },
      edge: 'left',
      storageKey: 'dsh-orchestra:studioChatWidth',
      min: 280,
      max: 640,
      label: '调整聊天列宽度',
    }),
  );
  chatCol.style.width = `${readPaneWidth('dsh-orchestra:studioChatWidth', 400, 280, 640)}px`;

  let alive = true;
  let es: EventSource | undefined;
  // 画布节点契约读面（design §18）：SSE 全量重绘由 lastSnap 回放，选中态/契约数据跨帧保持
  let selNode: string | null = null;
  let specs: PresetSpecView[] | null = null;
  let lastSnap: StudioSnapshot | null = null;
  void loadSpecs().then((s) => {
    specs = s;
    if (alive && lastSnap !== null && selNode !== null) draw(lastSnap);
  });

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
    const chatView = buildStudioChat(s.rows, s.busy, applyFold);
    metaBox.replaceChildren(
      el('div', { class: 'kv' }, [
        el('span', { class: `badge ${s.busy ? 'b-amber' : ''}` }, [s.busy ? '本轮进行中' : '空闲']),
        el('span', { class: 'muted' }, [`${s.turns} 轮 · ${chatView.shown} 条消息`]),
        ...(chatView.folded > 0 ? [el('span', { class: 'muted' }, [`内部过程已折叠（${chatView.folded} 条不显示）`])] : []),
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
              (() => {
                const fold = el('details', {}, [
                  el('summary', { class: 'muted' }, ['死因（stderr）']),
                  el('pre', { class: 'studioErrors' }, [lt.stderr]),
                ]);
                applyFold(fold, 'stderr');
                return fold;
              })(),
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
    chatBox.replaceChildren(...emptyHint, ...chatView.nodes);
    // 新轮次落地（含首帧）→ 滚到聊天末端（最新状态）
    if (s.turns !== seenTurns) {
      seenTurns = s.turns;
      chatScroll.scrollTop = chatScroll.scrollHeight;
    }

    // 画布：草稿图 = 对象。徽标/定稿挂画布头；错误原文与决策记录贴画布（它们描述的是图，不是聊天）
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
        const doc = s.graph as GraphDoc;
        const holder = el('div', { class: 'gsvg-wrap' });
        holder.innerHTML = graphSVG(doc, new Map(), { gates: [], routes: [] }, selNode);
        holder.addEventListener('click', (ev) => {
          const name = (ev.target as Element).closest('g.gnode')?.getAttribute('data-node') ?? null;
          if (name === null || lastSnap === null) return;
          selNode = selNode === name ? null : name; // 再点同节点取消（与 run 图/图库一致）
          draw(lastSnap);
        });
        bodyParts.push(holder);
        bodyParts.push(
          selNode === null
            ? el('div', { class: 'gNodeHint' }, ['点图上的节点，看它能做什么、产出什么。'])
            : renderNodeInfo(doc, selNode, specs),
        );
      }
      if (a.decision !== undefined) {
        const fold = el('details', { class: 'fold', style: 'margin-top:10px' }, [
          el('summary', { class: 'muted' }, ['构图决策记录']),
          renderDecision(a.decision),
        ]);
        applyFold(fold, 'decision');
        bodyParts.push(fold);
      }
    }
    canvasHead.replaceChildren(...headParts);
    canvasBody.replaceChildren(...bodyParts);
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
