import { test, type TestContext } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject } from '../src/repo/project.ts';
import { createTaskInput } from '../src/repo/task-input.ts';
import { runGraph } from '../src/scheduler/loop.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { composeJob } from '../src/job/compose.ts';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { gcRefs } from '../src/gc.ts';
import { inputRef } from '../src/repo/refs.ts';
import { loadV2Graph, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';

stubDshOnPath();

async function setup(t: TestContext) {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'src'), { 'base.txt': 'base' });
  const proj = await initProject({ home, slug: 'input-run', source: { kind: 'local', path: src.path } });
  return { ...proj, home };
}

test('FAKE run materializes input on every attempt, records pointer and keeps it in GC', async (t) => {
  const p = await setup(t);
  const upload = join(p.home, 'upload.txt');
  writeFileSync(upload, '附件内容', 'utf8');
  const runId = 'attachment-run';
  const snapshot = await createTaskInput(p.repoDir, runId, '仅按附件执行', [
    { filePath: upload, name: '需求.txt', mediaType: 'text/plain', note: '核心约束' },
  ]);
  const registry = loadRegistry(join(import.meta.dirname, 'fixtures', 'agent-presets'));
  const graph = loadV2Graph(registry);
  const seen: string[] = [];
  const result = await runGraph({
    runId,
    root: p.root,
    repoDir: p.repoDir,
    base: p.base,
    graph,
    registry,
    task: snapshot.task,
    input: snapshot.commit,
    fake: { behaviors: {} },
    onSpawned: (info) => {
      const input = join(info.worktree, '.lura-input');
      ok(existsSync(join(input, '.gitignore')));
      strictEqual(readFileSync(join(input, snapshot.manifest.files[0]!.path), 'utf8'), '附件内容');
      seen.push(info.inst);
    },
  });
  strictEqual(result.status, 'delivered');
  ok(seen.length >= 2, '线性图的每个节点都看到独立物化');
  const state = fold(new EventLog(join(p.root, 'events', `${runId}.jsonl`)).readAll());
  strictEqual(state.run?.input, snapshot.commit);
  const gc = await gcRefs({ root: p.root, repoDir: p.repoDir });
  ok(gc.kept.some((entry) => entry.ref === inputRef(runId)), '成功 run 输入长期保留');
});

test('composeJob carries ordered pointers and honest vision boundary without inlining bytes', async (t) => {
  const p = await setup(t);
  const upload = join(p.home, 'image.png');
  writeFileSync(upload, 'not-read-by-this-unit', 'utf8');
  // 直接构造已登记形态，job 测试不依赖图片解码。
  const manifest = {
    version: 1 as const,
    files: [{ name: '参考.png', mediaType: 'image/png', size: 21, blob: 'a'.repeat(40), path: 'files/01-参考.png', note: '看这里' }],
  };
  const graph = loadV2Graph(loadRegistry(join(import.meta.dirname, 'fixtures', 'agent-presets')));
  const job = composeJob({
    graph,
    node: graph.nodes[0]!.name,
    branch: 'refs/heads/run/input-node',
    base: p.base!,
    task: '',
    inputs: {},
    userInput: { manifest, vision: false },
  });
  ok(job.text.includes('.lura-input/files/01-参考.png'));
  ok(job.text.includes('未填写文字'));
  ok(job.text.includes('不得声称已经查看'));
  ok(!job.text.includes('not-read-by-this-unit'));
});
