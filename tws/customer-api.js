'use strict';
/**
 * Customer Authentication, Session Tracking, SignalR Session Control, and Co-Developer APIs.
 *
 * Completely separate from Partner API keys (tws_live_ / tws_demo_) and Admin/Nathan tokens:
 * - POST /api/auth/login              (x-www-form-urlencoded username + password -> Bearer accessToken + refreshToken)
 * - POST /api/auth/google-login       (Google OAuth ID token or browser auth code -> Bearer accessToken + refreshToken)
 * - POST /api/auth/set-password       (allows Google Sign-In or Bearer-authenticated customers to set a password)
 * - POST /api/auth/refresh            (rotates refreshToken cleanly; revokes session on token reuse)
 * - POST /api/auth/token-logout       (revokes active customer session)
 * - GET  /api/user-information        (Bearer accessToken -> authenticated customer's profile)
 * - GET  /api/indicators              (Bearer accessToken -> array of purchased indicators with expiry & sessions)
 * - GET  /api/indicator               (Bearer accessToken -> single owned indicator detail by ?indicator=...)
 * - GET  /api/getactivesessions       (Bearer accessToken -> active indicator session count by ?indicator-name=...)
 * - POST /api/activate-session        (Bearer accessToken -> add/refresh customer-id within session limit)
 * - POST /api/activate-kill-session   (Bearer accessToken -> atomically displace first session via SignalR hubContext)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const subscriptionMod = require('./subscription');
const { createSignalRHub } = require('./signalr-hub');

const DEFAULT_ACCESS_TTL_SEC = 15 * 60;
const DEFAULT_REFRESH_TTL_SEC = 30 * 86400;

function scryptAsync(password, saltHex) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password), Buffer.from(saltHex, 'hex'), 64, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

async function hashPassword(password) {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, saltHex);
  return `scrypt$v1$${saltHex}$${derived.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$v1$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!saltHex || !expectedHex) return false;
  try {
    const derived = await scryptAsync(password, saltHex);
    const expected = Buffer.from(expectedHex, 'hex');
    return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseRefreshToken(raw) {
  const tok = String(raw || '').trim();
  if (!tok.startsWith('tws_cr_')) return { validFormat: false, sessionId: null, raw: tok };
  const body = tok.slice('tws_cr_'.length);
  const dot = body.indexOf('.');
  if (dot <= 0 || dot >= body.length - 1) return { validFormat: false, sessionId: null, raw: tok };
  return { validFormat: true, sessionId: body.slice(0, dot), raw: tok };
}

function signAccessToken(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return 'tws_ca_' + encoded + '.' + sig;
}

function verifyAccessToken(raw, secret) {
  const tok = String(raw || '').trim();
  if (!tok.startsWith('tws_ca_')) return null;
  const body = tok.slice('tws_ca_'.length);
  const dot = body.indexOf('.');
  if (dot <= 0 || dot >= body.length - 1) return null;
  const encoded = body.slice(0, dot);
  const sig = body.slice(dot + 1);
  const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!payload || payload.typ !== 'tws_customer_access') return null;
    if (!payload.sub || !payload.sid || !payload.jti) return null;
    if (typeof payload.exp !== 'number' || Math.floor(Date.now() / 1000) >= payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

module.exports = function registerCustomerApi(app, ctx) {
  const { DATA, err, db, save, byId, limited, sha, now, pg, nextId, syncUserCache, resolveCurrentUser, processDueActivations } = ctx;

  if (!Array.isArray(db.customerSessions)) db.customerSessions = [];
  if (!Array.isArray(db.indicatorSessions)) db.indicatorSessions = [];

  const urlEncodedMiddleware = express.urlencoded({ extended: false, limit: '50kb' });
  const parseFormOrJson = (req, res, next) => {
    if (req.is && req.is('application/x-www-form-urlencoded') && (!req.body || Object.keys(req.body).length === 0)) {
      return urlEncodedMiddleware(req, res, next);
    }
    return next();
  };

  const indicatorLocks = new Map();
  function withIndicatorLock(userId, fn) {
    const key = String(userId);
    const prev = indicatorLocks.get(key) || Promise.resolve();
    const next = prev.catch(() => { }).then(() => fn());
    indicatorLocks.set(key, next);
    next.finally(() => { if (indicatorLocks.get(key) === next) indicatorLocks.delete(key); });
    return next;
  }

  function assertProductionAuthSecret() {
    if (process.env.NODE_ENV !== 'production') return;
    const fromEnv = String(process.env.CUSTOMER_AUTH_SECRET || process.env.JWT_SECRET || '').trim();
    if (!fromEnv) {
      throw new Error('CUSTOMER_AUTH_SECRET environment variable is required when NODE_ENV=production.');
    }
  }
  assertProductionAuthSecret();

  const SECRET_FILE = path.join(DATA, 'customer-auth-secret.txt');
  let cachedSecret = null;
  async function getAuthSecret() {
    const fromEnv = String(process.env.CUSTOMER_AUTH_SECRET || process.env.JWT_SECRET || '').trim();
    if (fromEnv) return fromEnv;
    assertProductionAuthSecret();
    if (cachedSecret) return cachedSecret;
    if (pg) {
      const existing = await pg.getAppState('customer_auth_secret', null);
      if (existing && typeof existing.secret === 'string' && existing.secret) {
        cachedSecret = existing.secret;
        return cachedSecret;
      }
      const generated = crypto.randomBytes(32).toString('hex');
      await pg.putAppState('customer_auth_secret', { secret: generated });
      cachedSecret = generated;
      return cachedSecret;
    }
    try {
      const fromFile = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (fromFile) {
        cachedSecret = fromFile;
        return cachedSecret;
      }
    } catch { }
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(DATA, { recursive: true });
      fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
    } catch { }
    cachedSecret = generated;
    return cachedSecret;
  }

  function accessTtlSec() {
    const v = Number(process.env.CUSTOMER_ACCESS_TTL_SEC);
    return Number.isFinite(v) && v >= 1 ? Math.floor(v) : DEFAULT_ACCESS_TTL_SEC;
  }

  function refreshTtlSec() {
    const v = Number(process.env.CUSTOMER_REFRESH_TTL_SEC);
    return Number.isFinite(v) && v >= 30 ? Math.floor(v) : DEFAULT_REFRESH_TTL_SEC;
  }

  function extractBearerToken(req) {
    const auth = String(req.get('authorization') || '').trim();
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return '';
  }

  // User lookup adapters (PostgreSQL OR JSON store) — never expose password hashes in API responses.
  async function findUserAuthByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    if (pg) return pg.getUserAuthByEmail(clean);
    const u = (db.users || []).find(x => x.email && x.email.toLowerCase() === clean);
    if (!u) return null;
    return { user: u, passwordHash: u.passwordHash || null, passwordSetAt: u.password_set_at || null };
  }

  async function findUserAuthById(userId) {
    if (pg) return pg.getUserAuthById(userId);
    const u = (db.users || []).find(x => x.id === userId);
    if (!u) return null;
    return { user: u, passwordHash: u.passwordHash || null, passwordSetAt: u.password_set_at || null };
  }

  async function updateUserPassword(userId, newHash) {
    const setAt = now();
    if (pg) {
      const updated = await pg.setUserPassword(userId, newHash, setAt);
      if (updated) {
        const i = db.users.findIndex(x => x.id === updated.id);
        if (i >= 0) db.users[i] = updated; else db.users.push(updated);
      }
      return updated;
    }
    const u = (db.users || []).find(x => x.id === userId);
    if (!u) return null;
    u.passwordHash = newHash;
    u.password_set_at = setAt;
    u.hasPassword = true;
    save();
    return u;
  }

  async function loadCustomerOrders(user) {
    if (!user) return [];
    if (processDueActivations) await processDueActivations();
    const list = pg ? await pg.listOrders() : (db.orders || []);
    const emailLower = String(user.email || '').toLowerCase();
    return list.filter(o => (
      o.userId === user.id || (o.email && emailLower && o.email.toLowerCase() === emailLower)
    ) && (o.status === 'paid' || o.status === 'refund_requested' || (o.status === 'refunded' && Boolean(o.paid_at))));
  }

  /**
   * Build consolidated indicator entitlements for the authenticated customer.
   * Rejects leaked cross-customer records, handles refunds & expiry, never invents dates.
   */
  function buildUserIndicators(orders, activeSessionsSource = 0, nowDate = new Date()) {
    const byKey = new Map();
    const sorted = orders.slice().sort((a, b) => Number(a.id) - Number(b.id));
    const countsMap = activeSessionsSource && typeof activeSessionsSource === 'object'
      ? activeSessionsSource
      : null;

    for (const o of sorted) {
      const items = Array.isArray(o.items) ? o.items : [];
      for (const it of items) {
        const p = byId(it.id) || null;
        const indicatorCode = subscriptionMod.resolveIndicatorIdentifier(p, it);
        if (!indicatorCode) continue;
        const key = indicatorCode.toLowerCase();

        const subFrom = it.subscriptionFromDate || o.subscriptionFromDate || null;
        const subTo = it.subscriptionToDate || o.subscriptionToDate || null;
        const active = subscriptionMod.isSubscriptionActive(o.status, subFrom, subTo, nowDate);
        const accessStatus = subscriptionMod.getSubscriptionStatus(o.status, subFrom, subTo, nowDate);
        const allowedActiveSessions = subscriptionMod.resolveAllowedActiveSessions(p);
        const activeTill = subscriptionMod.toUnixSeconds(subTo);
        const mappedCount = countsMap ? Number(countsMap[key] || 0) : Number(activeSessionsSource || 0);

        const candidate = {
          indicator: indicatorCode,
          productId: (p && p.id) || it.id,
          alias: (p && p.alias) || null,
          name: (p && p.name) || it.name || indicatorCode,
          ActiveTill: activeTill,
          isActive: active,
          activeSessions: active ? mappedCount : 0,
          allowedActiveSessions,
          subscription_from_date: subFrom,
          subscription_to_date: subTo,
          paymentStatus: o.status,
          accessStatus,
          quantity: Number(it.quantity || 1),
          orderId: o.id,
          _product: p,
          _item: it,
        };

        const prev = byKey.get(key);
        if (!prev) {
          byKey.set(key, candidate);
        } else {
          const prevToMs = prev.subscription_to_date ? Date.parse(prev.subscription_to_date) : 0;
          const candFromMs = candidate.subscription_from_date ? Date.parse(candidate.subscription_from_date) : 0;
          const candToMs = candidate.subscription_to_date ? Date.parse(candidate.subscription_to_date) : 0;
          const isContiguousRenewal = prev.isActive &&
            (o.status === 'paid' || o.status === 'refund_requested') &&
            !Number.isNaN(prevToMs) && !Number.isNaN(candFromMs) && !Number.isNaN(candToMs) &&
            candFromMs <= prevToMs && candToMs > prevToMs;
          if (isContiguousRenewal) {
            prev.subscription_to_date = candidate.subscription_to_date;
            prev.ActiveTill = candidate.ActiveTill;
            prev.quantity += candidate.quantity;
            prev.orderId = candidate.orderId;
          } else {
            // Prefer active over inactive; otherwise latest expiry or latest orderId
            const replace =
              (candidate.isActive && !prev.isActive) ||
              (candidate.isActive === prev.isActive && (candidate.ActiveTill || 0) >= (prev.ActiveTill || 0));
            if (replace) byKey.set(key, candidate);
          }
        }
      }
    }

    return Array.from(byKey.values());
  }

  async function countActiveSessionsForUser(userId) {
    if (pg) return pg.countActiveCustomerSessions(userId);
    const nowMs = Date.now();
    db.customerSessions = (db.customerSessions || []).filter(s => new Date(s.refreshExpiresAt).getTime() > nowMs || !s.revokedAt);
    return db.customerSessions.filter(s => s.userId === userId && !s.revokedAt && new Date(s.refreshExpiresAt).getTime() > nowMs).length;
  }

  function maxAllowedSessionsForUser(indicatorsList) {
    const activeInds = (indicatorsList || []).filter(x => x.isActive);
    const source = activeInds.length ? activeInds : (indicatorsList || []);
    if (!source.length) return 1;
    return Math.max(1, ...source.map(x => Number(x.allowedActiveSessions || 1)));
  }

  async function createSessionForUser({ user, userAgent, ip, maxAllowed }) {
    const sid = 'cs_' + crypto.randomBytes(12).toString('hex');
    const jti = crypto.randomBytes(16).toString('hex');
    const ttlAccess = accessTtlSec();
    const ttlRefresh = refreshTtlSec();
    const createdMs = Date.now();
    const createdAt = new Date(createdMs).toISOString();
    const accessExpiresAt = new Date(createdMs + ttlAccess * 1000).toISOString();
    const refreshExpiresAt = new Date(createdMs + ttlRefresh * 1000).toISOString();
    const refreshToken = 'tws_cr_' + sid + '.' + crypto.randomBytes(32).toString('hex');
    const refreshTokenHash = sha(refreshToken);

    if (pg) {
      const out = await pg.createCustomerSessionAtomic({
        id: sid,
        userId: user.id,
        refreshTokenHash,
        accessJti: jti,
        accessExpiresAt,
        refreshExpiresAt,
        userAgent,
        ip,
        createdAt,
        maxAllowed,
      });
      if (out.limitExceeded) return { limitExceeded: true, activeSessions: out.activeSessions, allowedActiveSessions: out.allowedActiveSessions };
    } else {
      const activeCount = await countActiveSessionsForUser(user.id);
      const hasLimit = maxAllowed !== null && maxAllowed !== undefined && Number.isInteger(maxAllowed) && maxAllowed >= 1;
      if (hasLimit && activeCount >= maxAllowed) {
        return { limitExceeded: true, activeSessions: activeCount, allowedActiveSessions: maxAllowed };
      }
      db.customerSessions.push({
        id: sid,
        userId: user.id,
        refreshTokenHash,
        accessJti: jti,
        accessExpiresAt,
        refreshExpiresAt,
        revokedAt: null,
        userAgent: String(userAgent || '').slice(0, 200),
        ip: String(ip || '').slice(0, 64),
        createdAt,
        lastSeenAt: createdAt,
      });
      save();
    }

    const secret = await getAuthSecret();
    const expSec = Math.floor(createdMs / 1000) + ttlAccess;
    const accessToken = signAccessToken({
      typ: 'tws_customer_access',
      sub: user.id,
      sid,
      jti,
      iat: Math.floor(createdMs / 1000),
      exp: expSec,
    }, secret);

    return {
      limitExceeded: false,
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      expiresIn: ttlAccess,
      sessionId: sid,
    };
  }

  async function resolveBearerCustomer(req) {
    const raw = extractBearerToken(req);
    if (!raw) return null;
    // Strictly reject Partner API keys / unknown formats before touching customer session store
    if (!raw.startsWith('tws_ca_')) return null;
    const secret = await getAuthSecret();
    const payload = verifyAccessToken(raw, secret);
    if (!payload) return null;

    let session = null;
    if (pg) {
      session = await pg.getCustomerSessionById(payload.sid);
    } else {
      session = (db.customerSessions || []).find(s => s.id === payload.sid) || null;
    }
    if (!session || session.userId !== payload.sub) return null;
    if (session.revokedAt || new Date(session.refreshExpiresAt).getTime() <= Date.now()) return null;
    if (session.accessJti !== payload.jti) return null;

    const authRec = await findUserAuthById(payload.sub);
    if (!authRec || !authRec.user) return null;
    return {
      user: authRec.user,
      hasPassword: Boolean(authRec.passwordHash),
      session,
    };
  }

  const hubContext = ctx.hubContext || createSignalRHub({ resolveBearerCustomer });
  app._hubContext = hubContext;
  app.use((req, res, next) => {
    if (req.socket && req.socket.server) hubContext.attachServer(req.socket.server);
    next();
  });
  hubContext.registerRoutes(app);

  async function authenticateCustomer(req, res, next) {
    try {
      res.set('Cache-Control', 'no-store');
      const auth = await resolveBearerCustomer(req);
      if (!auth) return err(res, 401, 'Unauthorized. Valid customer Bearer access token required.');
      req.customerAuth = auth;
      next();
    } catch (e) {
      next(e);
    }
  }

  function fieldOf(src, keys) {
    if (!src || typeof src !== 'object') return '';
    for (const k of keys) {
      if (src[k] !== undefined && src[k] !== null && String(src[k]).trim() !== '') {
        return String(src[k]).trim();
      }
    }
    return '';
  }

  async function verifyGoogleIdTokenLocal(idToken) {
    if (typeof ctx.verifyGoogle === 'function') return ctx.verifyGoogle(idToken);
    const gClientId = typeof ctx.GCLIENT === 'function' ? ctx.GCLIENT() : String(process.env.GOOGLE_CLIENT_ID || '');
    const p = String(idToken || '').split('.');
    if (p.length !== 3) throw new Error('Bad token');
    const b64u = x => Buffer.from(String(x).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    const header = JSON.parse(b64u(p[0]).toString());
    const pay = JSON.parse(b64u(p[1]).toString());
    if (header.alg !== 'RS256') throw new Error('Bad algorithm');
    const r = await fetch(process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('certs HTTP ' + r.status);
    const keys = (await r.json()).keys || [];
    const jwk = keys.find(k => k.kid === header.kid);
    if (!jwk) throw new Error('Unknown key');
    if (!crypto.verify('RSA-SHA256', Buffer.from(p[0] + '.' + p[1]), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64u(p[2]))) throw new Error('Bad signature');
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(pay.iss)) throw new Error('Wrong issuer');
    if (!gClientId || pay.aud !== gClientId) throw new Error('Wrong app');
    if (!(pay.exp > Date.now() / 1000 - 30)) throw new Error('Expired');
    if (pay.email_verified !== true && pay.email_verified !== 'true') throw new Error('Email not verified');
    if (!pay.sub || !pay.email) throw new Error('Missing details');
    return pay;
  }

  async function upsertGoogleCustomer(googlePayload) {
    const cleanEmail = String(googlePayload.email || '').trim().toLowerCase();
    const pic = /^https:\/\/[\w.-]*googleusercontent\.com\//.test(googlePayload.picture || '') ? String(googlePayload.picture).slice(0, 300) : '';
    const displayName = String(googlePayload.name || cleanEmail.split('@')[0]).slice(0, 100);
    const nowIso = now();
    if (pg && pg.upsertGoogleUserOnly) {
      const allocId = typeof nextId === 'function' ? await nextId() : undefined;
      const u = await pg.upsertGoogleUserOnly({
        id: allocId,
        googleId: googlePayload.sub,
        email: cleanEmail,
        name: displayName,
        picture: pic,
        createdAt: nowIso,
        lastLogin: nowIso,
      });
      return typeof syncUserCache === 'function' ? syncUserCache(u) : u;
    }
    let u = (db.users || []).find(x => x.googleId === googlePayload.sub)
      || (db.users || []).find(x => x.email && x.email.toLowerCase() === cleanEmail);
    if (!u) {
      const id = typeof nextId === 'function' ? await nextId() : (++db.seq);
      u = {
        id,
        googleId: googlePayload.sub,
        email: cleanEmail,
        name: displayName,
        picture: pic,
        created_at: nowIso,
        last_login: nowIso,
        welcomed_at: null,
        welcome_ok: false,
      };
      db.users.push(u);
    } else {
      if (!u.googleId) u.googleId = googlePayload.sub;
      u.email = cleanEmail;
      if (displayName) u.name = displayName;
      if (pic) u.picture = pic;
      u.last_login = nowIso;
    }
    save();
    return u;
  }

  async function resolveOwnedIndicator(user, rawIndicatorName) {
    const query = String(rawIndicatorName || '').trim();
    if (!query) return { missingParam: true, found: null };
    const orders = await loadCustomerOrders(user);
    const indicators = buildUserIndicators(orders, 0);
    const found = indicators.find(item => subscriptionMod.matchesIndicatorQuery(query, item._product, item._item) || item.indicator.toLowerCase() === query.toLowerCase()) || null;
    return { missingParam: false, found };
  }

  async function getIndicatorSessionList(userId, canonicalIndicatorCode) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    if (pg && pg.listIndicatorSessions) {
      return pg.listIndicatorSessions(userId, code);
    }
    return (db.indicatorSessions || [])
      .filter(s => s.userId === userId && String(s.indicatorCode || '').toLowerCase() === code)
      .slice()
      .sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || Number(a.id || 0) - Number(b.id || 0));
  }

  /**
   * Read per-indicator active session counts exclusively from indicator_sessions.
   */
  async function getIndicatorSessionCountsByUser(userId) {
    if (pg && pg.countIndicatorSessionsByUser) {
      return pg.countIndicatorSessionsByUser(userId);
    }
    const counts = Object.create(null);
    for (const s of db.indicatorSessions || []) {
      if (s.userId !== userId) continue;
      const code = String(s.indicatorCode || '').trim().toLowerCase();
      if (code) counts[code] = (counts[code] || 0) + 1;
    }
    return counts;
  }

  async function getIndicatorSessionCount(userId, canonicalIndicatorCode) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    if (!code) return 0;
    if (pg && pg.countIndicatorSessions) {
      return pg.countIndicatorSessions(userId, code);
    }
    const list = await getIndicatorSessionList(userId, code);
    return list.length;
  }

  async function clearInactiveIndicatorSessions(userId, canonicalIndicatorCode) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    if (pg && pg.clearIndicatorSessionsForUser) {
      await pg.clearIndicatorSessionsForUser(userId, [code]);
    } else if (Array.isArray(db.indicatorSessions)) {
      const prevLen = db.indicatorSessions.length;
      db.indicatorSessions = db.indicatorSessions.filter(s => !(s.userId === userId && String(s.indicatorCode || '').toLowerCase() === code));
      if (db.indicatorSessions.length !== prevLen) save();
    }
  }

  async function activateIndicatorSession(userId, canonicalIndicatorCode, customerId, maxAllowed, connectionId) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    const ts = now();
    if (pg && pg.activateIndicatorSessionAtomic) {
      return pg.activateIndicatorSessionAtomic({
        userId,
        indicatorCode: code,
        customerId: custId,
        maxAllowed,
        connectionId,
        nowIso: ts,
      });
    }
    return withIndicatorLock(userId, async () => {
      const rows = await getIndicatorSessionList(userId, code);
      const limit = Number.isInteger(maxAllowed) && maxAllowed >= 1 ? maxAllowed : 1;
      const existing = rows.find(r => r.customerId === custId);
      if (existing) {
        existing.lastSeenAt = ts;
        if (connectionId) existing.connectionId = String(connectionId).slice(0, 128);
        save();
        return {
          ok: true,
          alreadyPresent: true,
          limitExceeded: false,
          activeSessions: rows.length,
          allowedActiveSessions: limit,
          session: existing,
        };
      }
      if (rows.length >= limit) {
        return {
          ok: false,
          alreadyPresent: false,
          limitExceeded: true,
          activeSessions: rows.length,
          allowedActiveSessions: limit,
          session: null,
        };
      }
      const nextSid = (db.indicatorSessions.reduce((mx, s) => Math.max(mx, Number(s.id || 0)), 0)) + 1;
      const created = {
        id: nextSid,
        userId,
        indicatorCode: code,
        customerId: custId,
        connectionId: String(connectionId || '').slice(0, 128),
        createdAt: ts,
        lastSeenAt: ts,
      };
      db.indicatorSessions.push(created);
      save();
      return {
        ok: true,
        alreadyPresent: false,
        limitExceeded: false,
        activeSessions: rows.length + 1,
        allowedActiveSessions: limit,
        session: created,
      };
    });
  }

  async function activateAndKillIndicatorSession(userId, canonicalIndicatorCode, customerId, maxAllowed, connectionId) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    const ts = now();
    if (pg && pg.activateKillIndicatorSessionAtomic) {
      return pg.activateKillIndicatorSessionAtomic({
        userId,
        indicatorCode: code,
        customerId: custId,
        maxAllowed,
        connectionId,
        nowIso: ts,
      });
    }
    return withIndicatorLock(userId, async () => {
      const rows = await getIndicatorSessionList(userId, code);
      const limit = Number.isInteger(maxAllowed) && maxAllowed >= 1 ? maxAllowed : 1;
      const existing = rows.find(r => r.customerId === custId);
      if (existing) {
        existing.lastSeenAt = ts;
        if (connectionId) existing.connectionId = String(connectionId).slice(0, 128);
        save();
        return {
          ok: true,
          alreadyPresent: true,
          killedSession: null,
          killedSessions: [],
          activeSessions: rows.length,
          allowedActiveSessions: limit,
          session: existing,
        };
      }
      const killedSessions = [];
      let remaining = rows.length;
      while (remaining >= limit && rows.length > 0) {
        const victim = rows.shift();
        const idx = db.indicatorSessions.indexOf(victim);
        if (idx >= 0) db.indicatorSessions.splice(idx, 1);
        killedSessions.push(victim);
        remaining--;
      }
      const nextSid = (db.indicatorSessions.reduce((mx, s) => Math.max(mx, Number(s.id || 0)), 0)) + 1;
      const created = {
        id: nextSid,
        userId,
        indicatorCode: code,
        customerId: custId,
        connectionId: String(connectionId || '').slice(0, 128),
        createdAt: ts,
        lastSeenAt: ts,
      };
      db.indicatorSessions.push(created);
      save();
      return {
        ok: true,
        alreadyPresent: false,
        killedSession: killedSessions[0] || null,
        killedSessions,
        activeSessions: remaining + 1,
        allowedActiveSessions: limit,
        session: created,
      };
    });
  }

  /**
   * Release a single indicator session scoped strictly to the owning userId.
   */
  async function deactivateIndicatorSession(userId, canonicalIndicatorCode, customerId) {
    const code = String(canonicalIndicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    if (pg && pg.deactivateIndicatorSessionAtomic) {
      return pg.deactivateIndicatorSessionAtomic({
        userId,
        indicatorCode: code,
        customerId: custId,
      });
    }
    return withIndicatorLock(userId, async () => {
      const list = Array.isArray(db.indicatorSessions) ? db.indicatorSessions : [];
      const idx = list.findIndex(s =>
        s.userId === userId &&
        String(s.indicatorCode || '').trim().toLowerCase() === code &&
        String(s.customerId || '').trim() === custId
      );
      let removed = false;
      if (idx >= 0) {
        list.splice(idx, 1);
        save();
        removed = true;
      }
      const remaining = await getIndicatorSessionList(userId, code);
      return {
        ok: true,
        removed,
        activeSessions: remaining.length,
      };
    });
  }

  let cleanupSweepPromise = null;
  /**
   * Prune indicator_sessions rows whose owning user holds zero active subscriptions
   * for that indicator (paid/refund_requested within active dates). Never enforces idle expiry.
   */
  async function cleanupInactiveIndicatorSessions(nowDate = new Date()) {
    if (cleanupSweepPromise) return cleanupSweepPromise;
    cleanupSweepPromise = (async () => {
      let pairs = [];
      if (pg && pg.listIndicatorSessionPairs) {
        pairs = await pg.listIndicatorSessionPairs();
      } else {
        const seen = new Set();
        for (const s of db.indicatorSessions || []) {
          if (s.userId == null) continue;
          const code = String(s.indicatorCode || '').trim().toLowerCase();
          if (!code) continue;
          const k = `${s.userId}|${code}`;
          if (seen.has(k)) continue;
          seen.add(k);
          pairs.push({ userId: s.userId, indicatorCode: code });
        }
      }
      if (!pairs.length) return { cleaned: 0, clearedPairs: [] };

      const [orders, users] = await Promise.all([
        pg ? pg.listOrders() : Promise.resolve(db.orders || []),
        pg ? pg.listUsers() : Promise.resolve(db.users || []),
      ]);
      const emailByUserId = new Map();
      for (const u of users || []) {
        if (u && u.id != null && u.email) emailByUserId.set(u.id, String(u.email).trim().toLowerCase());
      }

      let cleaned = 0;
      const clearedPairs = [];
      for (const pair of pairs) {
        const userEmail = emailByUserId.get(pair.userId) || '';
        const hasActive = (orders || []).some(o => {
          if (!o || (o.status !== 'paid' && o.status !== 'refund_requested')) return false;
          const sameUser = o.userId === pair.userId || (userEmail && o.email && String(o.email).trim().toLowerCase() === userEmail);
          if (!sameUser) return false;
          return (Array.isArray(o.items) ? o.items : []).some(it => {
            if (!it) return false;
            const p = byId(it.id) || null;
            const code = subscriptionMod.resolveIndicatorIdentifier(p, it).toLowerCase();
            if (code !== pair.indicatorCode) return false;
            return subscriptionMod.isSubscriptionActive(
              o.status,
              it.subscriptionFromDate || o.subscriptionFromDate || null,
              it.subscriptionToDate || o.subscriptionToDate || null,
              nowDate
            );
          });
        });
        if (hasActive) continue;

        if (pg && pg.clearIndicatorSessionsForUser) {
          cleaned += await pg.clearIndicatorSessionsForUser(pair.userId, [pair.indicatorCode]);
        } else if (Array.isArray(db.indicatorSessions)) {
          const prevLen = db.indicatorSessions.length;
          db.indicatorSessions = db.indicatorSessions.filter(s =>
            !(s.userId === pair.userId && String(s.indicatorCode || '').trim().toLowerCase() === pair.indicatorCode)
          );
          const diff = prevLen - db.indicatorSessions.length;
          if (diff > 0) { cleaned += diff; save(); }
        }
        clearedPairs.push(pair);
      }
      return { cleaned, clearedPairs };
    })().finally(() => { cleanupSweepPromise = null; });
    return cleanupSweepPromise;
  }
  app._cleanupInactiveIndicatorSessions = cleanupInactiveIndicatorSessions;

  // ---- 1. Customer Password Login (x-www-form-urlencoded username + password; no login session check) ----
  app.post('/api/auth/login', parseFormOrJson, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const b = req.body || {};
      const loginEmail = String(b.username != null ? b.username : (b.login != null ? b.login : (b.email || ''))).trim().toLowerCase();
      const password = typeof b.password === 'string' ? b.password : '';
      if (limited('clogin_ip:' + req.ip, 30)) return err(res, 429, 'Too many login attempts. Please wait and try again.');
      if (!loginEmail || !password) return err(res, 400, 'Username email and password are required.');
      if (limited('clogin_acct:' + loginEmail, 20)) return err(res, 429, 'Too many login attempts for this account. Please wait and try again.');

      const rec = await findUserAuthByEmail(loginEmail);
      if (!rec || !rec.passwordHash) return err(res, 401, 'Invalid username or password.');
      const valid = await verifyPassword(password, rec.passwordHash);
      if (!valid) return err(res, 401, 'Invalid username or password.');

      // Login issues Bearer + refresh tokens without checking/limiting active indicator sessions
      const issued = await createSessionForUser({
        user: rec.user,
        userAgent: req.get('user-agent'),
        ip: req.get('cf-connecting-ip') || req.ip,
        maxAllowed: null,
      });

      res.json({
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        tokenType: issued.tokenType,
        expiresIn: issued.expiresIn,
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 1b. Google OAuth Login (Browser OAuth ID Token or Code -> Bearer + Refresh Tokens) ----
  app.get('/api/auth/google-login/url', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const clientId = typeof ctx.GCLIENT === 'function' ? ctx.GCLIENT() : String(process.env.GOOGLE_CLIENT_ID || '');
    if (!clientId) return err(res, 404, 'Google sign-in is not set up on this site.');
    const redirectUri = String((req.query && (req.query.redirectUri || req.query.redirect_uri)) || '').trim();
    const state = String((req.query && req.query.state) || crypto.randomBytes(16).toString('hex')).trim();
    const codeChallenge = String((req.query && (req.query.codeChallenge || req.query.code_challenge)) || '').trim();
    const authBase = String(process.env.GOOGLE_OAUTH_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth');
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'offline',
      prompt: 'select_account',
    });
    if (redirectUri) params.set('redirect_uri', redirectUri);
    if (codeChallenge) {
      params.set('code_challenge', codeChallenge);
      params.set('code_challenge_method', 'S256');
    }
    res.json({
      clientId,
      state,
      authUrl: `${authBase}?${params.toString()}`,
    });
  });

  app.post('/api/auth/google-login', parseFormOrJson, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const clientId = typeof ctx.GCLIENT === 'function' ? ctx.GCLIENT() : String(process.env.GOOGLE_CLIENT_ID || '');
      if (!clientId) return err(res, 404, 'Google sign-in is not set up on this site.');
      if (limited('glogin_ip:' + req.ip, 30)) return err(res, 429, 'Too many attempts. Please try again later.');

      const b = req.body || {};
      let idToken = fieldOf(b, ['credential', 'idToken', 'id_token']);
      const code = fieldOf(b, ['code']);
      if (!idToken && code) {
        const redirectUri = fieldOf(b, ['redirectUri', 'redirect_uri']);
        const codeVerifier = fieldOf(b, ['codeVerifier', 'code_verifier']);
        if (!redirectUri) return err(res, 400, 'redirectUri is required when exchanging a Google authorization code.');
        const tokenParams = new URLSearchParams({
          code,
          client_id: clientId,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        });
        if (process.env.GOOGLE_CLIENT_SECRET) tokenParams.set('client_secret', String(process.env.GOOGLE_CLIENT_SECRET).trim());
        if (codeVerifier) tokenParams.set('code_verifier', codeVerifier);
        const tokenUrl = String(process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token');
        const tokRes = await fetch(tokenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: tokenParams.toString(),
          signal: AbortSignal.timeout(8000),
        });
        const tokJson = await tokRes.json().catch(() => null);
        if (!tokRes.ok || !tokJson || !tokJson.id_token) {
          return err(res, 401, 'Google authorization code exchange failed.');
        }
        idToken = String(tokJson.id_token);
      }

      if (!idToken) {
        return err(res, 400, 'Google OAuth credential/idToken or authorization code is required.');
      }

      let googlePayload;
      try {
        googlePayload = await verifyGoogleIdTokenLocal(idToken);
      } catch {
        return err(res, 401, 'Google OAuth authentication could not be verified.');
      }

      const user = await upsertGoogleCustomer(googlePayload);
      const issued = await createSessionForUser({
        user,
        userAgent: req.get('user-agent'),
        ip: req.get('cf-connecting-ip') || req.ip,
        maxAllowed: null,
      });

      res.json({
        accessToken: issued.accessToken,
        refreshToken: issued.refreshToken,
        tokenType: issued.tokenType,
        expiresIn: issued.expiresIn,
        user: {
          id: user.id,
          name: user.name || '',
          email: user.email || '',
          picture: user.picture || '',
        },
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 2. Password Setup for Existing Google Sign-In Customers (or Bearer password change) ----
  app.post('/api/auth/set-password', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const b = req.body || {};
      let authedUser = await resolveCurrentUser(req);
      let fromBearer = false;
      if (!authedUser) {
        const bearer = await resolveBearerCustomer(req);
        if (bearer) {
          authedUser = bearer.user;
          fromBearer = true;
        }
      }
      if (!authedUser) return err(res, 401, 'Please sign in with Google or a valid Bearer access token first.');
      if (limited('csetpw:' + authedUser.id, 15)) return err(res, 429, 'Too many password updates. Please try again later.');

      const password = typeof b.password === 'string' ? b.password : '';
      if (password.length < 8 || password.length > 128) {
        return err(res, 400, 'Password must be between 8 and 128 characters.');
      }
      if (b.confirmPassword !== undefined && b.confirmPassword !== password) {
        return err(res, 400, 'Password and confirmation do not match.');
      }

      const rec = await findUserAuthById(authedUser.id);
      if (!rec) return err(res, 404, 'Customer account not found.');
      if (rec.passwordHash) {
        const curPw = typeof b.currentPassword === 'string' ? b.currentPassword : '';
        if (!curPw) return err(res, 400, 'Current password is required to change an existing password.');
        const okCur = await verifyPassword(curPw, rec.passwordHash);
        if (!okCur) return err(res, 401, 'Current password is incorrect.');
      }

      const newHash = await hashPassword(password);
      await updateUserPassword(authedUser.id, newHash);
      res.json({ ok: true, hasPassword: true, method: fromBearer ? 'bearer' : 'google_session' });
    } catch (e) {
      next(e);
    }
  });

  // ---- 3. Refresh Token Rotation ----
  app.post('/api/auth/refresh', parseFormOrJson, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (limited('crefresh:' + req.ip, 60)) return err(res, 429, 'Too many refresh attempts. Try again later.');
      const body = req.body || {};
      const parsed = parseRefreshToken(body.refreshToken != null ? body.refreshToken : body.refresh_token);
      if (!parsed.validFormat) return err(res, 401, 'Invalid or expired refresh token.');

      const prevHash = sha(parsed.raw);
      const nextJti = crypto.randomBytes(16).toString('hex');
      const ttlAccess = accessTtlSec();
      const ttlRefresh = refreshTtlSec();
      const nowMs = Date.now();
      const usedAt = new Date(nowMs).toISOString();
      const nextAccessExpiresAt = new Date(nowMs + ttlAccess * 1000).toISOString();
      const nextRefreshExpiresAt = new Date(nowMs + ttlRefresh * 1000).toISOString();
      const nextRefreshToken = 'tws_cr_' + parsed.sessionId + '.' + crypto.randomBytes(32).toString('hex');
      const nextRefreshHash = sha(nextRefreshToken);

      let userId = null;
      if (pg) {
        const rot = await pg.rotateCustomerSession({
          sessionId: parsed.sessionId,
          prevRefreshHash: prevHash,
          nextRefreshHash,
          nextAccessJti: nextJti,
          nextAccessExpiresAt,
          nextRefreshExpiresAt,
          usedAt,
        });
        if (!rot.ok) {
          return err(res, 401, rot.reason === 'reuse_detected' ? 'Refresh token has already been used or revoked.' : 'Invalid or expired refresh token.');
        }
        userId = rot.session.userId;
      } else {
        const sess = (db.customerSessions || []).find(s => s.id === parsed.sessionId);
        if (!sess || sess.revokedAt || new Date(sess.refreshExpiresAt).getTime() <= nowMs) {
          return err(res, 401, 'Invalid or expired refresh token.');
        }
        if (sess.refreshTokenHash !== prevHash) {
          sess.revokedAt = usedAt;
          save();
          return err(res, 401, 'Refresh token has already been used or revoked.');
        }
        sess.refreshTokenHash = nextRefreshHash;
        sess.accessJti = nextJti;
        sess.accessExpiresAt = nextAccessExpiresAt;
        sess.refreshExpiresAt = nextRefreshExpiresAt;
        sess.lastSeenAt = usedAt;
        save();
        userId = sess.userId;
      }

      const secret = await getAuthSecret();
      const expSec = Math.floor(nowMs / 1000) + ttlAccess;
      const accessToken = signAccessToken({
        typ: 'tws_customer_access',
        sub: userId,
        sid: parsed.sessionId,
        jti: nextJti,
        iat: Math.floor(nowMs / 1000),
        exp: expSec,
      }, secret);

      res.json({
        accessToken,
        refreshToken: nextRefreshToken,
        tokenType: 'Bearer',
        expiresIn: ttlAccess,
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 4. Token Logout (Session Revocation) ----
  app.post('/api/auth/token-logout', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const b = req.body || {};
      const bearer = await resolveBearerCustomer(req);
      const parsed = b.refreshToken ? parseRefreshToken(b.refreshToken) : { validFormat: false };

      let targetSessionId = bearer ? bearer.session.id : null;
      let targetRefreshHash = null;

      if (!targetSessionId && parsed.validFormat) {
        const candidateHash = sha(parsed.raw);
        let sess = null;
        if (pg) sess = await pg.getCustomerSessionById(parsed.sessionId);
        else sess = (db.customerSessions || []).find(s => s.id === parsed.sessionId) || null;
        if (sess && sess.refreshTokenHash === candidateHash && !sess.revokedAt) {
          targetSessionId = sess.id;
          targetRefreshHash = candidateHash;
        }
      }

      if (!targetSessionId && !targetRefreshHash) {
        return err(res, 401, 'Unauthorized. Provide an active Bearer accessToken or refreshToken.');
      }

      const revokedAt = now();
      if (pg) {
        await pg.revokeCustomerSession({ sessionId: targetSessionId, refreshHash: targetRefreshHash, revokedAt });
      } else {
        const sess = (db.customerSessions || []).find(s => (targetSessionId && s.id === targetSessionId) || (targetRefreshHash && s.refreshTokenHash === targetRefreshHash));
        if (sess && !sess.revokedAt) {
          sess.revokedAt = revokedAt;
          save();
        }
      }
      res.json({ ok: true });
    } catch (e) {
      next(e);
    }
  });

  // ---- 5. Customer Information ----
  app.get('/api/user-information', authenticateCustomer, (req, res) => {
    const { user, hasPassword } = req.customerAuth;
    res.json({
      id: user.id,
      name: user.name || '',
      email: user.email || '',
      picture: user.picture || '',
      hasPassword: Boolean(hasPassword || user.hasPassword),
      createdAt: user.created_at || null,
      lastLogin: user.last_login || null,
    });
  });

  // ---- 6. Purchased Indicators List ----
  app.get('/api/indicators', authenticateCustomer, async (req, res, next) => {
    try {
      const { user } = req.customerAuth;
      const [orders, sessionCountsByIndicator] = await Promise.all([
        loadCustomerOrders(user),
        getIndicatorSessionCountsByUser(user.id),
      ]);
      const indicators = buildUserIndicators(orders, sessionCountsByIndicator);
      res.json(indicators.map(item => ({
        indicator: item.indicator,
        productId: item.productId,
        alias: item.alias,
        name: item.name,
        ActiveTill: item.ActiveTill,
        isActive: item.isActive,
        activeSessions: item.isActive ? item.activeSessions : 0,
        allowedActiveSessions: item.allowedActiveSessions,
        subscription_from_date: item.subscription_from_date,
        subscription_to_date: item.subscription_to_date,
      })));
    } catch (e) {
      next(e);
    }
  });

  // ---- 7. Individual Purchased Indicator ----
  app.get('/api/indicator', authenticateCustomer, async (req, res, next) => {
    try {
      const query = String((req.query && req.query.indicator) || '').trim();
      if (!query) return err(res, 400, 'Missing indicator parameter.');

      const { user } = req.customerAuth;
      const orders = await loadCustomerOrders(user);
      const indicators = buildUserIndicators(orders, 0);
      const found = indicators.find(item => subscriptionMod.matchesIndicatorQuery(query, item._product, item._item) || item.indicator.toLowerCase() === query.toLowerCase());
      if (!found) {
        return err(res, 403, 'You do not own an active or purchased subscription for this indicator.');
      }

      const activeIndicatorSessions = found.isActive
        ? await getIndicatorSessionCount(user.id, found.indicator.toLowerCase())
        : 0;

      res.json({
        indicator: found.indicator,
        productId: found.productId,
        alias: found.alias,
        name: found.name,
        subscription_from_date: found.subscription_from_date,
        subscription_to_date: found.subscription_to_date,
        ActiveTill: found.ActiveTill,
        isActive: found.isActive,
        activeSessions: activeIndicatorSessions,
        allowedActiveSessions: found.allowedActiveSessions,
        paymentStatus: found.paymentStatus,
        accessStatus: found.accessStatus,
        quantity: found.quantity,
        orderId: found.orderId,
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 8. Active Sessions for Owned Indicator ----
  app.get('/api/getactivesessions', authenticateCustomer, async (req, res, next) => {
    try {
      const indicatorName = fieldOf(req.query, ['indicator-name', 'indicatorName', 'indicator']);
      const { user } = req.customerAuth;
      const { missingParam, found } = await resolveOwnedIndicator(user, indicatorName);
      if (missingParam) return err(res, 400, 'Missing indicator-name parameter.');
      if (!found) return err(res, 403, 'You do not own an active or purchased subscription for this indicator.');

      const canonicalCode = found.indicator.toLowerCase();
      if (!found.isActive) {
        await clearInactiveIndicatorSessions(user.id, canonicalCode);
        return res.json({
          indicator: found.indicator,
          activeSessions: 0,
          allowedActiveSessions: found.allowedActiveSessions,
          isActive: false,
          accessStatus: found.accessStatus,
          customers: [],
        });
      }

      const activeList = await getIndicatorSessionList(user.id, canonicalCode);
      res.json({
        indicator: found.indicator,
        activeSessions: activeList.length,
        allowedActiveSessions: found.allowedActiveSessions,
        isActive: true,
        accessStatus: found.accessStatus,
        customers: activeList.map(s => s.customerId),
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 9. Activate Session (Add Customer ID or Allow Existing, Within Limit) ----
  app.post('/api/activate-session', authenticateCustomer, parseFormOrJson, async (req, res, next) => {
    try {
      const b = req.body || {};
      const indicatorName = fieldOf(b, ['indicator-name', 'indicatorName', 'indicator']) || fieldOf(req.query, ['indicator-name', 'indicatorName', 'indicator']);
      const customerId = fieldOf(b, ['customer-id', 'customerId']) || fieldOf(req.query, ['customer-id', 'customerId']);
      const connectionId = fieldOf(b, ['connection-id', 'connectionId']);
      if (!indicatorName) return err(res, 400, 'indicator-name is required.');
      if (!customerId || customerId.length > 128) return err(res, 400, 'Valid customer-id is required.');

      const { user } = req.customerAuth;
      const { found } = await resolveOwnedIndicator(user, indicatorName);
      if (!found) return err(res, 403, 'You do not own a subscription for this indicator.');
      if (!found.isActive) {
        const msg = found.accessStatus === 'pending'
          ? 'Subscription is pending activation and cannot activate sessions yet.'
          : `Subscription is ${found.accessStatus || 'inactive'} and cannot activate sessions.`;
        return res.status(403).json({ error: msg, code: 'SUBSCRIPTION_INACTIVE', accessStatus: found.accessStatus });
      }

      const out = await activateIndicatorSession(
        user.id,
        found.indicator.toLowerCase(),
        customerId,
        found.allowedActiveSessions,
        connectionId
      );
      if (out.limitExceeded) {
        return res.status(409).json({
          error: 'Active session limit reached for this indicator. Close an existing session or call /api/activate-kill-session.',
          code: 'SESSION_LIMIT_EXCEEDED',
          indicator: found.indicator,
          activeSessions: out.activeSessions,
          allowedActiveSessions: out.allowedActiveSessions,
        });
      }

      res.json({
        ok: true,
        alreadyPresent: out.alreadyPresent,
        indicator: found.indicator,
        customerId,
        activeSessions: out.activeSessions,
        allowedActiveSessions: out.allowedActiveSessions,
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 10. Activate & Kill First Session Atomically via SignalR hubContext ----
  app.post('/api/activate-kill-session', authenticateCustomer, parseFormOrJson, async (req, res, next) => {
    try {
      const b = req.body || {};
      const indicatorName = fieldOf(b, ['indicator-name', 'indicatorName', 'indicator']) || fieldOf(req.query, ['indicator-name', 'indicatorName', 'indicator']);
      const customerId = fieldOf(b, ['customer-id', 'customerId']) || fieldOf(req.query, ['customer-id', 'customerId']);
      const connectionId = fieldOf(b, ['connection-id', 'connectionId']);
      if (!indicatorName) return err(res, 400, 'indicator-name is required.');
      if (!customerId || customerId.length > 128) return err(res, 400, 'Valid customer-id is required.');

      const { user } = req.customerAuth;
      const { found } = await resolveOwnedIndicator(user, indicatorName);
      if (!found) return err(res, 403, 'You do not own a subscription for this indicator.');
      if (!found.isActive) {
        const msg = found.accessStatus === 'pending'
          ? 'Subscription is pending activation and cannot activate sessions yet.'
          : `Subscription is ${found.accessStatus || 'inactive'} and cannot activate sessions.`;
        return res.status(403).json({ error: msg, code: 'SUBSCRIPTION_INACTIVE', accessStatus: found.accessStatus });
      }

      const out = await activateAndKillIndicatorSession(
        user.id,
        found.indicator.toLowerCase(),
        customerId,
        found.allowedActiveSessions,
        connectionId
      );

      let signalrNotified = false;
      const killedList = Array.isArray(out.killedSessions) && out.killedSessions.length
        ? out.killedSessions
        : (out.killedSession ? [out.killedSession] : []);
      if (killedList.length && hubContext && typeof hubContext.notifySessionKilled === 'function') {
        for (const victim of killedList) {
          await hubContext.notifySessionKilled({
            userId: user.id,
            indicator: found.indicator,
            killedCustomerId: victim.customerId,
            killedConnectionId: victim.connectionId || '',
            newCustomerId: customerId,
            reason: 'replaced_by_new_session',
          }).catch(() => { });
        }
        signalrNotified = true;
      }

      res.json({
        ok: true,
        alreadyPresent: out.alreadyPresent,
        indicator: found.indicator,
        customerId,
        killedCustomerId: out.killedSession ? out.killedSession.customerId : null,
        signalrNotified,
        activeSessions: out.activeSessions,
        allowedActiveSessions: out.allowedActiveSessions,
      });
    } catch (e) {
      next(e);
    }
  });

  // ---- 11. Deactivate Session (Graceful Release Scoped to Authenticated Customer) ----
  app.post('/api/deactivate-session', authenticateCustomer, parseFormOrJson, async (req, res, next) => {
    try {
      const b = req.body || {};
      const indicatorName = fieldOf(b, ['indicator-name', 'indicatorName', 'indicator']) || fieldOf(req.query, ['indicator-name', 'indicatorName', 'indicator']);
      const customerId = fieldOf(b, ['customer-id', 'customerId']) || fieldOf(req.query, ['customer-id', 'customerId']);
      if (!indicatorName) return err(res, 400, 'indicator-name is required.');
      if (!customerId || customerId.length > 128) return err(res, 400, 'Valid customer-id is required.');

      const { user } = req.customerAuth;
      const { found } = await resolveOwnedIndicator(user, indicatorName);
      if (!found) return err(res, 403, 'You do not own a subscription for this indicator.');

      const out = await deactivateIndicatorSession(user.id, found.indicator.toLowerCase(), customerId);
      res.json({
        ok: true,
        removed: Boolean(out.removed),
        indicator: found.indicator,
        customerId,
        activeSessions: out.activeSessions,
        allowedActiveSessions: found.allowedActiveSessions,
      });
    } catch (e) {
      next(e);
    }
  });
};
