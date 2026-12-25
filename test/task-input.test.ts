import { test, type TestContext } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual, throws } from 'node:assert';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { initProject } from '../src/repo/project.ts';
import { createTaskInput, readTaskInput, readTaskInputAttachment } from '../src/repo/task-input.ts';
import { attachmentTreePath, detectNativeImage, parseTaskInputManifest, sanitizeAttachmentName } from '../src/task-input/contract.ts';
import { materialize } from '../src/repo/artifacts/materialize.ts';
import { inputRef, revParse } from '../src/repo/refs.ts';
import { makeSrcRepo, tmpRoot } from './helpers.ts';

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));

async function setup(t: TestContext) {
  const home = tmpRoot(t);
  const src = await makeSrcRepo(join(home, 'src'), { 'base.txt': 'base' });
  return initProject({ home, slug: 'input', source: { kind: 'local', path: src.path } });
}

function file(t: TestContext, name: string, bytes: Uint8Array | string): { filePath: string; size: number } {
  const dir = join(tmpRoot(t), 'uploads');
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, name);
  const data = typeof bytes === 'string' ? Buffer.from(bytes) : Buffer.from(bytes);
  writeFileSync(filePath, data);
  return { filePath, size: data.byteLength };
}

test('input contract sanitizes names and validates ordered manifest', () => {
  strictEqual(sanitizeAttachmentName('C:\\fakepath\\demo:.png'), 'demo_.png');
  strictEqual(sanitizeAttachmentName('../../CON.txt'), '_CON.txt');
  strictEqual(sanitizeAttachmentName('照片.png'), '照片.png');
  const longChinese = sanitizeAttachmentName(`${'照片'.repeat(100)}.png`);
  ok(longChinese.endsWith('.png'));
  ok(Array.from(longChinese).length <= 180);
  ok(new TextEncoder().encode(longChinese).length <= 240);
  const longEmoji = sanitizeAttachmentName(`${'😀'.repeat(100)}.docx`);
  ok(longEmoji.endsWith('.docx'));
  ok(Array.from(longEmoji).length <= 180);
  ok(attachmentTreePath(19, longEmoji).split('/')[1]!.length <= 255);
  strictEqual(detectNativeImage(PNG), 'image/png');
  deepStrictEqual(parseTaskInputManifest(JSON.stringify({ version: 1, files: [] })).files, []);
  const manifest = {
    version: 1,
    files: [{ name: 'a b.png', mediaType: 'image/png', size: PNG.length, blob: 'a'.repeat(40), path: attachmentTreePath(0, 'a b.png') }],
  };
  strictEqual(parseTaskInputManifest(JSON.stringify(manifest)).files[0]?.path, 'files/01-a b.png');
  throws(() => parseTaskInputManifest(JSON.stringify({ ...manifest, extra: true })), /未知字段/);
});

test('snapshot round-trips bytes, order and metadata, then reuses blobs in a new commit', async (t) => {
  const proj = await setup(t);
  const png = file(t, 'camera.png', PNG);
  const doc = file(t, 'brief.txt', '需求原文\n');
  const first = await createTaskInput(proj.repoDir, 'run-input-1', '', [
    { ...png, name: png.filePath, mediaType: 'image/png', note: '  参考图  ' },
    { ...doc, name: 'brief.txt', mediaType: 'text/plain' },
  ]);
  const read = await readTaskInput(proj.repoDir, first.commit);
  strictEqual(read.task, '');
  deepStrictEqual(read.manifest.files.map((f) => [f.name, f.mediaType, f.note]), [
    ['camera.png', 'image/png', '参考图'],
    ['brief.txt', 'text/plain', undefined],
  ]);
  strictEqual((await readTaskInputAttachment(proj.repoDir, read, 0)).bytes.byteLength, PNG.length);

  const second = await createTaskInput(proj.repoDir, 'run-input-2', ' renamed ', [
    { name: ' renamed.png', mediaType: 'image/png', size: png.size, reusedBlob: read.manifest.files[0]!.blob, note: '重命名后' },
  ]);
  ok(second.commit !== first.commit);
  strictEqual(second.manifest.files[0]!.blob, first.manifest.files[0]!.blob);
  strictEqual(await revParse(proj.repoDir, inputRef('run-input-2')), second.commit);

  const work = join(tmpRoot(t), 'worktree');
  mkdirSync(work);
  await materialize(proj.repoDir, first.commit, work, { maxBufferBytes: 60 * 1024 * 1024 });
  deepStrictEqual([...readFileSync(join(work, read.manifest.files[0]!.path))], [...PNG]);
  strictEqual(readFileSync(join(work, '.gitignore'), 'utf8'), '*\n');
});

test('task-only snapshot keeps long task text out of repeated runtime input ambiguity', async (t) => {
  const proj = await setup(t);
  const task = '长任务文本\n'.repeat(1000);
  const snapshot = await createTaskInput(proj.repoDir, 'task-only', task, []);
  const read = await readTaskInput(proj.repoDir, snapshot.commit);
  strictEqual(read.task, task);
  deepStrictEqual(read.manifest.files, []);
  strictEqual(await revParse(proj.repoDir, inputRef('task-only')), snapshot.commit);
});

test('bad image signatures, empty files and empty drafts do not create a ref', async (t) => {
  const proj = await setup(t);
  const fake = file(t, 'fake.png', '<html>not an image</html>');
  await rejects(createTaskInput(proj.repoDir, 'bad-input', '看图', [
    { ...fake, name: 'fake.png', mediaType: 'image/png' },
  ]), /签名/);
  strictEqual(await revParse(proj.repoDir, inputRef('bad-input')), null);
  const empty = file(t, 'empty.txt', '');
  await rejects(createTaskInput(proj.repoDir, 'empty-input', '任务', [
    { ...empty, name: 'empty.txt', mediaType: 'text/plain' },
  ]), /为空/);
  await rejects(createTaskInput(proj.repoDir, 'no-input', '   ', []), /不能同时为空/);
  ok(!existsSync(join(proj.repoDir, 'input-tmp', 'no-input')));
});
