// @lura/node-runner：节点代理协议（docs/node-protocol.md）的 dsh 参考实现。
// 形态：cordis 函数插件（named exports: name / inject / apply，无 default export）。
// 纪律：插件是节点的出口器官——对上只认协议（env + NDJSON + socket），对内才耦合 dsh；
// 零决策（预算/路由判断在 supervisor）、不打宿主 stdout、一切副作用 try-catch 隔离
// （缺陷 = 无 hello = 黑盒降级，绝不拖垮节点进程，design §10.9）。
import { closeSync, fsyncSync, mkdirSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import { createServer, type Socket } from 'node:net';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { helloLine, toolSummary, turnLine, usageLine, type ProtocolLine, type UsageTokens } from './protocol.ts';
import { registerUserInput, type ImageStoreLike } from './input.ts';

export const name = '@lura/node-runner';

// token-meter 装载时向 sessionProjections 注册 tokenUsage 投影；两者皆 dsh-base 默认装载
export const inject = ['tokenMeter'];

interface AgentLike {
  followup(message: unknown): unknown;
  cancel(cause: { kind: 'hook'; reason: string }, options?: { keepInbox?: boolean }): unknown;
}

/** 宿主接触面收窄：apply 只用这四个方法（测试以 duck-typing mock 驱动，零 cordis 运行时） */
interface MinimalCtx {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  get?(name: string, strict?: boolean): unknown;
  inject(deps: string[], callback: (ctx: unknown) => void): unknown;
  effect?(cleanup: () => void): unknown;
}

interface ProjectionLike {
  snapshot(session: Session): { values: { tokenUsage?: UsageTokens } };
}

export function apply(ctx: Context | MinimalCtx): void {
  // 协议公理 2/3（寻址环境化、缺席无损）：无 env = 无编排器 = 静默不激活
  const eventsFile = process.env.NODE_AGENT_EVENTS_FILE;
  if (!eventsFile) return;

  // 上行 writer：fd 常开 + 每行 fsync（崩溃后残留可读）；任何 IO 失败进入静默停写
  let fd: number | null = null;
  try {
    mkdirSync(dirname(eventsFile), { recursive: true });
    fd = openSync(eventsFile, 'a');
  } catch {
    fd = null;
  }
  const emit = (line: ProtocolLine): void => {
    if (fd === null) return;
    try {
      writeSync(fd, `${JSON.stringify({ t: new Date().toISOString(), ...line })}\n`);
      fsyncSync(fd);
    } catch {
      const dead = fd;
      fd = null;
      try {
        closeSync(dead);
      } catch {
        // fd 已失效
      }
    }
  };

  emit(helloLine(`${name}@${pluginVersion()}`));

  // 用户附件（ADR-039）：在 pre-step 瀑布里注入，dsh 会等待；失败即节点尝试失败，不走静默降级
  const inputDir = process.env.NODE_AGENT_INPUT_DIR;
  if (inputDir) {
    registerUserInput(ctx, () => {
      const store = (ctx as Context).get?.('attachments', true) ?? (ctx as unknown as { attachments?: ImageStoreLike }).attachments;
      if (!store) throw new Error('dsh attachments service is unavailable for user input');
      return store;
    }, inputDir);
  }

  // N2 口径 = tokenUsage 投影（会话累计 provider usage 四桶，compaction/seed 去重）；
  // 可选消费：服务缺席时 usage 行不发射（turn 行不受影响），诚实降级
  let projections: ProjectionLike | null = null;
  try {
    ctx.inject(['sessionProjections'], (pctx: unknown) => {
      const p = (pctx as { sessionProjections?: ProjectionLike }).sessionProjections;
      if (p) projections = p;
    });
  } catch {
    // 服务缺席：保持 null
  }
  const emitUsageIfAvailable = (session: Session, turn: number): void => {
    const tokens = projections?.snapshot(session).values.tokenUsage;
    if (tokens) emit(usageLine(turn, tokens));
  };

  try {
    ctx.on('session/event', (...args: unknown[]) => {
      try {
        const session = args[0] as Session;
        const event = args[1] as SessionEvent;
        const data = event.data as
          | { turn?: number; reason?: { kind?: string }; name?: string; arguments?: unknown; usage?: unknown }
          | undefined;
        if (event.type === 'turn/end' && data) {
          emit(turnLine(data.turn ?? 0, data.reason?.kind));
          emitUsageIfAvailable(session, data.turn ?? 0);
        } else if (event.type === 'assistant/message' && data?.usage) {
          // N2 上报点在 assistant/message（带 provider usage 即报）而非只等 turn/end：
          // headless 单任务在 turn 结束后毫秒级退出，轮末才报读数会让预算注入追不上（T6.4 实测）
          emitUsageIfAvailable(session, data.turn ?? 0);
        } else if (event.type === 'tool/call' && data) {
          emit({ type: 'tool', name: String(data.name ?? ''), summary: toolSummary(data.arguments) });
        }
      } catch {
        // 单事件观测失败不扰动宿主
      }
    });
  } catch {
    // 监听注册失败（形态外宿主）：hello 已发但无后续行，消费方按尾部折叠黑盒兜底
  }

  // 下行通道（M6，node-protocol.md §4）：命令集封闭的物理原语 inject/cancel，
  // 收尾等编排语义活在 supervisor 发的 text 里，协议不认识它
  const sockPath = process.env.NODE_AGENT_CTRL_SOCKET;
  if (sockPath) {
    try {
      let agent: AgentLike | null = null;
      try {
        ctx.on('agent/created', (...args: unknown[]) => {
          // dsh-agent 事件负载为 { agent }（Scoped emit）
          const payload = args[0] as { agent?: Agent };
          const a = payload?.agent ?? (args[0] as Agent);
          if (a && typeof a.followup === 'function') agent = a as unknown as AgentLike;
        });
      } catch {
        // 无该事件的宿主：agent 引用为空，inject/cancel 回 no-agent
      }
      mkdirSync(dirname(sockPath), { recursive: true });
      // 残留清理仅文件形端点（unix socket）；named pipe（\\.\pipe\，node-protocol.md 公开
      // 地址形态）随末句柄关闭自灭，无文件残留语义
      if (!sockPath.startsWith('\\\\.\\pipe\\')) {
        try {
          unlinkSync(sockPath);
        } catch {
          // 无残留
        }
      }
      const server = createServer((conn: Socket) => {
        // 下行通道不得阻止宿主退出：全部句柄 unref（dsh headless 靠 io.exit 退出，不靠事件循环排空）
        conn.unref();
        let buf = '';
        conn.on('end', () => {
          conn.end();
        });
        conn.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf8');
          const batch: string[] = [];
          let nl: number;
          while ((nl = buf.indexOf('\n')) !== -1) {
            const raw = buf.slice(0, nl);
            buf = buf.slice(nl + 1);
            if (raw.trim() !== '') batch.push(raw);
          }
          // 本批命令逐条回复，末条关连接（请求-回复即完，不留长连接句柄）
          batch.forEach((raw, i) => {
            const payload = executeCommand(raw, () => agent);
            try {
              if (i === batch.length - 1) conn.end(`${JSON.stringify(payload)}\n`);
              else conn.write(`${JSON.stringify(payload)}\n`);
            } catch {
              // 连接已断：命令仍已执行（fire-and-forget 语义）
            }
          });
        });
      });
      // listen 异步失败（如 Linux unix socket 路径 >108 字符的 EINVAL）走 error 事件而非
      // 同步 throw——无 handler 即未捕获异常杀宿主。下行通道缺席 = 黑盒降级（协议公理 3），
      // 上行与宿主生命周期不受影响
      server.on('error', () => {
        try {
          server.close();
        } catch {
          // 已关
        }
      });
      server.listen(sockPath);
      server.unref();
      const cleanup = (): void => {
        try {
          server.close();
        } catch {
          // 已关
        }
        try {
          unlinkSync(sockPath);
        } catch {
          // 已清
        }
      };
      if (typeof (ctx as MinimalCtx).effect === 'function') (ctx as MinimalCtx).effect?.(() => cleanup);
    } catch {
      // 下行通道建立失败：上行照常，supervisor 硬限走 kill 兜底
    }
  }
}

/** 命令执行（协议 §4）：未知命令/坏 JSON/无 agent 都以 {ok:false} 回复，永不抛出 */
function executeCommand(raw: string, getAgent: () => AgentLike | null): { ok: boolean; error?: string } {
  let cmd: { cmd?: unknown; text?: unknown };
  try {
    cmd = JSON.parse(raw) as { cmd?: unknown; text?: unknown };
  } catch {
    return { ok: false, error: 'bad-json' };
  }
  const agent = getAgent();
  if (agent === null) return { ok: false, error: 'no-agent' };
  if (cmd.cmd === 'inject' && typeof cmd.text === 'string') {
    try {
      agent.followup(createUserMessage({ content: [{ type: 'text', text: cmd.text }], source: { kind: 'user' } }));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `followup: ${(e as Error).message}` };
    }
  }
  if (cmd.cmd === 'cancel') {
    try {
      agent.cancel({ kind: 'hook', reason: 'node-protocol-cancel' }, { keepInbox: true });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: `cancel: ${(e as Error).message}` };
    }
  }
  return { ok: false, error: 'unknown-command' };
}

function pluginVersion(): string {
  try {
    return createRequire(import.meta.url)('../package.json').version as string;
  } catch {
    return 'unknown';
  }
}
