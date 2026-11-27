/**
 * 黑盒驱动产品：只经 CLI 子进程（node <仓库>/src/cli.ts run …）。评估器不 import 产品代码。
 * 单元身份编码在项目 slug 里（eval-<id>-<arm>-r<n>），事件目录一单元一文件——不靠解析 stdout 定位 run。
 */
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { killByEnv, runProcess, tail } from './proc.ts';
import { eventsDir } from './refs.ts';

export interface LaunchInput {
  /** 产品仓库根：被测的就是它的 src/cli.ts 与 presets/ */
  repo: string;
  /** 隔离编排 home */
  home: string;
  project: string;
  task: string;
  /** 缺省 = 产品缺省路径（compose 两段式） */
  graph?: string;
  /** 项目不存在时的注册源（仅本地路径） */
  source?: string;
  base?: string;
  /** 缺省 = 产品仓库的 presets/（候选变体经此传入） */
  presets?: string;
  fake?: boolean;
  /** 仅 --fake 下合法 */
  inject?: string;
  /** 透传给产品 run 的其余旗标（成对给出，如 ['--node-model', 'verify=a/b']） */
  extraArgs?: readonly string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

export interface LaunchResult {
  exitCode: number | null;
  timedOut: boolean;
  spawnError: string | null;
  stdoutTail: string;
  stderrTail: string;
  runId: string | null;
  eventsFile: string | null;
  /** 超时终止后按隔离 dsh home 清扫掉的孤儿会话数；没超时为 null */
  orphansKilled: number | null;
}

const RUN_LINE_RE = /^run: (r\S+)$/m;

export function productArgv(input: LaunchInput): string[] {
  const argv = [
    join(input.repo, 'src', 'cli.ts'),
    'run',
    '--project',
    input.project,
    '--task',
    input.task,
    '--home',
    input.home,
    '--presets',
    input.presets ?? join(input.repo, 'presets'),
  ];
  if (input.graph !== undefined) argv.push('--graph', input.graph);
  if (input.source !== undefined) argv.push('--source', input.source);
  if (input.base !== undefined) argv.push('--base', input.base);
  if (input.fake) argv.push('--fake');
  if (input.inject !== undefined) argv.push('--inject', input.inject);
  argv.push(...(input.extraArgs ?? []));
  return argv;
}

/** 事件目录里最新的日志：同项目多次发起时取 mtime 最新的一份 */
export function newestEventFile(dir: string): { runId: string; file: string } | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  if (files.length === 0) return null;
  const newest = files.map((f) => ({ f, m: statSync(join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m)[0]!;
  return { runId: newest.f.slice(0, -'.jsonl'.length), file: join(dir, newest.f) };
}

/** 评估起的每个产品进程都带隔离的 dsh home：会话档、profile 读取与装配全落在 <编排 home>/dsh，绝不继承调用方的 DSH_HOME */
export function dshHomeOf(home: string): string {
  return join(home, 'dsh');
}

export function isolatedEnv(home: string, base?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...(base ?? process.env), DSH_HOME: dshHomeOf(home) };
}

/** 产品 CLI 的 argv（无 shell）；input.env 里即使带了 DSH_HOME 也被隔离值覆盖 */
export async function launchProduct(input: LaunchInput): Promise<LaunchResult> {
  // 隔离 home 由启动器保证存在：产品的 run 不会替调用方建 home
  mkdirSync(input.home, { recursive: true });
  const run = await runProcess([process.execPath, ...productArgv(input)], {
    cwd: input.cwd,
    env: isolatedEnv(input.home, input.env),
    timeoutMs: input.timeoutMs ?? 3 * 3600_000,
  });
  // 被超时终止的 CLI 可能留下自成进程组的节点会话：按本单元的隔离 dsh home 清扫，不让它们脱账续烧
  const orphansKilled = run.timedOut ? killByEnv('DSH_HOME', dshHomeOf(input.home)) : null;
  const found = newestEventFile(eventsDir(input.home, input.project));
  const declared = RUN_LINE_RE.exec(run.stdout)?.[1] ?? null;
  return {
    exitCode: run.exitCode,
    timedOut: run.timedOut,
    spawnError: run.spawnError,
    stdoutTail: tail(run.stdout),
    stderrTail: tail(run.stderr),
    runId: declared ?? found?.runId ?? null,
    eventsFile: found !== null && declared === found.runId ? found.file : found?.file ?? null,
    orphansKilled,
  };
}

/** 三方对账：events 推导的终态、CLI 退出码、stdout 末行三者不一致即 invalid，不择一 */
export function reconcile(exitCode: number | null, declaredRun: string | null, factsRun: string | null, status: string | null): string[] {
  const issues: string[] = [];
  if (declaredRun !== null && factsRun !== null && declaredRun !== factsRun) issues.push(`stdout 声明的 run（${declaredRun}）与事件日志（${factsRun}）不一致`);
  if (exitCode === null) issues.push('CLI 没有给出退出码');
  else if (status === 'delivered' && exitCode !== 0) issues.push(`delivered 但退出码 ${exitCode}`);
  else if (status === 'failed' && exitCode !== 1) issues.push(`failed 但退出码 ${exitCode}`);
  return issues;
}
