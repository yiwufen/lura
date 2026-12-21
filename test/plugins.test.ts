import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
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
// 文本按 LF 读：autocrlf 检出（Windows）的 CRLF 会让按行写的正则（\n / ^…$）失配——比对的是内容不是行尾
const readLf = (p: string): string => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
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
    join(PLUGINS, 'lura', '.zcode-plugin', 'plugin.json'),
    join(PLUGINS, 'lura', '.claude-plugin', 'plugin.json'),
  ].map(readJson);
  for (const m of manifests) {
    strictEqual(m.name, 'lura');
    strictEqual(m.version, '0.4.0');
    strictEqual(m.skills, './skills');
    ok(existsSync(join(PLUGINS, 'lura', 'skills', 'lura', 'SKILL.md')));
    ok(existsSync(join(PLUGINS, 'lura', 'commands', 'lura.md')));
    // 版本锚：CLI 依赖随 skill 前置探测三态走，锚必须在 description 里声明
    ok(/CLI ≥ 0\.\d+\.\d+/.test(String(m.description)), String(m.description));
  }

  const claudeMarket = readJson(join(PLUGINS, '.claude-plugin', 'marketplace.json'));
  const e0 = (claudeMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e0.name, 'lura');
  strictEqual(e0.version, '0.4.0');
  ok(existsSync(join(PLUGINS, String(e0.source))));

  const codexMarket = readJson(join(PLUGINS, '.agents', 'plugins', 'marketplace.json'));
  const e1 = (codexMarket.plugins as Record<string, unknown>[])[0]!;
  strictEqual(e1.name, 'lura');
  const src = e1.source as { source: string; path: string };
  strictEqual(src.source, 'local');
  ok(existsSync(join(PLUGINS, src.path)));
});

test('plugins: 发布协调钉子——skill 门槛 ≤ 主包 version，四处口径同值（0.4.1 事故形态防再发）', () => {
  const spots: string[] = [
    String(readJson(join(PLUGINS, 'lura', '.zcode-plugin', 'plugin.json')).description),
    String(readJson(join(PLUGINS, 'lura', '.claude-plugin', 'plugin.json')).description),
    String((readJson(join(PLUGINS, '.claude-plugin', 'marketplace.json')).plugins as Record<string, unknown>[])[0]!.description),
    String((readJson(join(PLUGINS, '.agents', 'plugins', 'marketplace.json')).plugins as Record<string, unknown>[])[0]!.description),
    readFileSync(join(PLUGINS, 'lura', 'skills', 'lura', 'SKILL.md'), 'utf8'),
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
  const skill = readFileSync(join(PLUGINS, 'lura', 'skills', 'lura', 'SKILL.md'), 'utf8');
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

test('plugins: dsh-delegate 产物钉子——纯产物零脚本、四宿主单源拼装零漂移、不进市场清单（M36）', () => {
  const DELEGATE = join(PLUGINS, 'dsh-delegate');
  const SRC = join(ROOT, 'packages', 'delegate');
  const SKILL_DIR = join(PLUGINS, 'lura', 'skills', 'lura');

  // 纯产物：构建面全在源包 packages/delegate——产物 manifest 无 scripts、零依赖声明
  const pkg = readJson(join(DELEGATE, 'package.json'));
  strictEqual(pkg.name, '@lura/delegate');
  ok(!('scripts' in pkg), '产物 package.json 不得有 scripts（纯产物零构建脚本，git #path: 安装即用）');
  ok(!('dependencies' in pkg) && !('devDependencies' in pkg), '产物不得有依赖声明（dist 经 tsup 自包含）');

  // cordis.patch.yml insert 行 name = import 说明符 = 包名（含 scope）
  const patchName = /^ {2,}name:[ \t]*'([^']+)'$/m.exec(readLf(join(DELEGATE, 'cordis.patch.yml')));
  ok(patchName, 'cordis.patch.yml 缺 insert name 行');
  strictEqual(patchName![1], pkg.name);

  // 发布测试加载源包，市场安装加载产物。两处必须分发同一份 skill 和参考文件
  // （按 LF 归一的内容比对：构建产物恒为 LF，检出可能是 CRLF）。
  const refNames = readdirSync(join(SKILL_DIR, 'references')).sort();
  deepStrictEqual(readdirSync(join(SRC, 'assets', 'references')).sort(), refNames);
  for (const f of ['skill.md', 'skill.json', ...refNames.map(name => join('references', name))]) {
    ok(
      readLf(join(SRC, 'assets', f)) === readLf(join(DELEGATE, 'assets', f)),
      `delegate 源包与市场资产不同：${f}`,
    );
  }

  // skill.md = 前言唯一源 + 四宿主 SKILL.md 原文（frontmatter 保留供 resourceBase 解析）
  ok(
    readLf(join(DELEGATE, 'assets', 'skill.md')) ===
      readLf(join(SRC, 'assets-src', 'preamble-dsh.md')) + readLf(join(SKILL_DIR, 'SKILL.md')),
    'assets/skill.md 必须等于 preamble-dsh.md + 四宿主 SKILL.md 拼接（LF 归一后）',
  );

  // references 与四宿主单源逐字节一致（文件集闭集对账，多一件少一件都算漂移）
  deepStrictEqual(
    readdirSync(join(DELEGATE, 'assets', 'references')).sort(),
    refNames,
    'assets/references 与四宿主 references 文件集漂移',
  );
  for (const f of refNames) {
    ok(
      readLf(join(DELEGATE, 'assets', 'references', f)) === readLf(join(SKILL_DIR, 'references', f)),
      `references/${f} 与四宿主单源漂移`,
    );
  }

  // skill.json：name/description 从四宿主 frontmatter 构建时抽取（不手写第二份）。
  // 折叠规则与 packages/delegate/src/build-assets.mjs 同步：YAML 折叠块逐行 trim、
  // 空行丢弃、单空格连接、空白串收口。
  const skillJson = readJson(join(DELEGATE, 'assets', 'skill.json'));
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(readLf(join(SKILL_DIR, 'SKILL.md')))!;
  strictEqual(skillJson.name, /^name:[ \t]*(\S+)[ \t]*$/m.exec(fm[1]!)![1]);
  const descBlock = /^description:[ \t]*(?:[>|][^\n]*)?\n((?:[ \t]+\S[^\n]*\n?)+)/m.exec(fm[1]!)!;
  const folded = descBlock[1]!
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ');
  strictEqual(
    skillJson.description,
    folded,
    'skill.json description 必须等于 SKILL.md frontmatter 折叠（构建时抽取，不手写第二份）',
  );
  ok(folded.length <= 500, `description 超出会话目录渲染上限 500：${folded.length}`);
  ok(folded.includes('显式委托'), 'description 缺正向触发锚「显式委托」');
  ok(folded.includes('不要在普通编码请求'), 'description 缺负向触发锚「不要在普通编码请求」');

  // sourcemap 的 sourcesContent 原样嵌入源码：Windows autocrlf 检出上重建会把 CRLF 带进产物，
  // Linux 重建即字节漂移（plugins-marketplace 对账红，#179）。tsup.config.ts 已归一为 LF，这里钉产物本身。
  const sourcemap = JSON.parse(readFileSync(join(DELEGATE, 'dist', 'index.js.map'), 'utf8')) as {
    sourcesContent?: (string | null)[];
  };
  ok(Array.isArray(sourcemap.sourcesContent) && sourcemap.sourcesContent.length > 0, 'dist/index.js.map 缺 sourcesContent');
  for (const [i, content] of sourcemap.sourcesContent.entries()) {
    ok(!content?.includes('\r'), `dist/index.js.map sourcesContent[${i}] 含 CR：不是 LF 归一的重建产物`);
  }

  // 明确不做项：dsh-delegate 不登记进任何市场清单（分发只走 git #path: 安装）
  for (const p of [
    join(PLUGINS, '.claude-plugin', 'marketplace.json'),
    join(PLUGINS, '.agents', 'plugins', 'marketplace.json'),
  ]) {
    const names = (readJson(p).plugins as Record<string, unknown>[]).map((e) => String(e.name));
    ok(!names.includes('dsh-delegate'), `${p} 不得登记 dsh-delegate（implementation §10.2 明确不做）`);
  }
});
