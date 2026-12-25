import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { ok, strictEqual, match } from 'node:assert/strict';
import { makeSrcRepo, stubDshOnPath, tmpRoot } from './helpers.ts';
import { spawnPlan } from '../src/pathenv.ts';
import type { TestContext } from 'node:test';

stubDshOnPath();

/**
 * dist 形态回归（v0.1.1 前夜发现）：npm 安装物只有 dist/ + graphs/ + presets/，
 * 路径形态与 src 态不同（如 loop.ts FAKE_SCRIPT 的字面量 .ts 在 dist 下指向不存在文件）
 * ——repo 内全绿探不到，必须对构建产物本身跑一条 CLI e2e。无 dist（未 npm run build）则跳过。
 */
const DIST_CLI = join(import.meta.dirname, '..', 'dist', 'cli.js');

test(
  'dist 安装形态: 构建产物 CLI 单节点图 --fake 端到端',
  { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' },
  async (t: TestContext) => {
    const root = tmpRoot(t);
    const src = join(root, 'src');
    await makeSrcRepo(src, { 'README.md': '# dist form\n' });
    const home = join(root, 'home');

    const sh = (args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> =>
      new Promise((resolve) => {
        execFile(process.execPath, [DIST_CLI, ...args], { timeout: 120_000 }, (err, stdout, stderr) =>
          resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
        );
      });

    const installRes = await sh(['presets', 'install', '--home', home]);
    strictEqual(installRes.code, 0, installRes.stderr + installRes.stdout);
    ok(installRes.stdout.includes('req-analyst'), installRes.stdout);

    const graphFile = join(root, 'single.yml');
    writeFileSync(
      graphFile,
      'graph: dist-form@1.0.0\nnodes:\n  requirement: { preset: req-analyst@1.x, produces: [spec] }\nedges: []\n',
    );
    const runRes = await sh([
      'run',
      '--project', 'dist-smoke',
      '--task', 'dist 形态冒烟',
      '--source', src,
      '--graph', graphFile,
      '--home', home,
      '--fake',
    ]);
    strictEqual(runRes.code, 0, runRes.stderr + runRes.stdout);
    ok(runRes.stdout.includes('delivered'), runRes.stdout);
  },
);

test(
  'dist 安装形态: web 前端资产静态服务',
  { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' },
  async (t: TestContext) => {
    ok(existsSync(join(import.meta.dirname, '..', 'dist', 'web', 'index.html')), 'index.html 随包');
    const mainJs = join(import.meta.dirname, '..', 'dist', 'web', 'main.js');
    ok(existsSync(mainJs), 'main.js 随包');
    const { startWebServer } = await import('../src/web/server.ts');
    const home = join(tmpRoot(t), 'home');
    const { port, close } = await startWebServer({ home, port: 0 });
    t.after(() => close());
    const idx = await fetch(`http://127.0.0.1:${port}/`);
    strictEqual(idx.status, 200);
    match(idx.headers.get('content-type')!, /text\/html/);
    ok((await idx.text()).includes('./main.js'), '首页引用前端 bundle');
    const js = await fetch(`http://127.0.0.1:${port}/main.js`);
    strictEqual(js.status, 200);
    match(js.headers.get('content-type')!, /text\/javascript/);
    ok((await js.text()).length > 1000, 'bundle 内容非空');
  },
);

test(
  'dist 安装形态: 节点代理插件随包（bundle 激活冒烟 + pack 清单含三件）',
  { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' },
  async (t: TestContext) => {
    const pluginEntry = join(import.meta.dirname, '..', 'packages', 'node-plugin', 'dist', 'index.js');
    ok(existsSync(pluginEntry), '插件 dist 随构建产出（profile.ts 装配探测点）');
    const mod = (await import(pathToFileURL(pluginEntry).href)) as {
      name: string;
      apply(ctx: unknown): void;
    };
    strictEqual(mod.name, '@lura/node-runner');

    // 激活冒烟（照 packages/node-plugin/test/apply.test.ts 的 MinimalCtx 驱动，但对象换成
    // esbuild bundle）：断言 hello 先行落盘——覆盖 load-only 探不到的打包面：版本号自
    // `../package.json` 解析（bundle 落在 dist/ 与 src/ 同深度，相对路径依赖这一布局）、
    // @deepseek-ai 运行时值的解析。
    const dir = mkdtempSync(join(tmpdir(), 'node-runner-dist-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'events.jsonl');
    process.env.NODE_AGENT_EVENTS_FILE = file;
    t.after(() => {
      delete process.env.NODE_AGENT_EVENTS_FILE;
    });
    let onCalls = 0;
    mod.apply({
      on: () => {
        onCalls++;
      },
      inject: () => {},
    });
    const [hello] = readFileSync(file, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    strictEqual(hello.type, 'hello');
    strictEqual(hello.proto, 1);
    match(String(hello.impl), /^@lura\/node-runner@\d+\.\d+\.\d+$/);
    ok(onCalls > 0, 'session/event 监听已挂');

    // 发布物白名单精确到文件：pack 清单必须含插件三件（dist/元数据/patch），
    // tsup 本地构建的 index.js.map/index.d.ts 残影不得混入（sourcemap 即源码，闭源姿态）。
    // npm 经 spawnPlan 收口：win32 裸名 npm 是 .cmd shim，无 shell spawn 恒 ENOENT
    const packPlan = spawnPlan('npm', ['pack', '--dry-run', '--json']);
    const packJson = await new Promise<string>((resolve, reject) =>
      execFile(
        packPlan.file,
        packPlan.args,
        { cwd: join(import.meta.dirname, '..'), timeout: 60_000, ...(packPlan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
        (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
      ),
    );
    // npm 各版本 --json 形状不一：数组（npm ≤10）或按包名键的对象（npm 11）
    const parsed = JSON.parse(packJson) as unknown;
    const manifest = (Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0]) as {
      files: { path: string }[];
    };
    const files = manifest.files.map((f) => f.path);
    for (const f of [
      'packages/node-plugin/dist/index.js',
      'packages/node-plugin/package.json',
      'packages/node-plugin/cordis.patch.yml',
    ]) {
      ok(files.includes(f), `pack 清单缺 ${f}`);
    }
    ok(!files.some((f) => f.endsWith('.map')), 'sourcemap 不随包');
  },
);

test(
  'dist 安装形态: codex 运行时桥接随包（model-list bundle 冒烟 + pack 清单含两件）',
  { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' },
  async (t: TestContext) => {
    const runner = join(import.meta.dirname, '..', 'dist', 'codex-node-runner', 'index.js');
    const modelList = join(import.meta.dirname, '..', 'dist', 'codex-node-runner', 'model-list.js');
    ok(existsSync(runner), 'codex 桥接 dist 随构建产出');
    ok(existsSync(modelList), 'model-list helper dist 随构建产出');
    const fake = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
    const res = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [modelList],
        { timeout: 60_000, env: { ...process.env, ORCH_CODEX_CMD_JSON: JSON.stringify([process.execPath, fake]) } },
        (err, stdout, stderr) => resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
      );
    });
    strictEqual(res.code, 0, res.stderr + res.stdout);
    const parsed = JSON.parse(res.stdout) as { models: { id: string; inputModalities: string[] }[] };
    ok(parsed.models.some((m) => m.id === 'gpt-fake'), 'model/list 数据经 bundle 正确透出');

    const packPlan = spawnPlan('npm', ['pack', '--dry-run', '--json']);
    const packJson = await new Promise<string>((resolve, reject) =>
      execFile(
        packPlan.file,
        packPlan.args,
        { cwd: join(import.meta.dirname, '..'), timeout: 60_000, ...(packPlan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
        (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
      ),
    );
    const packParsed = JSON.parse(packJson) as unknown;
    const manifest = (Array.isArray(packParsed) ? packParsed[0] : Object.values(packParsed)[0]) as {
      files: { path: string }[];
    };
    const files = manifest.files.map((f) => f.path);
    for (const f of ['dist/codex-node-runner/index.js', 'dist/codex-node-runner/model-list.js']) {
      ok(files.includes(f), `pack 清单缺 ${f}`);
    }
  },
);

test(
  'dist 安装形态: agy 运行时桥接随包（model-list bundle 冒烟 + pack 清单含两件）',
  { skip: !existsSync(DIST_CLI) && 'dist 未构建（npm run build 后可测安装形态）' },
  async () => {
    const runner = join(import.meta.dirname, '..', 'dist', 'agy-node-runner', 'index.js');
    const modelList = join(import.meta.dirname, '..', 'dist', 'agy-node-runner', 'model-list.js');
    ok(existsSync(runner), 'agy 桥接 dist 随构建产出');
    ok(existsSync(modelList), 'agy model-list helper dist 随构建产出');
    const fake = join(import.meta.dirname, 'fixtures', 'fake-agy.mjs');
    const res = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
      execFile(
        process.execPath,
        [modelList],
        { timeout: 60_000, env: { ...process.env, ORCH_AGY_CMD_JSON: JSON.stringify([process.execPath, fake]) } },
        (err, stdout, stderr) => resolve({ code: err && typeof err.code === 'number' ? err.code : 0, stdout: String(stdout), stderr: String(stderr) }),
      );
    });
    strictEqual(res.code, 0, res.stderr + res.stdout);
    const parsed = JSON.parse(res.stdout) as { models: { id: string; inputModalities: string[] }[]; efforts: string[] };
    ok(parsed.models.some((m) => m.id === 'gemini-3.1-pro-high'), 'ACP session/new 目录经 bundle 正确透出');
    ok(parsed.efforts.includes('high'), 'ACP thought_level 词表经 bundle 正确透出');

    const packPlan = spawnPlan('npm', ['pack', '--dry-run', '--json']);
    const packJson = await new Promise<string>((resolve, reject) =>
      execFile(
        packPlan.file,
        packPlan.args,
        { cwd: join(import.meta.dirname, '..'), timeout: 60_000, ...(packPlan.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}) },
        (err, stdout) => (err ? reject(err) : resolve(String(stdout))),
      ),
    );
    const packParsed = JSON.parse(packJson) as unknown;
    const manifest = (Array.isArray(packParsed) ? packParsed[0] : Object.values(packParsed)[0]) as {
      files: { path: string }[];
    };
    const files = manifest.files.map((f) => f.path);
    for (const f of ['dist/agy-node-runner/index.js', 'dist/agy-node-runner/model-list.js']) {
      ok(files.includes(f), `pack 清单缺 ${f}`);
    }
  },
);
