// dsh-orchestra 官网交互（主页与文档页共用）：主题切换 / 复制 / 导航与阅读进度 / 窄屏目录，
// 以及各页独有的两段——主页的交付环示意、文档页的右侧大纲与代码复制。零依赖。
// 没有脚本时两页都完整可读：示意停在终态，文档页没有大纲、代码复制按钮和窄屏表格的列名。
// 交付环示意是机制示意：节点与路由规则取自 graphs/code-loop@1.0.0.yml，时序为叙述性编排。
(function () {
  'use strict';
  var doc = document, root = doc.documentElement;
  function all(selector, scope) { return Array.prototype.slice.call((scope || doc).querySelectorAll(selector)); }

  /* ---------- 主题：缺省浅色，显式选择持久于 localStorage（两页同一把钥匙，选择互通） ---------- */
  var themeBtn = doc.getElementById('themeToggle');
  function isLight() { return root.getAttribute('data-theme') !== 'dark'; }
  function syncThemeBtn() { if (themeBtn) themeBtn.setAttribute('aria-pressed', isLight() ? 'true' : 'false'); }
  if (themeBtn) themeBtn.addEventListener('click', function () {
    var next = isLight() ? 'dark' : 'light';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('dsh-site-theme', next); } catch (e) { /* 存储不可用不影响本次会话 */ }
    syncThemeBtn();
  });
  syncThemeBtn();

  /* ---------- 复制 ---------- */
  var live = doc.querySelector('[data-copy-status]');
  function announce(text) { if (live) live.textContent = text; }
  function legacyCopy(text) {
    var ta = doc.createElement('textarea'), ok = false;
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.position = 'fixed'; ta.style.left = '-9999px';
    doc.body.appendChild(ta); ta.select();
    try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
    doc.body.removeChild(ta);
    return ok;
  }
  function copyText(text, done, fail) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { if (legacyCopy(text)) done(); else fail(); });
    } else if (legacyCopy(text)) done(); else fail();
  }
  all('[data-copy]').forEach(function (btn) {
    var label = btn.querySelector('.copy-label'), timer = 0, idle = label ? label.textContent : '';
    btn.addEventListener('click', function () {
      copyText(btn.getAttribute('data-copy'), function () {
        btn.classList.add('is-done'); if (label) label.textContent = '已复制';
        clearTimeout(timer);
        timer = setTimeout(function () { btn.classList.remove('is-done'); if (label) label.textContent = idle; }, 1600);
      }, function () { if (label) label.textContent = '复制失败'; });
    });
  });

  /* ---------- 主页：交付环示意（事件 → 推导出的图状态，状态表即「events fold」的演示） ---------- */
  var run = doc.getElementById('run');
  if (run) {
    var statusEl = doc.getElementById('runStatus'), dotEl = doc.getElementById('runDot'), playBtn = doc.getElementById('runPlay');
    var rows = all('.ev', run);
    var OK_1 = ['ok', '1 · succeeded'], OK_2 = ['ok', '2 · succeeded'], GREEN = ['ok', '2 · verdict green'];
    var FLOW = { rd: 'active', dv: 'active', rv: 'active', fb: 'taken' };   // 走完之后的四条边
    // 每一步的图状态：n = 三个节点各自的 [状态, 文字]，e = 四条边，s = 状态栏文字，tone = 状态点颜色
    var T = {
      0: { n: { req: ['idle', '待调度'], dev: ['idle', '待调度'], ver: ['idle', '待调度'] }, e: { rd: 'idle', dv: 'idle', rv: 'idle', fb: 'idle' }, s: '就绪 · 等待发起', tone: 'idle' },
      1: { n: { req: OK_1, dev: ['ready', '就绪'], ver: ['idle', '待调度'] }, e: { rd: 'active', dv: 'idle', rv: 'idle', fb: 'idle' }, s: 'requirement 完成 · spec 已登记', tone: 'ok' },
      2: { n: { req: OK_1, dev: OK_1, ver: ['ready', '就绪'] }, e: { rd: 'active', dv: 'active', rv: 'active', fb: 'idle' }, s: 'dev 完成 · patch 已登记', tone: 'ok' },
      3: { n: { req: OK_1, dev: OK_1, ver: ['fail', '1 · verdict red'] }, e: { rd: 'active', dv: 'active', rv: 'active', fb: 'idle' }, s: 'verdict red · 测试报告已登记', tone: 'bad' },
      4: { n: { req: OK_1, dev: ['running', '2 · 重修中'], ver: ['fail', '1 · verdict red'] }, e: { rd: 'active', dv: 'idle', rv: 'active', fb: 'hot' }, s: '路由 verify → dev · 证据回带（1/3）', tone: 'bad' },
      5: { n: { req: OK_1, dev: OK_2, ver: ['ready', '就绪'] }, e: FLOW, s: 'dev 重修完成 · patch 已更新', tone: 'ok' },
      6: { n: { req: OK_1, dev: OK_2, ver: GREEN }, e: FLOW, s: 'verdict green · 验证代码随制品可复核', tone: 'ok' },
      7: { n: { req: OK_1, dev: OK_2, ver: GREEN }, e: FLOW, s: 'delivered · 图 code-loop@1.0.0 全部 3 个节点成功交付', tone: 'ok' },
      8: { n: { req: OK_1, dev: OK_2, ver: GREEN }, e: FLOW, s: 'mainline 已就绪 · 取回方式三选一', tone: 'ok' }
    };
    var PRE = { 1: 'req', 2: 'dev', 3: 'ver', 6: 'ver' };   // 完成前先亮「运行中」的节点
    var LAST = 8, RUN_MS = 650, HOLD_MS = 600;
    var setNode = function (k, st, txt) {
      all('[data-n="' + k + '"]', run).forEach(function (el) { el.setAttribute('data-state', st); });
      if (txt) all('[data-t="' + k + '"]', run).forEach(function (el) { el.textContent = txt; });
    };
    var apply = function (step) {
      var t = T[step]; if (!t) return;
      Object.keys(t.n).forEach(function (k) { setNode(k, t.n[k][0], t.n[k][1]); });
      Object.keys(t.e).forEach(function (k) { all('[data-e="' + k + '"]', run).forEach(function (el) { el.setAttribute('data-state', t.e[k]); }); });
      if (statusEl) statusEl.textContent = t.s;
      if (dotEl) dotEl.setAttribute('data-tone', t.tone);
      rows.forEach(function (r) {
        var n = +r.getAttribute('data-step');
        r.classList.toggle('is-future', n > step);
        if (n === step) r.setAttribute('aria-current', 'true'); else r.removeAttribute('aria-current');
      });
      run.setAttribute('data-step', step);
    };
    var timers = [], playing = false, at = LAST;
    var stopTimers = function () { timers.forEach(clearTimeout); timers = []; };
    var setPlaying = function (on) {
      playing = on;
      if (!playBtn) return;
      playBtn.classList.toggle('is-playing', on);
      playBtn.setAttribute('aria-label', on ? '暂停回放' : '按时间顺序回放这次交付');
      var l = playBtn.querySelector('.play-label'); if (l) l.textContent = on ? '暂停' : '回放';
    };
    var tick = function () {                                   // 单次回放，走到终点即停，不循环
      if (!playing) return;
      if (at >= LAST) { setPlaying(false); return; }
      at += 1;
      if (PRE[at]) setNode(PRE[at], 'running', '运行中');
      timers.push(setTimeout(function () { apply(at); timers.push(setTimeout(tick, HOLD_MS)); }, PRE[at] ? RUN_MS : 0));
    };
    rows.forEach(function (r) {
      r.addEventListener('click', function () { stopTimers(); setPlaying(false); at = +r.getAttribute('data-step'); apply(at); });
    });
    if (playBtn) playBtn.addEventListener('click', function () {
      if (playing) { stopTimers(); setPlaying(false); return; }
      if (at >= LAST) { at = 0; apply(0); }
      setPlaying(true); tick();
    });
  }

  /* ---------- 文档页：标题 → 右侧大纲 / 窄屏目录 ----------
     正文自带的目录清单（整列都是页内锚点的列表）不列入大纲，只标成两栏索引；
     目录清单及其之前的二级标题（从哪读起、目录）是页内导航，同样不进大纲。
     大纲列二级标题；滚到哪一节，那一节下面展开它的三级小标题（窄屏弹层里整棵树都展开）。 */
  var outline = doc.getElementById('outline'), secLinks = [];
  var article = doc.querySelector('article.md');
  if (article) {
    var isTocList = function (el) {
      if (!el || el.tagName !== 'UL' || !el.children.length) return false;
      return all('li', el).every(function (li) {
        var links = li.querySelectorAll('a');
        return links.length === 1 && /^#/.test(links[0].getAttribute('href') || '');
      });
    };
    var subsOf = function (h) {
      var out = [], el = h.nextElementSibling;
      while (el && el.tagName !== 'H2') {
        if (el.tagName === 'H3' && el.id) out.push(el);
        el = el.nextElementSibling;
      }
      return out;
    };
    var h2s = all('h2[id]', article);
    var tocAt = -1;
    h2s.forEach(function (h, i) {
      var next = h.nextElementSibling;
      if (isTocList(next)) { next.classList.add('md-toc'); tocAt = i; }
    });
    var heads = h2s.filter(function (h, i) { return i > tocAt; });
    var fillToc = function (container, withTitle, expandAll) {
      if (!container || !heads.length) return;
      if (withTitle) {
        var title = doc.createElement('p');
        title.className = 'outline-title';
        title.textContent = '本页目录';
        container.appendChild(title);
      }
      var list = doc.createElement('ol');
      list.className = 'outline-list';
      heads.forEach(function (h) {
        var li = doc.createElement('li'), a = doc.createElement('a');
        a.href = '#' + h.id;
        a.textContent = h.textContent;
        a.setAttribute('data-spy', '');
        a.setAttribute('data-sec', h.id);
        li.appendChild(a);
        var subs = subsOf(h);
        if (subs.length) {
          var sub = doc.createElement('ol');
          sub.className = 'outline-sub';
          sub.hidden = !expandAll;
          subs.forEach(function (s) {
            var sli = doc.createElement('li'), sa = doc.createElement('a');
            sa.href = '#' + s.id;
            sa.textContent = s.textContent;
            sa.setAttribute('data-spy', '');
            sli.appendChild(sa);
            sub.appendChild(sli);
          });
          li.appendChild(sub);
        }
        list.appendChild(li);
      });
      container.appendChild(list);
    };
    fillToc(outline, true, false);
    var toc = doc.getElementById('toc'), tocPop = doc.getElementById('tocPop');
    fillToc(tocPop, false, true);
    if (toc && !heads.length) toc.hidden = true;
    secLinks = all('#outline [data-sec]');

    // 代码块右上角的复制按钮
    var ICONS = '<svg class="i i-copy" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg><svg class="i i-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12l5 5L20 7"/></svg>';
    all('pre', article).forEach(function (pre) {
      var code = pre.querySelector('code');
      if (!code) return;
      var btn = doc.createElement('button'), timer = 0;
      btn.type = 'button';
      btn.className = 'copy pre-copy';
      btn.setAttribute('aria-label', '复制这段代码');
      btn.innerHTML = ICONS;
      pre.insertBefore(btn, code);
      btn.addEventListener('click', function () {
        copyText(code.innerText, function () {
          btn.classList.add('is-done');
          announce('代码已复制');
          clearTimeout(timer);
          timer = setTimeout(function () { btn.classList.remove('is-done'); }, 1600);
        }, function () {
          btn.classList.add('is-fail');
          announce('复制失败，请手动选择代码复制');
          clearTimeout(timer);
          timer = setTimeout(function () { btn.classList.remove('is-fail'); }, 1600);
        });
      });
    });

    // 窄屏逐行堆叠表格时，每个单元格要带上自己的列名（样式在 docs.css 的 .is-labelled）
    all('table', article).forEach(function (table) {
      var ths = all('thead th', table);
      if (!ths.length) return;
      all('tbody tr', table).forEach(function (tr) {
        all('td', tr).forEach(function (td, i) { if (ths[i]) td.setAttribute('data-label', ths[i].textContent); });
      });
      if (table.parentNode) table.parentNode.classList.add('is-labelled');
    });
  }

  /* ---------- 导航：滚动态 / 阅读进度 / 当前分区（文档页还据此展开当前一节的小标题） ---------- */
  var nav = doc.getElementById('nav'), progress = doc.querySelector('.progress');
  var spyLinks = all('[data-spy]');
  var spyTargets = spyLinks.map(function (a) { return doc.getElementById((a.getAttribute('href') || '').slice(1)); });
  var frame = 0, current = null, currentSec = null;
  var measure = function () {
    frame = 0;
    var y = window.scrollY || window.pageYOffset || 0;
    if (nav) nav.classList.toggle('is-scrolled', y > 4);
    var max = doc.documentElement.scrollHeight - window.innerHeight;
    if (progress) progress.style.setProperty('--p', max > 0 ? Math.min(1, Math.max(0, y / max)).toFixed(4) : '0');
    var line = window.innerHeight * 0.35, cur = '', curSec = '';
    spyTargets.forEach(function (s) { if (s && s.getBoundingClientRect().top <= line) cur = s.id; });
    secLinks.forEach(function (a) {
      var s = doc.getElementById(a.getAttribute('data-sec'));
      if (s && s.getBoundingClientRect().top <= line) curSec = a.getAttribute('data-sec');
    });
    if (cur === current && curSec === currentSec) return;
    current = cur; currentSec = curSec;
    spyLinks.forEach(function (a) {
      if ((a.getAttribute('href') || '').slice(1) === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
    secLinks.forEach(function (a) {
      var open = a.getAttribute('data-sec') === currentSec, li = a.parentNode, sub = li.querySelector('.outline-sub');
      li.classList.toggle('is-open', open);
      if (sub) sub.hidden = !open;
    });
    if (outline) {
      var act = outline.querySelector('[aria-current="true"]');
      if (act) outline.scrollTop = Math.max(0, act.offsetTop - outline.offsetTop - outline.clientHeight / 2);
    }
  };
  var onScroll = function () { if (!frame) frame = window.requestAnimationFrame(measure); };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  measure();

  /* ---------- 窄屏目录：点选后收起 ---------- */
  var tocEl = doc.getElementById('toc');
  if (tocEl) tocEl.addEventListener('click', function (e) { if (e.target.closest('a')) tocEl.removeAttribute('open'); });
})();
