'use strict';
// Offline verification of tws/scripts/migrate-json-to-pg.js without Neon credentials.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const mig = require('../scripts/migrate-json-to-pg');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('PASS:', msg); }
  else { failed++; console.error('FAIL:', msg); }
}

function makeMockMigrationRunner() {
  const store = {
    seq: 104,
    users: new Map(),
    logins: new Map(),
    orders: new Map(),
    lookups: new Map(),
    discount_codes: new Map(),
    sessions: new Map(),
    inbox_messages: new Map(),
    reviews: new Map(),
    notes: new Map(),
    posts: new Map(),
    uploads: new Map(),
    strategies: new Map(),
    email_outbox: new Map(),
    assistant_kb: new Map(),
    assistant_docs: new Map(),
    assistant_chatlog: new Map(),
    partner_keys: new Map(),
    partner_audit: new Map(),
    email_sent_dedupe: new Map(),
    email_sent_history: new Map(),
    app_state: new Map(),
    stored_files: new Map(),
  };

  async function query(sql, params = []) {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|CREATE SEQUENCE|CREATE TABLE|ALTER TABLE|CREATE INDEX)/.test(s)) return { rows: [], rowCount: 0 };
    if (/SELECT setval\(\s*'tws_global_seq'/.test(s)) {
      const floor = Number(params[0]);
      store.seq = Math.max(store.seq, floor);
      return { rows: [{ next_val: store.seq }], rowCount: 1 };
    }
    if (/SELECT last_value::INTEGER AS val FROM tws_global_seq/.test(s)) {
      return { rows: [{ val: store.seq }], rowCount: 1 };
    }
    if (/^INSERT INTO users/.test(s)) {
      store.users.set(params[0], { id: params[0], extra: JSON.parse(params[9]) });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO logins/.test(s)) {
      store.logins.set(params[0], { token_hash: params[0], user_id: params[1] });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO orders/.test(s)) {
      store.orders.set(params[0], { id: params[0], amount: params[7], status: params[8], extra: JSON.parse(params[28]) });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO lookups/.test(s)) { store.lookups.set(params[0], { token: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO discount_codes/.test(s)) { store.discount_codes.set(params[0], { code: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO sessions/.test(s)) { store.sessions.set(params[0], { id: params[0], raw: JSON.parse(params[18]) }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO inbox_messages/.test(s)) { store.inbox_messages.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO reviews/.test(s)) { store.reviews.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO notes/.test(s)) { store.notes.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO posts/.test(s)) { store.posts.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO uploads/.test(s)) { store.uploads.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO strategies/.test(s)) { store.strategies.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO email_outbox/.test(s)) { store.email_outbox.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO assistant_kb/.test(s)) { store.assistant_kb.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO assistant_docs/.test(s)) { store.assistant_docs.set(params[0], { id: params[0], chunks_data: JSON.parse(params[7]) }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO assistant_chatlog/.test(s)) { store.assistant_chatlog.set(params[0], { id: params[0] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO partner_keys/.test(s)) { store.partner_keys.set(params[0], { id: params[0], key_hash: params[3] }); return { rows: [], rowCount: 1 }; }
    if (/^INSERT INTO partner_audit/.test(s)) {
      if (!store.partner_audit.has(params[0])) store.partner_audit.set(params[0], { entry_hash: params[0] });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO email_sent_dedupe/.test(s)) {
      if (!store.email_sent_dedupe.has(params[0])) store.email_sent_dedupe.set(params[0], { dedupe_key: params[0] });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO email_sent_history/.test(s)) {
      if (!store.email_sent_history.has(params[0])) store.email_sent_history.set(params[0], { entry_hash: params[0] });
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO app_state/.test(s)) {
      store.app_state.set(params[0], JSON.parse(params[1]));
      return { rows: [], rowCount: 1 };
    }
    const cntMatch = /^SELECT COUNT\(\*\)::INTEGER AS n FROM (\w+)$/.exec(s);
    if (cntMatch) {
      return { rows: [{ n: store[cntMatch[1]].size }], rowCount: 1 };
    }
    if (/^SELECT COUNT\(\*\)::INTEGER AS paid_n/.test(s)) {
      const paid = Array.from(store.orders.values()).filter((o) => o.status === 'paid' || o.status === 'refund_requested');
      return { rows: [{ paid_n: paid.length, paid_cents: paid.reduce((a, b) => a + b.amount, 0) }], rowCount: 1 };
    }
    if (/^SELECT id, key_hash FROM partner_keys/.test(s)) {
      return { rows: Array.from(store.partner_keys.values()), rowCount: store.partner_keys.size };
    }
    throw new Error('Unexpected SQL in mock runner: ' + s);
  }

  return { store, query };
}

async function run() {
  // 1. CLI flag parsing safety
  ok(mig.parseArgs([]).mode === 'dry-run', 'Defaults safely to --dry-run when no flags supplied');
  ok(mig.parseArgs(['--verify-only']).mode === 'verify-only', 'Parses --verify-only mode');
  ok(mig.parseArgs(['--apply']).mode === 'apply', 'Parses --apply mode');

  // 2. Dry-run against the real 2026-12-16 backup (strictly read-only, zero DB)
  const realDry = mig.analyzeSource();
  ok(realDry.counts.orders === 29 && realDry.counts.users === 7 && realDry.counts.partner_keys === 1, 'Dry-run reads verified 2026-12-16 backup counts accurately');
  ok(realDry.excludedSecretFiles.some((f) => f.endsWith('nathan-token.txt')), 'Flags nathan-token.txt as excluded fallback secret');
  ok(realDry.binaryFiles.some((b) => b.name === 'order-flow-mastery.zip'), 'Reports binary archive separately without Postgres import');

  // 3. Mock directory test: legacy fields, duplicates, orphans, idempotent double --apply, verify mismatch
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-mig-'));
  try {
    const src = path.join(tmp, 'src');
    const know = path.join(src, 'knowledge');
    const dl = path.join(tmp, 'dl');
    fs.mkdirSync(know, { recursive: true });
    fs.mkdirSync(dl, { recursive: true });
    fs.writeFileSync(path.join(src, 'admin-token.txt'), 'secret-adm');
    fs.writeFileSync(path.join(src, 'nathan-token.txt'), 'secret-nath');
    fs.writeFileSync(path.join(dl, 'large-product.zip'), Buffer.alloc(1024, 1));
    fs.writeFileSync(path.join(know, '12.json'), JSON.stringify([{ title: 'Intro', text: 'Body' }]));

    const mockStore = {
      seq: 50,
      users: [{ id: 1, googleId: 'g_1', email: 'u@example.com', name: 'U', legacyTier: 'vip', created_at: '2026-12-01T00:00:00.000Z' }],
      logins: [
        { h: 'hash_valid', userId: 1, created: '2026-12-01T00:00:00.000Z', expires: '2027-01-01T00:00:00.000Z' },
        { h: 'hash_orphan', userId: 999, created: '2026-12-01T00:00:00.000Z', expires: '2027-01-01T00:00:00.000Z' },
      ],
      orders: [
        { id: 10, session_id: 'cs_10', token: 'tok_10', email: 'u@example.com', amount: 4900, status: 'paid', items: [{ id: 'p1', name: 'P1', quantity: 1 }], licenses: [{ id: 'p1', name: 'P1', key: 'AAAA-BBBB' }], legacyTag: 'early-bird', created_at: '2026-12-01T00:00:00.000Z' },
      ],
      codes: [{ code: 'VIP', percent: 20, active: true, used: 1 }],
      sessions: [{ id: 11, title: 'Live', startsAt: '2026-12-20T10:00:00Z', legacyTopic: 'Macro' }],
      inbox: [{ id: 12, kind: 'live', name: 'U', email: 'u@example.com', message: 'Hi', sessionId: 11, tz: 'UTC' }],
      reviews: [
        { id: 13, order_id: 10, name: 'U', rating: 5, text: 'Great', product: 'P1' },
        { id: 14, order_id: 999, name: 'Ghost', rating: 4, text: 'Orphan', product: 'P1' },
      ],
      notes: [], posts: [], uploads: {}, strategies: [], lookups: [], outbox: [], kb: [], chatlog: [],
      docs: [{ id: 12, title: 'Guide', chunks: 1, chars: 4 }],
      settings: { autoVerify: true },
    };
    fs.writeFileSync(path.join(src, 'store.json'), JSON.stringify(mockStore));
    fs.writeFileSync(path.join(src, 'partner-keys.json'), JSON.stringify({ keys: [{ id: 'pk_1', label: 'K', prefix: 'tws_live_1...', keyHash: 'h1', environment: 'production', active: true, revoked: false }] }));
    fs.writeFileSync(path.join(src, 'partner-audit.json'), JSON.stringify({
      logs: [
        { at: '2026-12-02T00:00:00.000Z', env: 'production', keyId: 'pk_1', method: 'GET', path: '/customers', status: 200 },
        { at: '2026-12-02T00:00:00.000Z', env: 'production', keyId: 'pk_1', method: 'GET', path: '/customers', status: 200 },
      ],
    }));
    fs.writeFileSync(path.join(src, 'live-stream.json'), JSON.stringify({ status: 'off', provider: 'youtube' }));
    fs.writeFileSync(path.join(src, 'youtube-oauth.json'), JSON.stringify({ channelId: 'ch1', refresh_token: 'mock' }));
    fs.writeFileSync(path.join(src, 'catalog.json'), JSON.stringify({ at: '2026-12-02T00:00:00.000Z', list: [] }));
    fs.writeFileSync(path.join(src, 'email-sent-log.json'), JSON.stringify({
      'welcome:u@example.com': '2026-12-01T00:00:00.000Z',
      _history: [
        { date: '2026-12-01T00:00:00.000Z', template: 'welcome', recipient: 'u@example.com', subject: 'Hi', status: 'sent' },
        { date: '2026-12-01T00:00:00.000Z', template: 'welcome', recipient: 'u@example.com', subject: 'Hi', status: 'sent' },
      ],
    }));

    const snap = mig.analyzeSource({ sourceDir: src, liveDataDir: src, knowledgeDir: know, dlDir: dl });
    ok(snap.counts.logins === 1 && snap.counts.reviews === 1, 'Filters orphaned login & review cleanly');
    ok(snap.warnings.some((w) => /orphaned login/i.test(w)) && snap.warnings.some((w) => /orphaned review/i.test(w)), 'Reports audit warnings for orphaned rows');
    ok(snap.excludedSecretFiles.length === 2, 'Excludes both admin-token.txt and nathan-token.txt');
    ok(snap.binaryFiles.some((b) => b.name === 'large-product.zip' && b.bytes === 1024), 'Reports binary ZIP separately without auto-importing');

    const runner = makeMockMigrationRunner();
    await mig.applyMigration(snap, { runner });
    const v1 = await mig.verifyMigration(snap, { runner });
    ok(v1.ok === true && v1.mismatches.length === 0, 'First apply + verify-only passes with exact parity');
    ok(runner.store.orders.get(10).extra.legacyTag === 'early-bird', 'Preserves unknown legacy fields on orders in extra JSONB');
    ok(runner.store.users.get(1).extra.legacyTier === 'vip', 'Preserves unknown legacy fields on users in extra JSONB');
    ok(runner.store.sessions.get(11).raw.legacyTopic === 'Macro', 'Preserves unknown legacy fields on sessions in raw JSONB');
    ok(runner.store.partner_audit.size === 2 && runner.store.email_sent_history.size === 2, 'Preserves identical-timestamp log rows distinctly');
    ok(runner.store.stored_files.size === 0, 'Does not auto-insert binary download files during migration');
    ok(runner.store.seq >= 51, 'Advances tws_global_seq past source store.seq');

    // Re-apply idempotency check
    await mig.applyMigration(snap, { runner });
    const v2 = await mig.verifyMigration(snap, { runner });
    ok(v2.ok === true && runner.store.partner_audit.size === 2 && runner.store.email_sent_history.size === 2 && runner.store.orders.size === 1, 'Second apply is 100% idempotent with 0 duplicate rows');

    // Intentional mismatch detection check
    runner.store.orders.delete(10);
    const vBad = await mig.verifyMigration(snap, { runner });
    ok(vBad.ok === false && vBad.mismatches.some((m) => /orders/.test(m)), 'verify-only detects missing record mismatch cleanly');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  assert.strictEqual(failed, 0);
  console.log(`\nMigration Script Offline tests: ${passed} passed, ${failed} failed`);
}

run().catch((e) => { console.error(e); process.exit(1); });
