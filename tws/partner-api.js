'use strict';
// Independent, read-only Partner API for external co-developer access.
// - Stores only SHA-256 key hashes in DATA_DIR/partner-keys.json (isolated per environment: data/ vs data-test/).
// - Enforces read-only HTTP methods, strict field allow-lists, per-key rate limiting, and audit logging.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const subscriptionMod = require('./subscription');

const MAX_AUDIT_ENTRIES = 500;

module.exports = function registerPartnerApi(app, ctx) {
  const { DATA, ENV_PATH, sh, admin, err, db, byId, needsTsId, limited, sha, now, products, pg, processDueActivations } = ctx;
  const isDemoEnv = Boolean(sh && sh.isTestEnvPath && sh.isTestEnvPath(ENV_PATH));
  const envName = isDemoEnv ? 'demo' : 'production';
  const expectedPrefix = isDemoEnv ? 'tws_demo_' : 'tws_live_';

  const KEYS_FILE = path.join(DATA, 'partner-keys.json');
  const AUDIT_FILE = path.join(DATA, 'partner-audit.json');

  function readJsonFile(file, fallback) {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function writeJsonAtomic(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
    fs.renameSync(file + '.tmp', file);
  }

  function loadKeys() {
    const d = readJsonFile(KEYS_FILE, { keys: [] });
    return Array.isArray(d.keys) ? d.keys : [];
  }

  function saveKeys(keys) {
    writeJsonAtomic(KEYS_FILE, { keys });
  }

  function appendAudit(entry) {
    if (pg) {
      pg.appendPartnerAudit(Object.assign({ _nonce: crypto.randomBytes(6).toString('hex') }, entry)).catch(() => { });
      return;
    }
    try {
      const d = readJsonFile(AUDIT_FILE, { logs: [] });
      const logs = Array.isArray(d.logs) ? d.logs : [];
      logs.push(entry);
      writeJsonAtomic(AUDIT_FILE, { logs: logs.slice(-MAX_AUDIT_ENTRIES) });
    } catch { }
  }

  function sanitizeKeySummary(k) {
    return {
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      environment: k.environment,
      scope: 'read-only',
      active: !!k.active,
      revoked: !!k.revoked,
      created_at: k.created_at,
      revoked_at: k.revoked_at || null,
      last_used_at: k.last_used_at || null,
      request_count: Number(k.request_count || 0),
    };
  }

  function safeHexEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || a.length === 0) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
    } catch {
      return false;
    }
  }

  function extractApiKey(req) {
    const auth = String(req.get('authorization') || '').trim();
    if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
    return '';
  }

  function isLocalRequest(req) {
    const rawHost = String(req.get('x-forwarded-host') || req.get('host') || req.hostname || '').split(',')[0].trim();
    const hostNoPort = rawHost.replace(/:\d+$/, '').toLowerCase();
    return hostNoPort === 'localhost' || hostNoPort === '127.0.0.1' || hostNoPort === '[::1]' || hostNoPort === '::1';
  }

  function isHttpsRequest(req) {
    if (req.secure) return true;
    const proto = String(req.get('x-forwarded-proto') || '').split(',')[0].trim().toLowerCase();
    return proto === 'https';
  }

  function rateLimitMax() {
    const n = Number(process.env.PARTNER_RATE_LIMIT_PER_HOUR);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 120;
  }

  async function authenticatePartner(req, res, next) {
    try {
      const rawKey = extractApiKey(req);
      const clientIp = String(req.get('cf-connecting-ip') || req.ip || '').slice(0, 64);
      const logAttempt = (status, keyRec, reason) => appendAudit({
        at: now(),
        env: envName,
        keyId: keyRec ? keyRec.id : null,
        keyPrefix: keyRec ? keyRec.prefix : (rawKey ? rawKey.slice(0, 13) + '...' : ''),
        method: req.method,
        path: req.path,
        status,
        reason: reason || '',
        ip: clientIp,
      });

      if (!rawKey) {
        logAttempt(401, null, 'missing_key');
        return err(res, 401, 'Missing partner API key. Provide Authorization: Bearer <API_KEY>.');
      }

      if (envName === 'production' && !isLocalRequest(req) && !isHttpsRequest(req)) {
        logAttempt(403, null, 'https_required');
        return err(res, 403, 'HTTPS is required for external Partner API access.');
      }

      if (rawKey.startsWith('tws_live_') && envName !== 'production') {
        logAttempt(403, null, 'wrong_environment_live_on_demo');
        return err(res, 403, 'Production API keys cannot access the isolated demo environment.');
      }
      if (rawKey.startsWith('tws_demo_') && envName !== 'demo') {
        logAttempt(403, null, 'wrong_environment_demo_on_production');
        return err(res, 403, 'Demo API keys cannot access production customer records.');
      }

      const incomingHash = sha(rawKey);
      let matched = null;
      let keys = null;
      if (pg) {
        const candidate = await pg.findPartnerKeyByHash(incomingHash);
        if (candidate && safeHexEqual(incomingHash, candidate.keyHash)) matched = candidate;
      } else {
        keys = loadKeys();
        for (const k of keys) {
          if (safeHexEqual(incomingHash, k.keyHash)) matched = k;
        }
      }

      if (!matched) {
        logAttempt(401, null, 'invalid_key');
        return err(res, 401, 'Invalid partner API key.');
      }
      if (matched.environment !== envName) {
        logAttempt(403, matched, 'environment_mismatch');
        return err(res, 403, 'API key is not valid for this environment.');
      }
      if (matched.revoked) {
        logAttempt(403, matched, 'revoked_key');
        return err(res, 403, 'This partner API key has been revoked.');
      }
      if (!matched.active) {
        logAttempt(403, matched, 'inactive_key');
        return err(res, 403, 'This partner API key is currently deactivated.');
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        logAttempt(405, matched, 'write_not_permitted');
        return err(res, 405, 'Partner API keys are strictly read-only.');
      }

      const max = rateLimitMax();
      if (limited('partner:' + matched.id, max)) {
        logAttempt(429, matched, 'rate_limited');
        return err(res, 429, 'Rate limit exceeded. Try again later.');
      }

      const usedAt = now();
      matched.last_used_at = usedAt;
      matched.request_count = Number(matched.request_count || 0) + 1;
      if (pg) await pg.recordPartnerKeyHit(matched.id, usedAt);
      else saveKeys(keys);
      req.partnerKey = matched;
      res.on('finish', () => logAttempt(res.statusCode, matched, ''));
      next();
    } catch (e) {
      next(e);
    }
  }

  // Strictly allow-listed customer/order projection (never exposes tokens, passwords, secrets, or internal notes).
  function sanitizeOrderRecord(o) {
    const items = Array.isArray(o.items) ? o.items : [];
    const tsReq = needsTsId(o);
    const ts = o.ts || null;
    const verificationStatus = ts ? (ts.status || 'awaiting_id') : (tsReq ? 'awaiting_id' : 'not_required');
    const verifiedAt = ts && ts.status === 'active' ? (ts.verified_at || ts.decided_at || null) : null;
    const nowRef = new Date();
    const hasVerifiedPayment = o.status === 'paid' || o.status === 'refund_requested' || (o.status === 'refunded' && Boolean(o.paid_at));
    const subNorm = subscriptionMod.normalizeOrderSubscriptions(o, nowRef);

    const projectedProducts = items.map((it, idx) => {
      const p = byId(it.id);
      const normItem = subNorm.items[idx] || null;
      const itemSubFrom = hasVerifiedPayment && ((normItem && normItem.subscriptionFromDate) || it.subscriptionFromDate)
        ? ((normItem && normItem.subscriptionFromDate) || it.subscriptionFromDate)
        : null;
      const itemSubTo = hasVerifiedPayment && ((normItem && normItem.subscriptionToDate) || it.subscriptionToDate)
        ? ((normItem && normItem.subscriptionToDate) || it.subscriptionToDate)
        : null;
      return {
        id: it.id,
        name: it.name,
        quantity: it.quantity,
        durationMonths: subscriptionMod.resolveItemDurationMonths(it),
        amountCents: Number.isFinite(it.amountCents) ? it.amountCents : null,
        tradestationRequired: !!(p && p.tradestation),
        category: (p && p.category) || null,
        format: (p && p.format) || null,
        scheduledActivationAt: hasVerifiedPayment ? (normItem && normItem.scheduledActivationAt) || itemSubFrom : null,
        activatedAt: hasVerifiedPayment ? (normItem && normItem.activatedAt) || null : null,
        expiresAt: itemSubTo,
        subscriptionFromDate: itemSubFrom,
        subscriptionToDate: itemSubTo,
        subscriptionStatus: subscriptionMod.getSubscriptionStatus(o.status, itemSubFrom, itemSubTo, nowRef),
        subscriptionActive: subscriptionMod.isSubscriptionActive(o.status, itemSubFrom, itemSubTo, nowRef),
      };
    });

    const itemFroms = projectedProducts.map(x => x.subscriptionFromDate).filter(Boolean).sort();
    const itemTos = projectedProducts.map(x => x.subscriptionToDate).filter(Boolean).sort();
    const subFrom = hasVerifiedPayment
      ? (o.subscriptionFromDate || (ts && ts.subscriptionFromDate) || itemFroms[0] || null)
      : null;
    const subTo = hasVerifiedPayment
      ? (o.subscriptionToDate || (ts && ts.subscriptionToDate) || (itemTos.length ? itemTos[itemTos.length - 1] : null) || null)
      : null;
    const subStatus = subscriptionMod.getSubscriptionStatus(o.status, subFrom, subTo, nowRef);
    const subActive = subscriptionMod.isSubscriptionActive(o.status, subFrom, subTo, nowRef);

    return {
      orderId: o.id,
      customerName: o.customer_name || '',
      customerEmail: o.email || '',
      deliveryEmail: (ts && ts.delivery_email) || null,
      products: projectedProducts,
      payment: {
        status: o.status || 'pending',
        amountCents: Number.isFinite(o.amount) ? o.amount : null,
        currency: 'usd',
        createdAt: o.created_at || null,
        paidAt: o.paid_at || null,
      },
      customerIdVerification: {
        customerId: (ts && ts.id) || null,
        status: verificationStatus,
        submittedAt: (ts && ts.submitted_at) || null,
        verifiedAt,
        decidedAt: (ts && ts.decided_at) || null,
        packSentAt: (ts && ts.pack_sent_at) || null,
        downloadedAt: (ts && ts.downloaded_at) || null,
      },
      subscription: {
        scheduledActivationAt: hasVerifiedPayment ? (subNorm.scheduledActivationAt || subFrom) : null,
        activatedAt: hasVerifiedPayment ? (subNorm.activatedAt || null) : null,
        expiresAt: subTo,
        subscriptionFromDate: subFrom,
        subscriptionToDate: subTo,
        active: subActive,
        status: subStatus,
        timestamps: {
          paidAt: o.paid_at || null,
          scheduledActivationAt: hasVerifiedPayment ? (subNorm.scheduledActivationAt || subFrom) : null,
          activatedAt: hasVerifiedPayment ? (subNorm.activatedAt || null) : null,
          expiresAt: subTo,
          customerIdSubmittedAt: (ts && ts.submitted_at) || null,
          verifiedAt: (ts && ts.verified_at) || null,
          decidedAt: (ts && ts.decided_at) || null,
          packSentAt: (ts && ts.pack_sent_at) || null,
          downloadedAt: (ts && ts.downloaded_at) || null,
        },
      },
    };
  }

  // ---- Admin-only Partner API Key Management ----
  app.get('/api/admin/partner-keys', admin, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store');
      if (pg) {
        const [rawKeys, audit] = await Promise.all([pg.loadPartnerKeys(envName), pg.getPartnerAudit(envName, 50)]);
        return res.json({ environment: envName, keys: rawKeys.map(sanitizeKeySummary), recentLogs: audit });
      }
      const keys = loadKeys().map(sanitizeKeySummary);
      const audit = readJsonFile(AUDIT_FILE, { logs: [] }).logs || [];
      res.json({ environment: envName, keys, recentLogs: audit.slice(-50).reverse() });
    } catch (e) { next(e); }
  });

  app.post('/api/admin/partner-keys', admin, async (req, res, next) => {
    try {
      const label = String((req.body && req.body.label) || '').trim().slice(0, 80);
      if (!label) return err(res, 400, 'Key label is required.');
      const plaintextKey = expectedPrefix + crypto.randomBytes(32).toString('hex');
      const keyHash = sha(plaintextKey);
      const entry = {
        id: 'pk_' + crypto.randomBytes(6).toString('hex'),
        label,
        prefix: plaintextKey.slice(0, expectedPrefix.length + 6) + '...',
        keyHash,
        environment: envName,
        scope: 'read-only',
        active: true,
        revoked: false,
        created_at: now(),
        revoked_at: null,
        last_used_at: null,
        request_count: 0,
      };
      if (pg) {
        await pg.insertPartnerKey(entry);
      } else {
        const keys = loadKeys();
        keys.push(entry);
        saveKeys(keys);
      }
      res.set('Cache-Control', 'no-store');
      res.status(201).json({
        ok: true,
        note: 'Save this plaintext API key now. It is shown only once and cannot be retrieved again.',
        apiKey: plaintextKey,
        key: sanitizeKeySummary(entry),
      });
    } catch (e) { next(e); }
  });

  const setKeyState = (mode) => async (req, res, next) => {
    try {
      if (pg) {
        const out = await pg.updatePartnerKeyState(req.params.id, envName, mode, now());
        if (out.errorCode) return err(res, out.errorCode, out.message);
        return res.json({ ok: true, key: sanitizeKeySummary(out.key) });
      }
      const keys = loadKeys();
      const k = keys.find(x => x.id === req.params.id);
      if (!k) return err(res, 404, 'Partner API key not found.');
      if (mode === 'activate') {
        if (k.revoked) return err(res, 400, 'Revoked keys cannot be re-activated. Generate a new key instead.');
        k.active = true;
      } else if (mode === 'deactivate') {
        k.active = false;
      } else if (mode === 'revoke') {
        k.active = false;
        k.revoked = true;
        k.revoked_at = k.revoked_at || now();
      }
      saveKeys(keys);
      res.json({ ok: true, key: sanitizeKeySummary(k) });
    } catch (e) { next(e); }
  };

  app.post('/api/admin/partner-keys/:id/activate', admin, setKeyState('activate'));
  app.post('/api/admin/partner-keys/:id/deactivate', admin, setKeyState('deactivate'));
  app.post('/api/admin/partner-keys/:id/revoke', admin, setKeyState('revoke'));

  // ---- Co-developer Read-Only Partner API ----
  app.use('/api/partner', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  }, authenticatePartner);

  app.get('/api/partner/customers', async (req, res, next) => {
    try {
      if (processDueActivations) await processDueActivations();
      const q = req.query || {};
      const limit = Math.min(100, Math.max(1, Number(q.limit) || 50));
      const offset = Math.max(0, Number(q.offset) || 0);
      const paymentStatus = String(q.paymentStatus || '').trim().toLowerCase();
      const verificationStatus = String(q.verificationStatus || q.status || '').trim().toLowerCase();
      const customerId = String(q.customerId || '').trim();
      const productId = String(q.productId || '').trim();
      const email = String(q.email || '').trim().toLowerCase();

      const sourceOrders = pg ? await pg.listOrders() : (db.orders || []);
      let rows = sourceOrders.slice().reverse().map(sanitizeOrderRecord);
      if (paymentStatus) rows = rows.filter(r => String(r.payment.status || '').toLowerCase() === paymentStatus);
      if (verificationStatus) rows = rows.filter(r => String(r.customerIdVerification.status || '').toLowerCase() === verificationStatus);
      if (customerId) rows = rows.filter(r => r.customerIdVerification.customerId === customerId);
      if (productId) rows = rows.filter(r => r.products.some(p => p.id === productId));
      if (email) rows = rows.filter(r => String(r.customerEmail || '').toLowerCase() === email);

      const sliced = rows.slice(offset, offset + limit);
      res.json({
        environment: envName,
        total: rows.length,
        count: sliced.length,
        limit,
        offset,
        records: sliced,
      });
    } catch (e) { next(e); }
  });

  app.get('/api/partner/customers/:orderId', async (req, res, next) => {
    try {
      if (processDueActivations) await processDueActivations();
      const idNum = Number(req.params.orderId);
      if (!Number.isInteger(idNum) || idNum <= 0) return err(res, 400, 'Invalid order ID.');
      const ord = pg ? await pg.getOrderById(idNum) : (db.orders || []).find(x => x.id === idNum);
      if (!ord) return err(res, 404, 'Customer order not found.');
      res.json({ environment: envName, record: sanitizeOrderRecord(ord) });
    } catch (e) { next(e); }
  });

  app.get('/api/partner/products', (req, res) => {
    res.json({
      environment: envName,
      count: (products || []).length,
      products: (products || []).map(p => ({
        id: p.id,
        alias: p.alias || null,
        name: p.name,
        tagline: p.tagline || '',
        category: p.category || null,
        format: p.format || null,
        priceUsd: p.price,
        tradestationRequired: !!p.tradestation,
      })),
    });
  });
};
