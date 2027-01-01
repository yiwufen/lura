/**
 * 发起表单的图配置面板（M26，ADR-016 修订）：选图后可视化冻结图 + 节点点击配置卡——
 * run 级节点覆盖（模型/思考深度/token 上限/时限）的唯一编辑面。图示复用 graphSVG（M19 布局纯函数，
 * data-node 点击锚点），契约 join 复用 nodeinfo（preset 契约 + /api/models 基线与型号清单）；
 * 覆盖只记显式项，未触碰节点走「节点默认型号（preset 声明）或全局缺省档」。型号/深度自由选择，
 * 唯一约束 = model_requires vision 的发起期硬拦截（ADR-016 修订四：能力 = dsh 声明字段，
 * 下拉 image 型号带 · vision 后缀、needs-vision 节点选无声明型号即时警示；CLI 为权威拦截）。
 * 图清空（现场构图）时整体隐藏并清空状态。
 * 型号解析/标注/body 组装为纯函数，node:test 直测（零 DOM）。
 */
import type { GraphDoc, GraphNodeDecl } from '../../graph/schema.ts';
import type { RuntimeId } from '../../nodespec/runtime-id.ts';
import { compatibleModel, fillRuntimeChoices, runtimeEfforts, runtimeSelect } from './runtimeControls.ts';
import { timeLimitField, tokenBudgetField } from './paramControls.ts';
import type { NodeParamSet } from '../../events/fold.ts';
import type { ModelEnv, PostRunBody, PresetSpecView } from './api.ts';
import { api, type GraphResp } from './api.ts';
import { graphSVG, type NodeModelTags } from './graph.ts';
import { el, fmtDuration, runtimeLabel } from './util.ts';
import { fmtTokenCap, loadModels, loadSpecs, resetModelAndPresetCache, specOf } from './nodeinfo.ts';

/** 节点覆盖状态：只存显式设置项（model/effort/budget/time 缺席 = 跟随节点默认或全局基线） */
export interface NodeOverride {
  runtime?: RuntimeId;
  /** <provider>/<型号> 复合 id（值域 = dsh 环境聚合目录） */
  model?: string;
  /** 思考深度：off | high | max（dsh reasoningEffort） */
  effort?: string;
  /** token 上限（正整数） */
  budget?: number;
  /** 墙钟时限（正整数秒；ADR-016 修订三） */
  time?: number;
}
export type NodeOverrides = Record<string, NodeOverride>;

/** 节点有效模型（纯函数）：覆盖 > preset 声明的节点默认型号；null = 全局缺省档 */
export function effectiveModel(
  decl: GraphNodeDecl,
  spec: PresetSpecView | null,
  ov: NodeOverride | undefined,
): string | null {
  if (ov?.model !== undefined) return ov.model;
  return spec?.model ?? null;
}

/** 节点有效思考深度（纯函数）：覆盖 > 全局基线；null = dsh 缺省（high） */
export function effectiveEffort(ov: NodeOverride | undefined, models: ModelEnv | null): string | null {
  if (ov?.effort !== undefined) return ov.effort;
  return models?.reasoningEffort ?? null;
}

/** 复合 id → chip 短标签（纯函数）：剥 provider 前缀与 deepseek-v4- 前缀
 *  （下拉/标注用全 id，窄 chip 只做缩写） */
export function shortModel(composite: string): string {
  const i = composite.indexOf('/');
  const id = i >= 0 ? composite.slice(i + 1) : composite;
  return id.replace(/^deepseek-v4-/, '');
}

/** 型号 id → 标注显示（纯函数）：复合 id 取型号段（SVG .gmodel 行不显示 provider） */
export function modelDisplayId(composite: string): string {
  const i = composite.indexOf('/');
  return i >= 0 ? composite.slice(i + 1) : composite;
}

/** 发起面板的图节点型号标注（纯函数）：每节点有效型号（覆盖生效后的），graphSVG .gmodel 行数据源。
 *  契约清单或模型环境任一不可得 = 全图无标注（与 run 读面同口径：spec.model 缺席时无法区分
 *  节点默认型号，展示缺省型号会误标——诚实缺席不造假） */
export function launchModelTags(
  doc: GraphDoc,
  specs: PresetSpecView[] | null,
  models: ModelEnv | null | ReadonlyMap<RuntimeId, ModelEnv | null>,
  overrides: NodeOverrides,
  runtime: RuntimeId = 'dsh',
  showRuntime = false,
): NodeModelTags {
  const out: Record<string, string> = {};
  if ((specs === null || models === null) && !showRuntime) return out;
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const spec = specs === null ? null : specOf(decl, specs).spec;
    const m = effectiveModel(decl, spec, overrides[name]);
    const id = overrides[name]?.runtime ?? runtime;
    const env = models === null ? null : 'groups' in models ? models : models.get(id);
    const full = m ?? env?.default ?? '';
    const bits = [showRuntime ? runtimeLabel(id) : '', full ? modelDisplayId(full) : ''].filter(Boolean);
    if (bits.length > 0) out[name] = bits.join(' · ');
  }
  return out;
}

/** run 读面（run_started.node_models → fold → 详情 payload）的图节点型号标注（纯函数）：
 *  run 覆盖（复合 id）优先于节点默认/全局基线——与发起面板同一标注件，run 会话图示共用 */
export function runNodeModelTags(
  doc: GraphDoc,
  specs: PresetSpecView[] | null,
  models: ModelEnv | null | ReadonlyMap<RuntimeId, ModelEnv | null>,
  nodeModels?: Record<string, string>,
  runtime?: RuntimeId,
  nodeRuntimes?: Record<string, RuntimeId>,
  showRuntime = false,
): NodeModelTags {
  const overrides: NodeOverrides = {};
  for (const [n, m] of Object.entries(nodeModels ?? {})) overrides[n] = { model: m };
  for (const [n, id] of Object.entries(nodeRuntimes ?? {})) (overrides[n] ??= {}).runtime = id;
  return launchModelTags(doc, specs, models, overrides, runtime, showRuntime);
}

/** run 读面节点卡的参数覆盖标注（ADR-038）：只有非默认的深度/预算/时限覆盖的节点才有行
 *  （`深度 x · ≤N · ⏱T`，与发起面板覆盖 chips 同一写法，在图里单独占 .gparam 行）——点节点前就看得出哪些节点调过；
 *  型号覆盖不在此重复，走 runNodeModelTags 的 .gmodel 行 */
export function runNodeParamTags(doc: GraphDoc, params: NodeParamSet | undefined): NodeModelTags {
  const out: Record<string, string> = {};
  for (const name of Object.keys(doc.nodes)) {
    const bits: string[] = [];
    const e = params?.nodeEfforts?.[name];
    if (e !== undefined) bits.push(`深度 ${e}`);
    const b = params?.nodeBudgets?.[name];
    if (b !== undefined) bits.push(`≤${fmtTokenCap(b)}`);
    const t = params?.nodeTimes?.[name];
    if (t !== undefined) bits.push(`⏱${fmtDuration(t)}`);
    if (bits.length > 0) out[name] = bits.join(' · ');
  }
  return out;
}

/** needs-vision 节点的覆盖警示（纯函数，ADR-016 修订四）：节点声明 vision 需求且已选覆盖型号——
 *  所选在目录内但无 image 声明 → 拦截预警（发起将被 CLI 拒绝）；目录外 → 无能力事实提示（放行）。
 *  null = 无警示（节点无 vision 需求 / 未选覆盖 / 型号有 image 声明 / 目录数据缺席） */
export function visionOverrideWarning(
  spec: PresetSpecView | null,
  ov: NodeOverride | undefined,
  models: ModelEnv | null,
): string | null {
  if (!spec?.modelRequires?.includes('vision') || ov?.model === undefined || models === null) return null;
  const i = ov.model.indexOf('/');
  if (i <= 0) return null;
  const entry = models.groups
    .find((g) => g.provider === ov.model!.slice(0, i))
    ?.models.find((m) => m.id === ov.model!.slice(i + 1));
  if (entry === undefined) {
    return `所选覆盖型号不在目录内。请选择该运行时目录中的型号，或恢复默认。`;
  }
  if (!entry.inputModalities?.includes('image')) {
    return `该节点需要 vision（model_requires），所选型号无 image 输入声明——发起将被拒绝（CLI 硬拦截）`;
  }
  return null;
}

/** 覆盖状态 → PostRunBody 增量（纯函数）：只带显式项；全跟随 = 字段都不带 */
export function overrideBodyFields(
  overrides: NodeOverrides,
): Pick<PostRunBody, 'nodeRuntimes' | 'nodeModels' | 'nodeEfforts' | 'nodeBudgets' | 'nodeTimes'> {
  const nodeRuntimes: Record<string, RuntimeId> = {};
  const nodeModels: Record<string, string> = {};
  const nodeEfforts: Record<string, string> = {};
  const nodeBudgets: Record<string, number> = {};
  const nodeTimes: Record<string, number> = {};
  for (const [node, ov] of Object.entries(overrides)) {
    if (ov.runtime !== undefined) nodeRuntimes[node] = ov.runtime;
    if (ov.model !== undefined) nodeModels[node] = ov.model;
    if (ov.effort !== undefined) nodeEfforts[node] = ov.effort;
    if (ov.budget !== undefined) nodeBudgets[node] = ov.budget;
    if (ov.time !== undefined) nodeTimes[node] = ov.time;
  }
  return {
    ...(Object.keys(nodeRuntimes).length > 0 ? { nodeRuntimes } : {}),
    ...(Object.keys(nodeModels).length > 0 ? { nodeModels } : {}),
    ...(Object.keys(nodeEfforts).length > 0 ? { nodeEfforts } : {}),
    ...(Object.keys(nodeBudgets).length > 0 ? { nodeBudgets } : {}),
    ...(Object.keys(nodeTimes).length > 0 ? { nodeTimes } : {}),
  };
}

export interface GraphConfigHandle {
  node: HTMLElement;
  /** 图选择变化：null/'' = 现场构图（面板隐藏、覆盖清空）；换图 = 覆盖清空重选 */
  setGraph(graphId: string | null): void;
  /** 切换默认运行时只重校验跟随默认的节点。 */
  setRuntime(runtime: RuntimeId): void;
  refreshAssets(): void;
  pending(): boolean;
  /** 提交时读取覆盖快照 */
  overrides(): NodeOverrides;
  dispose(): void;
}

export function buildGraphConfig(initialRuntime: RuntimeId = 'dsh', changed: () => void = () => {}): GraphConfigHandle {
  const root = el('div', { class: 'launchGraphPanel', 'aria-label': '图与节点配置' });
  const svgHolder = el('div', { class: 'gsvg-wrap launchGraphSvg' });
  const cfgBox = el('div', { class: 'launchNodeCfg' });
  const chipsBox = el('div', { class: 'launchOvChips' });
  const title = el('div', { class: 'launchGraphTitle muted' }, [
    '点击节点配置运行时、模型、思考深度、token 上限与时限（不改动 = 跟随节点默认 / 全局基线）',
  ]);
  const retryCatalog = el('button', { type: 'button', hidden: true }, ['重试读取模型目录']);
  root.append(title, svgHolder, cfgBox, chipsBox, retryCatalog);
  root.style.display = 'none';

  let graphId: string | null = null;
  let resp: GraphResp | null = null;
  let specs: PresetSpecView[] | null = null;
  const environments = new Map<RuntimeId, ModelEnv | null>();
  const loading = new Set<RuntimeId>();
  const reconcileNodes = new Set<string>();
  let selected: string | null = null;
  let overrides: NodeOverrides = {};
  let runtime: RuntimeId = initialRuntime;

  let assetsRequest = 0;
  let graphRequest = 0;
  const nodeRuntime = (name: string): RuntimeId => overrides[name]?.runtime ?? runtime;

  function failedCatalogs(): RuntimeId[] {
    const nodes = selected === null ? reconcileNodes : new Set([...reconcileNodes, selected]);
    return [...new Set([...nodes].map(nodeRuntime))].filter(id => environments.get(id) === null);
  }

  retryCatalog.addEventListener('click', () => {
    for (const id of failedCatalogs()) {
      environments.delete(id);
      loadEnvironment(id);
    }
    renderCfg();
  });

  function reconcileChoices(name: string, env: ModelEnv): void {
    const override = overrides[name];
    if (override?.model && !compatibleModel(env, override.model)) delete override.model;
    if (override?.effort && !runtimeEfforts(nodeRuntime(name), env).includes(override.effort)) delete override.effort;
    if (override && Object.keys(override).length === 0) delete overrides[name];
    reconcileNodes.delete(name);
  }

  function loadEnvironment(id: RuntimeId): void {
    if (environments.has(id) || loading.has(id)) return;
    loading.add(id);
    const generation = assetsRequest;
    void loadModels(id).then(env => {
      if (generation !== assetsRequest) return;
      loading.delete(id);
      environments.set(id, env);
      let updated = false;
      if (env !== null) {
        for (const name of reconcileNodes) {
          if (nodeRuntime(name) !== id) continue;
          reconcileChoices(name, env);
          updated = true;
        }
      }
      renderGraph();
      if (selected !== null && nodeRuntime(selected) === id) renderCfg();
      else retryCatalog.hidden = failedCatalogs().length === 0;
      if (updated) changed();
    });
  }

  function loadAssets(): void {
    const generation = assetsRequest;
    void loadSpecs().then(value => {
      if (generation !== assetsRequest) return;
      specs = value;
      renderGraph();
      renderCfg();
    });
    loadEnvironment(runtime);
    for (const name of Object.keys(overrides)) loadEnvironment(nodeRuntime(name));
    if (selected !== null) loadEnvironment(nodeRuntime(selected));
  }

  function switched(name: string): void {
    const id = nodeRuntime(name);
    const ov = overrides[name];
    if (ov?.model || ov?.effort) {
      reconcileNodes.add(name);
      const env = environments.get(id);
      if (env) reconcileChoices(name, env);
    } else {
      reconcileNodes.delete(name);
    }
    loadEnvironment(id);
  }
  loadAssets();

  // SVG 点击（事件委托，与 run 视图同一 data-node 锚点）：选中节点 → 配置卡
  svgHolder.addEventListener('click', (ev) => {
    const hit = (ev.target as Element).closest('g.gnode');
    const name = hit?.getAttribute('data-node') ?? null;
    if (name !== null && name !== selected) {
      selected = name;
      loadEnvironment(nodeRuntime(name));
      renderGraph();
      renderCfg();
    }
  });

  const doc = (): GraphDoc | null => (resp?.available === true && resp.graph !== undefined ? resp.graph : null);

  function renderGraph(): void {
    const d = doc();
    if (d === null) {
      svgHolder.replaceChildren(el('div', { class: 'muted launchGraphFallback' }, ['图内容不可读（', resp?.reason ?? '未知原因', '）']));
      return;
    }
    // token/时限覆盖进 overlay 行（`≤N` / `⏱N`）；型号标注走 .gmodel 行（有效型号 = 覆盖/节点默认/全局缺省）。
    // graphSVG 产出 SVG 字符串，与 run 视图同路 innerHTML 注入（字符串进 el() 会沦为转义文本——浏览器验收实锤）
    const overlay = new Map<string, { tracks: number; attempt: number; token?: string }>();
    for (const [name, ov] of Object.entries(overrides)) {
      const bits: string[] = [];
      if (ov.budget !== undefined) bits.push(`≤${fmtTokenCap(ov.budget)}`);
      if (ov.time !== undefined) bits.push(`⏱${fmtDuration(ov.time)}`);
      if (bits.length > 0) overlay.set(name, { tracks: 0, attempt: 0, token: bits.join(' · ') });
    }
    svgHolder.innerHTML = graphSVG(
      d,
      overlay,
      { gates: [], routes: [] },
      selected,
      launchModelTags(d, specs, environments, overrides, runtime, new Set(Object.keys(d.nodes).map(nodeRuntime)).size > 1),
    );
    renderChips();
  }

  function renderChips(): void {
    const entries = Object.entries(overrides);
    if (entries.length === 0) {
      chipsBox.replaceChildren();
      chipsBox.style.display = 'none';
      return;
    }
    chipsBox.style.display = '';
    const chip = (name: string): HTMLElement => {
      const ov = overrides[name]!;
      const bits: string[] = [];
      if (ov.runtime !== undefined) bits.push(runtimeLabel(ov.runtime));
      if (ov.model !== undefined) bits.push(shortModel(ov.model));
      if (ov.effort !== undefined) bits.push(`深度 ${ov.effort}`);
      if (ov.budget !== undefined) bits.push(`≤${fmtTokenCap(ov.budget)}`);
      if (ov.time !== undefined) bits.push(`⏱${fmtDuration(ov.time)}`);
      const x = el('button', { class: 'launchOvX', title: '清除该节点覆盖' }, ['×']);
      x.addEventListener('click', () => {
        delete overrides[name];
        reconcileNodes.delete(name);
        renderGraph();
        renderCfg();
        changed();
      });
      return el('span', { class: 'launchOvChip' }, [el('span', { class: 'mono' }, [name]), ` ${bits.join(' · ')}`, x]);
    };
    chipsBox.replaceChildren(el('span', { class: 'muted launchOvChipsLabel' }, ['已覆盖：']), ...entries.map(([n]) => chip(n)));
  }

  function renderCfg(): void {
    retryCatalog.hidden = failedCatalogs().length === 0;
    const d = doc();
    if (d === null || selected === null || d.nodes[selected] === undefined) {
      cfgBox.replaceChildren();
      cfgBox.style.display = 'none';
      return;
    }
    cfgBox.style.display = '';
    const name = selected;
    const decl = d.nodes[name]!;
    const spec = specs !== null ? specOf(decl, specs).spec : null;
    const ov = overrides[name];

    const id = nodeRuntime(name);
    const models = environments.get(id) ?? null;
    const runtimeSel = runtimeSelect(name, runtime, ov?.runtime);
    runtimeSel.addEventListener('change', () => {
      const previous = nodeRuntime(name);
      const cur = overrides[name] ?? {};
      if (runtimeSel.value === '') delete cur.runtime;
      else cur.runtime = runtimeSel.value as RuntimeId;
      if (Object.keys(cur).length === 0) delete overrides[name];
      else overrides[name] = cur;
      if (nodeRuntime(name) !== previous) switched(name);
      renderGraph();
      renderCfg();
      changed();
    });

    const modelSel = el('select', { 'aria-label': `${name} 模型` });
    const effortSel = el('select', { 'aria-label': `${name} 思考深度` });
    fillRuntimeChoices({ model: modelSel, effort: effortSel }, id, models, spec?.model, ov ?? {}, true);
    modelSel.disabled = models === null;
    effortSel.disabled = models === null;
    const visionWarn = el('div', { class: 'muted launchVisionWarn' });
    const updateVisionWarn = (): void => {
      const warning = visionOverrideWarning(spec, overrides[name], models);
      const unavailable = reconcileNodes.has(name) || (models === null && (loading.has(id) || environments.has(id)));
      visionWarn.textContent = warning ?? (unavailable
        ? loading.has(id) ? '正在读取模型与深度…' : '无法读取模型目录。'
        : '');
      visionWarn.hidden = visionWarn.textContent === '';
    };
    for (const [control, key] of [[modelSel, 'model'], [effortSel, 'effort']] as const) {
      control.addEventListener('change', () => {
        const cur = overrides[name] ?? {};
        if (control.value === '') delete cur[key];
        else cur[key] = control.value;
        if (Object.keys(cur).length === 0) delete overrides[name];
        else overrides[name] = cur;
        updateVisionWarn();
        renderGraph();
        if (key === 'model') changed();
      });
    }
    updateVisionWarn();

    // token 上限：档位 + 自定义（paramControls，与 run 页参数卡同一控件）；空 = 默认策略（增强模式仅异常兜底，ADR-035），
    // preset 的 max_tokens 已退役，不作契约呈现。非法输入（自定义空 / 非正数）按「未设」处理，不写覆盖
    const budget = tokenBudgetField(`${name} token 上限`, ov?.budget);
    // 时限：数字 + 单位（ADR-016 修订三）；空 = 默认策略（仅异常兜底，不定时收尾）
    const time = timeLimitField(`${name} 时限`, ov?.time);
    for (const [field, key] of [
      [budget, 'budget'],
      [time, 'time'],
    ] as const) {
      const apply = (): void => {
        const cur = overrides[name] ?? {};
        const v = field.value();
        if (v !== undefined && field.error() === null) cur[key] = v;
        else delete cur[key];
        if (Object.keys(cur).length === 0) delete overrides[name];
        else overrides[name] = cur;
        renderGraph();
      };
      field.root.addEventListener('input', apply);
      field.root.addEventListener('change', apply); // 单位切换 / 档位进自定义在 change 里换算
    }

    cfgBox.replaceChildren(
      el('div', { class: 'launchNodeCfgHead' }, [
        el('span', { class: 'mono' }, [name]),
        el('span', { class: 'muted mono' }, [decl.preset.raw]),
      ]),
      el('div', { class: 'launchNodeCfgRow' }, [
        el('div', { class: 'cell' }, [el('label', {}, ['运行时']), runtimeSel]),
        el('div', { class: 'cell' }, [el('label', {}, ['模型']), modelSel]),
        el('div', { class: 'cell' }, [el('label', {}, ['思考深度']), effortSel]),
        el('div', { class: 'cell' }, [el('label', { title: '本次尝试的累计 token 用量上限：到 80% 提醒收尾，到上限取消该实例' }, ['token 上限']), budget.root]),
        el('div', { class: 'cell' }, [el('label', { title: '本次尝试的墙钟时限：到点先注入收尾指令，宽限后终止' }, ['时限']), time.root]),
      ]),
      visionWarn,
    );
  }

  return {
    node: root,
    refreshAssets() {
      resetModelAndPresetCache();
      ++assetsRequest;
      environments.clear();
      loading.clear();
      loadAssets();
    },
    setGraph(id: string | null): void {
      const next = id !== null && id.length > 0 ? id : null;
      if (next === graphId) return;
      graphId = next;
      const generation = ++graphRequest;
      resp = null;
      selected = null;
      overrides = {};
      reconcileNodes.clear();
      renderCfg();
      renderChips();
      if (next === null) {
        root.style.display = 'none';
        renderGraph();
        renderCfg();
        return;
      }
      root.style.display = '';
      svgHolder.replaceChildren(el('div', { class: 'muted' }, ['图读取中…']));
      void api
        .graphById(next)
        .then((r) => {
          if (generation !== graphRequest) return; // 过期响应（用户已换图）丢弃
          resp = r;
          renderGraph();
          renderCfg();
        })
        .catch((e: Error) => {
          if (generation !== graphRequest) return;
          resp = { available: false, graphId: next, reason: e.message };
          renderGraph();
        });
    },
    setRuntime(next: RuntimeId): void {
      if (next === runtime) return;
      runtime = next;
      for (const [name, override] of Object.entries(overrides)) {
        if (override.runtime === undefined) switched(name);
      }
      loadEnvironment(next);
      renderGraph();
      renderCfg();
    },
    pending: () => reconcileNodes.size > 0,
    overrides: (): NodeOverrides => overrides,
    dispose(): void {
      ++assetsRequest;
      ++graphRequest;
    },
  };
}
