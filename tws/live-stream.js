'use strict';
/* ============================================================
   Live stream for the website (YouTube or Mux).
   Mounted from server.js with ONE line, added for you by
   `node install-live.js`:
     require('./live-stream')(app, { db, admin, nathan, err, save, limited, isPaidLike, now, DATA, currentUser, PUB });

   Public routes
     GET  /api/live/stream          what the Live page needs (never leaks protected IDs)
     GET  /api/live/status          tiny status for the menu dot and banner
     POST /api/live/playback-token  signed Mux token, only for paying customers
   Admin routes (same Bearer admin token as the rest of the admin)
     GET  /api/admin/stream         current settings
     POST /api/admin/stream         save settings / starting / live / end / off
     GET  /api/admin/live/members   registered members of the live sessions
   Nathan's dashboard (his token, or the admin token)
     GET  /api/nathan/live-members  the same list
     GET  /nathan.html              served with one extra script (nathan-live.js) that adds the list

   Secrets stay on the server: MUX_SIGNING_KEY_ID and MUX_SIGNING_KEY_PRIVATE
   in .env. The stream key from OBS is never stored here.
   The existing /api/live (session schedule) is not touched.
   ============================================================ */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

module.exports = function mountLiveStream(app, ctx) {
  const { admin, err, limited, isPaidLike, now, DATA, currentUser } = ctx, PUBDIR = ctx.PUB || path.join(__dirname, 'public');
  const DB = () => (ctx.getDb ? ctx.getDb() : ctx.db) || {};
  const FILE = path.join(DATA, 'live-stream.json');
  const DEFAULTS = { status: 'off', provider: 'youtube', access: 'public', youtubeId: '', muxPlaybackId: '', title: '', description: '', startsAt: '', startedAt: '', endedAt: '', updatedAt: '' };
  let S = Object.assign({}, DEFAULTS);
  try { S = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
  const persist = () => {
    S.updatedAt = now();
    try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(S)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.error('live-stream: could not save settings:', e.message); }
  };

  // ---------- Mux signing (RS256, no extra packages) ----------
  const muxKeyId = () => (process.env.MUX_SIGNING_KEY_ID || '').trim();
  const muxKey = () => {
    const k = (process.env.MUX_SIGNING_KEY_PRIVATE || '').trim();
    if (!k) return '';
    return k.includes('BEGIN') ? k.replace(/\\n/g, '\n') : Buffer.from(k, 'base64').toString('utf8');
  };
  const muxReady = () => !!(muxKeyId() && muxKey());
  const b64u = b => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  const tokenHours = () => Math.min(24, Math.max(1, +process.env.LIVE_TOKEN_HOURS || 6));
  function signMux(playbackId) {
    const kid = muxKeyId(), exp = Math.floor(Date.now() / 1000) + Math.round(tokenHours() * 3600);
    const data = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })) + '.' + b64u(JSON.stringify({ sub: playbackId, aud: 'v', exp, kid }));
    return { token: data + '.' + b64u(crypto.sign('RSA-SHA256', Buffer.from(data), muxKey())), expiresIn: exp - Math.floor(Date.now() / 1000) };
  }

  // ---------- validation ----------
  const ytId = v => {
    v = String(v == null ? '' : v).trim(); if (!v) return '';
    const m = v.match(/(?:youtu\.be\/|[?&]v=|\/embed\/|\/live\/|\/shorts\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
    if (m) return m[1];
    return /^[A-Za-z0-9_-]{11}$/.test(v) ? v : null;
  };
  const muxId = v => { v = String(v == null ? '' : v).trim(); if (!v) return ''; return /^[A-Za-z0-9_-]{6,100}$/.test(v) ? v : null; };
  const text = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

  function apply(b) {
    const o = {};
    if (b.provider !== undefined) { if (!['youtube', 'mux'].includes(b.provider)) return { error: 'Choose YouTube or Mux.' }; o.provider = b.provider; }
    if (b.access !== undefined) { if (!['public', 'customers'].includes(b.access)) return { error: 'Choose who can watch.' }; o.access = b.access; }
    if (b.youtubeId !== undefined) { const y = ytId(b.youtubeId); if (y === null) return { error: 'That does not look like a YouTube video ID or link.' }; o.youtubeId = y; }
    if (b.muxPlaybackId !== undefined) { const m = muxId(b.muxPlaybackId); if (m === null) return { error: 'That does not look like a Mux playback ID (letters and numbers only).' }; o.muxPlaybackId = m; }
    if (b.title !== undefined) o.title = text(b.title, 100);
    if (b.description !== undefined) o.description = text(b.description, 500);
    if (b.startsAt !== undefined) {
      if (!b.startsAt) o.startsAt = ''; else { const d = new Date(b.startsAt); if (isNaN(d)) return { error: 'Choose a valid start time.' }; o.startsAt = d.toISOString(); }
    }
    const next = Object.assign({}, S, o);
    if (next.access === 'customers' && next.provider !== 'mux') return { error: 'Customers-only streams need Mux. A YouTube video ID can be shared, so use YouTube for public sessions.' };
    return { next };
  }
  function readyToShow(s) {
    if (s.provider === 'youtube' && !s.youtubeId) return 'Add the YouTube video ID first.';
    if (s.provider === 'mux' && !s.muxPlaybackId) return 'Add the Mux playback ID first.';
    if (s.provider === 'mux' && s.access === 'customers' && !muxReady()) return 'Protected streaming needs the Mux signing keys in .env (MUX_SIGNING_KEY_ID and MUX_SIGNING_KEY_PRIVATE). See LIVE-SETUP.txt.';
    return '';
  }

  // ---------- who may watch (customers-only streams) ----------
  function entitlement(req) {
    const db = DB(), u = currentUser ? currentUser(req) : null, b = req.body || {};
    if (u) {
      const mail = String(u.email || '').toLowerCase();
      const ok = (db.orders || []).some(o => isPaidLike(o) && (o.userId === u.id || (mail && String(o.email || '').toLowerCase() === mail)));
      return ok ? 'ok' : 'no-order';
    }
    const sid = String(b.session_id || '').slice(0, 300), tk = String(b.order_token || '').slice(0, 100);
    if (sid || tk) {
      const o = (db.orders || []).find(x => (sid && x.session_id === sid) || (tk && x.token === tk));
      return o && isPaidLike(o) ? 'ok' : 'no-order';
    }
    return 'signed-out';
  }

  // ---------- public routes ----------
  const view = () => {
    const live = S.status === 'live', v = { status: S.status, title: S.title, description: S.description, startsAt: S.startsAt || null, provider: S.provider, access: S.access, protected: S.access === 'customers' };
    if (live && S.access === 'public') { if (S.provider === 'youtube') v.youtubeId = S.youtubeId; else v.muxPlaybackId = S.muxPlaybackId; }
    return v;
  };
  app.get('/api/live/stream', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(view()); });
  app.get('/api/live/status', (req, res) => { res.set('Cache-Control', 'no-store'); res.json({ status: S.status, protected: S.access === 'customers' }); });

  app.post('/api/live/playback-token', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (limited('livetok:' + (req.ip || ''), 120)) return err(res, 429, 'Too many requests. Please try again later.');
    if (S.status !== 'live') return err(res, 409, 'There is no live session right now.');
    if (S.provider !== 'mux' || S.access !== 'customers') return err(res, 400, 'This stream does not need a token.');
    if (!muxReady()) return err(res, 503, 'Protected streaming is not set up yet.');
    const who = entitlement(req);
    if (who === 'signed-out') return err(res, 401, 'This session is for customers. Please sign in with the account you bought with, or open your order link.');
    if (who !== 'ok') return err(res, 403, 'We could not find a paid order for this account. If you bought with a different email, sign in with that one.');
    const t = signMux(S.muxPlaybackId);
    res.json({ playbackId: S.muxPlaybackId, token: t.token, expiresIn: t.expiresIn });
  });

  // ---------- admin routes ----------
  const adminView = () => ({ settings: Object.assign({}, S), muxReady: muxReady(), tokenHours: tokenHours() });
  app.get('/api/admin/stream', admin, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(adminView()); });
  app.post('/api/admin/stream', admin, (req, res) => {
    const b = req.body || {}, action = b.action || 'save';
    if (!['save', 'starting', 'live', 'end', 'off'].includes(action)) return err(res, 400, 'Unknown action.');
    const r = apply(b); if (r.error) return err(res, 400, r.error);
    if (action === 'starting' || action === 'live') { const m = readyToShow(r.next); if (m) return err(res, 400, m); }
    if (action === 'live' && S.status === 'live' && r.next.youtubeId === S.youtubeId && r.next.muxPlaybackId === S.muxPlaybackId) { /* already live: fine */ }
    S = r.next;
    if (action === 'starting') { S.status = 'starting'; S.endedAt = ''; }
    if (action === 'live') { if (S.status !== 'live') S.startedAt = now(); S.status = 'live'; S.endedAt = ''; }
    if (action === 'end') { S.status = 'ended'; S.endedAt = now(); }
    if (action === 'off') { S.status = 'off'; }
    persist();
    if (action !== 'save') console.log('  Live stream: ' + S.status + (S.title ? ' (' + S.title + ')' : ''));
    res.json(adminView());
  });

  // ---------- registered members list (admin and Nathan only) ----------
  // Reads the existing "Reserve my spot" sign-ups (db.inbox, kind 'live') and adds two flags:
  // customer = has a paid order, account = has signed in. Nothing is written; nothing is public.
  const membersData = () => {
    const db = DB(), low = v => String(v || '').trim().toLowerCase(), t = new Date();
    const paid = new Set(), accounts = new Set();
    (db.orders || []).forEach(o => { if (o && isPaidLike(o) && o.email) paid.add(low(o.email)); });
    (db.users || []).forEach(u => { if (u && u.email) accounts.add(low(u.email)); });
    const sStart = x => x.start || x.startsAt || '', end = x => new Date(new Date(sStart(x) || 0).getTime() + (x.durationMin || 60) * 6e4);
    const raw = (db.inbox || []).filter(m => m && m.kind === 'live');
    const sessions = (db.sessions || []).slice().sort((a, b) => String(sStart(b)).localeCompare(String(sStart(a)))).map(x => ({
      id: x.id, title: x.title, start: sStart(x), tz: x.tz || '', capacity: x.capacity || null,
      state: x.cancelled ? 'cancelled' : t >= end(x) ? 'ended' : t >= new Date(sStart(x) || 0) ? 'live' : 'upcoming',
      registered: raw.filter(m => m.sessionId === x.id).length }));
    const title = new Map(sessions.map(x => [x.id, x.title]));
    const members = raw.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(m => ({
      id: m.id, name: String(m.name || ''), email: String(m.email || ''), message: String(m.message || ''), registered_at: m.created_at || '',
      sessionId: m.sessionId || null, sessionTitle: m.sessionId ? (title.get(m.sessionId) || 'Deleted session') : '',
      customer: paid.has(low(m.email)), account: accounts.has(low(m.email)) }));
    return { sessions, members, totals: { all: members.length, customers: members.filter(m => m.customer).length, waiting: members.filter(m => !m.sessionId).length } };
  };
  app.get('/api/admin/live/members', admin, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(membersData()); });
  if (typeof ctx.nathan === 'function') {
    app.get('/api/nathan/live-members', ctx.nathan, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(membersData()); });
    // Nathan's page is sent with one extra <script> in its <head>. That script (public/nathan-live.js) adds the members list.
    // It is registered before the static files, so no edit of nathan.html is needed.
    const nathanPage = (req, res, next) => {
      let html; try { html = fs.readFileSync(path.join(PUBDIR, 'nathan.html'), 'utf8'); } catch (e) { return next(); }
      // Nathan's page is the shared admin dashboard now (public/nathan.html), so the old overlay is not injected.
      res.set('Cache-Control', 'no-store'); res.type('html').send(html);
    };
    app.get('/nathan.html', nathanPage);
    app.get('/nathan', nathanPage);
  }
};
