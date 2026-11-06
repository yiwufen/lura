// dsh-orchestra 官网交互 — 滚动显现、导航态、code-loop 图动画时序。零依赖。
// 图动画是机制示意：节点/路由规则来自真实图数据，时序为叙述性编排（逐字实录见示例区）。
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

  /* ---------- code-loop 交付环动画 ---------- */
  var svg = document.getElementById('flowSvg');
  if (!svg) return;
  var statusEl = document.getElementById('flowStatus');
  var dotEl = document.getElementById('flowDot');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var NODES = ['n-req', 'n-dev', 'n-ver'];
  var EDGES = ['e-rd', 'e-dv', 'e-rv'];
  var ROUTES = ['e-fb'];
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
  function say(text, tone) {
    if (statusEl) statusEl.textContent = text;
    if (dotEl) dotEl.className = 'dot ' + (tone || 'idle');
  }

  function reset() {
    NODES.forEach(function (id) { setNode(id, null); });
    hot([]); hotRoute([]);
  }

  function finishState() {
    NODES.forEach(function (id) { setNode(id, 'n-done'); });
    hot(['e-rd', 'e-dv', 'e-rv']);
    say('delivered · mainline 收回到你的仓库 ✓', 'ok');
  }

  // 每步 = [相对上一步的延迟 ms, 动作]
  var STEPS = [
    [400, function () { say('requirement · req-analyst 通读工作区', 'run'); setNode('n-req', 'n-ready'); }],
    [250, function () { setNode('n-req', 'n-running'); }],
    [1500, function () { setNode('n-req', 'n-done'); hot(['e-rd']); say('产出 spec：验收清单逐条可机检'); }],
    [350, function () { setNode('n-dev', 'n-ready'); }],
    [250, function () { setNode('n-dev', 'n-running'); say('dev · implementer 按规格实现 + 内环测试', 'run'); }],
    [1900, function () { setNode('n-dev', 'n-done'); hot(['e-dv', 'e-rv']); say('交付 patch（git 提交）+ test-report 伴随'); }],
    [350, function () { setNode('n-ver', 'n-ready'); }],
    [250, function () { setNode('n-ver', 'n-running'); say('verify · tester 独立验证：按 spec 验收清单逐条对验', 'run'); }],
    [1900, function () {
      setNode('n-ver', 'n-fail'); hotRoute(['e-fb']);
      say('verdict red → 测试报告作为证据回带 dev 重修（max 3）', 'bad');
    }],
    [1300, function () { setNode('n-dev', 'n-running'); say('dev 按验证报告逐条修复', 'run'); }],
    [1600, function () { setNode('n-dev', 'n-done'); hot(['e-dv']); }],
    [500, function () { setNode('n-ver', 'n-running'); say('verify 二轮独立验证（验证代码随制品可复核）', 'run'); }],
    [1700, function () { setNode('n-ver', 'n-done'); hotRoute([]); say('verdict green ✓', 'ok'); }],
    [900, function () { say('delivered · mainline 收回到你的仓库 ✓', 'ok'); }]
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
