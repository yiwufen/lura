import { CSS } from './style.ts';
import { parseHash, type Route } from './router.ts';
import { renderProjects } from './view-projects.ts';
import { renderProject } from './view-project.ts';
import { renderRun } from './view-run.ts';

/** 视图返回的清理函数：离开路由时停轮询/SSE；无副作用视图返回 undefined */
type Dispose = (() => void) | undefined;

let disposeCurrent: Dispose;

function mount(route: Route): void {
  disposeCurrent?.();
  disposeCurrent = undefined;
  const app = document.getElementById('app');
  if (app === null) return;
  app.replaceChildren();
  let dispose: Dispose;
  if (route.view === 'projects') dispose = renderProjects(app);
  else if (route.view === 'project') dispose = renderProject(app, route.slug);
  else dispose = renderRun(app, route.slug, route.runId);
  disposeCurrent = dispose;
}

document.head.appendChild(document.createElement('style')).textContent = CSS;
window.addEventListener('hashchange', () => mount(parseHash(location.hash)));
mount(parseHash(location.hash));
