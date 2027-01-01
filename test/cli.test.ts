import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { test } from 'node:test';
import { ok, strictEqual, deepStrictEqual } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { makeFakeBin, makeSrcRepo, stubDshOnPath, tmpRoot, writeDshHost, IDENTITY } from './helpers.ts';
import type { TestContext } from 'node:test';
import { EventLog } from '../src/events/log.ts';
import { fold } from '../src/events/fold.ts';
import { readTaskInput } from '../src/repo/task-input.ts';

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
  ok(!runRes.stderr.includes('danger-full-access'), runRes.stderr);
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

test('dsh preflight blocks old and unknown hosts before dispatch, profile setup or verification', async t => {
  const root = tmpRoot(t);
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const src = join(root, 'src');
  const marker = join(root, 'invoked');
  await makeSrcRepo(src, { 'README.md': 'base' });
  makeFakeBin(bin, 'dsh', `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'called')`);
  const env = { DSH_HOME: join(root, 'profile'), PATH: [bin, process.env.PATH].join(process.platform === 'win32' ? ';' : ':') };
  for (const version of [null, '0.2.2-rc.1', 'unknown']) {
    if (version !== null) writeDshHost(root, version);
    for (const args of [
      ['run', '--graph', 'code-single', '--project', 'blocked', '--source', src, '--task', 'test', '--no-plugin'],
      ['doctor', '--verify', '--fix'],
      ['presets', 'install'],
    ]) {
      const result = await sh(process.execPath, [CLI, ...args, '--home', home], { env });
      const output = result.stdout + result.stderr;
      ok(output.includes('npm install -g @deepseek-ai/dsh@0.4.0-rc.2'), output);
      strictEqual(result.code === 0, args[0] === 'presets', output);
      strictEqual(existsSync(marker), false);
      strictEqual(existsSync(join(env.DSH_HOME, 'profiles', 'orchestra-node')), false);
    }
  }
});

test('cli: 真实图启动前说明 Windows 权限，桩命令完成 Git 和文件交付', async t => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  await makeSrcRepo(src, { 'app.txt': 'base' });
  writeDshHost(root);
  const shim = makeFakeBin(bin, 'dsh', `
    const expected = process.platform === 'win32' ? 'danger-full-access' : 'read-only';
    require('node:assert/strict').equal(process.env.DSH_PERMISSION_MODE, expected);
    const fs = require('node:fs');
    const git = (...args) => require('node:child_process').execFileSync('git', args);
    fs.writeFileSync('app.txt', 'changed');
    git('add', 'app.txt');
    git(...${JSON.stringify(IDENTITY)}, 'commit', '-m', 'test');
    fs.mkdirSync('.dsh-outputs', { recursive: true });
    fs.writeFileSync('.dsh-outputs/approach.md', 'tested');
  `);
  // 环境检查按原名探测，实际 Windows 启动走同目录下的 npm shim。
  const windows = shim.endsWith('.cmd');
  if (windows) writeFileSync(join(bin, 'dsh'), '');
  const env = {
    DSH_HOME: join(root, 'dsh-home'), DSH_PERMISSION_MODE: 'read-only',
    PATH: [bin, process.env.PATH].join(windows ? ';' : ':'),
  };
  const result = await sh(process.execPath, [
    CLI, 'run', '--project', 'permissions', '--task', 'isolated test', '--source', src,
    '--graph', 'code-single', '--home', home, '--presets', join(import.meta.dirname, '..', 'presets'), '--no-plugin',
  ], { env });
  strictEqual(result.code, 0, result.stderr + result.stdout);
  ok(result.stdout.includes('delivered'), result.stdout);
  strictEqual(result.stderr.includes('danger-full-access'), windows, result.stderr);
  strictEqual(readFileSync(join(src, 'app.txt'), 'utf8'), 'base');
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
  ok(installRes.stdout.includes('model profile patch:'), installRes.stdout);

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

test('cli: --node-model/--node-effort/--node-budget/--node-time 节点级覆盖（ADR-016 修订/修订三）——错误面诚实拒绝；FAKE 端到端记入 run_started', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# node override smoke\n' });
  const home = join(root, 'home');

  // DSH_HOME 隔离（目录聚合读用户 dsh settings；空夹具 = deepseek 缺省目录，测试不依赖真机环境）
  const dshHome = join(root, 'dshhome');
  mkdirSync(dshHome, { recursive: true });
  const dshEnv = { DSH_HOME: dshHome };

  // 错误面：七类拒绝都不发 run（无 events 落盘）
  const rejects: readonly [string[], string][] = [
    [['--node-model', 'requirement=deepseek-official/deepseek-v4-pro'], '需要显式 --graph'], // 缺省路径节点未定
    [['--graph', V2_GRAPH, '--node-model', 'requirement=turbo'], '未知模型'],
    [['--graph', V2_GRAPH, '--node-model', 'requirement=nope/glm-9'], '未知模型'],
    [['--graph', V2_GRAPH, '--node-effort', 'requirement=mega'], '未知思考深度'],
    [['--graph', V2_GRAPH, '--node-budget', 'requirement=abc'], 'node=tokens'],
    [['--graph', V2_GRAPH, '--node-time', 'requirement=abc'], 'node=seconds'],
    [['--graph', V2_GRAPH, '--node-model', 'ghost=deepseek-official/deepseek-v4-pro'], '图中不存在'], // 节点名不在图内
  ];
  for (const [flags, msg] of rejects) {
    const res = await sh(process.execPath, [
      CLI, 'run', '--project', 'ov', '--task', 'x', '--source', src, '--fake', ...flags, '--home', home, '--presets', FIXTURES,
    ], { env: dshEnv });
    strictEqual(res.code, 1, `${flags.join(' ')} 应拒绝：${res.stdout}${res.stderr}`);
    ok(res.stdout.includes(msg) || res.stderr.includes(msg), `${flags.join(' ')} 报因含「${msg}」：${res.stdout}${res.stderr}`);
  }

  // 成功面：显式图 + 覆盖（具体型号 + 思考深度 + 预算上限 + 墙钟）→ delivered，事实入 run_started
  const okRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'ov',
    '--task', '覆盖冒烟',
    '--source', src,
    '--graph', V2_GRAPH,
    '--node-model', 'requirement=deepseek-official/deepseek-v4-pro,testing=deepseek-official/deepseek-flash',
    '--node-effort', 'requirement=max',
    '--node-budget', 'requirement=500000',
    '--node-time', 'requirement=7200',
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ], { env: dshEnv });
  strictEqual(okRes.code, 0, okRes.stderr + okRes.stdout);
  const runId = /run: (r\S+)/.exec(okRes.stdout)?.[1];
  ok(runId, okRes.stdout);
  const first = readFileSync(join(home, 'projects', 'ov', 'events', `${runId}.jsonl`), 'utf8').split('\n')[0]!;
  const started = JSON.parse(first) as {
    node_models?: Record<string, string>;
    node_efforts?: Record<string, string>;
    node_budgets?: Record<string, number>;
    node_times?: Record<string, number>;
  };
  deepStrictEqual(started.node_models, { requirement: 'deepseek-official/deepseek-v4-pro', testing: 'deepseek-official/deepseek-flash' });
  deepStrictEqual(started.node_efforts, { requirement: 'max' });
  deepStrictEqual(started.node_budgets, { requirement: 500000 });
  deepStrictEqual(started.node_times, { requirement: 7200 });
});

test('cli: 发起期能力硬拦截（ADR-016 修订四）——无 image 声明覆盖拒绝；spec.model 目录外放行+提示；settings 声明 vision 型号放行', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# vision gate smoke\n' });
  const home = join(root, 'home');
  const graphFile = join(root, 'vision.yml');
  writeFileSync(
    graphFile,
    'graph: vision@1.0.0\nnodes:\n  vision: { preset: vision-eval@1.x, produces: [shot] }\nedges: []\n',
  );

  // DSH_HOME 隔离：空夹具 + 假 dsh 包（无 llm-deepseek 模块）= 纯文本兜底目录（flash/pro 全 text、无 vision-exp）
  const dshHome = join(root, 'dshhome');
  mkdirSync(dshHome, { recursive: true });

  // ① 覆盖到无 image 声明型号 → 发起即拒（早于 run_started，无 events 落盘）
  const reject = await sh(process.execPath, [
    CLI, 'run', '--project', 'vgate', '--task', 'x', '--source', src, '--graph', graphFile,
    '--node-model', 'vision=deepseek-official/deepseek-v4-pro',
    '--home', home, '--presets', FIXTURES, '--fake',
  ], { env: { DSH_HOME: dshHome } });
  strictEqual(reject.code, 1, reject.stdout + reject.stderr);
  ok(reject.stdout.includes('模型能力拦截'), reject.stdout);
  ok(reject.stdout.includes('无 image 输入声明'), reject.stdout);
  strictEqual(existsSync(join(home, 'projects', 'vgate', 'events')), false, '拒绝发生在 run_started 之前（零事件）');

  // ② 无覆盖：spec.model（vision-exp）目录外 → 放行 + 提示（fail-open 无事实不拦）
  const warn = await sh(process.execPath, [
    CLI, 'run', '--project', 'vgate2', '--task', 'x', '--source', src, '--graph', graphFile,
    '--home', home, '--presets', FIXTURES, '--fake',
  ], { env: { DSH_HOME: dshHome } });
  strictEqual(warn.code, 0, warn.stdout + warn.stderr);
  ok(warn.stdout.includes('不在模型目录内'), warn.stdout);
  ok(warn.stdout.includes('delivered'), warn.stdout);

  // ③ settings 声明 vision-exp（inputModalities text+image）→ 覆盖到它放行
  const dshHome2 = join(root, 'dshhome2');
  mkdirSync(join(dshHome2, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(
    join(dshHome2, 'profiles', 'orchestra-node', 'cordis.patch.yml'),
    "- id: llm-deepseek\n  config:\n    models:\n      - id: deepseek-v4-flash\n      - id: deepseek-v4-flash-vision-exp\n        inputModalities: [text, image]\n",
  );
  const pass = await sh(process.execPath, [
    CLI, 'run', '--project', 'vgate3', '--task', 'x', '--source', src, '--graph', graphFile,
    '--node-model', 'vision=deepseek-official/deepseek-v4-flash-vision-exp',
    '--home', home, '--presets', FIXTURES, '--fake',
  ], { env: { DSH_HOME: dshHome2 } });
  strictEqual(pass.code, 0, pass.stdout + pass.stderr);
  ok(pass.stdout.includes('delivered'), pass.stdout);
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

test('cli: 裸跑/未知命令打印使用说明（退出码 2）；缺参仍给单命令 usage', async () => {
  const help = await sh(process.execPath, [CLI, '-h']);
  strictEqual(help.code, 0, help.stderr);
  const bogus = await sh(process.execPath, [CLI, 'bogus']);
  strictEqual(bogus.code, 2);
  strictEqual(bogus.stdout, help.stdout, '未知命令与 -h 同一份使用说明');
  const bare = await sh(process.execPath, [CLI]);
  strictEqual(bare.code, 2);
  strictEqual(bare.stdout, help.stdout, '裸跑与 -h 同一份使用说明');
  const noTask = await sh(process.execPath, [CLI, 'run', '--project', 'x']);
  strictEqual(noTask.code, 2);
  ok(noTask.stdout.includes('usage: run'));
});

test('cli: -v/--version 与 -h/--help 入口（A1–A4/A9）', async () => {
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string };
  const v1 = await sh(process.execPath, [CLI, '--version']);
  strictEqual(v1.code, 0, v1.stderr);
  ok(new RegExp(`^lura ${pkg.version}\\n?$`).test(v1.stdout), v1.stdout);
  const v2 = await sh(process.execPath, [CLI, '-v']);
  strictEqual(v2.code, 0, v2.stderr);
  strictEqual(v2.stdout, v1.stdout, '-v 与 --version 等价');

  const help = await sh(process.execPath, [CLI, '-h']);
  strictEqual(help.code, 0, help.stderr);
  const longHelp = await sh(process.execPath, [CLI, '--help']);
  strictEqual(longHelp.code, 0, longHelp.stderr);
  strictEqual(longHelp.stdout, help.stdout, '--help 与 -h 等价');
  for (const c of [
    'init', 'projects', 'run', 'resume', 'revise', 'confirm', 'stop', 'fetch', 'merge',
    'pr', 'status', 'report', 'gc', 'presets', 'graphs', 'models', 'doctor', 'web',
  ]) {
    ok(help.stdout.includes(c), `帮助含子命令 ${c}`);
  }
  ok(help.stdout.split('\n').filter((l) => l.startsWith('lura ')).length >= 2, '帮助含示例命令行');
  ok(help.stdout.includes('<cmd> -h'), '帮助含单命令用法提示');
});

test('cli: <cmd> -h 单命令帮助（A7/A9）', async () => {
  for (const c of [
    'init', 'projects', 'run', 'resume', 'revise', 'confirm', 'stop', 'fetch', 'merge',
    'pr', 'status', 'report', 'gc', 'presets', 'graphs', 'models', 'doctor', 'web',
  ]) {
    const res = await sh(process.execPath, [CLI, c, '-h']);
    strictEqual(res.code, 0, `${c} -h: ${res.stderr}${res.stdout}`);
    ok(res.stdout.includes(`usage: ${c}`), `${c} -h 含 usage 行: ${res.stdout}`);
    const long = await sh(process.execPath, [CLI, c, '--help']);
    strictEqual(long.code, 0, long.stderr);
    strictEqual(long.stdout, res.stdout, `${c} --help 与 -h 等价`);
  }
  const presets = await sh(process.execPath, [CLI, 'presets', '-h']);
  ok(presets.stdout.includes('install'), presets.stdout);
  const graphs = await sh(process.execPath, [CLI, 'graphs', '-h']);
  ok(graphs.stdout.includes('list') && graphs.stdout.includes('register') && graphs.stdout.includes('save'), graphs.stdout);
});

test('cli: 子命令位的 -h 只打用法、不执行（`presets install -h` 不得安装）', async (t) => {
  const home = join(tmpRoot(t), 'home');
  const res = await sh(process.execPath, [CLI, 'presets', 'install', '-h', '--home', home]);
  strictEqual(res.code, 0, `${res.stderr}${res.stdout}`);
  ok(res.stdout.startsWith('usage: presets install'), res.stdout);
  for (const sub of ['list', 'register', 'save']) {
    const r = await sh(process.execPath, [CLI, 'graphs', sub, '--help', '--home', home]);
    strictEqual(r.code, 0, `${r.stderr}${r.stdout}`);
    ok(r.stdout.startsWith('usage: graphs'), r.stdout);
  }
  ok(!existsSync(home), '帮助请求不得落盘');
  // --flag 的值位不是帮助请求：`--project -h` 的 -h 是项目名
  const valued = await sh(process.execPath, [CLI, 'status', '--project', '-h', '--home', home]);
  ok(!valued.stdout.startsWith('usage: status'), valued.stdout);
});

test('cli resume --graph：非法候选零事件、failed 必须重试、confirm 拒绝改图（ADR-037）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# graph revision cli\n' });
  const home = join(root, 'home');
  const project = 'revision-cli';
  const graphFile = join(root, 'revision.yml');
  const baseText = 'graph: revision-cli@1.0.0\nnodes:\n  first: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n';
  writeFileSync(graphFile, baseText);
  const first = await sh(process.execPath, [
    CLI, 'run', '--project', project, '--task', '修订 CLI', '--source', src,
    '--graph', graphFile, '--home', home, '--presets', FIXTURES, '--fake',
    '--inject', 'first=timeout', '--node-time', 'first=5',
  ]);
  strictEqual(first.code, 1, first.stdout + first.stderr);
  ok(first.stdout.includes('failed'), first.stdout + first.stderr);
  const eventsDir = join(home, 'projects', project, 'events');
  const runId = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!.slice(0, -'.jsonl'.length);
  const eventsFile = join(eventsDir, `${runId}.jsonl`);
  const before = readFileSync(eventsFile, 'utf8');

  const invalid = join(root, 'invalid.yml');
  writeFileSync(invalid, 'graph: invalid@1.0.0\nnodes:\n  first: { preset: missing-preset@1.x, produces: [spec] }\nedges: []\n');
  const rejected = await sh(process.execPath, [
    CLI, 'resume', '--project', project, '--run', runId, '--graph', invalid,
    '--retry', '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  ok(rejected.code !== 0, rejected.stdout + rejected.stderr);
  strictEqual(readFileSync(eventsFile, 'utf8'), before, '非法候选在进入运行前拒绝，零事件');

  const candidate = join(root, 'candidate.yml');
  writeFileSync(candidate, 'graph: revision-cli@2.0.0\nnodes:\n  first: { preset: req-analyst@1.x, produces: [spec] }\n  extra: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n');
  const noRetry = await sh(process.execPath, [
    CLI, 'resume', '--project', project, '--run', runId, '--graph', candidate,
    '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  ok(noRetry.code !== 0, noRetry.stdout + noRetry.stderr);
  ok((noRetry.stdout + noRetry.stderr).includes('--retry'), noRetry.stdout + noRetry.stderr);
  strictEqual(readFileSync(eventsFile, 'utf8'), before, 'failed 缺 --retry 时零事件');

  const confirmed = await sh(process.execPath, [
    CLI, 'confirm', '--project', project, '--run', runId, '--graph', candidate,
    '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  ok(confirmed.code !== 0, confirmed.stdout + confirmed.stderr);
  ok((confirmed.stdout + confirmed.stderr).includes('confirm 不支持 --graph'), confirmed.stdout + confirmed.stderr);
  strictEqual(readFileSync(eventsFile, 'utf8'), before, 'confirm 不能成为图修订入口');

  const revised = await sh(process.execPath, [
    CLI, 'resume', '--project', project, '--run', runId, '--graph', candidate,
    '--retry', '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(revised.code, 0, revised.stdout + revised.stderr);
  ok(revised.stdout.includes('delivered'), revised.stdout + revised.stderr);
  const events = readFileSync(eventsFile, 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line) as { type: string; rev?: number; inst?: string });
  const revisions = events.filter((e) => e.type === 'graph_revised');
  strictEqual(revisions.length, 1);
  strictEqual(revisions[0]!.rev, 2);
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'extra-1'), '新增节点实际执行');
  ok(events.some((e) => e.type === 'spawned' && e.inst === 'first-2'), '兼容失败轨显式重试');
});
test('cli: SIGINT 中断 → resume 命令续跑 delivered（T4.2 端到端）', async (t: TestContext) => {
  if (process.platform === 'win32') return; // SIGINT 跨进程不可达（TerminateProcess）——语义如实缺席（ADR-020），resume 收敛由孤儿用例覆盖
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

test('cli: failed run → resume --retry 追加一次尝试 delivered（ADR-034 端到端）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# retry smoke\n' });
  const home = join(root, 'home');

  const first = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'retry-smoke',
    '--task', '失败续命冒烟',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
    '--inject', 'coding=contract-missing',
  ]);
  strictEqual(first.code, 1, first.stdout + first.stderr);
  ok(first.stdout.includes('failed'), first.stdout);

  const eventsDir = join(home, 'projects', 'retry-smoke', 'events');
  const runFile = readdirSync(eventsDir).find((f) => f.endsWith('.jsonl'))!;
  const runId = runFile.slice(0, -'.jsonl'.length);

  const resumeRes = await sh(process.execPath, [
    CLI, 'resume', '--project', 'retry-smoke', '--run', runId,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake', '--retry',
  ]);
  strictEqual(resumeRes.code, 0, resumeRes.stderr + resumeRes.stdout);
  ok(resumeRes.stdout.includes('delivered'), resumeRes.stdout);

  const events = readFileSync(join(eventsDir, `${runId}.jsonl`), 'utf8');
  ok(events.includes('"type":"run_reopened"'), '续命事件落日志');
  const statusRes = await sh(process.execPath, [
    CLI, 'status', '--project', 'retry-smoke', '--run', runId, '--home', home,
  ]);
  ok(statusRes.stdout.includes('terminal: delivered'), statusRes.stdout);
  ok(statusRes.stdout.includes('coding-4: succeeded'), `应产生续命实例 coding-4: ${statusRes.stdout}`);

  const reportRes = await sh(process.execPath, [
    CLI, 'report', '--project', 'retry-smoke', '--run', runId, '--home', home,
  ]);
  ok(reportRes.stdout.includes('继续执行：1 轮'), `报告应呈现继续执行轮数: ${reportRes.stdout}`);
});

/** 用户副本内的 git 便捷调用（-C cwd，输出 trim） */
function q(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile('git', ['-C', cwd, ...args], (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
}

test('cli M25: fetch 物化 mainline 同名分支——当前分支/HEAD 零触碰、幂等、坏 run 拒绝（ADR-015）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# fetch smoke\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'fetch-mat',
    '--task', 'fetch 物化',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  ok(runRes.stdout.includes('base: main@'), `缺省 base 显式展示（ADR-015）：${runRes.stdout}`);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId !== undefined, runRes.stdout);
  const headBefore = await q(src, ['rev-parse', 'HEAD']);

  const fetchRes = await sh(process.execPath, [
    CLI, 'fetch', '--project', 'fetch-mat', '--into', src, '--home', home,
  ]);
  strictEqual(fetchRes.code, 0, fetchRes.stderr + fetchRes.stdout);
  ok(fetchRes.stdout.includes('已物化'), fetchRes.stdout);

  // 物化只写 run/* 命名空间：同名分支落在 mainline tip；当前分支与 HEAD 原样
  strictEqual(await q(src, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main');
  strictEqual(await q(src, ['rev-parse', 'HEAD']), headBefore, '当前检出分支 HEAD 零触碰');
  const mainlineSha = await new Promise<string>((resolve, reject) =>
    execFile('git', [
      '--git-dir', join(home, 'projects', 'fetch-mat', 'repo.git'),
      'rev-parse', `refs/heads/run/${runId}/mainline`,
    ], (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
  strictEqual(await q(src, ['rev-parse', `refs/heads/run/${runId}/mainline`]), mainlineSha, '同名分支 = mainline tip');

  // 幂等：分支已存在同 tip 再物化仍零退出
  const again = await sh(process.execPath, [
    CLI, 'fetch', '--project', 'fetch-mat', '--into', src, '--home', home,
  ]);
  strictEqual(again.code, 0, again.stderr + again.stdout);

  const bad = await sh(process.execPath, [
    CLI, 'fetch', '--project', 'fetch-mat', '--into', src, '--run', 'rnope', '--home', home,
  ]);
  strictEqual(bad.code, 1);
  ok(bad.stdout.includes('error:'), bad.stdout + bad.stderr);
});

test('cli M25: merge 本地出口——物化 + --no-ff 合入当前检出分支；幂等已是最新；冲突 abort 停摆不代决', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  const { head: base0 } = await makeSrcRepo(src, { 'README.md': '# merge smoke\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'merge-mat',
    '--task', 'merge 出口',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];

  const mergeRes = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-mat', '--into', src, '--home', home,
  ]);
  strictEqual(mergeRes.code, 0, mergeRes.stderr + mergeRes.stdout);
  ok(mergeRes.stdout.includes('已合并') && mergeRes.stdout.includes('→ main'), mergeRes.stdout);

  // --no-ff：HEAD 是双亲合并提交（可整体 revert 的集成线）
  const parents = (await q(src, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
  strictEqual(parents.length, 3, `合并提交应有两个父：${parents.join(' ')}`);

  // 幂等：mainline 已在历史内（Already up to date）
  const again = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-mat', '--into', src, '--home', home,
  ]);
  strictEqual(again.code, 0, again.stderr + again.stdout);
  ok(again.stdout.includes('已是最新'), again.stdout);

  // 冲突：用户本地改写 .dsh-fake-change.txt 后提交，再以原基线跑新 run（add/add 撞同文件）
  writeFileSync(join(src, '.dsh-fake-change.txt'), 'local edit\n');
  await q(src, [...IDENTITY, 'add', '-A']);
  await q(src, [...IDENTITY, 'commit', '-m', 'local diverge']);
  const run2 = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'merge-mat',
    '--task', '冲突 run',
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
    '--base', base0,
  ]);
  strictEqual(run2.code, 0, run2.stderr + run2.stdout);
  const conflict = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-mat', '--into', src, '--home', home,
  ]);
  strictEqual(conflict.code, 1, `冲突 = 诚实停摆非异常路径：${conflict.stdout}${conflict.stderr}`);
  ok(conflict.stdout.includes('不代决') && conflict.stdout.includes('手工处理'), conflict.stdout);
  strictEqual(await q(src, ['status', '--porcelain']), '', 'merge --abort 后工作区干净');
});

test('cli M25 二轮: merge 目标缺省 main——非 main 检出分支上执行会先切 main 再合入；脏树挡路 checkout 诚实停摆（ADR-015 修订）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# merge target\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'merge-tgt',
    '--task', '目标分支',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);

  // 用户副本：clone 后停在功能分支 feat（README 与 main 不同）——
  // clone 自带 origin remote；旧形态回归锚必须是无 origin 纯本地仓（ADR-018 探测分流），移除之
  const into = join(root, 'into');
  await new Promise<void>((resolve, reject) => execFile('git', ['clone', src, into], (e) => (e ? reject(e) : resolve())));
  await q(into, ['remote', 'remove', 'origin']);
  await q(into, ['checkout', '-b', 'feat']);
  writeFileSync(join(into, 'README.md'), '# feat edit\n');
  await q(into, [...IDENTITY, 'add', '-A']);
  await q(into, [...IDENTITY, 'commit', '-m', 'feat work']);

  // 缺省（--branch 缺省 main）：在 feat 上点合并 → 切到 main → 合入 main，驻留 main
  const res = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-tgt', '--into', into, '--home', home,
  ]);
  strictEqual(res.code, 0, res.stderr + res.stdout);
  ok(res.stdout.includes('已切换检出分支：feat → main'), res.stdout);
  ok(res.stdout.includes('已合并') && res.stdout.includes('→ main'), res.stdout);
  strictEqual(await q(into, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main', '合入后驻留目标分支');
  const parents = (await q(into, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
  strictEqual(parents.length, 3, `--no-ff 双亲：${parents.join(' ')}`);

  // 脏树挡路 checkout：切回 feat，改 README 不提交 → merge 缺省 main 在 checkout 处诚实停摆
  await q(into, ['checkout', 'feat']);
  writeFileSync(join(into, 'README.md'), '# dirty\n');
  const dirty = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-tgt', '--into', into, '--home', home,
  ]);
  strictEqual(dirty.code, 1, dirty.stdout + dirty.stderr);
  ok(dirty.stdout.includes('无法切换到 main') && dirty.stdout.includes('不代决'), dirty.stdout);
  strictEqual(await q(into, ['rev-parse', '--abbrev-ref', 'HEAD']), 'feat', '停摆不改变检出分支');

  // 目标分支不存在：诚实报错不猜测
  const nope = await sh(process.execPath, [
    CLI, 'merge', '--project', 'merge-tgt', '--into', into, '--branch', 'nope', '--home', home,
  ]);
  strictEqual(nope.code, 1, nope.stdout + nope.stderr);
  ok(nope.stdout.includes('目标分支 nope 在'), nope.stdout);
});

test('cli M25: pr 托管出口——gh 前置检查先于推送（缺件不悬置）；假 gh 全链 push+建 PR；无 origin 诚实拒绝', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# pr smoke\n' });
  const home = join(root, 'home');

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'pr-mat',
    '--task', 'pr 出口',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  const mainlineSha = await new Promise<string>((resolve, reject) =>
    execFile('git', [
      '--git-dir', join(home, 'projects', 'pr-mat', 'repo.git'),
      'rev-parse', `refs/heads/run/${runId}/mainline`,
    ], (e, out) => (e ? reject(e) : resolve(String(out).trim()))));

  // 远程 = 本地 bare 仓（离线等价）；用户副本从 origin clone
  const origin = join(root, 'origin.git');
  const into = join(root, 'into');
  await new Promise<void>((resolve, reject) => execFile('git', ['clone', '--bare', src, origin], (e) => (e ? reject(e) : resolve())));
  await new Promise<void>((resolve, reject) => execFile('git', ['clone', origin, into], (e) => (e ? reject(e) : resolve())));
  const originHas = async (): Promise<boolean> =>
    await new Promise<boolean>((resolve) =>
      execFile('git', ['--git-dir', origin, 'rev-parse', '--verify', '-q', `refs/heads/run/${runId}/mainline`], (e) => resolve(e === null)));

  // ① gh 不可用：不推送、不开 PR（避免悬置分支），给手工等价命令
  const noGh = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-mat', '--into', into, '--home', home, '--gh', '/nonexistent/gh',
  ]);
  strictEqual(noGh.code, 1, noGh.stdout + noGh.stderr);
  ok(noGh.stdout.includes('gh 不可用') && noGh.stdout.includes('手工等价命令'), noGh.stdout);
  strictEqual(await originHas(), false, 'gh 前置检查先于推送——origin 未收到分支');

  // ② 假 gh（记录 argv、打印 PR URL）全链：物化 → push origin → gh pr create（跨平台假体 C4）
  const ghLog = join(root, 'gh-args.txt');
  const fakeGh = makeFakeBin(
    root,
    'gh',
    `require('node:fs').appendFileSync(${JSON.stringify(ghLog)}, process.argv.slice(2).join(' ') + '\\n');\n` +
      "process.stdout.write('https://example.test/pr/7\\n');",
  );
  const prRes = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-mat', '--into', into, '--home', home, '--gh', fakeGh,
  ]);
  strictEqual(prRes.code, 0, prRes.stderr + prRes.stdout);
  ok(prRes.stdout.includes('已开 PR') && prRes.stdout.includes('https://example.test/pr/7'), prRes.stdout);
  strictEqual(await originHas(), true, '分支已推上 origin');
  const onOrigin = await new Promise<string>((resolve, reject) =>
    execFile('git', ['--git-dir', origin, 'rev-parse', `refs/heads/run/${runId}/mainline`], (e, out) => (e ? reject(e) : resolve(String(out).trim()))));
  strictEqual(onOrigin, mainlineSha, 'origin 上同名分支 = mainline tip');
  const ghArgs = readFileSync(ghLog, 'utf8');
  ok(ghArgs.includes('--base main') && ghArgs.includes(`--head run/${runId}/mainline`), `gh 调用契约：${ghArgs}`);

  // ③ 无 remote origin：诚实拒绝（物化已完成——事实层不动，集成层缺远程）
  const noOrigin = join(root, 'noorigin');
  await makeSrcRepo(noOrigin, { 'README.md': '# no origin\n' });
  const noRemote = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-mat', '--into', noOrigin, '--home', home,
  ]);
  strictEqual(noRemote.code, 1, noRemote.stdout + noRemote.stderr);
  ok(noRemote.stdout.includes('无 remote origin'), noRemote.stdout);
});

test('cli ADR-022: pr URL 源直推——免 --into 全链（镜像直推 + gh --repo）；非 GitHub 形态推送前停摆；--into 显式拒绝；本地路径源仍必填', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# pr url smoke\n' });
  const home = join(root, 'home');
  // 托管仓 = 本地 bare；URL 字面用 https 形态（githubSlug 可解析 --repo），git insteadOf
  // 重写令 clone/fetch/push 实际走本地传输——离线覆盖 https 形态全链（ADR-022 代价条备案的夹具法）
  const origin = join(root, 'origin.git');
  // 带类型的 git 助手（避免 execFile 裸回调的 tsc 噪音增量；与既有 q() 同语义不同入参形态）
  const gitOut = (args: readonly string[]): Promise<string> =>
    new Promise<string>((resolve, reject) =>
      execFile('git', args, {}, (e: Error | null, out: unknown) => (e ? reject(e) : resolve(String(out).trim()))));
  const gitOk = (args: readonly string[]): Promise<boolean> =>
    new Promise<boolean>((resolve) => execFile('git', args, {}, (e: Error | null) => resolve(e === null)));
  await gitOut(['clone', '--bare', src, origin]);
  const ghUrl = 'https://github.com/fake-owner/pr-url-fx.git';
  const gitcfg = join(root, 'gitcfg');
  // file URL 须由 pathToFileURL 生成：反斜杠路径直接拼进 git config 的引号段会被当转义符吃掉
  writeFileSync(gitcfg, `[url "${pathToFileURL(origin).href}"]\n\tinsteadOf = ${ghUrl}\n`);
  const env = { GIT_CONFIG_GLOBAL: gitcfg };

  const initRes = await sh(process.execPath, [CLI, 'init', ghUrl, '--name', 'pr-url', '--home', home], { env });
  strictEqual(initRes.code, 0, initRes.stdout + initRes.stderr);
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'pr-url', '--task', 'pr 直推', '--graph', V2_GRAPH,
    '--home', home, '--presets', FIXTURES, '--fake',
  ], { env });
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  if (runId === undefined) throw new Error(`run id 未解析：${runRes.stdout}`);
  const repoDir = join(home, 'projects', 'pr-url', 'repo.git');
  const mainlineSha = await gitOut(['--git-dir', repoDir, 'rev-parse', `refs/heads/run/${runId}/mainline`]);
  const ghLog = join(root, 'gh-args.txt');
  const fakeGh = makeFakeBin(
    root,
    'gh',
    // 复刻真 gh 的本地事实：即便带 --repo 也会 shell 到 git 探测仓库上下文——非 git 仓 cwd
    // 以同款错误退出（2026-09-24 真机击中的形态，夹具必须等价复刻防再犯）
    `try { require('node:child_process').execFileSync('git', ['rev-parse', '--git-dir'], { stdio: ['ignore', 'ignore', 'pipe'] }); }\n` +
      `catch { process.stderr.write('fatal: not a git repository (or any of the parent directories): .git\\n'); process.exit(128); }\n` +
      `require('node:fs').appendFileSync(${JSON.stringify(ghLog)}, process.argv.slice(2).join(' ') + '\\n');\n` +
      "process.stdout.write('https://example.test/pr/11\\n');",
  );

  // ① 直推全链：无 --into → 镜像 push origin + gh pr create --repo（假 gh 记 argv）
  const prRes = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-url', '--run', runId, '--home', home, '--gh', fakeGh,
  ], { env });
  strictEqual(prRes.code, 0, prRes.stderr + prRes.stdout);
  ok(prRes.stdout.includes('已开 PR') && prRes.stdout.includes('https://example.test/pr/11'), prRes.stdout);
  const onOrigin = await gitOut(['--git-dir', origin, 'rev-parse', `refs/heads/run/${runId}/mainline`]);
  strictEqual(onOrigin, mainlineSha, '托管仓收到同名分支 = mainline tip（分支落 origin 即物化）');
  const ghArgs = readFileSync(ghLog, 'utf8');
  ok(ghArgs.includes('--repo fake-owner/pr-url-fx') && ghArgs.includes(`--head run/${runId}/mainline`), `gh 直推调用契约（--repo + --head）：${ghArgs}`);

  // ② URL 源形态下显式 --into = 诚实拒绝（不静默忽略显式参数）
  const badInto = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-url', '--run', runId, '--into', src, '--home', home,
  ], { env });
  strictEqual(badInto.code, 2, badInto.stdout + badInto.stderr);
  ok(badInto.stdout.includes('不接受 --into'), badInto.stdout);

  // ③ 非 GitHub 形态（file://）：githubSlug 不适用 → 推送前诚实停摆，托管仓不收分支
  const fileUrl = pathToFileURL(origin).href;
  const initFile = await sh(process.execPath, [CLI, 'init', fileUrl, '--name', 'pr-file', '--home', home], { env });
  strictEqual(initFile.code, 0, initFile.stdout + initFile.stderr);
  const runFile = await sh(process.execPath, [
    CLI, 'run', '--project', 'pr-file', '--task', 'file 形态', '--graph', V2_GRAPH,
    '--home', home, '--presets', FIXTURES, '--fake',
  ], { env });
  strictEqual(runFile.code, 0, runFile.stderr + runFile.stdout);
  const fileId = /run: (r\S+)/.exec(runFile.stdout)?.[1];
  if (fileId === undefined) throw new Error(`run id 未解析：${runFile.stdout}`);
  const stopRes = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-file', '--run', fileId, '--home', home, '--gh', fakeGh,
  ], { env });
  strictEqual(stopRes.code, 1, stopRes.stdout + stopRes.stderr);
  ok(stopRes.stdout.includes('非 GitHub 形态') && stopRes.stdout.includes('手工等价命令'), stopRes.stdout);
  const leaked = await gitOk(['--git-dir', origin, 'rev-parse', '--verify', '-q', `refs/heads/run/${fileId}/mainline`]);
  strictEqual(leaked, false, '停摆先于推送——托管仓未收到该 run 分支');

  // ④ 回归锚：本地路径源项目缺 --into = 用法错误（现形态不被分流误伤）
  const localInit = await sh(process.execPath, [CLI, 'init', src, '--name', 'pr-local', '--home', home]);
  strictEqual(localInit.code, 0, localInit.stdout + localInit.stderr);
  const localRun = await sh(process.execPath, [
    CLI, 'run', '--project', 'pr-local', '--task', '本地源', '--graph', V2_GRAPH,
    '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(localRun.code, 0, localRun.stderr + localRun.stdout);
  const noInto = await sh(process.execPath, [
    CLI, 'pr', '--project', 'pr-local', '--home', home,
  ]);
  strictEqual(noInto.code, 2, noInto.stdout + noInto.stderr);
  ok(noInto.stdout.includes('本地路径源项目需要 --into'), noInto.stdout);
});

test('cli M25: base 缺省 = main——源仓无 main 时不静默回退 HEAD 诚实拒绝；显式 --base 逃生门（ADR-015）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  mkdirSync(src, { recursive: true });
  await q(src, ['init', '--initial-branch', 'master']);
  writeFileSync(join(src, 'README.md'), '# master only\n');
  await q(src, [...IDENTITY, 'add', '-A']);
  await q(src, [...IDENTITY, 'commit', '-m', 'base']);
  const home = join(root, 'home');

  const res = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'nomain',
    '--task', '无 main 源仓',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
  ]);
  strictEqual(res.code, 1, res.stdout + res.stderr);
  ok(res.stdout.includes('镜像中解析不到 main'), res.stdout);

  const res2 = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'nomain',
    '--task', '无 main 源仓',
    '--source', src,
    '--graph', V2_GRAPH,
    '--home', home,
    '--presets', FIXTURES,
    '--fake',
    '--base', 'master',
  ]);
  strictEqual(res2.code, 0, res2.stderr + res2.stdout);
  ok(res2.stdout.includes('base: master@'), `显式 --base 解析结果展示：${res2.stdout}`);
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

test('cli graphs save：采纳图与普通显式图的当前修订均可沉淀，裸名复用', async (t: TestContext) => {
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

  // 普通 composer 之外的显式图也按当前修订沉淀，不再要求 adopted 锚点
  const plainGraph = join(root, 'plain-save.yml');
  writeFileSync(plainGraph, 'graph: plain-save@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n');
  const plain = await sh(process.execPath, [
    CLI, 'run', '--project', 'plain-smoke', '--task', '非两段式', '--source', src,
    '--graph', plainGraph, '--home', home, '--fake',
  ]);
  strictEqual(plain.code, 0, plain.stderr + plain.stdout);
  const plainId = /run: (r\S+)/.exec(plain.stdout)?.[1]!;
  const plainSave = await sh(process.execPath, [
    CLI, 'graphs', 'save', '--project', 'plain-smoke', '--run', plainId, '--home', home,
  ]);
  strictEqual(plainSave.code, 0, plainSave.stdout + plainSave.stderr);
  ok(plainSave.stdout.includes('registered: plain-save@1.0.0'), plainSave.stdout);
  ok(existsSync(join(home, 'graphs', 'plain-save@1.0.0.yml')), '普通 run 的当前图落位');
});

/** 有 origin 形态的共用夹具（ADR-018）：src 仓 + bare origin + remote/push main——src 即用户副本 */
async function makeOriginSrcRepo(root: string, files: Record<string, string>): Promise<{ src: string; origin: string; home: string }> {
  const src = join(root, 'src');
  await makeSrcRepo(src, files);
  const origin = join(root, 'origin.git');
  await new Promise<void>((resolve, reject) =>
    execFile('git', ['clone', '--bare', src, origin], {}, (e) => (e ? reject(e) : resolve())));
  await q(src, ['remote', 'add', 'origin', origin]);
  await q(src, ['push', 'origin', 'main']);
  return { src, origin, home: join(root, 'home') };
}

test('cli M27: merge 有 origin 分流正形——方向反转检出 run 分支合入 main，main 零写入；幂等已是最新（ADR-018）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const { src, home } = await makeOriginSrcRepo(root, { 'README.md': '# m27 split\n' });

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'm27-split', '--task', '方向反转', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];
  ok(runId !== undefined, runRes.stdout);

  // 本地 main 前进（与 run 分支分叉）——否则 main 已是 run 分支祖先，合并退化为幂等
  writeFileSync(join(src, 'NOTES.md'), '# local move\n');
  await q(src, [...IDENTITY, 'add', '-A']);
  await q(src, [...IDENTITY, 'commit', '-m', 'local move']);
  const mainBefore = await q(src, ['rev-parse', 'refs/heads/main']);

  const mergeRes = await sh(process.execPath, [
    CLI, 'merge', '--project', 'm27-split', '--into', src, '--home', home,
  ]);
  strictEqual(mergeRes.code, 0, mergeRes.stderr + mergeRes.stdout);
  ok(mergeRes.stdout.includes('已切换检出分支：main →'), mergeRes.stdout);
  ok(mergeRes.stdout.includes('已合并：main →'), mergeRes.stdout);

  // 方向反转：HEAD 驻留 run 分支；本地 main rev-parse 前后不变（零写入）
  strictEqual(await q(src, ['rev-parse', '--abbrev-ref', 'HEAD']), `run/${runId}/mainline`, '合入后驻留 run 分支');
  strictEqual(await q(src, ['rev-parse', 'refs/heads/main']), mainBefore, '本地 main 未被写入');
  ok(
    await q(src, ['merge-base', '--is-ancestor', 'main', `run/${runId}/mainline`]).then(() => true).catch(() => false),
    'main 是 run 分支祖先',
  );
  const parents = (await q(src, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
  strictEqual(parents.length, 3, `--no-ff 双亲合并提交：${parents.join(' ')}`);
  strictEqual(
    await q(src, ['log', '-1', '--format=%s', 'HEAD']),
    `lura: merge main into run ${runId}`,
    '合并提交 message 表达方向（main → run 分支）',
  );
  ok(mergeRes.stdout.includes('git pull --ff-only'), `收尾引导含 main 快进纪律：${mergeRes.stdout}`);

  // 幂等：main 已在 run 分支历史内（Already up to date）
  const again = await sh(process.execPath, [
    CLI, 'merge', '--project', 'm27-split', '--into', src, '--home', home,
  ]);
  strictEqual(again.code, 0, again.stderr + again.stdout);
  ok(again.stdout.includes('已是最新'), again.stdout);
  strictEqual(await q(src, ['rev-parse', 'refs/heads/main']), mainBefore, '幂等二轮 main 仍零写入');

  // 闭环第二程：merge 之后 pr 可推送（物化护栏「含交付即放行」不再误拒），origin 收到含测试合并提交的分支
  const fakeGh = makeFakeBin(root, 'gh', "process.stdout.write('https://example.test/pr/9\\n');");
  const prRes = await sh(process.execPath, [
    CLI, 'pr', '--project', 'm27-split', '--into', src, '--home', home, '--gh', fakeGh,
  ]);
  strictEqual(prRes.code, 0, `merge → pr 闭环第二程：${prRes.stderr + prRes.stdout}`);
  strictEqual(
    await q(src, ['rev-parse', `refs/remotes/origin/run/${runId}/mainline`]),
    await q(src, ['rev-parse', 'HEAD']),
    'origin 收到的 run 分支 = 本地测试集成 tip（含 main 合并提交）',
  );
});

test('cli M27: merge 有 origin 冲突停摆——abort 回滚不代决，检出分支驻留 run 分支（ADR-018）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const { src, home } = await makeOriginSrcRepo(root, { 'README.md': '# m27 conflict\n' });

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'm27-conflict', '--task', '冲突形态', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1]!;

  // 本地 main 改写同一文件（FAKE 产物 .dsh-fake-change.txt 双方新增异内容 = add/add 冲突）
  writeFileSync(join(src, '.dsh-fake-change.txt'), 'local edit m27\n');
  await q(src, [...IDENTITY, 'add', '-A']);
  await q(src, [...IDENTITY, 'commit', '-m', 'local diverge']);
  const mainBefore = await q(src, ['rev-parse', 'refs/heads/main']);

  const conflict = await sh(process.execPath, [
    CLI, 'merge', '--project', 'm27-conflict', '--into', src, '--home', home,
  ]);
  strictEqual(conflict.code, 1, `冲突 = 诚实停摆非异常路径：${conflict.stdout}${conflict.stderr}`);
  ok(conflict.stdout.includes('不代决') && conflict.stdout.includes('手工处理'), conflict.stdout);
  strictEqual(await q(src, ['status', '--porcelain']), '', 'merge --abort 后工作区干净');
  strictEqual(await q(src, ['rev-parse', '--abbrev-ref', 'HEAD']), `run/${runId}/mainline`, '停摆不改变检出分支（驻留 run 分支）');
  strictEqual(await q(src, ['rev-parse', 'refs/heads/main']), mainBefore, '停摆不动 main');
});

test('cli M27: merge 有 origin 显式 --branch 逃逸口——走旧形态合入 main + 双合并分叉警示（ADR-018）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const { src, home } = await makeOriginSrcRepo(root, { 'README.md': '# m27 escape\n' });

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'm27-escape', '--task', '逃逸口', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const mainBefore = await q(src, ['rev-parse', 'refs/heads/main']);

  const escape = await sh(process.execPath, [
    CLI, 'merge', '--project', 'm27-escape', '--into', src, '--branch', 'main', '--home', home,
  ]);
  strictEqual(escape.code, 0, escape.stderr + escape.stdout);
  // 警示可见：双合并分叉 + 对齐命令
  ok(escape.stdout.includes('警示'), escape.stdout);
  ok(escape.stdout.includes('分叉') && escape.stdout.includes('reset --hard origin/main'), escape.stdout);
  // 旧形态：检出目标分支合入 run 分支（显式意图优先，不代决）
  strictEqual(await q(src, ['rev-parse', '--abbrev-ref', 'HEAD']), 'main', '旧形态驻留目标分支');
  ok(await q(src, ['rev-parse', 'refs/heads/main']).then((s) => s !== mainBefore), 'main 被 run 分支合入（旧形态写入）');
  const parents = (await q(src, ['rev-list', '--parents', '-n', '1', 'HEAD'])).split(/\s+/);
  strictEqual(parents.length, 3, `--no-ff 双亲：${parents.join(' ')}`);
});

test('cli M27: merge 有 origin 但 main 缺失——跳过合入步不挡路，run 分支即最新状态（ADR-018）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# m27 nomain\n' });
  const home = join(root, 'home');

  // into 副本：主分支叫 trunk（无 main），有 origin remote（探测只看名单，零网络不触达）
  const into = join(root, 'into-trunk');
  mkdirSync(into, { recursive: true });
  await new Promise<void>((resolve, reject) =>
    execFile('git', ['init', '--initial-branch=trunk'], { cwd: into }, (e) => (e ? reject(e) : resolve())));
  writeFileSync(join(into, 'README.md'), '# trunk copy\n');
  await q(into, [...IDENTITY, 'add', '-A']);
  await q(into, [...IDENTITY, 'commit', '-m', 'base']);
  await q(into, ['remote', 'add', 'origin', join(root, 'nowhere.git')]);

  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'm27-nomain', '--task', 'main 缺失', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1]!;

  const res = await sh(process.execPath, [
    CLI, 'merge', '--project', 'm27-nomain', '--into', into, '--home', home,
  ]);
  strictEqual(res.code, 0, `main 缺失 = 跳过合入步不挡路：${res.stdout}${res.stderr}`);
  ok(res.stdout.includes('main 分支不存在'), res.stdout);
  strictEqual(await q(into, ['rev-parse', '--abbrev-ref', 'HEAD']), `run/${runId}/mainline`, '驻留 run 分支');
  ok(res.stdout.includes('推送并开 PR'), res.stdout);
});

test('cli: --version 打印包版本（M29）', async () => {
  const res = await sh(process.execPath, [CLI, '--version']);
  strictEqual(res.code, 0, res.stderr);
  const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as { version: string };
  strictEqual(res.stdout.trim(), `lura ${pkg.version}`);
});

test('cli: projects 空 home 诚实空清单；注册项目概览与最近活跃排序（M29）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  const empty = await sh(process.execPath, [CLI, 'projects', '--home', home]);
  strictEqual(empty.code, 0, empty.stderr);
  ok(empty.stdout.includes('no projects'), empty.stdout);

  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# projects smoke\n' });
  // 项目一：init 注册、零 run（source = 镜像 origin = 本地源路径）
  const initRes = await sh(process.execPath, [CLI, 'init', src, '--name', 'idle', '--home', home]);
  strictEqual(initRes.code, 0, initRes.stderr + initRes.stdout);
  // 项目二：run --source 隐式注册 + 一条 --fake delivered
  const runRes = await sh(process.execPath, [
    CLI, 'run', '--project', 'busy', '--task', 'projects 冒烟', '--source', src,
    '--graph', V2_GRAPH, '--home', home, '--presets', FIXTURES, '--fake',
  ]);
  strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
  const runId = /run: (r\S+)/.exec(runRes.stdout)?.[1];

  const res = await sh(process.execPath, [CLI, 'projects', '--home', home]);
  strictEqual(res.code, 0, res.stderr);
  const lines = res.stdout.trim().split('\n');
  strictEqual(lines.length, 2, res.stdout);
  ok(lines[0]!.startsWith('busy  '), `最近活跃在前：${res.stdout}`);
  ok(lines[0]!.includes(`latest ${runId} delivered`), res.stdout);
  ok(lines[0]!.includes(src), `source = 镜像 origin：${res.stdout}`);
  ok(lines[1]!.startsWith('idle  '), `零 run 殿后：${res.stdout}`);
  ok(lines[1]!.includes('0 runs  —'), res.stdout);
});

test('cli: graphs list 并列枚举注册与内置图，元数据与解析失败如实呈现（M29）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  const graphFile = join(root, 'mygraph.yml');
  writeFileSync(
    graphFile,
    'graph: mygraph@1.0.0\ndescription: 测试注册图\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
  );
  const reg = await sh(process.execPath, [CLI, 'graphs', 'register', graphFile, '--home', home, '--presets', FIXTURES]);
  strictEqual(reg.code, 0, reg.stderr + reg.stdout);

  // 手工放置损坏图（绕过 register 执法的放置面）——list 不做静态验证，解析失败如实标注
  writeFileSync(join(home, 'graphs', 'broken@1.0.0.yml'), 'graph: broken\nnodes: [not-a-map]\n');

  const res = await sh(process.execPath, [CLI, 'graphs', 'list', '--home', home]);
  strictEqual(res.code, 0, res.stderr);
  const lines = res.stdout.trim().split('\n');
  ok(lines.some((l) => l.startsWith('mygraph@1.0.0  注册  1 节点  测试注册图')), res.stdout);
  ok(lines.some((l) => l.startsWith('broken@1.0.0  注册') && l.includes('解析失败')), res.stdout);
  ok(lines.some((l) => l.startsWith('compose@1.0.0  内置  1 节点')), res.stdout);
  ok(lines.some((l) => l.startsWith('dev-flow@1.3.0  内置  6 节点  ⏸门禁')), res.stdout);
  ok(lines.some((l) => l.startsWith('ux-loop@1.0.0  内置  2 节点')), res.stdout);
});

test('cli: models 值域读口——provider 分组 + vision 标注 + 全局缺省档随 home settings（M29 修正二轮）', async (t: TestContext) => {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  const dshHome = join(root, 'dsh-home');
  mkdirSync(dshHome, { recursive: true });

  // 空 DSH_HOME + 假 dsh 包 = 纯文本兜底目录（无 image 声明）；home 无 patch = 缺省档回落冒烟档 flash
  const res = await sh(process.execPath, [CLI, 'models', '--home', home], { env: { DSH_HOME: dshHome } });
  strictEqual(res.code, 0, res.stderr);
  ok(res.stdout.includes('deepseek-official\n  deepseek-official/deepseek-flash  （全局缺省档）\n'), res.stdout);
  ok(res.stdout.includes('deepseek-official/deepseek-v4-pro'), res.stdout);
  ok(!res.stdout.includes('vision'), res.stdout); // 能力 = 声明：缺省目录未声明 image

  // patch 声明 vision 型号 + agent-default-model 缺省档（ADR-025：同一 profile patch）→ 标注随行
  mkdirSync(join(dshHome, 'profiles', 'orchestra-node'), { recursive: true });
  writeFileSync(
    join(dshHome, 'profiles', 'orchestra-node', 'cordis.patch.yml'),
    "- id: llm-deepseek\n  config:\n    models:\n      - id: deepseek-v4-flash\n      - id: deepseek-v4-pro\n        inputModalities: [text, image]\n"
      + "- id: agent-default-model\n  config:\n    provider: deepseek-official\n    model: deepseek-v4-pro\n",
  );
  const res2 = await sh(process.execPath, [CLI, 'models', '--home', home], { env: { DSH_HOME: dshHome } });
  strictEqual(res2.code, 0, res2.stderr);
  ok(res2.stdout.includes('deepseek-official/deepseek-v4-pro  · vision  （全局缺省档）'), res2.stdout);
  ok(!res2.stdout.includes('deepseek-v4-flash  （全局缺省档）'), res2.stdout);
});

test('cli: --task-file 与可重复 --attach 登记为同一输入快照，图片按签名识别', async (t: TestContext) => {
  const root = tmpRoot(t);
  const src = join(root, 'src');
  await makeSrcRepo(src, { 'README.md': '# attachment smoke\n' });
  const home = join(root, 'home');
  const taskFile = join(root, 'task.md');
  const notes = join(root, 'notes.txt');
  const image = join(root, 'shot.png');
  writeFileSync(taskFile, '从任务文件读取任务\n');
  writeFileSync(notes, '接口说明');
  writeFileSync(image, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));

  const runRes = await sh(process.execPath, [
    CLI, 'run',
    '--project', 'attachments',
    '--task-file', taskFile,
    '--attach', notes,
    '--attach', image,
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

  const state = fold(new EventLog(join(home, 'projects', 'attachments', 'events', `${runId}.jsonl`)).readAll());
  ok(state.run?.input, 'run_started 记录输入快照指针');
  const snapshot = await readTaskInput(join(home, 'projects', 'attachments', 'repo.git'), state.run.input);
  strictEqual(snapshot.task, '从任务文件读取任务\n');
  deepStrictEqual(snapshot.manifest.files.map((file) => [file.name, file.mediaType, file.path]), [
    ['notes.txt', 'application/octet-stream', 'files/01-notes.txt'],
    ['shot.png', 'image/png', 'files/02-shot.png'],
  ]);

  const conflict = await sh(process.execPath, [CLI, 'run', '--project', 'attachments', '--task', 'x', '--task-file', taskFile, '--home', home]);
  strictEqual(conflict.code, 1);
  ok((conflict.stderr + conflict.stdout).includes('--task 与 --task-file 只能提供一个'), conflict.stderr + conflict.stdout);
});
