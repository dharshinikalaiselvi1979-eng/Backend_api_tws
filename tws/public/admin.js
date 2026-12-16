(function () {
  var NATH = window.TWS_ROLE === 'nathan', SKEY = NATH ? 'twsNathan' : 'twsAdmin';
  var root = document.getElementById('root'), tok = null, tab = (location.hash === '#licenses' || location.hash === '#customer-id-verification') ? 'licenses' : (location.hash === '#live' ? 'live' : (location.hash === '#partner' && !NATH ? 'partner' : 'dashboard')), data = {}, editing = null, timer = null, orderNotes = [];
  try { tok = sessionStorage.getItem(SKEY); } catch (e) {}
  function h(tag, props) { var el = document.createElement(tag);
    for (var k in (props || {})) { var v = props[k]; if (k === 'text') el.textContent = v; else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) el.setAttribute(k, v); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c === null || c === undefined) continue; if (Array.isArray(c)) c.forEach(function (x) { el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); }); else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return el; }
  var cents = function (n) { return '$' + (n / 100).toFixed(2); }, when = function (d) { return d ? new Date(d).toLocaleString() : ''; };
  function api(url, body) {
    var o = { headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } }; if (body) { o.method = 'POST'; o.body = JSON.stringify(body); }
    return fetch(url, o).then(function (r) { if (r.status === 401) { var e = new Error('401'); e.auth = true; throw e; } return r; });
  }
  var json = function (url, body) { return api(url, body).then(function (r) { return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Error'); return d; }); }); };
  function table(heads, rows) { return h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, heads.map(function (x) { return h('th', { text: x }); }))), h('tbody', {}, rows))); }
  function td() { var a = [].slice.call(arguments); return h('tr', {}, a.map(function (c) { return h('td', {}, c == null ? '' : c); })); }

  function login(msg) {
    root.textContent = '';
    var inp = h('input', { type: 'password', id: 'tok', name: 'admin-access-token', autocomplete: 'new-password', 'aria-label': 'Admin token' }), m = h('p', { class: 'msg bad', role: 'alert', text: msg || '' });
    root.appendChild(h('div', { class: 'login' }, h('form', { onsubmit: function (e) { e.preventDefault(); tok = inp.value.trim(); try { sessionStorage.setItem(SKEY, tok); } catch (x) {} start(); } },
      h('h1', { text: NATH ? "Nathan's dashboard" : 'Admin sign in' }), h('p', { class: 'sub', text: NATH ? "Enter Nathan's token. The admin token also works here." : 'Enter the admin token shown when the server starts.' }), h('label', { for: 'tok', text: NATH ? 'Token' : 'Admin token' }), inp,
      h('p', {}, h('button', { class: 'btn', type: 'submit', text: 'Sign in' })), m, h('p', { class: 'note' }, h('a', { href: '/', text: '← Back to the store' })))));
  }
  function start() {
    if (NATH) {
      json('/api/nathan/data').then(function (d) { data.nathan = d; shell(); }).catch(function (e) { if (e.auth) { try { sessionStorage.removeItem(SKEY); } catch (x) {} login(tok ? 'Wrong token.' : ''); } else login(e.message); });
      return;
    }
    json('/api/admin/orders').then(function (d) { data.orders = d; shell(); }).catch(function (e) { if (e.auth) { try { sessionStorage.removeItem(SKEY); } catch (x) {} login(tok ? 'Wrong token.' : ''); } else login(e.message); });
  }
  var ALL_TABS = [['dashboard', 'Dashboard'], ['orders', 'Orders'], ['licenses', 'Customer ID Verification'], ['reviews', 'Reviews'], ['users', 'Users'], ['messages', 'Messages'], ['live', 'Live sessions'], ['refunds', 'Refunds'], ['registrations', 'Registrations'], ['codes', 'Discount codes'], ['blog', 'Blog'], ['strategies', 'Strategies'], ['assistant', 'Assistant'], ['stripe', 'Stripe'], ['emails', 'Emails'], ['invitations', 'Invitations & Reminders'], ['partner', 'Partner API']];
  var NATHAN_TABS = [['dashboard', 'Dashboard'], ['licenses', 'Customer ID Verification'], ['reviews', 'Reviews'], ['live', 'Live sessions'], ['registrations', 'Registrations'], ['invitations', 'Invitations & Reminders']];
  var TABS = NATH ? NATHAN_TABS : ALL_TABS;
  function shell() {
    root.textContent = '';
    var main = h('main', { id: 'view' });
    var side = h('aside', {}, h('div', { class: 'logo', text: NATH ? "Nathan's dashboard" : 'TWS Admin' }), TABS.map(function (t) {
      var cnt = t[0] === 'licenses'
        ? (NATH ? (data.nathan && data.nathan.summary ? data.nathan.summary.to_verify : 0) : (data.orders ? data.orders.pendingLicenses : 0))
        : t[0] === 'refunds' ? (data.orders ? data.orders.pendingRefunds : 0) : 0;
      var pr = cnt ? h('span', { class: 'badge', text: String(cnt) }) : null;
      return h('button', { class: 'nav', 'data-tab': t[0], 'aria-current': String(tab === t[0]), onclick: function () { clearTimeout(timer); tab = t[0]; editing = null; shell(); } }, t[1], pr);
    }), h('div', { style: 'flex:1' }), h('a', { class: 'nav', href: '/', style: 'padding:10px 12px;color:#93a0bf;text-decoration:none', text: 'View store ↗' }),
      h('button', { class: 'nav', onclick: function () { try { sessionStorage.removeItem(SKEY); } catch (x) {} location.reload(); } }, 'Sign out'));
    root.appendChild(h('div', { class: 'app' }, side, main)); view(main);
  }
  function view(main) {
    if (NATH && !NATHAN_TABS.some(function (t) { return t[0] === tab; })) tab = 'dashboard';
    var f = { dashboard: dash, orders: orders, licenses: licenses, reviews: reviewsTab, users: users, messages: messages, live: liveSessions, refunds: refundsTab, registrations: registrationsTab, codes: codes, blog: blog, strategies: strategies, assistant: assistant, stripe: stripeTab, emails: emails, invitations: invitationsTab, partner: partnerTab }[tab];
    f(main);
  }

  function dash(m) {
    if (NATH) {
      var nd = data.nathan || {}, s = nd.summary || {}, indOrders = (nd.orders || []).filter(function (o) { return o.indicator; });
      m.appendChild(h('h1', { text: "Nathan's dashboard" })); m.appendChild(h('p', { class: 'sub', text: 'TradeStation Customer ID verification queue, indicator deliveries, and live sessions.' }));
      var nItems = [['Pending verification', s.to_verify || 0], ['Waiting for ID', s.awaiting_id || 0], ['Verified', s.verified || 0], ['Packs sent', s.sent || 0], ['Downloaded', s.downloaded || 0], ['Reviews', s.reviews || 0]];
      m.appendChild(h('div', { class: 'cards' }, nItems.map(function (x) { return h('div', { class: 'card' }, h('div', { class: 'k', text: x[0] }), h('div', { class: 'v', text: String(x[1]) })); })));
      m.appendChild(h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', type: 'button', text: 'Open Customer ID Verification →', onclick: function () { clearTimeout(timer); tab = 'licenses'; shell(); } })));
      m.appendChild(membersCard(true));
      m.appendChild(h('h2', { text: 'Recent indicator orders' }));
      m.appendChild(indOrders.length
        ? table(['#', 'Date', 'Customer', 'Product', 'Customer ID', 'Status'], indOrders.slice(0, 8).map(function (x) {
          var st = x.ts ? x.ts.status : 'awaiting_id';
          return td('#' + x.id, when(x.placed_at), (x.name ? x.name + ' · ' : '') + x.email, x.items.map(function (i) { return i.name; }).join(', '), x.ts && x.ts.id ? h('span', { class: 'lic-cid', text: x.ts.id }) : '—', h('span', { class: 'lic-pill ' + st, text: LST[st] || st }));
        }))
        : h('p', { class: 'note', text: 'No indicator orders yet.' }));
      clearTimeout(timer); timer = setTimeout(function () { if (tab === 'dashboard') json('/api/nathan/data').then(function (d) { data.nathan = d; shell(); }).catch(function () {}); }, 15000);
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
    m.appendChild(table(['#', 'Date', 'Email', 'Total', 'Status'], o.orders.slice(0, 6).map(function (x) { return td(String(x.id), when(x.created_at), x.email, cents(x.amount), h('span', { class: 'st ' + x.status, text: x.status.replace('_', ' ') })); })));
    clearTimeout(timer); timer = setTimeout(function () { if (tab === 'dashboard') json('/api/admin/orders').then(function (d) { data.orders = d; shell(); }).catch(function () {}); }, 15000);
  }

  function orders(m) {
    m.appendChild(h('h1', { text: 'Orders' }));
    var msg = h('p', { class: 'msg', role: 'status' }), q = h('input', { type: 'search', placeholder: 'Search by email, order # or status', 'aria-label': 'Search orders', style: 'max-width:340px' });
    var exp = h('button', { class: 'btn g', text: 'Export CSV', onclick: function () {
      api('/api/admin/export.csv').then(function (r) { return r.blob(); }).then(function (b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'orders.csv'; a.click(); }); } });
    m.appendChild(h('div', { class: 'row', style: 'margin:14px 0' }, q, exp)); m.appendChild(msg);
    var holder = h('div'); m.appendChild(holder);
    function act(id, action) {
      var note = action === 'reject' ? (prompt('Optional note to keep with this order:') || '') : '';
      if (action === 'approve' && !confirm('Refund this order in full through Stripe?')) return;
      json('/api/admin/refund', { id: id, action: action, note: note }).then(reload).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
    }
    function reload() { json('/api/admin/orders').then(function (d) { data.orders = d; draw(); }); }
    function draw() {
      var term = q.value.toLowerCase();
      var rows = data.orders.orders.filter(function (o) { return !term || (o.email + ' ' + o.id + ' ' + o.status + ' ' + o.code).toLowerCase().indexOf(term) > -1; }).map(function (o) {
        var its = JSON.parse(o.items).map(function (i) { return i.name + ' ×' + i.quantity; }).join(', '), a = h('div', { class: 'row' });
        if (o.status === 'refund_requested') { a.appendChild(h('div', { class: 'note', text: o.refund_reason || 'No reason given' })); a.appendChild(h('button', { class: 'btn s', text: 'Approve', onclick: function () { act(o.id, 'approve'); } })); a.appendChild(h('button', { class: 'btn g s', text: 'Reject', onclick: function () { act(o.id, 'reject'); } })); }
        if ((o.status === 'paid' || o.status === 'refund_requested') && o.email) a.appendChild(h('button', { class: 'btn g s', text: 'Resend receipt', onclick: function () { json('/api/admin/resend', { id: o.id }).then(function () { msg.textContent = 'Receipt sent (see Emails tab).'; msg.className = 'msg ok'; }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; }); } }));
        var link = o.payment_intent ? h('a', { href: 'https://dashboard.stripe.com/' + (data.orders.stripeMode === 'live' ? '' : 'test/') + 'payments/' + o.payment_intent, target: '_blank', rel: 'noopener', class: 'note', text: ' · Stripe ↗' }) : null;
        return td(String(o.id), when(o.created_at), o.email, its, h('span', {}, cents(o.amount) + (o.code ? ' · ' + o.code : ''), link), h('span', { class: 'st ' + o.status, text: o.status.replace('_', ' ') }), a);
      });
      holder.textContent = ''; holder.appendChild(table(['#', 'Date', 'Email', 'Items', 'Total', 'Status', 'Actions'], rows));
    }
    q.addEventListener('input', draw); draw();
  }

  var LST = { awaiting_id: 'Waiting for Customer ID', pending: 'Pending Customer ID', active: 'Verified Customer ID', rejected: 'Rejected Customer ID', revoked: 'Revoked' };
  function updateBadge(tabName, count) {
    var btn = document.querySelector('aside button.nav[data-tab="' + tabName + '"]');
    if (!btn) return;
    var old = btn.querySelector('.badge');
    if (old) old.remove();
    if (count) btn.appendChild(h('span', { class: 'badge', text: String(count) }));
  }
  function licenses(m) {
    clearTimeout(timer);
    m.appendChild(h('div', { class: 'note', style: 'margin-bottom:4px', text: (NATH ? "Nathan's Dashboard" : 'Admin') + ' / Customer ID Verification' }));
    m.appendChild(h('h1', { text: 'Customer ID Verification' }));
    m.appendChild(h('p', { class: 'sub', text: 'TradeStation Customer IDs for indicator orders. Review Customer ID Details, then click Verify Customer ID to send verification & pack emails, or Reject Customer ID with a reason.' }));
    var msg = h('p', { class: 'msg', role: 'status' });
    var q = h('input', { type: 'search', class: 'lic-search', placeholder: 'Search order #, customer name, email, product or Customer ID', 'aria-label': 'Search Customer ID submissions' });
    var filt = h('select', { class: 'lic-filter', 'aria-label': 'Filter by Customer ID status' }, [
      ['all', 'All Customer IDs'], ['pending', 'Pending Customer IDs'], ['active', 'Verified Customer IDs'], ['rejected', 'Rejected Customer IDs'], ['awaiting_id', 'Waiting for Customer ID'], ['revoked', 'Revoked Customer IDs']
    ].map(function (o) { return h('option', { value: o[0], text: o[1] }); }));
    var updatedEl = h('span', { class: 'lic-meta', text: 'Loading…' });
    var refBtn = h('button', { class: 'btn g s', type: 'button', text: 'Refresh', onclick: function () { loadAll(true); } });
    var summaryBox = h('div', { class: 'lic-summary' });
    var holder = h('div', {}, h('div', { class: 'card lic-empty' }, h('p', { class: 'note', text: 'Loading Customer ID submissions…' })));
    var list = [], inspectId = null, busy = {};

    licenseTools(m);
    m.appendChild(h('div', { class: 'lic-toolbar' }, q, filt, refBtn, updatedEl));
    m.appendChild(summaryBox);
    m.appendChild(msg);
    m.appendChild(holder);

    var licUrl = NATH ? '/api/nathan/licenses' : '/api/admin/licenses';
    function loadAll(manual) {
      return Promise.all([
        json(licUrl),
        json('/api/nathan/data').catch(function () { return { notes: [] }; }),
        NATH ? Promise.resolve(null) : json('/api/admin/orders').catch(function () { return null; })
      ]).then(function (r) {
        list = r[0] || [];
        orderNotes = (r[1] && r[1].notes) || [];
        if (NATH && r[1] && r[1].summary) data.nathan = r[1];
        if (r[2]) {
          data.orders = r[2];
          updateBadge('licenses', r[2].pendingLicenses);
          updateBadge('refunds', r[2].pendingRefunds);
        } else {
          updateBadge('licenses', list.filter(function (x) { return x.status === 'pending' && x.order_status !== 'refunded'; }).length);
        }
        updatedEl.textContent = 'Synced ' + new Date().toLocaleTimeString();
        if (manual) { msg.textContent = 'Customer ID list refreshed.'; msg.className = 'msg ok'; }
        draw();
      }).catch(function (e) {
        if (e.auth) { login('Session expired. Please sign in again.'); return; }
        msg.textContent = e.message; msg.className = 'msg bad';
        if (!list.length) { holder.textContent = ''; holder.appendChild(h('div', { class: 'card lic-empty' }, h('p', { class: 'msg bad', text: e.message }))); }
      });
    }

    function act(x, action) {
      if (busy[x.id]) return;
      var note = action === 'reject'
        ? prompt('Reason for rejecting this Customer ID (shown on customer order page):')
        : action === 'revoke' ? prompt('Optional note:') : '';
      if (note === null) return;
      if (action === 'revoke' && !confirm('Remove Customer ID access for ' + x.email + '?')) return;
      busy[x.id] = true; draw();
      msg.textContent = action === 'approve' ? 'Verifying Customer ID #' + (x.customer_id || '') + '…' : 'Updating Order #' + x.id + '…';
      msg.className = 'msg';
      json(licUrl, { id: x.id, action: action, note: note || '' }).then(function (res) {
        delete busy[x.id];
        if (action === 'approve') msg.textContent = 'Verified Customer ID for Order #' + x.id + (res && res.verified_by ? ' by ' + res.verified_by : '') + '. Verification & product pack emails queued.';
        else if (action === 'reject') msg.textContent = 'Rejected Customer ID for Order #' + x.id + '. Customer notified to re-enter their Customer ID.';
        else if (action === 'revoke') msg.textContent = 'Revoked Customer ID for Order #' + x.id + (res && res.decided_by ? ' by ' + res.decided_by : '') + '. Customer notified.';
        else if (action === 'reactivate') msg.textContent = 'Reactivated Customer ID for Order #' + x.id + (res && res.decided_by ? ' by ' + res.decided_by : '') + '. Customer notified.';
        else if (action === 'resend') msg.textContent = 'Pack email queued for Order #' + x.id + '.';
        else msg.textContent = 'Updated Order #' + x.id + '.';
        msg.className = 'msg ok';
        return loadAll(false);
      }).catch(function (e) {
        delete busy[x.id];
        msg.textContent = e.message; msg.className = 'msg bad';
        loadAll(false);
      });
    }

    function inspectPanel(x) {
      var lics = (x.licenses || []).map(function (l) { return (l.name || 'Product Key') + ': ' + l.key; });
      var acts = h('div', { class: 'lic-actions' });
      if (x.status === 'pending') {
        acts.appendChild(h('button', { class: 'btn s', type: 'button', disabled: !!busy[x.id], text: 'Verify Customer ID', onclick: function () { act(x, 'approve'); } }));
        acts.appendChild(h('button', { class: 'btn d s', type: 'button', disabled: !!busy[x.id], text: 'Reject Customer ID', onclick: function () { act(x, 'reject'); } }));
      }
      acts.appendChild(h('button', { class: 'btn g s', type: 'button', text: 'Close', onclick: function () { inspectId = null; draw(); } }));
      return h('tr', { class: 'lic-inspect-row' }, h('td', { colspan: '7' }, h('div', { class: 'lic-inspect' },
        h('div', { class: 'lic-inspect-head' },
          h('strong', { text: 'Customer ID Details — Order #' + x.id + ' (' + (x.product || 'Indicator') + ')' }), acts),
        h('div', { class: 'lic-inspect-grid' },
          h('div', { class: 'lic-kv' }, h('div', { class: 'k', text: 'Order & Payment' }),
            h('div', { class: 'v', text: 'Order #' + x.id + ' · ' + cents(x.amount || 0) + ' · ' + (x.order_status || 'paid') }),
            h('div', { class: 'lic-subnote', text: 'Placed: ' + (when(x.placed_at) || '—') }),
            x.payment_intent ? h('div', { class: 'lic-subnote', text: 'Ref: ' + x.payment_intent }) : null),
          h('div', { class: 'lic-kv' }, h('div', { class: 'k', text: 'Customer & Delivery' }),
            h('div', { class: 'v', text: (x.customer_name ? x.customer_name + ' · ' : '') + (x.email || '—') }),
            h('div', { class: 'lic-subnote', text: 'Pack delivery: ' + (x.delivery_email || x.email || '—') }),
            h('div', { class: 'lic-subnote', text: 'Customer ID: ' + (x.customer_id || 'Not submitted') + (x.submitted_at ? ' · Submitted ' + when(x.submitted_at) : '') })),
          h('div', { class: 'lic-kv' }, h('div', { class: 'k', text: 'Verification & Pack' }),
            h('div', { class: 'v', text: 'Status: ' + (LST[x.status] || x.status) }),
            x.verified_at ? h('div', { class: 'lic-subnote', text: 'Verified: ' + when(x.verified_at) + (x.verified_by ? ' by ' + x.verified_by : '') }) : null,
            x.status === 'rejected' ? h('div', { class: 'lic-subnote bad', text: 'Reason: ' + (x.note || 'No reason recorded') + (x.decided_by ? ' (' + x.decided_by + ')' : '') }) : null,
            h('div', { class: 'lic-subnote', text: 'Pack email: ' + (x.pack_sent_at ? 'Sent ' + when(x.pack_sent_at) : x.pack_error ? 'Error: ' + x.pack_error : 'Waiting verification') })),
          lics.length ? h('div', { class: 'lic-kv' }, h('div', { class: 'k', text: 'Product Keys' }),
            lics.map(function (line) { return h('div', { class: 'v', style: 'font-family:ui-monospace,monospace;font-size:.82rem', text: line }); })) : null
        )
      )));
    }

    function draw() {
      var counts = { pending: 0, active: 0, rejected: 0 };
      list.forEach(function (x) { if (counts[x.status] !== undefined) counts[x.status]++; });
      summaryBox.textContent = '';
      summaryBox.appendChild(h('span', { class: 'lic-chip', text: list.length + ' total' }));
      summaryBox.appendChild(h('span', { class: 'lic-chip', text: counts.pending + ' Pending Customer IDs' }));
      summaryBox.appendChild(h('span', { class: 'lic-chip', text: counts.active + ' Verified Customer IDs' }));
      summaryBox.appendChild(h('span', { class: 'lic-chip', text: counts.rejected + ' Rejected Customer IDs' }));

      var t = q.value.toLowerCase().trim(), fval = filt.value;
      var filtered = list.filter(function (x) {
        var okStatus = fval === 'all' || x.status === fval;
        var hay = [x.id, x.customer_name, x.email, x.delivery_email, x.product, x.customer_id, LST[x.status], x.status].join(' ').toLowerCase();
        return okStatus && (!t || hay.indexOf(t) > -1);
      }).sort(function (a, b) { return (b.status === 'pending') - (a.status === 'pending'); });

      var heads = ['Order', 'Customer', 'Product', 'Customer ID', 'Status', 'Delivery', 'Actions'];
      var tbodyRows = [];
      filtered.forEach(function (x) {
        var isBusy = !!busy[x.id];
        var acts = h('div', { class: 'lic-actions' });
        if (x.status === 'pending') {
          acts.appendChild(h('button', { class: 'btn s', type: 'button', disabled: isBusy, text: 'Verify Customer ID', onclick: function () { act(x, 'approve'); } }));
          acts.appendChild(h('button', { class: 'btn d s', type: 'button', disabled: isBusy, text: 'Reject Customer ID', onclick: function () { act(x, 'reject'); } }));
        }
        if (x.status === 'active') {
          acts.appendChild(h('button', { class: 'btn g s', type: 'button', disabled: isBusy, text: 'Resend pack', onclick: function () { act(x, 'resend'); } }));
          acts.appendChild(h('button', { class: 'btn d s', type: 'button', disabled: isBusy, text: 'Revoke', onclick: function () { act(x, 'revoke'); } }));
        }
        if (x.status === 'revoked') {
          acts.appendChild(h('button', { class: 'btn g s', type: 'button', disabled: isBusy, text: 'Re-activate', onclick: function () { act(x, 'reactivate'); } }));
        }
        acts.appendChild(h('button', { class: 'btn g s', type: 'button', text: inspectId === x.id ? 'Hide details' : 'Customer ID Details', onclick: function () { inspectId = inspectId === x.id ? null : x.id; draw(); } }));

        var hist = h('details', {}, h('summary', { text: 'Verification History (' + (x.history || []).length + ')' }),
          h('ul', { style: 'margin:6px 0 0 16px;font-size:.82rem' }, (x.history || []).slice().reverse().map(function (e) { return h('li', { text: when(e.at) + ' · ' + e.what }); })));
        var subTools = h('div', { class: 'lic-subtools' }, hist, noteBox(x));

        var custCell = h('div', {},
          x.customer_name ? h('div', { class: 'lic-cust-name', text: x.customer_name }) : null,
          h('div', { text: x.email || '—' }),
          x.delivery_email && x.delivery_email !== x.email ? h('div', { class: 'lic-subnote', text: 'ZIP to: ' + x.delivery_email }) : null);

        var idCell = h('div', {},
          x.customer_id ? h('span', { class: 'lic-cid', text: x.customer_id }) : h('span', { class: 'lic-subnote', text: 'Not submitted yet' }),
          x.submitted_at ? h('div', { class: 'lic-subnote', text: 'Submitted ' + when(x.submitted_at) }) : null);

        var pillCls = 'lic-pill ' + (LST[x.status] ? x.status : 'muted');
        var stCell = h('div', {},
          h('span', { class: pillCls, text: (LST[x.status] || x.status) + (x.order_status === 'refunded' ? ' (refunded)' : '') }),
          x.status === 'active' && (x.verified_at || x.verified_by)
            ? h('div', { class: 'lic-subnote', text: (x.verified_by ? 'By ' + x.verified_by + ' · ' : '') + (when(x.verified_at) || '') }) : null,
          (x.status === 'rejected' || x.status === 'revoked') && (x.note || x.decided_by)
            ? h('div', { class: 'lic-subnote bad', text: (x.decided_by ? 'By ' + x.decided_by + (x.note ? ' · ' : '') : '') + (x.note ? 'Reason: ' + x.note : '') }) : null);

        var delivCell = h('div', {},
          x.pack_sent_at
            ? h('span', { class: 'lic-pill active', text: 'Pack sent' })
            : x.status === 'active'
              ? h('span', { class: 'lic-pill ' + (x.pack_error ? 'rejected' : 'pending'), title: x.pack_error || '', text: x.pack_error ? 'Not sent' : 'Queued' })
              : h('span', { class: 'lic-pill muted', text: 'Waiting' }),
          x.pack_sent_at ? h('div', { class: 'lic-subnote', text: when(x.pack_sent_at) }) : null,
          x.pack_error && !x.pack_sent_at ? h('div', { class: 'lic-subnote bad', text: x.pack_error }) : null,
          x.downloaded_at ? h('div', { class: 'lic-subnote', text: 'Downloaded ' + when(x.downloaded_at) }) : null,
          x.reviewed ? h('div', { class: 'lic-subnote', text: 'Reviewed: Yes' }) : null);

        var cells = [
          h('div', {}, h('strong', { text: '#' + x.id }), x.placed_at ? h('div', { class: 'lic-subnote', text: when(x.placed_at) }) : null),
          custCell,
          h('div', {}, x.product || '—'),
          idCell,
          stCell,
          delivCell,
          h('div', {}, acts, subTools)
        ];
        tbodyRows.push(h('tr', {}, cells.map(function (c, idx) { return h('td', { 'data-label': heads[idx] }, c); })));
        if (inspectId === x.id) tbodyRows.push(inspectPanel(x));
      });

      holder.textContent = '';
      if (!list.length) {
        holder.appendChild(h('div', { class: 'card lic-empty' }, h('p', { class: 'note', text: 'No Customer ID verification records yet. Add "tradestation": true to an indicator in products.json to start collecting Customer IDs.' })));
      } else if (!tbodyRows.length) {
        holder.appendChild(h('div', { class: 'card lic-empty' },
          h('p', { class: 'note', text: 'No Customer ID submissions match your current search or filter.' }),
          h('button', { class: 'btn g s', type: 'button', text: 'Clear filters', onclick: function () { q.value = ''; filt.value = 'all'; draw(); } })));
      } else {
        holder.appendChild(h('div', { class: 'tw' }, h('table', { class: 'lic-table' },
          h('thead', {}, h('tr', {}, [
            h('th', { class: 'lic-order-col', text: 'Order' }),
            h('th', { class: 'lic-cust-col', text: 'Customer' }),
            h('th', { class: 'lic-prod-col', text: 'Product' }),
            h('th', { class: 'lic-id-col', text: 'Customer ID' }),
            h('th', { class: 'lic-status-col', text: 'Status' }),
            h('th', { class: 'lic-pack-col', text: 'Delivery' }),
            h('th', { class: 'lic-act-col', text: 'Actions' })
          ])),
          h('tbody', {}, tbodyRows))));
      }
    }

    function poll() {
      timer = setTimeout(function () {
        if (tab !== 'licenses' || !holder.isConnected) return;
        var active = document.activeElement;
        var typingInHolder = active && holder.contains(active) && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT');
        if (!typingInHolder) loadAll(false).finally(poll);
        else poll();
      }, 10000);
    }

    q.addEventListener('input', draw);
    filt.addEventListener('change', draw);
    loadAll(false).finally(poll);
  }

  function reviewsTab(m) {
    m.appendChild(h('h1', { text: 'Reviews' })); m.appendChild(h('p', { class: 'sub', text: 'Reviews written by paying customers (one per order). They show on the Reviews page at once. Hide any you do not want shown.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), holder = h('div'); m.appendChild(msg); m.appendChild(holder);
    function load() {
      (NATH ? json('/api/nathan/data').then(function (d) { return d.reviews || []; }) : json('/api/admin/reviews')).then(function (l) {
        holder.textContent = '';
        holder.appendChild(l.length ? table(['Date', 'Name', 'Stars', 'Review', 'Product', 'Shown', ''], l.map(function (r) {
          var set = function (action) { json(NATH ? '/api/nathan/reviews' : '/api/admin/reviews', { id: r.id, action: action }).then(load).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; }); };
          var acts = h('div', { class: 'row' }, h('button', { class: 'btn g s', text: r.hidden ? 'Show' : 'Hide', onclick: function () { set(r.hidden ? 'show' : 'hide'); } }));
          if (!NATH) acts.appendChild(h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete this review for good?')) set('delete'); } }));
          return td(when(r.created_at), r.name, '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating), r.text, r.product, r.hidden ? 'Hidden' : 'Yes', acts);
        })) : h('p', { class: 'note', text: 'No reviews yet.' }));
      });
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
        return td(h('div', { style: 'display:flex;align-items:center;gap:8px' }, u.picture ? h('img', { src: u.picture, alt: '', width: 26, height: 26, referrerpolicy: 'no-referrer', style: 'border-radius:50%' }) : null, u.name), u.email, when(u.created_at), when(u.last_login), String(u.orders),
          h('span', { class: 'st ' + (u.welcome_ok ? 'paid' : 'refund_requested'), text: u.welcome_ok ? 'Sent' : u.welcomed_at ? 'Not delivered' : 'Not sent' }),
          h('div', { class: 'row' }, h('button', { class: 'btn g s', text: 'Send welcome again', onclick: function () { json('/api/admin/users', { action: 'welcome', id: u.id }).then(function (r) { msg.textContent = r.sent ? 'Welcome email sent.' : 'The email could not be delivered. See the Emails tab for the reason.'; msg.className = 'msg ' + (r.sent ? 'ok' : 'bad'); view2(); }); } }),
            h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete ' + u.email + '? Their orders stay in Orders.')) json('/api/admin/users', { action: 'delete', id: u.id }).then(view2); } })));
      })));
    });
  }

  function messages(m) {
    m.appendChild(h('h1', { text: 'Messages' })); m.appendChild(h('p', { class: 'sub', text: 'Contact form messages and live session sign-ups.' }));
    var holder = h('div', {}, h('p', { text: 'Loading…' })); m.appendChild(holder);
    json('/api/admin/inbox').then(function (a) { holder.textContent = ''; holder.appendChild(table(['Date', 'Type', 'Name', 'Email', 'Message'], a.map(function (x) { return td(when(x.created_at), x.kind === 'live' ? 'Live session' : 'Contact', x.name, h('a', { href: 'mailto:' + x.email, text: x.email }), x.message); }))); });
  }

  var sEdit = null;
  function streamCard(ref) {
    var box = h('div', { class: 'card', id: 'stream-settings-card', style: 'margin:0 0 22px' });
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var localInput = function (iso) { var d = new Date(iso); return isNaN(d) ? '' : d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes()); };
    function load() { json('/api/admin/stream').then(draw).catch(function (e) { box.textContent = ''; box.appendChild(h('p', { class: 'msg bad', text: 'Live stream controls are not installed on the server yet. Run: node install-live.js  (' + e.message + ')' })); }); }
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
      var go = function (action, ask) { if (ask && !confirm(ask)) return; msg.className = 'msg'; msg.textContent = ''; json('/api/admin/stream', Object.assign({ action: action }, payload())).then(function (r) { draw(r); }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; }); };
      box.appendChild(h('h2', { style: 'margin-top:0', text: 'Live stream (website player)' }));
      box.appendChild(h('p', { class: 'sub' }, 'Status: ', h('span', { class: 'st ' + (s.status === 'live' || s.status === 'starting' ? 'paid' : 'expired'), text: label }), ' The player appears on your ', h('a', { href: '/live.html', target: '_blank', rel: 'noopener', text: 'Live page' }), '. Your client starts the broadcast in OBS; here you only paste the video ID and press Go live.'));
      box.appendChild(h('div', { class: 'form' },
        h('div', { class: 'grid2', style: 'grid-template-columns:repeat(auto-fit,minmax(210px,1fr))' }, h('div', {}, h('label', { text: 'Stream comes from' }), provider), acRow, ytRow, mxRow, h('div', {}, h('label', { text: 'Title' }), title), h('div', {}, h('label', { text: 'Starts at (for the countdown, optional)' }), startsAt)),
        warn, h('label', { text: 'Description' }), desc,
        h('div', { class: 'row', style: 'margin-top:14px' },
          h('button', { class: 'btn g', text: 'Save settings', onclick: function () { go('save'); } }),
          h('button', { class: 'btn g', text: 'Show "Starting soon"', onclick: function () { go('starting'); } }),
          h('button', { class: 'btn', text: s.status === 'live' ? 'Update live stream' : 'Go live', onclick: function () { go('live'); } }),
          h('button', { class: 'btn d', text: 'End session', onclick: function () { go('end', 'End the session? Viewers will see "This session has ended".'); } }),
          h('button', { class: 'btn g', text: 'Hide (no session)', onclick: function () { go('off'); } }),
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
      var acts = h('div', { class: 'row', style: 'margin-top:12px;flex-wrap:wrap' },
        h('button', { class: 'btn', id: 'connect-youtube-btn', text: d.connected ? 'Reconnect YouTube' : 'Connect YouTube', onclick: function () {
          msg.className = 'msg'; msg.textContent = '';
          json('/api/youtube/auth?from=' + encodeURIComponent(location.pathname)).then(function (r) {
            var pop = window.open(r.authUrl, 'twsYouTubeOAuth', 'width=540,height=700,resizable=yes,scrollbars=yes');
            if (!pop) window.location.href = r.authUrl;
            else {
              msg.className = 'msg ok';
              msg.textContent = 'Finish signing in inside the Google authorization window.';
            }
          }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
        } }));
      if (d.connected) {
        acts.appendChild(h('button', { class: 'btn g', text: 'Refresh channel', onclick: function () {
          msg.className = 'msg'; msg.textContent = '';
          json('/api/youtube/channel').then(function (r) { draw(r); }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
        } }));
        acts.appendChild(h('button', { class: 'btn g', text: 'Load YouTube broadcasts', onclick: function () {
          msg.className = 'msg'; msg.textContent = ''; broadcastsBox.textContent = '';
          json('/api/youtube/broadcasts').then(function (r) {
            if (!r.items || !r.items.length) { broadcastsBox.appendChild(h('p', { class: 'note', text: 'No live or upcoming YouTube broadcasts found on this channel yet.' })); return; }
            broadcastsBox.appendChild(table(['Broadcast', 'Status', 'Scheduled', ''], r.items.map(function (b) {
              return td(
                h('div', {}, h('strong', { text: b.title }), h('div', { class: 'note', text: b.id })),
                b.lifeCycleStatus || b.privacyStatus || '—',
                b.scheduledStartTime ? when(b.scheduledStartTime) : '—',
                h('button', { class: 'btn g s', text: 'Use video ID', onclick: function () {
                  var inp = document.querySelector('[data-tws-yt-id="1"]');
                  var tInp = document.querySelector('[data-tws-stream-title="1"]');
                  if (inp) { inp.value = b.id; inp.focus(); }
                  if (tInp && !tInp.value && b.title) tInp.value = b.title.slice(0, 100);
                  msg.className = 'msg ok'; msg.textContent = 'Filled video ID ' + b.id + ' into the website player below.';
                } })
              );
            })));
          }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
        } }));
        acts.appendChild(h('button', { class: 'btn g', text: 'Check live now', onclick: function () {
          msg.className = 'msg'; msg.textContent = 'Checking YouTube for an active broadcast…';
          json('/api/youtube/sync', {}).then(function (r) {
            draw(r.status);
            if (onSync) onSync();
            var st = (r.stream && r.stream.settings) || {};
            var msgEl = box.querySelector('p.msg');
            if (msgEl) {
              msgEl.className = 'msg ok';
              msgEl.textContent = st.status === 'live' && st.youtubeId
                ? 'Live broadcast active (' + st.youtubeId + ') — website player updated automatically.'
                : st.status === 'starting' && st.youtubeId
                  ? 'Broadcast starting (' + st.youtubeId + ') — Live page shows Starting soon.'
                  : 'Checked YouTube: no active live broadcast right now.';
            }
          }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
        } }));
        acts.appendChild(h('button', { class: 'btn d', text: 'Disconnect', onclick: function () {
          if (!confirm('Disconnect your YouTube account from TWS?')) return;
          json('/api/youtube/disconnect', {}).then(function (r) { draw(r.status); }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
        } }));
      }
      box.appendChild(acts);
      if (d.connected) {
        var autoCb = h('input', { type: 'checkbox' });
        autoCb.checked = d.autoDetect !== false;
        autoCb.addEventListener('change', function () {
          json('/api/admin/stream', { action: 'save', autoDetect: autoCb.checked }).then(function () {
            load();
            if (onSync) onSync();
          }).catch(function (e) { msg.className = 'msg bad'; msg.textContent = e.message; });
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
  // ---- Licences extras (from Nathan's dashboard): auto-verify switch and verified Customer IDs CSV ----
  function licenseTools(m) {
    var msg = h('p', { class: 'msg', role: 'status' }), cb = h('input', { type: 'checkbox', id: 'autov' });
    json('/api/nathan/data').then(function (d) { cb.checked = !!(d.settings && d.settings.autoVerify); }).catch(function () {});
    cb.addEventListener('change', function () {
      json('/api/nathan/settings', { autoVerify: cb.checked }).then(function () { msg.textContent = cb.checked ? 'Customer IDs are now verified automatically.' : 'Customer IDs now wait for your approval.'; msg.className = 'msg ok'; }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; cb.checked = !cb.checked; });
    });
    var csv = h('button', { class: 'btn g s', text: 'Download verified IDs (CSV)', onclick: function () {
      fetch('/api/nathan/verified-ids.csv', { headers: { Authorization: 'Bearer ' + tok } }).then(function (r) { if (!r.ok) throw new Error('Could not download the file.'); return r.blob(); }).then(function (b) { var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'verified-customer-ids.csv'; a.click(); }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
    } });
    m.appendChild(h('div', { class: 'row', style: 'gap:14px;flex-wrap:wrap;margin:10px 0' }, h('label', { for: 'autov', class: 'chk', style: 'margin:0' }, cb, 'Verify Customer IDs automatically'), csv));
    m.appendChild(msg);
  }
  // Notes on an order (shared with Nathan's notes)
  function noteBox(x) {
    var ref = String(x.id), mine = orderNotes.filter(function (n) { return n.kind === 'order' && String(n.ref) === ref; });
    var ta = h('textarea', { rows: 2, maxlength: 1000, 'aria-label': 'Note for order ' + ref, style: 'width:100%;margin-top:6px' }), msg = h('p', { class: 'msg', role: 'status' });
    var save = h('button', { class: 'btn g s', text: 'Save note', onclick: function () {
      if (!ta.value.trim()) return;
      json('/api/nathan/notes', { kind: 'order', ref: ref, text: ta.value }).then(function () { return json('/api/nathan/data'); }).then(function (d) { orderNotes = d.notes || []; ta.value = ''; msg.textContent = 'Note saved.'; msg.className = 'msg ok'; }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
    } });
    return h('details', {}, h('summary', { text: 'Notes (' + mine.length + ')' }), h('ul', { style: 'margin:6px 0 0 16px;font-size:.82rem' }, mine.map(function (n) { return h('li', { text: when(n.at) + ' · ' + (n.by || '') + ': ' + n.text }); })), ta, save, msg);
  }

  // ---- Refunds: customer requests, Verify (refund through Stripe) and Revoke (not verified) ----
  function refundsTab(m) {
    m.appendChild(h('h1', { text: 'Refund requests' }));
    m.appendChild(h('p', { class: 'sub', text: 'Customers apply from their dashboard. Verify refunds the money through Stripe and emails the customer. Revoke declines the request and emails the customer.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), list = [], holder = h('div');
    var filt = h('select', { 'aria-label': 'Filter refund requests' }, [['requested', 'Waiting for review'], ['verified', 'Verified'], ['revoked', 'Not verified'], ['all', 'All']].map(function (f) { return h('option', { value: f[0], text: f[1] }); }));
    m.appendChild(h('div', { class: 'row', style: 'margin:14px 0' }, filt)); m.appendChild(msg); m.appendChild(holder);
    function openProof(x) {
      fetch('/api/admin/refund-proof/' + x.id, { headers: { Authorization: 'Bearer ' + tok } }).then(function (r) { if (!r.ok) throw new Error('No proof file for this refund.'); return r.blob(); }).then(function (b) { window.open(URL.createObjectURL(b), '_blank'); }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
    }
    function act(x, action) {
      var note = '';
      if (action === 'approve') { if (!confirm('Verify this refund for order #' + x.id + '? Stripe will refund $' + (x.amount / 100).toFixed(2) + ' to the customer.')) return; }
      else { note = prompt('Reason to show the customer (optional):'); if (note === null) return; }
      json('/api/admin/refund', { id: x.id, action: action, note: note || '' }).then(function () {
        msg.textContent = action === 'approve' ? 'Verified. The customer has been emailed.' : 'Revoked. The customer has been emailed.'; msg.className = 'msg ok';
        return load();
      }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
    }
    function draw() {
      var f = filt.value, rows = list.filter(function (x) { return f === 'all' || x.status === f; });
      holder.textContent = '';
      if (!rows.length) { holder.appendChild(h('p', { class: 'note', text: 'No refund requests in this view.' })); return; }
      var LABEL = { requested: ['Waiting', 'refund_requested'], verified: ['Verified', 'paid'], revoked: ['Not verified', 'expired'], none: ['—', 'expired'] };
      holder.appendChild(table(['Requested', 'Order', 'Customer', 'Amount', 'Paid on', 'Reason', 'Customer ID', 'Zip goes to', 'Proof', 'Status', 'Actions'], rows.map(function (x) {
        var st = LABEL[x.status] || LABEL.none, acts = h('div', { class: 'row' });
        if (x.status === 'requested') {
          acts.appendChild(h('button', { class: 'btn s', text: 'Verify', onclick: function () { act(x, 'approve'); } }));
          acts.appendChild(h('button', { class: 'btn g s', text: 'Revoke', onclick: function () { act(x, 'reject'); } }));
        }
        return td(when(x.requested_at), h('div', {}, '#' + x.id, h('div', { class: 'note', text: x.product })), h('div', {}, x.name || '', x.name ? h('br') : '', x.email),
          '$' + (x.amount / 100).toFixed(2), x.payment_date || '', h('div', { text: x.reason || '—' }),
          x.customer_id ? h('span', { class: 'key', style: 'font-family:ui-monospace,monospace', text: x.customer_id }) : '',
          x.delivery_email || 'Order email',
          x.proof ? h('button', { class: 'btn g s', text: 'Open PDF', onclick: function () { openProof(x); } }) : h('span', { class: 'note', text: 'None' }),
          h('div', {}, h('span', { class: 'st ' + st[1], text: st[0] }), x.decision_note ? h('div', { class: 'note', text: x.decision_note }) : ''), acts);
      })));
    }
    function load() { return json('/api/admin/refunds').then(function (d) { list = d; draw(); }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; }); }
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
    }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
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
    loadMembers().then(function (d) { draw(d); }).catch(function (e) { body.textContent = e.auth ? 'Please sign in again.' : 'Could not load the list: ' + e.message; });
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
    m.appendChild(h('div', { class: 'form' },
      h('div', { class: 'grid2' }, h('div', {}, h('label', { text: 'Title' }), title), h('div', {}, h('label', { text: 'Date' }), date), h('div', {}, h('label', { text: 'Start time' }), time), h('div', {}, h('label', { text: 'Length (minutes)' }), dur), h('div', {}, h('label', { text: 'Spots (optional)' }), cap)),
      h('p', { class: 'note', text: 'Times use this computer\'s time zone (' + tzName + '). The website shows each visitor their own local time.' }),
      h('label', { text: 'Description' }), desc, h('label', { text: 'Join link' }), join,
      h('label', { class: 'chk', style: 'margin-top:12px' }, open, 'Registration is open'),
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', text: x ? 'Save changes' : 'Schedule session', onclick: function () {
        if (!date.value || !time.value) { msg.textContent = 'Choose a date and a start time.'; return; }
        json('/api/admin/sessions', { id: x ? x.id : null, title: title.value, start: new Date(date.value + 'T' + time.value).toISOString(), tz: tzName, durationMin: dur.value, capacity: cap.value, description: desc.value, joinUrl: join.value, open: open.checked })
          .then(function () { sEdit = null; view2(); }).catch(function (e) { msg.textContent = e.message; }); } }),
        x ? h('button', { class: 'btn g', text: 'Cancel editing', onclick: function () { sEdit = null; view2(); } }) : null), msg));
    var regsBox = h('div'), holder = h('div'); m.appendChild(h('h2', { text: 'Your sessions' })); m.appendChild(holder); m.appendChild(regsBox);
    function showRegs(s) {
      regsBox.textContent = ''; regsBox.appendChild(h('h2', { text: 'Registered for: ' + s.title + ' (' + s.registrants.length + ')' }));
      if (s.registrants.length) regsBox.appendChild(h('p', {}, h('button', { class: 'btn g s', text: 'Copy all emails', onclick: function (e) { var t = s.registrants.map(function (r) { return r.email; }).join(', '); if (navigator.clipboard) navigator.clipboard.writeText(t); e.target.textContent = 'Copied'; } })));
      regsBox.appendChild(table(['Registered', 'Name', 'Email', 'Why they want to join'], s.registrants.map(function (r) { return td(when(r.created_at), r.name, r.email, r.message); })));
    }
    json('/api/admin/sessions').then(function (d) {
      if (d.interest) holder.appendChild(h('p', { class: 'note', text: d.interest + ' people left their details when no session was scheduled. See them in Messages.' }));
      holder.appendChild(table(['When', 'Session', 'Status', 'Registered', ''], d.items.map(function (s) {
        var label = { upcoming: 'Upcoming', live: 'Live now', ended: 'Ended', cancelled: 'Cancelled' }[s.state], cls = s.state === 'upcoming' || s.state === 'live' ? 'paid' : 'expired';
        return td(s.when, h('div', {}, h('strong', { text: s.title }), s.description ? h('div', { class: 'note', text: s.description }) : null), h('span', { class: 'st ' + cls, text: label }),
          s.registrants.length + (s.capacity ? ' of ' + s.capacity : ''),
          h('div', { class: 'row' }, h('button', { class: 'btn g s', text: 'Registrants', onclick: function () { showRegs(s); } }), h('button', { class: 'btn g s', text: 'Edit', onclick: function () { sEdit = s; view2(); window.scrollTo(0, 0); } }),
            s.state === 'upcoming' || s.state === 'live' ? h('button', { class: 'btn s', text: 'Email reminder', onclick: function () { if (!s.registrants.length) { alert('Nobody has registered yet.'); return; } if (confirm('Email the reminder' + (s.joinUrl ? ' with the join link' : ' (no join link set yet)') + ' to ' + s.registrants.length + ' people?')) json('/api/admin/sessions', { action: 'remind', id: s.id }).then(function (r) { alert('Sent to ' + r.sent + ' people.'); }); } }) : null,
            s.state !== 'ended' ? h('button', { class: 'btn g s', text: s.cancelled ? 'Restore' : 'Cancel', onclick: function () { var n = !s.cancelled && s.registrants.length && confirm('Also email the ' + s.registrants.length + ' registered people that it is cancelled?'); json('/api/admin/sessions', { action: 'cancel', id: s.id, notify: !!n }).then(view2); } }) : null,
            h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete this session?')) json('/api/admin/sessions', { action: 'delete', id: s.id }).then(view2); } })));
      })));
    });
  }

  function codes(m) {
    m.appendChild(h('h1', { text: 'Discount codes' })); m.appendChild(h('p', { class: 'sub', text: 'Customers enter a code in the cart. A percent is taken off every item.' }));
    var msg = h('p', { class: 'msg', role: 'status' }), c = h('input', { placeholder: 'LAUNCH10', maxlength: 30 }), p = h('input', { type: 'number', min: 1, max: 90, placeholder: '10' }), u = h('input', { type: 'number', min: 1, placeholder: 'No limit' }), e = h('input', { type: 'date' });
    m.appendChild(h('div', { class: 'form' }, h('div', { class: 'grid2' }, h('div', {}, h('label', { text: 'Code' }), c), h('div', {}, h('label', { text: 'Percent off (1–90)' }), p), h('div', {}, h('label', { text: 'Max uses' }), u), h('div', {}, h('label', { text: 'Expires (optional)' }), e)),
      h('p', {}, h('button', { class: 'btn', text: 'Create code', onclick: function () { json('/api/admin/codes', { code: c.value, percent: p.value, maxUses: u.value, expires: e.value }).then(function () { tab = 'codes'; view2(); }).catch(function (x) { msg.textContent = x.message; msg.className = 'msg bad'; }); } })), msg));
    var holder = h('div', { style: 'margin-top:18px' }); m.appendChild(holder);
    function view2() { var mm = document.getElementById('view'); mm.textContent = ''; codes(mm); }
    json('/api/admin/codes').then(function (a) { holder.appendChild(table(['Code', 'Percent', 'Used', 'Limit', 'Expires', 'Status', ''], a.map(function (x) {
      return td(x.code, x.percent + '%', String(x.used || 0), x.max_uses ? String(x.max_uses) : '—', x.expires_at ? when(x.expires_at) : '—', h('span', { class: 'st ' + (x.active ? 'paid' : 'expired'), text: x.active ? 'Active' : 'Off' }),
        h('div', { class: 'row' }, h('button', { class: 'btn g s', text: x.active ? 'Turn off' : 'Turn on', onclick: function () { json('/api/admin/codes', { action: 'toggle', code: x.code }).then(view2); } }),
          h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete code ' + x.code + '?')) json('/api/admin/codes', { action: 'delete', code: x.code }).then(view2); } })));
    }))); });
  }

  function blog(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; blog(mm); };
    if (editing !== null) {
      var p = editing || { title: '', category: 'Strategy', excerpt: '', body: '', published: true };
      var t = h('input', { value: p.title, maxlength: 140 }), cat = h('select', {}, ['Strategy', 'Technical', 'Psychology', 'Risk', 'Crypto', 'Forex'].map(function (x) { return h('option', { value: x, selected: x === p.category ? 'selected' : null, text: x }); }));
      var ex = h('input', { value: p.excerpt, maxlength: 220, placeholder: 'Short summary (optional)' }), body = h('textarea', { rows: 16 }); body.value = p.body;
      var pub = h('input', { type: 'checkbox' }); pub.checked = p.published !== false; var msg = h('p', { class: 'msg', role: 'alert' });
      m.appendChild(h('h1', { text: p.id ? 'Edit article' : 'New article' }));
      m.appendChild(h('div', { class: 'form' }, h('label', { text: 'Title' }), t, h('label', { text: 'Category' }), cat, h('label', { text: 'Summary' }), ex, h('label', { text: 'Text' }), body,
        h('p', { class: 'note', text: 'Leave a blank line between paragraphs. Start a line with ## to make a heading. Do not include performance claims or advice.' }),
        h('label', { class: 'chk' }, pub, 'Published (visible on the website)'),
        h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', text: 'Save article', onclick: function () {
          json('/api/admin/posts', { id: p.id, title: t.value, category: cat.value, excerpt: ex.value, body: body.value, published: pub.checked }).then(function () { editing = null; view2(); }).catch(function (x) { msg.textContent = x.message; }); } }),
          h('button', { class: 'btn g', text: 'Cancel', onclick: function () { editing = null; view2(); } })), msg));
      return;
    }
    m.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', {}, h('h1', { text: 'Blog' }), h('p', { class: 'sub', text: 'Articles shown on the website blog.' })), h('button', { class: 'btn', text: 'New article', onclick: function () { editing = false; view2(); } })));
    var holder = h('div'); m.appendChild(holder);
    json('/api/admin/posts').then(function (a) { holder.appendChild(table(['Title', 'Category', 'Date', 'Status', ''], a.map(function (x) {
      return td(h('a', { href: '/blog/' + x.slug, target: '_blank', text: x.title }), x.category, when(x.date), h('span', { class: 'st ' + (x.published ? 'paid' : 'expired'), text: x.published ? 'Published' : 'Draft' }),
        h('div', { class: 'row' }, h('button', { class: 'btn g s', text: 'Edit', onclick: function () { editing = x; view2(); } }), h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete this article?')) json('/api/admin/posts', { action: 'delete', id: x.id }).then(view2); } })));
    }))); });
  }

  var sinfo = { ttsAvailable: false, maxVideoMb: 1000 };
  var mb = function (n) { return (n / 1048576).toFixed(1) + ' MB'; };
  function upload(kind, file, onp) {
    return new Promise(function (res, rej) {
      var x = new XMLHttpRequest(); x.open('PUT', '/api/admin/upload?kind=' + kind + '&name=' + encodeURIComponent(file.name)); x.setRequestHeader('Authorization', 'Bearer ' + tok);
      x.upload.onprogress = function (e) { if (e.lengthComputable) onp(Math.round(e.loaded * 100 / e.total)); };
      x.onload = function () { var d = {}; try { d = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? res(d) : rej(new Error(d.error || 'Upload failed.')); };
      x.onerror = function () { rej(new Error('Upload failed. Is the server still running?')); }; x.send(file);
    });
  }
  function strategies(m) {
    var view2 = function () { var mm = document.getElementById('view'); mm.textContent = ''; strategies(mm); };
    if (editing !== null) return strategyEditor(m, editing, view2);
    m.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('div', {}, h('h1', { text: 'Strategies' }), h('p', { class: 'sub', text: 'Publish video lessons with English captions, PDFs and audio. They appear in the Strategies section of the website.' })),
      h('button', { class: 'btn', text: 'New strategy', onclick: function () { editing = false; view2(); } })));
    var holder = h('div'); m.appendChild(holder);
    json('/api/admin/strategies').then(function (d) { sinfo = d; holder.appendChild(table(['Title', 'Category', 'Files', 'Status', ''], d.items.map(function (x) {
      var f = x.files, chips = ['video', 'captions', 'audio', 'pdf'].filter(function (k) { return f[k]; }).map(function (k) { return k === 'captions' ? 'English captions' : k.toUpperCase() === 'PDF' ? 'PDF' : k[0].toUpperCase() + k.slice(1); }).join(', ');
      return td(x.published ? h('a', { href: '/strategies/' + x.slug, target: '_blank', text: x.title }) : x.title, x.category, chips || 'Text only', h('span', { class: 'st ' + (x.published ? 'paid' : 'expired'), text: x.published ? 'Published' : 'Draft' }),
        h('div', { class: 'row' }, h('button', { class: 'btn g s', text: 'Edit', onclick: function () { editing = x; view2(); } }), h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete this strategy and its files?')) json('/api/admin/strategies', { action: 'delete', id: x.id }).then(view2); } })));
    }))); });
  }
  function strategyEditor(m, s0, back) {
    var s = s0 ? JSON.parse(JSON.stringify(s0)) : { title: '', category: 'Strategy', summary: '', body: '', published: true, aiAudio: false, files: { pdf: null, video: null, audio: null, captions: null, image: null } };
    var t = h('input', { value: s.title, maxlength: 140 }), cat = h('select', {}, ['Strategy', 'Technical', 'Psychology', 'Risk', 'Crypto', 'Forex'].map(function (x) { return h('option', { value: x, selected: x === s.category ? 'selected' : null, text: x }); }));
    var sum = h('input', { value: s.summary, maxlength: 240, placeholder: 'Short summary (optional)' }), body = h('textarea', { rows: 12 }); body.value = s.body;
    var pub = h('input', { type: 'checkbox' }); pub.checked = s.published !== false; var ai = h('input', { type: 'checkbox' }); ai.checked = !!s.aiAudio; var msg = h('p', { class: 'msg', role: 'alert' });
    var audioNote = h('p', { class: 'note' });
    function fileRow(kind, label, accept, help, extra) {
      var info = h('span', { class: 'note' }), bar = h('div', { class: 'note' }), fi = h('input', { type: 'file', accept: accept });
      var rm = h('button', { class: 'btn d s', type: 'button', text: 'Remove', onclick: function () { s.files[kind] = null; show(); } });
      function show() { var f = s.files[kind]; info.textContent = f ? f.name + ' (' + mb(f.size) + ')' : 'No file yet'; rm.style.display = f ? '' : 'none'; }
      fi.addEventListener('change', function () { var f = fi.files[0]; if (!f) return; bar.style.color = ''; upload(kind, f, function (p) { bar.textContent = 'Uploading… ' + p + '%'; }).then(function (r) { s.files[kind] = r; bar.textContent = 'Uploaded.'; if (kind === 'audio') ai.checked = ai.checked; show(); }).catch(function (e) { bar.textContent = e.message; bar.style.color = 'var(--bad)'; }); });
      show(); var row = h('div', { class: 'filerow' }, h('label', { style: 'margin-top:0', text: label }), fi, h('div', { class: 'row', style: 'margin-top:6px' }, info, rm), bar, h('p', { class: 'note', text: help }), extra || null);
      row.refresh = show; return row;
    }
    var gen = h('button', { class: 'btn g s', type: 'button', text: 'Generate AI audio from the text above', onclick: function () {
      audioNote.textContent = 'Generating voice… this can take a minute.'; audioNote.style.color = '';
      json('/api/admin/strategies', { action: 'tts', text: body.value }).then(function (r) { s.files.audio = r; ai.checked = true; audioRow.refresh(); audioNote.textContent = 'AI audio created.'; }).catch(function (e) { audioNote.textContent = e.message; audioNote.style.color = 'var(--bad)'; }); } });
    var audioExtra = h('div', { style: 'margin-top:8px' }, h('label', { class: 'chk', style: 'margin:0 0 8px' }, ai, 'This audio is an AI voice (the website will say so)'), sinfo.ttsAvailable ? gen : h('p', { class: 'note', text: 'To generate a voice here, add OPENAI_API_KEY to the .env file and restart. Or upload an audio file made with any AI voice tool.' }), audioNote);
    var audioRow = fileRow('audio', 'AI audio narration (MP3, M4A, WAV or OGG)', '.mp3,.m4a,.wav,.ogg,audio/*', 'Optional. If you skip it, visitors can still press Listen to hear the text read by their browser.', audioExtra);
    m.appendChild(h('h1', { text: s.id ? 'Edit strategy' : 'New strategy' }));
    m.appendChild(h('div', { class: 'form' }, h('label', { text: 'Title' }), t, h('label', { text: 'Category' }), cat, h('label', { text: 'Summary' }), sum,
      h('label', { text: 'Text / transcript' }), body, h('p', { class: 'note', text: 'Shown under the video as the transcript. Blank line between paragraphs; start a line with ## for a heading. Educational wording only, no profit promises or advice.' }),
      h('h2', { text: 'Files' }),
      fileRow('video', 'Video (MP4 or WebM, up to ' + sinfo.maxVideoMb + ' MB)', '.mp4,.m4v,.webm,video/mp4,video/webm', 'Large files can take a while to upload. Keep this tab open until it says Uploaded.'),
      fileRow('captions', 'English captions (VTT or SRT)', '.vtt,.srt', 'Shown on the video with an English label. SRT files are converted automatically.'),
      audioRow,
      fileRow('pdf', 'PDF document', '.pdf,application/pdf', 'Visitors can open or download it.'),
      fileRow('image', 'Cover image (optional, JPG, PNG or WebP)', '.jpg,.jpeg,.png,.webp', 'If you skip it, a default image is used.'),
      h('label', { class: 'chk', style: 'margin-top:16px' }, pub, 'Published (visible on the website)'),
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', text: 'Save strategy', onclick: function () {
        var f = {}; ['pdf', 'video', 'audio', 'captions', 'image'].forEach(function (k) { f[k] = s.files[k] ? s.files[k].id : ''; });
        json('/api/admin/strategies', { id: s.id, title: t.value, category: cat.value, summary: sum.value, body: body.value, published: pub.checked, aiAudio: ai.checked && !!f.audio, files: f }).then(function () { editing = null; back(); }).catch(function (x) { msg.textContent = x.message; }); } }),
        h('button', { class: 'btn g', text: 'Cancel', onclick: function () { editing = null; back(); } })), msg));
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
      holder.appendChild(title);
      holder.appendChild(h('div', { class: 'form' }, h('label', { text: 'Title' }), t, h('label', { text: 'Note' }), txt, h('label', { text: 'About' }), prod,
        h('label', { class: 'chk', style: 'margin-top:10px' }, bo, 'Only tell buyers of this guide (needs a guide selected)'),
        h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn', text: 'Save note', onclick: function () {
          json('/api/admin/assistant', { id: editId, title: t.value, text: txt.value, productId: prod.value, buyersOnly: bo.checked }).then(view2).catch(function (e) { msg.textContent = e.message; }); } })), msg));
      holder.appendChild(h('h2', { text: 'Notes the assistant knows' }));
      holder.appendChild(table(['Title', 'About', 'Who sees it', ''], d.kb.map(function (k) {
        var pn = (d.products.filter(function (p) { return p.id === k.productId; })[0] || {}).name;
        return td(h('div', {}, h('strong', { text: k.title }), h('div', { class: 'note', text: k.text.slice(0, 120) })), pn || 'Whole website', k.buyersOnly ? 'Buyers only' : 'Everyone',
          h('div', { class: 'row' }, h('button', { class: 'btn g s', text: 'Edit', onclick: function () { editId = k.id; t.value = k.title; txt.value = k.text; prod.value = k.productId || ''; bo.checked = !!k.buyersOnly; title.textContent = 'Edit note'; window.scrollTo(0, 0); } }),
            h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete this note?')) json('/api/admin/assistant', { action: 'delete', id: k.id }).then(view2); } })));
      })));
      // ---- documents: teach the assistant from files and pasted text ----
      var dT = h('input', { maxlength: 120, placeholder: 'Name for this material (optional)' }), dF = h('input', { type: 'file', accept: '.pdf,.txt,.md,.csv,.json' });
      var dP = h('select', {}, [h('option', { value: '', text: 'Whole website (any question)' })].concat(d.products.map(function (p) { return h('option', { value: p.id, text: 'About: ' + p.name }); })));
      var dB = h('input', { type: 'checkbox' }), dX = h('textarea', { rows: 6, placeholder: 'Or paste text here. For question and answer lists, start lines with Q: and A:' }), dM = h('p', { class: 'msg', role: 'alert' });
      function done(r) { dM.textContent = 'Added "' + r.doc.title + '" (' + r.doc.chunks + ' sections). The assistant can use it now.'; dM.className = 'msg ok'; setTimeout(view2, 1200); }
      function fail(e) { dM.textContent = e.message; dM.className = 'msg bad'; }
      holder.appendChild(h('h2', { text: 'Teach it from your documents' }));
      holder.appendChild(h('p', { class: 'note', text: 'Add PDFs, text, Markdown, CSV or JSON files, or paste text. The assistant reads them and uses them to answer. Choose a guide and tick "buyers only" to keep paid content for people who bought it. CSV: columns question,answer. Text: lines starting Q: and A:.' }));
      holder.appendChild(h('div', { class: 'form' }, h('label', { text: 'Name' }), dT, h('label', { text: 'File (PDF, TXT, MD, CSV or JSON, up to 30 MB)' }), dF, h('label', { text: 'Or paste text' }), dX, h('label', { text: 'About' }), dP,
        h('label', { class: 'chk', style: 'margin-top:10px' }, dB, 'Only tell buyers of the chosen guide'),
        h('div', { class: 'row', style: 'margin-top:12px' },
          h('button', { class: 'btn', text: 'Add file', onclick: function () {
            var f = dF.files[0]; if (!f) { fail(new Error('Choose a file first.')); return; } dM.className = 'msg'; dM.textContent = 'Uploading and reading…';
            var x = new XMLHttpRequest(); x.open('PUT', '/api/admin/assistant/upload?name=' + encodeURIComponent(f.name) + '&title=' + encodeURIComponent(dT.value) + '&productId=' + encodeURIComponent(dP.value) + '&buyersOnly=' + (dB.checked ? '1' : '0')); x.setRequestHeader('Authorization', 'Bearer ' + tok);
            x.onload = function () { var r = {}; try { r = JSON.parse(x.responseText); } catch (e) {} x.status === 200 ? done(r) : fail(new Error(r.error || 'Upload failed.')); }; x.onerror = function () { fail(new Error('Upload failed. Is the server still running?')); }; x.send(f); } }),
          h('button', { class: 'btn g', text: 'Add pasted text', onclick: function () { dM.className = 'msg'; dM.textContent = 'Reading…'; json('/api/admin/assistant', { action: 'adddoc', title: dT.value, text: dX.value, productId: dP.value, buyersOnly: dB.checked }).then(done).catch(fail); } })), dM));
      holder.appendChild(h('h2', { text: 'Documents the assistant has read' }));
      holder.appendChild(table(['Name', 'From', 'Who sees it', 'Size', ''], (d.docs || []).map(function (x) {
        var pn = (d.products.filter(function (p) { return p.id === x.productId; })[0] || {}).name;
        return td(x.title, x.name || 'Pasted text', x.buyersOnly ? 'Buyers of ' + pn : pn ? 'Everyone (about ' + pn + ')' : 'Everyone', x.chunks + ' sections · ' + Math.round(x.chars / 1000) + ' KB of text',
          h('button', { class: 'btn d s', text: 'Delete', onclick: function () { if (confirm('Delete "' + x.title + '"? The assistant will forget it.')) json('/api/admin/assistant', { action: 'deldoc', id: x.id }).then(view2); } }));
      })));
      holder.appendChild(h('div', { class: 'row', style: 'justify-content:space-between;margin-top:26px' }, h('h2', { style: 'margin:0', text: 'What visitors asked' }), d.log.length ? h('button', { class: 'btn g s', text: 'Clear list', onclick: function () { json('/api/admin/assistant', { action: 'clearlog' }).then(view2); } }) : null));
      holder.appendChild(h('p', { class: 'note', text: 'Questions marked "Not answered" were outside the site or not found. Add a note above if they are real questions.' }));
      holder.appendChild(table(['When', 'Question', 'Result', 'Buyer'], d.log.map(function (x) { return td(when(x.at), x.q, h('span', { class: 'st ' + (x.mode === 'refused' ? 'refund_requested' : 'paid'), text: x.mode === 'refused' ? 'Not answered' : x.mode === 'advice' ? 'Advice declined' : x.mode === 'ai' ? 'AI answer' : x.mode === 'search' ? 'Search answer' : 'Chat' }), x.owned ? 'Yes' : ''); })));
    });
  }

  function stripeTab(m) {
    m.appendChild(h('h1', { text: 'Stripe' }));
    m.appendChild(h('p', { class: 'sub', text: 'Check that your website is connected to your Stripe account, and see the payment history straight from Stripe.' }));
    var top = h('div', { class: 'card', style: 'margin-bottom:18px' }, h('p', { text: 'Checking the connection…' })), hist = h('div');
    var prodBox = h('div', { class: 'card', style: 'margin-bottom:18px' }, h('p', { text: 'Loading…' }));
    m.appendChild(top); m.appendChild(h('h2', { text: 'Products on your website' })); m.appendChild(prodBox); m.appendChild(h('h2', { text: 'Payment history (from Stripe)' })); m.appendChild(hist);
    function row(ok, text, fix) { return h('div', { style: 'padding:8px 0;border-bottom:1px solid var(--line)' }, h('span', { class: 'st ' + (ok === true ? 'paid' : ok === false ? 'refund_requested' : 'expired'), text: ok === true ? '✓ ' : ok === false ? '! ' : '• ' }), text, fix ? h('div', { class: 'note', text: fix }) : null); }
    function check() {
      top.textContent = ''; top.appendChild(h('p', { text: 'Checking the connection…' }));
      json('/api/admin/stripe').then(function (d) {
        top.textContent = '';
        top.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('strong', { text: 'Connection' }), h('button', { class: 'btn g s', text: 'Check again', onclick: check })));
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
      }).catch(function (e) { top.textContent = e.message; });
    }
    function history() {
      hist.textContent = ''; hist.appendChild(h('p', { text: 'Loading…' }));
      json('/api/admin/stripe/payments').then(function (d) {
        hist.textContent = '';
        hist.appendChild(h('p', { class: 'note', text: 'The latest 40 payments in your Stripe account (' + (d.mode === 'live' ? 'live' : 'test') + ' mode). "Not on this site" means Stripe has the payment but the website has no matching order.' }));
        hist.appendChild(table(['Date', 'Email', 'Amount', 'Status', 'Website order', ''], d.items.map(function (p) {
          var st = !p.paid ? 'Failed' : p.refunded >= p.amount ? 'Refunded' : p.refunded ? 'Part refunded' : 'Paid';
          return td(when(p.created), p.email, '$' + (p.amount / 100).toFixed(2) + ' ' + p.currency.toUpperCase(), h('span', { class: 'st ' + (st === 'Paid' ? 'paid' : st === 'Failed' ? 'refund_requested' : 'expired'), text: st }),
            p.orderId ? '#' + p.orderId : h('span', { class: 'st refund_requested', text: p.paid ? 'Not on this site' : '' }),
            h('a', { href: 'https://dashboard.stripe.com/' + (d.mode === 'live' ? '' : 'test/') + 'payments/' + (p.paymentIntent || p.id), target: '_blank', rel: 'noopener', text: 'Open in Stripe ↗' }));
        })));
        hist.appendChild(h('p', {}, h('button', { class: 'btn g s', text: 'Refresh', onclick: history })));
      }).catch(function (e) { hist.textContent = ''; hist.appendChild(h('p', { class: 'msg bad', text: e.message })); });
    }
    function products(sync) {
      prodBox.textContent = ''; prodBox.appendChild(h('p', { text: sync ? 'Reading your products from Stripe…' : 'Loading…' }));
      json(sync ? '/api/admin/catalog/sync' : '/api/admin/catalog', sync ? {} : undefined).then(function (d) {
        prodBox.textContent = '';
        prodBox.appendChild(h('div', { class: 'row', style: 'justify-content:space-between' }, h('strong', { text: 'Products managed in Stripe' }), h('button', { class: 'btn g s', text: 'Sync now', onclick: function () { products(true); } })));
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
        prodBox.appendChild(h('p', { class: 'note', text: 'Edit name, description, price, image and "archived" in the Stripe Dashboard (Product catalogue). Archive a product to hide it; never delete one that has been sold. See STRIPE-SETUP.txt section 9.' }));
      }).catch(function (e) { prodBox.textContent = ''; prodBox.appendChild(h('p', { class: 'msg bad', text: e.message })); });
    }
    check(); products(); history();
  }

  function emails(m) {
    m.appendChild(h('h1', { text: 'Emails' })); m.appendChild(h('p', { class: 'sub', text: 'Every email the store tries to send: receipts, refunds, sign-up confirmations and order links.' }));
    var holder = h('div', {}, h('p', { text: 'Loading…' })); m.appendChild(holder);
    json('/api/admin/outbox').then(function (a) { holder.textContent = ''; holder.appendChild(table(['Date', 'To', 'Subject', 'Result'], a.map(function (x) { return td(when(x.created_at), x.to, x.subject, h('span', { class: 'st ' + (x.sent ? 'paid' : 'refund_requested'), text: x.sent ? 'Sent' : (x.error || 'Not sent') })); }))); });
  }

  function invitationsTab(m) {
    m.appendChild(h('h1', { text: 'Invitations & Reminders' }));
    m.appendChild(h('p', { class: 'sub', text: 'Preview and send templates from tws-emails using PUBLIC_SITE_URL links, or review send history.' }));
    var infoBar = h('div', { class: 'note', style: 'margin-bottom:14px' });
    var cardsBox = h('div', { class: 'inv-grid' }, h('p', { text: 'Loading templates…' }));
    var panelBox = h('div');
    var histTitle = h('h2', { text: 'Send History' });
    var histBox = h('div');
    m.appendChild(infoBar); m.appendChild(cardsBox); m.appendChild(panelBox); m.appendChild(histTitle); m.appendChild(histBox);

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
      histBox.appendChild(table(['Date', 'Template', 'Recipient', 'Status'], rows.map(function (x) {
        var stText = x.status + (x.error ? ' (' + x.error + ')' : '');
        return td(when(x.date), x.template, x.recipient, h('span', { class: 'st ' + x.status, text: stText }));
      })));
    }

    function openPreview(tpl) {
      panelBox.textContent = '';
      var box = h('div', { class: 'inv-panel' }, h('strong', { text: 'Preview: ' + tpl.title }), h('p', { class: 'note', text: 'Rendering sample email…' }));
      panelBox.appendChild(box);
      json('/api/admin/invitations/preview?template=' + encodeURIComponent(tpl.id)).then(function (d) {
        box.textContent = '';
        box.appendChild(h('div', { class: 'inv-head' },
          h('div', {}, h('strong', { text: d.subject }), h('div', { class: 'inv-id', text: tpl.id })),
          h('button', { class: 'btn g s', text: 'Close', onclick: function () { panelBox.textContent = ''; } })));
        var srcdoc = d.html || ('<!doctype html><html><body style="margin:0;padding:24px;background:#0b1120;color:#e2e8f0;font:14px/1.6 Segoe UI,Arial,sans-serif"><pre style="white-space:pre-wrap;font-family:inherit;margin:0">' + String(d.text || '').replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }) + '</pre></body></html>');
        box.appendChild(h('iframe', { class: 'inv-frame', sandbox: '', title: 'Preview ' + tpl.id, srcdoc: srcdoc }));
      }).catch(function (e) { box.appendChild(h('p', { class: 'msg bad', text: e.message })); });
    }

    function openSend(tpl) {
      panelBox.textContent = '';
      var modeSel = h('select', {},
        h('option', { value: 'single', text: 'Single email address' }),
        h('option', { value: 'segment', text: 'Customer segment' }));
      var emailInp = h('input', { type: 'email', placeholder: 'recipient@example.com' });
      var segSel = h('select', {}, (state.segments || []).map(function (s) { return h('option', { value: s.id, text: s.label }); }));
      var resendChk = h('input', { type: 'checkbox' });
      var msg = h('p', { class: 'msg' });
      var singleWrap = h('div', {}, h('label', { text: 'Recipient email' }), emailInp);
      var segWrap = h('div', { style: 'display:none' }, h('label', { text: 'Recipient segment' }), segSel);
      modeSel.addEventListener('change', function () {
        var isSeg = modeSel.value === 'segment';
        singleWrap.style.display = isSeg ? 'none' : 'block';
        segWrap.style.display = isSeg ? 'block' : 'none';
      });
      var box = h('div', { class: 'inv-panel' },
        h('div', { class: 'inv-head' },
          h('div', {}, h('strong', { text: 'Send: ' + tpl.title }), h('div', { class: 'inv-id', text: tpl.when })),
          h('button', { class: 'btn g s', text: 'Close', onclick: function () { panelBox.textContent = ''; } })),
        h('label', { text: 'Target' }), modeSel, singleWrap, segWrap,
        h('label', { class: 'chk', style: 'margin-top:12px' }, resendChk, 'Resend explicitly even if sent before'),
        h('div', { class: 'row', style: 'margin-top:14px' },
          h('button', { class: 'btn', text: 'Send now', onclick: function () {
            var isSeg = modeSel.value === 'segment';
            var targetLabel = isSeg ? segSel.options[segSel.selectedIndex].textContent : emailInp.value.trim();
            if (!targetLabel) { msg.textContent = 'Enter a recipient or choose a segment.'; msg.className = 'msg bad'; return; }
            if (!window.confirm('Send "' + tpl.title + '" to ' + targetLabel + '?')) return;
            msg.textContent = 'Sending…'; msg.className = 'msg';
            json('/api/admin/invitations/send', {
              template: tpl.id, mode: modeSel.value, email: emailInp.value.trim(), segment: segSel.value, forceResend: resendChk.checked
            }).then(function (res) {
              state.history = res.history || state.history;
              var counts = { sent: 0, 'dry-run': 0, failed: 0, skipped: 0 };
              (res.results || []).forEach(function (r) { counts[r.status] = (counts[r.status] || 0) + 1; });
              msg.textContent = 'Done: ' + counts.sent + ' sent, ' + counts['dry-run'] + ' dry-run, ' + counts.skipped + ' skipped (already sent), ' + counts.failed + ' failed.';
              msg.className = counts.failed ? 'msg bad' : 'msg ok';
              renderHistory(histFilter);
            }).catch(function (e) { msg.textContent = e.message; msg.className = 'msg bad'; });
          } })),
        msg);
      panelBox.appendChild(box);
    }

    json('/api/admin/invitations').then(function (d) {
      state = d;
      infoBar.textContent = 'Public link domain: ' + d.publicSiteUrl + (d.publicSiteConfigured ? '' : ' (set PUBLIC_SITE_URL in .env to customize)');
      cardsBox.textContent = '';
      (d.templates || []).forEach(function (tpl) {
        cardsBox.appendChild(h('div', { class: 'card inv-card' },
          h('div', {},
            h('div', { class: 'inv-head' }, h('div', { class: 'inv-title', text: tpl.title }), h('span', { class: 'note', text: tpl.kind })),
            h('div', { class: 'inv-id', text: tpl.id }),
            h('div', { class: 'note', style: 'margin-top:8px', text: tpl.when })),
          h('div', { class: 'row' },
            h('button', { class: 'btn g s', text: 'Preview', onclick: function () { openPreview(tpl); } }),
            h('button', { class: 'btn s', text: 'Send', onclick: function () { openSend(tpl); } }),
            h('button', { class: 'btn g s', text: 'History', onclick: function () { renderHistory(tpl.id); } }))));
      });
      renderHistory('');
    }).catch(function (e) { cardsBox.textContent = ''; cardsBox.appendChild(h('p', { class: 'msg bad', text: e.message })); });
  }

  function partnerTab(m) {
    if (NATH) return;
    clearTimeout(timer);
    m.appendChild(h('h1', { text: 'Partner API' }));
    m.appendChild(h('p', { class: 'sub', text: 'Issue individual read-only API keys for your co-developer to read store.json order & Customer ID records via Authorization: Bearer <API_KEY>. Only SHA-256 hashes are stored.' }));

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
      if (!lbl) { createMsg.textContent = 'Enter a key name first.'; createMsg.className = 'msg bad'; return; }
      genBtn.disabled = true;
      createMsg.textContent = 'Generating key…'; createMsg.className = 'msg';
      json('/api/admin/partner-keys', { label: lbl }).then(function (res) {
        genBtn.disabled = false;
        createMsg.textContent = 'Created key "' + res.key.label + '".'; createMsg.className = 'msg ok';
        showOnceKey(res);
        loadKeys();
      }).catch(function (e) {
        genBtn.disabled = false;
        createMsg.textContent = e.message; createMsg.className = 'msg bad';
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

    function keyAction(k, action) {
      if (action === 'revoke' && !confirm('Permanently revoke "' + k.label + '" (' + k.prefix + ')? It cannot be reactivated.')) return;
      json('/api/admin/partner-keys/' + encodeURIComponent(k.id) + '/' + action, {}).then(function () {
        createMsg.textContent = 'Key "' + k.label + '" updated (' + action + ').'; createMsg.className = 'msg ok';
        loadKeys();
      }).catch(function (e) { createMsg.textContent = e.message; createMsg.className = 'msg bad'; });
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
              if (k.active) acts.appendChild(h('button', { class: 'btn g s', type: 'button', text: 'Deactivate', onclick: function () { keyAction(k, 'deactivate'); } }));
              else acts.appendChild(h('button', { class: 'btn s', type: 'button', text: 'Reactivate', onclick: function () { keyAction(k, 'activate'); } }));
              acts.appendChild(h('button', { class: 'btn d s', type: 'button', text: 'Revoke', onclick: function () { keyAction(k, 'revoke'); } }));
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
        keysHolder.textContent = '';
        keysHolder.appendChild(h('p', { class: 'msg bad', text: e.message }));
      });
    }

    loadKeys();
  }
  if (tok) start(); else login();
})();
