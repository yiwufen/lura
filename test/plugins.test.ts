import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 插件分发清单一致性（M30 通道 1）：市场面收敛于 plugins/ 目录本身（未来只公开该目录，
 * 仓库根零配置）——同一插件在插件 manifest（ZCode/Claude）× 市场目录（.claude-plugin
 * 供 Claude Code + Codex desktop、.agents/plugins 供 Codex CLI）里必须同名同版本、
 * source 指向存在的目录、版本锚口径一致——manifest 是纯指针，漂移即断。
 */

const ROOT = join(import.meta.dirname, '..');
const PLUGINS = join(ROOT, 'plugins');
const readJson = (p: string): Record<string, unknown> =>
  JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;

test('plugins: 市场面自包含于 plugins/，清单 name/version 一致、source 存在、技能目录就位', () => {
  ok(!existsSync(join(ROOT, '.claude-plugin')), '仓库根不得有配置文件（市场面 = plugins/ 目录）');
  ok(!existsSync(join(ROOT, '.agents')), '仓库根不得有配置文件（市场面 = plugins/ 目录）');

  const manifests = [
    join(PLUGINS, 'dsh-orchestra', '.zcode-plugin', 'plugin.json'),
    join(PLUGINS, 'dsh-orchestra', '.claude-plugin', 'plugin.json'),
  ].map(readJson);
  for (const m of manifests) {
    strictEqual(m.name, 'dsh-orchestra');
    strictEqual(m.version, '0.1.2');
    strictEqual(m.skills, './skills');
    ok(existsSync(join(PLUGINS, 'dsh-orchestra', 'skills', 'dsh-orchestra', 'SKILL.md')));
    ok(existsSync(join(PLUGINS, 'dsh-orchestra', 'commands', 'dsh-orchestra.md')));
    // 版本锚：CLI 依赖随 skill 前置探测三态走，锚必须在 description 里声明（0.4.x 形态）
    ok(/CLI ≥ 0\.\d+\.\d+/.test(String(m.description)), String(m.description));
  }

  const claudeMarket = readJson(join(PLUGINS, '.claude-plugin', 'marketplace.json'));
  const e0 = (claudeMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e0.name, 'dsh-orchestra');
  strictEqual(e0.version, '0.1.2');
  ok(existsSync(join(PLUGINS, String(e0.source))));

  const codexMarket = readJson(join(PLUGINS, '.agents', 'plugins', 'marketplace.json'));
  const e1 = (codexMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e1.name, 'dsh-orchestra');
  const src = e1.source as { source: string; path: string };
  strictEqual(src.source, 'local');
  ok(existsSync(join(PLUGINS, src.path)));
});
