/**
 * 壳骨架（M20 T20.3，ADR-012 决策 2；结构移植自 dsh web AppFrame + SidebarRoot，MIT）：
 * 侧栏列（收起 = 56px rail，网格轨过渡）+ 内容列。侧栏常驻，路由只换内容区（main.ts 编排）。
 */
import { el } from './util.ts';
import { renderSidebar, type SidebarHandle } from './sidebar.ts';
import { openLaunch } from './launch.ts';

export interface Shell {
  /** 内容区挂载点（路由视图渲染于此） */
  main: HTMLElement;
  sidebar: SidebarHandle;
}

export function buildShell(root: HTMLElement): Shell {
  const collapsed = localStorage.getItem('sb-collapsed') === '1';
  const main = el('div', { class: 'centerCol' });

  const toggle = el('button', { class: 'sbIconButton', title: collapsed ? '展开侧栏' : '收起侧栏', 'aria-label': '切换侧栏' }, ['▤']);
  const apply = (nowCollapsed: boolean): void => {
    if (nowCollapsed) frame.setAttribute('data-collapsed', '');
    else frame.removeAttribute('data-collapsed');
    localStorage.setItem('sb-collapsed', nowCollapsed ? '1' : '0');
    toggle.textContent = nowCollapsed ? '▸' : '▤';
    toggle.title = nowCollapsed ? '展开侧栏' : '收起侧栏';
  };
  toggle.addEventListener('click', () => apply(!frame.hasAttribute('data-collapsed')));

  const brand = el(
    'button',
    { class: 'sbBrand', title: '回到欢迎页' },
    [el('span', { class: 'sbBrandMark' }, ['◈']), 'orchestra'],
  );
  brand.addEventListener('click', () => {
    location.hash = '#/';
  });

  const newRun = el('button', { class: 'sbNewSession', title: '发起 run' }, ['＋', el('span', { class: 'sbNewLabel' }, ['发起 run'])]);
  newRun.addEventListener('click', () => openLaunch());

  const sidebar = renderSidebar();
  const foot = el('div', { class: 'sbFoot' }, ['dsh-orchestra web · 本机回环']);

  const sidebarCol = el('div', { class: 'sidebarCol' }, [
    el('div', { class: 'sbRoot' }, [
      el('div', { class: 'sbLogoRow' }, [brand, toggle]),
      newRun,
      el('div', { class: 'sbRegion' }, [sidebar.node]),
      foot,
    ]),
  ]);

  const frame = el('div', { class: 'frame' }, [sidebarCol, main]);
  if (collapsed) frame.setAttribute('data-collapsed', '');
  root.append(frame);
  return { main, sidebar };
}
