/**
 * 图节点契约读面（design §18）：图节点声明 × preset 注册表 join 的呈现件——
 * 回答用户问题「这节点能做什么？产出什么？」。边/路由/门禁等关系事实不进卡
 * （图示本身已表达，不重复呈现）；preset 未命中/版本不符/清单不可得一律诚实标注，
 * 降级为图内声明展示，不猜。图库预览、图工坊画布与 run 节点注意力卡（契约区）共用。
 */
import type { GraphDoc, GraphNodeDecl } from '../../graph/schema.ts';
import type { RuntimeId } from '../../nodespec/runtime.ts';
import { SAFETY_MAX_TOKENS, SAFETY_WALL_CLOCK_S } from '../../budget-policy.ts';
import { api, type PresetSpecView, type ModelEnv } from './api.ts';
import { el, fmtDuration } from './util.ts';

/** preset 引用范围命中（镜像 graph/schema rangeMatches 语义：UI 层对 server 模块只做
 *  type-only import——值引用会拖入 node: 内置链，浏览器 bundle 不可打包，同 splitUsage 反解先例） */
function rangeHit(range: string | null, version: string): boolean {
  if (range === null) return true;
  if (/^\d+\.\d+\.\d+$/.test(range)) return range === version;
  const m = /^(\d+)(?:\.(\d+))?\.x$/.exec(range);
  if (m === null) return false;
  const [vmaj, vmin] = version.split('.').map(Number);
  if (Number(m[1]) !== vmaj) return false;
  return m[2] === undefined || Number(m[2]) === vmin;
}

/** 图节点 preset 引用 → 注册表命中；rangeMiss = 有该 id 但版本不在引用范围（一 id 一版本注册表） */
export function specOf(
  decl: GraphNodeDecl,
  presets: PresetSpecView[],
): { spec: PresetSpecView | null; rangeMiss: boolean } {
  const spec = presets.find((p) => p.id === decl.preset.id) ?? null;
  return {
    spec,
    rangeMiss: spec !== null && !rangeHit(decl.preset.range, spec.version),
  };
}

/** 产出信道 → 人话：git = 代码改动落在实例分支（收集时由运行时登记）；file = 工作区相对路径的输出文件 */
export function outputLine(name: string, conv: { channel: 'git' | 'file'; path?: string }): string {
  return conv.channel === 'git'
    ? `${name} = 实例分支上的提交（git 信道，代码改动即制品）`
    : `${name} = 文件 ${conv.path ?? '?'}（file 信道）`;
}

/** preset 人话行（preset.yml name/description join）：「架构师：读规格产出冻结接口与工作包分解 arch.yml…」。
 * 这是给用户的任务描述——completion 指令原文是写给节点内模型的（格式规约/纪律清单），不冒充人话摘要。
 * 元数据缺席（sidecar 缺/不可解析/字段空）= null，卡上诚实缺席。 */
export function presetDescLine(
  spec: Pick<PresetSpecView, 'name' | 'description'> | null,
): string | null {
  if (spec === null) return null;
  const parts = [spec.name, spec.description].filter((v): v is string => typeof v === 'string' && v.length > 0);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `${parts[0]}：${parts[1]}`;
}

/** token 上限 → 人读（1.2M / 600k / 800）；预算行呈现用 */
export function fmtTokenCap(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

let specsPromise: Promise<PresetSpecView[] | null> | null = null;

/** preset 契约清单（模块级缓存：一次会话一份；失败 = null 诚实降级，不在视图层重试风暴） */
export function loadSpecs(): Promise<PresetSpecView[] | null> {
  if (specsPromise === null) {
    specsPromise = api
      .presets()
      .then((r) => r.presets)
      .catch(() => null);
  }
  return specsPromise;
}

const modelsPromises = new Map<RuntimeId, Promise<ModelEnv | null>>();

export function resetModelAndPresetCache(): void {
  specsPromise = null;
  modelsPromises.clear();
}

/** 本 home 实际工作模型档（按运行时分桶缓存，ADR-032；失败 = null 诚实降级）——run 图节点标注型号用 */
export function loadModels(runtime: RuntimeId = 'dsh'): Promise<ModelEnv | null> {
  let p = modelsPromises.get(runtime);
  if (p === undefined) {
    p = api.models(runtime).catch(() => {
      if (modelsPromises.get(runtime) === p) modelsPromises.delete(runtime);
      return null;
    });
    modelsPromises.set(runtime, p);
  }
  return p;
}

/** 契约卡本体。presets === null = 清单读取中或不可读（诚实标注后降级为图内声明）。 */
export function renderNodeInfo(doc: GraphDoc, nodeName: string, presets: PresetSpecView[] | null): HTMLElement {
  const card = el('div', { class: 'nodeInfoCard' });
  const decl = doc.nodes[nodeName];
  if (decl === undefined) {
    card.append(el('div', { class: 'muted' }, ['图数据中无此节点声明']));
    return card;
  }
  const hit = presets === null ? null : specOf(decl, presets);
  const spec = hit?.spec ?? null;

  // 头行：preset 引用与命中版本（未命中/版本不符/清单不可得各自诚实标注）
  const head = el('div', { class: 'kv nodeInfoHead' }, [
    el('span', { class: 'mono' }, [decl.preset.raw]),
    spec !== null
      ? el('span', { class: 'muted mono' }, [`注册表 ${spec.id}@${spec.version}`])
      : presets === null
        ? el('span', { class: 'muted' }, ['契约清单读取中/不可得——以下按图内声明展示'])
        : el('span', { class: 'muted' }, ['注册表无此 preset——以下按图内声明展示']),
    ...(hit?.rangeMiss === true ? [el('span', { class: 'badge b-amber' }, ['版本不在引用范围'])] : []),
  ]);

  // 产出：spec.outputs 逐条（file/git 信道与路径）；无 spec 退图内声明类型名
  const outputs = spec !== null ? Object.entries(spec.outputs) : [];
  const produceRow =
    outputs.length > 0
      ? el('div', { class: 'kv' }, [
          el('span', { class: 'muted' }, ['输出']),
          el('div', { class: 'nodeInfoLines' }, outputs.map(([name, conv]) => el('div', {}, [outputLine(name, conv)]))),
        ])
      : el('div', { class: 'kv' }, [el('span', { class: 'muted' }, ['输出']), el('span', {}, [decl.produces.join('、') || '（图声明为空）'])]);

  // 吃进：类型名（谁供给是边的事实，图上可见，不进卡）
  const consumes = spec?.consumes ?? decl.consumes;
  const consumeRow = el('div', { class: 'kv' }, [
    el('span', { class: 'muted' }, ['输入']),
    el('span', {}, [consumes.length > 0 ? consumes.join('、') : '无（源头节点）']),
  ]);

  // 证据伴随：produced type → 须在场的 outputs 键
  const evidence = spec !== null ? Object.entries(spec.evidence) : [];
  const evidenceRow =
    evidence.length > 0
      ? [
          el('div', { class: 'kv' }, [
            el('span', { class: 'muted' }, ['证据']),
            el('span', {}, [evidence.map(([k, v]) => `${k} ← ${v.requires}`).join('，')]),
          ]),
        ]
      : [];

  // 预算 + 图声明（fanout/retry 是节点自身声明，不是关系）。ADR-035：preset 档位退役，
  // 未显式覆盖的节点只受异常兜底约束——默认值与执行侧同一事实源
  const b = spec?.budget;
  const budgetText = [
    `时限 默认（兜底 ${fmtDuration(SAFETY_WALL_CLOCK_S)}）`,
    ...(b?.max_attempts !== undefined ? [`尝试 ≤${b.max_attempts}`] : []),
    `token 默认（增强模式兜底 ${fmtTokenCap(SAFETY_MAX_TOKENS)}）`,
  ].join(' · ');
  const declNotes: string[] = [];
  if (decl.fanout !== undefined) declNotes.push(`fanout：实例数 N 取自 ${decl.fanout.source} 制品的 ${decl.fanout.count} 字段`);
  const retryDecl = doc.retry[nodeName];
  if (retryDecl !== undefined) declNotes.push(`图声明重试：最多 ${retryDecl.max} 次`);

  // 做什么（人话行，常显）：preset.yml 元数据 join；缺席不造假
  const desc = presetDescLine(spec);
  const descRow = desc !== null ? [el('div', { class: 'kv nodeInfoDesc' }, [desc])] : [];

  // 做什么（精确面）：完成标准指令原文深折叠——写给节点内模型的作业指令，中性标签不冒充人话摘要
  const completion = spec?.completion;
  const completionBlock =
    completion !== undefined
      ? [
          el('details', { class: 'nodeInfoCompletion' }, [
            el('summary', {}, ['完成标准 / 指令原文']),
            el('pre', {}, [completion]),
          ]),
        ]
      : [];

  card.append(
    head,
    ...descRow,
    consumeRow,
    produceRow,
    ...evidenceRow,
    el('div', { class: 'kv' }, [el('span', { class: 'muted' }, ['预算']), el('span', {}, [budgetText])]),
    ...(spec?.modelRequires?.includes('vision')
      ? [el('div', { class: 'kv' }, [el('span', { class: 'muted' }, ['模型']), el('span', {}, ['需要 vision（发起期对有效型号做 image 声明硬拦截）'])])]
      : []),
    ...(declNotes.length > 0 ? [el('div', { class: 'kv' }, [el('span', { class: 'muted' }, ['声明']), el('span', { class: 'muted' }, [declNotes.join(' · ')])])] : []),
    ...completionBlock,
  );
  return card;
}
