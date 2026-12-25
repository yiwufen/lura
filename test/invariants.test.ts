/**
 * 结构守护：机制资产的边界，不是行为（AGENTS.md「缺陷分流与修复纪律」）。
 * 断言对象是"闭集与禁令"，破界必须显式改本文件清单——改动因此落在 diff 里。
 * 刻意不测行为：行为有各自的套件，这里只回答"构造有没有多出来一个"。
 */
import { test } from 'node:test';
import { deepStrictEqual, ok } from 'node:assert';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EVENT_KIND } from '../src/events/types.ts';
import { packageRoot } from '../src/pkgroot.ts';

const ROOT = packageRoot();

/** 冻结清单（事件类型闭集，design §10.1）：新增事件类型必须同时改这里，摩擦是目的 */
const EVENT_KINDS_FROZEN = [
  'attempt_failed',
  'contract_checked',
  'enforcement_gap',
  'exited',
  'graph_adopted',
  'graph_revised',
  'interrupt_fired',
  'merge_checked',
  'node_hello',
  'node_injected',
  'node_params_revised',
  'node_ready',
  'node_usage',
  'registered',
  'routed',
  'run_reopened',
  'run_started',
  'run_terminal',
  'spawned',
  'stop_requested',
  'worktree_added',
];

/** 运行时依赖为零（AGENTS.md 依赖纪律）；devDependencies 白名单，加一条同样要改这里 */
const DEV_DEPENDENCIES_FROZEN = ['@types/node', 'esbuild', 'typescript', 'yaml'];

/** 无 shell 的扫描面：运行时、插件与评估器都不许有（git 与子进程一律 execFile / spawn + argv） */
const NO_SHELL_ROOTS = [
  'src',
  'packages/node-plugin/src',
  'packages/delegate/src',
  'packages/codex-node-runner/src',
  'packages/agy-node-runner/src',
  'eval',
];

/**
 * 禁令只锁「shell 解释器形态」——exec/execSync 的语义就是交给 shell 解释命令串。
 * execFile / execFileSync / spawn 是无 shell 形态（HEAD 上 execFileSync 有三处真实使用：
 * nodespec/profile.ts、scheduler/process.ts），不在此列——守卫不许比不变量更严。
 */
const FORBIDDEN_CALL_PATTERNS: readonly [string, RegExp][] = [
  ['exec( shell 字符串直调', /(?<![.\w$])exec\s*\(/],
  ['execSync( shell 字符串直调', /(?<![.\w$])execSync\s*\(/],
  ['shell: true', /shell\s*:\s*true/],
];

/**
 * 插件零路由决策（design §3.3 D3 / §10.9 N1–N3）：插件只报事实，判断在 supervisor。
 * 「supervisor」是注释里指认消费方的合法用词，不入表；入表的是插件自己去做判断时的词汇。
 */
const PLUGIN_ROUTING_WORDS = [
  'goto',
  'route',
  'routing',
  'retry',
  'edge',
  'max_attempts',
  'budget',
  'verdict',
  'run_terminal',
  'dispatch',
  'schedule',
  'spawn',
  'attempt',
];

/** 递归枚举 .ts（相对仓库根的正斜杠路径）；跳过 node_modules 与 dist */
function sourceFiles(root: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, root))) {
    if (name === 'node_modules' || name === 'dist') continue;
    const rel = `${root}/${name}`;
    if (name.endsWith('.ts')) out.push(rel);
    else if (statSync(join(ROOT, rel)).isDirectory()) sourceFiles(rel, out);
  }
  return out;
}

/** 逐行匹配（带行号便于定位），返回 `文件:行 命中项` 列表 */
function scan(files: readonly string[], hit: (line: string) => string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    readFileSync(join(ROOT, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const found = hit(line);
        if (found.length > 0) violations.push(`${file}:${i + 1} ${found.join(',')}`);
      });
  }
  return violations;
}

test('守护：事件类型是闭集——新增必须显式改冻结清单', () => {
  deepStrictEqual(
    Object.keys(EVENT_KIND).sort(),
    EVENT_KINDS_FROZEN,
    '事件类型集合漂移：加类型 = 新增机制资产，走缺陷分流第三类（升格 ADR）而非顺手加',
  );
  deepStrictEqual([...new Set(Object.values(EVENT_KIND))].sort(), ['control', 'observe'], '事件 kind 不是闭集');
});

test('守护：运行时依赖为零 + devDependencies 白名单', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  deepStrictEqual(
    Object.keys(pkg.dependencies ?? {}),
    [],
    '运行时依赖必须为零（yaml 已内联进发布 bundle）；引入必须说明不可替代的理由',
  );
  const added = Object.keys(pkg.devDependencies ?? {}).filter((k) => !DEV_DEPENDENCIES_FROZEN.includes(k));
  ok(added.length === 0, `devDependencies 新增未登记：${added.join(', ')}——改本文件白名单并说明理由`);
});

test('守护：无 shell 调用形态（src/、插件与评估器）', () => {
  const files = NO_SHELL_ROOTS.flatMap((root) => sourceFiles(root));
  const violations = scan(files, (line) =>
    FORBIDDEN_CALL_PATTERNS.filter(([, pattern]) => pattern.test(line)).map(([label]) => label),
  );
  deepStrictEqual(violations, [], '出现 shell 解释器形态；git 与子进程一律 execFile/spawn');
});

test('守护：插件内零路由决策词汇', () => {
  const violations = scan(sourceFiles('packages/node-plugin/src'), (line) =>
    PLUGIN_ROUTING_WORDS.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(line)),
  );
  deepStrictEqual(violations, [], '插件只补 N1 注入/N2 用量/N3 终态分类，路由与预算判断在 supervisor');
});

test('守护：扫描面自检——防止 walker 失明令禁令空转', () => {
  const main = sourceFiles('src');
  const plugin = sourceFiles('packages/node-plugin/src');
  const codexRunner = sourceFiles('packages/codex-node-runner/src');
  const agyRunner = sourceFiles('packages/agy-node-runner/src');
  ok(main.length > 50, `src 扫描面异常：${main.length} 个文件`);
  ok(plugin.length >= 2, `插件扫描面异常：${plugin.length} 个文件`);
  ok(codexRunner.length >= 4, `codex 桥接扫描面异常：${codexRunner.length} 个文件`);
  ok(agyRunner.length >= 4, `agy 桥接扫描面异常：${agyRunner.length} 个文件`);
  ok(main.includes('src/events/types.ts'), 'src 扫描面漏掉事件 schema');
  ok(main.includes('src/repo/git.ts'), 'git 调用点不在扫描面内');
  ok(main.every((f) => !f.includes('node_modules')), '扫描面混入 node_modules');
});
