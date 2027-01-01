import { test, type TestContext } from 'node:test';
import { strictEqual, ok, deepStrictEqual, match, rejects } from 'node:assert';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startWebServer } from '../src/web/server.ts';
import { initProject } from '../src/repo/project.ts';
import { loadRegistry } from '../src/nodespec/registry.ts';
import { packageRoot } from '../src/pkgroot.ts';
import { git } from '../src/repo/git.ts';
import { makeSrcRepo, runtimeFixturePath, stubDshOnPath, tmpRoot } from './helpers.ts';
import type { RunDetail } from '../src/web/ui/api.ts';
import { buildLaunchFormData } from '../src/web/ui/launchUpload.ts';
import { getRuntime } from '../src/nodespec/runtime.ts';
import type { LaunchCheck } from '../src/web/launch-check.ts';
import { createTaskInput } from '../src/repo/task-input.ts';
import { acquireRunLock } from '../src/scheduler/runlock.ts';
import { execFileSync, spawnSync } from 'node:child_process';

stubDshOnPath();
const PRESETS = join(packageRoot(), 'presets');
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));

async function setup(t: TestContext) {
  const home = tmpRoot(t);
  const dshHome = join(home, 'dsh');
  mkdirSync(dshHome, { recursive: true });
  const src = await makeSrcRepo(join(home, 'src'), { 'README.md': 'hello\n' });
  const proj = await initProject({ home, slug: 'input-web', source: { kind: 'local', path: src.path } });
  const server = await startWebServer({ home, presetsDir: PRESETS, dshHome, port: 0 });
  t.after(() => server.close());
  return { home, repoDir: proj.repoDir, base: `http://127.0.0.1:${server.port}` };
}

function multipart(parts: { name: string; value: Buffer | string; filename?: string; type?: string }[]): { body: Buffer; type: string } {
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--lura-boundary\r\nContent-Disposition: form-data; name="${part.name}"${part.filename === undefined ? '' : `; filename="${part.filename}"`}\r\n${part.type === undefined ? '' : `Content-Type: ${part.type}\r\n`}\r\n`));
    chunks.push(Buffer.from(part.value));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from('--lura-boundary--\r\n'));
  return { body: Buffer.concat(chunks), type: 'multipart/form-data; boundary=lura-boundary' };
}

function upload(body: Record<string, unknown>, files: { name: string; type: string; bytes: Buffer }[] = []): { body: Buffer; type: string } {
  return multipart([
    { name: 'request', value: JSON.stringify(body), type: 'application/json' },
    ...files.map((file) => ({ name: 'files', value: file.bytes, filename: file.name, type: file.type })),
  ]);
}

async function post(base: string, request: { body: Buffer; type: string }): Promise<Response> {
  return fetch(`${base}/api/projects/input-web/runs`, { method: 'POST', headers: { 'Content-Type': request.type }, body: request.body });
}

async function detail(base: string, run: string): Promise<RunDetail> {
  const res = await fetch(`${base}/api/projects/input-web/runs/${run}`);
  ok(res.ok, `detail ${res.status}: ${await res.clone().text()}`);
  return await res.json() as RunDetail;
}

async function delivered(base: string, run: string, pid: number): Promise<RunDetail> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/projects/input-web/runs/${run}`);
    if (response.status === 404) {
      const spawn = await fetch(`${base}/api/spawns/${pid}`);
      if (spawn.ok) {
        const record = await spawn.json() as { exited: boolean; code: number | null; output: string };
        if (record.exited && record.code !== 0) throw new Error(`spawn exited ${record.code}: ${record.output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      continue;
    }
    ok(response.ok, `detail ${response.status}: ${await response.clone().text()}`);
    const value = await response.json() as RunDetail;
    if (value.terminal !== null) return value;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`run ${run} did not finish`);
}

function inputRefs(repoDir: string): Promise<string> {
  return git(['for-each-ref', '--format=%(refname)', 'refs/run/'], { gitDir: repoDir }).then(out =>
    out.split('\n').filter(line => line.endsWith('/input')).join('\n'));
}

test('Web multipart 发起、输入读面、图片与下载安全边界形成闭环', async (t) => {
  const ctx = await setup(t);
  const files = [
    { name: 'camera.png', type: 'image/png', bytes: Buffer.from(PNG) },
    { name: 'notes.txt', type: 'text/plain', bytes: Buffer.from('第一行\0第二行\n', 'utf8') },
    { name: 'unsafe.svg', type: 'image/svg+xml', bytes: Buffer.from('<svg onload="alert(1)"><script>alert(1)</script></svg>') },
    { name: "O'Reilly (报价) v2.txt", type: 'text/plain', bytes: Buffer.from('quoted name\n', 'utf8') },
  ];
  const request = upload({
    task: '', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true,
    attachments: [
      { name: 'camera.png', mediaType: 'image/png', note: '界面参考' },
      { name: 'notes.txt', mediaType: 'text/plain' },
      { name: 'unsafe.svg', mediaType: 'image/svg+xml' },
      { name: "O'Reilly (报价) v2.txt", mediaType: 'text/plain' },
    ],
  }, files);
  const response = await post(ctx.base, request);
  strictEqual(response.status, 202, await response.clone().text());
  const launched = await response.json() as { runId: string };
  const run = await delivered(ctx.base, launched.runId, (launched as { pid: number }).pid);
  strictEqual(run.run?.input, run.input && 'commit' in run.input ? run.input.commit : undefined);
  ok(run.input && 'files' in run.input);
  if (!run.input || !('files' in run.input)) throw new Error('input missing');
  deepStrictEqual(run.input.files.map(file => file.name), ['camera.png', 'notes.txt', 'unsafe.svg', "O'Reilly (报价) v2.txt"]);
  strictEqual(run.run?.task, '');

  const image = await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/0`);
  strictEqual(image.headers.get('content-type'), 'image/png');
  ok(image.headers.get('content-disposition')?.startsWith('inline;'));
  strictEqual(image.headers.get('x-content-type-options'), 'nosniff');
  deepStrictEqual([...new Uint8Array(await image.arrayBuffer())], [...PNG]);

  const svg = await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/2`);
  strictEqual(svg.headers.get('content-type'), 'application/octet-stream');
  ok(svg.headers.get('content-disposition')?.startsWith('attachment;'));
  strictEqual(svg.headers.get('x-content-type-options'), 'nosniff');

  const quoted = await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/3`);
  match(
    quoted.headers.get('content-disposition') ?? '',
    /filename\*=UTF-8''O%27Reilly%20%28%E6%8A%A5%E4%BB%B7%29%20v2\.txt$/,
  );

  const text = await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/1/text`);
  strictEqual(text.status, 200);
  deepStrictEqual(await text.json(), { text: '第一行第二行\n', truncated: false });
  strictEqual((await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/not-a-number`)).status, 404);
  strictEqual((await fetch(`${ctx.base}/api/projects/input-web/runs/${launched.runId}/input/files/2/text`)).status, 415);
  const staging = join(ctx.repoDir, 'input-tmp');
  ok(!existsSync(staging) || readdirSync(staging).every(name => !name.startsWith('upload-')), '上传暂存已清理');

  const before = await inputRefs(ctx.repoDir);
  const bad = await post(ctx.base, upload({ task: '坏图', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true, attachments: [{ name: 'bad.png', mediaType: 'image/png' }] }, [
    { name: 'bad.png', type: 'image/png', bytes: Buffer.from('<html>not an image</html>') },
  ]));
  strictEqual(bad.status, 400);
  ok(/签名/.test(await bad.text()));
  strictEqual(await inputRefs(ctx.repoDir), before, '失败上传不留下 input ref');
});

test('浏览器真实 FormData 线格式可被服务端接受——两端共用同一表单构造函数', async (t) => {
  const ctx = await setup(t);
  // 走 undici 的 FormData 序列化（与浏览器一致：Blob 部分自动带 filename），不再手拼 multipart
  const form = buildLaunchFormData({
    task: '按浏览器线格式发起', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true,
    attachments: [{ name: 'camera.png', mediaType: 'image/png' }],
  }, [new Blob([PNG], { type: 'image/png' })]);
  const response = await fetch(`${ctx.base}/api/projects/input-web/runs`, { method: 'POST', body: form });
  strictEqual(response.status, 202, await response.clone().text());
  const launched = await response.json() as { runId: string; pid: number };
  const run = await delivered(ctx.base, launched.runId, launched.pid);
  ok(run.input && 'files' in run.input);
  deepStrictEqual(run.input && 'files' in run.input ? run.input.files.map(file => file.name) : null, ['camera.png']);
  strictEqual(run.run?.task, '按浏览器线格式发起');
});
test('Web 纯文本长任务也走快照；重新发起只复用清单 blob，不接受浏览器对象地址', async (t) => {
  const ctx = await setup(t);
  const plain = await fetch(`${ctx.base}/api/projects/input-web/runs`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: '只有任务文本', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true }),
  });
  strictEqual(plain.status, 202, await plain.clone().text());
  const first = await plain.json() as { runId: string; pid: number };
  const firstRun = await delivered(ctx.base, first.runId, first.pid);
  ok(firstRun.input && 'files' in firstRun.input);
  deepStrictEqual(firstRun.input && 'files' in firstRun.input ? firstRun.input.files : null, []);

  const imageResponse = await post(ctx.base, upload({ task: '', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true, attachments: [{ name: 'camera.png', mediaType: 'image/png' }] }, [
    { name: 'camera.png', type: 'image/png', bytes: Buffer.from(PNG) },
  ]));
  const imageRun = await imageResponse.json() as { runId: string; pid: number };
  await delivered(ctx.base, imageRun.runId, imageRun.pid);
  const source = await detail(ctx.base, imageRun.runId);
  const original = source.input && 'files' in source.input ? source.input.files[0] : undefined;
  ok(original);

  // 纯复用没有字节可传，但仍走浏览器同一 multipart 入口（request 部分独占）
  const reused = await fetch(`${ctx.base}/api/projects/input-web/runs`, {
    method: 'POST',
    body: buildLaunchFormData({ task: '换一个说明', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true, attachments: [{ run: imageRun.runId, index: 0, name: 'renamed.png', note: '只改元数据' }] }, []),
  });
  strictEqual(reused.status, 202, await reused.clone().text());
  const second = await reused.json() as { runId: string; pid: number };
  const secondRun = await delivered(ctx.base, second.runId, second.pid);
  const copied = secondRun.input && 'files' in secondRun.input ? secondRun.input.files[0] : undefined;
  ok(copied);
  strictEqual(copied.blob, original.blob);
  strictEqual(copied.name, 'renamed.png');
  strictEqual(copied.note, '只改元数据');

  for (const attachments of [
    [{ run: imageRun.runId, index: 99 }],
    [{ run: 'missing-run', index: 0 }],
    [{ run: imageRun.runId, index: 0, reusedBlob: original.blob }],
  ]) {
    const rejected = await post(ctx.base, upload({ task: '', runtime: 'dsh', graph: 'code-single@1.0.0', fake: true, attachments }));
    strictEqual(rejected.status, 400, await rejected.clone().text());
  }
});

test('ADR-041 native image delivery uses the manifest and each effective runtime, including reused files', async t => {
  const ctx = await setup(t);
  const oldPath = process.env.PATH;
  const bin = join(ctx.home, 'bin');
  const codexFixture = join(import.meta.dirname, 'fixtures', 'fake-codex.mjs');
  runtimeFixturePath(bin, 'agy', join(import.meta.dirname, 'fixtures', 'fake-agy.mjs'));
  process.env.PATH = runtimeFixturePath(bin, 'codex', codexFixture);
  t.after(() => { process.env.PATH = oldPath; });

  const url = `${ctx.base}/api/projects/input-web/runs`;
  const graph = 'code-loop';
  const mixed = { graph, runtime: 'codex' as const, nodeRuntimes: { verify: 'dsh' as const } };
  const file = { name: 'camera.png', mediaType: 'image/png' };
  const bytes = new Blob([PNG], { type: file.mediaType });
  const from = await fetch(url, {
    method: 'POST',
    body: buildLaunchFormData({ task: 'seed image', ...mixed, fake: true, attachments: [file] }, [bytes]),
  });
  strictEqual(from.status, 202, await from.clone().text());
  const seed = await from.json() as { runId: string; pid: number };
  await delivered(ctx.base, seed.runId, seed.pid);
  const reuse = { run: seed.runId, index: 0 };
  const refs = await inputRefs(ctx.repoDir);
  const preflight = await fetch(`${ctx.base}/api/launch-check?graph=${graph}&runtime=codex&nodeRuntimes=verify=dsh&images=1`);
  const check = await preflight.json() as LaunchCheck;
  deepStrictEqual(check.inputVision?.blockedRuntimes, ['dsh']);
  deepStrictEqual(check.inputVision?.blockedNodes, ['verify']);
  for (const body of [
    buildLaunchFormData({ task: 'upload', ...mixed, attachments: [file] }, [bytes]),
    buildLaunchFormData({ task: 'reuse', ...mixed, attachments: [reuse] }, []),
    buildLaunchFormData({ task: 'invalid override', ...mixed, nodeRuntimes: { missing: 'dsh' }, attachments: [file] }, [bytes]),
  ]) {
    const response = await fetch(url, { method: 'POST', body });
    strictEqual(response.status, 400, await response.clone().text());
    const rejection = await response.json() as { error: string; pid?: number };
    match(rejection.error, /verify.*dsh.*图片|不存在的节点/);
    strictEqual(rejection.pid, undefined);
    strictEqual(await inputRefs(ctx.repoDir), refs);
    const temp = join(ctx.repoDir, 'input-tmp');
    if (existsSync(temp)) deepStrictEqual(readdirSync(temp), []);
  }
  const cli = join(packageRoot(), 'src', 'cli.ts');
  const eventsDir = join(ctx.repoDir, '..', 'events');
  const prior = readdirSync(eventsDir);
  writeFileSync(join(ctx.home, file.name), PNG);
  let cliError: unknown;
  try {
    execFileSync(process.execPath, [cli, 'run', '--home', ctx.home, '--project', 'input-web', '--graph', graph,
      '--runtime', 'codex', '--node-runtime', 'verify=dsh', '--task', 'CLI image', '--attach', join(ctx.home, file.name),
    ], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, DSH_HOME: join(ctx.home, 'dsh') } });
  } catch (error) {
    cliError = error;
  }
  match(String((cliError as { stdout?: string } | undefined)?.stdout ?? ''), /verify.*dsh.*图片/);
  deepStrictEqual(readdirSync(eventsDir), prior);

  const refsAfterCli = await inputRefs(ctx.repoDir);
  const agy = getRuntime('agy');
  const agyProbe = agy.probe;
  agy.probe = options => ({ ...agyProbe(options), enhanced: false });
  t.after(() => { agy.probe = agyProbe; });
  const agyScope = { ...mixed, nodeRuntimes: { verify: 'agy' as const } };
  const agyCheck = await fetch(`${ctx.base}/api/launch-check?graph=${graph}&runtime=codex&nodeRuntimes=verify=agy&images=1`);
  deepStrictEqual((await agyCheck.json() as LaunchCheck).inputVision?.blockedRuntimes, ['agy']);
  const agyRejected = await fetch(url, {
    method: 'POST', body: buildLaunchFormData({ task: 'reuse on agy', ...agyScope, attachments: [reuse] }, []),
  });
  strictEqual(agyRejected.status, 400);
  match(await agyRejected.text(), /verify.*agy.*图片/);
  strictEqual(await inputRefs(ctx.repoDir), refsAfterCli);

  const visionGraph = 'ux-loop';
  const textOnly = 'codex/gpt-fake-mini';
  const visionCheck = await fetch(`${ctx.base}/api/launch-check?graph=${visionGraph}&nodeRuntimes=ux=codex&nodeModels=ux=${textOnly}`);
  strictEqual(visionCheck.status, 400);
  match(await visionCheck.text(), /ux.*codex.*model_requires/);
  const unknown = await fetch(`${ctx.base}/api/launch-check?graph=${visionGraph}&nodeRuntimes=ux=codex`);
  strictEqual(unknown.status, 200);
  ok((await unknown.json() as LaunchCheck).modelWarnings?.some(warning => warning.includes('vision')));
  const visionPost = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'requires vision', graph: visionGraph, nodeRuntimes: { ux: 'codex' }, nodeModels: { ux: textOnly } }),
  });
  strictEqual(visionPost.status, 400);
  match(await visionPost.text(), /ux.*codex.*model_requires/);
  deepStrictEqual(readdirSync(eventsDir), prior);

  // Codex can deliver natively without the enhanced bridge. A controlled host probe isolates the Web assertion.
  const adapter = getRuntime('codex');
  const probe = adapter.probe;
  adapter.probe = options => ({ ...probe(options), enhanced: false });
  t.after(() => { adapter.probe = probe; });
  const allCodex = await fetch(`${ctx.base}/api/launch-check?graph=${graph}&runtime=dsh&nodeRuntimes=requirement=codex,dev=codex,verify=codex&images=1`);
  const codexCheck = await allCodex.json() as LaunchCheck;
  strictEqual(codexCheck.inputVision?.imageDelivery, 'native');
  deepStrictEqual(codexCheck.runtimes, ['codex']);
});

test('launch refreshes a stale model catalog before spawning or writing input', async t => {
  const ctx = await setup(t);
  const oldPath = process.env.PATH;
  const oldMode = process.env.FAKE_CODEX_MODE;
  process.env.PATH = runtimeFixturePath(join(ctx.home, 'bin'), 'codex', join(import.meta.dirname, 'fixtures', 'fake-codex.mjs'));
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldMode === undefined) delete process.env.FAKE_CODEX_MODE;
    else process.env.FAKE_CODEX_MODE = oldMode;
  });
  const url = `${ctx.base}/api/projects/input-web/runs`;
  const form = { graph: 'code-loop', task: 'catalog changes', nodeRuntimes: { dev: 'codex' as const }, nodeModels: { dev: 'codex/gpt-fake' } };
  const query = 'graph=code-loop&nodeRuntimes=dev=codex&nodeModels=dev=codex/gpt-fake';
  const statuses: number[] = [];
  const childPids: number[] = [];
  for (const multipart of [false, true]) {
    delete process.env.FAKE_CODEX_MODE;
    strictEqual((await fetch(`${ctx.base}/api/launch-check?${query}`)).status, 200);
    process.env.FAKE_CODEX_MODE = 'no-models';
    const res = await fetch(url, multipart ? {
      method: 'POST', body: buildLaunchFormData({ ...form, attachments: [{ name: 'note.txt', mediaType: 'text/plain' }] }, [new Blob(['note'])]),
    } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
    });
    statuses.push(res.status);
    const result = await res.json() as { pid?: number; error?: string };
    if (result.pid !== undefined) {
      childPids.push(result.pid);
      // Let the unexpected child finish before resetting the fixture environment.
      for (let i = 0; i < 100; i++) {
        const child = await (await fetch(`${ctx.base}/api/spawns/${result.pid}`)).json() as { exited?: boolean };
        if (child.exited) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    } else {
      match(result.error ?? '', /未知模型/);
    }
  }
  deepStrictEqual(statuses, [400, 400]);
  deepStrictEqual(childPids, []);
  strictEqual(await inputRefs(ctx.repoDir), '');
  strictEqual(existsSync(join(ctx.repoDir, '..', 'events')), false);
  const temp = join(ctx.repoDir, 'input-tmp');
  if (existsSync(temp)) deepStrictEqual(readdirSync(temp), []);
});

test('launch-check rejects malformed and duplicate override entries before assigning a node', async t => {
  const ctx = await setup(t);
  const start = `${ctx.base}/api/launch-check?graph=code-loop`;
  for (const query of [
    'nodeRuntimes=dev=bad,dev=dsh',
    'nodeRuntimes=dev=dsh&nodeRuntimes=dev=dsh',
    'nodeRuntimes=dev=dsh%0A',
    'nodeModels=dev=unknown/model,dev=deepseek-official/deepseek-v4-pro',
  ]) {
    strictEqual((await fetch(`${start}&${query}`)).status, 400, query);
  }
});

test('CLI rolls back only its matched input on pre-run rejection', async t => {
  const ctx = await setup(t);
  const create = (id: string) => createTaskInput(ctx.repoDir, id, `task ${id}`, []);
  const cli = (id: string, commit: string, extra: string[]) =>
    spawnSync(process.execPath, [join(packageRoot(), 'src', 'cli.ts'), 'run', '--home', ctx.home,
      '--project', 'input-web', '--run', id, '--input', commit, '--fake', ...extra], { encoding: 'utf8' });
  const other = await create('other');
  await rejects(createTaskInput(ctx.repoDir, 'other', 'replacement', []));
  const rejected = await create('rejected');
  const bad = cli('rejected', rejected.commit, ['--graph', 'code-loop', '--node-model', 'dev=unknown/model']);
  strictEqual(bad.status, 1, bad.stdout + bad.stderr);
  match(bad.stdout, /未知模型/);
  const duplicate = await create('duplicate');
  const duplicateResult = cli('duplicate', duplicate.commit, ['--graph', 'code-loop', '--node-runtime', 'dev=dsh,dev=dsh']);
  strictEqual(duplicateResult.status, 1);
  match(duplicateResult.stdout, /duplicate node/);
  strictEqual(cli('other', rejected.commit, ['--graph', 'code-single']).status, 1);
  const activeLock = await acquireRunLock(join(ctx.repoDir, '..'), 'other');
  try {
    const occupied = cli('other', other.commit, ['--graph', 'code-single']);
    strictEqual(occupied.status, 1);
    match(occupied.stdout, /拒绝接管/);
  } finally {
    activeLock.release();
  }
  const started = await create('started');
  const success = cli('started', started.commit, ['--graph', 'code-single']);
  strictEqual(success.status, 0, success.stdout + success.stderr);
  strictEqual(cli('started', started.commit, ['--graph', 'missing-graph']).status, 1);
  const refs = (await inputRefs(ctx.repoDir)).split('\n').filter(Boolean);
  deepStrictEqual(refs, ['refs/run/other/input', 'refs/run/started/input']);
  strictEqual(existsSync(join(ctx.repoDir, '..', 'events', 'rejected.jsonl')), false);
});


test('Web rolls back its input if the CLI cannot spawn', async t => {
  const ctx = await setup(t);
  const executable = process.execPath;
  process.execPath = join(ctx.home, 'missing-node');
  try {
    const response = await fetch(`${ctx.base}/api/projects/input-web/runs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task: 'spawn failure', graph: 'code-single', fake: true }),
    });
    strictEqual(response.status, 500);
    const result = await response.json() as { error: string; pid?: number };
    match(result.error, /无法启动 Lura CLI/);
    strictEqual(result.pid, undefined);
    strictEqual(await inputRefs(ctx.repoDir), '');
    deepStrictEqual(readdirSync(join(ctx.repoDir, 'input-tmp')), []);
  } finally {
    process.execPath = executable;
  }
});
