import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseHash } from '../src/web/ui/router.ts';
import { escapeHtml, truncate, debounce, phaseClass } from '../src/web/ui/util.ts';

/** 前端纯函数单测（M19 刀 2）：只 import 零 DOM 依赖模块——DOM 交互由浏览器验收覆盖 */

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('web-ui 路由：三路由解析 + 未知回退 + 解码', () => {
  assert.deepEqual(parseHash(''), { view: 'projects' });
  assert.deepEqual(parseHash('#/'), { view: 'projects' });
  assert.deepEqual(parseHash('#/p/demo'), { view: 'project', slug: 'demo' });
  assert.deepEqual(parseHash('#/p/demo/r/abc123'), { view: 'run', slug: 'demo', runId: 'abc123' });
  assert.deepEqual(parseHash('#/xyz'), { view: 'projects' }, '未知 hash 回退项目列表');
  assert.deepEqual(parseHash('#/p/demo/r/'), { view: 'projects' }, '残缺 run 路由走统一回退');
  assert.deepEqual(parseHash('#/p/%E6%BC%94%E7%A4%BA'), { view: 'project', slug: '演示' }, 'slug 解码');
});

test('web-ui escapeHtml：五实体转义（XSS 基础防护）', () => {
  assert.equal(escapeHtml('<img onerror="a">&\''), '&lt;img onerror=&quot;a&quot;&gt;&amp;&#39;');
  assert.equal(escapeHtml('plain'), 'plain');
});

test('web-ui truncate / phaseClass', () => {
  assert.equal(truncate('abcdef', 3), 'abc…');
  assert.equal(truncate('ab', 3), 'ab');
  assert.equal(phaseClass('delivered'), 'b-green');
  assert.equal(phaseClass('succeeded'), 'b-green');
  assert.equal(phaseClass('failed'), 'b-red');
  assert.equal(phaseClass('running'), 'b-amber');
  assert.equal(phaseClass('ready'), 'b-blue');
  assert.equal(phaseClass('cancelled'), '');
});

test('web-ui debounce：窗口内合并为一次触发', async () => {
  let n = 0;
  const bump = debounce(() => {
    n += 1;
  }, 50);
  bump();
  await sleep(10);
  bump();
  await sleep(10);
  bump();
  assert.equal(n, 0, '防抖窗口内不触发');
  await sleep(80);
  assert.equal(n, 1, '窗口关闭后恰好一次');
  bump();
  await sleep(80);
  assert.equal(n, 2, '再次调用正常触发');
});
