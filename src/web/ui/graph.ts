import type { GraphDoc } from '../../graph/schema.ts';
import type { RunDetail } from './api.ts';
import { aggregatePhase } from '../../report/vocabulary.ts';
import { escapeHtml, splitUsage, truncate } from './util.ts';

/**
 * 冻结图可视化（T19.4 刀 3）：最长路径分层布局 + 执行叠加，SVG 字符串机械生成。
 * 只读呈现非编辑器（design §18 / ADR-011 决策 1）；路由回边/门禁不参与分层，按其引用边挂靠端点绘制。
 * 零 DOM（view 层 innerHTML 注入），全部文本经 escapeHtml；纯模块可被 node:test 直测。
 */

const NODE_W = 150;
const NODE_H = 50;
const COL_GAP = 72;
const ROW_GAP = 24;
const PAD = 16;
/** 回边弓高（节点下方/上方绕行弧线的控制点偏移） */
const BOW = 44;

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
 * d3-dag 的 dummy-node 长边打散不吸收：其层向自上而下、长边垂直穿虚拟槽零风险，本布局层向左→右，
 * 等价形态即列间走廊绕行（正交，已否决）——span>1 遮盖由 graphSVG 按需深弧承担。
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
 * 非空时节点框增高一档并在 preset 行下多绘一行 .gmodel——
 * 几何按图统一（同图节点等高），不传标注的调用方（图库/图工坊预览：图无固定模型）输出与缺省完全一致。
 */
export type NodeModelTags = Readonly<Record<string, string>>;

export function graphSVG(
  doc: GraphDoc,
  overlay: Map<string, NodeOverlay>,
  fired: GraphFired,
  selected?: string | null,
  modelTags?: NodeModelTags,
): string {
  const tags = modelTags ?? {};
  const hasModelTag = Object.values(tags).some((s) => s.length > 0);
  // 有模型标注的图：节点框 50→64，文字行 19/32/45/57（name/preset/model/overlay）；
  // 无标注保持 19/34/46 原几何（图库/图工坊等无标注调用零变化）。
  const boxH = hasModelTag ? 64 : NODE_H;
  const yName = 19;
  const yPreset = hasModelTag ? 32 : 34;
  const yModel = 45;
  const yOverlay = hasModelTag ? 57 : 46;
  // .gmodel 型号行不截断（型号 = 用户要看的完整事实，截断会吞掉区分后缀如 -vision-exp）→ 框宽按内容驱动：
  // 节点名（.gname 12.5px 等宽 ≈7.5px/字符）与型号行（10px ≈6px/字符，实测 28 字符 ≈ 146px）取最长者放宽，
  // 左右各 9px 内衬；上限防放宽框侵入下一层（层距 = NODE_W + COL_GAP，超限靠 halo + <title> 兜底）。
  // 短内容（图库/图工坊常规图）恒落在 NODE_W，输出零变化。
  const estNameLen = Object.keys(doc.nodes).reduce((m, s) => Math.max(m, s.length), 0);
  const estModelLen = hasModelTag ? Math.max(...Object.values(tags).map((s) => s.length)) : 0;
  const nodeW = Math.min(Math.max(NODE_W, estNameLen * 7.5 + 18, estModelLen * 6 + 18), NODE_W + COL_GAP - 24);
  // 截断上限按框内宽算（常态内容装得下，截断只是长尾兜底，省略号信息由各行 <title> 悬停还原）：
  // preset/model/overlay ≈6px/字符，name ≈7.5px/字符；150px 框 = 22/22/17 字符。
  const textLim = Math.floor((nodeW - 18) / 6);
  const nameLim = Math.floor((nodeW - 18) / 7.5);
  const pos = layoutGraph(doc);
  const layers = Object.values(pos).map((p) => p.layer);
  const rows = Object.values(pos).map((p) => p.row);
  const maxLayer = Math.max(0, ...layers);
  const maxRow = Math.max(0, ...rows);

  // 回边方向预判：goto 在触发端左侧 → 节点下方绕行；右侧/同列（一次性偏移路由）→ 上方绕行
  const routeAnchor = (decl: GraphDoc['failureRoutes'][number]): { trigger: string; goto: string; backward: boolean } => {
    const trigger = decl.scope.kind === 'edge' ? decl.scope.to : decl.scope.node;
    const backward = pos[decl.goto] !== undefined && pos[trigger] !== undefined
      ? pos[decl.goto].layer < pos[trigger].layer
      : true;
    return { trigger, goto: decl.goto, backward };
  };
  const anyBelow = doc.failureRoutes.some((x) => routeAnchor(x).backward);
  const anyAbove = doc.failureRoutes.some((x) => !routeAnchor(x).backward);
  const topExtra = anyAbove ? BOW + 12 : 0;

  const x = (n: string): number => PAD + (pos[n]?.layer ?? 0) * (NODE_W + COL_GAP);
  const y = (n: string): number => PAD + topExtra + (pos[n]?.row ?? 0) * (boxH + ROW_GAP);

  // 跨层直边（span>1）是否穿过中间层节点框（inset 容差防贴缘抖动）——按需绕行判据
  const blockedSpan = (f: string, to: string): boolean => {
    const span = (pos[to]?.layer ?? 0) - (pos[f]?.layer ?? 0);
    if (span <= 1) return false;
    const sx = x(f) + nodeW;
    const sy = y(f) + boxH / 2;
    const tx = x(to);
    const ty = y(to) + boxH / 2;
    return Object.keys(doc.nodes).some((n) => {
      if (n === f || n === to) return false;
      const l = pos[n]?.layer ?? -1;
      if (l <= (pos[f]?.layer ?? 0) || l >= (pos[to]?.layer ?? 0)) return false;
      const rx = x(n);
      const ry = y(n);
      return segHitsRect(sx, sy, tx, ty, rx + 1.25, ry + 1.25, rx + nodeW - 1.25, ry + boxH - 1.25);
    });
  };

  // 跨层绕行弧（blockedSpan 命中时）：单条三次贝塞尔深弧 C (x1+K,c),(x2-K,c) 统一下垂绕行——
  // 弓高 c 采样迭代求解（曲线与全部中间层节点框保持 ARC_MARGIN 余量，逐步加深直至无相交），
  // 整条曲线无拼接（衔接折痕观感差）。深度槽位按跨度升序分配：越远的目标弧垂越深（层次可辨），
  // 同一 from 的多条绕行弧锚点 y 三档错开（出线不挤同一点）。
  // 弧最深点可能低于末行框底，maxY 供 H 预留。旧固定弓高二次曲线最深只在中点，
  // 进出段贴两端行带，dev-flow 实测 3 条遭框遮盖。
  const ARC_MARGIN = 14;
  const midBoxes = (f: string, to: string): Array<[number, number, number, number]> => {
    const out: Array<[number, number, number, number]> = [];
    for (const n of Object.keys(doc.nodes)) {
      if (n === f || n === to) continue;
      const l = pos[n]?.layer ?? -1;
      if (l <= (pos[f]?.layer ?? 0) || l >= (pos[to]?.layer ?? 0)) continue;
      out.push([x(n), y(n), x(n) + nodeW, y(n) + boxH]);
    }
    return out;
  };
  const detourArc = (f: string, to: string, slot: number): { d: string; maxY: number } => {
    // 起点恒为 from 右缘中点（同节点全部出边同锚点出发——锚点错开观感是漂移，用户裁决）；
    // slot 只驱动弓深梯度（跨距越远弧越深可辨），不移动锚点
    const x1 = x(f) + nodeW;
    const y1 = y(f) + boxH / 2;
    const x2 = x(to);
    const y2 = y(to) + boxH / 2;
    const K = Math.max(70, Math.min(120, (x2 - x1) * 0.2)); // 水平提前量下限保入射角不「横擦」
    const boxes = midBoxes(f, to);
    const bez = (c: number, t: number): [number, number] => {
      const u = 1 - t;
      return [
        u * u * u * x1 + 3 * u * u * t * (x1 + K) + 3 * u * t * t * (x2 - K) + t * t * t * x2,
        u * u * u * y1 + 3 * u * u * t * c + 3 * u * t * t * c + t * t * t * y2,
      ];
    };
    let c = (y1 + y2) / 2 + 25 + slot * 16; // 保底弧深 + 跨度梯度槽位
    for (let step = 0; step < 200; step++) {
      let hit = false;
      for (let i = 0; i <= 64 && !hit; i++) {
        const [px, py] = bez(c, i / 64);
        for (const [rx1, ry1, rx2, ry2] of boxes) {
          if (px > rx1 - 2 && px < rx2 + 2 && py > ry1 - ARC_MARGIN && py < ry2 + ARC_MARGIN) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) break;
      c += 4;
    }
    let maxY = 0;
    for (let i = 0; i <= 32; i++) maxY = Math.max(maxY, bez(c, i / 32)[1]);
    return { d: `M ${r(x1)} ${r(y1)} C ${r(x1 + K)} ${r(c)}, ${r(x2 - K)} ${r(c)}, ${r(x2)} ${r(y2)}`, maxY };
  };

  // 深度槽位表：绕行边按跨度升序（同跨度按遍历序）得 rank；渲染按遍历序 shift 消费（同键多值时
  // 槽位互换视觉等价）
  const detourEdges: Array<{ f: string; to: string; i: number }> = [];
  {
    let i = 0;
    for (const e of doc.edges) {
      for (const f of e.from) {
        if (blockedSpan(f, e.to)) {
          detourEdges.push({ f, to: e.to, i: i++ });
        }
      }
    }
  }
  const slotQueue = new Map<string, number[]>();
  let arcMaxY = 0;
  [...detourEdges]
    .sort((a, b) => ((pos[a.to]?.layer ?? 0) - (pos[a.f]?.layer ?? 0)) - ((pos[b.to]?.layer ?? 0) - (pos[b.f]?.layer ?? 0)) || a.i - b.i)
    .forEach((it, rank) => {
      const k = `${it.f}\0${it.to}`;
      const q = slotQueue.get(k) ?? [];
      q.push(rank);
      slotQueue.set(k, q);
      arcMaxY = Math.max(arcMaxY, detourArc(it.f, it.to, rank).maxY);
    });
  const takeSlot = (f: string, to: string): number => slotQueue.get(`${f}\0${to}`)?.shift() ?? 0;
  const rowBottom = PAD + topExtra + maxRow * (boxH + ROW_GAP) + boxH;
  const botExtra = Math.max(anyBelow ? BOW + 26 : 0, Math.max(0, Math.ceil(arcMaxY + 12 - rowBottom)));
  const W = PAD * 2 + maxLayer * (NODE_W + COL_GAP) + nodeW;
  const H = PAD * 2 + topExtra + maxRow * (boxH + ROW_GAP) + boxH + botExtra;

  const svg: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" class="gsvg">`,
    '<defs>',
    // 箭头 fill=context-stroke（宣传网站同款）：颜色继承引用边的 stroke——灰边灰箭头、
    // 触发回边红边红箭头，边色 token 改值零配置跟随（旧 arr/arrR 硬编码色与 CSS 双处维护必漂移；
    // context-stroke 需 Chromium 119+，宣传网站已同基线）
    '<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke"/></marker>',
    '</defs>',
  ];

  // 数据边：from 各成员右缘中点 → to 左缘中点（层深保证从左向右）；when 标注延后到节点之后统一绘制。
  // 形态分流（d3-dag 渲染端/宣传网站 e-c1t 同款）：
  //  span=1 异行 → 走廊 smoothstep S 弧（控制点 x = 走廊中点，曲线全程 x∈[x1,x2] ⊂ 列间走廊无框区，
  //               结构性零穿框，入/出切线水平 → 箭头水平入左缘）；
  //  span=1 同行 / span>1 不穿框 → 直线；
  //  span>1 穿框 → 按需弓深单条深弧绕行（detourArc）。
  const whenTexts: string[] = [];
  for (const e of doc.edges) {
    for (const f of e.from) {
      const x1 = x(f) + nodeW;
      const y1 = y(f) + boxH / 2;
      const x2 = x(e.to);
      const y2 = y(e.to) + boxH / 2;
      let d: string;
      if (blockedSpan(f, e.to)) {
        d = detourArc(f, e.to, takeSlot(f, e.to)).d;
      } else if ((pos[e.to]?.layer ?? 0) - (pos[f]?.layer ?? 0) === 1 && Math.abs(y2 - y1) > 0.5) {
        const mx = r((x1 + x2) / 2);
        d = `M ${r(x1)} ${r(y1)} C ${mx} ${r(y1)}, ${mx} ${r(y2)}, ${r(x2)} ${r(y2)}`;
      } else {
        d = `M ${r(x1)} ${r(y1)} L ${r(x2)} ${r(y2)}`;
      }
      svg.push(`<path class="gedge" d="${d}" />`);
    }
    if (e.when !== undefined) {
      const fromX = e.from.reduce((s, m) => s + x(m) + nodeW, 0) / e.from.length;
      const fromY = e.from.reduce((s, m) => s + y(m) + boxH / 2, 0) / e.from.length;
      const midY = (fromY + y(e.to) + boxH / 2) / 2;
      // 两行 tspan（when / 谓词）：谓词原文常宽于层间走廊（72px），单行必然压两侧节点框
      const cx = r((fromX + x(e.to)) / 2);
      whenTexts.push(
        `<text class="gwhen" text-anchor="middle" x="${cx}" y="${r(midY - 20)}">` +
          `<tspan x="${cx}" dy="0">when</tspan><tspan x="${cx}" dy="11">${escapeHtml(e.when)}</tspan></text>`,
      );
    }
  }

  // 节点：名 + preset（fanout 声明）+ 模型标注行（.gmodel，run 读面）+ 叠加行（轨数/attempt/token），
  // 着色 class 随聚合相位。data-node 是刀 2b 交互锚点（view 层事件委托按它命中节点）；
  // gsel = 选中态（跨 refresh 由 view 层持有）。
  // 绘制序 = 边线 → 节点框 → when/门禁/回边文字：走廊窄于长标签，标注压框时靠 halo 保持可读（框不遮字）。
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const o = overlay.get(name);
    const cls = o === undefined ? '' : overlayClass(o.phase);
    const presetFull = decl.preset.raw + (decl.fanout !== undefined ? ' · fanout' : '');
    const presetLine = truncate(presetFull, textLim);
    const modelTag = tags[name] ?? '';
    const parts: string[] = [];
    if (o !== undefined && o.tracks > 1) parts.push(`×${o.tracks}`);
    if (o !== undefined && o.attempt > 1) parts.push(`att${o.attempt}`);
    if (o?.token !== undefined) parts.push(o.token);
    const overlayFull = parts.join(' · ');
    const overlayLine = overlayFull.length > 0 ? truncate(overlayFull, textLim) : '';
    const nameLine = truncate(name, nameLim);
    // 叠加行悬停标题优先给 tokenDetail（四桶分项原文，框内只有总量）——悬停还原被紧凑化省掉的细节
    const overlayTitle = o?.tokenDetail ?? overlayFull;
    // 验证结论角标（D-14）：右上角实心圆——red 是路由事实不改相位色（gn-fail 仍属 attempt 失败）
    const vbadge =
      o?.verdict !== undefined
        ? `<circle class="gv gv-${o.verdict}" cx="${r(x(name) + nodeW - 9)}" cy="${r(y(name) + 10)}" r="5"><title>验证 ${o.verdict}</title></circle>`
        : '';
    svg.push(
      `<g class="gnode${cls.length > 0 ? ` ${cls}` : ''}${selected === name ? ' gsel' : ''}" data-node="${escapeHtml(name)}">`,
      `<rect x="${r(x(name))}" y="${r(y(name))}" width="${nodeW}" height="${boxH}" rx="7" />`,
      `<text class="gname" x="${r(x(name) + 9)}" y="${r(y(name) + yName)}"><title>${escapeHtml(name)}</title>${escapeHtml(nameLine)}</text>`,
      `<text class="gpreset" x="${r(x(name) + 9)}" y="${r(y(name) + yPreset)}"><title>${escapeHtml(presetFull)}</title>${escapeHtml(presetLine)}</text>`,
      modelTag.length > 0
        ? `<text class="gmodel" x="${r(x(name) + 9)}" y="${r(y(name) + yModel)}"><title>${escapeHtml(modelTag)}</title>${escapeHtml(modelTag)}</text>`
        : '',
      overlayLine.length > 0
        ? `<text class="goverlay" x="${r(x(name) + 9)}" y="${r(y(name) + yOverlay)}"><title>${escapeHtml(overlayTitle)}</title>${escapeHtml(overlayLine)}</text>`
        : '',
      vbadge,
      `</g>`,
    );
  }
  svg.push(...whenTexts);

  // 门禁标记：挂在 interrupt 引用边的成员线中点下方（纯文字，§8.29-4 禁 icon 字符）；
  // 与同边的 when 标记上下分离（when 两行在线上方、门禁两行在线下方），防同走廊叠字。
  // 「门禁」与谓词/确认态分两行：单行宽于层间走廊会压两侧节点框
  for (const it of doc.interrupts) {
    const member = doc.edges.find((e) => e.to === it.edge.to && e.from.includes(it.edge.from));
    if (member === undefined) continue;
    const x1 = x(it.edge.from) + nodeW;
    const y1 = y(it.edge.from) + boxH / 2;
    const x2 = x(it.edge.to);
    const y2 = y(it.edge.to) + boxH / 2;
    const gateHit = fired.gates.some((g) => g.from === it.edge.from && g.to === it.edge.to);
    const gx = r((x1 + x2) / 2);
    const gy = r((y1 + y2) / 2) + 16;
    svg.push(
      `<text class="${gateHit ? 'ggate-on' : 'ggate'}" text-anchor="middle" x="${gx}" y="${gy}">` +
        `<tspan x="${gx}" dy="0">门禁</tspan><tspan x="${gx}" dy="11">${escapeHtml(`${it.on.raw}${gateHit ? '（已触发）' : ''}`)}</tspan></text>`,
    );
  }

  // 路由回边：edge 形态从引用边 to 端（触发节点）弯回 goto；node 形态从节点自身；触发过实线高亮
  doc.failureRoutes.forEach((decl, k) => {
    const { trigger, goto, backward } = routeAnchor(decl);
    if (pos[trigger] === undefined || pos[goto] === undefined) return;
    const firedHit = fired.routes.some((t) => t.from === trigger && t.to === goto && t.on === decl.on.raw);
    const off = ((k % 3) - 1) * 20; // 同触发端多条回边锚点横向错开
    const label =
      `on ${decl.on.raw} → ${goto}` +
      (decl.max !== undefined ? ` ×max${decl.max}` : '') +
      (decl.with.length > 0 ? ` · with: ${decl.with.join(', ')}` : '');
    let d: string;
    let lx: number;
    let ly: number;
    if (backward) {
      const sx = x(trigger) + nodeW / 2 + off;
      const sy = y(trigger) + boxH;
      const ex = x(goto) + nodeW / 2;
      const ey = y(goto) + boxH;
      d = `M ${r(sx)} ${r(sy)} C ${r(sx)} ${r(sy + BOW)}, ${r(ex)} ${r(ey + BOW)}, ${r(ex)} ${r(ey)}`;
      lx = (sx + ex) / 2;
      ly = Math.max(sy, ey) + BOW * 0.78 + k * 11;
    } else {
      const sx = x(trigger) + nodeW / 2 + off;
      const sy = y(trigger);
      const ex = x(goto) + nodeW / 2;
      const ey = y(goto);
      d = `M ${r(sx)} ${r(sy)} C ${r(sx)} ${r(sy - BOW)}, ${r(ex)} ${r(ey - BOW)}, ${r(ex)} ${r(ey)}`;
      lx = (sx + ex) / 2;
      ly = Math.min(sy, ey) - BOW * 0.78 - k * 11;
    }
    svg.push(`<path class="${firedHit ? 'groute-on' : 'groute'}" d="${d}" />`);
    svg.push(
      `<text class="${firedHit ? 'groute-label-on' : 'groute-label'}" text-anchor="middle" x="${r(lx)}" y="${r(ly)}">${escapeHtml(label)}</text>`,
    );
  });

  svg.push('</svg>');
  return svg.filter((s) => s.length > 0).join('');
}
