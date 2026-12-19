/**
 * codex app-server 的 newline-delimited JSON-RPC 客户端（stdio）。只做请求/通知多路复用与
 * 行缓冲，不解释业务语义；宿主退出即 fail-all pending（不悬挂）。
 */
import type { ChildProcess } from 'node:child_process';

export interface RpcError {
  code?: unknown;
  message?: unknown;
  data?: unknown;
}

interface WireMessage {
  id?: number;
  result?: unknown;
  error?: RpcError | null;
  method?: string;
  params?: unknown;
}

export type NotificationHandler = (method: string, params: unknown) => void;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class JsonRpc {
  private buf = '';
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private exited = false;
  private exitError: Error | null = null;
  private readonly child: ChildProcess;
  private readonly onNotification: NotificationHandler;

  // Node 24 strip-only：禁参数属性（字段显式声明）
  constructor(child: ChildProcess, onNotification: NotificationHandler) {
    this.child = child;
    this.onNotification = onNotification;
    child.stdout?.on('data', (chunk: Buffer) => this.onData(chunk));
    child.on('exit', (code, signal) => {
      this.exited = true;
      this.exitError = new Error(`codex app-server 已退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`);
      this.failAll();
    });
    child.on('error', (e) => {
      this.exited = true;
      this.exitError = e;
      this.failAll();
    });
  }

  private onData(chunk: Buffer): void {
    this.buf += chunk.toString('utf8');
    let nl: number;
    while ((nl = this.buf.indexOf('\n')) !== -1) {
      const raw = this.buf.slice(0, nl);
      this.buf = this.buf.slice(nl + 1);
      if (raw.trim() === '') continue;
      let msg: WireMessage;
      try {
        msg = JSON.parse(raw) as WireMessage;
      } catch {
        continue;
      }
      if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (p === undefined) continue;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error !== undefined && msg.error !== null) {
          p.reject(new Error(rpcErrorMessage(msg.error)));
        } else {
          p.resolve(msg.result);
        }
      } else if (typeof msg.method === 'string') {
        try {
          this.onNotification(msg.method, msg.params);
        } catch {
          // 通知处理异常不扰动 RPC 层（宿主仍是真相源）
        }
      }
    }
  }

  get hasExited(): boolean {
    return this.exited;
  }

  send(msg: unknown): void {
    if (this.exited) throw this.exitError ?? new Error('codex app-server 已退出');
    const stdin = this.child.stdin;
    if (stdin === null) throw new Error('codex app-server stdin 不可用');
    stdin.write(`${JSON.stringify(msg)}\n`);
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) });
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e as Error);
      }
    });
  }

  close(): void {
    try {
      this.child.stdin?.end();
    } catch {
      // 已关闭
    }
  }

  private failAll(): void {
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(this.exitError ?? new Error('codex app-server 已退出'));
    }
    this.pending.clear();
  }
}

function rpcErrorMessage(err: RpcError): string {
  const message = typeof err.message === 'string' ? err.message : 'unknown error';
  return err.code !== undefined ? `${message}（code=${String(err.code)}）` : message;
}
