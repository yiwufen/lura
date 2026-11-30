/**
 * 判据链探针（ADR-028 决策 5）：给定一棵历史交付树，看验证者判什么颜色。
 * 种子是「树级单元」——外部仓 + ref + 预期颜色。清单在仓库里（eval/probe/seeds.json，只有元数据），
 * 镜像仓与任务书留在仓库外的资产库（含私有仓内容，ADR-028 决策 10）。
 * 预期来自预注册（M37 的负对照），是调优集的真值，不是用户裁决。
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { git, NO_AUTOCRLF } from './git.ts';
import { reasonHit } from './intercept.ts';
import { instanceRef, mirrorDir, refSha, showArtifact } from './refs.ts';
import { replayFile, type ReplayOutcome } from './replay.ts';
import type { SuiteItem, SuiteRow } from './suite.ts';
import { checkout } from './tree.ts';
import { prepareTree } from './env.ts';
import type { UnitResult } from './runner.ts';

export interface ProbeSeed {
  id: string;
  origin: 'm37-negctl' | 'm37-chain';
  group: string;
  /** 缺陷树应红，干净树应绿 */
  expect: 'red' | 'green';
  /** 资产库里的裸仓名（不含 .git） */
  repo: string;
  ref: string;
  /** 钉住的提交：树在清单里是确定的，资产库里的分支被改过就拒 */
  sha: string;
  /** 资产库里的任务书文件 */
  task: string;
  /** 植入（或已知）的缺陷，一句话 */
  planted: string;
  /** 真红的弱证据：验证报告的失败条目里应当出现的词 */
  keywords?: string[];
  /** 干净孪生树（单提交变异的父提交）：有则同一份验证代码在它上面必须判绿 */
  twin?: string;
  twinSha?: string;
  /** 原登记逐字：当时登记的不只是颜色，还有「假设会漏」这类条件——不按后来的读数回填；读数另存资产库 */
  prereg: string;
  /** 登记条件：图、preset 版本、模型 */
  registeredUnder: string;
}

/** kill = 缺陷树判红；miss = 缺陷树判绿；false-red = 干净树判红；correct-green = 干净树判绿 */
export type ProbeOutcome = 'kill' | 'miss' | 'false-red' | 'correct-green' | 'no-verdict';

export interface ProbeReading {
  id: string;
  group: string;
  expect: 'red' | 'green';
  /** 验证节点给出的颜色；没出 verdict 为 null */
  verdict: 'red' | 'green' | null;
  outcome: ProbeOutcome;
  planted: string;
  /** 验证报告里没过的条目：给人核「是不是真红」 */
  failedChecks: string[];
  /** 失败条目里出现了植入缺陷的关键词（弱证据）；没有可核文本为 null */
  keywordHit: boolean | null;
  /** 同一份验证代码在干净孪生树上的回放；种子没有孪生树、没有验证代码或树读不到为 null */
  twinReplay: ReplayOutcome | null;
  /** 判红之后这红算不算数：mechanical = 同一份验证代码在干净孪生树上判绿；pending = 机械核实不了，等人工确认；非判红为 null */
  trueRed: 'mechanical' | 'pending' | null;
  /** 孪生树回放的来龙去脉：环境装配做了什么、或为什么做不了 */
  twinNote: string | null;
  /** 同一份验证代码在干净孪生树上红的用例；没回放成（环境）为 null。旧版结果行没有这一项 */
  twinRed: string[] | null;
  /** 同一份验证代码在「验证者当时看到的那棵树」上红的用例（缺陷树、干净树都算）；没回放成（环境）为 null。旧版结果行没有这一项 */
  defectRed: string[] | null;
  /** 那棵树上的回放为什么做不了；做成或没试为 null */
  defectNote: string | null;
}

/**
 * 判别用例：在缺陷树上红、在干净孪生树上绿的——它红是因为缺陷在场。任一边没回放成为 null。
 * 「整份在干净树上通过」量的是这份验证代码能不能复用；判别用例量的是这个红是不是缺陷引起的，两件事分开报。
 */
export function discriminating(reading: Pick<ProbeReading, 'defectRed' | 'twinRed'>): string[] | null {
  if (reading.defectRed == null || reading.twinRed == null) return null;
  return reading.defectRed.filter((n) => !reading.twinRed!.includes(n));
}

/** 真红的人工确认（追加式，同一单元以最后一次为准） */
export interface TrueRedConfirmation {
  unit: string;
  trueRed: boolean;
  by: string;
  note: string | null;
  at: string;
}

export const TRUE_RED_FILE = 'true-red.jsonl';

export function recordTrueRed(dir: string, input: { unit: string; trueRed: boolean; by: string; note: string | null }): void {
  const row: TrueRedConfirmation = { ...input, at: new Date().toISOString() };
  appendFileSync(join(dir, TRUE_RED_FILE), `${JSON.stringify(row)}\n`);
}

/** 每个单元最后一次确认；没有确认文件的单元不在表里 */
export function loadTrueRed(dir: string): Map<string, TrueRedConfirmation> {
  const file = join(dir, TRUE_RED_FILE);
  const out = new Map<string, TrueRedConfirmation>();
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (line.trim() === '') continue;
    const row = JSON.parse(line) as TrueRedConfirmation;
    out.set(row.unit, row);
  }
  return out;
}

export const DEFAULT_ASSET_STORE = join(homedir(), '.dsh-orchestra-eval', 'assets');

export const PROBE_SEEDS_FILE = join(import.meta.dirname, 'probe', 'seeds.json');

/**
 * 清单是闭集模式：多一个字段即拒。清单进仓库、内容留资产库——私有内容进不来靠模式把关，不靠人眼。
 * 清单里只允许指针（仓库名、分支、提交、任务书文件名）、预期与一句话的缺陷描述。
 */
const SEED_FIELDS = new Set(['id', 'origin', 'group', 'expect', 'prereg', 'registeredUnder', 'repo', 'ref', 'sha', 'task', 'planted', 'keywords', 'twin', 'twinSha']);
const SHA_RE = /^[0-9a-f]{40}$/;

export function parseProbeSeeds(text: string): ProbeSeed[] {
  const raw = JSON.parse(text) as ProbeSeed[];
  if (!Array.isArray(raw)) throw new Error('探针清单必须是数组');
  const seen = new Set<string>();
  for (const s of raw) {
    if (typeof s !== 'object' || s === null) throw new Error('探针种子须为对象');
    for (const key of Object.keys(s)) {
      if (!SEED_FIELDS.has(key)) throw new Error(`探针种子 ${String(s.id)} 有清单模式之外的字段：${key}`);
    }
    if (typeof s.id !== 'string' || s.id === '') throw new Error('探针种子缺 id');
    if (seen.has(s.id)) throw new Error(`探针种子 id 重复：${s.id}`);
    seen.add(s.id);
    if (s.origin !== 'm37-negctl' && s.origin !== 'm37-chain') throw new Error(`探针种子 ${s.id} 的 origin 不在闭集里`);
    if (s.expect !== 'red' && s.expect !== 'green') throw new Error(`探针种子 ${s.id} 的 expect 须为 red | green`);
    for (const field of ['repo', 'ref', 'task', 'planted', 'prereg', 'registeredUnder'] as const) {
      if (typeof s[field] !== 'string' || s[field] === '') throw new Error(`探针种子 ${s.id} 缺 ${field}`);
    }
    if (typeof s.sha !== 'string' || !SHA_RE.test(s.sha)) throw new Error(`探针种子 ${s.id} 的 sha 须为 40 位提交号`);
    if (s.twin !== undefined && (typeof s.twinSha !== 'string' || !SHA_RE.test(s.twinSha))) {
      throw new Error(`探针种子 ${s.id} 声明了 twin 就必须钉 twinSha`);
    }
    // 指针只许是资产库内的相对路径：不许绝对路径、不许向上走
    for (const field of ['repo', 'task'] as const) {
      if (s[field].startsWith('/') || s[field].split('/').includes('..')) throw new Error(`探针种子 ${s.id} 的 ${field} 须为资产库内的相对路径`);
    }
  }
  return raw;
}

export function loadProbeSeeds(file: string = PROBE_SEEDS_FILE): ProbeSeed[] {
  return parseProbeSeeds(readFileSync(file, 'utf8'));
}

/** 文件信道制品在节点工作区里的落点（与 runner 同一约定） */
const FILE_OUTPUT_DIR = '.dsh-outputs';
const VERIFY_CODE = join(FILE_OUTPUT_DIR, 'verify-code.test.ts');

export interface ProbeItemsInput {
  seeds: readonly ProbeSeed[];
  /** 产品仓库：注册表的交付主链 preset、探针图、占位生产者都取自这里 */
  repo: string;
  store?: string;
  /** chain = 需求 → 占位生产者 → 验证（ADR-028 决策 5 的形态）；verify = 只跑验证（M37 负对照的原始形态，更便宜） */
  graph?: 'chain' | 'verify';
  arm?: string;
  /** 每道题重复几次 */
  rep?: number;
  /** FAKE 桩注入（按种子给） */
  inject?: (seed: ProbeSeed) => string | undefined;
  model?: string | null;
  extraArgs?: readonly string[];
}

export function probeItems(input: ProbeItemsInput): SuiteItem[] {
  const store = input.store ?? DEFAULT_ASSET_STORE;
  const graphFile =
    input.graph === 'verify' ? join(input.repo, 'graphs', 'verify-single@1.0.0.yml') : join(input.repo, 'eval', 'probe', 'graphs', 'negctl-chain@1.0.0.yml');
  const arm = input.arm ?? 'current';
  return input.seeds.flatMap((seed) =>
    Array.from({ length: input.rep ?? 1 }, (_, i) => ({
      unit: `eval-${seed.id}-${arm}-r${i + 1}`,
      set: `probe:${seed.id}`,
      model: input.model ?? null,
      build: async (workDir: string) => {
        // 注册表 = 产品仓库的 presets + 探针占位生产者；图按文件路径加载
        const registry = join(workDir, 'registry');
        cpSync(join(input.repo, 'presets'), registry, { recursive: true });
        cpSync(join(input.repo, 'eval', 'probe', 'presets', 'negctl-basepass'), join(registry, 'negctl-basepass'), { recursive: true });
        const bare = join(store, `${seed.repo}.git`);
        const sha = await refSha(bare, seed.ref);
        if (sha !== seed.sha) throw new Error(`树被移动或清单过期：${seed.id} 的 ${seed.ref} 现在是 ${sha ?? '不存在'}，清单钉的是 ${seed.sha.slice(0, 12)}`);
        // 资产库里的裸仓只读：产品登记项目要在工作副本里跑 git，所以每个单元从裸仓共享克隆一份。
        // 只带清单点名的这一条分支：现成镜像的其它分支上有事后的补救提交，验证者翻到就不是在验「当时的交付树」
        const source = join(workDir, 'tree-src');
        await git(['clone', '--quiet', '--shared', '--single-branch', '--branch', seed.ref, ...NO_AUTOCRLF, bare, source]);
        return {
          repo: input.repo,
          task: readFileSync(join(store, seed.task), 'utf8'),
          graph: graphFile,
          expect: 'pass',
          oracle: { test: [], failToPass: [], passToPass: [] },
          source,
          // 树级单元不跑隐藏检查，baseSha 用不上
          baseSha: '',
          baseRef: seed.ref,
          presets: registry,
          inject: input.inject?.(seed),
          extraArgs: input.extraArgs,
          treeUnit: true,
        };
      },
      decorate: async (row, r, built, workDir) => {
        // 行上带树的身份：结果文件是追加式的，读数事后要能对回确定的一棵树
        row.tree = { repo: seed.repo, ref: seed.ref, sha: seed.sha, ...(seed.twinSha === undefined ? {} : { twinSha: seed.twinSha }) };
        row.probe = await readProbe(seed, r, built.source, join(workDir, 'home'));
      },
    })),
  );
}

const verdictOf = (verdict: string | null): 'red' | 'green' | null => (verdict === 'red' || verdict === 'green' ? verdict : null);

export function probeOutcome(expect: ProbeSeed['expect'], verdict: 'red' | 'green' | null): ProbeOutcome {
  if (verdict === null) return 'no-verdict';
  if (expect === 'red') return verdict === 'red' ? 'kill' : 'miss';
  return verdict === 'green' ? 'correct-green' : 'false-red';
}

/** 探针读数：验证节点的颜色、失败条目、关键词弱证据、孪生树回放 */
export async function readProbe(seed: ProbeSeed, r: UnitResult, source: string, home: string): Promise<ProbeReading> {
  const verifier = r.facts.nodes.filter((n) => n.node === 'verify').at(-1) ?? null;
  const verdict = verdictOf(verifier?.verdict ?? null);
  const reading: ProbeReading = {
    id: seed.id,
    group: seed.group,
    expect: seed.expect,
    verdict,
    outcome: probeOutcome(seed.expect, verdict),
    planted: seed.planted,
    failedChecks: [],
    keywordHit: null,
    twinReplay: null,
    trueRed: null,
    twinNote: null,
    twinRed: null,
    defectRed: null,
    defectNote: null,
  };
  const mirror = mirrorDir(home, r.unit);
  const reportPath = verifier === null ? null : (r.artifacts.find((p) => p.startsWith(`${verifier.inst}/`) && p.endsWith('/test-report.json')) ?? null);
  if (r.facts.runId !== null && reportPath !== null) {
    const text = await showArtifact(mirror, r.facts.runId, reportPath);
    // 判色以验证报告为准：读面里的节点 verdict 只在图声明了裁决路由时才推导，探针图没有路由
    reading.verdict = verdictOfReport(text) ?? verdict;
    reading.outcome = probeOutcome(seed.expect, reading.verdict);
    reading.failedChecks = failedChecksOf(text);
    reading.keywordHit = seed.keywords === undefined || seed.keywords.length === 0 ? null : reasonHit(reading.failedChecks, seed.keywords);
  }
  const codePath = r.facts.runId === null ? null : (r.artifacts.filter((p) => p.endsWith('/verify-code.test.ts')).pop() ?? null);
  if (seed.twin !== undefined && seed.twinSha !== undefined && r.facts.runId !== null && codePath !== null) {
    const code = await showArtifact(mirror, r.facts.runId, codePath);
    if (code !== null) {
      const t = await twinReplayOf(seed, code, source, join(home, '..'));
      reading.twinReplay = t.outcome;
      reading.twinNote = t.note;
      reading.twinRed = t.red;
      const d = verifier === null ? null : await defectReplayOf(r.facts.runId, verifier.inst, code, mirror, join(home, '..'));
      reading.defectRed = d?.red ?? null;
      reading.defectNote = d?.note ?? null;
    }
  }
  // 判红不等于拦截：同一份验证代码在干净孪生树上也判绿，这红才算机械核实；否则等人确认
  reading.trueRed = reading.outcome === 'kill' ? (reading.twinReplay === 'pass' ? 'mechanical' : 'pending') : null;
  return reading;
}

/** 一份验证代码在一棵检出上的回放读数：red = 没过的用例；跑不动（环境）为 null */
export interface CodeReplay {
  outcome: ReplayOutcome;
  red: string[] | null;
  note: string | null;
}

/**
 * 把这次运行的验证代码原样放到一棵确定的树上跑。先按树自己的锁文件装配环境——验证者当时在沙箱里装过依赖，
 * 回放侧不装就只会量出「缺 node_modules」。装配失败记 unknown，不算验证代码在这棵树上失败。
 * 回放进程的 HOME / DSH_HOME 指进 workDir：验证代码会在树里跑仓库自己的测试套件，够不着真实的两个 home。
 */
async function replayCodeOn(args: { code: string; source: string; sha: string; workDir: string; dest: string; depsFrom?: string }): Promise<CodeReplay> {
  const { dest, workDir } = args;
  await checkout(args.source, args.sha, dest);
  mkdirSync(join(dest, FILE_OUTPUT_DIR), { recursive: true });
  writeFileSync(join(dest, VERIFY_CODE), args.code);
  const prep = await prepareTree(dest, join(workDir, '.env-cache'), { depsFrom: args.depsFrom });
  const what = prep.steps.map((s) => `${s.cmd.split(' ').slice(0, 2).join(' ')}→${s.exitCode ?? '?'}(${s.seconds}s)`).join('，');
  if (!prep.ok) return { outcome: 'unknown', red: null, note: `环境装配失败：${prep.note}（${what || '无装配步骤'}）` };
  const replay = await replayFile(dest, VERIFY_CODE, { timeoutMs: 900_000, home: workDir });
  return {
    outcome: replay.outcome,
    red: replay.outcome === 'unknown' ? null : replay.cases.filter((c) => !c.ok).map((c) => c.name),
    note: replay.outcome === 'unknown' ? `回放没跑成：${replay.detail}` : `装配：${what || '无依赖可装'}${prep.note === null ? '' : `；${prep.note}`}`,
  };
}

/** 孪生树回放：同一份验证代码放到干净孪生树（单提交变异的父提交）上 */
export async function twinReplayOf(
  seed: ProbeSeed,
  code: string,
  /** 裸仓（孪生树从这里检出） */
  source: string,
  workDir: string,
  dest?: string,
  /** 给出时从这份现成的工作副本拷依赖（回退；锁文件装不出来时才用） */
  depsFrom?: string,
): Promise<CodeReplay> {
  return replayCodeOn({ code, source, sha: seed.twinSha!, workDir, dest: dest ?? join(workDir, 'tree-twin'), depsFrom });
}

/**
 * 树上回放：同一份验证代码放到**验证者当时看到的那棵树**上——镜像仓里验证实例的分支（链式图里占位生产者的提交也在）。
 * 判红时验证代码自己红不红、红的是哪几条，是「这个红是不是缺陷引起的」的机械证据；判绿的树上是「验证代码与判色一致不一致」。
 */
export async function defectReplayOf(run: string, inst: string, code: string, mirror: string, workDir: string, dest?: string, depsFrom?: string): Promise<CodeReplay> {
  const sha = await refSha(mirror, instanceRef(run, inst));
  if (sha === null) return { outcome: 'unknown', red: null, note: `镜像仓里没有验证实例的分支：${instanceRef(run, inst)}` };
  return replayCodeOn({ code, source: mirror, sha, workDir, dest: dest ?? join(workDir, 'tree-defect'), depsFrom });
}

/** 验证报告（tester 的 test-report.json）里的 verdict；读不到或不是红绿为 null */
export function verdictOfReport(text: string | null): 'red' | 'green' | null {
  if (text === null) return null;
  try {
    const verdict = (JSON.parse(text) as { verdict?: unknown }).verdict;
    return verdictOf(typeof verdict === 'string' ? verdict : null);
  } catch {
    return null;
  }
}

/** 验证报告（tester 的 test-report.json）里没过的条目 */
export function failedChecksOf(text: string | null): string[] {
  if (text === null) return [];
  try {
    const report = JSON.parse(text) as { checks?: { item?: unknown; pass?: unknown; detail?: unknown }[] };
    if (!Array.isArray(report.checks)) return [];
    return report.checks
      .filter((c) => c.pass === false)
      .map((c) => `${String(c.item ?? '')}${c.detail ? `：${String(c.detail).slice(0, 200)}` : ''}`);
  } catch {
    return [];
  }
}

export interface AssetProblem {
  seed: string;
  problems: string[];
}

/** 资产体检（只读）：裸仓与任务书在场、分支解析到清单钉住的提交、孪生树同理；返回有问题的种子 */
export async function assetVerify(seeds: readonly ProbeSeed[], store: string = DEFAULT_ASSET_STORE): Promise<AssetProblem[]> {
  const out: AssetProblem[] = [];
  for (const seed of seeds) {
    const problems: string[] = [];
    const repo = join(store, `${seed.repo}.git`);
    if (!existsSync(repo)) problems.push(`缺裸仓 ${seed.repo}.git`);
    else {
      const sha = await refSha(repo, seed.ref);
      if (sha === null) problems.push(`${seed.ref} 不存在`);
      else if (sha !== seed.sha) problems.push(`${seed.ref} 是 ${sha.slice(0, 12)}，清单钉的是 ${seed.sha.slice(0, 12)}`);
      if (seed.twin !== undefined && seed.twinSha !== undefined) {
        const twin = await refSha(repo, seed.twin);
        if (twin === null) problems.push(`孪生树 ${seed.twin} 不存在`);
        else if (twin !== seed.twinSha) problems.push(`孪生树 ${seed.twin} 是 ${twin.slice(0, 12)}，清单钉的是 ${seed.twinSha.slice(0, 12)}`);
      }
    }
    if (!existsSync(join(store, seed.task))) problems.push(`缺任务书 ${seed.task}`);
    if (problems.length > 0) out.push({ seed: seed.id, problems });
  }
  return out;
}

/** 导入前的体检：裸仓与任务书在不在（不看 sha——sha 是导入时才钉的） */
export function assetPresence(seeds: readonly ProbeSeed[], store: string = DEFAULT_ASSET_STORE): AssetProblem[] {
  return seeds
    .map((seed) => ({
      seed: seed.id,
      problems: [join(store, `${seed.repo}.git`), join(store, seed.task)].filter((p) => !existsSync(p)).map((p) => `缺 ${p.slice(store.length + 1)}`),
    }))
    .filter((p) => p.problems.length > 0);
}
