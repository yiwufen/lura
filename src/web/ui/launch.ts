/**
 * 发起 run 弹层（M20 T20.3；表单语义自 M19 view-project 迁入）：FAKE 默认勾选防烧护栏不变；
 * POST 202 只回 pid——新 run 经列表差集轮询发现后跳转（15s 诚实超时提示）。
 */
import { api } from './api.ts';
import { el, errorBar } from './util.ts';
import { hrefRun } from './router.ts';

export function openLaunch(prefillSlug?: string, prefillGraphId?: string): void {
  document.querySelector('.launchMask')?.remove();

  const slugSel = el('select') as HTMLSelectElement;
  const task = el('textarea', { placeholder: '要交付什么？（任务文本，必填）' }) as HTMLTextAreaElement;
  const graphSel = el('select') as HTMLSelectElement;
  const fake = el('input', { type: 'checkbox' }) as HTMLInputElement;
  fake.checked = true; // 防烧护栏：默认 FAKE 桩（M19 刀 2 以来不变）
  const budget = el('input', { type: 'number', min: '1', placeholder: 'token 数（如 200000）——留空 = CLI 默认' }) as HTMLInputElement;
  const inject = el('input', { type: 'text', placeholder: '仅演示模式生效：node=行为（逗号分隔，如 testing=timeout）' }) as HTMLInputElement;
  const jobs = el('input', { type: 'number', min: '1', placeholder: '留空 = 默认档位' }) as HTMLInputElement;
  const status = el('div', { class: 'launchStatus' }, []);
  const submit = el('button', { class: 'primary' }, ['发起']);
  const cancel = el('button', {}, ['取消']);

  const card = el('div', { class: 'launchCard', role: 'dialog', 'aria-label': '发起 run' }, [
    el('h2', {}, ['发起 run']),
    el('div', { class: 'row' }, [el('label', {}, ['项目']), slugSel]),
    el('div', { class: 'row' }, [el('label', {}, ['任务']), task]),
    el('div', { class: 'row' }, [el('label', {}, ['图（缺省 = agent 现场构图，两段式交付）']), graphSel]),
    el('div', { class: 'row check' }, [fake, '演示模式（离线假节点，不耗 token——默认勾选防误烧，对应 CLI --fake）']),
    el(
      'details',
      {},
      [
        el('summary', {}, ['高级']),
        el('div', { class: 'row' }, [el('label', {}, ['run 级 token 预算']), budget]),
        el('div', { class: 'row' }, [el('label', {}, ['FAKE 行为注入']), inject]),
        el('div', { class: 'row' }, [el('label', {}, ['并发槽']), jobs]),
      ],
    ),
    status,
    el('div', { class: 'foot' }, [cancel, submit]),
  ]);
  const mask = el('div', { class: 'launchMask' }, [card]);
  mask.addEventListener('click', (e) => {
    if (e.target === mask) close();
  });
  const close = (): void => {
    mask.remove();
    window.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  cancel.addEventListener('click', close);
  document.body.append(mask);
  task.focus();

  // 必填错误随输入清除（错误常驻会让修正后的表单显得仍无效）
  const clearValidation = (): void => {
    status.querySelector('.error')?.remove();
  };
  task.addEventListener('input', clearValidation);
  slugSel.addEventListener('change', clearValidation);

  void (async (): Promise<void> => {
    try {
      const [projects, graphs] = await Promise.all([api.projects(), api.graphs()]);
      for (const p of projects.projects) {
        const opt = el('option', { value: p.slug }, [p.slug]);
        if (p.slug === prefillSlug) opt.selected = true;
        slugSel.append(opt);
      }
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
    const body: Record<string, unknown> = { task: task.value, fake: fake.checked };
    if (graphSel.value !== '') body.graph = graphSel.value;
    if (budget.value !== '') body.budget = Number(budget.value);
    if (inject.value.trim() !== '') body.inject = inject.value.trim();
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
            close();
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
}
