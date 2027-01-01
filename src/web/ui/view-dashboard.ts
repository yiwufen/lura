/**
 * `#/` 工作台（落地页）：打开即用的任务面——「对象先撞进眼睛，动作贴着对象」。
 * 发起表单常驻页首（launchForm 共用件）→ 等待确认（门禁 run 行内直接放行/放弃）→
 * 进行中 → 最近（终态按时间倒序，新失败天然置顶、红菱标眼）。全部为空时回落产品介绍空态。
 * 任务归档（runArchive.ts）与侧栏一致：归档 run 从各组隐身（事件日志与深链保留）；
 * 「最近」过长时渐进披露——先列 12 条，「显示更多」每点一次多放 12 条。
 * 数据 = api.projects()（5s 轮询）；分组逻辑抽纯函数 partitionRuns（node:test 直测）。
 */
import { api, type ProjectsResp, type RunSummary } from './api.ts';
import { el, dotClass, errorBar, relativeTimeLabel, runtimeLabel, runtimeTag, truncate } from './util.ts';
import { brandMarkElement } from './brand.ts';
import { hrefGraphs, hrefRun, hrefStudio } from './router.ts';
import { buildLaunchForm } from './launchForm.ts';
import { filterVisible, onArchivedChanged, readArchivedSlugs } from './projectArchive.ts';
import { filterArchivedRuns, onRunArchivedChanged, pageSlice, readArchivedRunKeys } from './runArchive.ts';

export interface RunRef {
  slug: string;
  run: RunSummary;
}

const TERMINAL = new Set(['delivered', 'failed', 'aborted', 'cancelled']);

/** 「最近」每批条数：首屏 12 条，点一次「显示更多」再放 12 条（过长任务列表渐进披露） */
const RECENT_PAGE_SIZE = 12;

/** 全量 run 三分组（纯函数）：等待确认（门禁）→ 进行中（未终态）→ 最近（终态，时间倒序） */
export function partitionRuns(projects: { slug: string; runs: RunSummary[] }[]): {
  gate: RunRef[];
  running: RunRef[];
  recent: RunRef[];
} {
  const gate: RunRef[] = [];
  const running: RunRef[] = [];
  const recent: RunRef[] = [];
  for (const p of projects) {
    for (const r of p.runs) {
      const ref = { slug: p.slug, run: r };
      if (r.awaitingGate) gate.push(ref);
      else if (TERMINAL.has(r.status)) recent.push(ref);
      else running.push(ref);
    }
  }
  const t = (x: RunRef): number => x.run.updatedAt ?? 0;
  const byTime = (a: RunRef, b: RunRef): number => t(b) - t(a);
  gate.sort(byTime);
  running.sort(byTime);
  recent.sort(byTime);
  return { gate, running, recent };
}

const runTitle = (r: RunSummary): string => (r.task === '' ? '附件任务' : r.task !== null && r.task.length > 0 ? truncate(r.task, 42) : r.run);

export function renderDashboard(main: HTMLElement): () => void {
  const listBox = el('div', {});
  const form = buildLaunchForm({ compact: true });
  const launchCard = el('div', { class: 'dashLaunch' }, [form.node]);
  // 无页头：工作台的重心是输入卡（ChatGPT 新会话式），问候语 + composer + 最近任务
  const greeting = el('div', { class: 'dashGreeting' }, [
    el('h1', {}, ['今天想交付什么？']),
    el('p', {}, ['写下任务，选好项目与图；过程、产物与失败原因都在这里。']),
  ]);
  // 内容收窄成居中的 dashCol：宽屏右缘不再留大片空白，左右留白对称（row/section 共享同一阅读宽）
  const scroll = el('div', { class: 'contentScroll dashScroll' }, [el('div', { class: 'dashCol' }, [greeting, launchCard, listBox])]);
  main.append(scroll);
  // 整页可落文件：拖到卡片之外也进发起表单（卡片自己的落点已 stopPropagation，不会重复添加）
  const carriesFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const acceptFileDrag = (event: DragEvent): void => { if (carriesFiles(event)) event.preventDefault(); };
  scroll.addEventListener('dragenter', acceptFileDrag);
  scroll.addEventListener('dragover', acceptFileDrag);
  scroll.addEventListener('drop', event => {
    const files = Array.from(event.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    event.preventDefault();
    form.addFiles(files);
    form.focus();
  });

  let alive = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  /** 最近一次拉取（「显示更多」是纯视图展开，不重新拉数据即可重绘） */
  let latest: ProjectsResp | null = null;
  /** 「最近」已点「显示更多」次数（纯视图状态）：展示上限 = RECENT_PAGE_SIZE ×（次数 + 1） */
  let recentRevealed = 0;

  function section(title: string, rows: HTMLElement[]): HTMLElement | null {
    if (rows.length === 0) return null;
    return el('div', { class: 'dashSection' }, [el('h2', {}, [title]), ...rows]);
  }

  /** 门禁 run 行：放行/放弃内联在行上（处理门禁从「找到 run→滚到动作区」缩成一次点击） */
  function gateRow(ref: RunRef): HTMLElement {
    const { slug, run } = ref;
    const row = el('div', { class: 'dashRow' });
    const fire = (abort: boolean, buttons: HTMLButtonElement[]): void => {
      for (const b of buttons) b.disabled = true;
      void api
        .confirm(slug, run.run, abort)
        .then(() => void refresh())
        .catch((e: Error) => {
          for (const b of buttons) b.disabled = false;
          listBox.prepend(errorBar(e.message));
        });
    };
    const pass = el('button', { class: 'primary' }, ['放行']) as HTMLButtonElement;
    const abort = el('button', { class: 'danger' }, ['放弃']) as HTMLButtonElement;
    pass.addEventListener('click', () => fire(false, [pass, abort]));
    abort.addEventListener('click', () => fire(true, [pass, abort]));
    row.append(
      el('span', { class: 'slot' }, [el('i', { class: `dot ${dotClass(run.status, true)}` })]),
      el('a', { class: 'dashRowMain', href: hrefRun(slug, run.run), title: `${slug} · ${run.run} · ${run.graph} · 运行时 ${(runtimeTag(run.runtime, run.runtimes) ?? runtimeLabel(run.runtimes?.[0] ?? run.runtime))}` }, [
        el('span', { class: 'title' }, [runTitle(run)]),
        el('span', { class: 'meta muted' }, [slug, ...(runtimeTag(run.runtime, run.runtimes) !== null ? [` · ${runtimeTag(run.runtime, run.runtimes)}`] : [])]),
      ]),
      el('span', { class: 'dashRowActions' }, [pass, abort]),
    );
    return row;
  }

  function simpleRow(ref: RunRef): HTMLElement {
    const { slug, run } = ref;
    const failed = run.status === 'failed';
    const row = el('div', { class: 'dashRow' });
    const badges: (string | HTMLElement)[] = [];
    if (failed) badges.push(el('span', { class: 'badge b-red' }, ['失败']));
    else if (run.status !== 'delivered') badges.push(el('span', { class: `badge ${run.status === 'aborted' ? 'b-red' : ''}` }, [run.status]));
    row.append(
      el('span', { class: 'slot' }, [el('i', { class: `dot ${dotClass(run.status, run.awaitingGate)}` })]),
      el('a', { class: 'dashRowMain', href: hrefRun(slug, run.run), title: `${slug} · ${run.run} · ${run.graph} · 运行时 ${(runtimeTag(run.runtime, run.runtimes) ?? runtimeLabel(run.runtimes?.[0] ?? run.runtime))}` }, [
        el('span', { class: 'title' }, [runTitle(run)]),
        el('span', { class: 'meta muted' }, [slug, ...(runtimeTag(run.runtime, run.runtimes) !== null ? [` · ${runtimeTag(run.runtime, run.runtimes)}`] : [])]),
      ]),
      ...badges,
      el('span', { class: 'time muted' }, [run.updatedAt !== undefined ? relativeTimeLabel(run.updatedAt) : '']),
    );
    return row;
  }

  function draw(): void {
    const data = latest;
    if (data === null) return;
    if (data.projects.length === 0) {
      listBox.replaceChildren(
        el('div', { class: 'welcome' }, [
          brandMarkElement('glyph'),
          el('h1', {}, ['Lura']),
          el('p', {}, ['把一个交付任务交给一张 AI 图执行：过程、产物、失败原因，全程在这里可见。']),
          el('p', {}, ['在上方写下任务即可发起第一个 run。']),
          el('p', { class: 'muted' }, [
            '还没有项目？点左侧「项目」旁的 ＋，选一个本地 git 仓库目录即可。',
          ]),
        ]),
      );
      return;
    }
    // 归档项目整体隐身（视图偏好，projectArchive.ts）：run 行也不再出现（跨分组一致）
    const visible = filterVisible(data.projects, readArchivedSlugs());
    if (visible.length === 0) {
      // 项目全部归档：不发欢迎页（数据还在），给恢复指引（侧栏「项目 · 已归档」）
      listBox.replaceChildren(
        el('div', { class: 'wbEmpty' }, ['（项目已全部归档——左侧「项目 · 已归档（N）」可恢复，run 数据原样保留）']),
      );
      return;
    }
    // 归档任务隐身（runArchive.ts）：与侧栏任务列表一致；恢复入口在侧栏对应项目行「已归档任务」
    const archivedRunKeys = readArchivedRunKeys();
    const projects = visible.map((p) => ({ slug: p.slug, runs: filterArchivedRuns(p.slug, p.runs, archivedRunKeys) }));
    const archivedCount = visible.reduce((n, p) => n + p.runs.length, 0) - projects.reduce((n, p) => n + p.runs.length, 0);
    const { gate, running, recent } = partitionRuns(projects);
    const sections: HTMLElement[] = [];
    const s1 = section('等待确认', gate.map(gateRow));
    if (s1 !== null) sections.push(s1);
    const s2 = section('进行中', running.map(simpleRow));
    if (s2 !== null) sections.push(s2);
    const { shown, hidden } = pageSlice(recent, RECENT_PAGE_SIZE, recentRevealed);
    const s3 = section('最近', shown.map(simpleRow));
    if (s3 !== null) {
      if (hidden > 0) {
        const more = el(
          'button',
          {
            class: 'dashMore',
            type: 'button',
            title: `再显示 ${Math.min(RECENT_PAGE_SIZE, hidden)} 个任务`,
            'aria-label': `显示更多任务（还有 ${hidden} 个）`,
          },
          [`显示更多（还有 ${hidden} 个）`],
        ) as HTMLButtonElement;
        more.addEventListener('click', () => {
          recentRevealed += 1;
          draw();
        });
        s3.append(more);
      }
      sections.push(s3);
    }
    if (sections.length > 0) {
      // 仍有可见任务时也点名已归档任务的存在与恢复入口（否则归档后本页零提示，找回只能靠碰侧栏）
      if (archivedCount > 0) {
        sections.push(
          el('div', { class: 'dashHint muted' }, [
            `另有 ${archivedCount} 个已归档任务——在左侧对应项目行的「已归档任务」可恢复。`,
          ]),
        );
      }
      listBox.replaceChildren(...sections);
      return;
    }
    // 全空：区分「真的没有 run」与「run 全被归档」（后者给恢复指引，不误报空）
    listBox.replaceChildren(
      el('div', { class: 'wbEmpty' }, [
        archivedCount > 0
          ? '（暂无可见任务——已归档任务在左侧对应项目行的「已归档任务」可恢复）'
          : '暂无 run',
      ]),
    );
  }

  async function refresh(): Promise<void> {
    try {
      const data = await api.projects();
      if (!alive) return;
      latest = data;
      draw();
    } catch {
      // 轮询失败保持原状（表单与既有列表不打断）
    }
  }

  timer = setInterval(() => void refresh(), 5_000);
  void refresh();
  // 归档变化即时重绘（工作台 run 分组与表单项目选项与侧栏一致隐身）
  const unsubArch = onArchivedChanged(() => void refresh());
  const unsubRunArch = onRunArchivedChanged(() => draw());
  return () => {
    alive = false;
    clearInterval(timer);
    unsubArch();
    unsubRunArch();
    form.dispose();
  };
}
