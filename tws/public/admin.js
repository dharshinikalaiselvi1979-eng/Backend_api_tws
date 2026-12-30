(function () {
  var NATH = window.TWS_ROLE === 'nathan', SKEY = NATH ? 'twsNathan' : 'twsAdmin';
  var root = document.getElementById('root'), tok = null, tab = location.hash === '#live' ? 'live' : (location.hash === '#partner' && !NATH ? 'partner' : 'dashboard'), data = {}, editing = null, timer = null;
  try { tok = sessionStorage.getItem(SKEY); } catch (e) {}
  function h(tag, props) { var el = document.createElement(tag);
    for (var k in (props || {})) { var v = props[k]; if (k === 'text') el.textContent = v; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c === null || c === undefined) continue; if (Array.isArray(c)) c.forEach(function (x) { el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); }); else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el; }
  var cents = function (n) { return '$' + (n / 100).toFixed(2); }, when = function (d) { return d ? new Date(d).toLocaleString() : ''; };
  var authPrompting = false;
  var modalQueue = Promise.resolve();
  function showModal(opts) {
    var p = modalQueue.then(function () {
      return new Promise(function (resolve) {
        var isConfirm = opts.kind === 'confirm';
        var accent = opts.kind === 'error' ? 'rgba(248,113,113,.55)' : opts.kind === 'success' ? 'rgba(52,211,153,.55)' : 'rgba(139,92,246,.48)';
        var pillColor = opts.kind === 'error' ? '#f87171' : opts.kind === 'success' ? '#34d399' : '#a78bfa';
        var pillBg = opts.kind === 'error' ? 'rgba(127,29,29,.28)' : opts.kind === 'success' ? 'rgba(6,78,59,.28)' : 'rgba(124,58,237,.18)';
        var pillLabel = opts.kind === 'error' ? 'ERROR' : opts.kind === 'success' ? 'SUCCESS' : 'CONFIRM ACTION';
        var overlay = h('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': opts.title || pillLabel,
          'data-tws-top-modal': '1',
          style: 'position:fixed;inset:0;z-index:10020;background:rgba(2,3,8,.76);backdrop-filter:blur(8px);display:grid;place-items:center;padding:20px'
        });
        var box = h('div', {
          style: 'background:linear-gradient(155deg,rgba(15,21,46,.97) 0%,rgba(20,11,42,.98) 54%,rgba(4,6,13,.99) 100%);border:1px solid ' + accent + ';border-radius:20px;padding:26px 28px;width:min(460px,100%);box-shadow:0 24px 64px rgba(0,0,0,.72),inset 0 1px 0 rgba(255,255,255,.08);color:#f8fafc'
        });
        box.appendChild(h('span', {
          text: pillLabel,
          style: 'display:inline-block;padding:3px 10px;border-radius:999px;font-size:.72rem;font-weight:800;letter-spacing:.09em;color:' + pillColor + ';background:' + pillBg + ';border:1px solid ' + accent
        }));
        box.appendChild(h('h2', { text: opts.title || (isConfirm ? 'Confirm action' : pillLabel), style: 'margin:12px 0 8px;font-size:1.3rem;color:#fff' }));
        if (opts.text) box.appendChild(h('p', { text: opts.text, style: 'margin:0 0 14px;color:#cbd5e1;font-size:.95rem;line-height:1.55;white-space:pre-line' }));
        var promptInp = null, cbInp = null;
        if (isConfirm && opts.promptLabel) {
          promptInp = h('input', { type: 'text', value: opts.promptValue || '', placeholder: opts.promptPlaceholder || '', style: 'margin:4px 0 12px' });
          box.appendChild(h('label', { text: opts.promptLabel, style: 'margin-top:6px' }));
          box.appendChild(promptInp);
        }
        if (isConfirm && opts.checkboxLabel) {
          cbInp = h('input', { type: 'checkbox' });
          cbInp.checked = !!opts.checkboxDefault;
          box.appendChild(h('label', { class: 'chk', style: 'margin:8px 0 12px;color:#cbd5e1;font-weight:600' }, cbInp, opts.checkboxLabel));
        }
        var closed = false;
        function close(res) {
          if (closed) return;
          closed = true;
          document.removeEventListener('keydown', onKey);
          if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
          resolve(res);
        }
        function onKey(ev) {
          if (ev.key === 'Escape') { ev.preventDefault(); close(isConfirm ? { ok: false, value: null, checked: false } : true); }
        }
        document.addEventListener('keydown', onKey);
        overlay.addEventListener('click', function (ev) {
          if (ev.target === overlay) close(isConfirm ? { ok: false, value: null, checked: false } : true);
        });
        var btns = h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:18px;gap:10px' });
        if (isConfirm) {
          var cancelBtn = h('button', { type: 'button', class: 'btn g', text: opts.cancelText || 'Cancel', onclick: function () { close({ ok: false, value: null, checked: false }); } });
          var yesBtn = h('button', { type: 'button', class: opts.danger ? 'btn d' : 'btn', text: opts.yesText || 'Yes', onclick: function () { close({ ok: true, value: promptInp ? promptInp.value : '', checked: cbInp ? cbInp.checked : false }); } });
          btns.appendChild(cancelBtn);
          btns.appendChild(yesBtn);
          box.appendChild(btns);
          overlay.appendChild(box);
          document.body.appendChild(overlay);
          (promptInp || yesBtn).focus();
        } else {
          var okBtn = h('button', { type: 'button', class: 'btn', text: opts.okText || 'OK', onclick: function () { close(true); } });
          btns.appendChild(okBtn);
          box.appendChild(btns);
          overlay.appendChild(box);
          document.body.appendChild(overlay);
          okBtn.focus();
        }
      });
    });
    modalQueue = p.catch(function () {});
    return p;
  }
  var confirmPopup = function (opts) {
    var cfg = typeof opts === 'string' ? { text: opts } : (opts || {});
    return showModal(Object.assign({ kind: 'confirm' }, cfg));
  };
  var noticePopup = function (kind, title, text) {
    return showModal({ kind: kind, title: title, text: text });
  };
  function handleAuthExpired() {
    clearTimeout(timer);
    tok = null;
    try { sessionStorage.removeItem(SKEY); } catch (x) {}
    if (authPrompting) return;
    authPrompting = true;
    noticePopup('error', 'Login Expired', 'Your login session has expired or the token is no longer valid. Please sign in again.').then(function () {
      authPrompting = false;
      login('Your session expired. Please sign in again.');
    });
  }
  function api(url, body, method) {
    var o = { headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } };
    if (body !== undefined) { o.method = method || 'POST'; o.body = JSON.stringify(body); }
    else if (method) { o.method = method; }
    return fetch(url, o).then(function (r) {
      if (r.status === 401) { var e = new Error('Login expired. Please sign in again.'); e.auth = true; throw e; }
      return r;
    });
  }
  function json(url, body, method) {
    return api(url, body, method).then(function (r) {
      return r.text().then(function (txt) {
        var d = null;
        try { d = txt ? JSON.parse(txt) : {}; } catch (x) { d = null; }
        if (!r.ok) throw new Error((d && d.error) || ('Request failed (HTTP ' + r.status + ')'));
        if (d === null) throw new Error('Server returned an unexpected response.');
        return d;
      });
    });
  }
  function runAction(btn, opts) {
    var proceed = opts.confirm ? confirmPopup(opts.confirm) : Promise.resolve({ ok: true, value: '', checked: false });
    return proceed.then(function (choice) {
      if (!choice || !choice.ok) return null;
      var origText = btn ? btn.textContent : '';
      if (btn) {
        btn.disabled = true;
        if (opts.busyText) btn.textContent = opts.busyText;
      }
      var setAll = function (on) {
        if (Array.isArray(opts.lockBtns)) opts.lockBtns.forEach(function (b) { if (b) b.disabled = on; });
      };
      setAll(true);
      return Promise.resolve().then(function () { return opts.task(choice); }).then(function (res) {
        setAll(false);
        if (btn) { btn.disabled = false; btn.textContent = origText; }
        var suc = typeof opts.success === 'function' ? opts.success(res) : opts.success;
        if (suc) {
          var sObj = typeof suc === 'string' ? { title: 'Success', text: suc } : suc;
          if (opts.msgEl) { opts.msgEl.textContent = sObj.text || sObj.title; opts.msgEl.className = 'msg ok'; }
          return noticePopup('success', sObj.title || 'Success', sObj.text || '').then(function () { return res; });
        }
        return res;
      }).catch(function (e) {
        setAll(false);
        if (btn) { btn.disabled = false; btn.textContent = origText; }
        if (e && e.auth) { handleAuthExpired(); return null; }
        var reason = (e && e.message) ? e.message : 'Something went wrong.';
        if (opts.msgEl) { opts.msgEl.textContent = reason; opts.msgEl.className = 'msg bad'; }
        return noticePopup('error', opts.errorTitle || 'Action Failed', reason).then(function () { return null; });
      });
    });
  }
  function table(heads, rows) { return h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(function (x) { return h('th', { text: x }); }))), h('tbody', {}, rows))); }
  function td() { var a = [].slice.call(arguments); return h('tr', {}, a.map(function (c) { return h('td', {}, c == null ? '' : c); })); }

  function login(msg) {
    root.textContent = '';
    var inp = h('input', { type: 'password', id: 'tok', name: 'admin-access-token', autocomplete: 'new-password', 'aria-label': 'Admin token' }), m = h('p', { class: 'msg bad', role: 'alert', text: msg || '' });
    var subBtn = h('button', { class: 'btn', type: 'submit', text: 'Sign in' });
    root.appendChild(h('div', { class: 'login' }, h('form', { onsubmit: function (e) {
      e.preventDefault();
      var val = inp.value.trim();
      if (!val) { m.textContent = 'Please enter a token.'; return; }
      tok = val;
      try { sessionStorage.setItem(SKEY, tok); } catch (x) {}
      subBtn.disabled = true; subBtn.textContent = 'Signing in…';
      start(function () { subBtn.disabled = false; subBtn.textContent = 'Sign in'; });
    } },
      h('h1', { text: NATH ? "Nathan's dashboard" : 'Admin sign in' }), h('p', { class: 'sub', text: NATH ? "Enter Nathan's token. The admin token also works here." : 'Enter the admin token shown when the server starts.' }), h('label', { for: 'tok', text: NATH ? 'Token' : 'Admin token' }), inp,
      h('p', {}, subBtn), m, h('p', { class: 'note' }, h('a', { href: '/', text: '← Back to the store' })))));
  }
  function start(onDone) {
    if (NATH) {
      json('/api/nathan/data').then(function (d) { data.nathan = d; shell(); }).catch(function (e) { if (onDone) onDone(); if (e.auth) { if (!onDone) { handleAuthExpired(); return; } try { sessionStorage.removeItem(SKEY); } catch (x) {} tok = null; login('Wrong token.'); } else login(e.message); });
      return;
    }
    json('/api/admin/orders').then(function (d) { data.orders = d; shell(); }).catch(function (e) { if (onDone) onDone(); if (e.auth) { if (!onDone) { handleAuthExpired(); return; } try { sessionStorage.removeItem(SKEY); } catch (x) {} tok = null; login('Wrong token.'); } else login(e.message); });
  }
  var ALL_TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['products', 'Product Management'], ['reviews', 'Reviews'], ['users', 'Users'], ['messages', 'Messages'], ['live', 'Live sessions'], ['refunds', 'Refunds'], ['registrations', 'Registrations'], ['codes', 'Discounts'], ['blog', 'Blog'], ['assistant', 'Assistant'], ['stripe', 'Stripe'], ['emails', 'Emails'], ['invitations', 'Invitations & Reminders'], ['partner', 'Partner API']];
  var NATHAN_TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['products', 'Product Management'], ['reviews', 'Reviews'], ['live', 'Live sessions'], ['registrations', 'Registrations'], ['invitations', 'Invitations & Reminders']];
  var TABS = NATH ? NATHAN_TABS : ALL_TABS;
  function shell() {
    root.textContent = '';
    var main = h('main', { id: 'view' });
    var side = h('aside', {}, h('div', { class: 'logo', text: NATH ? "Nathan's dashboard" : 'TWS Admin' }), TABS.map(function (t) {
      var cnt = t[0] === 'refunds' ? (data.orders ? data.orders.pendingRefunds : 0) : 0;
      var pr = cnt ? h('span', { class: 'badge', text: String(cnt) }) : null;
      return h('button', { class: 'nav', 'data-tab': t[0], 'aria-current': String(tab === t[0]), onclick: function () { clearTimeout(timer); tab = t[0]; editing = null; shell(); } }, t[1], pr);
    }), h('div', { style: 'flex:1' }), h('a', { class: 'nav', href: '/', text: 'View store ↗' }),
      h('button', { class: 'nav', onclick: function () { try { sessionStorage.removeItem(SKEY); } catch (x) {} location.reload(); } }, 'Sign out'));
    root.appendChild(h('div', { class: 'app' }, side, main)); view(main);
  }
  function view(main) {
    if (NATH && !NATHAN_TABS.some(function (t) { return t[0] === tab; })) tab = 'dashboard';
    var f = { dashboard: dash, orders: orders, products: productManagementTab, reviews: reviewsTab, users: users, messages: messages, live: liveSessions, refunds: refundsTab, registrations: registrationsTab, codes: codes, blog: blog, assistant: assistant, stripe: stripeTab, emails: emails, invitations: invitationsTab, partner: partnerTab }[tab];
    f(main);
  }

  function fmtSubUtc(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    return isNaN(d.getTime())
      ? '—'
      : d.toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';
  }
  function parsedOrderItems(o) {
    if (!o) return [];
    if (Array.isArray(o.subscriptionItems)) return o.subscriptionItems;
    if (Array.isArray(o.items)) return o.items;
    try { return JSON.parse(o.items || '[]'); } catch (e) { return []; }
  }
  function resolveItemSubDisplay(o, item) {
    var st = String((o && (o.status || o.order_status)) || 'pending').toLowerCase();
    var failed = Boolean(o && o.last_payment_error && st === 'pending') || st === 'failed';
    var fromIso = (item && item.subscriptionFromDate) || (o && o.subscriptionFromDate) || null;
    var toIso = (item && item.subscriptionToDate) || (o && o.subscriptionToDate) || null;
    var actIso = (item && item.activatedAt) || (o && o.activatedAt) || null;
    var schedIso = (item && item.scheduledActivationAt) || (o && o.scheduledActivationAt) || fromIso;
    var state = (item && item.subscriptionState) || (o && o.subscriptionState) || '';
    if (!state) {
      if (st === 'refunded' || failed) state = 'not_applicable';
      else if (st !== 'paid' && st !== 'refund_requested') state = 'not_activated';
      else if (!fromIso || !toIso) state = 'not_recorded';
      else {
        var nowMs = Date.now(), fromMs = Date.parse(fromIso), toMs = Date.parse(toIso);
        if (!isNaN(toMs) && nowMs >= toMs) state = 'expired';
        else if (!actIso && !isNaN(fromMs) && nowMs < fromMs) state = 'activation_scheduled';
        else state = 'active';
      }
    }
    if (state === 'not_applicable') return { state: state, label: 'Not applicable', chipCls: 'expired', fromText: 'Not applicable', toText: 'Not applicable' };
    if (state === 'not_activated') return { state: state, label: 'Not activated', chipCls: 'pending', fromText: 'Not activated', toText: 'Not activated' };
    if (state === 'activation_scheduled') {
      return {
        state: state,
        label: 'Activation scheduled',
        chipCls: 'refund_requested',
        fromText: 'Activation scheduled',
        toText: 'Activation scheduled',
        tip: schedIso ? ('Scheduled activation: ' + fmtSubUtc(schedIso)) : ''
      };
    }
    if (state === 'not_recorded') return { state: state, label: 'Not recorded', chipCls: 'pending', fromText: '—', toText: '—' };
    if (state === 'expired') {
      return {
        state: state,
        label: 'Expired',
        chipCls: 'expired',
        fromText: fmtSubUtc(actIso || fromIso),
        toText: fmtSubUtc(toIso)
      };
    }
    return {
      state: 'active',
      label: 'Active',
      chipCls: 'paid',
      fromText: fmtSubUtc(actIso || fromIso),
      toText: fmtSubUtc(toIso)
    };
  }
  function expandOrderItems(o) {
    var items = parsedOrderItems(o);
    return items.length ? items : [{
      name: '—',
      quantity: 1,
      subscriptionState: o && o.subscriptionState,
      subscriptionFromDate: o && o.subscriptionFromDate,
      subscriptionToDate: o && o.subscriptionToDate,
      activatedAt: o && o.activatedAt,
      scheduledActivationAt: o && o.scheduledActivationAt
    }];
  }
  function flattenOrderRows(orderList, buildRow) {
    var out = [];
    (orderList || []).forEach(function (o) {
      var items = expandOrderItems(o);
      items.forEach(function (it, idx) {
        out.push(buildRow(o, it, idx, items.length));
      });
    });
    return out;
  }

  function isExcludedQaOrder(o) {
    if (!o) return false;
    var oid = Number(o.id);
    if (oid !== 173 && oid !== 174 && oid !== 175) return false;
    var em = String(o.email || '').trim().toLowerCase();
    var nm = String(o.customer_name || o.name || '').trim().toLowerCase();
    if (em && em !== 'qa-tws@example.com' && nm !== 'qa tws tester') return false;
    return true;
  }

  function dash(m) {
    if (NATH) {
      var nd = data.nathan || {}, s = nd.summary || {}, recentOrders = (nd.orders || []).filter(function (o) { return !isExcludedQaOrder(o); });
      m.appendChild(h('h1', { text: "Nathan's dashboard" })); m.appendChild(h('p', { class: 'sub', text: 'Subscription deliveries, live sessions, registrations, reviews, and member invitations.' }));
      var nItems = [['Paid orders', s.orders || 0], ['Packs sent', s.sent || 0], ['Downloaded', s.downloaded || 0], ['Reviews', s.reviews || 0], ['Average rating', s.rating ? s.rating.toFixed(1) + '★' : '—']];
      m.appendChild(h('div', { class: 'cards' }, nItems.map(function (x) { return h('div', { class: 'card' }, h('div', { class: 'k', text: x[0] }), h('div', { class: 'v', text: String(x[1]) })); })));
      m.appendChild(h('div', { class: 'row', style: 'margin-top:14px;gap:10px;flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', text: 'View Orders →', onclick: function () { clearTimeout(timer); tab = 'orders'; shell(); } }),
        h('button', { class: 'btn g', type: 'button', text: 'Live sessions →', onclick: function () { clearTimeout(timer); tab = 'live'; shell(); } }),
        h('button', { class: 'btn g', type: 'button', text: 'Invitations & Reminders →', onclick: function () { clearTimeout(timer); tab = 'invitations'; shell(); } })));
      m.appendChild(membersCard(true));
      m.appendChild(h('h2', { text: 'Recent paid orders' }));
      var nathDashRows = flattenOrderRows(recentOrders.slice(0, 8), function (x, it, idx, total) {
        var st = x.order_status || x.status || 'paid';
        var subInfo = resolveItemSubDisplay(x, it);
        var cust = x.customer_name || x.name ? h('div', {}, h('strong', { text: x.customer_name || x.name }), h('div', { class: 'note', text: x.email })) : (x.email || '—');
        var oidCell = total > 1 ? h('div', {}, h('span', { text: '#' + x.id }), h('div', { class: 'note', text: 'Item ' + (idx + 1) + '/' + total })) : ('#' + x.id);
        var amtCell = total > 1 ? (typeof it.amountCents === 'number' ? cents(it.amountCents) : '—') : cents(x.amount);
        var stBadge = h('span', Object.assign({ class: 'st ' + subInfo.chipCls, text: subInfo.label }, subInfo.tip ? { title: subInfo.tip } : {}));
        return td(oidCell, cust, it.name || '—', String(it.quantity || 1), stBadge, h('span', { style: 'white-space:nowrap', text: subInfo.fromText }), h('span', { style: 'white-space:nowrap', text: subInfo.toText }), amtCell, h('span', { class: 'st ' + st, text: st.replace('_', ' ') }), when(x.paid_at || x.created_at || x.placed_at));
      });
      m.appendChild(nathDashRows.length
        ? table(['Order ID', 'Customer', 'Product', 'Qty', 'Subscription Status', 'Subscription From', 'Subscription To', 'Amount Paid', 'Payment Status', 'Order Date'], nathDashRows)
        : h('p', { class: 'note', text: 'No orders yet.' }));
      clearTimeout(timer); timer = setTimeout(function () { if (tab === 'dashboard') json('/api/nathan/data').then(function (d) { data.nathan = d; shell(); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); }); }, 15000);
      return;
    }
    var o = data.orders, t = o.totals;
    m.appendChild(h('h1', { text: 'Dashboard' })); m.appendChild(h('p', { class: 'sub', text: 'A quick look at the store.' }));
    var items = [['Paid orders', t.orders], ['Revenue', cents(t.cents)], ['Today', cents(t.todayCents)], ['Refund requests', o.pendingRefunds], ['Signed-in users', o.users], ['Messages', o.messages], ['Active codes', o.activeCodes]];
    m.appendChild(h('div', { class: 'cards' }, items.map(function (x) { return h('div', { class: 'card' }, h('div', { class: 'k', text: x[0] }), h('div', { class: 'v', text: String(x[1]) })); })));
    m.appendChild(h('div', { class: 'card', style: 'margin-top:14px' }, h('div', { class: 'k', text: 'Next live session' }), h('div', { style: 'margin-top:4px;font-weight:700', text: o.live ? o.live.when + ' · ' + o.live.title + ' · ' + o.live.registrants + ' registered' : 'None scheduled. Open the Live sessions tab to set one.' })));
    m.appendChild(membersCard(true));
    m.appendChild(h('p', { class: 'note', style: 'margin-top:14px', text: 'Stripe: ' + (o.stripeMode === 'live' ? 'LIVE mode (real money). ' : 'test mode (no real money). ') + (o.tickerOff ? 'Market ticker: off (TICKER=off in .env).' : 'Market ticker: crypto is live (Binance). US stocks: ' + (o.tickerStocks ? 'live (Finnhub).' : 'off. Add FINNHUB_API_KEY to .env (free key at finnhub.io) and restart.')) }));
    m.appendChild(h('h2', { text: 'Latest orders' }));
    var admDashRows = flattenOrderRows((o.orders || []).filter(function (x) { return !isExcludedQaOrder(x); }).slice(0, 6), function (x, it, idx, total) {
      var subInfo = resolveItemSubDisplay(x, it);
      var cust = x.customer_name ? h('div', {}, h('strong', { text: x.customer_name }), h('div', { class: 'note', text: x.email })) : (x.email || '—');
      var oidCell = total > 1 ? h('div', {}, h('span', { text: '#' + x.id }), h('div', { class: 'note', text: 'Item ' + (idx + 1) + '/' + total })) : ('#' + x.id);
      var amtCell = total > 1 ? (typeof it.amountCents === 'number' ? cents(it.amountCents) : '—') : cents(x.amount);
      var stBadge = h('span', Object.assign({ class: 'st ' + subInfo.chipCls, text: subInfo.label }, subInfo.tip ? { title: subInfo.tip } : {}));
      return td(oidCell, cust, it.name || '—', String(it.quantity || 1), stBadge, h('span', { style: 'white-space:nowrap', text: subInfo.fromText }), h('span', { style: 'white-space:nowrap', text: subInfo.toText }), amtCell, h('span', { class: 'st ' + x.status, text: x.status.replace('_', ' ') }), when(x.paid_at || x.created_at));
    });
    m.appendChild(admDashRows.length
      ? table(['Order ID', 'Customer', 'Product', 'Qty', 'Subscription Status', 'Subscription From', 'Subscription To', 'Amount Paid', 'Payment Status', 'Order Date'], admDashRows)
      : h('p', { class: 'note', text: 'No orders yet.' }));
    clearTimeout(timer); timer = setTimeout(function () { if (tab === 'dashboard') json('/api/admin/orders').then(function (d) { data.orders = d; shell(); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); }); }, 15000);
  }

  function orders(m) {
    m.appendChild(h('h1', { text: 'Orders' }));
    m.appendChild(h('p', { class: 'sub', text: 'Customer orders with live subscription start and end dates from Stripe payment confirmation.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), q = h('input', { type: 'search', placeholder: 'Search by customer, email, product, order # or status', 'aria-label': 'Search orders', style: 'max-width:380px' });
    var exp = NATH ? null : h('button', { class: 'btn g', type: 'button', text: 'Export CSV', onclick: function () {
      runAction(exp, {
        busyText: 'Exporting…',
        task: function () {
          return api('/api/admin/export.csv').then(function (r) {
            if (!r.ok) throw new Error('Export failed (HTTP ' + r.status + ')');
            return r.blob();
          }).then(function (b) {
            var url = URL.createObjectURL(b);
            var a = document.createElement('a'); a.href = url; a.download = 'orders.csv';
            document.body.appendChild(a); a.click();
            setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
          });
        },
        errorTitle: 'Export Failed',
        msgEl: msg
      });
    } });
    m.appendChild(h('div', { class: 'row', style: 'margin:14px 0' }, q, exp)); m.appendChild(msg);
    var holder = h('div'); m.appendChild(holder);
    function act(btn, lockBtns, id, action) {
      var confirmCfg = action === 'approve'
        ? { title: 'Approve Refund', text: 'Refund order #' + id + ' in full through Stripe?', yesText: 'Yes, refund' }
        : { title: 'Reject Refund Request', text: 'Decline the refund request for order #' + id + '?', promptLabel: 'Optional note to keep with this order', promptPlaceholder: 'Optional note', yesText: 'Yes, reject' };
      runAction(btn, {
        confirm: confirmCfg,
        busyText: action === 'approve' ? 'Refunding…' : 'Rejecting…',
        lockBtns: lockBtns,
        task: function (choice) {
          return json('/api/admin/refund', { id: id, action: action, note: choice.value || '' }).then(reload);
        },
        success: {
          title: action === 'approve' ? 'Refund Approved' : 'Refund Rejected',
          text: action === 'approve' ? 'Order #' + id + ' was refunded through Stripe.' : 'Refund request for order #' + id + ' was declined.'
        },
        errorTitle: 'Refund Action Failed',
        msgEl: msg
      });
    }
    function reload() {
      return NATH
        ? json('/api/nathan/data').then(function (d) { data.nathan = d; draw(); })
        : json('/api/admin/orders').then(function (d) { data.orders = d; draw(); });
    }
    function draw() {
      var term = q.value.toLowerCase().trim();
      var source = (NATH ? ((data.nathan && data.nathan.orders) || []) : ((data.orders && data.orders.orders) || [])).filter(function (o) { return !isExcludedQaOrder(o); });
      var filtered = source.filter(function (o) {
        if (!term) return true;
        var items = parsedOrderItems(o);
        var hay = [o.id, o.customer_name || o.name || '', o.email || '', o.status || o.order_status || '', o.subscriptionStateLabel || '', o.code || '', items.map(function (i) { return i.name; }).join(' ')].join(' ').toLowerCase();
        return hay.indexOf(term) > -1;
      });
      var rows = flattenOrderRows(filtered, function (o, it, idx, total) {
        var st = o.status || o.order_status || 'pending';
        var subInfo = resolveItemSubDisplay(o, it);
        var cname = o.customer_name || o.name || '—';
        var oidCell = total > 1 ? h('div', {}, h('span', { text: '#' + o.id }), h('div', { class: 'note', text: 'Item ' + (idx + 1) + '/' + total })) : ('#' + o.id);
        var a = h('div', { class: 'row' });
        if (idx === 0) {
          if (!NATH && st === 'refund_requested') {
            var appBtn = h('button', { class: 'btn s', type: 'button', text: 'Approve' });
            var rejBtn = h('button', { class: 'btn g s', type: 'button', text: 'Reject' });
            appBtn.addEventListener('click', function () { act(appBtn, [appBtn, rejBtn], o.id, 'approve'); });
            rejBtn.addEventListener('click', function () { act(rejBtn, [appBtn, rejBtn], o.id, 'reject'); });
            a.appendChild(h('div', { class: 'note', text: o.refund_reason || 'No reason given' }));
            a.appendChild(appBtn); a.appendChild(rejBtn);
          }
          if (!NATH && (st === 'paid' || st === 'refund_requested') && o.email) {
            var rsBtn = h('button', { class: 'btn g s', type: 'button', text: 'Resend receipt' });
            rsBtn.addEventListener('click', function () {
              runAction(rsBtn, {
                confirm: { title: 'Resend Receipt', text: 'Send the receipt email again to ' + o.email + '?', yesText: 'Yes, send' },
                busyText: 'Sending…',
                task: function () { return json('/api/admin/resend', { id: o.id }); },
                success: { title: 'Receipt Sent', text: 'Receipt sent (see Emails tab).' },
                errorTitle: 'Resend Failed',
                msgEl: msg
              });
            });
            a.appendChild(rsBtn);
          }
          if (NATH) a.appendChild(h('span', { class: 'note', text: o.downloaded_at ? 'Downloaded' : o.pack_sent_at ? 'Pack sent' : '—' }));
        } else {
          a.appendChild(h('span', { class: 'note', text: '—' }));
        }
        var link = (!NATH && idx === 0 && o.payment_intent && data.orders) ? h('a', { href: 'https://dashboard.stripe.com/' + (data.orders.stripeMode === 'live' ? '' : 'test/') + 'payments/' + o.payment_intent, target: '_blank', rel: 'noopener', class: 'note', text: ' · Stripe ↗' }) : null;
        var amtCell = total > 1
          ? (typeof it.amountCents === 'number' ? cents(it.amountCents) : (idx === 0 ? cents(o.amount) : '—'))
          : h('span', {}, cents(o.amount) + (o.code ? ' · ' + o.code : ''), link);
        if (total > 1 && idx === 0 && link) amtCell = h('span', {}, amtCell, link);
        var stBadge = h('span', Object.assign({ class: 'st ' + subInfo.chipCls, text: subInfo.label }, subInfo.tip ? { title: subInfo.tip } : {}));
        return td(
          oidCell,
          cname,
          o.email || '—',
          h('strong', { text: it.name || '—' }),
          String(it.quantity || 1),
          stBadge,
          h('span', { style: 'white-space:nowrap', text: subInfo.fromText }),
          h('span', { style: 'white-space:nowrap', text: subInfo.toText }),
          amtCell,
          h('span', { class: 'st ' + st, text: st.replace('_', ' ') }),
          when(o.paid_at || o.created_at || o.placed_at),
          a
        );
      });
      holder.textContent = '';
      holder.appendChild(rows.length
        ? table(['Order ID', 'Customer name', 'Customer email', 'Product', 'Qty', 'Subscription Status', 'Subscription From', 'Subscription To', 'Amount paid', 'Payment status', 'Order date', 'Actions'], rows)
        : h('p', { class: 'note', text: 'No matching orders found.' }));
    }
    q.addEventListener('input', draw); draw();
  }



  function reviewsTab(m) {
    m.appendChild(h('h1', { text: 'Reviews' })); m.appendChild(h('p', { class: 'sub', text: 'Reviews written by paying customers (one per order). They show on the Reviews page at once. Hide any you do not want shown.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), holder = h('div'); m.appendChild(msg); m.appendChild(holder);
    function load() {
      (NATH ? json('/api/nathan/data').then(function (d) { return d.reviews || []; }) : json('/api/admin/reviews')).then(function (l) {
        holder.textContent = '';
        holder.appendChild(l.length ? table(['Date', 'Name', 'Stars', 'Review', 'Product', 'Shown', ''], l.map(function (r) {
          var togBtn = h('button', { class: 'btn g s', type: 'button', text: r.hidden ? 'Show' : 'Hide' });
          var delBtn = NATH ? null : h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
          var lockList = [togBtn, delBtn];
          var set = function (btn, action) {
            var confirmCfg = action === 'delete'
              ? { title: 'Delete Review', text: 'Delete this review for good?', danger: true, yesText: 'Yes, delete' }
              : { title: (action === 'show' ? 'Show' : 'Hide') + ' Review', text: (action === 'show' ? 'Show' : 'Hide') + ' this review on the Reviews page?', yesText: 'Yes' };
            runAction(btn, {
              confirm: confirmCfg,
              busyText: action === 'delete' ? 'Deleting…' : 'Saving…',
              lockBtns: lockList,
              task: function () { return json(NATH ? '/api/nathan/reviews' : '/api/admin/reviews', { id: r.id, action: action }).then(load); },
              success: {
                title: action === 'delete' ? 'Review Deleted' : 'Review Updated',
                text: action === 'delete' ? 'The review has been deleted.' : ('The review is now ' + (action === 'show' ? 'shown.' : 'hidden.'))
              },
              errorTitle: 'Review Action Failed',
              msgEl: msg
            });
          };
          togBtn.addEventListener('click', function () { set(togBtn, r.hidden ? 'show' : 'hide'); });
          if (delBtn) delBtn.addEventListener('click', function () { set(delBtn, 'delete'); });
          var acts = h('div', { class: 'row' }, togBtn);
          if (delBtn) acts.appendChild(delBtn);
          return td(when(r.created_at), r.name, '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating), r.text, r.product, r.hidden ? 'Hidden' : 'Yes', acts);
        })) : h('p', { class: 'note', text: 'No reviews yet.' }));
      }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { msg.textContent = e.message; msg.className = 'msg bad'; } });
    }
    load();
  }

  function users(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; users(mm); };
    m.appendChild(h('h1', { text: 'Users' })); m.appendChild(h('p', { class: 'sub', text: 'People who signed in with Google. Each new user gets a welcome email at their Google address.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), holder = h('div'); m.appendChild(msg); m.appendChild(holder);
    json('/api/admin/users').then(function (a) {
      if (!a.length) { holder.appendChild(h('p', { class: 'note', text: 'Nobody has signed in yet. Google sign-in appears on the website once GOOGLE_CLIENT_ID is set in .env (see GOOGLE-LOGIN-SETUP.txt).' })); return; }
      holder.appendChild(table(['Name', 'Email', 'Joined', 'Last sign-in', 'Orders', 'Welcome email', ''], a.map(function (u) {
        var welBtn = h('button', { class: 'btn g s', type: 'button', text: 'Send welcome again' });
        var delBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
        welBtn.addEventListener('click', function () {
          runAction(welBtn, {
            confirm: { title: 'Resend Welcome Email', text: 'Send the welcome email again to ' + u.email + '?', yesText: 'Yes, send' },
            busyText: 'Sending…',
            lockBtns: [welBtn, delBtn],
            task: function () {
              return json('/api/admin/users', { action: 'welcome', id: u.id }).then(function (r) {
                if (!r.sent) throw new Error('The email could not be delivered. See the Emails tab for the reason.');
                return r;
              });
            },
            success: { title: 'Welcome Email Sent', text: 'Welcome email sent to ' + u.email + '.' },
            errorTitle: 'Email Not Delivered',
            msgEl: msg
          }).then(function (res) { if (res) view2(); });
        });
        delBtn.addEventListener('click', function () {
          runAction(delBtn, {
            confirm: { title: 'Delete User', text: 'Delete ' + u.email + '? Their orders stay in Orders.', danger: true, yesText: 'Yes, delete' },
            busyText: 'Deleting…',
            lockBtns: [welBtn, delBtn],
            task: function () { return json('/api/admin/users', { action: 'delete', id: u.id }); },
            success: { title: 'User Deleted', text: u.email + ' has been deleted.' },
            errorTitle: 'Delete Failed',
            msgEl: msg
          }).then(function (res) { if (res) view2(); });
        });
        return td(h('div', { style: 'display:flex;align-items:center;gap:8px' }, u.picture ? h('img', { src: u.picture, alt: '', width: 26, height: 26, referrerpolicy: 'no-referrer', style: 'border-radius:50%' }) : null, u.name), u.email, when(u.created_at), when(u.last_login), String(u.orders),
          h('span', { class: 'st ' + (u.welcome_ok ? 'paid' : 'refund_requested'), text: u.welcome_ok ? 'Sent' : u.welcomed_at ? 'Not delivered' : 'Not sent' }),
          h('div', { class: 'row' }, welBtn, delBtn));
      })));
    }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { msg.textContent = e.message; msg.className = 'msg bad'; } });
  }

  function messages(m) {
    m.appendChild(h('h1', { text: 'Messages' })); m.appendChild(h('p', { class: 'sub', text: 'Support requests, contact form messages, notification delivery statuses, and live session sign-ups.' }));
    var msg = h('p', { class: 'msg', role: 'status' });
    var holder = h('div', {}, h('p', { text: 'Loading…' }));
    m.appendChild(msg);
    m.appendChild(holder);
    function loadMessages() {
      json('/api/admin/inbox').then(function (a) {
        holder.textContent = '';
        if (!a.length) {
          holder.appendChild(h('p', { class: 'note', text: 'No support messages yet.' }));
          return;
        }
        holder.appendChild(table(['Ref ID', 'Date', 'Type', 'Subject / Category', 'Name', 'Email', 'Message', 'Notification', 'Actions'], a.map(function (x) {
          var isContact = x.kind === 'contact';
          var nStatus = x.notificationStatus || (isContact ? 'pending' : 'sent');
          var nCls = nStatus === 'sent' ? 'sent' : nStatus === 'failed' ? 'failed' : 'dry-run';
          var nNote = isContact
            ? (nStatus === 'sent' && x.notificationSentAt
              ? ('Sent to ' + (x.notificationRecipient || 'nvallinger@traderworkstation.com') + ' at ' + when(x.notificationSentAt))
              : (x.notificationError ? x.notificationError : ('To: ' + (x.notificationRecipient || 'nvallinger@traderworkstation.com'))))
            : 'Live registration';
          var nCell = h('div', {},
            h('span', { class: 'st ' + nCls, text: nStatus }),
            h('div', { class: 'note', text: nNote }));
          var actCell = h('span', { class: 'note', text: '—' });
          if (isContact && nStatus !== 'sent') {
            var retryBtn = h('button', { type: 'button', class: 'btn g s', text: 'Retry notification' });
            retryBtn.addEventListener('click', function () {
              runAction(retryBtn, {
                confirm: { title: 'Retry Support Notification', text: 'Send notification email for ' + (x.referenceId || ('#' + x.id)) + ' to ' + (x.notificationRecipient || 'nvallinger@traderworkstation.com') + '?', yesText: 'Yes, send' },
                busyText: 'Sending…',
                task: function () { return json('/api/admin/inbox/' + x.id + '/retry', {}).then(function (resp) { loadMessages(); return resp; }); },
                success: function (resp) {
                  return resp && resp.sent
                    ? { title: 'Notification Sent', text: 'Support alert delivered for ' + (x.referenceId || ('#' + x.id)) + '.' }
                    : { title: 'Retry Completed', text: 'Delivery status: ' + ((resp && resp.message && resp.message.notificationStatus) || 'pending') + ((resp && resp.message && resp.message.notificationError) ? ' (' + resp.message.notificationError + ')' : '') };
                },
                errorTitle: 'Retry Failed',
                msgEl: msg
              });
            });
            actCell = retryBtn;
          }
          return td(
            x.referenceId || ('SUP-' + String(x.id).padStart(5, '0')),
            when(x.created_at),
            isContact ? 'Support' : 'Live session',
            isContact ? (x.subject || x.category || 'General Support') : '—',
            x.name,
            h('a', { href: 'mailto:' + x.email, text: x.email }),
            x.message,
            nCell,
            actCell
          );
        })));
      }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { holder.textContent = ''; holder.appendChild(h('p', { class: 'msg bad', text: e.message })); } });
    }
    loadMessages();
  }

  var sEdit = null;
  function streamCard(ref) {
    var box = h('div', { class: 'card', id: 'stream-settings-card', style: 'margin:0 0 22px' });
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var localInput = function (iso) { var d = new Date(iso); return isNaN(d) ? '' : d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes()); };
    function load() { json('/api/admin/stream').then(draw).catch(function (e) { if (e && e.auth) { handleAuthExpired(); return; } box.textContent = ''; box.appendChild(h('p', { class: 'msg bad', text: 'Live stream controls are not installed on the server yet. Run: node install-live.js  (' + e.message + ')' })); }); }
    if (ref) ref.reload = load;
    function draw(d) {
      var s = d.settings; box.textContent = '';
      var label = { off: 'Hidden', starting: 'Starting soon', live: 'LIVE now', ended: 'Ended' }[s.status] || s.status, msg = h('p', { class: 'msg', role: 'alert' });
      var provider = h('select', { 'aria-label': 'Where the stream comes from' }, h('option', { value: 'youtube', text: 'YouTube (public)' }), h('option', { value: 'mux', text: 'Mux (can be private)' })); provider.value = s.provider;
      var access = h('select', { 'aria-label': 'Who can watch' }, h('option', { value: 'public', text: 'Everyone' }), h('option', { value: 'customers', text: 'Paid customers only' })); access.value = s.access;
      var yt = h('input', { placeholder: 'Paste the YouTube link or the 11-character video ID', value: s.youtubeId || '' });
      var mx = h('input', { placeholder: 'Mux playback ID', value: s.muxPlaybackId || '' });
      var title = h('input', { maxlength: 100, placeholder: 'Session title', value: s.title || '' });
      var desc = h('textarea', { rows: 2, maxlength: 500, placeholder: 'What this session covers (optional)' }); desc.value = s.description || '';
      var startsAt = h('input', { type: 'datetime-local', value: s.startsAt ? localInput(s.startsAt) : '' });
      var ytRow = h('div', {}, h('label', { text: 'YouTube link or video ID' }), yt), mxRow = h('div', {}, h('label', { text: 'Mux playback ID' }), mx), acRow = h('div', {}, h('label', { text: 'Who can watch' }), access);
      var warn = h('p', { class: 'note' });
      function sync() {
        var isMux = provider.value === 'mux'; ytRow.style.display = isMux ? 'none' : ''; mxRow.style.display = isMux ? '' : 'none'; acRow.style.display = isMux ? '' : 'none';
        if (!isMux) access.value = 'public';
        warn.textContent = isMux && access.value === 'customers' ? (d.muxReady ? 'Only signed-in customers with a paid order (or who open their order link) can watch. The Mux playback ID must use the "signed" playback policy.' : 'Not ready: add MUX_SIGNING_KEY_ID and MUX_SIGNING_KEY_PRIVATE to .env, restart, then try again (see LIVE-SETUP.txt).') : isMux ? 'The Mux playback ID must use the "public" playback policy for a public stream.' : 'Anyone with the Live page link can watch.';
      }
      provider.addEventListener('change', sync); access.addEventListener('change', sync); sync();
      var payload = function () { return { provider: provider.value, access: provider.value === 'youtube' ? 'public' : access.value, youtubeId: yt.value, muxPlaybackId: mx.value, title: title.value, description: desc.value, startsAt: startsAt.value ? new Date(startsAt.value).toISOString() : '' }; };
      var saveBtn = h('button', { class: 'btn g', type: 'button', text: 'Save settings' });
      var startBtn = h('button', { class: 'btn g', type: 'button', text: 'Show "Starting soon"' });
      var liveBtn = h('button', { class: 'btn', type: 'button', text: s.status === 'live' ? 'Update live stream' : 'Go live' });
      var endBtn = h('button', { class: 'btn d', type: 'button', text: 'End session' });
      var offBtn = h('button', { class: 'btn g', type: 'button', text: 'Hide (no session)' });
      var streamBtns = [saveBtn, startBtn, liveBtn, endBtn, offBtn];
      var go = function (btn, action, askTitle, askText, okText, danger) {
        runAction(btn, {
          confirm: { title: askTitle, text: askText, danger: !!danger, yesText: 'Yes' },
          busyText: 'Saving…',
          lockBtns: streamBtns,
          task: function () { return json('/api/admin/stream', Object.assign({ action: action }, payload())).then(function (r) { draw(r); return r; }); },
          success: { title: 'Stream Updated', text: okText },
          errorTitle: 'Stream Update Failed',
          msgEl: msg
        });
      };
      saveBtn.addEventListener('click', function () { go(saveBtn, 'save', 'Save Stream Settings', 'Save these website live stream settings?', 'Live stream settings saved.'); });
      startBtn.addEventListener('click', function () { go(startBtn, 'starting', 'Show "Starting Soon"', 'Switch the Live page player to "Starting soon"?', 'Live page now shows "Starting soon".'); });
      liveBtn.addEventListener('click', function () { go(liveBtn, 'live', s.status === 'live' ? 'Update Live Stream' : 'Go Live', s.status === 'live' ? 'Save and push changes to the live stream player?' : 'Set the website player status to LIVE now?', s.status === 'live' ? 'Live stream updated.' : 'Website player is now LIVE.'); });
      endBtn.addEventListener('click', function () { go(endBtn, 'end', 'End Live Session', 'End the session? Viewers will see "This session has ended".', 'Live session marked as ended.', true); });
      offBtn.addEventListener('click', function () { go(offBtn, 'off', 'Hide Live Player', 'Hide the player (no active session) on the Live page?', 'Live player hidden.'); });
      box.appendChild(h('h2', { style: 'margin-top:0', text: 'Live stream (website player)' }));
      box.appendChild(h('p', { class: 'sub' }, 'Status: ', h('span', { class: 'st ' + (s.status === 'live' || s.status === 'starting' ? 'paid' : 'expired'), text: label }), ' The player appears on your ', h('a', { href: '/live.html', target: '_blank', rel: 'noopener', text: 'Live page' }), '. Your client starts the broadcast in OBS; here you only paste the video ID and press Go live.'));
      box.appendChild(h('div', { class: 'form' },
        h('div', { class: 'grid2', style: 'grid-template-columns:repeat(auto-fit,minmax(210px,1fr))' }, h('div', {}, h('label', { text: 'Stream comes from' }), provider), acRow, ytRow, mxRow, h('div', {}, h('label', { text: 'Title' }), title), h('div', {}, h('label', { text: 'Starts at (for the countdown, optional)' }), startsAt)),
        warn, h('label', { text: 'Description' }), desc,
        h('div', { class: 'row', style: 'margin-top:14px' },
          saveBtn, startBtn, liveBtn, endBtn, offBtn,
          h('a', { class: 'btn g', href: '/live.html', target: '_blank', rel: 'noopener', text: 'Preview page' })), msg,
        h('p', { class: 'note', text: 'Never paste an OBS stream key here. Tip: put your Live page address (https://your-site/live.html) in the "Join link" of a scheduled session below, so reminder emails send people to the player.' })));
      yt.setAttribute('data-tws-yt-id', '1');
      title.setAttribute('data-tws-stream-title', '1');
    }
    box.appendChild(h('p', { class: 'note', text: 'Loading…' })); load(); return box;
  }

  function youtubeCard(onSync) {
    var box = h('div', { class: 'card', id: 'youtube-oauth-card', style: 'margin:0 0 22px' });
    var onMsg = function (e) {
      if (e.origin === window.location.origin && e.data && e.data.type === 'tws-youtube-connected') load();
    };
    window.addEventListener('message', onMsg);
    function load() {
      if (!document.body.contains(box) && box._loadedOnce) { window.removeEventListener('message', onMsg); return; }
      box._loadedOnce = true;
      json('/api/youtube/status').then(draw).catch(function (e) {
        if (e && e.auth) { handleAuthExpired(); return; }
        box.textContent = '';
        box.appendChild(h('p', { class: 'msg bad', text: 'Could not load YouTube OAuth status: ' + e.message }));
      });
    }
    function draw(d) {
      box.textContent = '';
      var msg = h('p', { class: 'msg', role: 'status' }), broadcastsBox = h('div', { style: 'margin-top:12px' });
      var badge = d.connected
        ? h('span', { class: 'st paid', text: 'Connected' })
        : d.configured
          ? h('span', { class: 'st pending', text: 'Not connected' })
          : h('span', { class: 'st expired', text: 'Not configured' });
      box.appendChild(h('h2', { style: 'margin-top:0', text: 'YouTube account connection (OAuth)' }));
      box.appendChild(h('p', { class: 'sub' }, 'Status: ', badge,
        d.connected && d.channel && d.channel.title
          ? h('span', {}, ' · ', d.channel.url ? h('a', { href: d.channel.url, target: '_blank', rel: 'noopener', text: d.channel.title }) : d.channel.title)
          : ''));
      if (d.connected && d.channel) {
        box.appendChild(h('div', { class: 'row', style: 'align-items:center;gap:10px;margin:8px 0;flex-wrap:wrap' },
          d.channel.thumbnail ? h('img', { src: d.channel.thumbnail, alt: '', width: 32, height: 32, referrerpolicy: 'no-referrer', style: 'border-radius:50%' }) : null,
          h('div', { class: 'note', text: 'Channel ID: ' + d.channel.id + (d.channel.customUrl ? ' · ' + d.channel.customUrl : '') + (d.connectedAt ? ' · Connected ' + when(d.connectedAt) : '') })));
      } else if (!d.configured) {
        box.appendChild(h('p', { class: 'note', text: 'Replace the placeholder YouTube OAuth client ID and client secret in .env (keep customer Google Sign-In untouched), add the Redirect URI below in Google Cloud Console, and restart the server.' }));
      }
      if (d.lastError) {
        msg.className = 'msg bad';
        msg.textContent = 'Last OAuth error: ' + d.lastError;
      }
      box.appendChild(h('p', { class: 'note', style: 'word-break:break-all' }, 'Redirect URI: ', h('code', { text: d.redirectUri || (location.origin + '/api/youtube/callback') })));
      var conBtn = h('button', { class: 'btn', type: 'button', id: 'connect-youtube-btn', text: d.connected ? 'Reconnect YouTube' : 'Connect YouTube' });
      conBtn.addEventListener('click', function () {
        runAction(conBtn, {
          busyText: 'Opening…',
          task: function () {
            msg.className = 'msg'; msg.textContent = '';
            return json('/api/youtube/auth?from=' + encodeURIComponent(location.pathname)).then(function (r) {
              var pop = window.open(r.authUrl, 'twsYouTubeOAuth', 'width=540,height=700,resizable=yes,scrollbars=yes');
              if (!pop) window.location.href = r.authUrl;
              else {
                msg.className = 'msg ok';
                msg.textContent = 'Finish signing in inside the Google authorization window.';
              }
              return r;
            });
          },
          errorTitle: 'YouTube Auth Failed',
          msgEl: msg
        });
      });
      var acts = h('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' }, conBtn);
      if (d.connected) {
        var refBtn = h('button', { class: 'btn g', type: 'button', text: 'Refresh channel' });
        refBtn.addEventListener('click', function () {
          runAction(refBtn, {
            busyText: 'Refreshing…',
            task: function () { return json('/api/youtube/channel').then(function (r) { draw(r); return r; }); },
            errorTitle: 'Refresh Failed',
            msgEl: msg
          });
        });
        var brdBtn = h('button', { class: 'btn g', type: 'button', text: 'Load YouTube broadcasts' });
        brdBtn.addEventListener('click', function () {
          runAction(brdBtn, {
            busyText: 'Loading…',
            task: function () {
              msg.className = 'msg'; msg.textContent = ''; broadcastsBox.textContent = '';
              return json('/api/youtube/broadcasts').then(function (r) {
                if (!r.items || !r.items.length) { broadcastsBox.appendChild(h('p', { class: 'note', text: 'No live or upcoming YouTube broadcasts found on this channel yet.' })); return r; }
                broadcastsBox.appendChild(table(['Broadcast', 'Status', 'Scheduled', ''], r.items.map(function (b) {
                  return td(
                    h('div', {}, h('strong', { text: b.title }), h('div', { class: 'note', text: b.id })),
                    b.lifeCycleStatus || b.privacyStatus || '—',
                    b.scheduledStartTime ? when(b.scheduledStartTime) : '—',
                    h('button', { class: 'btn g s', type: 'button', text: 'Use video ID', onclick: function () {
                      var inp = document.querySelector('[data-tws-yt-id="1"]');
                      var tInp = document.querySelector('[data-tws-stream-title="1"]');
                      if (inp) { inp.value = b.id; inp.focus(); }
                      if (tInp && !tInp.value && b.title) tInp.value = b.title.slice(0, 100);
                      msg.className = 'msg ok'; msg.textContent = 'Filled video ID ' + b.id + ' into the website player below.';
                    } })
                  );
                })));
                return r;
              });
            },
            errorTitle: 'Broadcasts Failed',
            msgEl: msg
          });
        });
        var chkBtn = h('button', { class: 'btn g', type: 'button', text: 'Check live now' });
        chkBtn.addEventListener('click', function () {
          runAction(chkBtn, {
            busyText: 'Checking…',
            task: function () {
              msg.className = 'msg'; msg.textContent = 'Checking YouTube for an active broadcast…';
              return json('/api/youtube/sync', {}).then(function (r) {
                draw(r.status);
                if (onSync) onSync();
                var st = (r.stream && r.stream.settings) || {};
                var msgEl = box.querySelector('p.msg');
                var txt = st.status === 'live' && st.youtubeId
                  ? 'Live broadcast active (' + st.youtubeId + ') — website player updated automatically.'
                  : st.status === 'starting' && st.youtubeId
                    ? 'Broadcast starting (' + st.youtubeId + ') — Live page shows Starting soon.'
                    : 'Checked YouTube: no active live broadcast right now.';
                if (msgEl) { msgEl.className = 'msg ok'; msgEl.textContent = txt; }
                return txt;
              });
            },
            success: function (txt) { return { title: 'YouTube Checked', text: txt }; },
            errorTitle: 'Check Failed',
            msgEl: msg
          });
        });
        var disBtn = h('button', { class: 'btn d', type: 'button', text: 'Disconnect' });
        disBtn.addEventListener('click', function () {
          runAction(disBtn, {
            confirm: { title: 'Disconnect YouTube', text: 'Disconnect your YouTube account from TWS?', danger: true, yesText: 'Yes, disconnect' },
            busyText: 'Disconnecting…',
            task: function () { return json('/api/youtube/disconnect', {}).then(function (r) { draw(r.status); return r; }); },
            success: { title: 'YouTube Disconnected', text: 'Your YouTube account has been disconnected.' },
            errorTitle: 'Disconnect Failed',
            msgEl: msg
          });
        });
        acts.appendChild(refBtn); acts.appendChild(brdBtn); acts.appendChild(chkBtn); acts.appendChild(disBtn);
      }
      box.appendChild(acts);
      if (d.connected) {
        var autoCb = h('input', { type: 'checkbox' });
        autoCb.checked = d.autoDetect !== false;
        autoCb.addEventListener('change', function () {
          var nextVal = autoCb.checked;
          runAction(autoCb, {
            confirm: { title: 'Update Auto-Detect Setting', text: (nextVal ? 'Enable' : 'Pause') + ' automatic YouTube OBS broadcast detection?', yesText: 'Yes, save' },
            task: function () {
              return json('/api/admin/stream', { action: 'save', autoDetect: nextVal }).then(function (res) {
                load();
                if (onSync) onSync();
                return res;
              });
            },
            success: { title: 'Setting Saved', text: nextVal ? 'Auto-detect live OBS broadcasts is enabled.' : 'Auto-detect paused.' },
            errorTitle: 'Save Failed',
            msgEl: msg
          }).then(function (res) {
            if (!res) autoCb.checked = !nextVal;
          });
        });
        var syncMeta = d.autoSync || {};
        var syncNote = d.autoDetect === false
          ? 'Auto-detection paused (manual Go live only).'
          : syncMeta.active
            ? 'Checking YouTube every ' + (syncMeta.pollSeconds || 25) + 's automatically when OBS goes live.' + (syncMeta.lastCheckedAt ? ' Last check: ' + when(syncMeta.lastCheckedAt) + ' (' + (syncMeta.lastResult || 'idle') + ').' : '')
            : 'Auto-detection will activate once stream provider is YouTube.';
        box.appendChild(h('div', { style: 'margin-top:12px;padding-top:10px;border-top:1px solid var(--border,rgba(148,163,184,.2))' },
          h('label', { class: 'chk' }, autoCb, 'Auto-detect live OBS broadcasts from YouTube and go live on TWS automatically'),
          h('p', { class: 'note', style: 'margin:4px 0 0', text: syncNote })
        ));
      }
      box.appendChild(msg);
      box.appendChild(broadcastsBox);
    }
    box.appendChild(h('p', { class: 'note', text: 'Loading YouTube status…' })); load(); return box;
  }

  // ---- registered members of the live sessions (full list on Live sessions, short list on Dashboard) ----
  // ---- Refunds: customer requests, Verify (refund through Stripe) and Revoke (not verified) ----
  function refundsTab(m) {
    m.appendChild(h('h1', { text: 'Refund requests' }));
    m.appendChild(h('p', { class: 'sub', text: 'Customers apply from their dashboard. Verify refunds the money through Stripe and emails the customer. Revoke declines the request and emails the customer.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), list = [], holder = h('div');
    var filt = h('select', { 'aria-label': 'Filter refund requests' }, [['requested', 'Waiting for review'], ['verified', 'Verified'], ['revoked', 'Not verified'], ['all', 'All']].map(function (f) { return h('option', { value: f[0], text: f[1] }); }));
    m.appendChild(h('div', { class: 'row', style: 'margin:14px 0' }, filt)); m.appendChild(msg); m.appendChild(holder);
    function openProof(btn, x) {
      runAction(btn, {
        busyText: 'Opening…',
        task: function () {
          return api('/api/admin/refund-proof/' + x.id).then(function (r) {
            if (!r.ok) throw new Error('No proof file for this refund.');
            return r.blob();
          }).then(function (b) { window.open(URL.createObjectURL(b), '_blank'); });
        },
        errorTitle: 'Could Not Open Proof',
        msgEl: msg
      });
    }
    function act(btn, lockBtns, x, action) {
      var confirmCfg = action === 'approve'
        ? { title: 'Verify & Refund', text: 'Verify this refund for order #' + x.id + '? Stripe will refund $' + (x.amount / 100).toFixed(2) + ' to the customer.', yesText: 'Yes, verify & refund' }
        : { title: 'Revoke Refund Request', text: 'Decline the refund request for order #' + x.id + ' and email the customer?', promptLabel: 'Reason to show the customer (optional)', promptPlaceholder: 'Optional reason', yesText: 'Yes, revoke' };
      runAction(btn, {
        confirm: confirmCfg,
        busyText: action === 'approve' ? 'Refunding…' : 'Rejecting…'.replace('Rejecting', 'Revoking'),
        lockBtns: lockBtns,
        task: function (choice) {
          return json('/api/admin/refund', { id: x.id, action: action, note: choice.value || '' }).then(load);
        },
        success: {
          title: action === 'approve' ? 'Refund Verified' : 'Refund Revoked',
          text: action === 'approve' ? 'Verified. The customer has been emailed.' : 'Revoked. The customer has been emailed.'
        },
        errorTitle: action === 'approve' ? 'Refund Failed' : 'Revoke Failed',
        msgEl: msg
      });
    }
    function draw() {
      var f = filt.value, rows = list.filter(function (x) { return f === 'all' || x.status === f; });
      holder.textContent = '';
      if (!rows.length) { holder.appendChild(h('p', { class: 'note', text: 'No refund requests in this view.' })); return; }
      var LABEL = { requested: ['Waiting', 'refund_requested'], verified: ['Verified', 'paid'], revoked: ['Not verified', 'expired'], none: ['—', 'expired'] };
      holder.appendChild(table(['Requested', 'Order', 'Customer', 'Amount', 'Paid on', 'Reason', 'Zip goes to', 'Proof', 'Status', 'Actions'], rows.map(function (x) {
        var st = LABEL[x.status] || LABEL.none, acts = h('div', { class: 'row' });
        if (x.status === 'requested') {
          var vBtn = h('button', { class: 'btn s', type: 'button', text: 'Verify' });
          var rBtn = h('button', { class: 'btn g s', type: 'button', text: 'Revoke' });
          vBtn.addEventListener('click', function () { act(vBtn, [vBtn, rBtn], x, 'approve'); });
          rBtn.addEventListener('click', function () { act(rBtn, [vBtn, rBtn], x, 'reject'); });
          acts.appendChild(vBtn);
          acts.appendChild(rBtn);
        }
        var proofBtn = x.proof ? h('button', { class: 'btn g s', type: 'button', text: 'Open PDF' }) : null;
        if (proofBtn) proofBtn.addEventListener('click', function () { openProof(proofBtn, x); });
        return td(when(x.requested_at), h('div', {}, '#' + x.id, h('div', { class: 'note', text: x.product })), h('div', {}, x.name || '', x.name ? h('br') : '', x.email),
          '$' + (x.amount / 100).toFixed(2), x.payment_date || '', h('div', { text: x.reason || '—' }),
          x.delivery_email || 'Order email',
          proofBtn || h('span', { class: 'note', text: 'None' }),
          h('div', {}, h('span', { class: 'st ' + st[1], text: st[0] }), x.decision_note ? h('div', { class: 'note', text: x.decision_note }) : ''), acts);
      })));
    }
    function load() { return json('/api/admin/refunds').then(function (d) { list = d; draw(); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { msg.textContent = e.message; msg.className = 'msg bad'; } }); }
    filt.addEventListener('change', draw); load();
  }

  // ---- Registrations: everyone who registered for a live session ----
  function registrationsTab(m) {
    m.appendChild(h('h1', { text: 'Live session registrations' }));
    m.appendChild(h('p', { class: 'sub', text: 'Everyone who signed up for a live session, newest first.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), info = h('p', { class: 'note' }), data2 = null, holder = h('div');
    var sel = h('select', { 'aria-label': 'Filter by session' }, [h('option', { value: 'all', text: 'All sessions' })]);
    var q = h('input', { type: 'search', placeholder: 'Search name, email or message', 'aria-label': 'Search registrations', style: 'max-width:340px' });
    var csv = h('button', { class: 'btn g s', text: 'Download CSV' });
    m.appendChild(h('div', { class: 'row', style: 'margin:14px 0;gap:10px;flex-wrap:wrap' }, sel, q, csv)); m.appendChild(info); m.appendChild(msg); m.appendChild(holder);
    function rowsNow() {
      var s = sel.value, t = q.value.toLowerCase().trim();
      return (data2 ? data2.members : []).filter(function (x) {
        var okSession = s === 'all' || (s === 'none' ? !x.sessionId : x.sessionId === s);
        return okSession && (!t || (x.name + ' ' + x.email + ' ' + x.message).toLowerCase().indexOf(t) > -1);
      });
    }
    function draw() {
      var rows = rowsNow();
      info.textContent = rows.length + ' shown' + (data2 ? ' · ' + data2.totals.all + ' in total · ' + data2.totals.customers + ' paying customers' : '');
      holder.textContent = '';
      holder.appendChild(rows.length ? table(['Registered', 'Name', 'Email', 'Session', 'Paying customer', 'Message'], rows.map(function (x) {
        return td(when(x.registered_at), x.name || '', x.email, x.sessionTitle || 'Waiting for next session', x.customer ? 'Yes' : 'No', x.message || '');
      })) : h('p', { class: 'note', text: 'No registrations in this view.' }));
    }
    csv.addEventListener('click', function () {
      var out = [['Registered', 'Name', 'Email', 'Session', 'Paying customer', 'Message']].concat(rowsNow().map(function (x) { return [x.registered_at, x.name, x.email, x.sessionTitle, x.customer ? 'Yes' : 'No', x.message]; }));
      var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv' })); a.download = 'live-registrations.csv'; a.click();
    });
    sel.addEventListener('change', draw); q.addEventListener('input', draw);
    json(NATH ? '/api/nathan/live-members' : '/api/admin/live/members').then(function (d) {
      data2 = d;
      d.sessions.forEach(function (s) { sel.appendChild(h('option', { value: s.id, text: s.title + ' · ' + when(s.start) })); });
      sel.appendChild(h('option', { value: 'none', text: 'Waiting for next session' }));
      draw();
    }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { msg.textContent = e.message; msg.className = 'msg bad'; } });
  }

  function csvCell(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }
  function loadMembers() {
    return json(NATH ? '/api/nathan/live-members' : '/api/admin/live/members').catch(function (e) {
      if (e.auth) throw e;
      // older server without the members endpoint: build the list from the sessions endpoint (no customer flags)
      return json('/api/admin/sessions').then(function (d) {
        var members = [], sessions = d.items.map(function (x) {
          x.registrants.forEach(function (r) { members.push({ name: r.name, email: r.email, message: r.message, registered_at: r.created_at, sessionId: x.id, sessionTitle: x.title, customer: null, account: null }); });
          return { id: x.id, title: x.title, start: x.start, tz: x.tz, state: x.state, capacity: x.capacity || null, registered: x.registrants.length };
        });
        members.sort(function (a, b) { return String(b.registered_at).localeCompare(String(a.registered_at)); });
        return { sessions: sessions, members: members, totals: { all: members.length, customers: 0, waiting: d.interest || 0 }, basic: true };
      });
    });
  }
  function memberStatus(m) {
    if (m.customer === null || m.customer === undefined) return '';
    return m.customer ? h('span', { class: 'st paid', text: 'Customer' }) : m.account ? h('span', { class: 'st pending', text: 'Account' }) : h('span', { class: 'st expired', text: 'Visitor' });
  }
  function nextOf(d) {
    var up = d.sessions.filter(function (x) { return x.state === 'upcoming' || x.state === 'live'; });
    up.sort(function (a, b) { return String(a.start).localeCompare(String(b.start)); });
    return up[0] || null;
  }
  function membersCard(compact) {
    var box = h('div', { class: 'card', style: 'margin-top:14px' }), body = h('div', { class: 'note', text: 'Loading the list…' });
    box.appendChild(compact ? h('div', { class: 'k', text: 'Live session registrations' }) : h('h2', { text: 'Registered members', style: 'margin:0 0 4px' })); box.appendChild(body);
    loadMembers().then(function (d) { draw(d); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else body.textContent = 'Could not load the list: ' + e.message; });
    function draw(d) {
      body.textContent = ''; body.className = '';
      var nx = nextOf(d), sel = nx ? 's:' + nx.id : 'all', q = '';
      var holder = h('div'), stats = h('p', { class: 'note', style: 'margin:6px 0 10px' });
      if (compact) {
        var list = nx ? d.members.filter(function (m) { return m.sessionId === nx.id; }) : [];
        stats.textContent = nx ? nx.title + ' · ' + when(nx.start) + ' · ' + list.length + (nx.capacity ? ' of ' + nx.capacity : '') + ' registered' : 'No session is scheduled. ' + (d.totals.waiting ? d.totals.waiting + ' people are on the waiting list.' : '');
        body.appendChild(stats);
        if (list.length) body.appendChild(table(['Registered', 'Name', 'Email', 'Status'], list.slice(0, 8).map(function (m) { return td(when(m.registered_at), m.name, m.email, memberStatus(m)); })));
        else if (nx) body.appendChild(h('p', { class: 'note', text: 'Nobody has registered for this session yet.' }));
        body.appendChild(h('p', { style: 'margin-top:10px' }, h('button', { class: 'btn g s', text: list.length > 8 ? 'See all ' + list.length + ' members' : 'Open the full list', onclick: function () { tab = 'live'; editing = null; shell(); } })));
        return;
      }
      var pick = h('select', { 'aria-label': 'Show members of' }), search = h('input', { type: 'search', placeholder: 'Search name, email or message', 'aria-label': 'Search members' });
      function opt(v, t) { var o = h('option', { value: v, text: t }); pick.appendChild(o); }
      if (nx) opt('s:' + nx.id, 'Next session: ' + nx.title + ' (' + nx.registered + ')');
      opt('all', 'Everyone (' + d.totals.all + ')');
      d.sessions.forEach(function (x) { if (!nx || x.id !== nx.id) opt('s:' + x.id, x.title + ' · ' + new Date(x.start).toLocaleDateString() + ' (' + x.registered + ')'); });
      opt('waiting', 'Waiting list: no session was scheduled (' + d.totals.waiting + ')');
      pick.value = sel;
      function current() {
        var qq = q.trim().toLowerCase();
        return d.members.filter(function (m) {
          if (sel === 'waiting' ? m.sessionId : sel !== 'all' && 's:' + m.sessionId !== sel) return false;
          return !qq || (m.name + ' ' + m.email + ' ' + m.message + ' ' + m.sessionTitle).toLowerCase().indexOf(qq) !== -1;
        });
      }
      function render() {
        var list = current(), cust = list.filter(function (m) { return m.customer; }).length; holder.textContent = '';
        stats.textContent = list.length + ' shown' + (d.basic ? '' : ' · ' + cust + ' already customers') + ' · ' + d.totals.all + ' in total';
        if (!list.length) { holder.appendChild(h('p', { class: 'note', text: d.totals.all ? 'No one matches this filter.' : 'Nobody has registered yet. People register with the Reserve my spot form on the home page (#live).' })); return; }
        holder.appendChild(table(['Registered', 'Name', 'Email', 'Status', 'Session', 'Why they want to join'], list.map(function (m) {
          return td(when(m.registered_at), m.name, m.email, memberStatus(m), m.sessionId ? m.sessionTitle : 'Waiting list', m.message);
        })));
      }
      pick.addEventListener('change', function () { sel = pick.value; render(); });
      search.addEventListener('input', function () { q = search.value; render(); });
      var copyB = h('button', { class: 'btn g s', text: 'Copy emails', onclick: function (e) {
        var seen = {}, t = current().filter(function (m) { var k = m.email.toLowerCase(); return seen[k] ? false : (seen[k] = true); }).map(function (m) { return m.email; }).join(', ');
        if (!t) return; if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { e.target.textContent = 'Copied'; }, function () { window.prompt('Copy these emails:', t); }); else window.prompt('Copy these emails:', t);
      } });
      var csvB = h('button', { class: 'btn g s', text: 'Download CSV', onclick: function () {
        var rows = [['Registered', 'Name', 'Email', 'Customer', 'Has account', 'Session', 'Message']].concat(current().map(function (m) {
          return [m.registered_at, m.name, m.email, m.customer === null ? '' : m.customer ? 'yes' : 'no', m.account === null ? '' : m.account ? 'yes' : 'no', m.sessionId ? m.sessionTitle : 'Waiting list', m.message]; }));
        var blob = new Blob(['﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
        var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'live-registrations-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
      } });
      body.appendChild(h('div', { class: 'row', style: 'margin-top:8px;flex-wrap:wrap;align-items:flex-end' }, h('div', { style: 'flex:2 1 260px' }, pick), h('div', { style: 'flex:1 1 200px' }, search), copyB, csvB));
      body.appendChild(stats); body.appendChild(holder); render();
      if (!d.basic) body.appendChild(h('p', { class: 'note', style: 'margin-top:8px', text: 'Customer = has a paid order. Account = has signed in on the website. Visitor = neither yet.' }));
    }
    return box;
  }

  function liveSessions(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; liveSessions(mm); };
    var tzName = (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || 'UTC', pad = function (n) { return (n < 10 ? '0' : '') + n; };
    var x = sEdit || null, d0 = x ? new Date(x.start) : null;
    m.appendChild(h('h1', { text: 'Live sessions' }));
    m.appendChild(h('p', { class: 'sub', text: 'Set the date and time of your next live session. Visitors see it on the home page in their own time zone.' }));
    var streamRef = {};
    m.appendChild(youtubeCard(function () { if (streamRef.reload) streamRef.reload(); }));
    m.appendChild(streamCard(streamRef));
    m.appendChild(membersCard(false));
    var title = h('input', { maxlength: 100, placeholder: 'Live session', value: x ? x.title : '' });
    var date = h('input', { type: 'date', value: d0 ? d0.getFullYear() + '-' + pad(d0.getMonth() + 1) + '-' + pad(d0.getDate()) : '' });
    var time = h('input', { type: 'time', value: d0 ? pad(d0.getHours()) + ':' + pad(d0.getMinutes()) : '19:00' });
    var dur = h('input', { type: 'number', min: 15, max: 480, value: x ? x.durationMin : 60 });
    var cap = h('input', { type: 'number', min: 0, placeholder: 'No limit', value: x && x.capacity ? x.capacity : '' });
    var desc = h('textarea', { rows: 3, maxlength: 500, placeholder: 'What will be covered (optional)' }); desc.value = x ? x.description || '' : '';
    var join = h('input', { placeholder: 'https://… (private: only emailed to people who registered)', value: x ? x.joinUrl || '' : '' });
    var open = h('input', { type: 'checkbox' }); open.checked = x ? x.open !== false : true; var msg = h('p', { class: 'msg', role: 'alert' });
    m.appendChild(h('h2', { text: x ? 'Edit session' : 'Schedule a session' }));
    var saveSessBtn = h('button', { class: 'btn', type: 'button', text: x ? 'Save changes' : 'Schedule session' });
    saveSessBtn.addEventListener('click', function () {
      if (!date.value || !time.value) {
        msg.textContent = 'Choose a date and a start time.'; msg.className = 'msg bad';
        noticePopup('error', 'Missing Date or Time', 'Choose a date and a start time.');
        return;
      }
      runAction(saveSessBtn, {
        confirm: { title: x ? 'Save Session Changes' : 'Schedule Session', text: x ? 'Save changes to this live session?' : 'Schedule this live session?', yesText: x ? 'Yes, save' : 'Yes, schedule' },
        busyText: 'Saving…',
        task: function () {
          return json('/api/admin/sessions', { id: x ? x.id : null, title: title.value, start: new Date(date.value + 'T' + time.value).toISOString(), tz: tzName, durationMin: dur.value, capacity: cap.value, description: desc.value, joinUrl: join.value, open: open.checked });
        },
        success: { title: x ? 'Session Saved' : 'Session Scheduled', text: x ? 'Live session changes saved.' : 'Live session scheduled.' },
        errorTitle: 'Save Failed',
        msgEl: msg
      }).then(function (res) { if (res) { sEdit = null; view2(); } });
    });
    m.appendChild(h('div', { class: 'form' },
      h('div', { class: 'grid2' }, h('div', {}, h('label', { text: 'Title' }), title), h('div', {}, h('label', { text: 'Date' }), date), h('div', {}, h('label', { text: 'Start time' }), time), h('div', {}, h('label', { text: 'Length (minutes)' }), dur), h('div', {}, h('label', { text: 'Spots (optional)' }), cap)),
      h('p', { class: 'note', text: 'Times use this computer\'s time zone (' + tzName + '). The website shows each visitor their own local time.' }),
      h('label', { text: 'Description' }), desc, h('label', { text: 'Join link' }), join,
      h('label', { class: 'chk', style: 'margin-top:12px' }, open, 'Registration is open'),
      h('div', { class: 'row', style: 'margin-top:14px' }, saveSessBtn,
        x ? h('button', { class: 'btn g', type: 'button', text: 'Cancel editing', onclick: function () { sEdit = null; view2(); } }) : null), msg));
    var regsBox = h('div'), holder = h('div'); m.appendChild(h('h2', { text: 'Your sessions' })); m.appendChild(holder); m.appendChild(regsBox);
    function showRegs(s) {
      regsBox.textContent = ''; regsBox.appendChild(h('h2', { text: 'Registered for: ' + s.title + ' (' + s.registrants.length + ')' }));
      if (s.registrants.length) regsBox.appendChild(h('p', {}, h('button', { class: 'btn g s', type: 'button', text: 'Copy all emails', onclick: function (e) { var t = s.registrants.map(function (r) { return r.email; }).join(', '); if (navigator.clipboard) navigator.clipboard.writeText(t); e.target.textContent = 'Copied'; } })));
      regsBox.appendChild(table(['Registered', 'Name', 'Email', 'Why they want to join'], s.registrants.map(function (r) { return td(when(r.created_at), r.name, r.email, r.message); })));
    }
    json('/api/admin/sessions').then(function (d) {
      if (d.interest) holder.appendChild(h('p', { class: 'note', text: d.interest + ' people left their details when no session was scheduled. See them in Messages.' }));
      holder.appendChild(table(['When', 'Session', 'Status', 'Registered', ''], d.items.map(function (s) {
        var label = { upcoming: 'Upcoming', live: 'Live now', ended: 'Ended', cancelled: 'Cancelled' }[s.state], cls = s.state === 'upcoming' || s.state === 'live' ? 'paid' : 'expired';
        var remBtn = (s.state === 'upcoming' || s.state === 'live') ? h('button', { class: 'btn s', type: 'button', text: 'Email reminder' }) : null;
        var canBtn = s.state !== 'ended' ? h('button', { class: 'btn g s', type: 'button', text: s.cancelled ? 'Restore' : 'Cancel' }) : null;
        var delBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
        var lockList = [remBtn, canBtn, delBtn];
        if (remBtn) remBtn.addEventListener('click', function () {
          if (!s.registrants.length) { noticePopup('error', 'No Registrants', 'Nobody has registered yet.'); return; }
          runAction(remBtn, {
            confirm: { title: 'Send Reminder Emails', text: 'Email the reminder' + (s.joinUrl ? ' with the join link' : ' (no join link set yet)') + ' to ' + s.registrants.length + ' people?', yesText: 'Yes, send' },
            busyText: 'Sending…',
            lockBtns: lockList,
            task: function () { return json('/api/admin/sessions', { action: 'remind', id: s.id }); },
            success: function (r) { return { title: 'Reminders Sent', text: 'Sent to ' + r.sent + ' people.' }; },
            errorTitle: 'Reminder Failed'
          });
        });
        if (canBtn) canBtn.addEventListener('click', function () {
          var canCancelEmail = !s.cancelled && s.registrants.length;
          runAction(canBtn, {
            confirm: {
              title: s.cancelled ? 'Restore Session' : 'Cancel Session',
              text: s.cancelled ? 'Restore "' + s.title + '" so visitors can register again?' : 'Cancel "' + s.title + '"?',
              checkboxLabel: canCancelEmail ? ('Also email the ' + s.registrants.length + ' registered people that it is cancelled') : '',
              danger: !s.cancelled,
              yesText: s.cancelled ? 'Yes, restore' : 'Yes, cancel session'
            },
            busyText: s.cancelled ? 'Restoring…' : 'Cancelling…',
            lockBtns: lockList,
            task: function (choice) { return json('/api/admin/sessions', { action: 'cancel', id: s.id, notify: !!choice.checked }); },
            success: { title: s.cancelled ? 'Session Restored' : 'Session Cancelled', text: s.cancelled ? 'The session has been restored.' : 'The session has been cancelled.' },
            errorTitle: 'Update Failed'
          }).then(function (res) { if (res) view2(); });
        });
        delBtn.addEventListener('click', function () {
          runAction(delBtn, {
            confirm: { title: 'Delete Session', text: 'Delete "' + s.title + '" permanently?', danger: true, yesText: 'Yes, delete' },
            busyText: 'Deleting…',
            lockBtns: lockList,
            task: function () { return json('/api/admin/sessions', { action: 'delete', id: s.id }); },
            success: { title: 'Session Deleted', text: 'The session has been deleted.' },
            errorTitle: 'Delete Failed'
          }).then(function (res) { if (res) view2(); });
        });
        return td(s.when, h('div', {}, h('strong', { text: s.title }), s.description ? h('div', { class: 'note', text: s.description }) : null), h('span', { class: 'st ' + cls, text: label }),
          s.registrants.length + (s.capacity ? ' of ' + s.capacity : ''),
          h('div', { class: 'row' }, h('button', { class: 'btn g s', type: 'button', text: 'Registrants', onclick: function () { showRegs(s); } }), h('button', { class: 'btn g s', type: 'button', text: 'Edit', onclick: function () { sEdit = s; view2(); window.scrollTo(0, 0); } }),
            remBtn, canBtn, delBtn));
      })));
    }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else holder.appendChild(h('p', { class: 'msg bad', text: e.message })); });
  }

  function codes(m) {
    m.appendChild(h('h1', { text: 'Discount Management' }));
    m.appendChild(h('p', { class: 'sub', text: 'Create and activate global website-wide discounts. Active discounts apply automatically to all eligible products across the store and Stripe checkout without promo codes. Only one global discount can be active at a time.' }));
    var liveBanner = h('div', { class: 'card', style: 'margin-bottom:16px' }, h('p', { text: 'Loading active discount…' }));
    m.appendChild(liveBanner);
    var msg = h('p', { class: 'msg', role: 'status' }),
      c = h('input', { placeholder: 'SPRING20', maxlength: 30 }),
      p = h('input', { type: 'number', min: 1, max: 90, placeholder: '20' }),
      sd = h('input', { type: 'date' }),
      e = h('input', { type: 'date' }),
      u = h('input', { type: 'number', min: 1, placeholder: 'Unlimited' }),
      actCb = h('input', { type: 'checkbox' });
    actCb.checked = true;
    var createCodeBtn = h('button', { class: 'btn', type: 'button', text: 'Create Discount' });
    createCodeBtn.addEventListener('click', function () {
      runAction(createCodeBtn, {
        confirm: { title: 'Create Global Discount', text: 'Save discount "' + (c.value.trim().toUpperCase() || '(unnamed)') + '"' + (actCb.checked ? ' and activate it on the live website immediately (replacing any other active global discount)?' : ' as inactive?'), yesText: 'Yes, save' },
        busyText: 'Saving…',
        task: function () { return json('/api/admin/codes', { code: c.value, percent: p.value, starts: sd.value, expires: e.value, maxUses: u.value, active: !!actCb.checked }); },
        success: { title: 'Discount Saved', text: actCb.checked ? 'Global discount created and active across the website.' : 'Discount created as inactive.' },
        errorTitle: 'Create Failed',
        msgEl: msg
      }).then(function (res) { if (res) { tab = 'codes'; view2(); } });
    });
    m.appendChild(h('div', { class: 'form' },
      h('div', { class: 'grid2' },
        h('div', {}, h('label', { text: 'Discount Name / Code *' }), c),
        h('div', {}, h('label', { text: 'Percentage Off (1–90%) *' }), p),
        h('div', {}, h('label', { text: 'Start Date (optional)' }), sd),
        h('div', {}, h('label', { text: 'Expiry Date (optional)' }), e),
        h('div', {}, h('label', { text: 'Max Uses (optional)' }), u),
        h('div', { style: 'display:flex;align-items:flex-end;padding-bottom:6px' }, h('label', { class: 'chk' }, actCb, 'Activate on live website immediately'))),
      h('p', {}, createCodeBtn), msg));
    var holder = h('div', { style: 'margin-top:18px' }); m.appendChild(holder);
    function view2() { var mm = document.getElementById('view'); mm.textContent = ''; codes(mm); }
    function openDiscountEdit(x) {
      var overlay = h('div', {
        role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Edit Discount ' + x.code,
        style: 'position:fixed;inset:0;z-index:10010;background:rgba(2,3,8,.78);backdrop-filter:blur(8px);display:grid;place-items:center;padding:20px'
      });
      var box = h('div', {
        class: 'card',
        style: 'background:linear-gradient(155deg,rgba(15,21,46,.98) 0%,rgba(20,11,42,.98) 56%,rgba(4,6,13,.99) 100%);border:1px solid rgba(139,92,246,.5);border-radius:20px;padding:24px;width:min(520px,100%);max-height:90vh;overflow:auto'
      });
      var pctInp = h('input', { type: 'number', min: 1, max: 90, value: String(x.percent || '') });
      var startInp = h('input', { type: 'date', value: x.starts_at ? String(x.starts_at).slice(0, 10) : '' });
      var expInp = h('input', { type: 'date', value: x.expires_at ? String(x.expires_at).slice(0, 10) : '' });
      var maxInp = h('input', { type: 'number', min: 1, placeholder: 'Unlimited', value: x.max_uses ? String(x.max_uses) : '' });
      var edAct = h('input', { type: 'checkbox' }); edAct.checked = !!x.active;
      var fMsg = h('p', { class: 'msg', role: 'alert' });
      var saveBtn = h('button', { type: 'button', class: 'btn', text: 'Save Changes' });
      var cancelBtn = h('button', { type: 'button', class: 'btn g', text: 'Cancel', onclick: function () { overlay.remove(); } });
      saveBtn.addEventListener('click', function () {
        runAction(saveBtn, {
          lockBtns: [saveBtn, cancelBtn],
          busyText: 'Saving…',
          task: function () {
            return json('/api/admin/codes/' + encodeURIComponent(x.code), {
              percent: pctInp.value,
              starts: startInp.value,
              expires: expInp.value,
              maxUses: maxInp.value,
              active: !!edAct.checked
            }, 'PUT');
          },
          success: function () { overlay.remove(); view2(); return { title: 'Discount Updated', text: 'Updated global discount ' + x.code + '.' }; },
          errorTitle: 'Update Failed',
          msgEl: fMsg
        });
      });
      box.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:12px' },
        h('h2', { text: 'Edit Discount: ' + x.code, style: 'margin:0' }),
        h('button', { type: 'button', class: 'btn g s', text: 'Close', onclick: function () { overlay.remove(); } })));
      box.appendChild(h('div', { class: 'grid2' },
        h('div', {}, h('label', { text: 'Percentage Off (1–90%) *' }), pctInp),
        h('div', {}, h('label', { text: 'Max Uses (optional)' }), maxInp),
        h('div', {}, h('label', { text: 'Start Date (optional)' }), startInp),
        h('div', {}, h('label', { text: 'Expiry Date (optional)' }), expInp)));
      box.appendChild(h('label', { class: 'chk', style: 'margin-top:12px' }, edAct, 'Active on live website'));
      box.appendChild(h('div', { class: 'row', style: 'margin-top:16px' }, saveBtn, cancelBtn));
      box.appendChild(fMsg);
      overlay.appendChild(box);
      overlay.addEventListener('click', function (ev) { if (ev.target === overlay) overlay.remove(); });
      document.body.appendChild(overlay);
    }
    json('/api/admin/codes').then(function (resp) {
      var a = Array.isArray(resp) ? resp : (resp.items || []);
      var act = resp && resp.activeDiscount;
      liveBanner.textContent = '';
      if (act) {
        liveBanner.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap;gap:8px' },
          h('div', {}, h('strong', { text: 'Live on Website Right Now: ' + act.code + ' (−' + act.percent + '% OFF)' }),
            h('div', { class: 'note', text: 'Automatically applied across Products, Product Details, Cart, and Stripe Checkout.' })),
          h('span', { class: 'st paid', text: 'Active Global Discount' })));
      } else {
        liveBanner.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap;gap:8px' },
          h('div', {}, h('strong', { text: 'No Active Global Discount' }),
            h('div', { class: 'note', text: 'Create or activate a discount below to apply automatic store-wide savings.' })),
          h('span', { class: 'st expired', text: 'None Active' })));
      }
      var stLabel = { active: 'Active', scheduled: 'Scheduled', expired: 'Expired', used_up: 'Used Up', off: 'Off' };
      var stClass = { active: 'paid', scheduled: 'pending', expired: 'refunded', used_up: 'refund_requested', off: 'expired' };
      holder.appendChild(table(['Discount', 'Percent', 'Usage', 'Starts', 'Expires', 'Status', 'Actions'], a.map(function (x) {
        var st = x.status || (x.active ? 'active' : 'off');
        var editBtn = h('button', { class: 'btn g s', type: 'button', text: 'Edit', onclick: function () { openDiscountEdit(x); } });
        var togBtn = h('button', { class: x.active ? 'btn g s' : 'btn s', type: 'button', text: x.active ? 'Deactivate' : 'Activate' });
        var delBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
        togBtn.addEventListener('click', function () {
          runAction(togBtn, {
            confirm: { title: (x.active ? 'Deactivate' : 'Activate') + ' Discount', text: x.active ? ('Deactivate "' + x.code + '"? Products will immediately return to regular prices.') : ('Activate "' + x.code + '" (−' + x.percent + '%) across all eligible products immediately? Any other active discount will be turned off.'), yesText: 'Yes' },
            busyText: 'Updating…',
            lockBtns: [editBtn, togBtn, delBtn],
            task: function () { return json('/api/admin/codes', { action: 'toggle', code: x.code }); },
            success: { title: 'Discount Updated', text: 'Discount ' + x.code + ' updated cleanly.' },
            errorTitle: 'Update Failed',
            msgEl: msg
          }).then(function (res) { if (res) view2(); });
        });
        delBtn.addEventListener('click', function () {
          runAction(delBtn, {
            confirm: { title: 'Delete Discount', text: 'Delete discount ' + x.code + '? Historical orders stay preserved.', danger: true, yesText: 'Yes, delete' },
            busyText: 'Deleting…',
            lockBtns: [editBtn, togBtn, delBtn],
            task: function () { return json('/api/admin/codes', { action: 'delete', code: x.code }); },
            success: { title: 'Discount Deleted', text: 'Discount ' + x.code + ' deleted.' },
            errorTitle: 'Delete Failed',
            msgEl: msg
          }).then(function (res) { if (res) view2(); });
        });
        return td(
          h('strong', { text: x.code }),
          x.percent + '%',
          String(x.used || 0) + (x.max_uses ? ' / ' + x.max_uses : ' uses'),
          x.starts_at ? when(x.starts_at) : 'Immediate',
          x.expires_at ? when(x.expires_at) : 'No expiry',
          h('span', { class: 'st ' + (stClass[st] || 'expired'), text: stLabel[st] || 'Off' }),
          h('div', { class: 'row' }, editBtn, togBtn, delBtn));
      })));
    }).catch(function (err) { if (err && err.auth) handleAuthExpired(); else { msg.textContent = err.message; msg.className = 'msg bad'; } });
  }

  function blog(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; blog(mm); };
    if (editing !== null) {
      var p = editing || { title: '', category: 'Strategy', excerpt: '', body: '', published: true, image: '/images/product-placeholder.svg' };
      var t = h('input', { value: p.title, maxlength: 140 }), cat = h('select', {}, ['Strategy', 'Technical', 'Psychology', 'Risk', 'Crypto', 'Forex'].map(function (x) { return h('option', { value: x, selected: x === p.category ? 'selected' : null, text: x }); }));
      var ex = h('input', { value: p.excerpt, maxlength: 220, placeholder: 'Short summary (optional)' }), body = h('textarea', { rows: 16 }); body.value = p.body;
      var pub = h('input', { type: 'checkbox' }); pub.checked = p.published !== false; var msg = h('p', { class: 'msg', role: 'alert' });
      var currentBlogImg = p.image || '/images/product-placeholder.svg', uploadingBlogImg = false;
      var blogPrevImg = h('img', { src: currentBlogImg, alt: 'Blog cover preview', style: 'width:160px;height:94px;object-fit:cover;border-radius:10px;border:1px solid rgba(148,163,184,.28);background:#0b1024;flex-shrink:0', onerror: function () { this.src = '/images/product-placeholder.svg'; } });
      var blogImgText = h('div', { class: 'note', style: 'word-break:break-all', text: currentBlogImg });
      var blogImgStatus = h('div', { class: 'note', style: 'margin-top:4px' });
      var blogImgFile = h('input', { type: 'file', accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp', style: 'max-width:260px' });
      var blogResetImg = h('button', { type: 'button', class: 'btn g s', text: 'Use Placeholder' });
      blogResetImg.addEventListener('click', function () {
        currentBlogImg = '/images/product-placeholder.svg';
        blogPrevImg.src = currentBlogImg;
        blogImgText.textContent = currentBlogImg;
        blogImgStatus.textContent = 'Reset to clean placeholder (save article to apply).';
        blogImgStatus.style.color = '';
      });
      blogImgFile.addEventListener('change', function () {
        var f = blogImgFile.files && blogImgFile.files[0];
        if (!f) return;
        uploadingBlogImg = true;
        blogImgFile.disabled = true;
        blogImgStatus.textContent = 'Uploading image… 0%';
        blogImgStatus.style.color = '';
        uploadBlogImage(f, p.slug || '', function (pct) {
          blogImgStatus.textContent = 'Uploading image… ' + pct + '%';
        }).then(function (r) {
          uploadingBlogImg = false;
          blogImgFile.disabled = false;
          currentBlogImg = r.url;
          blogPrevImg.src = currentBlogImg;
          blogImgText.textContent = currentBlogImg;
          blogImgStatus.textContent = 'Uploaded (' + Math.max(1, Math.round((r.size || 0) / 1024)) + ' KB). Save article to apply.';
          blogImgStatus.style.color = '#34d399';
        }).catch(function (er) {
          uploadingBlogImg = false;
          blogImgFile.disabled = false;
          if (er && er.auth) { handleAuthExpired(); return; }
          blogImgStatus.textContent = er.message;
          blogImgStatus.style.color = '#f87171';
        });
      });

      m.appendChild(h('h1', { text: p.id ? 'Edit article' : 'New article' }));
      var saveBlogBtn = h('button', { class: 'btn', type: 'button', text: 'Save article' });
      saveBlogBtn.addEventListener('click', function () {
        if (uploadingBlogImg) { msg.textContent = 'Please wait for the image upload to finish.'; msg.className = 'msg bad'; return; }
        runAction(saveBlogBtn, {
          confirm: { title: p.id ? 'Save Article' : 'Publish Article', text: p.id ? 'Save changes to this article?' : 'Save this new article?', yesText: 'Yes, save' },
          busyText: 'Saving…',
          task: function () { return json('/api/admin/posts', { id: p.id, title: t.value, category: cat.value, excerpt: ex.value, body: body.value, published: pub.checked, image: currentBlogImg }); },
          success: { title: 'Article Saved', text: 'Blog article saved.' },
          errorTitle: 'Save Failed',
          msgEl: msg
        }).then(function (res) { if (res) { editing = null; view2(); } });
      });
      m.appendChild(h('div', { class: 'form' }, h('label', { text: 'Title' }), t, h('label', { text: 'Category' }), cat, h('label', { text: 'Summary' }), ex,
        h('label', { text: 'Upload Blog Image (JPG, PNG, or WebP)', style: 'margin-top:10px' }),
        h('div', { class: 'row', style: 'gap:14px;align-items:center;margin:6px 0 10px;flex-wrap:wrap' },
          blogPrevImg,
          h('div', { style: 'flex:1;min-width:210px' },
            h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, blogImgFile, blogResetImg),
            blogImgText,
            blogImgStatus)),
        h('label', { text: 'Text' }), body,
        h('p', { class: 'note', text: 'Leave a blank line between paragraphs. Start a line with ## to make a heading. Do not include performance claims or advice.' }),
        h('label', { class: 'chk' }, pub, 'Published (visible on the website)'),
        h('div', { class: 'row', style: 'margin-top:14px' }, saveBlogBtn,
          h('button', { class: 'btn g', type: 'button', text: 'Cancel', onclick: function () { editing = null; view2(); } })), msg));
      return;
    }
    m.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', {}, h('h1', { text: 'Blog' }), h('p', { class: 'sub', text: 'Articles shown on the website blog.' })), h('button', { class: 'btn', type: 'button', text: 'New article', onclick: function () { editing = false; view2(); } })));
    var holder = h('div'); m.appendChild(holder);
    json('/api/admin/posts').then(function (a) { holder.appendChild(table(['Image', 'Title', 'Category', 'Date', 'Status', ''], a.map(function (x) {
      var delBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
      delBtn.addEventListener('click', function () {
        runAction(delBtn, {
          confirm: { title: 'Delete Article', text: 'Delete "' + x.title + '"?', danger: true, yesText: 'Yes, delete' },
          busyText: 'Deleting…',
          task: function () { return json('/api/admin/posts', { action: 'delete', id: x.id }); },
          success: { title: 'Article Deleted', text: 'The article has been deleted.' },
          errorTitle: 'Delete Failed'
        }).then(function (res) { if (res) view2(); });
      });
      var thumb = h('img', { src: x.image || '/images/product-placeholder.svg', alt: x.title, style: 'width:68px;height:40px;object-fit:cover;border-radius:8px;border:1px solid rgba(148,163,184,.25);background:#0b1024', onerror: function () { this.src = '/images/product-placeholder.svg'; } });
      return td(thumb, h('a', { href: '/blog/' + x.slug, target: '_blank', text: x.title }), x.category, when(x.date), h('span', { class: 'st ' + (x.published ? 'paid' : 'expired'), text: x.published ? 'Published' : 'Draft' }),
        h('div', { class: 'row' }, h('button', { class: 'btn g s', type: 'button', text: 'Edit', onclick: function () { editing = x; view2(); } }), delBtn));
    }))); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else holder.appendChild(h('p', { class: 'msg bad', text: e.message })); });
  }

  var mb = function (n) { return (n / 1048576).toFixed(1) + ' MB'; };
  function uploadImageFile(endpoint, file, onp) {
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest(); x.open('PUT', endpoint); x.setRequestHeader('Authorization', 'Bearer ' + tok);
      x.upload.onprogress = function (e) { if (e.lengthComputable && onp) onp(Math.round(e.loaded * 100 / e.total)); };
      x.onload = function () {
        if (x.status === 401) { var ae = new Error('Login expired. Please sign in again.'); ae.auth = true; rej(ae); return; }
        var d = {}; try { d = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? res(d) : rej(new Error(d.error || 'Image upload failed.'));
      };
      x.onerror = function () { rej(new Error('Image upload failed. Is the server running?')); }; x.send(file);
    });
  }
  function uploadProductImage(file, productId, onp) {
    var q = 'name=' + encodeURIComponent(file.name) + (productId ? ('&productId=' + encodeURIComponent(productId)) : '');
    return uploadImageFile('/api/admin/product-images?' + q, file, onp);
  }
  function uploadBlogImage(file, postSlug, onp) {
    var q = 'name=' + encodeURIComponent(file.name) + (postSlug ? ('&postSlug=' + encodeURIComponent(postSlug)) : '');
    return uploadImageFile('/api/admin/blog-images?' + q, file, onp);
  }

  function assistant(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; assistant(mm); };
    m.appendChild(h('h1', { text: 'Assistant' })); m.appendChild(h('p', { class: 'sub', text: 'The chat helper on your website. It answers only questions about the site, knows what each visitor bought, and learns new blogs and strategies by itself.' }));
    var holder = h('div'); m.appendChild(holder);
    json('/api/admin/assistant').then(function (d) {
      var status = d.off ? 'Off (ASSISTANT=off in .env).' : d.provider ? 'AI answers are on (' + d.provider + ', model ' + d.model + '). Today: ' + d.daily.used + ' of ' + d.daily.max + ' AI answers used.' : 'Search mode: it answers from your site content without AI. Add ANTHROPIC_API_KEY to .env and restart for full AI answers.';
      status += ' Built-in knowledge: ' + d.builtin.answers + ' answers and ' + d.builtin.terms + ' trading terms (file knowledge.json).';
      holder.appendChild(h('div', { class: 'card', style: 'margin-bottom:18px' }, h('div', { class: 'k', text: 'Status' }), h('div', { style: 'margin-top:4px', text: status })));
      var t = h('input', { maxlength: 120, placeholder: 'e.g. How to apply the risk worksheet' }), txt = h('textarea', { rows: 5, maxlength: 4000, placeholder: 'What the assistant should know. Plain facts, no profit promises.' });
      var prod = h('select', {}, [h('option', { value: '', text: 'Whole website (any page)' })].concat(d.products.map(function (p) { return h('option', { value: p.id, text: p.name }); })));
      var bo = h('input', { type: 'checkbox' }), msg = h('p', { class: 'msg', role: 'alert' }), editId = null, title = h('h2', { text: 'Add a note' });
      var saveNoteBtn = h('button', { class: 'btn', type: 'button', text: 'Save note' });
      saveNoteBtn.addEventListener('click', function () {
        runAction(saveNoteBtn, {
          confirm: { title: editId ? 'Update Note' : 'Save Note', text: editId ? 'Save changes to this note?' : 'Save this note to the assistant knowledge base?', yesText: 'Yes, save' },
          busyText: 'Saving…',
          task: function () { return json('/api/admin/assistant', { id: editId, title: t.value, text: txt.value, productId: prod.value, buyersOnly: bo.checked }); },
          success: { title: 'Note Saved', text: 'Assistant note saved.' },
          errorTitle: 'Save Failed',
          msgEl: msg
        }).then(function (res) { if (res) view2(); });
      });
      holder.appendChild(title);
      holder.appendChild(h('div', { class: 'form' }, h('label', { text: 'Title' }), t, h('label', { text: 'Note' }), txt, h('label', { text: 'About' }), prod,
        h('label', { class: 'chk', style: 'margin-top:10px' }, bo, 'Only tell buyers of this guide (needs a guide selected)'),
        h('div', { class: 'row', style: 'margin-top:12px' }, saveNoteBtn), msg));
      holder.appendChild(h('h2', { text: 'Notes the assistant knows' }));
      holder.appendChild(table(['Title', 'About', 'Who sees it', ''], d.kb.map(function (k) {
        var pn = (d.products.filter(function (p) { return p.id === k.productId; })[0] || {}).name;
        var delNoteBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
        delNoteBtn.addEventListener('click', function () {
          runAction(delNoteBtn, {
            confirm: { title: 'Delete Note', text: 'Delete "' + k.title + '"?', danger: true, yesText: 'Yes, delete' },
            busyText: 'Deleting…',
            task: function () { return json('/api/admin/assistant', { action: 'delete', id: k.id }); },
            success: { title: 'Note Deleted', text: 'The note has been deleted.' },
            errorTitle: 'Delete Failed'
          }).then(function (res) { if (res) view2(); });
        });
        return td(h('div', {}, h('strong', { text: k.title }), h('div', { class: 'note', text: k.text.slice(0, 120) })), pn || 'Whole website', k.buyersOnly ? 'Buyers only' : 'Everyone',
          h('div', { class: 'row' }, h('button', { class: 'btn g s', type: 'button', text: 'Edit', onclick: function () { editId = k.id; t.value = k.title; txt.value = k.text; prod.value = k.productId || ''; bo.checked = !!k.buyersOnly; title.textContent = 'Edit note'; window.scrollTo(0, 0); } }),
            delNoteBtn));
      })));
      // ---- documents: teach the assistant from files and pasted text ----
      var dT = h('input', { maxlength: 120, placeholder: 'Name for this material (optional)' }), dF = h('input', { type: 'file', accept: '.pdf,.txt,.md,.csv,.json' });
      var dP = h('select', {}, [h('option', { value: '', text: 'Whole website (any question)' })].concat(d.products.map(function (p) { return h('option', { value: p.id, text: 'About: ' + p.name }); })));
      var dB = h('input', { type: 'checkbox' }), dX = h('textarea', { rows: 6, placeholder: 'Or paste text here. For question and answer lists, start lines with Q: and A:' }), dM = h('p', { class: 'msg', role: 'alert' });
      var addFileBtn = h('button', { class: 'btn', type: 'button', text: 'Add file' });
      var addTextBtn = h('button', { class: 'btn g', type: 'button', text: 'Add pasted text' });
      addFileBtn.addEventListener('click', function () {
        var f = dF.files[0];
        if (!f) { dM.textContent = 'Choose a file first.'; dM.className = 'msg bad'; noticePopup('error', 'No File Selected', 'Choose a file first.'); return; }
        runAction(addFileBtn, {
          confirm: { title: 'Add Document File', text: 'Upload "' + f.name + '" so the assistant can read it?', yesText: 'Yes, upload' },
          busyText: 'Uploading…',
          lockBtns: [addFileBtn, addTextBtn],
          task: function () {
            dM.className = 'msg'; dM.textContent = 'Uploading and reading…';
            return new Promise(function (res, rej) {
              var x = new XMLHttpRequest(); x.open('PUT', '/api/admin/assistant/upload?name=' + encodeURIComponent(f.name) + '&title=' + encodeURIComponent(dT.value) + '&productId=' + encodeURIComponent(dP.value) + '&buyersOnly=' + (dB.checked ? '1' : '0')); x.setRequestHeader('Authorization', 'Bearer ' + tok);
              x.onload = function () {
                if (x.status === 401) { var ae = new Error('Login expired. Please sign in again.'); ae.auth = true; rej(ae); return; }
                var r = {}; try { r = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? res(r) : rej(new Error(r.error || 'Upload failed.'));
              };
              x.onerror = function () { rej(new Error('Upload failed. Is the server still running?')); }; x.send(f);
            });
          },
          success: function (r) { return { title: 'Document Added', text: 'Added "' + r.doc.title + '" (' + r.doc.chunks + ' sections). The assistant can use it now.' }; },
          errorTitle: 'Upload Failed',
          msgEl: dM
        }).then(function (res) { if (res) view2(); });
      });
      addTextBtn.addEventListener('click', function () {
        runAction(addTextBtn, {
          confirm: { title: 'Add Pasted Text', text: 'Add this pasted text to the assistant knowledge base?', yesText: 'Yes, add' },
          busyText: 'Reading…',
          lockBtns: [addFileBtn, addTextBtn],
          task: function () {
            dM.className = 'msg'; dM.textContent = 'Reading…';
            return json('/api/admin/assistant', { action: 'adddoc', title: dT.value, text: dX.value, productId: dP.value, buyersOnly: dB.checked });
          },
          success: function (r) { return { title: 'Document Added', text: 'Added "' + r.doc.title + '" (' + r.doc.chunks + ' sections). The assistant can use it now.' }; },
          errorTitle: 'Add Failed',
          msgEl: dM
        }).then(function (res) { if (res) view2(); });
      });
      holder.appendChild(h('h2', { text: 'Teach it from your documents' }));
      holder.appendChild(h('p', { class: 'note', text: 'Add PDFs, text, Markdown, CSV or JSON files, or paste text. The assistant reads them and uses them to answer. Choose a guide and tick "buyers only" to keep paid content for people who bought it. CSV: columns question,answer. Text: lines starting Q: and A:.' }));
      holder.appendChild(h('div', { class: 'form' }, h('label', { text: 'Name' }), dT, h('label', { text: 'File (PDF, TXT, MD, CSV or JSON, up to 30 MB)' }), dF, h('label', { text: 'Or paste text' }), dX, h('label', { text: 'About' }), dP,
        h('label', { class: 'chk', style: 'margin-top:10px' }, dB, 'Only tell buyers of the chosen guide'),
        h('div', { class: 'row', style: 'margin-top:12px' }, addFileBtn, addTextBtn), dM));
      holder.appendChild(h('h2', { text: 'Documents the assistant has read' }));
      holder.appendChild(table(['Name', 'From', 'Who sees it', 'Size', ''], (d.docs || []).map(function (x) {
        var pn = (d.products.filter(function (p) { return p.id === x.productId; })[0] || {}).name;
        var delDocBtn = h('button', { class: 'btn d s', type: 'button', text: 'Delete' });
        delDocBtn.addEventListener('click', function () {
          runAction(delDocBtn, {
            confirm: { title: 'Delete Document', text: 'Delete "' + x.title + '"? The assistant will forget it.', danger: true, yesText: 'Yes, delete' },
            busyText: 'Deleting…',
            task: function () { return json('/api/admin/assistant', { action: 'deldoc', id: x.id }); },
            success: { title: 'Document Deleted', text: 'The document has been removed.' },
            errorTitle: 'Delete Failed'
          }).then(function (res) { if (res) view2(); });
        });
        return td(x.title, x.name || 'Pasted text', x.buyersOnly ? 'Buyers of ' + pn : pn ? 'Everyone (about ' + pn + ')' : 'Everyone', x.chunks + ' sections · ' + Math.round(x.chars / 1000) + ' KB of text', delDocBtn);
      })));
      var clearLogBtn = d.log.length ? h('button', { class: 'btn g s', type: 'button', text: 'Clear list' }) : null;
      if (clearLogBtn) clearLogBtn.addEventListener('click', function () {
        runAction(clearLogBtn, {
          confirm: { title: 'Clear Question Log', text: 'Clear the list of visitor questions?', danger: true, yesText: 'Yes, clear' },
          busyText: 'Clearing…',
          task: function () { return json('/api/admin/assistant', { action: 'clearlog' }); },
          success: { title: 'Log Cleared', text: 'Visitor question list cleared.' },
          errorTitle: 'Clear Failed'
        }).then(function (res) { if (res) view2(); });
      });
      holder.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;margin-top:26px' }, h('h2', { style: 'margin:0', text: 'What visitors asked' }), clearLogBtn));
      holder.appendChild(h('p', { class: 'note', text: 'Questions marked "Not answered" were outside the site or not found. Add a note above if they are real questions.' }));
      holder.appendChild(table(['When', 'Question', 'Result', 'Buyer'], d.log.map(function (x) { return td(when(x.at), x.q, h('span', { class: 'st ' + (x.mode === 'refused' ? 'refund_requested' : 'paid'), text: x.mode === 'refused' ? 'Not answered' : x.mode === 'advice' ? 'Advice declined' : x.mode === 'ai' ? 'AI answer' : x.mode === 'search' ? 'Search answer' : 'Chat' }), x.owned ? 'Yes' : ''); })));
    }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else holder.appendChild(h('p', { class: 'msg bad', text: e.message })); });
  }

  function stripeTab(m) {
    m.appendChild(h('h1', { text: 'Stripe' }));
    m.appendChild(h('p', { class: 'sub', text: 'Check that your website is connected to your Stripe account, and see the payment history straight from Stripe.' }));
    var top = h('div', { class: 'card', style: 'margin-bottom:18px' }, h('p', { text: 'Checking the connection…' })), hist = h('div');
    var prodBox = h('div', { class: 'card', style: 'margin-bottom:18px' }, h('p', { text: 'Loading…' }));
    m.appendChild(top); m.appendChild(h('h2', { text: 'Products on your website' })); m.appendChild(prodBox); m.appendChild(h('h2', { text: 'Payment history (from Stripe)' })); m.appendChild(hist);
    function row(ok, text, fix) { return h('div', { style: 'padding:8px 0;border-bottom:1px solid var(--line)' }, h('span', { class: 'st ' + (ok === true ? 'paid' : ok === false ? 'refund_requested' : 'expired'), text: ok === true ? '✓ ' : ok === false ? '! ' : '• ' }), text, fix ? h('div', { class: 'note', text: fix }) : null); }
    function check(triggerBtn) {
      top.textContent = ''; top.appendChild(h('p', { text: 'Checking the connection…' }));
      return json('/api/admin/stripe').then(function (d) {
        top.textContent = '';
        var chkBtn = h('button', { class: 'btn g s', type: 'button', text: 'Check again' });
        chkBtn.addEventListener('click', function () {
          runAction(chkBtn, { busyText: 'Checking…', task: function () { return check(chkBtn); }, errorTitle: 'Stripe Check Failed' });
        });
        top.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('strong', { text: 'Connection' }), chkBtn));
        if (d.error) top.appendChild(row(false, 'Not connected: ' + (d.errorSay || d.error), d.errorFix || 'Open the .env file, put the secret key from Stripe (Developers → API keys) after STRIPE_SECRET_KEY=, then restart the server.'));
        else if (d.account) top.appendChild(row(true, 'Connected to Stripe' + (d.account.name ? ' account "' + d.account.name + '"' : '') + ' (' + d.account.id + (d.account.country ? ', ' + d.account.country : '') + ')'));
        else top.appendChild(row(true, 'Connected to Stripe.'));
        top.appendChild(row(d.mode === 'live' ? true : null, d.mode === 'live' ? 'LIVE mode: real cards, real money.' : d.mode === 'mock' ? 'Test server (fake Stripe).' : 'Test mode: no real money moves. Use the test card 4242 4242 4242 4242.', d.mode === 'live' ? '' : 'To accept real payments, switch the key in .env to the live secret key (starts with sk_live_). See STRIPE-SETUP.txt.'));
        if (d.account) {
          top.appendChild(row(d.account.charges_enabled, d.account.charges_enabled ? 'Your Stripe account can accept payments.' : 'Your Stripe account cannot accept real payments yet.', d.account.charges_enabled ? '' : 'Finish the account setup in the Stripe Dashboard: business details, identity and bank account.'));
          top.appendChild(row(d.account.payouts_enabled, d.account.payouts_enabled ? 'Payouts to your bank are enabled.' : 'Payouts to your bank are not enabled yet.', d.account.payouts_enabled ? '' : 'Add your bank account in the Stripe Dashboard so Stripe can pay you.'));
        }
        top.appendChild(row(d.webhook.enabled ? true : null, d.webhook.enabled ? 'Webhook is on.' : 'Webhook is not set up (the site still works).', d.webhook.enabled ? '' : 'Recommended for live: it confirms an order even if the buyer closes the tab. Add this URL in Stripe → Developers → Webhooks: ' + d.webhook.url));
        top.appendChild(row(null, 'Site address used for payment links: ' + d.baseUrl, 'Refund window: ' + d.refundDays + ' days.'));
        (d.warnings || []).forEach(function (w) { top.appendChild(row(false, w)); });
        if (d.lastCheckoutError) top.appendChild(row(false, 'The last customer checkout failed: ' + d.lastCheckoutError.say, d.lastCheckoutError.fix + ' (' + when(d.lastCheckoutError.at) + ')'));
        if (d.account && d.account.country === 'IN') top.appendChild(row(d.india ? true : null, d.india ? 'India export mode is on (billing address is collected).' : 'Your Stripe account is in India.', d.india ? '' : 'Payments from customers outside India need export details. Add STRIPE_INDIA_EXPORT=1 to .env and restart. See STRIPE-SETUP.txt.'));
      }).catch(function (e) { if (e && e.auth) { handleAuthExpired(); return; } top.textContent = e.message; if (triggerBtn) throw e; });
    }
    function history(triggerBtn) {
      hist.textContent = ''; hist.appendChild(h('p', { text: 'Loading…' }));
      return json('/api/admin/stripe/payments').then(function (d) {
        hist.textContent = '';
        hist.appendChild(h('p', { class: 'note', text: 'The latest 40 payments in your Stripe account (' + (d.mode === 'live' ? 'live' : 'test') + ' mode). "Not on this site" means Stripe has the payment but the website has no matching order.' }));
        hist.appendChild(table(['Date', 'Email', 'Amount', 'Status', 'Website order', ''], d.items.map(function (p) {
          var st = !p.paid ? 'Failed' : p.refunded >= p.amount ? 'Refunded' : p.refunded ? 'Part refunded' : 'Paid';
          return td(when(p.created), p.email, '$' + (p.amount / 100).toFixed(2) + ' ' + p.currency.toUpperCase(), h('span', { class: 'st ' + (st === 'Paid' ? 'paid' : st === 'Failed' ? 'refund_requested' : 'expired'), text: st }),
            p.orderId ? '#' + p.orderId : h('span', { class: 'st refund_requested', text: p.paid ? 'Not on this site' : '' }),
            h('a', { href: 'https://dashboard.stripe.com/' + (d.mode === 'live' ? '' : 'test/') + 'payments/' + (p.paymentIntent || p.id), target: '_blank', rel: 'noopener', text: 'Open in Stripe ↗' }));
        })));
        var refHistBtn = h('button', { class: 'btn g s', type: 'button', text: 'Refresh' });
        refHistBtn.addEventListener('click', function () {
          runAction(refHistBtn, { busyText: 'Refreshing…', task: function () { return history(refHistBtn); }, errorTitle: 'Refresh Failed' });
        });
        hist.appendChild(h('p', {}, refHistBtn));
      }).catch(function (e) { if (e && e.auth) { handleAuthExpired(); return; } hist.textContent = ''; hist.appendChild(h('p', { class: 'msg bad', text: e.message })); if (triggerBtn) throw e; });
    }
    function products(sync) {
      prodBox.textContent = ''; prodBox.appendChild(h('p', { text: sync ? 'Reading your products from Stripe…' : 'Loading…' }));
      return json(sync ? '/api/admin/catalog/sync' : '/api/admin/catalog', sync ? {} : undefined).then(function (d) {
        prodBox.textContent = '';
        var syncBtn = h('button', { class: 'btn g s', type: 'button', text: 'Sync now' });
        syncBtn.addEventListener('click', function () {
          runAction(syncBtn, {
            confirm: { title: 'Sync Stripe Products', text: 'Sync your product catalogue from Stripe now?', yesText: 'Yes, sync' },
            busyText: 'Syncing…',
            task: function () { return products(true); },
            success: function (res) {
              if (res && res.ok === false) throw new Error(res.error || 'Could not read products from Stripe.');
              return { title: 'Catalog Synced', text: (res && res.enabled === false) ? 'Stripe catalog sync is switched off (using products.json).' : ('Synced ' + ((res && res.stripeCount) || 0) + ' product(s) from Stripe.') };
            },
            errorTitle: 'Sync Failed'
          });
        });
        prodBox.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('strong', { text: 'Products managed in Stripe' }), syncBtn));
        if (!d.enabled) { prodBox.appendChild(row(null, 'Stripe product sync is switched off (STRIPE_CATALOG=off). The website uses products.json.')); }
        else if (d.ok === false) prodBox.appendChild(row(false, 'Could not read products from Stripe: ' + d.error, (d.errorFix || '') + ' The website keeps using the last known list.'));
        else if (d.ok === true) prodBox.appendChild(row(true, 'Synced with Stripe ' + when(d.at) + '. ' + d.stripeCount + ' product(s) found in Stripe. Checked again every ' + Math.round(d.everySeconds / 60) + ' minutes and whenever Stripe sends a webhook.'));
        else prodBox.appendChild(row(null, 'Not synced yet in this run. Press "Sync now".', 'Change a product in the Stripe Dashboard, then it shows here and on the website after a sync.'));
        (d.issues || []).forEach(function (i) { prodBox.appendChild(row(i.level === 'warn' ? false : null, (i.product ? i.product + ': ' : '') + i.text)); });
        prodBox.appendChild(table(['Product', 'Price', 'Where it comes from', 'Download file', ''], d.items.map(function (x) {
          return td(h('div', {}, x.name, h('div', { class: 'note', text: '/p/' + x.id })), '$' + Number(x.price).toFixed(2),
            h('span', { class: 'st ' + (x.source === 'stripe' ? 'paid' : 'expired'), text: x.source === 'stripe' ? 'Stripe' : 'products.json only' }),
            x.tradestation ? 'Sent per order' : x.file ? 'Uploaded' : h('span', { class: 'st refund_requested', text: 'Not uploaded' }),
            x.stripe_id ? h('a', { href: 'https://dashboard.stripe.com/' + (d.mode === 'live' ? '' : 'test/') + 'products/' + x.stripe_id, target: '_blank', rel: 'noopener', text: 'Open in Stripe ↗' }) : '');
        })));
        prodBox.appendChild(h('p', { class: 'note', text: 'Use the Product Management tab to add, edit, reprice, activate/deactivate, or archive products directly through Stripe while keeping all historical orders safe.' }));
        return d;
      }).catch(function (e) { if (e && e.auth) { handleAuthExpired(); return; } prodBox.textContent = ''; prodBox.appendChild(h('p', { class: 'msg bad', text: e.message })); if (sync) throw e; });
    }
    check(); products(); history();
  }

  function productManagementTab(m) {
    m.appendChild(h('h1', { text: 'Product Management' }));
    m.appendChild(h('p', { class: 'sub', text: 'Manage public website products via Stripe. Adding, editing, changing price, uploading images, deactivating, or archiving never deletes historical customer orders, licences, or subscriptions.' }));
    var statusBox = h('div', { class: 'card', style: 'margin-bottom:16px' }, h('p', { text: 'Loading catalog…' }));
    var listBox = h('div', { class: 'card' }, h('p', { text: 'Loading products…' }));
    m.appendChild(statusBox); m.appendChild(listBox);

    var state = null, filter = 'all', submitSeq = 0;
    var CATEGORY_OPTS = ['General', 'Strategy', 'Technical', 'Psychology', 'Risk', 'Crypto', 'Forex'];
    function newReqId() { submitSeq += 1; return 'pm-' + Date.now() + '-' + submitSeq + '-' + Math.random().toString(16).slice(2, 8); }
    function visibleItems() {
      var arr = (state && state.allItems) ? state.allItems : [];
      return arr.filter(function (x) {
        if (filter === 'active') return x.active && !x.archived;
        if (filter === 'inactive') return !x.active && !x.archived;
        if (filter === 'archived') return !!x.archived;
        return true;
      });
    }

    function openProductModal(mode, item) {
      var isEdit = mode === 'edit' && item;
      var reqId = newReqId();
      var startPrice = isEdit ? Number(item.catalogPrice != null ? item.catalogPrice : item.price).toFixed(2) : '';
      var currentImg = (isEdit && item.image) ? item.image : '/images/product-placeholder.svg';

      var overlay = h('div', {
        role: 'dialog', 'aria-modal': 'true', 'aria-label': isEdit ? ('Edit ' + item.name) : 'Add New Product',
        'data-pm-modal': isEdit ? 'edit' : 'add',
        style: 'position:fixed;inset:0;z-index:10010;background:rgba(2,3,8,.80);backdrop-filter:blur(8px);display:grid;place-items:center;padding:18px'
      });
      var box = h('div', {
        class: 'card',
        style: 'background:linear-gradient(155deg,rgba(15,21,46,.98) 0%,rgba(20,11,42,.98) 56%,rgba(4,6,13,.99) 100%);border:1px solid rgba(139,92,246,.52);border-radius:20px;padding:24px 26px;width:min(620px,100%);max-height:92vh;overflow:auto;box-shadow:0 24px 64px rgba(0,0,0,.78)'
      });

      var nameInp = h('input', { type: 'text', 'data-pm-field': 'name', placeholder: 'e.g. Volatility Edge Indicator', value: isEdit ? (item.name || '') : '' });
      var descInp = h('textarea', { rows: '3', 'data-pm-field': 'description', placeholder: 'Full product description displayed on the website' }, isEdit ? (item.description || '') : '');
      var priceInp = h('input', { type: 'number', 'data-pm-field': 'price', step: '0.01', min: '0.50', max: '50000', placeholder: '49.00', value: startPrice });
      var catSel = h('select', { 'data-pm-field': 'category' },
        CATEGORY_OPTS.concat((isEdit && item.category && CATEGORY_OPTS.indexOf(item.category) < 0) ? [item.category] : []).map(function (c) {
          return h('option', { value: c, selected: (isEdit ? (item.category || 'General') : 'General') === c ? 'selected' : null, text: c });
        }));
      var activeCb = h('input', { type: 'checkbox', 'data-pm-field': 'active' });
      activeCb.checked = isEdit ? !!item.active : true;

      var prevImg = h('img', { src: currentImg, alt: 'Product image preview', style: 'width:136px;height:80px;object-fit:cover;border-radius:10px;border:1px solid rgba(148,163,184,.28);background:#0b1024;flex-shrink:0' });
      var imgUrlText = h('div', { class: 'note', style: 'word-break:break-all', text: currentImg });
      var imgStatus = h('div', { class: 'note', style: 'margin-top:4px' });
      var fileInp = h('input', { type: 'file', accept: '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp', style: 'max-width:250px' });
      var resetImgBtn = h('button', { type: 'button', class: 'btn g s', text: 'Use Placeholder' });
      var uploadingImg = false;

      function setPreviewImg(u) {
        currentImg = u || '/images/product-placeholder.svg';
        prevImg.src = currentImg;
        imgUrlText.textContent = currentImg;
      }
      resetImgBtn.addEventListener('click', function () {
        setPreviewImg('/images/product-placeholder.svg');
        imgStatus.textContent = 'Reset to clean placeholder (click Save to apply).';
        imgStatus.style.color = '';
      });
      fileInp.addEventListener('change', function () {
        var f = fileInp.files && fileInp.files[0];
        if (!f) return;
        uploadingImg = true;
        fileInp.disabled = true;
        imgStatus.textContent = 'Uploading image… 0%';
        imgStatus.style.color = '';
        uploadProductImage(f, isEdit ? item.id : '', function (pct) {
          imgStatus.textContent = 'Uploading image… ' + pct + '%';
        }).then(function (r) {
          uploadingImg = false;
          fileInp.disabled = false;
          setPreviewImg(r.url);
          imgStatus.textContent = 'Image uploaded cleanly (' + Math.max(1, Math.round((r.size || 0) / 1024)) + ' KB).';
          imgStatus.style.color = '#34d399';
        }).catch(function (er) {
          uploadingImg = false;
          fileInp.disabled = false;
          if (er && er.auth) { overlay.remove(); handleAuthExpired(); return; }
          imgStatus.textContent = er.message;
          imgStatus.style.color = '#f87171';
        });
      });

      var formFeedback = h('div', { style: 'margin-top:10px' });
      var saveBtn = h('button', { type: 'button', class: 'btn', 'data-pm-save': '1', text: isEdit ? 'Save Changes' : 'Create Product' });
      var cancelBtn = h('button', { type: 'button', class: 'btn g', 'data-pm-cancel': '1', text: 'Cancel', onclick: function () { overlay.remove(); } });

      saveBtn.addEventListener('click', function () {
        formFeedback.textContent = '';
        if (uploadingImg) { formFeedback.appendChild(h('p', { class: 'msg bad', text: 'Please wait for image upload to finish.' })); return; }
        var name = nameInp.value.trim(), desc = descInp.value.trim(), pVal = Number(priceInp.value);
        if (name.length < 2) { formFeedback.appendChild(h('p', { class: 'msg bad', text: 'Product name must be at least 2 characters.' })); return; }
        if (desc.length < 5) { formFeedback.appendChild(h('p', { class: 'msg bad', text: 'Product description must be at least 5 characters.' })); return; }
        if (!Number.isFinite(pVal) || pVal < 0.5 || pVal > 50000) { formFeedback.appendChild(h('p', { class: 'msg bad', text: 'Enter a valid USD price between $0.50 and $50,000.00.' })); return; }
        var payload = {
          name: name,
          description: desc,
          price: pVal,
          image: currentImg,
          category: catSel.value || 'General',
          active: !!activeCb.checked
        };
        if (!isEdit) payload.requestId = reqId;
        var priceChanged = isEdit && Math.round(pVal * 100) !== Math.round(Number(startPrice) * 100);
        runAction(saveBtn, {
          confirm: priceChanged ? {
            title: 'Confirm Product & Price Update',
            text: 'Save edits to "' + name + '" and update its Stripe Price from $' + startPrice + ' USD to $' + pVal.toFixed(2) + ' USD?\nHistorical customer orders remain unchanged.',
            yesText: 'Yes, save changes'
          } : null,
          lockBtns: [saveBtn, cancelBtn],
          busyText: isEdit ? 'Saving Changes…' : 'Creating Product…',
          task: function () {
            return isEdit
              ? json('/api/admin/products/' + encodeURIComponent(item.id), payload, 'PUT')
              : json('/api/admin/products', payload, 'POST');
          },
          success: function (res) {
            state = res.catalog || state;
            if (res.actor) state.actor = res.actor;
            overlay.remove();
            render();
            return { title: isEdit ? 'Product Updated' : 'Product Created', text: '"' + ((res.product && res.product.name) || payload.name) + '" was saved and synced with the public website.' };
          },
          errorTitle: isEdit ? 'Save Failed' : 'Creation Failed',
          msgEl: formFeedback
        });
      });

      box.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:10px' },
        h('h2', { text: isEdit ? ('Edit Product: ' + item.name) : 'Add New Product', style: 'margin:0' }),
        h('button', { type: 'button', class: 'btn g s', text: 'Close', onclick: function () { overlay.remove(); } })));
      if (isEdit) {
        box.appendChild(h('p', { class: 'note', style: 'margin:0 0 12px', text: 'Product ID: "' + item.id + '" (preserved to keep existing orders, licences, and downloads linked).' }));
      }
      box.appendChild(h('label', { text: 'Product Name *' })); box.appendChild(nameInp);
      box.appendChild(h('label', { text: 'Product Description *' })); box.appendChild(descInp);
      box.appendChild(h('div', { class: 'grid2' },
        h('div', {}, h('label', { text: 'Product Price (USD, min $0.50) *' }), priceInp),
        h('div', {}, h('label', { text: 'Product Category (optional)' }), catSel)));
      box.appendChild(h('label', { text: 'Product Image (JPG, PNG, or WebP)', style: 'margin-top:10px' }));
      box.appendChild(h('div', { class: 'row', style: 'gap:14px;align-items:center;margin-top:6px;flex-wrap:wrap' },
        prevImg,
        h('div', { style: 'flex:1;min-width:210px' },
          h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, fileInp, resetImgBtn),
          imgUrlText,
          imgStatus)));
      box.appendChild(h('label', { class: 'chk', style: 'margin-top:14px' }, activeCb, 'Active / Published on public website'));
      box.appendChild(h('div', { class: 'row', style: 'margin-top:16px;justify-content:flex-end' }, cancelBtn, saveBtn));
      box.appendChild(formFeedback);

      overlay.appendChild(box);
      overlay.addEventListener('click', function (ev) { if (ev.target === overlay) overlay.remove(); });
      document.body.appendChild(overlay);
      nameInp.focus();
    }

    function openPriceAction(item, triggerBtn) {
      var curUsd = Number(item.catalogPrice != null ? item.catalogPrice : item.price).toFixed(2);
      confirmPopup({
        title: 'Change Product Price',
        text: 'Enter the new USD price for "' + item.name + '" (current Stripe base price: $' + curUsd + ').\nStripe creates a new active Price and sets it as default while deactivating the old price.',
        promptLabel: 'New Price (USD, minimum 0.50)',
        promptValue: curUsd,
        promptPlaceholder: '49.00',
        yesText: 'Review & Continue'
      }).then(function (step1) {
        if (!step1 || !step1.ok) return;
        var nextUsd = Number(String(step1.value || '').trim());
        if (!Number.isFinite(nextUsd) || nextUsd < 0.5 || nextUsd > 50000) {
          noticePopup('error', 'Invalid Price', 'Enter a valid USD price between $0.50 and $50,000.00.');
          return;
        }
        runAction(triggerBtn, {
          confirm: {
            title: 'Confirm Stripe Price Update',
            text: 'Update "' + item.name + '" from $' + curUsd + ' USD to $' + nextUsd.toFixed(2) + ' USD?\nExisting customer orders and subscriptions remain untouched.',
            yesText: 'Yes, update price'
          },
          busyText: 'Updating price…',
          task: function () { return json('/api/admin/products/' + encodeURIComponent(item.id) + '/price', { price: nextUsd }); },
          success: function (res) {
            state = res.catalog || state;
            render();
            return { title: 'Price Updated', text: '"' + item.name + '" is now priced at $' + nextUsd.toFixed(2) + ' USD in Stripe and live on the website.' };
          },
          errorTitle: 'Price Update Failed'
        });
      });
    }

    function toggleStatusAction(item, nextActive, triggerBtn) {
      runAction(triggerBtn, {
        confirm: {
          title: nextActive ? 'Activate Product' : 'Deactivate Product',
          text: nextActive
            ? 'Activate "' + item.name + '" so it appears on the public store and can be purchased?'
            : 'Deactivate "' + item.name + '"? It will be hidden from the public store without deleting any historical orders or subscriptions.',
          yesText: nextActive ? 'Yes, activate' : 'Yes, deactivate',
          danger: !nextActive
        },
        busyText: nextActive ? 'Activating…' : 'Deactivating…',
        task: function () { return json('/api/admin/products/' + encodeURIComponent(item.id) + '/status', { active: nextActive }); },
        success: function (res) {
          state = res.catalog || state;
          render();
          return { title: nextActive ? 'Product Activated' : 'Product Deactivated', text: '"' + item.name + '" is now ' + (nextActive ? 'Active on the public website.' : 'Inactive and hidden from new purchases.') };
        },
        errorTitle: 'Status Update Failed'
      });
    }

    function archiveAction(item, triggerBtn) {
      runAction(triggerBtn, {
        confirm: {
          title: 'Archive Product',
          text: 'Archive "' + item.name + '" and remove it from the public catalogue?\nAll historical orders, customer records, licences, and payment history remain intact.',
          yesText: 'Yes, archive product',
          danger: true
        },
        busyText: 'Archiving…',
        task: function () { return json('/api/admin/products/' + encodeURIComponent(item.id) + '/archive', {}); },
        success: function (res) {
          state = res.catalog || state;
          render();
          return { title: 'Product Archived', text: '"' + item.name + '" has been archived and removed from the public store. Historical orders remain intact.' };
        },
        errorTitle: 'Archive Failed'
      });
    }

    function render() {
      statusBox.textContent = ''; listBox.textContent = '';
      if (!state) return;
      var all = state.allItems || [];
      var activeCnt = all.filter(function (x) { return x.active && !x.archived; }).length;
      var inactiveCnt = all.filter(function (x) { return !x.active && !x.archived; }).length;
      var archivedCnt = all.filter(function (x) { return !!x.archived; }).length;

      var addBtn = h('button', { type: 'button', class: 'btn', text: '+ Add New Product', 'data-pm-add': '1', onclick: function () { openProductModal('add', null); } });
      var syncBtn = h('button', { type: 'button', class: 'btn g s', text: 'Sync from Stripe', 'data-pm-sync': '1' });
      syncBtn.addEventListener('click', function () {
        runAction(syncBtn, {
          busyText: 'Syncing…',
          task: function () { return json('/api/admin/products/sync', {}); },
          success: function (res) {
            state = res;
            render();
            return { title: 'Catalog Synced', text: 'Synced ' + (res.stripeCount || 0) + ' Stripe product(s).' };
          },
          errorTitle: 'Sync Failed'
        });
      });

      var topRow = h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap;gap:12px' },
        h('div', {},
          h('strong', { text: 'Catalog Status (' + (state.mode === 'live' ? 'Stripe LIVE' : state.mode === 'mock' ? 'Stripe Mock' : 'Stripe Test') + ')' }),
          h('div', { class: 'note', text: 'Active: ' + activeCnt + ' · Inactive: ' + inactiveCnt + ' · Archived: ' + archivedCnt + (state.at ? (' · Last synced ' + when(state.at)) : '') })),
        h('div', { class: 'row' }, addBtn, syncBtn));
      statusBox.appendChild(topRow);
      if (state.overridePriceUsd != null) {
        statusBox.appendChild(h('p', { class: 'msg', style: 'margin-top:10px', text: 'Price override active: storefront checkout uses $' + Number(state.overridePriceUsd).toFixed(2) + ' USD (OVERRIDE_PRICE_USD), while Stripe base prices are shown and edited below.' }));
      }
      if (state.ok === false && state.error) {
        statusBox.appendChild(h('p', { class: 'msg bad', style: 'margin-top:10px', text: 'Stripe sync note: ' + state.error }));
      }

      var filterBar = h('div', { class: 'row', style: 'margin-bottom:14px;justify-content:space-between;flex-wrap:wrap' });
      var filterBtns = h('div', { class: 'row' });
      [['all', 'All (' + all.length + ')'], ['active', 'Active (' + activeCnt + ')'], ['inactive', 'Inactive (' + inactiveCnt + ')'], ['archived', 'Archived (' + archivedCnt + ')']].forEach(function (pair) {
        var b = h('button', { type: 'button', class: filter === pair[0] ? 'btn s' : 'btn g s', text: pair[1], onclick: function () { filter = pair[0]; render(); } });
        filterBtns.appendChild(b);
      });
      filterBar.appendChild(filterBtns);
      listBox.appendChild(filterBar);

      var rows = visibleItems();
      if (!rows.length) {
        listBox.appendChild(h('p', { class: 'note', text: 'No products match this filter.' }));
      } else {
        listBox.appendChild(table(['Image', 'Product', 'Product ID & Stripe', 'Price', 'Status', 'Actions'], rows.map(function (item) {
          var stText = item.archived ? 'Archived' : (item.active ? 'Active' : 'Inactive');
          var stCls = item.archived ? 'refunded' : (item.active ? 'paid' : 'expired');
          var thumb = h('img', {
            src: item.image || '/images/product-placeholder.svg',
            alt: item.name,
            style: 'width:68px;height:40px;object-fit:cover;border-radius:8px;border:1px solid rgba(148,163,184,.25);background:#0b1024',
            onerror: function () { this.src = '/images/product-placeholder.svg'; }
          });
          var nameCell = h('div', {},
            h('strong', { text: item.name }),
            item.category ? h('span', { class: 'note', text: ' · ' + item.category }) : null,
            item.description ? h('div', { class: 'note', text: item.description.slice(0, 95) + (item.description.length > 95 ? '…' : '') }) : null);
          var idCell = h('div', {},
            h('code', { text: item.id }),
            h('div', { style: 'margin-top:4px' },
              h('span', { class: 'st ' + (item.stripe_id ? 'paid' : 'pending'), text: item.stripe_id ? ('Stripe: ' + item.stripe_id) : 'Local fallback' })));
          var priceCell = h('div', {},
            h('strong', { text: '$' + Number(item.catalogPrice != null ? item.catalogPrice : item.price).toFixed(2) }),
            item.price_id ? h('div', { class: 'note', text: item.price_id }) : null);
          var stCell = h('div', {},
            h('span', { class: 'st ' + stCls, text: stText }),
            item.archivedAt ? h('div', { class: 'note', text: when(item.archivedAt) }) : null);

          var acts = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' });
          var editBtn = h('button', { type: 'button', class: 'btn g s', text: 'Edit', onclick: function () { openProductModal('edit', item); } });
          var priceBtn = h('button', { type: 'button', class: 'btn g s', text: 'Change Price' });
          priceBtn.addEventListener('click', function () { openPriceAction(item, priceBtn); });
          var toggleBtn = h('button', { type: 'button', class: item.active ? 'btn g s' : 'btn s', text: item.active ? 'Deactivate' : 'Activate' });
          toggleBtn.addEventListener('click', function () { toggleStatusAction(item, !item.active, toggleBtn); });
          acts.appendChild(editBtn);
          acts.appendChild(priceBtn);
          acts.appendChild(toggleBtn);
          if (!item.archived) {
            var archBtn = h('button', { type: 'button', class: 'btn d s', text: 'Archive' });
            archBtn.addEventListener('click', function () { archiveAction(item, archBtn); });
            acts.appendChild(archBtn);
          }
          if (item.active && !item.archived) {
            acts.appendChild(h('a', { class: 'btn g s', href: '/p/' + encodeURIComponent(item.id), target: '_blank', rel: 'noopener', text: 'View ↗' }));
          }
          return td(thumb, nameCell, idCell, priceCell, stCell, acts);
        })));
      }
    }

    function load() {
      json('/api/admin/products').then(function (d) {
        state = d;
        render();
      }).catch(function (e) {
        if (e && e.auth) { handleAuthExpired(); return; }
        statusBox.textContent = ''; listBox.textContent = '';
        statusBox.appendChild(h('p', { class: 'msg bad', text: e.message }));
      });
    }
    load();
  }

  function emails(m) {
    m.appendChild(h('h1', { text: 'Emails' })); m.appendChild(h('p', { class: 'sub', text: 'Every email the store tries to send: receipts, refunds, sign-up confirmations and order links.' }));
    var holder = h('div', {}, h('p', { text: 'Loading…' })); m.appendChild(holder);
    json('/api/admin/outbox').then(function (a) { holder.textContent = ''; holder.appendChild(table(['Date', 'To', 'Subject', 'Result'], a.map(function (x) { return td(when(x.created_at), x.to, x.subject, h('span', { class: 'st ' + (x.sent ? 'paid' : 'refund_requested'), text: x.sent ? 'Sent' : (x.error || 'Not sent') })); }))); }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { holder.textContent = ''; holder.appendChild(h('p', { class: 'msg bad', text: e.message })); } });
  }

  function invitationsTab(m) {
    m.appendChild(h('h1', { text: 'Invitations & Reminders' }));
    m.appendChild(h('p', { class: 'sub', text: 'Preview and send templates from tws-emails using PUBLIC_SITE_URL links, or review send history.' }));
    var infoBar = h('div', { class: 'note', style: 'margin-bottom:14px' });
    var cardsBox = h('div', { class: 'inv-grid' }, h('p', { text: 'Loading templates…' }));
    var histTitle = h('h2', { text: 'Send History' });
    var histBox = h('div');
    m.appendChild(infoBar); m.appendChild(cardsBox); m.appendChild(histTitle); m.appendChild(histBox);

    var state = null, histFilter = '';
    function renderHistory(filterTpl) {
      histFilter = filterTpl || '';
      histTitle.textContent = histFilter ? 'Send History — ' + histFilter : 'Send History';
      histBox.textContent = '';
      var rows = (state.history || []).filter(function (x) { return !histFilter || x.template === histFilter; });
      if (histFilter) {
        histBox.appendChild(h('p', {}, h('button', { class: 'btn g s', text: 'Show all templates', onclick: function () { renderHistory(''); } })));
      }
      if (!rows.length) {
        histBox.appendChild(h('p', { class: 'note', text: 'No sends logged yet for this selection.' }));
        return;
      }
      histBox.appendChild(table(['Date & Time', 'Template', 'Recipient', 'Status', 'Action'], rows.map(function (x) {
        var stText = x.status + (x.error ? ' (' + x.error + ')' : '');
        var retryCell = '';
        if (x.status === 'failed' && x.recipient && x.template) {
          var matchedTpl = (state.templates || []).find(function (t) { return t.id === x.template; });
          var retryBtn = h('button', { type: 'button', class: 'btn g s', text: 'Retry' });
          retryBtn.addEventListener('click', function () {
            runAction(retryBtn, {
              confirm: {
                title: 'Retry Failed Email',
                text: 'Safely retry sending ' + (matchedTpl ? matchedTpl.title : x.template) + ' to ' + x.recipient + ' without modifying subscriptions?',
                yesText: 'Retry',
                cancelText: 'Cancel'
              },
              busyText: 'Retrying...',
              task: function () {
                return json('/api/admin/invitations/send', {
                  template: x.template,
                  mode: 'single',
                  email: x.recipient,
                  forceResend: true
                }).then(function (res) {
                  state.history = res.history || state.history;
                  var r = (res.results && res.results[0]) || {};
                  renderHistory(histFilter);
                  if (r.status === 'failed') throw new Error(r.error || 'Retry failed');
                  return 'Email retried to ' + x.recipient + ' (Status: ' + (r.status || 'sent') + ')';
                });
              },
              success: function (txt) { return { title: 'Retry Complete', text: txt }; },
              errorTitle: 'Retry Failed'
            });
          });
          retryCell = retryBtn;
        }
        return td(when(x.date), x.template, x.recipient, h('span', { class: 'st ' + x.status, text: stText }), retryCell);
      })));
    }

    function openInvPopup(pillText, titleText, subText, maxWidth) {
      var overlay = h('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': titleText,
        'data-tws-inv-popup': '1',
        style: 'position:fixed;inset:0;z-index:9999;background:rgba(2,3,8,.78);backdrop-filter:blur(8px);display:grid;place-items:center;padding:20px;overflow-y:auto'
      });
      var box = h('div', {
        style: 'background:linear-gradient(155deg,rgba(15,21,46,.98) 0%,rgba(20,11,42,.99) 54%,rgba(4,6,13,.99) 100%);border:1px solid rgba(139,92,246,.48);border-radius:20px;padding:24px 26px;width:min(' + (maxWidth || 560) + 'px,100%);max-height:92vh;overflow-y:auto;box-shadow:0 24px 64px rgba(0,0,0,.75),inset 0 1px 0 rgba(255,255,255,.08);color:#f8fafc'
      });
      var titleEl = h('h2', { text: titleText, style: 'margin:8px 0 4px;font-size:1.25rem;color:#fff' });
      var subEl = subText ? h('div', { class: 'inv-id', text: subText }) : null;
      var closeBtn = h('button', { class: 'btn g s', type: 'button', text: 'Close' });
      var bodyEl = h('div', { style: 'margin-top:14px' });
      var closed = false;
      function close() {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey);
        if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      }
      function onKey(ev) {
        if (ev.key === 'Escape' && !document.querySelector('[data-tws-top-modal="1"]')) {
          ev.preventDefault();
          close();
        }
      }
      closeBtn.addEventListener('click', close);
      overlay.addEventListener('click', function (ev) { if (ev.target === overlay) close(); });
      document.addEventListener('keydown', onKey);
      box.appendChild(h('div', { class: 'inv-head', style: 'align-items:flex-start;gap:12px' },
        h('div', {},
          h('span', { text: pillText, style: 'display:inline-block;padding:3px 10px;border-radius:999px;font-size:.72rem;font-weight:800;letter-spacing:.09em;color:#a78bfa;background:rgba(124,58,237,.18);border:1px solid rgba(139,92,246,.48)' }),
          titleEl, subEl),
        closeBtn));
      box.appendChild(bodyEl);
      overlay.appendChild(box);
      document.body.appendChild(overlay);
      return { overlay: overlay, box: box, titleEl: titleEl, bodyEl: bodyEl, closeBtn: closeBtn, close: close };
    }

    function openPreview(tpl, btn) {
      var pop = openInvPopup('EMAIL PREVIEW', 'Preview: ' + tpl.title, tpl.id, 820);
      pop.bodyEl.appendChild(h('p', { class: 'note', text: 'Rendering sample email…' }));
      if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
      json('/api/admin/invitations/preview?template=' + encodeURIComponent(tpl.id)).then(function (d) {
        if (btn) { btn.disabled = false; btn.textContent = 'Preview'; }
        pop.titleEl.textContent = d.subject || ('Preview: ' + tpl.title);
        pop.bodyEl.textContent = '';
        var html = d.html ? String(d.html).replace(/src="\/images\//g, 'src="' + location.origin + '/images/') : '';
        var srcdoc = html || ('<!doctype html><html><body style="margin:0;padding:24px;background:#020308;color:#f8fafc;font:15px/1.6 Plus Jakarta Sans,system-ui,sans-serif"><pre style="white-space:pre-wrap;font-family:inherit;margin:0">' + String(d.text || '').replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }) + '</pre></body></html>');
        pop.bodyEl.appendChild(h('iframe', { class: 'inv-frame', sandbox: '', title: 'Preview ' + tpl.id, srcdoc: srcdoc, style: 'height:min(540px,62vh)' }));
      }).catch(function (e) {
        if (btn) { btn.disabled = false; btn.textContent = 'Preview'; }
        if (e && e.auth) { pop.close(); handleAuthExpired(); return; }
        pop.bodyEl.textContent = '';
        pop.bodyEl.appendChild(h('p', { class: 'msg bad', text: 'Could not load preview: ' + (e && e.message ? e.message : 'Unknown error') }));
      });
    }

    function openSend(tpl) {
      var SAFE_ALL = { welcome: 1, 'liveSession-day': 1, 'liveSession-soon': 1 };
      var needsTypedConfirm = tpl.requiresTypedConfirm !== undefined ? !!tpl.requiresTypedConfirm : !SAFE_ALL[tpl.id];
      var userCount = state && typeof state.allUsersCount === 'number' ? state.allUsersCount : 0;
      var dailyLimit = (state && state.gmailDailyLimit) || 100;
      var sentToday = (state && state.sentToday) || 0;
      var pop = openInvPopup('SEND EMAIL', 'Send: ' + tpl.title, tpl.when, 560);

      var modeSel = h('select', { 'aria-label': 'Target' },
        h('option', { value: 'single', text: 'Single email address' }),
        h('option', { value: 'all_users', text: 'All users (' + userCount + ')' }));
      var emailInp = h('input', { type: 'email', placeholder: 'recipient@example.com' });
      var resendChk = h('input', { type: 'checkbox' });
      var msg = h('p', { class: 'msg', role: 'status' });
      var singleWrap = h('div', {}, h('label', { text: 'Recipient email' }), emailInp);
      var warnBox = needsTypedConfirm
        ? h('p', { class: 'msg bad', style: 'margin:8px 0 0', text: 'Warning: This is not a Welcome or Live Session email. Users without a matching order will only receive a general notice without order details or paid files, and you will need to type SEND ALL.' })
        : null;
      var allUsersInfo = h('div', { style: 'display:none;margin-top:10px' },
        h('p', { class: 'note', style: 'margin:0', text: userCount + ' user' + (userCount === 1 ? '' : 's') + ' will each receive a separate personalized email, so nobody sees others\' addresses.' }),
        h('p', { class: 'note', style: 'margin:6px 0 0;color:#cbd5e1', text: 'Gmail script limit: ' + dailyLimit + ' a day' + (sentToday ? ' (sent today: ' + sentToday + ').' : '.') + ' Anyone not sent will be shown after.' }),
        warnBox);

      function syncMode() {
        var isAll = modeSel.value === 'all_users';
        singleWrap.style.display = isAll ? 'none' : 'block';
        allUsersInfo.style.display = isAll ? 'block' : 'none';
      }
      modeSel.addEventListener('change', syncMode);
      syncMode();

      var sendNowBtn = h('button', { class: 'btn', type: 'button', text: 'Send now' });
      sendNowBtn.addEventListener('click', function () {
        var isAll = modeSel.value === 'all_users';
        var singleEmail = emailInp.value.trim();
        if (!isAll && !singleEmail) {
          msg.textContent = 'Enter a recipient email address.'; msg.className = 'msg bad';
          noticePopup('error', 'Missing Recipient', 'Enter a recipient email address.');
          return;
        }
        if (isAll && userCount <= 0) {
          msg.textContent = 'No signed-in users found.'; msg.className = 'msg bad';
          noticePopup('error', 'No Users Found', 'There are 0 signed-in users to email.');
          return;
        }
        var confirmCfg = isAll
          ? {
            title: 'Confirm Send: ' + tpl.title,
            text: 'Email: ' + tpl.title + '\nRecipients: ' + userCount + ' ' + (userCount === 1 ? 'person' : 'people') + ' (separate email to each person).'
              + (needsTypedConfirm ? '\n\nWARNING: Every signed-in user will receive this email. Users without a matching order receive a general notice without order details or paid files.' : '')
              + (userCount > dailyLimit ? '\n\nNote: Your Gmail script allows ' + dailyLimit + ' recipients a day, so anyone beyond that limit will not be sent.' : ''),
            promptLabel: needsTypedConfirm ? ('Type SEND ALL to confirm sending to ' + userCount + ' ' + (userCount === 1 ? 'person' : 'people')) : '',
            promptPlaceholder: needsTypedConfirm ? 'SEND ALL' : '',
            danger: needsTypedConfirm,
            yesText: 'Yes',
            cancelText: 'Cancel'
          }
          : {
            title: 'Confirm Send: ' + tpl.title,
            text: 'Email: ' + tpl.title + '\nRecipients: 1 person (' + singleEmail + ')',
            yesText: 'Yes',
            cancelText: 'Cancel'
          };
        runAction(sendNowBtn, {
          confirm: confirmCfg,
          busyText: 'Sending...',
          lockBtns: [pop.closeBtn, modeSel, emailInp, resendChk],
          task: function (choice) {
            if (isAll && needsTypedConfirm && String((choice && choice.value) || '').trim() !== 'SEND ALL') {
              throw new Error('You must type SEND ALL to confirm sending this email to all users. No emails were sent.');
            }
            msg.textContent = isAll ? ('Sending separate emails to ' + userCount + ' people...') : 'Sending...';
            msg.className = 'msg';
            return json('/api/admin/invitations/send', {
              template: tpl.id,
              mode: isAll ? 'all_users' : 'single',
              email: isAll ? '' : singleEmail,
              forceResend: resendChk.checked,
              confirmPhrase: (isAll && needsTypedConfirm) ? String((choice && choice.value) || '').trim() : ''
            }).then(function (res) {
              state.history = res.history || state.history;
              var s = res.summary || {};
              var list = res.results || [];
              var sentN = typeof s.sent === 'number' ? s.sent : list.filter(function (r) { return r.status === 'sent'; }).length;
              var dryN = typeof s.dryRun === 'number' ? s.dryRun : list.filter(function (r) { return r.status === 'dry-run'; }).length;
              var skipN = typeof s.skipped === 'number' ? s.skipped : list.filter(function (r) { return r.status === 'skipped'; }).length;
              var failN = typeof s.failed === 'number' ? s.failed : list.filter(function (r) { return r.status === 'failed'; }).length;
              var notSent = Array.isArray(res.notSent) ? res.notSent : list.filter(function (r) { return r.status !== 'sent' && r.status !== 'dry-run'; });
              if (state) state.sentToday = (state.sentToday || 0) + sentN;
              renderHistory(histFilter);

              var lines = ['Email: ' + tpl.title, 'Sent: ' + sentN, 'Failed: ' + failN];
              if (dryN) lines.push('Dry-run (local test): ' + dryN);
              if (skipN) lines.push('Skipped (already sent earlier): ' + skipN);
              if (s.dailyLimitReached) lines.push('Gmail script limit (' + dailyLimit + '/day) was reached before everyone was emailed.');
              if (notSent.length) {
                lines.push('');
                lines.push('Not sent (' + notSent.length + '):');
                notSent.slice(0, 12).forEach(function (item) {
                  var why = item.status === 'skipped' ? 'already sent earlier' : (item.error || item.reason || 'failed');
                  lines.push('• ' + (item.recipient || '(unknown)') + ' — ' + why);
                });
                if (notSent.length > 12) lines.push('...and ' + (notSent.length - 12) + ' more (see Send History).');
              }
              var text = lines.join('\n');
              pop.close();
              if (notSent.length) {
                throw new Error(text);
              }
              return text;
            });
          },
          success: function (text) { return { title: 'Emails Sent', text: text }; },
          errorTitle: 'Send Summary (Not All Sent)',
          msgEl: msg
        });
      });

      pop.bodyEl.appendChild(h('label', { text: 'Target', style: 'margin-top:0' }));
      pop.bodyEl.appendChild(modeSel);
      pop.bodyEl.appendChild(singleWrap);
      pop.bodyEl.appendChild(allUsersInfo);
      pop.bodyEl.appendChild(h('label', { class: 'chk', style: 'margin-top:14px' }, resendChk, 'Resend explicitly even if sent before'));
      pop.bodyEl.appendChild(h('div', { class: 'row', style: 'margin-top:16px' }, sendNowBtn));
      pop.bodyEl.appendChild(msg);
      emailInp.focus();
    }

    json('/api/admin/invitations').then(function (d) {
      state = d;
      infoBar.textContent = 'Public link domain: ' + d.publicSiteUrl + (d.publicSiteConfigured ? '' : ' (set PUBLIC_SITE_URL in .env to customize)');
      cardsBox.textContent = '';
      (d.templates || []).forEach(function (tpl) {
        var pvBtn = h('button', { class: 'btn g s', type: 'button', text: 'Preview' });
        pvBtn.addEventListener('click', function () { openPreview(tpl, pvBtn); });
        cardsBox.appendChild(h('div', { class: 'card inv-card' },
          h('div', {},
            h('div', { class: 'inv-head' }, h('div', { class: 'inv-title', text: tpl.title }), h('span', { class: 'note', text: tpl.kind })),
            h('div', { class: 'inv-id', text: tpl.id }),
            h('div', { class: 'note', style: 'margin-top:8px', text: tpl.when })),
          h('div', { class: 'row' },
            pvBtn,
            h('button', { class: 'btn s', type: 'button', text: 'Send', onclick: function () { openSend(tpl); } }),
            h('button', { class: 'btn g s', type: 'button', text: 'History', onclick: function () { renderHistory(tpl.id); } }))));
      });
      renderHistory('');
    }).catch(function (e) { if (e && e.auth) handleAuthExpired(); else { cardsBox.textContent = ''; cardsBox.appendChild(h('p', { class: 'msg bad', text: e.message })); } });
  }

  function partnerTab(m) {
    if (NATH) return;
    clearTimeout(timer);
    m.appendChild(h('h1', { text: 'Partner API' }));
    m.appendChild(h('p', { class: 'sub', text: 'Issue individual read-only API keys for your co-developer to read TWS order & subscription records via Authorization: Bearer <API_KEY>. Only SHA-256 hashes are stored.' }));

    var nameInp = h('input', { type: 'text', placeholder: 'Co-developer API', value: 'Co-developer API', 'aria-label': 'Partner API key name', style: 'max-width:300px' });
    var createMsg = h('p', { class: 'msg', role: 'status' });
    var onceBox = h('div', { class: 'card', style: 'display:none;margin:14px 0;border-color:rgba(34,197,94,.5);background:rgba(34,197,94,.08)' });
    var keysHolder = h('div', { style: 'margin-top:16px' }, h('p', { class: 'note', text: 'Loading Partner API keys…' }));
    var logsHolder = h('div', { style: 'margin-top:18px' });
    var envBadge = h('p', { class: 'note', style: 'margin:8px 0 12px', text: 'Checking environment…' });

    function showOnceKey(created) {
      onceBox.textContent = '';
      onceBox.style.display = 'block';
      var keyOut = h('input', { type: 'text', readonly: 'readonly', value: created.apiKey, 'aria-label': 'Generated API key', style: 'font-family:ui-monospace,monospace;max-width:560px' });
      var copyBtn = h('button', { class: 'btn s', type: 'button', text: 'Copy key', onclick: function () {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(created.apiKey).then(function () { copyBtn.textContent = 'Copied'; }).catch(function () { keyOut.select(); });
        } else {
          keyOut.select();
        }
      } });
      onceBox.appendChild(h('strong', { text: 'New API Key Generated (Shown Once Only)' }));
      onceBox.appendChild(h('p', { class: 'note', style: 'margin:6px 0 10px', text: 'Copy and share this key securely now. Once you leave or refresh this page, the plaintext key can never be viewed again.' }));
      onceBox.appendChild(h('div', { class: 'row' }, keyOut, copyBtn));
    }

    var genBtn = h('button', { class: 'btn', type: 'button', text: 'Generate API Key', onclick: function () {
      var lbl = nameInp.value.trim();
      if (!lbl) { createMsg.textContent = 'Enter a key name first.'; createMsg.className = 'msg bad'; noticePopup('error', 'Missing Key Name', 'Enter a key name first.'); return; }
      runAction(genBtn, {
        confirm: { title: 'Generate Partner API Key', text: 'Create a new Partner API key named "' + lbl + '"?', yesText: 'Yes, generate' },
        busyText: 'Generating…',
        task: function () {
          createMsg.textContent = 'Generating key…'; createMsg.className = 'msg';
          return json('/api/admin/partner-keys', { label: lbl }).then(function (res) {
            showOnceKey(res);
            loadKeys();
            return res;
          });
        },
        success: function (res) { return { title: 'API Key Generated', text: 'Created key "' + res.key.label + '". Copy the plaintext key shown on the page before leaving.' }; },
        errorTitle: 'Key Generation Failed',
        msgEl: createMsg
      });
    } });

    m.appendChild(h('div', { class: 'card' },
      h('h2', { style: 'margin-top:0', text: 'Generate Individual API Key' }),
      envBadge,
      h('div', { class: 'row' }, nameInp, genBtn),
      createMsg));
    m.appendChild(onceBox);
    m.appendChild(keysHolder);
    m.appendChild(logsHolder);

    function keyAction(btn, lockBtns, k, action) {
      var verb = action === 'revoke' ? 'Revoke' : action === 'deactivate' ? 'Deactivate' : 'Reactivate';
      var confirmText = action === 'revoke'
        ? ('Permanently revoke "' + k.label + '" (' + k.prefix + ')? It cannot be reactivated.')
        : action === 'deactivate'
          ? ('Deactivate "' + k.label + '" (' + k.prefix + ')? Requests using this key will be rejected until reactivated.')
          : ('Reactivate "' + k.label + '" (' + k.prefix + ')?');
      runAction(btn, {
        confirm: { title: verb + ' Partner API Key', text: confirmText, danger: action === 'revoke' || action === 'deactivate', yesText: 'Yes, ' + verb.toLowerCase() },
        busyText: action === 'revoke' ? 'Revoking…' : 'Updating…',
        lockBtns: lockBtns,
        task: function () {
          return json('/api/admin/partner-keys/' + encodeURIComponent(k.id) + '/' + action, {}).then(function (res) {
            loadKeys();
            return res;
          });
        },
        success: { title: 'API Key Updated', text: 'Key "' + k.label + '" updated (' + action + ').' },
        errorTitle: 'Key Update Failed',
        msgEl: createMsg
      });
    }

    function loadKeys() {
      json('/api/admin/partner-keys').then(function (d) {
        envBadge.textContent = 'Environment: ' + (d.environment === 'demo' ? 'Isolated Demo (data-test/store.json)' : 'Production (data/store.json)') + ' · Endpoint base: ' + location.origin + '/api/partner/customers';
        var keys = d.keys || [];
        keysHolder.textContent = '';
        keysHolder.appendChild(h('h2', { text: 'Issued API Keys (' + keys.length + ')' }));
        if (!keys.length) {
          keysHolder.appendChild(h('p', { class: 'note', text: 'No partner API keys generated yet.' }));
        } else {
          keysHolder.appendChild(table(['Name', 'Prefix', 'Status', 'Created', 'Last Used', 'Requests', 'Actions'], keys.map(function (k) {
            var stLabel = k.revoked ? 'Revoked' : (k.active ? 'Active' : 'Deactivated');
            var stCls = k.revoked ? 'refunded' : (k.active ? 'paid' : 'pending');
            var acts = h('div', { class: 'row' });
            if (!k.revoked) {
              var togBtn = k.active ? h('button', { class: 'btn g s', type: 'button', text: 'Deactivate' }) : h('button', { class: 'btn s', type: 'button', text: 'Reactivate' });
              var revBtn = h('button', { class: 'btn d s', type: 'button', text: 'Revoke' });
              togBtn.addEventListener('click', function () { keyAction(togBtn, [togBtn, revBtn], k, k.active ? 'deactivate' : 'activate'); });
              revBtn.addEventListener('click', function () { keyAction(revBtn, [togBtn, revBtn], k, 'revoke'); });
              acts.appendChild(togBtn);
              acts.appendChild(revBtn);
            } else {
              acts.appendChild(h('span', { class: 'note', text: 'Revoked ' + (when(k.revoked_at) || '') }));
            }
            return td(k.label, h('code', { text: k.prefix }), h('span', { class: 'st ' + stCls, text: stLabel }), when(k.created_at) || '—', k.last_used_at ? when(k.last_used_at) : 'Never', String(k.request_count || 0), acts);
          })));
        }

        var logs = d.recentLogs || [];
        logsHolder.textContent = '';
        logsHolder.appendChild(h('h2', { text: 'Recent Partner API Requests (' + logs.length + ')' }));
        if (!logs.length) {
          logsHolder.appendChild(h('p', { class: 'note', text: 'No Partner API requests logged yet.' }));
        } else {
          logsHolder.appendChild(table(['Time', 'Key', 'Method', 'Path', 'Status', 'Reason / IP'], logs.slice(0, 25).map(function (l) {
            return td(when(l.at) || '—', l.keyPrefix || '—', l.method, l.path, String(l.status), (l.reason ? l.reason + ' · ' : '') + (l.ip || ''));
          })));
        }
      }).catch(function (e) {
        if (e && e.auth) { handleAuthExpired(); return; }
        keysHolder.textContent = '';
        keysHolder.appendChild(h('p', { class: 'msg bad', text: e.message }));
      });
    }

    loadKeys();
  }
  if (tok) start(); else login();
})();
