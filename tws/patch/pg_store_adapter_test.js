'use strict';
// Offline verification of Stage 2 PostgreSQL adapters (pg-store, atomic webhook & Customer ID transitions,
// Partner API store, sent-log hydration, and Resend Buffer attachment encoding) using a mocked pg.Pool.
const assert = require('assert');
const { createPgStore } = require('../pg-store');
const sentLog = require('../tws-emails/sent-log');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('PASS:', msg); }
  else { failed++; console.error('FAIL:', msg); }
}

function makeFakePgPool() {
  const tables = {
    seq: 104,
    orders: new Map(),
    users: new Map(),
    logins: new Map(),
    codes: new Map([['SAVE10', { code: 'SAVE10', percent: 10, active: true, used: 0, max_uses: 5, expires_at: null, created_at: new Date().toISOString() }]]),
    stripe_events: new Set(),
    partner_keys: new Map(),
    partner_audit: [],
    email_sent_dedupe: new Map(),
    email_sent_history: [],
    app_state: new Map(),
    stored_files: new Map(),
    assistant_docs: new Map(),
    posts: new Map(),
    inbox_messages: new Map(),
    indicator_sessions: [],
  };

  async function query(sql, params = []) {
    const s = String(sql).replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [], rowCount: 0 };
    if (/SELECT nextval\('tws_global_seq'\)/.test(s)) {
      const id = tables.seq++;
      return { rows: [{ id }], rowCount: 1 };
    }
    if (/^INSERT INTO stripe_events/.test(s)) {
      const [id] = params;
      if (tables.stripe_events.has(id)) return { rows: [], rowCount: 0 };
      tables.stripe_events.add(id);
      return { rows: [{ event_id: id }], rowCount: 1 };
    }
    if (/^INSERT INTO orders/.test(s)) {
      const row = {
        id: params[0], session_id: params[1], token: params[2], payment_intent: params[3],
        user_id: params[4], email: params[5], customer_name: params[6], amount: params[7], original_amount: params[8],
        status: params[9], code: params[10], discount: params[11], base_url: params[12], card_brand: params[13], card_last4: params[14],
        receipt_url: params[15], refund_id: params[16], refund_reason: params[17], admin_note: params[18],
        last_payment_error: params[19], items: JSON.parse(params[20]), licenses: JSON.parse(params[21]),
        ts: params[22] ? JSON.parse(params[22]) : null, refund_request: params[23] ? JSON.parse(params[23]) : null,
        subscription_from_date: params[24], subscription_to_date: params[25],
        scheduled_activation_at: params[26], activated_at: params[27],
        created_at: params[28], paid_at: params[29], downloaded_at: params[30], extra: JSON.parse(params[31]),
      };
      tables.orders.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (/^SELECT \* FROM orders WHERE id = \$1$/.test(s)) {
      const r = tables.orders.get(params[0]);
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }
    if (/^UPDATE orders SET status = 'paid'/.test(s)) {
      const [orderId, paidAt, paymentIntent, email, customerName, licensesJson, tsJson, itemsJson, subFrom, subTo, schedAct, actAt] = params;
      const r = tables.orders.get(orderId);
      if (!r || !['pending', 'expired'].includes(r.status)) return { rows: [], rowCount: 0 };
      const updated = Object.assign({}, r, {
        status: 'paid',
        paid_at: r.paid_at || paidAt,
        payment_intent: paymentIntent || r.payment_intent,
        email,
        customer_name: customerName,
        licenses: JSON.parse(licensesJson),
        ts: tsJson ? JSON.parse(tsJson) : r.ts,
        items: itemsJson ? JSON.parse(itemsJson) : r.items,
        subscription_from_date: r.subscription_from_date || subFrom || null,
        subscription_to_date: r.subscription_to_date || subTo || null,
        scheduled_activation_at: r.scheduled_activation_at || schedAct || null,
        activated_at: r.activated_at || actAt || null,
      });
      tables.orders.set(orderId, updated);
      return { rows: [updated], rowCount: 1 };
    }
    if (/^UPDATE orders SET scheduled_activation_at = COALESCE/.test(s)) {
      const [orderId, schedAct, actAt, itemsJson, subFrom, subTo] = params;
      const r = tables.orders.get(orderId);
      if (!r || !['paid', 'refund_requested'].includes(r.status)) return { rows: [], rowCount: 0 };
      const updated = Object.assign({}, r, {
        scheduled_activation_at: r.scheduled_activation_at || schedAct || null,
        activated_at: r.activated_at || actAt || null,
        items: itemsJson ? JSON.parse(itemsJson) : r.items,
        subscription_from_date: r.subscription_from_date || subFrom || null,
        subscription_to_date: r.subscription_to_date || subTo || null,
      });
      tables.orders.set(orderId, updated);
      return { rows: [updated], rowCount: 1 };
    }
    if (/^UPDATE discount_codes SET used = used \+ 1 WHERE code = \$1$/.test(s)) {
      const c = tables.codes.get(params[0]);
      if (c) c.used += 1;
      return { rows: [], rowCount: c ? 1 : 0 };
    }
    if (/^UPDATE orders SET ts = \$3::jsonb WHERE id = \$1 AND COALESCE/.test(s)) {
      const [orderId, allowed, tsJson] = params;
      const r = tables.orders.get(orderId);
      const curSt = (r && r.ts && r.ts.status) || 'awaiting_id';
      if (!r || !allowed.includes(curSt)) return { rows: [], rowCount: 0 };
      const updated = Object.assign({}, r, { ts: JSON.parse(tsJson) });
      tables.orders.set(orderId, updated);
      return { rows: [updated], rowCount: 1 };
    }
    if (/^INSERT INTO partner_keys/.test(s)) {
      const row = {
        id: params[0], label: params[1], prefix: params[2], key_hash: params[3], environment: params[4],
        active: params[5], revoked: params[6], created_at: params[7], revoked_at: params[8],
        last_used_at: params[9], request_count: params[10],
      };
      tables.partner_keys.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (/^SELECT \* FROM partner_keys WHERE key_hash = \$1/.test(s)) {
      const r = Array.from(tables.partner_keys.values()).find(k => k.key_hash === params[0]);
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT \* FROM partner_keys WHERE id = \$1 AND environment = \$2$/.test(s)) {
      const r = tables.partner_keys.get(params[0]);
      const match = r && r.environment === params[1] ? [r] : [];
      return { rows: match, rowCount: match.length };
    }
    if (/^UPDATE partner_keys SET active = FALSE, revoked = TRUE/.test(s)) {
      const r = tables.partner_keys.get(params[0]);
      if (r) { r.active = false; r.revoked = true; r.revoked_at = r.revoked_at || params[1]; }
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }
    if (/^INSERT INTO partner_audit/.test(s)) {
      if (!tables.partner_audit.some(x => x.entry_hash === params[0])) {
        tables.partner_audit.push({ entry_hash: params[0], at: params[1], env: params[2], key_id: params[3], key_prefix: params[4], method: params[5], path: params[6], status: params[7], reason: params[8], ip: params[9] });
      }
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO email_sent_dedupe/.test(s)) {
      if (!tables.email_sent_dedupe.has(params[0])) tables.email_sent_dedupe.set(params[0], params[1]);
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT dedupe_key, sent_at FROM email_sent_dedupe/.test(s)) {
      return { rows: Array.from(tables.email_sent_dedupe.entries()).map(([dedupe_key, sent_at]) => ({ dedupe_key, sent_at })), rowCount: tables.email_sent_dedupe.size };
    }
    if (/^INSERT INTO email_sent_history/.test(s)) {
      if (!tables.email_sent_history.some(x => x.entry_hash === params[0])) {
        tables.email_sent_history.push({ entry_hash: params[0], date: params[1], template: params[2], recipient: params[3], subject: params[4], status: params[5], error: params[6], segment: params[7] });
      }
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT \* FROM \(SELECT \* FROM email_sent_history/.test(s)) {
      return { rows: tables.email_sent_history, rowCount: tables.email_sent_history.length };
    }
    if (/^INSERT INTO assistant_docs/.test(s)) {
      tables.assistant_docs.set(params[0], { id: params[0], title: params[1], chunk_count: params[5], chunks_data: JSON.parse(params[7]) });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT chunks_data FROM assistant_docs WHERE id = \$1$/.test(s)) {
      const r = tables.assistant_docs.get(params[0]);
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }
    if (/^INSERT INTO stored_files/.test(s)) {
      tables.stored_files.set(params[0], { storage_key: params[0], category: params[1], filename: params[2], mime: params[3], size: params[4], sha256: params[5], data: params[6] });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT storage_key.*FROM stored_files WHERE storage_key = \$1$/.test(s)) {
      const r = tables.stored_files.get(params[0]);
      return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
    }
    if (/^INSERT INTO inbox_messages/.test(s)) {
      const row = {
        id: params[0], kind: params[1], name: params[2], email: params[3],
        subject: params[4], category: params[5], message: params[6],
        reference_id: params[7], request_key: params[8],
        notification_status: params[9], notification_recipient: params[10],
        notification_sent_at: params[11], notification_error: params[12],
        notification_attempts: params[13], session_id: params[14], tz: params[15], created_at: params[16],
      };
      tables.inbox_messages.set(row.id, row);
      return { rows: [row], rowCount: 1 };
    }
    if (/^UPDATE inbox_messages SET notification_status =/.test(s)) {
      const r = tables.inbox_messages.get(params[0]);
      if (!r) return { rows: [], rowCount: 0 };
      Object.assign(r, {
        notification_status: params[1],
        notification_recipient: params[2] || r.notification_recipient,
        notification_sent_at: params[3] || r.notification_sent_at,
        notification_error: params[4],
        notification_attempts: params[5],
      });
      return { rows: [r], rowCount: 1 };
    }
    if (/^SELECT COUNT\(\*\)::INTEGER AS n FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = \$2$/.test(s)) {
      const n = tables.indicator_sessions.filter(r => r.user_id === params[0] && String(r.indicator_code).toLowerCase() === String(params[1]).toLowerCase()).length;
      return { rows: [{ n }], rowCount: 1 };
    }
    if (/^SELECT LOWER\(indicator_code\) AS indicator_code, COUNT\(\*\)::INTEGER AS n FROM indicator_sessions WHERE user_id = \$1 GROUP BY LOWER\(indicator_code\)$/.test(s)) {
      const grp = new Map();
      for (const r of tables.indicator_sessions) {
        if (r.user_id !== params[0]) continue;
        const k = String(r.indicator_code || '').toLowerCase();
        grp.set(k, (grp.get(k) || 0) + 1);
      }
      return { rows: Array.from(grp.entries()).map(([indicator_code, n]) => ({ indicator_code, n })), rowCount: grp.size };
    }
    if (/^SELECT DISTINCT user_id, LOWER\(indicator_code\) AS indicator_code FROM indicator_sessions$/.test(s)) {
      const grp = new Set();
      const rows = [];
      for (const r of tables.indicator_sessions) {
        const k = `${r.user_id}|${String(r.indicator_code || '').toLowerCase()}`;
        if (!grp.has(k)) { grp.add(k); rows.push({ user_id: r.user_id, indicator_code: String(r.indicator_code || '').toLowerCase() }); }
      }
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT id FROM users WHERE id = \$1 FOR UPDATE$/.test(s)) {
      return { rows: [{ id: params[0] }], rowCount: 1 };
    }
    if (/^DELETE FROM indicator_sessions WHERE user_id = \$1 AND indicator_code = \$2 AND customer_id = \$3 RETURNING \*$/.test(s)) {
      const removed = [];
      for (let i = tables.indicator_sessions.length - 1; i >= 0; i--) {
        const r = tables.indicator_sessions[i];
        if (r.user_id === params[0] && String(r.indicator_code).toLowerCase() === String(params[1]).toLowerCase() && r.customer_id === params[2]) {
          tables.indicator_sessions.splice(i, 1);
          removed.push(r);
        }
      }
      return { rows: removed, rowCount: removed.length };
    }
    throw new Error('Unhandled SQL in mock pool: ' + s);
  }

  return {
    tables,
    query,
    async connect() {
      return { query, release() {} };
    },
  };
}

async function run() {
  const mock = makeFakePgPool();
  const pg = createPgStore({ pool: mock, directPool: mock });

  // 1. Atomic order insertion + duplicate webhook / concurrent markPaid protection
  const id1 = await pg.nextSeq();
  const ord = await pg.insertOrder({
    id: id1, session_id: 'cs_test_pg_1', token: 'tok_pg_1', email: 'buyer@example.com',
    customer_name: 'Buyer', amount: 4410, status: 'pending',
    items: [{ id: 'order-flow-mastery', name: 'Order Flow', quantity: 1 }],
    code: 'SAVE10', discount: 490, created_at: new Date().toISOString(),
  });
  ok(ord.id === 104 && ord.code === 'SAVE10', 'insertOrder stores order with sequence ID');

  const p1 = await pg.markOrderPaidAtomic(104, {
    paidAt: new Date().toISOString(), paymentIntent: 'pi_pg_1',
    email: 'buyer@example.com', customerName: 'Buyer',
    licenses: [{ id: 'order-flow-mastery', name: 'Order Flow', key: 'AAAA-BBBB-CCCC-DDDD' }],
    ts: { status: 'awaiting_id', id: '', submitted_at: null, decided_at: null, note: '', history: [] },
    scheduledActivationAt: '2026-12-18T10:00:00.000Z',
    activatedAt: null,
    subscriptionFromDate: '2026-12-18T10:00:00.000Z',
    subscriptionToDate: '2027-01-18T10:00:00.000Z',
    code: 'SAVE10', stripeEventId: 'evt_1', stripeEventType: 'checkout.session.completed',
  });
  const actPg = await pg.activateDueOrderAtomic(104, {
    scheduledActivationAt: '2026-12-18T10:00:00.000Z',
    activatedAt: '2026-12-18T10:00:00.000Z',
    items: [{ id: 'order-flow-mastery', quantity: 1, scheduledActivationAt: '2026-12-18T10:00:00.000Z', activatedAt: '2026-12-18T10:00:00.000Z', subscriptionFromDate: '2026-12-18T10:00:00.000Z', subscriptionToDate: '2027-01-18T10:00:00.000Z' }],
    subscriptionFromDate: '2026-12-18T10:00:00.000Z',
    subscriptionToDate: '2027-01-18T10:00:00.000Z',
  });
  ok(actPg && actPg.scheduledActivationAt === '2026-12-18T10:00:00.000Z' && actPg.activatedAt === '2026-12-18T10:00:00.000Z', 'activateDueOrderAtomic persists scheduledActivationAt and activatedAt in Postgres');
  const p2 = await pg.markOrderPaidAtomic(104, {
    paidAt: new Date().toISOString(), paymentIntent: 'pi_pg_1',
    email: 'buyer@example.com', customerName: 'Buyer',
    licenses: [{ id: 'order-flow-mastery', name: 'Order Flow', key: 'EEEE-FFFF-1111-2222' }],
    ts: { status: 'awaiting_id', id: '', submitted_at: null, decided_at: null, note: '', history: [] },
    code: 'SAVE10', stripeEventId: 'evt_1', stripeEventType: 'checkout.session.completed',
  });
  const p3 = await pg.markOrderPaidAtomic(104, {
    paidAt: new Date().toISOString(), paymentIntent: 'pi_pg_1',
    email: 'buyer@example.com', customerName: 'Buyer',
    licenses: [{ id: 'order-flow-mastery', name: 'Order Flow', key: 'XXXX-YYYY-ZZZZ-0000' }],
    ts: { status: 'awaiting_id', id: '', submitted_at: null, decided_at: null, note: '', history: [] },
    code: 'SAVE10', stripeEventId: 'evt_2', stripeEventType: 'payment_intent.succeeded',
  });
  ok(p1.updated === true && p2.updated === false && p2.duplicateEvent === true, 'Duplicate Stripe webhook event rejected before reprocessing');
  ok(p3.updated === false && mock.tables.codes.get('SAVE10').used === 1, 'Concurrent payment_intent.succeeded cannot mark paid twice or double-increment discount code');

  // 2. Concurrent Customer ID approval protection
  await pg.transitionTsStatusAtomic(104, ['awaiting_id'], { status: 'pending', id: '123456', history: [] });
  const a1 = await pg.transitionTsStatusAtomic(104, ['pending'], { status: 'active', id: '123456', verified_by: 'Admin', history: [] });
  const a2 = await pg.transitionTsStatusAtomic(104, ['pending'], { status: 'active', id: '123456', verified_by: 'Nathan', history: [] });
  ok(a1.updated === true && a2.updated === false && a2.order.ts.verified_by === 'Admin', 'Concurrent Admin/Nathan verification leaves winner intact and blocks duplicate');

  // 3. Partner API PostgreSQL adapter + audit nonce uniqueness
  await pg.insertPartnerKey({
    id: 'pk_test1', label: 'Co-dev', prefix: 'tws_live_abc...', keyHash: 'hash_abc',
    environment: 'production', active: true, revoked: false, created_at: new Date().toISOString(),
  });
  const foundKey = await pg.findPartnerKeyByHash('hash_abc');
  const revOut = await pg.updatePartnerKeyState('pk_test1', 'production', 'revoke', new Date().toISOString());
  const reactOut = await pg.updatePartnerKeyState('pk_test1', 'production', 'activate', new Date().toISOString());
  const sameTs = new Date().toISOString();
  await pg.appendPartnerAudit({ _nonce: 'n1', at: sameTs, env: 'production', keyId: 'pk_test1', method: 'GET', path: '/customers', status: 200 });
  await pg.appendPartnerAudit({ _nonce: 'n2', at: sameTs, env: 'production', keyId: 'pk_test1', method: 'GET', path: '/customers', status: 200 });
  ok(foundKey && foundKey.id === 'pk_test1' && revOut.key.revoked && reactOut.errorCode === 400, 'Partner key create, lookup, revoke, and permanent block work in Postgres adapter');
  ok(mock.tables.partner_audit.length === 2, 'Rapid same-millisecond audit entries remain distinct via nonce');

  // 4. sent-log Postgres adapter + assistant_docs chunk separation + stored_files
  sentLog.setPgStore(pg);
  await sentLog.hydrateSentLog();
  await sentLog.markSent('order-placed:104|buyer@example.com');
  await sentLog.recordHistory({ template: 'orderPlaced', to: 'buyer@example.com', subject: 'Confirmed', status: 'sent' });
  await sentLog.recordHistory({ template: 'orderPlaced', to: 'buyer@example.com', subject: 'Confirmed', status: 'sent' });
  ok(sentLog.hasSent('order-placed:104|buyer@example.com') && sentLog.getHistory('orderPlaced').length === 2, 'sent-log tracks dedup and non-colliding history in Postgres mode');
  sentLog.setPgStore(null);

  await pg.insertDoc({ id: 105, title: 'Guide', chunks: 2, chars: 40 }, [{ title: 'A', text: 'Alpha' }, { title: 'B', text: 'Beta' }]);
  const chunksBack = await pg.getDocChunks(105);
  ok(mock.tables.assistant_docs.get(105).chunk_count === 2 && chunksBack.length === 2, 'assistant_docs separates chunk_count integer from chunks_data JSONB');

  const bin = Buffer.from('PK\x03\x04dummy');
  await pg.putStoredFile({ storageKey: 'dl:order-flow-mastery.zip', category: 'product', filename: 'order-flow-mastery.zip', mime: 'application/zip', data: bin });
  const gotFile = await pg.getStoredFile('dl:order-flow-mastery.zip');
  ok(gotFile && Buffer.compare(gotFile.data, bin) === 0, 'stored_files preserves binary pack contents');

  // 5. Resend Buffer attachment encoding in tws-emails/mailer.js (mocked fetch)
  const mailer = require('../tws-emails/mailer');
  const origFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (url, init) => { capturedBody = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 're_mock' }) }; };
  const prevDry = process.env.DRY_RUN, prevSmtp = process.env.SMTP_HOST, prevResend = process.env.RESEND_API_KEY, prevFrom = process.env.MAIL_FROM;
  process.env.DRY_RUN = 'false'; delete process.env.SMTP_HOST; process.env.RESEND_API_KEY = 're_test_mock'; process.env.MAIL_FROM = 'TWS <noreply@example.com>';
  try {
    await mailer.sendMail({ to: 'buyer@example.com', subject: 'Pack', text: 'Body', attachments: [{ filename: 'pack.zip', content: bin }] });
  } finally {
    global.fetch = origFetch;
    if (prevDry === undefined) delete process.env.DRY_RUN; else process.env.DRY_RUN = prevDry;
    if (prevSmtp !== undefined) process.env.SMTP_HOST = prevSmtp;
    if (prevResend === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = prevResend;
    if (prevFrom === undefined) delete process.env.MAIL_FROM; else process.env.MAIL_FROM = prevFrom;
  }
  ok(capturedBody && capturedBody.attachments && capturedBody.attachments[0].filename === 'pack.zip' && capturedBody.attachments[0].content === bin.toString('base64'), 'mailer.js sends Buffer attachments over Resend HTTPS as base64');

  // 6. Support inbox notification persistence & retry status update in Postgres adapter
  await pg.insertInboxMessage({
    id: 501,
    kind: 'contact',
    name: 'Support Visitor',
    email: 'visitor@example.com',
    subject: 'Orders & Billing',
    category: 'Orders & Billing',
    message: 'Need help with order.',
    referenceId: 'SUP-00501',
    requestKey: 'req_pg_501',
    notificationStatus: 'pending',
    notificationRecipient: 'nvallinger@traderworkstation.com',
    notificationAttempts: 0,
  });
  const updatedInbox = await pg.updateInboxNotification(501, {
    status: 'sent',
    recipient: 'nvallinger@traderworkstation.com',
    sentAt: '2026-12-27T08:00:00.000Z',
    error: '',
    attempts: 1,
  });
  ok(updatedInbox && updatedInbox.reference_id === 'SUP-00501'
    && updatedInbox.notification_status === 'sent'
    && updatedInbox.notification_recipient === 'nvallinger@traderworkstation.com'
    && updatedInbox.notification_attempts === 1,
    'pgStore persists support request reference ID and notification status updates cleanly');

  // 7. Per-indicator active session counts in pg-store
  mock.tables.indicator_sessions.push(
    { id: 1, user_id: 42, indicator_code: 'order-flow-mastery', customer_id: 'C1' },
    { id: 2, user_id: 42, indicator_code: 'order-flow-mastery', customer_id: 'C2' },
    { id: 3, user_id: 42, indicator_code: 'vwap-pro', customer_id: 'C3' },
    { id: 4, user_id: 99, indicator_code: 'order-flow-mastery', customer_id: 'OTHER' }
  );
  const byUserMap = await pg.countIndicatorSessionsByUser(42);
  const singleIndCount = await pg.countIndicatorSessions(42, 'ORDER-FLOW-MASTERY');
  const pairsList = await pg.listIndicatorSessionPairs();
  const deact42 = await pg.deactivateIndicatorSessionAtomic({ userId: 42, indicatorCode: 'order-flow-mastery', customerId: 'C1' });
  const deactOther = await pg.deactivateIndicatorSessionAtomic({ userId: 42, indicatorCode: 'order-flow-mastery', customerId: 'OTHER' });
  ok(byUserMap['order-flow-mastery'] === 2 && byUserMap['vwap-pro'] === 1 && !byUserMap['crypto-market-structure'] && singleIndCount === 2
    && pairsList.length === 3 && deact42.removed === true && deact42.activeSessions === 1 && deactOther.removed === false,
    'pgStore.countIndicatorSessionsByUser, countIndicatorSessions, listIndicatorSessionPairs, and deactivateIndicatorSessionAtomic isolate by user and indicator');

  assert.strictEqual(failed, 0);
  console.log(`\nPG Adapter tests: ${passed} passed, ${failed} failed`);
}

run().catch((e) => { console.error(e); process.exit(1); });
