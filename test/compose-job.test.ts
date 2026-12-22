import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { graphCatalog, registeredGraphDir } from '../src/graph/resolve.ts';
import { graphCatalogLines, rosterEntries, rosterLines } from '../src/job/compose.ts';

const RELEASE_PRESETS = join(import.meta.dirname, '..', 'presets');

test('rosterLines：description 与预算按声明渲染，缺席保持旧行文', () => {
  const lines = rosterLines([
    { preset: 'plain@1.0.0', consumes: ['a'], produces: ['b'] },
    { preset: 'desc@1.0.0', consumes: [], produces: ['c'], description: '用途说明' },
    { preset: 'full@1.0.0', consumes: [], produces: ['d'], description: '用途说明', budget: { wallClockS: 1800, maxTokens: 1000000 } },
    { preset: 'wall@1.0.0', consumes: [], produces: ['e'], budget: { wallClockS: 90 } },
  ]);
  assert.equal(lines[0], '可用 Node Spec（构图素材面，产出图的 preset 引用只允许从中解析）：');
  assert.equal(lines[1], '- plain@1.0.0（consumes [a]，produces [b]）');
  assert.equal(lines[2], '- desc@1.0.0：用途说明（consumes []，produces [c]）');
  assert.equal(lines[3], '- full@1.0.0：用途说明（consumes []，produces [d]；预算 1800s / 1000000 tokens）');
  assert.equal(lines[4], '- wall@1.0.0（consumes []，produces [e]；预算 90s）');
});

test('graphCatalogLines：description 在场插在来源与文件之间，缺席保持旧行文', () => {
  const lines = graphCatalogLines([
    { id: 'x@1.0.0', file: '/h/graphs/x@1.0.0.yml', source: 'registered', description: '这张图做 X' },
    { id: 'y@1.0.0', file: '/h/graphs/y@1.0.0.yml', source: 'registered' },
  ]);
  assert.equal(lines[0], '可用图（「某内置图」形态的候选，注册图与内置图同列；任一文件全文即图文档的合格示例，可按需读取——合法性以静态验证为准）：');
  assert.equal(lines[1], '- x@1.0.0（registered）：这张图做 X——/h/graphs/x@1.0.0.yml');
  assert.equal(lines[2], '- y@1.0.0（registered）：/h/graphs/y@1.0.0.yml');
});

test('rosterEntries：发行版 presets 的 composer 行带预算，且至少一行带 description', () => {
  const roster = rosterEntries(loadRegistry(RELEASE_PRESETS));
  const composer = roster.find((r) => r.preset.startsWith('composer@'));
  assert.ok(composer, 'composer 在注册表');
  assert.deepEqual(composer.budget, { wallClockS: 1800, maxTokens: 8000000 });
  const line = rosterLines([composer])[1]!;
  assert.ok(line.includes('（consumes []，produces [graph, routing-decision]；预算 1800s / 8000000 tokens）'), line);
  assert.ok(roster.some((r) => typeof r.description === 'string' && r.description.length > 0), '至少一个 preset 带 preset.yml description');
});

test('graphCatalog：图文件根字段 description 进清单，空/缺席/解析失败省略', () => {
  const home = mkdtempSync(join(tmpdir(), 'compose-job-'));
  mkdirSync(registeredGraphDir(home), { recursive: true });
  writeFileSync(join(registeredGraphDir(home), 'x@1.0.0.yml'), 'graph: x@1.0.0\ndescription: 这张图做 X\nnodes: {}\n');
  writeFileSync(join(registeredGraphDir(home), 'y@1.0.0.yml'), 'graph: y@1.0.0\nnodes: {}\n');
  writeFileSync(join(registeredGraphDir(home), 'z@1.0.0.yml'), 'graph: z@1.0.0\ndescription: ""\nnodes: {}\n');
  writeFileSync(join(registeredGraphDir(home), 'bad@1.0.0.yml'), 'graph: [unclosed\n');
  const catalog = graphCatalog(home);
  const pick = (id: string) => catalog.find((g) => g.id === id);
  assert.equal(pick('x@1.0.0')?.description, '这张图做 X');
  assert.equal(pick('y@1.0.0')?.description, undefined);
  assert.equal(pick('z@1.0.0')?.description, undefined);
  assert.equal(pick('bad@1.0.0')?.description, undefined);
});
test('rosterLines/graphCatalogLines：多行 description 折叠为单行，不伪造清单行', () => {
  const roster = rosterLines([
    { preset: 'multi@1.0.0', consumes: [], produces: ['x'], description: '第一行\n  第二行\r\n\t第三行  ' },
    { preset: 'blank@1.0.0', consumes: [], produces: ['y'], description: '  \n\t ' },
  ]);
  assert.equal(roster[1], '- multi@1.0.0：第一行 第二行 第三行（consumes []，produces [x]）');
  assert.equal(roster[2], '- blank@1.0.0（consumes []，produces [y]）');
  assert.ok(!roster[1]!.includes('\n'), 'roster 行内不含换行');

  const catalog = graphCatalogLines([
    { id: 'g@1.0.0', file: '/h/g.yml', source: 'registered', description: '多行\n描述' },
  ]);
  assert.equal(catalog[1], '- g@1.0.0（registered）：多行 描述——/h/g.yml');
  assert.ok(!catalog[1]!.includes('\n'), '可用图行内不含换行');
});
