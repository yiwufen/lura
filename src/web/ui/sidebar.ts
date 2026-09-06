/**
 * 工作区浏览器（M20 T20.3；分组会话树结构移植自 dsh web WorkspaceBrowser + tree.ts + Rows，MIT）：
 * 进行中组（跨项目活跃 run 置顶，门禁/运行脉冲点）→ 构图组（图工坊/图库）→ 项目分组
 * （按最近活跃排序，可折叠）→ run 会话行（状态点 + 标题 + 相对时间）。
 * 数据 = api.projects()（5s 轮询 + 路由切换即刷）；搜索为客户端过滤（搜索态进行中组隐去）。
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

const title = (r: RunSummary): string => (r.task !== null && r.task.length > 0 ? truncate(r.task, 26) : r.run);
const isActive = (r: RunSummary): boolean => ['dot-run', 'dot-gate'].includes(dotClass(r.status, r.awaitingGate));

/** 项目按最近活跃排序（纯函数；最近事件时间取各 run updatedAt 最大值） */
export function sortProjectsByActivity<T extends { runs: { updatedAt?: number }[] }>(projects: T[]): T[] {
  const latest = (p: T): number => Math.max(0, ...p.runs.map((r) => r.updatedAt ?? 0));
  return [...projects].sort((a, b) => latest(b) - latest(a));
}

interface SessionRowParts {
  a: HTMLAnchorElement;
  dot: HTMLElement;
  title: HTMLElement;
  time: HTMLElement;
}

/**
 * 会话行按 key 跨轮询复用：draw() 整树重建时同 key 行不重建，只原位更新文案/状态。
 * CSS row-in 入场动画在节点重新挂载时会从头重放——已上屏过的行加 seen（animation:none）
 * 抑制重放：5s 轮询不再整列闪烁；只有真正新出现（key 首建）的行做一次 row-in 入场。
 */
const rowCache = new Map<string, SessionRowParts>();

function sessionRow(
  key: string,
  opts: { selected: boolean; href: string; titleAttr: string; status: string; awaitingGate: boolean; titleText: string; timeText: string },
): HTMLAnchorElement {
  const existed = rowCache.has(key);
  let parts = rowCache.get(key);
  if (parts === undefined) {
    const dot = el('i', {});
    const title = el('span', { class: 'title' }, []);
    const time = el('span', { class: 'time' }, []);
    const a = el('a', { class: 'wbSessionRow', role: 'link' }, [el('span', { class: 'slot' }, [dot]), title, time]) as HTMLAnchorElement;
    parts = { a, dot, title, time };
    rowCache.set(key, parts);
  }
  parts.a.className = `wbSessionRow${opts.selected ? ' selected' : ''}`;
  if (existed) parts.a.classList.add('seen'); // 重新挂载会重放 row-in；上屏过的行抑制，新行保留入场
  parts.a.href = opts.href;
  parts.a.title = opts.titleAttr;
  parts.dot.className = `dot ${dotClass(opts.status, opts.awaitingGate)}`;
  parts.title.textContent = opts.titleText;
  parts.time.textContent = opts.timeText;
  return parts.a;
}

export function renderSidebar(): SidebarHandle {
  const input = el('input', { type: 'search', placeholder: '搜索 run…', 'aria-label': '搜索 run' }) as HTMLInputElement;
  const list = el('div', { class: 'wbList' });
  const studioRow = el('a', { class: 'wbStudioRow', href: hrefStudio, role: 'link' }, [
    el('span', { class: 'glyph' }, ['✦']),
    el('span', { class: 'title' }, ['图工坊 · 聊着做图']),
  ]);
  const libraryRow = el('a', { class: 'wbStudioRow', href: hrefGraphs, role: 'link' }, [
    el('span', { class: 'glyph' }, ['◇']),
    el('span', { class: 'title' }, ['图库 · 注册图 / 内置图']),
  ]);

  // wbRoot：补齐 sbRegion→wbList 的 flex 高度链（本层若无 flex 约束，wbList 随内容长高、
  // 溢出被 sbRegion 裁剪——run 多时底部项与栏脚不可达，且滚动条隐藏后形似内容消失）
  const node = el('div', { class: 'wbRoot' }, [
    el('div', { class: 'wbSearch' }, [input]),
    el('div', { class: 'wbSection' }, [
      el('div', { class: 'wbGroupLabel' }, ['构图']),
      studioRow,
      libraryRow,
    ]),
    // wbSectionGrow：wbList 的 flex:1 要落在直接 flex 父层上才生效（wbSection 缺省是 block，
    // 列表会随内容长高、溢出被 sbRegion 裁剪——run 多时底部项不可达）
    el('div', { class: 'wbSection wbSectionGrow' }, [list]),
  ]);

  let route: Route = { view: 'dashboard' };
  let data: ProjectsResp | null = null;
  /** 折叠态与排序是纯视图本地状态：重绘保留 */
  let collapsed = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;

  function draw(): void {
    list.replaceChildren();
    if (data === null) {
      list.append(el('div', { class: 'wbEmpty' }, ['…']));
      rowCache.clear();
      return;
    }
    const q = input.value.trim().toLowerCase();
    const used = new Set<string>();
    if (q === '') {
      // 进行中组（跨项目）：活跃 run 置顶，门禁优先于运行——打开侧栏即看到「谁在跑/谁等我」
      const active: { slug: string; r: RunSummary }[] = [];
      for (const p of data.projects) for (const r of p.runs) if (isActive(r)) active.push({ slug: p.slug, r });
      active.sort((a, b) => (b.r.awaitingGate ? 1 : 0) - (a.r.awaitingGate ? 1 : 0) || (b.r.updatedAt ?? 0) - (a.r.updatedAt ?? 0));
      if (active.length > 0) {
        const sec = el('div', { class: 'wbSection' }, [el('div', { class: 'wbGroupLabel' }, ['进行中'])]);
        for (const { slug, r } of active) {
          const key = `active|${slug}|${r.run}`;
          used.add(key);
          const selected = (route.view === 'run' || route.view === 'session') && route.slug === slug && route.runId === r.run;
          sec.append(
            sessionRow(key, {
              selected,
              href: hrefRun(slug, r.run),
              titleAttr: `${slug} · ${r.run} · ${r.graph}`,
              status: r.status,
              awaitingGate: r.awaitingGate,
              titleText: title(r),
              timeText: r.updatedAt !== undefined ? relativeTimeLabel(r.updatedAt) : '',
            }),
          );
        }
        list.append(sec);
      }
    }
    const projects = sortProjectsByActivity(
      data.projects
        .map((p) => ({
          slug: p.slug,
          runs: p.runs.filter(
            (r) => q === '' || r.run.toLowerCase().includes(q) || (r.task ?? '').toLowerCase().includes(q) || r.graph.toLowerCase().includes(q),
          ),
        }))
        .filter((p) => q === '' || p.runs.length > 0), // 搜索态只留命中项目；常态零 run 项目也呈现（标注「无 run」）
    );
    if (projects.length === 0) {
      list.append(el('div', { class: 'wbEmpty' }, [q !== '' ? '无匹配 run' : '暂无项目——CLI `dsh-orchestra init` 创建']));
      for (const key of rowCache.keys()) if (!used.has(key)) rowCache.delete(key);
      return;
    }
    const sections: HTMLElement[] = [el('div', { class: 'wbSection' }, [el('div', { class: 'wbGroupLabel' }, ['项目'])])];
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
          const key = `proj|${p.slug}|${r.run}`;
          used.add(key);
          const selected = (route.view === 'run' || route.view === 'session') && route.slug === p.slug && route.runId === r.run;
          section.append(
            sessionRow(key, {
              selected,
              href: hrefRun(p.slug, r.run),
              titleAttr: `${r.run} · ${r.graph}`,
              status: r.status,
              awaitingGate: r.awaitingGate,
              titleText: title(r),
              timeText: r.updatedAt !== undefined ? relativeTimeLabel(r.updatedAt) : '',
            }),
          );
        }
        if (p.runs.length === 0) section.append(el('div', { class: 'wbEmpty' }, ['（无 run）']));
      }
      sections.push(section);
    }
    for (const key of rowCache.keys()) if (!used.has(key)) rowCache.delete(key);
    list.append(...sections);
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
