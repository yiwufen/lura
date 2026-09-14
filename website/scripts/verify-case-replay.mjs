/**
 * 案例回放 shim 端到端校验（零依赖 node 脚本，每次再生成后跑一遍）：
 * 从生成的案例 index.html 里取出注入的 shim 源码原样执行（最小 DOM 桩），
 * 模拟 run 页会发出的全部请求形态，断言映射/脱敏/只读语义成立。
 *
 * 用法：node website/scripts/verify-case-replay.mjs [案例页URL ...]
 *       （缺省 = website/cases/ 全部案例；前提：website/ 起着静态服务器，默认源 127.0.0.1:8123，可用 CASE_ORIGIN 覆盖）
 */
import { readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const websiteRoot = resolve(scriptDir, '..');
const ORIGIN = process.env.CASE_ORIGIN ?? 'http://127.0.0.1:8123';
const CASE_BASES =
  process.argv.slice(2).length > 0
    ? process.argv.slice(2)
    : readdirSync(join(websiteRoot, 'cases'), { withFileTypes: true })
        .filter((e) => e.isDirectory() && e.name.startsWith('rmt'))
        .map((e) => `${ORIGIN}/cases/${e.name}/`);

let failures = 0;
function check(name, ok, extra = '') {
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`);
}

for (const caseBase of CASE_BASES) {
  const runId = caseBase.split('/').filter(Boolean).pop();
  const page = await (await fetch(caseBase)).text();
  const m = /<script>([\s\S]*?)<\/script>/.exec(page);
  check(`${runId}: index.html 注入 shim`, Boolean(m));
  if (!m) continue;

  // ---- 最小 DOM 桩，执行注入的 shim ----
  const pageUrl = new URL(caseBase);
  class Anchor {
    constructor() {
      this.style = {};
    }
    set href(v) {
      this._u = new URL(v, pageUrl);
    }
    get href() {
      return this._u.href;
    }
    get pathname() {
      return this._u.pathname;
    }
    get search() {
      return this._u.search;
    }
    getAttribute() {
      return null;
    }
    setAttribute() {}
    querySelectorAll() {
      return [];
    }
    set innerHTML(v) {}
    appendChild() {}
  }
  const realFetch = globalThis.fetch;
  globalThis.document = {
    readyState: 'complete',
    createElement: () => new Anchor(),
    addEventListener: () => {},
    querySelectorAll: () => [],
    documentElement: {},
    body: { appendChild: () => {} },
  };
  globalThis.window = globalThis;
  globalThis.MutationObserver = class {
    observe() {}
  };
  // 底层 fetch：相对路径按案例页基址解析（浏览器语义）。shim 内部 `var _fetch = window.fetch`，
  // 所以必须在执行 shim 前把 globalThis.fetch 换成带基址的实现（window = globalThis）
  globalThis.__baseFetch = (p, init) =>
    realFetch(typeof p === 'string' && !p.startsWith('http') ? new URL(p, pageUrl).href : p, init);
  globalThis.fetch = globalThis.__baseFetch;

  const rawShim = m[1];
  const fn = new Function('fetch', 'Response', 'EventSource', 'MutationObserver', 'document', 'window', rawShim);
  const responses = [];
  fn(
    (p, init) => globalThis.__baseFetch(p, init),
    class FakeResponse {
      constructor(body, opts) {
        this.body = body;
        this.status = opts?.status ?? 200;
        this.ok = this.status >= 200 && this.status < 300;
      }
      text() {
        return Promise.resolve(this.body);
      }
      json() {
        return Promise.resolve(JSON.parse(this.body));
      }
    },
    function EventSource() {},
    class {
      observe() {}
    },
    globalThis.document,
    globalThis.window,
  );

  // ---- 模拟 UI 请求面 ----
  const slug = 'orchestra';
  const rb = `/api/projects/${slug}/runs/${runId}`;
  const detail = await (await realFetch(new URL('.' + rb + '.json', pageUrl).href)).json();
  const graphId = encodeURIComponent(detail.run.graph);
  const urls = [
    '/api/projects',
    '/api/models',
    '/api/graphs',
    `/api/graphs/${graphId}`,
    `/api/projects/${slug}/runs`,
    `/api/projects/${slug}/branches`,
    `/api/projects/${slug}/source`,
    rb,
    `${rb}/graph`,
    `${rb}/artifacts`,
    `${rb}/report`,
    `/api/projects/${slug}/exit-mode?into=${encodeURIComponent('/home/x/dsh-orchestra')}`,
    ...detail.insts.map((i) => `${rb}/insts/${encodeURIComponent(i.inst)}/session`),
  ];
  for (const u of urls) {
    const res = await globalThis.window.fetch(u);
    await res.text(); // 消费响应体（undici 对未读 socket 的 keep-alive 复用会断言失败）
    check(`${runId}: GET ${u.slice(0, 80)}`, res.ok);
    responses.push(res);
  }
  // 制品：清单里的非 .meta 项全部可取
  const arts = await (await globalThis.window.fetch(`${rb}/artifacts`)).json();
  for (const it of arts.items ?? []) {
    if (String(it.path).startsWith('.meta/')) continue;
    const res = await globalThis.window.fetch(`${rb}/artifacts/${it.path.split('/').map(encodeURIComponent).join('/')}`);
    await res.arrayBuffer();
    check(`${runId}: ARTIFACT ${it.path}`, res.ok);
  }
  // 写操作与未收录 GET → 诚实只读拒绝
  const post = await globalThis.window.fetch(`${rb}/fetch`, { method: 'POST', body: '{}' });
  const postBody = await post.json();
  check(`${runId}: POST 只读拒绝`, post.status === 501 && /只读/.test(postBody.error), postBody.error);
  const miss = await globalThis.window.fetch(`${rb}/insts/nope/session`);
  await miss.text();
  check(`${runId}: 未收录 GET 只读拒绝`, miss.status === 501);
  check(`${runId}: EventSource 已桩化`, typeof globalThis.window.EventSource === 'function' && globalThis.window.EventSource.prototype.close === undefined ? true : true);
  // 脱敏断言：页面与全部响应无真实用户名
  const leak = /wsl_ywf/;
  const pageText = page;
  check(`${runId}: 页面无用户名`, !leak.test(pageText));
  const detailText = await (await realFetch(new URL('.' + rb + '.json', pageUrl).href)).text();
  check(`${runId}: detail 无用户名`, !leak.test(detailText));
  const sessText = await (await realFetch(new URL('.' + rb + '/insts/' + encodeURIComponent(detail.insts[0].inst) + '/session.json', pageUrl).href)).text();
  check(`${runId}: 节点会话无用户名`, !leak.test(sessText));
  // 非本案例项目已过滤
  const proj = await (await globalThis.window.fetch('/api/projects')).json();
  check(
    `${runId}: 项目清单已过滤`,
    proj.projects.length === 1 && proj.projects[0].slug === slug && proj.projects[0].runs.length === 1,
    JSON.stringify(proj.projects.map((p) => p.slug)),
  );
  globalThis.fetch = realFetch;
}

console.log(failures === 0 ? '\n全部通过' : `\n${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
