/**
 * `#/graphs` 图库（M21 T21.2，ADR-011 决策 4）：注册图与内置图的清单 + 预览。
 * 纯读面（api.graphs / api.graphById），预览复用 graph.ts 布局纯函数（无执行叠加）；
 * 预览节点可点开——契约卡（nodeinfo：preset 契约 join，回答「能做什么/产出什么」）；
 * 发起入口不设在此页（图库只回答「有哪些图、长什么样」，发起统一走工作台/侧栏的表单图下拉，
 * 少一个与表单重复的按钮、也少一处必落空的入口）。注册图的写入口在 CLI
 * （graphs register / graphs save）——web 是呈现面不是机制层。
 * 自制图归档（同项目归档语义，graphArchive.ts）：注册图行上「归档」= 从图库列表与发起
 * 表单图下拉隐身，数据保留，组顶「已归档（N）」切换为归档视图（行上「恢复」回列）；
 * 内置图是产品自带，不提供归档。
 */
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
    el(
      'div',
      { class: 'contentScroll' },
      [
        errBox,
        el('div', { class: 'muted', style: 'margin:4px 0 10px' }, [
          '可用的交付流程图都在这里：注册图（图工坊定稿 / run 沉淀）与内置图。点一张图预览结构，点图上的节点看它能做什么、产出什么。要用某张图发起 run，在「＋ 发起 run」表单的图下拉里选它。',
          el('details', { style: 'margin-top:4px' }, [
            el('summary', {}, ['数据与命令行']),
            el('div', { class: 'muted', style: 'margin-top:4px' }, [
              '注册图存于 <home>/graphs/（CLI：graphs register 注册，run 详情「沉淀入图库」）；改图 = 改数据文件，删除 = 删文件。',
              '不想再出现在列表里的自制图可归档（行上「归档」）——仅隐藏，数据保留，「已归档」视图可恢复；内置图不提供归档。',
            ]),
          ]),
        ]),
        el('div', { class: 'gLib' }, [listBox, previewBox]),
      ],
    ),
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
      nodePanel.replaceChildren(el('div', { class: 'gNodeHint' }, ['点图上的节点，看它能做什么、产出什么。']));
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

  /** 行上小动作按钮（归档/恢复）：贴行右；点击不冒泡触发行选中 */
  function rowAct(label: string, tip: string, onClick: () => void): HTMLButtonElement {
    const b = el('button', { class: 'wbProjAct', type: 'button', title: tip, 'aria-label': tip }, [label]) as HTMLButtonElement;
    b.addEventListener('click', (e: Event) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  }

  async function load(): Promise<void> {
    let data: GraphsResp;
    try {
      data = await api.graphs();
    } catch (e) {
      errBox.replaceChildren(errorBar((e as Error).message));
      return;
    }
    const archivedIds = readArchivedGraphIds();
    const archivedList = data.graphs.filter((g) => archivedIds.has(g.id));
    // 归档图全部恢复后归档视图自动回到图列表（不再停在空归档视图）
    if (archivedOpen && archivedList.length === 0) archivedOpen = false;
    /** 列表换列集合：常态/深链列可见图；「已归档」展开态换列已归档图（行上恢复） */
    const listed = archivedOpen ? archivedList : filterVisibleGraphs(data.graphs, archivedIds);
    const rows: HTMLElement[] = [];
    for (const g of listed) {
      const archivedRow = archivedIds.has(g.id);
      const row = el(
        'div',
        { class: `gLibRow${selected === g.id ? ' selected' : ''}`, role: 'link' },
        [
          el('div', { class: 'gLibRowMain' }, [
            el('span', { class: 'mono title' }, [g.id]),
            el('span', { class: `badge${g.source === 'registered' ? ' b-blue' : ''}` }, [g.source === 'registered' ? '注册' : '内置']),
            el('span', { class: 'muted' }, [`${g.nodes} 节点`]),
            // 行动按归档态分流：归档集合里的行一律可「恢复」（含内置图被手工写入偏好的防御态——
            // 归档视图空态承诺「可恢复」就得给恢复路径）；「归档」动作仍只给注册图（内置图是产品自带，不提供归档）
            ...(archivedRow
              ? [
                  rowAct('恢复', `恢复 ${g.id}（重新显示在图列表与发起表单）`, () => {
                    setGraphArchived(g.id, false);
                    void load();
                  }),
                ]
              : g.source === 'registered'
                ? [
                    rowAct('归档', `归档 ${g.id}（从图列表与发起表单隐藏，数据保留，「已归档」可恢复）`, () => {
                      setGraphArchived(g.id, true);
                      void load();
                    }),
                  ]
                : []),
          ]),
          // 描述行（图根字段 description，可选人读元数据）：不点开即见用途/适用场景——单行截断，悬停看全文；缺省整行不出现
          ...(g.description !== undefined
            ? [el('div', { class: 'gLibRowDesc muted', title: g.description }, [g.description])]
            : []),
        ],
      );
      row.addEventListener('click', () => {
        selected = g.id;
        for (const r of rows) r.classList.remove('selected');
        row.classList.add('selected');
        void openPreview(g.id);
      });
      rows.push(row);
    }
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
                ? '暂无图（CLI graphs register 注册，或 run 详情沉淀采纳图）'
                : '（无可见图——已全部归档，上方「已归档」可恢复）',
            ]),
          ]),
    );
    listBox.replaceChildren(...parts);
    if (selected !== null && listed.some((g) => g.id === selected)) {
      void openPreview(selected); // 深链进入：行选中态已随渲染落上，补预览
      return;
    }
    const first = listed[0];
    if (first !== undefined) {
      selected = first.id;
      listBox.querySelector('.gLibRow')?.classList.add('selected');
      void openPreview(first.id);
    } else {
      // 列表为空（全归档/无图）：清掉残留预览，选中态一并复位
      selected = null;
      curDoc = null;
      previewBox.replaceChildren();
    }
  }

  async function openPreview(id: string): Promise<void> {
    previewBox.replaceChildren(el('div', { class: 'muted' }, [`读取 ${id}…`]));
    try {
      const g = await api.graphById(id);
      if (!g.available || g.graph === undefined) {
        previewBox.replaceChildren(errorBar(g.reason ?? '图数据不可读'));
        return;
      }
      const doc = g.graph;
      curDoc = doc;
      selNode = null; // 换图重置节点选中
      const archivedNow = readArchivedGraphIds().has(g.graphId);
      const meta = el('div', { class: 'kv' }, [
        el('span', { class: 'mono' }, [g.graphId]),
        el('span', { class: `badge${g.source === 'registered' ? ' b-blue' : ''}` }, [g.source === 'registered' ? '注册图' : '内置图']),
        el('span', { class: 'muted' }, [`${Object.keys(doc.nodes).length} 节点 · ${doc.edges.length} 数据边`]),
        ...(doc.failureRoutes.length > 0 ? [el('span', { class: 'muted' }, [`${doc.failureRoutes.length} 路由`])] : []),
        ...(doc.interrupts.length > 0 ? [el('span', { class: 'badge b-blue' }, ['含人工门禁'])] : []),
      ]);
      drawGraph();
      drawPanel();
      previewBox.replaceChildren(
        meta,
        // 图描述全文（清单行是截断单行）：与 meta 同区的用途/适用场景一句话，缺省不出现
        ...(doc.description !== undefined ? [el('div', { class: 'gLibDesc' }, [doc.description])] : []),
        // 本页不设发起入口；归档图在发起表单图下拉里也已隐身——如实提示恢复路径
        ...(archivedNow
          ? [el('div', { class: 'kv', style: 'margin:6px 0' }, [el('span', { class: 'muted' }, ['已归档——已从发起表单的图下拉隐藏，在「已归档」视图恢复后可再选用'])])]
          : []),
        holder,
        nodePanel,
      );
    } catch (e) {
      previewBox.replaceChildren(errorBar((e as Error).message));
    }
  }

  // 深链/预选落在已归档图：首屏换列归档视图（行可见、可恢复），预览照常（数据保留、深链不受影响）
  if (selected !== null && readArchivedGraphIds().has(selected)) archivedOpen = true;
  void load();
}
