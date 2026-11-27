/**
 * 子进程执行：execFile / spawn + argv，无 shell（与运行时同一纪律）。
 * 超时按进程组终止——`node --test` 会再派生文件级子进程，只杀直接子进程会留孤儿。
 */
import { spawn } from 'node:child_process';

export interface RunOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxBuffer?: number;
}

/**
 * 评估器派生的子进程不继承外层测试运行器的上下文：`NODE_TEST_CONTEXT` 一旦被嵌套的 `node --test`
 * 继承，内层会把自己当成测试子进程——零用例执行也退出 0（ADR-027 认出的「嵌套测试运行器空转」）。
 */
export function childEnv(env?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...(env ?? process.env) };
  for (const key of Object.keys(out)) if (key.startsWith('NODE_TEST_')) delete out[key];
  return out;
}

export interface RunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError: string | null;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_BUFFER = 64 * 1024 * 1024;

export async function runProcess(argv: readonly string[], opts: RunOptions): Promise<RunResult> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBuffer = opts.maxBuffer ?? DEFAULT_MAX_BUFFER;
  const group = process.platform !== 'win32';
  return new Promise((resolve) => {
    const child = spawn(argv[0]!, [...argv.slice(1)], {
      cwd: opts.cwd,
      env: childEnv(opts.env),
      detached: group,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError: string | null = null;
    let overflow: string | null = null;
    let done = false;
    const finish = (exitCode: number | null): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({
        exitCode,
        stdout: overflow ?? stdout,
        stderr,
        timedOut,
        spawnError,
      });
    };
    const collect = (which: 'stdout' | 'stderr'): ((chunk: Buffer) => void) => (chunk) => {
      const text = chunk.toString();
      if (which === 'stdout') stdout += text;
      else stderr += text;
      if (stdout.length + stderr.length > maxBuffer) overflow = `${stdout.slice(0, maxBuffer)}\n[output truncated]`;
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child, group);
    }, timeoutMs);
    child.on('error', (err) => {
      spawnError = err.message;
    });
    child.on('close', (code) => finish(code));
  });
}

function killGroup(child: ReturnType<typeof spawn>, group: boolean): void {
  try {
    if (group && child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    // 组已不在：close 事件仍会到达
  }
}

/** 输出尾部：日志与报错只留最后若干字符 */
export function tail(text: string, max = 600): string {
  return text.length > max ? text.slice(-max) : text;
}
