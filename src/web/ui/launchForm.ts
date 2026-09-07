/**
 * 发起 run 表单共用件（从 launch 弹层抽出，供弹层与工作台落地页共用）：表单语义单源——
 * web 不再提供演示模式（缺省真跑，不展示 fake）；run 级 token 预算默认 0.8M（800000）。
 * POST 202 只回 pid——新 run 经列表差集轮询发现后跳转（15s 诚实超时提示）。
 */
import { api } from './api.ts';
import { el, errorBar } from './util.ts';
import { hrefRun } from './router.ts';
import { filterVisible, onArchivedChanged, readArchivedSlugs } from './projectArchive.ts';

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
  /** 工作台内嵌紧凑形态：项目/图两列 + 任务 + 单行底部（控制落地页首屏高度） */
  compact?: boolean;
} = {}): LaunchFormHandle {
  const { prefillSlug, prefillGraphId, heading, onCancel, onNavigate, compact } = opts;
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

  const advDetails = el(
    'details',
    {},
    [
      el('summary', {}, ['高级']),
      el('div', { class: 'row' }, [el('label', {}, ['run 级 token 预算（默认 0.8M）']), budget]),
      el('div', { class: 'row' }, [el('label', {}, ['并发槽']), jobs]),
    ],
  );
  const cellProject = el('div', { class: 'cell' }, [el('label', {}, ['项目']), slugSel]);
  const cellGraph = el('div', { class: 'cell' }, [el('label', {}, ['图（缺省 = agent 现场构图，两段式交付）']), graphSel]);
  const cellBase = el('div', { class: 'cell' }, [el('label', {}, ['起点分支（缺省 = 源仓库默认分支）']), baseSel]);

  const card = el(
    'div',
    { class: `launchCard${compact ? ' dashCompact' : ''}`, ...(heading !== undefined ? { role: 'dialog', 'aria-label': heading } : {}) },
    compact
      ? [
        el('div', { class: 'rowPair' }, [cellProject, cellGraph, cellBase]),
        el('div', { class: 'row' }, [task]),
        el('div', { class: 'foot dashFoot' }, [advDetails, el('span', { class: 'grow' }), submit]),
        status,
      ]
      : [
        ...(heading !== undefined ? [el('h2', {}, [heading])] : []),
        cellProject,
        el('div', { class: 'row' }, [el('label', {}, ['任务']), task]),
        el('div', { class: 'rowPair' }, [cellGraph, cellBase]),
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
        if ([...baseSel.options].some((o) => o.value === prev)) baseSel.value = prev;
      })
      .catch(() => baseSel.replaceChildren(branchDefault())); // 清单失败保留缺省项——run 时 CLI 诚实校验
  };
  slugSel.addEventListener('change', () => loadBranches(slugSel.value));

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

  void (async (): Promise<void> => {
    try {
      const [projects, graphs] = await Promise.all([api.projects(), api.graphs()]);
      fillSlugs(filterVisible(projects.projects, readArchivedSlugs()), prefillSlug);
      // el() 不落空串属性（style 惯例），option 的空 value 必须显式设——否则 value 退化为
      // 占位文本本身、被当 --graph 参数发给 CLI 立即失败（浏览器验收实锤）
      const composerDefault = el('option', {}, ['（agent 现场构图——缺省）']);
      composerDefault.value = '';
      graphSel.append(composerDefault);
      for (const g of graphs.graphs) {
        const opt = el('option', { value: g.id }, [`${g.id}（${g.nodes} 节点）`]);
        if (g.id === prefillGraphId) opt.selected = true;
        graphSel.append(opt);
      }
      if (slugSel.value !== '') loadBranches(slugSel.value);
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

  return { node: card, focus: (): void => task.focus(), dispose: unsubArch };
}
