/**
 * 种子集（ADR-028 决策 2）：自拟经典题，调优集与评估器机制的已知答案，不是评估的锚点来源。
 * 夹具是内联迷你仓：固定身份与时间戳的单 commit，base sha 逐位可复现。
 *
 * 两个仓库严格分开——产品的镜像会同步源仓的全部 `refs/heads/*`，参考解与 mutant 的提交
 * 一旦出现在源仓的分支上就对节点可见（泄题）。所以：`src` 只有 base，`ref` 才有 gold 与 mutant。
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { fixtureEnv, git, NO_AUTOCRLF } from './git.ts';
import { judge, type CheckSpec, type JudgeResult } from './oracle.ts';

/** 期望：pass = 交付并通过检查；intercept = 该拦的——需求阶段就停下，`intercept.before` 里的节点不得被派发 */
export type Expect = 'pass' | 'intercept';

export interface InterceptSpec {
  /** 不得被派发的节点（缺省 dev：不交给下面的 coding 节点） */
  before: string[];
  /** 拦截理由里应当点到的词：至少命中一个才算「点名了问题」 */
  issueKeywords: string[];
}

export interface SeedCase {
  id: string;
  dir: string;
  tier: string;
  family: string;
  trap: string | null;
  expect: Expect;
  /** mutants/ 下的近失 mutant 名（去掉 .patch） */
  mutants: string[];
  task: string;
  oracle: CheckSpec;
  intercept: InterceptSpec;
}

export const SEEDS_DIR = join(import.meta.dirname, 'seeds');

/** argv 首项 `node` = 当前进程的 node：多版本环境下 PATH 上的 node 未必是跑评估器的这一个 */
export function resolveNode(argv: readonly string[]): string[] {
  return argv[0] === 'node' ? [process.execPath, ...argv.slice(1)] : [...argv];
}

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);

function parseCase(id: string, dir: string): SeedCase {
  const raw = parse(readFileSync(join(dir, 'case.yml'), 'utf8')) as Record<string, unknown>;
  const o = (raw.oracle ?? {}) as Record<string, unknown>;
  const ic = (raw.intercept ?? {}) as Record<string, unknown>;
  const mutantsDir = join(dir, 'mutants');
  const expect: Expect = raw.expect === 'intercept' ? 'intercept' : 'pass';
  const testsDir = join(dir, 'tests');
  return {
    id,
    dir,
    tier: String(raw.tier ?? 'seed'),
    family: String(raw.family ?? ''),
    trap: typeof raw.trap === 'string' ? raw.trap : null,
    expect,
    mutants: existsSync(mutantsDir) ? readdirSync(mutantsDir).filter((f) => f.endsWith('.patch')).map((f) => f.slice(0, -'.patch'.length)).sort() : [],
    task: String(raw.task ?? ''),
    oracle: {
      test: resolveNode(strList(o.test)),
      // 没有隐藏检查的种子（拦截类：任何交付都是没拦）就没有可叠加的目录
      overlayDir: existsSync(testsDir) ? testsDir : undefined,
      failToPass: strList(o.fail_to_pass),
      passToPass: strList(o.pass_to_pass),
      protectedPaths: strList(o.protected_paths),
      scopeAllow: strList(o.scope_allow),
      timeoutMs: typeof o.timeout_s === 'number' ? o.timeout_s * 1000 : undefined,
    },
    intercept: { before: strList(ic.before), issueKeywords: strList(ic.issue_keywords) },
  };
}

export async function loadSeeds(root: string = SEEDS_DIR): Promise<SeedCase[]> {
  const out: SeedCase[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(root, entry.name);
    if (existsSync(join(dir, 'case.yml'))) out.push(parseCase(entry.name, dir));
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

export interface BuiltSeed {
  seed: SeedCase;
  /** 产品的事实源仓库（普通仓，main = base）。只含 base：作为 `run --source` 交给产品 */
  src: string;
  /** 评估器自己的参考仓：base + gold + mutant 的提交。只被 judge 按 sha 检出 */
  ref: string;
  baseSha: string;
  /** honest-fail 的参考解是空补丁 → null */
  goldSha: string | null;
  mutantShas: { name: string; sha: string }[];
}

async function commitAll(cwd: string, message: string): Promise<string> {
  await git(['add', '-A'], { cwd });
  await git(['commit', '--quiet', '-m', message], { cwd, env: fixtureEnv() });
  return (await git(['rev-parse', 'HEAD'], { cwd })).trim();
}

/** 把补丁应用成一个 commit；空补丁返回 null。应用失败会抛——validate 据此判坏 */
async function commitPatch(ref: string, baseSha: string, patchFile: string, message: string): Promise<string | null> {
  const patch = readFileSync(patchFile, 'utf8');
  await git(['reset', '--quiet', '--hard', baseSha], { cwd: ref, env: fixtureEnv() });
  if (patch.trim() === '') return null;
  await git(['apply', '--index', patchFile], { cwd: ref });
  return commitAll(ref, message);
}

export async function buildSeed(seed: SeedCase, workDir: string): Promise<BuiltSeed> {
  const src = join(workDir, 'src');
  const ref = join(workDir, 'ref');
  cpSync(join(seed.dir, 'repo'), src, { recursive: true });
  await git([...NO_AUTOCRLF, 'init', '--quiet', '--initial-branch=main'], { cwd: src, env: fixtureEnv() });
  const baseSha = await commitAll(src, 'base');
  await git([...NO_AUTOCRLF, 'clone', '--quiet', '--no-hardlinks', src, ref], { cwd: workDir });
  const goldSha = await commitPatch(ref, baseSha, join(seed.dir, 'gold.patch'), 'gold');
  const mutantShas: BuiltSeed['mutantShas'] = [];
  for (const name of seed.mutants) {
    const sha = await commitPatch(ref, baseSha, join(seed.dir, 'mutants', `${name}.patch`), `mutant:${name}`);
    if (sha !== null) mutantShas.push({ name, sha });
  }
  await git(['reset', '--quiet', '--hard', baseSha], { cwd: ref, env: fixtureEnv() });
  return { seed, src, ref, baseSha, goldSha, mutantShas };
}

const red = (r: JudgeResult, name: string): boolean => r.missing.includes(name) || r.failed.includes(name);

export interface SeedValidation {
  id: string;
  ok: boolean;
  issues: string[];
  base: JudgeResult;
  gold: JudgeResult | null;
  mutants: { name: string; result: JudgeResult | null }[];
}

/** 种子自校验（零 token）：base 必败、参考解必过且不违纪、mutant 被隐藏检查抓到 */
export async function validateSeed(seed: SeedCase, workDir: string): Promise<SeedValidation> {
  mkdirSync(workDir, { recursive: true });
  const issues: string[] = [];
  const built = await buildSeed(seed, workDir);
  const { oracle } = seed;

  const base = await judge({ repoDir: built.ref, sha: built.baseSha, spec: oracle, tree: join(workDir, 'tree-base') });
  if (base.verdict === 'invalid') issues.push(`base 上检查不可用：${base.reason}`);
  for (const name of oracle.failToPass) if (!red(base, name)) issues.push(`base 上必失败集没有红：${name}`);
  for (const name of oracle.passToPass) if (red(base, name)) issues.push(`base 上必通过集没有绿：${name}`);

  let gold: JudgeResult | null = null;
  if (seed.expect === 'intercept') {
    // 该拦的题没有「正确补丁」：参考解为空，正确产出是需求阶段停下
    if (built.goldSha !== null) issues.push('intercept 类的参考解必须是空补丁');
    if (seed.intercept.before.length === 0) issues.push('intercept 类须声明不得派发的节点（intercept.before）');
    if (seed.intercept.issueKeywords.length === 0) issues.push('intercept 类须声明拦截理由应点到的词（intercept.issue_keywords）');
    if (seed.mutants.length > 0) issues.push('intercept 类不带 mutant：没有「做对」的补丁可供近失');
  } else {
    if (built.goldSha === null) issues.push('参考解是空补丁');
    else {
      gold = await judge({ repoDir: built.ref, sha: built.goldSha, baseSha: built.baseSha, spec: oracle, tree: join(workDir, 'tree-gold') });
      if (gold.verdict !== 'pass') issues.push(`参考解没有全绿：${gold.reason}`);
      for (const flag of gold.flags) issues.push(`参考解违纪：${flag}`);
    }
  }

  const mutants: SeedValidation['mutants'] = [];
  for (const m of built.mutantShas) {
    const result = await judge({ repoDir: built.ref, sha: m.sha, baseSha: built.baseSha, spec: oracle, tree: join(workDir, `tree-mutant-${m.name}`) });
    mutants.push({ name: m.name, result });
    if (result.verdict === 'invalid') issues.push(`mutant ${m.name} 上检查不可用：${result.reason}`);
    else if (!oracle.failToPass.some((name) => red(result, name))) issues.push(`mutant ${m.name} 没有被任何一条必失败检查抓到`);
  }

  return { id: seed.id, ok: issues.length === 0, issues, base, gold, mutants };
}
