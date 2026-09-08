import { spawn } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold } from '../src/events/fold.ts';
import { isGroupAlive, trueOrphans } from '../src/web/orphans.ts';
import type { Event } from '../src/events/types.ts';

/** 起一个自成进程组的短命桩进程（组 id = pid），返回等死透的杀手 */
function aliveGroup(): { pid: number; kill: () => void } {
  const child = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' });
  child.unref();
  const pid = child.pid!;
  return {
    pid,
    kill: () => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        // 组已死，探测目标达成
      }
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error('until: timeout');
    await sleep(50);
  }
}

test('orphan 甄别：存活进程组 true、死透的组 false、非法 pid 保守按存活', async (t) => {
  const g = aliveGroup();
  t.after(g.kill);
  assert.equal(isGroupAlive(g.pid), true);

  g.kill();
  await until(() => !isGroupAlive(g.pid));
  assert.equal(isGroupAlive(g.pid), false, 'SIGKILL 后组死透');

  for (const bad of [0, -1, Number.NaN]) {
    assert.equal(isGroupAlive(bad), true, `非法 pid ${bad} 保守按存活（不警示）`);
  }
});

test('trueOrphans：fold 孤儿中只保留进程组确死的——在跑实例不误报', async (t) => {
  const live = aliveGroup();
  t.after(live.kill);
  const dead = aliveGroup();
  dead.kill();
  await until(() => !isGroupAlive(dead.pid));

  const events: Event[] = [
    { type: 'run_started', run: 'r1', graph: 'g@1', base: 'b' },
    { type: 'node_ready', node: 'dev', inst: 'dev-1', attempt: 1 },
    { type: 'spawned', inst: 'dev-1', pid: live.pid, job_sha: 'x' },
    { type: 'node_ready', node: 'ux', inst: 'ux-1', attempt: 1 },
    { type: 'spawned', inst: 'ux-1', pid: dead.pid, job_sha: 'y' },
  ];
  const state = fold(events);
  assert.deepEqual(state.orphans, ['dev-1', 'ux-1'], 'fold 口径：两个都算 spawned 无 exited');
  assert.deepEqual(trueOrphans(state), ['ux-1'], '呈现口径：活组剔除，真孤儿保留');
});
