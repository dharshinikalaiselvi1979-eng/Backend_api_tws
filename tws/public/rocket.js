(function () {
  var root = document.documentElement;
  function getLS(k, d) { try { return localStorage.getItem(k) || d; } catch (e) { return d; } }
  function setLS(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  // first visit to the home page: show the welcome (landing) page once, then remember the choice
  if ((location.pathname === '/' || location.pathname === '/index.html') && !getLS('tws_welcomed', '') && !/[?&]welcomed=1/.test(location.search) && !/bot|crawl|spider|slurp|lighthouse/i.test(navigator.userAgent)) { location.replace('/welcome.html'); return; }
  var theme = (new URLSearchParams(location.search)).get('theme') || getLS('tws_theme', 'fancy'); if (['simple', 'fancy'].indexOf(theme) < 0) theme = 'fancy'; if ((new URLSearchParams(location.search)).get('theme')) setLS('tws_theme', theme);  // Day = simple, Night = fancy
  root.dataset.theme = theme;
  if (location.pathname !== '/subscriptions.html' && location.pathname !== '/subscriptions') root.dataset.cosmic = '1';

  function h(tag, props) {
    var el = document.createElement(tag);
    for (var k in (props || {})) { var v = props[k];
      if (k === 'text') el.textContent = v; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); });
      else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el;
  }
  var money = function (n) { return '$' + Number(n).toFixed(2); }, cents = function (n) { return money(n / 100); };
  // trusted constant SVG strings only (never visitor text)
  function svg(s) { var d = document.createElement('span'); d.innerHTML = s; return d.firstChild; }
  // The TWS logo: your picture, pixel for pixel on dark backgrounds (the black is see-through). Small copy for n <= 48 so it is never squashed down by the browser. n = height in px; the small file is plenty up to ~80px.
  function logoImg(n) { return h('img', { class: 'brand-logo-img', src: n <= 48 ? '/images/tws-logo-xs.webp' : '/images/tws-logo-sm.webp', alt: '', width: Math.round(n * 1.534), height: n, decoding: 'async' }); }
  var ICON = {
    logo: function (n) { return '<svg width="' + n + '" height="' + n + '" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 20L12 4L21 20H16L12 12L8 20H3Z" fill="#3b82f6"/></svg>'; },
    cart: function (n) { return '<svg width="' + n + '" height="' + n + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>'; },
    arrow: function (n) { return '<svg width="' + n + '" height="' + n + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M5 12h14M12 5l7 7-7 7"/></svg>'; },
    sun: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>',
    moon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7z"/></svg>',
    star: '<svg viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
  };

  // ---- product + article cards (same classes as the Rocket-style home page) ----
  function pcard(p) {
    var pct = Number(p.discountPercent || 0);
    var autoSale = pct > 0 && p.discountedPrice != null;
    var finalPrice = autoSale ? Number(p.discountedPrice) : Number(p.price);
    var origPrice = autoSale ? Number(p.originalPrice != null ? p.originalPrice : p.price) : (p.isSale && p.originalPrice ? Number(p.originalPrice) : 0);
    var onSale = autoSale || (p.isSale && p.originalPrice);
    var imgSrc = p.image || '/images/product-placeholder.svg';
    return h('article', { class: 'product-card' },
      h('div', { class: 'card-media' }, h('a', { href: '/p/' + p.id }, h('img', { src: imgSrc, alt: p.name, decoding: 'async', onerror: function () { this.src = '/images/product-placeholder.svg'; } })),
        h('div', { class: 'card-badges' }, p.badge ? h('span', { class: 'badge-bestseller', text: p.badge }) : null, onSale ? h('span', { class: 'badge-sale', text: autoSale ? ('−' + pct + '% OFF') : 'Sale' }) : null),
        h('span', { class: 'badge-format', text: p.format })),
      h('div', { class: 'card-body' },
        h('div', { class: 'card-meta' }, h('span', { class: 'category-pill ' + p.category, text: p.category }),
          h('div', { class: 'price-box' }, h('span', { class: 'price-current', text: money(finalPrice) }), onSale && origPrice > finalPrice ? h('span', { class: 'price-original', text: money(origPrice) }) : null)),
        h('h3', { class: 'card-title' }, h('a', { href: '/p/' + p.id, style: 'color:inherit;text-decoration:none', text: p.name })),
        h('p', { class: 'card-desc', text: p.description }),
        h('div', { class: 'card-footer-meta' },
          (p.rating && p.reviews) ? h('div', { class: 'rating-stars' }, svg(ICON.star), h('span', { text: p.rating + ' (' + p.reviews + ')' })) : h('span', { class: 'pages-count', text: 'Instant download' }),
          h('span', { class: 'pages-count', text: p.pages || p.format })),
        h('button', { class: 'btn-add-cart', 'data-id': p.id, 'aria-label': 'Add ' + p.name + ' to cart', onclick: function () { add(p.id); } }, svg(ICON.cart(15)), h('span', { text: 'Add to Cart' }))));
  }
  function postcard(p) {
    var d = new Date(p.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    return h('article', { class: 'blog-card' }, h('div', { class: 'blog-card-img' }, h('a', { href: '/blog/' + p.slug }, h('img', { src: p.image || '/images/product-placeholder.svg', alt: p.title, decoding: 'async', onerror: function () { this.src = '/images/product-placeholder.svg'; } }))),
      h('div', { class: 'blog-card-body' }, h('span', { class: 'blog-tag', text: p.category }), h('div', { class: 'blog-read-time', text: p.readMin + ' min read' }),
        h('h3', { class: 'blog-title' }, h('a', { href: '/blog/' + p.slug, style: 'color:inherit', text: p.title })), h('p', { class: 'blog-desc', text: p.excerpt }),
        h('div', { class: 'blog-footer' }, h('span', { text: d }), h('a', { class: 'blog-read-more', href: '/blog/' + p.slug }, 'Read more ', svg(ICON.arrow(13))))));
  }

  function stratcard(s) {
    var chips = []; if (s.has.video) chips.push('Video'); if (s.has.captions) chips.push('English captions'); if (s.has.audio) chips.push('Audio'); if (s.has.pdf) chips.push('PDF');
    return h('article', { class: 'blog-card' }, h('div', { class: 'blog-card-img' }, h('a', { href: '/strategies/' + s.slug }, h('img', { src: s.image, alt: s.title, decoding: 'async' }))),
      h('div', { class: 'blog-card-body' }, h('span', { class: 'blog-tag', text: s.category }), h('div', { class: 'blog-read-time', text: chips.join(' · ') || 'Article' }),
        h('h3', { class: 'blog-title' }, h('a', { href: '/strategies/' + s.slug, style: 'color:inherit', text: s.title })), h('p', { class: 'blog-desc', text: s.summary }),
        h('div', { class: 'blog-footer' }, h('span', { text: new Date(s.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) }), h('a', { class: 'blog-read-more', href: '/strategies/' + s.slug }, 'Open ', svg(ICON.arrow(13))))));
  }

  // ---- live market ticker (scrolling strip under the header) ----
  function buildTicker() {
    var bar = h('div', { class: 'ticker', role: 'region', 'aria-label': 'Market prices, for information only', hidden: 'hidden' }, h('div', { class: 'tk-badge', text: 'MARKETS' }));
    var track = h('div', { class: 'ticker-track' }); bar.appendChild(track); var sig = '';
    function fmt(p) { return p >= 1000 ? p.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : p >= 1 ? p.toFixed(2) : p.toFixed(4); }
    function group(items, hidden) {
      return h('div', { class: 'tk-group', 'aria-hidden': hidden ? 'true' : null }, items.map(function (i) {
        return h('span', { class: 'tk-item', 'data-sym': i.symbol, title: i.name }, h('b', { text: i.symbol }), h('span', { class: 'tk-price' }), h('span', { class: 'tk-chg' }));
      }));
    }
    function paint(items) {
      var by = {}; items.forEach(function (i) { by[i.symbol] = i; });
      track.querySelectorAll('.tk-item').forEach(function (el) {
        var i = by[el.getAttribute('data-sym')]; if (!i) return;
        var up = i.pct >= 0; el.querySelector('.tk-price').textContent = '$' + fmt(i.price);
        var c = el.querySelector('.tk-chg'); c.textContent = (up ? '▲ ' : '▼ ') + Math.abs(i.pct).toFixed(2) + '%'; c.className = 'tk-chg ' + (up ? 'up' : 'down');
        el.classList.toggle('closed', !!i.closed); el.title = i.name + (i.closed ? ' (market closed, last close)' : '');
      });
    }
    function update() {
      fetch('/api/ticker').then(function (r) { return r.json(); }).then(function (d) {
        var items = d.items || []; bar.hidden = !items.length; if (!items.length) return;
        var s = items.map(function (i) { return i.symbol; }).join(',');
        if (s !== sig) { sig = s; track.textContent = ''; track.appendChild(group(items, false)); track.appendChild(group(items, true)); track.style.setProperty('--dur', Math.max(30, items.length * 7) + 's'); }
        paint(items);
      }).catch(function () {});
    }
    update(); setInterval(update, 20000); return bar;
  }

  // ---- website assistant (chat widget) ----
  function buildAssistant() {
    var KEY = 'tws_chat', OPEN = 'tws_chat_open', started = false, busy = false;
    var state = []; try { state = JSON.parse(sessionStorage.getItem(KEY) || '[]') || []; } catch (e) { state = []; }
    var saveState = function () { try { sessionStorage.setItem(KEY, JSON.stringify(state.slice(-30))); } catch (e) {} };
    var orders = function () { try { return JSON.parse(localStorage.getItem('tws_orders') || '[]') || []; } catch (e) { return []; } };
    var msgs = h('div', { class: 'ai-msgs', role: 'log', 'aria-live': 'polite' }), chips = h('div', { class: 'ai-chips' });
    var input = h('input', { type: 'text', maxlength: 500, placeholder: 'Ask about guides, orders, refunds…', 'aria-label': 'Your question', autocomplete: 'off' });
    var send = h('button', { class: 'ai-send', type: 'submit', 'aria-label': 'Send' }, svg(ICON.arrow(16)));
    var panel = h('div', { class: 'ai-panel', role: 'dialog', 'aria-label': 'Website assistant', hidden: 'hidden' },
      h('div', { class: 'ai-head' }, h('div', { class: 'ai-title' }, h('img', { src: '/images/ask-us.png', alt: '', width: 36, height: 36 }), h('div', {}, h('strong', { text: 'TWS Assistant' }), h('div', { class: 'ai-sub', text: 'Automated assistant · can make mistakes' }))), h('button', { class: 'ai-x', 'aria-label': 'Close assistant', text: '✕', onclick: function () { toggle(false); } })),
      msgs, chips, h('form', { class: 'ai-form', onsubmit: function (e) { e.preventDefault(); ask(input.value); } }, input, send),
      h('div', { class: 'ai-foot', text: 'Educational information only. Not financial advice.' }));
    var fab = h('button', { class: 'ai-fab', 'aria-label': 'Open assistant', onclick: function () { toggle(panel.hidden); } }, h('img', { src: '/images/ask-us.png', alt: '', width: 44, height: 44 }), h('span', { text: 'Ask us' }));
    var PATHS = /\(?(\/(?:p|blog|strategies)\/[a-z0-9-]+|\/(?:products|blog|strategies|contact\.html|find-orders\.html|faq\.html|refund-policy\.html|risk-disclosure\.html|terms\.html|privacy\.html|about\.html)|\/#live)\)?/g;
    var LABELS = { '/products': 'Browse guides', '/strategies': 'Strategies', '/blog': 'Blog', '/contact.html': 'Contact us', '/find-orders.html': 'Find my orders', '/faq.html': 'FAQ', '/refund-policy.html': 'Refund policy', '/risk-disclosure.html': 'Risk disclosure', '/terms.html': 'Terms', '/privacy.html': 'Privacy', '/about.html': 'About us', '/#live': 'Live session' };
    function pathLabel(p) {
      if (LABELS[p]) return LABELS[p]; var m = p.match(/^\/p\/(.+)$/);
      if (m) { var pr = store.filter(function (x) { return x.id === m[1] || x.alias === m[1]; })[0]; return pr ? 'View ' + pr.name : 'View guide'; }
      if (/^\/blog\//.test(p)) return 'Read article'; if (/^\/strategies\//.test(p)) return 'Open strategy'; return p;
    }
    function linkify(text) { var out = [], last = 0, m; PATHS.lastIndex = 0; while ((m = PATHS.exec(text))) { if (m.index > last) out.push(text.slice(last, m.index)); out.push(h('a', { class: 'ai-link', href: m[1], text: pathLabel(m[1]) })); last = m.index + m[0].length; } if (last < text.length) out.push(text.slice(last)); return out; }
    function addText(box, text) { text.split('\n').forEach(function (line, i) { if (i) box.appendChild(h('br')); linkify(line).forEach(function (n) { box.appendChild(typeof n === 'string' ? document.createTextNode(n) : n); }); }); }
    function bubble(m) {
      var b = h('div', { class: 'ai-msg ' + (m.role === 'user' ? 'me' : 'bot') });
      addText(b, m.text);
      if (m.more) { var md = h('div', { class: 'ai-moretext', hidden: 'hidden' }), mb = h('button', { type: 'button', class: 'ai-more', text: 'More details ▾' }); addText(md, m.more); mb.addEventListener('click', function () { md.hidden = !md.hidden; mb.textContent = md.hidden ? 'More details ▾' : 'Less ▴'; }); b.appendChild(h('div', {}, mb)); b.appendChild(md); }
      if (m.sug && m.sug.length) { var s = h('div', { class: 'ai-sug' }, h('div', { class: 'ai-sug-t', text: 'Related for you' })); m.sug.forEach(function (x) { s.appendChild(h('a', { href: x.url }, h('b', { text: x.title }), h('span', { text: x.note || x.type }))); }); b.appendChild(s); }
      return b;
    }
    function paint() { msgs.textContent = ''; state.forEach(function (m) { msgs.appendChild(bubble(m)); }); msgs.scrollTop = msgs.scrollHeight; }
    function setChips(list) { chips.textContent = ''; (list || []).forEach(function (c) { chips.appendChild(h('button', { type: 'button', class: 'ai-chip', text: c, onclick: function () { ask(c); } })); }); }
    function api(url, body) { return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong.'); return d; }); }); }
    function start() {
      if (started) return; started = true;
      api('/api/assistant/start', { orders: orders(), page: location.pathname }).then(function (d) {
        if (d.enabled === false) { fab.remove(); panel.remove(); return; }
        if (!state.length) { state.push({ role: 'assistant', text: d.greeting, sug: d.suggestions }); saveState(); paint(); }
        setChips(d.chips);
      }).catch(function () { started = false; });
    }
    function ask(text) {
      text = String(text || '').trim(); if (!text || busy) return; busy = true; input.value = ''; chips.textContent = '';
      var history = state.filter(function (m) { return !m.err; }).map(function (m) { return { role: m.role, content: m.text }; });
      state.push({ role: 'user', text: text }); paint();
      var typing = h('div', { class: 'ai-msg bot ai-typing', text: 'Typing…' }); msgs.appendChild(typing); msgs.scrollTop = msgs.scrollHeight;
      // stream: the answer appears word by word as soon as the first words are ready (the server falls back to one JSON reply when it cannot stream)
      fetch('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, history: history, orders: orders(), page: location.pathname, stream: true }) }).then(function (r) {
        var ct = r.headers.get('content-type') || '';
        if (!r.ok || ct.indexOf('ndjson') < 0 || !r.body || !r.body.getReader) return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong.'); return d; });
        return readStream(r, typing);
      }).then(function (d) { state.push({ role: 'assistant', text: d.reply, sug: d.suggestions, more: d.more }); })
        .catch(function (e) { state.push({ role: 'assistant', text: e.message || 'Sorry, I could not answer that. Please try again or use the contact page.', err: true }); })
        .then(function () { busy = false; saveState(); paint(); input.focus(); });
    }
    function readStream(r, bubbleEl) {
      var rd = r.body.getReader(), dec = new TextDecoder(), buf = '', acc = '', fin = null;
      function line(l) {
        if (!l.trim()) return; var j; try { j = JSON.parse(l); } catch (e) { return; }
        if (j.t === 'd') { acc += j.x; if (bubbleEl.className.indexOf('ai-typing') >= 0) bubbleEl.className = 'ai-msg bot'; bubbleEl.textContent = acc; msgs.scrollTop = msgs.scrollHeight; }
        else if (j.t === 'done') fin = j;
      }
      function pump() {
        return rd.read().then(function (x) {
          if (x.done) { if (buf) line(buf); return fin || { reply: acc || 'Sorry, I could not answer that. Please try again or use the contact page.', suggestions: [], more: '' }; }
          buf += dec.decode(x.value, { stream: true }); var i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); }
          return pump();
        });
      }
      return pump();
    }
    function toggle(open) { panel.hidden = !open; fab.classList.toggle('open', open); try { sessionStorage.setItem(OPEN, open ? '1' : ''); } catch (e) {} if (open) { start(); paint(); setTimeout(function () { input.focus(); }, 50); } }
    document.body.appendChild(panel); document.body.appendChild(fab);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !panel.hidden) toggle(false); });
    paint(); var wasOpen = ''; try { wasOpen = sessionStorage.getItem(OPEN); } catch (e) {} if (wasOpen) toggle(true);
  }

  // ---- Google sign-in (optional: only shows when GOOGLE_CLIENT_ID is set on the server) ----
  var auth = { cfg: null, user: null }, authBox = null, loginModal = null, gsiInit = false;
  function toast(text) { var t = h('div', { class: 'toast', role: 'status', text: text }); document.body.appendChild(t); setTimeout(function () { t.remove(); }, 7000); }
  function loadGsi(cb) {
    if (window.google && google.accounts && google.accounts.id) return cb();
    var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.defer = true; s.onload = cb;
    s.onerror = function () { var m = loginModal && loginModal.querySelector('.msg'); if (m) m.textContent = 'Could not load Google sign-in. Please check your internet connection.'; }; document.head.appendChild(s);
  }
  function closeLogin() { if (loginModal) loginModal.hidden = true; }
  function onCredential(resp) {
    post('/api/auth/google', { credential: resp.credential }).then(function (d) {
      auth.user = d.user; drawAuth(); closeLogin();
      toast(d.isNew ? 'Welcome, ' + String(d.user.name || '').split(' ')[0] + '! We sent a welcome email to ' + d.user.email + '.' : 'Signed in as ' + d.user.email + '.');
      window.dispatchEvent(new Event('tws-auth'));
    }).catch(function (e) { var m = loginModal && loginModal.querySelector('.msg'); if (m) { m.textContent = e.message; m.className = 'msg bad'; } });
  }
  function openLogin() {
    if (!auth.cfg || !auth.cfg.enabled) return;
    if (!loginModal) {
      var gbtn = h('div', { class: 'auth-gbtn' });
      loginModal = h('div', { class: 'auth-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Sign in', hidden: 'hidden', onclick: function (e) { if (e.target === loginModal) { dismiss(); } } },
        h('div', { class: 'auth-card' }, h('button', { class: 'auth-x', 'aria-label': 'Close', text: '✕', onclick: function () { dismiss(); } }),
          h('div', { class: 'brand-logo', style: 'margin:0 auto 14px' }, logoImg(72)),
          h('h3', { text: 'Welcome to TraderWorkStation' }),
          h('p', { class: 'lead', style: 'font-size:1rem', text: 'Sign in with Google to save your orders, get personal help from our assistant and receive a welcome email.' }),
          gbtn, h('p', { class: 'msg', role: 'alert' }),
          h('p', { class: 'note', text: 'We only receive your name, email address and profile picture from Google.' }),
          h('button', { class: 'auth-later', type: 'button', text: 'Maybe later', onclick: function () { dismiss(); } })));
      document.body.appendChild(loginModal); loginModal.gbtn = gbtn;
    }
    function dismiss() { try { localStorage.setItem('tws_login_dismiss', String(Date.now())); } catch (e) {} closeLogin(); }
    loginModal.hidden = false;
    loadGsi(function () {
      if (!gsiInit) { gsiInit = true; google.accounts.id.initialize({ client_id: auth.cfg.clientId, callback: onCredential, auto_select: false, cancel_on_tap_outside: true }); }
      loginModal.gbtn.textContent = ''; google.accounts.id.renderButton(loginModal.gbtn, { theme: 'filled_blue', size: 'large', shape: 'pill', text: 'continue_with', width: 280 });
    });
  }
  window.twsOpenLogin = function () { openLogin(); };
  function signOut() {
    post('/api/auth/logout', {}).then(function () { auth.user = null; try { google.accounts.id.disableAutoSelect(); } catch (e) {} drawAuth(); toast('You are signed out.'); window.dispatchEvent(new Event('tws-auth')); });
  }
  function drawAuth() {
    if (!authBox) return; authBox.textContent = '';
    if (!auth.cfg || !auth.cfg.enabled) return;
    if (!auth.user) { authBox.appendChild(h('button', { class: 'acct-btn', type: 'button', text: 'Sign in', onclick: openLogin })); return; }
    var u = auth.user, face = u.picture ? h('img', { src: u.picture, alt: '', width: 30, height: 30, referrerpolicy: 'no-referrer' }) : h('span', { class: 'acct-initial', text: String(u.name || u.email)[0].toUpperCase() });
    var menu = h('div', { class: 'acct-menu', hidden: 'hidden' }, h('div', { class: 'acct-email', text: u.email }), h('a', { href: '/dashboard.html', text: 'My dashboard' }), h('a', { href: '/my-account.html', text: 'My orders' }), h('button', { type: 'button', text: 'Sign out', onclick: signOut }));
    var chip = h('button', { class: 'acct-chip', type: 'button', 'aria-haspopup': 'true', 'aria-label': 'Account menu', onclick: function (e) { e.stopPropagation(); menu.hidden = !menu.hidden; } }, face, h('span', { class: 'acct-name', text: String(u.name || '').split(' ')[0] }));
    document.addEventListener('click', function () { menu.hidden = true; });
    authBox.appendChild(chip); authBox.appendChild(menu);
  }
  function buildAuth(actions, cartBtn) {
    authBox = h('div', { class: 'acct' }); actions.insertBefore(authBox, cartBtn);
    Promise.all([fetch('/api/auth/config').then(function (r) { return r.json(); }), fetch('/api/auth/me').then(function (r) { return r.json(); })]).then(function (x) {
      auth.cfg = x[0]; auth.user = x[1].user; drawAuth();
      window.dispatchEvent(new Event('tws-auth'));
      var skip = ['/success.html', '/cancel.html', '/my-account.html', '/find-orders.html', '/my-orders.html'].indexOf(location.pathname) >= 0, last = 0; try { last = +localStorage.getItem('tws_login_dismiss') || 0; } catch (e) {}
      if (auth.cfg.enabled && !auth.user && !skip && Date.now() - last > 7 * 864e5) setTimeout(function () { if (!auth.user) openLogin(); }, 2500);
    }).catch(function () {});
  }

  // ---- cart (supports independent quantity + subscriptionMonths per product) ----
  var cart = {}; try { cart = JSON.parse(getLS('tws_cart', '{}')) || {}; } catch (e) { cart = {}; }
  function normEntry(raw) {
    if (typeof raw === 'number') { var q = Math.min(10, Math.max(0, Math.round(raw))); return q >= 1 ? { qty: q, months: null } : null; }
    if (raw && typeof raw === 'object') {
      var q2 = Math.min(10, Math.max(0, Math.round(Number(raw.qty) || 0)));
      var mRaw = raw.months != null ? Math.round(Number(raw.months)) : null;
      var m = (mRaw && mRaw >= 1 && mRaw <= 12) ? mRaw : null;
      return q2 >= 1 ? { qty: q2, months: m } : null;
    }
    return null;
  }
  Object.keys(cart).forEach(function (id) { var e = normEntry(cart[id]); if (e) cart[id] = e; else delete cart[id]; });
  var store = [], globalDiscount = null, productsP = null;
  function syncGlobalDiscountFromProducts(a) {
    var first = Array.isArray(a) && a.find(function (p) { return Number(p.discountPercent || 0) > 0; });
    globalDiscount = first ? { code: first.discountCode || 'DISCOUNT', percent: Number(first.discountPercent) } : null;
  }
  function products(force) {
    if (!force && productsP) return productsP;
    productsP = fetch('/api/products', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (a) {
      store = a;
      syncGlobalDiscountFromProducts(a);
      return a;
    });
    return productsP;
  }
  function refreshDiscountState() {
    return fetch('/api/discount/active', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (d) globalDiscount = (d.active && d.discount) ? d.discount : null;
      render();
      try { window.dispatchEvent(new Event('tws-cart')); } catch (e) {}
    }).catch(function () {});
  }
  function saveCart() { setLS('tws_cart', JSON.stringify(cart)); render(); try { window.dispatchEvent(new Event('tws-cart')); } catch (e) {} }
  function add(id, qty, durationMonths) {
    var n = Number(qty), step = (Number.isInteger(n) && n >= 1) ? Math.min(10, n) : 1;
    var d = durationMonths != null ? Number(durationMonths) : null;
    var cur = normEntry(cart[id]) || { qty: 0, months: null };
    var nextQty = Math.min(10, cur.qty + step);
    var nextMonths = (Number.isInteger(d) && d >= 1 && d <= 12) ? d : cur.months;
    cart[id] = { qty: nextQty, months: nextMonths };
    saveCart(); openCart();
  }
  function setQty(id, q) {
    var cur = normEntry(cart[id]);
    if (q < 1) delete cart[id];
    else cart[id] = { qty: Math.min(10, q), months: cur ? cur.months : null };
    saveCart();
  }
  function setMonths(id, m) {
    var cur = normEntry(cart[id]); if (!cur) return;
    var dm = Number(m);
    cur.months = (Number.isInteger(dm) && dm >= 1 && dm <= 12) ? dm : null;
    cart[id] = cur;
    saveCart();
  }
  function items() {
    return Object.keys(cart).map(function (id) {
      var cur = normEntry(cart[id]); if (!cur) return null;
      var out = { id: id, quantity: cur.qty };
      if (cur.months != null) out.durationMonths = cur.months;
      return out;
    }).filter(Boolean);
  }
  function post(url, body, token) {
    var hd = { 'Content-Type': 'application/json' }; if (token) hd.Authorization = 'Bearer ' + token;
    return fetch(url, { method: 'POST', headers: hd, body: JSON.stringify(body) }).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Something went wrong.'); return d; }); });
  }
  function checkout(its, btn, msg) {
    if (btn) btn.disabled = true; if (msg) msg.textContent = '';
    return post('/api/checkout', { items: its }).then(function (d) { location.href = d.url; })
      .catch(function (e) { if (btn) btn.disabled = false; if (msg) { msg.textContent = e.message; msg.className = (msg.className || '').replace(/ bad/g, '') + ' bad'; } });
  }
  var overlay, drawer, badge, list, totals, payBtn, payMsg;
  function openCart() { drawer.classList.add('open'); overlay.classList.add('open'); refreshDiscountState(); }
  function closeCart() { drawer.classList.remove('open'); overlay.classList.remove('open'); }
  function render() {
    if (!badge) return;
    var count = 0, subtotalCents = 0, discountedTotalCents = 0, ids = Object.keys(cart), cartEntries = [];
    var discPct = globalDiscount ? Number(globalDiscount.percent || 0) : 0;
    list.textContent = ''; totals.textContent = '';
    if (!ids.length) list.appendChild(h('li', { class: 'cart-empty-text', text: 'Your cart is currently empty.' }));
    ids.forEach(function (id) {
      var p = store.filter(function (x) { return x.id === id; })[0];
      var cur = normEntry(cart[id]);
      if (!p || !cur) return;
      var pkgMonths = cur.months != null ? cur.months : 1;
      var unitPkgCents = Math.round(planMonthly(p.price, pkgMonths) * 100) * pkgMonths;
      var finalUnitCents = discPct > 0 ? Math.max(50, Math.round(unitPkgCents * (100 - discPct) / 100)) : unitPkgCents;
      subtotalCents += unitPkgCents * cur.qty;
      discountedTotalCents += finalUnitCents * cur.qty;
      count += cur.qty;
      cartEntries.push({ id: id, qty: cur.qty, pkgCents: finalUnitCents });
      var priceDesc = discPct > 0
        ? (cents(finalUnitCents) + ' each (' + pkgMonths + (pkgMonths === 1 ? ' mo' : ' mos') + ', −' + discPct + '% off ' + cents(unitPkgCents) + ')')
        : (money(planMonthly(p.price, pkgMonths)) + '/mo × ' + pkgMonths + ' mo' + (pkgMonths > 1 ? 's' : '') + ' = ' + cents(unitPkgCents) + ' each');
      var durSel = h('select', { class: 'cart-dur-sel', 'aria-label': 'Duration for ' + p.name, onchange: function () { setMonths(id, this.value ? Number(this.value) : null); } },
        [1, 2, 3, 4, 6, 12].map(function (m) {
          return h('option', { value: String(m), selected: pkgMonths === m ? 'selected' : null, text: m + (m === 1 ? ' mo' : ' mos') });
        }));
      list.appendChild(h('li', { class: 'cart-item-row' }, h('div', { class: 'cart-item-info' }, h('div', { class: 'cart-item-title', text: p.name }), h('div', { class: 'cart-item-price', text: priceDesc }),
        h('div', { style: 'margin-top:6px;display:flex;align-items:center;gap:6px;font-size:.78rem;color:var(--text-muted)' }, h('span', { text: 'Plan:' }), durSel)),
        h('div', { class: 'cart-item-controls' }, h('button', { class: 'cart-qty-btn', 'aria-label': 'Remove one', onclick: function () { setQty(id, cur.qty - 1); } }, '−'),
          h('span', { class: 'cart-qty-num', text: String(cur.qty) }), h('button', { class: 'cart-qty-btn', 'aria-label': 'Add one', onclick: function () { setQty(id, cur.qty + 1); } }, '+'))));
    });
    var combo = bestCombo(ids);
    var comboOffCents = combo ? comboSave(combo, cartEntries) : 0;
    var discSavedCents = Math.max(0, subtotalCents - discountedTotalCents);
    var payableCents = Math.max(0, discountedTotalCents - comboOffCents);
    badge.textContent = count; badge.style.display = count ? '' : 'none';
    if (discPct > 0 && discSavedCents > 0) {
      totals.appendChild(h('div', { class: 'tot-line' }, h('span', { text: 'Original Subtotal' }), h('span', { class: 'price-original', text: cents(subtotalCents) })));
      totals.appendChild(h('div', { class: 'tot-line' }, h('span', { text: 'Automatic Discount (' + (globalDiscount.code || 'SALE') + ' −' + discPct + '%)' }), h('span', { style: 'color:var(--success);font-weight:700', text: '−' + cents(discSavedCents) })));
    }
    if (combo && comboOffCents > 0) totals.appendChild(h('div', { class: 'tot-line' }, h('span', { text: combo.name }), h('span', { text: '−' + cents(comboOffCents) })));
    totals.appendChild(h('div', { class: 'cart-total-row' }, h('span', { class: 'cart-total-label', text: 'Total:' }), h('span', { class: 'cart-total-value', text: cents(payableCents) })));
    payBtn.disabled = !ids.length;
  }

  function build() {
    var path = location.pathname;
    var nav = [['/', 'Home'], ['/dashboard.html', 'Dashboard'], ['/subscriptions.html', 'Plans'], ['/products', 'Products'], ['/live.html', 'Live'], ['/blog', 'Blog'], ['/activate.html', 'Subscriptions'], ['/reviews.html', 'Reviews'], ['/contact.html', 'Contact']];
    var sw = h('div', { class: 'theme-switcher', role: 'group', 'aria-label': 'Day or night theme' }, [['simple', 'Day', ICON.sun], ['fancy', 'Night', ICON.moon]].map(function (t) {
      return h('button', { class: 'theme-btn ico' + (t[0] === root.dataset.theme ? ' active' : ''), 'data-theme': t[0], 'aria-label': t[1] + ' theme', 'aria-pressed': String(t[0] === root.dataset.theme), onclick: function () {
        root.dataset.theme = t[0]; setLS('tws_theme', t[0]); sw.querySelectorAll('.theme-btn').forEach(function (b) { var on = b.dataset.theme === t[0]; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }); } }, svg(t[2]), h('span', { class: 'tl', text: t[1] }));
    }));
    var cartBtn = h('button', { class: 'cart-btn', id: 'openCartBtn', 'aria-label': 'Open cart', onclick: openCart }, svg(ICON.cart(19)));
    badge = h('span', { class: 'cart-badge', id: 'cartCountBadge', text: '0' }); cartBtn.appendChild(badge);
    var logo = function (n) { return h('div', { class: 'brand-logo' }, logoImg(n)); };
    var isCosmic = root.dataset.cosmic === '1';
    var mobDrawer = null, mobBtn = null;
    if (isCosmic) {
      mobDrawer = h('nav', { class: 'mob-nav-drawer', id: 'mobNavDrawer', hidden: 'hidden', 'aria-label': 'Mobile navigation' },
        nav.map(function (n) {
          return h('a', { href: n[0], text: n[1], 'aria-current': path === n[0] ? 'page' : null, onclick: function () { mobDrawer.hidden = true; if (mobBtn) mobBtn.setAttribute('aria-expanded', 'false'); } });
        }));
      mobBtn = h('button', {
        class: 'mob-nav-btn',
        type: 'button',
        'aria-label': 'Toggle navigation menu',
        'aria-expanded': 'false',
        'aria-controls': 'mobNavDrawer',
        onclick: function () {
          var open = mobDrawer.hidden;
          mobDrawer.hidden = !open;
          mobBtn.setAttribute('aria-expanded', String(open));
        }
      }, h('span', { text: 'Menu' }));
    }
    var navActs = isCosmic ? [sw, cartBtn, mobBtn] : [sw, cartBtn];
    var header = h('header', { class: 'navbar' }, h('div', { class: 'container nav-wrap' },
      h('a', { class: 'brand', href: '/', 'aria-label': 'TraderWorkStation home' }, logo(44), h('span', { text: 'TraderWorkStation' })),
      h('nav', {}, h('ul', { class: 'nav-links' }, nav.map(function (n) { return h('li', {}, h('a', { href: n[0], text: n[1], 'aria-current': path === n[0] ? 'page' : null })); }))),
      h('div', { class: 'nav-actions' }, navActs)), mobDrawer);
    var main = document.querySelector('main'); document.body.insertBefore(header, main || document.body.firstChild);
    // live now: pulsing dot in the menu and a slim banner on every page except the Live page (it also works on phones, where the menu is hidden)
    (function () {
      var st = document.createElement('style');
      st.textContent = '.nav-links a.is-live:after{content:"";display:inline-block;width:8px;height:8px;margin-left:6px;border-radius:50%;background:var(--danger);animation:twslive 1.4s ease-in-out infinite;vertical-align:middle}@keyframes twslive{50%{opacity:.3}}.live-now{display:flex;justify-content:center;align-items:center;gap:10px;padding:9px 16px;background:rgba(239,68,68,.12);border-bottom:1px solid rgba(239,68,68,.4);color:var(--text-main);font-weight:700;font-size:.92rem;text-align:center}.live-now b{color:var(--danger);letter-spacing:.06em}@media (prefers-reduced-motion:reduce){.nav-links a.is-live:after{animation:none}}@media (min-width:769px) and (max-width:1100px){.nav-links{gap:12px!important;margin:0 4px!important}.nav-links a{font-size:.78rem}}@media (min-width:769px) and (max-width:1000px){.navbar .brand > span:not(.brand-logo){display:none}.nav-links{gap:10px!important;margin:0 2px!important}}';
      document.head.appendChild(st);
      fetch('/api/live/status', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
        if (!d || d.status !== 'live') return;
        var a = header.querySelector('.nav-links a[href="/live.html"]'); if (a) a.classList.add('is-live');
        if (location.pathname === '/live.html') return;
        header.insertAdjacentElement('afterend', h('a', { class: 'live-now', href: '/live.html', 'aria-label': 'A live session is on now. Watch it.' }, h('b', { text: '● LIVE NOW' }), h('span', { text: 'Watch the session →' })));
      }).catch(function () {});
    })();
    document.body.insertBefore(buildTicker(), main || header.nextSibling);
    document.body.insertBefore(h('a', { href: '#main', style: 'position:absolute;left:-999px', onfocus: function (e) { e.target.style.left = '10px'; }, text: 'Skip to content' }), header);
    if (main) main.id = main.id || 'main';

    // Twitter / X link. The icon is a file you supply: public/twitter.svg (or twitter.png). If neither exists, a plain "Twitter" label shows instead.
    var sx = document.createElement('style');
    sx.textContent = '.social-x{display:inline-flex;align-items:center;justify-content:center;min-width:40px;height:40px;border-radius:999px;border:1px solid rgba(148,163,184,.4);color:#cbd5e1;font-size:13px;font-weight:600;text-decoration:none;transition:color .2s,border-color .2s,background .2s}.social-x:hover,.social-x:focus-visible{color:#fff;border-color:#fff;background:rgba(255,255,255,.1)}.social-x img{width:18px;height:18px;display:block;filter:brightness(0) invert(1);opacity:.85}.social-x:hover img,.social-x:focus-visible img{opacity:1}.social-x.txt{padding:0 16px}';
    document.head.appendChild(sx);
    function socialLink() {
      var a = h('a', { class: 'social-x', href: 'https://x.com/TRDR_WrkStation', target: '_blank', rel: 'noopener noreferrer me', 'aria-label': 'Trader WorkStation on Twitter, opens in a new tab', title: 'Follow us on Twitter' });
      var srcs = ['/twitter.svg', '/twitter.png'], img = document.createElement('img');
      img.alt = ''; img.width = 18; img.height = 18; img.decoding = 'async';
      img.addEventListener('error', function () {
        if (srcs.length) { img.src = srcs.shift(); return; }
        img.remove(); a.classList.add('txt'); a.appendChild(document.createTextNode('Twitter'));
      });
      img.src = srcs.shift(); a.appendChild(img);
      return a;
    }
    // YouTube link: inline SVG icon, so no image file is needed.
    function youtubeLink() {
      var a = h('a', { class: 'social-x', href: 'https://youtube.com/@traderworkstation-vallinger', target: '_blank', rel: 'noopener noreferrer me', 'aria-label': 'Trader WorkStation on YouTube, opens in a new tab', title: 'Subscribe on YouTube' });
      var box = document.createElement('span'); box.style.display = 'inline-flex';
      box.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M23.5 6.2a3 3 0 0 0-2.1-2.1C19.5 3.6 12 3.6 12 3.6s-7.5 0-9.4.5A3 3 0 0 0 .5 6.2 31 31 0 0 0 0 12a31 31 0 0 0 .5 5.8 3 3 0 0 0 2.1 2.1c1.9.5 9.4.5 9.4.5s7.5 0 9.4-.5a3 3 0 0 0 2.1-2.1A31 31 0 0 0 24 12a31 31 0 0 0-.5-5.8zM9.6 15.6V8.4l6.2 3.6-6.2 3.6z"/></svg>';
      a.appendChild(box.firstChild); return a;
    }
    function col(t, l) { return h('div', { class: 'footer-col' }, h('h5', { text: t }), h('ul', {}, l.map(function (x) { var props = { href: x[0], text: x[1] }; if (x[2]) { props.target = '_blank'; props.rel = 'noopener noreferrer'; } return h('li', {}, h('a', props)); }))); }
    document.body.appendChild(h('footer', { class: 'footer' }, h('div', { class: 'container' }, h('div', { class: 'footer-grid' },
      h('div', { class: 'footer-brand' }, h('a', { class: 'brand', href: '/', 'aria-label': 'TraderWorkStation home' }, logo(36), h('span', { text: 'TraderWorkStation' })),
        h('p', { class: 'footer-tagline' }, 'Professional trading resources with a ', h('span', { class: 'refund-days', text: '10' }), '-day guarantee. Educational use only.'),
        h('div', { class: 'social-row', style: 'display:flex;gap:10px;align-items:center' }, socialLink(), youtubeLink())),
      col('Platform', [['/subscriptions.html', 'Subscription Plans'], ['/products', 'Products'], ['/live.html', 'Live Sessions'], ['/blog', 'Blog'], ['/dashboard.html', 'My dashboard'], ['/activate.html', 'My Subscriptions'], ['/reviews.html', 'Reviews'], ['/find-orders.html', 'Find my orders']]),
      col('Company', [['/about.html', 'About'], ['/contact.html', 'Contact'], ['https://mail.google.com/mail/?view=cm&fs=1&to=traderworkstation.com%40gmail.com', 'traderworkstation.com@gmail.com', true], ['/faq.html', 'FAQ']]),
      col('Legal', [['/privacy.html', 'Privacy Policy'], ['/terms.html', 'Terms of Service'], ['/refund-policy.html', 'Refund Policy'], ['/risk-disclosure.html', 'Risk Disclosure']])),
      h('div', { class: 'footer-bottom' }, h('div', { text: '© 2026 Trader WorkStation. All rights reserved.' }), h('div', {}, h('div', { text: 'Trading involves substantial risk of loss. Educational use only, not financial advice.' }))))));

    overlay = h('div', { class: 'cart-overlay', id: 'cartOverlay', onclick: closeCart });
    list = h('ul', { class: 'cart-items-list', id: 'cartItemsList' }); totals = h('div');
    payMsg = h('p', { class: 'cart-error-msg', role: 'alert' });
    payBtn = h('button', { class: 'btn-checkout', id: 'checkoutBtn', disabled: 'disabled', onclick: function () { checkout(items(), payBtn, payMsg); } }, h('span', { text: 'Pay with Stripe' }), svg(ICON.arrow(17)));
    drawer = h('aside', { class: 'cart-drawer', id: 'cartDrawer', 'aria-label': 'Shopping Cart' },
      h('div', { class: 'cart-header' }, h('h3', { text: 'Your Cart' }), h('button', { class: 'cart-close-btn', 'aria-label': 'Close cart', onclick: closeCart, text: '✕' })), list,
      h('div', { class: 'cart-footer' }, totals, payMsg, payBtn,
        h('p', { class: 'note', style: 'margin-top:10px', text: 'Active global discounts apply automatically. Secure checkout by Stripe.' })));
    document.body.appendChild(overlay); document.body.appendChild(drawer);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeCart(); });
    fetch('/api/config').then(function (r) { return r.json(); }).then(function (c) { document.querySelectorAll('.refund-days').forEach(function (el) { el.textContent = c.refundDays; }); }).catch(function () {});
    buildAuth(header.querySelector('.nav-actions'), cartBtn);
    buildAssistant();
    products().then(render); render();
  }
  var PLAN_OFF = { 6: 2, 12: 3 };
  function planMonthly(price, m) { return Math.max(0.5, Number(price) - (PLAN_OFF[m] || 0)); }
  var COMBOS = [
    { name: 'Starter Combo', ids: ['trader-psychology-discipline', 'risk-management-playbook'], off: 3 },
    { name: 'Chart Reader Combo', ids: ['technical-analysis-blueprint', 'order-flow-mastery'], off: 4 },
    { name: 'Active Trader Combo', ids: ['order-flow-mastery', 'scalping-day-trading', 'risk-management-playbook'], off: 5 }
  ];
  function bestCombo(ids) { return COMBOS.filter(function (c) { return c.ids.every(function (id) { return ids.indexOf(id) > -1; }); }).sort(function (a, b) { return b.off - a.off; })[0] || null; }
  function comboSave(combo, entries) {
    if (!combo || !Array.isArray(entries)) return 0;
    var match = entries.filter(function (e) { return combo.ids.indexOf(e.id) > -1; })
      .sort(function (a, b) { return ((a.qty > 1) - (b.qty > 1)) || (b.pkgCents - a.pkgCents); })[0];
    return match ? Math.max(0, Math.min(combo.off * 100, match.pkgCents - 50)) : 0;
  }
  window.TWS = { COMBOS: COMBOS, bestCombo: bestCombo, comboSave: comboSave, planMonthly: planMonthly, activeDiscount: function () { return globalDiscount; }, refreshDiscountState: refreshDiscountState, h: h, svg: svg, ICON: ICON, money: money, cents: cents, pcard: pcard, postcard: postcard, stratcard: stratcard, openLogin: openLogin, auth: auth, add: add, setQty: setQty, setMonths: setMonths, items: items, openCart: openCart, checkout: checkout, post: post, products: products };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
})();
