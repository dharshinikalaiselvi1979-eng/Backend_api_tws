'use strict';
/**
 * Targeted PostgreSQL persistence adapters for Trader WorkStation (TWS).
 *
 * All writes use parameterized, row-level SQL queries and explicit transactions
 * against tws/db.js (never whole-table rewrites and never JSON-file mutations).
 */

const dbMod = require('./db');

function toIso(v) {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
  return String(v);
}

function rowToUser(r) {
  const u = {
    id: r.id,
    googleId: r.google_id || undefined,
    email: r.email,
    name: r.name || '',
    picture: r.picture || '',
    created_at: toIso(r.created_at),
    last_login: toIso(r.last_login),
    welcomed_at: toIso(r.welcomed_at),
    welcome_ok: !!r.welcome_ok,
    hasPassword: Boolean(r.password_hash),
    password_set_at: toIso(r.password_set_at),
  };
  return Object.assign({}, r.extra || {}, u);
}

function rowToCustomerSession(r) {
  return {
    id: r.id,
    userId: r.user_id,
    refreshTokenHash: r.refresh_token_hash,
    accessJti: r.access_jti || '',
    accessExpiresAt: toIso(r.access_expires_at),
    refreshExpiresAt: toIso(r.refresh_expires_at),
    revokedAt: toIso(r.revoked_at),
    userAgent: r.user_agent || '',
    ip: r.ip || '',
    createdAt: toIso(r.created_at),
    lastSeenAt: toIso(r.last_seen_at),
  };
}

function rowToOrder(r) {
  const o = {
    id: r.id,
    session_id: r.session_id,
    token: r.token,
    payment_intent: r.payment_intent || null,
    email: r.email || '',
    customer_name: r.customer_name || '',
    amount: Number(r.amount || 0),
    original_amount: r.original_amount != null ? Number(r.original_amount) : (Number(r.amount || 0) + Number(r.discount || 0)),
    status: r.status || 'pending',
    items: Array.isArray(r.items) ? r.items : [],
    licenses: Array.isArray(r.licenses) ? r.licenses : [],
    code: r.code || '',
    discount: Number(r.discount || 0),
    base: r.base_url || '',
    userId: r.user_id == null ? null : r.user_id,
    refund_reason: r.refund_reason || '',
    admin_note: r.admin_note || '',
    created_at: toIso(r.created_at),
    paid_at: toIso(r.paid_at),
  };
  if (r.card_brand) o.card_brand = r.card_brand;
  if (r.card_last4) o.card_last4 = r.card_last4;
  if (r.receipt_url) o.receipt_url = r.receipt_url;
  if (r.refund_id) o.refund_id = r.refund_id;
  if (r.last_payment_error) o.last_payment_error = r.last_payment_error;
  if (r.downloaded_at) o.downloaded_at = toIso(r.downloaded_at);
  if (r.ts) o.ts = r.ts;
  if (r.refund_request) o.refund_request = r.refund_request;
  if (r.subscription_from_date) o.subscriptionFromDate = toIso(r.subscription_from_date);
  if (r.subscription_to_date) o.subscriptionToDate = toIso(r.subscription_to_date);
  if (r.scheduled_activation_at) o.scheduledActivationAt = toIso(r.scheduled_activation_at);
  if (r.activated_at) o.activatedAt = toIso(r.activated_at);
  return Object.assign({}, r.extra || {}, o);
}

function rowToSession(r) {
  const s = Object.assign({}, r.raw || {}, {
    id: r.id,
    title: r.title || '',
    description: r.description || '',
    durationMin: Number(r.duration_min || 60),
    tz: r.tz || 'UTC',
    joinUrl: r.join_url || '',
    open: r.open !== false,
    cancelled: !!r.cancelled,
    created_at: toIso(r.created_at),
  });
  if (r.start_at) s.start = r.start_at;
  if (r.starts_at) s.startsAt = r.starts_at;
  if (r.ends_at) s.endsAt = r.ends_at;
  if (r.capacity != null) s.capacity = r.capacity;
  if (r.spots != null) s.spots = r.spots;
  if (r.status) s.status = r.status;
  if (r.registration_open != null) s.registrationOpen = r.registration_open;
  if (r.registrations != null) s.registrations = r.registrations;
  if (r.reminded_at) s.reminded_at = toIso(r.reminded_at);
  return s;
}

function rowToPartnerKey(r) {
  return {
    id: r.id,
    label: r.label,
    prefix: r.prefix,
    keyHash: r.key_hash,
    environment: r.environment,
    scope: 'read-only',
    active: !!r.active,
    revoked: !!r.revoked,
    created_at: toIso(r.created_at),
    revoked_at: toIso(r.revoked_at),
    last_used_at: toIso(r.last_used_at),
    request_count: Number(r.request_count || 0),
  };
}

const ORDER_CORE_KEYS = new Set([
  'id', 'session_id', 'token', 'payment_intent', 'userId', 'email', 'customer_name',
  'amount', 'original_amount', 'status', 'code', 'discount', 'base', 'card_brand', 'card_last4',
  'receipt_url', 'refund_id', 'refund_reason', 'admin_note', 'last_payment_error',
  'items', 'licenses', 'ts', 'refund_request', 'scheduledActivationAt', 'activatedAt',
  'subscriptionFromDate', 'subscriptionToDate', 'created_at', 'paid_at', 'downloaded_at',
]);

function extractOrderExtra(o) {
  const extra = {};
  for (const k of Object.keys(o || {})) {
    if (!ORDER_CORE_KEYS.has(k) && o[k] !== undefined) extra[k] = o[k];
  }
  return extra;
}

function createPgStore({ pool = null, directPool = null, env = process.env } = {}) {
  const getRuntime = () => pool || dbMod.getPool('pooled', env);
  const getDirect = () => directPool || dbMod.getPool('direct', env);
  const tx = (fn, opts = {}) => dbMod.withTransaction(fn, { pool: opts.direct ? getDirect() : getRuntime(), env });

  async function initAndSync(seedPosts, minSeq) {
    await dbMod.initSchema(null, env);
    const p = getRuntime();
    if (Array.isArray(seedPosts) && seedPosts.length) {
      const existing = await p.query('SELECT COUNT(*)::INTEGER AS n FROM posts');
      if (existing.rows[0].n === 0) {
        await tx(async (c) => {
          const check = await c.query('SELECT COUNT(*)::INTEGER AS n FROM posts');
          if (check.rows[0].n === 0) {
            for (const post of seedPosts) {
              await c.query(
                `INSERT INTO posts (id, slug, title, category, excerpt, body, image, read_min, published, date)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
                [post.id, post.slug, post.title, post.category || 'Strategy', post.excerpt || '', post.body || '', post.image || '', Number(post.readMin || 1), post.published !== false, post.date || new Date().toISOString()]
              );
            }
          }
        });
      }
    }
    await dbMod.syncSequence(minSeq || 104, getDirect(), env);
  }

  async function hydrateDb(targetDb) {
    const p = getRuntime();
    const [
      ordersRes, usersRes, loginsRes, lookupsRes, codesRes, sessionsRes,
      inboxRes, reviewsRes, notesRes, postsRes, uploadsRes, strategiesRes,
      outboxRes, kbRes, docsRes, chatRes, settingsVal, seqRes, fileKeysRes,
    ] = await Promise.all([
      p.query('SELECT * FROM orders ORDER BY id ASC'),
      p.query('SELECT * FROM users ORDER BY id ASC'),
      p.query('SELECT * FROM logins WHERE expires_at > NOW() ORDER BY created_at ASC'),
      p.query('SELECT * FROM lookups WHERE expires_at > NOW()'),
      p.query('SELECT * FROM discount_codes ORDER BY created_at ASC'),
      p.query('SELECT * FROM sessions ORDER BY id ASC'),
      p.query('SELECT * FROM inbox_messages ORDER BY id ASC'),
      p.query('SELECT * FROM reviews ORDER BY id ASC'),
      p.query('SELECT * FROM notes ORDER BY id ASC'),
      p.query('SELECT * FROM posts ORDER BY id ASC'),
      p.query('SELECT * FROM uploads ORDER BY created_at ASC'),
      p.query('SELECT * FROM strategies ORDER BY id ASC'),
      p.query('SELECT * FROM (SELECT * FROM email_outbox ORDER BY id DESC LIMIT 200) s ORDER BY id ASC'),
      p.query('SELECT * FROM assistant_kb ORDER BY id ASC'),
      p.query('SELECT id, title, name, product_id, buyers_only, chunk_count, chars, created_at FROM assistant_docs ORDER BY id ASC'),
      p.query('SELECT * FROM (SELECT * FROM assistant_chatlog ORDER BY id DESC LIMIT 100) s ORDER BY id ASC'),
      dbMod.getAppState('settings', {}, p, env),
      p.query("SELECT last_value::INTEGER AS val FROM tws_global_seq"),
      p.query('SELECT storage_key FROM stored_files'),
    ]);

    targetDb.seq = seqRes.rows[0] ? seqRes.rows[0].val : 104;
    targetDb.orders = ordersRes.rows.map(rowToOrder);
    targetDb.users = usersRes.rows.map(rowToUser);
    targetDb.logins = loginsRes.rows.map(r => ({ h: r.token_hash, userId: r.user_id, created: toIso(r.created_at), expires: toIso(r.expires_at) }));
    targetDb.lookups = lookupsRes.rows.map(r => ({ token: r.token, email: r.email, expires: toIso(r.expires_at) }));
    targetDb.codes = codesRes.rows.map(r => ({
      code: r.code,
      percent: r.percent,
      active: !!r.active,
      used: Number(r.used || 0),
      max_uses: r.max_uses,
      starts_at: toIso(r.starts_at),
      expires_at: toIso(r.expires_at),
      created_at: toIso(r.created_at),
      updated_at: toIso(r.updated_at),
    }));
    targetDb.sessions = sessionsRes.rows.map(rowToSession);
    targetDb.inbox = inboxRes.rows.map(r => Object.assign({
      id: r.id,
      kind: r.kind,
      name: r.name,
      email: r.email,
      subject: r.subject || '',
      category: r.category || '',
      message: r.message,
      referenceId: r.reference_id || ('SUP-' + String(r.id).padStart(5, '0')),
      requestKey: r.request_key || '',
      notificationStatus: r.notification_status || 'pending',
      notificationRecipient: r.notification_recipient || '',
      notificationSentAt: toIso(r.notification_sent_at),
      notificationError: r.notification_error || '',
      notificationAttempts: Number(r.notification_attempts || 0),
      created_at: toIso(r.created_at),
      sessionId: r.session_id,
    }, r.tz ? { tz: r.tz } : {}));
    targetDb.reviews = reviewsRes.rows.map(r => ({ id: r.id, order_id: r.order_id, name: r.name, rating: r.rating, text: r.text, product: r.product, hidden: !!r.hidden, created_at: toIso(r.created_at) }));
    targetDb.notes = notesRes.rows.map(r => ({ id: r.id, kind: r.kind, ref: r.ref, text: r.text, by: r.by_actor, at: toIso(r.at) }));
    targetDb.posts = postsRes.rows.map(r => ({ id: r.id, slug: r.slug, title: r.title, category: r.category, excerpt: r.excerpt, body: r.body, image: r.image, readMin: r.read_min, published: !!r.published, date: toIso(r.date) }));
    targetDb.uploads = Object.fromEntries(uploadsRes.rows.map(r => [r.id, { id: r.id, kind: r.kind, name: r.name, ext: r.ext, size: r.size, mime: r.mime, storageKey: r.storage_key, created: toIso(r.created_at) }]));
    targetDb.strategies = strategiesRes.rows.map(r => ({ id: r.id, slug: r.slug, title: r.title, category: r.category, summary: r.summary, body: r.body, published: !!r.published, aiAudio: !!r.ai_audio, files: r.files || {}, date: toIso(r.date) }));
    targetDb.outbox = outboxRes.rows.map(r => Object.assign({ id: r.id, to: r.to_email, subject: r.subject, text: r.text, sent: !!r.sent, error: r.error, created_at: toIso(r.created_at) }, r.html ? { html: r.html } : {}));
    targetDb.kb = kbRes.rows.map(r => ({ id: r.id, title: r.title, text: r.text, productId: r.product_id, buyersOnly: !!r.buyers_only, created_at: toIso(r.created_at) }));
    targetDb.docs = docsRes.rows.map(r => ({ id: r.id, title: r.title, name: r.name, productId: r.product_id, buyersOnly: !!r.buyers_only, chunks: r.chunk_count, chars: r.chars, created_at: toIso(r.created_at) }));
    targetDb.chatlog = chatRes.rows.map(r => ({ id: r.id, at: toIso(r.at), q: r.q, mode: r.mode, owned: r.owned }));
    targetDb.settings = settingsVal && typeof settingsVal === 'object' ? settingsVal : {};
    return { storedKeys: new Set(fileKeysRes.rows.map(r => r.storage_key)) };
  }

  async function nextSeq() {
    return dbMod.nextSeq(getRuntime(), env);
  }

  // ---- Orders & Stripe Webhook Safety ----
  async function insertOrder(o) {
    const res = await getRuntime().query(
      `INSERT INTO orders (
        id, session_id, token, payment_intent, user_id, email, customer_name, amount, original_amount, status,
        code, discount, base_url, card_brand, card_last4, receipt_url, refund_id, refund_reason,
        admin_note, last_payment_error, items, licenses, ts, refund_request,
        subscription_from_date, subscription_to_date, scheduled_activation_at, activated_at, created_at, paid_at, downloaded_at, extra
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18,
        $19, $20, $21::jsonb, $22::jsonb, $23::jsonb, $24::jsonb,
        $25, $26, $27, $28, $29, $30, $31, $32::jsonb
      ) RETURNING *`,
      [
        o.id, o.session_id || null, o.token, o.payment_intent || null, o.userId == null ? null : o.userId,
        o.email || '', o.customer_name || '', o.amount || 0, o.original_amount != null ? o.original_amount : (o.amount || 0), o.status || 'pending',
        o.code || '', o.discount || 0, o.base || '', o.card_brand || '', o.card_last4 || '',
        o.receipt_url || '', o.refund_id || '', o.refund_reason || '', o.admin_note || '',
        o.last_payment_error || '', JSON.stringify(o.items || []), JSON.stringify(o.licenses || []),
        o.ts ? JSON.stringify(o.ts) : null, o.refund_request ? JSON.stringify(o.refund_request) : null,
        o.subscriptionFromDate || null, o.subscriptionToDate || null,
        o.scheduledActivationAt || null, o.activatedAt || null,
        o.created_at || new Date().toISOString(), o.paid_at || null, o.downloaded_at || null,
        JSON.stringify(extractOrderExtra(o)),
      ]
    );
    return rowToOrder(res.rows[0]);
  }

  async function getOrderById(id) {
    const res = await getRuntime().query('SELECT * FROM orders WHERE id = $1', [id]);
    return res.rows[0] ? rowToOrder(res.rows[0]) : null;
  }

  async function getOrderBySession(sessionId) {
    const res = await getRuntime().query('SELECT * FROM orders WHERE session_id = $1', [sessionId]);
    return res.rows[0] ? rowToOrder(res.rows[0]) : null;
  }

  async function getOrderByToken(token) {
    const res = await getRuntime().query('SELECT * FROM orders WHERE token = $1', [token]);
    return res.rows[0] ? rowToOrder(res.rows[0]) : null;
  }

  async function listOrders(limit = null) {
    const sql = limit ? 'SELECT * FROM (SELECT * FROM orders ORDER BY id DESC LIMIT $1) s ORDER BY id ASC' : 'SELECT * FROM orders ORDER BY id ASC';
    const res = await getRuntime().query(sql, limit ? [limit] : []);
    return res.rows.map(rowToOrder);
  }

  /**
   * Atomically claim and mark a pending/expired order paid inside one transaction.
   * Ensures concurrent Stripe webhooks and /api/order reconciliations never double-process.
   */
  async function markOrderPaidAtomic(orderId, { paidAt, paymentIntent, email, customerName, licenses, ts, items, scheduledActivationAt, activatedAt, subscriptionFromDate, subscriptionToDate, code, stripeEventId, stripeEventType }) {
    return tx(async (c) => {
      if (stripeEventId) {
        const claim = await c.query(
          'INSERT INTO stripe_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING RETURNING event_id',
          [stripeEventId, stripeEventType || 'unknown']
        );
        if (claim.rowCount === 0) return { updated: false, duplicateEvent: true, order: null };
      }
      const res = await c.query(
        `UPDATE orders SET
           status = 'paid',
           paid_at = COALESCE(orders.paid_at, $2),
           payment_intent = COALESCE($3, payment_intent),
           email = $4,
           customer_name = $5,
           licenses = $6::jsonb,
           ts = COALESCE($7::jsonb, ts),
           items = COALESCE($8::jsonb, items),
           subscription_from_date = COALESCE(orders.subscription_from_date, $9),
           subscription_to_date = COALESCE(orders.subscription_to_date, $10),
           scheduled_activation_at = COALESCE(orders.scheduled_activation_at, $11),
           activated_at = COALESCE(orders.activated_at, $12)
         WHERE id = $1 AND status IN ('pending', 'expired')
         RETURNING *`,
        [
          orderId, paidAt, paymentIntent || null, email || '', customerName || '',
          JSON.stringify(licenses || []), ts ? JSON.stringify(ts) : null,
          Array.isArray(items) ? JSON.stringify(items) : null,
          subscriptionFromDate || null, subscriptionToDate || null,
          scheduledActivationAt || null, activatedAt || null,
        ]
      );
      if (res.rowCount === 0) {
        const cur = await c.query('SELECT * FROM orders WHERE id = $1', [orderId]);
        return { updated: false, duplicateEvent: false, order: cur.rows[0] ? rowToOrder(cur.rows[0]) : null };
      }
      if (code) {
        await c.query('UPDATE discount_codes SET used = used + 1 WHERE code = $1', [code]);
      }
      return { updated: true, duplicateEvent: false, order: rowToOrder(res.rows[0]) };
    });
  }

  async function activateDueOrderAtomic(orderId, { scheduledActivationAt, activatedAt, items, subscriptionFromDate, subscriptionToDate }) {
    const res = await getRuntime().query(
      `UPDATE orders SET
         scheduled_activation_at = COALESCE(orders.scheduled_activation_at, $2),
         activated_at = COALESCE(orders.activated_at, $3),
         items = COALESCE($4::jsonb, items),
         subscription_from_date = COALESCE(orders.subscription_from_date, $5),
         subscription_to_date = COALESCE(orders.subscription_to_date, $6)
       WHERE id = $1 AND status IN ('paid', 'refund_requested')
       RETURNING *`,
      [
        orderId,
        scheduledActivationAt || null,
        activatedAt || null,
        Array.isArray(items) ? JSON.stringify(items) : null,
        subscriptionFromDate || null,
        subscriptionToDate || null,
      ]
    );
    return res.rows[0] ? rowToOrder(res.rows[0]) : null;
  }

  async function claimStripeEventAndRun(eventId, eventType, fn) {
    return tx(async (c) => {
      if (eventId) {
        const claim = await c.query(
          'INSERT INTO stripe_events (event_id, event_type) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING RETURNING event_id',
          [eventId, eventType || 'unknown']
        );
        if (claim.rowCount === 0) return { duplicateEvent: true };
      }
      const out = await fn(c);
      return Object.assign({ duplicateEvent: false }, out || {});
    });
  }

  async function updateOrderFields(orderId, fields, runner = null) {
    const colMap = {
      status: ['status', v => v],
      payment_intent: ['payment_intent', v => v],
      email: ['email', v => v || ''],
      customer_name: ['customer_name', v => v || ''],
      card_brand: ['card_brand', v => v || ''],
      card_last4: ['card_last4', v => v || ''],
      receipt_url: ['receipt_url', v => v || ''],
      refund_id: ['refund_id', v => v || ''],
      refund_reason: ['refund_reason', v => v || ''],
      admin_note: ['admin_note', v => v || ''],
      last_payment_error: ['last_payment_error', v => v || ''],
      pack_sent_at: ['extra', null],
      paid_at: ['paid_at', v => v],
      downloaded_at: ['downloaded_at', v => v],
      subscriptionFromDate: ['subscription_from_date', v => v || null],
      subscriptionToDate: ['subscription_to_date', v => v || null],
      subscription_from_date: ['subscription_from_date', v => v || null],
      subscription_to_date: ['subscription_to_date', v => v || null],
      scheduledActivationAt: ['scheduled_activation_at', v => v || null],
      activatedAt: ['activated_at', v => v || null],
      scheduled_activation_at: ['scheduled_activation_at', v => v || null],
      activated_at: ['activated_at', v => v || null],
      items: ['items', v => JSON.stringify(v || []), '::jsonb'],
      ts: ['ts', v => (v ? JSON.stringify(v) : null), '::jsonb'],
      refund_request: ['refund_request', v => (v ? JSON.stringify(v) : null), '::jsonb'],
      licenses: ['licenses', v => JSON.stringify(v || []), '::jsonb'],
    };
    const sets = [];
    const vals = [orderId];
    for (const [k, raw] of Object.entries(fields || {})) {
      if (k === 'extra_patch' && raw && typeof raw === 'object') {
        vals.push(JSON.stringify(raw));
        sets.push(`extra = COALESCE(extra, '{}'::jsonb) || $${vals.length}::jsonb`);
        continue;
      }
      const m = colMap[k];
      if (!m || m[0] === 'extra') continue;
      vals.push(m[1](raw));
      sets.push(`${m[0]} = $${vals.length}${m[2] || ''}`);
    }
    if (!sets.length) return getOrderById(orderId);
    const res = await (runner || getRuntime()).query(
      `UPDATE orders SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
      vals
    );
    return res.rows[0] ? rowToOrder(res.rows[0]) : null;
  }

  async function transitionTsStatusAtomic(orderId, allowedStatuses, nextTs) {
    return tx(async (c) => {
      const res = await c.query(
        `UPDATE orders SET ts = $3::jsonb
         WHERE id = $1 AND COALESCE(ts->>'status', 'awaiting_id') = ANY($2::text[])
         RETURNING *`,
        [orderId, allowedStatuses, JSON.stringify(nextTs)]
      );
      if (res.rowCount > 0) return { updated: true, order: rowToOrder(res.rows[0]) };
      const cur = await c.query('SELECT * FROM orders WHERE id = $1', [orderId]);
      return { updated: false, order: cur.rows[0] ? rowToOrder(cur.rows[0]) : null };
    });
  }

  // ---- Users & Sessions ----
  async function getUserBySessionHash(hash) {
    const res = await getRuntime().query(
      `SELECT u.* FROM logins l JOIN users u ON u.id = l.user_id
       WHERE l.token_hash = $1 AND l.expires_at > NOW() LIMIT 1`,
      [hash]
    );
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async function upsertGoogleUserAndLogin({ user, tokenHash, loginCreated, loginExpires }) {
    return tx(async (c) => {
      const uRes = await c.query(
        `INSERT INTO users (id, google_id, email, name, picture, created_at, last_login, welcomed_at, welcome_ok, extra)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, '{}'::jsonb)
         ON CONFLICT (google_id) DO UPDATE SET
           email = EXCLUDED.email,
           name = COALESCE(NULLIF(EXCLUDED.name, ''), users.name),
           picture = EXCLUDED.picture,
           last_login = EXCLUDED.last_login
         RETURNING *`,
        [user.id, user.googleId, user.email, user.name, user.picture || '', user.created_at, user.last_login, user.welcomed_at || null, !!user.welcome_ok]
      );
      await c.query('DELETE FROM logins WHERE expires_at <= NOW()');
      await c.query(
        'INSERT INTO logins (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)',
        [tokenHash, uRes.rows[0].id, loginCreated, loginExpires]
      );
      return rowToUser(uRes.rows[0]);
    });
  }

  async function upsertGoogleUserOnly({ id, googleId, email, name, picture, createdAt, lastLogin }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    return tx(async (c) => {
      let cur = null;
      if (googleId) {
        const byG = await c.query('SELECT * FROM users WHERE google_id = $1 LIMIT 1', [googleId]);
        if (byG.rows[0]) cur = byG.rows[0];
      }
      if (!cur && cleanEmail) {
        const byE = await c.query('SELECT * FROM users WHERE LOWER(email) = $1 ORDER BY id ASC LIMIT 1', [cleanEmail]);
        if (byE.rows[0]) cur = byE.rows[0];
      }
      if (cur) {
        const upd = await c.query(
          `UPDATE users SET
             google_id = COALESCE(users.google_id, $2),
             email = $3,
             name = COALESCE(NULLIF($4, ''), users.name),
             picture = CASE WHEN $5 <> '' THEN $5 ELSE users.picture END,
             last_login = $6
           WHERE id = $1 RETURNING *`,
          [cur.id, googleId || null, cleanEmail, String(name || ''), String(picture || ''), lastLogin || new Date().toISOString()]
        );
        return rowToUser(upd.rows[0]);
      }
      const seqId = id != null ? id : (await c.query("SELECT nextval('tws_global_seq')::INTEGER AS id")).rows[0].id;
      const nowIso = createdAt || new Date().toISOString();
      const ins = await c.query(
        `INSERT INTO users (id, google_id, email, name, picture, created_at, last_login, welcomed_at, welcome_ok, extra)
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, FALSE, '{}'::jsonb) RETURNING *`,
        [seqId, googleId || null, cleanEmail, String(name || ''), String(picture || ''), nowIso, lastLogin || nowIso]
      );
      return rowToUser(ins.rows[0]);
    });
  }

  async function updateUserWelcome(userId, welcomedAt, welcomeOk) {
    await getRuntime().query('UPDATE users SET welcomed_at = $2, welcome_ok = $3 WHERE id = $1', [userId, welcomedAt, !!welcomeOk]);
  }

  async function deleteLoginByHash(hash) {
    await getRuntime().query('DELETE FROM logins WHERE token_hash = $1', [hash]);
  }

  async function deleteUserAndLogins(userId) {
    await tx(async (c) => {
      await c.query('DELETE FROM logins WHERE user_id = $1', [userId]);
      await c.query('DELETE FROM users WHERE id = $1', [userId]);
    });
  }

  async function listUsers() {
    const res = await getRuntime().query('SELECT * FROM users ORDER BY id ASC');
    return res.rows.map(rowToUser);
  }

  async function getUserById(userId) {
    const res = await getRuntime().query('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async function getUserAuthByEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return null;
    const res = await getRuntime().query('SELECT * FROM users WHERE LOWER(email) = $1 ORDER BY id ASC LIMIT 1', [clean]);
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      user: rowToUser(r),
      passwordHash: r.password_hash || null,
      passwordSetAt: toIso(r.password_set_at),
    };
  }

  async function getUserAuthById(userId) {
    const res = await getRuntime().query('SELECT * FROM users WHERE id = $1 LIMIT 1', [userId]);
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      user: rowToUser(r),
      passwordHash: r.password_hash || null,
      passwordSetAt: toIso(r.password_set_at),
    };
  }

  async function setUserPassword(userId, passwordHash, setAt) {
    const res = await getRuntime().query(
      'UPDATE users SET password_hash = $2, password_set_at = $3 WHERE id = $1 RETURNING *',
      [userId, passwordHash, setAt || new Date().toISOString()]
    );
    return res.rows[0] ? rowToUser(res.rows[0]) : null;
  }

  async function countActiveCustomerSessions(userId) {
    const res = await getRuntime().query(
      'SELECT COUNT(*)::INTEGER AS n FROM customer_sessions WHERE user_id = $1 AND revoked_at IS NULL AND refresh_expires_at > NOW()',
      [userId]
    );
    return res.rows[0] ? Number(res.rows[0].n || 0) : 0;
  }

  async function createCustomerSessionAtomic({ id, userId, refreshTokenHash, accessJti, accessExpiresAt, refreshExpiresAt, userAgent, ip, createdAt, maxAllowed }) {
    return tx(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const countRes = await c.query(
        'SELECT COUNT(*)::INTEGER AS n FROM customer_sessions WHERE user_id = $1 AND revoked_at IS NULL AND refresh_expires_at > NOW()',
        [userId]
      );
      const activeCount = countRes.rows[0] ? Number(countRes.rows[0].n || 0) : 0;
      const hasLimit = maxAllowed !== null && maxAllowed !== undefined && Number.isInteger(maxAllowed) && maxAllowed >= 1;
      if (hasLimit && activeCount >= maxAllowed) {
        return { limitExceeded: true, activeSessions: activeCount, allowedActiveSessions: maxAllowed, session: null };
      }
      const ins = await c.query(
        `INSERT INTO customer_sessions (id, user_id, refresh_token_hash, access_jti, access_expires_at, refresh_expires_at, user_agent, ip, created_at, last_seen_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9) RETURNING *`,
        [id, userId, refreshTokenHash, accessJti, accessExpiresAt, refreshExpiresAt, String(userAgent || '').slice(0, 200), String(ip || '').slice(0, 64), createdAt]
      );
      return { limitExceeded: false, activeSessions: activeCount + 1, allowedActiveSessions: hasLimit ? maxAllowed : null, session: rowToCustomerSession(ins.rows[0]) };
    });
  }

  function rowToIndicatorSession(r) {
    return {
      id: r.id,
      userId: r.user_id,
      indicatorCode: r.indicator_code,
      customerId: r.customer_id,
      connectionId: r.connection_id || '',
      createdAt: toIso(r.created_at),
      lastSeenAt: toIso(r.last_seen_at),
    };
  }

  async function countIndicatorSessions(userId, indicatorCode) {
    const code = String(indicatorCode || '').trim().toLowerCase();
    const res = await getRuntime().query(
      'SELECT COUNT(*)::INTEGER AS n FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2',
      [userId, code]
    );
    return res.rows[0] ? Number(res.rows[0].n || 0) : 0;
  }

  /**
   * Return per-indicator active session counts from indicator_sessions for one user.
   */
  async function countIndicatorSessionsByUser(userId) {
    const res = await getRuntime().query(
      'SELECT LOWER(indicator_code) AS indicator_code, COUNT(*)::INTEGER AS n FROM indicator_sessions WHERE user_id = $1 GROUP BY LOWER(indicator_code)',
      [userId]
    );
    const counts = Object.create(null);
    for (const r of res.rows || []) {
      const code = String(r.indicator_code || '').trim().toLowerCase();
      if (code) counts[code] = Number(r.n || 0);
    }
    return counts;
  }

  async function listIndicatorSessions(userId, indicatorCode) {
    const code = String(indicatorCode || '').trim().toLowerCase();
    const res = await getRuntime().query(
      'SELECT * FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2 ORDER BY created_at ASC, id ASC',
      [userId, code]
    );
    return res.rows.map(rowToIndicatorSession);
  }

  async function activateIndicatorSessionAtomic({ userId, indicatorCode, customerId, maxAllowed, connectionId = '', nowIso = null }) {
    const code = String(indicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    const ts = nowIso || new Date().toISOString();
    const limit = Number.isInteger(maxAllowed) && maxAllowed >= 1 ? maxAllowed : 1;
    return tx(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const existingRes = await c.query(
        'SELECT * FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2 ORDER BY created_at ASC, id ASC FOR UPDATE',
        [userId, code]
      );
      const rows = existingRes.rows || [];
      const found = rows.find(r => r.customer_id === custId);
      if (found) {
        const upd = await c.query(
          `UPDATE indicator_sessions
             SET last_seen_at = $2, connection_id = COALESCE(NULLIF($3, ''), connection_id)
           WHERE id = $1 RETURNING *`,
          [found.id, ts, String(connectionId || '').slice(0, 128)]
        );
        return {
          ok: true,
          alreadyPresent: true,
          limitExceeded: false,
          activeSessions: rows.length,
          allowedActiveSessions: limit,
          session: upd.rows[0] ? rowToIndicatorSession(upd.rows[0]) : rowToIndicatorSession(found),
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
      const ins = await c.query(
        `INSERT INTO indicator_sessions (user_id, indicator_code, customer_id, connection_id, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $5)
         RETURNING *`,
        [userId, code, custId, String(connectionId || '').slice(0, 128), ts]
      );
      return {
        ok: true,
        alreadyPresent: false,
        limitExceeded: false,
        activeSessions: rows.length + 1,
        allowedActiveSessions: limit,
        session: rowToIndicatorSession(ins.rows[0]),
      };
    });
  }

  async function activateKillIndicatorSessionAtomic({ userId, indicatorCode, customerId, maxAllowed, connectionId = '', nowIso = null }) {
    const code = String(indicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    const ts = nowIso || new Date().toISOString();
    const limit = Number.isInteger(maxAllowed) && maxAllowed >= 1 ? maxAllowed : 1;
    return tx(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const existingRes = await c.query(
        'SELECT * FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2 ORDER BY created_at ASC, id ASC FOR UPDATE',
        [userId, code]
      );
      const rows = existingRes.rows || [];
      const found = rows.find(r => r.customer_id === custId);
      if (found) {
        const upd = await c.query(
          `UPDATE indicator_sessions
             SET last_seen_at = $2, connection_id = COALESCE(NULLIF($3, ''), connection_id)
           WHERE id = $1 RETURNING *`,
          [found.id, ts, String(connectionId || '').slice(0, 128)]
        );
        return {
          ok: true,
          alreadyPresent: true,
          killedSession: null,
          activeSessions: rows.length,
          allowedActiveSessions: limit,
          session: upd.rows[0] ? rowToIndicatorSession(upd.rows[0]) : rowToIndicatorSession(found),
        };
      }
      const killedSessions = [];
      let remaining = rows.length;
      while (remaining >= limit && rows.length > 0) {
        const victim = rows.shift();
        await c.query('DELETE FROM indicator_sessions WHERE id = $1', [victim.id]);
        killedSessions.push(rowToIndicatorSession(victim));
        remaining--;
      }
      const ins = await c.query(
        `INSERT INTO indicator_sessions (user_id, indicator_code, customer_id, connection_id, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $5)
         RETURNING *`,
        [userId, code, custId, String(connectionId || '').slice(0, 128), ts]
      );
      return {
        ok: true,
        alreadyPresent: false,
        killedSession: killedSessions[0] || null,
        killedSessions,
        activeSessions: remaining + 1,
        allowedActiveSessions: limit,
        session: rowToIndicatorSession(ins.rows[0]),
      };
    });
  }

  async function deactivateIndicatorSessionAtomic({ userId, indicatorCode, customerId }) {
    const code = String(indicatorCode || '').trim().toLowerCase();
    const custId = String(customerId || '').trim();
    return tx(async (c) => {
      await c.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const del = await c.query(
        'DELETE FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2 AND customer_id = $3 RETURNING *',
        [userId, code, custId]
      );
      const rem = await c.query(
        'SELECT COUNT(*)::INTEGER AS n FROM indicator_sessions WHERE user_id = $1 AND indicator_code = $2',
        [userId, code]
      );
      return {
        ok: true,
        removed: del.rowCount > 0,
        activeSessions: rem.rows[0] ? Number(rem.rows[0].n || 0) : 0,
        removedSession: del.rows[0] ? rowToIndicatorSession(del.rows[0]) : null,
      };
    });
  }

  async function listIndicatorSessionPairs() {
    const res = await getRuntime().query(
      'SELECT DISTINCT user_id, LOWER(indicator_code) AS indicator_code FROM indicator_sessions'
    );
    return (res.rows || [])
      .map(r => ({ userId: r.user_id, indicatorCode: String(r.indicator_code || '').trim().toLowerCase() }))
      .filter(r => r.userId != null && r.indicatorCode);
  }

  async function clearIndicatorSessionsForUser(userId, indicatorCodes = null) {
    if (Array.isArray(indicatorCodes) && indicatorCodes.length) {
      const normalized = indicatorCodes.map(c => String(c || '').trim().toLowerCase()).filter(Boolean);
      if (!normalized.length) return 0;
      const res = await getRuntime().query(
        'DELETE FROM indicator_sessions WHERE user_id = $1 AND indicator_code = ANY($2::text[])',
        [userId, normalized]
      );
      return res.rowCount || 0;
    }
    const res = await getRuntime().query('DELETE FROM indicator_sessions WHERE user_id = $1', [userId]);
    return res.rowCount || 0;
  }

  async function getCustomerSessionById(sessionId) {
    const res = await getRuntime().query('SELECT * FROM customer_sessions WHERE id = $1 LIMIT 1', [sessionId]);
    return res.rows[0] ? rowToCustomerSession(res.rows[0]) : null;
  }

  async function getCustomerSessionByRefreshHash(refreshHash) {
    const res = await getRuntime().query('SELECT * FROM customer_sessions WHERE refresh_token_hash = $1 LIMIT 1', [refreshHash]);
    return res.rows[0] ? rowToCustomerSession(res.rows[0]) : null;
  }

  async function rotateCustomerSession({ sessionId, prevRefreshHash, nextRefreshHash, nextAccessJti, nextAccessExpiresAt, nextRefreshExpiresAt, usedAt }) {
    return tx(async (c) => {
      const cur = await c.query('SELECT * FROM customer_sessions WHERE id = $1 FOR UPDATE', [sessionId]);
      if (!cur.rows[0]) return { ok: false, reason: 'not_found' };
      const row = cur.rows[0];
      if (row.revoked_at || new Date(row.refresh_expires_at) <= new Date()) {
        return { ok: false, reason: 'revoked_or_expired' };
      }
      if (row.refresh_token_hash !== prevRefreshHash) {
        await c.query('UPDATE customer_sessions SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1', [sessionId]);
        return { ok: false, reason: 'reuse_detected' };
      }
      const upd = await c.query(
        `UPDATE customer_sessions SET
           refresh_token_hash = $2,
           access_jti = $3,
           access_expires_at = $4,
           refresh_expires_at = $5,
           last_seen_at = $6
         WHERE id = $1 RETURNING *`,
        [sessionId, nextRefreshHash, nextAccessJti, nextAccessExpiresAt, nextRefreshExpiresAt, usedAt || new Date().toISOString()]
      );
      return { ok: true, session: rowToCustomerSession(upd.rows[0]) };
    });
  }

  async function revokeCustomerSession({ sessionId = null, refreshHash = null, revokedAt = null }) {
    const when = revokedAt || new Date().toISOString();
    if (sessionId) {
      const res = await getRuntime().query('UPDATE customer_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE id = $1 RETURNING *', [sessionId, when]);
      return res.rowCount > 0;
    }
    if (refreshHash) {
      const res = await getRuntime().query('UPDATE customer_sessions SET revoked_at = COALESCE(revoked_at, $2) WHERE refresh_token_hash = $1 RETURNING *', [refreshHash, when]);
      return res.rowCount > 0;
    }
    return false;
  }

  // ---- Lookups, Codes, Sessions, Inbox, Reviews, Notes, Posts, Strategies, Uploads, Outbox ----
  async function createLookup({ token, email, expires }) {
    await tx(async (c) => {
      await c.query('DELETE FROM lookups WHERE expires_at <= NOW()');
      await c.query('INSERT INTO lookups (token, email, expires_at) VALUES ($1, $2, $3)', [token, email, expires]);
    });
  }

  async function getValidLookup(token) {
    const res = await getRuntime().query('SELECT token, email, expires_at FROM lookups WHERE token = $1 AND expires_at > NOW()', [token]);
    return res.rows[0] ? { token: res.rows[0].token, email: res.rows[0].email, expires: toIso(res.rows[0].expires_at) } : null;
  }

  async function upsertCode(c) {
    await getRuntime().query(
      `INSERT INTO discount_codes (code, percent, active, used, max_uses, starts_at, expires_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (code) DO UPDATE SET
         percent = EXCLUDED.percent,
         active = EXCLUDED.active,
         used = EXCLUDED.used,
         max_uses = EXCLUDED.max_uses,
         starts_at = EXCLUDED.starts_at,
         expires_at = EXCLUDED.expires_at,
         updated_at = EXCLUDED.updated_at`,
      [c.code, c.percent, c.active !== false, c.used || 0, c.max_uses == null ? null : c.max_uses, c.starts_at || null, c.expires_at || null, c.created_at || new Date().toISOString(), c.updated_at || new Date().toISOString()]
    );
  }

  async function deleteCode(code) {
    await getRuntime().query('DELETE FROM discount_codes WHERE code = $1', [code]);
  }

  async function upsertSession(s) {
    await getRuntime().query(
      `INSERT INTO sessions (id, title, description, start_at, starts_at, ends_at, tz, duration_min, capacity, spots, status, join_url, open, registration_open, registrations, cancelled, reminded_at, created_at, raw)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19::jsonb)
       ON CONFLICT (id) DO UPDATE SET
         title = EXCLUDED.title, description = EXCLUDED.description, start_at = EXCLUDED.start_at,
         starts_at = EXCLUDED.starts_at, ends_at = EXCLUDED.ends_at, tz = EXCLUDED.tz,
         duration_min = EXCLUDED.duration_min, capacity = EXCLUDED.capacity, spots = EXCLUDED.spots,
         status = EXCLUDED.status, join_url = EXCLUDED.join_url, open = EXCLUDED.open,
         registration_open = EXCLUDED.registration_open, registrations = EXCLUDED.registrations,
         cancelled = EXCLUDED.cancelled, reminded_at = EXCLUDED.reminded_at, raw = EXCLUDED.raw`,
      [
        s.id, s.title || '', s.description || '', s.start || '', s.startsAt || '', s.endsAt || '',
        s.tz || 'UTC', Number(s.durationMin || 60), s.capacity == null ? null : s.capacity,
        s.spots == null ? null : s.spots, s.status || '', s.joinUrl || '', s.open !== false,
        s.registrationOpen == null ? null : !!s.registrationOpen,
        s.registrations ? JSON.stringify(s.registrations) : null, !!s.cancelled, s.reminded_at || null,
        s.created_at || new Date().toISOString(), JSON.stringify(s),
      ]
    );
  }

  async function deleteSession(id) {
    await getRuntime().query('DELETE FROM sessions WHERE id = $1', [id]);
  }

  async function insertInboxMessage(m) {
    await getRuntime().query(
      `INSERT INTO inbox_messages (
        id, kind, name, email, subject, category, message, reference_id, request_key,
        notification_status, notification_recipient, notification_sent_at, notification_error, notification_attempts,
        session_id, tz, created_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
      ON CONFLICT (id) DO NOTHING`,
      [
        m.id,
        m.kind,
        m.name || '',
        m.email || '',
        m.subject || '',
        m.category || '',
        m.message || '',
        m.referenceId || ('SUP-' + String(m.id).padStart(5, '0')),
        m.requestKey || '',
        m.notificationStatus || 'pending',
        m.notificationRecipient || '',
        m.notificationSentAt || null,
        m.notificationError || '',
        Number(m.notificationAttempts || 0),
        m.sessionId == null ? null : m.sessionId,
        m.tz || null,
        m.created_at || new Date().toISOString(),
      ]
    );
  }

  async function updateInboxNotification(id, { status, recipient, sentAt, error, attempts }) {
    const res = await getRuntime().query(
      `UPDATE inbox_messages SET
         notification_status = $2,
         notification_recipient = COALESCE($3, notification_recipient),
         notification_sent_at = COALESCE($4, notification_sent_at),
         notification_error = $5,
         notification_attempts = $6
       WHERE id = $1
       RETURNING *`,
      [id, status || 'pending', recipient || '', sentAt || null, error || '', Number(attempts || 0)]
    );
    return res.rowCount > 0 ? res.rows[0] : null;
  }

  async function insertReview(r) {
    await getRuntime().query(
      'INSERT INTO reviews (id, order_id, name, rating, text, product, hidden, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [r.id, r.order_id, r.name || 'Verified buyer', r.rating, r.text || '', r.product || '', !!r.hidden, r.created_at || new Date().toISOString()]
    );
  }

  async function setReviewHidden(id, hidden) {
    await getRuntime().query('UPDATE reviews SET hidden = $2 WHERE id = $1', [id, !!hidden]);
  }

  async function deleteReview(id) {
    await getRuntime().query('DELETE FROM reviews WHERE id = $1', [id]);
  }

  async function insertNote(n) {
    await getRuntime().query(
      'INSERT INTO notes (id, kind, ref, text, by_actor, at) VALUES ($1,$2,$3,$4,$5,$6)',
      [n.id, n.kind, n.ref || '', n.text || '', n.by || '', n.at || new Date().toISOString()]
    );
  }

  async function deleteNote(id) {
    await getRuntime().query('DELETE FROM notes WHERE id = $1', [id]);
  }

  async function upsertPost(p) {
    await getRuntime().query(
      `INSERT INTO posts (id, slug, title, category, excerpt, body, image, read_min, published, date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, category=EXCLUDED.category, excerpt=EXCLUDED.excerpt, body=EXCLUDED.body, read_min=EXCLUDED.read_min, published=EXCLUDED.published`,
      [p.id, p.slug, p.title, p.category || 'Strategy', p.excerpt || '', p.body || '', p.image || '', Number(p.readMin || 1), p.published !== false, p.date || new Date().toISOString()]
    );
  }

  async function deletePost(id) {
    await getRuntime().query('DELETE FROM posts WHERE id = $1', [id]);
  }

  async function insertUploadMeta(u) {
    await getRuntime().query(
      'INSERT INTO uploads (id, kind, name, ext, size, mime, storage_key, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [u.id, u.kind, u.name, u.ext, u.size, u.mime, u.storageKey || '', u.created || new Date().toISOString()]
    );
  }

  async function deleteUploadMeta(id) {
    await getRuntime().query('DELETE FROM uploads WHERE id = $1', [id]);
  }

  async function upsertStrategy(s) {
    await getRuntime().query(
      `INSERT INTO strategies (id, slug, title, category, summary, body, published, ai_audio, files, date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
       ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, category=EXCLUDED.category, summary=EXCLUDED.summary, body=EXCLUDED.body, published=EXCLUDED.published, ai_audio=EXCLUDED.ai_audio, files=EXCLUDED.files`,
      [s.id, s.slug, s.title, s.category || '', s.summary || '', s.body || '', !!s.published, !!s.aiAudio, JSON.stringify(s.files || {}), s.date || new Date().toISOString()]
    );
  }

  async function deleteStrategy(id) {
    await getRuntime().query('DELETE FROM strategies WHERE id = $1', [id]);
  }

  async function insertOutbox(rec) {
    await getRuntime().query(
      'INSERT INTO email_outbox (id, to_email, subject, text, html, sent, error, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING',
      [rec.id, rec.to || '', rec.subject || '', rec.text || '', rec.html || null, !!rec.sent, rec.error || '', rec.created_at || new Date().toISOString()]
    );
  }

  // ---- Assistant ----
  async function upsertKb(k) {
    await getRuntime().query(
      `INSERT INTO assistant_kb (id, title, text, product_id, buyers_only, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET title=EXCLUDED.title, text=EXCLUDED.text, product_id=EXCLUDED.product_id, buyers_only=EXCLUDED.buyers_only`,
      [k.id, k.title, k.text, k.productId || '', !!k.buyersOnly, k.created_at || new Date().toISOString()]
    );
  }

  async function deleteKb(id) {
    await getRuntime().query('DELETE FROM assistant_kb WHERE id = $1', [id]);
  }

  async function insertDoc(d, chunks) {
    await getRuntime().query(
      `INSERT INTO assistant_docs (id, title, name, product_id, buyers_only, chunk_count, chars, chunks_data, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)`,
      [d.id, d.title, d.name || '', d.productId || '', !!d.buyersOnly, d.chunks || (chunks || []).length, d.chars || 0, JSON.stringify(chunks || []), d.created_at || new Date().toISOString()]
    );
  }

  async function getDocChunks(id) {
    const res = await getRuntime().query('SELECT chunks_data FROM assistant_docs WHERE id = $1', [id]);
    return res.rows[0] && Array.isArray(res.rows[0].chunks_data) ? res.rows[0].chunks_data : [];
  }

  async function deleteDoc(id) {
    await getRuntime().query('DELETE FROM assistant_docs WHERE id = $1', [id]);
  }

  async function insertChatlog(entry) {
    await getRuntime().query(
      'INSERT INTO assistant_chatlog (id, at, q, mode, owned) VALUES ($1,$2,$3,$4,$5::jsonb)',
      [entry.id, entry.at || new Date().toISOString(), entry.q || '', entry.mode || '', JSON.stringify(entry.owned === undefined ? false : entry.owned)]
    );
  }

  async function clearChatlog() {
    await getRuntime().query('DELETE FROM assistant_chatlog');
  }

  // ---- Partner API ----
  async function loadPartnerKeys(envName) {
    const res = await getRuntime().query('SELECT * FROM partner_keys WHERE environment = $1 ORDER BY created_at ASC', [envName]);
    return res.rows.map(rowToPartnerKey);
  }

  async function insertPartnerKey(entry) {
    const res = await getRuntime().query(
      `INSERT INTO partner_keys (id, label, prefix, key_hash, environment, active, revoked, created_at, revoked_at, last_used_at, request_count)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [entry.id, entry.label, entry.prefix, entry.keyHash, entry.environment, !!entry.active, !!entry.revoked, entry.created_at, entry.revoked_at || null, entry.last_used_at || null, entry.request_count || 0]
    );
    return rowToPartnerKey(res.rows[0]);
  }

  async function updatePartnerKeyState(id, envName, mode, nowIso) {
    return tx(async (c) => {
      const cur = await c.query('SELECT * FROM partner_keys WHERE id = $1 AND environment = $2', [id, envName]);
      if (!cur.rows.length) return { errorCode: 404, message: 'Partner API key not found.' };
      const k = rowToPartnerKey(cur.rows[0]);
      if (mode === 'activate') {
        if (k.revoked) return { errorCode: 400, message: 'Revoked keys cannot be re-activated. Generate a new key instead.' };
        const res = await c.query('UPDATE partner_keys SET active = TRUE WHERE id = $1 RETURNING *', [id]);
        return { key: rowToPartnerKey(res.rows[0]) };
      }
      if (mode === 'deactivate') {
        const res = await c.query('UPDATE partner_keys SET active = FALSE WHERE id = $1 RETURNING *', [id]);
        return { key: rowToPartnerKey(res.rows[0]) };
      }
      if (mode === 'revoke') {
        const res = await c.query('UPDATE partner_keys SET active = FALSE, revoked = TRUE, revoked_at = COALESCE(revoked_at, $2) WHERE id = $1 RETURNING *', [id, nowIso]);
        return { key: rowToPartnerKey(res.rows[0]) };
      }
      return { errorCode: 400, message: 'Bad action.' };
    });
  }

  async function findPartnerKeyByHash(keyHash) {
    const res = await getRuntime().query('SELECT * FROM partner_keys WHERE key_hash = $1 LIMIT 1', [keyHash]);
    return res.rows[0] ? rowToPartnerKey(res.rows[0]) : null;
  }

  async function recordPartnerKeyHit(id, usedAt) {
    await getRuntime().query(
      'UPDATE partner_keys SET last_used_at = $2, request_count = request_count + 1 WHERE id = $1',
      [id, usedAt]
    );
  }

  async function appendPartnerAudit(entry) {
    const entryHash = dbMod.computeEntryHash({
      at: entry.at, env: entry.env, keyId: entry.keyId, method: entry.method,
      path: entry.path, status: entry.status, reason: entry.reason, ip: entry.ip,
      nonce: entry._nonce || '',
    });
    await getRuntime().query(
      `INSERT INTO partner_audit (entry_hash, at, env, key_id, key_prefix, method, path, status, reason, ip)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (entry_hash) DO NOTHING`,
      [entryHash, entry.at, entry.env, entry.keyId || null, entry.keyPrefix || '', entry.method, entry.path, entry.status, entry.reason || '', entry.ip || '']
    );
  }

  async function getPartnerAudit(envName, limit = 50) {
    const res = await getRuntime().query(
      'SELECT * FROM partner_audit WHERE env = $1 ORDER BY id DESC LIMIT $2',
      [envName, limit]
    );
    return res.rows.map(r => ({
      at: toIso(r.at), env: r.env, keyId: r.key_id, keyPrefix: r.key_prefix,
      method: r.method, path: r.path, status: r.status, reason: r.reason, ip: r.ip,
    }));
  }

  // ---- Email Sent Log ----
  async function loadSentLogSnapshot() {
    const p = getRuntime();
    const [dRes, hRes] = await Promise.all([
      p.query('SELECT dedupe_key, sent_at FROM email_sent_dedupe'),
      p.query('SELECT * FROM (SELECT * FROM email_sent_history ORDER BY id DESC LIMIT 500) s ORDER BY id ASC'),
    ]);
    const map = {};
    for (const r of dRes.rows) map[r.dedupe_key] = toIso(r.sent_at);
    map._history = hRes.rows.map(r => ({
      date: toIso(r.date), template: r.template, recipient: r.recipient,
      subject: r.subject, status: r.status, error: r.error || '', segment: r.segment || '',
    }));
    return map;
  }

  async function markEmailSent(dedupeKey, sentAt) {
    await getRuntime().query(
      'INSERT INTO email_sent_dedupe (dedupe_key, sent_at) VALUES ($1, $2) ON CONFLICT (dedupe_key) DO NOTHING',
      [dedupeKey, sentAt]
    );
  }

  async function recordEmailHistory(entry) {
    const entryHash = dbMod.computeEntryHash(Object.assign({ nonce: entry._nonce || '' }, entry));
    await getRuntime().query(
      `INSERT INTO email_sent_history (entry_hash, date, template, recipient, subject, status, error, segment)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (entry_hash) DO NOTHING`,
      [entryHash, entry.date, entry.template, entry.recipient, entry.subject, entry.status, entry.error || '', entry.segment || '']
    );
  }

  // ---- App State & Files ----
  const getAppState = (key, fallback = {}) => dbMod.getAppState(key, fallback, getRuntime(), env);
  const putAppState = (key, val) => dbMod.putAppState(key, val, getRuntime(), env);
  const putStoredFile = (info) => dbMod.putStoredFile(info, getRuntime(), env);
  const getStoredFile = (key) => dbMod.getStoredFile(key, getRuntime(), env);
  const deleteStoredFile = (key) => dbMod.deleteStoredFile(key, getRuntime(), env);

  return {
    initAndSync,
    hydrateDb,
    nextSeq,
    insertOrder,
    getOrderById,
    getOrderBySession,
    getOrderByToken,
    listOrders,
    markOrderPaidAtomic,
    activateDueOrderAtomic,
    claimStripeEventAndRun,
    updateOrderFields,
    transitionTsStatusAtomic,
    getUserBySessionHash,
    upsertGoogleUserAndLogin,
    upsertGoogleUserOnly,
    updateUserWelcome,
    deleteLoginByHash,
    deleteUserAndLogins,
    listUsers,
    getUserById,
    getUserAuthByEmail,
    getUserAuthById,
    setUserPassword,
    countActiveCustomerSessions,
    createCustomerSessionAtomic,
    getCustomerSessionById,
    getCustomerSessionByRefreshHash,
    rotateCustomerSession,
    revokeCustomerSession,
    countIndicatorSessions,
    countIndicatorSessionsByUser,
    listIndicatorSessions,
    activateIndicatorSessionAtomic,
    activateKillIndicatorSessionAtomic,
    deactivateIndicatorSessionAtomic,
    listIndicatorSessionPairs,
    clearIndicatorSessionsForUser,
    createLookup,
    getValidLookup,
    upsertCode,
    deleteCode,
    upsertSession,
    deleteSession,
    insertInboxMessage,
    updateInboxNotification,
    insertReview,
    setReviewHidden,
    deleteReview,
    insertNote,
    deleteNote,
    upsertPost,
    deletePost,
    insertUploadMeta,
    deleteUploadMeta,
    upsertStrategy,
    deleteStrategy,
    insertOutbox,
    upsertKb,
    deleteKb,
    insertDoc,
    getDocChunks,
    deleteDoc,
    insertChatlog,
    clearChatlog,
    loadPartnerKeys,
    insertPartnerKey,
    updatePartnerKeyState,
    findPartnerKeyByHash,
    recordPartnerKeyHit,
    appendPartnerAudit,
    getPartnerAudit,
    loadSentLogSnapshot,
    markEmailSent,
    recordEmailHistory,
    getAppState,
    putAppState,
    putStoredFile,
    getStoredFile,
    deleteStoredFile,
  };
}

module.exports = {
  createPgStore,
  rowToOrder,
  rowToUser,
  rowToSession,
  rowToPartnerKey,
  extractOrderExtra,
};
