/**
 * 下行通道（M6，node-protocol.md §4）独立测试：真 unix socket + mock agent——
 * inject/cancel 物理原语、坏命令 no-agent 回复、agent 捕获经 agent/created。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { apply } from '../src/index.ts';

interface MockAgent {
  followups: string[];
  cancels: number;
  followup(message: unknown): void;
  cancel(cause: unknown, options?: unknown): void;
}

function mockAgent(): MockAgent {
  return {
    followups: [],
    cancels: 0,
    followup(message: unknown) {
      const m = message as { content?: Array<{ type?: string; text?: string }> };
      this.followups.push(m.content?.map((c) => c.text ?? '').join('') ?? '');
    },
    cancel() {
      this.cancels += 1;
    },
  };
}

interface MockCtx {
  emit(event: string, ...args: unknown[]): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  inject(_deps: string[], _cb: (c: unknown) => void): void;
  effect?(cleanup: () => void): void;
  cleanup?: () => void;
}

function mockCtx(): MockCtx & { cleanup(): void } {
  const listeners = new Map<string, Array<(...a: unknown[]) => void>>();
  const cleanups: Array<() => void> = [];
  return {
    emit(event: string, ...args: unknown[]) {
      for (const l of listeners.get(event) ?? []) l(...args);
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      const cur = listeners.get(event) ?? [];
      cur.push(listener);
      listeners.set(event, cur);
    },
    inject() {},
    effect(cleanup: () => void) {
      cleanups.push(cleanup);
    },
    cleanup() {
      for (const c of cleanups) c();
    },
  };
}

function send(sockPath: string, lines: string[]): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    const conn = connect(sockPath);
    const replies: Array<Record<string, unknown>> = [];
    let buf = '';
    conn.on('connect', () => {
      for (const l of lines) conn.write(`${l}\n`);
    });
    conn.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      let nl: number;
      while ((nl = buf.indexOf('\n')) !== -1) {
        replies.push(JSON.parse(buf.slice(0, nl)) as Record<string, unknown>);
        buf = buf.slice(nl + 1);
      }
      if (replies.length >= lines.length) {
        conn.end();
        resolve(replies);
      }
    });
    conn.on('error', reject);
  });
}

function waitReady(sockPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tryConnect = (): void => {
      const conn = connect(sockPath);
      conn.on('connect', () => {
        conn.end();
        resolve();
      });
      conn.on('error', () => {
        if (Date.now() - t0 > 3000) reject(new Error('socket not ready'));
        else setTimeout(tryConnect, 30);
      });
    };
    tryConnect();
  });
}

test('下行通道：inject → followup（UserMessage 文本）、cancel → cancel、坏命令与无 agent 的回复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-runner-ctrl-'));
  try {
    const eventsFile = join(dir, 'events.jsonl');
    // 下行端点按平台取形（win32 named pipe / POSIX unix socket，ADR-020 双形）
    const sockPath =
      process.platform === 'win32'
        ? `\\\\.\\pipe\\node-runner-ctrl-test-${process.pid}`
        : join(dir, 'ctrl.sock');
    process.env.NODE_AGENT_EVENTS_FILE = eventsFile;
    process.env.NODE_AGENT_CTRL_SOCKET = sockPath;

    const ctx = mockCtx();
    apply(ctx); // 尚无 agent
    await waitReady(sockPath);

    // 无 agent：inject/cancel 回 no-agent，不抛
    const r0 = await send(sockPath, ['{"cmd":"inject","text":"hi"}']);
    assert.equal(r0[0]!.ok, false);
    assert.equal(r0[0]!.error, 'no-agent');

    // agent 经 agent/created 捕获后命令生效
    const agent = mockAgent();
    ctx.emit('agent/created', { agent });
    const r1 = await send(sockPath, [
      '{"cmd":"inject","text":"预算将尽，请收尾并按完成标准提交"}',
      '{"cmd":"cancel"}',
      'not-json',
      '{"cmd":"wrapup"}',
    ]);
    assert.deepEqual(
      r1.map((r) => [r.ok, r.error]),
      [
        [true, undefined],
        [true, undefined],
        [false, 'bad-json'],
        [false, 'unknown-command'],
      ],
    );
    assert.deepEqual(agent.followups, ['预算将尽，请收尾并按完成标准提交']);
    assert.equal(agent.cancels, 1);
    ctx.cleanup?.(); // 关闭 socket server，否则测试进程等事件循环不退
  } finally {
    delete process.env.NODE_AGENT_EVENTS_FILE;
    delete process.env.NODE_AGENT_CTRL_SOCKET;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('下行通道缺席（无 NODE_AGENT_CTRL_SOCKET）：插件只走上行，照常工作', () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-runner-ctrl-'));
  try {
    process.env.NODE_AGENT_EVENTS_FILE = join(dir, 'events.jsonl');
    delete process.env.NODE_AGENT_CTRL_SOCKET;
    const ctx = mockCtx();
    apply(ctx); // 不得抛
    ctx.emit('session/event', {}, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
    assert.ok(true);
  } finally {
    delete process.env.NODE_AGENT_EVENTS_FILE;
    rmSync(dir, { recursive: true, force: true });
  }
});
