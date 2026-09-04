import { api, type ProjectsResp } from './api.ts';
import { el, errorBar } from './util.ts';
import { hrefProject } from './router.ts';

/** `#/` 项目列表（数据 = GET /api/projects；init 不界面化——一次性环境装配走 CLI，ADR-011 决策 3） */
export function renderProjects(app: HTMLElement): void {
  const list = el('div', { class: 'cards' });
  app.append(
    el('main', {}, [
      el('header', { class: 'page' }, [
        el('h1', {}, ['dsh-orchestra']),
        el('span', { class: 'muted' }, ['web 监督面（本机 127.0.0.1）']),
      ]),
      list,
    ]),
  );
  void api
    .projects()
    .then((data: ProjectsResp) => {
      if (data.projects.length === 0) {
        list.append(
          el('div', { class: 'empty' }, [
            '暂无项目——初始化走 CLI：',
            el('code', {}, ['dsh-orchestra init --project <slug> --source <repo>']),
          ]),
        );
        return;
      }
      for (const p of data.projects) {
        const latest = p.runs[0];
        list.append(
          el('a', { class: 'card', href: hrefProject(p.slug) }, [
            el('div', { class: 'card-title' }, [p.slug]),
            el('div', { class: 'muted' }, [
              p.runs.length > 0 ? `${p.runs.length} 个 run · 最新：${latest!.status}` : '尚无 run',
            ]),
          ]),
        );
      }
    })
    .catch((e: Error) => list.replaceChildren(errorBar(e.message)));
}
