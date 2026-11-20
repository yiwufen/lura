/**
 * B 层进程内集成（提案 §5.2）：真 cordis Context + 真 dsh-skill + 真 dsh-tool-skill
 * + delegate，手动驱动 agent/pre-step waterfall，断言目录注入消息含 dsh-orchestra
 * 条目（目录条目 ⇄ 装配的因果钉进回归）。零 LLM 零 token：不发模型请求，
 * dsh-tool-skill 声明的 ambient 服务（agents/tools/workingDirectory）以最小桩提供。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Context, type Fiber } from '@deepseek-ai/cordis';
import SkillRegistry from '@deepseek-ai/dsh-skill';
import * as toolSkill from '@deepseek-ai/dsh-tool-skill';
import * as delegate from '../src/index.ts';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

interface CatalogEntry {
  name: string;
  description: string;
}

interface AnyMessage {
  source?: { kind?: string; entries?: CatalogEntry[] };
}

// dsh-tool-skill 的目录处理器（agent/pre-step）经 catalogHistory(agent) 读会话：
// surface.nodes 为可见集、seq/eventAt 为历史索引；seq=0 + 空 eventAt = 「从未发布」分支
function duckAgent(): object {
  return { session: { surface: { nodes: new Set() }, seq: 0, eventAt: () => undefined } };
}

// tool-skill inject = ['agents','tools','skills','workingDirectory']：
// skills 由真 SkillRegistry 提供，其余三件以最小桩提供（cordis 服务注册咽喉 =
// ctx.reflect.provide，随本插件 fiber 卸载反注册）
function ambientStubs(): { name: string; apply: (ctx: Context) => void } {
  return {
    name: 'test-ambient-stubs',
    apply(ctx) {
      ctx.reflect.provide('agents', {});
      const registeredTools = new Map<string, object>();
      ctx.reflect.provide('tools', {
        register(tool: { name: string }): void {
          registeredTools.set(tool.name, tool);
        },
        get(name: string): object | undefined {
          // tool-skill 以恒等判断（get(...) === 注册的 tool）决定是否发目录
          return registeredTools.get(name);
        },
      });
      ctx.reflect.provide('workingDirectory', {
        ensure: async (): Promise<string> => process.cwd(),
      });
    },
  };
}

async function mountCatalogStack(withDelegate: boolean): Promise<{ ctx: Context; fibers: Fiber[] }> {
  const ctx = new Context();
  const fibers: Fiber[] = [];
  fibers.push(await ctx.plugin(SkillRegistry));
  fibers.push(await ctx.plugin(ambientStubs()));
  fibers.push(await ctx.plugin({ name: toolSkill.name, inject: toolSkill.inject, apply: toolSkill.apply }));
  if (withDelegate) fibers.push(await ctx.plugin({ name: delegate.name, inject: delegate.inject, apply: delegate.apply }));
  return { ctx, fibers };
}

async function drivePreStep(ctx: Context): Promise<AnyMessage[]> {
  const decision = await ctx.waterfall(
    'agent/pre-step',
    {
      agent: duckAgent(),
      messages: [],
      turn: 1,
      step: 1,
      signal: new AbortController().signal,
      modelSelection: {},
    },
    () => ({ kind: 'enter', messages: [] }),
  );
  return (decision as { messages: AnyMessage[] }).messages ?? [];
}

test('正向：真 cordis + dsh-skill + tool-skill + delegate → catalog 注入消息含 dsh-orchestra', async () => {
  const previous = process.env.ORCH_NODE;
  delete process.env.ORCH_NODE;
  const { ctx, fibers } = await mountCatalogStack(true);
  try {
    const messages = await drivePreStep(ctx);
    const catalog = messages.find((m) => m.source?.kind === 'skill-catalog');
    assert.ok(catalog, 'agent/pre-step 未注入 skill-catalog 消息');
    const entry = catalog.source!.entries!.find((e) => e.name === 'dsh-orchestra');
    assert.ok(entry, 'catalog 条目缺 dsh-orchestra');
    assert.ok(entry.description.length <= 500, `目录条目 description ${entry.description.length} 字符超 500`);
    assert.ok(entry.description.includes('显式委托'), '目录条目缺正向触发锚');
    // 加载路径（模型 skill 工具走的同一读口）：get() 校验 source 必填，正文 = 包内资产
    const skill = await ctx.skills.get('dsh-orchestra', {});
    assert.ok(skill, 'ctx.skills.get 未加载出 dsh-orchestra');
    assert.equal(skill.content, readFileSync(join(pkgRoot, 'assets/skill.md'), 'utf8'));
    assert.equal(skill.source, 'bundled');
  } finally {
    if (previous !== undefined) process.env.ORCH_NODE = previous;
    for (const fiber of [...fibers].reverse()) await fiber.dispose();
  }
});

test('负向：同构组合去掉 delegate → 无 dsh-orchestra 目录条目（装配因果面）', async () => {
  const previous = process.env.ORCH_NODE;
  delete process.env.ORCH_NODE;
  const { ctx, fibers } = await mountCatalogStack(false);
  try {
    const messages = await drivePreStep(ctx);
    const catalogs = messages.filter((m) => m.source?.kind === 'skill-catalog');
    const entries = catalogs.flatMap((m) => m.source?.entries ?? []);
    assert.equal(entries.find((e) => e.name === 'dsh-orchestra'), undefined);
  } finally {
    if (previous !== undefined) process.env.ORCH_NODE = previous;
    for (const fiber of [...fibers].reverse()) await fiber.dispose();
  }
});
