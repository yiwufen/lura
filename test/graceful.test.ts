import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { loadV2Graph } from './helpers.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import { probeGroup } from '../src/scheduler/process.ts';
import type { TestContext } from 'node:test';

/**
 * T4.4 优雅关闭（implementation §4）：SIGINT/SIGTERM → 停派发 + SIGTERM 全部在跑进程组 →
 * 退出但 run 不终态、可 resume。被终止的 attempt 不落节点事件——保持孤儿态（spawned 无 exited），
 * 与 kill -9 崩溃同一路径，由 resume 统一收敛。
 */

const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const V2_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');

async function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('graceful test: condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

test('优雅关闭：abort → interrupted、无终态、attempt 留孤儿、进程组死透、worktree 留存', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const proj = await initProject({ home: join(root, 'home'), source: { kind: 'local', path: src } });

  const ac = new AbortController();
  const result = await runGraph({
    root: proj.root,
    repoDir: proj.repoDir,
    base: proj.base!,
    graph: loadV2Graph(loadRegistry(FIXTURES)),
    task: '优雅关闭测试',
    fake: { behaviors: { requirement: 'timeout' } },
    signal: ac.signal,
    onSpawned: () => ac.abort(),
  });

  strictEqual(result.status, 'interrupted', result.why);
  const events = new EventLog(join(proj.root, 'events', `${result.runId}.jsonl`)).readAll();
  ok(!events.some((e) => e.type === 'run_terminal'), '优雅关闭不落终态（run 可 resume）');
  ok(!events.some((e) => e.type === 'exited' || e.type === 'attempt_failed'), '不落节点事件：attempt 保持孤儿态，与 kill -9 同路径');

  const state = fold(events);
  deepStrictEqual(state.orphans, ['requirement-1']);
  strictEqual(state.run?.status, 'running');

  const pid = events.find((e) => e.type === 'spawned')!.pid;
  // 组死透断言经 probeGroup 三态（C4）：win32 = 树根 probePid（taskkill 树杀后确证亡）、
  // POSIX = 负 pid 组寻址——两方言同一「死透」语义
  strictEqual(probeGroup(pid), 'dead', '进程组应已死透');
  ok(!events.some((e) => e.type === 'enforcement_gap'), '执法在场：优雅关闭零执法缺口（§6.14 负锚）');

  ok(readdirSync(join(proj.root, 'worktrees')).length > 0, 'worktree 留存（resume 收敛时回收）');
});

test('cli: SIGINT 子进程级——退出码 130、事件日志无终态、attempt 孤儿', async (t: TestContext) => {
  if (process.platform === 'win32') return; // SIGINT 跨进程不可达（TerminateProcess）——130 语义 Windows 如实缺席（ADR-020 降级矩阵），竞态档由 Linux CI 锚
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# toy\n' });
  const home = join(root, 'home');

  const child = spawn(process.execPath, [
    CLI, 'run',
    '--project', 'sigint',
    '--task', 'SIGINT 集成',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
    '--inject', 'requirement=timeout',
  ], { stdio: 'ignore' });

  const eventsDir = join(home, 'projects', 'sigint', 'events');
  await until(() => {
    if (!existsSync(eventsDir)) return false;
    for (const f of readdirSync(eventsDir)) {
      try {
        if (readFileSync(join(eventsDir, f), 'utf8').includes('"spawned"')) return true;
      } catch {
        // 写入中途的半行，继续轮询
      }
    }
    return false;
  });

  child.kill('SIGINT');
  const code: number = await new Promise((resolve) => {
    child.on('exit', (c) => resolve(c ?? -1));
  });
  strictEqual(code, 130, 'SIGINT 优雅关闭退出码');

  const runFile = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!;
  const events = new EventLog(join(eventsDir, runFile)).readAll();
  const state = fold(events);
  ok(!state.terminal, 'run 未终态');
  deepStrictEqual(state.orphans, ['requirement-1']);
});
