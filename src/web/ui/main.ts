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

type Dispose = (() => void) | undefined;

let disposeCurrent: Dispose;
let shell: Shell;

function mount(route: Route): void {
  disposeCurrent?.();
  disposeCurrent = undefined;
  if (shell === undefined) return;
  const main = shell.main;
  main.replaceChildren();
  if (route.view === 'dashboard') disposeCurrent = renderDashboard(main);
  else if (route.view === 'studio') disposeCurrent = renderStudio(main);
  else if (route.view === 'studioSession') disposeCurrent = renderStudio(main, route.id);
  else if (route.view === 'graphs') renderGraphs(main, route.id);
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
