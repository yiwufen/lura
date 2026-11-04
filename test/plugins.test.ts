import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 插件分发清单一致性（M30 通道 1）：同一插件在四份消费者清单（ZCode/Claude 插件
 * manifest × 市场 catalog × Codex 市场 catalog × 本地测试市场）里必须同名同版本、
 * source 指向存在的目录、版本锚口径一致——manifest 是纯指针，漂移即断。
 */

const ROOT = join(import.meta.dirname, '..');
const readJson = (p: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, p), 'utf8')) as Record<string, unknown>;

test('plugins: 四份清单 name/version 一致，source 路径存在，技能目录就位', () => {
  const manifests = [
    'plugins/dsh-orchestra/.zcode-plugin/plugin.json',
    'plugins/dsh-orchestra/.claude-plugin/plugin.json',
  ].map(readJson);
  for (const m of manifests) {
    strictEqual(m.name, 'dsh-orchestra');
    strictEqual(m.version, '0.1.2');
    strictEqual(m.skills, './skills');
    ok(existsSync(join(ROOT, 'plugins', 'dsh-orchestra', 'skills', 'dsh-orchestra', 'SKILL.md')));
    ok(existsSync(join(ROOT, 'plugins', 'dsh-orchestra', 'commands', 'dsh-orchestra.md')));
    // 版本锚：CLI 依赖随 skill 前置探测三态走，锚必须在 description 里声明（0.4.x 形态）
    ok(/CLI ≥ 0\.\d+\.\d+/.test(String(m.description)), String(m.description));
  }

  const claudeMarket = readJson('.claude-plugin/marketplace.json');
  const e0 = (claudeMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e0.name, 'dsh-orchestra');
  strictEqual(e0.version, '0.1.2');
  ok(existsSync(join(ROOT, String(e0.source))));

  const codexMarket = readJson('.agents/plugins/marketplace.json');
  const e1 = (codexMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e1.name, 'dsh-orchestra');
  const src = e1.source as { source: string; path: string };
  strictEqual(src.source, 'local');
  ok(existsSync(join(ROOT, src.path)));

  const devMarket = readJson('plugins/marketplace.json');
  const e2 = (devMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e2.name, 'dsh-orchestra');
  strictEqual(e2.version, '0.1.2');
  ok(existsSync(join(ROOT, 'plugins', String(e2.source))));
});
