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
     GET  /api/youtube/status       YouTube OAuth connection & config status
     GET  /api/youtube/auth         start YouTube OAuth consent flow (returns authUrl)
     GET  /api/youtube/callback     YouTube OAuth redirect callback
     GET  /api/youtube/channel      fetch live channel metadata from YouTube Data API v3
     GET  /api/youtube/broadcasts   list active/upcoming broadcasts via YouTube Data API v3
     POST /api/youtube/disconnect   disconnect stored YouTube OAuth tokens
   Nathan's dashboard (his token, or the admin token)
     GET  /api/nathan/live-members  the same list
     GET  /nathan.html              served with one extra script (nathan-live.js) that adds the list

   Secrets stay on the server: MUX_SIGNING_KEY_ID, MUX_SIGNING_KEY_PRIVATE,
   and YOUTUBE_CLIENT_SECRET in .env. OAuth tokens stay in data/youtube-oauth.json.
   The stream key from OBS is never stored here.
   The existing /api/live (session schedule) is not touched.
   ============================================================ */
const fs = require('fs'), path = require('path'), crypto = require('crypto');

module.exports = function mountLiveStream(app, ctx) {
  const { admin, err, limited, isPaidLike, now, DATA, currentUser, pg, resolveUser, listOrders } = ctx, PUBDIR = ctx.PUB || path.join(__dirname, 'public');
  const liveAuth = typeof ctx.nathan === 'function' ? ctx.nathan : admin;
  const DB = () => (ctx.getDb ? ctx.getDb() : ctx.db) || {};
  const FILE = path.join(DATA, 'live-stream.json');
  const DEFAULTS = { status: 'off', provider: 'youtube', access: 'public', youtubeId: '', muxPlaybackId: '', title: '', description: '', startsAt: '', startedAt: '', endedAt: '', updatedAt: '', autoDetect: true, autoManaged: false, ignoredYoutubeId: '' };
  let S = Object.assign({}, DEFAULTS);
  if (!pg) {
    try { S = Object.assign({}, DEFAULTS, JSON.parse(fs.readFileSync(FILE, 'utf8'))); } catch (e) { /* first run */ }
  }
  const persist = () => {
    S.updatedAt = now();
    if (pg) {
      return pg.putAppState('live_stream', S).catch((e) => { console.error('live-stream: could not save settings:', e.message); });
    }
    try { fs.writeFileSync(FILE + '.tmp', JSON.stringify(S)); fs.renameSync(FILE + '.tmp', FILE); } catch (e) { console.error('live-stream: could not save settings:', e.message); }
    return Promise.resolve();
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
    if (b.autoDetect !== undefined) o.autoDetect = b.autoDetect !== false && b.autoDetect !== 'false';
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
  async function entitlement(req) {
    const db = DB();
    const u = resolveUser ? await resolveUser(req) : (currentUser ? currentUser(req) : null);
    const b = req.body || {};
    const orders = listOrders ? await listOrders() : (db.orders || []);
    if (u) {
      const mail = String(u.email || '').toLowerCase();
      const ok = orders.some(o => isPaidLike(o) && (o.userId === u.id || (mail && String(o.email || '').toLowerCase() === mail)));
      return ok ? 'ok' : 'no-order';
    }
    const sid = String(b.session_id || '').slice(0, 300), tk = String(b.order_token || '').slice(0, 100);
    if (sid || tk) {
      const o = orders.find(x => (sid && x.session_id === sid) || (tk && x.token === tk));
      return o && isPaidLike(o) ? 'ok' : 'no-order';
    }
    return 'signed-out';
  }

  // ---------- public routes ----------
  const view = () => {
    const live = S.status === 'live', v = { status: S.status, title: S.title, description: S.description, startsAt: S.startsAt || null, provider: S.provider, access: S.access, protected: S.access === 'customers', autoManaged: !!S.autoManaged };
    if (live && S.access === 'public') { if (S.provider === 'youtube') v.youtubeId = S.youtubeId; else v.muxPlaybackId = S.muxPlaybackId; }
    return v;
  };
  app.get('/api/live/stream', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (autoDetectEnabled()) await syncYouTubeLive().catch(() => {});
    res.json(view());
  });
  app.get('/api/live/status', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (autoDetectEnabled()) await syncYouTubeLive().catch(() => {});
    res.json({ status: S.status, protected: S.access === 'customers' });
  });

  app.post('/api/live/playback-token', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (limited('livetok:' + (req.ip || ''), 120)) return err(res, 429, 'Too many requests. Please try again later.');
      if (S.status !== 'live') return err(res, 409, 'There is no live session right now.');
      if (S.provider !== 'mux' || S.access !== 'customers') return err(res, 400, 'This stream does not need a token.');
      if (!muxReady()) return err(res, 503, 'Protected streaming is not set up yet.');
      const who = await entitlement(req);
      if (who === 'signed-out') return err(res, 401, 'This session is for customers. Please sign in with the account you bought with, or open your order link.');
      if (who !== 'ok') return err(res, 403, 'We could not find a paid order for this account. If you bought with a different email, sign in with that one.');
      const t = signMux(S.muxPlaybackId);
      res.json({ playbackId: S.muxPlaybackId, token: t.token, expiresIn: t.expiresIn });
    } catch (e) { next(e); }
  });

  // ---------- admin routes ----------
  const adminView = () => ({ settings: Object.assign({}, S), muxReady: muxReady(), tokenHours: tokenHours() });
  app.get('/api/admin/stream', liveAuth, (req, res) => { res.set('Cache-Control', 'no-store'); res.json(adminView()); });
  app.post('/api/admin/stream', liveAuth, async (req, res, next) => {
    try {
      const b = req.body || {}, action = b.action || 'save';
      if (!['save', 'starting', 'live', 'end', 'off'].includes(action)) return err(res, 400, 'Unknown action.');
      const r = apply(b); if (r.error) return err(res, 400, r.error);
      if (action === 'starting' || action === 'live') { const m = readyToShow(r.next); if (m) return err(res, 400, m); }
      if (action === 'live' && S.status === 'live' && r.next.youtubeId === S.youtubeId && r.next.muxPlaybackId === S.muxPlaybackId) { /* already live: fine */ }
      S = r.next;
      if (action === 'starting') { S.status = 'starting'; S.endedAt = ''; S.autoManaged = false; S.ignoredYoutubeId = ''; }
      if (action === 'live') { if (S.status !== 'live') S.startedAt = now(); S.status = 'live'; S.endedAt = ''; S.autoManaged = false; S.ignoredYoutubeId = ''; }
      if (action === 'end') { S.status = 'ended'; S.endedAt = now(); S.autoManaged = false; if (S.provider === 'youtube' && S.youtubeId) S.ignoredYoutubeId = S.youtubeId; }
      if (action === 'off') { S.status = 'off'; S.autoManaged = false; if (S.provider === 'youtube' && S.youtubeId) S.ignoredYoutubeId = S.youtubeId; }
      await persist();
      if (action !== 'save') console.log('  Live stream: ' + S.status + (S.title ? ' (' + S.title + ')' : ''));
      res.json(adminView());
    } catch (e) { next(e); }
  });

  // ---------- registered members list (admin and Nathan only) ----------
  // Reads the existing "Reserve my spot" sign-ups (db.inbox, kind 'live') and adds two flags:
  // customer = has a paid order, account = has signed in. Nothing is written; nothing is public.
  const membersData = async () => {
    const db = DB(), low = v => String(v || '').trim().toLowerCase(), t = new Date();
    const orders = listOrders ? await listOrders() : (db.orders || []);
    const paid = new Set(), accounts = new Set();
    orders.forEach(o => { if (o && isPaidLike(o) && o.email) paid.add(low(o.email)); });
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
  app.get('/api/admin/live/members', admin, async (req, res, next) => { try { res.set('Cache-Control', 'no-store'); res.json(await membersData()); } catch (e) { next(e); } });
  if (typeof ctx.nathan === 'function') {
    app.get('/api/nathan/live-members', ctx.nathan, async (req, res, next) => { try { res.set('Cache-Control', 'no-store'); res.json(await membersData()); } catch (e) { next(e); } });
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

  // ---------- YouTube OAuth + YouTube Data API v3 ----------
  const YT_FILE = path.join(DATA, 'youtube-oauth.json');
  let YT = {};
  if (!pg) {
    try { YT = Object.assign({}, JSON.parse(fs.readFileSync(YT_FILE, 'utf8'))); } catch { }
  }
  const persistYt = () => {
    if (pg) {
      return pg.putAppState('youtube_oauth', YT).catch((e) => { console.error('youtube-oauth: could not save tokens:', e.message); });
    }
    try { fs.writeFileSync(YT_FILE + '.tmp', JSON.stringify(YT)); fs.renameSync(YT_FILE + '.tmp', YT_FILE); }
    catch (e) { console.error('youtube-oauth: could not save tokens:', e.message); }
    return Promise.resolve();
  };
  async function hydrateLive() {
    if (!pg) return;
    const [savedStream, savedYt, savedStates] = await Promise.all([
      pg.getAppState('live_stream', null),
      pg.getAppState('youtube_oauth', null),
      pg.getAppState('yt_oauth_states', null),
    ]);
    if (savedStream && typeof savedStream === 'object') S = Object.assign({}, DEFAULTS, savedStream);
    if (savedYt && typeof savedYt === 'object') YT = Object.assign({}, savedYt);
    if (savedStates && typeof savedStates === 'object') {
      const cutoff = Date.now() - 10 * 60 * 1000;
      for (const [k, v] of Object.entries(savedStates)) {
        if (v && v.createdAt >= cutoff) ytStates.set(k, v);
      }
    }
  }
  const isPlaceholder = v => {
    const s = String(v || '').trim();
    return !s || /^(your[_-]|<|replace[_-]|changeme|example)/i.test(s);
  };
  const ytCfg = () => {
    const clientId = String(process.env.YOUTUBE_CLIENT_ID || '').trim();
    const clientSecret = String(process.env.YOUTUBE_CLIENT_SECRET || '').trim();
    const defaultRedirect = 'http://localhost:' + (ctx.port || process.env.PORT || 3000) + '/api/youtube/callback';
    const rawRedirect = String(process.env.YOUTUBE_REDIRECT_URI || '').trim();
    const redirectUri = (!rawRedirect || isPlaceholder(rawRedirect)) ? defaultRedirect : rawRedirect;
    const hasClientId = !isPlaceholder(clientId), hasClientSecret = !isPlaceholder(clientSecret);
    return {
      clientId,
      clientSecret,
      redirectUri,
      hasClientId,
      hasClientSecret,
      configured: hasClientId && hasClientSecret && !!redirectUri,
      scope: String(process.env.YOUTUBE_OAUTH_SCOPE || 'https://www.googleapis.com/auth/youtube.readonly').trim(),
      authUrlBase: String(process.env.YOUTUBE_OAUTH_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth').trim().replace(/\/+$/, ''),
      tokenUrl: String(process.env.YOUTUBE_OAUTH_TOKEN_URL || 'https://oauth2.googleapis.com/token').trim(),
      apiBase: String(process.env.YOUTUBE_API_BASE || 'https://www.googleapis.com/youtube/v3').trim().replace(/\/+$/, '')
    };
  };
  const autoSync = { lastCheckedAt: null, lastCheckedMs: 0, lastResult: 'idle', lastError: '', activeBroadcastId: '' };
  const autoDetectEnabled = () => S.autoDetect !== false && S.provider !== 'mux' && ytCfg().configured && !!(YT.access_token || YT.refresh_token);
  const pollMs = () => Math.max(5000, +process.env.YOUTUBE_POLL_MS || 25000);
  const syncThrottleMs = () => Math.max(1000, +process.env.YOUTUBE_SYNC_THROTTLE_MS || 10000);
  let syncBusy = null;

  async function syncYouTubeLive(opts) {
    const o = opts || {};
    if (!o.force && Date.now() - autoSync.lastCheckedMs < syncThrottleMs()) return ytStatusView();
    if (syncBusy) return syncBusy;
    syncBusy = (async () => {
      try {
        if (!ytCfg().configured || !(YT.access_token || YT.refresh_token)) {
          autoSync.lastResult = 'not_connected';
          return ytStatusView();
        }
        if (S.provider === 'mux' || S.autoDetect === false) {
          autoSync.lastResult = S.provider === 'mux' ? 'skipped_mux' : 'disabled';
          if (!o.force) return ytStatusView();
        }
        const token = await getValidYouTubeAccessToken();
        const data = await ytApiGet('/liveBroadcasts?part=id,snippet,status&mine=true&maxResults=15', token);
        const items = Array.isArray(data.items) ? data.items : [];
        const byStartDesc = (a, b) => String((b.snippet && (b.snippet.actualStartTime || b.snippet.scheduledStartTime)) || '').localeCompare(String((a.snippet && (a.snippet.actualStartTime || a.snippet.scheduledStartTime)) || ''));
        const lifeOf = b => (b && b.status && b.status.lifeCycleStatus) || '';
        const isLive = b => lifeOf(b) === 'live';
        const isStarting = b => lifeOf(b) === 'liveStarting';

        if (S.ignoredYoutubeId && !items.some(b => b.id === S.ignoredYoutubeId && (isLive(b) || isStarting(b)))) {
          S.ignoredYoutubeId = '';
          persist();
        }

        const allowAutoUpdate = o.force || (S.autoDetect !== false && S.provider !== 'mux');
        const activeList = items.filter(b => isLive(b) && (o.force || b.id !== S.ignoredYoutubeId)).sort(byStartDesc);
        const startingList = items.filter(b => isStarting(b) && (o.force || b.id !== S.ignoredYoutubeId)).sort(byStartDesc);
        const active = activeList[0] || null;
        const starting = !active ? (startingList[0] || null) : null;

        autoSync.lastCheckedMs = Date.now();
        autoSync.lastCheckedAt = now();
        autoSync.lastError = '';

        if (active && allowAutoUpdate) {
          autoSync.activeBroadcastId = active.id;
          autoSync.lastResult = 'live:' + active.id;
          if (o.force) S.ignoredYoutubeId = '';
          if (S.status !== 'live' || S.youtubeId !== active.id || S.provider !== 'youtube') {
            S.provider = 'youtube';
            S.access = 'public';
            S.youtubeId = active.id;
            S.title = text((active.snippet && active.snippet.title) || S.title || 'Live session', 100);
            S.description = text((active.snippet && active.snippet.description) || S.description || '', 500);
            S.startsAt = (active.snippet && (active.snippet.actualStartTime || active.snippet.scheduledStartTime)) || S.startsAt || '';
            if (S.status !== 'live') S.startedAt = now();
            S.status = 'live';
            S.endedAt = '';
            S.autoManaged = true;
            persist();
            console.log('  YouTube auto-detect: LIVE -> ' + S.youtubeId + (S.title ? ' (' + S.title + ')' : ''));
          } else if (!S.autoManaged) {
            S.autoManaged = true;
            persist();
          }
        } else if (starting && allowAutoUpdate) {
          autoSync.activeBroadcastId = starting.id;
          autoSync.lastResult = 'starting:' + starting.id;
          if (o.force) S.ignoredYoutubeId = '';
          if (S.status !== 'live' && (S.status !== 'starting' || S.youtubeId !== starting.id || S.provider !== 'youtube')) {
            S.provider = 'youtube';
            S.access = 'public';
            S.youtubeId = starting.id;
            S.title = text((starting.snippet && starting.snippet.title) || S.title || 'Live session', 100);
            S.description = text((starting.snippet && starting.snippet.description) || S.description || '', 500);
            S.startsAt = (starting.snippet && (starting.snippet.scheduledStartTime || starting.snippet.actualStartTime)) || S.startsAt || '';
            S.status = 'starting';
            S.endedAt = '';
            S.autoManaged = true;
            persist();
            console.log('  YouTube auto-detect: STARTING -> ' + S.youtubeId + (S.title ? ' (' + S.title + ')' : ''));
          }
        } else {
          autoSync.activeBroadcastId = '';
          autoSync.lastResult = 'idle';
          if (allowAutoUpdate && S.autoManaged && (S.status === 'live' || S.status === 'starting')) {
            S.status = 'ended';
            S.endedAt = now();
            S.autoManaged = false;
            persist();
            console.log('  YouTube auto-detect: ENDED (' + S.youtubeId + ')');
          }
        }
        return ytStatusView();
      } catch (e) {
        autoSync.lastCheckedMs = Date.now();
        autoSync.lastCheckedAt = now();
        autoSync.lastError = e.message;
        autoSync.lastResult = 'error';
        throw e;
      } finally {
        syncBusy = null;
      }
    })();
    return syncBusy;
  }

  const ytStatusView = () => {
    const c = ytCfg();
    return {
      configured: c.configured,
      hasClientId: c.hasClientId,
      hasClientSecret: c.hasClientSecret,
      redirectUri: c.redirectUri,
      scope: c.scope,
      connected: !!(YT.access_token || YT.refresh_token),
      expiresAt: YT.expires_at || null,
      channel: YT.channelId ? {
        id: YT.channelId,
        title: YT.channelTitle || '',
        customUrl: YT.channelHandle || '',
        url: YT.channelUrl || ('https://www.youtube.com/channel/' + YT.channelId),
        thumbnail: YT.thumbnail || ''
      } : null,
      connectedAt: YT.connectedAt || null,
      updatedAt: YT.updatedAt || null,
      lastError: YT.lastError || '',
      autoDetect: S.autoDetect !== false,
      autoManaged: !!S.autoManaged,
      autoSync: {
        active: autoDetectEnabled(),
        pollSeconds: Math.round(pollMs() / 1000),
        lastCheckedAt: autoSync.lastCheckedAt,
        lastResult: autoSync.lastResult,
        lastError: autoSync.lastError,
        activeBroadcastId: autoSync.activeBroadcastId
      }
    };
  };

  const ytStates = new Map();
  const cleanStates = () => {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, v] of ytStates) if (!v || v.createdAt < cutoff) ytStates.delete(k);
    while (ytStates.size > 50) ytStates.delete(ytStates.keys().next().value);
  };
  const safeReturnTo = v => (v === '/nathan.html' ? '/nathan.html' : '/admin.html');
  const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const callbackPage = (res, statusCode, ok, heading, detail, returnTo) => {
    const dest = safeReturnTo(returnTo) + '#live';
    const script = ok
      ? '<script>try{if(window.opener&&window.opener.location.origin===window.location.origin){window.opener.postMessage({type:"tws-youtube-connected"},window.location.origin);setTimeout(function(){window.close();},350);}}catch(e){}</script>'
      : '';
    res.set('Cache-Control', 'no-store');
    res.status(statusCode).type('html').send(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + escHtml(heading) + ' — TWS Admin</title>' +
      '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0b101b;color:#eef2ff;font:15px/1.5 system-ui,-apple-system,sans-serif;padding:20px}' +
      '.box{max-width:460px;width:100%;background:#131b2e;border:1px solid #26324d;border-radius:12px;padding:24px;box-sizing:border-box}' +
      '.tag{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;margin-bottom:10px;background:' + (ok ? '#113a2b;color:#6ee7b7' : '#3f1a22;color:#fda4af') + '}' +
      'h1{margin:0 0 8px;font-size:20px}p{margin:0 0 18px;color:#b8c4e0}' +
      'a.btn{display:inline-block;padding:10px 16px;border-radius:8px;background:#2563eb;color:#fff;text-decoration:none;font-weight:600}</style>' +
      '</head><body><div class="box"><div class="tag">' + (ok ? 'Connected' : 'Authorization issue') + '</div>' +
      '<h1>' + escHtml(heading) + '</h1><p>' + escHtml(detail) + '</p>' +
      '<a class="btn" href="' + escHtml(dest) + '">Back to Live sessions</a></div>' + script + '</body></html>'
    );
  };

  async function exchangeToken(params) {
    const c = ytCfg();
    const body = new URLSearchParams(Object.assign({}, params, {
      client_id: c.clientId,
      client_secret: c.clientSecret
    }));
    const r = await fetch(c.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error) {
      const msg = data.error_description || data.error || ('Token endpoint HTTP ' + r.status);
      throw new Error(msg);
    }
    return data;
  }

  async function ytApiGet(endpoint, accessToken) {
    const c = ytCfg();
    const r = await fetch(c.apiBase + endpoint, {
      headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' }
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data.error) {
      const apiErr = (data.error && data.error.message) || ('YouTube Data API HTTP ' + r.status);
      const errObj = new Error(apiErr);
      errObj.statusCode = r.status;
      errObj.reason = data.error && data.error.errors && data.error.errors[0] ? data.error.errors[0].reason : '';
      throw errObj;
    }
    return data;
  }

  async function fetchAndSaveChannel(accessToken) {
    const chData = await ytApiGet('/channels?part=snippet&mine=true', accessToken);
    const ch = Array.isArray(chData.items) && chData.items[0] ? chData.items[0] : null;
    if (ch) {
      YT.channelId = ch.id || '';
      YT.channelTitle = (ch.snippet && ch.snippet.title) || '';
      YT.channelHandle = (ch.snippet && ch.snippet.customUrl) || '';
      YT.channelUrl = YT.channelHandle
        ? 'https://www.youtube.com/' + YT.channelHandle
        : (YT.channelId ? 'https://www.youtube.com/channel/' + YT.channelId : '');
      YT.thumbnail = (ch.snippet && ch.snippet.thumbnails && (ch.snippet.thumbnails.default || ch.snippet.thumbnails.medium || ch.snippet.thumbnails.high) || {}).url || '';
    }
    return ch;
  }

  async function getValidYouTubeAccessToken() {
    const c = ytCfg();
    if (!c.configured) throw new Error('YouTube OAuth credentials are not configured yet (set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET in .env).');
    if (!YT.access_token && !YT.refresh_token) throw new Error('YouTube account is not connected.');
    const expMs = YT.expires_at ? Date.parse(YT.expires_at) : 0;
    if (YT.access_token && (!expMs || expMs - Date.now() > 60 * 1000)) return YT.access_token;
    if (!YT.refresh_token) throw new Error('YouTube session expired. Please click Connect YouTube again.');
    const tok = await exchangeToken({ refresh_token: YT.refresh_token, grant_type: 'refresh_token' });
    YT.access_token = tok.access_token;
    if (tok.refresh_token) YT.refresh_token = tok.refresh_token;
    if (tok.scope) YT.scope = tok.scope;
    YT.expires_at = new Date(Date.now() + ((Number(tok.expires_in) || 3600) * 1000)).toISOString();
    YT.updatedAt = now();
    YT.lastError = '';
    persistYt();
    return YT.access_token;
  }

  const persistYtStates = () => {
    if (!pg) return Promise.resolve();
    const obj = Object.fromEntries(ytStates.entries());
    return pg.putAppState('yt_oauth_states', obj).catch(() => { });
  };

  app.get('/api/youtube/status', liveAuth, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(ytStatusView());
  });

  app.get('/api/youtube/auth', liveAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (limited('ytauth:' + (req.ip || ''), 30)) return err(res, 429, 'Too many requests. Please wait a minute.');
    const c = ytCfg();
    if (!c.configured) {
      return err(res, 400, 'Add real YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET values to .env first (replace the placeholders) and restart the server.');
    }
    cleanStates();
    const state = crypto.randomBytes(24).toString('hex');
    ytStates.set(state, { createdAt: Date.now(), returnTo: safeReturnTo(req.query && req.query.from) });
    await persistYtStates();
    const qs = new URLSearchParams({
      client_id: c.clientId,
      redirect_uri: c.redirectUri,
      response_type: 'code',
      scope: c.scope,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state
    });
    res.json({ authUrl: c.authUrlBase + '?' + qs.toString(), redirectUri: c.redirectUri });
  });

  app.get('/api/youtube/callback', async (req, res) => {
    const q = req.query || {};
    const state = String(q.state || '');
    cleanStates();
    const entry = state && ytStates.get(state);
    if (!entry) {
      return callbackPage(res, 400, false, 'Invalid or expired OAuth state', 'Please go back to Admin → Live sessions and click Connect YouTube again.', '/admin.html');
    }
    ytStates.delete(state);
    await persistYtStates();
    if (q.error) {
      const msg = String(q.error_description || q.error || 'Access denied');
      YT.lastError = msg; YT.updatedAt = now(); await persistYt();
      return callbackPage(res, 400, false, 'YouTube connection cancelled', msg, entry.returnTo);
    }
    const code = String(q.code || '').trim();
    if (!code) {
      return callbackPage(res, 400, false, 'Missing authorization code', 'Google did not return an authorization code. Try connecting again.', entry.returnTo);
    }
    const c = ytCfg();
    if (!c.configured) {
      return callbackPage(res, 500, false, 'Server not configured', 'YOUTUBE_CLIENT_ID or YOUTUBE_CLIENT_SECRET is missing or still a placeholder in .env.', entry.returnTo);
    }
    try {
      const tok = await exchangeToken({ code, redirect_uri: c.redirectUri, grant_type: 'authorization_code' });
      YT.access_token = tok.access_token;
      if (tok.refresh_token) YT.refresh_token = tok.refresh_token;
      YT.token_type = tok.token_type || 'Bearer';
      YT.scope = tok.scope || c.scope;
      YT.expires_at = new Date(Date.now() + ((Number(tok.expires_in) || 3600) * 1000)).toISOString();
      if (!YT.connectedAt) YT.connectedAt = now();
      YT.updatedAt = now();
      YT.lastError = '';
      await fetchAndSaveChannel(tok.access_token);
      await persistYt();
      console.log('  YouTube OAuth: connected' + (YT.channelTitle ? ' (' + YT.channelTitle + ')' : ''));
      if (autoDetectEnabled()) await syncYouTubeLive({ force: true }).catch(() => {});
      const who = YT.channelTitle ? 'Connected to YouTube channel "' + YT.channelTitle + '". You can close this window and return to Admin → Live sessions.' : 'Your YouTube account is now connected. You can close this window.';
      return callbackPage(res, 200, true, 'YouTube Connected', who, entry.returnTo);
    } catch (e) {
      YT.lastError = e.message; YT.updatedAt = now(); await persistYt();
      return callbackPage(res, 502, false, 'Could not connect YouTube', e.message, entry.returnTo);
    }
  });

  app.get('/api/youtube/channel', liveAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const token = await getValidYouTubeAccessToken();
      await fetchAndSaveChannel(token);
      YT.updatedAt = now();
      YT.lastError = '';
      persistYt();
      res.json(ytStatusView());
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get('/api/youtube/broadcasts', liveAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const token = await getValidYouTubeAccessToken();
      const data = await ytApiGet('/liveBroadcasts?part=id,snippet,status&mine=true&maxResults=10', token);
      const items = (Array.isArray(data.items) ? data.items : []).map(b => ({
        id: b.id,
        title: (b.snippet && b.snippet.title) || 'Untitled broadcast',
        description: (b.snippet && b.snippet.description) || '',
        scheduledStartTime: (b.snippet && b.snippet.scheduledStartTime) || '',
        actualStartTime: (b.snippet && b.snippet.actualStartTime) || '',
        lifeCycleStatus: (b.status && b.status.lifeCycleStatus) || '',
        privacyStatus: (b.status && b.status.privacyStatus) || '',
        watchUrl: 'https://www.youtube.com/watch?v=' + b.id
      }));
      res.json({ items, status: ytStatusView() });
    } catch (e) {
      if (e.reason === 'liveStreamingNotEnabled') {
        return res.status(400).json({ error: 'Live streaming is not enabled on this YouTube channel yet, though your YouTube account is connected.' });
      }
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/youtube/sync', liveAuth, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const status = await syncYouTubeLive({ force: true });
      res.json({ ok: true, status, stream: adminView() });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.post('/api/youtube/disconnect', liveAuth, async (req, res) => {
    YT = {};
    autoSync.lastCheckedAt = null; autoSync.lastCheckedMs = 0; autoSync.lastResult = 'idle'; autoSync.lastError = ''; autoSync.activeBroadcastId = '';
    if (pg) await pg.putAppState('youtube_oauth', {}).catch(() => { });
    else try { if (fs.existsSync(YT_FILE)) fs.unlinkSync(YT_FILE); } catch { }
    res.json({ ok: true, status: ytStatusView() });
  });

  if (process.env.YOUTUBE_AUTO_POLL !== 'off') {
    setInterval(() => {
      if (autoDetectEnabled()) syncYouTubeLive().catch(() => {});
    }, pollMs()).unref();
  }

  return {
    hydrateLive,
    youtubeStatus: () => {
      const c = ytCfg();
      if (!c.configured) return 'not configured (replace placeholder YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET in .env)';
      return YT.channelTitle ? 'connected (' + YT.channelTitle + ')' : (YT.access_token || YT.refresh_token) ? 'connected' : 'ready (click Connect YouTube in Admin > Live sessions)';
    }
  };
};
