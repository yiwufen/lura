/**
 * 壳骨架（M20 T20.3，ADR-012 决策 2；结构移植自 dsh web AppFrame + SidebarRoot，MIT）：
 * 侧栏列（收起 = 56px rail，网格轨过渡）+ 内容列。侧栏常驻，路由只换内容区（main.ts 编排）。
 */
import { el } from './util.ts';
import { brandMarkElement } from './brand.ts';
import { renderSidebar, type SidebarHandle } from './sidebar.ts';
import { openLaunch } from './launch.ts';
import { hrefGraphs, hrefStudio } from './router.ts';
import { currentTheme, toggleTheme } from './theme.ts';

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

  // 主题开关（☀=当前暗色点按切亮；☾=当前亮色点按切暗；FE0E 强制文字形态防 emoji 彩色渲染）
  const themeBtn = el('button', { class: 'sbIconButton sbTheme' }, []);
  const reflectTheme = (): void => {
    const isLight = currentTheme() === 'light';
    themeBtn.textContent = isLight ? '☾\uFE0E' : '☀\uFE0E';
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
    { class: 'sbBrand', title: '回到欢迎页' },
    [brandMarkElement('sbBrandMark'), 'orchestra'],
  );
  brand.addEventListener('click', () => {
    location.hash = '#/';
  });

  const newRun = el('button', { class: 'sbNewSession', title: '发起 run' }, ['＋', el('span', { class: 'sbNewLabel' }, ['发起 run'])]);
  newRun.addEventListener('click', () => openLaunch());

  const sidebar = renderSidebar();
  // 收起态（rail）导航：sbRegion 整体隐藏后图工坊/图库会失联——补两个图标入口
  const railLinks = el('div', { class: 'sbRailLinks' }, [
    el('a', { href: hrefStudio, title: '图工坊（聊天构图）', 'aria-label': '图工坊' }, ['✦']),
    el('a', { href: hrefGraphs, title: '图库', 'aria-label': '图库' }, ['◇']),
  ]);
  const foot = el('div', { class: 'sbFoot' }, ['dsh-orchestra web · 仅本机访问']);

  const sidebarCol = el('div', { class: 'sidebarCol' }, [
    el('div', { class: 'sbRoot' }, [
      el('div', { class: 'sbLogoRow' }, [brand, themeBtn, toggle]),
      newRun,
      railLinks,
      el('div', { class: 'sbRegion' }, [sidebar.node]),
      foot,
    ]),
  ]);

  const frame = el('div', { class: 'frame' }, [sidebarCol, main]);
  if (collapsed) frame.setAttribute('data-collapsed', '');
  root.append(frame);
  return { main, sidebar };
}
