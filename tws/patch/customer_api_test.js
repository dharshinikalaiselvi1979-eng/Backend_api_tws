'use strict';
/**
 * Comprehensive verification of TWS Customer Auth, Session Tracking, Co-Developer Endpoints,
 * Expiry & Refund Access Enforcement, Customer ID-Free Activation, Data Isolation,
 * PostgreSQL Adapter Support, and Partner API Coexistence.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawnSync, spawn } = require('child_process');

const twsDir = path.resolve(__dirname, '..');
const { createPgStore } = require(path.join(twsDir, 'pg-store'));

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
}

function makeFakeStripeServer() {
  let seq = 1;
  const sessions = new Map();
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      const u = req.url.split('?')[0];
      if (req.method === 'POST' && u === '/v1/checkout/sessions') {
        const params = new URLSearchParams(body);
        const sid = 'cs_cust_test_' + (seq++);
        const s = {
          id: sid,
          object: 'checkout.session',
          url: 'https://checkout.stripe.test/pay/' + sid,
          payment_status: 'unpaid',
          status: 'open',
          payment_intent: 'pi_cust_' + seq,
          client_reference_id: params.get('client_reference_id') || '',
          metadata: { tws_order_id: params.get('metadata[tws_order_id]') || '' },
        };
        sessions.set(sid, s);
        return res.end(JSON.stringify(s));
      }
      if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
        return res.end(JSON.stringify(sessions.get(u.split('/').pop()) || {}));
      }
      res.end(JSON.stringify({ id: 'mock_' + seq++, object: 'list', data: [], has_more: false }));
    });
  });
  return new Promise(resolve => srv.listen(0, '127.0.0.1', () => resolve({
    srv,
    port: srv.address().port,
    getSession: id => sessions.get(id),
  })));
}

function stripeSig(payload, secret) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(ts + '.' + payload).digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function run() {
  // ---- PART A: PostgreSQL Adapter Unit Tests for Customer Auth & Sessions ----
  {
    const users = new Map([[10, {
      id: 10, google_id: 'goog_10', email: 'pguser@example.com', name: 'PG User',
      picture: '', created_at: '2026-12-01T00:00:00.000Z', last_login: null,
      welcomed_at: null, welcome_ok: false, password_hash: null, password_set_at: null, extra: {},
    }]]);
    const csessions = new Map();
    const client = {
      async query(sql, params = []) {
        const s = String(sql).replace(/\s+/g, ' ').trim();
        if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [], rowCount: 0 };
        if (/^SELECT \* FROM users WHERE LOWER\(email\) = \$1/.test(s)) {
          const r = Array.from(users.values()).find(u => u.email.toLowerCase() === params[0]);
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^SELECT \* FROM users WHERE id = \$1/.test(s)) {
          const r = users.get(params[0]);
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^SELECT id FROM users WHERE id = \$1 FOR UPDATE$/.test(s)) {
          const r = users.get(params[0]);
          return { rows: r ? [{ id: r.id }] : [], rowCount: r ? 1 : 0 };
        }
        if (/^UPDATE users SET password_hash = \$2/.test(s)) {
          const r = users.get(params[0]);
          if (r) { r.password_hash = params[1]; r.password_set_at = params[2]; }
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^SELECT COUNT\(\*\)::INTEGER AS n FROM customer_sessions/.test(s)) {
          const active = Array.from(csessions.values()).filter(x => x.user_id === params[0] && !x.revoked_at && new Date(x.refresh_expires_at) > new Date()).length;
          return { rows: [{ n: active }], rowCount: 1 };
        }
        if (/^INSERT INTO customer_sessions/.test(s)) {
          const row = {
            id: params[0], user_id: params[1], refresh_token_hash: params[2], access_jti: params[3],
            access_expires_at: params[4], refresh_expires_at: params[5], revoked_at: null,
            user_agent: params[6], ip: params[7], created_at: params[8], last_seen_at: params[8],
          };
          csessions.set(row.id, row);
          return { rows: [row], rowCount: 1 };
        }
        if (/^SELECT \* FROM customer_sessions WHERE id = \$1 FOR UPDATE$/.test(s) || /^SELECT \* FROM customer_sessions WHERE id = \$1 LIMIT 1$/.test(s)) {
          const r = csessions.get(params[0]);
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^UPDATE customer_sessions SET refresh_token_hash = \$2/.test(s)) {
          const r = csessions.get(params[0]);
          if (r) {
            r.refresh_token_hash = params[1]; r.access_jti = params[2];
            r.access_expires_at = params[3]; r.refresh_expires_at = params[4]; r.last_seen_at = params[5];
          }
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        if (/^UPDATE customer_sessions SET revoked_at = COALESCE/.test(s)) {
          const r = csessions.get(params[0]);
          if (r && !r.revoked_at) r.revoked_at = typeof params[1] === 'string' ? params[1] : new Date().toISOString();
          return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {},
    };
    const pool = { async connect() { return client; }, query: (sql, p) => client.query(sql, p) };
    const pgStore = createPgStore({ pool, directPool: pool });

    await pgStore.setUserPassword(10, 'scrypt$v1$abc$def', '2026-12-17T00:00:00.000Z');
    const authRec = await pgStore.getUserAuthByEmail('pguser@example.com');
    ok(authRec && authRec.passwordHash === 'scrypt$v1$abc$def' && !('passwordHash' in authRec.user) && authRec.user.hasPassword === true,
      'pgStore stores user password hash privately without exposing hash on user projection');

    const s1 = await pgStore.createCustomerSessionAtomic({
      id: 'cs_pg_1', userId: 10, refreshTokenHash: 'rh_1', accessJti: 'jti_1',
      accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshExpiresAt: '2099-01-02T00:00:00.000Z',
      userAgent: 'Test', ip: '127.0.0.1', createdAt: new Date().toISOString(), maxAllowed: 1,
    });
    const s2Blocked = await pgStore.createCustomerSessionAtomic({
      id: 'cs_pg_2', userId: 10, refreshTokenHash: 'rh_2', accessJti: 'jti_2',
      accessExpiresAt: '2099-01-01T00:00:00.000Z', refreshExpiresAt: '2099-01-02T00:00:00.000Z',
      userAgent: 'Test', ip: '127.0.0.1', createdAt: new Date().toISOString(), maxAllowed: 1,
    });
    ok(!s1.limitExceeded && s1.activeSessions === 1 && s2Blocked.limitExceeded && s2Blocked.activeSessions === 1,
      'pgStore atomically enforces allowedActiveSessions limit on concurrent logins');

    const rotOk = await pgStore.rotateCustomerSession({
      sessionId: 'cs_pg_1', prevRefreshHash: 'rh_1', nextRefreshHash: 'rh_1_rot', nextAccessJti: 'jti_1_rot',
      nextAccessExpiresAt: '2099-01-01T00:15:00.000Z', nextRefreshExpiresAt: '2099-01-02T00:15:00.000Z',
    });
    const reuseBlocked = await pgStore.rotateCustomerSession({
      sessionId: 'cs_pg_1', prevRefreshHash: 'rh_1', nextRefreshHash: 'rh_x', nextAccessJti: 'jti_x',
      nextAccessExpiresAt: '2099-01-01T00:30:00.000Z', nextRefreshExpiresAt: '2099-01-02T00:30:00.000Z',
    });
    const afterReuse = await pgStore.countActiveCustomerSessions(10);
    ok(rotOk.ok && !reuseBlocked.ok && reuseBlocked.reason === 'reuse_detected' && afterReuse === 0,
      'pgStore rotates refresh token and revokes session immediately upon refresh-token reuse');

    // Verify Express routes with pg adapter directly (covers pg-mode refresh rotation & invalid token 401)
    const express = require(path.join(twsDir, 'node_modules', 'express'));
    const registerCustomerApi = require(path.join(twsDir, 'customer-api'));
    const prevSecret = process.env.CUSTOMER_AUTH_SECRET;
    process.env.CUSTOMER_AUTH_SECRET = 'pg_part_a_test_secret_12345';
    const pgApp = express();
    pgApp.use(express.json());
    registerCustomerApi(pgApp, {
      DATA: os.tmpdir(),
      err: (res, c, m) => res.status(c).json({ error: m }),
      db: { users: [], customerSessions: [] },
      save: () => {},
      byId: id => ({ id, name: 'Test Ind', alias: 'vwap-pro', allowedActiveSessions: 1 }),
      limited: () => false,
      sha: x => crypto.createHash('sha256').update(x).digest('hex'),
      now: () => new Date().toISOString(),
      pg: pgStore,
      resolveCurrentUser: async () => ({ id: 10, email: 'pguser@example.com', name: 'PG User' }),
    });
    const pgSrv = pgApp.listen(0, '127.0.0.1');
    await new Promise(r => pgSrv.once('listening', r));
    try {
      const pb = 'http://127.0.0.1:' + pgSrv.address().port;
      const pReq = (u, o = {}) => fetch(pb + u, {
        method: o.method || (o.body ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(o.headers || {}) },
        body: o.body ? JSON.stringify(o.body) : undefined,
      }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
      users.get(10).password_hash = null;
      const pSet = await pReq('/api/auth/set-password', { body: { password: 'PgModeStrong99!' } });
      const pLog = await pReq('/api/auth/login', { body: { login: 'pguser@example.com', password: 'PgModeStrong99!' } });
      const pBadRef = await pReq('/api/auth/refresh', { body: { refreshToken: 'tws_cr_bad.token' } });
      const pGoodRef = await pReq('/api/auth/refresh', { body: { refreshToken: pLog.d && pLog.d.refreshToken } });
      const pInfo = await pReq('/api/user-information', { headers: { Authorization: 'Bearer ' + (pGoodRef.d && pGoodRef.d.accessToken) } });
      const pOut = await pReq('/api/auth/token-logout', { method: 'POST', headers: { Authorization: 'Bearer ' + (pGoodRef.d && pGoodRef.d.accessToken) } });
      ok(pSet.s === 200 && pLog.s === 200 && pBadRef.s === 401 && pGoodRef.s === 200 && pInfo.s === 200 && pOut.s === 200,
        'Customer API Express routes work cleanly in PostgreSQL pg-store mode including refresh rotation & 401 rejection');
    } finally {
      pgSrv.close();
      if (prevSecret === undefined) delete process.env.CUSTOMER_AUTH_SECRET;
      else process.env.CUSTOMER_AUTH_SECRET = prevSecret;
    }
  }

  // ---- PART B: Full HTTP Integration (Auth, Customer APIs, Expiry, Refunds, Customer ID Removal, Partner API) ----
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-cust-api-'));
  const dataDir = path.join(tmp, 'data');
  const dlDir = path.join(tmp, 'dl');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });
  fs.copyFileSync(path.join(twsDir, 'test', 'fixtures', 'dummy-pack.zip'), path.join(dlDir, 'order-flow-mastery.zip'));
  fs.writeFileSync(path.join(dlDir, 'technical-analysis-blueprint.pdf'), '%PDF-1.4 active-blueprint');

  const sha = x => crypto.createHash('sha256').update(x).digest('hex');
  const aliceCookieTok = 'alice_google_cookie_tok_hex';
  const bobCookieTok = 'bob_google_cookie_tok_hex';
  const futureExp = new Date(Date.now() + 7 * 864e5).toISOString();
  const pastExpiredTo = '2025-06-01T00:00:00.000Z';
  const pastExpiredFrom = '2025-05-01T00:00:00.000Z';

  // Seed store: Alice (Google user WITHOUT password initially), Bob (Google user WITHOUT password initially),
  // plus historical Alice expired subscription order, and a historical pre-existing Customer ID order #100
  fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify({
    seq: 200,
    users: [
      { id: 1, googleId: 'g_alice', email: 'alice@example.com', name: 'Alice Trader', picture: 'https://lh3.googleusercontent.com/alice', created_at: '2026-11-01T00:00:00.000Z', last_login: '2026-12-10T00:00:00.000Z', welcomed_at: '2026-11-01T00:00:00.000Z', welcome_ok: true },
      { id: 2, googleId: 'g_bob', email: 'bob@example.com', name: 'Bob Trader', picture: '', created_at: '2026-11-02T00:00:00.000Z', last_login: '2026-12-11T00:00:00.000Z', welcomed_at: '2026-11-02T00:00:00.000Z', welcome_ok: true },
    ],
    logins: [
      { h: sha(aliceCookieTok), userId: 1, created: new Date().toISOString(), expires: futureExp },
      { h: sha(bobCookieTok), userId: 2, created: new Date().toISOString(), expires: futureExp },
    ],
    orders: [
      // Historical expired subscription owned by Alice (for expiry blocking test)
      {
        id: 90, session_id: 'cs_hist_exp_alice', token: 'tok_hist_exp_90', payment_intent: 'pi_hist_90',
        userId: 1, email: 'alice@example.com', customer_name: 'Alice Trader', amount: 3900, status: 'paid',
        items: [{ id: 'risk-management-playbook', name: 'Risk Management Playbook', quantity: 1, subscriptionFromDate: pastExpiredFrom, subscriptionToDate: pastExpiredTo }],
        licenses: [{ id: 'risk-management-playbook', name: 'Risk Management Playbook', key: 'AAAA-BBBB-CCCC-DDDD' }],
        subscriptionFromDate: pastExpiredFrom, subscriptionToDate: pastExpiredTo,
        created_at: pastExpiredFrom, paid_at: pastExpiredFrom,
      },
      // Historical pre-cutoff Customer ID order #100 owned by Bob (verifies legacy Admin/Nathan Customer ID preservation)
      {
        id: 100, session_id: 'cs_hist_ts_bob', token: 'tok_hist_ts_100', payment_intent: 'pi_hist_100',
        userId: 2, email: 'bob@example.com', customer_name: 'Bob Trader', amount: 4900, status: 'paid',
        items: [{ id: 'crypto-market-structure', name: 'Crypto Market Structure Guide', quantity: 1, subscriptionFromDate: '2026-12-15T00:00:00.000Z', subscriptionToDate: '2099-01-15T00:00:00.000Z' }],
        licenses: [], subscriptionFromDate: '2026-12-15T00:00:00.000Z', subscriptionToDate: '2099-01-15T00:00:00.000Z',
        ts: { status: 'active', id: '55566677', submitted_at: '2026-12-15T00:01:00.000Z', verified_at: '2026-12-15T00:02:00.000Z', decided_at: '2026-12-15T00:02:00.000Z', history: [] },
        created_at: '2026-12-15T00:00:00.000Z', paid_at: '2026-12-15T00:00:00.000Z',
      },
    ],
    inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], reviews: [], notes: [], settings: {},
  }));

  const envMock = path.join(tmp, '.env.prod.mock');
  fs.writeFileSync(envMock, '');
  const mockStripe = await makeFakeStripeServer();

  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(twsDir) && !k.includes('node_modules')) delete require.cache[k];
  }
  const whSecret = 'whsec_cust_api_test';
  Object.assign(process.env, {
    ENV_FILE: envMock,
    STRIPE_SECRET_KEY: 'sk_test_cust_api_mock',
    STRIPE_WEBHOOK_SECRET: whSecret,
    STRIPE_MOCK_PORT: String(mockStripe.port),
    STRIPE_CATALOG: 'off',
    DATA_DIR: dataDir,
    DL_DIR: dlDir,
    DRY_RUN: 'true',
    SMTP_HOST: '',
    RESEND_API_KEY: '',
    ADMIN_TOKEN: 'adm_cust_test_tok',
    NATHAN_TOKEN: 'nath_cust_test_tok',
    YOUTUBE_AUTO_POLL: 'off',
    CUSTOMER_ACCESS_TTL_SEC: '600',
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;

  const J = (urlPath, opts = {}) => fetch(base + urlPath, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));

  try {
    // 1. Existing Google users have NO auto-assigned password -> login rejected until user sets one
    const aliceMeBefore = await J('/api/auth/me', { headers: { Cookie: 'tws_session=' + aliceCookieTok } });
    const noPwLogin = await J('/api/auth/login', { body: { login: 'alice@example.com', password: 'anything123' } });
    ok(noPwLogin.s === 401 && aliceMeBefore.s === 200 && aliceMeBefore.d.user && aliceMeBefore.d.user.hasPassword === false,
      'Existing Google user without password cannot login and /api/auth/me reports hasPassword: false');

    // 2. Unauthenticated password setup fails (401); Google cookie sets initial password securely
    const unauthSetPw = await J('/api/auth/set-password', { body: { password: 'AliceStrongPass99!' } });
    const shortPw = await J('/api/auth/set-password', { headers: { Cookie: 'tws_session=' + aliceCookieTok }, body: { password: '123' } });
    const aliceSetPw = await J('/api/auth/set-password', { headers: { Cookie: 'tws_session=' + aliceCookieTok }, body: { password: 'AliceStrongPass99!' } });
    const bobSetPw = await J('/api/auth/set-password', { headers: { Cookie: 'tws_session=' + bobCookieTok }, body: { password: 'BobStrongPass99!' } });
    const aliceMeAfter = await J('/api/auth/me', { headers: { Cookie: 'tws_session=' + aliceCookieTok } });
    ok(unauthSetPw.s === 401 && shortPw.s === 400 && aliceSetPw.s === 200 && bobSetPw.s === 200
      && aliceMeAfter.s === 200 && aliceMeAfter.d.user && aliceMeAfter.d.user.hasPassword === true
      && !JSON.stringify(aliceMeAfter).includes('scrypt$'),
      'Google Sign-In customers can set password via tws_session and /api/auth/me reports hasPassword: true cleanly');

    // 3. Login failure (missing/wrong password) & Login success (form-urlencoded & JSON -> issues Bearer accessToken + refreshToken)
    const missingLogin = await J('/api/auth/login', { body: { login: '', password: '' } });
    const wrongPw = await J('/api/auth/login', { body: { login: 'alice@example.com', password: 'WrongPassword!' } });
    const aliceLogin = await fetch(base + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'ALICE@example.com', password: 'AliceStrongPass99!' }).toString(),
    }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
    ok(missingLogin.s === 400 && wrongPw.s === 401 && aliceLogin.s === 200 && aliceLogin.d.tokenType === 'Bearer'
      && typeof aliceLogin.d.accessToken === 'string' && typeof aliceLogin.d.refreshToken === 'string',
      'POST /api/auth/login accepts x-www-form-urlencoded username/password, rejects bad creds (401), and returns Bearer accessToken + refreshToken');

    // Never expose password hashes on /api/auth/me, /api/admin/users, /api/user-information, or disk store.json
    const userInfo = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + aliceLogin.d.accessToken } });
    const admUsers = await J('/api/admin/users', { headers: { Authorization: 'Bearer adm_cust_test_tok' } });
    const serializedAll = JSON.stringify(userInfo) + JSON.stringify(admUsers);
    ok(userInfo.s === 200 && userInfo.d.name === 'Alice Trader' && userInfo.d.email === 'alice@example.com'
      && userInfo.d.hasPassword === true && !serializedAll.includes('scrypt$'),
      'GET /api/user-information returns authenticated customer profile and never exposes password hashes');

    // Reject unauthenticated, Partner API keys, or Admin token on customer Bearer routes
    const pkRes = await J('/api/admin/partner-keys', { headers: { Authorization: 'Bearer adm_cust_test_tok' }, body: { label: 'CoDev Key' } });
    const partnerKey = pkRes.d.apiKey;
    const partnerOnUserInfo = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + partnerKey } });
    const adminOnIndicators = await J('/api/indicators', { headers: { Authorization: 'Bearer adm_cust_test_tok' } });
    const noTokIndicators = await J('/api/indicators');
    ok(partnerOnUserInfo.s === 401 && adminOnIndicators.s === 401 && noTokIndicators.s === 401,
      'Customer API endpoints strictly reject Partner API keys, Admin tokens, and missing Bearer tokens (401)');

    // 4. Login does NOT block on active sessions; indicator session limit is enforced on /api/activate-session instead
    const aliceSecondLogin = await fetch(base + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: 'alice@example.com', password: 'AliceStrongPass99!' }).toString(),
    }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
    const aliceSecondOut = await J('/api/auth/token-logout', { method: 'POST', headers: { Authorization: 'Bearer ' + (aliceSecondLogin.d && aliceSecondLogin.d.accessToken) } });
    ok(aliceSecondLogin.s === 200 && aliceSecondLogin.d.accessToken && aliceSecondOut.s === 200,
      'POST /api/auth/login succeeds concurrently without checking active sessions during login');

    // 5. Refresh token rotation & replay detection
    const rot1 = await J('/api/auth/refresh', { body: { refreshToken: aliceLogin.d.refreshToken } });
    ok(rot1.s === 200 && rot1.d.accessToken && rot1.d.refreshToken !== aliceLogin.d.refreshToken,
      'POST /api/auth/refresh rotates refreshToken cleanly while keeping same session');

    // Old rotated accessToken (old jti) is rejected; new rotated accessToken works
    const staleAccessTry = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + aliceLogin.d.accessToken } });
    const freshAccessTry = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + rot1.d.accessToken } });
    ok(staleAccessTry.s === 401 && freshAccessTry.s === 200,
      'Previous accessToken invalidated after refresh; rotated accessToken succeeds');

    // Refresh-token reuse detection over HTTP revokes the compromised session immediately
    const replayReuse = await J('/api/auth/refresh', { body: { refreshToken: aliceLogin.d.refreshToken } });
    const afterReplayAccess = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + rot1.d.accessToken } });
    const afterReplayRelogin = await J('/api/auth/login', { body: { login: 'alice@example.com', password: 'AliceStrongPass99!' } });
    ok(replayReuse.s === 401 && afterReplayAccess.s === 401 && afterReplayRelogin.s === 200,
      'Reused refreshToken returns 401 and immediately revokes the active session');

    // Logout revokes session -> activeSessions drops to 0 -> new login succeeds
    const logOut = await J('/api/auth/token-logout', { method: 'POST', headers: { Authorization: 'Bearer ' + afterReplayRelogin.d.accessToken } });
    const afterLogoutAccess = await J('/api/user-information', { headers: { Authorization: 'Bearer ' + afterReplayRelogin.d.accessToken } });
    const aliceReLogin = await J('/api/auth/login', { body: { login: 'alice@example.com', password: 'AliceStrongPass99!' } });
    ok(logOut.s === 200 && afterLogoutAccess.s === 401 && aliceReLogin.s === 200,
      'POST /api/auth/token-logout revokes active session immediately and allows fresh login');

    // 6. Customer ID-free checkout + Stripe payment -> immediate activation & subscription dates
    const chk = await J('/api/checkout', {
      headers: { Cookie: 'tws_session=' + aliceCookieTok },
      body: {
        items: [
          { id: 'order-flow-mastery', quantity: 1, durationMonths: 1 },
          { id: 'technical-analysis-blueprint', quantity: 2, durationMonths: 2 },
        ],
      },
    });
    const sid = chk.d.url.split('/').pop();
    const sObj = mockStripe.getSession(sid);
    const oid = Number(sObj.client_reference_id);
    const evtPaid = JSON.stringify({
      id: 'evt_cust_paid_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: sid,
          client_reference_id: String(oid),
          payment_status: 'paid',
          payment_intent: sObj.payment_intent,
          customer_details: { email: 'alice@example.com', name: 'Alice Trader' },
        },
      },
    });
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtPaid, whSecret) },
      body: evtPaid,
    });

    // Check order has NO ts (Customer ID skipped) and activates immediately upon payment without 72h waiting period
    const ordImm = await J('/api/order?session_id=' + sid);
    const dlImmTs = await fetch(base + '/download/' + ordImm.d.token + '/order-flow-mastery');
    const indsImm = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + aliceReLogin.d.accessToken } });
    const flowImm = Array.isArray(indsImm.d) && indsImm.d.find(x => x.indicator === 'order-flow-mastery');
    ok(ordImm.s === 200 && ordImm.d.ts === null && ordImm.d.subscriptionStatus === 'active'
      && ordImm.d.subscriptionActive === true && !!ordImm.d.activatedAt && ordImm.d.subscriptionFromDate === ordImm.d.paid_at
      && dlImmTs.status === 200 && flowImm && flowImm.isActive === true,
      'New paid orders activate immediately upon payment (downloads unlocked 200, isActive: true) without 72h wait or Customer ID');

    // Webhook retry must not overwrite paid_at / subscription dates
    const origPaidAt = ordImm.d.placed_at;
    await new Promise(r => setTimeout(r, 1100));
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtPaid, whSecret) },
      body: evtPaid,
    });
    const ordAfterRetry = await J('/api/order?session_id=' + sid);
    const retryPreserved = ordAfterRetry.d.placed_at === origPaidAt && ordAfterRetry.d.subscriptionFromDate === ordImm.d.subscriptionFromDate;

    const ordPublic = await J('/api/order?session_id=' + sid);
    const dlActiveTsProd = await fetch(base + '/download/' + ordPublic.d.token + '/order-flow-mastery');
    const dlActivePdf = await fetch(base + '/download/' + ordPublic.d.token + '/technical-analysis-blueprint');
    const dlExpiredHist = await fetch(base + '/download/tok_hist_exp_90/risk-management-playbook');
    ok(retryPreserved && ordPublic.s === 200 && ordPublic.d.ts === null && ordPublic.d.subscriptionStatus === 'active'
      && dlActiveTsProd.status === 200 && dlActivePdf.status === 200 && dlExpiredHist.status === 403,
      'Webhook retry preserves original payment/subscription dates; active orders download cleanly & expired orders remain blocked (403)');

    // 7. GET /api/indicators, GET /api/indicator?indicator=..., and GET /api/getactivesessions (activeSessions from indicator_sessions only, NOT customer_sessions)
    const aliceAccess = aliceReLogin.d.accessToken;
    // Open a 2nd concurrent login session (2 active customer_sessions) -> indicator activeSessions MUST remain 0
    const aliceSecondLoginSess = await J('/api/auth/login', { body: { login: 'alice@example.com', password: 'AliceStrongPass99!' } });
    const indsBeforeAct = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indFlowBefore = await J('/api/indicator?indicator=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const getSessBefore = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const flowBeforeEntry = Array.isArray(indsBeforeAct.d) && indsBeforeAct.d.find(x => x.indicator === 'order-flow-mastery');
    ok(aliceSecondLoginSess.s === 200
      && flowBeforeEntry && flowBeforeEntry.activeSessions === 0
      && indFlowBefore.s === 200 && indFlowBefore.d.activeSessions === 0
      && getSessBefore.s === 200 && getSessBefore.d.activeSessions === 0,
      'Additional login sessions (customer_sessions) do not inflate activeSessions on /api/indicators, /api/indicator, or /api/getactivesessions');

    // Activate 1 indicator session on order-flow-mastery only; technical-analysis-blueprint stays 0
    const aliceActSess = await J('/api/activate-session', {
      headers: { Authorization: 'Bearer ' + aliceAccess },
      body: { 'indicator-name': 'order-flow-mastery', 'customer-id': 'ALICE-TERMINAL-1' },
    });
    const indsRes = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indFlow = await J('/api/indicator?indicator=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indAlias = await J('/api/indicator?indicator=momentum-heatmap', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const getSessFlow = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const getSessAlias = await J('/api/getactivesessions?indicator-name=momentum-heatmap', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indExp = await J('/api/indicator?indicator=risk-management-playbook', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indNotOwned = await J('/api/indicator?indicator=crypto-market-structure', { headers: { Authorization: 'Bearer ' + aliceAccess } });

    const flowListEntry = Array.isArray(indsRes.d) && indsRes.d.find(x => x.indicator === 'order-flow-mastery');
    const aliasListEntry = Array.isArray(indsRes.d) && indsRes.d.find(x => x.indicator === 'technical-analysis-blueprint');
    const expListEntry = Array.isArray(indsRes.d) && indsRes.d.find(x => x.indicator === 'risk-management-playbook');

    const expActiveTill1 = Math.floor(Date.parse(indFlow.d.subscription_to_date) / 1000);
    const expActiveTill2 = Math.floor(Date.parse(indAlias.d.subscription_to_date) / 1000);

    ok(indsRes.s === 200 && Array.isArray(indsRes.d) && indsRes.d.length === 3
      && !indsRes.d.some(x => x.indicator === 'crypto-market-structure')
      && flowListEntry && flowListEntry.activeSessions === 1
      && aliasListEntry && aliasListEntry.activeSessions === 0
      && expListEntry && expListEntry.activeSessions === 0,
      'GET /api/indicators returns exact per-indicator activeSessions from indicator_sessions only');
    ok(aliceActSess.s === 200 && indFlow.s === 200 && indFlow.d.indicator === 'order-flow-mastery'
      && indFlow.d.subscription_from_date === ordImm.d.paid_at
      && indFlow.d.ActiveTill === expActiveTill1 && indFlow.d.isActive === true
      && indFlow.d.activeSessions === 1 && indFlow.d.allowedActiveSessions === 1
      && getSessFlow.s === 200 && getSessFlow.d.activeSessions === 1
      && indAlias.s === 200 && indAlias.d.quantity === 2 && indAlias.d.ActiveTill === expActiveTill2
      && indAlias.d.ActiveTill > indFlow.d.ActiveTill && indAlias.d.activeSessions === 0
      && getSessAlias.s === 200 && getSessAlias.d.activeSessions === 0,
      'GET /api/indicator, GET /api/indicators, and GET /api/getactivesessions agree on per-indicator activeSessions and dates');
    const indMissingParam = await J('/api/indicator', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const indUnknown = await J('/api/indicator?indicator=3Box', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    ok(indMissingParam.s === 400 && indUnknown.s === 403 && indExp.s === 200 && indExp.d.isActive === false && indExp.d.accessStatus === 'expired' && indNotOwned.s === 403,
      'Missing indicator gets 400, unmapped/unowned indicator gets 403, and expired subscription reports isActive: false');

    // Bob logs in: sees ONLY his own order (crypto-market-structure) and CANNOT view Alice indicators
    const bobLogin = await J('/api/auth/login', { body: { login: 'bob@example.com', password: 'BobStrongPass99!' } });
    const bobInds = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + bobLogin.d.accessToken } });
    const bobOnAlice = await J('/api/indicator?indicator=order-flow-mastery', { headers: { Authorization: 'Bearer ' + bobLogin.d.accessToken } });
    ok(bobLogin.s === 200 && bobInds.d.length === 1 && bobInds.d[0].indicator === 'crypto-market-structure' && bobOnAlice.s === 403,
      'Strict customer data isolation: Bob cannot see Alice indicators or access them');

    // 8. Existing Partner API compatibility preserved on same server!
    const partnerCust = await J('/api/partner/customers/' + oid, { headers: { Authorization: 'Bearer ' + partnerKey } });
    ok(partnerCust.s === 200 && partnerCust.d.record.orderId === oid
      && partnerCust.d.record.customerIdVerification.status === 'not_required'
      && partnerCust.d.record.subscription.active === true,
      'Existing Partner API continues working seamlessly alongside new customer Bearer APIs');

    // 9. Refund deactivates indicator access + download
    const evtRef = JSON.stringify({
      id: 'evt_cust_ref_1',
      type: 'charge.refunded',
      data: { object: { id: 'ch_c1', payment_intent: sObj.payment_intent, refunded: true, amount_refunded: 1000, metadata: { tws_order_id: String(oid) } } },
    });
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtRef, whSecret) },
      body: evtRef,
    });
    const afterRefInd = await J('/api/indicator?indicator=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const afterRefInds = await J('/api/indicators', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const afterRefSess = await J('/api/getactivesessions?indicator-name=order-flow-mastery', { headers: { Authorization: 'Bearer ' + aliceAccess } });
    const afterRefFlowEntry = Array.isArray(afterRefInds.d) && afterRefInds.d.find(x => x.indicator === 'order-flow-mastery');
    const afterRefDl = await fetch(base + '/download/' + ordPublic.d.token + '/order-flow-mastery');
    ok(afterRefInd.s === 200 && afterRefInd.d.isActive === false && afterRefInd.d.activeSessions === 0 && afterRefInd.d.paymentStatus === 'refunded'
      && afterRefFlowEntry && afterRefFlowEntry.isActive === false && afterRefFlowEntry.activeSessions === 0
      && afterRefSess.s === 200 && afterRefSess.d.isActive === false && afterRefSess.d.activeSessions === 0
      && afterRefDl.status === 403,
      'Refund immediately sets isActive: false & activeSessions: 0 on /api/indicator, /api/indicators & /api/getactivesessions and blocks downloads (403)');

    // 10. Historical order #100 remains safely in storage while Customer ID verification routes & UI are removed
    const nathData = await J('/api/nathan/data', { headers: { Authorization: 'Bearer nath_cust_test_tok' } });
    const removedAdmLic = await J('/api/admin/licenses', { headers: { Authorization: 'Bearer adm_cust_test_tok' } });
    const removedNathLic = await J('/api/nathan/licenses', { headers: { Authorization: 'Bearer nath_cust_test_tok' } });
    const removedSubCid = await J('/api/order/customer-id', { body: { session_id: sid } });
    const storedAfter = JSON.parse(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'));
    const histStored = storedAfter.orders.find(x => x.id === 100);
    ok(nathData.s === 200 && nathData.d.orders.some(x => x.id === 100)
      && histStored && histStored.ts && histStored.ts.id === '55566677'
      && removedAdmLic.s === 404 && removedNathLic.s === 404 && removedSubCid.s === 404,
      'Historical order #100 preserved in storage while Customer ID verification APIs return 404');

    // 11. Activation, Subscriptions tab, Assistant KB, & Pack email template checks
    const dashJs = fs.readFileSync(path.join(twsDir, 'public', 'page.js'), 'utf8');
    const rocketJs = fs.readFileSync(path.join(twsDir, 'public', 'rocket.js'), 'utf8');
    const actHtml = fs.readFileSync(path.join(twsDir, 'public', 'activate.html'), 'utf8');
    const asstJs = fs.readFileSync(path.join(twsDir, 'assistant.js'), 'utf8');
    const packTpl = require(path.join(twsDir, 'tws-emails', 'templates', 'packSent.js'));
    const subPackOut = packTpl({
      customerName: 'Alice Trader',
      L: { orders: 'https://tws.test/dashboard.html', downloads: 'https://tws.test/activate.html' },
      brand: { logoUrl: '' },
      order: { id: 201, product: 'Institutional Order Flow Mastery', needsCustomerId: false, orderUrl: 'https://tws.test/success.html?session_id=cs_1' },
    });
    ok(dashJs.includes('dashPasswordSection') && dashJs.includes('/api/auth/set-password') && dashJs.includes('confirmPassword')
      && dashJs.includes('subPanel') && dashJs.includes('fmtSubDate')
      && dashJs.includes('dashSubscriptions') && dashJs.includes('showSubscriptions') && dashJs.includes('remainingPeriodLabel')
      && !rocketJs.includes('Activate indicator')
      && !asstJs.includes('are licensed to one TradeStation Customer ID')
      && !actHtml.includes('Add your TradeStation Customer ID to activate')
      && subPackOut.html.includes('Subscription active') && !subPackOut.html.includes('Customer ID entered'),
      'Activation page, Subscriptions tab, assistant KB, password UI, and pack email reflect Customer ID-free flow while preserving legacy support');

    // 12. Production fail-safe check: NODE_ENV=production without CUSTOMER_AUTH_SECRET fails safely on startup
    const prodFailRun = spawnSync(process.execPath, ['-e', "require('./server.js')"], {
      cwd: twsDir,
      encoding: 'utf8',
      env: {
        ...process.env,
        NODE_ENV: 'production',
        ENV_FILE: path.join(tmp, '.env.mock'),
        STRIPE_CATALOG: 'off',
        YOUTUBE_AUTO_POLL: 'off',
        DRY_RUN: 'true',
        DATA_DIR: dataDir,
        DL_DIR: dlDir,
        CUSTOMER_AUTH_SECRET: '',
        JWT_SECRET: '',
      },
    });
    ok(prodFailRun.status !== 0 && /CUSTOMER_AUTH_SECRET/i.test(prodFailRun.stderr || ''),
      'Startup fails safely when NODE_ENV=production and CUSTOMER_AUTH_SECRET is missing');

    // 13. Real access-token expiry & refresh rotation + secret persistence across server restart
    const expTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-exp-'));
    try {
      const expData = path.join(expTmp, 'data');
      const expDl = path.join(expTmp, 'dl');
      const expEnvFile = path.join(expTmp, '.env.exp');
      fs.mkdirSync(expData, { recursive: true });
      fs.mkdirSync(expDl, { recursive: true });
      fs.writeFileSync(expEnvFile, [
        'STRIPE_SECRET_KEY=sk_test_exp',
        'ADMIN_TOKEN=adm_exp_tok',
        'NATHAN_TOKEN=nat_exp_tok',
        'STRIPE_CATALOG=off',
        'YOUTUBE_AUTO_POLL=off',
        'DRY_RUN=true',
        'TICKER=off',
        'CUSTOMER_AUTH_SECRET=test_fixed_restart_secret_value_12345',
        'CUSTOMER_ACCESS_TTL_SEC=2',
        'STRIPE_MOCK_PORT=' + mockStripe.port,
      ].join('\n'));
      fs.writeFileSync(path.join(expData, 'store.json'), JSON.stringify({
        seq: 1,
        users: [{ id: 'u_exp_1', email: 'exp@example.com', name: 'Expiry User', provider: 'google', created_at: '2026-12-10T00:00:00.000Z' }],
        logins: [{ h: crypto.createHash('sha256').update('exp_sess_cookie').digest('hex'), userId: 'u_exp_1', expires: '2027-12-10T00:00:00.000Z' }],
        orders: [],
        customerSessions: [],
      }));

      const spawnSubServer = (ttlSec = 2) => new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['-e', `
          const app = require('./server.js');
          const s = app.listen(0, '127.0.0.1', () => console.log('PORT:' + s.address().port));
        `], {
          cwd: twsDir,
          env: {
            ...process.env,
            ENV_FILE: expEnvFile,
            DATA_DIR: expData,
            DL_DIR: expDl,
            NODE_ENV: 'test',
            STRIPE_SECRET_KEY: 'sk_test_exp',
            ADMIN_TOKEN: 'adm_exp_tok',
            NATHAN_TOKEN: 'nat_exp_tok',
            CUSTOMER_AUTH_SECRET: 'test_fixed_restart_secret_value_12345',
            CUSTOMER_ACCESS_TTL_SEC: String(ttlSec),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '', settled = false;
        const timer = setTimeout(() => { if (!settled) { settled = true; child.kill(); reject(new Error('Subserver start timeout')); } }, 10000);
        child.stdout.on('data', chunk => {
          out += chunk.toString();
          const m = out.match(/PORT:(\d+)/);
          if (m && !settled) {
            settled = true;
            clearTimeout(timer);
            resolve({ child, url: 'http://127.0.0.1:' + m[1] });
          }
        });
        child.on('exit', code => { if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Subserver exited ' + code)); } });
      });

      const sub1 = await spawnSubServer();
      const sReq = (u, opts = {}) => fetch(u, {
        method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
        headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));

      const setPwExp = await sReq(sub1.url + '/api/auth/set-password', {
        headers: { Cookie: 'tws_session=exp_sess_cookie' },
        body: { password: 'ExpiryStrongPass99!' },
      });
      const loginExp = await sReq(sub1.url + '/api/auth/login', {
        body: { login: 'exp@example.com', password: 'ExpiryStrongPass99!' },
      });
      const decodeTok = tok => JSON.parse(Buffer.from(tok.split('.')[0].slice('tws_ca_'.length), 'base64url').toString('utf8'));
      const waitPastExp = async tok => {
        const ms = Math.max(200, (decodeTok(tok).exp + 1) * 1000 - Date.now());
        await new Promise(r => setTimeout(r, ms));
      };
      const beforeExpOk = await sReq(sub1.url + '/api/user-information', {
        headers: { Authorization: 'Bearer ' + loginExp.d.accessToken },
      });
      await waitPastExp(loginExp.d.accessToken);
      const afterExpReject = await sReq(sub1.url + '/api/user-information', {
        headers: { Authorization: 'Bearer ' + loginExp.d.accessToken },
      });
      const refreshedExp = await sReq(sub1.url + '/api/auth/refresh', {
        body: { refreshToken: loginExp.d.refreshToken },
      });
      const afterRefreshOk = await sReq(sub1.url + '/api/user-information', {
        headers: { Authorization: 'Bearer ' + (refreshedExp.d && refreshedExp.d.accessToken) },
      });
      ok(setPwExp.s === 200 && loginExp.s === 200 && beforeExpOk.s === 200
        && afterExpReject.s === 401 && refreshedExp.s === 200 && afterRefreshOk.s === 200,
        'Short-lived access token rejected (401) after exp passes and refresh-token rotation restores access');

      sub1.child.kill();
      await new Promise(r => sub1.child.once('exit', r));

      // Issue a 60s test access token on a fresh instance, restart again, and verify both
      // pre-restart accessToken & refreshToken stay valid with the same CUSTOMER_AUTH_SECRET.
      const sub2 = await spawnSubServer(60);
      const beforeRestartRot = await sReq(sub2.url + '/api/auth/refresh', {
        body: { refreshToken: refreshedExp.d.refreshToken },
      });
      sub2.child.kill();
      await new Promise(r => sub2.child.once('exit', r));

      const sub3 = await spawnSubServer(60);
      const restartTokenOk = await sReq(sub3.url + '/api/user-information', {
        headers: { Authorization: 'Bearer ' + (beforeRestartRot.d && beforeRestartRot.d.accessToken) },
      });
      const restartRefreshOk = await sReq(sub3.url + '/api/auth/refresh', {
        body: { refreshToken: beforeRestartRot.d && beforeRestartRot.d.refreshToken },
      });
      sub3.child.kill();
      await new Promise(r => sub3.child.once('exit', r));
      ok(beforeRestartRot.s === 200 && restartTokenOk.s === 200 && restartRefreshOk.s === 200,
        'Same CUSTOMER_AUTH_SECRET verifies tokens and refresh sessions across server restart');
    } finally {
      fs.rmSync(expTmp, { recursive: true, force: true });
    }
  } finally {
    srv.close();
    mockStripe.srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nCustomer API & Auth tests: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error(e); process.exit(1); });
