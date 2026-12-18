/**
 * 壳骨架（M20 T20.3，ADR-012 决策 2）：
 * 侧栏列（收起 = 56px rail，网格轨过渡）+ 内容列。侧栏常驻，路由只换内容区（main.ts 编排）。
 * 视觉：品牌行 + 发起按钮 + 搜索 + 导航/项目树；图标走内联 SVG（icon.ts），不用字符符号。
 */
import { el } from './util.ts';
import { brandMarkElement } from './brand.ts';
import { renderSidebar, type SidebarHandle } from './sidebar.ts';
import { openLaunch } from './launch.ts';
import { hrefGraphs, hrefStudio } from './router.ts';
import { currentTheme, toggleTheme } from './theme.ts';
import { attachColResize, readPaneWidth } from './colresize.ts';
import { iconElement } from './icon.ts';

export interface Shell {
  /** 内容区挂载点（路由视图渲染于此） */
  main: HTMLElement;
  sidebar: SidebarHandle;
}

const SB_W_KEY = 'dsh-orchestra:sidebarWidth';

export function buildShell(root: HTMLElement): Shell {
  const collapsed = localStorage.getItem('sb-collapsed') === '1';
  const main = el('div', { class: 'centerCol' });

  const toggle = el('button', { class: 'sbIconButton', title: collapsed ? '展开侧栏' : '收起侧栏', 'aria-label': '切换侧栏' }, [
    iconElement('panel-left'),
  ]);
  const frame = el('div', { class: 'frame' }, [main]);
  const apply = (nowCollapsed: boolean): void => {
    if (nowCollapsed) {
      frame.setAttribute('data-collapsed', '');
      // 收起态由 [data-collapsed] 规则接管 56px；内联列宽会盖住它，必须清掉
      frame.style.gridTemplateColumns = '';
    } else {
      frame.removeAttribute('data-collapsed');
      applyWidth(readPaneWidth(SB_W_KEY, 264, 200, 460));
    }
    localStorage.setItem('sb-collapsed', nowCollapsed ? '1' : '0');
    toggle.title = nowCollapsed ? '展开侧栏' : '收起侧栏';
  };
  toggle.addEventListener('click', () => apply(!frame.hasAttribute('data-collapsed')));

  // 主题开关：亮色显示月亮（点按切暗），暗色显示太阳
  const themeBtn = el('button', { class: 'sbIconButton sbTheme' }, []);
  const reflectTheme = (): void => {
    const isLight = currentTheme() === 'light';
    themeBtn.replaceChildren(iconElement(isLight ? 'moon' : 'sun'));
    themeBtn.title = isLight ? '切换暗色模式' : '切换亮色模式';
    themeBtn.setAttribute('aria-label', themeBtn.title);
  };
  themeBtn.addEventListener('click', () => {
    toggleTheme();
    reflectTheme();
  });
  reflectTheme();

  const brand = el(
    'button',
    { class: 'sbBrand', title: '回到工作台' },
    [brandMarkElement('sbBrandMark'), 'orchestra'],
  );
  brand.addEventListener('click', () => {
    location.hash = '#/';
  });

  const newRun = el('button', { class: 'sbNewSession', title: '发起 run' }, [
    iconElement('pencil'),
    el('span', { class: 'sbNewLabel' }, ['发起 run']),
  ]);
  newRun.addEventListener('click', () => openLaunch());

  const sidebar = renderSidebar();
  // 收起态（rail）导航：sbRegion 整体隐藏后图工坊/图库会失联——补两个图标入口
  const railLinks = el('div', { class: 'sbRailLinks' }, [
    el('a', { href: hrefStudio, title: '图工坊（聊天构图）', 'aria-label': '图工坊' }, [iconElement('sparkles')]),
    el('a', { href: hrefGraphs, title: '图库', 'aria-label': '图库' }, [iconElement('diagram')]),
  ]);
  const foot = el('div', { class: 'sbFoot' }, ['仅本机访问']);

  const sidebarCol = el('div', { class: 'sidebarCol' }, [
    el('div', { class: 'sbRoot' }, [
      el('div', { class: 'sbLogoRow' }, [brand, themeBtn, toggle]),
      newRun,
      railLinks,
      el('div', { class: 'sbRegion' }, [sidebar.node]),
      foot,
    ]),
  ]);
  if (collapsed) frame.setAttribute('data-collapsed', '');
  // 侧栏列宽可拖拽（收起成 rail 时禁用）；展开时恢复上次宽度
  const applyWidth = (w: number): void => {
    frame.style.gridTemplateColumns = `${Math.round(w)}px 1fr`;
  };
  if (!collapsed) applyWidth(readPaneWidth(SB_W_KEY, 264, 200, 460));
  sidebarCol.append(
    attachColResize({
      target: sidebarCol,
      apply: applyWidth,
      edge: 'right',
      storageKey: SB_W_KEY,
      min: 200,
      max: 460,
      enabled: () => !frame.hasAttribute('data-collapsed'),
      label: '调整侧栏宽度',
    }),
  );
  frame.replaceChildren(sidebarCol, main);
  root.append(frame);
  return { main, sidebar };
}

