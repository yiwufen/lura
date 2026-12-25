import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareUserInput, registerUserInput, userInputMessage, type ImageStoreLike } from '../src/input.ts';
import { apply } from '../src/index.ts';

const IMAGE_REF = { attachmentId: 'sha256:image', mediaType: 'image/png', bytes: 8, width: 1, height: 1 };

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'node-runner-input-'));
  mkdirSync(join(root, 'files'));
  writeFileSync(join(root, 'files', '01-camera.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  writeFileSync(join(root, 'files', '02-brief.txt'), 'brief');
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({
    version: 1,
    files: [
      { name: 'camera.png', mediaType: 'image/png', size: 8, path: 'files/01-camera.png', note: '参考图' },
      { name: 'brief.txt', mediaType: 'text/plain', size: 5, path: 'files/02-brief.txt' },
    ],
  }));
  return root;
}

function okStore(images: unknown[], files: unknown[]): ImageStoreLike {
  return {
    async saveImages(inputs) {
      images.push(...inputs);
      return inputs.map(() => IMAGE_REF);
    },
    ...({} as Record<string, never>),
  } as ImageStoreLike & { saveFile?: never };
}

test('dsh 用户输入：图片走 saveImages 原生引用，普通文件以路径清单进入同一条消息，没有 file 内容块', async () => {
  const dir = fixture();
  try {
    const images: unknown[] = [];
    const prepared = prepareUserInput(dir);
    assert.ok(prepared);
    assert.deepEqual(prepared.images.map((image) => image.name), ['camera.png'], '只有原生图片子集进入 saveImages');
    const message = (await userInputMessage(prepared, okStore(images, []))) as { content: { type: string; text?: string }[] };
    assert.deepEqual(message.content.map((part) => part.type), ['text', 'image'], 'dsh 没有 file 块，普通文件只以文本指针交付');
    const text = message.content[0]!.text!;
    assert.match(text, /参考图/);
    assert.match(text, /不可信参考材料/);
    assert.match(text, /files\/02-brief\.txt/, '普通文件以工作区相对路径交付');
    assert.match(text, /text\/plain/);
    assert.match(text, /5 字节/);
    assert.deepEqual(message.content[1], { type: 'image', attachment: IMAGE_REF });
    assert.equal(images.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dsh 用户输入：入库失败向上传播，绝不静默丢图', async () => {
  const dir = fixture();
  try {
    const prepared = prepareUserInput(dir);
    assert.ok(prepared);
    await assert.rejects(userInputMessage(prepared, {
      async saveImages() { throw new Error('decode failed'); },
    } as ImageStoreLike), /decode failed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('dsh 用户输入：manifest 缺失、路径越界或字节变化都在读取阶段抛出', () => {
  const root = mkdtempSync(join(tmpdir(), 'node-runner-bad-'));
  try {
    assert.throws(() => prepareUserInput(root), /absent/);
    mkdirSync(join(root, 'files'));
    const manifest = (path: string, size: number) => JSON.stringify({
      version: 1, files: [{ name: 'x.png', mediaType: 'image/png', size, path }],
    });
    writeFileSync(join(root, 'manifest.json'), manifest('../escape.png', 1));
    assert.throws(() => prepareUserInput(root), /unsafe/);
    writeFileSync(join(root, 'manifest.json'), manifest('files/x.png', 99));
    writeFileSync(join(root, 'files', 'x.png'), 'a');
    assert.throws(() => prepareUserInput(root), /missing or changed/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('零附件快照返回 null，不向 dsh 注入空消息', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'node-runner-empty-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'manifest.json'), JSON.stringify({ version: 1, files: [] }));
  assert.equal(prepareUserInput(root), null);
});

test('pre-step 瀑布：首个步骤把附件消息放在任务消息之前，每个 agent 只注入一次，拒绝时不注入', async () => {
  const dir = fixture();
  const listeners = new Map<string, (...args: unknown[]) => unknown>();
  const images: unknown[] = [];
  let storeCalls = 0;
  const store: ImageStoreLike = okStore(images, []);
  registerUserInput({ on(event, listener) { listeners.set(event, listener); } }, () => { storeCalls += 1; return store; }, dir);
  const preStep = listeners.get('agent/pre-step');
  assert.ok(preStep, '监听注册在 dsh 会等待的 agent/pre-step 瀑布上');
  assert.equal(listeners.size, 1);
  assert.equal(listeners.has('agent/created'), false, '不用 agent/created：dsh 不等待其异步监听');

  const task = { role: 'user', content: [{ type: 'text', text: '实现任务' }] };
  const agent = {};
  const enter = { kind: 'enter', messages: [task] };
  let nextCalls = 0;
  const first = await preStep({ agent, signal: { aborted: false }, turn: 1, step: 1 }, async () => { nextCalls += 1; return enter; }) as { kind: string; messages: unknown[] };
  assert.equal(first.kind, 'enter');
  assert.equal(first.messages.length, 2, '附件消息 + 原有任务消息');
  assert.match(JSON.stringify(first.messages[0]), /参考图/);
  assert.equal(first.messages[1], task, '任务消息原样保留');
  assert.equal(storeCalls, 1);
  assert.equal(images.length, 1);

  const second = await preStep({ agent, signal: { aborted: false }, turn: 1, step: 2 }, async () => { nextCalls += 1; return enter; }) as typeof enter;
  assert.equal(second, enter, '同一 agent 的后续步骤不再注入');
  assert.equal(storeCalls, 1, '入库只发生一次');
  assert.equal(nextCalls, 2);

  const rejected = { kind: 'reject' };
  const other = await preStep({ agent: {}, signal: { aborted: false }, turn: 1, step: 1 }, async () => { nextCalls += 1; return rejected; }) as typeof rejected;
  assert.equal(other, rejected, '其他监听拒绝步骤时不注入');
  assert.equal(storeCalls, 1);
});

test('pre-step 瀑布：入库失败让瀑布拒绝（节点尝试失败），不吞错', async () => {
  const dir = fixture();
  const listeners = new Map<string, (...args: unknown[]) => unknown>();
  registerUserInput({ on(event, listener) { listeners.set(event, listener); } }, () => ({
    async saveImages() { throw new Error('TOO_MANY_IMAGES'); },
  } as ImageStoreLike), dir);
  await assert.rejects(
    listeners.get('agent/pre-step')!({ agent: {}, signal: { aborted: false } }, async () => ({ kind: 'enter', messages: [] })),
    /TOO_MANY_IMAGES/,
  );
});

test('apply 经 NODE_AGENT_INPUT_DIR 注册 pre-step 注入，attachments 服务按需取自 ctx', async (t) => {
  const dir = fixture();
  t.after(() => { delete process.env.NODE_AGENT_EVENTS_FILE; delete process.env.NODE_AGENT_INPUT_DIR; rmSync(dir, { recursive: true, force: true }); });
  process.env.NODE_AGENT_EVENTS_FILE = join(dir, 'events.jsonl');
  process.env.NODE_AGENT_INPUT_DIR = dir;
  const listeners = new Map<string, (...args: unknown[]) => unknown>();
  const images: unknown[] = [];
  apply({
    on(event: string, listener: (...args: unknown[]) => unknown) { listeners.set(event, listener); },
    inject() {},
    get(name: string) {
      if (name !== 'attachments') throw new Error(`unexpected service ${name}`);
      return okStore(images, []);
    },
  } as never);
  const preStep = listeners.get('agent/pre-step');
  assert.ok(preStep);
  const decision = await preStep({ agent: {}, signal: { aborted: false } }, async () => ({ kind: 'enter', messages: [] })) as { messages: unknown[] };
  assert.equal(decision.messages.length, 1);
  assert.match(JSON.stringify(decision.messages[0]), /camera\.png/);
  assert.equal(images.length, 1);
  assert.equal(listeners.has('agent/created'), false);
});