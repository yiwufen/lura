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

test('cli M23: run 前镜像源同步——init 后源仓库新提交进基线；--base 钉死指定分支 tip（ADR-014）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# base smoke\n' });
  const home = join(root, 'home');
  const initRes = await sh(process.execPath, [CLI, 'init', src, '--name', 'base-smoke', '--home', home]);
  strictEqual(initRes.code, 0, initRes.stderr + initRes.stdout);

  // init 之后源仓库前进：main 追加一笔 + 新分支 feat/line 再追加一笔（init 快照里都没有）
  const g = (args: readonly string[]): Promise<string> =>
    new Promise((resolve, reject) =>
      execFile('git', args, { cwd: src }, (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
  const CID = ['-c', 'user.name=cli-test', '-c', 'user.email=cli@test'];
  writeFileSync(join(src, 'later.txt'), 'later\n');
  await g([...CID, 'add', '-A']);
  await g([...CID, 'commit', '-m', 'later']);
  const mainTip = await g(['rev-parse', 'HEAD']);
  await g(['checkout', '-b', 'feat/line']);
  writeFileSync(join(src, 'branch.txt'), 'branch\n');
  await g([...CID, 'add', '-A']);
  await g([...CID, 'commit', '-m', 'branch']);
  const branchTip = await g(['rev-parse', 'HEAD']);
  await g(['checkout', 'main']);

  const runStartedBase = async (runId: string): Promise<unknown> => {
    const lines = readFileSync(join(home, 'projects', 'base-smoke', 'events', `${runId}.jsonl`), 'utf8').split('\n');
    for (const line of lines) {
      if (line.length === 0) continue;
      const ev = JSON.parse(line) as { type?: string; base?: unknown };
      if (ev.type === 'run_started') return ev.base;
    }
    return undefined;
  };

  const runBase = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'base-smoke', '--task', '分支基线冒烟',
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
    '--base', 'feat/line',
  ]);
  strictEqual(runBase.code, 0, runBase.stderr + runBase.stdout);
  const id1 = /run: (r\S+)/.exec(runBase.stdout)?.[1]!;
  strictEqual(await runStartedBase(id1), branchTip, '--base 应钉死分支 tip（镜像同步后）');

  const runDefault = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'base-smoke', '--task', '缺省基线冒烟',
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runDefault.code, 0, runDefault.stderr + runDefault.stdout);
  const id2 = /run: (r\S+)/.exec(runDefault.stdout)?.[1]!;
  strictEqual(await runStartedBase(id2), mainTip, '缺省基线 = 同步后 HEAD（含 init 后的 later 提交，非 init 快照）');

  const badBase = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'base-smoke', '--task', 'x',
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
    '--base', 'no-such-branch',
  ]);
  strictEqual(badBase.code, 1);
  ok(badBase.stdout.includes('error:'), badBase.stdout + badBase.stderr);
});

test('cli graphs register：注册 → 裸名引用 → 幂等/拒覆盖；保留字拒绝；resume 免重传', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# register smoke\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'spec-only.yml');
  writeFileSync(
    graphFile,
    'graph: spec-only@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\nretry:\n  requirement: { max: 1, on: [crash] }\n',
  );

  // 注册成功
  const reg = await sh(process.execPath, [CLI, 'graphs', 'register', graphFile, '--home', home, '--presets', FIXTURES]);
  strictEqual(reg.code, 0, reg.stderr + reg.stdout);
  ok(reg.stdout.includes('registered: spec-only@1.0.0'), reg.stdout);
  ok(existsSync(join(home, 'graphs', 'spec-only@1.0.0.yml')), '注册处文件落位');

  // 裸名（注册处解析）跑通
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'reg-smoke', '--task', '注册图冒烟', '--source', src,
    '--graph', 'spec-only', '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);

  // 幂等：同内容重复注册 = 跳过；异内容（同 id）= 拒绝不覆盖
  const again = await sh(process.execPath, [CLI, 'graphs', 'register', graphFile, '--home', home, '--presets', FIXTURES]);
  strictEqual(again.code, 0, again.stderr + again.stdout);
  ok(again.stdout.includes('already registered (identical content)'), again.stdout);
  const mutated = join(root, 'spec-only-mutated.yml');
  writeFileSync(
    mutated,
    '# 本地改稿\ngraph: spec-only@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\nretry:\n  requirement: { max: 1, on: [crash] }\n',
  );
  const clash = await sh(process.execPath, [CLI, 'graphs', 'register', mutated, '--home', home, '--presets', FIXTURES]);
  strictEqual(clash.code, 1);
  ok(clash.stdout.includes('different content'), clash.stdout + clash.stderr);

  // 保留字：内置名 dev-flow 不论版本拒绝注册
  const reserved = await sh(process.execPath, [CLI, 'graphs', 'register', V2_GRAPH, '--home', home, '--presets', FIXTURES]);
  strictEqual(reserved.code, 1);
  ok(reserved.stdout.includes("name 'dev-flow' is reserved"), reserved.stdout + reserved.stderr);

  // resume 免重传：注册图 run 断电后不带 --graph 续跑（回查第三级命中注册处）
  const child = spawn(process.execPath, [
    CLI, 'run', '--project', 'reg-resume', '--task', '注册图断电', '--source', src,
    '--graph', 'spec-only', '--home', home, '--presets', FIXTURES, '--fake',
  ], { stdio: 'ignore' });
  const eventsDir = join(home, 'projects', 'reg-resume', 'events');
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
  await new Promise((resolve) => child.on('exit', resolve));
  const runFile = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!;
  const runId = runFile.slice(0, -'.jsonl'.length);
  const resumeRes = await sh(process.execPath, [
    CLI, 'resume', '--project', 'reg-resume', '--run', runId, '--home', home, '--presets', FIXTURES,
  ]);
  strictEqual(resumeRes.code, 0, resumeRes.stderr + resumeRes.stdout);
  ok(resumeRes.stdout.includes('delivered'), resumeRes.stdout);
  const statusRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'reg-resume', '--run', runId, '--home', home,
  ]);
  ok(statusRes.stdout.includes('requirement-2: succeeded'), `孤儿应按 crash 收敛重试: ${statusRes.stdout}`);
});

test('cli graphs save：两段式采纳图沉淀入注册处 → 裸名复用；非 composer run 拒绝', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# save smoke\n' });
  const home = join(root, 'home');
  const installRes = await sh(process.execPath, [CLI, 'presets', 'install', '--home', home]);
  strictEqual(installRes.code, 0, installRes.stderr);

  // 两段式（缺省 compose）fake 全链 → 采纳图在 fold 态
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'save-smoke', '--task', '沉淀冒烟', '--source', src, '--home', home, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('delivered'), runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1]!;

  const saveRes = await sh(process.execPath, [
    CLI, 'graphs', 'save', '--project', 'save-smoke', '--run', runId, '--home', home,
  ]);
  strictEqual(saveRes.code, 0, saveRes.stderr + saveRes.stdout);
  // fake 零注入 = composer 默认 compose-single 模式（§8.24），采纳图即 single@1.0.0
  ok(saveRes.stdout.includes('registered: single@1.0.0'), saveRes.stdout);
  ok(existsSync(join(home, 'graphs', 'single@1.0.0.yml')), '沉淀文件落位');

  // 幂等：重复 save 同 run = identical 跳过
  const again = await sh(process.execPath, [
    CLI, 'graphs', 'save', '--project', 'save-smoke', '--run', runId, '--home', home,
  ]);
  strictEqual(again.code, 0, again.stderr + again.stdout);
  ok(again.stdout.includes('already registered (identical content)'), again.stdout);

  // 沉淀图被下一次 run 裸名引用（注册处解析）
  const reuse = await sh(process.execPath, [
    CLI, 'run', '--project', 'save-reuse', '--task', '复用沉淀图', '--source', src,
    '--graph', 'single', '--home', home, '--fake',
  ]);
  strictEqual(reuse.code, 0, reuse.stderr + reuse.stdout);
  ok(reuse.stdout.includes('delivered'), reuse.stdout);
  const reuseStatus = await sh(process.execPath, [
    CLI, 'status', '--project', 'save-reuse', '--home', home,
  ]);
  ok(reuseStatus.stdout.includes('single@1.0.0'), reuseStatus.stdout);

  // 非 composer 路径（内置 dev-flow）无采纳图：拒绝
  const plain = await sh(process.execPath, [
    CLI, 'run', '--project', 'plain-smoke', '--task', '非两段式', '--source', src,
    '--graph', 'dev-flow', '--home', home, '--fake',
  ]);
  strictEqual(plain.code, 0, plain.stderr + plain.stdout);
  const plainId = /run: (r\S+)/.exec(plain.stdout)?.[1]!;
  const badSave = await sh(process.execPath, [
    CLI, 'graphs', 'save', '--project', 'plain-smoke', '--run', plainId, '--home', home,
  ]);
  strictEqual(badSave.code, 1);
  ok(badSave.stdout.includes('no adopted graph'), badSave.stdout + badSave.stderr);
});
