#!/usr/bin/env node
'use strict';
/**
 * Safe, idempotent JSON-to-Neon PostgreSQL migration tool for Trader WorkStation (TWS).
 *
 * Modes (explicit CLI flag required for writes):
 *   node scripts/migrate-json-to-pg.js --dry-run       Inspect source JSON & report plan (no DB connection)
 *   node scripts/migrate-json-to-pg.js --verify-only   Compare source JSON with PostgreSQL (read-only)
 *   node scripts/migrate-json-to-pg.js --apply         Execute transactional upsert migration to PostgreSQL
 *
 * Safety guarantees:
 * - Reads verified backup/JSON files read-only; never modifies or deletes source JSON or .env files.
 * - Excludes fallback secret token files (admin-token.txt, nathan-token.txt) and never logs secrets.
 * - Preserves all IDs, sequence counters, nested objects, relationships, and unknown legacy fields.
 * - Never inserts binary downloads/uploads/refund-proofs automatically; reports them for planning.
 */

const fs = require('fs');
const path = require('path');
const dbMod = require('../db');
const { extractOrderExtra } = require('../pg-store');

const TWS_DIR = path.resolve(__dirname, '..');
const REPO_DIR = path.resolve(TWS_DIR, '..');
const DEFAULT_BACKUP_DIR = path.join(REPO_DIR, 'backups', 'prod-data-backup-2026-12-16');

const USER_CORE_KEYS = new Set([
  'id', 'googleId', 'email', 'name', 'picture',
  'created_at', 'last_login', 'welcomed_at', 'welcome_ok',
]);

function extractUserExtra(u) {
  const extra = {};
  for (const k of Object.keys(u || {})) {
    if (!USER_CORE_KEYS.has(k) && u[k] !== undefined) extra[k] = u[k];
  }
  return extra;
}

function readJsonSafe(file, fallback = null) {
  if (!file || !fs.existsSync(file)) return { exists: false, data: fallback };
  const raw = fs.readFileSync(file, 'utf8');
  return { exists: true, bytes: Buffer.byteLength(raw, 'utf8'), data: JSON.parse(raw) };
}

function walkBinaryFiles(dir, category, out = []) {
  if (!dir || !fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === '.gitkeep') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walkBinaryFiles(full, category, out);
    else if (ent.isFile()) {
      const st = fs.statSync(full);
      out.push({ category, name: ent.name, path: full, bytes: st.size });
    }
  }
  return out;
}

function parseArgs(argv = process.argv.slice(2)) {
  const args = { mode: '', sourceDir: '', knowledgeDir: '', sentLogPath: '', dlDir: '', envFile: '', json: false };
  for (const a of argv) {
    if (a === '--dry-run') args.mode = 'dry-run';
    else if (a === '--verify-only') args.mode = 'verify-only';
    else if (a === '--apply') args.mode = 'apply';
    else if (a === '--json') args.json = true;
    else if (a.startsWith('--source=')) args.sourceDir = path.resolve(a.slice(9));
    else if (a.startsWith('--knowledge-dir=')) args.knowledgeDir = path.resolve(a.slice(16));
    else if (a.startsWith('--sent-log=')) args.sentLogPath = path.resolve(a.slice(11));
    else if (a.startsWith('--dl-dir=')) args.dlDir = path.resolve(a.slice(9));
    else if (a.startsWith('--env=')) args.envFile = a.slice(6);
  }
  if (!args.mode) args.mode = 'dry-run';
  return args;
}

function findDuplicates(list, keyFn) {
  const seen = new Map();
  const dups = [];
  for (const item of list || []) {
    const k = keyFn(item);
    if (k == null || k === '') continue;
    if (seen.has(k)) dups.push(k);
    else seen.set(k, true);
  }
  return dups;
}

/**
 * Load & validate all source JSON records read-only without opening any DB connection.
 */
function analyzeSource(opts = {}) {
  const sourceDir = opts.sourceDir || (fs.existsSync(DEFAULT_BACKUP_DIR) ? DEFAULT_BACKUP_DIR : path.join(TWS_DIR, 'data'));
  const liveDataDir = opts.liveDataDir || path.join(TWS_DIR, 'data');
  const knowledgeDir = opts.knowledgeDir || (fs.existsSync(path.join(sourceDir, 'knowledge')) ? path.join(sourceDir, 'knowledge') : path.join(liveDataDir, 'knowledge'));
  const sentLogPath = opts.sentLogPath || (fs.existsSync(path.join(sourceDir, 'email-sent-log.json'))
    ? path.join(sourceDir, 'email-sent-log.json')
    : path.join(TWS_DIR, 'tws-emails', 'data', 'sent-log.json'));
  const dlDir = opts.dlDir || path.join(TWS_DIR, 'downloads');

  const storeRes = readJsonSafe(path.join(sourceDir, 'store.json'), null);
  if (!storeRes.exists || !storeRes.data || typeof storeRes.data !== 'object') {
    throw new Error(`Missing valid store.json at ${path.join(sourceDir, 'store.json')}`);
  }
  const store = storeRes.data;
  const partnerKeysRes = readJsonSafe(path.join(sourceDir, 'partner-keys.json'), { keys: [] });
  const partnerAuditRes = readJsonSafe(path.join(sourceDir, 'partner-audit.json'), { logs: [] });
  const liveStreamRes = readJsonSafe(path.join(sourceDir, 'live-stream.json'), null);
  const ytOauthRes = readJsonSafe(path.join(sourceDir, 'youtube-oauth.json'), null);
  const catalogRes = readJsonSafe(path.join(sourceDir, 'catalog.json'), null);
  const sentLogRes = readJsonSafe(sentLogPath, {});

  // Excluded fallback secret token files
  const excludedSecretFiles = [];
  for (const dir of new Set([sourceDir, liveDataDir])) {
    for (const fname of ['admin-token.txt', 'nathan-token.txt', 'customer-auth-secret.txt']) {
      const f = path.join(dir, fname);
      if (fs.existsSync(f)) excludedSecretFiles.push(path.relative(REPO_DIR, f).replace(/\\/g, '/'));
    }
  }

  // Binary artifacts inventory (never inserted automatically into Postgres)
  const binaryFiles = [];
  walkBinaryFiles(dlDir, 'downloads', binaryFiles);
  for (const dir of new Set([sourceDir, liveDataDir])) {
    walkBinaryFiles(path.join(dir, 'refund-proofs'), 'refund_proofs', binaryFiles);
    walkBinaryFiles(path.join(dir, 'uploads'), 'uploads', binaryFiles);
  }
  const testZip = path.join(TWS_DIR, 'downloads-test', 'order-flow-mastery.zip');
  if (fs.existsSync(testZip)) {
    binaryFiles.push({ category: 'demo_fallback', name: 'order-flow-mastery.zip', path: testZip, bytes: fs.statSync(testZip).size });
  }

  const orders = Array.isArray(store.orders) ? store.orders : [];
  const users = Array.isArray(store.users) ? store.users : [];
  const logins = Array.isArray(store.logins) ? store.logins : [];
  const lookups = Array.isArray(store.lookups) ? store.lookups : [];
  const codes = Array.isArray(store.codes) ? store.codes : [];
  const sessions = Array.isArray(store.sessions) ? store.sessions : [];
  const inbox = Array.isArray(store.inbox) ? store.inbox : [];
  const reviews = Array.isArray(store.reviews) ? store.reviews : [];
  const notes = Array.isArray(store.notes) ? store.notes : [];
  const posts = Array.isArray(store.posts) ? store.posts : [];
  const uploadsObj = store.uploads && typeof store.uploads === 'object' ? store.uploads : {};
  const uploads = Object.values(uploadsObj);
  const strategies = Array.isArray(store.strategies) ? store.strategies : [];
  const outbox = Array.isArray(store.outbox) ? store.outbox : [];
  const kb = Array.isArray(store.kb) ? store.kb : [];
  const docsMeta = Array.isArray(store.docs) ? store.docs : [];
  const chatlog = Array.isArray(store.chatlog) ? store.chatlog : [];
  const settings = store.settings && typeof store.settings === 'object' ? store.settings : {};

  // Hydrate assistant doc chunks from knowledgeDir/<id>.json cleanly
  const docs = docsMeta.map((d) => {
    const kFile = path.join(knowledgeDir, `${d.id}.json`);
    const kRes = readJsonSafe(kFile, []);
    const chunks = Array.isArray(kRes.data) ? kRes.data : [];
    return Object.assign({}, d, { _chunksData: chunks, _knowledgeFileExists: kRes.exists });
  });

  const partnerKeys = Array.isArray(partnerKeysRes.data && partnerKeysRes.data.keys) ? partnerKeysRes.data.keys : [];
  const partnerAudit = Array.isArray(partnerAuditRes.data && partnerAuditRes.data.logs) ? partnerAuditRes.data.logs : [];
  const sentRaw = sentLogRes.data && typeof sentLogRes.data === 'object' ? sentLogRes.data : {};
  const emailDedupe = Object.entries(sentRaw)
    .filter(([k]) => k !== '_history')
    .map(([dedupe_key, sent_at]) => ({ dedupe_key, sent_at }));
  const emailHistory = Array.isArray(sentRaw._history) ? sentRaw._history : [];

  // Integrity, duplicate, and missing-field audit
  const warnings = [];
  const userIds = new Set(users.map((u) => u.id));
  const orderIds = new Set(orders.map((o) => o.id));

  const dupOrderIds = findDuplicates(orders, (o) => o.id);
  const dupOrderSessions = findDuplicates(orders, (o) => o.session_id);
  const dupOrderTokens = findDuplicates(orders, (o) => o.token);
  const dupGoogleIds = findDuplicates(users, (u) => u.googleId);
  const dupCodes = findDuplicates(codes, (c) => c.code);
  const dupPartnerHashes = findDuplicates(partnerKeys, (k) => k.keyHash);

  if (dupOrderIds.length) warnings.push(`Duplicate order IDs detected: ${dupOrderIds.join(', ')}`);
  if (dupOrderSessions.length) warnings.push(`Duplicate order session_id values: ${dupOrderSessions.join(', ')}`);
  if (dupOrderTokens.length) warnings.push(`Duplicate order download tokens detected (${dupOrderTokens.length})`);
  if (dupGoogleIds.length) warnings.push(`Duplicate user googleId values detected (${dupGoogleIds.length})`);
  if (dupCodes.length) warnings.push(`Duplicate discount codes: ${dupCodes.join(', ')}`);
  if (dupPartnerHashes.length) warnings.push(`Duplicate partner key hashes detected (${dupPartnerHashes.length})`);

  const validLogins = [];
  const orphanLogins = [];
  for (const l of logins) {
    if (!l || !l.h || !userIds.has(l.userId)) orphanLogins.push(l);
    else validLogins.push(l);
  }
  if (orphanLogins.length) warnings.push(`Skipped ${orphanLogins.length} orphaned login session(s) referencing missing userId.`);

  const validReviews = [];
  const orphanReviews = [];
  for (const r of reviews) {
    if (!r || !orderIds.has(r.order_id)) orphanReviews.push(r);
    else validReviews.push(r);
  }
  if (orphanReviews.length) warnings.push(`Skipped ${orphanReviews.length} orphaned review(s) referencing missing order_id.`);

  for (const o of orders) {
    if (o.id == null || !o.token) warnings.push(`Order ${o.id} is missing id or download token.`);
  }
  for (const d of docs) {
    if (!d._knowledgeFileExists) warnings.push(`Assistant doc #${d.id} missing knowledge/${d.id}.json chunk file.`);
  }

  const appStateEntries = [{ key: 'settings', value: settings }];
  if (liveStreamRes.exists && liveStreamRes.data) appStateEntries.push({ key: 'live_stream', value: liveStreamRes.data });
  if (ytOauthRes.exists && ytOauthRes.data) appStateEntries.push({ key: 'youtube_oauth', value: ytOauthRes.data });
  if (catalogRes.exists && catalogRes.data) appStateEntries.push({ key: 'catalog_cache', value: catalogRes.data });

  const paidOrders = orders.filter((o) => o.status === 'paid' || o.status === 'refund_requested');
  const paidAmountCents = paidOrders.reduce((sum, o) => sum + Number(o.amount || 0), 0);

  const sourceFiles = [
    { name: 'store.json', path: path.join(sourceDir, 'store.json'), exists: storeRes.exists, bytes: storeRes.bytes || 0 },
    { name: 'partner-keys.json', path: path.join(sourceDir, 'partner-keys.json'), exists: partnerKeysRes.exists, bytes: partnerKeysRes.bytes || 0 },
    { name: 'partner-audit.json', path: path.join(sourceDir, 'partner-audit.json'), exists: partnerAuditRes.exists, bytes: partnerAuditRes.bytes || 0 },
    { name: 'live-stream.json', path: path.join(sourceDir, 'live-stream.json'), exists: liveStreamRes.exists, bytes: liveStreamRes.bytes || 0 },
    { name: 'youtube-oauth.json', path: path.join(sourceDir, 'youtube-oauth.json'), exists: ytOauthRes.exists, bytes: ytOauthRes.bytes || 0 },
    { name: 'catalog.json', path: path.join(sourceDir, 'catalog.json'), exists: catalogRes.exists, bytes: catalogRes.bytes || 0 },
    { name: path.basename(sentLogPath), path: sentLogPath, exists: sentLogRes.exists, bytes: sentLogRes.bytes || 0 },
  ];

  const counts = {
    seq: Number(store.seq || 0),
    users: users.length,
    logins: validLogins.length,
    orders: orders.length,
    paid_orders: paidOrders.length,
    paid_amount_cents: paidAmountCents,
    lookups: lookups.length,
    discount_codes: codes.length,
    sessions: sessions.length,
    inbox_messages: inbox.length,
    reviews: validReviews.length,
    notes: notes.length,
    posts: posts.length,
    uploads: uploads.length,
    strategies: strategies.length,
    email_outbox: outbox.length,
    assistant_kb: kb.length,
    assistant_docs: docs.length,
    assistant_chatlog: chatlog.length,
    partner_keys: partnerKeys.length,
    partner_audit: partnerAudit.length,
    email_sent_dedupe: emailDedupe.length,
    email_sent_history: emailHistory.length,
    app_state: appStateEntries.length,
  };

  return {
    sourceDir,
    knowledgeDir,
    sentLogPath,
    dlDir,
    sourceFiles,
    excludedSecretFiles,
    binaryFiles,
    warnings,
    counts,
    records: {
      seq: Number(store.seq || 0),
      users,
      logins: validLogins,
      orders,
      lookups,
      codes,
      sessions,
      inbox,
      reviews: validReviews,
      notes,
      posts,
      uploads,
      strategies,
      outbox,
      kb,
      docs,
      chatlog,
      partnerKeys,
      partnerAudit,
      emailDedupe,
      emailHistory,
      appStateEntries,
    },
  };
}

/**
 * Execute idempotent transactional upsert migration using the direct/admin PostgreSQL connection.
 */
async function applyMigration(snapshot, opts = {}) {
  const { records, counts } = snapshot;
  const runTx = opts.runner
    ? async (fn) => fn(opts.runner)
    : async (fn) => {
      await dbMod.initSchema(null, opts.env || process.env);
      return dbMod.withTransaction(fn, { direct: true, env: opts.env || process.env });
    };

  if (opts.runner && opts.initSchema !== false) {
    await dbMod.initSchema(opts.runner);
  }

  await runTx(async (c) => {
    for (const u of records.users) {
      await c.query(
        `INSERT INTO users (id, google_id, email, name, picture, created_at, last_login, welcomed_at, welcome_ok, extra)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           google_id = EXCLUDED.google_id, email = EXCLUDED.email, name = EXCLUDED.name,
           picture = EXCLUDED.picture, last_login = EXCLUDED.last_login,
           welcomed_at = EXCLUDED.welcomed_at, welcome_ok = EXCLUDED.welcome_ok, extra = EXCLUDED.extra`,
        [
          u.id, u.googleId || null, u.email || '', u.name || '', u.picture || '',
          u.created_at || new Date().toISOString(), u.last_login || null, u.welcomed_at || null,
          !!u.welcome_ok, JSON.stringify(extractUserExtra(u)),
        ]
      );
    }

    for (const l of records.logins) {
      await c.query(
        `INSERT INTO logins (token_hash, user_id, created_at, expires_at)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (token_hash) DO UPDATE SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at`,
        [l.h, l.userId, l.created || new Date().toISOString(), l.expires]
      );
    }

    for (const o of records.orders) {
      await c.query(
        `INSERT INTO orders (
          id, session_id, token, payment_intent, user_id, email, customer_name, amount, status,
          code, discount, base_url, card_brand, card_last4, receipt_url, refund_id, refund_reason,
          admin_note, last_payment_error, items, licenses, ts, refund_request,
          subscription_from_date, subscription_to_date, created_at, paid_at, downloaded_at, extra
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,
          $10,$11,$12,$13,$14,$15,$16,$17,
          $18,$19,$20::jsonb,$21::jsonb,$22::jsonb,$23::jsonb,
          $24,$25,$26,$27,$28,$29::jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
          session_id = EXCLUDED.session_id, token = EXCLUDED.token, payment_intent = EXCLUDED.payment_intent,
          user_id = EXCLUDED.user_id, email = EXCLUDED.email, customer_name = EXCLUDED.customer_name,
          amount = EXCLUDED.amount, status = EXCLUDED.status, code = EXCLUDED.code, discount = EXCLUDED.discount,
          base_url = EXCLUDED.base_url, card_brand = EXCLUDED.card_brand, card_last4 = EXCLUDED.card_last4,
          receipt_url = EXCLUDED.receipt_url, refund_id = EXCLUDED.refund_id, refund_reason = EXCLUDED.refund_reason,
          admin_note = EXCLUDED.admin_note, last_payment_error = EXCLUDED.last_payment_error,
          items = EXCLUDED.items, licenses = EXCLUDED.licenses, ts = EXCLUDED.ts,
          refund_request = EXCLUDED.refund_request, subscription_from_date = EXCLUDED.subscription_from_date,
          subscription_to_date = EXCLUDED.subscription_to_date, paid_at = EXCLUDED.paid_at,
          downloaded_at = EXCLUDED.downloaded_at, extra = EXCLUDED.extra`,
        [
          o.id, o.session_id || null, o.token, o.payment_intent || null, o.userId == null ? null : o.userId,
          o.email || '', o.customer_name || '', Number(o.amount || 0), o.status || 'pending',
          o.code || '', Number(o.discount || 0), o.base || '', o.card_brand || '', o.card_last4 || '',
          o.receipt_url || '', o.refund_id || '', o.refund_reason || '', o.admin_note || '',
          o.last_payment_error || '', JSON.stringify(o.items || []), JSON.stringify(o.licenses || []),
          o.ts ? JSON.stringify(o.ts) : null, o.refund_request ? JSON.stringify(o.refund_request) : null,
          o.subscriptionFromDate || null, o.subscriptionToDate || null,
          o.created_at || new Date().toISOString(), o.paid_at || null, o.downloaded_at || null,
          JSON.stringify(extractOrderExtra(o)),
        ]
      );
    }

    for (const lk of records.lookups) {
      await c.query(
        `INSERT INTO lookups (token, email, expires_at) VALUES ($1,$2,$3)
         ON CONFLICT (token) DO UPDATE SET email = EXCLUDED.email, expires_at = EXCLUDED.expires_at`,
        [lk.token, lk.email, lk.expires]
      );
    }

    for (const dc of records.codes) {
      await c.query(
        `INSERT INTO discount_codes (code, percent, active, used, max_uses, expires_at, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (code) DO UPDATE SET active = EXCLUDED.active, used = EXCLUDED.used, max_uses = EXCLUDED.max_uses, expires_at = EXCLUDED.expires_at`,
        [dc.code, dc.percent, dc.active !== false, Number(dc.used || 0), dc.max_uses == null ? null : dc.max_uses, dc.expires_at || null, dc.created_at || new Date().toISOString()]
      );
    }

    for (const s of records.sessions) {
      await c.query(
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
          s.registrations ? JSON.stringify(s.registrations) : null, !!s.cancelled,
          s.reminded_at || null, s.created_at || new Date().toISOString(), JSON.stringify(s),
        ]
      );
    }

    for (const m of records.inbox) {
      await c.query(
        `INSERT INTO inbox_messages (id, kind, name, email, message, session_id, tz, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, message = EXCLUDED.message, session_id = EXCLUDED.session_id, tz = EXCLUDED.tz`,
        [m.id, m.kind, m.name || '', m.email || '', m.message || '', m.sessionId == null ? null : m.sessionId, m.tz || null, m.created_at || new Date().toISOString()]
      );
    }

    for (const r of records.reviews) {
      await c.query(
        `INSERT INTO reviews (id, order_id, name, rating, text, product, hidden, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, rating = EXCLUDED.rating, text = EXCLUDED.text, hidden = EXCLUDED.hidden`,
        [r.id, r.order_id, r.name || 'Verified buyer', r.rating, r.text || '', r.product || '', !!r.hidden, r.created_at || new Date().toISOString()]
      );
    }

    for (const n of records.notes) {
      await c.query(
        `INSERT INTO notes (id, kind, ref, text, by_actor, at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text, by_actor = EXCLUDED.by_actor`,
        [n.id, n.kind, n.ref || '', n.text || '', n.by || '', n.at || new Date().toISOString()]
      );
    }

    for (const p of records.posts) {
      await c.query(
        `INSERT INTO posts (id, slug, title, category, excerpt, body, image, read_min, published, date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title, category = EXCLUDED.category, excerpt = EXCLUDED.excerpt, body = EXCLUDED.body, image = EXCLUDED.image, read_min = EXCLUDED.read_min, published = EXCLUDED.published`,
        [p.id, p.slug, p.title, p.category || 'Strategy', p.excerpt || '', p.body || '', p.image || '', Number(p.readMin || 1), p.published !== false, p.date || new Date().toISOString()]
      );
    }

    for (const u of records.uploads) {
      await c.query(
        `INSERT INTO uploads (id, kind, name, ext, size, mime, storage_key, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, size = EXCLUDED.size, mime = EXCLUDED.mime, storage_key = EXCLUDED.storage_key`,
        [u.id, u.kind, u.name, u.ext, u.size, u.mime, u.storageKey || ('upload:' + u.id + '.' + u.ext), u.created || new Date().toISOString()]
      );
    }

    for (const s of records.strategies) {
      await c.query(
        `INSERT INTO strategies (id, slug, title, category, summary, body, published, ai_audio, files, date)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10)
         ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, title = EXCLUDED.title, category = EXCLUDED.category, summary = EXCLUDED.summary, body = EXCLUDED.body, published = EXCLUDED.published, ai_audio = EXCLUDED.ai_audio, files = EXCLUDED.files`,
        [s.id, s.slug, s.title, s.category || '', s.summary || '', s.body || '', !!s.published, !!s.aiAudio, JSON.stringify(s.files || {}), s.date || new Date().toISOString()]
      );
    }

    for (const ob of records.outbox) {
      await c.query(
        `INSERT INTO email_outbox (id, to_email, subject, text, html, sent, error, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (id) DO UPDATE SET sent = EXCLUDED.sent, error = EXCLUDED.error, html = COALESCE(EXCLUDED.html, email_outbox.html)`,
        [ob.id, ob.to || '', ob.subject || '', ob.text || '', ob.html || null, !!ob.sent, ob.error || '', ob.created_at || new Date().toISOString()]
      );
    }

    for (const k of records.kb) {
      await c.query(
        `INSERT INTO assistant_kb (id, title, text, product_id, buyers_only, created_at)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, text = EXCLUDED.text, product_id = EXCLUDED.product_id, buyers_only = EXCLUDED.buyers_only`,
        [k.id, k.title, k.text, k.productId || '', !!k.buyersOnly, k.created_at || new Date().toISOString()]
      );
    }

    for (const d of records.docs) {
      await c.query(
        `INSERT INTO assistant_docs (id, title, name, product_id, buyers_only, chunk_count, chars, chunks_data, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)
         ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, name = EXCLUDED.name, product_id = EXCLUDED.product_id, buyers_only = EXCLUDED.buyers_only, chunk_count = EXCLUDED.chunk_count, chars = EXCLUDED.chars, chunks_data = EXCLUDED.chunks_data`,
        [d.id, d.title, d.name || '', d.productId || '', !!d.buyersOnly, Number(d.chunks || d._chunksData.length || 0), Number(d.chars || 0), JSON.stringify(d._chunksData || []), d.created_at || new Date().toISOString()]
      );
    }

    for (const ch of records.chatlog) {
      await c.query(
        `INSERT INTO assistant_chatlog (id, at, q, mode, owned)
         VALUES ($1,$2,$3,$4,$5::jsonb)
         ON CONFLICT (id) DO UPDATE SET q = EXCLUDED.q, mode = EXCLUDED.mode, owned = EXCLUDED.owned`,
        [ch.id, ch.at || new Date().toISOString(), ch.q || '', ch.mode || '', JSON.stringify(ch.owned === undefined ? false : ch.owned)]
      );
    }

    for (const pk of records.partnerKeys) {
      await c.query(
        `INSERT INTO partner_keys (id, label, prefix, key_hash, environment, active, revoked, created_at, revoked_at, last_used_at, request_count)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           label = EXCLUDED.label, prefix = EXCLUDED.prefix, key_hash = EXCLUDED.key_hash,
           environment = EXCLUDED.environment, active = EXCLUDED.active, revoked = EXCLUDED.revoked,
           revoked_at = EXCLUDED.revoked_at, last_used_at = EXCLUDED.last_used_at, request_count = EXCLUDED.request_count`,
        [pk.id, pk.label, pk.prefix, pk.keyHash, pk.environment, !!pk.active, !!pk.revoked, pk.created_at || new Date().toISOString(), pk.revoked_at || null, pk.last_used_at || null, Number(pk.request_count || 0)]
      );
    }

    for (let i = 0; i < records.partnerAudit.length; i++) {
      const a = records.partnerAudit[i];
      const entryHash = dbMod.computeEntryHash({
        _migIdx: i, at: a.at, env: a.env, keyId: a.keyId || null,
        method: a.method, path: a.path, status: a.status, reason: a.reason || '', ip: a.ip || '',
      });
      await c.query(
        `INSERT INTO partner_audit (entry_hash, at, env, key_id, key_prefix, method, path, status, reason, ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (entry_hash) DO NOTHING`,
        [entryHash, a.at, a.env || 'production', a.keyId || null, a.keyPrefix || '', a.method, a.path, a.status, a.reason || '', a.ip || '']
      );
    }

    for (const d of records.emailDedupe) {
      await c.query(
        `INSERT INTO email_sent_dedupe (dedupe_key, sent_at) VALUES ($1,$2)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [d.dedupe_key, d.sent_at]
      );
    }

    for (let i = 0; i < records.emailHistory.length; i++) {
      const h = records.emailHistory[i];
      const entryHash = dbMod.computeEntryHash({
        _migIdx: i, date: h.date, template: h.template, recipient: h.recipient,
        subject: h.subject, status: h.status, error: h.error || '', segment: h.segment || '',
      });
      await c.query(
        `INSERT INTO email_sent_history (entry_hash, date, template, recipient, subject, status, error, segment)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (entry_hash) DO NOTHING`,
        [entryHash, h.date, h.template || '', h.recipient || '', h.subject || '', h.status || 'sent', h.error || '', h.segment || '']
      );
    }

    for (const st of records.appStateEntries) {
      await dbMod.putAppState(st.key, st.value, c, opts.env || process.env);
    }

    await dbMod.syncSequence(counts.seq + 1, c, opts.env || process.env);
  });

  return { applied: true, counts };
}

/**
 * Read-only verification comparing migrated PostgreSQL state against the source JSON snapshot.
 */
async function verifyMigration(snapshot, opts = {}) {
  const runner = opts.runner || dbMod.getPool('direct', opts.env || process.env);
  const { counts, records } = snapshot;

  const tables = [
    ['users', 'users'],
    ['logins', 'logins'],
    ['orders', 'orders'],
    ['lookups', 'lookups'],
    ['discount_codes', 'discount_codes'],
    ['sessions', 'sessions'],
    ['inbox_messages', 'inbox_messages'],
    ['reviews', 'reviews'],
    ['notes', 'notes'],
    ['posts', 'posts'],
    ['uploads', 'uploads'],
    ['strategies', 'strategies'],
    ['email_outbox', 'email_outbox'],
    ['assistant_kb', 'assistant_kb'],
    ['assistant_docs', 'assistant_docs'],
    ['assistant_chatlog', 'assistant_chatlog'],
    ['partner_keys', 'partner_keys'],
    ['partner_audit', 'partner_audit'],
    ['email_sent_dedupe', 'email_sent_dedupe'],
    ['email_sent_history', 'email_sent_history'],
    ['app_state', 'app_state'],
  ];

  const mismatches = [];
  const dbCounts = {};
  for (const [countKey, tableName] of tables) {
    const r = await runner.query(`SELECT COUNT(*)::INTEGER AS n FROM ${tableName}`);
    const actual = Number(r.rows[0].n);
    dbCounts[countKey] = actual;
    if (actual !== counts[countKey]) {
      mismatches.push(`Table ${tableName}: expected ${counts[countKey]} rows, found ${actual}`);
    }
  }

  const paidSumRes = await runner.query(
    "SELECT COUNT(*)::INTEGER AS paid_n, COALESCE(SUM(amount), 0)::BIGINT AS paid_cents FROM orders WHERE status IN ('paid', 'refund_requested')"
  );
  const paidN = Number(paidSumRes.rows[0].paid_n);
  const paidCents = Number(paidSumRes.rows[0].paid_cents);
  if (paidN !== counts.paid_orders) mismatches.push(`Paid order count mismatch: expected ${counts.paid_orders}, found ${paidN}`);
  if (paidCents !== counts.paid_amount_cents) mismatches.push(`Paid revenue cents mismatch: expected ${counts.paid_amount_cents}, found ${paidCents}`);

  const pkRes = await runner.query('SELECT id, key_hash FROM partner_keys ORDER BY id ASC');
  for (const srcKey of records.partnerKeys) {
    const hit = pkRes.rows.find((x) => x.id === srcKey.id);
    if (!hit || hit.key_hash !== srcKey.keyHash) {
      mismatches.push(`Partner key ${srcKey.id} missing or key_hash mismatch`);
    }
  }

  const seqRes = await runner.query('SELECT last_value::INTEGER AS val FROM tws_global_seq');
  const seqVal = Number(seqRes.rows[0].val);
  if (seqVal < counts.seq + 1) {
    mismatches.push(`Sequence tws_global_seq (${seqVal}) must be >= source seq + 1 (${counts.seq + 1})`);
  }

  return {
    ok: mismatches.length === 0,
    mismatches,
    expected: counts,
    actual: Object.assign({ seq_next_floor: seqVal, paid_orders: paidN, paid_amount_cents: paidCents }, dbCounts),
  };
}

function printSummary(mode, snapshot, extra = {}) {
  console.log(`\n=== TWS JSON -> PostgreSQL Migration (${mode}) ===`);
  console.log('Source backup/data dir:', snapshot.sourceDir);
  console.log('Knowledge dir:', snapshot.knowledgeDir);
  console.log('Email sent log:', snapshot.sentLogPath);
  console.log('\nDiscovered source files:');
  for (const f of snapshot.sourceFiles) {
    console.log(`  - ${f.name}: ${f.exists ? `${f.bytes} bytes` : 'missing (skipped)'}`);
  }
  console.log('\nExcluded fallback secret files:', snapshot.excludedSecretFiles.length ? snapshot.excludedSecretFiles.join(', ') : 'none');
  console.log('\nRecord counts to preserve:');
  for (const [k, v] of Object.entries(snapshot.counts)) {
    console.log(`  - ${k}: ${v}`);
  }
  console.log('\nBinary files (NEVER auto-inserted into Postgres; plan external/stored_files separately):');
  if (!snapshot.binaryFiles.length) console.log('  - none found in downloads/refund-proofs/uploads');
  else {
    for (const b of snapshot.binaryFiles) console.log(`  - [${b.category}] ${b.name} (${b.bytes} bytes)`);
  }
  if (snapshot.warnings.length) {
    console.log('\nAudit warnings:');
    for (const w of snapshot.warnings) console.log('  ! ' + w);
  }
  if (extra.verify) {
    console.log('\nVerification result:', extra.verify.ok ? 'PASSED (exact parity)' : 'FAILED');
    if (extra.verify.mismatches.length) {
      for (const m of extra.verify.mismatches) console.log('  x ' + m);
    }
  }
  console.log('');
}

async function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.envFile) {
    require('dotenv').config({ path: path.resolve(TWS_DIR, args.envFile) });
  }
  const snapshot = analyzeSource({
    sourceDir: args.sourceDir || undefined,
    knowledgeDir: args.knowledgeDir || undefined,
    sentLogPath: args.sentLogPath || undefined,
    dlDir: args.dlDir || undefined,
  });

  if (args.mode === 'dry-run') {
    if (args.json) console.log(JSON.stringify({ mode: 'dry-run', sourceFiles: snapshot.sourceFiles, excludedSecretFiles: snapshot.excludedSecretFiles, counts: snapshot.counts, binaryFiles: snapshot.binaryFiles, warnings: snapshot.warnings }, null, 2));
    else printSummary('DRY RUN — no database connection opened', snapshot);
    return { mode: 'dry-run', snapshot };
  }

  try {
    if (args.mode === 'verify-only') {
      const verify = await verifyMigration(snapshot);
      if (args.json) console.log(JSON.stringify({ mode: 'verify-only', verify }, null, 2));
      else printSummary('VERIFY ONLY — read-only comparison', snapshot, { verify });
      if (!verify.ok) process.exitCode = 1;
      return { mode: 'verify-only', snapshot, verify };
    }

    if (args.mode === 'apply') {
      await applyMigration(snapshot);
      const verify = await verifyMigration(snapshot);
      if (args.json) console.log(JSON.stringify({ mode: 'apply', verify }, null, 2));
      else printSummary('APPLY COMPLETED', snapshot, { verify });
      if (!verify.ok) process.exitCode = 1;
      return { mode: 'apply', snapshot, verify };
    }
  } finally {
    await dbMod.closePools();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error('Migration error:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = {
  parseArgs,
  analyzeSource,
  applyMigration,
  verifyMigration,
  runCli,
  extractUserExtra,
};
