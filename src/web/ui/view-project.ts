import { api, type PostRunBody, type RunSummary } from './api.ts';
import { el, errorBar, phaseClass, truncate } from './util.ts';
import { hrefRun } from './router.ts';

/**
 * `#/p/:slug` run 列表 + 发起表单。
 * 表单区挂载一次（轮询只重绘列表容器，不丢输入）；POST 返回 pid 而非 run id——
 * 以「列表前后对比」发现新 run（立即失败的 run 不落事件日志，列表永不出现 → 15s 诚实提示）。
 */
export function renderProject(app: HTMLElement, slug: string): () => void {
  const timers: ReturnType<typeof setInterval>[] = [];
  const msg = el('div', {});

  app.append(
    el('main', {}, [
      el('div', { class: 'crumb' }, [
        el('a', { href: '#/' }, ['项目']),
        el('span', { class: 'muted' }, ['/']),
        el('span', { class: 'mono' }, [slug]),
      ]),
      el('header', { class: 'page' }, [el('h1', { class: 'mono' }, [slug]), el('span', { class: 'muted' }, ['run 列表与发起'])]),
      el('h2', {}, ['发起 run']),
    ]),
  );

  const task = el('textarea', { placeholder: '任务描述（必填）' });
  const graphSel = el('select', {}, [el('option', { value: '' }, ['默认（compose 两段式）'])]);
  void api
    .graphs()
    .then((g) => {
      for (const it of g.graphs) graphSel.append(el('option', { value: it.id }, [`${it.id}（${it.nodes} 节点）`]));
    })
    .catch(() => undefined);
  const fake = el('input', { type: 'checkbox' });
  fake.checked = true; // 防烧护栏默认（§8.24-5 方向）：真跑需显式取消勾选
  const budget = el('input', { type: 'number', min: '1', placeholder: '如 800000' });
  const inject = el('input', { type: 'text', placeholder: '如 requirement:fail@1' });
  const jobs = el('input', { type: 'number', min: '1', placeholder: '默认按内存档位' });
  const submit = el('button', { class: 'primary' }, ['发起 run']);
  const form = el('form', { class: 'run-form' }, [
    task,
    el('div', { class: 'form-row' }, [
      el('label', {}, ['图 ', graphSel]),
      el('span', { class: 'form-check' }, [fake, 'FAKE 桩（默认勾选，防误烧）']),
    ]),
    el('details', { class: 'adv' }, [
      el('summary', {}, ['高级选项']),
      el('div', {}, [
        el('label', {}, ['run 级 token 预算', budget]),
        el('label', {}, ['FAKE 注入（仅桩模式）', inject]),
        el('label', {}, ['并发槽', jobs]),
      ]),
    ]),
    el('div', { class: 'form-row' }, [submit, msg]),
  ]);
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    void submitRun();
  });
  app.querySelector('main')!.append(form, el('h2', {}, ['runs']));

  async function submitRun(): Promise<void> {
    const t = task.value.trim();
    if (t.length === 0) {
      msg.replaceChildren(errorBar('任务描述必填'));
      return;
    }
    const body: PostRunBody = { task: t, fake: fake.checked };
    if (graphSel.value.length > 0) body.graph = graphSel.value;
    const b = Number(budget.value);
    if (budget.value.length > 0 && Number.isInteger(b) && b > 0) body.budget = b;
    if (inject.value.trim().length > 0) body.inject = inject.value.trim();
    const j = Number(jobs.value);
    if (jobs.value.length > 0 && Number.isInteger(j) && j > 0) body.jobs = j;
    submit.disabled = true;
    msg.replaceChildren(el('span', { class: 'muted' }, ['已提交，等待 run 出现…']));
    try {
      const before = new Set((await api.runs(slug)).runs.map((r) => r.run));
      await api.postRun(slug, body);
      const deadline = Date.now() + 15_000;
      const timer = setInterval(() => {
        void (async () => {
          try {
            const fresh = (await api.runs(slug)).runs.find((r) => !before.has(r.run));
            if (fresh !== undefined) {
              clearInterval(timer);
              location.hash = hrefRun(slug, fresh.run);
            } else if (Date.now() > deadline) {
              clearInterval(timer);
              submit.disabled = false;
              msg.replaceChildren(
                errorBar('15s 内未发现新 run——CLI 子进程可能立即失败（图名/参数非法不落事件日志），已刷新列表供确认'),
              );
              void refresh();
            }
          } catch {
            // 轮询失败等下一轮
          }
        })();
      }, 500);
      timers.push(timer);
    } catch (e) {
      submit.disabled = false;
      msg.replaceChildren(errorBar((e as Error).message));
    }
  }

  const runsBox = el('div', {});
  app.querySelector('main')!.append(runsBox);

  function renderRuns(runs: RunSummary[]): void {
    runsBox.replaceChildren();
    if (runs.length === 0) {
      runsBox.append(el('div', { class: 'empty' }, ['尚无 run——用上方表单发起']));
      return;
    }
    const tbody = el('tbody', {});
    for (const r of runs) {
      const tr = el('tr', { class: 'rowlink' }, [
        el('td', { class: 'mono' }, [r.run]),
        el('td', { class: 'mono' }, [r.graph]),
        el('td', {}, [
          el('span', { class: `badge ${phaseClass(r.status)}` }, [r.status]),
          ...(r.awaitingGate ? [' ', el('span', { class: 'badge b-blue' }, ['门禁待确认'])] : []),
        ]),
        el('td', {}, [`${r.done}/${r.total}`]),
        el('td', {}, [r.orphans > 0 ? `孤儿 ${r.orphans}` : '']),
        el('td', { class: 'muted' }, [r.task !== null ? truncate(r.task, 40) : '']),
      ]);
      tr.addEventListener('click', () => {
        location.hash = hrefRun(slug, r.run);
      });
      tbody.append(tr);
    }
    runsBox.append(
      el('table', {}, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', {}, ['run']),
            el('th', {}, ['图']),
            el('th', {}, ['状态']),
            el('th', {}, ['完成']),
            el('th', {}, ['异常']),
            el('th', {}, ['任务']),
          ]),
        ]),
        tbody,
      ]),
    );
  }

  async function refresh(): Promise<void> {
    try {
      renderRuns((await api.runs(slug)).runs);
    } catch (e) {
      runsBox.replaceChildren(errorBar((e as Error).message));
    }
  }

  const poll = setInterval(() => void refresh(), 5_000);
  timers.push(poll);
  void refresh();
  return () => {
    for (const t of timers) clearInterval(t);
  };
}
