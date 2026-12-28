'use strict';
/**
 * Dual-mode storage foundation for Trader WorkStation (TWS).
 *
 * - STORAGE_MODE=json (default when unset): preserves existing local JSON files in DATA_DIR/DL_DIR
 *   for offline tests and unmodified routes.
 * - STORAGE_MODE=postgres: connects to Neon PostgreSQL via pg.Pool using pooled DATABASE_URL
 *   for runtime traffic and optional unpooled DIRECT_URL for schema/migrations.
 *
 * Never connects automatically at require() time and never exposes credentials in logs/errors.
 */

const crypto = require('crypto');

const VALID_MODES = new Set(['json', 'postgres']);

/**
 * Resolve storage mode cleanly from environment variables.
 * Supports STORAGE_MODE=json | postgres (accepts 'pg' alias -> 'postgres').
 */
function resolveStorageMode(env = process.env) {
  const raw = String((env && env.STORAGE_MODE) || '').trim().toLowerCase();
  if (!raw) return 'json';
  const normalized = raw === 'pg' ? 'postgres' : raw;
  if (!VALID_MODES.has(normalized)) {
    throw new Error(`Invalid STORAGE_MODE "${raw}". Expected "json" or "postgres".`);
  }
  return normalized;
}

function isPostgresMode(env = process.env) {
  return resolveStorageMode(env) === 'postgres';
}

function isPostgresUrl(val) {
  return /^postgres(?:ql)?:\/\//i.test(String(val || '').trim());
}

/**
 * Extract pooled (runtime) and direct (DDL/migration) PostgreSQL URLs without leaking secrets.
 */
function getConnectionUrls(env = process.env) {
  const pooledRaw = String((env && env.DATABASE_URL) || '').trim();
  const directRaw = String((env && env.DIRECT_URL) || '').trim();
  const pooledUrl = pooledRaw || directRaw;
  const directUrl = directRaw || pooledRaw;
  return {
    pooledUrl,
    directUrl,
    hasPooled: isPostgresUrl(pooledRaw),
    hasDirect: isPostgresUrl(directRaw),
    isNeonPooled: /-pooler\./i.test(pooledUrl),
  };
}

/**
 * Build a pg.Pool configuration safe for Render Free (512 MB RAM) and Neon PgBouncer pooling.
 */
function buildPoolConfig(connectionString, opts = {}, env = process.env) {
  if (!isPostgresUrl(connectionString)) {
    throw new Error('Missing valid PostgreSQL connection string (DATABASE_URL or DIRECT_URL).');
  }
  const isLocal = /@(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(connectionString);
  const sslDisabled = /[?&]sslmode=disable(?:&|$)/i.test(connectionString);
  const ssl = sslDisabled || isLocal ? false : { rejectUnauthorized: true };

  const maxRaw = Number(opts.max || (env && env.PG_POOL_MAX));
  const max = Number.isFinite(maxRaw) && maxRaw >= 1 ? Math.min(20, Math.floor(maxRaw)) : 5;
  const idleRaw = Number(opts.idleTimeoutMillis || (env && env.PG_IDLE_TIMEOUT_MS));
  const idleTimeoutMillis = Number.isFinite(idleRaw) && idleRaw >= 1000 ? Math.floor(idleRaw) : 20000;
  const connRaw = Number(opts.connectionTimeoutMillis || (env && env.PG_CONNECT_TIMEOUT_MS));
  const connectionTimeoutMillis = Number.isFinite(connRaw) && connRaw >= 1000 ? Math.floor(connRaw) : 15000;

  return {
    connectionString,
    max,
    idleTimeoutMillis,
    connectionTimeoutMillis,
    allowExitOnIdle: opts.allowExitOnIdle !== false,
    ssl,
  };
}

const pools = new Map();

/**
 * Lazily acquire a cached pg.Pool ('pooled' for runtime traffic, 'direct' for schema/migrations).
 */
function getPool(kind = 'pooled', env = process.env) {
  const urls = getConnectionUrls(env);
  const targetUrl = kind === 'direct' ? urls.directUrl : urls.pooledUrl;
  if (!isPostgresUrl(targetUrl)) {
    throw new Error(
      kind === 'direct'
        ? 'Missing valid PostgreSQL URL for direct connection (set DIRECT_URL or DATABASE_URL).'
        : 'Missing valid PostgreSQL URL for pooled connection (set DATABASE_URL).'
    );
  }
  const cacheKey = `${kind}:${targetUrl}`;
  if (pools.has(cacheKey)) return pools.get(cacheKey);

  const { Pool } = require('pg');
  const pool = new Pool(buildPoolConfig(targetUrl, kind === 'direct' ? { max: 2 } : {}, env));
  pool.on('error', (err) => {
    console.error(`[pg-pool:${kind}]`, err && err.message ? err.message : String(err));
  });
  pools.set(cacheKey, pool);
  return pool;
}

async function closePools() {
  const active = Array.from(pools.values());
  pools.clear();
  await Promise.all(active.map((p) => p.end().catch(() => {})));
}

/**
 * Execute callback inside an explicit PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK).
 */
async function withTransaction(fn, opts = {}) {
  const runner = opts.pool || getPool(opts.direct ? 'direct' : 'pooled', opts.env || process.env);
  const client = await runner.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Deterministic SHA-256 hash for canonical JSON objects (used to deduplicate audit & email history rows).
 */
function canonicalJson(val) {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return '[' + val.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(val).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(val[k])).join(',') + '}';
}

function computeEntryHash(obj) {
  return crypto.createHash('sha256').update(canonicalJson(obj)).digest('hex');
}

/**
 * Complete idempotent PostgreSQL DDL schema preserving every store.json collection,
 * nested JSONB fields, missing safety-review columns, and auxiliary files.
 */
const SCHEMA_STATEMENTS = [
  `CREATE SEQUENCE IF NOT EXISTS tws_global_seq START WITH 104`,

  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    google_id TEXT UNIQUE,
    email TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    picture TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login TIMESTAMPTZ,
    welcomed_at TIMESTAMPTZ,
    welcome_ok BOOLEAN NOT NULL DEFAULT FALSE,
    extra JSONB NOT NULL DEFAULT '{}'::jsonb
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email))`,

  `CREATE TABLE IF NOT EXISTS logins (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_logins_expires ON logins (expires_at)`,

  `CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY,
    session_id TEXT UNIQUE,
    token TEXT UNIQUE NOT NULL,
    payment_intent TEXT,
    user_id INTEGER,
    email TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '',
    amount INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    code TEXT NOT NULL DEFAULT '',
    discount INTEGER NOT NULL DEFAULT 0,
    base_url TEXT NOT NULL DEFAULT '',
    card_brand TEXT NOT NULL DEFAULT '',
    card_last4 TEXT NOT NULL DEFAULT '',
    receipt_url TEXT NOT NULL DEFAULT '',
    refund_id TEXT NOT NULL DEFAULT '',
    refund_reason TEXT NOT NULL DEFAULT '',
    admin_note TEXT NOT NULL DEFAULT '',
    last_payment_error TEXT NOT NULL DEFAULT '',
    items JSONB NOT NULL DEFAULT '[]'::jsonb,
    licenses JSONB NOT NULL DEFAULT '[]'::jsonb,
    ts JSONB,
    refund_request JSONB,
    subscription_from_date TIMESTAMPTZ,
    subscription_to_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at TIMESTAMPTZ,
    downloaded_at TIMESTAMPTZ,
    extra JSONB NOT NULL DEFAULT '{}'::jsonb
  )`,
  `CREATE INDEX IF NOT EXISTS idx_orders_email_lower ON orders (LOWER(email))`,
  `CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_payment_intent ON orders (payment_intent)`,
  `CREATE INDEX IF NOT EXISTS idx_orders_ts_gin ON orders USING GIN (ts)`,

  `CREATE TABLE IF NOT EXISTS stripe_events (
    event_id TEXT PRIMARY KEY,
    event_type TEXT NOT NULL,
    processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS lookups (
    token TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_lookups_expires ON lookups (expires_at)`,

  `CREATE TABLE IF NOT EXISTS discount_codes (
    code TEXT PRIMARY KEY,
    percent INTEGER NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    used INTEGER NOT NULL DEFAULT 0,
    max_uses INTEGER,
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    start_at TEXT NOT NULL DEFAULT '',
    starts_at TEXT NOT NULL DEFAULT '',
    ends_at TEXT NOT NULL DEFAULT '',
    tz TEXT NOT NULL DEFAULT 'UTC',
    duration_min INTEGER NOT NULL DEFAULT 60,
    capacity INTEGER,
    spots INTEGER,
    status TEXT NOT NULL DEFAULT '',
    join_url TEXT NOT NULL DEFAULT '',
    open BOOLEAN NOT NULL DEFAULT TRUE,
    registration_open BOOLEAN,
    registrations JSONB,
    cancelled BOOLEAN NOT NULL DEFAULT FALSE,
    reminded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    raw JSONB NOT NULL DEFAULT '{}'::jsonb
  )`,

  `CREATE TABLE IF NOT EXISTS inbox_messages (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    session_id INTEGER,
    tz TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_inbox_kind_session ON inbox_messages (kind, session_id)`,

  `CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY,
    order_id INTEGER UNIQUE NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT 'Verified buyer',
    rating INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    product TEXT NOT NULL DEFAULT '',
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL,
    ref TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    by_actor TEXT NOT NULL DEFAULT '',
    at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Strategy',
    excerpt TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    image TEXT NOT NULL DEFAULT '',
    read_min INTEGER NOT NULL DEFAULT 1,
    published BOOLEAN NOT NULL DEFAULT TRUE,
    date TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    mime TEXT NOT NULL,
    storage_key TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS strategies (
    id INTEGER PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    published BOOLEAN NOT NULL DEFAULT FALSE,
    ai_audio BOOLEAN NOT NULL DEFAULT FALSE,
    files JSONB NOT NULL DEFAULT '{}'::jsonb,
    date TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS email_outbox (
    id INTEGER PRIMARY KEY,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    html TEXT,
    sent BOOLEAN NOT NULL DEFAULT FALSE,
    error TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS assistant_kb (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    product_id TEXT NOT NULL DEFAULT '',
    buyers_only BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS assistant_docs (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT '',
    product_id TEXT NOT NULL DEFAULT '',
    buyers_only BOOLEAN NOT NULL DEFAULT FALSE,
    chunk_count INTEGER NOT NULL DEFAULT 0,
    chars INTEGER NOT NULL DEFAULT 0,
    chunks_data JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS assistant_chatlog (
    id INTEGER PRIMARY KEY,
    at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    q TEXT NOT NULL,
    mode TEXT NOT NULL,
    owned JSONB NOT NULL DEFAULT 'false'::jsonb
  )`,

  `CREATE TABLE IF NOT EXISTS partner_keys (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    prefix TEXT NOT NULL,
    key_hash TEXT UNIQUE NOT NULL,
    environment TEXT NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked_at TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ,
    request_count INTEGER NOT NULL DEFAULT 0
  )`,

  `CREATE TABLE IF NOT EXISTS partner_audit (
    id BIGSERIAL PRIMARY KEY,
    entry_hash TEXT UNIQUE NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    env TEXT NOT NULL,
    key_id TEXT,
    key_prefix TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL,
    path TEXT NOT NULL,
    status INTEGER NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_partner_audit_at ON partner_audit (at DESC)`,

  `CREATE TABLE IF NOT EXISTS email_sent_dedupe (
    dedupe_key TEXT PRIMARY KEY,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS email_sent_history (
    id BIGSERIAL PRIMARY KEY,
    entry_hash TEXT UNIQUE NOT NULL,
    date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    template TEXT NOT NULL,
    recipient TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT NOT NULL DEFAULT '',
    segment TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE INDEX IF NOT EXISTS idx_email_history_date ON email_sent_history (date DESC)`,

  `CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `CREATE TABLE IF NOT EXISTS stored_files (
    storage_key TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT 'application/octet-stream',
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,

  `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT`,
  `ALTER TABLE users ADD COLUMN IF NOT EXISTS password_set_at TIMESTAMPTZ`,
  `ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`,
  `ALTER TABLE discount_codes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS original_amount INTEGER`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS scheduled_activation_at TIMESTAMPTZ`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS reference_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS request_key TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS notification_status TEXT NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS notification_recipient TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS notification_sent_at TIMESTAMPTZ`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS notification_error TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE inbox_messages ADD COLUMN IF NOT EXISTS notification_attempts INTEGER NOT NULL DEFAULT 0`,
  `CREATE INDEX IF NOT EXISTS idx_inbox_req_key ON inbox_messages (request_key) WHERE request_key <> ''`,

  `CREATE TABLE IF NOT EXISTS customer_sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash TEXT NOT NULL,
    access_jti TEXT NOT NULL DEFAULT '',
    access_expires_at TIMESTAMPTZ NOT NULL,
    refresh_expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    user_agent TEXT NOT NULL DEFAULT '',
    ip TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_customer_sessions_user ON customer_sessions (user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_customer_sessions_rhash ON customer_sessions (refresh_token_hash)`,

  `CREATE TABLE IF NOT EXISTS indicator_sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    indicator_code TEXT NOT NULL,
    customer_id TEXT NOT NULL,
    connection_id TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, indicator_code, customer_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_indicator_sessions_lookup ON indicator_sessions (user_id, indicator_code, created_at, id)`,
];

/**
 * Initialize all tables, sequences, and indexes idempotently.
 */
async function initSchema(runner = null, env = process.env) {
  if (runner) {
    for (const sql of SCHEMA_STATEMENTS) await runner.query(sql);
    return;
  }
  await withTransaction(
    async (client) => {
      for (const sql of SCHEMA_STATEMENTS) await client.query(sql);
    },
    { direct: true, env }
  );
}

/**
 * Allocate the next globally unique sequential integer ID from PostgreSQL.
 */
async function nextSeq(runner = null, env = process.env) {
  const target = runner || getPool('pooled', env);
  const res = await target.query("SELECT nextval('tws_global_seq')::INTEGER AS id");
  return res.rows[0].id;
}

/**
 * Advance tws_global_seq above existing max IDs and legacy store.seq without moving backwards.
 */
async function syncSequence(minNextValue, runner = null, env = process.env) {
  const target = runner || getPool('direct', env);
  const floorVal = Math.max(104, Number(minNextValue) || 104);
  const sql = `
    SELECT setval(
      'tws_global_seq',
      GREATEST(
        $1::BIGINT,
        COALESCE((SELECT MAX(id) FROM users), 0) + 1,
        COALESCE((SELECT MAX(id) FROM orders), 0) + 1,
        COALESCE((SELECT MAX(id) FROM sessions), 0) + 1,
        COALESCE((SELECT MAX(id) FROM inbox_messages), 0) + 1,
        COALESCE((SELECT MAX(id) FROM reviews), 0) + 1,
        COALESCE((SELECT MAX(id) FROM notes), 0) + 1,
        COALESCE((SELECT MAX(id) FROM posts), 0) + 1,
        COALESCE((SELECT MAX(id) FROM strategies), 0) + 1,
        COALESCE((SELECT MAX(id) FROM email_outbox), 0) + 1,
        COALESCE((SELECT MAX(id) FROM assistant_kb), 0) + 1,
        COALESCE((SELECT MAX(id) FROM assistant_docs), 0) + 1,
        COALESCE((SELECT MAX(id) FROM assistant_chatlog), 0) + 1
      ),
      false
    ) AS next_val
  `;
  const res = await target.query(sql, [floorVal]);
  return Number(res.rows[0].next_val);
}

async function getAppState(key, fallback = {}, runner = null, env = process.env) {
  const target = runner || getPool('pooled', env);
  const res = await target.query('SELECT value FROM app_state WHERE key = $1', [key]);
  return res.rows.length ? res.rows[0].value : fallback;
}

async function putAppState(key, value, runner = null, env = process.env) {
  const target = runner || getPool('pooled', env);
  await target.query(
    `INSERT INTO app_state (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value == null ? {} : value)]
  );
}

async function putStoredFile({ storageKey, category, filename, mime, data }, runner = null, env = process.env) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const target = runner || getPool('pooled', env);
  await target.query(
    `INSERT INTO stored_files (storage_key, category, filename, mime, size, sha256, data)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (storage_key) DO UPDATE SET
       category = EXCLUDED.category,
       filename = EXCLUDED.filename,
       mime = EXCLUDED.mime,
       size = EXCLUDED.size,
       sha256 = EXCLUDED.sha256,
       data = EXCLUDED.data`,
    [storageKey, category, filename, mime || 'application/octet-stream', buf.length, sha256, buf]
  );
  return { storageKey, size: buf.length, sha256 };
}

async function getStoredFile(storageKey, runner = null, env = process.env) {
  const target = runner || getPool('pooled', env);
  const res = await target.query(
    'SELECT storage_key, category, filename, mime, size, sha256, data, created_at FROM stored_files WHERE storage_key = $1',
    [storageKey]
  );
  return res.rows[0] || null;
}

async function deleteStoredFile(storageKey, runner = null, env = process.env) {
  const target = runner || getPool('pooled', env);
  await target.query('DELETE FROM stored_files WHERE storage_key = $1', [storageKey]);
}

async function healthCheck(env = process.env) {
  const mode = resolveStorageMode(env);
  if (mode === 'json') return { ok: true, mode: 'json' };
  const pool = getPool('pooled', env);
  await pool.query('SELECT 1');
  return { ok: true, mode: 'postgres' };
}

module.exports = {
  SCHEMA_STATEMENTS,
  resolveStorageMode,
  isPostgresMode,
  isPostgresUrl,
  getConnectionUrls,
  buildPoolConfig,
  getPool,
  closePools,
  withTransaction,
  computeEntryHash,
  initSchema,
  nextSeq,
  syncSequence,
  getAppState,
  putAppState,
  putStoredFile,
  getStoredFile,
  deleteStoredFile,
  healthCheck,
};
