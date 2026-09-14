#!/usr/bin/env node
/**
 * 案例回放快照采集器（零依赖 node 脚本，与 render-docs.mjs 同模式）：
 * 把一次真跑 run 的 web 只读面（GET API 响应 + 制品文件）冻结成静态目录，
 * 配合注入的 replay shim 在官网呈现产品原 UI 的只读回放。
 *
 * 用法（本地两前提：npm run build 出 dist/web；真数据 home 上起着 web server）：
 *   node website/scripts/snapshot-case.mjs <slug> <runId> [--base http://127.0.0.1:8787] [--out website/cases]
 *
 * 产物 website/cases/<runId>/（生成物入 git，与 dist/web 构建同 commit 原子再生成）：
 *   index.html   ← dist/web/index.html 注入 shim 与回放横幅
 *   main.js      ← dist/web/main.js 副本（与快照同源构建）
 *   api/…        ← GET 快照，镜像 API 路径；端点带 .json 后缀，制品保持原名
 *   meta.json    ← 溯源（包版本 / git sha / run 事实 / 体积）
 *
 * 红线落实：采集前断言非 fake；/api/projects 与 /api/graphs 过滤成本案例世界观；
 * home 绝对路径统一改写 /home/<user>；敏感串扫描仅告警，人工复核后发布。
 */

import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..', '..');

// ---- 参数 ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const positional = [];
const flags = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--base') flags.base = args[++i];
  else if (args[i] === '--out') flags.out = args[++i];
  else positional.push(args[i]);
}
const [slug, runId] = positional;
if (!slug || !runId) {
  console.error('用法：snapshot-case.mjs <slug> <runId> [--base http://127.0.0.1:8787] [--out website/cases]');
  process.exit(2);
}
const base = (flags.base ?? 'http://127.0.0.1:8787').replace(/\/$/, '');
const outRoot = resolve(repoRoot, flags.out ?? 'website/cases');
const caseDir = join(outRoot, runId);

// ---- 采集 ---------------------------------------------------------------------------

async function getRaw(apiPath) {
  const res = await fetch(base + apiPath);
  if (!res.ok) throw new Error(`${apiPath} → ${res.status} ${res.statusText}`);
  return res;
}

async function getJson(apiPath) {
  const res = await getRaw(apiPath);
  const body = await res.json();
  if (body === null || typeof body !== 'object') throw new Error(`${apiPath} → 非 JSON 对象`);
  return body;
}

const runBase = `/api/projects/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}`;

console.log(`采集 ${base}${runBase} …`);
const detail = await getJson(runBase);
const d = detail;
if (d.run === null) throw new Error('run 数据缺席（事件不可读？），拒绝采集');
if (d.run.fake === true) throw new Error('红线：演示模式（fake）run 不上站，拒绝采集');
if (d.terminal === null) throw new Error('非终态 run 的快照会立刻失真，拒绝采集（只收终态）');
const graphId = d.run.graph;
console.log(`run=${runId} graph=${graphId} status=${d.terminal.status} insts=${d.insts.length}`);

// 源信息决定出口探测参数（intoDefault 缺席 = 本地源无缺省目标，出口探测不发生）
const source = await getJson(`/api/projects/${encodeURIComponent(slug)}/source`);

const jobs = []; // {apiPath, kind: 'endpoint' | 'artifact' | 'filtered', transform?}
const addEndpoint = (p) => jobs.push({ apiPath: p, kind: 'endpoint' });
const addArtifact = (p) => jobs.push({ apiPath: p, kind: 'artifact' });

// 项目清单与图库过滤成本案例世界观（他项目/他图不进快照）
jobs.push({
  apiPath: '/api/projects',
  kind: 'filtered',
  transform: (body) => ({
    home: body.home,
    projects: (body.projects ?? [])
      .filter((p) => p.slug === slug)
      .map((p) => ({ slug: p.slug, runs: (p.runs ?? []).filter((r) => r.run === runId) })),
  }),
});
addEndpoint('/api/models');
jobs.push({
  apiPath: '/api/graphs',
  kind: 'filtered',
  transform: (body) => ({ graphs: (body.graphs ?? []).filter((g) => g.id === graphId) }),
});
addEndpoint(`/api/graphs/${encodeURIComponent(graphId)}`);
addEndpoint(`/api/projects/${encodeURIComponent(slug)}/runs`);
addEndpoint(`/api/projects/${encodeURIComponent(slug)}/branches`);
addEndpoint(`/api/projects/${encodeURIComponent(slug)}/source`); // 页面加载即取（交付出口形态推导）
addEndpoint(runBase); // run 详情
addEndpoint(`${runBase}/graph`);
addEndpoint(`${runBase}/artifacts`);
addEndpoint(`${runBase}/report`);
if (source.intoDefault) {
  addEndpoint(`/api/projects/${encodeURIComponent(slug)}/exit-mode?into=${encodeURIComponent(source.intoDefault)}`);
}
for (const inst of d.insts) addEndpoint(`${runBase}/insts/${encodeURIComponent(inst.inst)}/session`);

// 制品清单先取，再逐个采集（图片原样字节，文本过脱敏）
const artifacts = await getJson(`${runBase}/artifacts`);
for (const item of artifacts.items ?? []) {
  if (item.path.startsWith('.meta/')) continue; // 溯源 meta 已折进清单 metas，UI 树亦不呈现（view-run renderArts 同口径）
  addArtifact(`${runBase}/artifacts/${item.path.split('/').map(encodeURIComponent).join('/')}`);
}
console.log(`端点 ${jobs.filter((j) => j.kind !== 'artifact').length} 个 + 制品 ${artifacts.items?.length ?? 0} 个，开始抓取…`);

// ---- 脱敏与敏感串扫描 ----------------------------------------------------------------

let homePrefix = null;
try {
  homePrefix = (await getJson('/api/projects')).home; // 如 /home/wsl_ywf/.dsh-orchestra → 取其仓库根前的用户目录
  homePrefix = homePrefix.split('/.dsh-orchestra')[0];
} catch { /* home 缺席则无从改写，扫描兜底 */ }
const SECRET_PATTERNS = [
  [/sk-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{16,}/g, 'sk- 密钥形态'],
  [/ghp_[A-Za-z0-9]{16,}/g, 'GitHub PAT 形态'],
  [/(api[_-]?key|apikey|secret|token)\s*[:=]\s*['"][A-Za-z0-9._-]{16,}['"]/gi, 'key=value 密钥形态'],
];
const secretHits = [];
const userName = homePrefix ? homePrefix.split('/').pop() : null;
function scrubText(text, file) {
  // 两条口径：路径前缀（/home/xxx/…）整体改写；projectKey 形态（home-xxx-…，斜杠折叠成连字符）
  // 与裸用户名抓不住 —— 用户名全量替换兜底
  if (userName) text = text.split(userName).join('<user>');
  for (const [re, label] of SECRET_PATTERNS) {
    re.lastIndex = 0;
    const hits = text.match(re);
    if (hits) secretHits.push({ file, label, count: hits.length });
  }
  return text;
}

// ---- shim（注入案例 index.html；与采集器的文件映射规则必须一致）------------------------

function shimScript(runId) {
  return `
(function () {
  var RUN_ID = ${JSON.stringify(runId)};
  var READ_ONLY = JSON.stringify({ error: '案例回放（静态快照 · 只读）：此操作在回放中不可用' });
  function ro() {
    return new Response(READ_ONLY, { status: 501, headers: { 'Content-Type': 'application/json' } });
  }
  function decodeSeg(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  // fetch('/api/…') → 案例目录内 './api/…'：端点补 .json 后缀，制品保持原名；
  // query 一律丢弃（静态回放的探测结果是既定事实，文件名不携带参数，也避免参数里的本地路径外泄）
  function toFile(url) {
    var a = document.createElement('a');
    a.href = url;
    var p = a.pathname;
    var i = p.indexOf('/api/');
    if (i < 0) return null;
    var segs = p.slice(i + 1).split('/').map(decodeSeg);
    var isArtifact = /(^|\\/)artifacts\\//.test(p);
    return segs.join('/') + (isArtifact ? '' : '.json');
  }
  var _fetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var file = toFile(url);
    if (file === null) return _fetch.call(window, input, init);
    if (method !== 'GET') return Promise.resolve(ro());
    return _fetch.call(window, file).then(
      function (res) { return res.ok ? res : ro(); },
      function () { return ro(); },
    );
  };
  function StubES() { this.onmessage = null; this.onerror = null; }
  StubES.prototype.close = function () {};
  StubES.prototype.addEventListener = function () {};
  window.EventSource = StubES;
  // 图片等资源走 <img src="/api/…">，不经 fetch —— MutationObserver 把 DOM 里的绝对 /api/ 前缀改写为相对
  function fixEl(el) {
    ['src', 'href'].forEach(function (attr) {
      var v = el.getAttribute && el.getAttribute(attr);
      if (typeof v === 'string' && v.indexOf('/api/') === 0) el.setAttribute(attr, '.' + v);
    });
  }
  var mo = new MutationObserver(function (muts) {
    for (var k = 0; k < muts.length; k++) {
      var m = muts[k];
      if (m.type === 'attributes') fixEl(m.target);
      for (var j = 0; j < m.addedNodes.length; j++) {
        var n = m.addedNodes[j];
        if (n.nodeType !== 1) continue;
        fixEl(n);
        if (n.querySelectorAll) n.querySelectorAll('[src^="/api/"],[href^="/api/"]').forEach(fixEl);
      }
    }
  });
  function start() {
    document.querySelectorAll('[src^="/api/"],[href^="/api/"]').forEach(fixEl);
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });
    var bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:99999;background:#161b22;color:#9fb0c3; border:1px solid #2c3442;border-radius:8px;padding:6px 12px;font:12px/1.8 ui-monospace,SFMono-Regular,Menlo,monospace;box-shadow:0 4px 16px rgba(0,0,0,.35)';
    bar.innerHTML = '静态回放 · 真实交付记录 <b style="color:#cdd6e4">' + RUN_ID + '</b> · 只读 ' +
      '<a href="../../" style="color:#7ab7ff;margin-left:6px">← 返回官网</a>';
    (document.body || document.documentElement).appendChild(bar);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
`;
}

function buildCaseHtml() {
  const distHtml = readFileSync(join(repoRoot, 'dist', 'web', 'index.html'), 'utf8');
  if (!distHtml.includes('<title>dsh-orchestra</title>')) {
    throw new Error('dist/web/index.html 形态与采集器预期不符（缺缺省标题）——bundle 与采集器需同步再生成');
  }
  return distHtml
    .replace('<title>dsh-orchestra</title>', `<title>案例回放 ${runId} · dsh-orchestra</title>`)
    .replace('<head>', `<head><script>${shimScript(runId)}</script>`);
}

// ---- 写盘 ---------------------------------------------------------------------------

mkdirSync(caseDir, { recursive: true });
writeFileSync(join(caseDir, 'index.html'), buildCaseHtml());
writeFileSync(join(caseDir, 'main.js'), readFileSync(join(repoRoot, 'dist', 'web', 'main.js')));

let files = 0;
let bytes = 0;
function recordWrite(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  files++;
  bytes += typeof data === 'string' ? Buffer.byteLength(data) : data.length;
}

function decodeSeg(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// 文件名 = 解码后的 API 路径（端点补 .json）；query 一律丢弃——与 shim toFile 镜像，
// 既避免参数变体炸出多文件，也避免参数值里的本地路径进入文件名
function fileNameFor(apiPath, kind) {
  const q = apiPath.indexOf('?');
  const pathPart = q < 0 ? apiPath : apiPath.slice(0, q);
  const decoded = pathPart.split('/').map(decodeSeg).join('/');
  return join(caseDir, decoded + (kind === 'artifact' ? '' : '.json'));
}

for (const job of jobs) {
  const res = await getRaw(job.apiPath);
  const file = fileNameFor(job.apiPath, job.kind);
  const ctype = res.headers.get('content-type') ?? '';
  if (job.kind === 'artifact' && !/text|json|yaml|javascript|markdown/i.test(ctype)) {
    const buf = Buffer.from(await res.arrayBuffer());
    recordWrite(file, buf);
  } else {
    const text = await res.text();
    let out = scrubText(text, job.apiPath);
    if (job.kind === 'filtered') out = JSON.stringify(job.transform(JSON.parse(out)));
    recordWrite(file, out);
  }
}

const gitSha = (() => {
  try {
    return readFileSync(join(repoRoot, '.git', 'HEAD'), 'utf8').trim();
  } catch {
    return '';
  }
})();
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
const meta = {
  generatedAt: new Date().toISOString(),
  package: { name: pkg.name, version: pkg.version, gitHead: gitSha },
  source: { base, slug, run: runId },
  run: {
    graph: graphId,
    status: d.terminal.status,
    task: d.run.task ?? '',
    durationS: d.durationS,
    tokens: d.tokens.total,
    insts: d.insts.length,
    artifacts: artifacts.items?.length ?? 0,
  },
  stats: { files, bytes },
};
recordWrite(join(caseDir, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');

console.log(`完成：${caseDir}`);
console.log(`  文件 ${files} 个，共 ${(bytes / 1024).toFixed(0)} KB`);
console.log(`  状态=${d.terminal.status} 墙钟=${d.durationS}s token=${d.tokens.total} 实例=${d.insts.length}`);
if (secretHits.length > 0) {
  console.error('\n⚠ 敏感串扫描命中（人工复核后再发布）：');
  for (const h of secretHits) console.error(`  ${h.file} → ${h.label} ×${h.count}`);
  process.exitCode = 1;
}
