'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const twsDir = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-yt-oauth-'));

let tokenRequests = [];
let apiRequests = [];
let nextExpiresIn = 3600;
let mockBroadcasts = [{
  id: 'dQw4w9WgXcQ',
  snippet: {
    title: 'Weekly Market Breakdown',
    description: 'Live session',
    scheduledStartTime: '2026-12-10T18:00:00Z'
  },
  status: { lifeCycleStatus: 'ready', privacyStatus: 'public' }
}];

const mockGoogle = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && url.pathname === '/token') {
    let body = '';
    req.on('data', c => { body += c.toString('utf8'); });
    req.on('end', () => {
      const p = new URLSearchParams(body);
      tokenRequests.push(Object.fromEntries(p.entries()));
      const grant = p.get('grant_type');
      res.setHeader('Content-Type', 'application/json');
      if (grant === 'authorization_code') {
        res.end(JSON.stringify({
          access_token: 'mock_yt_access_1',
          refresh_token: 'mock_yt_refresh_1',
          token_type: 'Bearer',
          scope: 'https://www.googleapis.com/auth/youtube.readonly',
          expires_in: nextExpiresIn
        }));
        return;
      }
      if (grant === 'refresh_token') {
        res.end(JSON.stringify({
          access_token: 'mock_yt_access_refreshed',
          token_type: 'Bearer',
          scope: 'https://www.googleapis.com/auth/youtube.readonly',
          expires_in: 3600
        }));
        return;
      }
      res.statusCode = 400;
      res.end(JSON.stringify({ error: 'unsupported_grant_type' }));
    });
    return;
  }

  if (req.method === 'GET' && url.pathname === '/youtube/v3/channels') {
    apiRequests.push({ path: url.pathname + url.search, auth: req.headers.authorization || '' });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      items: [{
        id: 'UC_TWS_MOCK_123',
        snippet: {
          title: 'TWS Live Trading',
          customUrl: '@twslive',
          thumbnails: { default: { url: 'https://example.com/thumb.jpg' } }
        }
      }]
    }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/youtube/v3/liveBroadcasts') {
    apiRequests.push({ path: url.pathname + url.search, auth: req.headers.authorization || '' });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ items: mockBroadcasts }));
    return;
  }

  res.statusCode = 404;
  res.end('Not found');
});

async function run() {
  await new Promise(r => mockGoogle.listen(0, '127.0.0.1', r));
  const mockBase = 'http://127.0.0.1:' + mockGoogle.address().port;

  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');
  process.env.ENV_FILE = mockEnv;
  process.env.STRIPE_SECRET_KEY = 'sk_test_youtube_oauth';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_yt';
  process.env.STRIPE_CATALOG = 'off';
  process.env.ADMIN_TOKEN = 'test-admin-token-yt';
  process.env.NATHAN_TOKEN = 'test-nathan-token-yt';
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.DL_DIR = path.join(tmp, 'dl');
  process.env.GOOGLE_CLIENT_ID = 'customer-google-signin-id.apps.googleusercontent.com';
  process.env.YOUTUBE_CLIENT_ID = 'YOUR_YOUTUBE_CLIENT_ID.apps.googleusercontent.com';
  process.env.YOUTUBE_CLIENT_SECRET = 'YOUR_YOUTUBE_CLIENT_SECRET';
  process.env.YOUTUBE_REDIRECT_URI = 'http://localhost:3000/api/youtube/callback';
  process.env.YOUTUBE_OAUTH_TOKEN_URL = mockBase + '/token';
  process.env.YOUTUBE_API_BASE = mockBase + '/youtube/v3';
  process.env.YOUTUBE_SYNC_THROTTLE_MS = '1000';
  process.env.YOUTUBE_AUTO_POLL = 'off';
  process.env.DRY_RUN = 'true';

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const authH = { Authorization: 'Bearer test-admin-token-yt' };
  const nathanH = { Authorization: 'Bearer test-nathan-token-yt' };

  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    // 1. Placeholder config rejected cleanly
    const st0 = await (await fetch(B + '/api/youtube/status', { headers: authH })).json();
    const auth0 = await fetch(B + '/api/youtube/auth', { headers: authH });
    ok(st0.configured === false && st0.connected === false && st0.redirectUri === 'http://localhost:3000/api/youtube/callback', 'Placeholder YOUTUBE_* detected as not configured');
    ok(auth0.status === 400, 'Auth start refuses placeholder credentials');

    // 2. Auth enforcement on admin routes
    const unauth = await fetch(B + '/api/youtube/status');
    const nathanStatus = await fetch(B + '/api/youtube/status', { headers: nathanH });
    ok(unauth.status === 401 && nathanStatus.status === 200, 'Admin and Nathan tokens authorized; unauthenticated rejected');

    // 3. Real YouTube credentials stay separate from GOOGLE_CLIENT_ID
    const SECRET = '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k';
    process.env.YOUTUBE_CLIENT_ID = 'yt-only-client-id.apps.googleusercontent.com';
    process.env.YOUTUBE_CLIENT_SECRET = SECRET;

    const cfgRes = await (await fetch(B + '/api/auth/config')).json();
    ok(cfgRes.enabled === true && cfgRes.clientId === 'customer-google-signin-id.apps.googleusercontent.com', 'GOOGLE_CLIENT_ID unchanged in /api/auth/config');

    // 4. Start OAuth flow
    const st1 = await (await fetch(B + '/api/youtube/status', { headers: authH })).json();
    const auth1Res = await fetch(B + '/api/youtube/auth?from=/nathan.html', { headers: authH });
    const auth1 = await auth1Res.json();
    const uAuth = new URL(auth1.authUrl);
    const state = uAuth.searchParams.get('state');
    ok(st1.configured === true && auth1Res.status === 200 && !!state, 'Configured auth route returns Google OAuth URL with state');
    ok(
      uAuth.searchParams.get('client_id') === 'yt-only-client-id.apps.googleusercontent.com' &&
      uAuth.searchParams.get('redirect_uri') === 'http://localhost:3000/api/youtube/callback' &&
      uAuth.searchParams.get('scope').includes('youtube.readonly') &&
      uAuth.searchParams.get('access_type') === 'offline',
      'Auth URL uses YOUTUBE_CLIENT_ID, YOUTUBE_REDIRECT_URI, offline access, and YouTube scope'
    );

    // 5. Invalid state rejected
    const badCb = await fetch(B + '/api/youtube/callback?code=abc&state=badstate');
    ok(badCb.status === 400, 'Callback rejects invalid OAuth state');

    // 6. Valid callback exchanges code, calls YouTube Data API v3, never leaks secret/tokens
    nextExpiresIn = 1; // force quick expiry to test refresh_token next
    const cbRes = await fetch(B + '/api/youtube/callback?code=auth_code_1&state=' + encodeURIComponent(state));
    const cbHtml = await cbRes.text();
    ok(cbRes.status === 200 && cbHtml.includes('TWS Live Trading') && cbHtml.includes('/nathan.html#live'), 'Callback connects channel and returns confirmation to returnTo page');
    ok(!cbHtml.includes(SECRET) && !cbHtml.includes('mock_yt_access_1') && !cbHtml.includes('mock_yt_refresh_1'), 'Callback HTML never exposes client secret or tokens');
    ok(
      tokenRequests.length >= 1 &&
      tokenRequests[0].grant_type === 'authorization_code' &&
      tokenRequests[0].client_id === 'yt-only-client-id.apps.googleusercontent.com' &&
      tokenRequests[0].client_secret === SECRET &&
      tokenRequests[0].redirect_uri === 'http://localhost:3000/api/youtube/callback',
      'Token exchange posts YOUTUBE_CLIENT_ID + YOUTUBE_CLIENT_SECRET server-side'
    );
    ok(apiRequests.some(r => r.path.startsWith('/youtube/v3/channels') && r.auth === 'Bearer mock_yt_access_1'), 'YouTube Data API v3 channels endpoint queried with Bearer token');

    // 7. Status never exposes secret or tokens
    const st2Res = await fetch(B + '/api/youtube/status', { headers: authH });
    const st2Text = await st2Res.text();
    const st2 = JSON.parse(st2Text);
    ok(st2.connected === true && st2.channel && st2.channel.id === 'UC_TWS_MOCK_123' && st2.channel.title === 'TWS Live Trading', 'Status reports connected YouTube channel');
    ok(!st2Text.includes(SECRET) && !st2Text.includes('mock_yt_access') && !st2Text.includes('mock_yt_refresh'), 'Status endpoint never exposes secret or OAuth tokens');

    // 8. Replay of used state fails
    const replayCb = await fetch(B + '/api/youtube/callback?code=auth_code_1&state=' + encodeURIComponent(state));
    ok(replayCb.status === 400, 'OAuth state is single-use');

    // 9. Broadcasts endpoint refreshes expired token and fetches liveBroadcasts
    const bcRes = await fetch(B + '/api/youtube/broadcasts', { headers: authH });
    const bc = await bcRes.json();
    ok(
      bcRes.status === 200 &&
      Array.isArray(bc.items) &&
      bc.items[0].id === 'dQw4w9WgXcQ' &&
      tokenRequests.some(t => t.grant_type === 'refresh_token') &&
      apiRequests.some(r => r.path.startsWith('/youtube/v3/liveBroadcasts') && r.auth === 'Bearer mock_yt_access_refreshed'),
      'Broadcasts endpoint refreshes token and fetches YouTube Data API v3 liveBroadcasts'
    );

    // 9b. Auto-detect: ready broadcast does NOT mark site live
    const waitThrottle = () => new Promise(r => setTimeout(r, 1050));
    await waitThrottle();
    const pubIdle = await (await fetch(B + '/api/live/stream')).json();
    ok(pubIdle.status === 'off', 'Ready-only broadcast keeps site stream off');

    // 9c. Auto-detect: liveStarting -> starting
    mockBroadcasts = [{
      id: 'obsLive12345',
      snippet: { title: 'OBS Live Session', description: 'Live trade room', scheduledStartTime: '2026-12-10T18:00:00Z' },
      status: { lifeCycleStatus: 'liveStarting', privacyStatus: 'public' }
    }];
    await waitThrottle();
    const pubStarting = await (await fetch(B + '/api/live/stream')).json();
    ok(pubStarting.status === 'starting' && pubStarting.title === 'OBS Live Session', 'liveStarting broadcast automatically sets site status to starting');

    // 9d. Auto-detect: live -> live with video ID on /api/live/stream without manual Go live
    mockBroadcasts = [{
      id: 'obsLive12345',
      snippet: { title: 'OBS Live Session', description: 'Live trade room', actualStartTime: '2026-12-10T18:01:00Z' },
      status: { lifeCycleStatus: 'live', privacyStatus: 'public' }
    }];
    await waitThrottle();
    const pubLive = await (await fetch(B + '/api/live/stream')).json();
    ok(pubLive.status === 'live' && pubLive.youtubeId === 'obsLive12345' && pubLive.title === 'OBS Live Session' && pubLive.autoManaged === true, 'Active YouTube broadcast automatically updates /api/live/stream to live with video ID');

    // 9e. Manual End suppresses re-opening same broadcast; new broadcast goes live
    await fetch(B + '/api/admin/stream', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authH),
      body: JSON.stringify({ action: 'end' })
    });
    await waitThrottle();
    const pubAfterManualEnd = await (await fetch(B + '/api/live/stream')).json();
    ok(pubAfterManualEnd.status === 'ended', 'Manual End keeps ended status while same broadcast stays open');

    mockBroadcasts = [{
      id: 'obsLive67890',
      snippet: { title: 'Second OBS Session', description: '', actualStartTime: '2026-12-10T19:00:00Z' },
      status: { lifeCycleStatus: 'live', privacyStatus: 'public' }
    }];
    await waitThrottle();
    const pubNewBroadcast = await (await fetch(B + '/api/live/stream')).json();
    ok(pubNewBroadcast.status === 'live' && pubNewBroadcast.youtubeId === 'obsLive67890', 'New active broadcast automatically goes live after earlier ended broadcast');

    // 9f. Auto-detect: when auto-managed broadcast completes on YouTube, site auto-ends
    mockBroadcasts = [{
      id: 'obsLive67890',
      snippet: { title: 'Second OBS Session', description: '' },
      status: { lifeCycleStatus: 'complete', privacyStatus: 'public' }
    }];
    await waitThrottle();
    const pubAutoEnd = await (await fetch(B + '/api/live/stream')).json();
    ok(pubAutoEnd.status === 'ended', 'Auto-managed live session transitions to ended when broadcast completes on YouTube');

    // 9g. Mux provider is not overwritten by active YouTube broadcast; sync endpoint still works for manual trigger
    await fetch(B + '/api/admin/stream', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authH),
      body: JSON.stringify({ action: 'save', provider: 'mux', access: 'public', muxPlaybackId: 'muxPlay12345' })
    });
    mockBroadcasts = [{
      id: 'obsLive99999',
      snippet: { title: 'Ignored While Mux', description: '' },
      status: { lifeCycleStatus: 'live', privacyStatus: 'public' }
    }];
    await waitThrottle();
    const pubMux = await (await fetch(B + '/api/live/stream')).json();
    ok(pubMux.provider === 'mux' && pubMux.status === 'ended', 'Auto-detection does not overwrite Mux provider');
    await fetch(B + '/api/admin/stream', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authH),
      body: JSON.stringify({ action: 'save', provider: 'youtube', autoDetect: false })
    });
    await waitThrottle();
    const pubPaused = await (await fetch(B + '/api/live/stream')).json();
    ok(pubPaused.status === 'ended', 'Turning autoDetect off pauses automatic YouTube updates');
    const syncForced = await (await fetch(B + '/api/youtube/sync', { method: 'POST', headers: authH })).json();
    ok(syncForced.ok && syncForced.stream.settings.status === 'live' && syncForced.stream.settings.youtubeId === 'obsLive99999', 'POST /api/youtube/sync detects and applies active broadcast on demand');

    // 10. Disconnect clears connection
    const dcRes = await fetch(B + '/api/youtube/disconnect', { method: 'POST', headers: authH });
    const dc = await dcRes.json();
    ok(dcRes.status === 200 && dc.ok && dc.status.connected === false && dc.status.channel === null, 'Disconnect clears YouTube OAuth connection');

    // 11. Frontend asset never exposes YOUTUBE_CLIENT_SECRET and includes Connect YouTube & auto-detect UI
    const adminJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    ok(adminJs.includes('Connect YouTube') && adminJs.includes('Check live now') && adminJs.includes('Auto-detect live OBS broadcasts') && !adminJs.includes('YOUTUBE_CLIENT_SECRET'), 'admin.js adds Connect YouTube and Auto-detect UI with zero secret references');

    console.log('\nYouTube OAuth tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (srv.closeAllConnections) srv.closeAllConnections();
    srv.close();
    if (mockGoogle.closeAllConnections) mockGoogle.closeAllConnections();
    mockGoogle.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(fail => process.exit(fail ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
