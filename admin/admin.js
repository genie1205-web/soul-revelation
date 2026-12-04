/* 靈魂顯影所後台
   ──────────────────────────────────────────────
   怎麼運作：
   登入鑰匙（GitHub 的 fine-grained token）→ 用 GitHub API 把文章檔案寫進網站倉庫
   → GitHub Pages 自動更新官網（約 1～2 分鐘）。

   倉庫裡的檔案：
   data/articles.json      文章清單（前台列表、首頁最新文章用）
   data/posts/<代稱>.json  每篇文章的原稿（後台編輯用）
   articles/<代稱>/index.html  每篇文章的網頁（由 render.js 產生）
   data/site.json          網站設定（課程、Kit、IG 連結）
   sitemap.xml             給 Google 的網站地圖
   assets/uploads/         後台上傳的圖片
*/
(function () {
  'use strict';

  var isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  var API = isLocal ? location.origin + '/mockapi' : 'https://api.github.com';
  var DEFAULT_REPO = 'genie1205-web/soul-revelation';
  var WORKS = [
    ['assets/img/works/01-golden-bird.webp', '內耗黑線化為金鳥'],
    ['assets/img/works/05-before-knock.webp', '敲門之前'],
    ['assets/img/works/07-sprout.webp', '暗處發芽'],
    ['assets/img/works/10-courage-to-be-disliked.webp', '被討厭的勇氣'],
    ['assets/img/works/12-kintsugi.webp', '金繼的碗'],
    ['assets/img/works/15-fire-keeper.webp', '守火的人'],
    ['assets/img/works/21-quiet-tide.webp', '安靜退潮']
  ];
  /* 寫進 GitHub 的作者資料：用 GitHub 的隱私信箱，公開倉庫不會露出私人 Email */
  var AUTHOR = { name: 'Genie', email: '338399388+genie1205-web@users.noreply.github.com' };
  var DEFAULT_CATS = ['顯影手記', '陰影對話', '創作方法'];
  var DEFAULT_SITE = {
    siteUrl: 'https://genie1205-web.github.io/soul-revelation/',
    courseUrl: '', bookingUrl: '', kitUrl: '',
    kitText: '留下 Email，我會把免費的顯影資源寄給你。',
    igUrl: 'https://www.instagram.com/genie_place/'
  };

  var token = null, repo = DEFAULT_REPO, branch = 'main';
  var site = null, index = [];
  var editing = null;        /* 正在編輯的文章：{slug, status}；新文章是 null */
  var localImages = {};      /* 這次上傳、官網還沒更新的圖：路徑 → 圖片資料，給預覽用 */
  var busy = false;

  function $(id) { return document.getElementById(id); }
  function qsa(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  var esc = SR.esc;

  /* ── 存取（瀏覽器不讓存時也不當掉） ── */
  var store = {
    get: function (k) { try { return sessionStorage.getItem(k) || localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v, remember) { try { (remember ? localStorage : sessionStorage).setItem(k, v); } catch (e) { } },
    del: function (k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) { } }
  };

  function toast(msg, isErr) {
    var t = document.createElement('div');
    t.className = 'toast' + (isErr ? ' err' : ''); t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, isErr ? 4200 : 2400);
  }

  /* ── 文字 ↔ base64（支援中文） ── */
  function b64encode(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  /* ── GitHub API ── */
  function friendly(err) {
    if (err.sensitive) return err.message;
    if (err.status === 401) return '登入鑰匙不對，或已經過期了。請重新建一把鑰匙再登入。';
    if (err.status === 403) return 'GitHub 拒絕了：這把鑰匙可能沒有「Contents：Read and write」權限，或一次操作太多次，請稍等一分鐘再試。';
    if (err.status === 404) return '找不到網站倉庫「' + repo + '」，或這把鑰匙沒有開放這個倉庫。';
    if (err.status === 409 || err.status === 422) return '剛好有別的更新同時進來，請再按一次。';
    if (err.network) return '連不上 GitHub，請檢查網路再試一次。';
    return '發生錯誤（' + (err.status || '') + '）：' + (err.message || '請再試一次');
  }

  function gh(path, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer ' + token };
    if (opts.body) headers['Content-Type'] = 'application/json';
    return fetch(API + path, {
      method: opts.method || 'GET', headers: headers, cache: 'no-store',
      body: opts.body ? JSON.stringify(opts.body) : undefined
    }).catch(function () {
      var e = new Error('network'); e.network = true; throw e;
    }).then(function (res) {
      if (res.status === 204) return null;
      return res.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { }
        if (!res.ok) {
          var err = new Error((data && data.message) || res.statusText); err.status = res.status; throw err;
        }
        return data;
      });
    });
  }

  function encPath(p) { return p.split('/').map(encodeURIComponent).join('/'); }

  function readText(path) {
    return gh('/repos/' + repo + '/contents/' + encPath(path) + '?ref=' + encodeURIComponent(branch))
      .then(function (d) { return d && d.content != null ? b64decode(d.content) : null; })
      .catch(function (e) { if (e.status === 404) return null; throw e; });
  }
  function readJSON(path, fallback) {
    return readText(path).then(function (t) {
      if (t == null) return fallback;
      try { return JSON.parse(t); } catch (e) { return fallback; }
    });
  }

  /* ── 資安：不把個資和金鑰送上官網 ──
     官網倉庫是公開的，送上去的字任何人都看得到。
     看起來像身分證字號、信用卡號、金鑰（含這把登入鑰匙）的字，一律擋下不送。 */
  function luhn(d) {
    var s = 0, alt = false;
    for (var i = d.length - 1; i >= 0; i--) {
      var n = +d.charAt(i);
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      s += n; alt = !alt;
    }
    return s % 10 === 0;
  }
  function findSensitive(text) {
    text = String(text || '');
    if (token && token.length > 8 && text.indexOf(token) >= 0) return '登入鑰匙';
    if (/(github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/.test(text)) return '金鑰（API Key）';
    if (/(^|[^A-Za-z0-9])[A-Z][1289]\d{8}(?![0-9])/.test(text)) return '身分證字號';
    var re = /\d(?:[ -]?\d){12,18}/g, m;
    while ((m = re.exec(text))) {
      var d = m[0].replace(/\D/g, '');
      if (d.length >= 13 && d.length <= 19 && luhn(d)) return '信用卡號';
    }
    return null;
  }
  function sensitiveError(kind) {
    var e = new Error('裡面有一串看起來像「' + kind + '」的字。官網是公開的，為了安全不能送出，請拿掉再試一次。');
    e.sensitive = true; return e;
  }

  /* 一次送出好幾個檔案（同一個版本），changes：[{path, text} | {path, base64} | {path, remove:true}] */
  function commit(changes, message) {
    for (var i = 0; i < changes.length; i++) {
      var kind = changes[i].text != null ? findSensitive(changes[i].text) : null;
      if (kind) return Promise.reject(sensitiveError(kind));
    }
    function attempt(n) {
      var head, baseTree;
      return gh('/repos/' + repo + '/git/ref/heads/' + encodeURIComponent(branch)).then(function (ref) {
        head = ref.object.sha;
        return gh('/repos/' + repo + '/git/commits/' + head);
      }).then(function (c) {
        baseTree = c.tree.sha;
        var tree = [];
        return changes.reduce(function (p, ch) {
          return p.then(function () {
            if (ch.remove) { tree.push({ path: ch.path, mode: '100644', type: 'blob', sha: null }); return; }
            return gh('/repos/' + repo + '/git/blobs', {
              method: 'POST', body: { content: ch.base64 != null ? ch.base64 : b64encode(ch.text), encoding: 'base64' }
            }).then(function (b) { tree.push({ path: ch.path, mode: '100644', type: 'blob', sha: b.sha }); });
          });
        }, Promise.resolve()).then(function () { return tree; });
      }).then(function (tree) {
        return gh('/repos/' + repo + '/git/trees', { method: 'POST', body: { base_tree: baseTree, tree: tree } });
      }).then(function (t) {
        return gh('/repos/' + repo + '/git/commits', { method: 'POST', body: { message: message, tree: t.sha, parents: [head], author: AUTHOR } });
      }).then(function (nc) {
        return gh('/repos/' + repo + '/git/refs/heads/' + encodeURIComponent(branch), { method: 'PATCH', body: { sha: nc.sha } })
          .then(function () { return nc.sha; });
      }).catch(function (e) {
        if ((e.status === 422 || e.status === 409) && n < 1) return attempt(n + 1);
        throw e;
      });
    }
    return attempt(0);
  }

  /* ── 登入／登出 ── */
  function showLogin(msg) {
    $('view-app').hidden = true; $('view-login').hidden = false;
    $('login-msg').textContent = msg || ''; $('login-msg').className = 'msg' + (msg ? ' err' : '');
    $('login-btn').disabled = false; $('login-btn').textContent = '登入';
  }

  function login(key, repoName, remember) {
    token = key; repo = repoName || DEFAULT_REPO;
    return gh('/repos/' + repo).then(function (info) {
      if (info && info.permissions && info.permissions.push === false) {
        var e = new Error('no push'); e.status = 403; throw e;
      }
      branch = (info && info.default_branch) || 'main';
      store.set('sr_token', key, remember);
      store.set('sr_repo', repo, true);
      return loadData();
    }).then(function () {
      $('view-login').hidden = true; $('view-app').hidden = false;
      showTab('list');
    });
  }

  function loadData() {
    return Promise.all([readJSON('data/site.json', null), readJSON('data/articles.json', [])]).then(function (r) {
      site = Object.assign({}, DEFAULT_SITE, r[0] || {});
      index = Array.isArray(r[1]) ? r[1] : [];
      sortIndex();
    });
  }

  function sortIndex() {
    index.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.updated).localeCompare(String(a.updated)); });
  }

  $('login-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var key = $('login-key').value.trim();
    if (!key) return;
    $('login-btn').disabled = true; $('login-btn').textContent = '登入中…';
    $('login-msg').textContent = '';
    login(key, $('login-repo').value.trim(), $('login-remember').checked).catch(function (err) {
      token = null; store.del('sr_token');
      showLogin(friendly(err));
    });
  });

  $('logout').addEventListener('click', function () {
    store.del('sr_token'); token = null; $('login-key').value = '';
    showLogin('');
  });

  /* ── 分頁 ── */
  function showTab(name) {
    qsa('.tab').forEach(function (t) { t.setAttribute('aria-selected', t.getAttribute('data-tab') === name ? 'true' : 'false'); });
    ['list', 'edit', 'settings'].forEach(function (n) { $('tab-' + n).hidden = n !== name; });
    if (name === 'list') renderList();
    if (name === 'settings') fillSettings();
    window.scrollTo(0, 0);
  }
  qsa('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      var name = t.getAttribute('data-tab');
      if (name === 'edit' && $('tab-edit').hidden) openEditor(null);
      else showTab(name);
    });
  });

  /* ── 文章列表 ── */
  function renderList() {
    var box = $('post-list');
    if (!index.length) {
      box.innerHTML = '<div class="empty">還沒有文章。按右上角「＋ 寫新文章」開始第一篇。</div>';
      return;
    }
    box.innerHTML = index.map(function (p) {
      var pub = p.status === 'published';
      var img = p.cover ? (localImages[p.cover] || '../' + p.cover) : '../assets/img/works/01-golden-bird.webp';
      return '<div class="item" data-slug="' + esc(p.slug) + '">' +
        '<img src="' + esc(img) + '" alt="">' +
        '<div><h3><span class="status ' + (pub ? 'pub">已上架' : 'hid">已下架') + '</span>' + esc(p.title) + '</h3>' +
        '<p class="meta">' + SR.fmtDate(p.date) + '　·　' + esc(p.category || '顯影手記') + '　·　/articles/' + esc(p.slug) + '/</p></div>' +
        '<div class="acts">' +
        '<button class="btn sm" type="button" data-act="edit">編輯</button>' +
        (pub ? '<a class="btn sm" href="../articles/' + encodeURIComponent(p.slug) + '/" target="_blank" rel="noopener">看文章 ↗</a>' : '') +
        '<button class="btn sm" type="button" data-act="' + (pub ? 'hide' : 'show') + '">' + (pub ? '下架' : '重新上架') + '</button>' +
        '<button class="btn sm danger" type="button" data-act="delete">刪除</button>' +
        '</div></div>';
    }).join('');
  }

  $('post-list').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b || busy) return;
    var slug = b.closest('.item').getAttribute('data-slug');
    var act = b.getAttribute('data-act');
    if (act === 'edit') return openEditor(slug);
    if (act === 'hide') return setStatus(slug, 'hidden', b);
    if (act === 'show') return setStatus(slug, 'published', b);
    if (act === 'delete') {
      if (!b.classList.contains('armed')) {
        b.classList.add('armed'); b.textContent = '確定刪除？再按一次';
        setTimeout(function () { if (b.isConnected) { b.classList.remove('armed'); b.textContent = '刪除'; } }, 6000);
        return;
      }
      return removePost(slug, b);
    }
  });

  $('new-post').addEventListener('click', function () { openEditor(null); });

  function entryOf(slug) { for (var i = 0; i < index.length; i++) if (index[i].slug === slug) return index[i]; return null; }

  function setStatus(slug, status, btn) {
    busy = true; btn.disabled = true; btn.textContent = '處理中…';
    var path = 'data/posts/' + slug + '.json';
    readJSON(path, null).then(function (post) {
      if (!post) throw new Error('找不到這篇的原稿');
      post.status = status; post.updated = new Date().toISOString();
      var entry = entryOf(slug);
      var next = index.map(function (p) { return p.slug === slug ? Object.assign({}, p, { status: status, updated: post.updated }) : p; });
      var changes = [
        { path: path, text: JSON.stringify(post, null, 2) },
        { path: 'data/articles.json', text: JSON.stringify(next, null, 2) },
        { path: 'sitemap.xml', text: SR.sitemap(next, site) }
      ];
      if (status === 'published') changes.push({ path: 'articles/' + slug + '/index.html', text: SR.articlePage(post, site) });
      else if (entry && entry.status === 'published') changes.push({ path: 'articles/' + slug + '/index.html', remove: true });
      return commit(changes, (status === 'published' ? '重新上架：' : '下架：') + post.title).then(function () {
        index = next; sortIndex();
        toast(status === 'published' ? '已重新上架，約 1～2 分鐘後出現在官網' : '已下架，約 1～2 分鐘後從官網消失');
      });
    }).catch(function (err) { toast(err.status || err.network ? friendly(err) : err.message, true); })
      .then(function () { busy = false; renderList(); });
  }

  function removePost(slug, btn) {
    busy = true; btn.disabled = true; btn.textContent = '刪除中…';
    var entry = entryOf(slug);
    var next = index.filter(function (p) { return p.slug !== slug; });
    var changes = [
      { path: 'data/posts/' + slug + '.json', remove: true },
      { path: 'data/articles.json', text: JSON.stringify(next, null, 2) },
      { path: 'sitemap.xml', text: SR.sitemap(next, site) }
    ];
    if (entry && entry.status === 'published') changes.push({ path: 'articles/' + slug + '/index.html', remove: true });
    commit(changes, '刪除文章：' + (entry ? entry.title : slug)).then(function () {
      index = next; store.del('sr_draft_' + slug);
      toast('已刪除。GitHub 的版本紀錄裡還找得回來。');
    }).catch(function (err) { toast(friendly(err), true); })
      .then(function () { busy = false; renderList(); });
  }

  /* ── 編輯器 ── */
  var F = ['title', 'summary', 'body', 'quote', 'cover', 'coveralt', 'category', 'date', 'slug', 'cta'];
  function today() {
    var d = new Date(), z = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
  }
  function readForm() {
    var o = {};
    F.forEach(function (k) { o[k] = $('f-' + k).value; });
    return o;
  }
  function fillForm(o) {
    F.forEach(function (k) { $('f-' + k).value = o[k] != null ? o[k] : ''; });
    updateCover(); updateCounter(); updateCtaHint();
  }
  function draftKey() { return 'sr_draft_' + (editing ? editing.slug : 'new'); }

  function uniqueSlug(base) {
    var s = base, n = 2;
    while (entryOf(s)) { s = base + '-' + n; n++; }
    return s;
  }

  function openEditor(slug) {
    $('restore-box').hidden = true;
    $('pub-steps').hidden = true; $('pub-msg').textContent = '';
    var cats = DEFAULT_CATS.slice();
    index.forEach(function (p) { if (p.category && cats.indexOf(p.category) < 0) cats.push(p.category); });
    $('cat-list').innerHTML = cats.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');

    if (!slug) {
      editing = null;
      $('edit-title').textContent = '寫新文章';
      $('btn-publish').textContent = '上架';
      $('f-slug').readOnly = false;
      $('slug-hint').textContent = '只能用小寫英文、數字和 -。上架後就不能改。';
      fillForm({ date: today(), category: '顯影手記', cta: 'course', slug: uniqueSlug(today()) });
      offerDraft();
      showTab('edit');
      return;
    }
    var entry = entryOf(slug);
    editing = { slug: slug, status: entry ? entry.status : 'published' };
    $('edit-title').textContent = '編輯：' + (entry ? entry.title : slug);
    $('btn-publish').textContent = editing.status === 'published' ? '更新文章' : '上架';
    $('f-slug').readOnly = true;
    $('slug-hint').textContent = '已上架過的文章不能改網址，舊連結才不會失效。';
    fillForm({});
    showTab('edit');
    $('draft-note').textContent = '讀取文章中…';
    readJSON('data/posts/' + slug + '.json', null).then(function (post) {
      if (!post) { toast('找不到這篇的原稿', true); showTab('list'); return; }
      fillForm({
        title: post.title, summary: post.summary, body: post.body, quote: post.quote, cover: post.cover,
        coveralt: post.coverAlt, category: post.category, date: post.date, slug: post.slug, cta: post.cta == null ? 'course' : post.cta
      });
      $('draft-note').textContent = '這是官網上的版本';
      offerDraft();
    }).catch(function (err) { toast(friendly(err), true); });
  }

  function offerDraft() {
    var raw = store.get(draftKey());
    if (!raw) { if (!editing) $('draft-note').textContent = '還沒有草稿'; return; }
    var d; try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || !d.fields || !(d.fields.title || d.fields.body)) return;
    var when = new Date(d.savedAt);
    $('restore-text').textContent = '有一份還沒上架的草稿（' + (when.getMonth() + 1) + '/' + when.getDate() + ' ' +
      String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') + '，「' + (d.fields.title || '沒有標題') + '」）。';
    $('restore-box').hidden = false;
    $('restore-yes').onclick = function () {
      var keepSlug = editing ? editing.slug : null;
      fillForm(d.fields);
      if (keepSlug) $('f-slug').value = keepSlug;
      $('restore-box').hidden = true;
      $('draft-note').textContent = '已接回草稿';
    };
    $('restore-no').onclick = function () {
      store.del(draftKey()); $('restore-box').hidden = true; $('draft-note').textContent = '草稿已丟掉';
    };
  }

  var draftTimer = null;
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(function () {
      var f = readForm();
      if (!f.title && !f.body) return;
      store.set(draftKey(), JSON.stringify({ fields: f, savedAt: Date.now() }), true);
      var d = new Date();
      $('draft-note').textContent = '草稿已存在這台電腦 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    }, 700);
  }
  $('edit-form').addEventListener('input', function (e) {
    if (e.target.id === 'f-summary') updateCounter();
    if (e.target.id === 'f-cta') updateCtaHint();
    saveDraftSoon();
  });
  $('f-cta').addEventListener('change', function () { updateCtaHint(); saveDraftSoon(); });

  function updateCounter() { $('summary-count').textContent = $('f-summary').value.trim().length + ' 字'; }
  function updateCtaHint() {
    var v = $('f-cta').value;
    var msg = '';
    if (v === 'kit' && !(site && site.kitUrl)) msg = '網站設定還沒填 Kit 表單網址，這個按鈕會先藏起來。';
    if (v === 'booking' && !(site && site.bookingUrl)) msg = '網站設定還沒填預約表單網址，這個按鈕會先藏起來。';
    $('cta-hint').textContent = msg;
  }

  /* 封面 */
  function updateCover() {
    var p = $('f-cover').value;
    if (p) {
      $('cover-img').src = localImages[p] || SR.withRoot(p, '../');
      $('cover-img').hidden = false; $('cover-ph').hidden = true;
    } else { $('cover-img').hidden = true; $('cover-ph').hidden = false; }
    $('cover-pick').value = WORKS.some(function (w) { return w[0] === p; }) ? p : '';
  }
  $('cover-pick').innerHTML = '<option value="">或挑作品圖…</option>' + WORKS.map(function (w) {
    return '<option value="' + w[0] + '">' + esc(w[1]) + '</option>';
  }).join('');
  $('cover-pick').addEventListener('change', function () {
    var v = this.value; if (!v) return;
    $('f-cover').value = v;
    if (!$('f-coveralt').value) {
      var w = WORKS.filter(function (x) { return x[0] === v; })[0];
      if (w) $('f-coveralt').value = '顯影圖〈' + w[1] + '〉';
    }
    updateCover(); saveDraftSoon();
  });
  $('cover-upload').addEventListener('click', function () { $('file-cover').click(); });
  $('file-cover').addEventListener('change', function () {
    var file = this.files && this.files[0]; this.value = '';
    if (!file) return;
    handleUpload(file, $('cover-upload')).then(function (path) {
      if (!path) return;
      $('f-cover').value = path; updateCover(); saveDraftSoon();
    });
  });

  /* 圖片：縮到最寬 1600、轉成 webp（不支援就用 jpg），直接上傳到倉庫 */
  function shrink(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image(), url = URL.createObjectURL(file);
      img.onload = function () {
        var max = 1600, w = img.naturalWidth, h = img.naturalHeight, r = Math.min(1, max / Math.max(w, h));
        var c = document.createElement('canvas'); c.width = Math.round(w * r); c.height = Math.round(h * r);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        var dataUrl = c.toDataURL('image/webp', 0.86);
        var ext = 'webp';
        if (dataUrl.indexOf('data:image/webp') !== 0) { dataUrl = c.toDataURL('image/jpeg', 0.88); ext = 'jpg'; }
        resolve({ dataUrl: dataUrl, ext: ext });
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('這個檔案不是圖片，或格式讀不了')); };
      img.src = url;
    });
  }
  function handleUpload(file, btn) {
    if (!/^image\//.test(file.type)) { toast('請選圖片檔', true); return Promise.resolve(null); }
    var label = btn.textContent; btn.disabled = true; btn.textContent = '上傳中…';
    return shrink(file).then(function (r) {
      var stamp = today().replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 7);
      var path = 'assets/uploads/' + stamp + '.' + r.ext;
      return commit([{ path: path, base64: r.dataUrl.split(',')[1] }], '上傳圖片 ' + path).then(function () {
        localImages[path] = r.dataUrl;
        toast('圖片上傳好了');
        return path;
      });
    }).catch(function (err) {
      toast(err.status || err.network ? friendly(err) : err.message, true); return null;
    }).then(function (p) { btn.disabled = false; btn.textContent = label; return p; });
  }

  /* 內文工具列
     小標、引言、清單：套用在游標所在的那幾行（再按一次就取消）
     粗體、連結：包住選取的字；沒選字就插入一段示範文字
     分隔線、圖片：在這一行後面另起一段 */
  function insert(before, after, placeholder, block) {
    var ta = $('f-body'), s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
    var sel = v.slice(s, e) || placeholder || '';
    var pre = v.slice(0, s), post = v.slice(e);
    if (block) {
      var lineEnd = post.indexOf('\n'); if (lineEnd < 0) lineEnd = post.length;
      pre = pre + post.slice(0, lineEnd); post = post.slice(lineEnd);
      sel = placeholder || '';
      if (pre.trim()) pre = pre.replace(/\n*$/, '') + '\n\n';
      post = post.replace(/^\n*/, '');
      if (post) post = '\n\n' + post;
    }
    ta.value = pre + before + sel + after + post;
    ta.focus();
    var start = pre.length + before.length;
    ta.setSelectionRange(start, start + sel.length);
    saveDraftSoon();
  }
  var LINE_MARK = /^(#{1,3}\s+|>\s?|[-•]\s+)/;
  function markLines(prefix, placeholder) {
    var ta = $('f-body'), v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    var ls = v.lastIndexOf('\n', s - 1) + 1;
    var le = v.indexOf('\n', Math.max(e, s)); if (le < 0) le = v.length;
    var lines = v.slice(ls, le).split('\n');
    var off = lines.every(function (l) { return l.indexOf(prefix) === 0; });
    var empty = lines.length === 1 && !lines[0].replace(LINE_MARK, '').trim();
    var out = lines.map(function (l) {
      var bare = l.replace(LINE_MARK, '');
      return off ? bare : prefix + (bare || placeholder);
    }).join('\n');
    ta.value = v.slice(0, ls) + out + v.slice(le);
    ta.focus();
    if (empty && !off) ta.setSelectionRange(ls + prefix.length, ls + out.length);
    else ta.setSelectionRange(ls + out.length, ls + out.length);
    saveDraftSoon();
  }
  qsa('.toolbar button').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.getAttribute('data-md');
      if (k === 'h2') markLines('## ', '小標');
      if (k === 'h3') markLines('### ', '小小標');
      if (k === 'bold') insert('**', '**', '要強調的字');
      if (k === 'quote') markLines('> ', '引言');
      if (k === 'list') markLines('- ', '清單項目');
      if (k === 'hr') insert('---', '', '', true);
      if (k === 'link') {
        var url = prompt('連結網址（https:// 開頭）');
        if (url && /^https?:\/\//i.test(url.trim())) insert('[', '](' + url.trim() + ')', '連結文字');
        else if (url) toast('網址要 https:// 開頭', true);
      }
      if (k === 'img') $('file-body').click();
    });
  });
  $('file-body').addEventListener('change', function () {
    var file = this.files && this.files[0]; this.value = '';
    if (!file) return;
    var btn = document.querySelector('.toolbar [data-md="img"]');
    handleUpload(file, btn).then(function (path) {
      if (path) insert('![', '](' + path + ')', '圖片說明', true);
    });
  });

  /* 檢查與組成文章 */
  function buildPost(status) {
    var f = readForm();
    var problems = [];
    if (!f.title.trim()) problems.push('標題');
    if (!f.body.trim()) problems.push('內文');
    if (!f.summary.trim()) problems.push('摘要');
    var slug = (editing ? editing.slug : f.slug.trim().toLowerCase());
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) problems.push('網址代稱（只能用小寫英文、數字和 -）');
    if (!editing && entryOf(slug)) problems.push('網址代稱（「' + slug + '」已經有文章用了）');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) problems.push('發布日期');
    if (problems.length) return { error: '還缺：' + problems.join('、') };
    var kind = findSensitive([f.title, f.summary, f.body, f.quote, f.coveralt, f.category].join('\n'));
    if (kind) return { error: sensitiveError(kind).message };
    return {
      post: {
        slug: slug, title: f.title.trim(), summary: f.summary.trim(), body: f.body.replace(/\s+$/, '') + '\n',
        quote: f.quote.trim(), cover: f.cover.trim(), coverAlt: f.coveralt.trim(),
        category: f.category.trim() || '顯影手記', date: f.date, cta: f.cta,
        status: status, updated: new Date().toISOString()
      }
    };
  }

  /* 預覽 */
  $('btn-preview').addEventListener('click', function () {
    var r = buildPost('published');
    var post = r.post || Object.assign({ slug: 'preview', title: '（還沒有標題）', summary: '', body: '', date: today(), cta: 'course' }, r.post);
    if (!r.post) {
      var f = readForm();
      post = { slug: 'preview', title: f.title || '（還沒有標題）', summary: f.summary, body: f.body, quote: f.quote, cover: f.cover,
        coverAlt: f.coveralt, category: f.category || '顯影手記', date: f.date || today(), cta: f.cta, updated: '' };
    }
    var html = SR.articlePage(post, site, { root: '../', imageMap: localImages });
    $('pv-frame').srcdoc = html;
    $('preview').hidden = false; $('preview').classList.remove('phone');
  });
  $('pv-close').addEventListener('click', function () { $('preview').hidden = true; $('pv-frame').srcdoc = ''; });
  $('pv-phone').addEventListener('click', function () { $('preview').classList.add('phone'); });
  $('pv-desk').addEventListener('click', function () { $('preview').classList.remove('phone'); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('preview').hidden) $('pv-close').click(); });

  /* 上架／更新 */
  function step(n, state) {
    qsa('#pub-steps li').forEach(function (li) {
      var k = +li.getAttribute('data-step');
      if (k === n) li.className = state;
      else if (k < n && state !== 'fail') li.className = 'done';
      else if (k > n) li.className = '';
    });
  }

  $('btn-publish').addEventListener('click', function () {
    if (busy) return;
    var r = buildPost('published');
    var msg = $('pub-msg');
    if (r.error) { msg.className = 'msg err'; msg.textContent = r.error; return; }
    var post = r.post, wasNew = !editing;
    var entry = {
      slug: post.slug, title: post.title, category: post.category, summary: post.summary, cover: post.cover,
      coverAlt: post.coverAlt, date: post.date, status: 'published', updated: post.updated, readMin: SR.readMinutes(post.body)
    };
    var next = index.filter(function (p) { return p.slug !== post.slug; }).concat([entry]);
    next.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)) || String(b.updated).localeCompare(String(a.updated)); });

    clearTimeout(draftTimer);
    busy = true; $('btn-publish').disabled = true; $('btn-preview').disabled = true;
    $('pub-steps').hidden = false; msg.className = 'msg'; msg.textContent = '';
    step(1, 'doing');
    commit([
      { path: 'articles/' + post.slug + '/index.html', text: SR.articlePage(post, site) },
      { path: 'data/posts/' + post.slug + '.json', text: JSON.stringify(post, null, 2) },
      { path: 'data/articles.json', text: JSON.stringify(next, null, 2) },
      { path: 'sitemap.xml', text: SR.sitemap(next, site) }
    ], (wasNew ? '上架文章：' : '更新文章：') + post.title).then(function () {
      index = next;
      clearTimeout(draftTimer);
      store.del(draftKey());
      editing = { slug: post.slug, status: 'published' };
      store.del(draftKey());
      $('f-slug').readOnly = true;
      $('edit-title').textContent = '編輯：' + post.title;
      $('btn-publish').textContent = '更新文章';
      $('draft-note').textContent = '這是官網上的版本';
      step(2, 'doing');
      return waitLive(post.slug, post.updated);
    }).then(function (live) {
      var link = '../articles/' + encodeURIComponent(post.slug) + '/';
      if (live) {
        step(3, 'done'); qsa('#pub-steps li').forEach(function (li) { li.className = 'done'; });
        msg.className = 'msg ok';
        msg.innerHTML = '上線了！<a href="' + link + '" target="_blank" rel="noopener">打開文章 ↗</a>';
      } else {
        step(2, 'doing');
        msg.className = 'msg';
        msg.innerHTML = '已經送出，官網還在更新。過幾分鐘再<a href="' + link + '" target="_blank" rel="noopener">打開文章看看 ↗</a>';
      }
    }).catch(function (err) {
      qsa('#pub-steps li').forEach(function (li) { if (li.className === 'doing') li.className = 'fail'; });
      msg.className = 'msg err'; msg.textContent = friendly(err) + '（草稿還在這台電腦，不會不見）';
    }).then(function () {
      busy = false; $('btn-publish').disabled = false; $('btn-preview').disabled = false;
    });
  });

  /* 等官網出現新版本：每 5 秒看一次，最多 5 分鐘 */
  function waitLive(slug, stamp) {
    var url = '../articles/' + encodeURIComponent(slug) + '/';
    var tries = 0;
    return new Promise(function (resolve) {
      (function check() {
        tries++;
        fetch(url + '?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; })
          .catch(function () { return ''; })
          .then(function (txt) {
            if (txt.indexOf('content="' + stamp + '"') >= 0) return resolve(true);
            if (tries >= 60) return resolve(false);
            setTimeout(check, 5000);
          });
      })();
    });
  }

  /* ── 網站設定 ── */
  function fillSettings() {
    $('s-course').value = site.courseUrl || '';
    $('s-booking').value = site.bookingUrl || '';
    $('s-kit').value = site.kitUrl || '';
    $('s-kittext').value = site.kitText || '';
    $('s-ig').value = site.igUrl || '';
    $('s-site').value = site.siteUrl || '';
    $('settings-msg').textContent = '';
  }
  $('settings-form').addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var m = $('settings-msg');
    var next = Object.assign({}, site, {
      courseUrl: $('s-course').value.trim(), bookingUrl: $('s-booking').value.trim(),
      kitUrl: $('s-kit').value.trim(), kitText: $('s-kittext').value.trim(),
      igUrl: $('s-ig').value.trim(), siteUrl: $('s-site').value.trim().replace(/\/?$/, '/')
    });
    var bad = ['courseUrl', 'bookingUrl', 'kitUrl', 'igUrl', 'siteUrl'].filter(function (k) { return next[k] && !/^https:\/\//i.test(next[k]); });
    if (bad.length) { m.className = 'msg err'; m.textContent = '網址要 https:// 開頭。'; return; }
    busy = true; $('settings-save').disabled = true; m.className = 'msg'; m.textContent = '儲存中…';
    commit([{ path: 'data/site.json', text: JSON.stringify(next, null, 2) }], '更新網站設定').then(function () {
      site = next; m.className = 'msg ok'; m.textContent = '存好了，約 1～2 分鐘後官網的按鈕會換成新連結。';
    }).catch(function (err) { m.className = 'msg err'; m.textContent = friendly(err); })
      .then(function () { busy = false; $('settings-save').disabled = false; });
  });

  $('rebuild-all').addEventListener('click', function () {
    if (busy) return;
    var m = $('settings-msg'), btn = this;
    var pubs = index.filter(function (p) { return p.status === 'published'; });
    if (!pubs.length) { m.className = 'msg'; m.textContent = '目前沒有已上架的文章。'; return; }
    busy = true; btn.disabled = true; m.className = 'msg'; m.textContent = '重新產生 ' + pubs.length + ' 篇文章頁中…';
    Promise.all(pubs.map(function (p) { return readJSON('data/posts/' + p.slug + '.json', null); })).then(function (posts) {
      var changes = posts.filter(Boolean).map(function (post) {
        return { path: 'articles/' + post.slug + '/index.html', text: SR.articlePage(post, site) };
      });
      changes.push({ path: 'sitemap.xml', text: SR.sitemap(index, site) });
      return commit(changes, '重新產生所有文章頁');
    }).then(function () {
      m.className = 'msg ok'; m.textContent = '完成，約 1～2 分鐘後官網更新。';
    }).catch(function (err) { m.className = 'msg err'; m.textContent = friendly(err); })
      .then(function () { busy = false; btn.disabled = false; });
  });

  /* ── 開場：記得鑰匙就自動登入 ── */
  $('login-repo').value = store.get('sr_repo') || DEFAULT_REPO;
  $('help-repo').textContent = ($('login-repo').value.split('/')[1] || 'soul-revelation');
  var saved = store.get('sr_token');
  if (saved) {
    $('login-btn').disabled = true; $('login-btn').textContent = '登入中…';
    login(saved, $('login-repo').value, !!(function () { try { return localStorage.getItem('sr_token'); } catch (e) { return null; } })())
      .catch(function (err) { store.del('sr_token'); token = null; showLogin(friendly(err)); });
  }

  /* 測試用（只在本機） */
  if (isLocal) {
    window.__srAdmin = {
      upload: function (blob, target) {
        var file = new File([blob], 'test.png', { type: blob.type || 'image/png' });
        if (target === 'body') {
          return handleUpload(file, document.querySelector('.toolbar [data-md="img"]')).then(function (p) { if (p) insert('![', '](' + p + ')', '圖片說明', true); return p; });
        }
        return handleUpload(file, $('cover-upload')).then(function (p) { if (p) { $('f-cover').value = p; updateCover(); } return p; });
      },
      state: function () { return { repo: repo, branch: branch, index: index, site: site, editing: editing }; }
    };
  }
})();
