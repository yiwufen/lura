/**
 * 入口（M20 T20.3）：壳常驻 + 路由只换内容区。视图返回 Dispose（停轮询/SSE）。
 */
import { CSS } from './style.ts';
import { parseHash, type Route } from './router.ts';
import { buildShell, type Shell } from './appframe.ts';
import { renderDashboard } from './view-dashboard.ts';
import { renderStudio } from './view-studio.ts';
import { renderRun } from './view-run.ts';
import { renderSession } from './view-session.ts';
import { renderGraphs } from './view-graphs.ts';
import { applyTheme, readTheme } from './theme.ts';

type Dispose = (() => void) | undefined;

let disposeCurrent: Dispose;
let shell: Shell;

// 主题早于首帧样式落地：html[data-theme] 先于 <style> 注入（缺省暗色；亮色偏好来自 localStorage，
// 与 index.html 首帧预置脚本共用 THEME_KEY，保证脚本加载前不闪暗色）
applyTheme(readTheme());

function mount(route: Route): void {
  disposeCurrent?.();
  disposeCurrent = undefined;
  if (shell === undefined) return;
  const main = shell.main;
  main.replaceChildren();
  if (route.view === 'dashboard') disposeCurrent = renderDashboard(main);
  else if (route.view === 'studio') disposeCurrent = renderStudio(main);
  else if (route.view === 'studioSession') disposeCurrent = renderStudio(main, route.id);
  else if (route.view === 'graphs') disposeCurrent = renderGraphs(main, route.id);
  else if (route.view === 'session') disposeCurrent = renderSession(main, route.slug, route.runId, route.inst);
  else disposeCurrent = renderRun(main, route.slug, route.runId);
  shell.sidebar.select(route);
  shell.sidebar.refresh();
}

document.head.appendChild(document.createElement('style')).textContent = CSS;
const app = document.getElementById('app');
if (app !== null) {
  app.replaceChildren();
  shell = buildShell(app);
  window.addEventListener('hashchange', () => mount(parseHash(location.hash)));
  mount(parseHash(location.hash));
}
