// dsh-orchestra 官网交互 — 滚动显现、导航态、dev-flow 图动画时序。零依赖。
// 图动画是机制示意：节点/路由规则来自真实图数据，时序为叙述性编排（逐字实录见证据区）。
(function () {
  'use strict';

  /* ---------- 滚动显现 ---------- */
  var reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    var rio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add('in'); rio.unobserve(e.target); }
      });
    }, { threshold: 0.12 });
    Array.prototype.forEach.call(reveals, function (el) { rio.observe(el); });
  } else {
    Array.prototype.forEach.call(reveals, function (el) { el.classList.add('in'); });
  }

  /* ---------- 导航：滚动态 + 当前屏高亮 ---------- */
  var nav = document.querySelector('.nav');
  var links = Array.prototype.slice.call(document.querySelectorAll('.nav-links a'));
  var sections = links.map(function (a) {
    return document.querySelector(a.getAttribute('href'));
  });
  function onScroll() {
    if (nav) nav.classList.toggle('scrolled', window.scrollY > 8);
    var idx = -1;
    sections.forEach(function (s, i) {
      if (s && s.getBoundingClientRect().top < window.innerHeight * 0.4) idx = i;
    });
    links.forEach(function (a, i) { a.classList.toggle('active', i === idx); });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- dev-flow 图动画 ---------- */
  var svg = document.getElementById('flowSvg');
  if (!svg) return;
  var statusEl = document.getElementById('flowStatus');
  var dotEl = document.getElementById('flowDot');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var NODES = ['n-req', 'n-arch', 'n-cod1', 'n-cod2', 'n-cod3', 'n-test', 'n-res', 'n-dep'];
  var EDGES = ['e-ra', 'e-ac', 'e-c1t', 'e-c2t', 'e-c3t', 'e-td', 'e-rt'];
  var ROUTES = ['e-fb', 'e-cf'];
  var STATES = ['n-ready', 'n-running', 'n-done', 'n-fail'];

  function el(id) { return svg.getElementById(id); }

  function setNode(id, state) {
    var n = el(id);
    STATES.forEach(function (s) { n.classList.remove(s); });
    if (state) n.classList.add(state);
  }
  function hot(ids) {
    EDGES.forEach(function (id) { el(id).classList.remove('e-hot'); });
    (ids || []).forEach(function (id) { el(id).classList.add('e-hot'); });
  }
  function hotRoute(ids) {
    ROUTES.forEach(function (id) { el(id).classList.remove('e-hot-r'); });
    (ids || []).forEach(function (id) { el(id).classList.add('e-hot-r'); });
  }
  function gate(cls) {
    var g = el('gate');
    g.classList.remove('gate-armed', 'gate-passed');
    if (cls) g.classList.add(cls);
  }
  function say(text, tone) {
    if (statusEl) statusEl.textContent = text;
    if (dotEl) dotEl.className = 'dot ' + (tone || 'idle');
  }

  function reset() {
    NODES.forEach(function (id) { setNode(id, null); });
    hot([]); hotRoute([]); gate(null);
  }

  function finishState() {
    NODES.forEach(function (id) { setNode(id, 'n-done'); });
    hot(['e-ra', 'e-ac', 'e-c1t', 'e-c2t', 'e-c3t', 'e-td']);
    gate('gate-passed');
    say('delivered · mainline 快进回你的仓库 ✓', 'ok');
  }

  // 每步 = [相对上一步的延迟 ms, 动作]
  var STEPS = [
    [400, function () { say('requirement · req-analyst 通读工作区', 'run'); setNode('n-req', 'n-ready'); }],
    [250, function () { setNode('n-req', 'n-running'); }],
    [1450, function () { setNode('n-req', 'n-done'); hot(['e-ra']); say('产出 spec：需求规格'); }],
    [350, function () { setNode('n-arch', 'n-ready'); }],
    [250, function () { setNode('n-arch', 'n-running'); say('architecture · arch 冻结共享接口、拆工作包', 'run'); }],
    [1450, function () { setNode('n-arch', 'n-done'); hot(['e-ac']); say('产出 arch：work_packages 清单'); }],
    [350, function () { setNode('n-cod1', 'n-ready'); setNode('n-cod2', 'n-ready'); setNode('n-cod3', 'n-ready'); }],
    [250, function () {
      setNode('n-cod1', 'n-running'); setNode('n-cod2', 'n-running'); setNode('n-cod3', 'n-running');
      say('coding · coder 按工作包 fanout ×3 并行轨', 'run');
    }],
    [1500, function () { setNode('n-cod1', 'n-done'); say('coding-1 交付 patch（git 提交）'); }],
    [500, function () { setNode('n-cod2', 'n-done'); say('coding-2 交付 patch（git 提交）'); }],
    [600, function () {
      setNode('n-cod3', 'n-done'); hot(['e-c1t', 'e-c2t']);
      say('fan-in 合并……出现冲突', 'bad');
    }],
    [500, function () {
      hotRoute(['e-cf']); setNode('n-res', 'n-ready');
      say('on: conflict → 直送 resolve 现场解决', 'run');
    }],
    [250, function () { setNode('n-res', 'n-running'); }],
    [1400, function () { setNode('n-res', 'n-done'); hotRoute([]); hot(['e-rt']); say('冲突解决，重新合流'); }],
    [500, function () { hot(['e-c3t']); setNode('n-test', 'n-ready'); }],
    [250, function () { setNode('n-test', 'n-running'); say('testing · tester 独立验证（与 coder 不同人格与契约）', 'run'); }],
    [1700, function () {
      setNode('n-test', 'n-fail'); hotRoute(['e-fb']);
      say('verdict red → 测试报告作为证据回带 coding 全轨重修（max 2）', 'bad');
    }],
    [1100, function () {
      setNode('n-cod2', 'n-running'); setNode('n-cod3', 'n-running');
      say('coding 按测试报告修复', 'run');
    }],
    [1400, function () { setNode('n-cod2', 'n-done'); setNode('n-cod3', 'n-done'); hot(['e-c2t', 'e-c3t']); }],
    [500, function () { setNode('n-test', 'n-running'); say('testing 二轮独立验证', 'run'); }],
    [1500, function () { setNode('n-test', 'n-done'); hotRoute([]); say('verdict green ✓', 'ok'); }],
    [600, function () { gate('gate-armed'); say('awaiting-confirm：部署前人工门禁，等你放行', 'run'); }],
    [2100, function () { gate('gate-passed'); hot(['e-td']); setNode('n-dep', 'n-ready'); }],
    [250, function () { setNode('n-dep', 'n-running'); say('deploy · deployer 构建打包部署（test-report 非 green 拒部署）', 'run'); }],
    [1500, function () { setNode('n-dep', 'n-done'); say('delivered · mainline 快进回你的仓库 ✓', 'ok'); }]
  ];

  var timers = [];
  var playing = false;

  function play() {
    timers.forEach(clearTimeout);
    timers = [];
    reset();
    var t = 0;
    STEPS.forEach(function (step) {
      t += step[0];
      timers.push(setTimeout(step[1], t));
    });
    timers.push(setTimeout(play, t + 4200));
  }

  function start() {
    if (playing) return;
    playing = true;
    if (reduced) { finishState(); return; }
    play();
  }

  if ('IntersectionObserver' in window) {
    var sio = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { start(); sio.disconnect(); }
      });
    }, { threshold: 0.25 });
    sio.observe(svg);
  } else {
    start();
  }
})();
