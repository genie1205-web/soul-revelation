/* 靈魂顯影所官網｜文章頁產生器
   後台用它把一篇文章（標題、內文…）變成一個完整的靜態網頁，前台不需要它。
   這裡的頁首、頁尾要和 index.html、articles/index.html 保持一致。 */
(function (global) {
  'use strict';

  var CTA = {
    course: {
      title: '如果這篇說中了你',
      text: '《感知顯影線上課》陪你把說不出口的感受，一步一步顯影成作品，也讓作品慢慢變成能陪你走過低谷、也能養活你的資產。',
      button: '追蹤 IG，開課第一時間知道',  /* 還沒填課程網址時：帶去 IG */
      launchButton: '看課程內容',          /* 網站設定填了課程網址之後 */
      link: 'course'
    },
    kit: {
      title: '想先慢慢認識？',
      text: '',            /* 由網站設定的「免費資源說明」填入 */
      button: '免費領取',
      link: 'kit'
    },
    booking: {
      title: '想先聊聊你的狀況嗎？',
      text: '預約一段 20 分鐘的免費線上通話。我會聽你說說現在卡住的地方，一起看看顯影創作適不適合你。',
      button: '預約免費認識通話',
      link: 'booking'
    }
  };

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /* 圖片、連結路徑：網址開頭是 http(s)、/、#、mailto: 的照原樣，其餘當成「從網站根目錄算起」 */
  function withRoot(url, root) {
    url = String(url || '').trim();
    if (!url) return '';
    if (/^(https?:|mailto:|data:|blob:|\/|#)/i.test(url)) return url;
    return (root || '') + url;
  }

  function absUrl(url, siteUrl) {
    url = String(url || '').trim();
    if (!url) return '';
    if (/^https?:/i.test(url)) return url;
    var base = String(siteUrl || '').replace(/\/?$/, '/');
    return base + url.replace(/^\//, '');
  }

  /* ── 簡單的 Markdown：## 小標、### 小小標、**粗體**、*強調*、> 引言、- 清單、1. 清單、--- 分隔線、![說明](圖片)、[文字](連結) ── */
  function inline(text, root) {
    var s = esc(text);
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, function (m, alt, src) {
      return '<img src="' + esc(withRoot(src.replace(/&amp;/g, '&'), root)) + '" alt="' + alt + '" loading="lazy">';
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (m, label, href) {
      var raw = href.replace(/&amp;/g, '&');
      if (/^javascript:/i.test(raw)) return label;
      var ext = /^https?:/i.test(raw);
      return '<a href="' + esc(withRoot(raw, root)) + '"' + (ext ? ' target="_blank" rel="noopener"' : '') + '>' + label + '</a>';
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    return s;
  }

  function markdown(src, root) {
    var lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    var out = [], para = [], list = null, quote = [];
    function flushPara() {
      if (para.length) { out.push('<p>' + para.map(function (l) { return inline(l, root); }).join('<br>') + '</p>'); para = []; }
    }
    function flushList() {
      if (list) { out.push('<' + list.tag + '>' + list.items.map(function (i) { return '<li>' + inline(i, root) + '</li>'; }).join('') + '</' + list.tag + '>'); list = null; }
    }
    function flushQuote() {
      if (quote.length) {
        var inner = markdown(quote.join('\n'), root);
        out.push('<blockquote>' + inner + '</blockquote>'); quote = [];
      }
    }
    function flushAll() { flushPara(); flushList(); flushQuote(); }

    lines.forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      var m;
      if (/^>\s?/.test(line)) { flushPara(); flushList(); quote.push(line.replace(/^>\s?/, '')); return; }
      if (quote.length) flushQuote();
      if (!line.trim()) { flushPara(); flushList(); return; }
      if ((m = line.match(/^(#{2,3})\s+(.+)$/))) { flushAll(); var t = m[1].length === 2 ? 'h2' : 'h3'; out.push('<' + t + '>' + inline(m[2], root) + '</' + t + '>'); return; }
      if (/^#\s+/.test(line)) { flushAll(); out.push('<h2>' + inline(line.replace(/^#\s+/, ''), root) + '</h2>'); return; }
      if (/^(-{3,}|\*{3,}|—{2,})$/.test(line.trim())) { flushAll(); out.push('<hr>'); return; }
      if ((m = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/))) {
        flushAll();
        out.push('<figure><img src="' + esc(withRoot(m[2], root)) + '" alt="' + esc(m[1]) + '" loading="lazy">' + (m[1] ? '<figcaption>' + esc(m[1]) + '</figcaption>' : '') + '</figure>');
        return;
      }
      if ((m = line.match(/^\s*[-•]\s+(.+)$/))) { flushPara(); if (!list || list.tag !== 'ul') { flushList(); list = { tag: 'ul', items: [] }; } list.items.push(m[1]); return; }
      if ((m = line.match(/^\s*\d+[.、]\s+(.+)$/))) { flushPara(); if (!list || list.tag !== 'ol') { flushList(); list = { tag: 'ol', items: [] }; } list.items.push(m[1]); return; }
      flushList();
      para.push(line);
    });
    flushAll();
    return out.join('\n');
  }

  function plainText(md) {
    return String(md || '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[#>*`_-]/g, '')
      .replace(/\s+/g, '');
  }

  function readMinutes(md) {
    return Math.max(1, Math.round(plainText(md).length / 400));
  }

  function fmtDate(iso) {
    var m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '.' + m[2] + '.' + m[3] : '';
  }

  function header(root, current) {
    function cur(k) { return current === k ? ' aria-current="page"' : ''; }
    return '' +
'<a class="skip" href="#main">跳到主要內容</a>\n' +
'<header class="topbar">\n' +
'  <div class="wrap">\n' +
'    <a class="brand" href="' + (root || './') + '" aria-label="靈魂顯影所 首頁"><img src="' + root + 'assets/img/logo-light.png" alt="靈魂顯影所 SOUL REVELATION STUDIO" width="324" height="116"></a>\n' +
'    <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-nav">選單</button>\n' +
'    <nav class="nav" id="site-nav" aria-label="主要選單">\n' +
'      <a href="' + (root || './') + '"' + cur('home') + '>首頁</a>\n' +
'      <a href="' + root + 'articles/"' + cur('articles') + '>顯影手記</a>\n' +
'      <a href="' + root + '#about">關於 Genie</a>\n' +
'      <a href="' + root + '#booking" data-needs="booking" hidden>預約通話</a>\n' +
'      <a class="btn btn-gold btn-sm" href="' + root + '#course">認識線上課</a>\n' +
'    </nav>\n' +
'  </div>\n' +
'</header>\n';
  }

  function footer(root) {
    return '' +
'<footer class="footer">\n' +
'  <div class="wrap">\n' +
'    <div>\n' +
'      <img src="' + root + 'assets/img/logo-full-light.png" alt="靈魂顯影所 SOUL REVELATION STUDIO" width="107" height="124">\n' +
'      <p class="motto">透過顯影創作，活出自由與影響力，成為更完整的自己。</p>\n' +
'    </div>\n' +
'    <nav aria-label="頁尾選單">\n' +
'      <a href="' + root + 'articles/">顯影手記</a>\n' +
'      <a href="' + root + '#about">關於 Genie</a>\n' +
'      <a href="' + root + '#course">感知顯影線上課</a>\n' +
'      <a data-link="ig" href="#" target="_blank" rel="noopener">Instagram</a>\n' +
'    </nav>\n' +
'    <p class="copy">© <span data-year>2026</span> 靈魂顯影所 SOUL REVELATION STUDIO</p>\n' +
'  </div>\n' +
'</footer>\n';
  }

  /* 文末按鈕：課程還沒開（網站設定沒填課程網址）就先帶去 IG；前台的 site.js 也會依最新設定再換一次 */
  function ctaLink(cta, site, root) {
    var href = '#', text = cta.button, extra = '';
    if (cta.link === 'course') {
      extra = ' data-launch-text="' + esc(cta.launchButton) + '"';
      if (site.courseUrl) { href = withRoot(site.courseUrl, root); text = cta.launchButton; }
      else if (site.igUrl) { href = site.igUrl; }
    } else if (cta.link === 'kit' && site.kitUrl) { href = site.kitUrl; }
    else if (cta.link === 'booking' && site.bookingUrl) { href = site.bookingUrl; }
    var ext = /^https?:/i.test(href) ? ' target="_blank" rel="noopener"' : '';
    return '        <a class="btn btn-gold" data-link="' + cta.link + '"' + extra + ' href="' + esc(href) + '"' + ext + '>' + esc(text) + '</a>\n';
  }

  /* 一篇文章 → 完整網頁。opts.root：從這一頁回到網站根目錄的路徑（正式文章頁是 ../../） */
  function articlePage(post, site, opts) {
    opts = opts || {};
    var root = opts.root == null ? '../../' : opts.root;
    site = site || {};
    var siteUrl = String(site.siteUrl || '').replace(/\/?$/, '/');
    var url = siteUrl + 'articles/' + post.slug + '/';
    var cover = post.cover || 'assets/img/works/01-golden-bird.webp';
    var ogImage = absUrl(cover, siteUrl);
    var title = post.title + '｜靈魂顯影所';
    var desc = post.summary || '';
    var cta = CTA[post.cta] || null;
    var ld = {
      '@context': 'https://schema.org', '@type': 'Article', headline: post.title,
      description: desc, image: ogImage, datePublished: post.date, dateModified: post.updated || post.date,
      author: { '@type': 'Person', name: 'Genie' },
      publisher: { '@type': 'Organization', name: '靈魂顯影所 SOUL REVELATION STUDIO' },
      mainEntityOfPage: url
    };
    var coverSrc = opts.imageMap && opts.imageMap[cover] ? opts.imageMap[cover] : withRoot(cover, root);
    var bodyHtml = markdown(post.body, root);
    if (opts.imageMap) {
      Object.keys(opts.imageMap).forEach(function (p) {
        bodyHtml = bodyHtml.split('src="' + esc(withRoot(p, root)) + '"').join('src="' + opts.imageMap[p] + '"');
      });
    }

    var ctaHtml = '';
    if (cta) {
      ctaHtml =
'      <aside class="cta-box"' + (cta.link === 'kit' || cta.link === 'booking' ? ' data-needs="' + cta.link + '"' + (site[cta.link + 'Url'] ? '' : ' hidden') : '') + '>\n' +
'        <h2>' + esc(cta.title) + '</h2>\n' +
'        <p' + (cta.link === 'kit' ? ' data-text="kitText"' : '') + '>' + esc(cta.text) + '</p>\n' +
ctaLink(cta, site, root) +
'      </aside>\n';
    }

    return '<!doctype html>\n' +
'<html lang="zh-Hant-TW" data-root="' + root + '" data-page="article">\n' +
'<head>\n' +
'<meta charset="utf-8">\n' +
'<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
'<title>' + esc(title) + '</title>\n' +
'<meta name="description" content="' + esc(desc) + '">\n' +
'<meta name="sr-build" content="' + esc(post.updated || '') + '">\n' +
'<link rel="canonical" href="' + esc(url) + '">\n' +
'<meta property="og:type" content="article">\n' +
'<meta property="og:site_name" content="靈魂顯影所 SOUL REVELATION STUDIO">\n' +
'<meta property="og:title" content="' + esc(post.title) + '">\n' +
'<meta property="og:description" content="' + esc(desc) + '">\n' +
'<meta property="og:image" content="' + esc(ogImage) + '">\n' +
'<meta property="og:url" content="' + esc(url) + '">\n' +
'<meta name="twitter:card" content="summary_large_image">\n' +
'<link rel="icon" type="image/png" href="' + root + 'assets/img/favicon.png">\n' +
'<link rel="preconnect" href="https://fonts.googleapis.com">\n' +
'<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
'<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@400;500;700&family=Noto+Serif+TC:wght@500;700;900&display=swap" rel="stylesheet">\n' +
'<link rel="stylesheet" href="' + root + 'assets/css/site.css">\n' +
'<script type="application/ld+json">' + JSON.stringify(ld).replace(/</g, '\\u003c') + '</script>\n' +
'</head>\n' +
'<body>\n' +
header(root, 'articles') +
'<main id="main">\n' +
'  <article>\n' +
'    <div class="wrap narrow article-head fade">\n' +
'      <p class="crumb"><a href="' + root + 'articles/">顯影手記</a>' + (post.category && post.category !== '顯影手記' ? ' ／ ' + esc(post.category) : '') + '</p>\n' +
'      <h1>' + esc(post.title) + '</h1>\n' +
(desc ? '      <p class="summary">' + esc(desc) + '</p>\n' : '') +
'      <p class="meta">' + fmtDate(post.date) + '　·　約 ' + readMinutes(post.body) + ' 分鐘　·　文／Genie</p>\n' +
'    </div>\n' +
'    <div class="wrap">\n' +
'      <figure class="frame article-cover fade d2"><img src="' + esc(coverSrc) + '" alt="' + esc(post.coverAlt || post.title) + '"></figure>\n' +
'    </div>\n' +
'    <div class="wrap narrow">\n' +
'      <div class="prose">\n' + bodyHtml + '\n      </div>\n' +
(post.quote ? '      <div class="healing"><p class="label">療癒金句</p><p>' + esc(post.quote) + '</p></div>\n' : '') +
'      <div class="share"><span>覺得有人需要這篇？</span><button class="btn btn-ghost btn-sm" type="button" data-copy-link>複製文章連結</button></div>\n' +
'      <div class="author">\n' +
'        <img src="' + root + 'assets/img/mark-light.png" alt="靈魂顯影所圖騰" width="74" height="74">\n' +
'        <div><h3>寫這篇的人｜Genie</h3><p>靈魂顯影所的顯影師。我幫高敏感的人，把說不出口的內耗，顯影成看得見的畫。<a href="' + root + '#about">認識我</a></p></div>\n' +
'      </div>\n' +
ctaHtml +
'    </div>\n' +
'  </article>\n' +
'  <section class="related" data-related data-slug="' + esc(post.slug) + '" data-cat="' + esc(post.category || '') + '" hidden>\n' +
'    <div class="wrap">\n' +
'      <h2>再讀一篇</h2>\n' +
'      <div class="ink-line"></div>\n' +
'      <div class="posts" data-posts></div>\n' +
'    </div>\n' +
'  </section>\n' +
'</main>\n' +
footer(root) +
'<script src="' + root + 'assets/js/site.js"></script>\n' +
'</body>\n' +
'</html>\n';
  }

  function sitemap(index, site) {
    var base = String(site.siteUrl || '').replace(/\/?$/, '/');
    var urls = [
      { loc: base, lastmod: '' },
      { loc: base + 'articles/', lastmod: '' }
    ];
    (index || []).filter(function (p) { return p.status === 'published'; }).forEach(function (p) {
      urls.push({ loc: base + 'articles/' + p.slug + '/', lastmod: String(p.updated || p.date || '').slice(0, 10) });
    });
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      urls.map(function (u) {
        return '  <url><loc>' + esc(u.loc) + '</loc>' + (u.lastmod ? '<lastmod>' + esc(u.lastmod) + '</lastmod>' : '') + '</url>';
      }).join('\n') + '\n</urlset>\n';
  }

  global.SR = {
    CTA: CTA, esc: esc, withRoot: withRoot, absUrl: absUrl, markdown: markdown,
    readMinutes: readMinutes, fmtDate: fmtDate, header: header, footer: footer,
    articlePage: articlePage, sitemap: sitemap
  };
})(window);
