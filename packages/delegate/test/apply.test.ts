/**
 * A 层单测（提案 §5.1）：apply 的全部行为经 MinimalCtx mock 驱动，
 * 零 cordis 运行时、零 dsh——组合不集成的测试面（node-plugin apply.test 同款）。
 * 单源锚：assets/skill.md 必须仍是「前言源 + 四宿主 SKILL.md」的拼接（行尾按 LF 归一比对）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../src/index.ts';

interface RegisteredSkill {
  name: string;
  description: string;
  content: string;
  source: string;
  invocation: { modelInvocable: boolean; userInvocable: boolean };
  resourceBase: { kind: string; path: string };
}

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(here, '..');
const repoRoot = resolve(pkgRoot, '../..');
const skillSrcFile = join(repoRoot, 'plugins/lura/skills/lura/SKILL.md');
const preambleSrcFile = join(pkgRoot, 'assets-src/preamble-dsh.md');
const assetsDir = join(pkgRoot, 'assets');

function mockCtx() {
  const registered: RegisteredSkill[] = [];
  const disposers: Array<() => void> = [];
  return {
    registered,
    disposers,
    skills: {
      register(skill: RegisteredSkill): () => void {
        registered.push(skill);
        return () => {
          const index = registered.indexOf(skill);
          if (index >= 0) registered.splice(index, 1);
        };
      },
    },
    // cordis 语义（Fiber.effect）：回调立即执行、返回值收集为 disposer
    effect(execute: () => unknown) {
      this.effectCalls += 1;
      const disposable = execute();
      if (typeof disposable === 'function') disposers.push(disposable as () => void);
    },
    effectCalls: 0,
  };
}

test('apply 完整注册：载荷字段与单源资产一致，invocation 双开，resourceBase 指向包内 assets', () => {
  delete process.env.ORCH_NODE;
  const ctx = mockCtx();
  apply(ctx);
  assert.equal(ctx.registered.length, 1);
  const skill = ctx.registered[0]!;
  assert.equal(skill.name, 'lura');
  assert.ok(skill.description.length <= 500, `description ${skill.description.length} 字符超 500`);
  assert.ok(skill.description.includes('显式委托'), '缺正向触发锚「显式委托」');
  assert.ok(skill.description.includes('不要在普通编码请求'), '缺负向触发锚「不要在普通编码请求」');
  // content = 读到的 assets/skill.md，且该文件 = 前言源 + 四宿主 SKILL.md 拼接。
  // 源文件按 LF 归一后再比：构建产物恒为 LF，autocrlf 检出的源是 CRLF，逐字节比会把行尾当漂移。
  const readLf = (file: string): string => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const contentOnDisk = readFileSync(join(assetsDir, 'skill.md'), 'utf8');
  assert.equal(skill.content, contentOnDisk);
  assert.equal(
    contentOnDisk,
    readLf(preambleSrcFile) + readLf(skillSrcFile),
    'assets/skill.md 漂离单源拼接',
  );
  assert.deepEqual(skill.invocation, { modelInvocable: true, userInvocable: true });
  // source 为加载校验必填（dsh-skill get() 路径）：bundled = 随插件包分发的 origin 桶
  assert.equal(skill.source, 'bundled');
  assert.equal(skill.resourceBase.kind, 'directory');
  assert.equal(skill.resourceBase.path, assetsDir);
  // 挂载期注册仍在场（disposer 未被立即调用），卸载期反注册
  assert.equal(ctx.registered.length, 1);
  assert.equal(ctx.effectCalls, 1);
  assert.equal(ctx.disposers.length, 1);
  ctx.disposers[0]!();
  assert.equal(ctx.registered.length, 0);
});

test('apply 无 ctx.skills：静默不激活不抛（服务缺席）', () => {
  delete process.env.ORCH_NODE;
  const ctx: { registered: unknown[] } = { registered: [] };
  apply(ctx as unknown as Parameters<typeof apply>[0]); // 不得抛错
  assert.equal(ctx.registered.length, 0);
});

test('apply skills.register 非函数：静默不激活不抛', () => {
  delete process.env.ORCH_NODE;
  const ctx = { skills: { register: 'not-a-function' }, registered: [] };
  apply(ctx as unknown as Parameters<typeof apply>[0]); // 不得抛错
  assert.equal((ctx as { registered: unknown[] }).registered.length, 0);
});

test('apply ORCH_NODE 在场：不注册（闸 1 插件半边，防递归）', () => {
  const previous = process.env.ORCH_NODE;
  process.env.ORCH_NODE = '1';
  try {
    const ctx = mockCtx();
    apply(ctx); // 不得抛错
    assert.equal(ctx.registered.length, 0);
  } finally {
    if (previous === undefined) delete process.env.ORCH_NODE;
    else process.env.ORCH_NODE = previous;
  }
});
