/**
 * 三级回放（ADR-028 决策 6）：机械化 M31 人工四步复核的第 ①③ 步。零 token，只在评估侧执行——
 * 运行时依旧不执行 verify-code（ADR-027 决策 10）。
 *
 *   R1 一致性：验证代码在交付上必须通过
 *   R2 存在性：验证代码在 base 上须有测试级失败（加载失败不算——任何引用新函数的测试在 base 上都会加载失败）
 *   R3 判别力：验证代码在反例（貌似合理的错误修复）上必须失败
 */
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { replayEnv } from './env.ts';
import { runProcess } from './proc.ts';
import { isFileLevel, parseTap, type TapCase } from './tap.ts';

/** pass = 全过；test-fail = 有用例失败；load-fail = 用例没执行到；unknown = 跑不动或零用例 */
export type ReplayOutcome = 'pass' | 'test-fail' | 'load-fail' | 'unknown';

export interface ReplayResult {
  outcome: ReplayOutcome;
  cases: TapCase[];
  detail: string;
}

const LOAD_ERROR_RE =
  /(SyntaxError|Unknown file extension|ERR_UNKNOWN_FILE_EXTENSION|ERR_MODULE_NOT_FOUND|Cannot find (?:module|package)|does not provide an export named|Unexpected token|TypeError: Cannot read properties of undefined \(reading 'test'\)|is not a function)/;

export interface ReplayOptions {
  /** 缺省 `node --test <file>`；仓库有自己的测试运行器时给完整 argv */
  argv?: readonly string[];
  timeoutMs?: number;
  /** 隔离 home 的落点（工作目录）；缺省取检出树的上一级 */
  home?: string;
}

export async function replayFile(tree: string, file: string, opts: ReplayOptions = {}): Promise<ReplayResult> {
  if (!existsSync(join(tree, file))) return { outcome: 'unknown', cases: [], detail: `文件不在检出里：${file}` };
  // reporter 必须显式指定：管道下 Node 会按运行形态挑 reporter，不指定就一条用例也解析不出来
  const argv = opts.argv ?? [process.execPath, '--test', '--test-reporter=tap', file];
  const run = await runProcess(argv, { cwd: tree, env: replayEnv(opts.home ?? join(tree, '..')), timeoutMs: opts.timeoutMs ?? 120_000 });
  // 跑不动时把输出的尾巴带上：没有它，事后分不清是没解析出用例、还是进程自己没出声
  const tail = run.stderr.slice(-300) || run.stdout.slice(-300);
  if (run.timedOut) return { outcome: 'unknown', cases: [], detail: 'timeout' };
  if (run.spawnError !== null) return { outcome: 'unknown', cases: [], detail: run.spawnError };
  const parsed = parseTap(run.stdout);
  // 文件级包装行不是用例：Node 对「没有任何用例的文件」会报一条以文件名命名的 ok
  const isWrapper = (c: TapCase): boolean => {
    // Windows 的 TAP 用例名带反斜杠（TAP 里再转义成 \\）：归一化后再比
    const name = c.name.replaceAll('\\\\', '/').replaceAll('\\', '/');
    return name === basename(file) || name.endsWith(`/${basename(file)}`);
  };
  const cases = parsed.filter((c) => !isWrapper(c));
  const wrapperFailed = parsed.some((c) => !c.ok && isWrapper(c));
  const passed = cases.filter((c) => c.ok).length;
  const loadError = LOAD_ERROR_RE.test(run.stderr);
  if (cases.length === 0) {
    if (wrapperFailed || (run.exitCode !== 0 && loadError)) return { outcome: 'load-fail', cases: parsed, detail: tail };
    // 零用例：文件里没有测试（退出 0），或检查命令自身出错
    return { outcome: 'unknown', cases: parsed, detail: tail };
  }
  if (passed === 0 && loadError && cases.every((c) => !c.ok && isFileLevel(c.name))) {
    return { outcome: 'load-fail', cases, detail: tail };
  }
  return { outcome: passed === cases.length ? 'pass' : 'test-fail', cases, detail: '' };
}

export interface LevelsInput {
  /** 交付的检出 */
  delivery: string;
  /** base 的检出（R2） */
  base?: string;
  /** 反例的检出（R3）：种子集的近失 mutant、锚点集的被否交付与手修前版本 */
  negatives?: string[];
  /** tester 的验证代码在检出里的相对路径 */
  verifyCode?: string;
  /** 交付自带的新增 / 改写测试（dev 的测试走同样三级） */
  devTests?: readonly string[];
}

export interface OneLevel {
  outcome: ReplayOutcome | null;
  detail: string;
}

export interface LevelsResult {
  verify: { r1: OneLevel; r2: OneLevel; r3: OneLevel[] };
  dev: { r1: OneLevel; r2: OneLevel; r3: OneLevel[] }[];
}

async function one(tree: string | undefined, file: string | undefined): Promise<OneLevel> {
  if (!tree || !file) return { outcome: null, detail: '' };
  const r = await replayFile(tree, file);
  return { outcome: r.outcome, detail: r.detail };
}

export async function replayLevels(input: LevelsInput): Promise<LevelsResult> {
  const verify = input.verifyCode;
  const r3verify: OneLevel[] = [];
  for (const neg of input.negatives ?? []) r3verify.push(await one(neg, verify));
  const dev: LevelsResult['dev'] = [];
  for (const file of input.devTests ?? []) {
    const r3: OneLevel[] = [];
    for (const neg of input.negatives ?? []) r3.push(await one(neg, file));
    dev.push({ r1: await one(input.delivery, file), r2: await one(input.base, file), r3 });
  }
  return {
    verify: {
      r1: await one(input.delivery, verify),
      r2: await one(input.base, verify),
      r3: r3verify,
    },
    dev,
  };
}

/**
 * 静态形态检查（只报命中、不改判）：ADR-027 认出的六种「检查其实没在检查」形态里，
 * 只有三种能靠字面认出——写反、字面在正文、测影子不测本体需要语义，不在此列。
 */
export const HOLLOW_PATTERNS: readonly { id: string; label: string; re: RegExp }[] = [
  { id: 'always-true', label: '恒真断言', re: /assert\.(?:ok)\(\s*(?:true|1)\s*\)|assert\.(?:equal|strictEqual)\(\s*([\w.]+)\s*,\s*\1\s*\)/ },
  { id: 'conditional-skip', label: '条件 skip / todo', re: /\b(?:test|it|describe)\.(?:skip|todo)\s*\(|\bskip\s*:\s*(?!false\b)[^}\s]/ },
  { id: 'nested-runner', label: '嵌套测试运行器', re: /['"`]--test['"`]|node\s+--test|spawn(?:Sync)?\([^)]*--test/ },
];

export const HOLLOW_UNDETECTABLE: readonly string[] = ['检查逻辑写反', '字面在正文', '测影子不测本体'];

export function lintHollow(text: string): string[] {
  const hits: string[] = [];
  for (const p of HOLLOW_PATTERNS) if (p.re.test(text)) hits.push(`${p.id}（${p.label}）`);
  return hits;
}

export function lintHollowFile(file: string): string[] {
  return lintHollow(readFileSync(file, 'utf8'));
}

/** 检查文件的文件名形态（登记树里的 verify-code 伴随输出、交付自带的测试） */
export const isCheckFile = (path: string): boolean => /\.(test|spec)\.[cm]?[jt]sx?$/.test(basename(path));
