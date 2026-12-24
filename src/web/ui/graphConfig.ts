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
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { SAFETY_MAX_TOKENS, SAFETY_WALL_CLOCK_S } from '../../budget-policy.ts';
import type { NodeParamSet } from '../../events/fold.ts';
import type { ModelEnv, PostRunBody, PresetSpecView } from './api.ts';
import { api, type GraphResp } from './api.ts';
import { graphSVG, type NodeModelTags } from './graph.ts';
import { el, fmtDuration } from './util.ts';
import { fmtTokenCap, loadModels, loadSpecs, resetModelAndPresetCache, specOf } from './nodeinfo.ts';

/** 节点覆盖状态：只存显式设置项（model/effort/budget/time 缺席 = 跟随节点默认或全局基线） */
export interface NodeOverride {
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
  models: ModelEnv | null,
  overrides: NodeOverrides,
): NodeModelTags {
  const out: Record<string, string> = {};
  if (specs === null || models === null) return out;
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const spec = specOf(decl, specs).spec;
    const m = effectiveModel(decl, spec, overrides[name]);
    const full = m ?? models.default ?? '';
    if (full.length > 0) out[name] = modelDisplayId(full);
  }
  return out;
}

/** run 读面（run_started.node_models → fold → 详情 payload）的图节点型号标注（纯函数）：
 *  run 覆盖（复合 id）优先于节点默认/全局基线——与发起面板同一标注件，run 会话图示共用 */
export function runNodeModelTags(
  doc: GraphDoc,
  specs: PresetSpecView[] | null,
  models: ModelEnv | null,
  nodeModels?: Record<string, string>,
): NodeModelTags {
  const overrides: NodeOverrides = {};
  for (const [n, m] of Object.entries(nodeModels ?? {})) overrides[n] = { model: m };
  return launchModelTags(doc, specs, models, overrides);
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
    return `所选型号不在目录内——发起时无能力声明事实，将放行并由 dsh 请求期兜底`;
  }
  if (!entry.inputModalities?.includes('image')) {
    return `该节点需要 vision（model_requires），所选型号无 image 输入声明——发起将被拒绝（CLI 硬拦截）`;
  }
  return null;
}

/** 覆盖状态 → PostRunBody 增量（纯函数）：只带显式项；全跟随 = 字段都不带 */
export function overrideBodyFields(
  overrides: NodeOverrides,
): Pick<PostRunBody, 'nodeModels' | 'nodeEfforts' | 'nodeBudgets' | 'nodeTimes'> {
  const nodeModels: Record<string, string> = {};
  const nodeEfforts: Record<string, string> = {};
  const nodeBudgets: Record<string, number> = {};
  const nodeTimes: Record<string, number> = {};
  for (const [node, ov] of Object.entries(overrides)) {
    if (ov.model !== undefined) nodeModels[node] = ov.model;
    if (ov.effort !== undefined) nodeEfforts[node] = ov.effort;
    if (ov.budget !== undefined) nodeBudgets[node] = ov.budget;
    if (ov.time !== undefined) nodeTimes[node] = ov.time;
  }
  return {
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
  /** 运行时切换（ADR-032）：型号目录与深度词表随运行时重载；型号覆盖绑定目录，换运行时即清空 */
  setRuntime(runtime: RuntimeId): void;
  refreshAssets(): void;
  /** 提交时读取覆盖快照 */
  overrides(): NodeOverrides;
  dispose(): void;
}

export function buildGraphConfig(initialRuntime: RuntimeId = 'dsh'): GraphConfigHandle {
  const root = el('div', { class: 'launchGraphPanel', 'aria-label': '图与节点配置' });
  const svgHolder = el('div', { class: 'gsvg-wrap launchGraphSvg' });
  const cfgBox = el('div', { class: 'launchNodeCfg' });
  const chipsBox = el('div', { class: 'launchOvChips' });
  const title = el('div', { class: 'launchGraphTitle muted' }, [
    '点击节点配置模型、思考深度、token 上限与时限（不改动 = 跟随节点默认 / 全局基线）',
  ]);
  root.append(title, svgHolder, cfgBox, chipsBox);
  root.style.display = 'none';

  let graphId: string | null = null;
  let resp: GraphResp | null = null;
  let specs: PresetSpecView[] | null = null;
  let models: ModelEnv | null = null;
  let selected: string | null = null;
  let overrides: NodeOverrides = {};
  let runtime: RuntimeId = initialRuntime;

  let assetsRequest = 0;
  async function loadAssets(): Promise<void> {
    const request = ++assetsRequest;
    const values = await Promise.all([loadSpecs(), loadModels(runtime)]);
    if (request !== assetsRequest) return;
    [specs, models] = values;
    renderGraph();
    renderCfg();
  }
  void loadAssets();

  // SVG 点击（事件委托，与 run 视图同一 data-node 锚点）：选中节点 → 配置卡
  svgHolder.addEventListener('click', (ev) => {
    const hit = (ev.target as Element).closest('g.gnode');
    const name = hit?.getAttribute('data-node') ?? null;
    if (name !== null && name !== selected) {
      selected = name;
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
      launchModelTags(d, specs, models, overrides),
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
      if (ov.model !== undefined) bits.push(shortModel(ov.model));
      if (ov.effort !== undefined) bits.push(`深度 ${ov.effort}`);
      if (ov.budget !== undefined) bits.push(`≤${fmtTokenCap(ov.budget)}`);
      if (ov.time !== undefined) bits.push(`⏱${fmtDuration(ov.time)}`);
      const x = el('button', { class: 'launchOvX', title: '清除该节点覆盖' }, ['×']);
      x.addEventListener('click', () => {
        delete overrides[name];
        renderGraph();
        renderCfg();
      });
      return el('span', { class: 'launchOvChip' }, [el('span', { class: 'mono' }, [name]), ` ${bits.join(' · ')}`, x]);
    };
    chipsBox.replaceChildren(el('span', { class: 'muted launchOvChipsLabel' }, ['已覆盖：']), ...entries.map(([n]) => chip(n)));
  }

  function renderCfg(): void {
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

    // 模型下拉：default（有效缺省）/ dsh 环境聚合目录按 provider 分组（值 = <provider>/<型号> 复合）；
    // image 声明型号带 · vision 后缀（ADR-016 修订四：能力 = 声明）
    const modelSel = el('select') as HTMLSelectElement;
    const followModel = spec?.model ?? models?.default;
    const modelFollow = el('option', {}, [followModel !== undefined ? `default (${followModel})` : 'default']);
    modelFollow.value = '';
    modelSel.append(modelFollow);
    for (const g of models?.groups ?? []) {
      const og = el('optgroup', { label: g.provider });
      for (const m of g.models) {
        const label = m.inputModalities?.includes('image') ? `${m.id} · vision` : m.id;
        const o = el('option', {}, [label]);
        o.value = `${g.provider}/${m.id}`;
        og.append(o);
      }
      modelSel.append(og);
    }
    modelSel.value = ov?.model ?? '';
    // needs-vision 节点的即时警示（CLI 为权威拦截，此处只提示）
    const visionWarn = el('div', { class: 'muted launchVisionWarn' });
    const updateVisionWarn = (): void => {
      const w = visionOverrideWarning(spec, overrides[name], models);
      visionWarn.textContent = w ?? '';
      visionWarn.style.display = w !== null ? '' : 'none';
    };
    modelSel.addEventListener('change', () => {
      const cur = overrides[name] ?? {};
      if (modelSel.value === '') delete cur.model;
      else cur.model = modelSel.value;
      if (Object.keys(cur).length === 0) delete overrides[name];
      else overrides[name] = cur;
      updateVisionWarn();
      renderGraph();
      renderChips();
    });
    updateVisionWarn();

    // 思考深度下拉：default（全局基线；codex 无全局基线 = 运行时缺省）/ 运行时词表（服务端给出；旧服务端缺席 = dsh 基线）
    const effortSel = el('select') as HTMLSelectElement;
    const followEffort = models?.reasoningEffort ?? (runtime === 'codex' ? '运行时缺省' : 'high');
    const effortFollow = el('option', {}, [`default (${followEffort})`]);
    effortFollow.value = '';
    effortSel.append(effortFollow);
    for (const e of models?.efforts ?? ['off', 'high', 'max']) {
      const o = el('option', {}, [e]);
      o.value = e;
      effortSel.append(o);
    }
    effortSel.value = ov?.effort ?? '';
    effortSel.addEventListener('change', () => {
      const cur = overrides[name] ?? {};
      if (effortSel.value === '') delete cur.effort;
      else cur.effort = effortSel.value;
      if (Object.keys(cur).length === 0) delete overrides[name];
      else overrides[name] = cur;
      renderChips();
    });

    // token 上限输入：空 = 默认策略（增强模式仅异常兜底，ADR-035）；preset 的 max_tokens 已退役，不作契约呈现
    const budget = el('input', { type: 'number', min: '1' }) as HTMLInputElement;
    budget.placeholder = `不设 = 默认（增强模式兜底 ${fmtTokenCap(SAFETY_MAX_TOKENS)}）`;
    budget.value = ov?.budget !== undefined ? String(ov.budget) : '';
    budget.addEventListener('input', () => {
      const cur = overrides[name] ?? {};
      const v = budget.value.trim();
      const n = v.length > 0 ? Number(v) : NaN;
      if (Number.isInteger(n) && n > 0) cur.budget = n;
      else delete cur.budget;
      if (Object.keys(cur).length === 0) delete overrides[name];
      else overrides[name] = cur;
      budget.setCustomValidity(Number.isInteger(n) || v.length === 0 ? '' : '须为正整数');
      renderGraph();
    });

    // 时限输入（秒，ADR-016 修订三）：空 = 默认策略（仅异常兜底，不定时收尾）
    const time = el('input', { type: 'number', min: '1', title: '墙钟时限（秒）' }) as HTMLInputElement;
    time.placeholder = `不设 = 默认（兜底 ${fmtDuration(SAFETY_WALL_CLOCK_S)}）`;
    time.value = ov?.time !== undefined ? String(ov.time) : '';
    time.addEventListener('input', () => {
      const cur = overrides[name] ?? {};
      const v = time.value.trim();
      const n = v.length > 0 ? Number(v) : NaN;
      if (Number.isInteger(n) && n > 0) cur.time = n;
      else delete cur.time;
      if (Object.keys(cur).length === 0) delete overrides[name];
      else overrides[name] = cur;
      time.setCustomValidity(Number.isInteger(n) || v.length === 0 ? '' : '须为正整数（秒）');
      renderGraph();
    });

    cfgBox.replaceChildren(
      el('div', { class: 'launchNodeCfgHead' }, [
        el('span', { class: 'mono' }, [name]),
        el('span', { class: 'muted mono' }, [decl.preset.raw]),
      ]),
      el('div', { class: 'launchNodeCfgRow' }, [
        el('div', { class: 'cell' }, [el('label', {}, ['模型']), modelSel]),
        el('div', { class: 'cell' }, [el('label', {}, ['思考深度']), effortSel]),
        el('div', { class: 'cell' }, [el('label', {}, ['token 上限']), budget]),
        el('div', { class: 'cell' }, [el('label', {}, ['时限（秒）']), time]),
      ]),
      visionWarn,
    );
  }

  return {
    node: root,
    refreshAssets() {
      resetModelAndPresetCache();
      void loadAssets();
    },
    setGraph(id: string | null): void {
      const next = id !== null && id.length > 0 ? id : null;
      if (next === graphId) return;
      graphId = next;
      resp = null;
      selected = null;
      overrides = {};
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
          if (graphId !== next) return; // 过期响应（用户已换图）丢弃
          resp = r;
          renderGraph();
          renderCfg();
        })
        .catch((e: Error) => {
          if (graphId !== next) return;
          resp = { available: false, graphId: next, reason: e.message };
          renderGraph();
        });
    },
    setRuntime(next: RuntimeId): void {
      if (next === runtime) return;
      runtime = next;
      overrides = {}; // 型号覆盖绑定运行时目录（dsh 的 <provider>/<型号> 在 codex 目录下不存在）
      resetModelAndPresetCache();
      void loadAssets();
    },
    overrides: (): NodeOverrides => overrides,
    dispose(): void {
      ++assetsRequest;
    },
  };
}
