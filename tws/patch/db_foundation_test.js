'use strict';
// Offline unit checks for tws/db.js (PostgreSQL foundation, Neon pooling config, schema & transaction helpers).
const assert = require('assert');
const dbMod = require('../db');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('PASS:', msg); }
  else { failed++; console.error('FAIL:', msg); }
}

async function run() {
  // 1. STORAGE_MODE resolution
  ok(dbMod.resolveStorageMode({}) === 'json', 'Empty STORAGE_MODE defaults to json');
  ok(dbMod.resolveStorageMode({ STORAGE_MODE: 'json' }) === 'json', 'STORAGE_MODE=json accepted');
  ok(dbMod.resolveStorageMode({ STORAGE_MODE: 'postgres' }) === 'postgres', 'STORAGE_MODE=postgres accepted');
  ok(dbMod.resolveStorageMode({ STORAGE_MODE: 'PG' }) === 'postgres', 'STORAGE_MODE=pg alias normalized to postgres');
  ok(!dbMod.isPostgresMode({}) && dbMod.isPostgresMode({ STORAGE_MODE: 'postgres' }), 'isPostgresMode helper accurate');

  let badModeErr = '';
  try { dbMod.resolveStorageMode({ STORAGE_MODE: 'sqlite' }); } catch (e) { badModeErr = e.message; }
  ok(/Invalid STORAGE_MODE/.test(badModeErr), 'Invalid STORAGE_MODE rejected cleanly');

  // 2. Pooled vs Direct connection resolution
  const urls = dbMod.getConnectionUrls({
    DATABASE_URL: 'postgresql://user:secret@ep-demo-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require',
    DIRECT_URL: 'postgresql://user:secret@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require',
  });
  ok(urls.hasPooled && urls.hasDirect && urls.isNeonPooled, 'Detects Neon pooled & direct URLs');
  ok(urls.pooledUrl.includes('-pooler.') && !urls.directUrl.includes('-pooler.'), 'Separates pooled vs direct hostnames');

  const fallbackUrls = dbMod.getConnectionUrls({
    DATABASE_URL: 'postgres://user:secret@ep-only-pooler.aws.neon.tech/neondb?sslmode=require',
  });
  ok(fallbackUrls.directUrl === fallbackUrls.pooledUrl, 'DIRECT_URL falls back cleanly to DATABASE_URL when omitted');

  // 3. Pool config (Render Free RAM + Neon PgBouncer + TLS)
  const neonCfg = dbMod.buildPoolConfig(urls.pooledUrl, {}, {});
  ok(neonCfg.max === 5 && neonCfg.idleTimeoutMillis === 20000 && neonCfg.connectionTimeoutMillis === 15000, 'Neon pool defaults fit Render Free');
  ok(neonCfg.ssl && neonCfg.ssl.rejectUnauthorized === true, 'Remote Neon connection enforces verified TLS');

  const localCfg = dbMod.buildPoolConfig('postgres://postgres:local@127.0.0.1:5432/tws_test', {}, {});
  ok(localCfg.ssl === false, 'Local test postgres disables TLS cleanly');

  let leakErr = '';
  try { dbMod.buildPoolConfig('mysql://user:verysecretpw@host/db'); } catch (e) { leakErr = e.message; }
  ok(/Missing valid PostgreSQL/.test(leakErr) && !leakErr.includes('verysecretpw'), 'Invalid URL error never leaks secret');

  // 4. Schema coverage check (safety review fields + unique constraints)
  const ddl = dbMod.SCHEMA_STATEMENTS.join('\n');
  const requiredTokens = [
    'CREATE SEQUENCE IF NOT EXISTS tws_global_seq START WITH 104',
    'CREATE TABLE IF NOT EXISTS users',
    'CREATE TABLE IF NOT EXISTS logins',
    'CREATE TABLE IF NOT EXISTS orders',
    'last_payment_error TEXT',
    'subscription_from_date TIMESTAMPTZ',
    'subscription_to_date TIMESTAMPTZ',
    'CREATE TABLE IF NOT EXISTS stripe_events',
    'CREATE TABLE IF NOT EXISTS sessions',
    'starts_at TEXT',
    'ends_at TEXT',
    'registration_open BOOLEAN',
    'registrations JSONB',
    'reminded_at TIMESTAMPTZ',
    'CREATE TABLE IF NOT EXISTS email_outbox',
    'html TEXT',
    'CREATE TABLE IF NOT EXISTS assistant_docs',
    'chunk_count INTEGER',
    'chunks_data JSONB',
    'CREATE TABLE IF NOT EXISTS partner_keys',
    'key_hash TEXT UNIQUE NOT NULL',
    'CREATE TABLE IF NOT EXISTS partner_audit',
    'entry_hash TEXT UNIQUE NOT NULL',
    'CREATE TABLE IF NOT EXISTS email_sent_dedupe',
    'CREATE TABLE IF NOT EXISTS email_sent_history',
    'CREATE TABLE IF NOT EXISTS app_state',
    'CREATE TABLE IF NOT EXISTS stored_files',
    'data BYTEA NOT NULL',
    'password_hash TEXT',
    'CREATE TABLE IF NOT EXISTS customer_sessions',
  ];
  const missing = requiredTokens.filter((t) => !ddl.includes(t));
  ok(missing.length === 0, 'Complete SQL DDL includes all safety-review tables and columns' + (missing.length ? ' missing=' + missing.join(',') : ''));

  // 5. Deterministic entry hash (order independent)
  const h1 = dbMod.computeEntryHash({ b: 2, a: 1, nested: { y: 'y', x: 'x' } });
  const h2 = dbMod.computeEntryHash({ nested: { x: 'x', y: 'y' }, a: 1, b: 2 });
  ok(h1 === h2 && h1.length === 64, 'computeEntryHash produces deterministic SHA-256 independent of key order');

  // 6. Transaction commit & rollback behavior (mocked client)
  const log = [];
  let released = 0;
  const mockPool = {
    async connect() {
      return {
        async query(sql, params) {
          log.push(String(sql).trim().split(/\s+/)[0]);
          if (/SELECT nextval/.test(sql)) return { rows: [{ id: 104 }] };
          if (/SELECT value FROM app_state/.test(sql)) return { rows: [{ value: { autoVerify: true } }] };
          if (/SELECT storage_key/.test(sql)) return { rows: [{ storage_key: 'dl:test.zip', filename: 'test.zip', data: Buffer.from('abc') }] };
          return { rows: [{ next_val: 105 }] };
        },
        release() { released++; },
      };
    },
    async query(sql, params) {
      log.push('POOL:' + String(sql).trim().split(/\s+/)[0]);
      if (/SELECT nextval/.test(sql)) return { rows: [{ id: 104 }] };
      if (/SELECT value FROM app_state/.test(sql)) return { rows: [{ value: { autoVerify: true } }] };
      if (/SELECT storage_key/.test(sql)) return { rows: [{ storage_key: 'dl:test.zip', filename: 'test.zip', data: Buffer.from('abc') }] };
      return { rows: [{ next_val: 105 }] };
    },
  };

  await dbMod.withTransaction(async (c) => { await c.query('INSERT INTO orders ...'); }, { pool: mockPool });
  ok(log[0] === 'BEGIN' && log[1] === 'INSERT' && log[2] === 'COMMIT' && released === 1, 'withTransaction runs BEGIN -> work -> COMMIT and releases client');

  log.length = 0;
  let caught = false;
  try {
    await dbMod.withTransaction(async () => { throw new Error('boom'); }, { pool: mockPool });
  } catch (e) { caught = e.message === 'boom'; }
  ok(caught && log[0] === 'BEGIN' && log[1] === 'ROLLBACK' && released === 2, 'withTransaction runs ROLLBACK on error and releases client');

  // 7. Schema init + helpers against mock runner
  log.length = 0;
  await dbMod.initSchema(mockPool);
  ok(log.length === dbMod.SCHEMA_STATEMENTS.length, `initSchema executes all ${dbMod.SCHEMA_STATEMENTS.length} statements`);

  const seqId = await dbMod.nextSeq(mockPool);
  const synced = await dbMod.syncSequence(103, mockPool);
  const stVal = await dbMod.getAppState('settings', {}, mockPool);
  await dbMod.putAppState('settings', { autoVerify: false }, mockPool);
  const stored = await dbMod.putStoredFile({ storageKey: 'dl:test.zip', category: 'product', filename: 'test.zip', mime: 'application/zip', data: Buffer.from('abc') }, mockPool);
  const loaded = await dbMod.getStoredFile('dl:test.zip', mockPool);
  await dbMod.deleteStoredFile('dl:test.zip', mockPool);
  const hc = await dbMod.healthCheck({ STORAGE_MODE: 'json' });

  ok(seqId === 104 && synced === 105, 'Sequence helpers query tws_global_seq cleanly');
  ok(stVal && stVal.autoVerify === true && stored.size === 3 && loaded.filename === 'test.zip', 'app_state and stored_files repository helpers operate cleanly');
  ok(hc.ok && hc.mode === 'json', 'healthCheck reports json mode without requiring Postgres');

  assert.strictEqual(failed, 0);
  console.log(`\nDB Foundation tests: ${passed} passed, ${failed} failed`);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
