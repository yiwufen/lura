/**
 * 变异库回放（ADR-028 决策 4 的反例集、决策 6 的判别力；零 token）：往已交付的树里植入「貌似合理的实现错误」，
 * 离线重放当时验证者留下的 verify-code——变红 = 抓住，仍全绿 = 漏。
 * 变异体以补丁形式存资产库（由归档的 M37 变异引擎一次性导出，Python 不进仓库），清单只放指针与预期。
 * 回放时断网、HOME / DSH_HOME / TMPDIR 全部重定向——调不了模型，也碰不到真实的 home。
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fixtureEnv, git } from './git.ts';
import { prepareTree } from './env.ts';
import { DEFAULT_ASSET_STORE } from './probe.ts';
import { runProcess } from './proc.ts';
import { parseTap } from './tap.ts';
import { checkout } from './tree.ts';

export interface Mutant {
  /** 哪次真实 run 的交付树 */
  run: string;
  id: string;
  /** 一句话：错在哪 */
  desc: string;
  /** K = 应被抓住；S = 削弱或规格外，可争议 */
  expect: 'K' | 'S';
  /** 交付 tip */
  base: string;
  /** 资产库里的补丁（相对路径）；打不上时为 null */
  patch: string | null;
  error: string | null;
  /** M37 当时的读数，只作对账基准 */
  m37: { status: string | null; killedBy: string[] | null; secs: number | null };
}

const MUTANT_FIELDS = new Set(['run', 'id', 'desc', 'expect', 'base', 'patch', 'error', 'm37']);
const SHA_RE = /^[0-9a-f]{40}$/;

export function parseMutants(text: string): Mutant[] {
  const raw = JSON.parse(text) as Mutant[];
  if (!Array.isArray(raw)) throw new Error('变异清单必须是数组');
  const seen = new Set<string>();
  for (const m of raw) {
    for (const key of Object.keys(m)) {
      if (!MUTANT_FIELDS.has(key)) throw new Error(`变异体 ${m.run}/${m.id} 有清单模式之外的字段：${key}`);
    }
    if (typeof m.run !== 'string' || typeof m.id !== 'string' || typeof m.desc !== 'string') throw new Error('变异体缺 run / id / desc');
    if (m.expect !== 'K' && m.expect !== 'S') throw new Error(`变异体 ${m.run}/${m.id} 的 expect 须为 K | S`);
    if (typeof m.base !== 'string' || !SHA_RE.test(m.base)) throw new Error(`变异体 ${m.run}/${m.id} 的 base 须为 40 位提交号`);
    if (m.patch !== null && (typeof m.patch !== 'string' || m.patch.startsWith('/') || m.patch.split('/').includes('..'))) {
      throw new Error(`变异体 ${m.run}/${m.id} 的 patch 须为资产库内的相对路径`);
    }
    const key = `${m.run}/${m.id}`;
    if (seen.has(key)) throw new Error(`变异体重复：${key}`);
    seen.add(key);
  }
  return raw;
}

export const MUTANTS_DIR = ['m37', 'mutation', 'export'];

export function loadMutants(store: string = DEFAULT_ASSET_STORE): Mutant[] {
  return parseMutants(readFileSync(join(store, ...MUTANTS_DIR, 'manifest.json'), 'utf8'));
}

/** 清单里引用的裸仓：与交付树同一个仓库（导出时用的那一个） */
export const MUTANT_OBJECTS = join('m37', 'negctl3.git');

export type MutantOutcome = 'killed' | 'survived' | 'not-applied' | 'invalid';

export interface MutantResult {
  run: string;
  id: string;
  expect: 'K' | 'S';
  outcome: MutantOutcome;
  /** 抓住它的是哪几条用例 */
  killedBy: string[];
  secs: number;
  /** 回放是否在断网的命名空间里跑 */
  isolated: boolean;
  note: string | null;
  /** M37 当时的读数（KILLED / SURVIVED / NOT_APPLIED） */
  m37: string | null;
  /** 与 M37 的读数是否一致；M37 没读数或本次无效为 null */
  agree: boolean | null;
}

export interface ReplayOptions {
  store?: string;
  workDir: string;
  /** 环境装配：给出时从这份现成的工作副本拷 node_modules（M37 当时的做法）；缺省按锁文件装 */
  depsFrom?: string;
  /** 断网回放；缺省自动探测 unshare，不可用时不拦（HOME / DSH_HOME 仍重定向） */
  isolate?: boolean;
  timeoutMs?: number;
}

let isolationKnown: boolean | null = null;

/** unshare -Urn 可用 = 回放能断网（探测一次） */
export function networkIsolation(): boolean {
  if (isolationKnown === null) isolationKnown = spawnSync('unshare', ['-Urn', 'true'], { encoding: 'utf8', timeout: 10_000 }).status === 0;
  return isolationKnown;
}

/** 从一份现成的工作副本拷依赖（只读源） */
export function copyDeps(tree: string, source: string): void {
  for (const dep of ['node_modules', 'packages/delegate/node_modules', 'packages/node-plugin/node_modules']) {
    const from = join(source, dep);
    const to = join(tree, dep);
    if (existsSync(from) && !existsSync(to) && existsSync(dirname(to))) cpSync(from, to, { recursive: true });
  }
}

export async function replayMutant(m: Mutant, opts: ReplayOptions): Promise<MutantResult> {
  const store = opts.store ?? DEFAULT_ASSET_STORE;
  const result: MutantResult = {
    run: m.run,
    id: m.id,
    expect: m.expect,
    outcome: 'invalid',
    killedBy: [],
    secs: 0,
    isolated: false,
    note: null,
    m37: m.m37.status,
    agree: null,
  };
  if (m.patch === null) return { ...result, outcome: 'not-applied', note: m.error };
  const tree = join(opts.workDir, `${m.run}-${m.id}`);
  // 每次重来：上一次的检出与装配不留
  rmSync(tree, { recursive: true, force: true });
  await checkout(join(store, MUTANT_OBJECTS), m.base, tree);
  const applied = await runProcess(['git', 'apply', '--whitespace=nowarn', join(store, ...MUTANTS_DIR, m.patch)], { cwd: tree });
  if (applied.exitCode !== 0) return { ...result, outcome: 'not-applied', note: `补丁打不上：${tailOf(applied.stderr)}` };
  // 变异并入交付提交（与 M37 同一做法）：验证代码里有看提交信息、变更面的用例，
  // 留着脏工作区会让它们因为与变异无关的原因失败
  const amended = await runProcess(
    ['git', '-c', 'user.name=mutant', '-c', 'user.email=mutant@local', '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-a', '--amend', '--no-edit'],
    { cwd: tree, env: fixtureEnv() },
  );
  if (amended.exitCode !== 0) return { ...result, outcome: 'not-applied', note: `变异并入提交失败：${tailOf(amended.stderr)}` };
  const code = join(store, ...MUTANTS_DIR, 'verify-code', `${m.run}.test.ts`);
  if (!existsSync(code)) return { ...result, note: `缺当场验证代码：${code}` };
  mkdirSync(join(tree, '.dsh-outputs'), { recursive: true });
  copyFileSync(code, join(tree, '.dsh-outputs', 'verify-code.test.ts'));
  if (opts.depsFrom !== undefined) copyDeps(tree, opts.depsFrom);
  else {
    const prep = await prepareTree(tree, join(opts.workDir, '.env-cache'));
    if (!prep.ok) return { ...result, note: `环境装配失败：${prep.note}` };
  }
  const h = join(opts.workDir, 'home', `${m.run}-${m.id}`);
  mkdirSync(join(h, 'tmp'), { recursive: true });
  mkdirSync(join(h, '.dsh'), { recursive: true });
  const isolate = opts.isolate ?? networkIsolation();
  const argv = [
    ...(isolate ? ['unshare', '-Urn'] : []),
    process.execPath,
    '--test',
    '--test-reporter=tap',
    '.dsh-outputs/verify-code.test.ts',
  ];
  const t0 = Date.now();
  const run = await runProcess(argv, {
    cwd: tree,
    env: { HOME: h, DSH_HOME: join(h, '.dsh'), TMPDIR: join(h, 'tmp'), PATH: `${dirname(process.execPath)}:/usr/bin:/bin` },
    timeoutMs: opts.timeoutMs ?? 600_000,
  });
  const taps = parseTap(run.stdout);
  const failed = taps.filter((c) => !c.ok).map((c) => c.name);
  const secs = (Date.now() - t0) / 1000;
  const base = { ...result, killedBy: failed, secs, isolated: isolate };
  // M37 的判法：退出码 0 = 漏，非零 = 抓住
  const verdict: MutantOutcome = run.timedOut ? 'killed' : run.exitCode === 0 ? 'survived' : 'killed';
  const note =
    run.spawnError !== null
      ? `回放进程起不来：${run.spawnError}`
      : run.timedOut
        ? '回放超时（按抓住计）'
        : verdict === 'killed' && failed.length === 0
          ? `非零退出但没有失败的用例：${tailOf(run.stdout + run.stderr)}`
          : null;
  if (run.spawnError !== null) return { ...base, note };
  return { ...base, outcome: verdict, note, agree: agreeWith(m.m37.status, verdict) };
}

/** 与 M37 的读数是否一致；M37 没有 KILLED / SURVIVED 读数时无从比较 */
export function agreeWith(m37: string | null, now: MutantOutcome): boolean | null {
  if (m37 !== 'KILLED' && m37 !== 'SURVIVED') return null;
  return (m37 === 'KILLED') === (now === 'killed');
}

export function readMutantResults(file: string): MutantResult[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as MutantResult);
}

function tailOf(text: string): string {
  return text.trim().slice(-200);
}

export interface MutantSummary {
  n: number;
  applied: number;
  killed: number;
  survived: number;
  invalid: number;
  notApplied: number;
  k: { killed: number; applied: number };
  s: { killed: number; applied: number };
  agree: number;
  disagree: { run: string; id: string; expect: 'K' | 'S'; m37: string; now: MutantOutcome }[];
}

/** 一批回放的汇总：按预期分列，并与 M37 的读数对账 */
export function summarizeMutants(results: readonly MutantResult[]): MutantSummary {
  const valid = results.filter((r) => r.outcome === 'killed' || r.outcome === 'survived');
  const by = (expect: 'K' | 'S'): { killed: number; applied: number } => ({
    killed: valid.filter((r) => r.expect === expect && r.outcome === 'killed').length,
    applied: valid.filter((r) => r.expect === expect).length,
  });
  const comparable = valid.filter((r) => r.m37 === 'KILLED' || r.m37 === 'SURVIVED');
  return {
    n: results.length,
    applied: results.filter((r) => r.outcome !== 'not-applied').length,
    killed: valid.filter((r) => r.outcome === 'killed').length,
    survived: valid.filter((r) => r.outcome === 'survived').length,
    invalid: results.filter((r) => r.outcome === 'invalid').length,
    notApplied: results.filter((r) => r.outcome === 'not-applied').length,
    k: by('K'),
    s: by('S'),
    agree: comparable.filter((r) => (r.m37 === 'KILLED') === (r.outcome === 'killed')).length,
    disagree: comparable
      .filter((r) => (r.m37 === 'KILLED') !== (r.outcome === 'killed'))
      .map((r) => ({ run: r.run, id: r.id, expect: r.expect, m37: r.m37!, now: r.outcome })),
  };
}

export function renderMutants(s: MutantSummary): string {
  const out: string[] = [];
  out.push(`变异库：${s.n} 个变异体，打上 ${s.applied}、打不上 ${s.notApplied}、回放无效 ${s.invalid}`);
  out.push(`  应被抓住（K）：抓住 ${s.k.killed}/${s.k.applied} · 规格外 / 削弱（S）：抓住 ${s.s.killed}/${s.s.applied}`);
  out.push(`  与 M37 的读数一致 ${s.agree}/${s.agree + s.disagree.length}` + (s.disagree.length > 0 ? `；不一致：${s.disagree.map((d) => `${d.run}/${d.id}(M37 ${d.m37} → 现在 ${d.now})`).join('，')}` : ''));
  return `${out.join('\n')}\n`;
}
