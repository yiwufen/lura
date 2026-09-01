import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { writeFileSync } from 'node:fs';
import { makeSrcRepo, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

/** T2.7：run 主命令端到端（子进程）+ status 纯 fold 展示。 */

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');

function sh(
  file: string,
  args: readonly string[],
  opts: { cwd?: string; env?: Record<string, string | undefined> } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { cwd: opts.cwd, env: { ...process.env, ...opts.env }, timeout: 120_000 },
      (err, stdout, stderr) => {
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

test('cli: run --fake 端到端 delivered，status 展示节点态', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# cli smoke\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'smoke',
    '--task', 'CLI 冒烟',
    '--source', src,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId, runRes.stdout);

  const statusRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'smoke', '--run', runId!, '--home', home,
  ]);
  strictEqual(statusRes.code, 0, statusRes.stderr);
  ok(statusRes.stdout.includes('dev-flow@1.0.0'), statusRes.stdout);
  ok(statusRes.stdout.includes('requirement-1: succeeded'), statusRes.stdout);
  ok(statusRes.stdout.includes('coding-1: succeeded'), statusRes.stdout);
  ok(statusRes.stdout.includes('testing-1: succeeded'), statusRes.stdout);
  ok(statusRes.stdout.includes('terminal: delivered'), statusRes.stdout);
  ok(statusRes.stdout.includes('mainline:'), statusRes.stdout);
});

test('cli: run --graph <路径> 单节点图 --fake 端到端；presets install 落盘', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# graph path smoke\n' });
  const home = join(root, 'home');

  const installRes = await sh(process.execPath, [
    CLI, 'presets', 'install', '--home', home,
  ]);
  strictEqual(installRes.code, 0, installRes.stderr);
  ok(installRes.stdout.includes('req-analyst'), installRes.stdout);
  ok(installRes.stdout.includes('model patch:'), installRes.stdout);

  const graphFile = join(root, 'spec-only.yml');
  writeFileSync(
    graphFile,
    'graph: spec-only@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
  );
  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'smoke1',
    '--task', '单节点冒烟',
    '--source', src,
    '--graph', graphFile,
    '--home', home,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);

  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  const statusRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'smoke1', '--run', runId!, '--home', home,
  ]);
  ok(statusRes.stdout.includes('spec-only@1.0.0'), statusRes.stdout);
  ok(statusRes.stdout.includes('requirement-1: succeeded'), statusRes.stdout);
});

test('cli: 未知命令与缺参给出用法提示（退出码 2）', async () => {
  const bad = await sh(process.execPath, [CLI, 'bogus']);
  strictEqual(bad.code, 2);
  ok(bad.stdout.includes('commands:'));
  const noTask = await sh(process.execPath, [CLI, 'run', '--project', 'x']);
  strictEqual(noTask.code, 2);
  ok(noTask.stdout.includes('usage: run'));
});
