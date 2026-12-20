import { firstOnPath } from '../pathenv.ts';
import type { NodeSpec } from '../nodespec/schema.ts';
import type { Registry } from '../nodespec/registry.ts';
import { rangeMatches, type GraphDoc, type GraphEdge, type PresetRef } from './schema.ts';

/**
 * 加载时静态验证（roadmap T1.4，design §6.2「第零道验证」）：
 * 检查一张图比运行一张图便宜几个数量级，坏图在消耗一个 token 之前就该被拒。
 * 全量收集错误（非 fail-fast），每条带节点/边定位——「错误可读」是 M1 验收项。
 */

export interface ValidationOutcome {
  ok: boolean;
  errors: readonly string[];
}

/** 环境要求检查器（可注入便于测试）；默认实现 = PATH 可执行存在性，daemon 存活等深度检查属 v4 */
export type EnvChecker = (exe: string) => boolean;

export function pathEnvChecker(exe: string): boolean {
  return firstOnPath(exe) !== null;
}

function edgeLabel(e: GraphEdge): string {
  return `edge [${e.from.join(', ')}] -> ${e.to}`;
}

/** DAG + 孤儿检测：v1 无条件边，数据流环一律拒绝（design §6.2，D-7 随拍板定稿） */
function checkTopology(doc: GraphDoc, errors: string[]): void {
  const nodeNames = new Set(Object.keys(doc.nodes));
  const adj = new Map<string, string[]>([...nodeNames].map((n) => [n, []]));
  const radj = new Map<string, string[]>([...nodeNames].map((n) => [n, []]));
  let edgesValid = true;
  for (const e of doc.edges) {
    if (!nodeNames.has(e.to) || e.from.some((f) => !nodeNames.has(f))) {
      edgesValid = false;
      continue;
    }
    for (const f of e.from) {
      adj.get(f)!.push(e.to);
      radj.get(e.to)!.push(f);
    }
  }
  if (!edgesValid) return; // 引用错误已另行报告，拓扑结论无意义

  // 环检测：DFS 三色，灰色回边即环
  const color = new Map<string, number>([...nodeNames].map((n) => [n, 0]));
  const stack: string[] = [];
  const reported = new Set<string>();
  const dfs = (n: string): void => {
    color.set(n, 1);
    stack.push(n);
    for (const m of adj.get(n) ?? []) {
      const c = color.get(m) ?? 0;
      if (c === 1) {
        const cyc = `${stack.slice(stack.indexOf(m)).join(' -> ')} -> ${m}`;
        if (!reported.has(cyc)) {
          reported.add(cyc);
          errors.push(`cycle in edges: ${cyc} (data-flow edges must form a DAG; feedback loops close only via failure_routes goto, ADR-007)`);
        }
      } else if (c === 0) {
        dfs(m);
      }
    }
    stack.pop();
    color.set(n, 2);
  };
  for (const n of nodeNames) {
    if ((color.get(n) ?? 0) === 0) dfs(n);
  }

  // 孤儿：entry = 入度 0，exit = 出度 0；每个节点须 entry 可达、且能走到 exit
  const inDeg = new Map<string, number>([...nodeNames].map((n) => [n, 0]));
  const outDeg = new Map<string, number>([...nodeNames].map((n) => [n, 0]));
  for (const e of doc.edges) {
    for (const f of e.from) outDeg.set(f, (outDeg.get(f) ?? 0) + 1);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }
  const closure = (starts: string[], next: (n: string) => readonly string[]): Set<string> => {
    const seen = new Set<string>(starts);
    const work = [...starts];
    while (work.length > 0) {
      const n = work.pop()!;
      for (const m of next(n)) {
        if (!seen.has(m)) {
          seen.add(m);
          work.push(m);
        }
      }
    }
    return seen;
  };
  const entries = [...nodeNames].filter((n) => (inDeg.get(n) ?? 0) === 0);
  const exits = [...nodeNames].filter((n) => (outDeg.get(n) ?? 0) === 0);
  const reachable = closure(entries, (n) => adj.get(n) ?? []);
  const coReachable = closure(exits, (n) => radj.get(n) ?? []);
  for (const n of nodeNames) {
    if (!reachable.has(n)) errors.push(`node '${n}': unreachable orphan (no entry node reaches it)`);
    if (!coReachable.has(n)) errors.push(`node '${n}': dead-end orphan (no path to any exit node)`);
  }
}

export function resolvePreset(registry: Registry, ref: PresetRef):
  | { problem: 'preset-missing'; spec?: undefined }
  | { problem: 'preset-version'; spec: NodeSpec }
  | { problem?: undefined; spec: NodeSpec } {
  const spec = registry.specs.get(ref.id);
  if (!spec) return { problem: 'preset-missing' };
  if (ref.range !== null && !rangeMatches(ref.range, spec.version)) {
    return { problem: 'preset-version', spec };
  }
  return { spec };
}

export function validateGraph(
  doc: GraphDoc,
  registry: Registry,
  opts: { checkEnv?: EnvChecker } = {},
): ValidationOutcome {
  const errors: string[] = [];
  const checkEnv = opts.checkEnv ?? pathEnvChecker;
  const nodeNames = new Set(Object.keys(doc.nodes));

  // ① preset 解析：注册表命中 + 版本落 range（D-6）
  const resolved = new Map<string, NodeSpec>();
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const ref = decl.preset;
    const { spec, problem } = resolvePreset(registry, ref);
    if (problem === 'preset-missing') {
      errors.push(`node '${name}': preset '${ref.id}' not installed (looked in ${registry.dir})`);
      continue;
    }
    if (problem === 'preset-version') {
      errors.push(`node '${name}': preset '${ref.raw}' does not match installed ${spec.id}@${spec.version}`);
      continue;
    }
    resolved.set(name, spec);
  }

  // ② 对账（D-8）：图内联声明是断言，preset 漂移在加载时暴露
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const spec = resolved.get(name);
    if (!spec) continue;
    const pairs: readonly (readonly [string, readonly string[], readonly string[]])[] = [
      ['consumes', decl.consumes, spec.consumes],
      ['produces', decl.produces, spec.produces],
    ];
    for (const [field, graphList, specList] of pairs) {
      const missing = specList.filter((t) => !graphList.includes(t));
      const extra = graphList.filter((t) => !specList.includes(t));
      if (missing.length > 0 || extra.length > 0) {
        errors.push(
          `node '${name}': ${field} mismatch with ${spec.id}@${spec.version} ` +
          `(graph: [${graphList.join(', ')}], spec: [${specList.join(', ')}]` +
          `${missing.length > 0 ? `, missing: ${missing.join(', ')}` : ''}` +
          `${extra.length > 0 ? `, extra: ${extra.join(', ')}` : ''})`,
        );
      }
    }
  }

  const producesOf = (n: string): readonly string[] => doc.nodes[n]?.produces ?? [];
  const consumesOf = (n: string): readonly string[] => doc.nodes[n]?.consumes ?? [];
  const channelOf = (n: string, t: string): 'git' | 'file' | undefined => resolved.get(n)?.outputs[t]?.channel;

  // ③ 边类型兼容（D-7 字面 per-edge ⊇，fan-in 取 from 并集）+ 同集合同类型歧义
  for (const e of doc.edges) {
    const label = edgeLabel(e);
    const fromBad = e.from.some((f) => !nodeNames.has(f));
    if (fromBad || !nodeNames.has(e.to)) {
      errors.push(fromBad
        ? `${label}: from [${e.from.filter((f) => !nodeNames.has(f)).join(', ')}] not a node`
        : `${label}: to '${e.to}' is not a node`);
      continue;
    }
    const union: string[] = [];
    for (const f of e.from) {
      for (const t of producesOf(f)) {
        if (!union.includes(t)) union.push(t);
      }
    }
    const missing = consumesOf(e.to).filter((t) => !union.includes(t));
    if (missing.length > 0) {
      errors.push(
        `${label}: type break — '${e.to}' consumes [${consumesOf(e.to).join(', ')}] ` +
        `but from-union provides [${union.join(', ')}] (missing: ${missing.join(', ')})`,
      );
    }
    for (const t of union) {
      const providers = e.from.filter((f) => producesOf(f).includes(t));
      if (providers.length > 1) {
        errors.push(`${label}: ambiguous input — type '${t}' produced by multiple from members (${providers.join(', ')})`);
      }
    }
  }

  // ④⑤ 拓扑：DAG + 孤儿
  checkTopology(doc, errors);

  // ③b fanout（v3，ADR-008）：N 来源显式声明，且经入边可解析到唯一生产者——
  // 生产者先登记、N 才可解析（顺序保证），歧义来源 = 静默魔法的入口
  for (const [name, decl] of Object.entries(doc.nodes)) {
    const f = decl.fanout;
    if (!f) continue;
    if (!decl.consumes.includes(f.source)) {
      errors.push(
        `node '${name}': fanout.source '${f.source}' not in its consumes [${decl.consumes.join(', ') || '-'}] (ADR-008)`,
      );
      continue;
    }
    const producers = [
      ...new Set(
        doc.edges
          .filter((e) => e.to === name)
          .flatMap((e) => e.from.filter((p) => nodeNames.has(p) && producesOf(p).includes(f.source))),
      ),
    ];
    if (producers.length !== 1) {
      errors.push(
        `node '${name}': fanout.source '${f.source}' needs exactly one producer in its in-edge from-sets ` +
          `(got ${producers.length === 0 ? 'none' : producers.join(', ')} — N resolution must be unambiguous, ADR-008)`,
      );
    }
  }

  // with 载荷类型全集（v2，ADR-007）：路由证据走文件信道物化进 goto inputs/——限 file 信道输出
  const fileUniverse = new Set<string>();
  for (const spec of resolved.values()) {
    for (const [k, o] of Object.entries(spec.outputs)) {
      if (o.channel === 'file') fileUniverse.add(k);
    }
  }
  const hasEdgeLeg = (from: string, to: string): boolean =>
    doc.edges.some((e) => e.to === to && e.from.includes(from));

  // ⑥ failure_routes 悬空检查
  doc.failureRoutes.forEach((r, i) => {
    const base = `failure_routes[${i}]`;
    if (r.scope.kind === 'edge') {
      if (!hasEdgeLeg(r.scope.from, r.scope.to)) {
        errors.push(`${base} (edge ${r.scope.from}->${r.scope.to}): no such edge leg`);
      }
    } else if (!nodeNames.has(r.scope.node)) {
      errors.push(`${base} (node ${r.scope.node}): no such node`);
    }
    if (!nodeNames.has(r.goto)) {
      errors.push(`${base}: goto '${r.goto}' is not a node`);
    }
    for (const t of r.with) {
      if (!fileUniverse.has(t)) {
        errors.push(`${base}: with type '${t}' unknown (not a file-channel artifact of any referenced preset; evidence payloads materialize into goto inputs/, ADR-007)`);
      }
    }
  });

  // ⑥b conflict 路由（v3，ADR-008）：goto = 冲突解决节点——goto-only 形态、
  // git 信道接收冲突现场类型、其余输入按图内唯一 file 生产者解析（触发端是"合并现场"，触发端解析不适用）
  doc.failureRoutes.forEach((r, i) => {
    if (r.on.kind !== 'conflict' || r.scope.kind !== 'edge') return;
    const base = `failure_routes[${i}] (edge ${r.scope.from}->${r.scope.to}, on conflict)`;
    if (!nodeNames.has(r.goto)) return; // 悬空已在 ⑥ 报告
    if (doc.edges.some((e) => e.to === r.goto)) {
      errors.push(`${base}: goto '${r.goto}' must be goto-only (no data in-edges) — it materializes only when routed (ADR-008)`);
    }
    const legs = doc.edges.filter((e) => e.to === r.scope.to && e.from.includes(r.scope.from));
    if (legs.length === 0) return; // 无腿已在 ⑥ 报告
    if (legs.length > 1) {
      errors.push(`${base}: leg appears in multiple fan-in edges — conflict context ambiguous`);
      return;
    }
    const mergeSet = legs[0]!.from;
    // 试合并的 git 信道类型：消费者在该边消费、由合并集产出且走 git 信道——解决者必须能收到冲突现场
    const gitTypesOnEdge = consumesOf(r.scope.to).filter((t) => {
      const p = mergeSet.find((m) => producesOf(m).includes(t));
      return p !== undefined && channelOf(p, t) === 'git';
    });
    for (const t of gitTypesOnEdge) {
      if (!consumesOf(r.goto).includes(t)) {
        errors.push(`${base}: goto '${r.goto}' must consume conflict type '${t}' via the git channel (it receives the conflict scene, ADR-008)`);
      }
    }
    // goto 的其余输入（不在合并集生产范围内的 consumes 与 with 载荷）：图内唯一 file 生产者
    const fileInputs = [...consumesOf(r.goto).filter((t) => !mergeSet.some((p) => producesOf(p).includes(t))), ...r.with];
    for (const t of new Set(fileInputs)) {
      const producers = [...nodeNames].filter((n) => producesOf(n).includes(t));
      const label = `goto input '${t}'`;
      if (producers.length !== 1) {
        errors.push(
          `${base}: ${label} needs exactly one producer in the graph ` +
            `(got ${producers.length === 0 ? 'none' : producers.join(', ')} — conflict goto resolves file inputs by unique producer, ADR-008)`,
        );
      } else if (channelOf(producers[0]!, t) !== 'file') {
        errors.push(`${base}: ${label} is git-channel and not produced by the conflict merge set [${mergeSet.join(', ')}] — goto has no data edges to receive it`);
      }
    }
  });

  // ⑦ 反馈环规则（ADR-007）：环闭合判定 / 成环路由 max 必填 / 出环边出口谓词 / when 可求值 / 触发端谓词唯一
  // 组合邻接 = 数据边 + 路由边（触发端 → goto）：路由链也能闭合成环（如 A 升级→B、B 升级→A）
  const adj = new Map<string, Set<string>>([...nodeNames].map((n) => [n, new Set<string>()]));
  const radj = new Map<string, Set<string>>([...nodeNames].map((n) => [n, new Set<string>()]));
  const link = (a: string, b: string): void => {
    adj.get(a)?.add(b);
    radj.get(b)?.add(a);
  };
  for (const e of doc.edges) {
    for (const f of e.from) {
      if (nodeNames.has(f) && nodeNames.has(e.to)) link(f, e.to);
    }
  }
  for (const r of doc.failureRoutes) {
    const t = r.scope.kind === 'edge' ? r.scope.to : r.scope.node;
    if (nodeNames.has(t) && nodeNames.has(r.goto)) link(t, r.goto);
  }
  const closureFrom = (start: string, next: Map<string, Set<string>>): Set<string> => {
    const seen = new Set<string>([start]);
    const work = [start];
    while (work.length > 0) {
      const n = work.pop()!;
      for (const m of next.get(n) ?? []) {
        if (!seen.has(m)) {
          seen.add(m);
          work.push(m);
        }
      }
    }
    return seen;
  };
  const triggerOf = (r: { scope: { kind: 'edge'; to: string } | { kind: 'node'; node: string } }): string =>
    r.scope.kind === 'edge' ? r.scope.to : r.scope.node;
  const verdictTriggers = new Set(
    doc.failureRoutes.filter((r) => r.on.kind === 'verdict').map((r) => triggerOf(r)),
  );
  for (const e of doc.edges) {
    if (e.when === undefined) continue;
    const label = edgeLabel(e);
    // v4 细化（ADR-009 决策 9）：可求值 = from 成员中至少一个 verdict 路由触发端；
    // 非触发端成员无 verdict 事实、不参与求值（fan-in 出环边的非验证生产者）
    const hasTrigger = e.from.some((f) => nodeNames.has(f) && verdictTriggers.has(f));
    if (!hasTrigger) {
      errors.push(`${label}: when '${e.when}' unevaluable — no from node is the trigger of any verdict route (ADR-009 决策 9)`);
    }
  }
  const seenTriggerPred = new Set<string>();
  doc.failureRoutes.forEach((r) => {
    const key = `${triggerOf(r)}::${r.on.raw}`;
    if (seenTriggerPred.has(key)) {
      errors.push(`failure_routes: duplicate route — trigger '${triggerOf(r)}' already routes on '${r.on.raw}'`);
    }
    seenTriggerPred.add(key);
  });
  doc.failureRoutes.forEach((r, i) => {
    const t = triggerOf(r);
    if (!nodeNames.has(t) || !nodeNames.has(r.goto)) return; // 悬空已在 ⑥ 报告
    const base = `failure_routes[${i}]`;
    if (r.on.kind === 'verdict') {
      const spec = resolved.get(t);
      const decl = doc.nodes[t];
      const carrier =
        r.with.some((w) => decl?.produces.includes(w)) ||
        (spec ? r.with.some((w) => w in spec.outputs) : false);
      if (!carrier) {
        errors.push(`${base}: no verdict carrier — with [${r.with.join(', ')}] contains no output of trigger '${t}'`);
      }
    }
    const fwd = closureFrom(r.goto, adj);
    if (!fwd.has(t)) return; // 不成环：一次性偏移路由
    if (r.max === undefined) {
      errors.push(`${base}: closes a feedback cycle (${r.goto} →* ${t} → goto ${r.goto}) but declares no max — feedback budget required (ADR-007)`);
      return;
    }
    // 环内节点 = goto 前向可达 ∩ 触发端后向可达（数据边）；出环数据边必须带 when 出口谓词
    const back = closureFrom(t, radj);
    const inCycle = new Set([...fwd].filter((n) => back.has(n)));
    for (const n of inCycle) {
      for (const m of adj.get(n) ?? []) {
        if (inCycle.has(m)) continue;
        const exitEdge = doc.edges.find((e) => e.to === m && e.from.includes(n));
        if (exitEdge !== undefined && exitEdge.when === undefined) {
          errors.push(`edge [${exitEdge.from.join(', ')}] -> ${m}: exit from feedback cycle without 'when' predicate (node '${n}' sits in the cycle closed by ${base})`);
        }
      }
    }
  });

  // ⑧ interrupts（v4，ADR-009）：数据边腿引用（路由 goto 不可挂——hasEdgeLeg 只匹配数据边）/
  // 同腿重复拒绝；词汇封闭在 parse 层；与出环 when 共存合法（求值序 when 先、gate 后）
  const seenGateLeg = new Set<string>();
  doc.interrupts.forEach((r, i) => {
    const base = `interrupts[${i}] (edge ${r.edge.from}->${r.edge.to})`;
    if (!hasEdgeLeg(r.edge.from, r.edge.to)) {
      errors.push(`${base}: no such data edge leg (interrupts attach to data edges only, ADR-009)`);
    }
    const key = `${r.edge.from}->${r.edge.to}`;
    if (seenGateLeg.has(key)) errors.push(`${base}: duplicate interrupt on this edge leg`);
    seenGateLeg.add(key);
  });

  // ⑨ retry 节点引用（max/on 形态在 parse 层校验）
  for (const node of Object.keys(doc.retry)) {
    if (!nodeNames.has(node)) errors.push(`retry: unknown node '${node}'`);
  }

  // ⑩ 环境要求本机检查（design §6.2 第五条）；daemons（v4，ADR-009 决策 8）此处同做 PATH 检查，
  // 存活探测在 run 前预检（checkDaemonsAlive——probe 是子进程调用，不进同步 loader）
  for (const [name, spec] of resolved) {
    for (const exe of [...spec.environment.requires, ...(spec.environment.daemons ?? [])]) {
      if (!checkEnv(exe)) {
        // 随包 preset 不要求 dsh 在 PATH（节点跑在发起时选的运行时上）——撞到这条多半是旧版注册表副本，给方向
        const hint =
          exe === 'dsh'
            ? '（随包 preset 已不要求 dsh 在 PATH；若从旧版升级，请重跑 dsh-orchestra presets install）'
            : '';
        errors.push(`node '${name}' (${spec.id}@${spec.version}): environment requires '${exe}' not found on PATH${hint}`);
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/** daemon 探活（可注入便于测试）：默认 `<exe> info` 退出码 0 */
export type DaemonProber = (exe: string) => Promise<boolean>;

async function probeInfo(exe: string): Promise<boolean> {
  const { execFile } = await import('node:child_process');
  return new Promise((resolve) => {
    execFile(exe, ['info'], { timeout: 5000, windowsHide: true }, (err) => resolve(!err));
  });
}

/**
 * run 前 daemon 存活预检（v4，ADR-009 决策 8）：PATH 存在 ≠ 守护进程活着——
 * 真实节点派发前 fail-fast（FAKE 路径不消费，桩不依赖宿主守护进程）。
 */
export async function checkDaemonsAlive(
  specs: readonly NodeSpec[],
  probe: DaemonProber = probeInfo,
): Promise<string | null> {
  const seen = new Set<string>();
  for (const spec of specs) {
    for (const exe of spec.environment.daemons ?? []) {
      if (seen.has(exe)) continue;
      seen.add(exe);
      if (!(await probe(exe))) {
        return `environment daemons '${exe}' not alive ('${exe} info' failed) — 启动守护进程后重试`;
      }
    }
  }
  return null;
}
