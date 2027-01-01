/**
 * M24 裁决依据面（D-14，design §7.5）：验证结论上浮的纯读收集——零新机制、零事件、零状态。
 * verdict 比特取自 contract_checked 事件（v2 起路由推导源，不重读制品求值）；
 * summary 全文从登记树 verdict 制品 git show 读（不变量 5：制品内容不走事件流）；
 * 载体定位 = 图数据反查（verdictOutputOf 查表 + 冻结图 spec，零硬编码节点名）；
 * 图不可回读（显式路径图 / preset 缺失）→ null 诚实缺席，不猜测。
 */
import { fold, type FoldState } from '../events/fold.ts';
import { loadGraph } from '../graph/loader.ts';
import { parseGraph } from '../graph/schema.ts';
import { resolveGraphFile, registeredGraphDir, builtinGraphDir } from '../graph/resolve.ts';
import { verdictCarrierOf, verdictOutputOf } from '../scheduler/routing.ts';
import { graphNodeHashes } from '../graph/revision.ts';
import { currentRevision, graphAdoptionPending, instanceCompatible, revisionHashes } from '../scheduler/revision.ts';
import { artifactsRef } from '../repo/refs.ts';
import { readGraphVersionText } from '../repo/graphs.ts';
import { gitBuffer } from '../repo/git.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { basename } from 'node:path';
import { readFileSync } from 'node:fs';
import type { Envelope } from '../events/types.ts';
import { parseVerdictEvidence, type VerdictEvidence } from './evidence.ts';

export interface InstVerdict extends VerdictEvidence {
  inst: string;
  node: string;
  verdict: 'green' | 'red';
  /** 登记树制品路径（证据入口，前端直达制品查看器）；载体非 file 信道 = 空串（理论不可达，静态验证强制 file） */
  path: string;
  /** summary 原文（tester 契约：一句话结论，red 时失败要点）；制品不可读 = null */
  summary: string | null;
}

/** run 图文本回读：最新图存档 → 采纳图制品 → 注册图/内置图；指定历史修订时只读存档。 */
export async function runGraphText(opts: {
  repoDir: string;
  runId: string;
  events: Envelope[];
  home: string;
  rev?: number;
}): Promise<{ text: string; source: 'archive' | 'adopted' | 'registered' | 'builtin'; rev?: number } | null> {
  const { repoDir, runId, events, home, rev } = opts;
  const state = fold(events);
  const archived = await readGraphVersionText(repoDir, runId, rev ?? currentRevision(state));
  if (archived !== null) {
    // 当前修订的读面与续跑同一判定：采纳事件未落的窗口内回到规划图；指定历史修订只读存档。
    let adoptionPending = false;
    if (rev === undefined) {
      try {
        const doc = parseGraph(archived.text);
        adoptionPending = graphAdoptionPending(state, {
          rev: archived.rev,
          graphId: `${doc.name}@${doc.version}`,
          nodeNames: Object.keys(doc.nodes),
        });
      } catch {
        adoptionPending = false;
      }
    }
    if (!adoptionPending) return { text: archived.text, source: 'archive', rev: archived.rev };
  }
  if (rev !== undefined) return null;
  if (state.adopted) {
    const text = await gitBuffer(['show', `${artifactsRef(runId)}:${state.adopted.path}`], { gitDir: repoDir })
      .then((buf) => new TextDecoder().decode(buf))
      .catch(() => null);
    if (text !== null) return { text, source: 'adopted' };
  }
  try {
    const hit = resolveGraphFile(state.run?.graph ?? '?', [
      { dir: registeredGraphDir(home), source: 'registered' },
      { dir: builtinGraphDir(), source: 'builtin' },
    ]);
    return { text: readFileSync(hit.file, 'utf8'), source: hit.source };
  } catch {
    return null;
  }
}

export async function runGraphNodeNames(
  opts: Parameters<typeof runGraphText>[0], state: FoldState,
): Promise<string[] | undefined> {
  if (state.terminal && [...state.insts.values()].some(inst => inst.runtime !== undefined)) return undefined;
  const hashes = revisionHashes(state, currentRevision(state));
  if (hashes !== undefined) return Object.keys(hashes);
  const hit = await runGraphText(opts);
  if (hit === null) return undefined;
  try {
    return Object.keys(parseGraph(hit.text).nodes);
  } catch {
    return undefined;
  }
}

export async function collectVerdicts(opts: {
  repoDir: string;
  runId: string;
  events: Envelope[];
  graphText: string | null;
  presetsDir: string;
}): Promise<InstVerdict[] | null> {
  const { repoDir, runId, events, graphText, presetsDir } = opts;
  if (graphText === null) return null;
  let g;
  try {
    // 回读已登记的制品不执行节点，当前 PATH 上的工具不影响历史结论。
    g = loadGraph(graphText, loadRegistry(presetsDir), { checkEnv: () => true });
  } catch {
    return null; // preset 卸载/版本漂移/图文本坏 → 冻结不可复现，诚实缺席
  }
  const state = fold(events);
  const hashes = graphNodeHashes(g);
  const ref = artifactsRef(runId);

  /** 登记树 verdict 制品 → summary + 验证证据（ADR-027）；不可读 / 坏 JSON = 诚实缺席 */
  const readReport = async (path: string): Promise<{ summary: string | null; verdict: 'green' | 'red' | null } & VerdictEvidence> => {
    const out: { summary: string | null; verdict: 'green' | 'red' | null } & VerdictEvidence = { summary: null, verdict: null };
    if (path === '') return out;
    await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir })
      .then((buf) => {
        const parsed = JSON.parse(new TextDecoder().decode(buf)) as { summary?: unknown; verdict?: unknown };
        out.summary = typeof parsed.summary === 'string' ? parsed.summary : null;
        out.verdict = parsed.verdict === 'green' || parsed.verdict === 'red' ? parsed.verdict : null;
        // checks / reservations / unverified 同一份制品里上浮，坏形字段宽容缺席
        Object.assign(out, parseVerdictEvidence(parsed));
      })
      .catch(() => undefined);
    return out;
  };

  const out: InstVerdict[] = [];
  const seen = new Set<string>();
  // ① 路由型载体（D-14）：verdict 比特取自 contract_checked 事件——v2 起路由推导源，不重读制品求值
  for (const ev of events) {
    if (ev.type !== 'contract_checked' || ev.verdict === undefined) continue;
    const s = state.insts.get(ev.inst);
    if (s === undefined || !instanceCompatible(state, s, hashes)) continue;
    const node = g.nodes.find((n) => n.name === s.node);
    const carrier = node !== undefined ? verdictOutputOf(g, node) : null;
    if (s === undefined || node === undefined || carrier === null) continue;
    const o = node.spec.outputs[carrier];
    // 登记树条目 = <inst>/<输出声明路径的 basename>（loop.ts 登记时的拼法，design §8.3 实例命名空间）
    const rel = o !== undefined && o.channel === 'file' && o.path !== undefined ? basename(o.path) : undefined;
    const path = rel !== undefined ? `${ev.inst}/${rel}` : '';
    const { verdict: _artifact, ...report } = await readReport(path);
    out.push({ inst: ev.inst, node: s.node, verdict: ev.verdict, path, ...report });
    seen.add(ev.inst);
  }
  // ② 单发验证形态（ADR-026）：无 verdict 路由 → 运行时不解析 verdict（事件里没有结论比特），
  //    结论是制品事实——从登记树读 test-report 的 verdict / summary / 证据（不执法，只呈现）。
  //    载体按类型流回查：produces 含 test-report 的节点即验证节点；生产者的 test-report 只是伴随输出
  for (const [inst, s] of state.insts) {
    if (seen.has(inst) || s.phase !== 'succeeded' || !instanceCompatible(state, s, hashes)) continue;
    const node = g.nodes.find((n) => n.name === s.node);
    if (node === undefined || verdictOutputOf(g, node) !== null) continue; // 路由型载体已在上面入列
    const carrier = verdictCarrierOf(g, node);
    const o = carrier !== null ? node.spec.outputs[carrier] : undefined;
    if (carrier === null || o === undefined || o.channel !== 'file' || o.path === undefined) continue;
    const path = `${inst}/${basename(o.path)}`;
    const report = await readReport(path);
    if (report.verdict === null) continue;
    out.push({ inst, node: s.node, verdict: report.verdict, path, summary: report.summary, ...parseVerdictEvidence(report) });
  }
  return out;
}

/** 组合入口（web detail 与 CLI/web report 同一数据路径）：图文本解析 + 收集 */
export async function collectRunVerdicts(opts: {
  repoDir: string;
  runId: string;
  events: Envelope[];
  home: string;
  presetsDir: string;
}): Promise<InstVerdict[] | null> {
  const hit = await runGraphText(opts);
  return collectVerdicts({
    repoDir: opts.repoDir,
    runId: opts.runId,
    events: opts.events,
    graphText: hit?.text ?? null,
    presetsDir: opts.presetsDir,
  });
}
