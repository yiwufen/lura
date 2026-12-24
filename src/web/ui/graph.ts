import type { GraphDoc } from '../../graph/schema.ts';
import type { RunDetail } from './api.ts';
import { aggregatePhase } from '../../report/vocabulary.ts';
import { escapeHtml, splitUsage } from './util.ts';

/**
 * 冻结图可视化（T19.4 刀 3）：最长路径分层布局 + 执行叠加，SVG 字符串机械生成。
 * 只读呈现非编辑器（design §18 / ADR-011 决策 1）；路由回边/门禁不参与分层，按其引用边挂靠端点绘制。
 * 零 DOM（view 层 innerHTML 注入），全部文本经 escapeHtml；纯模块可被 node:test 直测。
 */

const NODE_H = 76;
const ROW_GAP = 42;
const PAD = 8;

export interface NodePos {
  layer: number;
  row: number;
}

/**
 * Sugiyama 三步（吸收 d3-dag 算子，零依赖实现）：
 * ① 层深 = 到入口节点的最长数据边距离（fan-in 取成员最大层 +1）；数据环由 graph/validate 拒收，
 *    onStack 兜底防崩不防错；无数据入边者层 0——含仅被回边 goto 引用的节点（dev-flow 的 resolve）。
 * ② decross（decrossTwoLayer-barycenter 同款）：三遍扫荡（→ ← →）逐层按数据邻居行重心重排，
 *    最小化交叉；无邻居者重心 = 现行位（保序），并列稳序——确定性（同图同布局，refetch 不跳变）。
 * ③ align（coordCenter 贪心近似）：按（层, 层内序）落行，desired = round(邻居行重心)，
 *    最近空闲行占位（层内先到先得保持 decross 序）；无数据邻居 = 声明序位（resolve 落 row1）。
 * 跨层边的避让由 graphSVG 按节点实际尺寸计算，不改变分层或行序。
 */
export function layoutGraph(doc: GraphDoc): Record<string, NodePos> {
  const memo = new Map<string, number>();
  const onStack = new Set<string>();
  const depthOf = (n: string): number => {
    const hit = memo.get(n);
    if (hit !== undefined) return hit;
    if (onStack.has(n)) return 0; // 理论不可达（数据环 validate 拒收）；机械兜底防崩
    onStack.add(n);
    let d = 0;
    for (const e of doc.edges) {
      if (e.to !== n) continue;
      for (const f of e.from) d = Math.max(d, depthOf(f) + 1);
    }
    onStack.delete(n);
    memo.set(n, d);
    return d;
  };
  const byLayer = new Map<number, string[]>();
  for (const name of Object.keys(doc.nodes)) {
    const layer = depthOf(name);
    const arr = byLayer.get(layer) ?? [];
    arr.push(name);
    byLayer.set(layer, arr);
  }
  // 数据邻居表（无向，含跨层边——重心启发式用真邻居，无 dummy 简化）
  const nbrs = new Map<string, string[]>();
  for (const name of Object.keys(doc.nodes)) nbrs.set(name, []);
  for (const e of doc.edges) {
    for (const f of e.from) {
      nbrs.get(f)?.push(e.to);
      nbrs.get(e.to)?.push(f);
    }
  }
  const layers = [...byLayer.keys()].sort((a, b) => a - b);
  const rowOf = new Map<string, number>(); // 扫荡中的现行位
  for (const l of layers) byLayer.get(l)!.forEach((name, i) => rowOf.set(name, i));

  // ② decross：三遍扫荡，每遍逐层按（重心, 现行位）稳序重排
  const bary = (n: string): number => {
    const list = nbrs.get(n)!;
    if (list.length === 0) return rowOf.get(n)!;
    return list.reduce((s, m) => s + (rowOf.get(m) ?? 0), 0) / list.length;
  };
  const sweep = (order: number[]): void => {
    for (const l of order) {
      const names = byLayer.get(l)!;
      names.sort((a, b) => (bary(a) - bary(b)) || (rowOf.get(a)! - rowOf.get(b)!));
      names.forEach((name, i) => rowOf.set(name, i));
    }
  };
  sweep(layers);
  sweep([...layers].reverse());
  sweep(layers);

  // ③ align：按（层, 层内序）落行——desired = round(重心)，最近空闲行；无邻居 = 声明序位
  const taken = new Map<number, Set<number>>(); // 层 → 已占行
  const nearestFree = (l: number, want: number): number => {
    const used = taken.get(l)!;
    for (let off = 0; ; off++) {
      if (!used.has(want + off)) return want + off;
      if (want - off >= 0 && !used.has(want - off)) return want - off;
    }
  };
  const pos: Record<string, NodePos> = {};
  for (const l of layers) {
    taken.set(l, new Set());
    for (const name of byLayer.get(l)!) {
      const list = nbrs.get(name)!;
      const want = list.length > 0 ? Math.round(list.reduce((s, m) => s + (rowOf.get(m) ?? 0), 0) / list.length) : rowOf.get(name)!;
      const row = nearestFree(l, want);
      taken.get(l)!.add(row);
      pos[name] = { layer: l, row };
    }
  }
  return pos;
}

export interface NodeOverlay {
  /** 聚合相位（failed > running > ready > succeeded/delivered，任一失败即红）；无实例节点缺省 */
  phase?: string;
  /** 实例数 = fanout 轨数 */
  tracks: number;
  attempt: number;
  token?: string;
  /** token 行悬停全文：各轨 fmtTokens 原串（含四桶分项）join——框内只放总量，分项细节走 <title> */
  tokenDetail?: string;
  /** 验证结论聚合（D-14）：任一 red → red，否则有 green → green；非 verdict 载体节点缺省 */
  verdict?: 'green' | 'red';
}

/** 实例 → 节点级叠加聚合；usage 是 fmtTokens 字符串（非数值不可加总），多轨总量 join、全文进 tokenDetail */
export function aggregateInsts(
  insts: RunDetail['insts'],
  verdicts?: RunDetail['verdicts'],
): Map<string, NodeOverlay> {
  const acc = new Map<string, { phases: string[]; tracks: number; attempt: number; tokens: string[] }>();
  for (const i of insts) {
    let a = acc.get(i.node);
    if (a === undefined) {
      a = { phases: [], tracks: 0, attempt: 0, tokens: [] };
      acc.set(i.node, a);
    }
    a.tracks += 1;
    a.attempt = Math.max(a.attempt, i.attempt);
    a.phases.push(i.phase);
    if (i.usage !== undefined && i.usage.length > 0) a.tokens.push(i.usage);
  }
  const out = new Map<string, NodeOverlay>();
  for (const [node, a] of acc) {
    // 节点聚合相位从词表取序（ADR-019：failed > running > orphan > ready > succeeded，
    // orphan 排 running 后——有真在跑的优先显示在跑；词表外词不参与聚合）
    const phase = aggregatePhase(a.phases);
    // verdict 角标取节点最新 attempt（中间轮红已被路由消费，不冒充终态红——红灯语义 = 现在别合入）
    const attOf = new Map(insts.filter((i) => i.node === node).map((i) => [i.inst, i.attempt]));
    const maxAtt = attOf.size > 0 ? Math.max(...attOf.values()) : 0;
    const latest = (verdicts ?? []).filter((v) => attOf.get(v.inst) === maxAtt);
    const verdict =
      latest.some((v) => v.verdict === 'red') ? 'red' : latest.some((v) => v.verdict === 'green') ? 'green' : undefined;
    out.set(node, {
      tracks: a.tracks,
      attempt: a.attempt,
      ...(phase !== undefined ? { phase } : {}),
      ...(verdict !== undefined ? { verdict } : {}),
      ...(a.tokens.length > 0 ? { token: compactTokens(a.tokens), tokenDetail: a.tokens.join(' | ') } : {}),
    });
  }
  return out;
}

/** usage 串（fmtTokens 产物）→ 节点内紧凑总量：`9.1M tok（in …）` → `9.1M tok`。四桶分项全文远宽于
 *  节点框内宽，框内只留总量；分项细节在 tokenDetail（叠加行 <title> 悬停）与节点卡过程区。
 *  非 fmtTokens 格式（如已反解的短串）经 splitUsage 原样透传。 */
function compactTokens(usages: string[]): string {
  return `${usages.map((s) => splitUsage(s).total).join('/')} tok`;
}

/** 触发事实（fold 推导，匹配键与 routed/gate_passed 事件字段对齐） */
export interface GraphFired {
  gates: { from: string; to: string }[];
  routes: { from: string; to: string; on: string }[];
}

const r = (n: number): number => Math.round(n);

/** 线段 × 轴对齐矩形相交（Liang-Barsky）；跨层直边是否穿中间层节点框的按需绕行判据 */
function segHitsRect(
  ax: number, ay: number, bx: number, by: number,
  rx1: number, ry1: number, rx2: number, ry2: number,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const s = q / p;
    if (p < 0) {
      if (s > t1) return false;
      if (s > t0) t0 = s;
    } else {
      if (s < t0) return false;
      if (s < t1) t1 = s;
    }
    return true;
  };
  return clip(-dx, ax - rx1) && clip(dx, rx2 - ax) && clip(-dy, ay - ry1) && clip(dy, ry2 - ay) && t0 <= t1;
}

/** 相位 → SVG 着色 class（色值对齐 style.ts 状态色变量） */
function overlayClass(phase: string | undefined): string {
  if (phase === 'failed') return 'gn-fail';
  if (phase === 'running') return 'gn-run';
  if (phase === 'orphan') return 'gn-idle';
  if (phase === 'ready') return 'gn-ready';
  if (phase === 'succeeded' || phase === 'delivered') return 'gn-ok';
  return '';
}

/**
 * 图节点实际模型标注（run 读面）：node name → 该节点实际工作模型的型号名（如 'deepseek-v4-flash'）。
 * 数据源 = preset 注册表 spec.model（节点默认型号 id）或全局缺省档（/api/models default）。
 * 非空时节点框增高一档并在 preset 行下多绘一行 .gmodel；paramTags（ADR-038 运行中参数覆盖）
 * 同理再高一行 .gparam，紧跟型号行——
 * 几何按图统一（同图节点等高），不传标注的调用方（图库/图工坊预览：图无固定模型）输出与缺省完全一致。
 */
export type NodeModelTags = Readonly<Record<string, string>>;

// SVG 在无 DOM 的环境也会生成。按字形预留宽度，省略号本身计入预算。
type LineKind = 'gname' | 'gpreset' | 'gmodel' | 'gparam' | 'goverlay';
function textWidth(s: string, kind: LineKind): number {
  let w = 0;
  for (const ch of s) {
    if (ch.charCodeAt(0) > 255) w += kind === 'gname' ? 14 : 12;
    else if (kind === 'goverlay') w += 7;
    else if (kind === 'gpreset' && 'iljtfr .-:'.includes(ch)) w += 3.5;
    else if ('mwMW@%'.includes(ch)) w += kind === 'gname' ? 12 : 10;
    else if ('iljtfr .-:1'.includes(ch)) w += kind === 'gname' ? 5.5 : 4.5;
    else w += kind === 'gname' ? 8 : 6.5;
  }
  return w;
}

function fitText(s: string, kind: LineKind, width: number): string {
  if (textWidth(s, kind) <= width) return s;
  let line = '';
  let left = width - textWidth('…', kind);
  for (const ch of s) {
    left -= textWidth(ch, kind);
    if (left < 0) break;
    line += ch;
  }
  return line + '…';
}

function pill(cls: string, cx: number, cy: number, width: number, text: string, title: string): string {
  return `<g class="${cls}"><title>${escapeHtml(title)}</title>` +
    `<rect x="${cx - width / 2}" y="${cy - 11}" width="${width}" height="22" rx="11" />` +
    `<text x="${cx}" y="${cy + 4}" text-anchor="middle">${escapeHtml(text)}</text></g>`;
}

export function graphSVG(
  doc: GraphDoc,
  overlay: Map<string, NodeOverlay>,
  fired: GraphFired,
  selected?: string | null,
  modelTags?: NodeModelTags,
  paramTags?: NodeModelTags,
): string {
  const pos = layoutGraph(doc);
  const names = Object.keys(doc.nodes);
  const last = Math.max(0, ...names.map((n) => pos[n].layer));
  const compact = last >= 4;
  const tags = modelTags ?? {};
  const params = paramTags ?? {};
  const hasModelTag = names.some((n) => tags[n]?.length > 0);
  const hasParamTag = names.some((n) => params[n]?.length > 0);
  const boxH = NODE_H + (hasModelTag ? 18 : 0) + (hasParamTag ? 18 : 0);
  const inset = 12;
  // 五列以上不让单个长型号撑宽整图。较短的图按内容扩展，给型号/参数行留出空间。
  const nodeW = compact ? 136 : Math.min(212, Math.max(last === 3 ? 156 : 168,
    ...names.map((n) => Math.ceil(Math.max(textWidth(n, 'gname') + 18, textWidth(tags[n] ?? '', 'gmodel'), textWidth(params[n] ?? '', 'gparam')) + 2 * inset)),
  ));
  const gaps = Array<number>(last).fill(compact ? 38 : last === 3 ? 68 : 88);
  // fan-in 条件属于整条边，在汇入目标前标一次。中断与条件共用目标前的留白。
  const labels: { to: string; cls: string; text: string; title: string }[] = [];
  for (const e of doc.edges) {
    if (e.when === undefined) continue;
    labels.push({ to: e.to, cls: 'gwhen', text: e.when === 'verdict:green' ? '验证通过' : '验证未过', title: `when ${e.when}` });
  }
  for (const { edge, on } of doc.interrupts) {
    if (!doc.edges.some((e) => e.to === edge.to && e.from.includes(edge.from))) continue;
    const hit = fired.gates.some((g) => g.from === edge.from && g.to === edge.to);
    const gate = on.kind === 'manual-confirm' ? '人工门禁' : '环境变化';
    labels.push({
      to: edge.to, cls: hit ? 'ggate-on' : 'ggate', text: hit ? '门禁触发' : gate,
      title: `${gate} ${on.raw}${hit ? '（已触发）' : ''} · ${edge.from} → ${edge.to}`,
    });
  }
  for (const { to } of labels) {
    const i = pos[to].layer - 1;
    gaps[i] = Math.max(88, gaps[i]);
  }
  const columns = [PAD];
  for (const gap of gaps) columns.push(columns.at(-1)! + nodeW + gap);
  const x = (n: string): number => columns[pos[n].layer];
  const center = (n: string): number => x(n) + nodeW / 2;
  const rowY = (n: string): number => pos[n].row * (boxH + ROW_GAP);
  const rowBottom = Math.max(0, ...names.map(rowY)) + boxH;
  const members = doc.edges.flatMap((e) => e.from.map((from) => ({ from, to: e.to })));
  const span = ({ from, to }: typeof members[number]): number => pos[to].layer - pos[from].layer;
  const blocked = ({ from, to }: typeof members[number]): boolean =>
    pos[to].layer - pos[from].layer > 1 && names.some((n) =>
      pos[n].layer > pos[from].layer && pos[n].layer < pos[to].layer &&
      segHitsRect(x(from) + nodeW, rowY(from) + boxH / 2, x(to), rowY(to) + boxH / 2,
        x(n), rowY(n), x(n) + nodeW, rowY(n) + boxH));
  // 上方通道从短到长分配。不相交的跨度复用高度，同源长边先离开主链。
  const lanes: number[] = [];
  const detours = new Map<typeof members[number], number>();
  for (const m of members.filter(blocked).sort((a, b) => span(a) - span(b))) {
    let lane = lanes.findIndex((end) => end <= pos[m.from].layer);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = pos[m.to].layer;
    detours.set(m, lane);
  }
  const railTop = 18;
  const top = lanes.length ? railTop + 32 + 24 * (lanes.length - 1) : PAD;
  const y = (n: string): number => top + rowY(n);
  const W = columns[last] + nodeW + PAD;
  let bottom = top + rowBottom;
  const paths: string[] = [];
  const pills: string[] = [];
  for (const m of members) {
    const { from, to } = m;
    const sx = x(from) + nodeW;
    const sy = y(from) + boxH / 2;
    const ex = x(to);
    const ey = y(to) + boxH / 2;
    const lane = detours.get(m);
    let d = `M ${sx} ${sy}`;
    if (lane !== undefined) {
      const rail = railTop + 24 * (lanes.length - lane - 1);
      const gap = gaps[pos[from].layer];
      const exit = sx + gap + (pos[from].row === 0 ? 36 : 0);
      // 同锚点水平起步，外弧提前抬升；两段在拐点共切线。非首行须在列间隙内完成爬升。
      const step = Math.max(2, Math.ceil(gap / (6 * (lane + 1))));
      const turn = sx + 3 * step;
      d += ` C ${sx + step} ${sy}, ${turn - step} ${sy}, ${turn} ${sy - 10}` +
        ` C ${turn + 2 * step} ${sy - 30}, ${turn + step} ${rail}, ${exit} ${rail}`;
      if (pos[to].row === 0) {
        const end = center(to);
        // 跨越另一条入边时只在水平段下留白，交点不会被误读为汇合。
        if (lane < lanes.length - 1) {
          paths.push(`<path class="gclear" d="M ${exit} ${rail} L ${end - 40} ${rail}" />`);
        }
        d += ` L ${end - 40} ${rail} C ${end - 14} ${rail}, ${end} ${rail + 6}, ${end} ${y(to) - 2}`;
      } else {
        const entry = ex - gaps[pos[to].layer - 1];
        d += ` L ${entry} ${rail} C ${ex - 12} ${rail}, ${entry + 12} ${ey - 18}, ${ex - 2} ${ey - 18}`;
      }
    } else if (span(m) === 1 && sy !== ey) {
      const mx = r((sx + ex) / 2);
      d += ` C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
    } else {
      d += ` L ${ex} ${ey}`;
    }
    paths.push(`<path class="gedge" d="${d}" />`);
  }

  // 同一目标的条件和门禁分别贴在边的上下两侧，触发前后占位不变。
  for (const n of names) {
    const group = labels.filter((l) => l.to === n);
    if (!group.length) continue;
    const cx = x(n) - gaps[pos[n].layer - 1] / 2;
    group.forEach(({ cls, text, title }, i) => {
      const cy = y(n) + boxH / 2 + (i === 0 ? -18 : 18 + (i - 1) * 26);
      pills.push(pill(cls, cx, cy, 64, text, title));
      bottom = Math.max(bottom, cy + 11);
    });
  }

  // 短回边靠近主链，长回边在其外侧。标签锚在各自曲线的水平切线处。
  const routes = doc.failureRoutes.map((decl) => ({
    decl, from: decl.scope.kind === 'edge' ? decl.scope.to : decl.scope.node, to: decl.goto,
  })).filter(({ from, to }) => pos[from] && pos[to]).sort((a, b) => Math.abs(span(a)) - Math.abs(span(b)));
  const ports = new Map<string, number>();
  const port = (n: string): number => {
    const count = ports.get(n) ?? 0;
    ports.set(n, count + 1);
    const total = routes.reduce((s, m) => s + Number(m.from === n) + Number(m.to === n), 0);
    return center(n) + (count - (total - 1) / 2) * Math.min(30, (nodeW - 32) / total);
  };
  let lastRail = 0;
  for (const { decl, from, to } of routes) {
    const hit = fired.routes.some((t) => t.from === from && t.to === to && t.on === decl.on.raw);
    const title = `on ${decl.on.raw} → ${to}` +
      (decl.max !== undefined ? ` ×max${decl.max}` : '') +
      (decl.with.length > 0 ? ` · with: ${decl.with.join(', ')}` : '');
    const reason = decl.on.kind === 'verdict' ? '验证未过' : decl.on.kind === 'conflict' ? '合并冲突'
      : decl.on.kind === 'exhausted' ? '重试耗尽' : decl.on.raw;
    const text = reason + (decl.max !== undefined ? ` · 最多 ${decl.max} 次` : '');
    const width = Math.min(nodeW - 6, Math.ceil(textWidth(text, 'gpreset') + 16));
    const sx = port(from);
    const sy = y(from) + boxH;
    const ey = y(to) + boxH;
    // 独占末行的分支可以直接从侧面接入，避免在空白处再兜一圈。
    const side = ey === top + rowBottom && sy < ey && pos[from].layer > pos[to].layer &&
      ey - boxH / 2 >= lastRail + 32 && !names.some((n) => n !== to && y(n) === y(to));
    const ex = side ? x(to) + nodeW + 2 : port(to);
    const rail = side ? ey - boxH / 2 : Math.max(lastRail + 38, sy + 48, ey + 40);
    const mx = (sx + ex) / 2;
    const dx = Math.sign(ex - sx) * Math.min(80, Math.abs(ex - sx) / 3);
    const d = side
      ? `M ${sx} ${sy} C ${sx} ${rail}, ${sx + dx} ${rail}, ${mx} ${rail} L ${ex} ${rail}`
      : `M ${sx} ${sy} C ${sx} ${rail}, ${mx - dx} ${rail}, ${mx} ${rail}` +
        ` C ${mx + dx} ${rail}, ${ex} ${rail}, ${ex} ${ey + 2}`;
    paths.push(`<path class="${hit ? 'groute-on' : 'groute'}" d="${d}" />`);
    pills.push(pill(hit ? 'groute-label-on' : 'groute-label', mx, rail, width, fitText(text, 'gpreset', width - 12), title));
    lastRail = rail;
    bottom = Math.max(bottom, rail + 11);
  }
  const H = bottom + PAD;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" class="gsvg">`,
    '<defs><marker id="arr" viewBox="0 0 10 10" refX="10" refY="5" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0 L10,5 L0,10 L2,5 Z" fill="context-stroke"/></marker></defs>',
    ...paths, ...pills,
  ];

  for (const [name, decl] of Object.entries(doc.nodes)) {
    const o = overlay.get(name);
    const cls = overlayClass(o?.phase);
    const completedVerdict = cls === 'gn-ok' && !!o?.verdict;
    const showPhase = !!cls && !completedVerdict;
    const left = x(name) + inset;
    const right = x(name) + nodeW - inset;
    const cy = y(name) + 19;
    const parts: string[] = [];
    if (o && o.tracks > 1) parts.push(`×${o.tracks}`);
    if (o && o.attempt > 1) parts.push(`att${o.attempt}`);
    if (o?.token) parts.push(o.token);
    const summary = parts.join(' · ');
    const line = (kind: LineKind, dy: number, raw: string, title = raw): string => {
      if (!raw) return '';
      const reserve = kind === 'gname' ? (showPhase ? 16 : 0) + (o?.verdict ? 18 : 0) : 0;
      const text = fitText(raw, kind, right - left - reserve);
      return `<text class="${kind}" x="${left}" y="${y(name) + dy}"><title>${escapeHtml(title)}</title>${escapeHtml(text)}</text>`;
    };
    svg.push(
      `<g class="gnode${cls ? ` ${cls}` : ''}${selected === name ? ' gsel' : ''}" data-node="${escapeHtml(name)}">`,
      `<rect x="${x(name)}" y="${y(name)}" width="${nodeW}" height="${boxH}" rx="12" />`,
      line('gname', 24, name),
      line('gpreset', 43, decl.preset.raw + (decl.fanout ? ' · fanout' : '')),
      line('gmodel', 61, tags[name] ?? ''),
      line('gparam', hasModelTag ? 79 : 61, params[name] ?? ''),
      line('goverlay', boxH - 13, summary, o?.tokenDetail ? `${o.tokenDetail}\n${summary}` : summary),
    );
    if (showPhase) {
      const phase = { 'gn-ok': '已完成', 'gn-run': '运行中', 'gn-ready': '就绪', 'gn-fail': '失败', 'gn-idle': '已中断' }[cls];
      svg.push(`<g class="gstatus" transform="translate(${right - 4} ${cy})"><title>${escapeHtml(phase ?? '')}</title>`,
        cls === 'gn-fail' ? '<path d="M0 -6 L6 0 L0 6 L-6 0 Z"/>' : '<circle r="4"/>', '</g>');
    }
    if (o?.verdict) {
      const green = o.verdict === 'green';
      const title = (completedVerdict ? '已完成 · ' : '') + (green ? '验证通过' : '验证未过');
      const mark = green ? 'M-3 0 L-1 2 L3 -2' : 'M-2 -2 L2 2 M-2 2 L2 -2';
      svg.push(
        `<g class="gv gv-${green ? 'green' : 'red'}" transform="translate(${right - (showPhase ? 22 : 6)} ${cy})">`,
        `<title>${escapeHtml(title)}</title><circle r="6.5"/><path d="${mark}"/></g>`,
      );
    }
    svg.push('</g>');
  }
  svg.push('</svg>');
  return svg.join('');
}
