import { api, artifactUrl, eventsUrl, type RunDetail, type GraphResp, type ArtifactsResp, type GraphsResp, type PresetSpecView, type ModelEnv } from './api.ts';
import { el, errorBar, phaseClass, splitUsage, fmtDuration, failureKindLabel, truncate, shortRef, statusLabel } from './util.ts';
import { iconElement } from './icon.ts';
import { RunEvents } from './sse.ts';
import { aggregateInsts, graphSVG, type NodeModelTags } from './graph.ts';
import { fmtTokenCap, loadModels, loadSpecs, renderNodeInfo, specOf } from './nodeinfo.ts';
import { runNodeModelTags } from './graphConfig.ts';
import { hrefGraphsId, hrefSession } from './router.ts';
import { renderMarkdown } from './markdown.ts';
import { integrationChips, exitLabels, type ExitKind } from './integration.ts';
import type { Integration } from '../../repo/integration.ts';
import { evidenceRows } from '../../report/evidence.ts';
import type { ChatRow } from '../dshsessions.ts';
import { onRunArchivedChanged, readArchivedRunKeys, runArchiveKey, setRunArchived } from './runArchive.ts';

/** 节点自报错误行（会话档 `turn/end` reason=error 折叠产物） */
export type NodeError = Extract<ChatRow, { kind: 'error' }>;

/**
 * 会话行 → 节点自报错误。runtime 事件对节点失败只记 `kind=crash` + 插件 `reason=error`，
 * 「模型不可达 / 鉴权失败」等原文只存在于节点会话档——run 页据此把死因原文呈现出来。
 */
export function nodeErrorsOf(rows: ChatRow[]): NodeError[] {
  return rows.filter((r): r is NodeError => r.kind === 'error');
}

/** 图片制品（ADR-014 读面补齐）：server 端点按同一扩展名集分派 image/* Content-Type */
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
function isImagePath(p: string): boolean {
  const dot = p.lastIndexOf('.');
  return dot >= 0 && IMAGE_EXT.has(p.slice(dot).toLowerCase());
}

/** 文本制品的 markdown 子集（evidence-pack.md 等）：与会话 assistant 正文同一渲染件，
 *  非 markdown 扩展名仍按原文走 pre（诚实，不猜） */
const MD_EXT = new Set(['.md', '.markdown']);
function isMarkdownPath(p: string): boolean {
  const dot = p.lastIndexOf('.');
  return dot >= 0 && MD_EXT.has(p.slice(dot).toLowerCase());
}
function artifactBody(path: string, text: string): HTMLElement {
  if (!isMarkdownPath(path)) return el('pre', {}, [text]);
  const d = el('div', { class: 'artMd' });
  d.innerHTML = renderMarkdown(text);
  return d;
}

/** SSE / 轮询重建 SVG 时，按固定纪元续接运行中状态点的呼吸相位。 */
const breatheEpoch = performance.now();
function alignBreathe(root: HTMLElement): void {
  for (const dot of root.querySelectorAll('g.gnode.gn-run .gstatus')) {
    const durMs = parseFloat(getComputedStyle(dot).animationDuration) * 1000;
    if (Number.isFinite(durMs) && durMs > 0) {
      (dot as SVGElement).style.animationDelay = `${-((performance.now() - breatheEpoch) % durMs)}ms`;
    }
  }
}

/**
 * `#/p/:slug/r/:id` run 会话（M20 T20.3 起寄宿于壳层内容区）：fold 全量 JSON 的呈现面 +
 * SSE 通知驱动的防抖 refetch（+5s 保险轮询兜底）；终态即停订阅。
 * 布局（D-14 图为中心）：图对全部运行状态打头（正文不按终态特化重排）；节点可点开——
 * 节点注意力卡四区（结论/制品/过程/会话），验证结论（verdict+summary）在卡内上浮；
 * 决策记录/人工门禁/路由为参考细节，收进默认折叠的「细节」组。
 * 图节点可点选 → 右侧抽屉呈现实例明细；节点会话视图 = 刀 2c。
 */
export function renderRun(main: HTMLElement, slug: string, runId: string): () => void {
  const errBox = el('div', {});
  // 已归档提示条（runArchive 呈现层偏好）：run 深链始终可达，但归档后各列表不再出现——
  // 详情页就地给出「已归档」状态与恢复入口，否则归档后在该页面无从找回
  const archBar = el('div', { class: 'runArchBar off' });
  const headTitle = el('h1', { class: 'mono', title: runId }, [runId]);
  const headTask = el('span', { class: 'headTask', title: '' }, []);
  const headGraph = el('span', { class: 'mono headGraph' }, []);
  const headMeta = el('div', { class: 'headMeta' }, [headTask, el('span', { class: 'sep' }, ['·']), headGraph]);
  const headMain = el('div', { class: 'headMain' }, [headTitle, headMeta]);
  const headStatus = el('span', { class: 'headStatus' }, []);
  const headActions = el('span', { class: 'headActions' }, []);
  const headBar = el('div', { class: 'contentHead' }, [headMain, headStatus, headActions]);
  const drawer = el('div', { class: 'nodeDrawer off' });

  // 节点契约卡数据源（preset 契约清单 + 本 home 模型档，会话级缓存）；到达后补绘一次——
  // 图可能已先画过（当时数据未到、无模型标注），统一补一次带标注的幂等重绘（renderGraph innerHTML 幂等）
  let specs: PresetSpecView[] | null = null;
  let models: ModelEnv | null = null;
  void Promise.all([loadSpecs(), loadModels()]).then(([s, m]) => {
    specs = s;
    models = m;
    if (lastD !== null && lastG !== null) {
      renderGraph(lastD, lastG);
      if (selectedNode !== null) renderDrawer(lastD, lastG);
    }
  });

  // 正文区块（各自带 h2 标题——顺序随运行状态重排，见 layout()）
  const metaBox = el('div', { class: 'runMeta' });
  const outcomeBox = el('div', {});
  const graphBox = el('div', { id: 'graph-view' });
  const instsBox = el('div', {});
  const artsBox = el('div', {});
  const reportBody = el('div', {});
  const reportBox = el('details', { class: 'fold' }, [el('summary', {}, ['交付报告']), reportBody]);
  const detailBody = el('div', {});
  const detailFold = el('details', { class: 'fold' }, [el('summary', {}, ['决策与路由细节']), detailBody]);
  const runBody = el('div', { class: 'runBody' }, [errBox, archBar, metaBox, graphBox, instsBox, artsBox, detailFold]);
  const scroll = el('div', { class: 'contentScroll' }, [runBody]);

  main.append(headBar, scroll, drawer);

  let alive = true;
  let inFlight = false;
  let actioning = false; // 动作 POST 在途：refresh 不重绘动作区，防按钮闪回
  let arts: ArtifactsResp | null = null;
  let openedPath: string | null = null;
  let selectedNode: string | null = null; // 刀 2b 选中节点（跨 refresh 持有；再点同节点取消）
  // 抽屉内联查看器（D-14 视觉实测修正）：从抽屉点开的制品在卡内就地展开——
  // 内容出现在视线落点（右栏）内，不再跳正文制品树（那里会被抽屉遮挡，UX 不可接受）
  let dv: { inst: string; path: string; content: string | null } | null = null;
  let lastD: RunDetail | null = null;
  let lastG: GraphResp | null = null;
  let lastLib: GraphsResp | null = null; // 图库清单（「图不可回读」时给同名图跳转）
  // 失败实例的节点自报错误（死因原文）：模型不可达/鉴权失败等只在节点会话档里，run 事件只有
  // kind=crash + 插件 reason=error。按 inst 懒拉一次会话快照并缓存（5s 轮询不重拉）。
  // null = 拉取中；{reason} = 会话档不可用（降级原因）；{errors:[]} = 档可用但无错误原文
  const nodeErrs = new Map<string, { errors: NodeError[] } | { reason: string } | null>();
  let saveGraphNote: string | null = null; // 沉淀动作反馈（refresh 重绘保持）
  // 交付出口三件（ADR-015）：物化 / 本地合并 / 托管 PR——同一目标推导与 spawn 轮询。
  // 本地路径源 = 源仓库即用户工作副本，纯按钮直达；远程源点击后才展开一次输入（localStorage 按项目记住，服务器零状态）
  let syncBusy = false; // 三出口互斥：任一在途即全部置灰
  let runningExit: ExitKind | null = null; // 在途动作归属（按钮进行中文案用它区分，不再三钮同变"…"）
  let sourceInto: string | null = null; // 本地路径源的 origin（source 端点异步到达）
  let sourceKind: 'url' | 'local' | 'empty' | null = null; // 项目源形态（ADR-022：URL 源 pr 免副本直达）
  // 交付出口反馈条（正文顶部，成功/停摆/失败同位）：状态点 + 一行摘要 + 折叠原文 + 可关闭。
  // 舒适纪律 = 成功轻声（绿点 muted 一行不打扰）、停摆/失败才提高存在感（琥珀/红左边线）、原文永不默认展开
  const exitNoteBox = el('div', {});
  let exitNote: { kind: ExitKind; status: 'ok' | 'halt' | 'error'; summary: string; output: string } | null = null;
  const remoteBox = el('span', {}); // 远程源的展开输入（点交付出口按钮才出现）
  // 集成状态行（收口后迭代）：delivered 才有 mainline 可查——惰性拉一次（5s 轮询不重拉），
  // 交付出口动作完成后重拉对账；工作副本路径与动作面同一来源（客户端按项目记住，服务端零记忆）
  let integrationData: Integration | null = null;
  let integrationLoaded = false;
  let integrationError: string | null = null;
  // 交付出口随 --into 副本有无 origin 分流（ADR-018）：有 origin = PR 工作流形态（merge 钮改测试
  // 集成语义、无 ▾ 分支清单——合入方向恒 main → run 分支）；无 origin/未探测 = 纯本地形态现状不变。
  // 探测失败（路径不存在/非 git 仓）诚实降级无 origin 形态呈现，CLI 侧自检兜底。文案单源 = exitLabels
  let intoOrigin: boolean | null = null;
  let probedInto: string | null | undefined = undefined; // undefined = 未探测过；同路径不重探
  let exitProbeSeq = 0; // 路径连续变更时的探测竞态防抖：旧响应不覆盖新探测
  let pendingExit: ExitKind = 'fetch'; // 远程源展开输入时记住是哪个出口要的目标
  // 合并拆分钮的选择状态（仅无 origin 纯本地形态存在）：▾ 选合入目标分支（缺省 main，ADR-015 二轮）——
  // 有 origin 测试集成形态动作恒定（检出 run 分支并合入 main，无可选项，▾ 隐藏）
  let mergeTarget = 'main';
  let mergeListOpen = false;
  let mergeBranches: string[] | null = null; // 惰性加载（GET branches）
  const mergeSplit = el('span', { class: 'exitSplit' });
  void api
    .source(slug)
    .then((s) => {
      sourceKind = s.kind;
      sourceInto = s.intoDefault ?? null;
      probeExitMode(); // intoDefault 出现可能改变同步目标 → 重探出口形态
      // 按钮可用性取决于 target 是否可推导——source 到达后刷新一次头部动作区
      if (!syncBusy && lastD !== null && lastD.terminal?.status === 'delivered') renderHead(lastD);
    })
    .catch(() => {}); // 源信息不可得 → 远程源路径：点击按钮后手填一次

  function syncTarget(): string | null {
    const saved = localStorage.getItem(`dsh-orchestra:fetchInto:${slug}`);
    if (saved !== null && saved.length > 0) return saved;
    return sourceInto;
  }

  /** merge 出口形态探测（ADR-018）：对同步目标只读探测一次（有无 origin），路径变更后重探；
   *  服务器零状态（GET exit-mode）。到达后重绘头部动作区与集成状态行（按钮文案与徽章分组随形态）。 */
  function probeExitMode(): void {
    const into = syncTarget();
    if (probedInto === into) return;
    probedInto = into;
    const seq = ++exitProbeSeq;
    if (into === null) {
      intoOrigin = null;
      return;
    }
    void api
      .exitMode(slug, into)
      .then((r) => {
        if (seq !== exitProbeSeq) return;
        intoOrigin = r.intoOrigin;
        if (!syncBusy && lastD !== null && lastD.terminal?.status === 'delivered') {
          renderHead(lastD);
          renderMeta(lastD, lastG);
        }
      })
      .catch(() => {
        if (seq !== exitProbeSeq) return;
        intoOrigin = false;
        if (!syncBusy && lastD !== null && lastD.terminal?.status === 'delivered') {
          renderHead(lastD);
          renderMeta(lastD, lastG);
        }
      });
  }

  /** 远程源的一次性输入（无常驻输入框）：确认即记住，下次回到纯按钮 */
  function showRemoteInput(): void {
    const inp = el('input', {
      type: 'text',
      placeholder: '本地工作副本路径（填一次，按项目记住）',
      class: 'syncInto mono',
    }) as HTMLInputElement;
    const go = el('button', { class: 'primary' }, ['执行']);
    go.addEventListener('click', () => {
      const v = inp.value.trim();
      if (v.length === 0) return;
      localStorage.setItem(`dsh-orchestra:fetchInto:${slug}`, v);
      remoteBox.replaceChildren();
      void doExit(pendingExit, v);
    });
    remoteBox.replaceChildren(inp, go);
    if (lastD !== null) renderHead(lastD);
    inp.focus();
  }

  /** 反馈条渲染：状态点 + 摘要 + 折叠 CLI 原文 + 关闭。空态无占位（不打扰）。 */
  function renderExitNote(): void {
    if (exitNote === null) {
      exitNoteBox.replaceChildren();
      return;
    }
    const cls = exitNote.status === 'ok' ? '' : exitNote.status === 'halt' ? ' e-halt' : ' e-error';
    const box = el('div', { class: `exitNote${cls}` }, [
      el('span', { class: 'exitNoteDot' }),
      el('span', { class: 'exitNoteSummary' }, [`${exitLabels(intoOrigin).label[exitNote.kind]}：${exitNote.summary}`]),
      el('details', {}, [
        el('summary', {}, ['CLI 输出']),
        el('pre', {}, [exitNote.output]),
      ]),
    ]) as HTMLElement;
    const close = el('button', { class: 'exitNoteClose', title: '关闭反馈条' }, ['×']);
    close.addEventListener('click', () => {
      exitNote = null;
      renderExitNote();
    });
    box.append(close);
    exitNoteBox.replaceChildren(box);
  }

  /** 交付出口动作（ADR-015）：spawn CLI（fetch 物化 / merge 合入目标分支 / pr 推送开 PR），
   *  轮询子进程退出即结果；结果进正文反馈条（成功轻声、停摆/失败带指引），不在动作行内。
   *  into = null 仅 pr + URL 源（ADR-022 镜像直推）；fetch/merge 真需要本地路径，null 即拒绝。 */
  function doExit(kind: ExitKind, into: string | null, branch?: string): void {
    syncBusy = true;
    runningExit = kind;
    if (lastD !== null) renderHead(lastD);
    const call =
      kind === 'fetch' || kind === 'merge'
        ? into === null
          ? Promise.reject(new Error('缺少本地工作副本路径'))
          : kind === 'fetch'
            ? api.fetchInto(slug, runId, into)
            : api.mergeInto(slug, runId, into, branch)
        : into === null
          ? api.prDirect(slug, runId)
          : api.prInto(slug, runId, into);
    void call
      .then(async ({ pid }) => {
        // 终态 run 无事件驱动刷新，轮询子进程退出即结果（pr 含网络给足 120s，超时如实交代）
        const deadline = Date.now() + (kind === 'pr' ? 120_000 : 30_000);
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          const rec = await api.spawnStatus(pid).catch(() => null);
          if (rec === null) {
            syncBusy = false;
            runningExit = null;
            exitNote = { kind, status: 'error', summary: 'spawn 记录不可查（server 已重启？）——稍后在本地 git log 确认结果', output: '' };
            renderExitNote();
            if (lastD !== null) renderHead(lastD);
            return;
          }
          if (!rec.exited) {
            if (Date.now() <= deadline) continue;
            syncBusy = false;
            runningExit = null;
            exitNote = { kind, status: 'error', summary: '仍在执行（超时）——完成后在本地 git log / gh 确认结果', output: rec.output.trim() };
            renderExitNote();
            if (lastD !== null) renderHead(lastD);
            return;
          }
          syncBusy = false;
          runningExit = null;
          const out = rec.output.trim();
          // ADR-018：测试集成形态的 merge 成功收尾带一句引导（main 只由 PR 合入写一次，本地只快进——不产生第二次合并）
          const mergeNext =
            kind === 'merge' && intoOrigin === true && rec.code === 0
              ? ' 测试通过后推送并开 PR——main 只由 PR 合入写入这一次，本地 main 用 git pull --ff-only 快进更新'
              : '';
          exitNote =
            rec.code === 0
              ? { kind, status: 'ok', summary: `${out.split('\n')[0] ?? '完成'}${mergeNext}`, output: out }
              : rec.code === 1
                ? { kind, status: 'halt', summary: out.split('\n')[0] ?? '停摆——展开 CLI 输出看手工指引', output: out }
                : { kind, status: 'error', summary: `失败（退出码 ${rec.code ?? '?'}）`, output: out };
          renderExitNote();
          if (lastD !== null) renderHead(lastD);
          loadIntegration(); // 动作落地即重拉集成状态行（合入/推送/PR 可能已变）
          return;
        }
      })
      .catch((e: Error) => {
        syncBusy = false;
        runningExit = null;
        exitNote = { kind, status: 'error', summary: e.message, output: '' };
        renderExitNote();
        if (lastD !== null) renderHead(lastD);
      });
  }

  /** 集成状态行取数：工作副本路径与合入目标随交付出口动作面（填过就有本地视角） */
  function loadIntegration(): void {
    integrationData = null;
    integrationError = null;
    void api
      .integration(slug, runId, syncTarget() ?? undefined, mergeTarget)
      .then((r) => {
        integrationData = r;
        if (lastD !== null) renderMeta(lastD, lastG);
      })
      .catch((e: Error) => {
        integrationError = e.message;
        if (lastD !== null) renderMeta(lastD, lastG);
      });
  }

  const events = new RunEvents(eventsUrl(slug, runId), () => void refresh());
  const guard = setInterval(() => void refresh(), 5_000);

  graphBox.addEventListener('click', (ev) => {
    const hit = (ev.target as Element).closest('g.gnode');
    const name = hit?.getAttribute('data-node') ?? null;
    if (name === null || lastD === null) return;
    if (name !== selectedNode) dv = null; // 换节点即弃置抽屉内查看器
    selectedNode = selectedNode === name ? null : name;
    renderGraph(lastD, lastG);
    renderDrawer(lastD, lastG);
    if (selectedNode !== null) revealNode(selectedNode);
  });
  /** 图点击选中后，节点抽屉（fixed，420px）盖住内容列右缘——图在 .gsvg-wrap 里横向滚到把刚点的节点
   *  放进「未被抽屉盖住的可见区」中线（只跟点击走；轮询重绘不滚，不打断用户正在看的别处）。
   *  等一帧让抽屉先落位；可见区按抽屉实际宽度算。 */
  function revealNode(name: string): void {
    requestAnimationFrame(() => {
      const wrap = graphBox.querySelector<HTMLElement>('.gsvg-wrap');
      const node = wrap?.querySelector<SVGElement>(`g.gnode[data-node="${CSS.escape(name)}"]`);
      if (wrap === null || wrap === undefined || node === null || node === undefined) return;
      const wr = wrap.getBoundingClientRect();
      const nr = node.getBoundingClientRect();
      const drawer = document.querySelector<HTMLElement>('.nodeDrawer:not(.off)');
      const covered = drawer === null ? 0 : Math.max(0, wr.right - drawer.getBoundingClientRect().left);
      const visibleMid = (Math.max(wr.left, 0) + (wr.right - covered)) / 2;
      wrap.scrollLeft += nr.left + nr.width / 2 - visibleMid;
    });
  }
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || selectedNode === null || lastD === null) return;
    selectedNode = null;
    dv = null;
    renderGraph(lastD, lastG);
    renderDrawer(lastD, lastG);
  };
  window.addEventListener('keydown', onKey);

  /** 已上屏的正文区块序（layout 稳定性判据）：区块元素恒为同一组引用，序不变即不换位 */
  let laidOut: HTMLElement[] | null = null;

  /** 正文布局（D-14：图对全部运行状态打头，正文不按终态特化重排）：
   *  failed 保留终态横幅（why/mainline 是 run 级事实）；报告仅终态呈现（运行中随事件增长，呈现无锚）。 */
  function layout(d: RunDetail): void {
    const failed = d.terminal !== null && d.terminal.status === 'failed';
    const order: HTMLElement[] = [
      metaBox,
      ...(failed ? [outcomeBox] : [exitNoteBox]),
      graphBox,
      instsBox,
      artsBox,
      ...(d.terminal !== null ? [reportBox] : []),
      detailFold,
    ];
    // 整树换位（终态进出时顺序变化）会带走滚动容器的阅读位置——先记后还；
    // 序未变（周期刷新的常态）不做换位：detach/重挂会清掉制品查看器等内滚元素的 scrollTop，
    // 且发生在 drawArts 的「先记后还」之前，读面表现为阅读位置每隔一个刷新周期被拨回顶部。
    const same = laidOut !== null && laidOut.length === order.length && laidOut.every((b, k) => b === order[k]);
    if (same) return;
    // 真要换位（终态进出）：内滚查看器的 scrollTop 会在 detach 时丢——先寄存，drawArts 重建后回还
    const prevBody = viewerHost?.querySelector('pre, .artMd');
    if (prevBody instanceof HTMLElement) stashedViewerTop = prevBody.scrollTop;
    const top = scroll.scrollTop;
    scroll.replaceChildren(errBox, archBar, ...order);
    scroll.scrollTop = top;
    // 换位重挂后立即回还查看器内滚位置（终态进出只有一次，但避免 drawArts 异步重建前的一帧跳顶）
    if (stashedViewerTop !== null && stashedViewerTop > 0) {
      const pb = viewerHost?.querySelector('pre, .artMd');
      if (pb instanceof HTMLElement) pb.scrollTop = stashedViewerTop;
    }
    laidOut = order;
  }

  /** M21：采纳图沉淀入注册处（spawn CLI graphs save，幂等；202 = 子进程已起） */
  function saveGraphBtn(): HTMLElement {
    const btn = el('button', {}, [saveGraphNote === 'busy' ? '沉淀中…' : '沉淀入图库']);
    if (saveGraphNote === 'busy') btn.disabled = true;
    btn.addEventListener('click', () => {
      saveGraphNote = 'busy';
      renderMeta(lastD!, lastG);
      void api
        .saveGraph(slug, runId)
        .then(() => {
          saveGraphNote = '已触发沉淀（graphs save 子进程，幂等）——稍后图库可见';
          if (lastD !== null) renderMeta(lastD, lastG);
        })
        .catch((e: Error) => {
          saveGraphNote = `沉淀失败：${e.message}`;
          if (lastD !== null) renderMeta(lastD, lastG);
        });
    });
    return btn;
  }

  /** 交付出口三钮（ADR-015）：同步到本地（物化）/ 合并进本地（--no-ff 进检出分支）/ 推送并开 PR。
   *  三钮同权重统一样式（merge/pr 自带物化，fetch 是「仅取分支」的独立出口，无主次之分）；
   *  在途动作在自己的按钮上显示进行中文案（其余置灰保持原标签），结果一律进正文反馈条——按钮不是状态显示器。
  /** 合并拆分钮（ADR-015 二轮修订 + ADR-018 分流）：语义随形态——
   *  无 origin 纯本地形态：主体「合并进 <目标>」+ ▾ 改合入目标（缺省 main，渐进披露）。
   *  有 origin 测试集成形态：单钮「检出测试分支」，动作恒定（检出 run 分支并把 main 合进来，
   *  main 零写入）无可选项——非 main 集成来源会把外来提交带进后续 PR（污染交付），不提供；
   *  点击不传 branch，分流在 CLI 与呈现层，路由参数形态不变。 */
  function renderMergeSplit(): void {
    const ready = syncTarget() !== null;
    const running = runningExit === 'merge';
    const testing = intoOrigin === true;
    const labels = exitLabels(intoOrigin);
    const body = el(
      'button',
      {
        ...(syncBusy && !running
          ? { title: '有交付动作在途' }
          : ready
            ? testing
              ? { title: '检出 run 分支并把 main 合进来（main 不会被写入）；测试通过后推送并开 PR' }
              : {}
            : { title: '选择本地工作副本（填一次，按项目记住）' }),
      },
      [running ? labels.pending.merge : testing ? labels.label.merge : `合并进 ${mergeTarget}`],
    );
    if (syncBusy) body.disabled = true;
    body.addEventListener('click', () => {
      if (syncBusy) return;
      const into = syncTarget();
      if (into === null) {
        pendingExit = 'merge';
        showRemoteInput();
        return;
      }
      if (testing) {
        doExit('merge', into); // 测试集成形态不传 branch（CLI 侧按有无 origin 分流）
        return;
      }
      void doExit('merge', into, mergeTarget);
    });
    if (testing) {
      mergeSplit.replaceChildren(body);
      return;
    }
    const caret = el('button', { class: 'exitCaret', title: '选择目标分支' }, ['▾']);
    if (syncBusy) caret.disabled = true;
    caret.addEventListener('click', () => {
      mergeListOpen = !mergeListOpen;
      if (mergeListOpen && mergeBranches === null) {
        void api
          .branches(slug)
          .then((r) => {
            mergeBranches = r.branches;
            renderMergeSplit();
          })
          .catch(() => {
            mergeBranches = [];
            renderMergeSplit();
          });
      }
      renderMergeSplit();
    });
    mergeSplit.replaceChildren(body, caret);
    if (mergeListOpen) {
      const list = el('span', { class: 'exitList' });
      const items = mergeBranches ?? [];
      for (const b of items) {
        const item = el('button', { class: `exitBranch${b === mergeTarget ? ' cur' : ''}` }, [b]);
        item.addEventListener('click', () => {
          mergeTarget = b;
          mergeListOpen = false;
          renderMergeSplit();
        });
        list.append(item);
      }
      if (items.length === 0) list.append(el('span', { class: 'exitBranchEmpty muted' }, ['分支清单不可得']));
      mergeSplit.append(list);
    }
  }

  /** 交付出口三钮（ADR-015）：同步到本地（物化）/ 合并进本地（合入目标分支，缺省 main）/ 推送并开 PR。
   *  三钮同权重统一样式；在途动作在自己的按钮上显示进行中文案（其余按钮保持原标签）。
   *  本地源纯按钮直达源仓库；远程源点击展开一次输入。结果一律进正文反馈条，按钮不是状态显示器。
   *  URL 源项目的 pr 钮不问路径直达（ADR-022 镜像直推——推送目标 = 镜像 origin 即托管仓）。 */
  function exitBtn(kind: ExitKind): HTMLElement {
    const urlDirect = kind === 'pr' && sourceKind === 'url';
    const ready = urlDirect || syncTarget() !== null;
    const running = runningExit === kind;
    const { label, pending } = exitLabels(intoOrigin);
    const btn = el(
      'button',
      {
        ...(syncBusy && !running ? { title: '有交付动作在途' } : ready ? {} : { title: '选择本地工作副本（填一次，按项目记住）' }),
      },
      [running ? pending[kind] : ready ? label[kind] : `${label[kind]}…`],
    );
    if (syncBusy) btn.disabled = true;
    btn.addEventListener('click', () => {
      if (syncBusy) return;
      if (urlDirect) {
        void doExit('pr', null);
        return;
      }
      const into = syncTarget();
      if (into === null) {
        pendingExit = kind;
        showRemoteInput();
        return;
      }
      void doExit(kind, into);
    });
    return btn;
  }

  /** 交付报告折叠块：仅终态入 layout；展开时惰性拉取，终态稳定后不重取 */
  function renderReport(d: RunDetail): void {
    if (d.terminal === null) {
      reportBox.dataset.loaded = '0';
      return;
    }
    reportBox.replaceChildren(
      el('summary', {}, [
        '交付报告',
        el('span', { class: 'muted' }, [`mainline · 节点时间线 · 制品溯源 · token 成本${d.terminal.status === 'failed' ? ' · 失败归因' : ''}`]),
      ]),
      reportBody,
    );
  }
  reportBox.addEventListener('toggle', () => {
    if (!reportBox.open || reportBox.dataset.loaded === '1') return;
    void api
      .report(slug, runId)
      .then(({ report }) => {
        reportBox.dataset.loaded = '1';
        reportBody.replaceChildren(el('pre', {}, [report]));
      })
      .catch((e: Error) => {
        reportBody.replaceChildren(errorBar(e.message));
      });
  });

  /** 已归档提示条：归档集合命中 = 提示 + 就地恢复；恢复/归档事件到达即重绘 */
  function renderArchBar(): void {
    if (!readArchivedRunKeys().has(runArchiveKey(slug, runId))) {
      archBar.classList.add('off');
      archBar.replaceChildren();
      return;
    }
    const restore = el('button', { class: 'primary', type: 'button' }, ['恢复']) as HTMLButtonElement;
    restore.addEventListener('click', () => setRunArchived(slug, runId, false));
    archBar.classList.remove('off');
    archBar.replaceChildren(
      el('span', { class: 'badge b-blue' }, ['已归档']),
      el('span', { class: 'muted' }, ['该任务已从任务列表隐藏（数据与深链保留）']),
      restore,
    );
  }

  function renderHead(d: RunDetail): void {
    // 标题锚点 = run id（任务文本变长且将多模态，不作标题）；任务以旁注常显在头行，全文在正文引言块
    const task = d.run?.task ?? '';
    if (task.length > 0) {
      headTask.textContent = truncate(task, 60);
      headTask.title = task;
      headTask.hidden = false;
    } else {
      headTask.textContent = '';
      headTask.title = '';
      headTask.hidden = true;
    }
    headGraph.textContent = d.summary.graph;
    headGraph.title = d.summary.graph;
    // 一颗状态 pill 说清：等门禁时「等待确认」就是状态本身（interrupted 是内部枚举，不与它并列）
    headStatus.replaceChildren(
      el('span', {
        class: `badge ${d.summary.awaitingGate ? 'b-amber' : phaseClass(d.summary.status)}`,
        title: d.summary.awaitingGate ? `${d.summary.status} · 等待人工门禁确认` : d.summary.status,
      }, [statusLabel(d.summary.status, d.summary.awaitingGate)]),
    );
    renderHeadActions(d);
  }

  /** 动作常驻内容头（等门禁时不用滚就能拍板）；动作错误落 errBox。
   *  delivered 的动作 = 交付出口三钮（物化 / 合并进本地 / 推送并开 PR）——只放按钮不放结果文本
   *  （结果进正文反馈条，动作行不因反馈变宽）；本地源零输入纯按钮，远程源点击后才展开一次输入。 */
  function renderHeadActions(d: RunDetail): void {
    if (d.terminal !== null) {
      if (d.terminal.status === 'delivered') {
        probeExitMode(); // 出口钮渲染时对同步目标探测一次（路径变更后重探；ADR-018）
        renderMergeSplit();
        // pr 出口需要远程：无 origin 纯本地形态不出现死按钮（探测未知时仍呈现，探测到达即归位）；
        // URL 源项目 pr 走镜像直推（ADR-022）不依赖本地副本——探测结论不折损该钮
        headActions.replaceChildren(
          exitBtn('fetch'),
          mergeSplit,
          ...(intoOrigin === false && sourceKind !== 'url' ? [] : [exitBtn('pr')]),
          remoteBox,
        );
        return;
      }
      headActions.replaceChildren();
      return;
    }
    if (actioning) {
      headActions.replaceChildren(el('span', { class: 'muted' }, ['已触发 CLI 子进程——事件到达后自动刷新']));
      return;
    }
    const fire = (buttons: HTMLElement[], run: () => Promise<unknown>): void => {
      actioning = true;
      for (const b of buttons) b.disabled = true;
      void run()
        .then(() => {
          actioning = false;
          renderHeadActions(d);
          void refresh();
        })
        .catch((e: Error) => {
          actioning = false;
          errBox.replaceChildren(errorBar(e.message));
          renderHeadActions(d);
        });
    };
    if (d.summary.awaitingGate) {
      const pass = el('button', { class: 'primary' }, ['放行']);
      const abort = el('button', { class: 'danger' }, ['放弃']);
      pass.addEventListener('click', () => fire([pass, abort], () => api.confirm(slug, runId, false)));
      abort.addEventListener('click', () => fire([pass, abort], () => api.confirm(slug, runId, true)));
      headActions.replaceChildren(pass, abort);
    } else if (d.summary.status === 'stopped' || d.summary.status === 'stopped-unknown') {
      // 已不在执行（stop/崩溃遗留同形）：无 supervisor 可停，只留续跑入口
      const resume = el('button', {}, ['恢复']);
      resume.addEventListener('click', () => fire([resume], () => api.resume(slug, runId)));
      headActions.replaceChildren(resume);
    } else {
      // 停止（§6.12）：SIGINT 转发 = Ctrl+C 同语义——web 发起的 run 无终端，这是唯一中断入口；
      // run 驻留非终态，之后 resume 续跑或（门禁/放弃路径）处置。resume 对在跑 run 会被 run 锁
      // 诚实拒绝（提示带 supervisor pid）——按钮并存，行为由锁守门
      const stop = el('button', { class: 'danger' }, ['停止']);
      const resume = el('button', {}, ['恢复']);
      stop.addEventListener('click', () => fire([stop, resume], () => api.stop(slug, runId)));
      resume.addEventListener('click', () => fire([stop, resume], () => api.resume(slug, runId)));
      headActions.replaceChildren(stop, resume);
    }
  }

  function renderMeta(d: RunDetail, g: GraphResp | null): void {
    // done/total 是终态实例数；「完成」与失败态并存会自相矛盾——按失败数如实计数
    const failed = d.insts.filter((i) => i.phase === 'failed').length;
    const usage = splitUsage(d.tokens.total);
    const notes: string[] = [];
    if (d.summary.awaitingGate) notes.push('停在人工门禁：右上角「放行」续跑下游，「放弃」则下游取消');
    else if (d.summary.status === 'stopped' || d.summary.status === 'stopped-unknown')
      notes.push('run 已停止（supervisor 不在执行，被终止的实例待收敛）——resume 续跑或 confirm --abort 放弃');

    const stat = (k: string, v: string, opts: { mono?: boolean; title?: string } = {}): HTMLElement =>
      el('div', { class: 'summaryCell', ...(opts.title !== undefined ? { title: opts.title } : {}) }, [
        el('div', { class: 'k' }, [k]),
        el('div', { class: `v${opts.mono === true ? ' mono' : ''}` }, [v]),
      ]);
    const summary = el('div', { class: 'summaryGrid' }, [
      stat('实例', `${d.summary.done}/${d.summary.total}${failed > 0 ? ` · ${failed} 失败` : ''}`),
      stat('时长', fmtDuration(d.durationS)),
      stat(
        'token',
        usage.total,
        { mono: true, title: `${d.tokens.covered}/${d.tokens.of} 实例上报用量 · ${usage.parts.map((p) => `${p.label} ${p.value}`).join(' · ') || '无细分'}` },
      ),
      stat('图', g?.graphId ?? d.summary.graph, { mono: true, title: '本次 run 的执行图' }),
    ]);
    // 孤儿实例在任何状态下都要说清是什么、怎么办（终态失败时同样可能遗留未收敛实例）
    if (d.orphans.length > 0) notes.push(`${d.orphans.length} 个实例进程已退出但状态未收敛——resume 重放处理`);
    const noteBox =
      notes.length > 0
        ? el('div', { class: 'runConclusion' }, [
            ...(d.orphans.length > 0 ? [el('span', { class: 'badge b-red' }, ['孤儿实例'])] : []),
            ...notes.map((n) => el('span', {}, [n])),
          ])
        : null;
    // 结论 / 集成 / 采纳：同属「这次 run 落在哪」，合为一张状态卡（行 = 标签 + 内容），
    // 不再散成三行 kv；失败终态走 outcomeBox 置顶（见 layout），此处只收非失败终态
    const statusRows: HTMLElement[] = [];
    if (d.terminal !== null && d.terminal.status !== 'failed') {
      statusRows.push(
        el('div', { class: 'statusRow' }, [
          el('span', { class: 'slabel' }, ['结论']),
          el('div', { class: 'sbody' }, [
            el('span', { class: `badge ${phaseClass(d.terminal.status)}`, title: `终态 ${d.terminal.status}` }, [statusLabel(d.terminal.status)]),
            el('span', { class: 'swhy' }, [d.terminal.why]),
            ...(d.terminal.mainline !== undefined
              ? [
                  el('span', { class: 'smain mono', title: `交付制品所在的 git 引用：${d.terminal.mainline}` }, [
                    iconElement('branch', 'icon icon-sm'),
                    shortRef(d.terminal.mainline),
                  ]),
                ]
              : []),
          ]),
        ]),
      );
    }
    // 集成状态行（收口后迭代）：紧随终态——交付后用户第一问「进 main 没、推没推、PR 咋样」；
    // 徽章即状态面（结果态不上按钮），判定来源与失败原因走 title 悬停
    if (d.terminal !== null && d.terminal.status === 'delivered') {
      if (!integrationLoaded) {
        integrationLoaded = true;
        loadIntegration();
      }
      const chips =
        integrationData !== null
          ? integrationChips(integrationData, intoOrigin).map((c) =>
              c.href !== undefined
                ? el('a', { class: `badge ${c.cls}`, href: c.href, title: c.title, target: '_blank', rel: 'noreferrer' }, [c.label])
                : el('span', { class: `badge ${c.cls}`, title: c.title }, [c.label]),
            )
          : [
              el('span', { class: 'muted' }, [
                integrationError !== null ? `集成状态不可得：${integrationError}` : '集成状态查询中…',
              ]),
            ];
      statusRows.push(el('div', { class: 'statusRow' }, [el('span', { class: 'slabel' }, ['集成']), el('div', { class: 'sbody' }, chips)]));
    }
    if (d.adopted !== null) {
      statusRows.push(
        el('div', { class: 'statusRow' }, [
          el('span', { class: 'slabel' }, ['采纳']),
          el('div', { class: 'sbody' }, [
            el('span', { class: 'muted' }, [`采纳切换：${d.adopted.graph}（来自 ${d.adopted.inst} 的图制品）`]),
            saveGraphBtn(),
            ...(saveGraphNote !== null ? [el('span', { class: 'muted' }, [saveGraphNote])] : []),
          ]),
        ]),
      );
    }
    const statusPanel = statusRows.length > 0 ? el('div', { class: 'statusPanel' }, statusRows) : null;
    // 任务引言块（run 的意图常显打头——用户进 run 页第一问是「这个 run 在做什么」；默认展开展示全文）
    const taskLead =
      d.run?.task !== undefined && d.run.task.length > 0
        ? el('div', { class: 'taskBlock' }, [
            el('div', { class: 'taskBlockLabel' }, ['任务']),
            el('div', { class: 'task-quote' }, [d.run.task]),
          ])
        : el('div', { class: 'muted' }, ['（旧日志无任务记录）']);
    metaBox.replaceChildren(
      taskLead,
      summary,
      ...(noteBox !== null ? [noteBox] : []),
      ...(statusPanel !== null ? [statusPanel] : []),
    );
  }

  /** 失败实例的节点自报错误：按 inst 懒拉一次会话档快照（缓存；未拉过才发请求） */
  function ensureNodeErrors(d: RunDetail): void {
    for (const i of d.insts) {
      if (i.phase !== 'failed' || nodeErrs.has(i.inst)) continue;
      nodeErrs.set(i.inst, null);
      void api
        .session(slug, runId, i.inst)
        .then((s) => {
          nodeErrs.set(i.inst, s.available ? { errors: nodeErrorsOf(s.rows) } : { reason: s.reason });
          redrawErrSurfaces();
        })
        .catch((e: Error) => {
          nodeErrs.set(i.inst, { reason: e.message });
          redrawErrSurfaces();
        });
    }
  }

  /** 节点错误到达后的定点补绘（失败块与节点抽屉；其余区块不受影响） */
  function redrawErrSurfaces(): void {
    if (!alive || lastD === null) return;
    renderOutcome(lastD);
    renderDrawer(lastD, lastG);
  }

  /** 一条节点自报错误行：实例 + 错误码 + 原文 + 会话档入口 */
  function nodeErrLine(inst: string, e: NodeError): HTMLElement {
    return el('div', { class: 'kv nodeErr' }, [
      el('span', { class: 'mono' }, [inst]),
      ...(e.code !== undefined ? [el('span', { class: 'badge b-red' }, [e.code])] : []),
      el('span', { class: 'errText' }, [e.text]),
      el('a', { class: 'muted', href: hrefSession(slug, runId, inst) }, ['会话 →']),
    ]);
  }

  /** 实例卡里的节点自报错误行（无原文 = 无行，卡不噪音） */
  function instNodeErrLines(inst: string): HTMLElement[] {
    const st = nodeErrs.get(inst);
    if (st === undefined || st === null || !('errors' in st)) return [];
    return st.errors.map((e) =>
      el('div', { class: 'kv nodeErr' }, [
        el('span', { class: 'muted' }, ['节点自报错误：']),
        ...(e.code !== undefined ? [el('span', { class: 'badge b-red' }, [e.code])] : []),
        el('span', { class: 'errText' }, [e.text]),
      ]),
    );
  }

  /** 失败实例里读到的节点自报错误行（无原文 = 空数组，不占位不噪音） */
  function nodeErrBlock(d: RunDetail): HTMLElement[] {
    const lines: HTMLElement[] = [];
    for (const i of d.insts) {
      if (i.phase !== 'failed') continue;
      const st = nodeErrs.get(i.inst);
      if (st === undefined || st === null || !('errors' in st)) continue;
      for (const e of st.errors) lines.push(nodeErrLine(i.inst, e));
    }
    if (lines.length === 0) return [];
    return [
      el('div', { class: 'nodeErrHead', title: '节点内 dsh 会话档的 turn/end 错误原文；页面上的「进程崩溃」只是 runtime 的归因类别' }, [
        '节点自报错误（节点内 dsh 会话档原文——runtime 的「进程崩溃」只是归因类别）',
      ]),
      ...lines,
    ];
  }

  /** 失败终态的死因块（layout 置顶：失败时它是唯一对象） */
  function renderOutcome(d: RunDetail): void {
    if (d.terminal === null || d.terminal.status !== 'failed') {
      outcomeBox.replaceChildren();
      return;
    }
    outcomeBox.replaceChildren(
      el('div', { class: 'outcomeFailed' }, [
        el('div', { class: 'kv' }, [
          el('span', { class: 'badge b-red', title: `终态 ${d.terminal.status}` }, [statusLabel(d.terminal.status)]),
          el('span', {}, [d.terminal.why]),
        ]),
        ...(d.terminal.mainline !== undefined
          ? [el('div', { class: 'mono muted', style: 'margin-top:6px', title: d.terminal.mainline }, [shortRef(d.terminal.mainline)])]
          : []),
        ...nodeErrBlock(d),
      ]),
    );
  }

  function renderGraph(d: RunDetail, g: GraphResp | null): void {
    if (g === null) {
      graphBox.replaceChildren(el('h2', {}, ['执行图']), el('div', { class: 'muted' }, ['图数据不可读']));
      return;
    }
    const h2 = el('h2', {}, ['执行图']);
    if (!g.available || g.graph === undefined) {
      // 显式路径图诚实降级（ADR-011 决策 6）：不画假图；给同名图跳转替代「去 CLI」指挥。
      // 同名判定 = 图 id 去版本后缀（@）前缀匹配——内置/注册处只会命中另一版本，须注明不保证同版。
      const base = g.graphId.split('@')[0] ?? g.graphId;
      const kin = lastLib?.graphs.filter((x) => x.id === g.graphId || x.id.startsWith(`${base}@`)) ?? [];
      const kinLink =
        kin.length > 0
          ? el('a', { href: hrefGraphsId(kin[0]!.id) }, [
              kin[0]!.id === g.graphId ? `在图库查看 ${kin[0]!.id}` : `图库有同名图 ${kin[0]!.id}（另一版本，结构供参考）`,
            ])
          : el('a', { href: '#/graphs' }, ['打开图库']);
      graphBox.replaceChildren(
        h2,
        el('div', { class: 'kv' }, [
          el('span', {}, ['这次 run 用的是显式路径图：run 只记录了图 id，没有存档图内容，所以这里画不出执行图。']),
          kinLink,
        ]),
        el('details', { class: 'muted' }, [
          el('summary', {}, ['为什么画不出？以后怎么看？']),
          el('div', { class: 'muted', style: 'margin-top:6px' }, [
            `发起 run 时用 --graph 指向本地文件（显式路径图），内容不进 run 存档；本次图 id：`,
            el('span', { class: 'mono' }, [g.graphId]),
            `。把它注册进图库（CLI：dsh-orchestra graphs register <文件>）后，之后的 run 即可按 id 回读图结构。${g.reason !== undefined ? `（${g.reason}）` : ''}`,
          ]),
        ]),
      );
      return;
    }
    const legendItems: readonly (readonly [string, string])[] = [
      ['ok', '已完成'],
      ['run', '运行中'],
      ['ready', '就绪'],
      ['fail', '失败'],
      ['vgreen', '验证通过'],
      ['vred', '验证未过'],
      ['route', '失败回边'],
      ['gate', '人工门禁'],
    ];
    const modelTags = runNodeModelTags(g.graph, specs, models, d.run?.nodeModels);
    const legend = el('div', { class: 'kv glegend' }, legendItems.map(([k, label]) =>
      el('span', { class: 'lgspan' }, [el('i', { class: `lg lg-${k}` }), label]),
    ));
    const holder = el('div', { class: 'gsvg-wrap' });
    holder.innerHTML = graphSVG(
      g.graph,
      aggregateInsts(d.insts, d.verdicts),
      {
        gates: d.gates.map((x) => ({ from: x.from, to: x.to })),
        routes: d.routes.map((x) => ({ from: x.from, to: x.to, on: x.on })),
      },
      selectedNode,
      modelTags,
    );
    graphBox.replaceChildren(h2, legend, holder);
    // 抽屉打开期间给图留出等宽的右侧滚动余量：被抽屉盖住的那段图能滚出来（见 revealNode）
    graphBox.classList.toggle('drawerOpen', selectedNode !== null);
    alignBreathe(holder);
  }

  /** 抽屉内联查看器开关：同路径再点 = 收起；文本惰性拉取（512KB 截断同正文查看器）。
   *  内容渲染进卡片本体（renderDrawer 的 dvView），视线不离开右栏。 */
  function toggleDv(g: GraphResp | null, inst: string, path: string): void {
    if (dv !== null && dv.inst === inst && dv.path === path) {
      dv = null;
      renderDrawer(lastD!, g);
      return;
    }
    dv = { inst, path, content: null };
    renderDrawer(lastD!, g);
    drawer.querySelector('.dvView')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (isImagePath(path)) return;
    void api
      .artifactText(slug, runId, path)
      .then((text) => {
        if (text.length > 512 * 1024) text = `${text.slice(0, 512 * 1024)}\n\n…（超过 512KB，截断展示）`;
        if (dv !== null && dv.inst === inst && dv.path === path) {
          dv.content = text;
          renderDrawer(lastD!, g);
        }
      })
      .catch((e: Error) => {
        if (dv !== null && dv.inst === inst && dv.path === path) {
          dv.content = `（读取失败：${e.message}）`;
          renderDrawer(lastD!, g);
        }
      });
  }

  /** 本节点在 run 发起时的显式覆盖行（模型/思考深度/token 上限/时限；无覆盖 = null 不渲染） */
  function runOverrideLine(d: RunDetail, node: string): string | null {
    const bits: string[] = [];
    const m = d.run?.nodeModels?.[node];
    if (m !== undefined) bits.push(`模型 ${m}`);
    const e = d.run?.nodeEfforts?.[node];
    if (e !== undefined) bits.push(`思考深度 ${e}`);
    const b = d.run?.nodeBudgets?.[node];
    if (b !== undefined) bits.push(`token ≤${fmtTokenCap(b)}`);
    const t = d.run?.nodeTimes?.[node];
    if (t !== undefined) bits.push(`时限 ${fmtDuration(t)}`);
    return bits.length > 0 ? `run 覆盖：${bits.join(' · ')}` : null;
  }

  /** 刀 2b：节点注意力卡（D-14 四区：结论/制品/过程/会话 + 契约区——preset 契约 join 回答「能做什么/产出什么」；
   *  fanout 多轨/重试多 attempt 逐实例成卡；无实例节点契约卡仍是完整内容（未调度也答「这节点是什么」） */
  function renderDrawer(d: RunDetail, g: GraphResp | null): void {
    if (selectedNode === null) {
      drawer.classList.add('off');
      drawer.replaceChildren();
      dv = null;
      return;
    }
    drawer.classList.remove('off');
    const close = el('button', {}, ['关闭']);
    close.addEventListener('click', () => {
      selectedNode = null;
      renderGraph(d, g);
      renderDrawer(d, g);
    });
    const decl = g?.graph?.nodes[selectedNode];
    const insts = d.insts.filter((i) => i.node === selectedNode);
    const cards: HTMLElement[] = [];
    for (const i of insts) {
      const openSession = el('button', {}, ['查看会话']);
      openSession.addEventListener('click', () => {
        location.hash = hrefSession(slug, runId, i.inst);
      });
      // 结论区（D-14 裁决依据面）：verdict 比特 + summary 原文 + 证据直达——合入决策的信任支点
      const v = d.verdicts?.find((x) => x.inst === i.inst) ?? null;
      const verdictZone =
        v !== null
          ? [
              el('div', { class: 'kv verdictLine' }, [
                el('span', { class: `gvbadge bv-${v.verdict}` }, [`验证 ${v.verdict}`]),
                v.summary !== null ? el('span', {}, [v.summary]) : el('span', { class: 'muted' }, ['（summary 制品不可读）']),
                ...(v.path.length > 0
                  ? [(() => {
                      const b = el('button', {}, ['证据']);
                      b.addEventListener('click', () => toggleDv(g, i.inst, v.path));
                      return b;
                    })()]
                  : []),
              ]),
              // 验证证据行（ADR-027 报而不红）：逐条验收计数 / 失败明细 / 保留项 / 未验证项——
              // 行的取舍在 evidenceRows 单点（CLI 报告同一份判定），旧制品没有证据就不出空行
              ...evidenceRows(v).map((row) => {
                const label = { count: '验收', fail: '未过', reservation: '保留', unverified: '未验证' }[row.kind];
                const badge = row.kind === 'fail' ? 'gvbadge bv-red' : 'gvbadge bv-note';
                return el('div', { class: 'kv verdictEvidence' }, [
                  el('span', { class: badge }, [label]),
                  el('span', { class: 'veText' }, [row.text]),
                ]);
              }),
            ]
          : [];
      // 制品区：该实例登记的制品（arts 异步到达，null 时留空行——refreshArts 回来会重绘抽屉）
      const files = (arts?.items ?? [])
        .map((it) => it.path)
        .filter((p) => p.startsWith(`${i.inst}/`) && !p.startsWith('.meta/'));
      const filesZone =
        files.length > 0
          ? [
              el('div', { class: 'kv drawerArts' }, [
                el('span', { class: 'muted' }, ['制品：']),
                ...files.map((p) => {
                  const b = el('button', { class: 'mono artJump' }, [p.slice(i.inst.length + 1)]);
                  b.addEventListener('click', () => toggleDv(g, i.inst, p));
                  return b;
                }),
              ]),
            ]
          : [];
      // 内联查看区：本卡内被点开的制品（证据/制品按钮共用，内容不出右栏）
      const dvView =
        dv !== null && dv.inst === i.inst
          ? [
              el('div', { class: 'dvView' }, [
                el('div', { class: 'kv dvHead' }, [
                  el('span', { class: 'mono' }, [dv.path]),
                  (() => {
                    const c = el('button', {}, ['关闭']);
                    c.addEventListener('click', () => {
                      dv = null;
                      renderDrawer(d, g);
                    });
                    return c;
                  })(),
                ]),
                ...(isImagePath(dv.path)
                  ? [el('img', { class: 'artImg', src: artifactUrl(slug, runId, dv.path), alt: dv.path })]
                  : dv.content !== null
                    ? [artifactBody(dv.path, dv.content)]
                    : [el('div', { class: 'muted dvLoad' }, [`读取 ${dv.path}…`])]),
              ]),
            ]
          : [];
      // 过程区（参考细节）：attempt/用量/失败原因/检出
      cards.push(
        el('div', { class: 'instCard' }, [
          el('div', { class: 'kv' }, [
            el('span', { class: 'mono' }, [i.inst]),
            el('span', { class: `badge ${phaseClass(i.phase)}`, title: i.phase }, [statusLabel(i.phase)]),
          ]),
          ...verdictZone,
          ...filesZone,
          ...dvView,
          el('div', { class: 'kv muted' }, [
            i.slot !== undefined ? `attempt ${i.attempt} · fanout 轨 ${i.slot}` : `attempt ${i.attempt}`,
          ]),
          ...(i.branch !== undefined ? [el('div', { class: 'kv mono muted' }, [i.branch])] : []),
          ...(i.usage !== undefined ? [el('div', { class: 'kv' }, [`token ${i.usage}`])] : []),
          ...(i.failedKind !== undefined ? [el('div', { class: 'kv' }, [`失败原因：${failureKindLabel(i.failedKind)}`])] : []),
          ...(i.exitReason !== undefined ? [el('div', { class: 'kv muted' }, [`节点终端归因：${i.exitReason}`])] : []),
          ...instNodeErrLines(i.inst),
          ...(i.worktree !== undefined ? [el('div', { class: 'kv muted mono' }, [i.worktree])] : []),
          el('div', { class: 'kv' }, [openSession]),
        ]),
      );
    }
    // refresh 周期整卡重建会丢内滚查看器的阅读位置——重建前后传递 scrollTop（同路径内容不变，位置有意义）
    const prevDv = drawer.querySelector('.dvView > pre, .dvView > .artMd');
    const dvTop = prevDv instanceof HTMLElement ? prevDv.scrollTop : 0;
    // 整卡重建还会丢 details 的 open 状态（如契约卡「完成标准 / 指令原文」）——折叠收起使
    // scrollHeight 缩回、scrollTop 被钳回，读面即「滑下去随即弹回」。按 summary 文本作稳定标识，
    // 重建前后传递 open 状态与抽屉自身 scrollTop。
    const foldKey = (det: Element): string => (det.querySelector('summary')?.textContent ?? '').trim();
    const prevOpen = new Set(
      [...drawer.querySelectorAll('details')].filter((x) => (x as HTMLDetailsElement).open).map(foldKey),
    );
    const drawerTop = drawer.scrollTop;
    drawer.replaceChildren(
      el('div', { class: 'head' }, [el('h3', { class: 'mono' }, [selectedNode]), close]),
      el(
        'div',
        { class: 'sub' },
        [decl !== undefined ? `${decl.preset.raw}${decl.fanout !== undefined ? ' · fanout' : ''}` : '（图数据不可读，节点声明缺失）'],
      ),
      // 契约区（design §18）：能做什么/产出什么——图可回读即呈现（与图库/图工坊预览同一渲染件）
      ...(decl !== undefined && g?.graph !== undefined ? [renderNodeInfo(g.graph, selectedNode, specs)] : []),
      // run 覆盖事实（ADR-016 修订二）：发起时对本节点的显式覆盖（只列显式项，未覆盖不造假）
      ...(runOverrideLine(d, selectedNode) !== null ? [el('div', { class: 'kv', style: 'margin-top:8px' }, [runOverrideLine(d, selectedNode)!])] : []),
      ...(insts.length === 0
        ? [el('div', { class: 'muted', style: 'margin-top:12px' }, ['该节点尚无实例——未调度（上游 when 未过/门禁未放行）或未物化'])]
        : cards),
    );
    if (dvTop > 0) {
      const nb = drawer.querySelector('.dvView > pre, .dvView > .artMd');
      if (nb instanceof HTMLElement) nb.scrollTop = dvTop;
    }
    // 还原折叠展开态先于 scrollTop（open 使 scrollHeight 恢复，钳制不发生）
    for (const det of drawer.querySelectorAll('details')) {
      if (prevOpen.has(foldKey(det))) (det as HTMLDetailsElement).open = true;
    }
    if (drawerTop > 0) drawer.scrollTop = drawerTop;
  }

  /** 正文小节标题（与 contentScroll h2 同级）：左标题 + 右侧可选元信息（引用/计数） */
  function secHead(title: string, ...tail: HTMLElement[]): HTMLElement {
    return el('div', { class: 'secHead' }, [el('h2', {}, [title]), ...tail]);
  }

  function renderInsts(d: RunDetail): void {
    const tbody = el('tbody', {});
    for (const i of d.insts) {
      // 失败种类与终态归因并列时恒有一列空——合并为一列；成功行的 completed 由相位徽标表达，不重复
      const outcome =
        i.failedKind !== undefined
          ? failureKindLabel(i.failedKind)
          : i.exitReason !== undefined && i.exitReason !== 'completed'
            ? i.exitReason
            : '';
      // token 细分收进悬停（表格横宽的主因），格内只留总量
      const usage = i.usage !== undefined ? splitUsage(i.usage) : null;
      tbody.append(
        el('tr', {}, [
          el('td', { class: 'mono' }, [i.inst]),
          el('td', {}, [i.slot !== undefined ? `${i.node}[i${i.slot}]` : i.node]),
          el('td', {}, [String(i.attempt)]),
          el('td', {}, [el('span', { class: `badge ${phaseClass(i.phase)}`, title: i.phase }, [statusLabel(i.phase)])]),
          el('td', { class: 'mono' }, [i.branch ?? '']),
          el('td', { ...(usage !== null ? { title: i.usage! } : {}) }, [usage !== null ? usage.total : '']),
          el('td', {}, [outcome]),
        ]),
      );
    }
    instsBox.replaceChildren(
      secHead('实例时间线'),
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, ['实例']),
            el('th', {}, ['节点']),
            el('th', {}, ['attempt']),
            el('th', {}, ['相位']),
            el('th', {}, ['分支']),
            el('th', {}, ['token']),
            el('th', {}, ['失败原因']),
          ]),
        ]),
        tbody,
      ]),
    );
  }

  /** 细节折叠组：决策记录 + 人工门禁 + 路由（参考细节，默认收起） */
  function renderDetails(d: RunDetail): void {
    const decision =
      d.decision === null || d.decision === undefined
        ? [el('div', { class: 'foldLabel muted' }, ['决策记录']), el('div', { class: 'muted' }, ['本次直接指定了图（未经 agent 现场构图），因此没有构图决策记录。'])]
        : [
          el('div', { class: 'foldLabel muted' }, ['决策记录（agent 现场构图的产物，登记树回读）']),
          el('pre', {}, [JSON.stringify(d.decision, null, 2)]),
        ];
    const gates =
      d.gates.length === 0
        ? [el('div', { class: 'foldLabel muted' }, ['人工门禁']), el('div', { class: 'muted' }, ['无门禁触发'])]
        : [
          el('div', { class: 'foldLabel muted' }, ['人工门禁（已触发的一次性门禁）']),
          ...d.gates.map((g) => el('div', { class: 'kv' }, [`${g.from} → ${g.to}（on ${g.on}）`])),
        ];
    const routes =
      d.routes.length === 0
        ? [el('div', { class: 'foldLabel muted' }, ['路由']), el('div', { class: 'muted' }, ['无路由触发'])]
        : [
          el('div', { class: 'foldLabel muted' }, ['路由']),
          ...d.routes.map((r) =>
            el('div', { class: 'kv' }, [
              `${r.from} → ${r.to}（on ${r.on}）`,
              r.with.length > 0 ? el('span', { class: 'muted' }, [` with: ${r.with.join(', ')}`]) : null,
            ]),
          ),
        ];
    detailBody.replaceChildren(...decision, ...gates, ...routes);
  }

  async function refreshArts(): Promise<void> {
    if (!alive) return;
    try {
      const next = await api.artifacts(slug, runId);
      if (!alive) return;
      arts = next;
      drawArts();
      // 抽屉制品区吃同一数据（异步到达晚于首绘）——有选中节点时补一次重绘
      if (selectedNode !== null && lastD !== null) renderDrawer(lastD, lastG);
    } catch {
      // 制品树读取失败保持原状（详情主请求的异常已呈现于 errBox）
    }
  }

  /** 查看器宿主：drawArts 按打开路径就地插在所属实例组下（页尾固定会让短制品够不着视口）。
   * refresh 周期重建树会丢内容——已取文本缓存于 openedContent，重绘时同步回填（不重取、不滚动）。 */
  let viewerHost: HTMLElement | null = null;
  let openedContent: string | null = null;
  /** layout 真换位（终态进出）时寄存的查看器内滚位置：换位 detach 在 drawArts 捕获之前发生 */
  let stashedViewerTop: number | null = null;

  /** 打开制品查看器（制品树与节点注意力卡的证据/制品区共用入口）：
   *  同路径且文本在手 = 只滚动不重取；内容缺失（首开/上次失败）= 重取（防「读取…」挂死）。 */
  function openArtifact(path: string): void {
    const cached = openedPath === path && openedContent !== null;
    openedPath = path;
    if (!cached && !isImagePath(path)) openedContent = null;
    drawArts();
    if (viewerHost !== null) viewerHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (!cached && !isImagePath(path)) void fetchArtifact(path);
  }

  function renderViewerInto(host: HTMLElement, path: string, text: string): void {
    const close = el('button', {}, ['关闭']);
    close.addEventListener('click', () => {
      openedPath = null;
      openedContent = null;
      drawArts();
    });
    host.replaceChildren(
      el('div', { class: 'kv', style: 'margin:0.5rem 0' }, [el('span', { class: 'mono' }, [path]), close]),
      artifactBody(path, text),
    );
  }

  /** 图片制品查看器：<img> 直连制品端点（Content-Type 已按扩展名分派），加载交给浏览器 */
  function renderImageInto(host: HTMLElement, path: string): void {
    const close = el('button', {}, ['关闭']);
    close.addEventListener('click', () => {
      openedPath = null;
      openedContent = null;
      drawArts();
    });
    host.replaceChildren(
      el('div', { class: 'kv', style: 'margin:0.5rem 0' }, [el('span', { class: 'mono' }, [path]), close]),
      el('img', { class: 'artImg', src: artifactUrl(slug, runId, path), alt: path }),
    );
  }

  function drawArts(): void {
    // refresh 周期重建树会重建查看器的内滚内容（pre/artMd），阅读位置先记后还（同路径内容缓存不变）
    const prevBody = viewerHost?.querySelector('pre, .artMd');
    const prevTop = prevBody instanceof HTMLElement ? prevBody.scrollTop : 0;
    viewerHost = null;
    if (arts === null) {
      stashedViewerTop = null;
      artsBox.replaceChildren(secHead('制品'), el('div', { class: 'muted' }, ['…']));
      return;
    }
    const groups = new Map<string, { path: string }[]>();
    for (const it of arts.items) {
      if (it.path.startsWith('.meta/')) continue; // 溯源 meta 已单列于分组头
      const dir = it.path.split('/')[0]!;
      let g = groups.get(dir);
      if (g === undefined) {
        g = [];
        groups.set(dir, g);
      }
      g.push(it);
    }
    const tree = el('div', { class: 'art-tree' });
    if (groups.size === 0) tree.append(el('div', { class: 'empty' }, ['无制品登记']));
    for (const [inst, items] of groups) {
      const meta = arts.metas[inst];
      const card = el('div', { class: 'artGroup' });
      card.append(
        el('div', { class: 'artGroupHead' }, [
          el('span', { class: 'artInst mono' }, [inst]),
          ...(meta?.preset !== undefined ? [el('span', { class: 'badge' }, [meta.preset])] : []),
          el('span', { class: 'muted artCount' }, [`${items.length} 个文件`]),
        ]),
      );
      // 输入溯源（制品树 .meta 回读）：谁喂了这一步——chips 行，悬停看来源实例
      if (meta?.inputs !== undefined) {
        const entries = Object.entries(meta.inputs);
        if (entries.length > 0) {
          card.append(
            el('div', { class: 'artInputs' }, [
              el('span', { class: 'artInputsLabel' }, ['输入']),
              ...entries.map(([k, v]) => {
                // 值形如 `kind:source-inst`（制品种类:来源实例）；数字键是输入槽位号，不呈现
                const [kind, from] = v.split(':');
                const label = from !== undefined ? `${kind} ← ${from}` : v;
                const named = /^\d+$/.test(k) ? '' : `${k}：`;
                return el('span', { class: 'artInput mono', title: `输入槽 ${k} ← ${v}` }, [`${named}${label}`]);
              }),
            ]),
          );
        }
      }
      const files = el('div', { class: 'artFiles' });
      let host: HTMLElement | null = null;
      for (const it of items) {
        // 组头已给实例名，文件行只列组内相对路径（全路径在 title）
        const name = it.path.startsWith(`${inst}/`) ? it.path.slice(inst.length + 1) : it.path;
        const item = el('div', { class: `art-item mono${openedPath === it.path ? ' open' : ''}`, title: it.path }, [
          iconElement('file', 'icon icon-sm'),
          el('span', { class: 'artFileName' }, [name]),
        ]);
        item.addEventListener('click', () => {
          // 再点已打开项 = 收起（toggle）；打开/重试统一走 openArtifact（ux 实测：拉取失败再点须可重试，ADR-014）
          if (openedPath === it.path && (isImagePath(it.path) || openedContent !== null)) {
            openedPath = null;
            openedContent = null;
            drawArts();
            return;
          }
          openArtifact(it.path);
        });
        files.append(item);
        if (it.path === openedPath) {
          host = el('div', { class: 'artView' });
          if (isImagePath(openedPath!)) renderImageInto(host, openedPath!);
          else if (openedContent !== null) renderViewerInto(host, openedPath!, openedContent);
          else host.append(el('div', { class: 'muted', style: 'margin:0.5rem 0' }, [`读取 ${openedPath}…`]));
          viewerHost = host;
        }
      }
      card.append(files);
      if (host !== null) card.append(host);
      tree.append(card);
    }
    artsBox.replaceChildren(
      secHead('制品', el('span', { class: 'mono muted artsRef', title: arts.ref }, [shortRef(arts.ref)])),
      tree,
    );
    // 回还阅读位置：必须先挂树再设 scrollTop——离屏（未 attach）元素没有滚动盒，赋值会被钳到 0
    const restoreTop = prevTop > 0 ? prevTop : (stashedViewerTop ?? 0);
    stashedViewerTop = null;
    if (restoreTop > 0) {
      const nb = viewerHost?.querySelector('pre, .artMd');
      if (nb instanceof HTMLElement) nb.scrollTop = restoreTop;
    }
  }

  async function fetchArtifact(path: string): Promise<void> {
    try {
      let text = await api.artifactText(slug, runId, path);
      if (text.length > 512 * 1024) text = `${text.slice(0, 512 * 1024)}\n\n…（超过 512KB，截断展示）`;
      if (!alive || openedPath !== path) return;
      openedContent = text;
      if (viewerHost !== null) renderViewerInto(viewerHost, path, text);
    } catch (e) {
      if (alive && openedPath === path && viewerHost !== null) {
        viewerHost.replaceChildren(errorBar((e as Error).message));
      }
    }
  }

  async function refresh(): Promise<void> {
    if (inFlight || !alive) return;
    inFlight = true;
    try {
      const [d, g, lib] = await Promise.all([
        api.detail(slug, runId),
        api.graph(slug, runId).catch((): GraphResp | null => null),
        api.graphs().catch(() => null),
      ]);
      if (!alive) return;
      errBox.replaceChildren();
      lastD = d;
      lastG = g;
      lastLib = lib;
      ensureNodeErrors(d); // 失败实例的节点自报错误（懒拉一次，缓存）
      renderHead(d);
      renderArchBar();
      renderMeta(d, g);
      renderOutcome(d);
      renderReport(d);
      renderGraph(d, g);
      renderDrawer(d, g);
      renderInsts(d);
      renderDetails(d);
      layout(d);
      if (d.terminal !== null) {
        events.close();
        clearInterval(guard);
      }
      void refreshArts();
    } catch (e) {
      if (alive) errBox.replaceChildren(errorBar((e as Error).message));
    } finally {
      inFlight = false;
    }
  }

  const unsubRunArch = onRunArchivedChanged(() => renderArchBar());
  void refresh();
  return () => {
    alive = false;
    events.close();
    clearInterval(guard);
    window.removeEventListener('keydown', onKey);
    unsubRunArch();
  };
}
