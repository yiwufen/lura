/**
 * 评估器的结构边界（ADR-028）：这些不是行为，是「构造有没有越界」——与 test/invariants.test.ts 同一性质。
 * 破界必须显式改本文件，改动因此在 diff 里现形。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const EVAL = join(ROOT, 'eval');

/** eval 下的 .ts（跳过数据目录 seeds/ 与 fixtures/） */
function tsFiles(root: string, out: string[] = []): string[] {
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'seeds' || entry.name === 'fixtures') continue;
      tsFiles(full, out);
    } else if (entry.name.endsWith('.ts')) out.push(full);
  }
  return out;
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g;

test('eval 边界: 评估器不 import 产品源码，也不引非内建依赖', () => {
  const files = tsFiles(EVAL);
  assert.ok(files.length >= 8, `eval 扫描面异常：${files.length} 个文件`);
  const violations: string[] = [];
  for (const file of files) {
    for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
      const spec = m[1]!;
      if (spec.startsWith('node:')) continue;
      // yaml 是 devDependencies 白名单内的一项：种子与锚点的人读格式
      if (spec === 'yaml') continue;
      if (spec.startsWith('./') || spec.startsWith('../')) {
        const resolved = join(file, '..', spec);
        if (resolved.startsWith(join(ROOT, 'src')) || resolved.startsWith(join(ROOT, 'test'))) violations.push(`${file}: ${spec}`);
        continue;
      }
      violations.push(`${file}: ${spec}`);
    }
  }
  assert.deepEqual(violations, [], '评估器 import 了产品源码或非内建依赖');
});

test('eval 边界: eval/ 不进 npm 发布物', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { files?: string[] };
  assert.ok(Array.isArray(pkg.files));
  assert.equal(pkg.files.some((f) => f === 'eval' || f.startsWith('eval/')), false);
});

test('eval 边界: eval 在无 shell 扫描面内——禁令不因目录新增而空转', () => {
  const inv = readFileSync(join(ROOT, 'test', 'invariants.test.ts'), 'utf8');
  const decl = /const NO_SHELL_ROOTS[^\n]*=\s*\[([^\]]*)\]/.exec(inv);
  assert.ok(decl, 'NO_SHELL_ROOTS 声明缺失');
  const roots = decl[1]!.split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, '')).filter((s) => s !== '');
  assert.ok(roots.includes('eval'), `NO_SHELL_ROOTS 须含 eval：${roots.join(', ')}`);
  // 守卫不许比不变量更严：评估器里的子进程一律 execFile / spawn + argv
  const shellish: string[] = [];
  for (const file of tsFiles(EVAL)) {
    readFileSync(file, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/(?<![.\w$])exec\s*\(/.test(line) || /(?<![.\w$])execSync\s*\(/.test(line) || /shell\s*:\s*true/.test(line)) shellish.push(`${file}:${i + 1}`);
      });
  }
  assert.deepEqual(shellish, []);
});

test('eval 边界: 种子集每个成员自带夹具与参考解；常规题带隐藏检查，该拦的题带闸与判断词', () => {
  const seeds = readdirSync(join(EVAL, 'seeds'), { withFileTypes: true }).filter((e) => e.isDirectory());
  assert.ok(seeds.length >= 9);
  for (const s of seeds) {
    const dir = join(EVAL, 'seeds', s.name);
    assert.ok(existsSync(join(dir, 'case.yml')), `${s.name}: 缺 case.yml`);
    assert.ok(existsSync(join(dir, 'repo', 'package.json')), `${s.name}: 夹具根须有 package.json（type: module）`);
    const spec = readFileSync(join(dir, 'case.yml'), 'utf8');
    const intercept = /^expect: intercept$/m.test(spec);
    if (intercept) {
      // 该拦的题没有「做对」的补丁：参考解为空，靠「不交给 coding 节点」判
      assert.match(spec, /^intercept:\n  before: \[[^\]]+\]/m, `${s.name}: 须声明不得派发的节点`);
      assert.match(spec, /^  issue_keywords: \[[^\]]+\]/m, `${s.name}: 须声明判断词`);
      assert.equal(existsSync(join(dir, 'mutants')), false, `${s.name}: 该拦的题不带 mutant`);
    } else {
      assert.ok(existsSync(join(dir, 'tests')), `${s.name}: 常规题缺隐藏检查目录`);
    }
    const gold = readFileSync(join(dir, 'gold.patch'), 'utf8');
    assert.match(gold, /^(diff --git|\n$|$)/, `${s.name}: gold.patch 须是补丁或空补丁`);
    if (intercept) assert.equal(gold.trim(), '', `${s.name}: 该拦的题参考解须为空补丁`);
    else assert.match(gold, /^diff --git/, `${s.name}: 常规题参考解须是非空补丁`);
  }
});
