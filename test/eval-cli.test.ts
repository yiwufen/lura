/**
 * 评估器 CLI 的契约：validate 与 seeds fake 经子进程调用可用，退出码如实反映结果。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from '../eval/cli.ts';
import { stubDshOnPath } from './helpers.ts';

stubDshOnPath();

const ROOT = join(import.meta.dirname, '..');
const CLI = join(ROOT, 'eval', 'cli.ts');

function cli(args: string[]): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args], { cwd: ROOT, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, out: stdout + stderr });
    });
  });
}

test('eval cli: 旗标解析——`--k v`、`--k=v`、`--flag` 与位置参数', () => {
  const a = parseArgs(['seeds', 'fake', '--seed', 'x', '--inject=verify=red-first@2', '--strict']);
  assert.equal(a.cmd, 'seeds');
  assert.deepEqual(a.positional, ['fake']);
  assert.equal(a.flags.get('seed'), 'x');
  assert.equal(a.flags.get('inject'), 'verify=red-first@2');
  assert.equal(a.flags.get('strict'), true);
});

test('eval cli: 无参数或未知命令 → 用法说明 + 退出码 2', async () => {
  const none = await cli([]);
  assert.equal(none.code, 2);
  assert.match(none.out, /usage: node eval\/cli\.ts/);
  const unknown = await cli(['teleport']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.out, /unknown command: teleport/);
});

test('eval cli: validate 单题与无匹配——退出码如实（全量自校验由 test/eval-seeds.test.ts 覆盖，这里不重复烧 CPU）', async () => {
  const one = await cli(['validate', 'shared-util-regression']);
  assert.equal(one.code, 0, one.out);
  assert.match(one.out, /ok   shared-util-regression\s+pass\s+base 红 2\/2\s+gold pass\s+edit-shared-slugify:\d+ 红/);
  const none = await cli(['validate', 'no-such-seed']);
  assert.equal(none.code, 2);
});

test('eval cli: seeds fake 带 --inject——读数行原样列出，单元可读即退出 0', async () => {
  const r = await cli(['seeds', 'fake', '--seed', 'paginate-edges', '--inject', 'verify=red-first@2']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /eval-paginate-edges-fake\s+delivered\s+truth=fail\s+loops=2\s+attr=implementation\+verification/);
  assert.doesNotMatch(r.out, /invalid:/);
  // 没有匹配的种子：如实提示而不是静默空输出
  const none = await cli(['seeds', 'fake', '--seed', 'no-such-seed']);
  assert.equal(none.code, 2);
  assert.match(none.out, /no seed matched: no-such-seed/);
});
