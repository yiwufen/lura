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
  /** 响应 id = 客户端请求 id（整数）；服务端请求 id 可为整数或字符串（协议 RequestId） */
  id?: number | string;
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
    // 宿主先关 stdin（EPIPE / ERR_STREAM_DESTROYED）：没有 error 监听的流会把进程炸掉——
    // 视同退出，pending 全部拒绝，后续 send 立即失败；真正的 exit 由 bridge 的 closed 兜底
    child.stdin?.on('error', () => {
      this.exited = true;
      this.exitError = new Error('codex app-server stdin 已关闭');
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
      // 有 method = 宿主通知或服务端请求（id + method），必须先判——服务端请求 id 与客户端命名空间
      // 重叠（宿主从 0 起整数递增，客户端从 1 起），先查 pending 会把请求误当响应消费掉
      if (typeof msg.method === 'string') {
        if (msg.id !== undefined) this.replyUnsupported(msg.id);
        try {
          this.onNotification(msg.method, msg.params);
        } catch {
          // 通知处理异常不扰动 RPC 层（宿主仍是真相源）
        }
      } else if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id);
        if (p === undefined) continue;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error !== undefined && msg.error !== null) {
          p.reject(new Error(rpcErrorMessage(msg.error)));
        } else {
          p.resolve(msg.result);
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

  /** 服务端请求（approval / requestUserInput / auth 刷新等）桥接不受理：回 -32601，宿主不至于悬挂等待 */
  private replyUnsupported(id: number | string): void {
    try {
      this.send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'bridge does not serve server requests' } });
    } catch {
      // 宿主已退出：无从回复
    }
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
