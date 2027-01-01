// 手写最小 Node API 声明：仓库纪律是零 npm 依赖（roadmap §2「dev 依赖零」），
// 不引 @types/node。只声明本项目实际用到的 API；用到新 API 时在此补签签名。
declare const performance: { readonly timeOrigin: number; now(): number };
declare const process: {
  env: Record<string, string | undefined>;
  execPath: string;
  argv: string[];
  stdout: { write(s: string): boolean };
  stderr: { write(s: string): boolean };
  /** 负 pid = 进程组 kill（implementation §4：带走 dsh 的 bash 子孙） */
  kill(pid: number, signal?: string | number): boolean;
  exit(code?: number): never;
  /** 优雅关闭（implementation §4）：SIGINT/SIGTERM → AbortController.abort() */
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void;
  off(event: 'SIGINT' | 'SIGTERM', listener: () => void): void;
};
declare class AbortSignal {
  aborted: boolean;
  onabort: (() => void) | null;
}
declare class AbortController {
  signal: AbortSignal;
  abort(): void;
}
declare class TextDecoder {
  decode(data: Uint8Array): string;
}
declare function setTimeout(callback: () => void, ms: number): object;
declare function clearTimeout(handle: object): void;
interface ImportMeta {
  /** Node ≥20.11：模块文件所在目录（内置图/夹具定位用，不依赖 cwd） */
  readonly dirname: string;
}
declare module 'node:child_process' {
  export interface ExecFileOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    encoding?: string;
    maxBuffer?: number;
    timeout?: number;
    killSignal?: string;
    windowsHide?: boolean;
  }
  export interface ExecFileError extends Error {
    code?: number | string;
    killed?: boolean;
    stdout?: string | Uint8Array;
    stderr?: string | Uint8Array;
  }
  export function execFile(
    file: string,
    args: readonly string[],
    options: ExecFileOptions,
    callback: (
      err: ExecFileError | null,
      stdout: string | Uint8Array,
      stderr: string | Uint8Array,
    ) => void,
  ): void;
  export interface SpawnOptions {
    cwd?: string;
    env?: Record<string, string | undefined>;
    detached?: boolean;
    stdio?: string | string[];
  }
  export interface ChildProcess {
    pid: number;
    on(event: 'exit', listener: (code: number | null, signal: string | null) => void): ChildProcess;
    kill(signal?: string): boolean;
  }
  export function spawn(file: string, args: readonly string[], options?: SpawnOptions): ChildProcess;
}

declare module 'node:fs' {
  export function openSync(path: string, flags: string): number;
  export function writeSync(fd: number, data: string | Uint8Array): number;
  export function fsyncSync(fd: number): void;
  export function closeSync(fd: number): void;
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readFileSync(path: string): Uint8Array;
  export function writeFileSync(path: string, data: string | Uint8Array): void;
  export function appendFileSync(path: string, data: string | Uint8Array): void;
  export function mkdirSync(path: string, options: { recursive: true }): string | undefined;
  export function existsSync(path: string): boolean;
  export function readdirSync(path: string): string[];
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function cpSync(src: string, dest: string, options: { recursive: true }): void;
  export function mkdtempSync(prefix: string): string;
  export function statSync(path: string): {
    isDirectory(): boolean;
    isFile(): boolean;
    size: number;
  };
}

declare module 'node:path' {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(p: string): string;
  export function basename(p: string, ext?: string): string;
  export function isAbsolute(p: string): boolean;
  export function relative(from: string, to: string): string;
}

declare module 'node:os' {
  export function tmpdir(): string;
  export function homedir(): string;
  export function cpus(): unknown[];
  /** 宿主机平台（'win32' | 'linux' | 'darwin'…）：测试面按能力分支断言用 */
  export function platform(): string;
}

declare module 'node:crypto' {
  export function randomUUID(): string;
  export interface Hash {
    update(data: string | Uint8Array): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: string): Hash;
}

declare module 'node:test' {
  export interface TestContext {
    after(fn: () => void): void;
    skip(msg?: string): void;
  }
  export function test(
    name: string,
    fn: (t: TestContext) => void | Promise<void>,
  ): void;
}

declare module 'node:assert' {
  export function ok(v: unknown, msg?: string): void;
  export function equal(a: unknown, b: unknown, msg?: string): void;
  export function strictEqual<T>(a: unknown, b: T, msg?: string): void;
  export function deepStrictEqual(a: unknown, b: unknown, msg?: string): void;
  export function throws(fn: () => unknown, matcher?: unknown, msg?: string): void;
  export function rejects(
    fn: () => Promise<unknown>,
    matcher?: unknown,
    msg?: string,
  ): Promise<void>;
}
