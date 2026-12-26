/**
 * agy acp 的 newline-delimited JSON-RPC 2.0 客户端（stdio）。
 * 相比 codex 桥接，ACP 宿主会发服务端请求（如 session/request_permission）：
 * 支持通过 onRequest 回调显式受理，未受理的方法回 -32601，防止宿主悬挂等待。
 * timeoutMs <= 0 表示无 RPC 层超时（用于覆盖整轮 turn 的 session/prompt）。
 */
import type { ChildProcess } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';

export interface RpcError {
  code?: unknown;
  message?: unknown;
  data?: unknown;
}

interface WireMessage {
  id?: number | string | null;
  result?: unknown;
  error?: RpcError | null;
  method?: string;
  params?: unknown;
}

export type NotificationHandler = (method: string, params: unknown) => void;
export type ServerRequestResult = { handled: true; result: unknown } | { handled: false };
export type ServerRequestHandler = (method: string, params: unknown) => ServerRequestResult | Promise<ServerRequestResult>;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class AcpJsonRpc {
  private buf = '';
  private readonly decoder = new StringDecoder('utf8');
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private exited = false;
  private stdinClosed = false;
  private exitError: Error | null = null;
  private readonly child: ChildProcess;
  private readonly onNotification: NotificationHandler;
  private readonly onRequest: ServerRequestHandler | null;

  constructor(
    child: ChildProcess,
    onNotification: NotificationHandler,
    onRequest: ServerRequestHandler | null = null,
  ) {
    this.child = child;
    this.onNotification = onNotification;
    this.onRequest = onRequest;
    child.stdout?.on('data', (chunk: Buffer) => this.onData(chunk));
    child.stdout?.on('end', () => this.flushDecoder());
    child.on('exit', (code, signal) => {
      this.exited = true;
      this.exitError = new Error(`agy acp 已退出（code=${code ?? 'null'}, signal=${signal ?? 'null'}）`);
      // 宿主写完最终 JSON-RPC 响应（如 session/prompt result）后立刻退出时，exit 可能先于最后一块 stdout 到达：
      // 等待 stdout end 或短宽限后再 failAll，防止合法响应被误判成进程异常退出
      if (child.stdout === null || child.stdout.readableEnded) {
        this.flushDecoder();
        this.failAll();
      } else {
        let settled = false;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          clearTimeout(grace);
          this.flushDecoder();
          this.failAll();
        };
        const grace = setTimeout(finish, 500);
        grace.unref?.();
        child.stdout.once('end', finish);
      }
    });
    child.on('error', (e) => {
      this.exited = true;
      this.exitError = e;
      this.failAll();
    });
    // stdin 管道断开不代表子进程已退出：仅标记不可写并终止挂起请求，保持 hasExited=false 让调用方仍可执行 terminate(child)
    child.stdin?.on('error', () => {
      this.stdinClosed = true;
      this.exitError ??= new Error('agy acp stdin 已关闭');
      this.failAll();
    });
  }

  private onData(chunk: Buffer): void {
    this.buf += this.decoder.write(chunk);
    this.drainBuffer();
  }

  private flushDecoder(): void {
    const tail = this.decoder.end();
    if (tail.length > 0) {
      this.buf += tail;
      this.drainBuffer();
    }
  }

  private drainBuffer(): void {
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
      // 有 method = 宿主通知或服务端请求（非 null id + method），必须先判——服务端请求 id 与客户端命名空间可能重叠
      if (typeof msg.method === 'string') {
        if (msg.id !== undefined && msg.id !== null) {
          this.handleServerRequest(msg.id, msg.method, msg.params);
        } else {
          try {
            this.onNotification(msg.method, msg.params);
          } catch {
            // 通知处理异常不扰动 RPC 层
          }
        }
      } else if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (p === undefined) continue;
        this.pending.delete(msg.id);
        if (p.timer !== null) clearTimeout(p.timer);
        if (msg.error !== undefined && msg.error !== null) {
          p.reject(new Error(rpcErrorMessage(msg.error)));
        } else {
          p.resolve(msg.result);
        }
      }
    }
  }

  private handleServerRequest(id: number | string, method: string, params: unknown): void {
    if (this.onRequest === null) {
      this.replyError(id, -32601, 'bridge does not serve server requests');
      return;
    }
    void Promise.resolve()
      .then(() => this.onRequest!(method, params))
      .then(
        (res) => {
          if (res.handled) this.replyResult(id, res.result);
          else this.replyError(id, -32601, `unsupported server request: ${method}`);
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          this.replyError(id, -32603, message);
        },
      );
  }

  private replyResult(id: number | string, result: unknown): void {
    try {
      this.send({ jsonrpc: '2.0', id, result });
    } catch {
      // 宿主已退出：无从回复
    }
  }

  private replyError(id: number | string, code: number, message: string): void {
    try {
      this.send({ jsonrpc: '2.0', id, error: { code, message } });
    } catch {
      // 宿主已退出：无从回复
    }
  }

  get hasExited(): boolean {
    return this.exited;
  }

  send(msg: unknown): void {
    if (this.exited || this.stdinClosed) throw this.exitError ?? new Error('agy acp 已退出');
    const stdin = this.child.stdin;
    if (stdin === null) throw new Error('agy acp stdin 不可用');
    stdin.write(`${JSON.stringify(msg)}\n`);
  }

  notify(method: string, params?: unknown): void {
    this.send({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) });
  }

  request(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`${method} 超时（${timeoutMs}ms）`));
            }, timeoutMs)
          : null;
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        if (timer !== null) clearTimeout(timer);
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
      if (p.timer !== null) clearTimeout(p.timer);
      p.reject(this.exitError ?? new Error('agy acp 已退出'));
    }
    this.pending.clear();
  }
}

function rpcErrorMessage(err: RpcError): string {
  const message = typeof err.message === 'string' ? err.message : 'unknown error';
  return err.code !== undefined ? `${message}（code=${String(err.code)}）` : message;
}
