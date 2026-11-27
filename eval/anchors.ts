/**
 * 锚点（ADR-028 决策 3）：真实任务 + 全部交付 + 用户裁决。对真实 home 与源仓一律只读。
 *
 * 通道 A 自动推断只出提案（inferred）；真值只来自用户确认（通道 B）。自动推断推得出验收、
 * 推不出缺陷——负裁决只能靠通道 B，所以 list --pending 恒列两张待办。
 *
 * 锚点库布局（默认仓库外）：
 *   <store>/<anchor-id>/anchor.yml               派生：仓库、任务书、档位、版本
 *                    deliveries.jsonl            派生：每次 run 一行
 *                    verdicts.inferred.jsonl     派生：通道 A 的提案，重建即覆盖
 *                    verdicts.confirmed.jsonl    用户所有：追加式，重建不动
 *   <store>/prefill.jsonl                        可选：外部已知裁决的预填（出处随行记录）
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { parse, stringify } from 'yaml';
import { gitTry } from './git.ts';
import { readEventLog, type RunFacts, type RunStatus, type UsageRaw } from './reader.ts';
import { eventsDir, mirrorDir } from './refs.ts';

export type Action = 'merged-as-is' | 'merged-after-fix' | 'rerun' | 'discarded' | 'not-delivered' | 'unknown';
export type Met = 'yes' | 'partial' | 'no' | 'unknown';

export const ACTIONS: readonly Action[] = ['merged-as-is', 'merged-after-fix', 'rerun', 'discarded', 'not-delivered', 'unknown'];
export const METS: readonly Met[] = ['yes', 'partial', 'no', 'unknown'];

/** 缺陷类别闭集：报出有样本的类，并列出未覆盖的类 */
export const DEFECT_CATEGORIES: readonly string[] = [
  'requirement-gap',
  'regression',
  'edge-case',
  'build-break',
  'test-hollow',
  'scope',
  'performance',
  'style-maintainability',
  'process',
  'other',
];

export interface Delivery {
  run: string;
  project: string;
  task: string;
  graph: string | null;
  status: RunStatus | null;
  base: string | null;
  mainline: string | null;
  /** 节点 → preset@版本（制品树 .meta，运行时写的溯源） */
  presets: Record<string, string>;
  tokens: { folded: number; raw: UsageRaw } | null;
  wallS: number;
  redLoops: number;
  /** 事件日志的修改时间（ISO）：run 之间的先后 */
  at: string;
  source: 'real' | 'm37' | 'probe' | 'replay';
}

/** 扫描期临时字段：建档后不落盘 */
export type ScannedDelivery = Delivery & {
  identity: string | null;
  mirror: string;
  origin: string | null;
  sourcePath: string | null;
  /** 回访用的过程事实：没到终态、黑盒模式、各次过程失败 */
  nonterminal: boolean;
  enhanced: boolean;
  failures: { inst: string; kind: string; retry: boolean }[];
};

export interface Defect {
  category: string;
  note: string;
}

export interface Verdict {
  run: string;
  requirementMet: Met;
  defects: Defect[];
  action: Action;
  /** 合并提交的作者；快进 / squash 合并时不可知 */
  mergedBy: string | null;
  /** 手修后合并时，mainline 之后、合并之前的提交改动的文件 */
  handFix: string[];
  origin: 'inferred' | 'confirmed';
  by: string | null;
  at: string;
  note: string | null;
  /** 裁决出处（实录节号、预填文件等） */
  source: string | null;
}

export interface EnvProbe {
  /** static = 只看静态信号（锁文件、脚本、workspace）；真装配留到回放前 */
  kind: 'static';
  ecosystem: 'node' | 'python' | 'go' | 'rust' | 'unknown';
  lockfile: boolean;
  testScript: string | null;
  buildScript: string | null;
  typecheckScript: string | null;
  workspaces: boolean;
  reproducible: 'likely' | 'uncertain' | 'unlikely';
  signals: string[];
}

export type Tier = 'L0' | 'L1' | 'L2';

export interface Anchor {
  id: string;
  repo: { identity: string | null; origin: string | null; sources: string[] };
  task: string;
  deliveries: Delivery[];
  verdicts: Verdict[];
  tier: Tier;
  env: EnvProbe | null;
  version: number;
}

export const DEFAULT_ANCHOR_STORE = join(homedir(), '.dsh-orchestra-eval', 'anchors');

/** `https://github.com/x/y.git`、`git@github.com:x/y.git` → `github.com/x/y` */
export function normalizeOrigin(url: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim().replace(/\.git\/?$/, '').replace(/\/+$/, '');
  const ssh = /^git@([^:]+):(.+)$/.exec(trimmed);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  return trimmed.replace(/^[a-z]+:\/\//i, '').replace(/^[^/@]+@/, '');
}

/**
 * 仓库身份：镜像的 remote 是源仓的本地路径时，取源仓自己的 origin——本地路径不是身份，
 * 同仓的多个 clone 才能归并。源仓的 origin 若还是本地路径（从本地 clone 出来的实验副本），
 * 继续上溯，最多三层；到头顶多是本地路径时身份为 null。
 */
export async function repoIdentity(mirror: string, override?: string | null): Promise<{ identity: string | null; origin: string | null; source: string | null }> {
  if (override) return { identity: normalizeOrigin(override), origin: override, source: null };
  let remote: string | null = (await gitTry(['config', '--get', 'remote.origin.url'], { gitDir: mirror }))?.trim() ?? null;
  if (!remote) return { identity: null, origin: null, source: null };
  const first = remote;
  for (let hop = 0; hop < 3 && remote && existsSync(remote); hop++) {
    // 显式标注：remote 的收窄依赖上一次迭代赋的 next，next 又依赖 remote——不标就成环
    const next: string | undefined = (await gitTry(['remote', 'get-url', 'origin'], { cwd: remote }))?.trim();
    // 链到顶（这个副本没有 origin）：停在最后一环，不清空
    if (!next || next === remote) break;
    remote = next;
  }
  if (!remote) return { identity: null, origin: null, source: first };
  return { identity: existsSync(remote) ? null : normalizeOrigin(remote), origin: remote, source: first };
}

export function taskKey(task: string): string {
  return createHash('sha1').update(task.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
}

export function anchorId(identity: string | null, mirror: string, task: string): string {
  const repo = identity ? identity.replace(/\//g, '--') : `local--${createHash('sha1').update(mirror).digest('hex').slice(0, 8)}`;
  return `${repo}--${taskKey(task)}`;
}

async function readPresets(mirror: string, run: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const names = (await gitTry(['ls-tree', '-r', '--name-only', `refs/run/${run}/artifacts`, '.meta/'], { gitDir: mirror })) ?? '';
  for (const path of names.split('\n').filter((p) => p.startsWith('.meta/') && p.endsWith('.json'))) {
    const text = await gitTry(['show', `refs/run/${run}/artifacts:${path}`], { gitDir: mirror });
    if (text === null) continue;
    try {
      const meta = JSON.parse(text) as { node?: unknown; preset?: unknown };
      if (typeof meta.node === 'string' && typeof meta.preset === 'string') out[meta.node] = meta.preset;
    } catch {
      // 坏的溯源文件：该节点的版本不猜
    }
  }
  return out;
}

export interface Landing {
  action: Action;
  mergedBy: string | null;
  handFix: string[];
}

/**
 * 从源仓 git 历史推断处置。树相同才算原样合并——提交可以不同（rebase、squash），
 * 树不同就意味着合并前有人动过。
 */
export async function inferLanding(opts: { mirror: string; mainline: string | null; status: RunStatus | null; laterSameTask: boolean }): Promise<Landing> {
  const unknown: Landing = { action: 'unknown', mergedBy: null, handFix: [] };
  if (opts.status === 'failed') return { action: 'not-delivered', mergedBy: null, handFix: [] };
  if (opts.status !== 'delivered' || !opts.mainline) return unknown;
  const { source } = await repoIdentity(opts.mirror);
  if (!source || !existsSync(source)) return unknown;
  const cwd = source;
  const main = (await gitTry(['rev-parse', '--verify', '--quiet', 'main^{commit}'], { cwd }))
    ? 'main'
    : (await gitTry(['rev-parse', '--verify', '--quiet', 'master^{commit}'], { cwd }))
      ? 'master'
      : null;
  if (!main) return unknown;
  // merge-base --is-ancestor 是祖先时退出 0（无输出）、不是时退出 1：gitTry 只在退出 0 时返回非 null
  const landed = (await gitTry(['merge-base', '--is-ancestor', opts.mainline, main], { cwd })) !== null;
  if (!landed) return { action: opts.laterSameTask ? 'rerun' : 'discarded', mergedBy: null, handFix: [] };
  const merges = (await gitTry(['log', '--merges', '--ancestry-path', '--reverse', '--format=%H%x09%an', `${opts.mainline}..${main}`], { cwd })) ?? '';
  const first = merges.split('\n')[0];
  // 快进合入：没有合并提交
  if (!first) return { action: 'merged-as-is', mergedBy: null, handFix: [] };
  const [merge, author] = first.split('\t');
  const [deliveredTree, mergedTree] = await Promise.all([gitTry(['rev-parse', `${opts.mainline}^{tree}`], { cwd }), gitTry(['rev-parse', `${merge}^2^{tree}`], { cwd })]);
  if (deliveredTree && mergedTree && deliveredTree === mergedTree) return { action: 'merged-as-is', mergedBy: author ?? null, handFix: [] };
  const handFix = ((await gitTry(['diff', '--name-only', opts.mainline, `${merge}^2`], { cwd })) ?? '').split('\n').filter((l) => l !== '');
  return { action: 'merged-after-fix', mergedBy: author ?? null, handFix };
}

const ECOSYSTEMS: readonly [EnvProbe['ecosystem'], readonly string[], readonly string[]][] = [
  ['node', ['package.json'], ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json']],
  ['python', ['pyproject.toml', 'requirements.txt', 'setup.py'], ['uv.lock', 'poetry.lock', 'Pipfile.lock']],
  ['go', ['go.mod'], ['go.sum']],
  ['rust', ['Cargo.toml'], ['Cargo.lock']],
];

/** 环境的静态信号：锁文件、测试 / 构建 / 类型检查脚本、workspace。真装配留到回放前 */
export async function probeEnv(mirror: string, baseSha: string | null): Promise<EnvProbe | null> {
  if (!baseSha) return null;
  const entries = new Set(((await gitTry(['ls-tree', '--name-only', baseSha], { gitDir: mirror })) ?? '').split('\n').filter((l) => l !== ''));
  const signals: string[] = [];
  let ecosystem: EnvProbe['ecosystem'] = 'unknown';
  let lockfile = false;
  for (const [eco, manifests, locks] of ECOSYSTEMS) {
    if (!manifests.some((m) => entries.has(m))) continue;
    ecosystem = eco;
    const found = locks.filter((l) => entries.has(l));
    lockfile = found.length > 0;
    signals.push(...found.map((l) => `lock:${l}`));
    break;
  }
  let testScript: string | null = null;
  let buildScript: string | null = null;
  let typecheckScript: string | null = null;
  let workspaces = false;
  if (entries.has('package.json')) {
    try {
      const pkg = JSON.parse((await gitTry(['show', `${baseSha}:package.json`], { gitDir: mirror })) ?? '{}') as {
        scripts?: Record<string, string>;
        workspaces?: unknown;
      };
      testScript = pkg.scripts?.test ?? null;
      buildScript = pkg.scripts?.build ?? null;
      typecheckScript = pkg.scripts?.typecheck ?? null;
      workspaces = pkg.workspaces !== undefined;
      if (workspaces) signals.push('workspaces');
      if (!testScript) signals.push('no-test-script');
    } catch {
      signals.push('package.json 解析失败');
    }
  }
  let reproducible: EnvProbe['reproducible'] = 'unlikely';
  if (ecosystem === 'node') reproducible = lockfile && testScript && !workspaces ? 'likely' : 'uncertain';
  else if (ecosystem === 'python') reproducible = lockfile ? 'uncertain' : 'unlikely';
  else if (ecosystem !== 'unknown') reproducible = 'uncertain';
  return { kind: 'static', ecosystem, lockfile, testScript, buildScript, typecheckScript, workspaces, reproducible, signals };
}

/** 档位由环境探测与检查确认状态派生，不手填：检查已确认 = L2；环境很可能可复现 = L1；不确定或不可复现都留 L0 */
export function tierOf(env: EnvProbe | null, confirmedChecks: boolean): Tier {
  if (confirmedChecks) return 'L2';
  return env !== null && env.reproducible === 'likely' ? 'L1' : 'L0';
}

export interface ScanOptions {
  home: string;
  /** 只收图名以此开头的 run；缺省收全部真跑 */
  graphPrefix?: string | null;
  source?: Delivery['source'];
  /** 把 --fake 的 run 也收进来：仅供用 FAKE 桩搭合成使用史的测试，真实使用不带 */
  includeFake?: boolean;
  /** 强制仓库身份：镜像与源仓的 origin 链都到不了远端时（抢救出来的实验 home）由调用方给出 */
  origin?: string | null;
}

/** 扫一个 home 的全部真跑（缺省跳过 --fake），带上仓库身份 */
export async function scanDeliveries(opts: ScanOptions): Promise<ScannedDelivery[]> {
  const projectsRoot = join(opts.home, 'projects');
  const out: ScannedDelivery[] = [];
  let projects: string[] = [];
  try {
    projects = readdirSync(projectsRoot, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return out;
  }
  for (const project of projects) {
    const dir = eventsDir(opts.home, project);
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()) {
      const path = join(dir, file);
      let facts: RunFacts;
      try {
        facts = readEventLog(path);
      } catch {
        continue;
      }
      if ((!opts.includeFake && facts.fake) || !facts.runId || !facts.task) continue;
      if (opts.graphPrefix && !(facts.graph ?? '').startsWith(opts.graphPrefix)) continue;
      const mirror = mirrorDir(opts.home, project);
      const { identity, origin, source: sourcePath } = await repoIdentity(mirror, opts.origin ?? null);
      out.push({
        run: facts.runId,
        project,
        task: facts.task,
        graph: facts.graph,
        status: facts.status,
        base: facts.base,
        mainline: facts.mainlineSha,
        presets: await readPresets(mirror, facts.runId),
        tokens: facts.tokens,
        wallS: facts.nodes.reduce((s, n) => s + n.wallS, 0),
        redLoops: facts.redLoops,
        at: statSync(path).mtime.toISOString(),
        source: opts.source ?? 'real',
        identity,
        mirror,
        origin,
        sourcePath,
        nonterminal: facts.nonterminal,
        enhanced: facts.enhanced,
        failures: facts.failures,
      });
    }
  }
  return out;
}

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  const out: T[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    try {
      out.push(JSON.parse(line) as T);
    } catch {
      // 坏行跳过：追加式日志的尾部半行
    }
  }
  return out;
}

const writeJsonl = (file: string, rows: readonly unknown[]): void => writeFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));

/** 外部已知裁决的预填：出处随行记录，仍是提案，待用户确认 */
export interface Prefill {
  run: string;
  requirementMet: Met;
  defects: Defect[];
  action: Action;
  note?: string | null;
  source: string;
}

function toVerdict(d: ScannedDelivery, landing: Landing, now: string, prefill?: Prefill): Verdict {
  if (prefill) {
    return {
      run: d.run,
      requirementMet: prefill.requirementMet,
      defects: prefill.defects,
      action: prefill.action,
      mergedBy: landing.mergedBy,
      handFix: landing.handFix,
      origin: 'inferred',
      by: null,
      at: now,
      note: prefill.note ?? null,
      source: prefill.source,
    };
  }
  return {
    run: d.run,
    requirementMet: landing.action === 'merged-as-is' ? 'yes' : 'unknown',
    defects: [],
    action: landing.action,
    mergedBy: landing.mergedBy,
    handFix: landing.handFix,
    origin: 'inferred',
    by: null,
    at: now,
    // 合并是用户授权的验收（插件红线：agent 不得在明示外 merge），但依据是交付报告而非逐行审查
    note: landing.action === 'merged-as-is' ? '合并的树与 mainline 相同；依据是交付报告而非逐行审查' : null,
    source: null,
  };
}

interface AnchorMeta {
  id: string;
  version: number;
  tier: Tier;
  repo: Anchor['repo'];
  task: string;
  env: EnvProbe | null;
}

/** 通道 A + 预填 → 锚点库。重建只覆盖派生文件，verdicts.confirmed.jsonl 原样保留 */
export async function buildAnchors(opts: { store: string; deliveries: readonly ScannedDelivery[]; prefill?: readonly Prefill[] }): Promise<Anchor[]> {
  mkdirSync(opts.store, { recursive: true });
  const groups = new Map<string, ScannedDelivery[]>();
  for (const d of opts.deliveries) {
    const id = anchorId(d.identity, d.mirror, d.task);
    groups.set(id, [...(groups.get(id) ?? []), d]);
  }
  const anchors: Anchor[] = [];
  for (const [id, list] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const dir = join(opts.store, id);
    mkdirSync(dir, { recursive: true });
    const ordered = [...list].sort((a, b) => a.at.localeCompare(b.at));
    const now = new Date().toISOString();
    const inferred: Verdict[] = [];
    for (const d of ordered) {
      // 探针与回放的 run 不是真实交付（dev 可能是占位生产者、起点可能是种子树）：处置不适用，不做落地推断
      const landing: Landing = d.source === 'real' ? await inferLanding({
        mirror: d.mirror,
        mainline: d.mainline,
        status: d.status,
        laterSameTask: ordered.some((o) => o !== d && o.at > d.at),
      }) : { action: 'unknown', mergedBy: null, handFix: [] };
      inferred.push(toVerdict(d, landing, now, d.source === 'real' ? undefined : { run: d.run, requirementMet: 'unknown', defects: [], action: 'unknown', note: `${d.source}：探针 / 回放产出，处置不适用`, source: d.source }));
      // 同一 run 的多条预填各留一行（例如同一交付的不同缺陷出处）
      for (const p of (opts.prefill ?? []).filter((x) => x.run === d.run)) inferred.push(toVerdict(d, landing, now, p));
    }
    const first = ordered[0]!;
    const env = await probeEnv(first.mirror, first.base);
    const metaFile = join(dir, 'anchor.yml');
    const previous = existsSync(metaFile) ? (parse(readFileSync(metaFile, 'utf8')) as Partial<AnchorMeta> | null) : null;
    const meta: AnchorMeta = {
      id,
      version: previous?.version ?? 1,
      tier: tierOf(env, false),
      repo: {
        identity: first.identity,
        origin: first.origin,
        sources: [...new Set(ordered.map((d) => d.sourcePath).filter((s): s is string => s !== null))].sort(),
      },
      task: first.task,
      env,
    };
    writeFileSync(metaFile, stringify(meta));
    const fresh: Delivery[] = ordered.map(
      ({ identity: _identity, mirror: _mirror, origin: _origin, sourcePath: _sourcePath, nonterminal: _nonterminal, enhanced: _enhanced, failures: _failures, ...d }) => d,
    );
    // 分多次从不同 home 建档是累加的：本次扫描没覆盖到的既有交付（按项目 + run 认）原样保留
    const seen = new Set(fresh.map((d) => `${d.project}/${d.run}`));
    const kept = readJsonl<Delivery>(join(dir, 'deliveries.jsonl')).filter((d) => !seen.has(`${d.project}/${d.run}`));
    const deliveries: Delivery[] = [...fresh, ...kept].sort((x, y) => x.at.localeCompare(y.at));
    writeJsonl(join(dir, 'deliveries.jsonl'), deliveries);
    // 保留下来的旧交付，其推断提案一并保留：否则分多次建档后它们会没有裁决记录
    const keptRunIds = new Set(kept.map((d) => d.run));
    const keptInferred = readJsonl<Verdict>(join(dir, 'verdicts.inferred.jsonl')).filter((v) => keptRunIds.has(v.run));
    writeJsonl(join(dir, 'verdicts.inferred.jsonl'), [...inferred, ...keptInferred]);
    const confirmed = readJsonl<Verdict>(join(dir, 'verdicts.confirmed.jsonl')).filter((v) => deliveries.some((d) => d.run === v.run));
    anchors.push({ ...meta, deliveries, verdicts: [...inferred, ...confirmed] });
  }
  return anchors;
}

function readAnchor(dir: string, id: string): Anchor {
  const meta = parse(readFileSync(join(dir, 'anchor.yml'), 'utf8')) as AnchorMeta;
  return {
    ...meta,
    deliveries: readJsonl<Delivery>(join(dir, 'deliveries.jsonl')),
    verdicts: [...readJsonl<Verdict>(join(dir, 'verdicts.inferred.jsonl')), ...readJsonl<Verdict>(join(dir, 'verdicts.confirmed.jsonl'))],
  };
}

export function loadAnchors(store: string = DEFAULT_ANCHOR_STORE): Anchor[] {
  if (!existsSync(store)) return [];
  const out: Anchor[] = [];
  for (const entry of readdirSync(store, { withFileTypes: true }).filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = join(store, entry.name);
    if (!existsSync(join(dir, 'anchor.yml'))) continue;
    out.push(readAnchor(dir, entry.name));
  }
  return out;
}

/** 每个 run 取最新的一条；已确认的不会被推断的提案盖掉 */
export function latestVerdicts(anchor: Anchor): Map<string, Verdict> {
  const out = new Map<string, Verdict>();
  for (const v of anchor.verdicts) {
    const prev = out.get(v.run);
    if (!prev || v.origin === 'confirmed' || prev.origin !== 'confirmed') out.set(v.run, v);
  }
  return out;
}

export interface Pending {
  anchor: string;
  run: string;
  why: '未落地且未裁决' | '合并后有返工' | '预填待确认' | '回放交付待裁决';
}

/** 待办：未落地且未裁决、合并后有返工、预填待确认。过程失败不是裁决待办 */
export function pendingOf(anchor: Anchor): Pending[] {
  const out: Pending[] = [];
  const latest = latestVerdicts(anchor);
  for (const d of anchor.deliveries) {
    // 探针与 M37 实验的 run 不是待裁决的交付；端到端回放的交付要裁决——它就是对照臂（ADR-028 决策 5）
    if (d.source === 'probe' || d.source === 'm37') continue;
    const v = latest.get(d.run);
    if (v?.origin === 'confirmed') continue;
    if (d.source === 'replay') {
      out.push({ anchor: anchor.id, run: d.run, why: '回放交付待裁决' });
      continue;
    }
    if (!v) continue;
    if (v.source !== null && v.source !== d.source) out.push({ anchor: anchor.id, run: d.run, why: '预填待确认' });
    else if (v.action === 'discarded' || v.action === 'rerun' || v.action === 'unknown') out.push({ anchor: anchor.id, run: d.run, why: '未落地且未裁决' });
    else if (v.action === 'merged-after-fix') out.push({ anchor: anchor.id, run: d.run, why: '合并后有返工' });
  }
  return out;
}

const oneOf = <T extends string>(value: string, allowed: readonly T[], what: string): T => {
  if (!(allowed as readonly string[]).includes(value)) throw new Error(`${what} 不在闭集：${value}（可选 ${allowed.join(' | ')}）`);
  return value as T;
};

/** `类别:要点` → 缺陷条目；类别须在闭集内 */
export function parseDefect(raw: string): Defect {
  const m = /^([a-z-]+):\s*(.+)$/.exec(raw.trim());
  if (!m) throw new Error(`缺陷须写成 <类别>:<要点>：${raw}`);
  return { category: oneOf(m[1]!, DEFECT_CATEGORIES, '缺陷类别'), note: m[2]!.trim() };
}

/** 通道 B：追加一条已确认的裁决。adopt = 把该 run 最新的提案原样确认（出处随行带上） */
export function recordVerdict(opts: {
  store: string;
  anchorId: string;
  run: string;
  met?: string;
  defects?: Defect[];
  action?: string;
  note?: string | null;
  adopt?: boolean;
  by?: string;
}): Verdict {
  const dir = join(opts.store, opts.anchorId);
  if (!existsSync(join(dir, 'anchor.yml'))) throw new Error(`锚点不存在：${opts.anchorId}（先跑 anchors build）`);
  const anchor = readAnchor(dir, opts.anchorId);
  if (!anchor.deliveries.some((d) => d.run === opts.run)) throw new Error(`run ${opts.run} 不在锚点 ${opts.anchorId} 里`);
  const proposals = anchor.verdicts.filter((v) => v.run === opts.run && v.origin === 'inferred');
  const base = proposals[proposals.length - 1] ?? null;
  if (opts.adopt && !base) throw new Error(`run ${opts.run} 没有可采纳的提案`);
  const met = opts.adopt ? (base!.requirementMet as string) : (opts.met ?? 'unknown');
  const action = opts.adopt ? (base!.action as string) : (opts.action ?? base?.action ?? 'unknown');
  const verdict: Verdict = {
    run: opts.run,
    requirementMet: oneOf(met, METS, '完成需求'),
    defects: opts.adopt ? base!.defects : (opts.defects ?? []),
    action: oneOf(action, ACTIONS, '处置'),
    mergedBy: base?.mergedBy ?? null,
    handFix: base?.handFix ?? [],
    origin: 'confirmed',
    by: opts.by ?? process.env.USER ?? process.env.USERNAME ?? 'unknown',
    at: new Date().toISOString(),
    note: opts.note ?? null,
    source: opts.adopt ? `adopted: ${base!.source ?? 'inferred'}` : null,
  };
  appendFileSync(join(dir, 'verdicts.confirmed.jsonl'), `${JSON.stringify(verdict)}\n`);
  return verdict;
}
