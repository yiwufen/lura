/**
 * M24 裁决依据面（D-14，design §7.5）：验证结论上浮的纯读收集——零新机制、零事件、零状态。
 * verdict 比特取自 contract_checked 事件（v2 起路由推导源，不重读制品求值）；
 * summary 全文从登记树 verdict 制品 git show 读（不变量 5：制品内容不走事件流）；
 * 载体定位 = 图数据反查（verdictOutputOf 查表 + 冻结图 spec，零硬编码节点名）；
 * 图不可回读（显式路径图 / preset 缺失）→ null 诚实缺席，不猜测。
 */
import { fold } from '../events/fold.ts';
import { loadGraph } from '../graph/loader.ts';
import { resolveGraphFile, registeredGraphDir, builtinGraphDir } from '../graph/resolve.ts';
import { verdictOutputOf } from '../scheduler/routing.ts';
import { artifactsRef } from '../repo/refs.ts';
import { gitBuffer } from '../repo/git.ts';
import { loadRegistry } from '../nodespec/registry.ts';
import { basename } from 'node:path';
import { readFileSync } from 'node:fs';
import type { Envelope } from '../events/types.ts';

export interface InstVerdict {
  inst: string;
  node: string;
  verdict: 'green' | 'red';
  /** 登记树制品路径（证据入口，前端直达制品查看器）；载体非 file 信道 = 空串（理论不可达，静态验证强制 file） */
  path: string;
  /** summary 原文（tester 契约：一句话结论，red 时失败要点）；制品不可读 = null */
  summary: string | null;
}

/** run 图文本三形态解析（与 web /graph 端点同序：采纳图制品 → 注册图 → 内置图）；全不可得 = null */
export async function runGraphText(opts: {
  repoDir: string;
  runId: string;
  events: Envelope[];
  home: string;
}): Promise<{ text: string; source: 'adopted' | 'registered' | 'builtin' } | null> {
  const { repoDir, runId, events, home } = opts;
  const state = fold(events);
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
    g = loadGraph(graphText, loadRegistry(presetsDir));
  } catch {
    return null; // preset 卸载/版本漂移/图文本坏 → 冻结不可复现，诚实缺席
  }
  const state = fold(events);
  const ref = artifactsRef(runId);
  const out: InstVerdict[] = [];
  for (const ev of events) {
    if (ev.type !== 'contract_checked' || ev.verdict === undefined) continue;
    const s = state.insts.get(ev.inst);
    if (s === undefined) continue;
    const node = g.nodes.find((n) => n.name === s.node);
    if (node === undefined) continue;
    const carrier = verdictOutputOf(g, node);
    if (carrier === null) continue;
    const o = node.spec.outputs[carrier];
    // 登记树条目 = <inst>/<输出声明路径的 basename>（loop.ts 登记时的拼法，design §8.3 实例命名空间）
    const rel = o !== undefined && o.channel === 'file' && o.path !== undefined ? basename(o.path) : undefined;
    const path = rel !== undefined ? `${ev.inst}/${rel}` : '';
    let summary: string | null = null;
    if (path !== '') {
      summary = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir })
        .then((buf) => {
          const parsed = JSON.parse(new TextDecoder().decode(buf)) as { summary?: unknown };
          return typeof parsed.summary === 'string' ? parsed.summary : null;
        })
        .catch(() => null);
    }
    out.push({ inst: ev.inst, node: s.node, verdict: ev.verdict, path, summary });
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
