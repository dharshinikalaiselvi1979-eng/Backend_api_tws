'use strict';
/**
 * Customer Authentication, Session Tracking, and Co-Developer Indicator APIs.
 *
 * Completely separate from Partner API keys (tws_live_ / tws_demo_) and Admin/Nathan tokens:
 * - POST /api/auth/login          (email + password -> short-lived Bearer accessToken + rotating refreshToken)
 * - POST /api/auth/set-password   (allows Google Sign-In or Bearer-authenticated customers to set a password)
 * - POST /api/auth/refresh        (rotates refreshToken cleanly; revokes session on token reuse)
 * - POST /api/auth/token-logout   (revokes active customer session, freeing a concurrent session slot)
 * - GET  /api/user-information    (Bearer accessToken -> authenticated customer's profile)
 * - GET  /api/indicators          (Bearer accessToken -> array of purchased indicators with expiry & sessions)
 * - GET  /api/indicator           (Bearer accessToken -> single owned indicator detail by ?indicator=...)
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const subscriptionMod = require('./subscription');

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
  const { DATA, err, db, save, byId, limited, sha, now, pg, resolveCurrentUser, processDueActivations } = ctx;

  if (!Array.isArray(db.customerSessions)) db.customerSessions = [];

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
  function buildUserIndicators(orders, activeSessionsCount, nowDate = new Date()) {
    const byKey = new Map();
    const sorted = orders.slice().sort((a, b) => Number(a.id) - Number(b.id));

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

        const candidate = {
          indicator: indicatorCode,
          productId: (p && p.id) || it.id,
          alias: (p && p.alias) || null,
          name: (p && p.name) || it.name || indicatorCode,
          ActiveTill: activeTill,
          isActive: active,
          activeSessions: activeSessionsCount,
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
      const limit = Number.isInteger(maxAllowed) && maxAllowed >= 1 ? maxAllowed : 1;
      if (activeCount >= limit) {
        return { limitExceeded: true, activeSessions: activeCount, allowedActiveSessions: limit };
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

  // ---- 1. Customer Password Login ----
  app.post('/api/auth/login', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      const b = req.body || {};
      const loginEmail = String(b.login != null ? b.login : (b.email || '')).trim().toLowerCase();
      const password = typeof b.password === 'string' ? b.password : '';
      if (limited('clogin_ip:' + req.ip, 30)) return err(res, 429, 'Too many login attempts. Please wait and try again.');
      if (!loginEmail || !password) return err(res, 400, 'Login email and password are required.');
      if (limited('clogin_acct:' + loginEmail, 20)) return err(res, 429, 'Too many login attempts for this account. Please wait and try again.');

      const rec = await findUserAuthByEmail(loginEmail);
      if (!rec || !rec.passwordHash) return err(res, 401, 'Invalid login or password.');
      const valid = await verifyPassword(password, rec.passwordHash);
      if (!valid) return err(res, 401, 'Invalid login or password.');

      const orders = await loadCustomerOrders(rec.user);
      const inds = buildUserIndicators(orders, 0);
      const maxAllowed = maxAllowedSessionsForUser(inds);

      const issued = await createSessionForUser({
        user: rec.user,
        userAgent: req.get('user-agent'),
        ip: req.get('cf-connecting-ip') || req.ip,
        maxAllowed,
      });
      if (issued.limitExceeded) {
        return res.status(403).json({
          error: 'Active session limit reached. Log out from an active session before signing in again.',
          code: 'SESSION_LIMIT_EXCEEDED',
          activeSessions: issued.activeSessions,
          allowedActiveSessions: issued.allowedActiveSessions,
        });
      }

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
  app.post('/api/auth/refresh', async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (limited('crefresh:' + req.ip, 60)) return err(res, 429, 'Too many refresh attempts. Try again later.');
      const parsed = parseRefreshToken((req.body || {}).refreshToken);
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
      const [orders, activeSessionsCount] = await Promise.all([
        loadCustomerOrders(user),
        countActiveSessionsForUser(user.id),
      ]);
      const indicators = buildUserIndicators(orders, activeSessionsCount);
      res.json(indicators.map(item => ({
        indicator: item.indicator,
        productId: item.productId,
        alias: item.alias,
        name: item.name,
        ActiveTill: item.ActiveTill,
        isActive: item.isActive,
        activeSessions: item.activeSessions,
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
      const [orders, activeSessionsCount] = await Promise.all([
        loadCustomerOrders(user),
        countActiveSessionsForUser(user.id),
      ]);
      const indicators = buildUserIndicators(orders, activeSessionsCount);
      const found = indicators.find(item => subscriptionMod.matchesIndicatorQuery(query, item._product, item._item) || item.indicator.toLowerCase() === query.toLowerCase());
      if (!found) {
        return err(res, 403, 'You do not own an active or purchased subscription for this indicator.');
      }

      res.json({
        indicator: found.indicator,
        productId: found.productId,
        alias: found.alias,
        name: found.name,
        subscription_from_date: found.subscription_from_date,
        subscription_to_date: found.subscription_to_date,
        ActiveTill: found.ActiveTill,
        isActive: found.isActive,
        activeSessions: found.activeSessions,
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
};
