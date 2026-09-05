/**
 * 工作区浏览器（M20 T20.3；分组会话树结构移植自 dsh web WorkspaceBrowser + tree.ts + Rows，MIT）：
 * 图工坊置顶特殊工作区 → 图库（M21 注册图 + 内置图）→ 项目分组（可折叠）→ run 会话行（状态点 + 标题 + 相对时间）。
 * 数据 = api.projects()（5s 轮询 + 路由切换即刷）；搜索为客户端过滤。
 */
import { api, type ProjectsResp, type RunSummary } from './api.ts';
import { el, dotClass, relativeTimeLabel, truncate } from './util.ts';
import { hrefGraphs, hrefRun, hrefStudio, type Route } from './router.ts';

export interface SidebarHandle {
  node: HTMLElement;
  /** 路由变化：刷新选中态 */
  select(route: Route): void;
  /** 立即拉一次数据（新 run 发现等场景） */
  refresh(): void;
  destroy(): void;
}

export function renderSidebar(): SidebarHandle {
  const input = el('input', { type: 'search', placeholder: '搜索 run…', 'aria-label': '搜索 run' }) as HTMLInputElement;
  const list = el('div', { class: 'wbList' });
  const studioRow = el('div', { class: 'wbStudioRow', role: 'link' }, [
    el('span', { class: 'glyph' }, ['✦']),
    el('span', { class: 'title' }, ['图工坊（聊天构图）']),
  ]);
  studioRow.addEventListener('click', () => {
    location.hash = hrefStudio;
  });
  const libraryRow = el('div', { class: 'wbStudioRow', role: 'link' }, [
    el('span', { class: 'glyph' }, ['◇']),
    el('span', { class: 'title' }, ['图库（注册图 / 内置图）']),
  ]);
  libraryRow.addEventListener('click', () => {
    location.hash = hrefGraphs;
  });

  const node = el('div', {}, [
    el('div', { class: 'wbSearch' }, [input]),
    el(
      'div',
      { class: 'wbSection' },
      [studioRow, el('div', { class: 'wbHint' }, ['与 agent 聊天制作和调整图，定稿入图库'])],
    ),
    el('div', { class: 'wbSection' }, [libraryRow]),
    el('div', { class: 'wbSection' }, [list]),
  ]);

  let route: Route = { view: 'welcome' };
  let data: ProjectsResp | null = null;
  /** 折叠态与排序是纯视图本地状态：重绘保留 */
  let collapsed = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function sessionTitle(r: RunSummary): string {
    return r.task !== null && r.task.length > 0 ? truncate(r.task, 26) : r.run;
  }

  function draw(): void {
    if (data === null) {
      list.replaceChildren(el('div', { class: 'wbEmpty' }, ['…']));
      return;
    }
    const q = input.value.trim().toLowerCase();
    const projects = data.projects
      .map((p) => ({
        slug: p.slug,
        runs: p.runs.filter(
          (r) => q === '' || r.run.toLowerCase().includes(q) || (r.task ?? '').toLowerCase().includes(q) || r.graph.toLowerCase().includes(q),
        ),
      }))
      .filter((p) => q !== '' || p.runs.length > 0);
    if (projects.length === 0) {
      list.replaceChildren(el('div', { class: 'wbEmpty' }, [q !== '' ? '无匹配 run' : '暂无项目——CLI `dsh-orchestra init` 创建']));
      return;
    }
    const sections: HTMLElement[] = [];
    for (const p of projects) {
      const open = !collapsed.has(p.slug) || q !== '';
      const head = el('div', { class: 'wbProjectRow', ...(open ? { 'data-open': true } : {}) }, [
        el('span', { class: 'arrow' }, ['▶']),
        el('span', {}, [p.slug]),
        el('span', { class: 'count' }, [String(p.runs.length)]),
      ]);
      head.addEventListener('click', () => {
        if (collapsed.has(p.slug)) collapsed.delete(p.slug);
        else collapsed.add(p.slug);
        draw();
      });
      const section = el('div', { class: 'wbSection' }, [head]);
      if (open) {
        for (const r of p.runs) {
          const selected = (route.view === 'run' || route.view === 'session') && route.slug === p.slug && route.runId === r.run;
          const row = el(
            'div',
            { class: `wbSessionRow${selected ? ' selected' : ''}`, role: 'link', title: `${r.run} · ${r.graph}` },
            [
              el('span', { class: 'slot' }, [el('i', { class: `dot ${dotClass(r.status, r.awaitingGate)}` })]),
              el('span', { class: 'title' }, [sessionTitle(r)]),
              el('span', { class: 'time' }, [r.updatedAt !== undefined ? relativeTimeLabel(r.updatedAt) : '']),
            ],
          );
          row.addEventListener('click', () => {
            location.hash = hrefRun(p.slug, r.run);
          });
          section.append(row);
        }
        if (p.runs.length === 0) section.append(el('div', { class: 'wbEmpty' }, ['（无 run）']));
      }
      sections.push(section);
    }
    list.replaceChildren(...sections);
  }

  async function refresh(): Promise<void> {
    try {
      const next = await api.projects();
      data = next;
      draw();
    } catch {
      // 轮询失败保持原状；项目面错误不打断当前会话视图
    }
  }

  input.addEventListener('input', () => draw());
  timer = setInterval(() => void refresh(), 5_000);
  void refresh();

  return {
    node,
    select(next: Route): void {
      route = next;
      studioRow.classList.toggle('selected', next.view === 'studio' || next.view === 'studioSession');
      libraryRow.classList.toggle('selected', next.view === 'graphs');
      draw();
    },
    refresh(): void {
      void refresh();
    },
    destroy(): void {
      if (timer !== undefined) clearInterval(timer);
    },
  };
}
