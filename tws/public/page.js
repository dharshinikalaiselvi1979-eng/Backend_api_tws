(function () {
  var T = window.TWS, h = T.h, $ = function (s) { return document.querySelector(s); };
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
        if (nowMs < fromMs) return { status: 'pending', label: 'Pending Activation', chipClass: '', from: from, to: to, active: false };
        return { status: 'active', label: st === 'refund_requested' ? 'Active (refund pending)' : 'Active', chipClass: 'ok', from: from, to: to, active: true };
      }
    }
    return { status: 'none', label: st === 'refund_requested' ? 'Refund requested' : 'Paid', chipClass: 'ok', from: from, to: to, active: true };
  }
  function remainingPeriodLabel(info) {
    if (!info) return '—';
    if (info.status === 'refunded') return 'Access revoked';
    if (info.status === 'pending' && info.from) {
      var pMs = Date.parse(info.from) - Date.now();
      var pHrs = !isNaN(pMs) && pMs > 0 ? Math.max(1, Math.ceil(pMs / 3600000)) : 72;
      return 'Activates ' + fmtSubDate(info.from) + ' (' + pHrs + 'h wait)';
    }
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
      var canDl = o.token && iSub.active;
      var qty = Number(it.quantity || 1);
      var dur = Number(it.durationMonths || 1);
      var amt = (typeof it.amountCents === 'number') ? T.cents(it.amountCents) : (items.length === 1 && typeof o.amount === 'number' ? T.cents(o.amount) : '');
      var dateNote = (iSub.from && iSub.to)
        ? ('Qty ' + qty + ' · ' + dur + (dur === 1 ? ' month' : ' months') + (amt ? ' (' + amt + ')' : '') + ' · Subscription From ' + fmtSubDate(iSub.from) + ' · Subscription To ' + fmtSubDate(iSub.to) + ' · ' + remainingPeriodLabel(iSub))
        : 'Payment confirmed';
      var rightEl = canDl
        ? h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' })
        : h('span', { class: 'dash-chip ' + iSub.chipClass, text: iSub.status === 'pending' ? 'Pending Activation' : iSub.status === 'expired' ? 'Expired' : iSub.status === 'refunded' ? 'Refunded' : 'Unavailable' });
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
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription From' }), h('div', { class: 'v', text: fmtSubDate(info.from) })),
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription To' }), h('div', { class: 'v', text: fmtSubDate(info.to) })),
        h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Status' }), h('div', { class: 'v', text: info.label }))),
      rows.length ? h('div', { style: 'margin-top:12px' }, rows) : null);
  }

  function bindForm(f, kind, ids, okText) {
    if (!f) return;
    var msg = f.querySelector('.msg') || $('#formStatusNotice');
    var genReqId = function () { return 'inbox_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10); };
    var curReqId = genReqId();
    f.addEventListener('submit', function (e) {
      e.preventDefault(); var b = f.querySelector('button[type=submit]'); b.disabled = true;
      var subEl = ids.subject ? $(ids.subject) : null;
      var d = {
        kind: kind,
        name: $(ids.name).value,
        email: $(ids.email).value,
        subject: subEl ? subEl.value : undefined,
        message: $(ids.message).value,
        requestId: curReqId,
        website: (f.querySelector('.hp') || {}).value || ''
      };
      T.post('/api/inbox', d).then(function (resp) {
        f.reset();
        curReqId = genReqId();
        var refTxt = resp && resp.referenceId ? ' Reference: ' + resp.referenceId + '.' : '';
        status(msg, okText + refTxt, true);
      }).catch(function (er) { status(msg, er.message, false); }).then(function () { b.disabled = false; });
    });
  }
  bindForm($('#liveForm'), 'live', { name: '#userName', email: '#userEmail', message: '#userReason' }, 'Thank you. You are on the list, and we sent you a confirmation email.');
  bindForm($('#contactForm'), 'contact', { name: '#cName', email: '#cEmail', subject: '#cSubject', message: '#cMessage' }, 'Thank you. We received your message and sent you a confirmation.');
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
      if (dot) dot.style.background = st === 'live' ? '#34d399' : st === 'scheduled' ? '#60a5fa' : '';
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
      var gridNode = $(gridSel);
      var actDisc = all[0] && Number(all[0].discountPercent || 0) > 0 ? all[0] : null;
      if (gridNode && actDisc) {
        var existingBan = document.getElementById('twsActiveDiscountBanner');
        if (!existingBan) {
          existingBan = h('div', {
            id: 'twsActiveDiscountBanner',
            class: 'msg ok',
            style: 'margin-bottom:18px;padding:12px 16px;border-radius:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px'
          }, h('strong', { text: 'Active Storewide Offer: −' + actDisc.discountPercent + '% OFF (' + (actDisc.discountCode || 'AUTO') + ')' }),
             h('span', { text: 'Applied automatically to all eligible products — no promo code needed at checkout.' }));
          gridNode.parentNode.insertBefore(existingBan, gridNode);
        }
      }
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

  // Subscription Plans page (/subscriptions.html) — JioHotstar-inspired dark galaxy plan selection
  var plansGrid = $('#plansGrid');
  if (plansGrid) {
    T.products().then(function (all) {
      var focusId = qs.get('product') || '';
      var cat = 'all', q = '', box = $('#plansFilters'), rail = $('#subProductRail'), spot = $('#subProductSpotlight'), bagBox = $('#plansCartSummary');
      var cats = ['all'].concat(all.map(function (p) { return p.category; }).filter(function (c, i, a) { return a.indexOf(c) === i; }));
      var PRESETS = [1, 2, 3, 4, 6, 12];
      var TIER_META = {
        1: { cls: 'sub-tier-green', tag: 'Starter Monthly', badge: 'Short Term' },
        2: { cls: 'sub-tier-green', tag: 'Two-Month Access', badge: 'Short Term' },
        3: { cls: 'sub-tier-purple', tag: 'Quarterly Plan', badge: 'Medium Term' },
        4: { cls: 'sub-tier-purple', tag: 'Extended Quarter', badge: 'Medium Term' },
        6: { cls: 'sub-tier-galaxy', tag: 'Half-Year Access', badge: 'Long Term', rec: 'Smart Saver' },
        12: { cls: 'sub-tier-galaxy sub-tier-featured', tag: 'Full-Year Access', badge: 'Galaxy Annual', rec: 'Best Value' }
      };
      var activeProd = (focusId && all.filter(function (x) { return x.id === focusId || x.alias === focusId; })[0]) || all[0] || null;
      var cardQtyMap = {};

      function qtyStepper(val, onChange, labelPrefix) {
        var cur = Math.min(10, Math.max(1, Number(val) || 1));
        var lbl = h('span', { text: cur + (cur === 1 ? ' license' : ' licenses') });
        var minus = h('button', { type: 'button', 'aria-label': 'Decrease ' + labelPrefix, text: '−', disabled: cur <= 1 ? 'disabled' : null });
        var plus = h('button', { type: 'button', 'aria-label': 'Increase ' + labelPrefix, text: '+', disabled: cur >= 10 ? 'disabled' : null });
        var set = function (next) {
          cur = Math.min(10, Math.max(1, next));
          lbl.textContent = cur + (cur === 1 ? ' license' : ' licenses');
          minus.disabled = cur <= 1; plus.disabled = cur >= 10;
          onChange(cur);
        };
        minus.addEventListener('click', function () { set(cur - 1); });
        plus.addEventListener('click', function () { set(cur + 1); });
        return { el: h('div', { class: 'sub-qty-stepper' }, minus, lbl, plus), set: set };
      }

      function renderSpotlight() {
        if (!spot) return;
        spot.textContent = '';
        if (!activeProd) { spot.hidden = true; return; }
        spot.hidden = false;
        var defaultQty = cardQtyMap[activeProd.id + ':default'] || 1;
        var masterStep = qtyStepper(defaultQty, function (nq) {
          cardQtyMap[activeProd.id + ':default'] = nq;
          PRESETS.forEach(function (m) { cardQtyMap[activeProd.id + ':' + m] = nq; });
          renderPlansCards();
        }, 'default license quantity');
        spot.appendChild(h('div', { class: 'sub-spot-left' },
          h('img', { src: activeProd.image, alt: activeProd.name }),
          h('div', {},
            h('span', { class: 'category-pill ' + activeProd.category, text: activeProd.category + ' · ' + activeProd.format }),
            h('h3', { class: 'sub-spot-title', text: activeProd.name }),
            h('p', { class: 'sub-spot-desc', text: activeProd.tagline || activeProd.description }))));
        spot.appendChild(h('div', { class: 'sub-spot-right' },
          h('div', {},
            h('div', { class: 'sub-spot-rate' }, T.money(activeProd.price), h('span', { text: ' / month' })),
            h('div', { class: 'note', style: 'color:#94a3b8;font-size:.78rem' }, h('a', { href: '/p/' + activeProd.id, style: 'color:#6ee7b7;text-decoration:underline', text: 'View product details →' }))),
          h('div', {},
            h('div', { style: 'font-size:.74rem;font-weight:700;color:#94a3b8;margin-bottom:4px', text: 'LICENSES (SEPARATE FROM MONTHS)' }),
            masterStep.el)));
      }

      function buildBenefits(p, m, q) {
        var out = [];
        if (Array.isArray(p.features) && p.features.length) out.push(p.features[0]);
        if (Array.isArray(p.features) && p.features.length > 1) out.push(p.features[1]);
        out.push(m + (m === 1 ? ' UTC calendar month' : ' UTC calendar months') + ' continuous access');
        out.push('Instant ZIP download & Dashboard tracking');
        out.push(q + (q === 1 ? ' license key' : ' license keys') + ' issued immediately on payment');
        if (m >= 6) out.push('Seamless renewal stacking preserves prior days');
        return out;
      }

      function buildPlanCard(p, m) {
        var meta = TIER_META[m];
        var key = p.id + ':' + m;
        var cardQty = cardQtyMap[key] || cardQtyMap[p.id + ':default'] || 1;
        var fullMo = Number(p.price || 0);
        var unitMo = T.planMonthly(fullMo, m);
        var saveMo = fullMo - unitMo;
        var saveEl = saveMo ? h('div', { class: 'plan-save' }) : null;
        function showSave(q) { if (saveEl) { saveEl.textContent = ''; saveEl.appendChild(h('s', { text: T.money(fullMo * m * q) })); saveEl.appendChild(h('span', { text: 'You save ' + T.money(saveMo * m * q) })); } }
        var msg = h('p', { class: 'msg', role: 'alert', style: 'margin:4px 0 0' });
        var totalEl = h('div', { class: 'plan-total-amount', text: T.money(unitMo * m * cardQty) });
        var eqEl = h('div', { class: 'plan-monthly-eq' }, h('strong', { text: T.money(unitMo) + ' / mo' }), h('span', { text: ' per license · ' + cardQty + (cardQty === 1 ? ' license' : ' licenses') }));
        var benUl = h('ul', { class: 'plan-benefits' }, buildBenefits(p, m, cardQty).map(function (b) { return h('li', { text: b }); }));

        var step = qtyStepper(cardQty, function (nq) {
          cardQty = nq;
          cardQtyMap[key] = nq;
          totalEl.textContent = T.money(unitMo * m * cardQty);
          showSave(cardQty);
          eqEl.textContent = '';
          eqEl.appendChild(h('strong', { text: T.money(unitMo) + ' / mo' }));
          eqEl.appendChild(h('span', { text: ' per license · ' + cardQty + (cardQty === 1 ? ' license' : ' licenses') }));
          benUl.textContent = '';
          buildBenefits(p, m, cardQty).forEach(function (b) { benUl.appendChild(h('li', { text: b })); });
        }, m + ' month plan licenses');

        var subBtn = h('button', {
          type: 'button',
          class: 'plan-sub-btn',
          text: 'Subscribe Now',
          onclick: function () { T.checkout([{ id: p.id, quantity: cardQty, durationMonths: m }], subBtn, msg); }
        });
        var cartBtn = h('button', {
          type: 'button',
          class: 'plan-cart-btn',
          onclick: function () { T.add(p.id, cardQty, m); }
        }, T.svg(T.ICON.cart(15)), h('span', { text: '+ Add to Cart' }));

        showSave(cardQty);
        return h('article', { class: 'plan-card ' + meta.cls },
          h('div', { class: 'plan-card-top' },
            h('span', { class: 'plan-tier-badge', text: meta.badge }),
            meta.rec ? h('span', { class: 'plan-rec-ribbon', text: meta.rec }) : h('span', { style: 'font-size:.74rem;color:#94a3b8;font-weight:700', text: meta.tag })),
          h('h3', { class: 'plan-dur-heading', text: m + (m === 1 ? ' Month' : ' Months') }),
          h('div', { class: 'plan-prod-sub', text: p.name }),
          h('div', { class: 'plan-price-block' }, saveEl, totalEl, eqEl),
          h('div', { class: 'plan-card-qty' }, h('span', { text: 'Licenses / Quantity' }), step.el),
          benUl,
          h('div', { class: 'plan-actions' }, subBtn, cartBtn, msg));
      }

      function renderPlansCards() {
        plansGrid.textContent = '';
        if (!activeProd) {
          plansGrid.appendChild(h('p', { class: 'note', text: 'Select a product above to view subscription plans.' }));
          return;
        }
        PRESETS.forEach(function (m) { plansGrid.appendChild(buildPlanCard(activeProd, m)); });
      }

      function renderRail() {
        if (!rail) return;
        var filtered = all.filter(function (p) {
          return (cat === 'all' || p.category.toLowerCase() === cat.toLowerCase()) &&
            (p.name + ' ' + p.tagline + ' ' + p.category).toLowerCase().indexOf(q) > -1;
        });
        if (filtered.length && (!activeProd || filtered.indexOf(activeProd) < 0)) activeProd = filtered[0];
        if (!filtered.length) activeProd = null;
        rail.textContent = '';
        filtered.forEach(function (p) {
          var isOn = activeProd && activeProd.id === p.id;
          rail.appendChild(h('button', {
            type: 'button',
            role: 'option',
            'aria-selected': String(!!isOn),
            class: 'sub-prod-tab' + (isOn ? ' active' : ''),
            onclick: function () { activeProd = p; renderRail(); renderSpotlight(); renderPlansCards(); }
          },
            h('img', { src: p.image, alt: '', loading: 'lazy' }),
            h('div', { class: 'sub-prod-tab-meta' },
              h('div', { class: 'sub-prod-tab-name', text: p.name }),
              h('div', { class: 'sub-prod-tab-price', text: T.money(p.price) + '/mo · ' + p.category }))));
        });
        var emptyEl = $('#plansEmpty'); if (emptyEl) emptyEl.hidden = filtered.length > 0;
        renderSpotlight();
        renderPlansCards();
      }

      function renderCombos() {
        if (!bagBox) return;
        var cards = T.COMBOS.map(function (c) {
          var items = c.ids.map(function (id) { return all.filter(function (p) { return p.id === id; })[0]; });
          if (items.some(function (p) { return !p; })) return null;
          var months = 1, priceBox = h('div', { class: 'plan-price-block' });
          function show() {
            var full = items.reduce(function (t, p) { return t + T.planMonthly(p.price, months) * months; }, 0);
            var save = T.comboSave(c, items.map(function (p) { return { id: p.id, qty: 1, pkgCents: Math.round(T.planMonthly(p.price, months) * 100) * months }; })) / 100;
            priceBox.textContent = '';
            if (save > 0) priceBox.appendChild(h('div', { class: 'plan-save' }, h('s', { text: T.money(full) }), h('span', { text: 'You save ' + T.money(save) })));
            priceBox.appendChild(h('div', { class: 'plan-total-amount', text: T.money(full - save) }));
          }
          show();
      var gridNode = $(gridSel);
      var actDisc = all[0] && Number(all[0].discountPercent || 0) > 0 ? all[0] : null;
      if (gridNode && actDisc) {
        var existingBan = document.getElementById('twsActiveDiscountBanner');
        if (!existingBan) {
          existingBan = h('div', {
            id: 'twsActiveDiscountBanner',
            class: 'msg ok',
            style: 'margin-bottom:18px;padding:12px 16px;border-radius:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px'
          }, h('strong', { text: 'Active Storewide Offer: −' + actDisc.discountPercent + '% OFF (' + (actDisc.discountCode || 'AUTO') + ')' }),
             h('span', { text: 'Applied automatically to all eligible products — no promo code needed at checkout.' }));
          gridNode.parentNode.insertBefore(existingBan, gridNode);
        }
      }
          return h('article', { class: 'plan-card sub-tier-galaxy' },
            h('h3', { class: 'plan-dur-heading', text: c.name }),
            h('ul', { class: 'plan-benefits' }, items.map(function (p) { return h('li', { text: p.name }); })),
            h('select', { class: 'cart-dur-sel', 'aria-label': 'Duration for ' + c.name, onchange: function () { months = Number(this.value); show(); } },
              PRESETS.map(function (m) { return h('option', { value: String(m), text: m + (m === 1 ? ' month' : ' months') }); })),
            priceBox,
            h('div', { class: 'plan-actions' }, h('button', { type: 'button', class: 'plan-sub-btn', text: 'Add Combo to Cart',
              onclick: function () { items.forEach(function (p) { T.add(p.id, 1, months); }); } })));
        }).filter(Boolean);
        if (cards.length) bagBox.parentNode.insertBefore(h('section', { style: 'margin:28px 0' }, h('h2', { text: 'Combo Packs' }),
          h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:16px' }, cards)), bagBox);
      }

      function renderBagSummary() {
        if (!bagBox) return;
        var listItems = T.items ? T.items() : [];
        bagBox.textContent = '';
        if (!listItems.length) {
          bagBox.appendChild(h('div', { class: 'sub-bag-head' },
            h('div', {},
              h('h3', { text: 'Multi-Product Subscription Bag' }),
              h('div', { class: 'note', style: 'color:#94a3b8;margin-top:4px', text: 'Click "+ Add to Cart" on any plan cards across all 9 products to combine different durations and license counts in one Stripe checkout.' })),
            h('a', { class: 'btn-sm ghost', href: '/dashboard.html#subscriptions', text: 'My Subscriptions →' })));
          return;
        }
        var subCents = 0, discountedSubCents = 0;
        var bagEntries = [];
        var actDisc = (T.activeDiscount && T.activeDiscount()) || (all[0] && all[0].discountPercent ? { code: all[0].discountCode || 'SALE', percent: Number(all[0].discountPercent) } : null);
        var discPct = actDisc ? Number(actDisc.percent || 0) : 0;
        var rowsEl = h('div', { class: 'sub-bag-rows' });
        listItems.forEach(function (it) {
          var p = all.filter(function (x) { return x.id === it.id; })[0]; if (!p) return;
          var dur = it.durationMonths != null ? it.durationMonths : 1;
          var pkgCents = Math.round(T.planMonthly(p.price, dur) * 100) * dur;
          var discUnitCents = discPct > 0 ? Math.max(50, Math.round(pkgCents * (100 - discPct) / 100)) : pkgCents;
          var lineCents = discUnitCents * it.quantity;
          subCents += pkgCents * it.quantity;
          discountedSubCents += lineCents;
          bagEntries.push({ id: it.id, qty: it.quantity, pkgCents: discUnitCents });
          var durSel = h('select', { class: 'cart-dur-sel', 'aria-label': 'Duration for ' + p.name, onchange: function () { T.setMonths(it.id, Number(this.value)); } },
            PRESETS.map(function (m) { return h('option', { value: String(m), selected: dur === m ? 'selected' : null, text: m + (m === 1 ? ' month' : ' months') }); }));
          var qtyCtl = qtyStepper(it.quantity, function (nq) { T.setQty(it.id, nq); }, p.name + ' bag licenses');
          var rmBtn = h('button', { type: 'button', class: 'btn-sm ghost', text: 'Remove', onclick: function () { T.setQty(it.id, 0); } });
          rowsEl.appendChild(h('div', { class: 'sub-bag-row' },
            h('div', {},
              h('strong', { text: p.name, style: 'color:#fff' }),
              h('div', { class: 'note', style: 'color:#94a3b8;margin-top:2px', text: dur + (dur === 1 ? ' calendar month' : ' calendar months') + ' · Qty ' + it.quantity + ' · ' + T.cents(lineCents) })),
            h('div', { class: 'sub-bag-controls' }, durSel, qtyCtl.el, rmBtn)));
        });

        var payMsg = h('p', { class: 'msg', role: 'alert', style: 'margin:6px 0 0' });
        var combo = T.bestCombo(listItems.map(function (x) { return x.id; }));
        var comboOffCents = combo ? T.comboSave(combo, bagEntries) : 0;
        var discOffCents = Math.max(0, subCents - discountedSubCents);
        var finalCents = Math.max(0, discountedSubCents - comboOffCents);
        var payBtn = h('button', { type: 'button', class: 'btn-primary', text: 'Proceed to Stripe Checkout (' + T.cents(finalCents) + ')', onclick: function () { T.checkout(listItems, payBtn, payMsg); } });

        bagBox.appendChild(h('div', { class: 'sub-bag-head' },
          h('div', {},
            h('h3', { text: 'Order Summary (' + listItems.length + (listItems.length === 1 ? ' product)' : ' products)') }),
            h('div', { class: 'note', style: 'color:#94a3b8', text: 'Each product keeps its own duration and license count.' })),
          h('button', { type: 'button', class: 'btn-sm ghost', text: 'Open Side Cart', onclick: function () { if (T.openCart) T.openCart(); } })));
        bagBox.appendChild(rowsEl);
        if (discPct > 0 && discOffCents > 0) bagBox.appendChild(h('div', { class: 'plan-save' }, h('s', { text: T.cents(subCents) }), h('span', { text: 'Automatic Global Discount (' + actDisc.code + ' −' + discPct + '%): −' + T.cents(discOffCents) })));
        if (combo && comboOffCents > 0) bagBox.appendChild(h('div', { class: 'plan-save' }, h('span', { text: combo.name + ': you save ' + T.cents(comboOffCents) })));
        bagBox.appendChild(h('div', { class: 'sub-bag-foot' },
          h('div', { class: 'note', style: 'color:#94a3b8', text: discPct > 0 ? ('Global discount ' + actDisc.code + ' (−' + discPct + '%) applied automatically.') : 'Active global discounts apply automatically at checkout.' }),
          h('div', { style: 'text-align:right' },
            h('div', { style: 'font-size:1.15rem;font-weight:800;color:#fff;margin-bottom:8px', text: 'Total: ' + T.cents(finalCents) }),
            payBtn, payMsg)));
      }

      if (box) {
        cats.forEach(function (c) {
          box.appendChild(h('button', {
            type: 'button',
            class: 'filter-btn' + (c === cat ? ' active' : ''),
            text: c === 'all' ? 'All Products' : c,
            onclick: function (e) {
              cat = c;
              box.querySelectorAll('.filter-btn').forEach(function (b) { b.classList.toggle('active', b === e.currentTarget); });
              renderRail();
            }
          }));
        });
      }
      var sInp = $('#plansSearch');
      if (sInp) sInp.addEventListener('input', function (e) { q = e.target.value.toLowerCase().trim(); renderRail(); });
      window.addEventListener('tws-cart', renderBagSummary);
      renderRail();
      renderCombos();
      renderBagSummary();
    }).catch(function () {
      plansGrid.textContent = '';
      plansGrid.appendChild(h('p', { class: 'msg bad', text: 'Could not load subscription plans right now. Please refresh.' }));
    });
  }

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
      var mainImg = h('img', { src: p.images[0] || '/images/product-placeholder.svg', alt: p.name, class: 'gallery-main-img', onerror: function () { this.src = '/images/product-placeholder.svg'; } });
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
      mediaEl = h('div', { class: 'img' }, h('img', { src: p.image || '/images/product-placeholder.svg', alt: p.name, onerror: function () { this.src = '/images/product-placeholder.svg'; } }));
    }

    w.appendChild(h('div', {}, mediaEl,
      h('p', { style: 'margin-top:22px' }, h('span', { class: 'category-pill ' + p.category, text: p.category })),
      h('h1', { style: 'margin:12px 0', text: p.name }), h('p', { class: 'lead', text: p.description }),
      h('h3', { style: 'margin-top:26px', text: 'Inside the guide' }), h('ul', { class: 'checks' }, p.features.map(function (f) { return h('li', { text: f }); })),
      h('p', { class: 'note', text: 'Educational use only. Trading involves substantial risk of loss. This is not financial advice.' })));

    // Short trust line next to Buy / Add to cart (Task 2b)
    var trustLine = h('p', { class: 'note trust-line' },
      'Secure payment by Stripe · ',
      h('span', { class: 'refund-days', text: '10' }),
      '-day refund · One licence per user'
    );

    var dPct = Number(p.discountPercent || 0);
    var dSale = dPct > 0 && p.discountedPrice != null;
    var asidePriceEl = dSale
      ? h('div', { style: 'display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;margin:0' },
          h('p', { class: 'big', style: 'margin:0', text: T.money(p.discountedPrice) }),
          h('span', { class: 'price-original', style: 'font-size:1.05rem', text: T.money(p.originalPrice != null ? p.originalPrice : p.price) }),
          h('span', { class: 'badge-sale', text: '−' + dPct + '% OFF' }))
      : h('p', { class: 'big', text: T.money(p.price) });
    var aside = h('aside', { class: 'panel order-box', 'aria-label': 'Order' }, asidePriceEl,
      h('p', { class: 'note', style: 'margin:4px 0 16px', text: p.format + ' · instant download and licence key after payment' + (dSale ? (' · Automatic ' + dPct + '% store discount applied') : '') }), buy,
      h('p', { style: 'margin-top:10px' }, h('button', { class: 'btn-glass', style: 'width:100%;justify-content:center;cursor:pointer', onclick: function () { T.add(p.id); } }, T.svg(T.ICON.cart(15)), h('span', { text: 'Add to Cart' }))),
      trustLine, msg);
    aside.appendChild(h('h4', { text: "What's included" }));
    aside.appendChild(h('ul', {}, (p.features || [p.description]).map(function (f) { return h('li', { text: f }); })));
    aside.appendChild(h('p', { class: 'note' }, 'Full refund within ', h('span', { class: 'refund-days', text: '10' }), ' days. Secure checkout by Stripe.'));
    w.appendChild(aside);
    document.title = p.name + ' | Trader WorkStation'; setDays();

    // Mobile sticky bottom bar (Task 2c)
    var stickyBuy = h('button', { class: 'btn-primary btn-sm', style: 'border:0;cursor:pointer;white-space:nowrap;padding:8px 16px', text: 'Buy now', onclick: function () { T.checkout([{ id: p.id, quantity: 1 }], stickyBuy, msg); } });
    var stickyBar = h('div', { class: 'product-sticky-bar', id: 'productStickyBar', 'aria-hidden': 'true' },
      h('div', { class: 'sticky-bar-info' },
        h('div', { class: 'sticky-bar-price', text: T.money(dSale ? p.discountedPrice : p.price) }),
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
    box.appendChild(h('h1', { text: p.title })); box.appendChild(h('div', { class: 'hero-img' }, h('img', { src: p.image || '/images/product-placeholder.svg', alt: '', onerror: function () { this.src = '/images/product-placeholder.svg'; } })));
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

  // Subscriptions & activation page: lists paid orders with subscription dates and instant downloads
  var act = $('#activate');
  if (act) {
    var sids = [], add = function (s) { if (s && sids.indexOf(s) < 0) sids.push(s); };
    add(qs.get('session_id')); try { JSON.parse(localStorage.getItem('tws_orders') || '[]').forEach(add); } catch (e) {}
    var load = function () {
      Promise.all(sids.map(function (s) {
        return fetch('/api/order?session_id=' + encodeURIComponent(s)).then(function (r) { return r.ok ? r.json() : null; }).then(function (o) {
          return o && (o.status === 'paid' || o.status === 'refund_requested' || o.status === 'refunded') ? { o: o, s: s } : null;
        }).catch(function () { return null; });
      })).then(function (list) {
        list = list.filter(Boolean); act.textContent = '';
        list.sort(function (a, b) {
          return String(b.o.placed_at || '').localeCompare(String(a.o.placed_at || ''));
        });
        if (!list.length) {
          act.appendChild(h('div', { class: 'panel empty-state' },
            h('h3', { text: 'No subscription orders found' }),
            h('p', { class: 'empty-desc', text: 'We could not find any paid orders on this device. Choose a subscription plan, sign in on your dashboard, or use Find my orders.' }),
            h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
              h('a', { class: 'btn-primary btn-sm', href: '/subscriptions.html', text: 'Browse Subscription Plans' }),
              h('a', { class: 'btn-sm ghost', href: '/find-orders.html', text: 'Find my orders' }))));
          return;
        }
        list.forEach(function (x) {
          var card = h('div', { class: 'panel', style: 'margin-bottom:18px' },
            h('strong', { text: x.o.items.map(function (i) { return i.name + (i.quantity > 1 ? ' × ' + i.quantity : ''); }).join(', ') }),
            h('div', { class: 'note', text: 'Order paid with ' + (x.o.email || 'your account') + (x.o.placed_at ? ' · ' + fmtSubDate(x.o.placed_at) : '') }));
          card.appendChild(subPanel(x.o, x.s, { showOrderLink: true }));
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
      var t = document.getElementById('dashTitle');
      if (t) {
        t.textContent = '';
        t.appendChild(document.createTextNode(user ? 'Welcome back, ' : 'Your '));
        t.appendChild(h('span', { class: 'tws-grad-text', text: user ? first : 'Dashboard' }));
      }
      list.sort(function (a, b) { return String(b.o.placed_at).localeCompare(String(a.o.placed_at)); });
      showSubscriptions(list); showRefunds(list); setTab();
      var active = list.filter(function (x) { return x.o.status !== 'refunded'; });
      var subActive = active.filter(function (x) { return subStatusOf(x.o).active; }).length;
      var subExpired = active.filter(function (x) { return subStatusOf(x.o).status === 'expired'; }).length;
      var dashIcon = {
        bag: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>',
        zap: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
        clock: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
        layers: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
        grid: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
        star: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>',
        mail: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>'
      };
      if (!user && gEnabled) ordersPane.appendChild(h('div', { class: 'panel dash-guest' }, h('div', {}, h('div', { class: 'tws-step-tag', text: 'SYNC ACROSS DEVICES' }), h('h3', { style: 'margin-top:4px', text: 'You are browsing as a guest' }), h('p', { class: 'note', text: 'Sign in with Google to see all your orders on any device. Without signing in, we can only show orders from this browser.' })),
        h('button', { class: 'btn-primary', type: 'button', style: 'border:0;cursor:pointer', text: 'Continue with Google', onclick: function () { if (window.twsOpenLogin) window.twsOpenLogin(); } })));
      var statItems = [
        ['Orders', String(active.length), 'stat-blue', dashIcon.bag, active.length ? 'Paid & active history' : 'No completed purchases'],
        ['Active subscriptions', String(subActive), 'stat-purple', dashIcon.zap, subActive ? 'Instant access enabled' : 'Ready when you subscribe'],
        ['Expired', String(subExpired), 'stat-indigo' + (subExpired ? ' hot' : ''), dashIcon.clock, subExpired ? 'Eligible for renewal' : 'All plans in good standing']
      ];
      ordersPane.appendChild(h('div', { class: 'dash-stats' }, statItems.map(function (s) {
        return h('div', { class: 'dash-stat ' + s[2] },
          h('div', { class: 'dash-stat-top' }, h('div', { class: 'k', text: s[0] }), h('span', { class: 'dash-stat-ico', 'aria-hidden': 'true' }, T.svg(s[3]))),
          h('div', { class: 'v', text: s[1] }),
          h('div', { class: 'dash-stat-sub', text: s[4] }));
      })));
      var actItems = [
        ['/subscriptions.html', 'Subscription Plans', 'Choose 1 to 12 calendar months', 'PLANS', 'act-purple', dashIcon.layers],
        ['/products', 'Browse products', 'Explore all indicators and guides', 'CATALOG', 'act-blue', dashIcon.grid],
        ['/reviews.html', 'Reviews', 'Rate your purchase or read others', 'REVIEWS', 'act-indigo', dashIcon.star],
        ['/contact.html', 'Get help', 'Questions about an order', 'SUPPORT', 'act-violet', dashIcon.mail]
      ];
      ordersPane.appendChild(h('div', { class: 'dash-actions' }, actItems.map(function (a) {
        return h('a', { class: 'dash-act ' + a[4], href: a[0] },
          h('div', { class: 'dash-act-top' }, h('span', { class: 'dash-act-ico', 'aria-hidden': 'true' }, T.svg(a[5])), h('span', { class: 'dash-act-tag', text: a[3] })),
          h('strong', { text: a[1] }),
          h('span', { class: 'dash-act-desc', text: a[2] }));
      })));
      if (user) ordersPane.appendChild(passwordCard(user));
      ordersPane.appendChild(h('div', { class: 'tws-step-tag', style: 'margin-top:30px', text: 'ORDER HISTORY' }));
      ordersPane.appendChild(h('h2', { class: 'dash-h', style: 'margin-top:4px', text: 'Your orders' }));
      if (!list.length) {
        ordersPane.appendChild(h('div', { class: 'panel empty-state' },
          h('div', { class: 'dash-empty-head' }, h('span', { class: 'dash-stat-ico', 'aria-hidden': 'true' }, T.svg(dashIcon.bag)), h('h3', { text: 'No orders yet' })),
          h('p', { class: 'empty-desc', text: 'You do not have any orders yet — explore our practical trading guides, indicators, and 1 to 12-month subscription plans.' }),
          h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
            h('a', { class: 'btn-primary btn-sm', href: '/subscriptions.html', text: 'View Subscription Plans' }),
            h('a', { class: 'btn-sm ghost', href: '/products', text: 'Browse products' }))));
        return;
      }
      list.forEach(function (x) {
        var o = x.o, sInfo = subStatusOf(o);
        var st = o.status === 'refunded' ? 'Refunded' : o.status === 'refund_requested' ? 'Refund requested' : sInfo.label;
        var chipCls = 'dash-chip' + (o.status === 'refunded' ? ' bad' : (sInfo.chipClass ? ' ' + sInfo.chipClass : ''));
        var card = h('div', { class: 'panel dash-order' }, h('div', { class: 'dash-oh' }, h('div', {}, h('strong', { text: (o.id ? 'Order #' + o.id + ' · ' : '') + o.items.map(function (i) { return i.name + (i.quantity > 1 ? ' ×' + i.quantity : ''); }).join(', ') }), h('div', { class: 'note', text: (o.email ? o.email + ' · ' : '') + (o.placed_at ? new Date(o.placed_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' : '') + T.cents(o.amount) })),
          h('div', { class: 'dash-or' }, h('span', { class: chipCls, text: st }), h('a', { class: 'btn-sm ghost', href: '/success.html?session_id=' + encodeURIComponent(x.s), text: 'Open order' }))));
        card.appendChild(subPanel(o, x.s, { showOrderLink: false }));
        ordersPane.appendChild(card);
      });
    };
    var passwordCard = function (user) {
      var hasPw = !!(user && user.hasPassword);
      var title = h('strong', { text: hasPw ? 'Update account password' : 'Set an account password' });
      var chip = h('span', { class: 'dash-chip' + (hasPw ? ' ok' : ''), text: hasPw ? 'Password set' : 'Google sign-in only' });
      var msg = h('p', { class: 'msg', role: 'status', style: 'margin-top:10px' });
      var curInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'current-password', minlength: '8', maxlength: '128', placeholder: 'Current password', 'aria-label': 'Current password' });
      var curWrap = h('label', { style: 'display:block' }, h('span', { class: 'form-label', text: 'Current password' }), curInp);
      curWrap.hidden = !hasPw; curInp.required = hasPw;
      var newInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'new-password', minlength: '8', maxlength: '128', required: 'true', placeholder: 'At least 8 characters', 'aria-label': 'New password' });
      var confInp = h('input', { class: 'form-input', type: 'password', autocomplete: 'new-password', minlength: '8', maxlength: '128', required: 'true', placeholder: 'Re-enter new password', 'aria-label': 'Confirm new password' });
      var btn = h('button', { class: 'btn-primary btn-sm', type: 'submit', style: 'border:0;cursor:pointer', text: hasPw ? 'Update password' : 'Set password' });
      var form = h('form', { autocomplete: 'off', style: 'margin-top:14px' },
        h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px' },
          curWrap,
          h('label', { style: 'display:block' }, h('span', { class: 'form-label', text: 'New password' }), newInp),
          h('label', { style: 'display:block' }, h('span', { class: 'form-label', text: 'Confirm password' }), confInp)),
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
      pane.appendChild(h('div', { class: 'tws-step-tag', text: 'ACTIVE & PAST PLANS' }));
      pane.appendChild(h('h2', { class: 'dash-h', style: 'margin-top:4px', text: 'Subscriptions' }));
      pane.appendChild(h('p', { class: 'note', text: 'Each purchased product is listed separately with its quantity duration, start date, end date, status, and remaining period.' }));
      var entries = [];
      list.forEach(function (x) {
        var o = x.o;
        (Array.isArray(o.items) ? o.items : []).forEach(function (it) { entries.push({ o: o, s: x.s, it: it }); });
      });
      if (!entries.length) {
        pane.appendChild(h('div', { class: 'panel empty-state', style: 'margin-top:14px' },
          h('h3', { text: 'No subscriptions yet' }),
          h('p', { class: 'empty-desc', text: 'Purchase any indicator or trading guide; subscriptions activate 72 hours after successful payment.' }),
          h('a', { class: 'btn-primary btn-sm', href: '/products', text: 'Browse products' })));
        return;
      }
      entries.forEach(function (e) {
        var o = e.o, it = e.it, qty = Number(it.quantity || 1);
        var dur = Number(it.durationMonths || 1);
        var iSub = subStatusOf(o, it);
        var statusLabel = iSub.label;
        var chipCls = 'dash-chip ' + iSub.chipClass;
        var canDl = o.token && iSub.active;
        var durText = dur + (dur === 1 ? ' calendar month' : ' calendar months');
        var paidDisplay = (typeof it.amountCents === 'number')
          ? T.cents(it.amountCents)
          : (Array.isArray(o.items) && o.items.length === 1 && typeof o.amount === 'number' ? T.cents(o.amount) : '—');
        var card = h('div', { class: 'panel dash-order', style: 'margin-top:14px' },
          h('div', { class: 'dash-oh' },
            h('div', {},
              h('strong', { text: it.name }),
              h('div', { class: 'note', text: (o.id ? 'Order #' + o.id + ' · ' : '') + (o.placed_at ? 'Paid ' + fmtSubDate(o.placed_at) : 'Payment date unavailable') })),
            h('div', { class: 'dash-or' },
              h('span', { class: chipCls, text: statusLabel }),
              canDl ? h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' }) : null,
              h('a', { class: 'btn-sm ghost', href: '/subscriptions.html?product=' + encodeURIComponent(it.id), text: iSub.active ? 'Extend' : 'Renew' }),
              h('a', { class: 'btn-sm ghost', href: '/success.html?session_id=' + encodeURIComponent(e.s), text: 'Open order' }))),
          h('div', { class: 'sub-grid' },
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Quantity' }), h('div', { class: 'v', text: String(qty) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Duration' }), h('div', { class: 'v', text: durText })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Amount paid' }), h('div', { class: 'v', text: paidDisplay })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription from' }), h('div', { class: 'v', text: fmtSubDate(iSub.from) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Subscription to' }), h('div', { class: 'v', text: fmtSubDate(iSub.to) })),
            h('div', { class: 'sub-kv' }, h('div', { class: 'k', text: 'Remaining period' }), h('div', { class: 'v', text: remainingPeriodLabel(iSub) }))));
        pane.appendChild(card);
      });
    };
    // ---- Refunds tab: customers apply here (reason, zip email, date paid, PDF proof) ----
    var showRefunds = function (list) {
      var pane = $('#dashRefunds'); if (!pane) return; pane.textContent = '';
      pane.appendChild(h('div', { class: 'tws-step-tag', text: 'GUARANTEE & SUPPORT' }));
      pane.appendChild(h('h2', { class: 'dash-h', style: 'margin-top:4px', text: 'Refunds' }));
      pane.appendChild(h('p', { class: 'note', text: 'Ask for a full refund within the refund window. Tell us why and attach proof of payment (PDF) if you have it. We will email you each step.' }));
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
      var msg = h('p', { class: 'msg', role: 'status' });
      var reason = h('textarea', { class: 'form-input', rows: 3, maxlength: 500, required: 'true', 'aria-label': 'Reason for refund' });
      var zip = h('input', { class: 'form-input', type: 'email', maxlength: 200, placeholder: 'Leave blank to use your order email', 'aria-label': 'Email to send the refund zip file to' });
      var paid = h('input', { class: 'form-input', type: 'date', max: new Date().toISOString().slice(0, 10), required: 'true', 'aria-label': 'Date you paid' });
      var pdf = h('input', { type: 'file', accept: 'application/pdf,.pdf', 'aria-label': 'PDF proof of payment (optional)' });
      var btn = h('button', { class: 'btn-sm', type: 'button', style: 'cursor:pointer;border:0', text: 'Apply for refund' });
      var field = function (labelText, el, hint) {
        return h('label', { style: 'display:block;margin-top:12px' }, h('span', { style: 'display:block;font-weight:600;margin-bottom:4px', text: labelText }), el, hint ? h('span', { class: 'note', style: 'display:block;margin-top:4px', text: hint }) : null);
      };
      var fields = [field('Why do you want a refund?', reason),
        field('Email to send the refund zip file to', zip, 'Optional. We also email your order address.'), field('Date you paid', paid, 'The date on your bank or card statement.'),
        field('Proof of payment (PDF, optional)', pdf, 'Up to 5 MB. A receipt or bank statement helps us verify quickly.')].filter(Boolean);
      btn.addEventListener('click', function () {
        var r = reason.value.trim(), f = pdf.files && pdf.files[0];
        if (!r) return status(msg, 'Please tell us why you want a refund.', false);
        if (!paid.value) return status(msg, 'Please enter the date you paid.', false);
        if (f && f.size > 5 * 1024 * 1024) return status(msg, 'The PDF is larger than 5 MB. Please choose a smaller file.', false);
        if (f && !(f.type === 'application/pdf' || /\.pdf$/i.test(f.name))) return status(msg, 'Please upload a PDF file.', false);
        btn.disabled = true; status(msg, 'Sending your request…', true);
        var send = function (proof) {
          T.post('/api/refund', { session_id: x.s, reason: r, delivery_email: zip.value.trim(), payment_date: paid.value, proof_pdf: proof || '', proof_name: f ? f.name : '' })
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
        rvBox.appendChild(h('h2', { class: 'section-title', style: 'margin:30px 0 8px', text: 'What customers say' }));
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
      o.items.forEach(function (it) {
        var iSub = subStatusOf(o, it);
        var locked = !iSub.active;
        var lockText = iSub.status === 'expired' ? 'Subscription expired' : iSub.status === 'refunded' ? 'Refunded' : 'Unavailable';
        box.appendChild(h('div', { class: 'citem' }, h('div', {}, h('strong', { text: it.name + ' × ' + it.quantity }),
          (iSub.from && iSub.to) ? h('div', { class: 'note', style: 'margin-top:4px', text: 'Subscription: ' + fmtSubDate(iSub.from) + ' → ' + fmtSubDate(iSub.to) + ' (' + iSub.label + ')' }) : null,
          o.licenses.filter(function (l) { return l.id === it.id; }).map(function (l) { return h('div', { style: 'margin-top:6px' }, 'Licence key: ', h('span', { class: 'key', text: l.key })); })),
          locked ? h('span', { class: 'dash-chip ' + iSub.chipClass, text: lockText }) : h('a', { class: 'btn-sm', href: '/download/' + o.token + '/' + it.id, text: 'Download' })));
      });
      if (o.status === 'refund_requested') box.appendChild(h('p', { style: 'margin-top:16px', text: 'Your refund request was received. We will review it soon.' }));
      else if (o.refundable) {
        box.appendChild(h('h3', { style: 'margin-top:22px', text: 'Request a refund' }));
        box.appendChild(h('p', { class: 'note', style: 'margin-bottom:8px', text: 'Full refund until ' + new Date(o.refundUntil).toLocaleDateString() + '. Apply in your dashboard with your reason and proof of payment.' }));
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
            var sCard = h('div', { class: 'panel dash-order', style: 'margin-bottom:14px' },
              h('div', { class: 'dash-oh' },
                h('div', {},
                  h('strong', { text: 'Order #' + o.id + ' · ' + o.items.map(function (i) { return i.name + ' ×' + i.quantity; }).join(', ') }),
                  h('div', { class: 'note', text: new Date(o.paid_at || o.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + T.cents(o.amount) + ' · ' + o.status.replace('_', ' ') })),
                h('div', { class: 'dash-or' },
                  h('span', { class: 'dash-chip ' + subStatusOf(o).chipClass, text: subStatusOf(o).label }),
                  h('a', { class: 'btn-sm', href: '/success.html?session_id=' + encodeURIComponent(o.session_id), text: 'Open order' }))),
              subPanel(o, o.session_id, { showOrderLink: false }));
            list.appendChild(sCard);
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
      var card = h('div', { class: 'panel dash-order', style: 'margin-bottom:14px' },
        h('div', { class: 'dash-oh' },
          h('div', {},
            h('strong', { text: 'Order #' + o.id + ' · ' + o.items.map(function (i) { return i.name + ' ×' + i.quantity; }).join(', ') }),
            h('div', { class: 'note', text: new Date(o.paid_at || o.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) + ' · ' + T.cents(o.amount) + ' · ' + o.status.replace('_', ' ') })),
          h('div', { class: 'dash-or' },
            h('span', { class: 'dash-chip ' + subStatusOf(o).chipClass, text: subStatusOf(o).label }),
            h('a', { class: 'btn-sm', href: '/success.html?session_id=' + encodeURIComponent(o.session_id), text: 'Open order' }))),
        subPanel(o, o.session_id, { showOrderLink: false }));
      mo.appendChild(card);
    });
  });
  setDays();
})();
