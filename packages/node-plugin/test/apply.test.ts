/**
 * 插件独立测试（T5.1）：apply 的全部行为经 MinimalCtx mock 驱动，
 * 不需要 cordis 运行时、不需要 dsh、不需要 orchestra——组合不集成的测试面。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply } from '../src/index.ts';

interface MockCtx {
  onCalls: number;
  injectCalls: number;
  emit(session: unknown, event: unknown): void;
}

function mockCtx(): MockCtx {
  const listeners: Array<(s: unknown, e: unknown) => void> = [];
  return {
    onCalls: 0,
    injectCalls: 0,
    on(_e: string, l: (s: unknown, e: unknown) => void) {
      this.onCalls++;
      listeners.push(l);
    },
    inject(_deps: string[], _cb: (c: unknown) => void) {
      this.injectCalls++;
    },
    emit(session: unknown, event: unknown) {
      for (const l of listeners) l(session, event);
    },
  };
}

function linesOf(file: string): Record<string, unknown>[] {
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

test('apply 无 NODE_AGENT_EVENTS_FILE：静默不激活（协议公理 2/3）', () => {
  delete process.env.NODE_AGENT_EVENTS_FILE;
  const ctx = mockCtx();
  apply(ctx); // 不得抛错
  assert.equal(ctx.onCalls, 0);
  assert.equal(ctx.injectCalls, 0);
});

test('apply 有 env：hello 先行落盘（proto=1、impl 含包名），并挂 session/event 监听', () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-runner-'));
  try {
    const file = join(dir, 'events.jsonl');
    process.env.NODE_AGENT_EVENTS_FILE = file;
    const ctx = mockCtx();
    apply(ctx);
    const [hello] = linesOf(file);
    assert.equal(hello.type, 'hello');
    assert.equal(hello.proto, 1);
    assert.match(String(hello.impl), /^@dsh-orchestra\/node-runner@\d+\.\d+\.\d+$/);
    assert.ok(typeof hello.t === 'string');
    assert.equal(ctx.onCalls, 1);
  } finally {
    delete process.env.NODE_AGENT_EVENTS_FILE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('turn/end → turn 行 reason 原样透传；投影缺席时 usage 行不发射（诚实降级）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-runner-'));
  try {
    const file = join(dir, 'events.jsonl');
    process.env.NODE_AGENT_EVENTS_FILE = file;
    const ctx = mockCtx();
    apply(ctx);
    ctx.emit({}, { type: 'turn/end', data: { turn: 3, reason: { kind: 'max-tokens' } } });
    ctx.emit({}, { type: 'turn/end', data: { turn: 4, reason: { kind: 'completed' } } });
    const lines = linesOf(file);
    assert.equal(lines.filter((l) => l.type === 'turn').length, 2);
    const t3 = lines.find((l) => l.type === 'turn' && l.n === 3);
    assert.equal(t3?.reason, 'max-tokens');
    assert.equal(lines.filter((l) => l.type === 'usage').length, 0);
  } finally {
    delete process.env.NODE_AGENT_EVENTS_FILE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('tool/call → 观测行，长参数截断为摘要', () => {
  const dir = mkdtempSync(join(tmpdir(), 'node-runner-'));
  try {
    const file = join(dir, 'events.jsonl');
    process.env.NODE_AGENT_EVENTS_FILE = file;
    const ctx = mockCtx();
    apply(ctx);
    ctx.emit({}, { type: 'tool/call', data: { name: 'bash', arguments: { command: 'x'.repeat(500) } } });
    const [tool] = linesOf(file).filter((l) => l.type === 'tool');
    assert.equal(tool.name, 'bash');
    assert.ok(String(tool.summary).length <= 102);
  } finally {
    delete process.env.NODE_AGENT_EVENTS_FILE;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('上行文件不可写：apply 不抛（缺陷=黑盒降级，绝不拖垮节点进程）', () => {
  process.env.NODE_AGENT_EVENTS_FILE = '/dev/null/under-dev-null/events.jsonl';
  const ctx = mockCtx();
  apply(ctx); // 不得抛错
  ctx.emit({}, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } });
  delete process.env.NODE_AGENT_EVENTS_FILE;
});
