'use strict';
/**
 * Comprehensive verification of:
 * 1. POST /api/auth/login (x-www-form-urlencoded username + password, no login session check)
 * 2. POST /api/auth/refresh (token generation & rotation)
 * 3. GET  /api/getactivesessions (by indicator-name)
 * 4. POST /api/activate-session (idempotent duplicate prevention + limit enforcement)
 * 5. POST /api/activate-kill-session (atomic displacement + SignalR hubContext WebSocket notification)
 * 6. POST /api/auth/google-login (ID token + browser OAuth auth code flow returning Bearer + refresh tokens)
 * Plus 72-hour delayed activation protection, expired/refunded/unpaid denial, PG atomic store tests, & concurrency checks.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');

const twsDir = path.resolve(__dirname, '..');
const { createPgStore } = require(path.join(twsDir, 'pg-store'));
const subMod = require(path.join(twsDir, 'subscription'));

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
}

function encodeClientWsTextFrame(text) {
  const payload = Buffer.from(String(text), 'utf8');
  const mask = crypto.randomBytes(4);
  let header;
  if (payload.length < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x81;
    header[1] = 0x80 | payload.length;
    mask.copy(header, 2);
  } else {
    header = Buffer.alloc(8);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(payload.length, 2);
    mask.copy(header, 4);
  }
  const masked = Buffer.from(payload);
  for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
  return Buffer.concat([header, masked]);
}

function decodeServerWsFrames(buf) {
  const out = [];
  let off = 0;
  while (off + 2 <= buf.length) {
    const opcode = buf[off] & 0x0f;
    let len = buf[off + 1] & 0x7f;
    let pos = off + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    }
    if (pos + len > buf.length) break;
    out.push({ opcode, data: buf.subarray(pos, pos + len).toString('utf8') });
    off = pos + len;
  }
  return { out, rem: buf.subarray(off) };
}

function connectSignalRWs(port, connToken, bearerToken) {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1');
    const key = crypto.randomBytes(16).toString('base64');
    let upgraded = false;
    let rawHead = Buffer.alloc(0);
    let wsBuf = Buffer.alloc(0);
    const messages = [];
    const waiters = [];

    const flushMsg = (m) => {
      messages.push(m);
      while (waiters.length) {
        const w = waiters[0];
        if (w.pred(m)) {
          waiters.shift();
          w.res(m);
          return;
        }
        break;
      }
    };

    sock.on('connect', () => {
      sock.write([
        `GET /hubs/session?id=${encodeURIComponent(connToken)} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Authorization: Bearer ${bearerToken}`,
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '', '',
      ].join('\r\n'));
    });

    sock.on('data', (chunk) => {
      if (!upgraded) {
        rawHead = Buffer.concat([rawHead, chunk]);
        const idx = rawHead.indexOf('\r\n\r\n');
        if (idx >= 0) {
          upgraded = true;
          const rest = rawHead.subarray(idx + 4);
          if (rest.length) {
            wsBuf = Buffer.concat([wsBuf, rest]);
          }
          sock.write(encodeClientWsTextFrame(JSON.stringify({ protocol: 'json', version: 1 }) + '\x1e'));
          resolve({
            sock,
            messages,
            sendHub(target, args, invocationId) {
              sock.write(encodeClientWsTextFrame(JSON.stringify({ type: 1, target, arguments: args, invocationId }) + '\x1e'));
            },
            waitFor(pred, timeoutMs = 4000) {
              const hit = messages.find(pred);
              if (hit) return Promise.resolve(hit);
              return new Promise((res, rej) => {
                const t = setTimeout(() => rej(new Error('Timed out waiting for SignalR message')), timeoutMs);
                waiters.push({ pred, res: (val) => { clearTimeout(t); res(val); } });
              });
            },
            close() { sock.destroy(); },
          });
        }
      } else {
        wsBuf = Buffer.concat([wsBuf, chunk]);
      }
      if (upgraded && wsBuf.length) {
        const { out, rem } = decodeServerWsFrames(wsBuf);
        wsBuf = Buffer.from(rem);
        for (const frame of out) {
          for (const part of frame.data.split('\x1e')) {
            const tr = part.trim();
            if (!tr) continue;
            try { flushMsg(JSON.parse(tr)); } catch { }
          }
        }
      }
    });
    sock.on('error', reject);
  });
}

function probeWsUpgradeStatus(port, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection(port, '127.0.0.1');
    const key = crypto.randomBytes(16).toString('base64');
    let raw = '';
    let done = false;
    const finish = (code) => { if (!done) { done = true; try { sock.destroy(); } catch { } resolve(code); } };
    sock.on('connect', () => {
      const lines = [
        `GET ${urlPath} HTTP/1.1`,
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
      ];
      for (const [k, v] of Object.entries(headers || {})) lines.push(`${k}: ${v}`);
      lines.push('', '');
      sock.write(lines.join('\r\n'));
    });
    sock.on('data', chunk => {
      raw += chunk.toString('utf8');
      const idx = raw.indexOf('\r\n');
      if (idx > 0) {
        const m = raw.slice(0, idx).match(/^HTTP\/\d\.\d\s+(\d{3})/);
        finish(m ? Number(m[1]) : 0);
      }
    });
    sock.on('error', e => { if (!done) reject(e); });
    setTimeout(() => finish(0), 2500);
  });
}

async function run() {
  // ---- PART A: PostgreSQL Atomic Indicator Sessions Unit Tests ----
  {
    const users = new Map([[20, { id: 20, email: 'pgind@example.com', name: 'PG Ind User' }]]);
    const indSessions = new Map();
    let indSeq = 1;
    const client = {
      async query(sql, params = []) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [], rowCount: 0 };
        if (/^SELECT id FROM users WHERE id = \$1 FOR UPDATE$/.test(s)) {
          return users.has(params[0]) ? { rows: [{ id: params[0] }], rowCount: 1 } : { rows: [], rowCount: 0 };
        }
        if (/^SELECT \* FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = \$2 ORDER BY created_at ASC, id ASC/.test(s)) {
          const rows = Array.from(indSessions.values())
            .filter(r => r.user_id === params[0] && r.indicator_code === params[1])
            .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
          return { rows, rowCount: rows.length };
        }
        if (/^SELECT COUNT\(\*\)::INTEGER AS n FROM indicator_sessions/.test(s)) {
          const rows = Array.from(indSessions.values()).filter(r => r.user_id === params[0] && r.indicator_code === params[1]);
          return { rows: [{ n: rows.length }], rowCount: 1 };
        }
        if (/^INSERT INTO indicator_sessions/.test(s)) {
          const dup = Array.from(indSessions.values()).find(r => r.user_id === params[0] && r.indicator_code === params[1] && r.customer_id === params[2]);
          if (dup) throw new Error('duplicate key value violates unique constraint');
          const row = {
            id: indSeq++,
            user_id: params[0],
            indicator_code: params[1],
            customer_id: params[2],
            connection_id: params[3] || '',
            created_at: params[4],
            last_seen_at: params[4],
          };
          indSessions.set(row.id, row);
          return { rows: [row], rowCount: 1 };
        }
        if (/^UPDATE indicator_sessions SET last_seen_at = \$2/.test(s)) {
          const r = indSessions.get(params[0]);
          if (r) {
            r.last_seen_at = params[1];
            if (params[2]) r.connection_id = params[2];
          }
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^DELETE FROM indicator_sessions WHERE id = \$1/.test(s)) {
          const existed = indSessions.delete(params[0]);
          return { rows: [], rowCount: existed ? 1 : 0 };
        }
        if (/^DELETE FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = \$2 AND customer_id = \$3 RETURNING \*$/.test(s)) {
          const removed = [];
          for (const [k, v] of indSessions.entries()) {
            if (v.user_id === params[0] && v.indicator_code === params[1] && v.customer_id === params[2]) {
              indSessions.delete(k);
              removed.push(v);
            }
          }
          return { rows: removed, rowCount: removed.length };
        }
        if (/^SELECT COUNT\(\*\)::INTEGER AS n FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = \$2$/.test(s)) {
          const n = Array.from(indSessions.values()).filter(r => r.user_id === params[0] && r.indicator_code === params[1]).length;
          return { rows: [{ n }], rowCount: 1 };
        }
        if (/^SELECT DISTINCT user_id, LOWER\(indicator_code\) AS indicator_code FROM indicator_sessions$/.test(s)) {
          const seen = new Set();
          const out = [];
          for (const r of indSessions.values()) {
            const k = `${r.user_id}|${String(r.indicator_code || '').toLowerCase()}`;
            if (!seen.has(k)) { seen.add(k); out.push({ user_id: r.user_id, indicator_code: String(r.indicator_code || '').toLowerCase() }); }
          }
          return { rows: out, rowCount: out.length };
        }
        if (/^DELETE FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = ANY/.test(s)) {
          let removed = 0;
          for (const [k, v] of indSessions.entries()) {
            if (v.user_id === params[0] && params[1].includes(v.indicator_code)) {
              indSessions.delete(k);
              removed++;
            }
          }
          return { rows: [], rowCount: removed };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const pool = { async connect() { return client; }, query: (sql, p) => client.query(sql, p) };
    const pgStore = createPgStore({ pool, directPool: pool });

    const a1 = await pgStore.activateIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-A', maxAllowed: 1, connectionId: 'conn_a' });
    const aDup = await pgStore.activateIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-A', maxAllowed: 1 });
    const aBlocked = await pgStore.activateIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-B', maxAllowed: 1 });
    ok(a1.ok && !a1.alreadyPresent && a1.activeSessions === 1
      && aDup.ok && aDup.alreadyPresent && aDup.activeSessions === 1
      && !aBlocked.ok && aBlocked.limitExceeded && aBlocked.activeSessions === 1,
      'PG atomic activateIndicatorSession prevents duplicate customer IDs and enforces session limit');

    const k1 = await pgStore.activateKillIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-B', maxAllowed: 1, connectionId: 'conn_b' });
    const pairsBefore = await pgStore.listIndicatorSessionPairs();
    const deactA = await pgStore.deactivateIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-B' });
    const pairsAfter = await pgStore.listIndicatorSessionPairs();
    await pgStore.activateIndicatorSessionAtomic({ userId: 20, indicatorCode: 'order-flow-mastery', customerId: 'CUST-C', maxAllowed: 1 });
    const listAfterKill = await pgStore.listIndicatorSessions(20, 'order-flow-mastery');
    const cleared = await pgStore.clearIndicatorSessionsForUser(20, ['order-flow-mastery']);
    ok(k1.ok && k1.killedSession && k1.killedSession.customerId === 'CUST-A' && k1.killedSession.connectionId === 'conn_a'
      && pairsBefore.length === 1 && deactA.ok && deactA.removed === true && deactA.activeSessions === 0 && pairsAfter.length === 0
      && listAfterKill.length === 1 && listAfterKill[0].customerId === 'CUST-C' && cleared === 1,
      'PG atomic activateKillIndicatorSession, deactivateIndicatorSession, and pair listing work cleanly without duplicates');
  }

  // ---- PART B: Full HTTP + Google OAuth + Real SignalR WebSocket Integration Tests ----
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwkPub = publicKey.export({ format: 'jwk' });
  jwkPub.kid = 'tws_test_kid_1';
  jwkPub.alg = 'RS256';
  jwkPub.use = 'sig';

  const makeGoogleJwt = (claims) => {
    const hdr = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'tws_test_kid_1', typ: 'JWT' })).toString('base64url');
    const pay = Buffer.from(JSON.stringify(Object.assign({
      iss: 'https://accounts.google.com',
      aud: 'test_google_client_id_123',
      sub: 'goog_sub_oauth_1',
      email: 'alice@example.com',
      email_verified: true,
      name: 'Alice Google',
      exp: Math.floor(Date.now() / 1000) + 600,
    }, claims || {}))).toString('base64url');
    const sig = crypto.sign('RSA-SHA256', Buffer.from(hdr + '.' + pay), privateKey).toString('base64url');
    return `${hdr}.${pay}.${sig}`;
  };

  let stripeSeq = 1;
  const mockGoogleAndStripe = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      const u = req.url.split('?')[0];
      if (u === '/oauth2/v3/certs') {
        return res.end(JSON.stringify({ keys: [jwkPub] }));
      }
      if (req.method === 'POST' && u === '/oauth2/v4/token') {
        const p = new URLSearchParams(body);
        if (p.get('code') !== 'valid_google_auth_code' || !p.get('redirect_uri') || p.get('client_id') !== 'test_google_client_id_123') {
          res.statusCode = 400;
          return res.end(JSON.stringify({ error: 'invalid_grant' }));
        }
        return res.end(JSON.stringify({
          access_token: 'ya29.mock',
          id_token: makeGoogleJwt({ sub: 'goog_sub_code_2', email: 'googleuser@example.com', name: 'Google OAuth Buyer' }),
          expires_in: 3600,
          token_type: 'Bearer',
        }));
      }
      if (u === '/v1/refunds') {
        return res.end(JSON.stringify({ id: 're_test_' + (stripeSeq++), status: 'succeeded' }));
      }
      res.end(JSON.stringify({ id: 'mock_' + (stripeSeq++), object: 'list', data: [], has_more: false }));
    });
  });
  await new Promise(r => mockGoogleAndStripe.listen(0, '127.0.0.1', r));
  const mockPort = mockGoogleAndStripe.address().port;

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-hub-test-'));
  const dataDir = path.join(tmp, 'data');
  const dlDir = path.join(tmp, 'dl');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });

  const nowMs = Date.now();
  const activePaidAt = new Date(nowMs - 80 * 3600 * 1000).toISOString();
  const activeFrom = subMod.computeScheduledActivationAt(activePaidAt);
  const activeTo = subMod.addCalendarMonthsUtc(activeFrom, 2);

  const pendingPaidAt = new Date(nowMs - 10 * 3600 * 1000).toISOString();
  const pendingFrom = subMod.computeScheduledActivationAt(pendingPaidAt, 72);
  const pendingTo = subMod.addCalendarMonthsUtc(pendingFrom, 1);

  fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify({
    seq: 200,
    users: [
      { id: 1, googleId: 'goog_sub_oauth_1', email: 'alice@example.com', name: 'Alice Buyer', created_at: '2026-12-01T00:00:00.000Z' },
      { id: 2, googleId: 'goog_sub_code_2', email: 'googleuser@example.com', name: 'Google OAuth Buyer', created_at: '2026-12-02T00:00:00.000Z' },
    ],
    logins: [
      { h: crypto.createHash('sha256').update('alice_web_cookie').digest('hex'), userId: 1, expires: '2099-01-01T00:00:00.000Z' },
    ],
    customerSessions: [],
    indicatorSessions: [],
    orders: [
      {
        id: 101, session_id: 'cs_active_101', token: 'tok_act_101', payment_intent: 'pi_act_101', userId: 1,
        email: 'alice@example.com', status: 'paid', amount: 9800,
        items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 2, durationMonths: 2, scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: activeFrom }],
        scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: activeFrom,
        created_at: activePaidAt, paid_at: activePaidAt,
      },
      {
        id: 102, session_id: 'cs_pending_102', token: 'tok_pend_102', payment_intent: 'pi_pend_102', userId: 1,
        email: 'alice@example.com', status: 'paid', amount: 4900,
        items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1, durationMonths: 1, scheduledActivationAt: pendingFrom, subscriptionFromDate: pendingFrom, subscriptionToDate: pendingTo, activatedAt: null }],
        scheduledActivationAt: pendingFrom, subscriptionFromDate: pendingFrom, subscriptionToDate: pendingTo, activatedAt: null,
        created_at: pendingPaidAt, paid_at: pendingPaidAt,
      },
      {
        id: 103, session_id: 'cs_expired_103', token: 'tok_exp_103', payment_intent: 'pi_exp_103', userId: 1,
        email: 'alice@example.com', status: 'paid', amount: 4900,
        items: [{ id: 'risk-management-playbook', name: 'Risk Management Playbook', quantity: 1, durationMonths: 1, scheduledActivationAt: '2025-01-04T00:00:00.000Z', subscriptionFromDate: '2025-01-04T00:00:00.000Z', subscriptionToDate: '2025-02-04T00:00:00.000Z', activatedAt: '2025-01-04T00:00:00.000Z' }],
        scheduledActivationAt: '2025-01-04T00:00:00.000Z', subscriptionFromDate: '2025-01-04T00:00:00.000Z', subscriptionToDate: '2025-02-04T00:00:00.000Z', activatedAt: '2025-01-04T00:00:00.000Z',
        created_at: '2025-01-01T00:00:00.000Z', paid_at: '2025-01-01T00:00:00.000Z',
      },
      {
        id: 104, session_id: 'cs_ref_104', token: 'tok_ref_104', payment_intent: 'pi_ref_104', userId: 1,
        email: 'alice@example.com', status: 'refunded', amount: 4900,
        items: [{ id: 'crypto-market-structure', name: 'Crypto Market Structure Guide', quantity: 1, durationMonths: 1, scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: null }],
        scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: null,
        created_at: activePaidAt, paid_at: activePaidAt,
      },
      {
        id: 105, session_id: 'cs_unpaid_105', token: 'tok_unp_105', payment_intent: 'pi_unp_105', userId: 1,
        email: 'alice@example.com', status: 'pending', amount: 4900,
        items: [{ id: 'forex-fundamentals-macro', name: 'Forex Fundamentals & Macro Trading', quantity: 1, durationMonths: 1 }],
        created_at: activePaidAt, paid_at: null,
      },
      {
        id: 201, session_id: 'cs_goog_201', token: 'tok_goog_201', payment_intent: 'pi_goog_201', userId: 2,
        email: 'googleuser@example.com', status: 'paid', amount: 4900,
        items: [{ id: 'swing-trading-masterclass', name: 'Swing Trading Masterclass', quantity: 1, durationMonths: 1, scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: activeFrom }],
        scheduledActivationAt: activeFrom, subscriptionFromDate: activeFrom, subscriptionToDate: activeTo, activatedAt: activeFrom,
        created_at: activePaidAt, paid_at: activePaidAt,
      },
    ],
    inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], reviews: [], notes: [], settings: {},
  }));

  const envMock = path.join(tmp, '.env.mock');
  fs.writeFileSync(envMock, '');
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(twsDir) && !k.includes('node_modules')) delete require.cache[k];
  }
  Object.assign(process.env, {
    ENV_FILE: envMock,
    NODE_ENV: 'test',
    STRIPE_SECRET_KEY: 'sk_test_hub',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_hub',
    STRIPE_MOCK_PORT: String(mockPort),
    STRIPE_CATALOG: 'off',
    DATA_DIR: dataDir,
    DL_DIR: dlDir,
    DRY_RUN: 'true',
    ADMIN_TOKEN: 'adm_hub_tok',
    NATHAN_TOKEN: 'nath_hub_tok',
    YOUTUBE_AUTO_POLL: 'off',
    GOOGLE_CLIENT_ID: 'test_google_client_id_123',
    GOOGLE_CERTS_URL: `http://127.0.0.1:${mockPort}/oauth2/v3/certs`,
    GOOGLE_TOKEN_URL: `http://127.0.0.1:${mockPort}/oauth2/v4/token`,
    CUSTOMER_AUTH_SECRET: 'hub_test_secret_1234567890',
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const port = srv.address().port;
  const base = 'http://127.0.0.1:' + port;

  const J = (u, o = {}) => fetch(base + u, {
    method: o.method || (o.body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(o.headers || {}) },
    body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));

  const Form = (u, params, headers = {}) => fetch(base + u, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(params).toString(),
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));

  try {
    await J('/api/auth/set-password', { headers: { Cookie: 'tws_session=alice_web_cookie' }, body: { password: 'AlicePassword123!' } });

    // 1. x-www-form-urlencoded login + multiple concurrent logins allowed
    const l1 = await Form('/api/auth/login', { username: 'alice@example.com', password: 'AlicePassword123!' });
    const l2 = await Form('/api/auth/login', { username: 'alice@example.com', password: 'AlicePassword123!' });
    const lBad = await Form('/api/auth/login', { username: 'alice@example.com', password: 'Wrong' });
    ok(l1.s === 200 && l1.d.accessToken && l1.d.refreshToken && l2.s === 200 && l2.d.accessToken && lBad.s === 401,
      'POST /api/auth/login accepts x-www-form-urlencoded username/password and ignores active session checks on login');

    // 2. Refresh token rotation (x-www-form-urlencoded + JSON)
    const refForm = await Form('/api/auth/refresh', { refreshToken: l1.d.refreshToken });
    const tok = refForm.d && refForm.d.accessToken;
    ok(refForm.s === 200 && tok && refForm.d.refreshToken !== l1.d.refreshToken,
      'POST /api/auth/refresh generates fresh accessToken from valid refreshToken');

    const authH = { Authorization: 'Bearer ' + tok };

    // 3. Pending (72h), expired, refunded, unpaid, and unowned subscriptions MUST NOT activate sessions
    const pendAct = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'technical-analysis-blueprint', 'customer-id': 'TS-P1' } });
    const expAct = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'risk-management-playbook', 'customer-id': 'TS-E1' } });
    const refAct = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'crypto-market-structure', 'customer-id': 'TS-R1' } });
    const unpAct = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'forex-fundamentals-macro', 'customer-id': 'TS-U1' } });
    const unownedAct = await J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'swing-trading-masterclass', 'customer-id': 'TS-X1' } });
    const pendGet = await J('/api/getactivesessions?indicator-name=technical-analysis-blueprint', { headers: authH });
    ok(pendAct.s === 403 && pendAct.d.code === 'SUBSCRIPTION_INACTIVE'
      && expAct.s === 403 && refAct.s === 403 && unpAct.s === 403 && unownedAct.s === 403
      && pendGet.s === 200 && pendGet.d.activeSessions === 0 && pendGet.d.isActive === false,
      'Pending 72h, expired, refunded, unpaid, and unowned subscriptions blocked from activating sessions');

    // 4. Active subscription: getactivesessions + activate-session + duplicate prevention + limit enforcement
    const g0 = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    const act1 = await Form('/api/activate-session', { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-CUST-1' }, authH);
    const act1Dup = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-CUST-1' } });
    const act2Blocked = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-CUST-2' } });
    const g1 = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    const indsAfterAct = await J('/api/indicators', { headers: authH });
    const indOneAfterAct = await J('/api/indicator?indicator=order-flow-mastery', { headers: authH });
    const indOneExpAfterAct = await J('/api/indicator?indicator=risk-management-playbook', { headers: authH });
    const flowFromList = Array.isArray(indsAfterAct.d) && indsAfterAct.d.find(x => x.indicator === 'order-flow-mastery');
    const expFromList = Array.isArray(indsAfterAct.d) && indsAfterAct.d.find(x => x.indicator === 'risk-management-playbook');
    ok(g0.s === 200 && g0.d.activeSessions === 0
      && act1.s === 200 && act1.d.activeSessions === 1 && !act1.d.alreadyPresent
      && act1Dup.s === 200 && act1Dup.d.alreadyPresent && act1Dup.d.activeSessions === 1
      && act2Blocked.s === 409 && act2Blocked.d.code === 'SESSION_LIMIT_EXCEEDED'
      && g1.d.activeSessions === 1 && g1.d.customers.length === 1 && g1.d.customers[0] === 'TS-CUST-1'
      && flowFromList && flowFromList.activeSessions === 1
      && indOneAfterAct.s === 200 && indOneAfterAct.d.activeSessions === 1
      && expFromList && expFromList.activeSessions === 0
      && indOneExpAfterAct.s === 200 && indOneExpAfterAct.d.activeSessions === 0,
      'GET /api/getactivesessions, /api/indicators, /api/indicator & POST /api/activate-session agree on indicator_sessions counts and enforce limits');

    // 5. SignalR WebSocket Hub + POST /api/activate-kill-session atomic eviction + notification
    const negRes = await J('/hubs/session/negotiate?indicator-name=order-flow-mastery&customer-id=TS-CUST-1', { method: 'POST', headers: authH });
    const wsClient = await connectSignalRWs(port, negRes.d.connectionToken, tok);
    const hsMsg = await wsClient.waitFor(m => Object.keys(m).length === 0);
    wsClient.sendHub('RegisterSession', ['order-flow-mastery', 'TS-CUST-1'], 'inv_reg_1');
    const regAck = await wsClient.waitFor(m => m.type === 3 && m.invocationId === 'inv_reg_1');

    const killSwap = await J('/api/activate-kill-session', {
      headers: authH,
      body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-CUST-2' },
    });
    const killedNotice = await wsClient.waitFor(m => m.type === 1 && m.target === 'SessionKilled');
    wsClient.close();

    const gAfterKill = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    ok(negRes.s === 200 && negRes.d.connectionToken && hsMsg && regAck && regAck.result.ok
      && killSwap.s === 200 && killSwap.d.killedCustomerId === 'TS-CUST-1' && killSwap.d.signalrNotified === true
      && killedNotice && killedNotice.arguments && killedNotice.arguments[0].killedCustomerId === 'TS-CUST-1'
      && killedNotice.arguments[0].replacedByCustomerId === 'TS-CUST-2'
      && gAfterKill.d.activeSessions === 1 && gAfterKill.d.customers.length === 1 && gAfterKill.d.customers[0] === 'TS-CUST-2',
      'POST /api/activate-kill-session atomically replaces first session and delivers SignalR SessionKilled notification');

    // 6. Concurrent activate-kill-session race safety (zero duplicates, count stays 1)
    await Promise.all([
      J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-RACE-A' } }),
      J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-RACE-A' } }),
      J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-RACE-B' } }),
    ]);
    const gAfterRace = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    ok(gAfterRace.s === 200 && gAfterRace.d.activeSessions === 1 && gAfterRace.d.customers.length === 1,
      'Concurrent activate-kill-session calls stay atomic and enforce session limit cleanly');

    // 7. POST /api/auth/google-login (ID token + Auth Code flow + invalid token rejection)
    const authUrlRes = await J('/api/auth/google-login/url?redirectUri=https%3A%2F%2Fapp.example%2Fcb&codeChallenge=abc');
    const gIdLogin = await J('/api/auth/google-login', { body: { credential: makeGoogleJwt() } });
    const gIdUserInfo = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + (gIdLogin.d && gIdLogin.d.accessToken) } });
    const gCodeLogin = await J('/api/auth/google-login', { body: { code: 'valid_google_auth_code', redirectUri: 'https://app.example/cb', codeVerifier: 'pkce_123' } });
    const gCodeInds = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + (gCodeLogin.d && gCodeLogin.d.accessToken) } });
    const gBadLogin = await J('/api/auth/google-login', { body: { credential: makeGoogleJwt({ aud: 'wrong_client' }) } });
    const gTestCfgNoAuth = await J('/api/admin/google-test/config');
    const gTestCfgNathan = await J('/api/admin/google-test/config', { headers: { Authorization: 'Bearer nath_hub_tok' } });
    const gTestCfgAdmin = await J('/api/admin/google-test/config', { headers: { Authorization: 'Bearer adm_hub_tok' } });
    const gTestPage = await fetch(base + '/google-api-test.html');
    const gTestHtml = await gTestPage.text();
    ok(authUrlRes.s === 200 && authUrlRes.d.authUrl.includes('accounts.google.com')
      && gIdLogin.s === 200 && gIdLogin.d.accessToken && gIdLogin.d.refreshToken && gIdUserInfo.s === 200 && gIdUserInfo.d.email === 'alice@example.com'
      && gCodeLogin.s === 200 && gCodeLogin.d.accessToken && Array.isArray(gCodeInds.d) && gCodeInds.d[0].indicator === 'swing-trading-masterclass'
      && gBadLogin.s === 401
      && gTestCfgNoAuth.s === 401 && gTestCfgNathan.s === 403 && gTestCfgAdmin.s === 200 && gTestCfgAdmin.d.clientId === 'test_google_client_id_123'
      && gTestPage.status === 200 && (gTestPage.headers.get('x-robots-tag') || '').includes('noindex')
      && gTestHtml.includes('/api/auth/google-login') && gTestHtml.includes('/api/auth/token-logout')
      && !gTestHtml.includes("'/api/auth/google'") && !gTestHtml.includes('"/api/auth/google"'),
      'POST /api/auth/google-login and Admin-protected /google-api-test.html enforce auth and avoid storefront cookie endpoint');

    // 7b. SignalR Authentication Enforcement & Cross-User Notification Isolation
    const otherTok = gCodeLogin.d && gCodeLogin.d.accessToken; // User 2 (googleuser@example.com)
    const unauthNeg1 = await J('/hubs/session/negotiate', { method: 'POST' });
    const unauthNeg2 = await J('/hubs/session/negotiate', { method: 'POST', headers: { Authorization: 'Bearer tws_ca_invalid.sig' } });
    const unauthSse = await fetch(base + '/hubs/session');
    const badSse = await fetch(base + '/hubs/session?access_token=bad_tok');
    const unauthWsStatus = await probeWsUpgradeStatus(port, '/hubs/session');
    const badWsStatus = await probeWsUpgradeStatus(port, '/hubs/session', { Authorization: 'Bearer bad_tok' });
    const aliceNegForMismatch = await J('/hubs/session/negotiate?indicator-name=order-flow-mastery&customer-id=TS-ISO', { method: 'POST', headers: authH });
    const crossUserWsStatus = await probeWsUpgradeStatus(
      port,
      `/hubs/session?id=${encodeURIComponent(aliceNegForMismatch.d.connectionToken)}`,
      { Authorization: 'Bearer ' + otherTok }
    );
    const aliceNegForQs = await J('/hubs/session/negotiate', { method: 'POST', headers: authH });
    const validPendingWsStatus = await probeWsUpgradeStatus(
      port,
      `/hubs/session?id=${encodeURIComponent(aliceNegForQs.d.connectionToken)}`
    );
    const queryTokWsStatus = await probeWsUpgradeStatus(
      port,
      `/hubs/session?access_token=${encodeURIComponent(tok)}`
    );
    ok(unauthNeg1.s === 401 && unauthNeg2.s === 401
      && unauthSse.status === 401 && badSse.status === 401
      && unauthWsStatus === 401 && badWsStatus === 401 && crossUserWsStatus === 401
      && validPendingWsStatus === 101 && queryTokWsStatus === 101,
      'SignalR negotiate, SSE, and WebSocket upgrade strictly enforce customer Bearer auth (401 on unauth/invalid/cross-user; 101 on valid auth)');

    // Notification isolation: User 2 binds identical indicator & customer-id ('TS-ISO-1'), ONLY Alice receives SessionKilled
    await J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-1' } });
    const negAliceIso = await J('/hubs/session/negotiate?indicator-name=order-flow-mastery&customer-id=TS-ISO-1', { method: 'POST', headers: authH });
    const wsAliceIso = await connectSignalRWs(port, negAliceIso.d.connectionToken, tok);
    await wsAliceIso.waitFor(m => Object.keys(m).length === 0);
    wsAliceIso.sendHub('RegisterSession', ['order-flow-mastery', 'TS-ISO-1'], 'iso_a');
    await wsAliceIso.waitFor(m => m.type === 3 && m.invocationId === 'iso_a');

    const negBobIso = await J('/hubs/session/negotiate?indicator-name=order-flow-mastery&customer-id=TS-ISO-1', { method: 'POST', headers: { Authorization: 'Bearer ' + otherTok } });
    const wsBobIso = await connectSignalRWs(port, negBobIso.d.connectionToken, otherTok);
    await wsBobIso.waitFor(m => Object.keys(m).length === 0);
    wsBobIso.sendHub('RegisterSession', ['order-flow-mastery', 'TS-ISO-1'], 'iso_b');
    await wsBobIso.waitFor(m => m.type === 3 && m.invocationId === 'iso_b');

    await J('/api/activate-kill-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-2' } });
    const aliceGotKill = await wsAliceIso.waitFor(m => m.type === 1 && m.target === 'SessionKilled');
    await new Promise(r => setTimeout(r, 150));
    const bobGotKill = wsBobIso.messages.some(m => m.type === 1 && m.target === 'SessionKilled');
    wsAliceIso.close();
    wsBobIso.close();
    ok(Boolean(aliceGotKill) && !bobGotKill,
      'SignalR SessionKilled enforces strict userId isolation even if another user registers the same customer-id');

    // 7c. POST /api/deactivate-session + cross-customer isolation + slot release
    const deactUnauth = await J('/api/deactivate-session', { body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-2' } });
    const deactMissing = await J('/api/deactivate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery' } });
    const deactCrossUser = await J('/api/deactivate-session', { headers: { Authorization: 'Bearer ' + otherTok }, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-2' } });
    const deactOwn = await J('/api/deactivate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-2' } });
    const deactIdem = await J('/api/deactivate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-ISO-2' } });
    const gAfterDeact = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    const reactAfterDeact = await J('/api/activate-session', { headers: authH, body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'TS-REBOUND-1' } });
    ok(deactUnauth.s === 401 && deactMissing.s === 400 && deactCrossUser.s === 403
      && deactOwn.s === 200 && deactOwn.d.removed === true && deactOwn.d.activeSessions === 0
      && deactIdem.s === 200 && deactIdem.d.removed === false && deactIdem.d.activeSessions === 0
      && gAfterDeact.d.activeSessions === 0
      && reactAfterDeact.s === 200 && reactAfterDeact.d.activeSessions === 1,
      'POST /api/deactivate-session releases only owning customer session cleanly and enforces ownership/isolation');

    // 7d. Scheduled cleanup removes stale sessions for inactive subscriptions while preserving old active sessions (no idle expiry)
    const activeIndRow = (app._db.indicatorSessions || []).find(s => s.userId === 1 && s.indicatorCode === 'order-flow-mastery');
    if (activeIndRow) activeIndRow.lastSeenAt = '2025-01-01T00:00:00.000Z';
    app._db.indicatorSessions.push({
      id: 9999,
      userId: 1,
      indicatorCode: 'risk-management-playbook', // Order #103 is expired
      customerId: 'STALE-EXP-1',
      connectionId: '',
      createdAt: '2025-01-01T00:00:00.000Z',
      lastSeenAt: '2025-01-01T00:00:00.000Z',
    });
    const cleanOut = await app._cleanupInactiveIndicatorSessions();
    const stillActivePresent = (app._db.indicatorSessions || []).some(s => s.userId === 1 && s.indicatorCode === 'order-flow-mastery' && s.customerId === 'TS-REBOUND-1');
    const staleRemoved = !(app._db.indicatorSessions || []).some(s => s.userId === 1 && s.indicatorCode === 'risk-management-playbook');
    ok(cleanOut.cleaned === 1 && staleRemoved && stillActivePresent,
      'Scheduled cleanup deletes inactive-subscription sessions while preserving active sessions without idle expiry');

    // 8. Admin refund revokes & clears active indicator sessions; Partner API unaffected
    const refOrder = await J('/api/admin/refund', {
      headers: { Authorization: 'Bearer adm_hub_tok' },
      body: { id: 101, action: 'approve', note: 'Test refund' },
    });
    const afterRefSessions = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: authH });
    const pkCreate = await J('/api/admin/partner-keys', { headers: { Authorization: 'Bearer adm_hub_tok' }, body: { label: 'Verify Partner' } });
    const partnerRes = await J('/api/partner/customers/201', { headers: { Authorization: 'Bearer ' + pkCreate.d.apiKey } });
    ok(refOrder.s === 200 && afterRefSessions.s === 200 && afterRefSessions.d.isActive === false && afterRefSessions.d.activeSessions === 0
      && partnerRes.s === 200 && partnerRes.d.record.orderId === 201,
      'Refund clears active indicator sessions immediately and leaves Partner API unaffected');
  } finally {
    srv.close();
    mockGoogleAndStripe.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nSession Hub & Google Login tests: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error(e); process.exit(1); });
