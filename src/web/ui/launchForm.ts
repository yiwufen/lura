/**
 * 发起 run 表单共用件（从 launch 弹层抽出，供弹层与工作台落地页共用）：表单语义单源——
 * web 不再提供演示模式（缺省真跑，不展示 fake）；run 级 token 预算默认 0.8M（800000）。
 * POST 202 只回 pid——新 run 经列表差集轮询发现后跳转（15s 诚实超时提示）。
 * M26（ADR-016）hero 重做：前置条件 chip 化（项目/图/起点分支）+ 任务输入卡主角 + 底部控件行
 * （蓝本 = dsh 新建会话：单卡、选择器做小 chip、次要项收折叠）；选图后内嵌图配置面板
 * （graphConfig：可视化 + 节点点击覆盖模型档/token 上限），现场构图时隐藏。
 * 输入草稿（launchDraft）：任务/项目/图/起点分支/预算/并发随填随存 localStorage，
 * 关闭、刷新、重开都回填；显式预选（prefillSlug/prefillGraphId）优先于草稿；run 确认创建后清空。
 */
import { api } from './api.ts';
import { el, errorBar } from './util.ts';
import { hrefRun } from './router.ts';
import { filterVisible, onArchivedChanged, readArchivedSlugs } from './projectArchive.ts';
import { filterVisibleGraphs, onGraphArchiveChanged, readArchivedGraphIds } from './graphArchive.ts';
import { buildGraphConfig, overrideBodyFields } from './graphConfig.ts';
import { clearLaunchDraft, readLaunchDraft, saveLaunchDraft } from './launchDraft.ts';

export interface LaunchFormHandle {
  node: HTMLElement;
  focus(): void;
  /** 卸载时退订归档变化监听（弹层关闭/工作台视图卸载） */
  dispose(): void;
}

export function buildLaunchForm(opts: {
  prefillSlug?: string;
  prefillGraphId?: string;
  /** 弹层形态传标题与取消回调；工作台内嵌形态两者皆省 */
  heading?: string;
  onCancel?: () => void;
  /** 新 run 发现并跳转前回调（弹层借此收mask） */
  onNavigate?: () => void;
  /** 工作台内嵌紧凑形态：chip 行 + 任务 + 单行底部（控制落地页首屏高度；图配置折叠为 details） */
  compact?: boolean;
} = {}): LaunchFormHandle {
  const { prefillSlug, prefillGraphId, heading, onCancel, onNavigate, compact } = opts;
  // 上次输入草稿（launchDraft）：打开即回填；显式预选仍优先（如侧栏「新建任务」的项目意图）
  const draft = readLaunchDraft();
  // 草稿的起点分支不能开窗即设——分支选项随项目异步到达，选项就位前设 select.value 会被浏览器丢弃
  let pendingBase: string | null = draft !== null && draft.base !== '' ? draft.base : null;
  const slugSel = el('select') as HTMLSelectElement;
  const task = el('textarea', { placeholder: '要交付什么？（任务文本，必填）' }) as HTMLTextAreaElement;
  const graphSel = el('select') as HTMLSelectElement;
  const baseSel = el('select') as HTMLSelectElement;
  const budget = el('input', { type: 'number', min: '1', placeholder: '清空 = CLI 默认（不设预算）' }) as HTMLInputElement;
  budget.value = '800000'; // run 级 token 预算默认 0.8M（800000 token）
  const jobs = el('input', { type: 'number', min: '1', placeholder: '留空 = 默认档位' }) as HTMLInputElement;
  const status = el('div', { class: 'launchStatus' }, []);
  const submit = el('button', { class: 'primary' }, ['发起']);
  const cancel = el('button', {}, ['取消']);
  if (onCancel !== undefined) cancel.addEventListener('click', onCancel);

  // 草稿回填（程序化赋值不触发 input/change，无回写环）；预算空串 = 上次被清空（走 CLI 默认），原样尊重
  if (draft !== null) {
    task.value = draft.task;
    budget.value = draft.budget;
    jobs.value = draft.jobs;
  }
  // 随填随存：任一字段输入/变更即落草稿（弹层取消/ESC、关页、刷新都不丢）
  const persistDraft = (): void => {
    saveLaunchDraft({
      task: task.value,
      slug: slugSel.value,
      graph: graphSel.value,
      base: baseSel.value,
      budget: budget.value,
      jobs: jobs.value,
    });
  };
  for (const [node, ev] of [
    [task, 'input'],
    [slugSel, 'change'],
    [graphSel, 'change'],
    [baseSel, 'change'],
    [budget, 'input'],
    [jobs, 'input'],
  ] as const) {
    node.addEventListener(ev, persistDraft);
  }

  const advDetails = el(
    'details',
    {},
    [
      el('summary', {}, ['高级']),
      el('div', { class: 'row' }, [el('label', {}, ['run 级 token 预算（默认 0.8M，composer 决策输入）']), budget]),
      el('div', { class: 'row' }, [el('label', {}, ['并发槽']), jobs]),
    ],
  );

  // 前置条件 chip（dsh hero 蓝本：选择器做标题下的小 pill，不做大表单字段）
  const chip = (tag: string, sel: HTMLSelectElement): HTMLElement =>
    el('span', { class: 'lchip' }, [el('span', { class: 'lchipTag' }, [tag]), sel]);
  const chipsRow = el('div', { class: 'launchChips' }, [
    chip('项目', slugSel),
    chip('图', graphSel),
    chip('起点分支', baseSel),
  ]);

  // 图配置面板（M26）：选图后可视化 + 节点覆盖；紧凑形态折叠为 details（首屏高度），选图自动展开。
  // 未选图（缺省 = agent 现场构图）时整块隐藏——「节点配置」入口只在显式选图后有意义
  const graphCfg = buildGraphConfig();
  const graphArea = compact
    ? el('details', { class: 'launchGraphFold' }, [el('summary', {}, ['节点配置（选图后可配模型档 / token 上限）']), graphCfg.node])
    : graphCfg.node;
  const openGraphFold = (): void => {
    if (compact) (graphArea as HTMLDetailsElement).open = true;
  };
  const syncGraphFold = (): void => {
    if (compact) (graphArea as HTMLDetailsElement).hidden = graphSel.value === '';
  };
  syncGraphFold();
  graphSel.addEventListener('change', () => {
    graphCfg.setGraph(graphSel.value);
    syncGraphFold();
    if (graphSel.value !== '') openGraphFold();
  });

  const card = el(
    'div',
    { class: `launchCard${compact ? ' dashCompact' : ''}`, ...(heading !== undefined ? { role: 'dialog', 'aria-label': heading } : {}) },
    compact
      ? [
        ...(heading !== undefined ? [el('h2', {}, [heading])] : []),
        chipsRow,
        el('div', { class: 'row' }, [task]),
        graphArea,
        el('div', { class: 'foot dashFoot' }, [advDetails, el('span', { class: 'grow' }), submit]),
        status,
      ]
      : [
        ...(heading !== undefined ? [el('h2', {}, [heading])] : []),
        chipsRow,
        el('div', { class: 'row' }, [task]),
        graphArea,
        advDetails,
        status,
        el('div', { class: 'foot' }, [...(onCancel !== undefined ? [cancel] : []), submit]),
      ],
  );

  // 必填错误随输入清除（错误常驻会让修正后的表单显得仍无效）
  const clearValidation = (): void => {
    status.querySelector('.error')?.remove();
  };
  task.addEventListener('input', clearValidation);
  slugSel.addEventListener('change', clearValidation);

  // 起点分支（ADR-014 --base）：随所选项目加载（端点先做源同步，选项即 run 实际可解析的基线）
  const branchDefault = (): HTMLElement => {
    const o = el('option', {}, ['（源仓库默认分支）']);
    o.value = '';
    return o;
  };
  const loadBranches = (projSlug: string): void => {
    if (projSlug === '') return;
    void api
      .branches(projSlug)
      .then(({ branches }) => {
        const prev = baseSel.value;
        baseSel.replaceChildren(branchDefault());
        for (const b of branches) baseSel.append(el('option', { value: b }, [b]));
        // 草稿分支只在新清单里真有该分支时回填一次，否则保持既有语义（保留现选 / 缺省项）
        const want = pendingBase ?? prev;
        pendingBase = null;
        if ([...baseSel.options].some((o) => o.value === want)) baseSel.value = want;
      })
      .catch(() => {
        pendingBase = null;
        baseSel.replaceChildren(branchDefault());
      }); // 清单失败保留缺省项——run 时 CLI 诚实校验
  };
  slugSel.addEventListener('change', () => {
    pendingBase = null; // 用户换项目即弃用草稿分支回填（旧项目的分支对新项目无意义）
    loadBranches(slugSel.value);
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
      if (slugSel.value !== '' && slugSel.value !== prev) loadBranches(slugSel.value);
    } catch {
      // 拉取失败保留现选项（既有表单不打断）
    }
  };
  const unsubArch = onArchivedChanged(() => void reloadProjects());

  /** 图下拉填充（el() 不落空串属性，option 的空 value 必须显式设——否则 value 退化为占位文本
   * 本身、被当 --graph 参数发给 CLI 立即失败，浏览器验收实锤） */
  const fillGraphs = (list: { id: string; nodes: number; description?: string }[], keep: string | undefined): void => {
    graphSel.replaceChildren();
    const composerDefault = el('option', {}, ['（agent 现场构图——缺省）']);
    composerDefault.value = '';
    graphSel.append(composerDefault);
    for (const g of list) {
      // description 悬停可见（图根字段可选人读元数据）：不点开图库也能看图的用途/适用场景
      const opt = el(
        'option',
        { value: g.id, ...(g.description !== undefined ? { title: g.description } : {}) },
        [`${g.id}（${g.nodes} 节点）`],
      );
      if (g.id === keep) opt.selected = true;
      graphSel.append(opt);
    }
  };
  /** 归档变化后重拉图选项（保持原选中；原选中图被归档则回落「agent 现场构图」缺省并收起图配置） */
  const reloadGraphs = async (): Promise<void> => {
    try {
      const prev = graphSel.value;
      // { graphs } 解构自 GraphsResp——graphs 已是数组，再取 .graphs 是 undefined（曾被 catch 静默吞掉，
      // 归档广播后下拉纹丝不动，视觉验收 P2 实锤）
      const { graphs } = await api.graphs();
      fillGraphs(filterVisibleGraphs(graphs, readArchivedGraphIds()), prev);
      syncGraphFold();
      if (prev !== '' && graphSel.value === '') graphCfg.setGraph(null);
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
      const visibleGraphs = filterVisibleGraphs(graphs.graphs, readArchivedGraphIds());
      const keepGraph = prefillGraphId ?? (draft !== null && visibleGraphs.some((g) => g.id === draft.graph) ? draft.graph : undefined);
      fillGraphs(visibleGraphs, keepGraph);
      syncGraphFold();
      if (slugSel.value !== '') loadBranches(slugSel.value);
      // 预选图（prefillGraphId 调用方）：直接进配置面板；草稿图静默回填（不自动展开折叠）
      if (prefillGraphId !== undefined && graphSel.value === prefillGraphId) {
        graphCfg.setGraph(prefillGraphId);
        openGraphFold();
      } else if (keepGraph !== undefined && graphSel.value === keepGraph) {
        graphCfg.setGraph(keepGraph);
      }
    } catch (e) {
      status.replaceChildren(errorBar((e as Error).message));
    }
  })();

  submit.addEventListener('click', () => {
    const slug = slugSel.value;
    if (slug === '' || task.value.trim().length === 0) {
      status.replaceChildren(errorBar('项目与任务必填'));
      return;
    }
    submit.disabled = true;
    status.replaceChildren(el('span', {}, ['已 spawn CLI 子进程，等待 run 出现…']));
    const body: Record<string, unknown> = { task: task.value };
    if (graphSel.value !== '') body.graph = graphSel.value;
    if (baseSel.value !== '') body.base = baseSel.value;
    if (budget.value !== '') body.budget = Number(budget.value);
    if (jobs.value !== '') body.jobs = Number(jobs.value);
    // 节点级覆盖（ADR-016）：只带显式项；覆盖仅显式图可用（面板隐藏时 overrides 恒空）
    Object.assign(body, overrideBodyFields(graphCfg.overrides()));
    void api
      .postRun(slug, body)
      .then(async ({ pid }) => {
        const before = new Set((await api.projects()).projects.find((p) => p.slug === slug)?.runs.map((r) => r.run) ?? []);
        const deadline = Date.now() + 15_000;
        for (;;) {
          await new Promise((r) => setTimeout(r, 500));
          const now = await api.projects().catch(() => null);
          const found = now?.projects.find((p) => p.slug === slug)?.runs.find((r) => !before.has(r.run));
          if (found !== undefined) {
            clearLaunchDraft(); // run 已确认创建：草稿完成使命，清空防旧任务残留诱发重复发起
            onNavigate?.();
            location.hash = hrefRun(slug, found.run);
            return;
          }
          if (Date.now() > deadline) {
            // 查子进程退出态：秒死给根因（stderr 首行），还活着则如实说在跑
            status.replaceChildren(await deathReport(pid));
            submit.disabled = false;
            return;
          }
        }
      })
      .catch((e: Error) => {
        status.replaceChildren(errorBar(e.message));
        submit.disabled = false;
      });
  });

  /** 15s 未发现新 run → 子进程事实（退出码 + 首个 error 行 = 根因；未退出 = 仍在跑） */
  async function deathReport(pid: number): Promise<HTMLElement> {
    const rec = await api.spawnStatus(pid).catch(() => null);
    if (rec === null) return errorBar('15s 内未发现新 run——CLI 子进程可能立即失败；可稍后在列表中确认');
    if (!rec.exited) return errorBar('15s 内未发现新 run——CLI 子进程仍在运行，可稍后在列表中确认');
    const lines = rec.output.split('\n').map((l) => l.trim());
    const reason = lines.find((l) => l.startsWith('error:')) ?? lines.find((l) => l.length > 0);
    return errorBar(
      `CLI 子进程已退出（退出码 ${rec.code ?? '?'}）且 run 未出现${reason !== undefined ? `——${reason}` : '（无输出）'}`,
    );
  }

  return {
    node: card,
    focus: (): void => task.focus(),
    dispose: (): void => {
      unsubArch();
      unsubGraphArch();
      graphCfg.dispose();
    },
  };
}
