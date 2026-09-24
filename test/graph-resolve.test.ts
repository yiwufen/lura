import { test } from 'node:test';
import { ok, strictEqual, throws } from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  builtinGraphNames,
  graphCatalog,
  registeredGraphDir,
  resolveGraphFile,
  type GraphDir,
} from '../src/graph/resolve.ts';
import { builtinGraphDir } from '../src/graph/locations.ts';

/** M21 图注册处解析纯函数（ADR-011 决策 4）：多目录 range 语义 + 跨目录歧义不遮蔽 */

const mkDir = (files: string[]): string => {
  const dir = mkdtempSync(join(tmpdir(), 'gdirs-'));
  for (const f of files) writeFileSync(join(dir, f), '');
  return dir;
};

const D = (dir: string, source: string): GraphDir => ({ dir, source });

test('graph-resolve：注册处裸名/区间取最高 + 精确 id + 来源标签', () => {
  const reg = mkDir(['myapp@1.0.0.yml', 'myapp@1.2.0.yml']);
  const empty = mkDir([]);
  const dirs = [D(reg, 'registered'), D(empty, 'builtin')];
  strictEqual(resolveGraphFile('myapp', dirs).file, join(reg, 'myapp@1.2.0.yml'));
  strictEqual(resolveGraphFile('myapp', dirs).source, 'registered');
  strictEqual(resolveGraphFile('myapp@1.x', dirs).file, join(reg, 'myapp@1.2.0.yml'));
  strictEqual(resolveGraphFile('myapp@1.0.0', dirs).file, join(reg, 'myapp@1.0.0.yml'));
});

test('graph-resolve：内置名照常解析（注册处无该名时 builtin 命中）', () => {
  const reg = mkDir(['myapp@1.0.0.yml']);
  const dirs = [D(reg, 'registered'), D(builtinGraphDir(), 'builtin')];
  const hit = resolveGraphFile('dev-flow@1.3.0', dirs);
  strictEqual(hit.source, 'builtin');
  ok(hit.file.includes('dev-flow@1.3.0.yml'), hit.file);
});

test('graph-resolve：跨目录歧义报错不遮蔽（精确 id 同名 / 裸名同名各自触发）', () => {
  const a = mkDir(['dup@1.0.0.yml']);
  const b = mkDir(['dup@1.0.0.yml']);
  throws(
    () => resolveGraphFile('dup@1.0.0', [D(a, 'registered'), D(b, 'builtin')]),
    /exists in multiple graph dirs — registered .*dup@1\.0\.0\.yml; builtin /,
  );
  const c = mkDir(['dup@2.0.0.yml']);
  throws(
    () => resolveGraphFile('dup', [D(a, 'registered'), D(c, 'builtin')]),
    /graph 'dup' exists in multiple graph dirs.*1\.0\.0.*2\.0\.0/s,
  );
});

test('graph-resolve：无命中错误列检查面与可用版本', () => {
  const reg = mkDir(['myapp@1.0.0.yml']);
  const dirs = [D(reg, 'registered'), D(join(reg, 'missing'), 'builtin')];
  throws(
    () => resolveGraphFile('nope', dirs),
    /no graph 'nope' found \(checked: registered .*no version of 'nope'; builtin .*dir not found\)/,
  );
  throws(
    () => resolveGraphFile('myapp@2.x', dirs),
    /no graph 'myapp@2\.x' \(registered: available 1\.0\.0\)/,
  );
});

test('graph-resolve：内置名集合（注册保留字）与注册处目录定位', () => {
  const names = builtinGraphNames(builtinGraphDir());
  ok(names.has('compose') && names.has('dev-flow'), [...names].join(','));
  strictEqual(registeredGraphDir('/tmp/h'), join('/tmp/h', 'graphs'));
});

test('graphCatalog：注册处 → 内置并列、文件名即身份、指针真实存在（composer 第五信号，ADR-010 增补）', () => {
  const home = mkDir([]); // 注册处不存在 = 空清单防御态，只剩内置
  const builtinOnly = graphCatalog(home);
  ok(builtinOnly.length > 0, '内置目录恒有清单');
  for (const e of builtinOnly) {
    ok(/^.+@\d+\.\d+\.\d+$/.test(e.id), e.id);
    ok(e.source === 'builtin' && existsSync(e.file), `${e.id} 指针真实`);
  }
  ok(builtinOnly.some((e) => e.id.startsWith('dev-flow@')), '内置 dev-flow 在列');
  // 注册处条目在场且排在内置之前（与 web 图清单同序）；清单不解析内容，非版本形文件名跳过
  mkdirSync(registeredGraphDir(home), { recursive: true });
  writeFileSync(join(registeredGraphDir(home), 'myapp@1.2.0.yml'), 'graph: myapp@1.2.0\n');
  writeFileSync(join(registeredGraphDir(home), 'notes.txt'), '');
  const mixed = graphCatalog(home);
  const regIdx = mixed.findIndex((e) => e.id === 'myapp@1.2.0');
  ok(regIdx >= 0 && mixed[regIdx]!.source === 'registered', '注册图入列');
  ok(regIdx < mixed.findIndex((e) => e.source === 'builtin'), '注册处在先');
  ok(!mixed.some((e) => e.file.endsWith('notes.txt')), '非版本形文件名不入列');
});
