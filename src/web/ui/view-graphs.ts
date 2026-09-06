/**
 * `#/graphs` 图库（M21 T21.2，ADR-011 决策 4）：注册图与内置图的清单 + 预览 + 一键发起。
 * 纯读面（api.graphs / api.graphById），预览复用 graph.ts 布局纯函数（无执行叠加）；
 * 预览节点可点开——契约卡（nodeinfo：preset 契约 join，回答「能做什么/产出什么」）；
 * 「用此图发起」= 打开发起弹层并预选（动作面仍是 spawn CLI）。注册图的写入口在 CLI
 * （graphs register / graphs save）——web 是呈现面不是机制层。
 */
import { api, type GraphsResp, type PresetSpecView } from './api.ts';
import { el, errorBar } from './util.ts';
import { graphSVG } from './graph.ts';
import { loadSpecs, renderNodeInfo } from './nodeinfo.ts';
import { openLaunch } from './launch.ts';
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
          '可用的交付流程图都在这里：注册图（图工坊定稿 / run 沉淀）与内置图。点一张图预览结构，点图上的节点看它能做什么、产出什么，或直接用它发起 run。',
          el('details', { style: 'margin-top:4px' }, [
            el('summary', {}, ['数据与命令行']),
            el('div', { class: 'muted', style: 'margin-top:4px' }, [
              '注册图存于 <home>/graphs/（CLI：graphs register 注册，run 详情「沉淀入图库」）；改图 = 改数据文件，删除 = 删文件。',
            ]),
          ]),
        ]),
        el('div', { class: 'gLib' }, [listBox, previewBox]),
      ],
    ),
  );

  let selected: string | null = preselect ?? null;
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

  async function load(): Promise<void> {
    let data: GraphsResp;
    try {
      data = await api.graphs();
    } catch (e) {
      errBox.replaceChildren(errorBar((e as Error).message));
      return;
    }
    const rows: HTMLElement[] = [];
    for (const g of data.graphs) {
      const row = el(
        'div',
        { class: `gLibRow${selected === g.id ? ' selected' : ''}`, role: 'link' },
        [
          el('span', { class: 'mono title' }, [g.id]),
          el('span', { class: `badge${g.source === 'registered' ? ' b-blue' : ''}` }, [g.source === 'registered' ? '注册' : '内置']),
          el('span', { class: 'muted' }, [`${g.nodes} 节点`]),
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
    listBox.replaceChildren(
      ...(rows.length > 0 ? rows : [el('div', { class: 'wbEmpty' }, ['暂无图（CLI graphs register 注册，或 run 详情沉淀采纳图）'])]),
    );
    if (selected !== null && data.graphs.some((g) => g.id === selected)) {
      void openPreview(selected); // 深链进入：行选中态已随渲染落上，补预览
      return;
    }
    const first = data.graphs[0];
    if (first !== undefined) {
      selected = first.id;
      listBox.querySelector('.gLibRow')?.classList.add('selected');
      void openPreview(first.id);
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
      const meta = el('div', { class: 'kv' }, [
        el('span', { class: 'mono' }, [g.graphId]),
        el('span', { class: `badge${g.source === 'registered' ? ' b-blue' : ''}` }, [g.source === 'registered' ? '注册图' : '内置图']),
        el('span', { class: 'muted' }, [`${Object.keys(doc.nodes).length} 节点 · ${doc.edges.length} 数据边`]),
        ...(doc.failureRoutes.length > 0 ? [el('span', { class: 'muted' }, [`${doc.failureRoutes.length} 路由`])] : []),
        ...(doc.interrupts.length > 0 ? [el('span', { class: 'badge b-blue' }, ['含人工门禁'])] : []),
      ]);
      const launch = el('button', { class: 'primary' }, ['用此图发起 run']);
      launch.addEventListener('click', () => {
        openLaunch(undefined, g.graphId);
      });
      drawGraph();
      drawPanel();
      previewBox.replaceChildren(meta, el('div', { class: 'kv', style: 'margin:6px 0' }, [launch]), holder, nodePanel);
    } catch (e) {
      previewBox.replaceChildren(errorBar((e as Error).message));
    }
  }

  void load();
}
