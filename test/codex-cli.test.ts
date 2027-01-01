/**
 * Codex 运行时的 CLI 入口端到端（离线，ADR-032）：src/cli.ts 子进程 → --runtime 解析 →
 * 真跑前置检查（codex 在场 / 版本 / 登录态经 PATH 上的假 codex）→ 运行时适配器 →
 * 随包 runner（独立进程）→ 假 codex → 协议行入事件 → delivered；models --runtime codex
 * 与 doctor 的 codex 段；未知运行时 fail-loud。零模型调用。
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeFakeBin, makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';

const CLI = join(import.meta.dirname, '..', 'src', 'cli.ts');
const FAKE = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');

stubDshOnPath();

interface ShResult {
  code: number;
  stdout: string;
  stderr: string;
}

function sh(args: readonly string[], env: Record<string, string | undefined>): Promise<ShResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { env: { ...process.env, ...env }, timeout: 180_000 },
      (err, stdout, stderr) =>
        resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
    );
  });
}

/** PATH 前插假 codex：在场（PATHEXT 解析到 shim）/ 版本 / 登录态三条探测都落到夹具 */
function fakeCodexPath(t: TestContext): string {
  const dir = join(tmpRoot(t), 'bin');
  makeFakeBin(
    dir,
    'codex',
    `const { spawnSync } = require('node:child_process');
const r = spawnSync(process.execPath, [${JSON.stringify(FAKE)}, ...process.argv.slice(2)], { stdio: 'inherit', env: process.env });
process.exit(r.status === null ? 1 : r.status);
`,
  );
  return `${dir}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH ?? ''}`;
}

/** 隔离 home + 隔离 DSH_HOME（presets install 顺带装配 profile，不碰本机 ~/.dsh） */
function isolatedEnv(t: TestContext): { home: string; env: Record<string, string | undefined> } {
  const root = tmpRoot(t);
  const home = join(root, 'home');
  return {
    home,
    env: {
      DSH_HOME: join(root, 'dshhome'),
      ORCH_CODEX_CMD_JSON: JSON.stringify([process.execPath, FAKE]),
      PATH: fakeCodexPath(t),
    },
  };
}

async function installPresets(home: string, env: Record<string, string | undefined>): Promise<void> {
  const res = await sh(['presets', 'install', '--home', home], env);
  assert.equal(res.code, 0, res.stderr + res.stdout);
}

test('codex CLI：run --runtime codex 真跑前置检查经假 codex 通过 → 桥接增强模式 → delivered；persona 到达宿主', async (t) => {
  const { home, env } = isolatedEnv(t);
  await installPresets(home, env);
  const src = join(tmpRoot(t), 'src');
  await makeSrcRepo(src, { 'README.md': '# codex cli\n' });
  const record = join(home, 'codex-record.jsonl');
  const graphFile = join(home, 'single.yml');
  writeFileSync(
    graphFile,
    'graph: codex-cli@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
  );
  const res = await sh(
    [
      'run', '--project', 'codex-cli', '--task', '写一份需求规格', '--source', src,
      '--graph', graphFile, '--runtime', 'codex', '--home', home,
    ],
    { ...env, FAKE_CODEX_WRITE: '.dsh-outputs/spec.md', FAKE_CODEX_RECORD: record },
  );
  assert.equal(res.code, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /增强模式：codex 桥接/, res.stdout);
  assert.match(res.stdout, /delivered/, res.stdout);
  assert.match(res.stdout, /run: [a-z0-9]+/);
  const runId = /run: ([a-z0-9]+)/.exec(res.stdout)![1]!;
  const events = readFileSync(join(home, 'projects', 'codex-cli', 'events', `${runId}.jsonl`), 'utf8')
    .split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as { type: string; [k: string]: unknown });
  assert.equal((events.find((e) => e.type === 'run_started') as { runtime?: string }).runtime, 'codex');
  const hello = events.find((e) => e.type === 'node_hello') as { impl: string };
  assert.match(hello.impl, /^@lura\/codex-node-runner@/);
  // 读面（设计 §7.5）：status 的 run 头行与项目 run 列表都带 runtime——CLI 文本能区分 dsh run 与 codex run
  const status = await sh(['status', '--project', 'codex-cli', '--run', runId, '--home', home], env);
  assert.equal(status.code, 0, status.stderr + status.stdout);
  assert.ok(status.stdout.includes(`run ${runId} graph codex-cli@1.0.0 runtime codex — delivered`), status.stdout);
  const list = await sh(['status', '--project', 'codex-cli', '--home', home], env);
  assert.equal(list.code, 0, list.stderr + list.stdout);
  assert.ok(list.stdout.includes(`${runId}  codex-cli@1.0.0  codex  delivered  1/1 inst`), list.stdout);
  // 内置 preset 的人格（node.patch.yml system-prompt.persona）经适配器到 thread/start.developerInstructions
  const rec = readFileSync(record, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as { kind: string; params: unknown });
  const ts = rec.find((r) => r.kind === 'thread/start')!.params as { developerInstructions?: string; approvalPolicy?: string; model?: string };
  assert.equal(ts.approvalPolicy, 'never');
  assert.ok(typeof ts.developerInstructions === 'string' && ts.developerInstructions.length > 0, '真实 preset 的人格注入 developerInstructions');
  assert.equal(ts.model, 'gpt-fake', '真实 CLI 路径：无 --node-model 的节点钉目录缺省档（经 models 目录 → 适配器 → runner → thread/start）');
  assert.equal(events.find(e => e.type === 'spawned')?.model, 'codex/' + ts.model);
});

test('codex CLI：模型目录不可读 = 发起处一句警告、缺省档钉不住（thread/start 无 model，交宿主自身配置）、run 照常交付', async (t) => {
  const { home, env } = isolatedEnv(t);
  await installPresets(home, env);
  const src = join(tmpRoot(t), 'src');
  await makeSrcRepo(src, { 'README.md': '# codex cli no-models\n' });
  const record = join(home, 'codex-record.jsonl');
  const graphFile = join(home, 'single.yml');
  writeFileSync(
    graphFile,
    'graph: codex-cli-nomodels@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
  );
  const res = await sh(
    [
      'run', '--project', 'codex-cli-nomodels', '--task', '写一份需求规格', '--source', src,
      '--graph', graphFile, '--runtime', 'codex', '--home', home,
    ],
    { ...env, FAKE_CODEX_MODE: 'no-models', FAKE_CODEX_AMBIENT_MODEL: 'gpt-ambient', FAKE_CODEX_WRITE: '.dsh-outputs/spec.md', FAKE_CODEX_RECORD: record },
  );
  assert.equal(res.code, 0, res.stderr + res.stdout);
  assert.match(
    res.stderr,
    /^警告: codex 模型目录为空（app-server 不可达或未安装）——节点型号无法由 Lura 钉住，将交 Codex 自身配置的缺省型号$/m,
  );
  assert.match(res.stdout, /delivered/, res.stdout);
  const rec = readFileSync(record, 'utf8').split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as { kind: string; params: unknown });
  const ts = rec.find((r) => r.kind === 'thread/start')!.params as { model?: string };
  assert.equal(ts.model, undefined, '空目录钉不住 → 不传 model（诚实省略，不伪造型号）');
  assert.deepEqual(rec.find((r) => r.kind === 'thread-model')!.params, { requested: null, resolved: 'gpt-ambient' }, '宿主落到自身配置缺省——正是发起处警告所说的事实');
});

test('codex CLI：宿主命令只经 PATH（npm 形态 shim，无 ORCH_CODEX_CMD_JSON）——spawnPlan 方言下 models 与桥接 run 仍通', async (t) => {
  // npm install -g 的 codex 在 win32 是 codex.cmd：裸 spawn 恒 ENOENT/EINVAL，而探测（resolveExecutable）会放行——
  // 本用例钉住「探测与执行同一信任链」：去掉显式命令注入，只留 PATH 上的 shim
  const { home, env } = isolatedEnv(t);
  delete env['ORCH_CODEX_CMD_JSON'];
  await installPresets(home, env);
  const src = join(tmpRoot(t), 'src');
  await makeSrcRepo(src, { 'README.md': '# codex cli shim\n' });
  const models = await sh(['models', '--runtime', 'codex', '--home', home], env);
  assert.equal(models.code, 0, models.stderr + models.stdout);
  assert.match(models.stdout, /codex\/gpt-fake\s+· vision/, models.stdout);
  const graphFile = join(home, 'single.yml');
  writeFileSync(
    graphFile,
    'graph: codex-cli-shim@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
  );
  const res = await sh(
    [
      'run', '--project', 'codex-cli-shim', '--task', '写一份需求规格', '--source', src,
      '--graph', graphFile, '--runtime', 'codex', '--home', home,
    ],
    { ...env, FAKE_CODEX_WRITE: '.dsh-outputs/spec.md' },
  );
  assert.equal(res.code, 0, res.stderr + res.stdout);
  assert.match(res.stdout, /增强模式：codex 桥接/, res.stdout);
  assert.match(res.stdout, /delivered/, res.stdout);
  const runId = /run: ([a-z0-9]+)/.exec(res.stdout)![1]!;
  const events = readFileSync(join(home, 'projects', 'codex-cli-shim', 'events', `${runId}.jsonl`), 'utf8')
    .split('\n').filter((l) => l.trim().length > 0).map((l) => JSON.parse(l) as { type: string; impl?: string });
  assert.match((events.find((e) => e.type === 'node_hello') as { impl: string }).impl, /^@lura\/codex-node-runner@/, '桥接经 shim 完成握手');
});

test('codex CLI：models --runtime codex 列 codex/<型号> 并标缺省档；doctor 的 codex 段在场/版本/桥接/登录态', async (t) => {
  const { home, env } = isolatedEnv(t);
  await installPresets(home, env);
  const models = await sh(['models', '--runtime', 'codex', '--home', home], env);
  assert.equal(models.code, 0, models.stderr + models.stdout);
  assert.match(models.stdout, /^codex\n/m);
  assert.match(models.stdout, /codex\/gpt-fake\s+· vision\s+（全局缺省档）/);
  assert.match(models.stdout, /codex\/gpt-fake-mini/);
  const doctor = await sh(['doctor', '--home', home], env);
  assert.match(doctor.stdout, /codex: 0\.0\.0-fake · 桥接随包就绪/, doctor.stdout);
  assert.ok(!doctor.stdout.includes('codex 未登录'), doctor.stdout);
});

test('codex CLI：--runtime 未知值 fail-loud（不静默回落 dsh）', async (t) => {
  const { home, env } = isolatedEnv(t);
  await installPresets(home, env);
  const src = join(tmpRoot(t), 'src');
  await makeSrcRepo(src, { 'README.md': '# codex cli\n' });
  const res = await sh(
    ['run', '--project', 'x', '--task', 't', '--source', src, '--runtime', 'claude', '--home', home],
    env,
  );
  assert.equal(res.code, 1);
  assert.match(res.stderr + res.stdout, /unknown runtime 'claude'（已知：dsh, codex, agy）/);
});
