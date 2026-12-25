/**
 * 壳骨架（M20 T20.3，ADR-012 决策 2）：
 * 侧栏列（收起 = 56px rail，网格轨过渡）+ 内容列。侧栏常驻，路由只换内容区（main.ts 编排）。
 * 窄屏（≤760px）侧栏改为覆盖式抽屉：默认收起、顶栏菜单键打开，选中导航 / 点遮罩 / Esc 关闭；
 * 抽屉开合是瞬时状态，不写 localStorage，不影响桌面端的收起偏好与列宽。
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
const MOBILE_QUERY = '(max-width: 760px)';

export function buildShell(root: HTMLElement): Shell {
  let collapsed = localStorage.getItem('sb-collapsed') === '1';
  let mobileOpen = false;
  const mq = window.matchMedia(MOBILE_QUERY);

  const frame = el('div', { class: 'frame' });
  const main = el('div', { class: 'viewMount' });
  const menuBtn = el('button', {
    class: 'sbIconButton',
    title: '打开导航',
    'aria-label': '打开导航',
    'aria-expanded': 'false',
  }, [iconElement('panel-left')]);
  const mobileBar = el('div', { class: 'mobileBar' }, [
    menuBtn,
    el('span', { class: 'mobileBarTitle' }, ['Lura']),
  ]);
  const centerCol = el('div', { class: 'centerCol' }, [mobileBar, main]);

  const toggle = el('button', { class: 'sbIconButton', title: collapsed ? '展开侧栏' : '收起侧栏', 'aria-label': '切换侧栏' }, [
    iconElement('panel-left'),
  ]);

  const sidebar = renderSidebar();
  // 收起态（rail）导航：sbRegion 整体隐藏后图工坊/图库会失联——补两个图标入口
  const railLinks = el('div', { class: 'sbRailLinks' }, [
    el('a', { href: hrefStudio, title: '图工坊（聊天构图）', 'aria-label': '图工坊' }, [iconElement('sparkles')]),
    el('a', { href: hrefGraphs, title: '图库', 'aria-label': '图库' }, [iconElement('diagram')]),
  ]);
  const foot = el('div', { class: 'sbFoot' }, ['仅本机访问']);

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
    [brandMarkElement('sbBrandMark'), 'Lura'],
  );
  brand.addEventListener('click', () => {
    location.hash = '#/';
  });

  const newRun = el('button', { class: 'sbNewSession', title: '发起 run' }, [
    iconElement('pencil'),
    el('span', { class: 'sbNewLabel' }, ['发起 run']),
  ]);
  newRun.addEventListener('click', () => openLaunch());

  const sidebarCol = el('div', { class: 'sidebarCol' }, [
    el('div', { class: 'sbRoot' }, [
      el('div', { class: 'sbLogoRow' }, [brand, themeBtn, toggle]),
      newRun,
      railLinks,
      el('div', { class: 'sbRegion' }, [sidebar.node]),
      foot,
    ]),
  ]);
  const scrim = el('div', { class: 'mobileScrim', 'aria-hidden': 'true' });

  const applyWidth = (w: number): void => {
    if (mq.matches) return;
    frame.style.gridTemplateColumns = `${Math.round(w)}px 1fr`;
  };

  /** 把当前断点与开合状态落到 DOM；桌面恢复 collapsed 偏好，窄屏忽略它 */
  const reflect = (): void => {
    const mobile = mq.matches;
    if (mobile) {
      frame.setAttribute('data-mobile', '');
      frame.removeAttribute('data-collapsed');
      frame.style.gridTemplateColumns = '';
      frame.toggleAttribute('data-mobile-open', mobileOpen);
      sidebarCol.toggleAttribute('inert', !mobileOpen);
      menuBtn.setAttribute('aria-expanded', String(mobileOpen));
      menuBtn.title = mobileOpen ? '关闭导航' : '打开导航';
      menuBtn.setAttribute('aria-label', menuBtn.title);
      // 抽屉里的切换键只在抽屉打开时可达，职责恒为关闭
      toggle.title = '关闭导航';
      toggle.setAttribute('aria-label', toggle.title);
      return;
    }
    frame.removeAttribute('data-mobile');
    frame.removeAttribute('data-mobile-open');
    sidebarCol.toggleAttribute('inert', false);
    menuBtn.setAttribute('aria-expanded', 'false');
    toggle.title = collapsed ? '展开侧栏' : '收起侧栏';
    toggle.setAttribute('aria-label', '切换侧栏');
    if (collapsed) {
      // 收起态由 [data-collapsed] 规则接管 56px；内联列宽会盖住它，必须清掉
      frame.setAttribute('data-collapsed', '');
      frame.style.gridTemplateColumns = '';
    } else {
      frame.removeAttribute('data-collapsed');
      applyWidth(readPaneWidth(SB_W_KEY, 264, 200, 460));
    }
  };

  const setMobileOpen = (open: boolean): void => {
    if (!mq.matches || mobileOpen === open) return;
    mobileOpen = open;
    reflect();
  };
  const setCollapsed = (nowCollapsed: boolean): void => {
    collapsed = nowCollapsed;
    localStorage.setItem('sb-collapsed', nowCollapsed ? '1' : '0');
    reflect();
  };

  toggle.addEventListener('click', () => {
    if (mq.matches) setMobileOpen(!mobileOpen);
    else setCollapsed(!collapsed);
  });
  menuBtn.addEventListener('click', () => setMobileOpen(!mobileOpen));
  scrim.addEventListener('click', () => setMobileOpen(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setMobileOpen(false);
  });
  // 抽屉里的导航、品牌与「发起 run」都会离开抽屉所在的上下文，点完即收起
  sidebarCol.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('a, .sbBrand, .sbNewSession')) setMobileOpen(false);
  });
  mq.addEventListener('change', reflect);
  // 拖文件落在无处理器的区域：拦下浏览器默认的「打开文件」导航，避免整页被替换；各视图自行决定如何接收
  const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const guardFileDrop = (event: DragEvent): void => { if (carriesFiles(event)) event.preventDefault(); };
  // dragenter 一并拦：规范以它作为「接受拖放」的首要信号，只拦 dragover 时部分拖放路径不派发 drop
  window.addEventListener('dragenter', guardFileDrop);
  window.addEventListener('dragover', guardFileDrop);
  window.addEventListener('drop', guardFileDrop);

  // 侧栏列宽可拖拽（收起成 rail 或窄屏抽屉时禁用）；展开时恢复上次宽度
  sidebarCol.append(
    attachColResize({
      target: sidebarCol,
      apply: applyWidth,
      edge: 'right',
      storageKey: SB_W_KEY,
      min: 200,
      max: 460,
      enabled: () => !mq.matches && !frame.hasAttribute('data-collapsed'),
      label: '调整侧栏宽度',
    }),
  );
  reflect();
  frame.replaceChildren(sidebarCol, scrim, centerCol);
  root.append(frame);
  return { main, sidebar };
}
