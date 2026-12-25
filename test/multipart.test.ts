import { test, type TestContext } from 'node:test';
import { strictEqual, rejects, deepStrictEqual, throws } from 'node:assert';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { MultipartError, multipartBoundary, receiveMultipart } from '../src/web/multipart.ts';

function root(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'lura-multipart-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}

function part(name: string, value: Buffer | string, filename?: string): Buffer {
  const head = `--boundary\r\nContent-Disposition: form-data; name="${name}"${filename === undefined ? '' : `; filename="${filename}"`}\r\n\r\n`;
  return Buffer.concat([Buffer.from(head), Buffer.from(value), Buffer.from('\r\n')]);
}

function body(parts: Buffer[]): Buffer {
  return Buffer.concat([...parts, Buffer.from('--boundary--\r\n')]);
}

function incoming(chunks: readonly Buffer[]): IncomingMessage {
  return Readable.from(chunks) as unknown as IncomingMessage;
}

const request = Buffer.from(JSON.stringify({ task: '仅附件', attachments: [{ name: 'a.bin', mediaType: 'application/octet-stream' }] }));

test('multipart boundary 只接受一个合法 form-data boundary', () => {
  strictEqual(multipartBoundary('multipart/form-data; boundary=abc123'), 'abc123');
  strictEqual(multipartBoundary('multipart/form-data; boundary="a b; c"'), 'a b; c');
  for (const bad of ['application/json', 'multipart/form-data', 'multipart/form-data; boundary="a"; boundary=b', 'multipart/form-data; boundary=a\r\nX: y']) {
    throws(() => multipartBoundary(bad), MultipartError);
  }
});

test('multipart 分块流式落盘，request 在先且原文件名不进入磁盘路径', async (t) => {
  const dir = root(t);
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 17, 0x61);
  const raw = Buffer.concat([
    Buffer.from('--boundary\r\nContent-Disposition: form-data; name="request"\r\nContent-Type: application/json\r\n\r\n'),
    request,
    Buffer.from('\r\n--boundary\r\nContent-Disposition: form-data; name="files"; filename="../../客户原文件.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'),
    bytes,
    Buffer.from('\r\n--boundary--\r\n'),
  ]);
  const chunks: Buffer[] = [];
  for (let at = 0; at < raw.length; at += 7919) chunks.push(raw.subarray(at, at + 7919));
  let parsed: unknown;
  const result = await receiveMultipart(incoming(chunks), 'boundary', dir, (value) => {
    parsed = JSON.parse(value.toString('utf8')) as unknown;
    return 1;
  });
  strictEqual((parsed as { task: string }).task, '仅附件');
  strictEqual(result.files.length, 1);
  strictEqual(result.files[0]!.includes('客户原文件'), false);
  deepStrictEqual([...readFileSync(result.files[0]!)], [...bytes]);
  rmSync(result.staging, { recursive: true, force: true });
});

test('multipart 拒绝未知字段、文件多于清单、缺失结束边界和倒序 request', async (t) => {
  const dir = root(t);
  const onRequest = () => 0;
  await rejects(
    receiveMultipart(incoming([body([part('request', '{}'), part('surprise', 'x')])]), 'boundary', dir, onRequest),
    /未知 multipart 字段/,
  );
  const twoFiles = [part('request', '{}'), part('files', 'a', 'a'), part('files', 'b', 'b')];
  await rejects(
    receiveMultipart(incoming([body(twoFiles)]), 'boundary', dir, () => 1),
    /多于附件清单/,
  );
  await rejects(
    receiveMultipart(incoming([part('request', '{}')]), 'boundary', dir, onRequest),
    /结束边界前中断/,
  );
  await rejects(
    receiveMultipart(incoming([body([part('files', 'a', 'a'), part('request', '{}')])]), 'boundary', dir, onRequest),
    /文件必须位于 request 之后/,
  );
  deepStrictEqual(readdirSync(dir), []);
});

test('multipart 在单文件上限处停止并清理暂存，不继续累积磁盘', async (t) => {
  const dir = root(t);
  const head = Buffer.concat([
    Buffer.from('--boundary\r\nContent-Disposition: form-data; name="request"\r\n\r\n'),
    request,
    Buffer.from('\r\n--boundary\r\nContent-Disposition: form-data; name="files"; filename="large.bin"\r\n\r\n'),
  ]);
  const chunk = Buffer.alloc(1024 * 1024, 0x62);
  function* chunks(): Generator<Buffer> {
    yield head;
    for (let i = 0; i < 51; i++) yield chunk;
    yield Buffer.from('\r\n--boundary--\r\n');
  }
  await rejects(
    receiveMultipart(incoming([...chunks()]), 'boundary', dir, () => 1),
    (error: unknown) => error instanceof MultipartError && error.status === 413 && /50 MiB/.test(error.message),
  );
  deepStrictEqual(readdirSync(dir), []);
});
