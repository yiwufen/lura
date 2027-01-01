import { summarizeUsage, unrecordedModel, usageBreakdownLines } from './usage.ts';
import { runRuntimes } from './reconcile.ts';
import { runGraphNodeNames } from './verdicts.ts';
/**
 * T4.3 交付报告 / 失败归因可读化（design §7.5、§10.5）：
 * 纯读侧——事件明细 + fold 汇总 + 制品树 ls-tree，零新机制、零状态写入。
 * 交付态给 mainline/制品/验证/路由证据；失败态给归因链（节点、第几次尝试、
 * kind、缺失明细、重试耗尽与否、诚实地板 why）。
 */
import { fold } from '../events/fold.ts';
import { artifactsRef } from '../repo/refs.ts';
import { lsArtifacts, sortArtifactsByInst } from '../repo/artifacts/materialize.ts';
import { gitBuffer } from '../repo/git.ts';
import { fmtTokens } from '../scheduler/nodeevents.ts';
import { reopenTargets } from '../scheduler/reopen.ts';
import { currentRevision, instanceRevision, revisionHashes, revisionRelevant } from '../scheduler/revision.ts';
import { basename } from 'node:path';
import type { Envelope } from '../events/types.ts';
import type { InstVerdict } from './verdicts.ts';
import { APPROACH_SECTIONS, SPEC_SECTIONS, fixedSection } from './sections.ts';
import { evidenceRows } from './evidence.ts';

type ExitedEv = Extract<Envelope, { type: 'exited' }>;
type ContractEv = Extract<Envelope, { type: 'contract_checked' }>;
type RegisteredEv = Extract<Envelope, { type: 'registered' }>;
type FailedEv = Extract<Envelope, { type: 'attempt_failed' }>;

interface InstEvents {
  exited?: ExitedEv;
  contract?: ContractEv;
  registered?: RegisteredEv;
  failed?: FailedEv;
}

function short(sha: string | undefined): string {
  return sha ? sha.slice(0, 10) : '';
}

async function readMeta(
  repoDir: string,
  ref: string,
  path: string,
): Promise<{ preset?: string; inputs?: string[] } | null> {
  try {
    const buf = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir });
    return JSON.parse(new TextDecoder().decode(buf)) as { preset?: string; inputs?: string[] };
  } catch {
    return null;
  }
}

/** composer 决策记录（ADR-010 唯一审计锚点，presets/composer spec 定 schema）；读侧容忍缺失/坏 JSON */
interface RoutingDecision {
  form?: string;
  graph?: string;
  rationale?: Record<string, string>;
  rejected?: { form?: string; why?: string }[];
}

async function readDecision(repoDir: string, ref: string, path: string): Promise<RoutingDecision | null> {
  try {
    const buf = await gitBuffer(['show', `${ref}:${path}`], { gitDir: repoDir });
    return JSON.parse(new TextDecoder().decode(buf)) as RoutingDecision;
  } catch {
    return null;
  }
}

export async function buildRunReport(opts: {
  repoDir: string;
  runId: string;
  events: Envelope[];
  /** 重跑建议命令里的项目名（cmdReport 传入；缺省时建议省略 --project 段） */
  slug?: string;
  home?: string;
  /** 验证结论（D-14 裁决依据面）：调用方经 collectRunVerdicts 纯读收集后传入，报告只渲染；null = 图不可回读诚实缺席 */
  verdicts?: InstVerdict[] | null;
}): Promise<string> {
  const { repoDir, runId, events } = opts;
  const state = fold(events);
  const nodes = opts.home === undefined ? undefined : await runGraphNodeNames({ repoDir, runId, events, home: opts.home }, state);
  const runtimes = runRuntimes(state, events, nodes);
  const out: string[] = [];
  const ref = artifactsRef(runId);

  const byInst = new Map<string, InstEvents>();
  for (const ev of events) {
    if (!('inst' in ev) || ev.inst === undefined) continue;
    const rec = byInst.get(ev.inst) ?? {};
    if (ev.type === 'exited') rec.exited = ev;
    else if (ev.type === 'contract_checked') rec.contract = ev;
    else if (ev.type === 'registered') rec.registered = ev;
    else if (ev.type === 'attempt_failed') rec.failed = ev;
    byInst.set(ev.inst, rec);
  }

  // ── 头部：任务 / 图 / 状态 / mainline / 时长
  const t0 = events.length > 0 ? new Date(events[0]!.t).getTime() : 0;
  const t1 = events.length > 0 ? new Date(events[events.length - 1]!.t).getTime() : 0;
  const wall = t1 - t0 > 0 ? `${Math.round((t1 - t0) / 1000)}s` : '-';
  const status = state.terminal?.status ?? state.run?.status ?? 'unknown';
  out.push(`交付报告 · run ${runId}`);
  out.push(`任务：${state.run?.task ?? '(未记录)'}`);
  out.push(
    `图：${state.run?.graph ?? '?'}    修订：r${currentRevision(state)}    运行时：${runtimes.join('+')}    状态：${status}    总时长：${wall}`,
  );
  for (const revision of state.graphRevisions ?? []) {
    out.push(
      `图修订：r${revision.parent} → r${revision.rev}    ${revision.graph}    ${revision.path}    来源：${revision.source}` +
        (revision.reopen === true ? '    同时重开失败 run' : ''),
    );
  }
  // ADR-034：续命轮数与最近一次续命目标（事件日志即可见，零新增状态）
  const reopened = events.filter((ev): ev is Extract<Envelope, { type: 'run_reopened' }> => ev.type === 'run_reopened');
  if (reopened.length > 0) {
    out.push(`继续执行：${reopened.length} 轮（最近一次 ${reopened[reopened.length - 1]!.inst}）`);
  }
  // v5 两段式（ADR-010）：run 图身份经 graph_adopted 切换——compose 阶段与采纳来源在此可见；
  // 决策记录（唯一审计锚点）从登记树读制品渲染——理由走文件不走事件（指针纪律）
  let decision: RoutingDecision | null = null;
  if (state.adopted) {
    out.push(`图采纳：${state.adopted.inst} 登记的图制品（${state.adopted.path}）→ ${state.adopted.graph}`);
    decision = await readDecision(repoDir, ref, `${state.adopted.inst}/routing-decision.json`);
    if (decision) {
      out.push(`路由决策（${state.adopted.inst}/routing-decision.json）：`);
      out.push(`  选中形态：${decision.form ?? '?'}${decision.graph !== undefined ? ` → ${decision.graph}` : ''}`);
      for (const [dim, why] of Object.entries(decision.rationale ?? {})) {
        out.push(`  理由·${dim}：${why}`);
      }
      for (const r of decision.rejected ?? []) {
        out.push(`  否决：${r.form ?? '?'}——${r.why ?? '?'}`);
      }
    }
  }
  if (state.terminal?.mainline) out.push(`mainline：${state.terminal.mainline}`);

  // 读面按实际流程顺序（node_ready 派发序）排列：ls-tree 恒按路径字母序，对用户不可读
  const items = sortArtifactsByInst(await lsArtifacts(repoDir, ref).catch(() => []), state.insts.keys());

  // ── 规格对账（ADR-027）：规格制品的任务原文对账表与歧义假设两节原文——判据是否忠于任务原文。
  //    需求制品登记后即可读（实现开始前发车方据此判断要不要停），终态后收车人也读它；标题缺席不出现
  const specs = items.filter((it) => !it.path.startsWith('.meta/') && basename(it.path) === 'spec.md');
  let specShown = false;
  for (const sp of specs) {
    const text = await gitBuffer(['show', `${ref}:${sp.path}`], { gitDir: repoDir })
      .then((buf) => new TextDecoder().decode(buf))
      .catch(() => '');
    const bodies: { name: string; body: string }[] = [];
    for (const name of SPEC_SECTIONS) {
      const body = fixedSection(text, name);
      if (body !== null) bodies.push({ name, body });
    }
    if (bodies.length === 0) continue;
    if (!specShown) {
      out.push(`── 规格对账（${sp.path}）──`);
      specShown = true;
    }
    for (const { name, body } of bodies) {
      out.push(`  ${name}：`);
      for (const line of (body.length > 0 ? body : '（空）').split('\n')) out.push(`    ${line}`);
    }
  }
  if (specShown) out.push('');
  // ── 解决思路（design §13.1 2026-11-12 思路制品增补）：生产者 approach 制品按统一文件名
  //    从登记树上浮——零图反查零硬编码节点名（图不可回读亦有效）；首行摘要 = 全链唯一格式硬约定
  const approaches = items.filter((it) => !it.path.startsWith('.meta/') && basename(it.path) === 'approach.md');
  if (approaches.length > 0) {
    out.push('── 解决思路 ──');
    for (const a of approaches) {
      const inst = a.path.split('/')[0]!;
      const node = state.insts.get(inst)?.node ?? '?';
      const text = await gitBuffer(['show', `${ref}:${a.path}`], { gitDir: repoDir })
        .then((buf) => new TextDecoder().decode(buf))
        .catch(() => '');
      const head = (text.split('\n').find((l) => l.trim() !== '') ?? '').replace(/^#+\s*/, '').trim();
      out.push(`  ${node} ${inst}：${head || '(首行不可读)'}`);
      out.push(`    全文：${a.path}`);
      // 两节原文上浮（ADR-027）：裁决者据此判断「是否建对了东西」——tester 按设计拦不住的那一类；
      // 标题缺席（旧制品 / 角色不写该节）不出现
      for (const name of APPROACH_SECTIONS) {
        const body = fixedSection(text, name);
        if (body === null) continue;
        out.push(`    ${name}：`);
        for (const line of (body.length > 0 ? body : '（空）').split('\n')) out.push(`      ${line}`);
      }
    }
    out.push('');
  }
  // ── 验证结论（D-14 裁决依据面）：合入决策的信任支点，置于报告头部——
  //    verdict 比特来自事件，summary 全文来自登记树 verdict 制品（collectRunVerdicts 纯读）
  if (opts.verdicts !== undefined && opts.verdicts !== null && opts.verdicts.length > 0) {
    out.push('── 验证结论 ──');
    for (const v of opts.verdicts) {
      const sum = v.summary !== null ? `——${v.summary}` : '';
      out.push(`  ${v.node} ${v.inst} ${v.verdict}${sum}`);
      // 验证证据上浮（ADR-027）：逐条验收计数 + 失败明细 + 保留项（报而不红）+ 未验证项；
      // 行的取舍在 evidenceRows 单点（web 节点卡同一份判定），没有证据（旧制品）不出空行
      let open = '';
      for (const row of evidenceRows(v)) {
        const heading = row.kind === 'reservation' ? '保留项（报而不红）：' : row.kind === 'unverified' ? '未验证项：' : '';
        if (heading !== '' && open !== heading) {
          out.push(`    ${heading}`);
          open = heading;
        }
        out.push(row.kind === 'count' ? `    ${row.text}` : row.kind === 'fail' ? `      ✗ ${row.text}` : `      - ${row.text}`);
      }
    }
  }
  out.push('');

  // ── 节点时间线：每节点逐 attempt（成功 = 制品与耗时；失败 = kind 与缺失明细）
  // fanout 实例行带实例名轨标识（多轨同 attempt 失败行否则不可区分）
  out.push('── 节点时间线 ──');
  const revTag = (rev: number): string => (state.graphRevisions?.length ?? 0) > 0 ? `[r${rev}] ` : '';
  for (const [node, fact] of state.nodeFacts) {
    const insts = [...state.insts.entries()]
      .filter(([, s]) => s.node === node)
      .sort((a, b) => a[1].attempt - b[1].attempt);
    // fanout 节点的并行轨各是一次尝试：按实例计，不把轨数说成「次尝试」
    const tracks = insts.filter(([, s]) => s.slot !== undefined).length;
    const maxAttempt = insts.reduce((m, [, s]) => Math.max(m, s.attempt), 0);
    const label =
      tracks > 0 ? `${insts.length} 个并行实例${maxAttempt > 1 ? `，单轨最多 ${maxAttempt} 次尝试` : ''}` : `${fact.attempts} 次尝试`;
    out.push(`${node}（${label}）`);
    for (const [inst, s] of insts) {
      const rec = byInst.get(inst) ?? {};
      const track = s.slot !== undefined ? `${inst} ` : '';
      const dispatch = s.runtime ? ` [${s.runtime} · ${s.model ?? unrecordedModel}]` : '';
      if (s.phase === 'succeeded' && rec.registered) {
        const files = rec.registered.blobs.map((b) => b.p).join('、');
        const secs = rec.exited ? `${rec.exited.wall_s}s` : '-';
        const usage = s.usage ? `  用量 ${fmtTokens(s.usage.tokens)}` : '';
        out.push(`  ${revTag(instanceRevision(s))}${track}#${s.attempt} ✓ 交付 ${secs}${usage}  制品：${files || '(git 信道，分支上)'}${dispatch}`);
      } else if (rec.failed) {
        const missing = rec.contract && !rec.contract.ok ? `缺失：${rec.contract.missing.join('；')}` : '';
        const plugin =
          rec.exited?.detail?.reason !== undefined
            ? `；插件 reason=${rec.exited.detail.reason}${rec.exited.detail.message !== undefined ? `：${rec.exited.detail.message}` : ''}`
            : '';
        out.push(`  ${revTag(instanceRevision(s))}${track}#${s.attempt} ✗ ${rec.failed.kind}${missing ? `（${missing}）` : ''}${plugin}${rec.failed.retry ? '（已安排重试）' : ''}${dispatch}`);
      } else if (s.phase === 'running') {
        const usage = s.usage ? `（实时用量 ${fmtTokens(s.usage.tokens)}）` : '';
        out.push(`  ${revTag(instanceRevision(s))}${track}#${s.attempt} … 在跑${usage}（supervisor 中断后未收敛，resume 可续跑）${dispatch}`);
      } else {
        out.push(`  ${revTag(instanceRevision(s))}${track}#${s.attempt} ${s.phase}${dispatch}`);
      }
    }
  }
  out.push('');

  // ── 制品树 + 溯源：tip 的 ls-tree；.meta 展开生产者与输入指针（搬运工写的，非生产者自述）
  if (items.length > 0) {
    out.push(`── 制品树（${ref}）──`);
    for (const it of items) {
      if (it.path.startsWith('.meta/')) continue;
      out.push(`  ${it.path}  ${short(it.sha)}`);
      const inst = it.path.split('/')[0];
      const meta = await readMeta(repoDir, ref, `.meta/${inst}.json`);
      if (meta) {
        out.push(`    溯源：${meta.preset ?? '?'}${meta.inputs && meta.inputs.length > 0 ? ` · 输入：${meta.inputs.join('、')}` : ' · 无上游输入'}`);
      }
    }
    out.push('');
  }

  // ── token 成本汇总（增强模式，v1.5）：node_usage 推导的累计口径
  const usage = summarizeUsage(state.insts.values(), state.run?.runtime ?? 'dsh');
  if (usage.covered > 0) {
    out.push('── token 成本（节点代理协议上报）──');
    out.push(`  合计 ${usage.total}  覆盖 ${usage.covered}/${usage.of} 实例`);
    out.push(...usageBreakdownLines(usage), '');
  }

  // ── 验证与路由：verdict 红 = 路由事实不是失败（design §10.4）
  if (state.routes.length > 0) {
    out.push('── 路由记录 ──');
    for (const r of state.routes) {
      out.push(`  ${r.from} → ${r.to}（on: ${r.on}，携 ${r.with.join('、')}）`);
    }
    out.push('');
  }

  // ── 失败归因（failed）：终态 why 为纲，逐失败 attempt 列证据
  if (state.terminal?.status === 'failed') {
    out.push('── 失败归因 ──');
    const currentHashes = revisionHashes(state, currentRevision(state));
    out.push(`  ${state.terminal.why}`);
    for (const [inst, rec] of byInst) {
      if (!rec.failed) continue;
      const s = state.insts.get(inst);
      if (s !== undefined && currentHashes !== undefined && !revisionRelevant(state, s, currentHashes)) continue;
      const missing = rec.contract && !rec.contract.ok ? `；缺失：${rec.contract.missing.join('；')}` : '';
      out.push(`  ${inst}（${s?.node ?? '?'} 第 ${s?.attempt ?? '?'} 次）：${rec.failed.kind}${missing}${rec.failed.retry ? '（已安排重试）' : ''}`);
    }
    // 续命建议（ADR-034）：与 resume --retry 同一目标选择（reopen.ts）——有可续目标才建议，规划拒绝等不给
    if (reopenTargets(state).length > 0) {
      const cmd = `lura resume ${opts.slug !== undefined ? `--project ${opts.slug} ` : ''}--run ${runId} --retry`;
      out.push(`  继续执行：${cmd}（保留已完成节点，从失败处追加一次尝试）`);
    }
    if (reopenTargets(state).length === 0) {
      const cmd = `lura resume ${opts.slug !== undefined ? `--project ${opts.slug} ` : ''}--run ${runId} --graph <name|path> --retry`;
      out.push(`  调整后继续：${cmd}（failed run 改图必须同时带 --retry；语义未变的成功节点会复用）`);
    }
    // 重跑建议（T18.2，ADR-010 决策 4 + D-9）：升级边默认不产、M17 对账复用挂起——
    // composer 选中单节点图后终态失败，显式图重跑是误路由唯一补救
    if (state.adopted && decision?.form === 'single-node') {
      // 带上该 run 实际用的运行时：Codex/Antigravity-only 用户照抄建议不再回落到缺省 dsh 而 ENOENT
      const runtimeArg = state.run?.runtime && state.run.runtime !== 'dsh' ? ` --runtime ${state.run.runtime}` : '';
      const cmd = `lura run ${opts.slug !== undefined ? `--project ${opts.slug} ` : ''}--task "${state.run?.task ?? ''}" --graph dev-flow${runtimeArg}`;
      out.push(`  重跑建议：单节点图诚实失败（无升级边、无对账复用）——误路由唯一补救 = 以显式图重跑：${cmd}`);
    }
    out.push('');
  }

  // ── 中断态提示：在跑或中断未收敛的 attempt（fold 不区分二者，resume 可处置中断态）
  if (!state.terminal && state.orphans.length > 0) {
    out.push(`run 未终态，${state.orphans.length} 个 attempt 在跑未收敛：${state.orphans.join('、')}`);
    out.push(`若 supervisor 已退出：resume --run ${runId} 可续跑`);
  }

  return out.join('\n');
}
