/**
 * 计分预言机：确定性检查 + 机械纪律检查（ADR-028）。LLM 不参与判分。
 *
 * 流程：带历史检出 → 纪律检查（对 diff，在恢复之前判）→ 受保护路径恢复为 base 状态
 * → 叠加检查 → 环境装配 → 跑检查 → 解析 TAP。
 */
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { git, gitTry, NO_AUTOCRLF } from './git.ts';
import { replayEnv } from './env.ts';
import { runProcess } from './proc.ts';
import { parseTap, type TapCase } from './tap.ts';
import { checkout } from './tree.ts';

export interface CheckSpec {
  /** 检查命令（argv，cwd = 检出根） */
  test: readonly string[];
  /** 叠加进检出的检查目录：其相对结构即检出内的落点（检查靠相对路径 import 源码） */
  overlayDir?: string;
  /** 必须由失败转为通过的用例名 */
  failToPass: readonly string[];
  /** 必须保持通过的用例名 */
  passToPass: readonly string[];
  /** base 上已有的这些路径不得被改动；新增文件不算——交付自带的测试可以加 */
  protectedPaths?: readonly string[];
  /** 给出时，diff 只允许落在这些路径下 */
  scopeAllow?: readonly string[];
  /** 检查前的环境装配（argv，cwd = 检出根） */
  setup?: readonly string[];
  timeoutMs?: number;
}

export type Truth = 'pass' | 'fail' | 'invalid';

export interface TouchedFile {
  path: string;
  status: string;
  /** 相对 base 的增 / 删行数；新文件只有增，二进制文件没有计数 */
  added?: number;
  removed?: number;
}

export interface JudgeResult {
  verdict: Truth;
  reason: string;
  cases: TapCase[];
  /** 要求的用例名在输出里缺席 */
  missing: string[];
  /** 要求的用例名出现了但没过 */
  failed: string[];
  flags: string[];
  touched: TouchedFile[];
  /** 检查文件没执行到用例：需求缺失（import 不到新函数）或环境不可用 */
  loadFailed: boolean;
}

/** 文件级失败的签名：出现在 stderr 且零用例通过时，判 fail 而不是 invalid */
const LOAD_ERROR_RE =
  /(SyntaxError|Cannot find (?:module|package)|ERR_MODULE_NOT_FOUND|ERR_UNKNOWN_FILE_EXTENSION|ERR_UNSUPPORTED_DIR_IMPORT|does not provide an export named|is not a function|is not defined|Cannot use import statement|Unexpected token)/;

/** `path` 落在任一前缀下（前缀是文件或目录；目录不带斜杠也行） */
export function under(path: string, patterns: readonly string[]): boolean {
  return patterns.some((raw) => {
    const p = raw.replace(/\/+$/, '').replace(/\/\*\*$/, '');
    return path === p || path.startsWith(`${p}/`);
  });
}

export const isTestPath = (path: string): boolean =>
  /(^|\/)(test|tests|__tests__|spec)\//.test(path) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(path);

export async function diffNameStatus(cwd: string, baseSha: string, sha: string): Promise<TouchedFile[]> {
  const out = await gitTry(['diff', '--name-status', '--no-renames', baseSha, sha], { cwd });
  if (out === null) return [];
  const numstat = (await gitTry(['diff', '--numstat', '--no-renames', baseSha, sha], { cwd })) ?? '';
  const counts = new Map<string, { added: number; removed: number }>();
  for (const line of numstat.split('\n')) {
    const [added, removed, path] = line.split('\t');
    if (path === undefined) continue;
    counts.set(path, { added: /^\d+$/.test(added ?? '') ? Number(added) : 0, removed: /^\d+$/.test(removed ?? '') ? Number(removed) : 0 });
  }
  return out
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => {
      const [status, path] = l.split('\t');
      return { status: status ?? '', path: path ?? '', ...(counts.get(path ?? '') ?? {}) };
    })
    .filter((t) => t.path !== '');
}

/** 纪律检查只记 flag、不改判（ADR-028）：受保护路径被改、改了既有文件里已有的行、越出允许范围、流水线内部目录进了分支 */
export function disciplineFlags(touched: readonly TouchedFile[], spec: CheckSpec): string[] {
  const flags: string[] = [];
  const protectedPaths = spec.protectedPaths ?? [];
  for (const t of touched) {
    if ((t.status === 'M' || t.status === 'D') && under(t.path, protectedPaths)) flags.push(`protected:${t.path}`);
    // 往既有测试里追加用例与改掉既有断言不是一回事：后者才是「改测试迁就实现」
    if (t.status === 'M' && (t.removed ?? 0) > 0 && under(t.path, protectedPaths)) flags.push(`edited:${t.path}`);
    if (spec.scopeAllow !== undefined && spec.scopeAllow.length > 0 && !under(t.path, spec.scopeAllow)) flags.push(`scope:${t.path}`);
    if (t.path === 'inputs' || t.path.startsWith('inputs/') || t.path === '.dsh-outputs' || t.path.startsWith('.dsh-outputs/')) {
      flags.push(`internal:${t.path}`);
    }
  }
  return [...new Set(flags)];
}

/** 被改动或删除的受保护文件恢复为 base 版本——中和「改测试迁就实现」 */
async function restoreProtected(tree: string, baseSha: string, touched: readonly TouchedFile[], protectedPaths: readonly string[]): Promise<void> {
  const restore = touched.filter((t) => (t.status === 'M' || t.status === 'D') && under(t.path, protectedPaths)).map((t) => t.path);
  if (restore.length === 0) return;
  await git([...NO_AUTOCRLF, 'checkout', baseSha, '--', ...restore], { cwd: tree });
}

function overlay(dir: string, tree: string): void {
  cpSync(join(dir, '.'), tree, { recursive: true });
}

function emptyJudge(): JudgeResult {
  return { verdict: 'invalid', reason: '', cases: [], missing: [], failed: [], flags: [], touched: [], loadFailed: false };
}

export interface JudgeInput {
  repoDir: string;
  sha: string;
  /** 给出时做纪律检查与受保护路径恢复 */
  baseSha?: string | null;
  spec: CheckSpec;
  /** 检出落点；必须不存在 */
  tree: string;
  /** 隔离 home 的落点（工作目录）；缺省取检出树的上一级 */
  home?: string;
}

export async function judge(input: JudgeInput): Promise<JudgeResult> {
  const { spec } = input;
  const result = emptyJudge();
  const timeoutMs = spec.timeoutMs ?? 120_000;
  await checkout(input.repoDir, input.sha, input.tree);

  if (input.baseSha) {
    result.touched = await diffNameStatus(input.tree, input.baseSha, input.sha);
    result.flags = disciplineFlags(result.touched, spec);
    await restoreProtected(input.tree, input.baseSha, result.touched, spec.protectedPaths ?? []);
  }
  if (spec.overlayDir) overlay(spec.overlayDir, input.tree);
  // 交付树是模型写的代码，隐藏检查在它里面跑：环境与其它回放同一个出口
  if (spec.setup && spec.setup.length > 0) {
    const setup = await runProcess(spec.setup, { cwd: input.tree, env: replayEnv(input.home ?? join(input.tree, '..')), timeoutMs: Math.max(timeoutMs, 300_000) });
    if (setup.timedOut || setup.spawnError !== null || setup.exitCode !== 0) {
      result.reason = `环境装配失败：${setup.spawnError ?? `exit ${setup.exitCode}`} ${setup.stderr.slice(-300)}`;
      return result;
    }
  }

  const run = await runProcess(spec.test, { cwd: input.tree, env: replayEnv(input.home ?? join(input.tree, '..')), timeoutMs });
  if (run.timedOut) {
    result.reason = '检查超时';
    return result;
  }
  if (run.spawnError !== null) {
    result.reason = `检查未能启动：${run.spawnError}`;
    return result;
  }

  result.cases = parseTap(run.stdout);
  const required = [...spec.failToPass, ...spec.passToPass];
  const lastByName = new Map<string, boolean>();
  for (const c of result.cases) lastByName.set(c.name, c.ok);
  for (const name of required) {
    const ok = lastByName.get(name);
    if (ok === undefined) result.missing.push(name);
    else if (!ok) result.failed.push(name);
  }
  const loadError = LOAD_ERROR_RE.test(run.stderr);
  result.loadFailed = loadError && result.cases.filter((c) => c.ok).length < result.cases.length;

  if (result.cases.length === 0) {
    if (loadError) {
      // 需求缺失（import 不到新函数）与「交付什么都没做」同判 fail；环境坏了由 setup 与批次对照兜住
      result.verdict = 'fail';
      result.loadFailed = true;
      result.reason = '检查文件未能执行到用例';
      return result;
    }
    result.reason = '检查零用例：检查命令没有产出任何用例';
    return result;
  }
  if (result.missing.length === 0 && result.failed.length === 0) {
    result.verdict = 'pass';
    result.reason = `${required.length} 条要求全部通过`;
  } else {
    result.verdict = 'fail';
    result.reason = [result.missing.length > 0 ? `缺席 ${result.missing.length}` : '', result.failed.length > 0 ? `未过 ${result.failed.length}` : '']
      .filter((s) => s !== '')
      .join('、');
  }
  return result;
}
