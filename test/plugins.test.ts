import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/**
 * 插件分发清单一致性（M30 通道 1）：市场面收敛于 plugins/ 目录本身（未来只公开该目录，
 * 仓库根零配置）——同一插件在插件 manifest（ZCode/Claude）× 市场目录（.claude-plugin
 * 供 Claude Code + Codex desktop、.agents/plugins 供 Codex CLI）里必须同名同版本、
 * source 指向存在的目录、版本锚口径一致——manifest 是纯指针，漂移即断。
 *
 * 发布协调钉子（fix/npm-release-gap，2026-11-06）：skill 门槛版本必须 ≤ 主包 version
 * （门槛指向未发布能力 = 新机器装最新版仍缺推荐图——0.4.1 装 M33 skill 报
 * code-loop 未安装的事故形态）；SKILL.md 推荐的内置图必须随包存在。
 */

const ROOT = join(import.meta.dirname, '..');
const PLUGINS = join(ROOT, 'plugins');
const readJson = (p: string): Record<string, unknown> =>
  JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
const pkgVersion = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version;
const parseSemver = (v: string): number[] => v.split('.').map(Number);
const cmpSemver = (a: string, b: string): number => {
  const [x, y] = [parseSemver(a), parseSemver(b)];
  return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
};
const thresholdOf = (s: string): string => {
  const m = /≥ (\d+\.\d+\.\d+)/.exec(s);
  ok(m, `未找到门槛版本：${s.slice(0, 80)}`);
  return m[1]!;
};

test('plugins: 市场面自包含于 plugins/，清单 name/version 一致、source 存在、技能目录就位', () => {
  ok(!existsSync(join(ROOT, '.claude-plugin')), '仓库根不得有配置文件（市场面 = plugins/ 目录）');
  ok(!existsSync(join(ROOT, '.agents')), '仓库根不得有配置文件（市场面 = plugins/ 目录）');

  const manifests = [
    join(PLUGINS, 'dsh-orchestra', '.zcode-plugin', 'plugin.json'),
    join(PLUGINS, 'dsh-orchestra', '.claude-plugin', 'plugin.json'),
  ].map(readJson);
  for (const m of manifests) {
    strictEqual(m.name, 'dsh-orchestra');
    strictEqual(m.version, '0.2.1');
    strictEqual(m.skills, './skills');
    ok(existsSync(join(PLUGINS, 'dsh-orchestra', 'skills', 'dsh-orchestra', 'SKILL.md')));
    ok(existsSync(join(PLUGINS, 'dsh-orchestra', 'commands', 'dsh-orchestra.md')));
    // 版本锚：CLI 依赖随 skill 前置探测三态走，锚必须在 description 里声明
    ok(/CLI ≥ 0\.\d+\.\d+/.test(String(m.description)), String(m.description));
  }

  const claudeMarket = readJson(join(PLUGINS, '.claude-plugin', 'marketplace.json'));
  const e0 = (claudeMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e0.name, 'dsh-orchestra');
  strictEqual(e0.version, '0.2.1');
  ok(existsSync(join(PLUGINS, String(e0.source))));

  const codexMarket = readJson(join(PLUGINS, '.agents', 'plugins', 'marketplace.json'));
  const e1 = (codexMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e1.name, 'dsh-orchestra');
  const src = e1.source as { source: string; path: string };
  strictEqual(src.source, 'local');
  ok(existsSync(join(PLUGINS, src.path)));
});

test('plugins: 发布协调钉子——skill 门槛 ≤ 主包 version，四处口径同值（0.4.1 事故形态防再发）', () => {
  const spots: string[] = [
    String(readJson(join(PLUGINS, 'dsh-orchestra', '.zcode-plugin', 'plugin.json')).description),
    String(readJson(join(PLUGINS, 'dsh-orchestra', '.claude-plugin', 'plugin.json')).description),
    String((readJson(join(PLUGINS, '.claude-plugin', 'marketplace.json')).plugins as Record<string, unknown>[])[0]!.description),
    String((readJson(join(PLUGINS, '.agents', 'plugins', 'marketplace.json')).plugins as Record<string, unknown>[])[0]!.description),
    readFileSync(join(PLUGINS, 'dsh-orchestra', 'skills', 'dsh-orchestra', 'SKILL.md'), 'utf8'),
    readFileSync(join(PLUGINS, 'README.md'), 'utf8'),
  ];
  const thresholds = spots.map(thresholdOf);
  strictEqual(new Set(thresholds).size, 1, `门槛四处口径必须同值：${thresholds.join(' / ')}`);
  ok(
    cmpSemver(thresholds[0]!, pkgVersion) <= 0,
    `skill 门槛 ${thresholds[0]} 指向未随包发布的能力（主包 version ${pkgVersion}）——抬门槛前必须先递增主包版本并发布`,
  );
});

test('plugins: SKILL.md 推荐的内置图必须随包存在（推荐未发布图 = 新机器必报图未安装）', () => {
  const skill = readFileSync(join(PLUGINS, 'dsh-orchestra', 'skills', 'dsh-orchestra', 'SKILL.md'), 'utf8');
  const builtin = new Set(readdirSync(join(ROOT, 'graphs')).map((f) => f.split('@')[0]));
  for (const name of ['code-loop', 'code-single', 'verify-single', 'dev-flow', 'ux-loop', 'compose']) {
    if (new RegExp(`\\b${name}\\b`).test(skill)) {
      ok(builtin.has(name), `SKILL.md 推荐图 ${name} 不在随包 graphs/——发布前先补图或改推荐`);
    }
  }
});

test('plugins: skill refs 单源钉子——references 三件与 docs/usage.md 生成内容零漂移', () => {
  const res = spawnSync(
    process.execPath,
    [join(ROOT, 'scripts', 'gen-skill-refs.mjs'), '--check'],
    { encoding: 'utf8' },
  );
  strictEqual(
    res.status,
    0,
    `references 漂移（改 usage.md 后跑 npm run skill:refs）或生成器故障：\n${res.stdout}\n${res.stderr}`,
  );
});
