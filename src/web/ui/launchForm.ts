/**
 * 发起 run 表单共用件（从 launch 弹层抽出，供弹层与工作台落地页共用）：表单语义单源——
 * web 不再提供演示模式（缺省真跑，不展示 fake）；run 级 token 预算默认 0.8M（800000）。
 * POST 202 只回 pid——新 run 经列表差集轮询发现后跳转（15s 诚实超时提示）。
 * M26（ADR-016）hero 重做：前置条件 chip 化（项目/图/起点分支）+ 任务输入卡主角 + 底部控件行
 * （蓝本 = dsh 新建会话：单卡、选择器做小 chip、次要项收折叠）；选图后内嵌图配置面板
 * （graphConfig：可视化 + 节点点击覆盖模型档/token 上限），自动模式时隐藏。
 * 输入草稿（launchDraft）：任务/项目/图/起点分支/预算/运行时随填随存 localStorage，
 * 关闭、刷新、重开都回填；显式预选（prefillSlug/prefillGraphId）优先于草稿；run 确认创建后清空。
 */
import { automaticGraph, graphChoices } from './graphChoices.ts';
import { api, type GraphsResp, type PostRunBody, type SpawnStatus } from './api.ts';
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { launchNotice } from './launchCheck.ts';
import { el, errorBar } from './util.ts';
import { hrefRun } from './router.ts';
import { filterVisible, onArchivedChanged, readArchivedSlugs } from './projectArchive.ts';
import { filterVisibleGraphs, onGraphArchiveChanged, readArchivedGraphIds } from './graphArchive.ts';
import { buildGraphConfig, overrideBodyFields } from './graphConfig.ts';
import { clearLaunchDraft, readLaunchDraft, saveLaunchDraft } from './launchDraft.ts';

/** ADR-015 规定的 CLI 缺省值。空选项不传 --base，保持 CLI 负责解析。 */
export const DEFAULT_BASE = 'main';

export function branchChoices(branches: string[], saved: string | null) {
  const missing = !branches.includes(DEFAULT_BASE);
  const options = branches.filter((name) => name !== DEFAULT_BASE);
  return {
    missing,
    options,
    selected: saved !== null && options.includes(saved) ? saved : '',
  };
}

export interface LaunchFormHandle {
  node: HTMLElement;
  focus(): void;
  /** 卸载时退订归档变化监听（弹层关闭/工作台视图卸载） */
  dispose(): void;
}

export function buildLaunchForm(opts: {
  /** 从失败页重开时只预填项目和任务，不读写全局草稿。 */
  retryTask?: string;
  retryWasFake?: boolean;
  prefillSlug?: string;
  prefillGraphId?: string;
  /** 弹层形态传标题与取消回调；工作台内嵌形态两者皆省 */
  heading?: string;
  onCancel?: () => void;
  /** 新 run 发现并跳转前回调（弹层借此收mask） */
  onNavigate?: () => void;
  /** 工作台内嵌紧凑形态：chip 行 + 任务 + 单行底部（控制落地页首屏高度；图配置折叠为 details） */
  compact?: boolean;
  /** 从失败页重开时沿用原 run 的节点运行时（ADR-032）；缺省读草稿 */
  retryRuntime?: RuntimeId;
} = {}): LaunchFormHandle {
  const { prefillSlug, prefillGraphId, heading, onCancel, onNavigate, compact } = opts;
  // 上次输入草稿（launchDraft）：打开即回填；显式预选仍优先（如侧栏「新建任务」的项目意图）
  const draft = opts.retryTask === undefined ? readLaunchDraft() : null;
  // 草稿的起点分支不能开窗即设——分支选项随项目异步到达，选项就位前设 select.value 会被浏览器丢弃
  let pendingBase: string | null = draft !== null && draft.base !== '' ? draft.base : null;
  const slugSel = el('select') as HTMLSelectElement;
  const task = el('textarea', { placeholder: '描述你要交付的任务…' }) as HTMLTextAreaElement;
  const graphSel = el('select') as HTMLSelectElement;
  const baseSel = el('select') as HTMLSelectElement;
  // 运行时 chip（ADR-032）：dsh 缺省；Codex 走 codex exec / app-server 桥接（节点形态不变，执行基座可换）
  const runtimeSel = el('select', { 'aria-label': '节点运行时' }) as HTMLSelectElement;
  for (const [value, label] of [['dsh', 'dsh（DeepSeek harness）'], ['codex', 'Codex']] as const) {
    runtimeSel.append(el('option', { value }, [label]));
  }
  runtimeSel.value = draft?.runtime ?? opts.retryRuntime ?? 'dsh';
  const budget = el('input', { type: 'number', min: '1', 'aria-label': '任务预算（token）', placeholder: '留空使用默认值' }) as HTMLInputElement;
  budget.value = '800000'; // run 级 token 预算默认 0.8M（800000 token）
  const status = el('div', { class: 'launchStatus' }, []);
  const submit = el('button', { class: 'primary' }, ['发起']);
  const cancel = el('button', {}, ['取消']);
  if (onCancel !== undefined) cancel.addEventListener('click', onCancel);

  // 草稿回填（程序化赋值不触发 input/change，无回写环）；预算空串 = 上次被清空（走 CLI 默认），原样尊重
  if (draft !== null) {
    task.value = draft.task;
    budget.value = draft.budget;
  } else if (opts.retryTask !== undefined) {
    task.value = opts.retryTask;
  }
  // 随填随存：任一字段输入/变更即落草稿（弹层取消/ESC、关页、刷新都不丢）
  const persistDraft = (): void => {
    if (opts.retryTask !== undefined) return;
    saveLaunchDraft({
      task: task.value,
      slug: slugSel.value,
      graph: graphSel.value,
      base: pendingBase ?? baseSel.value,
      budget: budget.value,
      runtime: runtimeSel.value as RuntimeId,
    });
  };
  for (const [node, ev] of [
    [task, 'input'],
    [graphSel, 'change'],
    [baseSel, 'change'],
    [budget, 'input'],
    [runtimeSel, 'change'],
  ] as const) {
    node.addEventListener(ev, persistDraft);
  }

  const budgetDetails = el(
    'details',
    {},
    [
      el('summary', {}, ['任务预算']),
      el('div', { class: 'row' }, [el('label', {}, ['参考用量（token），仅用于自动规划，不限制实际消耗']), budget]),
    ],
  );

  // 前置条件 chip（dsh hero 蓝本：选择器做标题下的小 pill，不做大表单字段）
  const chip = (tag: string, sel: HTMLSelectElement): HTMLElement =>
    el('span', { class: 'lchip' }, [el('span', { class: 'lchipTag' }, [tag]), sel]);
  slugSel.setAttribute('aria-label', '项目');
  graphSel.setAttribute('aria-label', '图');
  baseSel.setAttribute('aria-label', '起点分支');
  const chipsRow = el('div', { class: 'launchChips' }, [
    chip('项目', slugSel),
    chip('图', graphSel),
    chip('起点分支', baseSel),
    chip('运行时', runtimeSel),
  ]);

  // 图配置面板（M26）：选图后可视化 + 节点覆盖；紧凑形态折叠为 details（首屏高度），选图自动展开。
  // 未选图（缺省 = 自动）时整块隐藏——「节点配置」入口只在显式选图后有意义
  const graphCfg = buildGraphConfig(runtimeSel.value as RuntimeId);
  let submitting = false;
  const env = launchNotice({
    update: syncSubmit,
    refresh: graphCfg.refreshAssets,
    runtime: () => runtimeSel.value as RuntimeId,
  });
  // 运行时切换：目录/深度词表随运行时重载，预检按新运行时重做
  runtimeSel.addEventListener('change', () => {
    graphCfg.setRuntime(runtimeSel.value as RuntimeId);
    void env.inspect(graphSel.value);
  });
  function syncSubmit(): void {
    submit.disabled = submitting || env.disabled() || baseSel.disabled || !!baseSel.selectedOptions[0]?.disabled;
  }
  submit.disabled = true;
  const graphArea = compact
    ? el('details', { class: 'launchGraphFold' }, [el('summary', {}, ['节点配置']), graphCfg.node])
    : graphCfg.node;
  const openGraphFold = (): void => {
    if (compact) (graphArea as HTMLDetailsElement).open = true;
  };
  const syncGraphFold = (): void => {
    graphSel.title = graphSel.selectedOptions[0]?.title ?? '';
    if (compact) (graphArea as HTMLDetailsElement).hidden = graphSel.value === '';
  };
  syncGraphFold();
  graphSel.addEventListener('change', () => {
    void env.inspect(graphSel.value);
    graphCfg.setGraph(graphSel.value);
    syncGraphFold();
    if (graphSel.value !== '') openGraphFold();
  });

  const baseHint = el('div', { class: 'baseHint', role: 'status' });
  const card = el(
    'div',
    { class: `launchCard${compact ? ' dashCompact' : ''}`, ...(heading !== undefined && opts.retryTask === undefined ? { role: 'dialog', 'aria-label': heading } : {}) },
    compact
      ? [
        ...(heading !== undefined ? [el('h2', {}, [heading])] : []),
        el('div', { class: 'row' }, [task]),
        chipsRow,
        baseHint,
        env.node,
        graphArea,
        el('div', { class: 'foot dashFoot' }, [budgetDetails, el('span', { class: 'grow' }), submit]),
        status,
      ]
      : [
        ...(heading !== undefined ? [el('h2', {}, [heading])] : []),
        ...(opts.retryTask === undefined ? [] : [el('div', { class: 'muted' }, ['只带入原任务和项目。请确认流程、起点分支和预算。'])]),
        ...(opts.retryWasFake ? [el('div', { class: 'baseHint' }, ['上次是模拟运行。此次发起将实际调用模型并消耗额度。'])] : []),
        el('div', { class: 'row' }, [task]),
        chipsRow,
        baseHint,
        env.node,
        graphArea,
        budgetDetails,
        status,
        el('div', { class: 'foot' }, [...(onCancel !== undefined ? [cancel] : []), submit]),
      ],
  );

  // 必填错误随输入清除（错误常驻会让修正后的表单显得仍无效）
  const clearValidation = (): void => {
    if (!submitting) status.replaceChildren();
  };
  task.addEventListener('input', clearValidation);
  slugSel.addEventListener('change', clearValidation);
  graphSel.addEventListener('change', clearValidation);
  baseSel.addEventListener('change', clearValidation);
  runtimeSel.addEventListener('change', clearValidation);

  // 起点分支（ADR-014 --base）：随所选项目加载（端点先做源同步，选项即 run 实际可解析的基线）
  let branchRequest = 0;
  const branchDefault = (label: string): HTMLOptionElement => {
    const option = el('option', {}, [label]) as HTMLOptionElement;
    option.value = '';
    return option;
  };
  const syncBaseHint = (): void => {
    baseHint.textContent = baseSel.selectedOptions[0]?.disabled
      ? baseSel.options.length > 1 ? `没有找到 ${DEFAULT_BASE} 分支，请选择已有分支。` : '仓库还没有可用分支，请先提交代码。'
      : '';
  };
  const loadBranches = async (projSlug: string): Promise<void> => {
    const request = ++branchRequest;
    baseHint.textContent = '';
    baseSel.disabled = true;
    syncSubmit();
    baseSel.replaceChildren(branchDefault('读取中…'));
    try {
      const { branches } = await api.branches(projSlug);
      if (request !== branchRequest) return;
      const { options, missing, selected } = branchChoices(branches, pendingBase);
      const first = branchDefault(missing ? '请选择分支' : `${DEFAULT_BASE}（默认）`);
      first.disabled = missing;
      baseSel.replaceChildren(first, ...options.map((name) => el('option', { value: name }, [name])));
      baseSel.value = selected;
      syncBaseHint();
      if (!missing && pendingBase && !branches.includes(pendingBase)) {
        baseHint.textContent = `草稿分支 ${pendingBase} 已不在列表中，当前起点为 ${DEFAULT_BASE}。`;
      }
    } catch {
      if (request !== branchRequest) return;
      baseSel.replaceChildren(branchDefault(`${DEFAULT_BASE}（默认）`));
      if (pendingBase && pendingBase !== DEFAULT_BASE) {
        baseSel.append(el('option', { value: pendingBase }, [pendingBase]));
        baseSel.value = pendingBase;
      }
      baseHint.textContent = '暂时无法读取分支列表，发起时将检查所选分支。';
    } finally {
      if (request === branchRequest) {
        pendingBase = null;
        baseSel.disabled = false;
        syncSubmit();
      }
    }
  };
  baseSel.addEventListener('change', () => {
    syncBaseHint();
    syncSubmit();
  });
  slugSel.addEventListener('change', () => {
    pendingBase = null;
    void loadBranches(slugSel.value);
    persistDraft();
  });

  /** 项目下拉填充（归档项目不出现在发起表单——与侧栏/工作台一致的项目隐身语义） */
  const fillSlugs = (list: { slug: string }[], keep: string | undefined): void => {
    slugSel.replaceChildren();
    for (const p of list) {
      const opt = el('option', { value: p.slug }, [p.slug]);
      if (p.slug === keep) opt.selected = true;
      slugSel.append(opt);
    }
  };
  /** 归档变化后重拉项目选项（保持原选中；原项目被归档则回落首个可见项目，分支随之刷新） */
  const reloadProjects = async (): Promise<void> => {
    try {
      const prev = slugSel.value;
      const { projects } = await api.projects();
      fillSlugs(filterVisible(projects, readArchivedSlugs()), prev);
      if (slugSel.value !== prev) {
        pendingBase = null;
        if (slugSel.value !== '') void loadBranches(slugSel.value);
      }
    } catch {
      // 拉取失败保留现选项（既有表单不打断）
    }
  };
  const unsubArch = onArchivedChanged(() => void reloadProjects());

  /** 图下拉填充（el() 不落空串属性，option 的空 value 必须显式设——否则 value 退化为占位文本
   * 本身、被当 --graph 参数发给 CLI 立即失败，浏览器验收实锤） */
  const fillGraphs = (list: GraphsResp['graphs'], keep: string | undefined): void => {
    graphSel.replaceChildren();
    const composerDefault = el('option', { title: list.find(automaticGraph)?.description ?? '根据任务自动安排步骤' }, ['自动']);
    composerDefault.value = '';
    graphSel.append(composerDefault);
    for (const g of graphChoices(list)) {
      // 自动规划的显式选项允许配置规划节点，默认项仍不传 graph。
      const label = automaticGraph(g) ? `配置自动规划 · ${g.id}` : g.id;
      const opt = el('option', { value: g.id, ...(g.description ? { title: g.description } : {}) }, [label]);
      if (g.id === keep) opt.selected = true;
      graphSel.append(opt);
    }
  };
  /** 归档变化后重拉图选项（保持原选中；原选中图被归档则回落「自动」缺省并收起图配置） */
  const reloadGraphs = async (): Promise<void> => {
    try {
      const prev = graphSel.value;
      // { graphs } 解构自 GraphsResp——graphs 已是数组，再取 .graphs 是 undefined（曾被 catch 静默吞掉，
      // 归档广播后下拉纹丝不动，视觉验收 P2 实锤）
      const { graphs } = await api.graphs();
      fillGraphs(filterVisibleGraphs(graphs, readArchivedGraphIds()), prev);
      syncGraphFold();
      if (prev !== '' && graphSel.value === '') {
        graphCfg.setGraph(null);
        void env.inspect('');
      }
    } catch {
      // 拉取失败保留现选项（既有表单不打断）
    }
  };
  const unsubGraphArch = onGraphArchiveChanged(() => void reloadGraphs());

  void (async (): Promise<void> => {
    try {
      const [projects, graphs] = await Promise.all([api.projects(), api.graphs()]);
      const visible = filterVisible(projects.projects, readArchivedSlugs());
      // 草稿项目/图只在清单里仍存在（未被归档/删除）时回填，否则回落既有缺省行为
      const keepSlug = prefillSlug ?? (draft !== null && visible.some((p) => p.slug === draft.slug) ? draft.slug : undefined);
      fillSlugs(visible, keepSlug);
      if (opts.retryTask !== undefined && slugSel.value !== prefillSlug) {
        slugSel.selectedIndex = -1;
        status.replaceChildren(errorBar('原项目已归档或不可用，请先恢复项目或选择其他项目。'));
      }
      if (draft?.slug !== slugSel.value) pendingBase = null;
      const visibleGraphs = filterVisibleGraphs(graphs.graphs, readArchivedGraphIds());
      const keepGraph = prefillGraphId ?? (draft !== null && visibleGraphs.some((g) => g.id === draft.graph) ? draft.graph : undefined);
      fillGraphs(visibleGraphs, keepGraph);
      syncGraphFold();
      void env.inspect(graphSel.value);
      if (slugSel.value !== '') void loadBranches(slugSel.value);
      // 预选图（prefillGraphId 调用方）：直接进配置面板；草稿图静默回填（不自动展开折叠）
      if (prefillGraphId && graphSel.value !== prefillGraphId) {
        graphSel.selectedIndex = -1;
        status.replaceChildren(errorBar('所选的图已不可用，请重新选择流程。'));
      } else if (prefillGraphId) {
        graphCfg.setGraph(prefillGraphId);
        openGraphFold();
      } else if (keepGraph !== undefined && graphSel.value === keepGraph) {
        graphCfg.setGraph(keepGraph);
      }
    } catch (e) {
      status.replaceChildren(errorBar((e as Error).message));
      syncSubmit();
    }
  })();

  submit.addEventListener('click', () => {
    const slug = slugSel.value;
    if (slug === '' || task.value.trim().length === 0) {
      status.replaceChildren(errorBar('项目与任务必填'));
      return;
    }
    if (graphSel.selectedIndex < 0) {
      status.replaceChildren(errorBar('请选择流程。'));
      graphSel.focus();
      return;
    }
    if (baseSel.disabled || baseSel.selectedOptions[0]?.disabled) {
      baseSel.focus();
      return;
    }
    submitting = true;
    slugSel.disabled = true;
    graphSel.disabled = true;
    baseSel.disabled = true;
    syncSubmit();
    status.replaceChildren(el('span', {}, ['正在发起…']));
    const body: PostRunBody = { task: task.value, runtime: runtimeSel.value as RuntimeId };
    if (graphSel.value !== '') body.graph = graphSel.value;
    if (baseSel.value !== '') body.base = baseSel.value;
    if (budget.value !== '') body.budget = Number(budget.value);
    // 节点级覆盖（ADR-016）：只带显式项；覆盖仅显式图可用（面板隐藏时 overrides 恒空）
    Object.assign(body, overrideBodyFields(graphCfg.overrides()));
    // 在创建前取差集基线，否则很快启动的 run 会被误认为旧任务。
    void api.projects()
      .then(async ({ projects }) => {
        const before = new Set(projects.find((p) => p.slug === slug)?.runs.map((r) => r.run) ?? []);
        const { pid } = await api.postRun(slug, body);
        const deadline = Date.now() + 15_000;
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          // 先观察退出，再查列表，避免在两次请求的间隙创建并结束的任务被误报为未启动。
          const rec = await api.spawnStatus(pid).catch(() => null);
          const now = await api.projects().catch(() => null);
          const runs = now?.projects.find((p) => p.slug === slug)?.runs;
          const found = runs?.find((r) => !before.has(r.run));
          if (found !== undefined) {
            if (opts.retryTask === undefined) clearLaunchDraft(); // run 已确认创建：草稿完成使命，清空防旧任务残留诱发重复发起
            onNavigate?.();
            location.hash = hrefRun(slug, found.run);
            return;
          }
          const timeout = Date.now() > deadline;
          if (timeout || (runs && rec?.exited && rec.code !== 0)) {
            status.replaceChildren(startupReport(runs ? rec : null));
            return;
          }
        }
      })
      .catch((e: Error) => {
        if (env.handle(e)) status.replaceChildren();
        else status.replaceChildren(errorBar(e.message));
      })
      .finally(() => {
        submitting = false;
        slugSel.disabled = false;
        graphSel.disabled = false;
        baseSel.disabled = false;
        syncSubmit();
      });
  });

  return {
    node: card,
    focus: (): void => task.focus(),
    dispose: (): void => {
      unsubArch();
      unsubGraphArch();
      env.dispose();
      graphCfg.dispose();
    },
  };
}

export function startupFeedback(rec: SpawnStatus | null): { message: string; detail?: string } {
  if (!rec?.exited || rec.code === 0) {
    return { message: '暂未确认任务是否已创建。请先查看任务列表，避免重复发起。' };
  }
  const start = rec.output.search(/^error:/m);
  const detail = start >= 0 ? rec.output.slice(start).trim() : rec.output.trim().split('\n')[0]?.trim();
  return { message: '任务未能启动。请检查项目和所选流程。', detail };
}

function startupReport(rec: SpawnStatus | null): HTMLElement {
  const { message, detail } = startupFeedback(rec);
  return el('div', {}, [
    message,
    ...(detail ? [el('details', {}, [el('summary', {}, ['查看错误详情']), el('div', { class: 'setupError' }, [detail])])] : []),
  ]);
}
