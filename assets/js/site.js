/* 靈魂顯影所官網｜前台小程式
   1. 手機選單開合　2. 依「網站設定」填入課程、免費資源、IG 連結（課程還沒開就先帶去 IG）
   3. 首頁「最新顯影手記」、文章列表、文章頁「再讀一篇」　4. 複製文章連結 */
(function () {
  'use strict';
  var html = document.documentElement;
  var root = html.getAttribute('data-root') || '';
  var page = html.getAttribute('data-page') || '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function withRoot(url) {
    url = String(url || '').trim();
    if (!url) return '';
    if (/^(https?:|mailto:|\/|#)/i.test(url)) return url;
    return root + url;
  }
  function fmtDate(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '.' + m[2] + '.' + m[3] : '';
  }
  function getJSON(path) {
    return fetch(root + path + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 2200);
  }

  /* 年份 */
  Array.prototype.forEach.call(document.querySelectorAll('[data-year]'), function (el) {
    el.textContent = new Date().getFullYear();
  });

  /* 手機選單 */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('site-nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? '關閉' : '選單';
    });
    nav.addEventListener('click', function (e) {
      if (e.target.closest('a')) { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); toggle.textContent = '選單'; }
    });
  }

  /* 複製文章連結 */
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy-link]'), function (btn) {
    btn.addEventListener('click', function () {
      var url = location.href.split('#')[0];
      function done() { toast('已複製連結'); }
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(done, fallback);
      } else { fallback(); }
      function fallback() {
        var ta = document.createElement('textarea');
        ta.value = url; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { prompt('複製這個連結：', url); }
        ta.remove();
      }
    });
  });

  /* 網站設定：課程、免費資源、IG */
  getJSON('data/site.json').then(function (site) {
    var launched = !!site.courseUrl;
    var links = { course: site.courseUrl || site.igUrl, kit: site.kitUrl, ig: site.igUrl, booking: site.bookingUrl };
    Array.prototype.forEach.call(document.querySelectorAll('[data-link]'), function (a) {
      var url = links[a.getAttribute('data-link')];
      if (!url) return;
      a.setAttribute('href', withRoot(url));
      if (/^https?:/i.test(url)) { a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener'); }
      else { a.removeAttribute('target'); }
      if (launched && a.getAttribute('data-launch-text')) a.textContent = a.getAttribute('data-launch-text');
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-prelaunch]'), function (el) { el.hidden = launched; });
    Array.prototype.forEach.call(document.querySelectorAll('[data-needs]'), function (el) {
      var key = el.getAttribute('data-needs');
      el.hidden = !links[key];
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-text]'), function (el) {
      var v = site[el.getAttribute('data-text')];
      if (v) el.textContent = v;
    });
  }).catch(function () {
    /* 讀不到設定時：沒有連結的 IG 和免費資源先藏起來 */
    Array.prototype.forEach.call(document.querySelectorAll('[data-needs], [data-link="ig"]'), function (el) { el.hidden = true; });
  });

  /* 文章卡片 */
  function card(p) {
    return '<a class="post-card" href="' + root + 'articles/' + encodeURIComponent(p.slug) + '/">' +
      '<div class="cover"><img src="' + esc(withRoot(p.cover || 'assets/img/works/01-golden-bird.webp')) + '" alt="' + esc(p.coverAlt || p.title) + '" loading="lazy"></div>' +
      '<div class="body"><span class="cat">' + esc(p.category || '顯影手記') + '</span>' +
      '<h3>' + esc(p.title) + '</h3><p>' + esc(p.summary || '') + '</p>' +
      '<span class="meta">' + fmtDate(p.date) + (p.readMin ? '　·　約 ' + p.readMin + ' 分鐘' : '') + '</span></div></a>';
  }

  var needPosts = document.querySelector('[data-posts]');
  if (!needPosts) return;

  getJSON('data/articles.json').then(function (list) {
    var posts = (list || []).filter(function (p) { return p.status === 'published'; })
      .sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });

    /* 首頁：最新 3 篇 */
    var latest = document.querySelector('[data-latest] [data-posts]');
    if (latest) {
      if (posts.length) latest.innerHTML = posts.slice(0, 3).map(card).join('');
      else latest.innerHTML = '<p class="empty-note">第一篇顯影手記正在路上。</p>';
    }

    /* 文章列表：全部＋分類篩選 */
    var all = document.querySelector('[data-all] [data-posts]');
    if (all) {
      var bar = document.querySelector('[data-filters]');
      var cats = [];
      posts.forEach(function (p) { var c = p.category || '顯影手記'; if (cats.indexOf(c) < 0) cats.push(c); });
      var current = '全部';
      function draw() {
        var shown = posts.filter(function (p) { return current === '全部' || (p.category || '顯影手記') === current; });
        all.innerHTML = shown.length ? shown.map(card).join('') : '<p class="empty-note">這個分類還沒有文章。</p>';
        if (bar) Array.prototype.forEach.call(bar.querySelectorAll('button'), function (b) {
          b.setAttribute('aria-pressed', b.getAttribute('data-cat') === current ? 'true' : 'false');
        });
      }
      if (bar && cats.length > 1) {
        bar.innerHTML = ['全部'].concat(cats).map(function (c) {
          return '<button class="filter" type="button" data-cat="' + esc(c) + '" aria-pressed="false">' + esc(c) + '</button>';
        }).join('');
        bar.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-cat]');
          if (b) { current = b.getAttribute('data-cat'); draw(); }
        });
      }
      if (!posts.length) all.innerHTML = '<p class="empty-note">第一篇顯影手記正在路上。</p>';
      else draw();
    }

    /* 文章頁：再讀一篇（同分類優先，最多 3 篇） */
    var rel = document.querySelector('[data-related]');
    if (rel) {
      var slug = rel.getAttribute('data-slug'), cat = rel.getAttribute('data-cat');
      var others = posts.filter(function (p) { return p.slug !== slug; });
      others.sort(function (a, b) { return (b.category === cat) - (a.category === cat); });
      var pick = others.slice(0, 3);
      if (pick.length) { rel.querySelector('[data-posts]').innerHTML = pick.map(card).join(''); rel.hidden = false; }
    }
  }).catch(function () {
    Array.prototype.forEach.call(document.querySelectorAll('[data-latest] [data-posts], [data-all] [data-posts]'), function (el) {
      el.innerHTML = '<p class="empty-note">文章暫時讀不到，請重新整理一次。</p>';
    });
  });
})();
