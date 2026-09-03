import { join } from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual } from 'node:assert';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import type { TestContext } from 'node:test';

stubDshOnPath();

/** T2.7：run 主命令端到端（子进程）+ status 纯 fold 展示。 */

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FIXTURES = join(import.meta.dirname, 'fixtures', 'agent-presets');
/** v2 线性图钉在夹具里（graphs/ 发包只带最新 1.2.0，T12.1）——CLI 回归测试显式指路径 */
const V2_GRAPH = join(import.meta.dirname, 'fixtures', 'graphs', 'dev-flow@1.1.0.yml');

async function until(cond: () => boolean, ms = 20_000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('cli test: condition not met in time');
    await new Promise((r) => setTimeout(r, 50));
  }
}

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
    '--graph', V2_GRAPH,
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
  ok(statusRes.stdout.includes('dev-flow@1.1.0'), statusRes.stdout);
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

test('cli: init 显式注册项目 + 脏文件警告；status 无 --run 列全部 run 摘要', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# init smoke\n' });
  writeFileSync(join(src, 'draft.txt'), '未提交\n');
  const home = join(root, 'home');

  const initRes = await sh(process.execPath, [
    CLI, 'init', src, '--name', 'inited', '--home', home,
  ]);
  strictEqual(initRes.code, 0, initRes.stderr + initRes.stdout);
  ok(initRes.stdout.includes('project:'), initRes.stdout);
  ok(initRes.stdout.includes('警告：源仓库有 1 项未提交变更'), initRes.stdout);
  ok(initRes.stdout.includes('?? draft.txt'), initRes.stdout);

  const noRun = await sh(process.execPath, [
    CLI, 'status', '--project', 'inited', '--home', home,
  ]);
  strictEqual(noRun.code, 0, noRun.stderr);
  ok(noRun.stdout.includes('no runs'), noRun.stdout);

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'inited',
    '--task', '列表冒烟',
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];

  const listRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'inited', '--home', home,
  ]);
  ok(listRes.stdout.includes(runId!), listRes.stdout);
  ok(listRes.stdout.includes('dev-flow@1.1.0'), listRes.stdout);
  ok(listRes.stdout.includes('delivered'), listRes.stdout);
  ok(listRes.stdout.includes('3/3 inst'), listRes.stdout);
});

test('cli: 未知命令与缺参给出用法提示（退出码 2）', async () => {
  const bad = await sh(process.execPath, [CLI, 'bogus']);
  strictEqual(bad.code, 2);
  ok(bad.stdout.includes('commands: init | run | resume | confirm | fetch | status | report | gc | presets install'));
  const noTask = await sh(process.execPath, [CLI, 'run', '--project', 'x']);
  strictEqual(noTask.code, 2);
  ok(noTask.stdout.includes('usage: run'));
});

test('cli: SIGINT 中断 → resume 命令续跑 delivered（T4.2 端到端）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# resume smoke\n' });
  const home = join(root, 'home');

  const child = spawn(process.execPath, [
    CLI, 'run',
    '--project', 'resume-smoke',
    '--task', '中断恢复冒烟',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
    '--inject', 'requirement=timeout',
  ], { stdio: 'ignore' });

  const eventsDir = join(home, 'projects', 'resume-smoke', 'events');
  await until(() => {
    if (!existsSync(eventsDir)) return false;
    for (const f of readdirSync(eventsDir)) {
      try {
        if (readFileSync(join(eventsDir, f), 'utf8').includes('"spawned"')) return true;
      } catch {
        // 写入中途的半行
      }
    }
    return false;
  });
  child.kill('SIGINT');
  const code: number = await new Promise((resolve) => child.on('exit', (c) => resolve(c ?? -1)));
  strictEqual(code, 130);

  const runFile = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!;
  const runId = runFile.slice(0, -'.jsonl'.length);
  const resumeRes = await sh(process.execPath, [
    CLI, 'resume', '--project', 'resume-smoke', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(resumeRes.code, 0, resumeRes.stderr + resumeRes.stdout);
  ok(resumeRes.stdout.includes('delivered'), resumeRes.stdout);

  const statusRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'resume-smoke', '--run', runId, '--home', home,
  ]);
  ok(statusRes.stdout.includes('terminal: delivered'), statusRes.stdout);
  ok(statusRes.stdout.includes('requirement-2: succeeded'), `应产生 crash 重试实例: ${statusRes.stdout}`);
});

test('cli v4: fetch 把最新 delivered mainline 快进进用户副本；坏 run 拒绝', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# fetch smoke\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'fetch-smoke',
    '--task', 'fetch 冒烟',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];

  const fetchRes = await sh(process.execPath, [
    CLI, 'fetch', '--project', 'fetch-smoke', '--into', src, '--home', home,
  ]);
  strictEqual(fetchRes.code, 0, fetchRes.stderr + fetchRes.stdout);
  ok(fetchRes.stdout.includes('已快进'), fetchRes.stdout);

  // 用户副本 HEAD == mainline tip（快进落到 run 交付线）
  const { execFile } = await import('node:child_process');
  const head = await new Promise<string>((resolve, reject) =>
    execFile('git', ['-C', src, 'rev-parse', 'HEAD'], (e, out) => (e ? reject(e) : resolve(String(out).trim()))),
  );
  const mainlineSha = await new Promise<string>((resolve, reject) =>
    execFile('git', [
      '--git-dir', join(home, 'projects', 'fetch-smoke', 'repo.git'),
      'rev-parse', `refs/heads/run/${runId}/mainline`,
    ], (e, out) => (e ? reject(e) : resolve(String(out).trim()))),
  );
  strictEqual(head, mainlineSha);

  const bad = await sh(process.execPath, [
    CLI, 'fetch', '--project', 'fetch-smoke', '--into', src, '--run', 'rnope', '--home', home,
  ]);
  strictEqual(bad.code, 1);
  ok(bad.stdout.includes('error:'), bad.stdout + bad.stderr);
});
