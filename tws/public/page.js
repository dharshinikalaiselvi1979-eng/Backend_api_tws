(function () {
  var T = window.TWS, h = T.h, $ = function (s) { return document.querySelector(s); };
  var TSL = { awaiting_id: 'Action needed: add your Customer ID', pending: 'Waiting for approval', active: 'Indicator active', rejected: 'Action needed: check your Customer ID', revoked: 'Access removed' };
  var path = location.pathname, qs = new URLSearchParams(location.search);
  function fill(sel, list, fn) { var g = $(sel); if (!g) return; g.textContent = ''; list.forEach(function (p) { g.appendChild(fn(p)); }); }
  function setDays() { fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) { document.querySelectorAll('.refund-days').forEach(function (e) { e.textContent = c.refundDays; }); }).catch(function () {}); }
  function status(el, text, ok) { el.textContent = text; el.className = (el.className.replace(/ (ok|bad)/g, '')) + (ok === undefined ? '' : ok ? ' ok' : ' bad'); }
  function fmtSubDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) + ' UTC';
  }
  function subStatusOf(o, it) {
    var st = o && o.status;
    var from = (it && it.subscriptionFromDate) || (o && o.subscriptionFromDate) || null;
    var to = (it && it.subscriptionToDate) || (o && o.subscriptionToDate) || null;
    if (st === 'refunded') return { status: 'refunded', label: 'Refunded', chipClass: 'bad', from: from, to: to, active: false };
    if (st !== 'paid' && st !== 'refund_requested') return { status: 'none', label: st ? st.replace('_', ' ') : 'Pending', chipClass: '', from: null, to: null, active: false };
    if (from && to) {
      var fromMs = Date.parse(from), toMs = Date.parse(to), nowMs = Date.now();
      if (!isNaN(fromMs) && !isNaN(toMs)) {
        if (nowMs >= toMs) return { status: 'expired', label: 'Expired', chipClass: 'hot', from: from, to: to, active: false };
        if (nowMs < fromMs) return { status: 'pending', label: 'Scheduled', chipClass: '', from: from, to: to, active: false };
        return { status: 'active', label: st === 'refund_requested' ? 'Active (refund pending)' : 'Active', chipClass: 'ok', from: from, to: to, active: true };
      }
    }
    return { status: 'none', label: st === 'refund_requested' ? 'Refund requested' : 'Paid', chipClass: 'ok', from: from, to: to, active: true };
  }
  function remainingPeriodLabel(info) {
    if (!info) return '—';
    if (info.status === 'refunded') return 'Access revoked';
    if (info.status === 'expired') return info.to ? 'Ended ' + fmtSubDate(info.to) : 'Expired';
    if (info.status === 'active' && info.to) {
      var ms = Date.parse(info.to) - Date.now();
      if (!isNaN(ms) && ms > 0) {
        var days = Math.max(1, Math.ceil(ms / 86400000));
        return days === 1 ? '1 day remaining' : days + ' days remaining';
      }
    }
    return '—';
  }
  function subPanel(o, sid, opts) {
    var info = subStatusOf(o);
    var items = Array.isArray(o.items) ? o.items : [];
    var rows = items.map(function (it) {
      var iSub = subStatusOf(o, it);
      var canDl = o.token && iSub.active && !(o.ts && o.ts.status !== 'active');
      var qty = Number(it.quantity || 1);
      var dateNote = (iSub.from && iSub.to)
        ? ('Qty ' + qty + ' (' + qty + (qty === 1 ? ' month' : ' months') + ') · ' + fmtSubDate(iSub.from) + ' → ' + fmtSubDate(iSub.to) + ' · ' + remainingPeriodLabel(iSub))
        : 'Payment confirmed';
      var rightEl = canDl
        ? h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' })
        : h('span', { class: 'dash-chip ' + iSub.chipClass, text: iSub.status === 'expired' ? 'Expired' : iSub.status === 'refunded' ? 'Refunded' : 'Unavailable' });
      return h('div', { class: 'sub-item-row' },
        h('div', {},
          h('strong', { text: it.name + (qty > 1 ? ' × ' + qty : '') }),
          h('div', { class: 'note', text: dateNote })),
        rightEl);
    });
    return h('div', { class: 'sub-card' },
      h('div', { class: 'dash-oh' },
        h('strong', { text: 'Subscription details' }),
        h('div', { class: 'dash-or' },
          h('span', { class: 'dash-chip ' + info.chipClass, text: info.label }),
          opts && opts.showOrderLink ? h('a', { class: 'btn-sm ghost', href: '/success.html?session_id=' + encodeURIComponent(sid), text: 'Open order' }) : null)),
      h('div', { class: 'sub-grid' },
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription start' }), h('div', { class: 'v', text: fmtSubDate(info.from) })),
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription end' }), h('div', { class: 'v', text: fmtSubDate(info.to) })),
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Status' }), h('div', { class: 'v', text: info.label }))),
      rows.length ? h('div', { style: 'margin-top:12px' }, rows) : null);
  }

  function bindForm(f, kind, ids, okText) {
    if (!f) return;
    var msg = f.querySelector('.msg') || $('#formStatusNotice');
    f.addEventListener('submit', function (e) {
      e.preventDefault(); var b = f.querySelector('button[type=submit]'); b.disabled = true;
      var d = { kind: kind, name: $(ids.name).value, email: $(ids.email).value, message: $(ids.message).value, website: (f.querySelector('.hp') || {}).value || '' };
      T.post('/api/inbox', d).then(function () { f.reset(); status(msg, okText, true); }).catch(function (er) { status(msg, er.message, false); }).then(function () { b.disabled = false; });
    });
  }
  bindForm($('#liveForm'), 'live', { name: '#userName', email: '#userEmail', message: '#userReason' }, 'Thank you. You are on the list, and we sent you a confirmation email.');
  bindForm($('#contactForm'), 'contact', { name: '#cName', email: '#cEmail', message: '#cMessage' }, 'Thank you. We received your message and sent you a confirmation.');
  var lf = $('#lookupForm');
  if (lf) {
    var savedOrders = []; try { savedOrders = JSON.parse(localStorage.getItem('tws_orders') || '[]'); } catch (e) {}
    if (!savedOrders.length && !document.getElementById('findEmptyBox')) {
      var findEmpty = h('div', { id: 'findEmptyBox', class: 'panel empty-state', style: 'margin-top:20px;' },
        h('h3', { text: 'No orders on this device' }),
        h('p', { class: 'empty-desc', text: 'Haven’t purchased yet? Explore our complete catalogue of trading guides and indicators.' }),
        h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })
      );
      if (lf.parentNode) lf.parentNode.appendChild(findEmpty);
    }
    lf.addEventListener('submit', function (e) {
      e.preventDefault(); var m = lf.querySelector('.msg'), b = lf.querySelector('button[type=submit]');
      if (b) b.disabled = true;
      T.post('/api/lookup', { email: $('#lEmail').value })
        .then(function () { status(m, 'If we found orders for that email, we sent you a link. It works for 30 minutes.', true); })
        .catch(function (er) { status(m, er.message, false); })
        .then(function () { if (b) b.disabled = false; });
    });
  }


  // live session block on the home page: date and time come from the admin
  function liveSection() {
    var sec = $('#live'); if (!sec) return;
    var pill = sec.querySelector('.offline-pill'), title = sec.querySelector('.live-title'), desc = sec.querySelector('.live-desc'), btn = sec.querySelector('.btn-submit-live'), note = $('#formStatusNotice');
    var defDesc = desc ? desc.textContent : '', meta = h('p', { class: 'note', style: 'margin-top:14px;font-weight:600' }); if (desc) desc.parentNode.insertBefore(meta, desc.nextSibling);
    function left(ms) { var m = Math.floor(ms / 60000), dd = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60; return dd ? dd + 'd ' + hh + 'h' : hh ? hh + 'h ' + mm + 'm' : Math.max(1, mm) + 'm'; }
    function paint(d) {
      var s = d.session, st = d.state, pt = pill && pill.querySelector('span:last-child'), dot = pill && pill.querySelector('.offline-dot');
      if (pt) pt.textContent = st === 'live' ? 'Live now' : st === 'scheduled' ? 'Scheduled' : 'Currently offline';
      if (dot) dot.style.background = st === 'none' ? '' : '#22c55e';
      var accent = 'date to be announced';
      if (st === 'live') accent = 'happening now';
      if (st === 'scheduled') accent = new Date(s.start).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
      if (title) { title.textContent = ''; title.appendChild(document.createTextNode(s && s.title ? s.title + ':' : 'Next live session:')); title.appendChild(h('br')); title.appendChild(h('span', { class: 'blue-accent', text: accent })); }
      if (desc) desc.textContent = s && s.description ? s.description : (st === 'none' ? 'No session is scheduled right now. Leave your details and we will email you as soon as the next one is set.' : defDesc);
      var bits = []; if (st === 'scheduled') bits.push('Starts in ' + left(new Date(s.start) - new Date())); if (s && s.capacity) bits.push(s.spotsLeft > 0 ? s.spotsLeft + ' of ' + s.capacity + ' spots left' : 'Fully booked');
      meta.textContent = bits.join(' · '); meta.hidden = !bits.length;
      var closed = s && !s.open; if (btn) { btn.disabled = !!closed; var sp = btn.querySelector('span'); if (sp) sp.textContent = st === 'none' ? '🔔 Notify me' : '📅 Reserve my spot'; }
      if (note && !/ (ok|bad)/.test(note.className)) note.textContent = closed ? (s.spotsLeft === 0 ? 'This session is fully booked.' : 'Registration for this session is closed.') : 'No spam. We only email you the session details.';
    }
    function load() { fetch('/api/live').then(function (r) { return r.json(); }).then(paint).catch(function () {}); }
    load(); setInterval(load, 60000);
  }
  liveSection();

  // product grids with category filters
  function shopGrid(gridSel, filterSel, withSearch) {
    T.products().then(function (all) {
      var cat = qs.get('cat') || 'all', q = '', box = $(filterSel), kind = 'all';
      var cats = ['all'].concat(all.map(function (p) { return p.category; }).filter(function (c, i, a) { return a.indexOf(c) === i; }));
      function show() {
        var l = all.filter(function (p) {
          return (cat === 'all' || p.category.toLowerCase() === cat.toLowerCase())
            && (kind === 'all' || (kind === 'indicator' && p.tradestation) || (kind === 'guide' && !p.tradestation))
            && (p.name + ' ' + p.tagline + ' ' + p.category).toLowerCase().indexOf(q) > -1;
        });
        fill(gridSel, l, T.pcard); var e = $('#empty'); if (e) e.hidden = l.length > 0;
      }
      if (box) {
        // Type filter row (All / Guides / Indicators) — TO-DO 3
        var kindRow = document.createElement('div'); kindRow.className = 'filter-tabs';
        [['all', 'All'], ['guide', 'Guides'], ['indicator', 'Indicators']].forEach(function (k) {
          kindRow.appendChild(h('button', { class: 'filter-btn' + (kind === k[0] ? ' active' : ''), text: k[1], onclick: function (e) {
            kind = k[0]; kindRow.querySelectorAll('.filter-btn').forEach(function (x) { x.classList.toggle('active', x === e.currentTarget); }); show();
          } }));
        });
        box.parentNode.insertBefore(kindRow, box);
        // Category filter row
        cats.forEach(function (c) { box.appendChild(h('button', { class: 'filter-btn' + (c.toLowerCase() === cat.toLowerCase() ? ' active' : ''), text: c === 'all' ? 'All Categories' : c, onclick: function (e) {
          cat = c; box.querySelectorAll('.filter-btn').forEach(function (x) { x.classList.toggle('active', x === e.currentTarget); }); show(); } })); });
      }
      if (withSearch) { var s = $('#q'); if (s) s.addEventListener('input', function (e) { q = e.target.value.toLowerCase().trim(); show(); }); }
      show();
      document.querySelectorAll('.count').forEach(function (e) { e.textContent = all.length; });
      var topics = $('#topics');
      if (topics) { var cc = {}; all.forEach(function (p) { cc[p.category] = (cc[p.category] || 0) + 1; }); Object.keys(cc).forEach(function (c) { topics.appendChild(h('div', { class: 'tp-item' }, h('span', { class: 'tp-name', text: c }), h('span', { class: 'tp-sales', text: cc[c] + (cc[c] > 1 ? ' guides' : ' guide') }))); }); }
      // Trust signal — TO-DO 1: show aggregate rating below the grid
      fetch('/api/reviews').then(function (r) { return r.json(); }).then(function (rv) {
        var el = $(gridSel.replace('#', '#') === gridSel ? gridSel : gridSel);
        var sig = document.getElementById('reviewSignal'), lk = document.getElementById('reviewLink');
        if (!sig || !rv.count) return;
        if (lk) lk.textContent = '\u2605 ' + rv.average.toFixed(1) + ' (' + rv.count + (rv.count === 1 ? ' review' : ' reviews') + ')';
        sig.hidden = false;
      }).catch(function () {});
    });
  }
  if (path === '/' || path === '/index.html') { shopGrid('#productGrid', '#filters', false); fetch('/api/posts').then(function (r) { return r.json(); }).then(function (a) { fill('#posts', a.slice(0, 3), T.postcard); }); }
  if (path === '/products' || path === '/shop' || path === '/shop.html') shopGrid('#grid', '#filters', true);

  // product page
  if (path.indexOf('/p/') === 0) T.products().then(function (all) {
    var id = decodeURIComponent(path.slice(3)), w = $('#pwrap');
    var p = all.filter(function (x) { return x.id === id || x.alias === id; })[0]; w.textContent = '';
    if (!p) return w.appendChild(h('p', { text: 'Product not found. It may have been removed.' }, ' ', h('a', { class: 'link', href: '/products', text: 'Browse all products.' })));
    var msg = h('p', { class: 'msg', role: 'alert' }), buy = h('button', { class: 'btn-primary btn-wide', style: 'border:0;cursor:pointer;width:100%;justify-content:center', text: 'Buy now', onclick: function () { T.checkout([{ id: p.id, quantity: 1 }], buy, msg); } });

    // Optional screenshot gallery (Task 2a)
    var mediaEl;
    if (p.images && Array.isArray(p.images) && p.images.length > 0) {
      var currentIdx = 0;
      var mainImg = h('img', { src: p.images[0], alt: p.name, class: 'gallery-main-img' });
      var mainWrap = h('div', { class: 'gallery-main' }, mainImg);
      var thumbs = p.images.map(function (src, idx) {
        return h('button', {
          type: 'button',
          class: 'gallery-thumb' + (idx === 0 ? ' active' : ''),
          'aria-label': 'View image ' + (idx + 1),
          onclick: function () { setIdx(idx); }
        }, h('img', { src: src, alt: '' }));
      });
      function setIdx(idx) {
        if (idx < 0) idx = 0;
        if (idx >= p.images.length) idx = p.images.length - 1;
        currentIdx = idx;
        mainImg.src = p.images[currentIdx];
        thumbs.forEach(function (btn, i) {
          btn.classList.toggle('active', i === currentIdx);
          if (i === currentIdx && btn.scrollIntoView) {
            btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
          }
        });
      }
      var startX = 0;
      mainWrap.addEventListener('touchstart', function (e) {
        if (e.changedTouches && e.changedTouches[0]) startX = e.changedTouches[0].screenX;
      }, { passive: true });
      mainWrap.addEventListener('touchend', function (e) {
        if (!e.changedTouches || !e.changedTouches[0]) return;
        var diff = e.changedTouches[0].screenX - startX;
        if (diff < -40) setIdx(currentIdx + 1);
        else if (diff > 40) setIdx(currentIdx - 1);
      }, { passive: true });
      var thumbsBar = h('div', { class: 'gallery-thumbs', role: 'tablist', 'aria-label': 'Thumbnails' });
      thumbs.forEach(function (t) { thumbsBar.appendChild(t); });
      mediaEl = h('div', { class: 'gallery-container' }, mainWrap, thumbsBar);
    } else {
      mediaEl = h('div', { class: 'img' }, h('img', { src: p.image, alt: p.name }));
    }

    w.appendChild(h('div', {}, mediaEl,
      h('p', { style: 'margin-top:22px' }, h('span', { class: 'category-pill ' + p.category, text: p.category })),
      h('h1', { style: 'font-size:clamp(2rem,4.6vw,3.1rem);line-height:1.1;letter-spacing:-.03em;margin:12px 0', text: p.name }), h('p', { class: 'lead', text: p.description }),
      h('h3', { style: 'margin-top:26px', text: 'Inside the guide' }), h('ul', { class: 'checks' }, p.features.map(function (f) { return h('li', { text: f }); })),
      h('p', { class: 'note', text: 'Educational use only. Trading involves substantial risk of loss. This is not financial advice.' })));

    // Short trust line next to Buy / Add to cart (Task 2b)
    var trustLine = h('p', { class: 'note trust-line' },
      'Secure payment by Stripe · ',
      h('span', { class: 'refund-days', text: '14' }),
      '-day refund · One licence per user'
    );

    var aside = h('aside', { class: 'panel order-box', 'aria-label': 'Order' }, h('p', { class: 'big', text: T.money(p.price) }),
      h('p', { class: 'note', style: 'margin:4px 0 16px', text: p.format + ' · instant download and licence key after payment' }), buy,
      h('p', { style: 'margin-top:10px' }, h('button', { class: 'btn-glass', style: 'width:100%;justify-content:center;cursor:pointer', onclick: function () { T.add(p.id); } }, T.svg(T.ICON.cart(15)), h('span', { text: 'Add to Cart' }))),
      trustLine, msg);
    aside.appendChild(h('h4', { text: "What's included" }));
    aside.appendChild(h('ul', {}, (p.features || [p.description]).map(function (f) { return h('li', { text: f }); })));
    aside.appendChild(h('p', { class: 'note' }, 'Full refund within ', h('span', { class: 'refund-days', text: '14' }), ' days. Secure checkout by Stripe.'));
    w.appendChild(aside);
    document.title = p.name + ' | Trader WorkStation'; setDays();

    // Mobile sticky bottom bar (Task 2c)
    var stickyBuy = h('button', { class: 'btn-primary btn-sm', style: 'border:0;cursor:pointer;white-space:nowrap;padding:8px 16px', text: 'Buy now', onclick: function () { T.checkout([{ id: p.id, quantity: 1 }], stickyBuy, msg); } });
    var stickyBar = h('div', { class: 'product-sticky-bar', id: 'productStickyBar', 'aria-hidden': 'true' },
      h('div', { class: 'sticky-bar-info' },
        h('div', { class: 'sticky-bar-price', text: T.money(p.price) }),
        h('div', { class: 'sticky-bar-name', text: p.name })
      ),
      stickyBuy
    );
    document.body.appendChild(stickyBar);

    if ('IntersectionObserver' in window) {
      var obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          var isOut = !e.isIntersecting;
          stickyBar.classList.toggle('visible', isOut);
          stickyBar.setAttribute('aria-hidden', String(!isOut));
          var fab = document.querySelector('.ai-fab');
          if (fab && window.innerWidth <= 700) {
            fab.style.bottom = isOut ? '76px' : '';
          }
        });
      }, { threshold: 0.1 });
      obs.observe(buy);
    }

    // Trust signal on product page — TO-DO 1
    fetch('/api/reviews').then(function (r) { return r.json(); }).then(function (rv) {
      if (!rv.count) return;
      var txt = h('p', { class: 'note' }, h('a', { class: 'link', href: '/reviews.html', text: '\u2605 ' + rv.average.toFixed(1) + ' (' + rv.count + (rv.count === 1 ? ' review' : ' reviews') + ')' }));
      var ob = w.querySelector('.order-box'); if (ob) ob.insertBefore(txt, ob.firstChild);
    }).catch(function () {});
    fill('#grid', all.filter(function (x) { return x.id !== p.id; }).slice(0, 4), T.pcard);
  });

  // blog list + article
  if (path === '/blog') fetch('/api/posts').then(function (r) { return r.json(); }).then(function (a) { fill('#posts', a, T.postcard); });
  if (path.indexOf('/blog/') === 0) fetch('/api/posts/' + encodeURIComponent(path.slice(6))).then(function (r) { return r.json(); }).then(function (p) {
    var box = $('#article'); box.textContent = '';
    if (p.error) return box.appendChild(h('p', { text: 'That article does not exist. ' }, h('a', { class: 'link', href: '/blog', text: 'Browse all articles.' })));
    document.title = p.title + ' | Trader WorkStation';
    box.appendChild(h('p', {}, h('a', { class: 'link', href: '/blog', text: '← All articles' })));
    box.appendChild(h('div', {}, h('span', { class: 'blog-tag', text: p.category }), ' ', h('span', { class: 'note', text: p.readMin + ' min read · ' + new Date(p.date).toLocaleDateString() })));
    box.appendChild(h('h1', { text: p.title })); box.appendChild(h('div', { class: 'hero-img' }, h('img', { src: p.image, alt: '' })));
    p.body.split(/\n\s*\n/).forEach(function (blk) { blk = blk.trim(); if (!blk) return; box.appendChild(/^## /.test(blk) ? h('h2', { text: blk.slice(3) }) : h('p', { text: blk })); });
    box.appendChild(h('p', { class: 'note', text: 'Educational use only. Not financial advice. Trading involves substantial risk of loss.' }));
  });

  // strategies: list, home teaser and detail
  function article(box, body) { body.split(/\n\s*\n/).forEach(function (blk) { blk = blk.trim(); if (!blk) return; box.appendChild(/^## /.test(blk) ? h('h2', { text: blk.slice(3) }) : h('p', { text: blk })); }); }
  if (path === '/strategies') fetch('/api/strategies').then(function (r) { return r.json(); }).then(function (a) { fill('#strats', a, T.stratcard); $('#empty').hidden = a.length > 0; });
  if (path === '/' || path === '/index.html') fetch('/api/strategies').then(function (r) { return r.json(); }).then(function (a) { if (a.length) { var s = $('#strategies'); if (s) { s.hidden = false; fill('#strats', a.slice(0, 3), T.stratcard); } } });
  if (path.indexOf('/strategies/') === 0) fetch('/api/strategies/' + encodeURIComponent(path.slice(12))).then(function (r) { return r.json(); }).then(function (s) {
    var box = $('#strategy'); box.textContent = '';
    if (s.error) return box.appendChild(h('p', { text: 'That strategy does not exist.' }));
    document.title = s.title + ' | Trader WorkStation';
    box.appendChild(h('p', {}, h('a', { class: 'link', href: '/strategies', text: '← All strategies' })));
    box.appendChild(h('div', {}, h('span', { class: 'blog-tag', text: s.category }), ' ', h('span', { class: 'note', text: new Date(s.date).toLocaleDateString() })));
    box.appendChild(h('h1', { text: s.title }));
    if (s.summary) box.appendChild(h('p', { class: 'lead', text: s.summary }));
    var f = s.files;
    if (f.video) {
      var v = h('video', { controls: 'controls', preload: 'metadata', playsinline: 'playsinline', style: 'width:100%;border-radius:18px;background:#000;margin:18px 0 6px' }, h('source', { src: f.video.url, type: f.video.mime }),
        f.captions ? h('track', { kind: 'captions', srclang: 'en', label: 'English', src: f.captions.url, default: 'default' }) : null, 'Your browser cannot play this video.');
      box.appendChild(v); box.appendChild(h('p', { class: 'note', text: f.captions ? 'English captions are on. Use the video player controls to turn them off.' : 'This video has no captions yet. The full text is below.' }));
    }
    if (f.audio) {
      box.appendChild(h('div', { class: 'panel', style: 'margin:16px 0' }, h('strong', { text: s.aiAudio ? 'Audio narration (AI-generated voice)' : 'Audio narration' }),
        h('audio', { controls: 'controls', preload: 'none', src: f.audio.url, style: 'width:100%;margin-top:10px' })));
    } else if ('speechSynthesis' in window && s.body) {
      var speaking = false, lb = h('button', { class: 'btn-sm', style: 'cursor:pointer', text: 'Listen' }), sb = h('button', { class: 'btn-sm ghost', style: 'cursor:pointer', text: 'Stop' });
      lb.addEventListener('click', function () {
        if (!speaking) { var u = new SpeechSynthesisUtterance(s.title + '. ' + s.body.replace(/^## /gm, '')); u.lang = 'en-US'; u.onend = function () { speaking = false; lb.textContent = 'Listen'; }; speechSynthesis.cancel(); speechSynthesis.speak(u); speaking = true; lb.textContent = 'Pause'; }
        else if (speechSynthesis.paused) { speechSynthesis.resume(); lb.textContent = 'Pause'; } else { speechSynthesis.pause(); lb.textContent = 'Resume'; }
      });
      sb.addEventListener('click', function () { speechSynthesis.cancel(); speaking = false; lb.textContent = 'Listen'; });
      window.addEventListener('beforeunload', function () { speechSynthesis.cancel(); });
      box.appendChild(h('div', { class: 'panel', style: 'margin:16px 0' }, h('strong', { text: 'Listen to this strategy' }), h('p', { class: 'note', style: 'margin:4px 0 12px', text: 'Read aloud by your browser’s built-in voice.' }), h('div', { style: 'display:flex;gap:10px' }, lb, sb)));
    }
    if (f.pdf) box.appendChild(h('div', { class: 'panel', style: 'margin:16px 0;display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap' },
      h('div', {}, h('strong', { text: 'PDF: ' + f.pdf.name }), h('div', { class: 'note', text: (f.pdf.size / 1048576).toFixed(1) + ' MB' })),
      h('div', { style: 'display:flex;gap:10px' }, h('a', { class: 'btn-sm ghost', href: f.pdf.url, target: '_blank', rel: 'noopener', text: 'Open PDF' }), h('a', { class: 'btn-sm', href: f.pdf.url + '?download=1', text: 'Download PDF' }))));
    if (s.body) { box.appendChild(h('h2', { text: f.video ? 'Transcript and notes' : 'Full text' })); article(box, s.body); }
    box.appendChild(h('p', { class: 'note', text: 'Educational use only. Not financial advice. Trading involves substantial risk of loss.' }));
  });

  // TradeStation Customer ID step (only for indicator products)
  var tsT = null, tsN = 0;
  function fdate(d) { return d ? new Date(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''; }
  var tsPanel = function (o, sid, refresh) {
    var L = o.ts, st = L.status, editing = false, wrap = h('div', { class: 'tsbox' }), uid = 'ts' + (++tsN);
    // progress tracker: Order placed > Customer ID entered > Verified > Pack sent > Downloaded > Review
    var tracker = function () {
      var rows = [
        ['Order placed', L.placed_at || o.paid_at || true],
        ['Customer ID entered', (st === 'pending' || st === 'active') ? (L.id_at || true) : (L.id_at && st !== 'awaiting_id' && st !== 'rejected' ? L.id_at : null)],
        ['Verified', (st === 'active') ? (L.verified_at || true) : (L.verified_at || null)],
        ['Pack sent to your email', L.sent_at],
        ['Downloaded', L.downloaded_at],
        ['Review (optional)', o.reviewed ? 'done' : null]
      ];
      var first = -1;
      rows.forEach(function (r, i) { if (!r[1] && first < 0) first = i; });
      return h('ol', { class: 'steps', 'aria-label': 'Order progress' }, rows.map(function (r, i) {
        var done = !!r[1], now = (i === first && !o.reviewed), extra = null;
        if (i === 5) extra = o.reviewed ? h('span', { class: 'when', text: 'Thank you!' }) : h('a', { class: 'link', href: '/reviews.html?session_id=' + encodeURIComponent(sid), text: 'Write a review' });
        else if (done && typeof r[1] !== 'boolean') extra = h('span', { class: 'when', text: fdate(r[1]) });
        else if (i === 3 && L.verified_at && L.pack_error) extra = h('span', { class: 'when warn', text: 'We will send it shortly' });
        return h('li', { class: done ? 'done' : now ? 'now' : '', 'aria-current': now ? 'step' : null },
          h('span', { class: 'dot', text: done ? '✓' : String(i + 1) }),
          h('span', { class: 'lbl', text: r[0] }), extra);
      }));
    };

    // Plain-language status messages under tracker (Task 3b) and ONE primary button (Task 3a)
    var statusBox = function () {
      var title = '', desc = '', btnText = '', btnAction = null, btnHref = null;
      if (st === 'awaiting_id' || st === 'rejected') {
        title = st === 'rejected' ? 'Customer ID needs correction' : 'Waiting for Customer ID';
        desc = st === 'rejected' ? (L.note || 'We could not confirm that number. Please check it and send it again.') : 'Enter your TradeStation Customer ID so we can verify and lock the indicator to your account.';
        btnText = 'Enter your Customer ID';
        btnAction = function () {
          var inp = document.getElementById(uid + 'a');
          if (inp) { inp.scrollIntoView({ behavior: 'smooth', block: 'center' }); inp.focus(); }
        };
      } else if (st === 'pending') {
        title = 'Waiting for verification (usually within one business day)';
        desc = 'Customer ID ' + (L.id || '') + ' submitted. We verify your account number and prepare your custom indicator pack.';
        btnText = 'Check status';
        btnAction = function () { refresh(); };
      } else if (st === 'active') {
        if (!L.downloaded_at) {
          title = 'Verified and pack sent';
          desc = L.sent_at ? 'Your indicator pack was emailed to ' + (L.delivery_email || o.email) + '. You can also download it right now.' : 'Licensed to TradeStation Customer ID ' + L.id + '. Download your files below.';
          btnText = 'Download indicator pack';
          var dlItem = o.items && o.items[0];
          btnHref = dlItem ? '/download/' + o.token + '/' + dlItem.id : '#';
        } else {
          title = 'Done';
          desc = 'Your indicator is verified, downloaded, and ready on TradeStation (Customer ID ' + L.id + ').';
          btnText = o.reviewed ? 'Browse products' : 'Write a review';
          btnHref = o.reviewed ? '/products' : '/reviews.html?session_id=' + encodeURIComponent(sid);
        }
      } else if (st === 'revoked') {
        title = 'Access removed';
        desc = 'Your access to this indicator was removed. Contact support if you think this is a mistake.';
        btnText = 'Contact support';
        btnHref = '/contact.html';
      }

      var b = btnHref ? h('a', { class: 'btn-primary btn-sm tracker-action-btn', href: btnHref, text: btnText })
                      : h('button', { class: 'btn-primary btn-sm tracker-action-btn', type: 'button', text: btnText, onclick: btnAction });

      return h('div', { class: 'tracker-status-box' },
        h('div', { class: 'tracker-status-title' }, h('span', { class: 'dot' }), h('span', { text: title })),
        h('p', { class: 'tracker-status-desc', text: desc }),
        b
      );
    };

    var draw2 = function () {
      wrap.textContent = ''; clearTimeout(tsT);
      if (st === 'revoked') {
        wrap.appendChild(h('h3', { text: 'Access removed' }));
        wrap.appendChild(tracker());
        wrap.appendChild(statusBox());
        return;
      }
      if (st === 'active') {
        wrap.appendChild(h('h3', { text: 'Verified. Your indicator is ready' }));
        wrap.appendChild(tracker());
        wrap.appendChild(statusBox());
        if (!L.sent_at || !L.downloaded_at) tsT = setTimeout(refresh, 20000);
        return;
      }
      if (st === 'pending' && !editing) {
        wrap.appendChild(h('h3', { text: 'Thanks! We are checking your Customer ID' }));
        wrap.appendChild(tracker());
        wrap.appendChild(statusBox());
        wrap.appendChild(h('button', { class: 'btn-sm ghost', style: 'cursor:pointer;margin-top:10px', text: 'Wrong number? Edit it', onclick: function () { editing = true; draw2(); } }));
        tsT = setTimeout(refresh, 15000); return;
      }
      wrap.appendChild(h('h3', { text: st === 'rejected' ? 'Please check your Customer ID' : 'Last step: add your TradeStation Customer ID' }));
      wrap.appendChild(tracker());
      wrap.appendChild(statusBox());
      var a = h('input', { id: uid + 'a', class: 'form-input', inputmode: 'numeric', autocomplete: 'off', maxlength: 14, value: L.id || '', 'aria-describedby': uid + 'h' });
      var b = h('input', { id: uid + 'b', class: 'form-input', inputmode: 'numeric', autocomplete: 'off', maxlength: 14, value: L.id || '' });
      var em = h('input', { id: uid + 'e', class: 'form-input', type: 'email', autocomplete: 'email', maxlength: 200, value: L.delivery_email || o.email || '' });
      var m = h('p', { class: 'msg', role: 'alert' }), go = h('button', { class: 'btn-primary', type: 'submit', style: 'border:0;cursor:pointer', text: st === 'pending' ? 'Save the new ID' : 'Send my Customer ID' });
      var f = h('form', { class: 'idform', novalidate: 'novalidate', onsubmit: function (e) {
        e.preventDefault(); var v = a.value.replace(/[\s-]/g, ''), v2 = b.value.replace(/[\s-]/g, ''), mail = em.value.trim();
        if (!v) return status(m, 'Please enter your TradeStation Customer ID.', false);
        if (!/^\d{4,12}$/.test(v)) return status(m, 'A Customer ID is made of numbers only (4 to 12 digits).', false);
        if (v !== v2) return status(m, 'The two numbers do not match. Please re-type them.', false);
        if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return status(m, 'Please check the email address for your files.', false);

        // Disabled button and inputs while submitting (Task 3d)
        go.disabled = true; go.textContent = 'Submitting Customer ID…';
        a.disabled = true; b.disabled = true; em.disabled = true;
        m.textContent = ''; m.className = 'msg';

        T.post('/api/order/customer-id', { session_id: sid, customer_id: v, confirm_id: v2, delivery_email: mail }).then(function () { refresh(); })
          .catch(function (er) {
            status(m, er.message || 'We could not submit your Customer ID. Please check the details and try again.', false);
            go.disabled = false; go.textContent = st === 'pending' ? 'Save the new ID' : 'Send my Customer ID';
            a.disabled = false; b.disabled = false; em.disabled = false;
          });
      } },
        h('label', { for: uid + 'a', text: 'TradeStation Customer ID' }), a,
        h('p', { id: uid + 'h', class: 'note', style: 'margin:6px 0 14px', text: 'Numbers only, for example 123456.' }),
        h('label', { for: uid + 'b', text: 'Type it again to confirm' }), b,
        h('label', { for: uid + 'e', style: 'margin-top:14px', text: 'Send my files to this email' }), em,
        h('p', { class: 'note', style: 'margin:6px 0 0', text: 'We email your indicator pack (zip file) here once it is verified.' }),
        h('p', { class: 'safe', text: '🔒 Never enter your TradeStation password. We only need the Customer ID number.' }),
        h('details', { class: 'tsfaq' }, h('summary', { text: 'Where do I find my Customer ID?' }), h('p', { class: 'note', text: 'It is shown in your TradeStation account details and on your account statements. Not sure? Contact TradeStation support, or reply to your receipt email and we will help.' })),
        h('div', { style: 'margin-top:16px;display:flex;gap:10px;align-items:center;flex-wrap:wrap' }, go, editing ? h('button', { type: 'button', class: 'btn-sm ghost', style: 'cursor:pointer', text: 'Cancel', onclick: function () { editing = false; draw2(); } }) : null), m);
      wrap.appendChild(f);
    };
    draw2(); return wrap;
  };

  // activate page: subscription details for new orders + historical Customer ID support when present
  var act = $('#activate');
  if (act) {
    var sids = [], add = function (s) { if (s && sids.indexOf(s) < 0) sids.push(s); };
    add(qs.get('session_id')); try { JSON.parse(localStorage.getItem('tws_orders') || '[]').forEach(add); } catch (e) {}
    var load = function () {
      Promise.all(sids.map(function (s) {
        return fetch('/api/order?session_id=' + encodeURIComponent(s)).then(function (r) { return r.ok ? r.json() : null; }).then(function (o) {
          return o && (o.ts || o.status === 'paid' || o.status === 'refund_requested' || o.status === 'refunded') ? { o: o, s: s } : null;
        }).catch(function () { return null; });
      })).then(function (list) {
        list = list.filter(Boolean); act.textContent = '';
        list.sort(function (a, b) {
          var na = a.o.ts && (a.o.ts.status === 'awaiting_id' || a.o.ts.status === 'rejected') ? 0 : 1;
          var nb = b.o.ts && (b.o.ts.status === 'awaiting_id' || b.o.ts.status === 'rejected') ? 0 : 1;
          return na - nb || String(b.o.placed_at || '').localeCompare(String(a.o.placed_at || ''));
        });
        if (!list.length) {
          act.appendChild(h('div', { class: 'panel empty-state' },
            h('h3', { text: 'No subscription or indicator orders found' }),
            h('p', { class: 'empty-desc', text: 'We could not find any paid orders on this device. Open the link from your receipt email, sign in on your dashboard, or use Find my orders.' }),
            h('a', { class: 'btn-primary btn-sm', href: '/find-orders.html', text: 'Find my orders' })));
          return;
        }
        list.forEach(function (x) {
          var card = h('div', { class: 'panel', style: 'margin-bottom:18px' },
            h('strong', { text: x.o.items.map(function (i) { return i.name + (i.quantity > 1 ? ' × ' + i.quantity : ''); }).join(', ') }),
            h('div', { class: 'note', text: 'Order paid with ' + (x.o.email || 'your account') + (x.o.placed_at ? ' · ' + fmtSubDate(x.o.placed_at) : '') }));
          if (x.o.ts) card.appendChild(tsPanel(x.o, x.s, load));
          else card.appendChild(subPanel(x.o, x.s, { showOrderLink: true }));
          act.appendChild(card);
        });
      });
    };
    fetch('/api/auth/orders').then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; }).then(function (os) { os.forEach(function (o) { add(o.session_id); }); load(); });
  }

  // customer dashboard: orders + order progress + quick links (signed in, or as a guest on this device)
  var dash = $('#dashboard');
  if (dash) {
    var loadDash = function () {
      Promise.all([
        fetch('/api/auth/me').then(function (r) { return r.json(); }).catch(function () { return { user: null }; }),
        fetch('/api/auth/orders').then(function (r) { return r.ok ? r.json() : []; }).catch(function () { return []; }),
        fetch('/api/auth/config').then(function (r) { return r.json(); }).catch(function () { return { enabled: false }; })
      ]).then(function (x) {
        var user = x[0].user, sids = [], add = function (s) { if (s && sids.indexOf(s) < 0) sids.push(s); };
        add(qs.get('session_id')); (x[1] || []).forEach(function (o) { add(o.session_id); }); try { JSON.parse(localStorage.getItem('tws_orders') || '[]').forEach(add); } catch (e) {}
        Promise.all(sids.slice(0, 12).map(function (s) { return fetch('/api/order?session_id=' + encodeURIComponent(s)).then(function (r) { return r.ok ? r.json() : null; }).then(function (o) { return o && (o.status === 'paid' || o.status === 'refund_requested' || o.status === 'refunded') ? { o: o, s: s } : null; }).catch(function () { return null; }); }))
          .then(function (list) { drawDash(user, list.filter(Boolean), x[2].enabled); });
      });
    };
    var dashTab = location.hash === '#refunds' ? 'refunds' : location.hash === '#subscriptions' ? 'subscriptions' : 'orders';
    var drawDash = function (user, list, gEnabled) {
      dash.textContent = '';
      var tabBar = h('div', { class: 'dash-tabs', role: 'tablist', style: 'display:flex;gap:8px;flex-wrap:wrap;margin:0 0 18px' }, [['orders', 'Orders'], ['subscriptions', 'Subscriptions'], ['refunds', 'Refunds']].map(function (tb) {
        return h('button', { type: 'button', role: 'tab', 'data-tab': tb[0], class: 'btn-sm ghost', style: 'cursor:pointer', text: tb[1], onclick: function () { dashTab = tb[0]; setTab(); } });
      }));
      var ordersPane = h('div', { id: 'dashOrders' }), subPane = h('div', { id: 'dashSubscriptions' }), refundsPane = h('div', { id: 'dashRefunds' });
      var setTab = function () {
        ordersPane.hidden = dashTab !== 'orders'; subPane.hidden = dashTab !== 'subscriptions'; refundsPane.hidden = dashTab !== 'refunds';
        tabBar.querySelectorAll('button').forEach(function (b) { var on = b.getAttribute('data-tab') === dashTab; b.setAttribute('aria-selected', String(on)); b.classList.toggle('active', on); });
      };
      dash.appendChild(tabBar); dash.appendChild(ordersPane); dash.appendChild(subPane); dash.appendChild(refundsPane);
      var first = user ? String(user.name || user.email).split(' ')[0] : '';
      var t = document.getElementById('dashTitle'); if (t) t.textContent = user ? 'Welcome back, ' + first : 'Your dashboard';
      list.sort(function (a, b) { var n = function (x) { return x.o.ts && (x.o.ts.status === 'awaiting_id' || x.o.ts.status === 'rejected') ? 0 : 1; }; return n(a) - n(b) || String(b.o.placed_at).localeCompare(String(a.o.placed_at)); });
      showSubscriptions(list); showRefunds(list); setTab();
      var active = list.filter(function (x) { return x.o.status !== 'refunded'; });
      var need = active.filter(function (x) { return x.o.ts && (x.o.ts.status === 'awaiting_id' || x.o.ts.status === 'rejected'); }).length;
      var wait = active.filter(function (x) { return x.o.ts && x.o.ts.status === 'pending'; }).length;
      var subActive = active.filter(function (x) { var s = subStatusOf(x.o); return s.active && (!x.o.ts || x.o.ts.status === 'active'); }).length;
      var subExpired = active.filter(function (x) { return subStatusOf(x.o).status === 'expired'; }).length;
      if (!user && gEnabled) ordersPane.appendChild(h('div', { class: 'panel dash-guest' }, h('div', {}, h('h3', { text: 'You are browsing as a guest' }), h('p', { class: 'note', text: 'Sign in with Google to see all your orders on any device. Without signing in, we can only show orders from this browser.' })),
        h('button', { class: 'btn-primary', type: 'button', style: 'border:0;cursor:pointer', text: 'Continue with Google', onclick: function () { if (window.twsOpenLogin) window.twsOpenLogin(); } })));
      var statItems = [['Orders', String(active.length), ''], ['Active subscriptions', String(subActive), subActive ? '' : ''], ['Expired', String(subExpired), subExpired ? 'hot' : '']];
      if (need > 0 || wait > 0) statItems.push(['Legacy Customer ID needed', String(need + wait), need ? 'hot' : '']);
      ordersPane.appendChild(h('div', { class: 'dash-stats' }, statItems.map(function (s) { return h('div', { class: 'dash-stat ' + s[2] }, h('div', { class: 'k', text: s[0] }), h('div', { class: 'v', text: s[1] })); })));
      ordersPane.appendChild(h('div', { class: 'dash-actions' }, [['/products', 'Browse products', 'Find your next indicator or guide'], ['/activate.html', 'Subscriptions & access', 'View subscription dates and downloads'], ['/reviews.html', 'Reviews', 'Rate your purchase or read others'], ['/contact.html', 'Get help', 'Questions about an order']].map(function (a) { return h('a', { class: 'dash-act', href: a[0] }, h('strong', { text: a[1] }), h('span', { text: a[2] })); })));
      if (user) ordersPane.appendChild(passwordCard(user));
      ordersPane.appendChild(h('h2', { class: 'dash-h', text: 'Your orders' }));
      if (!list.length) {
        ordersPane.appendChild(h('div', { class: 'panel empty-state' },
          h('h3', { text: 'No orders yet' }),
          h('p', { class: 'empty-desc', text: 'You do not have any orders yet — explore our practical trading guides and indicators to get started.' }),
          h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })));
        return;
      }
      list.forEach(function (x) {
        var o = x.o, ind = !!o.ts, sInfo = subStatusOf(o);
        var st = o.status === 'refunded' ? 'Refunded' : o.status === 'refund_requested' ? 'Refund requested' : ind ? ({ awaiting_id: 'Add your Customer ID', pending: 'Waiting for approval', active: 'Active', rejected: 'Needs a correction', revoked: 'Access removed' }[o.ts.status] || 'Paid') : sInfo.label;
        var chipCls = 'dash-chip' + (o.status === 'refunded' ? ' bad' : ind ? ((o.ts.status === 'awaiting_id' || o.ts.status === 'rejected') ? ' hot' : o.ts.status === 'active' ? ' ok' : '') : (sInfo.chipClass ? ' ' + sInfo.chipClass : ''));
        var card = h('div', { class: 'panel dash-order' }, h('div', { class: 'dash-oh' }, h('div', {}, h('strong', { text: o.items.map(function (i) { return i.name + (i.quantity > 1 ? ' ×' + i.quantity : ''); }).join(', ') }), h('div', { class: 'note', text: (o.placed_at ? new Date(o.placed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' : '') + T.cents(o.amount) })),
          h('div', { class: 'dash-or' }, h('span', { class: chipCls, text: st }), h('a', { class: 'btn-sm ghost', href: '/success.html?session_id=' + encodeURIComponent(x.s), text: 'Open order' }))));
        if (ind && o.status !== 'refunded') card.appendChild(tsPanel(o, x.s, loadDash));
        else card.appendChild(subPanel(o, x.s, { showOrderLink: false }));
        ordersPane.appendChild(card);
      });
    };
    var passwordCard = function (user) {
      var hasPw = !!(user && user.hasPassword);
      var title = h('strong', { text: hasPw ? 'Update account password' : 'Set an account password' });
      var chip = h('span', { class: 'dash-chip' + (hasPw ? ' ok' : ''), text: hasPw ? 'Password set' : 'Google sign-in only' });
      var msg = h('p', { class: 'msg', role: 'status', style: 'margin-top:10px' });
      var curInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'current-password', minlength: '8', maxlength: '128', placeholder: 'Current password', 'aria-label': 'Current password' });
      var curWrap = h('label', { style: 'display:block' }, h('span', { style: 'display:block;font-weight:600;font-size:.9rem;margin-bottom:4px', text: 'Current password' }), curInp);
      curWrap.hidden = !hasPw; curInp.required = hasPw;
      var newInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'new-password', minlength: '8', maxlength: '128', required: 'true', placeholder: 'At least 8 characters', 'aria-label': 'New password' });
      var confInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'new-password', minlength: '8', maxlength: '128', required: 'true', placeholder: 'Re-enter new password', 'aria-label': 'Confirm new password' });
      var btn = h('button', { class: 'btn-primary btn-sm', type: 'submit', style: 'border:0;cursor:pointer', text: hasPw ? 'Update password' : 'Set password' });
      var form = h('form', { autocomplete: 'off', style: 'margin-top:14px' },
        h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px' },
          curWrap,
          h('label', { style: 'display:block' }, h('span', { style: 'display:block;font-weight:600;font-size:.9rem;margin-bottom:4px', text: 'New password' }), newInp),
          h('label', { style: 'display:block' }, h('span', { style: 'display:block;font-weight:600;font-size:.9rem;margin-bottom:4px', text: 'Confirm password' }), confInp)),
        h('p', { style: 'margin-top:14px' }, btn), msg);
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var pw = newInp.value, cpw = confInp.value, cur = curInp.value;
        if (hasPw && !cur) return status(msg, 'Please enter your current password.', false);
        if (pw.length < 8 || pw.length > 128) return status(msg, 'Password must be between 8 and 128 characters.', false);
        if (pw !== cpw) return status(msg, 'Password and confirmation do not match.', false);
        btn.disabled = true; status(msg, 'Saving password…', true);
        var body = { password: pw, confirmPassword: cpw };
        if (hasPw) body.currentPassword = cur;
        T.post('/api/auth/set-password', body).then(function () {
          curInp.value = ''; newInp.value = ''; confInp.value = '';
          hasPw = true; user.hasPassword = true;
          curWrap.hidden = false; curInp.required = true;
          title.textContent = 'Update account password';
          chip.className = 'dash-chip ok'; chip.textContent = 'Password set';
          btn.textContent = 'Update password';
          status(msg, 'Your password is saved. You can now sign in with ' + user.email + ' and your password.', true);
        }).catch(function (er) {
          status(msg, er.message || 'Could not save password.', false);
        }).then(function () { btn.disabled = false; });
      });
      return h('section', { id: 'dashPasswordSection', class: 'panel', style: 'margin-top:18px', 'aria-label': 'Account password setup' },
        h('div', { class: 'dash-oh' },
          h('div', {}, title, h('div', { class: 'note', text: 'Set a password for ' + user.email + ' to sign in to TWS apps and APIs without removing Google Sign-In.' })),
          chip),
        form);
    };
    // ---- Subscriptions tab: one card per purchased product with real dates, duration & remaining period ----
    var showSubscriptions = function (list) {
      var pane = $('#dashSubscriptions'); if (!pane) return; pane.textContent = '';
      pane.appendChild(h('h2', { class: 'dash-h', style: 'margin-top:0', text: 'Subscriptions' }));
      pane.appendChild(h('p', { class: 'note', text: 'Each purchased product is listed separately with its quantity duration, start date, end date, status, and remaining period.' }));
      var entries = [];
      list.forEach(function (x) {
        var o = x.o;
        (Array.isArray(o.items) ? o.items : []).forEach(function (it) { entries.push({ o: o, s: x.s, it: it }); });
      });
      if (!entries.length) {
        pane.appendChild(h('div', { class: 'panel empty-state', style: 'margin-top:14px' },
          h('h3', { text: 'No subscriptions yet' }),
          h('p', { class: 'empty-desc', text: 'Purchase any indicator or trading guide to activate your subscription immediately after payment.' }),
          h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })));
        return;
      }
      entries.forEach(function (e) {
        var o = e.o, it = e.it, qty = Number(it.quantity || 1);
        var iSub = subStatusOf(o, it);
        var legacyLocked = !!(o.ts && o.ts.products && o.ts.products.indexOf(it.id) > -1 && o.ts.status !== 'active');
        var statusLabel = legacyLocked ? ({ awaiting_id: 'Legacy Customer ID needed', pending: 'Pending verification', rejected: 'Customer ID needs correction', revoked: 'Access removed' }[o.ts.status] || iSub.label) : iSub.label;
        var chipCls = 'dash-chip ' + (legacyLocked ? 'hot' : iSub.chipClass);
        var canDl = o.token && iSub.active && !legacyLocked;
        var durText = (iSub.from && iSub.to) ? ('Qty ' + qty + ' · ' + qty + (qty === 1 ? ' calendar month' : ' calendar months')) : ('Qty ' + qty + ' (Legacy order)');
        var card = h('div', { class: 'panel dash-order', style: 'margin-top:14px' },
          h('div', { class: 'dash-oh' },
            h('div', {},
              h('strong', { text: it.name }),
              h('div', { class: 'note', text: (o.id ? 'Order #' + o.id + ' · ' : '') + (o.placed_at ? 'Paid ' + fmtSubDate(o.placed_at) : 'Payment date unavailable') })),
            h('div', { class: 'dash-or' },
              h('span', { class: chipCls, text: statusLabel }),
              canDl ? h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' }) : null,
              h('a', { class: 'btn-sm ghost', href: '/success.html?session_id=' + encodeURIComponent(e.s), text: 'Open order' }))),
          h('div', { class: 'sub-grid' },
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Duration' }), h('div', { class: 'v', text: durText })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription from' }), h('div', { class: 'v', text: fmtSubDate(iSub.from) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription to' }), h('div', { class: 'v', text: fmtSubDate(iSub.to) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Remaining period' }), h('div', { class: 'v', text: remainingPeriodLabel(iSub) }))));
        pane.appendChild(card);
      });
    };
    // ---- Refunds tab: customers apply here (reason, Customer ID only for legacy orders, zip email, date paid, PDF proof) ----
    var showRefunds = function (list) {
      var pane = $('#dashRefunds'); if (!pane) return; pane.textContent = '';
      var hasLegacyTs = list.some(function (x) { return !!x.o.ts; });
      pane.appendChild(h('h2', { class: 'dash-h', text: 'Refunds' }));
      pane.appendChild(h('p', { class: 'note', text: hasLegacyTs ? 'Ask for a full refund within the refund window. Tell us why, include your TradeStation Customer ID for legacy indicator orders, and attach proof of payment (PDF) if you have it. We will email you each step.' : 'Ask for a full refund within the refund window. Tell us why and attach proof of payment (PDF) if you have it. We will email you each step.' }));
      if (!list.length) { pane.appendChild(h('div', { class: 'panel empty-state' }, h('p', { class: 'empty-desc', text: 'You do not have any orders yet, so there is nothing to refund.' }))); return; }
      list.forEach(function (x) { pane.appendChild(refundCard(x)); });
    };
    var refundCard = function (x) {
      var o = x.o, rf = o.refund || null, card = h('div', { class: 'panel dash-order', style: 'margin-bottom:18px' });
      card.appendChild(h('div', { class: 'dash-oh' }, h('div', {}, h('strong', { text: o.items.map(function (i) { return i.name; }).join(', ') }), h('div', { class: 'note', text: (o.placed_at ? 'Placed ' + new Date(o.placed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' : '') + T.cents(o.amount) }))));
      var label = o.status === 'refunded' ? 'Refund verified and issued' : o.status === 'refund_requested' ? 'Waiting for review' : rf && rf.status === 'revoked' ? 'Not verified' : '';
      if (label) card.appendChild(h('p', { class: 'note', style: 'margin-top:10px', text: 'Status: ' + label + (rf && rf.requested_at ? ' · requested ' + new Date(rf.requested_at).toLocaleDateString() : '') }));
      if (rf && rf.status === 'revoked' && rf.note) card.appendChild(h('p', { class: 'note', text: 'Reason from us: ' + rf.note }));
      if (o.status === 'refunded' || o.status === 'refund_requested') return card;
      if (!o.refundable) { card.appendChild(h('p', { class: 'note', style: 'margin-top:10px', text: 'The refund window for this order has ended.' })); return card; }
      card.appendChild(refundForm(x));
      return card;
    };
    var refundForm = function (x) {
      var o = x.o, ind = !!o.ts, msg = h('p', { class: 'msg', role: 'status' });
      var reason = h('textarea', { class: 'form-input', rows: 3, maxlength: 500, required: 'true', 'aria-label': 'Reason for refund' });
      var cid = h('input', { class: 'form-input', inputmode: 'numeric', maxlength: 14, placeholder: 'Your TradeStation Customer ID', 'aria-label': 'TradeStation Customer ID', value: ind && o.ts.id ? o.ts.id : '' });
      var zip = h('input', { class: 'form-input', type: 'email', maxlength: 200, placeholder: 'Leave blank to use your order email', 'aria-label': 'Email to send the refund zip file to' });
      var paid = h('input', { class: 'form-input', type: 'date', max: new Date().toISOString().slice(0, 10), required: 'true', 'aria-label': 'Date you paid' });
      var pdf = h('input', { type: 'file', accept: 'application/pdf,.pdf', 'aria-label': 'PDF proof of payment (optional)' });
      var btn = h('button', { class: 'btn-sm', type: 'button', style: 'cursor:pointer;border:0', text: 'Apply for refund' });
      var field = function (labelText, el, hint) {
        return h('label', { style: 'display:block;margin-top:12px' }, h('span', { style: 'display:block;font-weight:600;margin-bottom:4px', text: labelText }), el, hint ? h('span', { class: 'note', style: 'display:block;margin-top:4px', text: hint }) : null);
      };
      var fields = [field('Why do you want a refund?', reason), ind ? field('TradeStation Customer ID', cid, 'Required for indicator orders. Numbers only.') : null,
        field('Email to send the refund zip file to', zip, 'Optional. We also email your order address.'), field('Date you paid', paid, 'The date on your bank or card statement.'),
        field('Proof of payment (PDF, optional)', pdf, 'Up to 5 MB. A receipt or bank statement helps us verify quickly.')].filter(Boolean);
      btn.addEventListener('click', function () {
        var r = reason.value.trim(), f = pdf.files && pdf.files[0];
        if (!r) return status(msg, 'Please tell us why you want a refund.', false);
        if (!paid.value) return status(msg, 'Please enter the date you paid.', false);
        if (ind && !cid.value.trim()) return status(msg, 'Please enter your TradeStation Customer ID.', false);
        if (f && f.size > 5 * 1024 * 1024) return status(msg, 'The PDF is larger than 5 MB. Please choose a smaller file.', false);
        if (f && !(f.type === 'application/pdf' || /\.pdf$/i.test(f.name))) return status(msg, 'Please upload a PDF file.', false);
        btn.disabled = true; status(msg, 'Sending your request…', true);
        var send = function (proof) {
          T.post('/api/refund', { session_id: x.s, reason: r, customer_id: cid.value, delivery_email: zip.value.trim(), payment_date: paid.value, proof_pdf: proof || '', proof_name: f ? f.name : '' })
            .then(function () { status(msg, 'Your refund request was received. We have emailed you a confirmation.', true); return loadDash(); })
            .catch(function (er) { status(msg, er.message, false); btn.disabled = false; });
        };
        if (!f) return send('');
        var fr = new FileReader();
        fr.onload = function () { send(String(fr.result)); };
        fr.onerror = function () { status(msg, 'Could not read the PDF. Please try again.', false); btn.disabled = false; };
        fr.readAsDataURL(f);
      });
      return h('div', { style: 'margin-top:16px' }, fields, h('p', { style: 'margin-top:14px' }, btn), msg);
    };
    window.addEventListener('tws-auth', loadDash);
    loadDash();
  }

  // reviews page: summary like an app store + list + write a review (verified buyers only)
  var rvBox = $('#reviews');
  if (rvBox) {
    var stars = function (n) { return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); };
    var loadRv = function () {
      fetch('/api/reviews').then(function (r) { return r.json(); }).then(function (d) {
        rvBox.textContent = '';
        var max = Math.max.apply(null, d.dist.concat(1));
        rvBox.appendChild(h('div', { class: 'panel rv-sum' },
          h('div', { class: 'rv-score' }, h('div', { class: 'rv-big', text: d.count ? d.average.toFixed(1) : '–' }), h('div', { class: 'rv-stars', 'aria-hidden': 'true', text: stars(Math.round(d.average)) }), h('div', { class: 'note', text: d.count ? d.count + (d.count === 1 ? ' review' : ' reviews') : 'No reviews yet' })),
          h('div', { class: 'rv-bars' }, [5, 4, 3, 2, 1].map(function (n) { return h('div', { class: 'rv-row' }, h('span', { text: String(n) }), h('div', { class: 'rv-track' }, h('div', { class: 'rv-fill', style: 'width:' + Math.round(d.dist[n - 1] / max * 100) + '%' })), h('span', { class: 'note', text: String(d.dist[n - 1]) })); }))));
        var slot = h('div', { id: 'rvForm' }); rvBox.appendChild(slot); writeBox(slot);
        rvBox.appendChild(h('h2', { class: 'section-title', style: 'font-size:1.5rem;margin:30px 0 8px', text: 'What customers say' }));
        if (!d.items.length) {
          rvBox.appendChild(h('div', { class: 'panel empty-state', style: 'margin-top:16px;' },
            h('p', { class: 'empty-desc', text: 'No reviews have been published yet — be the first to share your feedback after your purchase.' }),
            h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })
          ));
        }
        d.items.forEach(function (r) {
          rvBox.appendChild(h('article', { class: 'rv-item' }, h('div', { class: 'rv-top' }, h('strong', { text: r.name }), h('span', { class: 'rv-badge', text: 'Verified buyer' })),
            h('div', { class: 'rv-line' }, h('span', { class: 'rv-stars', 'aria-label': r.rating + ' out of 5 stars', text: stars(r.rating) }), h('span', { class: 'note', text: new Date(r.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + (r.product ? ' · ' + r.product : '') })),
            r.text ? h('p', { text: r.text }) : null));
        });
      });
    };
    var writeBox = function (slot) {
      var sids = []; if (qs.get('session_id')) sids.push(qs.get('session_id')); try { JSON.parse(localStorage.getItem('tws_orders') || '[]').forEach(function (s) { if (s && sids.indexOf(s) < 0) sids.push(s); }); } catch (e) {}
      Promise.all([
        fetch('/api/auth/orders').then(function (r) { return r.ok ? r.json() : []; }).then(function (arr) { return Array.isArray(arr) ? arr : []; }).catch(function () { return []; }),
        fetch('/api/auth/me').then(function (r) { return r.json(); }).catch(function () { return { user: null }; }),
        fetch('/api/auth/config').then(function (r) { return r.json(); }).catch(function () { return { enabled: false }; })
      ]).then(function (authRes) {
        var authOrders = authRes[0], user = authRes[1].user, gCfg = authRes[2];
        authOrders.forEach(function (o) { if (o && o.session_id && sids.indexOf(o.session_id) < 0) sids.push(o.session_id); });
        Promise.all(sids.map(function (s) { return fetch('/api/order?session_id=' + encodeURIComponent(s)).then(function (r) { return r.ok ? r.json() : null; }).then(function (o) { return o && (o.status === 'paid' || o.status === 'refund_requested') ? { o: o, s: s } : null; }).catch(function () { return null; }); })).then(function (l) {
          l = l.filter(Boolean); var open = l.filter(function (x) { return !x.o.reviewed; })[0];
          if (!l.length) {
            var greyStars = h('div', { class: 'rv-pick', style: 'opacity:.35;pointer-events:none;margin-bottom:8px' }, [1, 2, 3, 4, 5].map(function () { return h('span', { class: 'rv-star', text: '★' }); }));
            var actions = h('div', { style: 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:14px' });
            if (!user && gCfg.enabled) actions.appendChild(h('button', { class: 'btn-primary btn-sm', type: 'button', style: 'border:0;cursor:pointer', text: 'Continue with Google', onclick: function () { if (window.twsOpenLogin) window.twsOpenLogin(); } }));
            actions.appendChild(h('a', { class: 'btn-sm' + (!user && gCfg.enabled ? ' ghost' : ''), href: '/find-orders.html', text: 'Find my orders' }));
            actions.appendChild(h('a', { class: 'btn-sm ghost', href: '/products', text: 'Browse products' }));
            return slot.appendChild(h('div', { class: 'panel', style: 'margin-top:18px' },
              h('h3', { text: 'Write a review' }),
              greyStars,
              h('p', { class: 'note', style: 'line-height:1.6', text: 'Only customers who bought from us can post a review, so every review you read here is real. Bought something? Open your order link, or find your orders, to rate your purchase.' }),
              actions));
          }
          if (!open) return slot.appendChild(h('p', { class: 'note', style: 'margin-top:18px', text: 'Thank you for reviewing your order!' }));
          var rating = 0, btns = [1, 2, 3, 4, 5].map(function (n) { return h('button', { type: 'button', class: 'rv-star', 'aria-label': n + ' star' + (n > 1 ? 's' : ''), text: '★', onclick: function () { rating = n; btns.forEach(function (b, i) { b.className = 'rv-star' + (i < n ? ' on' : ''); }); } }); });
          var name = h('input', { class: 'form-input', maxlength: 40, placeholder: 'Your name (optional)', 'aria-label': 'Your name' }), txt = h('textarea', { class: 'form-input', rows: 3, maxlength: 600, placeholder: 'Tell others what you think (optional)', 'aria-label': 'Your review' }), m = h('p', { class: 'msg', role: 'alert' });
          slot.appendChild(h('div', { class: 'panel', style: 'margin-top:18px' }, h('h3', { text: 'Rate your purchase: ' + open.o.items.map(function (i) { return i.name; }).join(', ') }), h('div', { class: 'rv-pick' }, btns), name, h('div', { style: 'height:10px' }), txt,
            h('p', { style: 'margin-top:12px' }, h('button', { class: 'btn-primary', style: 'border:0;cursor:pointer', text: 'Post my review', onclick: function () {
              if (!rating) return status(m, 'Please tap the stars to choose a rating.', false);
              T.post('/api/reviews', { session_id: open.s, rating: rating, name: name.value, text: txt.value }).then(loadRv).catch(function (e) { status(m, e.message, false); });
            } })), m));
        });
      });
    };
    loadRv();
  }

  // order page
  var box = $('#order');
  if (box && path === '/success.html') {
    var sid = qs.get('session_id'), tries = 0; try { localStorage.removeItem('tws_cart'); } catch (e) {}
    var say = function (t) { box.textContent = ''; box.appendChild(h('p', { text: t })); };
    var poll = function () {
      if (!sid) return say('No order found in this link.');
      fetch('/api/order?session_id=' + encodeURIComponent(sid)).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); }).then(function (x) {
      if (!x.ok) return say('We could not find that order. Check the link in your receipt email, or use Find my orders below.');
        if (x.d.status === 'pending' && ++tries < 60) { say('Confirming your payment…'); return setTimeout(poll, 2000); }
        draw(x.d);
      }).catch(function () { if (++tries < 60) setTimeout(poll, 2000); else say('We could not reach the server. Reload this page.'); });
    };
    var draw = function (o) {
      box.textContent = '';
      if (o.ts && (o.ts.status === 'awaiting_id' || o.ts.status === 'rejected')) {
        box.appendChild(h('div', { class: 'panel' },
          h('h3', { text: 'One more step' }),
          h('p', { text: 'Enter your TradeStation Customer ID to get your indicator.' }),
          h('button', {
            type: 'button',
            class: 'btn-primary',
            text: 'Enter my Customer ID',
            onclick: function () {
              var form = document.querySelector('.idform');
              if (form) {
                form.scrollIntoView({ behavior: 'smooth' });
                var inp = form.querySelector('input');
                if (inp) inp.focus();
              }
            }
          })
        ));
      }
      box.appendChild(h('p', {}, 'Status: ', h('span', { class: 'status ' + o.status, text: o.status.replace('_', ' ') })));
      if (o.status === 'pending') return box.appendChild(h('p', { text: 'Payment is still being confirmed. Reload this page in a minute.' }));
      if (o.status === 'expired') return box.appendChild(h('p', { text: 'This checkout expired and no payment was taken.' }));
      if (o.status === 'refunded') {
        box.appendChild(h('p', { text: 'This order was refunded. Downloads, subscriptions, and keys are no longer available.' }));
        if (o.subscriptionFromDate || o.subscriptionToDate) {
          box.appendChild(h('div', { class: 'sub-card' },
            h('div', { class: 'dash-oh' }, h('strong', { text: 'Subscription summary' }), h('span', { class: 'dash-chip bad', text: 'Refunded' })),
            h('div', { class: 'sub-grid' },
              h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Start date' }), h('div', { class: 'v', text: fmtSubDate(o.subscriptionFromDate) })),
              h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Original end date' }), h('div', { class: 'v', text: fmtSubDate(o.subscriptionToDate) })))));
        }
        return;
      }
      try { var os = JSON.parse(localStorage.getItem('tws_orders') || '[]'); if (os.indexOf(sid) < 0) { os.unshift(sid); localStorage.setItem('tws_orders', JSON.stringify(os.slice(0, 5))); } } catch (e) {}
      if (o.email) box.appendChild(h('p', { class: 'note', text: 'Paid with ' + o.email + ' · total ' + T.cents(o.amount) + (o.code ? ' (code ' + o.code + ')' : '') + '. A receipt was emailed to you.' }));
      var oSub = subStatusOf(o);
      if (o.subscriptionFromDate || o.subscriptionToDate) {
        box.appendChild(h('div', { class: 'sub-card', style: 'margin-bottom:14px' },
          h('div', { class: 'dash-oh' }, h('strong', { text: 'Subscription status' }), h('span', { class: 'dash-chip ' + oSub.chipClass, text: oSub.label })),
          h('div', { class: 'sub-grid' },
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription start' }), h('div', { class: 'v', text: fmtSubDate(o.subscriptionFromDate) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription end' }), h('div', { class: 'v', text: fmtSubDate(o.subscriptionToDate) })))));
      }
      if (o.ts) box.appendChild(tsPanel(o, sid, poll));
      o.items.forEach(function (it) {
        var iSub = subStatusOf(o, it);
        var locked = (o.ts && o.ts.products.indexOf(it.id) > -1 && o.ts.status !== 'active') || !iSub.active;
        var lockText = (o.ts && o.ts.products.indexOf(it.id) > -1 && o.ts.status !== 'active')
          ? (o.ts.status === 'pending' ? 'Ready after approval' : 'Ready after Customer ID')
          : (iSub.status === 'expired' ? 'Subscription expired' : iSub.status === 'refunded' ? 'Refunded' : 'Unavailable');
        box.appendChild(h('div', { class: 'citem' }, h('div', {}, h('strong', { text: it.name + ' × ' + it.quantity }),
          (iSub.from && iSub.to) ? h('div', { class: 'note', style: 'margin-top:4px', text: 'Subscription: ' + fmtSubDate(iSub.from) + ' → ' + fmtSubDate(iSub.to) + ' (' + iSub.label + ')' }) : null,
          o.licenses.filter(function (l) { return l.id === it.id; }).map(function (l) { return h('div', { style: 'margin-top:6px' }, 'Licence key: ', h('span', { class: 'key', text: l.key })); })),
          locked ? h('span', { class: 'dash-chip ' + iSub.chipClass, text: lockText }) : h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' })));
      });
      if (o.status === 'refund_requested') box.appendChild(h('p', { style: 'margin-top:16px', text: 'Your refund request was received. We will review it soon.' }));
      else if (o.refundable) {
        box.appendChild(h('h3', { style: 'margin-top:22px', text: 'Request a refund' }));
        box.appendChild(h('p', { class: 'note', style: 'margin-bottom:8px', text: o.ts ? ('Full refund until ' + new Date(o.refundUntil).toLocaleDateString() + '. Apply in your dashboard with your reason, Customer ID and proof of payment.') : ('Full refund until ' + new Date(o.refundUntil).toLocaleDateString() + '. Apply in your dashboard with your reason and proof of payment.') }));
        box.appendChild(h('p', { style: 'margin-top:10px' }, h('a', { class: 'btn-sm ghost', href: '/dashboard.html#refunds', text: 'Apply for a refund' })));
      } else box.appendChild(h('p', { class: 'note', style: 'margin-top:16px', text: 'The refund window for this order has ended.' }));
      T.products().then(function (all) {
        var owned = o.items.map(function (i) { return i.id; }), rec = all.filter(function (p) { return owned.indexOf(p.id) < 0; }).slice(0, 3);
        if (!rec.length) return; $('#next').hidden = false; fill('#nextgrid', rec, T.pcard);
      });
    };
    poll();
  }

  // my account (signed in with Google)
  var accBox = $('#account');
  if (accBox) {
    var renderAccount = function () {
      fetch('/api/auth/me').then(function (r) { return r.json(); }).then(function (d) {
        accBox.textContent = '';
        if (!d.user) {
          accBox.appendChild(h('p', { text: 'Sign in with Google to see your orders and get personal help from the assistant.' }));
          if (T.auth.cfg && T.auth.cfg.enabled) accBox.appendChild(h('p', {}, h('button', { class: 'btn-sm', style: 'cursor:pointer', text: 'Sign in with Google', onclick: T.openLogin })));
          else accBox.appendChild(h('p', { class: 'note', text: 'Google sign-in is not turned on for this site yet.' }));
          return;
        }
        accBox.appendChild(h('div', { style: 'display:flex;align-items:center;gap:14px;margin-bottom:18px' }, d.user.picture ? h('img', { src: d.user.picture, alt: '', width: 52, height: 52, referrerpolicy: 'no-referrer', style: 'border-radius:50%' }) : null, h('div', {}, h('strong', { text: d.user.name }), h('div', { class: 'note', text: d.user.email }))));
        accBox.appendChild(h('h3', { text: 'Your orders' }));
        var list = h('div', {}, h('p', { class: 'note', text: 'Loading…' })); accBox.appendChild(list);
        fetch('/api/auth/orders').then(function (r) { return r.json(); }).then(function (os) {
          list.textContent = ''; if (!os.length) list.appendChild(h('p', { class: 'note', text: 'No orders yet. Orders you pay for with this Google email appear here.' }));
          os.forEach(function (o) {
            var tail = o.ts ? (' · ' + TSL[o.ts]) : (o.subscriptionToDate ? (' · ' + subStatusOf(o).label + ' (ends ' + fmtSubDate(o.subscriptionToDate) + ')') : '');
            list.appendChild(h('div', { class: 'citem' }, h('div', {}, h('strong', { text: o.items.map(function (i) { return i.name + ' ×' + i.quantity; }).join(', ') }), h('div', { class: 'note', text: new Date(o.created_at).toLocaleDateString() + ' · ' + T.cents(o.amount) + ' · ' + o.status.replace('_', ' ') + tail })), h('a', { class: 'btn-sm', href: '/success.html?session_id=' + encodeURIComponent(o.session_id), text: 'Open order' })));
          });
        });
        accBox.appendChild(h('p', { style: 'margin-top:26px' }, h('button', { class: 'btn-sm ghost', style: 'cursor:pointer', text: 'Delete my account', onclick: function () { if (confirm('Delete your account? Your orders and downloads stay available from their order links.')) T.post('/api/auth/delete', {}).then(function () { T.auth.user = null; window.location.href = '/'; }); } })));
      });
    };
    window.addEventListener('tws-auth', renderAccount); renderAccount();
  }

  // my orders (emailed link)
  var mo = $('#myorders');
  if (mo) fetch('/api/my-orders?t=' + encodeURIComponent(qs.get('t') || '')).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); }).then(function (x) {
    mo.textContent = '';
    if (!x.ok || !x.d || !x.d.length) return mo.appendChild(h('div', { class: 'panel empty-state' },
      h('h3', { text: 'No orders found' }),
      h('p', { class: 'empty-desc', text: 'We could not find any active orders for that link — browse our products or request a new link.' }),
      h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })
    ));
    try { localStorage.setItem('tws_orders', JSON.stringify(x.d.filter(function (o) { return o.status !== 'refunded'; }).map(function (o) { return o.session_id; }).slice(0, 5))); } catch (e) {}
    x.d.forEach(function (o) {
      var tail = o.ts ? (' · ' + TSL[o.ts]) : (o.subscriptionToDate ? (' · ' + subStatusOf(o).label + ' (ends ' + fmtSubDate(o.subscriptionToDate) + ')') : '');
      mo.appendChild(h('div', { class: 'citem' }, h('div', {}, h('strong', { text: o.items.map(function (i) { return i.name + ' ×' + i.quantity; }).join(', ') }),
      h('div', { class: 'note', text: new Date(o.created_at).toLocaleDateString() + ' · ' + T.cents(o.amount) + ' · ' + o.status.replace('_', ' ') + tail })), h('a', { class: 'btn-sm', href: '/success.html?session_id=' + encodeURIComponent(o.session_id), text: 'Open order' })));
    });
  });
  setDays();
})();
