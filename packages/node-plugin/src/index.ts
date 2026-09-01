// @dsh-orchestra/node-runner：节点代理协议（docs/node-protocol.md）的 dsh 参考实现。
// 形态：cordis 函数插件（named exports: name / inject / apply，无 default export）。
// 纪律：插件是节点的出口器官——对上只认协议（env + NDJSON），对内才耦合 dsh；
// 零决策（预算/路由判断在 supervisor）、不打宿主 stdout、一切副作用 try-catch 隔离
// （缺陷 = 无 hello = 黑盒降级，绝不拖垮节点进程，node-plugin.md P2）。
import { closeSync, fsyncSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { createRequire } from 'node:module';
import type { Context } from '@deepseek-ai/cordis';
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session';
import { helloLine, toolSummary, turnLine, usageLine, type ProtocolLine, type UsageTokens } from './protocol.ts';

export const name = '@dsh-orchestra/node-runner';

// token-meter 装载时向 sessionProjections 注册 tokenUsage 投影；两者皆 dsh-base 默认装载
export const inject = ['tokenMeter'];

interface MinimalCtx {
  on(event: 'session/event', listener: (session: Session, event: SessionEvent) => void): unknown;
  inject(deps: string[], callback: (ctx: unknown) => void): unknown;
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

  try {
    ctx.on('session/event', (session: Session, event: SessionEvent) => {
      try {
        const data = event.data as
          | { turn?: number; reason?: { kind?: string }; name?: string; arguments?: unknown }
          | undefined;
        if (event.type === 'turn/end' && data) {
          emit(turnLine(data.turn ?? 0, data.reason?.kind));
          const tokens = projections?.snapshot(session).values.tokenUsage;
          if (tokens) emit(usageLine(data.turn ?? 0, tokens));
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
}

function pluginVersion(): string {
  try {
    return createRequire(import.meta.url)('../package.json').version as string;
  } catch {
    return 'unknown';
  }
}
