import { api, eventsUrl, type RunDetail, type GraphResp, type ArtifactsResp, type GraphsResp } from './api.ts';
import { el, errorBar, phaseClass, truncate, splitUsage, fmtDuration, failureKindLabel } from './util.ts';
import { RunEvents } from './sse.ts';
import { aggregateInsts, graphSVG } from './graph.ts';
import { hrefGraphsId, hrefSession } from './router.ts';

/**
 * `#/p/:slug/r/:id` run 会话（M20 T20.3 起寄宿于壳层内容区）：fold 全量 JSON 的呈现面 +
 * SSE 通知驱动的防抖 refetch（+5s 保险轮询兜底）；终态即停订阅。
 * 门禁下游 phase=ready 如实呈现（§8.28-2 相位事实）。
 * 刀 2b：图节点可点选（事件委托挂 graphBox 容器，refresh 重建 SVG 不丢监听；选中态由本视图
 * 持有并随每次重绘传入 graphSVG）→ 右侧抽屉呈现实例明细（attempt/slot/相位/用量/worktree）。
 * 节点会话视图 = 刀 2c。
 */
export function renderRun(main: HTMLElement, slug: string, runId: string): () => void {
  const errBox = el('div', {});
  const headBox = el('div', {});
  const graphBox = el('div', { id: 'graph-view' });
  const actionsBox = el('div', {});
  const decisionBox = el('div', {});
  const instsBox = el('div', {});
  const gatesBox = el('div', {});
  const routesBox = el('div', {});
  const artsBox = el('div', {});

  const headTitle = el('h1', { class: 'mono', title: runId }, [runId]);
  const headBar = el('div', { class: 'contentHead' }, [headTitle, el('span', { class: 'mono muted' }, [runId])]);
  const drawer = el('div', { class: 'nodeDrawer off' });

  main.append(
    headBar,
    el(
      'div',
      { class: 'contentScroll' },
      [
        errBox,
        headBox,
        el('h2', {}, ['图（冻结图 + 执行叠加）']),
        // T19.4（刀 3）：graph.ts 机械生成分层 SVG，SSE→refetch 驱动叠加刷新
        graphBox,
        el('h2', {}, ['门禁与动作']),
        actionsBox,
        el('h2', {}, ['决策记录']),
        decisionBox,
        el('h2', {}, ['实例时间线']),
        instsBox,
        el('h2', {}, ['人工门禁']),
        gatesBox,
        el('h2', {}, ['路由']),
        routesBox,
        el('h2', {}, ['制品']),
        artsBox,
      ],
    ),
    drawer,
  );

  let alive = true;
  let inFlight = false;
  let actioning = false; // 动作 POST 在途：refresh 不重绘动作区，防按钮闪回
  let arts: ArtifactsResp | null = null;
  let openedPath: string | null = null;
  let selectedNode: string | null = null; // 刀 2b 选中节点（跨 refresh 持有；再点同节点取消）
  let lastD: RunDetail | null = null;
  let lastG: GraphResp | null = null;
  let lastLib: GraphsResp | null = null; // 图库清单（「图不可回读」时给同名图跳转）
  let saveGraphNote: string | null = null; // 沉淀动作反馈（refresh 重绘保持）

  const events = new RunEvents(eventsUrl(slug, runId), () => void refresh());
  const guard = setInterval(() => void refresh(), 5_000);

  graphBox.addEventListener('click', (ev) => {
    const hit = (ev.target as Element).closest('g.gnode');
    const name = hit?.getAttribute('data-node') ?? null;
    if (name === null || lastD === null) return;
    selectedNode = selectedNode === name ? null : name;
    renderGraph(lastD, lastG);
    renderDrawer(lastD, lastG);
  });
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key !== 'Escape' || selectedNode === null || lastD === null) return;
    selectedNode = null;
    renderGraph(lastD, lastG);
    renderDrawer(lastD, lastG);
  };
  window.addEventListener('keydown', onKey);

  /** M21：采纳图沉淀入注册处（spawn CLI graphs save，幂等；202 = 子进程已起） */
  function saveGraphBtn(): HTMLElement {
    const btn = el('button', {}, [saveGraphNote === 'busy' ? '沉淀中…' : '沉淀入图库']);
    if (saveGraphNote === 'busy') btn.disabled = true;
    btn.addEventListener('click', () => {
      saveGraphNote = 'busy';
      renderHead(lastD!, lastG);
      void api
        .saveGraph(slug, runId)
        .then(() => {
          saveGraphNote = '已触发沉淀（graphs save 子进程，幂等）——稍后图库可见';
          if (lastD !== null) renderHead(lastD, lastG);
        })
        .catch((e: Error) => {
          saveGraphNote = `沉淀失败：${e.message}`;
          if (lastD !== null) renderHead(lastD, lastG);
        });
    });
    return btn;
  }

  function renderHead(d: RunDetail, g: GraphResp | null): void {
    // 标题以任务文本为主（人类记忆锚点），run id 退为旁注
    if (d.run?.task !== undefined && d.run.task.length > 0) {
      headTitle.textContent = truncate(d.run.task, 42);
      headTitle.title = d.run.task;
      headTitle.classList.remove('mono');
    }
    // done/total 是终态实例数；「完成」与失败态并存会自相矛盾——按失败数如实计数
    const failed = d.insts.filter((i) => i.phase === 'failed').length;
    const usage = splitUsage(d.tokens.total);
    const kv = el('div', { class: 'kv' }, [
      el('span', { class: `badge ${phaseClass(d.summary.status)}` }, [d.summary.status]),
      ...(d.summary.awaitingGate ? [el('span', { class: 'badge b-blue' }, ['等待门禁确认'])] : []),
      ...(d.run?.fake === true ? [el('span', { class: 'badge' }, ['演示模式（FAKE）'])] : []),
      ...(d.run?.fake === false ? [el('span', { class: 'badge b-amber' }, ['真模型'])] : []),
      el('span', { class: 'muted' }, [
        `${d.summary.done}/${d.summary.total} 实例结束${failed > 0 ? ` · ${failed} 失败` : ''}`,
      ]),
      el('span', { class: 'muted' }, [`时长 ${fmtDuration(d.durationS)}`]),
      el('span', { class: 'muted', title: `${d.tokens.covered}/${d.tokens.of} 实例上报用量` }, [
        `token ${usage.total}`,
        ...usage.parts.map((p) => ` · ${p.label} ${p.value}`),
      ]),
      ...(d.orphans.length > 0 ? [el('span', { class: 'badge b-red' }, [`孤儿 ${d.orphans.length}`])] : []),
    ]);
    const graphLine = el('div', { class: 'kv' }, [
      el('span', { class: 'mono' }, [`图 ${g?.graphId ?? d.summary.graph}`]),
      g !== null && g.available
        ? el('span', { class: 'muted' }, [
            g.source === 'adopted' ? '（来源：采纳图制品）' : g.source === 'registered' ? '（来源：注册图）' : '（来源：内置图）',
          ])
        : el('span', { class: 'muted' }, ['（显式路径图，内容未随 run 存档——说明见下方「图」区）']),
    ]);
    const adoptedLine =
      d.adopted !== null
        ? el('div', { class: 'kv' }, [
            el('span', { class: 'muted' }, [`采纳切换：${d.adopted.graph}（来自 ${d.adopted.inst} 的图制品）`]),
            saveGraphBtn(),
            ...(saveGraphNote !== null ? [el('span', { class: 'muted' }, [saveGraphNote])] : []),
          ])
        : null;
    const taskQuote =
      d.run?.task !== undefined
        ? el('div', { class: 'task-quote' }, [d.run.task])
        : el('div', { class: 'muted' }, ['（旧日志无任务记录）']);
    headBox.replaceChildren(kv, graphLine, ...(adoptedLine !== null ? [adoptedLine] : []), taskQuote);
  }

  function renderGraph(d: RunDetail, g: GraphResp | null): void {
    if (g === null) {
      graphBox.replaceChildren(el('div', { class: 'muted' }, ['图数据不可读']));
      return;
    }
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
      ['ok', '成功'],
      ['run', '进行'],
      ['ready', '就绪'],
      ['fail', '失败'],
    ];
    const legend = el('div', { class: 'kv glegend' }, [
      el('span', { class: 'muted' }, ['执行叠加：']),
      ...legendItems.map(([k, label]) =>
        el('span', { class: 'lgspan' }, [el('i', { class: `lg lg-${k}` }), ` ${label}`]),
      ),
      el('span', { class: 'muted' }, ['· 虚线弯边 = 失败路由回边（触发后变实线红）·「门禁」= 该边需人工确认后才放行']),
    ]);
    const holder = el('div', { class: 'gsvg-wrap' });
    holder.innerHTML = graphSVG(
      g.graph,
      aggregateInsts(d.insts),
      {
        gates: d.gates.map((x) => ({ from: x.from, to: x.to })),
        routes: d.routes.map((x) => ({ from: x.from, to: x.to, on: x.on })),
      },
      selectedNode,
    );
    graphBox.replaceChildren(legend, holder);
  }

  /** 刀 2b：选中节点的实例明细抽屉（fanout 多轨/重试多 attempt 逐实例成卡） */
  function renderDrawer(d: RunDetail, g: GraphResp | null): void {
    if (selectedNode === null) {
      drawer.classList.add('off');
      drawer.replaceChildren();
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
      cards.push(
        el('div', { class: 'instCard' }, [
          el('div', { class: 'kv' }, [
            el('span', { class: 'mono' }, [i.inst]),
            el('span', { class: `badge ${phaseClass(i.phase)}` }, [i.phase]),
          ]),
          el('div', { class: 'kv muted' }, [
            i.slot !== undefined ? `attempt ${i.attempt} · fanout 轨 ${i.slot}` : `attempt ${i.attempt}`,
          ]),
          ...(i.branch !== undefined ? [el('div', { class: 'kv mono muted' }, [i.branch])] : []),
          ...(i.usage !== undefined ? [el('div', { class: 'kv' }, [`token ${i.usage}`])] : []),
          ...(i.failedKind !== undefined ? [el('div', { class: 'kv' }, [`失败原因：${failureKindLabel(i.failedKind)}`])] : []),
          ...(i.exitReason !== undefined ? [el('div', { class: 'kv muted' }, [i.exitReason])] : []),
          ...(i.worktree !== undefined ? [el('div', { class: 'kv muted mono' }, [i.worktree])] : []),
          el('div', { class: 'kv' }, [openSession]),
        ]),
      );
    }
    drawer.replaceChildren(
      el('div', { class: 'head' }, [el('h3', { class: 'mono' }, [selectedNode]), close]),
      el(
        'div',
        { class: 'sub' },
        [decl !== undefined ? `${decl.preset.raw}${decl.fanout !== undefined ? ' · fanout' : ''}` : '（图数据不可读，节点声明缺失）'],
      ),
      ...(insts.length === 0
        ? [el('div', { class: 'muted', style: 'margin-top:12px' }, ['该节点尚无实例——未调度（上游 when 未过/门禁未放行）或未物化'])]
        : cards),
    );
  }

  function renderActions(d: RunDetail): void {
    const note = el('span', { class: 'muted' }, []);
    if (d.terminal !== null) {
      actionsBox.replaceChildren(
        el('div', { class: 'kv' }, [
          el('span', { class: `badge ${phaseClass(d.terminal.status)}` }, [`终态：${d.terminal.status}`]),
          el('span', { class: 'muted' }, [d.terminal.why]),
        ]),
        ...(d.terminal.mainline !== undefined
          ? [el('div', { class: 'mono muted' }, [`mainline → ${d.terminal.mainline}`])]
          : []),
      );
      return;
    }
    if (actioning) {
      actionsBox.replaceChildren(el('span', { class: 'muted' }, ['已触发 CLI 子进程——事件到达后自动刷新']));
      return;
    }
    const fire = (buttons: HTMLElement[], run: () => Promise<unknown>): void => {
      actioning = true;
      for (const b of buttons) b.disabled = true;
      void run()
        .then(() => {
          renderActions(d);
          void refresh();
        })
        .catch((e: Error) => {
          actioning = false;
          actionsBox.replaceChildren();
          renderActions(d);
          actionsBox.append(errorBar(e.message));
        });
    };
    const box = el('div', { class: 'kv' }, [note]);
    if (d.summary.awaitingGate) {
      const pass = el('button', { class: 'primary' }, ['放行（confirm）']);
      const abort = el('button', { class: 'danger' }, ['放弃（confirm --abort）']);
      pass.addEventListener('click', () => fire([pass, abort], () => api.confirm(slug, runId, false)));
      abort.addEventListener('click', () => fire([pass, abort], () => api.confirm(slug, runId, true)));
      note.textContent = 'run 停在人工门禁——放行续跑下游，或放弃（下游 cancelled，终态 aborted）';
      box.append(pass, abort);
    } else {
      const resume = el('button', {}, ['resume（断点续跑）']);
      resume.addEventListener('click', () => fire([resume], () => api.resume(slug, runId)));
      note.textContent =
        d.orphans.length > 0 ? `检测到 ${d.orphans.length} 个孤儿实例——resume 重放处理` : 'run 未终结';
      box.append(resume);
    }
    actionsBox.replaceChildren(box);
  }

  function renderDecision(d: RunDetail): void {
    if (d.decision === null || d.decision === undefined) {
      decisionBox.replaceChildren(
        el('div', { class: 'muted' }, ['本次直接指定了图（未经 agent 现场构图），因此没有构图决策记录。']),
      );
      return;
    }
    decisionBox.replaceChildren(
      el('div', { class: 'meta-block' }, [
        el('div', { class: 'muted' }, ['构图决策记录（agent 现场构图的产物，登记树回读）']),
        el('pre', {}, [JSON.stringify(d.decision, null, 2)]),
      ]),
    );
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
          el('td', {}, [el('span', { class: `badge ${phaseClass(i.phase)}` }, [i.phase])]),
          el('td', { class: 'mono' }, [i.branch ?? '']),
          el('td', { ...(usage !== null ? { title: i.usage! } : {}) }, [usage !== null ? usage.total : '']),
          el('td', {}, [outcome]),
        ]),
      );
    }
    instsBox.replaceChildren(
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

  function renderGates(d: RunDetail): void {
    if (d.gates.length === 0) {
      gatesBox.replaceChildren(el('div', { class: 'muted' }, ['无门禁触发']));
      return;
    }
    const items: (string | HTMLElement)[] = [];
    for (const g of d.gates) items.push(el('div', {}, [`${g.from} → ${g.to}（on ${g.on}）——已触发的一次性门禁`]));
    gatesBox.replaceChildren(...items);
  }

  function renderRoutes(d: RunDetail): void {
    if (d.routes.length === 0) {
      routesBox.replaceChildren(el('div', { class: 'muted' }, ['无路由触发']));
      return;
    }
    const rows: HTMLElement[] = [];
    for (const r of d.routes) {
      rows.push(
        el('div', {}, [
          `${r.from} → ${r.to}（on ${r.on}）`,
          r.with.length > 0 ? el('span', { class: 'muted' }, [` with: ${r.with.join(', ')}`]) : null,
        ]),
      );
    }
    routesBox.replaceChildren(...rows);
  }

  async function refreshArts(): Promise<void> {
    if (!alive) return;
    try {
      const next = await api.artifacts(slug, runId);
      if (!alive) return;
      arts = next;
      drawArts();
    } catch {
      // 制品树读取失败保持原状（详情主请求的异常已呈现于 errBox）
    }
  }

  /** 查看器宿主：drawArts 按打开路径就地插在所属实例组下（页尾固定会让短制品够不着视口）。
   * refresh 周期重建树会丢内容——已取文本缓存于 openedContent，重绘时同步回填（不重取、不滚动）。 */
  let viewerHost: HTMLElement | null = null;
  let openedContent: string | null = null;

  function renderViewerInto(host: HTMLElement, path: string, text: string): void {
    const close = el('button', {}, ['关闭']);
    close.addEventListener('click', () => {
      openedPath = null;
      openedContent = null;
      drawArts();
    });
    host.replaceChildren(
      el('div', { class: 'kv', style: 'margin:0.5rem 0' }, [el('span', { class: 'mono' }, [path]), close]),
      el('pre', {}, [text]),
    );
  }

  function drawArts(): void {
    viewerHost = null;
    if (arts === null) {
      artsBox.replaceChildren(el('div', { class: 'muted' }, ['…']));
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
      tree.append(el('div', { class: 'art-inst' }, [inst, meta?.preset !== undefined ? ` · ${meta.preset}` : '']));
      if (meta?.inputs !== undefined) {
        const ins = Object.entries(meta.inputs)
          .map(([k, v]) => `${k} ← ${v}`)
          .join('，');
        if (ins.length > 0) tree.append(el('div', { class: 'muted' }, [`输入：${ins}`]));
      }
      for (const it of items) {
        const item = el('div', { class: `art-item mono${openedPath === it.path ? ' open' : ''}` }, [it.path]);
        item.addEventListener('click', () => {
          const refetch = openedPath !== it.path;
          openedPath = it.path;
          openedContent = null;
          drawArts();
          if (viewerHost !== null) viewerHost.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (refetch) void fetchArtifact(it.path);
        });
        tree.append(item);
      }
      if (items.some((it) => it.path === openedPath)) {
        const host = el('div', { class: 'artView' });
        if (openedContent !== null) renderViewerInto(host, openedPath!, openedContent);
        else host.append(el('div', { class: 'muted', style: 'margin:0.5rem 0' }, [`读取 ${openedPath}…`]));
        tree.append(host);
        viewerHost = host;
      }
    }
    artsBox.replaceChildren(el('div', { class: 'muted mono' }, [arts.ref]), tree);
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
      renderHead(d, g);
      renderGraph(d, g);
      renderDrawer(d, g);
      renderActions(d);
      renderDecision(d);
      renderInsts(d);
      renderGates(d);
      renderRoutes(d);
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

  void refresh();
  return () => {
    alive = false;
    events.close();
    clearInterval(guard);
    window.removeEventListener('keydown', onKey);
  };
}
