/* Live session members for Nathan's dashboard.
   Added to /nathan.html by the server (live-stream.js), so nathan.html does not need editing.
   - It never asks for a password. It reuses the sign-in Nathan already did on the page: it only
     remembers (in memory, never saved) the token the page sends to /api/nathan/... itself.
   - Nothing shows before sign-in. After sign-in a "Live sessions" button appears; it opens a side panel.
   - Optional: put <div id="liveMembers"></div> anywhere in nathan.html to show the list inline instead. */
(function () {
  if (window.__twsNathanLive) return; window.__twsNathanLive = 1;
  var token = '', baseFetch = window.fetch ? window.fetch.bind(window) : null, built = false, ui = null, data = null;

  function authOf(init, input) {
    var hd = (init && init.headers) || (input && typeof input === 'object' && input.headers) || null, v = '';
    try {
      if (!hd) return '';
      if (typeof hd.get === 'function') v = hd.get('authorization') || '';
      else if (Array.isArray(hd)) hd.forEach(function (p) { if (String(p[0]).toLowerCase() === 'authorization') v = p[1]; });
      else Object.keys(hd).forEach(function (k) { if (k.toLowerCase() === 'authorization') v = hd[k]; });
    } catch (e) {}
    return /^Bearer\s+\S+/.test(v) ? String(v).replace(/^Bearer\s+/, '') : '';
  }
  if (baseFetch) window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.indexOf('/api/nathan/') !== -1 && url.indexOf('live-members') === -1) { var t = authOf(init, input); if (t && t !== token) { token = t; ready(); } }
    } catch (e) {}
    return baseFetch.apply(window, arguments);
  };

  try {
    var xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.open = function (m, u) { this.__tlmUrl = String(u || ''); return xo.apply(this, arguments); };
    XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
      try { if (String(k).toLowerCase() === 'authorization' && /^Bearer\s+\S+/.test(v) && (this.__tlmUrl || '').indexOf('/api/nathan/') !== -1 && this.__tlmUrl.indexOf('live-members') === -1) { var t = String(v).replace(/^Bearer\s+/, ''); if (t !== token) { token = t; ready(); } } } catch (e) {}
      return xs.apply(this, arguments);
    };
  } catch (e) {}

  function el(tag, props) {
    var n = document.createElement(tag);
    for (var k in (props || {})) { var v = props[k]; if (k === 'text') n.textContent = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v); }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null) continue; if (Array.isArray(c)) c.forEach(function (x) { n.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); }); else n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return n;
  }
  var when = function (d) { return d ? new Date(d).toLocaleString() : ''; };
  function csvCell(v) { v = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }

  // light or dark, matched to the page behind it
  function dark() {
    var c = getComputedStyle(document.body).backgroundColor, m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c);
    if (!m || (m[4] !== undefined && +m[4] === 0)) { c = getComputedStyle(document.documentElement).backgroundColor; m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?/.exec(c); }
    if (!m || (m[4] !== undefined && +m[4] === 0)) return !(window.matchMedia && matchMedia('(prefers-color-scheme: light)').matches);
    return (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) < 140;
  }
  var CSS = '.tlm,.tlm *{box-sizing:border-box}.tlm{--bg:#050712;--card:rgba(9,13,28,.92);--fg:#f8fafc;--mut:#cbd5e1;--line:rgba(139,92,246,.30);--acc:#3b82f6;--ok:#34d399;font:15px/1.55 "Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--fg)}' +
    '.tlm.light{--bg:#f8fafc;--card:#fff;--fg:#0f172a;--mut:#475569;--line:#cbd5e1;--acc:#2563eb;--ok:#10b981}' +
    '.tlm-btn{font:inherit;font-weight:700;font-size:.85rem;padding:9px 14px;border-radius:12px;border:1px solid rgba(148,163,184,.24);background:rgba(255,255,255,.06);color:var(--fg);cursor:pointer;transition:all .18s}.tlm-btn:hover{border-color:rgba(139,92,246,.55);background:rgba(59,130,246,.14)}' +
    '.tlm-btn.pri{background:linear-gradient(110deg,#7c3aed 0%,#4f46e5 52%,#2563eb 100%);border:0;color:#fff;font-weight:800;box-shadow:0 8px 24px rgba(79,70,229,.34)}' +
    '.tlm-fab[hidden]{display:none}'+
    '.tlm-fab{position:fixed;left:16px;bottom:16px;z-index:2147483000;display:flex;gap:8px;align-items:center;padding:10px 16px;border-radius:999px;background:rgba(9,13,28,.92);border:1px solid rgba(139,92,246,.36);box-shadow:0 12px 32px rgba(0,0,0,.45);backdrop-filter:blur(16px)}' +
    '.tlm-pill{min-width:22px;height:22px;padding:0 7px;border-radius:11px;background:linear-gradient(120deg,#7c3aed,#2563eb);color:#fff;font-size:12px;font-weight:800;display:inline-flex;align-items:center;justify-content:center}' +
    '.tlm-back{position:fixed;inset:0;z-index:2147483001;background:rgba(2,3,8,.65);backdrop-filter:blur(4px)}' +
    '.tlm-panel{position:fixed;top:0;right:0;bottom:0;width:min(840px,100vw);z-index:2147483002;background:radial-gradient(ellipse at top,#0c122e 0%,#050712 52%,#020308 100%);border-left:1px solid rgba(139,92,246,.32);overflow:auto;padding:22px 24px 44px}' +
    '.tlm-inline{border:1px solid rgba(139,92,246,.30);border-radius:20px;background:rgba(9,13,28,.84);padding:20px 22px;margin:18px 0;backdrop-filter:blur(16px);box-shadow:0 14px 36px rgba(0,0,0,.4)}' +
    '.tlm h2{margin:0;font-size:clamp(1.25rem,2.1vw,1.6rem);font-weight:800;letter-spacing:-.02em;color:#fff}.tlm-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}' +
    '.tlm-note{color:var(--mut);font-size:.86rem;margin:6px 0}.tlm-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:12px 0}' +
    '.tlm select,.tlm input{font:inherit;color:var(--fg);background:rgba(8,12,26,.88);border:1px solid rgba(148,163,184,.25);border-radius:12px;padding:9px 12px;min-width:0}.tlm select{flex:2 1 240px}.tlm input{flex:1 1 180px}' +
    '.tlm-tw{overflow:auto;border:1px solid rgba(139,92,246,.30);border-radius:18px;background:rgba(9,13,28,.84)}.tlm table{border-collapse:collapse;width:100%;min-width:760px}' +
    '.tlm th{text-align:left;font-size:.74rem;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#a78bfa;padding:12px 14px;border-bottom:1px solid rgba(148,163,184,.18);background:rgba(4,6,14,.74);white-space:nowrap}.tlm td{padding:11px 14px;border-bottom:1px solid rgba(148,163,184,.14);vertical-align:top;overflow-wrap:break-word}.tlm td:nth-child(1),.tlm td:nth-child(3),.tlm td:nth-child(4){white-space:nowrap}.tlm tr:last-child td{border-bottom:0}' +
    '.tlm-st{font-weight:700}.tlm-st.c{color:var(--ok)}.tlm-st.a{color:#60a5fa}.tlm-st.v{color:var(--mut)}';

  function mountPoint() { return document.getElementById('liveMembers'); }
  function status(m) { return m.customer ? el('span', { class: 'tlm-st c', text: 'Customer' }) : m.account ? el('span', { class: 'tlm-st a', text: 'Account' }) : el('span', { class: 'tlm-st v', text: 'Visitor' }); }
  function nextOf(d) { var up = d.sessions.filter(function (x) { return x.state === 'upcoming' || x.state === 'live'; }); up.sort(function (a, b) { return String(a.start).localeCompare(String(b.start)); }); return up[0] || null; }

  function load() {
    if (!baseFetch || !token) return Promise.reject(new Error('Sign in first.'));
    return baseFetch('/api/nathan/live-members', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' }).then(function (r) {
      if (r.status === 401) { token = ''; ui && ui.fab && (ui.fab.hidden = true); throw new Error('Please sign in again.'); }
      if (r.status === 404) throw new Error('The members list is not installed on the server yet.');
      return r.json().then(function (d) { if (!r.ok) throw new Error(d.error || 'Error'); return d; });
    });
  }

  function draw(box, d) {
    box.textContent = '';
    var nx = nextOf(d), sel = nx ? 's:' + nx.id : 'all', q = '', holder = el('div'), stats = el('p', { class: 'tlm-note' });
    var pick = el('select', { 'aria-label': 'Show members of' }), search = el('input', { type: 'search', placeholder: 'Search name, email or message', 'aria-label': 'Search members' });
    function opt(v, t) { pick.appendChild(el('option', { value: v, text: t })); }
    if (nx) opt('s:' + nx.id, 'Next session: ' + nx.title + ' (' + nx.registered + ')');
    opt('all', 'Everyone (' + d.totals.all + ')');
    d.sessions.forEach(function (x) { if (!nx || x.id !== nx.id) opt('s:' + x.id, x.title + ' · ' + new Date(x.start).toLocaleDateString() + ' (' + x.registered + ')'); });
    opt('waiting', 'Waiting list: no session was scheduled (' + d.totals.waiting + ')'); pick.value = sel;
    function current() {
      var qq = q.trim().toLowerCase();
      return d.members.filter(function (m) {
        if (sel === 'waiting' ? m.sessionId : sel !== 'all' && 's:' + m.sessionId !== sel) return false;
        return !qq || (m.name + ' ' + m.email + ' ' + m.message + ' ' + m.sessionTitle).toLowerCase().indexOf(qq) !== -1;
      });
    }
    function render() {
      var list = current(), cust = list.filter(function (m) { return m.customer; }).length; holder.textContent = '';
      stats.textContent = list.length + ' shown · ' + cust + ' already customers · ' + d.totals.all + ' in total';
      if (!list.length) { holder.appendChild(el('p', { class: 'tlm-note', text: d.totals.all ? 'No one matches this filter.' : 'Nobody has registered yet. People register with the Reserve my spot form on the home page.' })); return; }
      holder.appendChild(el('div', { class: 'tlm-tw' }, el('table', {}, el('thead', {}, el('tr', {}, ['Registered', 'Name', 'Email', 'Status', 'Session', 'Why they want to join'].map(function (x) { return el('th', { text: x }); }))),
        el('tbody', {}, list.map(function (m) { return el('tr', {}, [when(m.registered_at), m.name, m.email, status(m), m.sessionId ? m.sessionTitle : 'Waiting list', m.message].map(function (c) { return el('td', {}, c); })); })))));
    }
    pick.addEventListener('change', function () { sel = pick.value; render(); });
    search.addEventListener('input', function () { q = search.value; render(); });
    var copyB = el('button', { class: 'tlm-btn', type: 'button', text: 'Copy emails', onclick: function (e) {
      var seen = {}, t = current().filter(function (m) { var k = m.email.toLowerCase(); return seen[k] ? false : (seen[k] = true); }).map(function (m) { return m.email; }).join(', ');
      if (!t) return; if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { e.target.textContent = 'Copied'; }, function () { window.prompt('Copy these emails:', t); }); else window.prompt('Copy these emails:', t);
    } });
    var csvB = el('button', { class: 'tlm-btn', type: 'button', text: 'Download CSV', onclick: function () {
      var rows = [['Registered', 'Name', 'Email', 'Customer', 'Has account', 'Session', 'Message']].concat(current().map(function (m) { return [m.registered_at, m.name, m.email, m.customer ? 'yes' : 'no', m.account ? 'yes' : 'no', m.sessionId ? m.sessionTitle : 'Waiting list', m.message]; }));
      var blob = new Blob(['﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'live-registrations-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    } });
    var refB = el('button', { class: 'tlm-btn', type: 'button', text: 'Refresh', onclick: function () { refresh(box); } });
    box.appendChild(el('div', { class: 'tlm-row' }, pick, search, copyB, csvB, refB));
    box.appendChild(stats); box.appendChild(holder); render();
    box.appendChild(el('p', { class: 'tlm-note', text: 'Customer = has a paid order. Account = has signed in on the website. Visitor = neither yet.' }));
  }
  function refresh(box) {
    var keep = box.querySelector('.tlm-msg'); if (!keep) { box.textContent = ''; box.appendChild(el('p', { class: 'tlm-note tlm-msg', text: 'Loading the list…' })); }
    return load().then(function (d) { data = d; if (ui && ui.pill) { var nx = nextOf(d); ui.pill.textContent = String(nx ? nx.registered : d.totals.all); ui.pill.title = nx ? 'Registered for the next session' : 'People on the list'; } draw(box, d); })
      .catch(function (e) { box.textContent = ''; box.appendChild(el('p', { class: 'tlm-note tlm-msg', role: 'alert', text: e.message })); });
  }

  function build() {
    if (built) return; built = true;
    var style = el('style', { text: CSS }); document.head.appendChild(style);
    var theme = dark() ? 'tlm' : 'tlm light', inline = mountPoint();
    if (inline) { var ib = el('div', { class: theme + ' tlm-inline' }, el('div', { class: 'tlm-head' }, el('h2', { text: 'Live session members' }))), body = el('div'); ib.appendChild(body); inline.appendChild(ib); ui = {}; refresh(body); return; }
    var pill = el('span', { class: 'tlm-pill', text: '·' }), fab = el('button', { class: theme + ' tlm-btn pri tlm-fab', type: 'button', 'aria-haspopup': 'dialog' }, 'Live sessions', pill), host = el('div', { class: theme }), body2 = el('div');
    ui = { fab: fab, pill: pill }; var back = null, panel = null, last = null;
    function close() { if (back) { back.remove(); panel.remove(); back = panel = null; document.removeEventListener('keydown', onKey); if (last && last.focus) last.focus(); } }
    function onKey(e) { if (e.key === 'Escape') close(); }
    function open() {
      if (panel) return; last = document.activeElement; var th = dark() ? 'tlm' : 'tlm light';
      back = el('div', { class: th + ' tlm-back', onclick: close }); var x = el('button', { class: 'tlm-btn', type: 'button', text: 'Close', onclick: close });
      panel = el('div', { class: th + ' tlm-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Live session members' }, el('div', { class: 'tlm-head' }, el('h2', { text: 'Live session members' }), x), body2);
      document.body.appendChild(back); document.body.appendChild(panel); document.addEventListener('keydown', onKey); x.focus(); refresh(body2);
    }
    fab.addEventListener('click', open); fab.hidden = false; host.appendChild(fab); document.body.appendChild(host);
    function pillLoad() { load().then(function (d) { data = d; var nx = nextOf(d); pill.textContent = String(nx ? nx.registered : d.totals.all); }).catch(function (e) { if (/not installed|sign in again/i.test(e.message)) fab.hidden = true; }); }
    ui.pillLoad = pillLoad; pillLoad();
  }
  function ready() { if (built) { if (ui && ui.fab) { ui.fab.hidden = false; if (ui.pillLoad) ui.pillLoad(); } return; } if (document.body) build(); else document.addEventListener('DOMContentLoaded', build); }
  document.addEventListener('DOMContentLoaded', function () { if (token) build(); });
})();
