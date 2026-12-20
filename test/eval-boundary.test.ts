/**
 * 评估器的结构边界（ADR-028）：这些不是行为，是「构造有没有越界」——与 test/invariants.test.ts 同一性质。
 * 破界必须显式改本文件，改动因此在 diff 里现形。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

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

/** 源文件里对 `name(` 的每一处调用：从调用名到配对的右括号 */
function callsIn(source: string, name: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(new RegExp(`(?<![.\\w$])${name}\\(`, 'g'))) {
    let depth = 0;
    let i = m.index! + name.length;
    for (; i < source.length; i++) {
      if (source[i] === '(') depth += 1;
      else if (source[i] === ')' && (depth -= 1) === 0) break;
    }
    out.push(source.slice(m.index!, i + 1));
  }
  return out;
}

test('eval 边界: 在检出树里起进程的位点都走 replayEnv——HOME / DSH_HOME 重定向是机制，不靠被验的代码自觉', () => {
  // 在树里执行代码（依赖的安装脚本、构建、验证代码、隐藏测试、变异回放）的位点按文件钉死
  const inTree = { 'env.ts': 1, 'replay.ts': 1, 'oracle.ts': 2, 'checks.ts': 1, 'mutants.ts': 3 };
  for (const [file, count] of Object.entries(inTree)) {
    const calls = callsIn(readFileSync(join(EVAL, file), 'utf8'), 'runProcess');
    assert.equal(calls.length, count, `${file}: 在树里起进程的位点数变了——新增位点须走 replayEnv 并改这里`);
    for (const call of calls) assert.match(call, /replayEnv\(/, `${file}: 有位点没走 replayEnv：${call.slice(0, 80)}`);
  }
  // 其余位点：起产品的两处须显式给 env（隔离的 DSH_HOME，行为由 eval-isolate 钉），此外不许再有
  const others = tsFiles(EVAL)
    .filter((f) => {
      const rel = relative(EVAL, f);
      return !(rel in inTree) && rel !== 'proc.ts';
    })
    .flatMap((f) => callsIn(readFileSync(f, 'utf8'), 'runProcess').map((call) => ({ file: relative(EVAL, f), call })));
  assert.deepEqual(
    [...new Set(others.map((o) => o.file))].sort(),
    ['isolate.ts', 'launch.ts'],
    'eval 里新出现了起进程的位点：跑树里的代码就归到上面的文件并走 replayEnv，否则在这里登记',
  );
  for (const o of others) assert.match(o.call, /\benv\b\s*[,:]/, `${o.file}: 起产品的进程必须显式给 env`);
  // 绕开 runProcess 直接起的只有三处：定义处、git 管道、断网能力探测（`(?` 开头的是正则字面量里的分组，不是调用）
  const raw = tsFiles(EVAL).flatMap((f) =>
    [...readFileSync(f, 'utf8').matchAll(/(?<![.\w$])(spawn|spawnSync|execFile|execFileSync|fork)\((?!\?)/g)].map((m) => `${relative(EVAL, f)}:${m[1]}`),
  );
  assert.deepEqual(raw.sort(), ['git.ts:execFile', 'mutants.ts:spawnSync', 'proc.ts:spawn']);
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
      assert.match(spec, /^intercept:\r?\n  before: \[[^\]]+\]/m, `${s.name}: 须声明不得派发的节点`);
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
