import { api, artifactUrl, eventsUrl, type RunDetail, type GraphResp, type ArtifactsResp, type GraphsResp, type PresetSpecView, type ModelEnv } from './api.ts';
import { el, errorBar, keepDetailsOpen, phaseClass, splitUsage, fmtDuration, truncate, shortRef, statusLabel, instsStatLabel, runtimeLabel } from './util.ts';
import { planningNote, renderPlanning } from './planning.ts';
import { iconElement } from './icon.ts';
import { buildLaunchForm, DEFAULT_BASE } from './launchForm.ts';
import { credentialSteps, setupDetails, syncSteps } from './launchCheck.ts';
import {
  attemptExplanation, canCheckAuth, canCheckGit, exitReasonLabel, failureHint, failureResult, failureSummary, planningRejection,
  sessionEvidence, type NodeError, type SessionEvidence,
} from './failure.ts';
import { RunEvents } from './sse.ts';
import { aggregateInsts, graphSVG, type NodeModelTags } from './graph.ts';
import { fmtTokenCap, loadModels, loadSpecs, renderNodeInfo, specOf } from './nodeinfo.ts';
import { runNodeModelTags } from './graphConfig.ts';
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { hrefGraphsId, hrefSession } from './router.ts';
import { renderMarkdown } from './markdown.ts';
import { integrationChips, deliveryAction, exitLabels, type ExitKind } from './integration.ts';
import type { Integration } from '../../repo/integration.ts';
import { evidenceRows } from '../../report/evidence.ts';
import { onRunArchivedChanged, readArchivedRunKeys, runArchiveKey, setRunArchived } from './runArchive.ts';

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
 * 自动选图、门禁、路由与诊断只在执行记录中呈现。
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
  const headRuntime = el('span', { class: 'headRuntime' }, []);
  const headMeta = el('div', { class: 'headMeta' }, [headTask, el('span', { class: 'sep' }, ['·']), headGraph, el('span', { class: 'sep' }, ['·']), headRuntime]);
  const headMain = el('div', { class: 'headMain' }, [headTitle, headMeta]);
  const headStatus = el('span', { class: 'headStatus' }, []);
  const headActions = el('span', { class: 'headActions' }, []);
  const headBar = el('div', { class: 'contentHead' }, [headMain, headStatus, headActions]);
  const drawer = el('div', { class: 'nodeDrawer off' });

  // 节点契约卡数据源（preset 契约清单 + 本 home 模型档，会话级缓存）；到达后补绘一次——
  // 图可能已先画过（当时数据未到、无模型标注），统一补一次带标注的幂等重绘（renderGraph innerHTML 幂等）
  let specs: PresetSpecView[] | null = null;
  let models: ModelEnv | null = null;
  let modelsRuntime: RuntimeId = 'dsh';
  void Promise.all([loadSpecs(), loadModels(modelsRuntime)]).then(([s, m]) => {
    specs = s;
    models = m;
    if (lastD !== null && lastG !== null) {
      renderGraph(lastD, lastG);
      if (selectedNode !== null) renderDrawer(lastD, lastG);
    }
  });

  const metaBox = el('div', { class: 'runMeta' });
  const fullTask = el('details', { class: 'taskBlock' });
  const hint = el('div', { class: 'runConclusion', role: 'status', hidden: true });
  let shownHint = '';
  const graphBox = el('div', { id: 'graph-view' });
  const instsBox = el('div', { class: 'instsTable' });
  const artsBox = el('div', {});
  const historyStats = el('div', { class: 'kv muted' });
  const detailBody = el('div', {});
  const applyFold = keepDetailsOpen(detailBody);
  const diagnostics = el('div', {});
  const diagnosticFold = el('details', { class: 'runDiagnostics', hidden: true }, [
    el('summary', {}, ['诊断原文']), diagnostics,
  ]);
  const history = el('details', { class: 'fold runHistory' }, [
    el('summary', {}, ['执行记录']), historyStats, instsBox, detailBody, diagnosticFold,
  ]);
  const exitNoteBox = el('div', {});
  // 运行中与终态共用同一棵正文树，切换状态不重挂制品查看器。
  const runBody = el('div', { class: 'runBody' }, [
    errBox, archBar, metaBox, hint, exitNoteBox, graphBox, artsBox, history,
  ]);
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
  // 凭据等错误可能只在会话档里，事件不一定有插件 reason。按 inst 缓存，5s 轮询不重拉。
  // null = 拉取中；{reason} = 会话档不可用（降级原因）；{errors:[]} = 档可用但无错误原文
  const nodeErrs = new Map<string, SessionEvidence>();
  let saveGraphNote: string | null = null; // 沉淀动作反馈（refresh 重绘保持）
  // 交付出口三件（ADR-015）：物化 / 本地合并 / 托管 PR——同一目标推导与 spawn 轮询。
  // 本地路径源 = 源仓库即用户工作副本，纯按钮直达；远程源点击后才展开一次输入（localStorage 按项目记住，服务器零状态）
  let syncBusy = false; // 三出口互斥
  let runningExit: ExitKind | null = null; // 在途动作归属（按钮进行中文案用它区分，不再三钮同变"…"）
  let sourceInto: string | null = null; // 本地路径源的 origin（source 端点异步到达）
  let sourceKind: 'url' | 'local' | 'empty' | null = null; // 项目源形态（ADR-022：URL 源 pr 免副本直达）
  // 交付出口反馈条（正文顶部，成功/停摆/失败同位）：状态点 + 一行摘要 + 折叠原文 + 可关闭。
  // 舒适纪律 = 成功轻声（绿点 muted 一行不打扰）、停摆/失败才提高存在感（琥珀/红左边线）、原文永不默认展开
  let exitNote: { kind: ExitKind; status: 'ok' | 'halt' | 'error'; summary: string; output: string } | null = null;
  const remoteBox = el('span', {}); // 远程源的展开输入（点交付出口按钮才出现）
  // 集成状态行（收口后迭代）：delivered 才有 mainline 可查——惰性拉一次（5s 轮询不重拉），
  // 交付出口动作完成后重拉对账；工作副本路径与动作面同一来源（客户端按项目记住，服务端零记忆）
  let integrationData: Integration | null = null;
  let integrationLoaded = false;
  let integrationError: string | null = null;
  // 只有副本探测结果能决定合并方向（ADR-018），URL 源的 PR 独立于副本（ADR-022）。
  let intoOrigin: boolean | null = null;
  let probedInto: string | null | undefined = undefined; // undefined = 未探测过；同路径不重探
  let exitProbeSeq = 0; // 路径连续变更时的探测竞态防抖：旧响应不覆盖新探测
  let mergeTarget = DEFAULT_BASE;
  let integrationSeq = 0;
  let sourceLoaded = false;
  let probing = false;
  const more = el('details', { class: 'exitMore' });
  const moreLabel = el('summary', { title: '更多交付操作' }, ['更多 ▾']);
  more.append(moreLabel);
  const closeOutside = (event: Event): void => {
    if (more.open && !more.contains(event.target as Node)) more.open = false;
  };
  document.addEventListener('pointerdown', closeOutside);
  document.addEventListener('focusin', closeOutside);
  void api
    .source(slug)
    .then((s) => {
      sourceLoaded = true;
      sourceKind = s.kind;
      sourceInto = s.intoDefault ?? null;
      probeExitMode(); // intoDefault 出现可能改变同步目标 → 重探出口形态
      // 按钮可用性取决于 target 是否可推导——source 到达后刷新一次头部动作区
      if (!syncBusy && lastD?.terminal?.status === 'delivered') {
        renderHead(lastD);
        renderMeta(lastD);
      }
    })
    .catch(() => {
      sourceLoaded = true;
      if (lastD?.terminal?.status === 'delivered') renderHeadActions(lastD);
    });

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
    intoOrigin = null;
    probing = into !== null;
    if (into === null) return;
    if (integrationLoaded) loadIntegration();
    void api
      .exitMode(slug, into)
      .then((r) => {
        if (seq !== exitProbeSeq) return;
        probing = false;
        intoOrigin = r.intoOrigin;
        if (!syncBusy && lastD !== null && lastD.terminal?.status === 'delivered') {
          renderHead(lastD);
          renderMeta(lastD);
        }
      })
      .catch(() => {
        if (seq !== exitProbeSeq) return;
        probing = false;
        intoOrigin = null;
        if (!syncBusy && lastD !== null && lastD.terminal?.status === 'delivered') {
          renderHead(lastD);
          renderMeta(lastD);
        }
      });
  }

  /** 选择路径时不代为执行 merge。先探测方向，用户看到准确动作后再点击。 */
  function showRemoteInput(fetchOnly: boolean): void {
    more.open = false;
    const inp = el('input', {
      type: 'text', class: 'syncInto mono', placeholder: '本地工作副本路径', 'aria-label': '本地工作副本路径',
    }) as HTMLInputElement;
    inp.value = syncTarget() ?? '';
    const go = el('button', { class: 'primary' }, [fetchOnly ? '只取分支到本地' : '选择副本']);
    const cancel = el('button', {}, ['取消']);
    const close = (): void => {
      remoteBox.replaceChildren();
      if (lastD !== null) renderHeadActions(lastD);
    };
    cancel.onclick = close;
    go.onclick = () => {
      const into = inp.value.trim();
      if (!into) return inp.focus();
      localStorage.setItem(`dsh-orchestra:fetchInto:${slug}`, into);
      mergeTarget = DEFAULT_BASE;
      probedInto = undefined;
      close();
      if (fetchOnly) doExit('fetch', into);
    };
    inp.onkeydown = (event) => {
      if (event.isComposing) return;
      if (event.key === 'Enter') go.click();
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
    };
    remoteBox.replaceChildren(inp, go, cancel);
    headActions.replaceChildren(remoteBox);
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
      el('span', { class: 'exitNoteSummary' }, [`${exitLabels(intoOrigin, mergeTarget).label[exitNote.kind]}：${exitNote.summary}`]),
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
    more.open = false;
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
            kind === 'merge' && intoOrigin === true && rec.code === 0 && !integrationData?.origin.pr
              ? ' 测试通过后可推送并开 PR。'
              : '';
          exitNote =
            rec.code === 0
              ? { kind, status: 'ok', summary: `${out.split('\n')[0] ?? '完成'}${mergeNext}`, output: out }
              : rec.code === 1
                ? { kind, status: 'halt', summary: out.split('\n')[0] ?? '停摆——展开 CLI 输出看手工指引', output: out }
                : { kind, status: 'error', summary: `失败（退出码 ${rec.code ?? '?'}）`, output: out };
          renderExitNote();
          loadIntegration();
          if (lastD !== null) {
            renderHead(lastD);
            renderMeta(lastD);
          }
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
    const seq = ++integrationSeq;
    integrationData = null;
    integrationError = null;
    void api
      .integration(slug, runId, syncTarget() ?? undefined, mergeTarget)
      .then((r) => {
        if (seq !== integrationSeq || !alive) return;
        integrationData = r;
        if (lastD !== null && !syncBusy) {
          if (more.open) more.addEventListener('toggle', () => {
            if (!more.open && alive && !syncBusy) renderDelivery();
          }, { once: true });
          else renderHeadActions(lastD);
        }
        if (lastD !== null) renderMeta(lastD);
      })
      .catch((e: Error) => {
        if (seq !== integrationSeq || !alive) return;
        integrationError = e.message;
        if (lastD !== null) {
          if (!syncBusy) renderHeadActions(lastD);
          renderMeta(lastD);
        }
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
    if (selectedNode !== null) ensureNodeErrors(lastD);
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
    if (ev.isComposing || ev.defaultPrevented) return;
    if (ev.key === 'Escape' && more.open) {
      more.open = false;
      more.querySelector('summary')?.focus();
      return;
    }
    if (ev.key !== 'Escape' || selectedNode === null || lastD === null) return;
    selectedNode = null;
    dv = null;
    renderGraph(lastD, lastG);
    renderDrawer(lastD, lastG);
  };
  window.addEventListener('keydown', onKey);

  /** ADR-037：修订历史折叠区——r1 与每次 graph_revised 的来源。 */
  function revisionHistory(summary: RunSummary): HTMLElement {
    const revisions = summary.revisions ?? [];
    const details = el('details', { class: 'revisionHistory' }, [
      el('summary', {}, [`修订历史 · r${summary.graphRev ?? 1}`]),
    ]);
    details.append(
      el('div', { class: 'muted' }, [`初始图 r1 · ${summary.graph}`]),
      ...revisions.map((r) =>
        el('div', { class: 'muted' }, [
          `r${r.parent} → r${r.rev} · ${r.graph} · ${r.source}${r.reopen === true ? ' · 同时重开失败 run' : ''}`,
        ]),
      ),
    );
    return details;
  }

  /** M21：当前修订图沉淀入注册处（spawn CLI graphs save，幂等；202 = 子进程已起） */
  function saveGraphBtn(): HTMLElement {
    const btn = el('button', {}, [saveGraphNote === 'busy' ? '沉淀中…' : '沉淀入图库']);
    if (saveGraphNote === 'busy') btn.disabled = true;
    btn.addEventListener('click', () => {
      saveGraphNote = 'busy';
      renderMeta(lastD!);
      void api
        .saveGraph(slug, runId)
        .then(() => {
          saveGraphNote = '已提交保存请求，请稍后在图库查看。';
          if (lastD !== null) renderMeta(lastD);
        })
        .catch((e: Error) => {
          saveGraphNote = `沉淀失败：${e.message}`;
          if (lastD !== null) renderMeta(lastD);
        });
    });
    return btn;
  }

  function exitBtn(kind: ExitKind): HTMLElement {
    const into = kind === 'pr' && sourceKind === 'url' ? null : syncTarget();
    const { label, pending } = exitLabels(intoOrigin, mergeTarget);
    const tip = kind === 'fetch' ? '只取回交付分支，不切换或合并'
      : kind === 'pr' ? '推送交付分支并在 GitHub 创建 PR'
      : intoOrigin ? '检出交付分支并把 main 合进来，本地 main 不变'
      : `切换到 ${mergeTarget} 并合入交付分支`;
    const btn = el('button', { title: tip }, [
      runningExit === kind ? pending[kind] : label[kind] + (kind === 'fetch' && !into ? '…' : ''),
    ]) as HTMLButtonElement;
    btn.disabled = syncBusy || (kind !== 'fetch' && integrationData === null && integrationError === null &&
      exitNote?.status === 'ok' && exitNote.kind === kind);
    btn.onclick = () => {
      if (syncBusy) return;
      if (kind === 'fetch' && !into) return showRemoteInput(true);
      doExit(kind, into, kind === 'merge' && intoOrigin === false ? mergeTarget : undefined);
    };
    return btn;
  }

  function branchPicker(): HTMLElement {
    const select = el('select', { 'aria-label': '合并目标' }) as HTMLSelectElement;
    const picker = el('label', { class: 'mergeTarget' }, ['合并目标', select]);
    select.append(el('option', {}, [mergeTarget]));
    select.onchange = () => {
      mergeTarget = select.value;
      more.open = false;
      loadIntegration();
      if (lastD !== null) {
        renderHeadActions(lastD);
        renderMeta(lastD);
        moreLabel.focus();
      }
    };
    more.ontoggle = () => {
      if (!more.open || !select.isConnected || select.options.length > 1 || select.disabled) return;
      select.disabled = true;
      void api.branches(slug).then(({ branches }) => {
        select.replaceChildren(...[...new Set([mergeTarget, ...branches])].map((name) => el('option', { value: name }, [name])));
        select.disabled = false;
      }).catch(() => {
        select.replaceChildren(el('option', {}, ['读取失败']));
        select.disabled = false;
      });
    };
    return picker;
  }

  function renderDelivery(): void {
    probeExitMode();
    if (remoteBox.childElementCount) return;
    if (!sourceLoaded) {
      headActions.replaceChildren();
      return;
    }
    if (syncBusy && runningExit) {
      headActions.replaceChildren(exitBtn(runningExit));
      return;
    }
    const action = deliveryAction(sourceKind === 'url', intoOrigin, integrationData, mergeTarget);
    const choose = el('button', {}, [syncTarget() ? '更换本地副本…' : '选择本地副本…']);
    choose.onclick = () => showRemoteInput(false);
    const items = el('div', { class: 'exitList' });
    more.ontoggle = null;
    if (intoOrigin === true || (sourceKind === 'url' && intoOrigin === false && integrationData?.local?.mergedIntoBranch !== 'yes')) {
      items.append(exitBtn('merge'));
    }
    if (intoOrigin === false) items.append(branchPicker());
    items.append(exitBtn('fetch'));
    if (!sourceInto && action !== 'choose') items.append(choose);
    more.replaceChildren(moreLabel, items);
    const pr = integrationData?.origin.pr;
    if (action === 'view' && pr) {
      headActions.replaceChildren(el('a', { class: 'viewPr', href: pr.url, target: '_blank', rel: 'noreferrer' }, [`查看 PR #${pr.number}`]), more);
    } else if (action === 'merge' || action === 'pr') {
      const primary = exitBtn(action);
      primary.classList.add('primary');
      headActions.replaceChildren(primary, more);
    } else if (action === 'choose' && !probing) {
      headActions.replaceChildren(choose, more);
    } else {
      headActions.replaceChildren(more);
    }
  }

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
    const task = d.run?.task?.trim() ?? '';
    if (task.length > 0) {
      headTask.textContent = truncate(task.replace(/\s+/g, ' '), 60);
      headTask.title = task;
      headTask.hidden = false;
    } else {
      headTask.textContent = '';
      headTask.title = '';
      headTask.hidden = true;
    }
    headGraph.textContent = `${d.summary.graph} · r${d.summary.graphRev ?? 1}`;
    headGraph.title = d.summary.graph;
    // 这次 run 用的节点运行时：事实在 run_started（旧日志缺席 = dsh），头行如实呈现，不靠发起草稿猜
    headRuntime.textContent = `运行时 ${runtimeLabel(d.run?.runtime)}`;
    // 一颗状态 pill 说清：等门禁时「等待确认」就是状态本身（interrupted 是内部枚举，不与它并列）
    headStatus.replaceChildren(
      el('span', {
        class: `badge ${d.summary.awaitingGate ? 'b-amber' : phaseClass(d.summary.status)}`,
        title: d.summary.awaitingGate ? `${d.summary.status} · 等待人工门禁确认` : d.summary.status,
      }, [statusLabel(d.summary.status, d.summary.awaitingGate)]),
    );
    renderHeadActions(d);
  }

  function renderHeadActions(d: RunDetail): void {
    if (actioning) {
      headActions.replaceChildren(el('span', { class: 'muted' }, ['正在处理…']));
      return;
    }
    const fire = (buttons: HTMLButtonElement[], run: () => Promise<unknown>): void => {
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
    if (d.terminal !== null) {
      if (d.terminal.status === 'delivered') {
        renderDelivery();
        return;
      }
      if (d.terminal.status === 'failed') {
        const task = d.run?.task;
        // 可续命由服务端按 resume --retry 同一目标选择推导（ADR-034 / ADR-019：前端不复制推导）
        const buttons: HTMLButtonElement[] = [];
        if (d.summary.reopenable) {
          const again = el('button', { class: 'primary', title: '保留已完成的节点，从失败处继续执行' }, ['继续执行']);
          again.addEventListener('click', () => fire([again], () => api.resume(slug, runId, { retry: true })));
          buttons.push(again);
        }
        if (task?.trim()) {
          const retry = el('button', { title: '核对项目和任务后再发起' }, ['重新发起…']);
          retry.onclick = () => openRetry(task);
          buttons.push(retry);
        }
        headActions.replaceChildren(...buttons);
        return;
      }
      headActions.replaceChildren();
      return;
    }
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
      const stop = el('button', { class: 'danger' }, ['停止']);
      stop.addEventListener('click', () => fire([stop], () => api.stop(slug, runId)));
      headActions.replaceChildren(stop);
    }
  }

  function renderMeta(d: RunDetail): void {
    const notes: string[] = [];
    if (d.summary.awaitingGate) notes.push('请确认是否继续。选择「放行」执行后续步骤，或「放弃」结束任务。');
    else if (d.summary.status === 'stopped') notes.push('任务已停止。点「恢复」可继续执行。');
    else if (d.summary.status === 'stopped-unknown') notes.push('无法确认任务是否还在运行。若已停止，可尝试恢复。');

    if (notes.length && d.resumePermissionMode) {
      notes.push(`继续执行后，所有后续节点都将请求 ${d.resumePermissionMode}，可用当前账户权限修改工作区外的文件。仅继续可信任务。`);
    }

    const noteBox = notes.length ? el('div', { class: 'runConclusion' }, notes) : null;
    const statusRows: HTMLElement[] = [];
    const summary = failureSummary(d);
    const result = failureResult(summary, summary.instance && nodeErrs.get(summary.instance.inst));
    if (result) {
      statusRows.push(el('div', { class: 'statusRow' }, [
        el('span', { class: 'slabel' }, ['原因']),
        el('div', { class: 'sbody' }, [result]),
      ]));
    }
    // 规划拒绝（ADR-010 决策 11）：原因与处置直接给在元信息区，不折叠进「执行记录」的诊断原文
    const rejection = planningRejection(d);
    if (rejection) {
      statusRows.push(el('div', { class: 'statusRow' }, [
        el('span', { class: 'slabel' }, ['原因']),
        el('div', { class: 'sbody' }, [
          rejection.reason,
          el('div', { class: 'muted' }, [rejection.suggestion]),
        ]),
      ]));
    }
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
          ? integrationChips(integrationData, sourceKind === 'url' ? true : intoOrigin).map((c) =>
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
          el('span', { class: 'slabel' }, ['流程']),
          el('div', { class: 'sbody' }, [
            el('span', { class: 'muted', title: d.adopted.inst }, [`自动规划 · ${d.adopted.graph}`]),
            el('span', { class: 'muted' }, [`当前图 · ${d.summary.graph} · r${d.summary.graphRev ?? 1}`]),
            revisionHistory(d.summary),
            saveGraphBtn(),
            ...(saveGraphNote !== null ? [el('span', { class: 'muted' }, [saveGraphNote])] : []),
          ]),
        ]),
      );
    } else if (rejection) {
      statusRows.push(
        el('div', { class: 'statusRow' }, [
          el('span', { class: 'slabel' }, ['流程']),
          el('div', { class: 'sbody' }, [el('span', { class: 'muted' }, ['自动规划 · 拒绝（未产图，任务未进入执行）'])]),
        ]),
      );
    } else {
      statusRows.push(
        el('div', { class: 'statusRow' }, [
          el('span', { class: 'slabel' }, ['流程']),
          el('div', { class: 'sbody' }, [
            el('span', { class: 'muted' }, [`当前图 · ${d.summary.graph} · r${d.summary.graphRev ?? 1}`]),
            revisionHistory(d.summary),
            saveGraphBtn(),
            ...(saveGraphNote !== null ? [el('span', { class: 'muted' }, [saveGraphNote])] : []),
          ]),
        ]),
      );
    }
    const statusPanel = statusRows.length > 0 ? el('div', { class: 'statusPanel' }, statusRows) : null;
    const task = d.run?.task?.trim();
    let taskLead: HTMLElement | null = null;
    if (task) {
      const text = el('div', { class: 'task-quote' }, [task]);
      if (task.length > 120 || task.split('\n').length > 3) {
        if (fullTask.querySelector('.task-quote')?.textContent !== task) {
          fullTask.replaceChildren(el('summary', {}, ['任务原文']), text);
        }
        taskLead = fullTask;
      } else {
        taskLead = el('div', { class: 'taskBlock' }, [el('div', { class: 'taskBlockLabel' }, ['任务']), text]);
      }
    }
    metaBox.replaceChildren(
      ...(taskLead ? [taskLead] : []),
      ...(noteBox !== null ? [noteBox] : []),
      ...(statusPanel !== null ? [statusPanel] : []),
    );
  }

  /** 失败实例的节点自报错误：按 inst 懒拉一次会话档快照（缓存；未拉过才发请求） */
  function ensureNodeErrors(d: RunDetail): void {
    if (d.run?.fake) return;
    const summary = failureSummary(d);
    const focus = summary.instance;
    const checkFocus = canCheckAuth(summary) || canCheckGit(summary);
    for (const i of d.insts) {
      const inspecting = (history.open || i.node === selectedNode) && (i.phase === 'failed' || i === focus);
      if (!inspecting && !(checkFocus && i === focus)) continue;
      if (nodeErrs.has(i.inst)) continue;
      nodeErrs.set(i.inst, null);
      void api
        .session(slug, runId, i.inst)
        .then(
          (s) => nodeErrs.set(i.inst, s.available ? sessionEvidence(s.rows, {
            inst: i.inst, complete: s.complete === true && s.header.cwd === i.worktree && !!i.worktree,
          }) : { reason: s.reason }),
          (e: Error) => nodeErrs.set(i.inst, { reason: e.message }),
        )
        .then(redrawErrSurfaces);
    }
  }

  history.addEventListener('toggle', () => {
    if (history.open && lastD) {
      ensureNodeErrors(lastD);
      renderInsts(lastD);
    }
  });

  function redrawErrSurfaces(): void {
    if (!alive || lastD === null) return;
    renderMeta(lastD);
    renderDiagnostics(lastD);
    renderInsts(lastD);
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

  /** 失败实例里读到的节点自报错误行（无原文 = 空数组，不占位不噪音） */
  function nodeErrBlock(d: RunDetail): HTMLElement[] {
    const lines: HTMLElement[] = [];
    for (const i of d.insts) {
      const st = nodeErrs.get(i.inst);
      if (st === undefined || st === null || !('errors' in st)) continue;
      for (const e of st.errors) lines.push(nodeErrLine(i.inst, e));
    }
    if (lines.length === 0) return [];
    return [
      el('div', { class: 'nodeErrHead' }, ['各次尝试的会话错误']),
      ...lines,
    ];
  }

  let retryDialog: HTMLDialogElement | null = null;
  function openRetry(task: string): void {
    if (retryDialog) return;
    const dialog = el('dialog', { class: 'retryDialog', 'aria-label': '重新发起' }) as HTMLDialogElement;
    retryDialog = dialog;
    const close = (): void => dialog.close();
    const form = buildLaunchForm({
      retryTask: task, retryWasFake: lastD?.run?.fake, retryRuntime: lastD?.run?.runtime, prefillSlug: slug, heading: '重新发起', onCancel: close, onNavigate: close,
    });
    dialog.addEventListener('close', () => {
      form.dispose();
      dialog.remove();
      retryDialog = null;
    }, { once: true });
    dialog.addEventListener('keydown', (event) => event.stopPropagation());
    dialog.append(form.node);
    document.body.append(dialog);
    dialog.showModal();
    form.focus();
  }

  function toolFailureLines(failures: { detail: string }[]): string[] {
    const counts = new Map<string, number>();
    for (const { detail } of failures) {
      if (detail) counts.set(detail, (counts.get(detail) ?? 0) + 1);
    }
    return Array.from(counts, ([message, count]) => message + ' × ' + count);
  }

  function renderDiagnostics(d: RunDetail): void {
    const summary = failureSummary(d);
    const inst = summary.instance;
    const session = inst && nodeErrs.get(inst.inst);
    const message = failureHint(summary, session && 'errors' in session ? session.last : undefined);
    if (shownHint !== message) {
      shownHint = message;
      hint.replaceChildren(message);
      if (message && canCheckAuth(summary)) {
        hint.append(setupDetails('如何配置', [
          '如果启动网页服务时指定了 DSH_HOME，请在同一环境下操作。',
          ...credentialSteps, ...syncSteps,
          d.run?.task?.trim() ? '配置完成后回到这里，点「重新发起」核对任务。原任务不会自动重跑。'
            : '配置完成后，请回到工作台发起新任务。',
        ]));
      }
    }
    hint.hidden = !message;
    const facts = d.insts.flatMap(i => {
      const evidence = nodeErrs.get(i.inst);
      const fields = [
        i.failedKind === 'contract' ? '产出检查未通过 (contract)' : i.failedKind,
        i.failedKind && i.exitReason === 'completed' ? '会话正常结束 (completed)' : i.failedKind ? i.exitReason : '',
        i.exit ? `code=${i.exit.code} · ${i.exit.wallS}s` : '',
        i.retry === false ? '未安排重试' : i.retry ? '已安排重试' : '',
        evidence && 'reason' in evidence ? '会话不可用 · ' +
          (/^(no-worktree|session-not-found|unsupported-version|unsupported-runtime|unreadable)\b/.exec(evidence.reason)?.[1] ?? '读取失败') : '',
        ...(evidence && 'toolFailures' in evidence ? toolFailureLines(evidence.toolFailures) : []),
      ].filter(Boolean);
      if (!fields.length) return [];
      const checks = i.contractProblems?.filter(p => i !== inst || !summary.detail?.includes(p)) ?? [];
      return [[i.inst, ...fields].join(' · '), ...checks];
    });
    const raw = [
      ...(d.terminal?.status === 'failed' ? [d.terminal.why, d.terminal.mainline] : []),
      inst && !inst.failedKind ? `实例 ${inst.inst}` : '',
      d.orphans.length ? `未记录结果 · ${d.orphans.join('、')}` : '',
      ...facts,
    ].filter(Boolean).join('\n');
    diagnostics.replaceChildren(
      ...(raw ? [el('pre', {}, [raw])] : []),
      ...(inst && session && 'errors' in session ? [el('a', { href: hrefSession(slug, runId, inst.inst) }, ['查看节点会话'])] : []),
      ...nodeErrBlock(d),
    );
    diagnosticFold.hidden = !diagnostics.hasChildNodes();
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
            `。把它注册进图库（CLI：lura graphs register <文件>）后，之后的 run 即可按 id 回读图结构。${g.reason !== undefined ? `（${g.reason}）` : ''}`,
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
    const summary = failureSummary(d);
    const cards: HTMLElement[] = [];
    for (const i of insts) {
      const explanation = attemptExplanation(i, summary, !!d.run?.fake, nodeErrs.get(i.inst));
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
          ...(explanation ? [el('div', { class: 'kv' }, [explanation])] : []),
          ...verdictZone,
          ...filesZone,
          ...dvView,
          el('div', { class: 'kv muted' }, [
            `第 ${i.attempt} 次尝试${i.slot !== undefined ? ` · 并行任务 ${i.slot}` : ''}${(d.summary.graphRev ?? 1) > 1 ? ` · 图 r${i.rev ?? 1}` : ''}`,
          ]),
          ...(i.branch !== undefined ? [el('div', { class: 'kv mono muted' }, [i.branch])] : []),
          ...(i.usage !== undefined ? [el('div', { class: 'kv' }, [`token ${i.usage}`])] : []),
          ...(i.worktree !== undefined ? [el('div', { class: 'kv muted mono' }, [i.worktree])] : []),
          ...(!d.run?.fake ? [el('div', { class: 'kv' }, [openSession])] : []),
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
    const summary = failureSummary(d);
    for (const i of d.insts) {
      const session = nodeErrs.get(i.inst);
      const outcome = attemptExplanation(i, summary, !!d.run?.fake, session) || exitReasonLabel(i.exitReason);
      // token 细分收进悬停（表格横宽的主因），格内只留总量
      const usage = i.usage !== undefined ? splitUsage(i.usage) : null;
      tbody.append(
        el('tr', {}, [
          el('td', { class: 'mono' }, [i.inst]),
          el('td', {}, [`${i.slot !== undefined ? `${i.node}[i${i.slot}]` : i.node}${(d.summary.graphRev ?? 1) > 1 ? ` [r${i.rev ?? 1}]` : ''}`]),
          el('td', {}, [String(i.attempt)]),
          el('td', {}, [el('span', { class: `badge ${phaseClass(i.phase)}`, title: i.phase }, [statusLabel(i.phase)])]),
          el('td', { class: 'mono' }, [i.branch ?? '']),
          el('td', { ...(usage !== null ? { title: i.usage! } : {}) }, [usage !== null ? usage.total : '']),
          el('td', {}, [outcome]),
        ]),
      );
    }
    const usage = splitUsage(d.tokens.total);
    historyStats.replaceChildren(
      el('span', {}, [instsStatLabel(d.insts)]),
      el('span', {}, [fmtDuration(d.durationS)]),
      el('span', { title: `${d.tokens.covered}/${d.tokens.of} 实例上报用量 · ${usage.parts.map((p) => `${p.label} ${p.value}`).join(' · ') || '无细分'}` }, [`${usage.total} token`]),
    );
    if (!d.insts.length) {
      instsBox.replaceChildren();
      return;
    }
    instsBox.replaceChildren(
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, ['实例']),
            el('th', {}, ['节点']),
            el('th', {}, ['尝试次数']),
            el('th', {}, ['状态']),
            el('th', {}, ['分支']),
            el('th', {}, ['token']),
            el('th', {}, ['执行情况']),
          ]),
        ]),
        tbody,
      ]),
    );
  }

  function renderDetails(d: RunDetail, g: GraphResp | null): void {
    const rows: HTMLElement[] = [];
    for (const gate of d.gates) {
      rows.push(el('div', { class: 'kv', title: gate.on }, [`从 ${gate.from} 到 ${gate.to} 前需要人工确认`]));
    }
    for (const route of d.routes) {
      const reason = route.on === 'verdict:red' ? '验证未通过' : route.on === 'conflict' ? '合并冲突' : route.on;
      rows.push(el('div', { class: 'kv', title: route.on }, [
        `${route.from} → ${route.to}（${reason}）`,
        route.with.length ? el('span', { class: 'muted' }, [`附带 ${route.with.join('、')}`]) : null,
      ]));
    }
    const rejection = planningRejection(d);
    if (d.adopted || rejection) {
      const graph = g?.source === 'adopted' ? g.graph : undefined;
      const note = renderPlanning(planningNote(d.decision, d.adopted?.graph ?? '', graph), applyFold, '自动规划');
      if (note) rows.push(note);
    }
    detailBody.replaceChildren(...rows);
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
    if (groups.size === 0) {
      artsBox.replaceChildren();
      return;
    }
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
    if (prevTop > 0) {
      const nb = viewerHost?.querySelector('pre, .artMd');
      if (nb instanceof HTMLElement) nb.scrollTop = prevTop;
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
      // ADR-032：run 的运行时决定型号目录（codex 型号在 dsh 目录下不存在，用错目录 = 全图标注缺席）
      const runRuntime = d.run?.runtime ?? 'dsh';
      if (runRuntime !== modelsRuntime) {
        modelsRuntime = runRuntime;
        void loadModels(runRuntime).then((m) => {
          if (!alive || modelsRuntime !== runRuntime) return;
          models = m;
          if (lastD !== null && lastG !== null) {
            renderGraph(lastD, lastG);
            if (selectedNode !== null) renderDrawer(lastD, lastG);
          }
        });
      }
      ensureNodeErrors(d); // 失败实例的节点自报错误（懒拉一次，缓存）
      renderHead(d);
      renderArchBar();
      renderMeta(d);
      renderDiagnostics(d);
      renderGraph(d, g);
      renderDrawer(d, g);
      renderInsts(d);
      renderDetails(d, g);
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
    retryDialog?.close();
    events.close();
    clearInterval(guard);
    window.removeEventListener('keydown', onKey);
    document.removeEventListener('pointerdown', closeOutside);
    document.removeEventListener('focusin', closeOutside);
    unsubRunArch();
  };
}
