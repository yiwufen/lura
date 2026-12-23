import { join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual, throws } from 'node:assert';
import { parseNodeSpec, type NodeSpec } from '../src/nodespec/schema.ts';
import { defaultPresetsDir, loadRegistry, repoPresetsDir, scanPresets } from '../src/nodespec/registry.ts';
import { tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');

/** 用户层缺席/为空时，注册表恰等于随包层（id 集与来源目录） */
function assertBundledOnly(userDir: string): void {
  const reg = loadRegistry(userDir);
  const bundled = scanPresets(repoPresetsDir());
  deepStrictEqual([...reg.specs.keys()].sort(), [...bundled.keys()].sort());
  for (const id of bundled.keys()) {
    strictEqual(reg.sources.get(id), 'bundled', `${id}: 来源 = 随包`);
    strictEqual(reg.presetDir(id), join(repoPresetsDir(), id));
  }
  deepStrictEqual(reg.copies, []);
}


function fixture(name: string): NodeSpec {
  return parseNodeSpec(readFileSync(join(FIXTURES, name, 'node-spec.yml'), 'utf8'));
}

test('node-spec: 三个夹具解析通过且字段齐整', () => {
  const req = fixture('req-analyst');
  strictEqual(req.id, 'req-analyst');
  strictEqual(req.version, '1.0.0');
  deepStrictEqual(req.consumes, []);
  deepStrictEqual(req.produces, ['spec']);
  strictEqual(req.outputs['spec']?.channel, 'file');
  strictEqual(req.outputs['spec']?.path, '.dsh-outputs/spec.md');

  const coder = fixture('coder');
  deepStrictEqual(Object.keys(coder.evidence), ['patch']);
  strictEqual(coder.evidence['patch']?.requires, 'test-report');
  strictEqual(coder.budget?.wall_clock_s, 1800, '退役字段仍原样解析（ADR-035）');
  strictEqual(coder.budget?.max_attempts, 2);

  const tester = fixture('tester');
  deepStrictEqual(tester.consumes, ['spec', 'patch']);
  deepStrictEqual(tester.environment, { requires: [] });
});

test('node-spec: 未知字段与必填缺失被拒且错误带字段定位', () => {
  throws(
    () => parseNodeSpec('id: a\nversion: 1.0.0\nunknown: 1\n', 'x.yml'),
    /unknown: unknown field/,
  );
  const err = (() => {
    try {
      parseNodeSpec('version: 1.0.0\n', 'x.yml');
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  })();
  ok(err);
  ok(err!.includes('id: must match'), err!);
  ok(err!.includes('produces: required'), err!);
  ok(err!.includes('outputs: required'), err!);
  ok(err!.includes('completion: required'), err!);
  ok(!err!.includes('budget'), 'budget 可整体缺席（ADR-035）');
});

test('node-spec: id/version/produces/budget 形态校验', () => {
  throws(() => parseNodeSpec('id: Bad_ID\nversion: 1.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\nbudget: {wall_clock_s: 10}\n'), /id: must match/);
  throws(() => parseNodeSpec('id: a\nversion: 1.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\nbudget: {wall_clock_s: 10}\n'), /version: must be semver/);
  throws(() => parseNodeSpec('id: a\nversion: 1.0.0\nproduces: []\noutputs: {}\ncompletion: c\nbudget: {wall_clock_s: 10}\n'), /produces: must not be empty/);
  throws(() => parseNodeSpec('id: a\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\nbudget: {wall_clock_s: 0}\n'), /wall_clock_s/);
  throws(() => parseNodeSpec('id: a\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\nbudget: {wall_clock_s: 10, max_attempts: 0}\n'), /max_attempts/);
});

test('node-spec: budget 可整体缺席，wall_clock_s / max_tokens 为可选的退役字段（ADR-035）', () => {
  const head = 'id: a\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\n';
  strictEqual(parseNodeSpec(head).budget, undefined, '缺席合法');
  deepStrictEqual(parseNodeSpec(`${head}budget: {}\n`).budget, {}, '空映射合法');
  deepStrictEqual(parseNodeSpec(`${head}budget: {max_attempts: 2}\n`).budget, { max_attempts: 2 }, '只带 max_attempts');
  // 退役字段仍原样解析（旧安装副本、自定义 preset 不破坏加载）；执法与否在 scheduler，不在 schema
  deepStrictEqual(parseNodeSpec(`${head}budget: {wall_clock_s: 10, max_tokens: 5}\n`).budget, { wall_clock_s: 10, max_tokens: 5 });
  throws(() => parseNodeSpec(`${head}budget: 5\n`), /budget: must be a mapping/);
  throws(() => parseNodeSpec(`${head}budget: {max_tokens: 0}\n`), /max_tokens/);
});

test('node-spec: model_requires——词汇封闭 vision、非空、去重（ADR-016 修订四）', () => {
  const head = 'id: a\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: file, path: a.md}}\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  deepStrictEqual(parseNodeSpec(`${head}model_requires: [vision]\n`).model_requires, ['vision'], '合法声明解析');
  strictEqual(parseNodeSpec(head).model_requires, undefined, '缺席合法（可选字段）');
  throws(() => parseNodeSpec(`${head}model_requires: [audio]\n`), /unknown capability 'audio'/);
  throws(() => parseNodeSpec(`${head}model_requires: []\n`), /non-empty array/);
  throws(() => parseNodeSpec(`${head}model_requires: [vision, vision]\n`), /duplicate 'vision'/);
});

test('node-spec: outputs 信道约定校验', () => {
  const head = 'id: a\nversion: 1.0.0\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  // git 信道带 path / file 信道缺 path / 未知信道 / 产出类型无约定 / 越界路径
  throws(() => parseNodeSpec(`${head}produces: [patch]\noutputs: {patch: {channel: git, path: x}}\n`), /git channel takes no path/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file}}\n`), /file channel requires/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: smtp}}\n`), /channel must be 'git' or 'file'/);
  throws(() => parseNodeSpec(`${head}produces: [spec, patch]\noutputs: {spec: {channel: git}}\n`), /'patch' has no output convention/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: ../escape.md}}\n`), /unsafe path/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: /abs.md}}\n`), /unsafe path/);
  // 同 spec 内 file 输出 basename 冲突 = 制品树地址冲突（design §8.3 <inst>/<basename> 单射）
  throws(
    () => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/x.md}, e: {channel: file, path: .evidence/x.md}}\n`),
    /basename 'x\.md' collides with outputs\.r/,
  );
  ok(parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/x.md}, e: {channel: file, path: .evidence/y.md}}\n`), '不同 basename 合法');
});

test('node-spec: outputs multiple 目录语义（design §8.3 2026-09-18 修订）', () => {
  const head = 'id: a\nversion: 1.0.0\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  const spec = parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: true}}\n`);
  strictEqual(spec.outputs['r']?.multiple, true, '合法声明解析');
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: false}}\n`), /multiple must be true/);
  // 条目键白名单：拼写错误不得静默忽略
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiplee: true}}\n`), /unknown field 'multiplee'/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, dir: true}}\n`), /unknown field 'dir'/);
  throws(() => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: git, multiple: true}}\n`), /git channel takes no multiple/);
  // 两个 multiple 目录同 basename = 同地址前缀
  throws(
    () => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: true}, e: {channel: file, path: .evidence/shots, multiple: true}}\n`),
    /basename 'shots' collides with outputs\.r/,
  );
  // 单文件 / 嵌套 multiple 落在 multiple 目录内 = 同一工作区文件双重收集
  throws(
    () => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: true}, e: {channel: file, path: .dsh-outputs/shots/main.md}}\n`),
    /lies inside multiple output outputs\.r/,
  );
  throws(
    () => parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: true}, e: {channel: file, path: .dsh-outputs/shots/sub, multiple: true}}\n`),
    /lies inside multiple output outputs\.r/,
  );
  ok(
    parseNodeSpec(`${head}produces: [r]\noutputs: {r: {channel: file, path: .dsh-outputs/shots, multiple: true}, e: {channel: file, path: .dsh-outputs/report.json}}\n`),
    '目录 + 旁路单文件合法',
  );
});

test('node-spec: outputs optional 可选输出（design §13.1 可选输出增补，ADR-010 决策 11）', () => {
  const head = 'id: a\nversion: 1.0.0\nproduces: [graph]\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  const spec = parseNodeSpec(`${head}outputs: {graph: {channel: file, path: .dsh-outputs/graph.yml, optional: true}}\n`);
  strictEqual(spec.outputs['graph']?.optional, true, '合法声明解析');
  throws(() => parseNodeSpec(`${head}outputs: {graph: {channel: file, path: .dsh-outputs/graph.yml, optional: false}}\n`), /optional must be true/);
  // git 信道无路径制品，optional 无从谈起
  throws(() => parseNodeSpec(`${head}outputs: {graph: {channel: git, optional: true}}\n`), /git channel takes no optional/);
  // 条目键白名单仍然闭合
  throws(() => parseNodeSpec(`${head}outputs: {graph: {channel: file, path: .dsh-outputs/graph.yml, optionall: true}}\n`), /unknown field 'optionall'/);
});

test('node-spec: evidence 与 environment 校验', () => {
  const head = 'id: a\nversion: 1.0.0\nproduces: [patch]\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  const outs = 'outputs: {patch: {channel: git}, test-report: {channel: file, path: .dsh-outputs/tr.json}}\n';
  throws(() => parseNodeSpec(`${head}${outs}evidence: {nope: {requires: test-report}}\n`), /key must be a produced type/);
  throws(() => parseNodeSpec(`${head}${outs}evidence: {patch: {requires: missing}}\n`), /not an outputs key/);
  throws(() => parseNodeSpec(`${head}${outs}environment: {requires: [/bin/docker]}\n`), /no path separators/);
  throws(() => parseNodeSpec(`${head}${outs}environment: {docker: true}\n`), /environment\.docker: unknown field/);
});

test('registry: 扫描夹具目录，容忍其他 sidecar；与随包同名的夹具副本是定制副本（用户层优先），随包独有的 id 由随包供给（ADR-036）', () => {
  const reg = loadRegistry(FIXTURES);
  // v1 四夹具 + v3 三夹具 + v4 deployer + v5 composer/generalist（ADR-010）+ M28 vision-eval（能力拦截用例）
  const fixtureIds = ['req-analyst', 'coder', 'tester', 'reviewer', 'arch', 'resolver', 'parallel-coder', 'deployer', 'composer', 'generalist', 'vision-eval'];
  for (const id of fixtureIds) {
    ok(reg.specs.has(id), id);
    strictEqual(reg.sources.get(id), 'user', `${id}: 夹具副本优先于随包同名 preset`);
    strictEqual(reg.presetDir(id), join(FIXTURES, id));
  }
  for (const id of ['conflict-resolver', 'implementer', 'ux-dev', 'ux-eval', 'verifier']) {
    strictEqual(reg.sources.get(id), 'bundled', `${id}: 随包独有，由随包供给`);
  }
  strictEqual(reg.specs.size, fixtureIds.length + 5);
  // 夹具里与随包同名的 7 个副本：无清单、内容不同 = 定制
  strictEqual(reg.copies.length, 7);
  ok(reg.copies.every((c) => c.disposition === 'custom' && !c.identical));
});

test('registry: 目录缺 node-spec.yml / id 与目录名不符 / 坏 YAML 均被拒', (t: TestContext) => {
  const root = tmpRoot(t);
  const mk = (name: string): string => {
    const dir = join(root, name, 'agent-presets', 'p');
    mkdirSync(dir, { recursive: true });
    return dir;
  };

  mkdirSync(join(root, 'bare', 'agent-presets', 'p'), { recursive: true });
  throws(() => loadRegistry(join(root, 'bare', 'agent-presets')), /'p': missing node-spec\.yml/);

  const valid = 'id: p\nversion: 1.0.0\nproduces: [spec]\noutputs: {spec: {channel: git}}\ncompletion: c\nbudget: {wall_clock_s: 10}\n';
  writeFileSync(join(mk('mismatch'), 'node-spec.yml'), valid.replace('id: p', 'id: other'));
  throws(() => loadRegistry(join(root, 'mismatch', 'agent-presets')), /must equal directory name/);

  writeFileSync(join(mk('broken'), 'node-spec.yml'), 'id: [unclosed\n');
  throws(() => loadRegistry(join(root, 'broken', 'agent-presets')), /YAML parse failed/);
});

test('registry: 不存在的目录与散落文件 = 用户层为空（全部由随包供给）；默认目录指向 <home>/presets', (t: TestContext) => {
  const dir = join(tmpRoot(t), 'nope');
  const usersOnly = (d: string): number => [...loadRegistry(d).sources.values()].filter((s) => s === 'user').length;
  strictEqual(usersOnly(dir), 0);
  assertBundledOnly(dir);

  const dir2 = join(tmpRoot(t), 'agent-presets');
  mkdirSync(dir2, { recursive: true });
  writeFileSync(join(dir2, 'README.md'), 'not a preset');
  strictEqual(usersOnly(dir2), 0);
  assertBundledOnly(dir2);

  ok(defaultPresetsDir().endsWith(join('.dsh-orchestra', 'presets')));
});
