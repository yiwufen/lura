import { test } from 'node:test';
import { deepStrictEqual, ok, strictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject } from '../src/repo/project.ts';
import { addWorktree, commitAll, listWorktrees, removeWorktree } from '../src/repo/worktree.ts';
import { artifactsRef, revParse } from '../src/repo/refs.ts';
import { registerArtifacts } from '../src/repo/artifacts/registry.ts';
import { materialize } from '../src/repo/artifacts/materialize.ts';
import { git } from '../src/repo/git.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';

/**
 * M0 验收（roadmap §3）：mini 流水线跑通一次完整交接——
 * 生产者登记 → 消费者物化 + 检出。双信道：
 * git 信道 = 下游从生产者分支出芽；文件信道 = 制品树物化到 inputs/。
 */
test('full hand-off: produce, register, materialize, check out', async (t) => {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'src'), {
    'base.txt': 'committed',
    'app.js': 'function f() {}\n',
  });
  writeFileSync(join(src.path, 'uncommitted.txt'), 'dirty, not part of the run');

  // ① 项目入口：脏文件被排除并警告
  const proj = await initProject({
    home,
    slug: 'mini',
    source: { kind: 'local', path: src.path },
  });
  deepStrictEqual(proj.dirty.map((d) => d.path), ['uncommitted.txt']);

  const log = new EventLog(join(proj.root, 'events.jsonl'));
  log.append({ type: 'run_started', run: 't1', graph: 'dev-flow@1.0', base: proj.base as string });

  // ② 生产者 coder：出芽、写代码与报告、提交
  const producerWt = join(proj.root, 'worktrees', 't1-code-1');
  log.append({ type: 'node_ready', node: 'coder', inst: 'code-1', attempt: 1 });
  await addWorktree(proj.repoDir, {
    path: producerWt,
    branch: 'run/t1/code-1',
    base: proj.base as string,
  });
  log.append({
    type: 'worktree_added',
    inst: 'code-1',
    path: producerWt,
    branch: 'run/t1/code-1',
  });

  writeFileSync(join(producerWt, 'app.js'), 'function f() { return 42; }\n');
  const outDir = join(producerWt, '.dsh-outputs');
  mkdirSync(outDir, { recursive: true });
  const report = join(outDir, 'test-report.json');
  writeFileSync(report, '{"verdict":"pass","tests":3,"failed":0}\n');
  const coderCommit = await commitAll(producerWt, 't1/coder#1: implement f()');

  // ③ 收集（确定性检查）+ 登记
  ok(existsSync(report), 'producer output exists at contract path');
  const diffStat = await git(['diff', '--stat', proj.base as string, 'run/t1/code-1'], {
    gitDir: proj.repoDir,
  });
  ok(diffStat.length > 0, 'git channel has non-empty diff');

  const reg = await registerArtifacts(
    proj.repoDir,
    't1',
    [{ path: 'code-1/test-report.json', file: report }],
    { run: 't1', node: 'coder', inst: 'code-1', attempt: 1, preset: 'coder@0.1', inputs: [] },
  );
  log.append({
    type: 'registered',
    inst: 'code-1',
    commit: reg.commit,
    blobs: reg.blobs.filter((b) => b.p !== '.meta/code-1.json'),
  });

  // ④ 消费者 tester：文件信道物化到 inputs/，git 信道从生产者分支出芽
  const consumerWt = join(proj.root, 'worktrees', 't1-test-1');
  log.append({ type: 'node_ready', node: 'tester', inst: 'test-1', attempt: 1 });
  await addWorktree(proj.repoDir, {
    path: consumerWt,
    branch: 'run/t1/test-1',
    base: 'run/t1/code-1',
  });
  log.append({
    type: 'worktree_added',
    inst: 'test-1',
    path: consumerWt,
    branch: 'run/t1/test-1',
  });
  const written = await materialize(proj.repoDir, artifactsRef('t1'), join(consumerWt, 'inputs'));
  ok(written.some((w) => w.p === 'code-1/test-report.json'));

  // 交接断言：消费者看到生产者的代码（检出即起点）与报告（物化）
  strictEqual(
    readFileSync(join(consumerWt, 'app.js'), 'utf8'),
    'function f() { return 42; }\n',
  );
  deepStrictEqual(JSON.parse(readFileSync(join(consumerWt, 'inputs', 'code-1', 'test-report.json'), 'utf8')), {
    verdict: 'pass',
    tests: 3,
    failed: 0,
  });
  strictEqual(existsSync(join(consumerWt, 'uncommitted.txt')), false, 'dirty file excluded');
  strictEqual(await revParse(proj.repoDir, 'run/t1/test-1'), coderCommit, 'git channel tip = producer commit');

  // ⑤ run 终态 + fold 推导
  log.append({
    type: 'run_terminal',
    status: 'delivered',
    mainline: 'refs/heads/run/t1/mainline@' + coderCommit,
    why: 'mini pipeline hand-off green',
  });
  const state = fold(log.readAll());
  strictEqual(state.run?.status, 'delivered');
  strictEqual(state.insts.get('code-1')?.phase, 'succeeded');
  strictEqual(state.insts.get('test-1')?.phase, 'ready');
  strictEqual(state.registrations.get('t1/coder#0.1')?.commit, reg.commit);
  deepStrictEqual(state.orphans, []);

  // ⑥ 回收：工作区清空、分支保留
  await removeWorktree(proj.repoDir, producerWt, { force: true });
  await removeWorktree(proj.repoDir, consumerWt, { force: true });
  const remaining = (await listWorktrees(proj.repoDir)).filter((w) => !w.bare);
  strictEqual(remaining.length, 0);
  strictEqual(await revParse(proj.repoDir, 'run/t1/code-1'), coderCommit);
});
