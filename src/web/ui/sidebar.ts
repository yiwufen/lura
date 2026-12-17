/**
 * 工作区浏览器（M20 T20.3；分组会话树结构移植自 dsh web WorkspaceBrowser + tree.ts + Rows，MIT）：
 * 进行中组（跨项目活跃 run 置顶，门禁/运行脉冲点）→ 构图组（图工坊/图库）→ 项目分组
 * （按最近活跃排序，可折叠）→ run 会话行（状态点 + 标题 + 相对时间）。
 * 项目行操作（视觉迭代）：每行贴「新建任务」（发起弹层预选该项目）+「归档」（该项目从列表
 * 隐藏，数据保留；组顶「已归档（N）」切换为归档项目视图，行上「恢复」回列）。归档偏好 =
 * 浏览器本地（projectArchive.ts），各消费面（侧栏/工作台/发起表单）订阅其变化即时重绘。
 * 任务行操作：每行贴「归档」（该 run 从任务列表隐藏，事件日志与深链保留）+ 项目内
 * 「已归档任务（N）」切换视图（行上「恢复」回列，全部恢复自动收起）；过长任务列表渐进披露
 * ——每个项目先列最新 8 条，「显示更多」每点一次多放 8 条（runArchive.ts，偏好同为浏览器本地）。
 * 数据 = api.projects()（5s 轮询 + 路由切换即刷）；搜索为客户端过滤（搜索态进行中组隐去）。
 */
import { api, type ProjectsResp, type RunSummary } from './api.ts';
import { iconElement } from './icon.ts';
import { el, dotClass, relativeTimeLabel, truncate } from './util.ts';
import { hrefGraphs, hrefRun, hrefStudio, type Route } from './router.ts';
import { openLaunch } from './launch.ts';
import { openAddProject } from './addProject.ts';
import { filterVisible, onArchivedChanged, readArchivedSlugs, setProjectArchived } from './projectArchive.ts';
import {
  RUN_PAGE_SIZE,
  filterArchivedRuns,
  onRunArchivedChanged,
  paginateRuns,
  readArchivedRunKeys,
  runArchiveKey,
  setRunArchived,
} from './runArchive.ts';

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
  wrap: HTMLElement;
  a: HTMLAnchorElement;
  dot: HTMLElement;
  title: HTMLElement;
  time: HTMLElement;
  act: HTMLButtonElement;
}

/**
 * 会话行按 key 跨轮询复用：draw() 整树重建时同 key 行不重建，只原位更新文案/状态。
 * CSS row-in 入场动画在节点重新挂载时会从头重放——已上屏过的行加 seen（animation:none）
 * 抑制重放：5s 轮询不再整列闪烁；只有真正新出现（key 首建）的行做一次 row-in 入场。
 * 行 = 链接 + 贴行右动作按钮（归档/恢复）：按钮挂在 <a> 外层（<a> 内嵌交互元素非法，
 * 且点按钮不能连带触发链接跳转），复用同 key 时按钮文案/提示/处理器逐轮覆写。
 */
const rowCache = new Map<string, SessionRowParts>();

function sessionRow(
  key: string,
  opts: {
    selected: boolean;
    href: string;
    titleAttr: string;
    status: string;
    awaitingGate: boolean;
    titleText: string;
    timeText: string;
    actLabel: string | HTMLElement;
    actTip: string;
    onAct: () => void;
  },
): HTMLElement {
  const existed = rowCache.has(key);
  let parts = rowCache.get(key);
  if (parts === undefined) {
    const dot = el('i', {});
    const title = el('span', { class: 'title' }, []);
    const time = el('span', { class: 'time' }, []);
    const a = el('a', { class: 'wbSessionRow', role: 'link' }, [el('span', { class: 'slot' }, [dot]), title, time]) as HTMLAnchorElement;
    const act = el('button', { class: 'wbRunAct', type: 'button' }) as HTMLButtonElement;
    const wrap = el('div', { class: 'wbRunRowWrap' }, [a, act]);
    parts = { wrap, a, dot, title, time, act };
    rowCache.set(key, parts);
  }
  parts.a.className = `wbSessionRow${opts.selected ? ' selected' : ''}`;
  if (existed) parts.a.classList.add('seen'); // 重新挂载会重放 row-in；上屏过的行抑制，新行保留入场
  parts.a.href = opts.href;
  parts.a.title = opts.titleAttr;
  parts.dot.className = `dot ${dotClass(opts.status, opts.awaitingGate)}`;
  parts.title.textContent = opts.titleText;
  parts.time.textContent = opts.timeText;
  if (typeof opts.actLabel === 'string') parts.act.textContent = opts.actLabel;
  else parts.act.replaceChildren(opts.actLabel);
  parts.act.title = opts.actTip;
  parts.act.setAttribute('aria-label', opts.actTip);
  parts.act.onclick = (e: Event) => {
    e.stopPropagation();
    opts.onAct();
  };
  return parts.wrap;
}

/** 项目行动作按钮（贴对象的小按钮；点击不冒泡触发行折叠切换） */
function actBtn(label: string | HTMLElement, tip: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', { class: 'wbProjAct', type: 'button', title: tip, 'aria-label': tip }, [label]) as HTMLButtonElement;
  b.addEventListener('click', (e: Event) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

export function renderSidebar(): SidebarHandle {
  const input = el('input', { type: 'search', placeholder: '搜索任务或项目', 'aria-label': '搜索任务或项目' }) as HTMLInputElement;
  const list = el('div', { class: 'wbList' });
  const studioRow = el('a', { class: 'wbStudioRow', href: hrefStudio, role: 'link' }, [
    el('span', { class: 'glyph' }, [iconElement('sparkles')]),
    el('span', { class: 'title' }, ['图工坊']),
  ]);
  const libraryRow = el('a', { class: 'wbStudioRow', href: hrefGraphs, role: 'link' }, [
    el('span', { class: 'glyph' }, [iconElement('diagram')]),
    el('span', { class: 'title' }, ['图库']),
  ]);

  // wbRoot：补齐 sbRegion→wbList 的 flex 高度链（本层若无 flex 约束，wbList 随内容长高、
  // 溢出被 sbRegion 裁剪——run 多时底部项与栏脚不可达，且滚动条隐藏后形似内容消失）
  const node = el('div', { class: 'wbRoot' }, [
    el('div', { class: 'wbSearch' }, [iconElement('search'), input]),
    el('div', { class: 'wbSection' }, [
      el('div', { class: 'wbGroupLabel' }, ['资产']),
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
  /** 「已归档」视图展开态（纯视图状态）：展开 = 项目组换列归档项目（行上「恢复」回列） */
  let archivedOpen = false;
  /** 每个项目已点「显示更多」的次数（纯视图状态）：展示上限 = RUN_PAGE_SIZE ×（次数 + 1） */
  const revealedBatches = new Map<string, number>();
  /** 项目内「已归档任务」视图展开态（纯视图状态）：展开 = 该项目换列归档 run（行上「恢复」回列） */
  const archivedRunOpen = new Set<string>();
  let timer: ReturnType<typeof setInterval> | undefined;
  const unsubs: (() => void)[] = [];

  function draw(): void {
    list.replaceChildren();
    if (data === null) {
      list.append(el('div', { class: 'wbEmpty' }, ['…']));
      rowCache.clear();
      return;
    }
    const q = input.value.trim().toLowerCase();
    const used = new Set<string>();
    const archived = readArchivedSlugs();
    const archivedRuns = readArchivedRunKeys();
    const visible = filterVisible(data.projects, archived);
    const archivedList = data.projects.filter((p) => archived.has(p.slug));
    // 归档项目全部恢复后归档视图自动回到项目列表（不再停在空归档视图）
    if (archivedOpen && archivedList.length === 0) archivedOpen = false;
    const searching = q !== '';
    /** 项目组列出的集合：搜索态/常态列可见项目；「已归档」展开态换列归档项目（行上恢复） */
    const base = searching || !archivedOpen ? visible : archivedList;

    /** 搜索命中：run id / 任务文本 / 图 id（归档 run 与可见 run 同规则，命中可能全在归档列） */
    const matches = (r: RunSummary): boolean =>
      q === '' || r.run.toLowerCase().includes(q) || (r.task ?? '').toLowerCase().includes(q) || r.graph.toLowerCase().includes(q);

    /** 组内一条项目（头 = 折叠切换 + 行操作；展开列任务行：可见批 + 「显示更多」 + 「已归档任务」） */
    const projectSection = (p: { slug: string; runs: RunSummary[]; archivedRuns: RunSummary[] }): HTMLElement => {
      const archivedRow = archived.has(p.slug);
      const open = !collapsed.has(p.slug) || searching;
      // 项目归档任务全部恢复后，项目内归档视图自动收起（不再停在空归档视图）
      if (p.archivedRuns.length === 0) archivedRunOpen.delete(p.slug);
      const archOpen = archivedRunOpen.has(p.slug);
      const revealed = revealedBatches.get(p.slug) ?? 0;
      const { shown, hidden } = paginateRuns(p.runs, revealed);
      const head = el('div', { class: 'wbProjectRow', ...(open ? { 'data-open': true } : {}) }, [
        el('span', { class: 'arrow' }, [iconElement('chevron-right', 'icon icon-sm')]),
        el('span', { class: 'pname', title: p.slug }, [p.slug]),
        el('span', { class: 'count' }, [String(p.runs.length)]),
        el('span', { class: 'wbProjActs' }, [
          ...(archivedRow
            ? [actBtn('恢复', `恢复 ${p.slug}（重新显示在项目列表）`, () => setProjectArchived(p.slug, false))]
            : [
                actBtn(iconElement('plus', 'icon icon-sm'), `在 ${p.slug} 发起新 run`, () => openLaunch(p.slug)),
                actBtn(iconElement('archive', 'icon icon-sm'), `归档 ${p.slug}（从列表隐藏，可在「已归档」恢复）`, () => setProjectArchived(p.slug, true)),
            ]),
        ]),
      ]);
      head.addEventListener('click', () => {
        if (collapsed.has(p.slug)) collapsed.delete(p.slug);
        else collapsed.add(p.slug);
        draw();
      });
      const section = el('div', { class: 'wbSection' }, [head]);
      /** 展开态下一条任务行：可见列给「归档」、归档列给「恢复」 */
      const runRow = (r: RunSummary, rowKey: string, archivedView: boolean): HTMLElement => {
        used.add(rowKey);
        const selected = (route.view === 'run' || route.view === 'session') && route.slug === p.slug && route.runId === r.run;
        return sessionRow(rowKey, {
          selected,
          href: hrefRun(p.slug, r.run),
          titleAttr: `${r.run} · ${r.graph}`,
          status: r.status,
          awaitingGate: r.awaitingGate,
          titleText: title(r),
          timeText: r.updatedAt !== undefined ? relativeTimeLabel(r.updatedAt) : '',
          actLabel: archivedView ? '恢复' : iconElement('archive', 'icon icon-sm'),
          actTip: archivedView
            ? `恢复 ${p.slug} · ${r.run}（重新显示在任务列表）`
            : `归档 ${p.slug} · ${r.run}（从任务列表隐藏，可在本项目「已归档任务」恢复）`,
          onAct: () => setRunArchived(p.slug, r.run, !archivedView),
        });
      };
      if (open) {
        for (const r of shown) section.append(runRow(r, `proj|${p.slug}|${r.run}`, false));
        if (hidden > 0) {
          const more = el(
            'button',
            {
              class: 'wbMoreRuns',
              type: 'button',
              title: `再显示 ${Math.min(RUN_PAGE_SIZE, hidden)} 个任务`,
              'aria-label': `显示更多任务（还有 ${hidden} 个）`,
            },
            [`显示更多（还有 ${hidden} 个）`],
          ) as HTMLButtonElement;
          more.addEventListener('click', () => {
            revealedBatches.set(p.slug, revealed + 1);
            draw();
          });
          section.append(more);
        }
        if (p.runs.length === 0 && p.archivedRuns.length === 0) section.append(el('div', { class: 'wbEmpty' }, ['（无 run）']));
      }
      // 「已归档任务」切换不受项目折叠影响（折叠态也渲染）：已归档 run 的恢复入口不随折叠消失，
      // 否则「全部 run 都在归档里」的项目折叠后形似空项目，恢复入口无从找起
      if (p.archivedRuns.length > 0) {
        const toggle = el(
          'button',
          {
            class: 'wbArchToggle',
            type: 'button',
            'aria-expanded': String(archOpen),
            title: archOpen ? '收起已归档任务，回到任务列表' : '查看已归档任务（事件日志保留，可在此恢复）',
          },
          [archOpen ? '‹ 返回任务列表' : `已归档任务（${p.archivedRuns.length}）`],
        ) as HTMLButtonElement;
        toggle.addEventListener('click', () => {
          if (archOpen) archivedRunOpen.delete(p.slug);
          else archivedRunOpen.add(p.slug);
          draw();
        });
        section.append(toggle);
        if (archOpen) for (const r of p.archivedRuns) section.append(runRow(r, `arch|${p.slug}|${r.run}`, true));
      }
      return section;
    };

    /** 项目组头（label + 添加项目 ＋）：组标签行右端常驻入口（点开目录浏览器，选择即自动 init） */
    const projectGroupHead = (): HTMLElement => {
      const addBtn = el('button', {
        class: 'wbAddProj',
        type: 'button',
        title: '添加项目：选择本地 git 仓库目录，自动执行初始化（等价 CLI dsh-orchestra init）',
        'aria-label': '添加项目',
      }, [iconElement('plus', 'icon icon-sm')]);
      addBtn.addEventListener('click', () => openAddProject({ onAdded: () => void refresh() }));
      return el('div', { class: 'wbGroupHead' }, [el('span', { class: 'wbGroupLabel' }, ['项目']), addBtn]);
    };

    if (!searching) {
      // 进行中组（跨项目）：活跃 run 置顶，门禁优先于运行——打开侧栏即看到「谁在跑/谁等我」
      // 归档 run 与项目面一致隐身（数据仍在跑，可在该项目行「已归档任务」恢复）
      const active: { slug: string; r: RunSummary }[] = [];
      for (const p of visible) {
        for (const r of p.runs) if (isActive(r) && !archivedRuns.has(runArchiveKey(p.slug, r.run))) active.push({ slug: p.slug, r });
      }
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
              actLabel: iconElement('archive', 'icon icon-sm'),
              actTip: `归档 ${slug} · ${r.run}（从任务列表隐藏，可在该项目「已归档任务」恢复）`,
              onAct: () => setRunArchived(slug, r.run, true),
            }),
          );
        }
        list.append(sec);
      }
    }
    if (data.projects.length === 0) {
      const group = el('div', { class: 'wbSection' }, [projectGroupHead()]);
      if (searching) {
        group.append(el('div', { class: 'wbEmpty' }, ['无匹配 run']));
      } else {
        group.append(el('div', { class: 'wbEmpty' }, [
          '暂无项目——点上方「＋ 添加项目」：选一个本地 git 仓库目录，web 自动执行初始化并注册。',
        ]));
      }
      list.append(group);
      for (const key of rowCache.keys()) if (!used.has(key)) rowCache.delete(key);
      return;
    }

    const projects = sortProjectsByActivity(
      base
        .map((p) => {
          const matched = p.runs.filter(matches);
          return {
            slug: p.slug,
            runs: filterArchivedRuns(p.slug, matched, archivedRuns),
            archivedRuns: matched.filter((r) => archivedRuns.has(runArchiveKey(p.slug, r.run))),
          };
        })
        // 搜索态只留命中项目（命中可能全在归档列——项目仍呈现，「已归档任务」内可见）；常态零 run 项目也呈现
        .filter((p) => q === '' || p.runs.length > 0 || p.archivedRuns.length > 0),
    );
    if (projects.length === 0 && searching) {
      list.append(el('div', { class: 'wbEmpty' }, ['无匹配 run']));
      for (const key of rowCache.keys()) if (!used.has(key)) rowCache.delete(key);
      return;
    }
    // 项目组：组头（标签 + 添加 ＋） + （有归档时）「已归档（N）/ ‹ 项目列表」切换 + 项目行
    const group = el('div', { class: 'wbSection' }, [projectGroupHead()]);
    if (!searching && archivedList.length > 0) {
      const toggle = el(
        'button',
        {
          class: 'wbArchToggle',
          type: 'button',
          'aria-expanded': String(archivedOpen),
          title: archivedOpen ? '收起归档项目，回到项目列表' : '查看已归档项目（项目数据保留，可在此恢复）',
        },
        [archivedOpen ? '‹ 返回项目列表' : `已归档（${archivedList.length}）`],
      ) as HTMLButtonElement;
      toggle.addEventListener('click', () => {
        archivedOpen = !archivedOpen;
        draw();
      });
      group.append(toggle);
    }
    if (projects.length === 0) {
      // 常态空项目组：全归档时给恢复引导（切换行在组顶，说明性空态放行下方）
      group.append(el('div', { class: 'wbEmpty' }, ['（无可见项目——已全部归档，上方「已归档」可恢复）']));
    }
    list.append(group);
    for (const p of projects) list.append(projectSection(p));
    for (const key of rowCache.keys()) if (!used.has(key)) rowCache.delete(key);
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
  // 归档变化即时重绘（归档/恢复后项目与 run 行马上消失/回来，不必等下一轮询）
  unsubs.push(onArchivedChanged(() => draw()));
  unsubs.push(onRunArchivedChanged(() => draw()));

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
      for (const u of unsubs) u();
    },
  };
}
