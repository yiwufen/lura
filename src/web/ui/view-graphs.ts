import { automaticGraph, graphChoices } from './graphChoices.ts';
import { openLaunch } from './launch.ts';
import { api, type GraphsResp, type PresetSpecView } from './api.ts';
import { el, errorBar } from './util.ts';
import { graphSVG } from './graph.ts';
import { loadSpecs, renderNodeInfo } from './nodeinfo.ts';
import { filterVisibleGraphs, readArchivedGraphIds, setGraphArchived } from './graphArchive.ts';
import type { GraphDoc } from '../../graph/schema.ts';

export function renderGraphs(main: HTMLElement, preselect?: string): void {
  const errBox = el('div', {});
  const listBox = el('div', { class: 'gLibList' });
  const previewBox = el('div', { class: 'gLibPreview' });

  main.append(
    el('div', { class: 'contentHead' }, [el('h1', {}, ['图库'])]),
    el('div', { class: 'contentScroll libraryScroll' }, [
      errBox, el('div', { class: 'gLib' }, [listBox, previewBox]),
    ]),
  );

  let selected: string | null = preselect ?? null;
  let archivedOpen = false; // 「已归档」视图展开态（纯视图状态）：展开 = 列表换列已归档图（行上「恢复」回列）
  let specs: PresetSpecView[] | null = null; // preset 契约（节点契约卡数据源；异步到达补绘）
  let curDoc: GraphDoc | null = null;
  let selNode: string | null = null;
  const holder = el('div', { class: 'gsvg-wrap' });
  const nodePanel = el('div', {});
  void loadSpecs().then((s) => {
    specs = s;
    if (curDoc !== null && selNode !== null) nodePanel.replaceChildren(renderNodeInfo(curDoc, selNode, specs));
  });

  function drawGraph(): void {
    if (curDoc === null) return;
    holder.innerHTML = graphSVG(curDoc, new Map(), { gates: [], routes: [] }, selNode);
  }

  function drawPanel(): void {
    if (curDoc === null || selNode === null) {
      nodePanel.replaceChildren(el('div', { class: 'gNodeHint' }, ['选择一个步骤，查看它的任务和产出。']));
      return;
    }
    nodePanel.replaceChildren(renderNodeInfo(curDoc, selNode, specs));
  }

  holder.addEventListener('click', (ev) => {
    const name = (ev.target as Element).closest('g.gnode')?.getAttribute('data-node') ?? null;
    if (name === null || curDoc === null) return;
    selNode = selNode === name ? null : name; // 再点同节点取消（与 run 图一致）
    drawGraph();
    drawPanel();
  });

  function rowAct(id: string, archived: boolean): HTMLButtonElement {
    const label = archived ? '恢复' : '归档';
    const button = el('button', {
      class: 'wbProjAct', type: 'button', 'aria-label': `${label} ${id}`,
      title: archived ? '重新显示在图库和发起表单中' : '从图库和发起表单隐藏，之后可以恢复',
    }, [label]);
    button.onclick = () => {
      setGraphArchived(id, !archived);
      void load();
    };
    return button;
  }

  async function load(): Promise<void> {
    let data: GraphsResp;
    try {
      data = await api.graphs();
    } catch (e) {
      errBox.replaceChildren(errorBar((e as Error).message));
      return;
    }
    errBox.replaceChildren();
    const archivedIds = readArchivedGraphIds();
    const archivedList = data.graphs.filter((g) => archivedIds.has(g.id));
    // 归档图全部恢复后归档视图自动回到图列表（不再停在空归档视图）
    if (archivedOpen && archivedList.length === 0) archivedOpen = false;
    /** 列表换列集合：常态/深链列可见图；「已归档」展开态换列已归档图（行上恢复） */
    const listed = graphChoices(archivedOpen ? archivedList : filterVisibleGraphs(data.graphs, archivedIds));
    selected = listed.find((g) => g.id === selected)?.id ?? listed[0]?.id ?? null;
    const rows = listed.map((g) => {
      const archived = archivedIds.has(g.id);
      const pick = el('button', {
        type: 'button', class: 'gLibPick', 'aria-pressed': String(selected === g.id),
        title: g.description ?? g.id,
      }, [
        ...(g.description ? [el('span', { class: 'gLibPurpose' }, [g.description])] : []),
        el('span', { class: 'gLibIdentity' }, [
          el('span', { class: 'mono', title: g.id }, [g.id]),
          g.source === 'registered' ? '自建' : '内置',
        ]),
      ]);
      pick.onclick = () => {
        if (selected === g.id && curDoc) return;
        selected = g.id;
        for (const b of listBox.querySelectorAll('.gLibPick')) b.setAttribute('aria-pressed', String(b === pick));
        void openPreview(g.id);
      };
      return el('div', { class: 'gLibRow' }, [
        pick,
        archived || g.source === 'registered' ? rowAct(g.id, archived) : null,
      ]);
    });
    const parts: HTMLElement[] = [];
    if (archivedList.length > 0) {
      const toggle = el(
        'button',
        {
          class: 'wbArchToggle',
          type: 'button',
          'aria-expanded': String(archivedOpen),
          title: archivedOpen ? '收起已归档图，回到图列表' : '查看已归档图（图数据保留，可在此恢复）',
        },
        [archivedOpen ? '‹ 返回图列表' : `已归档（${archivedList.length}）`],
      ) as HTMLButtonElement;
      toggle.addEventListener('click', () => {
        archivedOpen = !archivedOpen;
        void load();
      });
      parts.push(toggle);
    }
    parts.push(
      ...(rows.length > 0
        ? rows
        : [
            el('div', { class: 'wbEmpty' }, [
              data.graphs.length === 0
                ? '还没有图。可以去图工坊创建一张。'
                : '所有图都已归档，可在「已归档」中恢复。',
            ]),
          ]),
    );
    listBox.replaceChildren(...parts);
    listBox.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' });
    if (selected !== null) void openPreview(selected);
    else {
      curDoc = null;
      previewBox.replaceChildren();
    }
  }

  async function openPreview(id: string): Promise<void> {
    curDoc = null;
    previewBox.replaceChildren(el('div', { class: 'muted' }, [`读取 ${id}…`]));
    try {
      const g = await api.graphById(id);
      if (id !== selected) return;
      if (!g.available || g.graph === undefined) {
        previewBox.replaceChildren(errorBar(g.reason ?? '图数据不可读'));
        return;
      }
      const doc = g.graph;
      curDoc = doc;
      selNode = null; // 换图重置节点选中
      const archivedNow = readArchivedGraphIds().has(g.graphId);
      const automatic = automaticGraph({ source: g.source ?? '', id });
      const launch = el('button', { type: 'button', class: 'primary' }, [automatic ? '使用自动规划' : '用这张图发起']);
      launch.onclick = () => openLaunch(undefined, automatic ? '' : id);
      drawGraph();
      drawPanel();
      previewBox.replaceChildren(
        el('div', { class: 'gLibHead' }, [
          el('h2', { class: 'mono' }, [id]),
          archivedNow ? el('span', { class: 'muted' }, ['恢复后可使用']) : launch,
        ]),
        ...(doc.description ? [el('div', { class: 'gLibDesc' }, [doc.description])] : []),
        holder,
        nodePanel,
      );
      holder.scrollLeft = 0;
      previewBox.scrollTop = 0;
    } catch (e) {
      if (id !== selected) return;
      previewBox.replaceChildren(errorBar((e as Error).message));
    }
  }

  // 深链/预选落在已归档图：首屏换列归档视图（行可见、可恢复），预览照常（数据保留、深链不受影响）
  if (selected !== null && readArchivedGraphIds().has(selected)) archivedOpen = true;
  void load();
}
