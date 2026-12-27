'use strict';
// End-to-end verification of per-product quantity-based subscription dates,
// webhook retry idempotency, refund deactivation, historical null handling,
// Partner API exposure, and Neon pg-store persistence.
const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const twsDir = path.resolve(__dirname, '..');
const subMod = require(path.join(twsDir, 'subscription'));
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
        const sid = 'cs_test_sub_' + (seq++);
        const s = {
          id: sid,
          object: 'checkout.session',
          url: 'https://checkout.stripe.test/pay/' + sid,
          payment_status: 'unpaid',
          status: 'open',
          payment_intent: 'pi_test_sub_' + seq,
          client_reference_id: params.get('client_reference_id') || '',
          metadata: { tws_order_id: params.get('metadata[tws_order_id]') || '' },
          line_items_params: Object.fromEntries(params.entries()),
        };
        sessions.set(sid, s);
        return res.end(JSON.stringify(s));
      }
      if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
        const sid = u.split('/').pop();
        return res.end(JSON.stringify(sessions.get(sid) || { id: sid, payment_status: 'unpaid', status: 'open' }));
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

function makePgMockPool() {
  const orders = new Map([[104, {
    id: 104, session_id: 'cs_pg_104', token: 'tok_pg_104', payment_intent: null,
    user_id: null, email: '', customer_name: '', amount: 8800, status: 'pending',
    code: '', discount: 0, base_url: '', card_brand: '', card_last4: '', receipt_url: '',
    refund_id: '', refund_reason: '', admin_note: '', last_payment_error: '',
    items: [
      { id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1, durationMonths: 1 },
      { id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 2, durationMonths: 3 },
    ],
    licenses: [], ts: null, refund_request: null,
    subscription_from_date: null, subscription_to_date: null,
    created_at: new Date().toISOString(), paid_at: null, downloaded_at: null, extra: {},
  }]]);
  const stripeEvents = new Set();
  const client = {
    async query(sql, params = []) {
      const s = String(sql).replace(/\s+/g, ' ').trim();
      if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(s)) return { rows: [], rowCount: 0 };
      if (/^INSERT INTO stripe_events/.test(s)) {
        if (stripeEvents.has(params[0])) return { rows: [], rowCount: 0 };
        stripeEvents.add(params[0]);
        return { rows: [{ event_id: params[0] }], rowCount: 1 };
      }
      if (/^UPDATE orders SET status = 'paid'/.test(s)) {
        const [orderId, paidAt, paymentIntent, email, customerName, licensesJson, tsJson, itemsJson, subFrom, subTo] = params;
        const r = orders.get(orderId);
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
          scheduled_activation_at: r.scheduled_activation_at || params[10] || null,
          activated_at: r.activated_at || params[11] || null,
        });
        orders.set(orderId, updated);
        return { rows: [updated], rowCount: 1 };
      }
      if (/^UPDATE orders SET scheduled_activation_at = COALESCE/.test(s)) {
        const [orderId, schedAct, actAt, itemsJson, subFrom, subTo] = params;
        const r = orders.get(orderId);
        if (!r || !['paid', 'refund_requested'].includes(r.status)) return { rows: [], rowCount: 0 };
        const updated = Object.assign({}, r, {
          scheduled_activation_at: r.scheduled_activation_at || schedAct || null,
          activated_at: r.activated_at || actAt || null,
          items: itemsJson ? JSON.parse(itemsJson) : r.items,
          subscription_from_date: r.subscription_from_date || subFrom || null,
          subscription_to_date: r.subscription_to_date || subTo || null,
        });
        orders.set(orderId, updated);
        return { rows: [updated], rowCount: 1 };
      }
      if (/^SELECT \* FROM orders WHERE id = \$1$/.test(s)) {
        const r = orders.get(params[0]);
        return { rows: r ? [r] : [], rowCount: r ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  return {
    orders,
    pool: { async connect() { return client; }, query: (sql, p) => client.query(sql, p) },
  };
}

async function run() {
  // 1. Calendar month math & qty-vs-duration independence unit checks
  ok(subMod.addCalendarMonthsUtc('2026-03-10T12:30:00.000Z', 1) === '2026-04-10T12:30:00.000Z', '1 month duration adds 1 calendar month');
  ok(subMod.addCalendarMonthsUtc('2026-03-10T12:30:00.000Z', 2) === '2026-05-10T12:30:00.000Z', '2 month duration adds 2 calendar months');
  ok(subMod.addCalendarMonthsUtc('2026-03-10T12:30:00.000Z', 3) === '2026-06-10T12:30:00.000Z', '3 month duration adds 3 calendar months');
  ok(subMod.addCalendarMonthsUtc('2026-01-31T10:00:00.000Z', 1) === '2026-02-28T10:00:00.000Z', 'Clamps Jan 31 + 1 month cleanly to Feb 28 (non-leap)');
  ok(subMod.addCalendarMonthsUtc('2024-01-31T10:00:00.000Z', 1) === '2024-02-29T10:00:00.000Z', 'Clamps Jan 31 + 1 month cleanly to Feb 29 (leap year)');
  ok(subMod.resolveItemDurationMonths({ quantity: 1 }) === 1 && subMod.resolveItemDurationMonths({ quantity: 2 }) === 2 && subMod.resolveItemDurationMonths({ quantity: 5 }) === 5 && subMod.resolveItemDurationMonths({ quantity: 2, durationMonths: 1 }) === 1 && subMod.resolveItemDurationMonths({ quantity: 1, durationMonths: 2 }) === 2 && subMod.resolveItemDurationMonths({ quantity: 2, durationMonths: 2 }) === 2,
    'Quantity 1 = 1 mo, Quantity 2 = 2 mos (or explicit durationMonths when selected)');

  // Exact Tuesday payment -> Friday activation (+72 hours) -> calendar month expiry from Friday
  const tuePaidAt = '2026-12-15T10:00:00.000Z';
  const expectedFriAct = '2026-12-18T10:00:00.000Z';
  const tueSub = subMod.buildOrderSubscriptions([
    { id: 'order-flow-mastery', quantity: 1 },
    { id: 'technical-analysis-blueprint', quantity: 2 },
  ], tuePaidAt);
  ok(tueSub.scheduledActivationAt === expectedFriAct
    && tueSub.activatedAt === null
    && tueSub.subscriptionFromDate === expectedFriAct
    && tueSub.items[0].durationMonths === 1 && tueSub.items[0].subscriptionFromDate === expectedFriAct && tueSub.items[0].subscriptionToDate === '2027-01-18T10:00:00.000Z'
    && tueSub.items[1].durationMonths === 2 && tueSub.items[1].subscriptionFromDate === expectedFriAct && tueSub.items[1].subscriptionToDate === '2027-02-18T10:00:00.000Z'
    && subMod.getSubscriptionStatus('paid', tueSub.subscriptionFromDate, tueSub.subscriptionToDate, '2026-12-18T09:59:59.000Z') === 'pending'
    && subMod.getSubscriptionStatus('paid', tueSub.subscriptionFromDate, tueSub.subscriptionToDate, '2026-12-18T10:00:00.000Z') === 'active',
    'Tuesday payment schedules Friday activation (+72h); Qty 1 expires 1 mo after Friday and Qty 2 expires 2 mos after Friday');

  const bfMock = [
    { id: 10, status: 'paid', paid_at: '2026-12-01T00:00:00.000Z', items: [{ id: 'a', quantity: 2 }] },
    { id: 11, status: 'paid', paid_at: null, items: [{ id: 'b', quantity: 1 }] },
    { id: 12, status: 'expired', paid_at: null, items: [{ id: 'c', quantity: 1 }] },
  ];
  const bfRes = subMod.auditAndBackfillOrders(bfMock, { apply: true });
  ok(bfRes.backfilled.length === 1 && bfMock[0].scheduledActivationAt === '2026-12-04T00:00:00.000Z' && bfMock[0].subscriptionFromDate === '2026-12-04T00:00:00.000Z' && bfMock[0].subscriptionToDate === '2027-02-04T00:00:00.000Z'
    && bfRes.flaggedAmbiguous.length === 1 && bfRes.flaggedAmbiguous[0].id === 11
    && !bfMock[1].subscriptionFromDate && !bfMock[2].subscriptionFromDate,
    'auditAndBackfillOrders safely derives 72h-delayed activation & expiry when paid_at exists without inventing dates');
  ok(subMod.buildOrderSubscriptions([{ id: 'x', quantity: 2 }], null).subscriptionToDate === null, 'Missing paid_at never invents subscription dates');
  ok(subMod.isSubscriptionActive('refunded', '2026-12-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z', '2026-12-17T00:00:00.000Z') === false, 'Refunded orders are never treated as active subscriptions');

  // 2. PostgreSQL adapter persistence & retry idempotency checks
  const pgMock = makePgMockPool();
  const pgStore = createPgStore({ pool: pgMock.pool, directPool: pgMock.pool });
  const pgPaidAt = new Date().toISOString();
  const pgSchedAt = subMod.computeScheduledActivationAt(pgPaidAt);
  const pgSub = subMod.buildOrderSubscriptions(pgMock.orders.get(104).items, pgPaidAt);
  const res1 = await pgStore.markOrderPaidAtomic(104, {
    paidAt: pgPaidAt,
    paymentIntent: 'pi_pg_104',
    email: 'pg@example.com',
    customerName: 'PG Customer',
    licenses: [],
    ts: null,
    items: pgSub.items,
    scheduledActivationAt: pgSub.scheduledActivationAt,
    activatedAt: pgSub.activatedAt,
    subscriptionFromDate: pgSub.subscriptionFromDate,
    subscriptionToDate: pgSub.subscriptionToDate,
    stripeEventId: 'evt_pg_1',
    stripeEventType: 'checkout.session.completed',
  });
  ok(res1.updated
    && res1.order.scheduledActivationAt === pgSchedAt
    && !res1.order.activatedAt
    && res1.order.subscriptionFromDate === pgSchedAt
    && res1.order.subscriptionToDate === subMod.addCalendarMonthsUtc(pgSchedAt, 3)
    && res1.order.items[0].subscriptionToDate === subMod.addCalendarMonthsUtc(pgSchedAt, 1)
    && res1.order.items[1].subscriptionToDate === subMod.addCalendarMonthsUtc(pgSchedAt, 3),
    'pgStore.markOrderPaidAtomic persists scheduledActivationAt (+72h), null activatedAt, and expiry in PostgreSQL');

  const pgAct = await pgStore.activateDueOrderAtomic(104, {
    scheduledActivationAt: pgSchedAt,
    activatedAt: pgSchedAt,
    items: res1.order.items.map(it => Object.assign({}, it, { activatedAt: pgSchedAt })),
    subscriptionFromDate: res1.order.subscriptionFromDate,
    subscriptionToDate: res1.order.subscriptionToDate,
  });
  ok(pgAct && pgAct.activatedAt === pgSchedAt && pgAct.items.every(it => it.activatedAt === pgSchedAt),
    'pgStore.activateDueOrderAtomic persists activatedAt cleanly in PostgreSQL');

  const resRetry = await pgStore.markOrderPaidAtomic(104, {
    paidAt: '2099-01-01T00:00:00.000Z',
    paymentIntent: 'pi_pg_104',
    email: 'pg@example.com',
    customerName: 'PG Customer',
    licenses: [],
    ts: null,
    items: [{ id: 'order-flow-mastery', quantity: 9, subscriptionFromDate: '2099-01-01T00:00:00.000Z', subscriptionToDate: '2099-10-01T00:00:00.000Z' }],
    scheduledActivationAt: '2099-01-04T00:00:00.000Z',
    subscriptionFromDate: '2099-01-04T00:00:00.000Z',
    subscriptionToDate: '2099-10-04T00:00:00.000Z',
    stripeEventId: 'evt_pg_2',
    stripeEventType: 'payment_intent.succeeded',
  });
  ok(!resRetry.updated && resRetry.order.subscriptionFromDate === pgSchedAt && resRetry.order.items[1].subscriptionToDate === subMod.addCalendarMonthsUtc(pgSchedAt, 3),
    'pgStore ignores retry webhook with new event ID without overwriting original dates');

  // 3. Full HTTP Checkout -> Webhook -> Retry -> Partner API -> Customer ID independence -> Refund flow
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-sub-e2e-'));
  const dataDir = path.join(tmp, 'data');
  const dlDir = path.join(tmp, 'dl');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });

  // Seed 2 historical orders without paid_at (expired & pending) -> must remain null
  fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify({
    seq: 10,
    orders: [
      { id: 1, session_id: 'cs_hist_exp', token: 'tok_1', email: 'hist@example.com', amount: 4900, status: 'expired', items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 2 }], created_at: '2026-10-01T00:00:00.000Z', paid_at: null },
      { id: 2, session_id: 'cs_hist_pend', token: 'tok_2', email: 'pend@example.com', amount: 3500, status: 'pending', items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1 }], created_at: '2026-10-02T00:00:00.000Z', paid_at: null },
    ],
    inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [], settings: {},
  }));

  const envMock = path.join(tmp, '.env.prod.mock');
  fs.writeFileSync(envMock, '');
  const mockStripe = await makeFakeStripeServer();

  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(twsDir) && !k.includes('node_modules')) delete require.cache[k];
  }
  const whSecret = 'whsec_sub_test_secret';
  Object.assign(process.env, {
    ENV_FILE: envMock,
    STRIPE_SECRET_KEY: 'sk_test_sub_mock',
    STRIPE_WEBHOOK_SECRET: whSecret,
    STRIPE_MOCK_PORT: String(mockStripe.port),
    STRIPE_CATALOG: 'off',
    DATA_DIR: dataDir,
    DL_DIR: dlDir,
    DRY_RUN: 'true',
    SMTP_HOST: '',
    RESEND_API_KEY: '',
    ADMIN_TOKEN: 'adm_sub_tok',
    NATHAN_TOKEN: 'nath_sub_tok',
    YOUTUBE_AUTO_POLL: 'off',
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;

  try {
    const keyRes = await fetch(base + '/api/admin/partner-keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_sub_tok' },
      body: JSON.stringify({ label: 'Sub Audit Key' }),
    }).then(r => r.json());
    const apiKey = keyRes.apiKey;

    // Checkout multi-item cart separating seats (quantity) vs subscription months (durationMonths):
    // Item 1: qty=2, no durationMonths -> MUST get 2 seats for 1 calendar month (NOT 2 months!)
    // Item 2: qty=1, durationMonths=2 -> 1 seat for 2 calendar months
    // Item 3: qty=2, durationMonths=3 -> 2 seats for 3 calendar months
    const chk = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { id: 'order-flow-mastery', quantity: 2 },
          { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 2 },
          { id: 'trader-psychology-discipline', quantity: 2, durationMonths: 3 },
        ],
      }),
    }).then(r => r.json());
    const sid = chk.url.split('/').pop();
    const sObj = mockStripe.getSession(sid);
    const oid = Number(sObj.client_reference_id);

    // Trigger webhook checkout.session.completed
    const evt1 = JSON.stringify({
      id: 'evt_sub_paid_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: sid,
          client_reference_id: String(oid),
          payment_status: 'paid',
          payment_intent: sObj.payment_intent,
          customer_details: { email: 'multi.sub@example.com', name: 'Multi Buyer' },
        },
      },
    });
    const wh1 = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evt1, whSecret) },
      body: evt1,
    });
    ok(wh1.status === 200, 'Stripe checkout.session.completed webhook accepted (200)');

    // Read from Partner API (Customer ID removed for all new orders -> not_required, 72h pending activation!)
    const partnerSingle = await fetch(base + '/api/partner/customers/' + oid, {
      headers: { Authorization: 'Bearer ' + apiKey },
    }).then(r => r.json());
    const rec = partnerSingle.record;
    const paidAt = rec.payment.paidAt;
    const schedAt = subMod.computeScheduledActivationAt(paidAt);
    const exp1 = subMod.addCalendarMonthsUtc(schedAt, 2);
    const exp2 = subMod.addCalendarMonthsUtc(schedAt, 2);
    const exp3 = subMod.addCalendarMonthsUtc(schedAt, 3);

    ok(rec.customerIdVerification.status === 'not_required'
      && rec.subscription.scheduledActivationAt === schedAt
      && rec.subscription.activatedAt === null
      && rec.subscription.subscriptionFromDate === schedAt
      && rec.subscription.subscriptionToDate === exp3
      && rec.subscription.expiresAt === exp3
      && rec.subscription.timestamps.paidAt === paidAt
      && rec.subscription.timestamps.scheduledActivationAt === schedAt
      && rec.subscription.timestamps.activatedAt === null
      && rec.subscription.timestamps.expiresAt === exp3
      && rec.subscription.active === false
      && rec.subscription.status === 'pending',
      'Order-level subscription dates computed from activation (paid_at + 72h) and remain pending during waiting period');

    ok(rec.products.length === 3
      && rec.products[0].id === 'order-flow-mastery' && rec.products[0].quantity === 2 && rec.products[0].durationMonths === 2
      && rec.products[0].scheduledActivationAt === schedAt && rec.products[0].activatedAt === null
      && rec.products[0].subscriptionFromDate === schedAt && rec.products[0].subscriptionToDate === exp1 && rec.products[0].subscriptionActive === false
      && rec.products[1].id === 'technical-analysis-blueprint' && rec.products[1].quantity === 1 && rec.products[1].durationMonths === 2
      && rec.products[1].subscriptionFromDate === schedAt && rec.products[1].subscriptionToDate === exp2 && rec.products[1].subscriptionActive === false
      && rec.products[2].id === 'trader-psychology-discipline' && rec.products[2].quantity === 2 && rec.products[2].durationMonths === 3
      && rec.products[2].subscriptionFromDate === schedAt && rec.products[2].subscriptionToDate === exp3 && rec.products[2].subscriptionActive === false,
      'Each purchased product applies qty/duration rule from scheduled activation (+72h) independently');

    // Verify Admin Orders & Nathan Orders return IDENTICAL backend subscriptionFrom/To dates without exposing ts
    const admOrdersRes = await fetch(base + '/api/admin/orders', { headers: { Authorization: 'Bearer adm_sub_tok' } }).then(r => r.json());
    const nathDataRes = await fetch(base + '/api/nathan/data', { headers: { Authorization: 'Bearer nath_sub_tok' } }).then(r => r.json());
    const admOrd = admOrdersRes.orders.find(x => x.id === oid);
    const nathOrd = nathDataRes.orders.find(x => x.id === oid);
    const admItems = JSON.parse(admOrd.items);
    ok(admOrd && nathOrd && !('ts' in admOrd) && !('ts' in nathOrd)
      && admOrd.subscriptionFromDate === schedAt && admOrd.subscriptionToDate === exp3
      && nathOrd.subscriptionFromDate === schedAt && nathOrd.subscriptionToDate === exp3
      && admItems[0].subscriptionToDate === exp1 && nathOrd.items[0].subscriptionToDate === exp1
      && admItems[1].subscriptionToDate === exp2 && nathOrd.items[1].subscriptionToDate === exp2
      && admItems[2].subscriptionToDate === exp3 && nathOrd.items[2].subscriptionToDate === exp3,
      'Admin and Nathan Orders endpoints return identical backend Subscription From/To dates with zero ts exposure');

    // Replay same event AND send payment_intent.succeeded later -> dates must stay identical
    await new Promise(r => setTimeout(r, 1100));
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evt1, whSecret) },
      body: evt1,
    });
    const evt2 = JSON.stringify({
      id: 'evt_sub_pi_retry',
      type: 'payment_intent.succeeded',
      data: { object: { id: sObj.payment_intent, metadata: { tws_order_id: String(oid) } } },
    });
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evt2, whSecret) },
      body: evt2,
    });
    const afterRetry = await fetch(base + '/api/partner/customers/' + oid, {
      headers: { Authorization: 'Bearer ' + apiKey },
    }).then(r => r.json());
    ok(afterRetry.record.payment.paidAt === paidAt
      && afterRetry.record.subscription.subscriptionFromDate === schedAt
      && afterRetry.record.subscription.subscriptionToDate === exp3
      && afterRetry.record.products[0].subscriptionToDate === exp1
      && afterRetry.record.products[1].subscriptionToDate === exp2,
      'Stripe webhook retries never overwrite original subscription dates');

    // Verify historical unpaid/expired orders keep null dates
    const listAll = await fetch(base + '/api/partner/customers', {
      headers: { Authorization: 'Bearer ' + apiKey },
    }).then(r => r.json());
    const histExp = listAll.records.find(r => r.orderId === 1);
    const histPend = listAll.records.find(r => r.orderId === 2);
    ok(histExp && histExp.subscription.subscriptionFromDate === null && histExp.subscription.subscriptionToDate === null && !histExp.subscription.active
      && histExp.products[0].subscriptionFromDate === null && histExp.products[0].subscriptionToDate === null
      && histPend && histPend.subscription.subscriptionFromDate === null && !histPend.subscription.active,
      'Historical expired and pending orders without paid_at receive no invented dates');

    // During 72h wait, /api/order reports pending and /download is blocked (403); after 72h + processDueActivations, access opens
    const ordPubPending = await fetch(base + '/api/order?session_id=' + encodeURIComponent(sid)).then(r => r.json());
    const dlPending = await fetch(base + '/download/' + ordPubPending.token + '/order-flow-mastery');
    const dlPendingBody = await dlPending.text();
    ok(ordPubPending.ts === null && ordPubPending.subscriptionActive === false && ordPubPending.subscriptionStatus === 'pending'
      && ordPubPending.scheduledActivationAt === schedAt && !ordPubPending.activatedAt
      && dlPending.status === 403 && /72-hour waiting period/i.test(dlPendingBody),
      'New subscription order blocks download (403) and exposes pending status during 72-hour waiting period');

    // Simulate 72h waiting period completing + delayed background activation & restart survival
    const memOrd1 = app._db.orders.find(x => x.id === oid);
    const agedPaid1 = new Date(Date.now() - 74 * 3600 * 1000).toISOString();
    const agedSched1 = subMod.computeScheduledActivationAt(agedPaid1);
    const agedExp1 = subMod.addCalendarMonthsUtc(agedSched1, 2);
    const agedExp2 = subMod.addCalendarMonthsUtc(agedSched1, 2);
    const agedExp3 = subMod.addCalendarMonthsUtc(agedSched1, 3);
    memOrd1.paid_at = agedPaid1;
    memOrd1.scheduledActivationAt = agedSched1;
    memOrd1.subscriptionFromDate = agedSched1;
    memOrd1.subscriptionToDate = agedExp3;
    memOrd1.items[0].scheduledActivationAt = agedSched1;
    memOrd1.items[0].subscriptionFromDate = agedSched1;
    memOrd1.items[0].subscriptionToDate = agedExp1;
    memOrd1.items[1].scheduledActivationAt = agedSched1;
    memOrd1.items[1].subscriptionFromDate = agedSched1;
    memOrd1.items[1].subscriptionToDate = agedExp2;
    memOrd1.items[2].scheduledActivationAt = agedSched1;
    memOrd1.items[2].subscriptionFromDate = agedSched1;
    memOrd1.items[2].subscriptionToDate = agedExp3;
    await app.processDueActivations(new Date(Date.parse(agedSched1) + 2 * 3600 * 1000));
    const partnerAfterAct = await fetch(base + '/api/partner/customers/' + oid, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
    const ordPub = await fetch(base + '/api/order?session_id=' + encodeURIComponent(sid)).then(r => r.json());
    const dlInstant = await fetch(base + '/download/' + ordPub.token + '/order-flow-mastery');
    ok(ordPub.subscriptionActive === true && ordPub.subscriptionStatus === 'active'
      && ordPub.activatedAt === agedSched1 && partnerAfterAct.record.subscription.active === true
      && partnerAfterAct.record.subscription.activatedAt === agedSched1
      && partnerAfterAct.record.subscription.expiresAt === agedExp3
      && dlInstant.status === 200,
      'After 72h delayed background activation sets activatedAt to scheduled activation, updates Partner API & unlocks download (200)');

    // Failed payment webhook must NEVER activate subscription or invent dates
    const chkFail = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1 }] }),
    }).then(r => r.json());
    const failSid = chkFail.url.split('/').pop();
    const failSess = mockStripe.getSession(failSid);
    const failOid = Number(failSess.client_reference_id);
    const evtFail = JSON.stringify({
      id: 'evt_sub_fail_1',
      type: 'payment_intent.payment_failed',
      data: {
        object: {
          id: failSess.payment_intent,
          metadata: { tws_order_id: String(failOid) },
          last_payment_error: { message: 'Your card was declined.' },
        },
      },
    });
    const whFail = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtFail, whSecret) },
      body: evtFail,
    });
    const failOrdPub = await fetch(base + '/api/order?session_id=' + encodeURIComponent(failSid)).then(r => r.json());
    await app.processDueActivations(new Date(Date.now() + 200 * 3600 * 1000));
    const failOrdAfterSweep = await fetch(base + '/api/partner/customers/' + failOid, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
    ok(whFail.status === 200 && failOrdPub.status === 'pending' && failOrdPub.subscriptionActive === false
      && failOrdPub.subscriptionFromDate === null && failOrdPub.subscriptionToDate === null && failOrdPub.token === null
      && failOrdAfterSweep.record.subscription.activatedAt === null && failOrdAfterSweep.record.subscription.active === false,
      'Failed payment webhook keeps order inactive with null dates and never activates even after 72+ hours');

    console.log('\nSAMPLE_PARTNER_API_ACTIVE_RESPONSE:\n' + JSON.stringify(partnerAfterAct, null, 2));

    // Renewal test: same customer purchases order-flow-mastery again (2 seats, 2 months) while first order is active
    // Expected: Order 1 stays untouched (agedSched1 -> agedExp1), Renewal Order starts at agedExp1 and ends at addCalendarMonthsUtc(agedExp1, 2)
    const chkRen = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 2, durationMonths: 2 }] }),
    }).then(r => r.json());
    const renSid = chkRen.url.split('/').pop();
    const renSess = mockStripe.getSession(renSid);
    const renOid = Number(renSess.client_reference_id);
    const evtRen = JSON.stringify({
      id: 'evt_sub_renew_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: renSid,
          client_reference_id: String(renOid),
          payment_status: 'paid',
          payment_intent: renSess.payment_intent,
          customer_details: { email: 'multi.sub@example.com', name: 'Multi Buyer' },
        },
      },
    });
    const whRen = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtRen, whSecret) },
      body: evtRen,
    });
    const firstAfterRen = await fetch(base + '/api/partner/customers/' + oid, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
    const renRec = await fetch(base + '/api/partner/customers/' + renOid, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
    const expRenEnd = subMod.addCalendarMonthsUtc(agedExp1, 2);
    const renOrdPub = await fetch(base + '/api/order?session_id=' + encodeURIComponent(renSid)).then(r => r.json());
    const renDl = await fetch(base + '/download/' + renOrdPub.token + '/order-flow-mastery');
    ok(whRen.status === 200
      && firstAfterRen.record.products[0].subscriptionFromDate === agedSched1
      && firstAfterRen.record.products[0].subscriptionToDate === agedExp1
      && renRec.record.products[0].subscriptionFromDate === agedExp1
      && renRec.record.products[0].subscriptionToDate === expRenEnd
      && renDl.status === 200,
      'Renewal extends from active prior expiry (agedExp1 -> +2 calendar months) without overwriting active Order 1 & allows immediate queued renewal download');

    // Subscription Plans page & navbar/sitemap integration checks
    const subPageHtml = await fetch(base + '/subscriptions.html').then(r => ({ s: r.status, t: r.text() }));
    const subHtmlText = await subPageHtml.t;
    const subRoute = await fetch(base + '/subscriptions');
    const rocketCss = fs.readFileSync(path.join(twsDir, 'public', 'rocket.css'), 'utf8');
    const pageJs = fs.readFileSync(path.join(twsDir, 'public', 'page.js'), 'utf8');
    const rocketJs = fs.readFileSync(path.join(twsDir, 'public', 'rocket.js'), 'utf8');
    ok(subPageHtml.s === 200 && subRoute.status === 200
      && subHtmlText.includes('id="plansGrid"') && subHtmlText.includes('sub-galaxy-shell')
      && subHtmlText.includes('id="subProductRail"') && subHtmlText.includes('id="plansCartSummary"') && subHtmlText.includes('sub-faq')
      && pageJs.includes('PRESETS = [1, 2, 3, 4, 6, 12]') && pageJs.includes('Amount paid')
      && pageJs.includes('sub-tier-green') && pageJs.includes('sub-tier-purple') && pageJs.includes('sub-tier-galaxy') && pageJs.includes('Subscribe Now')
      && rocketJs.includes('durationMonths') && rocketJs.includes('tws-cart') && rocketJs.includes("'/subscriptions.html'")
      && rocketCss.includes('.plans-grid') && rocketCss.includes('.sub-tier-green') && rocketCss.includes('.sub-tier-purple') && rocketCss.includes('.sub-tier-galaxy'),
      'Subscription Plans galaxy UI (/subscriptions.html), 1/2/3/4/6/12-month tier cards, cart sync, and My Subscriptions fields present');

    // Explicit 1, 2, 3, 4, 6, 12-month calculations & multi-product checkout with separated quantity vs durationMonths
    const durMonthsCheck = [1, 2, 3, 4, 6, 12].every(m =>
      subMod.addCalendarMonthsUtc('2026-01-15T10:00:00.000Z', m) ===
      new Date(Date.UTC(2026 + Math.floor(m / 12), m % 12, 15, 10, 0, 0)).toISOString()
    );
    const badDur0 = await fetch(base + '/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 0 }] }) });
    const badDur13 = await fetch(base + '/api/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 13 }] }) });
    ok(durMonthsCheck && badDur0.status === 400 && badDur13.status === 400,
      '1, 2, 3, 4, 6, and 12-month calendar math accurate and out-of-range durations rejected (400)');

    // Multi-product order separating quantity vs durationMonths:
    // Item 1: order-flow-mastery ($49 -> $46/mo on 12-mo plan), quantity = 2 licenses, durationMonths = 12 => $46 * 12 = $552/seat (110400c), 2 licence keys!
    // Item 2: technical-analysis-blueprint ($35), quantity = 1 license, durationMonths = 4 => $140 - $4 Chart Reader Combo = $136 (13600c), 1 licence key!
    // Item 3: risk-management-playbook ($39 -> $37/mo on 6-mo plan), quantity = 1 license, durationMonths = 6 => $37 * 6 = $222 (22200c), 1 licence key!
    const pkgChk = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { id: 'order-flow-mastery', quantity: 2, durationMonths: 12 },
          { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 4 },
          { id: 'risk-management-playbook', quantity: 1, durationMonths: 6 },
        ],
      }),
    }).then(r => r.json());
    const pkgSid = pkgChk.url.split('/').pop();
    const pkgSess = mockStripe.getSession(pkgSid);
    const pkgOid = Number(pkgSess.client_reference_id);
    const stripeLineOk = pkgSess.line_items_params['line_items[0][quantity]'] === '2'
      && pkgSess.line_items_params['line_items[0][price_data][unit_amount]'] === '55200'
      && pkgSess.line_items_params['line_items[1][quantity]'] === '1'
      && pkgSess.line_items_params['line_items[1][price_data][unit_amount]'] === '13600'
      && pkgSess.line_items_params['line_items[2][quantity]'] === '1'
      && pkgSess.line_items_params['line_items[2][price_data][unit_amount]'] === '22200';

    const evtPkg = JSON.stringify({
      id: 'evt_sub_pkg_4_6_12',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: pkgSid,
          client_reference_id: String(pkgOid),
          payment_status: 'paid',
          payment_intent: pkgSess.payment_intent,
          customer_details: { email: 'pkgbuyer@example.com', name: 'Package Buyer' },
        },
      },
    });
    await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtPkg, whSecret) },
      body: evtPkg,
    });
    const pkgOrderPub = await fetch(base + '/api/order?session_id=' + encodeURIComponent(pkgSid)).then(r => r.json());
    const pkgPaidAt = pkgOrderPub.paid_at;
    const pkgSchedAt = subMod.computeScheduledActivationAt(pkgPaidAt);
    const pkgPartner = await fetch(base + '/api/partner/customers/' + pkgOid, { headers: { Authorization: 'Bearer ' + apiKey } }).then(r => r.json());
    const admPrePkg = await fetch(base + '/api/admin/orders', { headers: { Authorization: 'Bearer adm_sub_tok' } }).then(r => r.json());
    const nathPrePkg = await fetch(base + '/api/nathan/data', { headers: { Authorization: 'Bearer nath_sub_tok' } }).then(r => r.json());
    const admPrePkgOrd = admPrePkg.orders.find(x => x.id === pkgOid);
    const nathPrePkgOrd = nathPrePkg.orders.find(x => x.id === pkgOid);
    ok(stripeLineOk
      && pkgOrderPub.amount === (110400 + 13600 + 22200)
      && pkgOrderPub.licenses.length === 4
      && pkgOrderPub.items[0].quantity === 2 && pkgOrderPub.items[0].durationMonths === 12 && pkgOrderPub.items[0].amountCents === 110400
      && pkgOrderPub.items[0].subscriptionFromDate === pkgSchedAt
      && pkgOrderPub.items[0].subscriptionToDate === subMod.addCalendarMonthsUtc(pkgSchedAt, 12)
      && pkgOrderPub.items[1].quantity === 1 && pkgOrderPub.items[1].durationMonths === 4 && pkgOrderPub.items[1].amountCents === 13600
      && pkgOrderPub.items[1].subscriptionToDate === subMod.addCalendarMonthsUtc(pkgSchedAt, 4)
      && pkgOrderPub.items[2].quantity === 1 && pkgOrderPub.items[2].durationMonths === 6 && pkgOrderPub.items[2].amountCents === 22200
      && pkgOrderPub.items[2].subscriptionToDate === subMod.addCalendarMonthsUtc(pkgSchedAt, 6)
      && pkgPartner.record.products[0].durationMonths === 12 && pkgPartner.record.products[0].amountCents === 110400
      && admPrePkgOrd && nathPrePkgOrd
      && admPrePkgOrd.subscriptionStateLabel === 'Activation scheduled'
      && nathPrePkgOrd.subscriptionStateLabel === 'Activation scheduled',
      'Multi-product 4/6/12-month packages charge exact plan-discounted & combo Stripe totals, separate qty vs duration, issue 4 keys (2+1+1), and show Activation scheduled in Admin/Nathan');

    // Combo pack priority & discount stacking check: Active Trader ($5) beats Chart Reader ($4), flat once per order even with qty=2
    const activeComboChk = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { id: 'order-flow-mastery', quantity: 2, durationMonths: 1 },
          { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 1 },
          { id: 'scalping-day-trading', quantity: 1, durationMonths: 1 },
          { id: 'risk-management-playbook', quantity: 1, durationMonths: 1 },
        ],
      }),
    }).then(r => r.json());
    const activeSid = activeComboChk.url.split('/').pop();
    const activeSess = mockStripe.getSession(activeSid);
    // Full = 4900*2 + 3500 + 3700 + 3900 = 20900c; biggest matching combo = Active Trader ($5 = 500c off risk-management-playbook -> 3400c)
    const activeStripeSum = [0, 1, 2, 3].reduce((acc, idx) => acc + Number(activeSess.line_items_params[`line_items[${idx}][quantity]`]) * Number(activeSess.line_items_params[`line_items[${idx}][price_data][unit_amount]`]), 0);
    await fetch(base + '/api/admin/codes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer adm_sub_tok' },
      body: JSON.stringify({ code: 'COMBO10', percent: 10 }),
    });
    const comboDisc = await fetch(base + '/api/discount', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: 'COMBO10',
        items: [
          { id: 'order-flow-mastery', quantity: 2, durationMonths: 1 },
          { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 1 },
          { id: 'scalping-day-trading', quantity: 1, durationMonths: 1 },
          { id: 'risk-management-playbook', quantity: 1, durationMonths: 1 },
        ],
      }),
    }).then(r => r.json());
    ok(activeStripeSum === 20400
      && comboDisc.ok && comboDisc.subtotal === 20900
      && comboDisc.combo && comboDisc.combo.name === 'Active Trader Combo' && comboDisc.combo.off === 500
      && comboDisc.total === (Math.round(4900 * 0.9) * 2 + Math.round(3500 * 0.9) + Math.round(3700 * 0.9) + Math.round(3900 * 0.9) - 500),
      'Highest matching combo saving ($5 flat once per order) beats smaller combos and stacks cleanly with promo codes');

    // Refund webhook -> order & all products must NOT be treated as active subscriptions
    const evtRef = JSON.stringify({
      id: 'evt_sub_refund_1',
      type: 'charge.refunded',
      data: {
        object: {
          id: 'ch_sub_1',
          payment_intent: sObj.payment_intent,
          refunded: true,
          amount_refunded: 1000,
          metadata: { tws_order_id: String(oid) },
        },
      },
    });
    const whRef = await fetch(base + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': stripeSig(evtRef, whSecret) },
      body: evtRef,
    });
    const afterRef = await fetch(base + '/api/partner/customers/' + oid, {
      headers: { Authorization: 'Bearer ' + apiKey },
    }).then(r => r.json());
    await app.processDueActivations(new Date(Date.now() + 200 * 3600 * 1000));
    const afterRefPostSweep = await fetch(base + '/api/partner/customers/' + oid, {
      headers: { Authorization: 'Bearer ' + apiKey },
    }).then(r => r.json());
    ok(whRef.status === 200
      && afterRef.record.payment.status === 'refunded'
      && afterRef.record.subscription.active === false
      && afterRef.record.subscription.activatedAt === null
      && afterRef.record.subscription.status === 'refunded'
      && afterRef.record.products.every(p => p.subscriptionActive === false && p.activatedAt === null)
      && afterRefPostSweep.record.subscription.activatedAt === null && afterRefPostSweep.record.subscription.active === false,
      'Refunded order and all its products are marked inactive (activatedAt: null, subscriptionActive: false, status: refunded) and never reactivate');

    // Restart recovery verification: shutdown/restart server with due aged subscription and confirm automatic boot activation
    const rsTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-sub-restart-'));
    const rsData = path.join(rsTmp, 'data');
    fs.mkdirSync(rsData, { recursive: true });
    const rsPaidAt = new Date(Date.now() - 80 * 3600 * 1000).toISOString();
    const rsSchedAt = subMod.computeScheduledActivationAt(rsPaidAt);
    const rsExpAt = subMod.addCalendarMonthsUtc(rsSchedAt, 2);
    fs.writeFileSync(path.join(rsData, 'store.json'), JSON.stringify({
      seq: 20,
      orders: [{
        id: 21, session_id: 'cs_rs_21', token: 'tok_rs_21', email: 'restart@example.com', customer_name: 'Restart Buyer',
        amount: 9800, status: 'paid', created_at: rsPaidAt, paid_at: rsPaidAt,
        scheduledActivationAt: rsSchedAt, activatedAt: null,
        subscriptionFromDate: rsSchedAt, subscriptionToDate: rsExpAt,
        items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 2, durationMonths: 2, scheduledActivationAt: rsSchedAt, activatedAt: null, subscriptionFromDate: rsSchedAt, subscriptionToDate: rsExpAt }],
      }],
      inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [], settings: {},
    }));
    const rsEnvMock = path.join(rsTmp, '.env.rs');
    fs.writeFileSync(rsEnvMock, '');
    const { spawn: spawnRs } = require('child_process');
    const rsChild = spawnRs(process.execPath, ['-e', `
      const app = require('./server.js');
      const s = app.listen(0, '127.0.0.1', async () => {
        await app.processDueActivations();
        const o = app._db.orders.find(x => x.id === 21);
        console.log('RS_OUT:' + JSON.stringify({ activatedAt: o.activatedAt, from: o.subscriptionFromDate, to: o.subscriptionToDate }));
        s.close();
        process.exit(0);
      });
    `], {
      cwd: twsDir,
      env: Object.assign({}, process.env, {
        ENV_FILE: rsEnvMock, STORAGE_MODE: 'json', DATA_DIR: rsData, DL_DIR: dlDir,
        STRIPE_SECRET_KEY: 'sk_test_rs', STRIPE_WEBHOOK_SECRET: whSecret, STRIPE_CATALOG: 'off', YOUTUBE_AUTO_POLL: 'off', ASSISTANT: 'off', DRY_RUN: 'true',
      }),
      encoding: 'utf8',
    });
    const rsStdout = await new Promise((resolve) => {
      let out = '';
      rsChild.stdout.on('data', d => { out += d; });
      rsChild.on('close', () => resolve(out));
    });
    const rsLine = (rsStdout.match(/RS_OUT:(.*)/) || [])[1];
    const rsJson = rsLine ? JSON.parse(rsLine) : null;
    const rsDisk = JSON.parse(fs.readFileSync(path.join(rsData, 'store.json'), 'utf8')).orders.find(x => x.id === 21);
    ok(rsJson && rsJson.activatedAt === rsSchedAt && rsJson.from === rsSchedAt && rsJson.to === rsExpAt
      && rsDisk && rsDisk.activatedAt === rsSchedAt,
      'Server restart automatically processes and persists due 72h activations on boot');
    fs.rmSync(rsTmp, { recursive: true, force: true });

    // Cosmic Blue Galaxy redesign + strict Plans page protection checks
    const allUiRoutes = [
      '/', '/products', '/subscriptions.html', '/dashboard.html', '/activate.html',
      '/welcome.html', '/admin.html', '/nathan.html', '/live.html', '/blog',
      '/strategies', '/reviews.html', '/contact.html', '/about.html', '/faq.html',
      '/privacy.html', '/terms.html', '/refund-policy.html', '/risk-disclosure.html',
      '/find-orders.html', '/my-orders.html', '/my-account.html', '/success.html', '/cancel.html',
    ];
    const uiRes = await Promise.all(allUiRoutes.map(async u => {
      const r = await fetch(base + u);
      return { u, status: r.status, body: await r.text() };
    }));
    const plansRes = uiRes.find(x => x.u === '/subscriptions.html');
    const cosmicRocketJs = await fetch(base + '/rocket.js').then(r => r.text());
    const cosmicRocketCss = await fetch(base + '/rocket.css').then(r => r.text());
    const cosmicAdminCss = await fetch(base + '/admin.css').then(r => r.text());
    const cosmicWelcomeCss = await fetch(base + '/welcome.css').then(r => r.text());

    ok(uiRes.every(x => x.status === 200), 'All 24 storefront, legal, auth, and Admin/Nathan HTML routes return HTTP 200');
    ok(plansRes && plansRes.body.includes('sub-galaxy-shell') && plansRes.body.includes('plansGrid')
      && !plansRes.body.includes('data-cosmic'),
      'Protected /subscriptions.html Plans page retains its dark-galaxy shell and has zero cosmic overrides');
    ok(cosmicRocketJs.includes("location.pathname !== '/subscriptions.html'")
      && cosmicRocketJs.includes("location.pathname !== '/subscriptions'")
      && cosmicRocketJs.includes("root.dataset.cosmic = '1'")
      && cosmicRocketJs.includes('mob-nav-btn') && cosmicRocketJs.includes('mob-nav-drawer'),
      'rocket.js applies data-cosmic="1" and mobile nav drawer only outside Plans routes');
    ok(cosmicRocketCss.includes('BLACK + PURPLE + ELECTRIC BLUE DESIGN SYSTEM')
      && cosmicRocketCss.includes('#020308')
      && cosmicRocketCss.includes('rgba(37,99,235,.16)')
      && cosmicRocketCss.includes('rgba(139,92,246,.20)')
      && cosmicRocketCss.includes('linear-gradient(110deg,#7c3aed 0%,#4f46e5 52%,#2563eb 100%)')
      && cosmicRocketCss.includes('html[data-cosmic="1"] .mob-nav-drawer')
      && cosmicRocketCss.includes('.sub-tier-green{')
      && cosmicRocketCss.includes('.sub-tier-purple{')
      && cosmicRocketCss.includes('.sub-tier-galaxy{'),
      'rocket.css applies Black + Purple + Electric Blue design system to non-Plans pages while preserving Plans cards');
    ok(cosmicAdminCss.includes('#020308')
      && cosmicAdminCss.includes('linear-gradient(110deg,#7c3aed 0%,#4f46e5 52%,#2563eb 100%)')
      && cosmicWelcomeCss.includes('#020308')
      && cosmicWelcomeCss.includes('linear-gradient(110deg,#7c3aed 0%,#4f46e5 52%,#2563eb 100%)'),
      'Admin, Nathan, and Welcome stylesheets apply Black + Purple + Electric Blue design system');
    ok(cosmicRocketCss.includes('font-size:clamp(2.1rem,4.5vw,3.4rem)')
      && cosmicRocketCss.includes('font-size:clamp(1.35rem,2.4vw,1.85rem)')
      && cosmicRocketCss.includes('html[data-cosmic="1"][data-theme="simple"] .hero-pill')
      && cosmicRocketCss.includes('html[data-cosmic="1"][data-theme="simple"] .dash-tabs button.active')
      && cosmicRocketCss.includes('html[data-cosmic="1"][data-theme="simple"] .category-pill.Technical')
      && cosmicRocketCss.includes('html[data-cosmic="1"][data-theme="simple"] .tp-sales')
      && cosmicRocketCss.includes('.dash-stat.stat-purple')
      && cosmicRocketCss.includes('.tws-help-card'),
      'Non-Plans pages match Plans typography hierarchy, colorful Dashboard cards, and complete Day Mode purple/blue contrast parity');
    const contactHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'contact.html'), 'utf8');
    const privacyHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'privacy.html'), 'utf8');
    const termsHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'terms.html'), 'utf8');
    const aboutHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'about.html'), 'utf8');
    const refundHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'refund-policy.html'), 'utf8');
    const gmailComposeUrl = 'https://mail.google.com/mail/?view=cm&fs=1&to=traderworkstation.com%40gmail.com';
    const hasNoMailto = s => !/mailto:/i.test(s);
    ok(contactHtmlText.includes(gmailComposeUrl)
      && contactHtmlText.includes(gmailComposeUrl + '&su=Privacy%20request')
      && privacyHtmlText.includes(gmailComposeUrl)
      && termsHtmlText.includes(gmailComposeUrl)
      && aboutHtmlText.includes(gmailComposeUrl)
      && refundHtmlText.includes(gmailComposeUrl)
      && cosmicRocketJs.includes(gmailComposeUrl)
      && cosmicRocketJs.includes("props.target = '_blank'")
      && hasNoMailto(contactHtmlText) && hasNoMailto(privacyHtmlText) && hasNoMailto(termsHtmlText)
      && hasNoMailto(aboutHtmlText) && hasNoMailto(refundHtmlText) && hasNoMailto(cosmicRocketJs)
      && !contactHtmlText.includes('[SUPPORT EMAIL]')
      && !privacyHtmlText.includes('[SUPPORT EMAIL]')
      && !termsHtmlText.includes('[SUPPORT EMAIL]'),
      'Contact, legal pages, and shared footer open traderworkstation.com@gmail.com in Gmail Compose in a new tab with zero mailto links');

    // Verify Admin & Nathan Orders UI columns, independent multi-product rows, Subscription Status/From/To states, and Contact Gmail/Subject updates
    const adminJsText = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const nathanJsText = fs.readFileSync(path.join(twsDir, 'public', 'nathan.js'), 'utf8');
    const faqHtmlText = fs.readFileSync(path.join(twsDir, 'public', 'faq.html'), 'utf8');
    const nathTabDecl = (adminJsText.match(/var NATHAN_TABS\s*=.*$/m) || [''])[0];
    const dispPending = subMod.computeDashboardDisplayState({ orderStatus: 'pending', fromDate: null, toDate: null });
    const dispFailed = subMod.computeDashboardDisplayState({ orderStatus: 'pending', paymentFailed: true, fromDate: null, toDate: null });
    const dispRefunded = subMod.computeDashboardDisplayState({ orderStatus: 'refunded', fromDate: '2026-12-01T00:00:00.000Z', toDate: '2027-01-01T00:00:00.000Z' });
    const dispSched = subMod.computeDashboardDisplayState({ orderStatus: 'paid', fromDate: '2026-12-20T00:00:00.000Z', toDate: '2027-01-20T00:00:00.000Z', activatedAt: null, nowInput: '2026-12-18T00:00:00.000Z' });
    const dispActive = subMod.computeDashboardDisplayState({ orderStatus: 'paid', fromDate: '2026-12-20T00:00:00.000Z', toDate: '2027-01-20T00:00:00.000Z', activatedAt: '2026-12-20T00:00:00.000Z', nowInput: '2026-12-25T00:00:00.000Z' });
    const dispExpired = subMod.computeDashboardDisplayState({ orderStatus: 'paid', fromDate: '2026-10-01T00:00:00.000Z', toDate: '2026-11-01T00:00:00.000Z', activatedAt: '2026-10-01T00:00:00.000Z', nowInput: '2026-12-25T00:00:00.000Z' });
    const dispLegacyMissing = subMod.computeDashboardDisplayState({ orderStatus: 'paid', fromDate: null, toDate: null });
    ok(dispPending.subscriptionStateLabel === 'Not activated'
      && dispFailed.subscriptionStateLabel === 'Not applicable'
      && dispRefunded.subscriptionStateLabel === 'Not applicable'
      && dispSched.subscriptionStateLabel === 'Activation scheduled'
      && dispActive.subscriptionStateLabel === 'Active'
      && dispExpired.subscriptionStateLabel === 'Expired'
      && dispLegacyMissing.subscriptionStateLabel === 'Not recorded',
      'computeDashboardDisplayState maps pending, failed/refunded, scheduled, active, expired, and missing historical states accurately');

    const nathDashCheck = await fetch(base + '/api/nathan/data', { headers: { Authorization: 'Bearer nath_sub_tok' } }).then(r => r.json());
    const admDashCheck = await fetch(base + '/api/admin/orders', { headers: { Authorization: 'Bearer adm_sub_tok' } }).then(r => r.json());
    const nathPkgOrd = nathDashCheck.orders.find(x => x.id === pkgOid);
    const admPkgOrd = admDashCheck.orders.find(x => x.id === pkgOid);
    const nathRefOrd = nathDashCheck.orders.find(x => x.id === oid);
    const admFailOrd = admDashCheck.orders.find(x => x.id === failOid);
    const admHistExpOrd = admDashCheck.orders.find(x => x.id === 1);
    const dashChecks = {
      nathTabDecl: nathTabDecl.includes("['orders', 'Orders']"),
      hasHelpers: adminJsText.includes('flattenOrderRows') && adminJsText.includes('resolveItemSubDisplay'),
      hasCols: adminJsText.includes("'Subscription Status'") && adminJsText.includes("'Subscription From'") && adminJsText.includes("'Subscription To'"),
      noOld: !adminJsText.includes("h('strong', { text: it.name + ': ' })"),
      noCid: !adminJsText.includes('Customer ID records') && !nathanJsText.includes('Customer ID') && !nathanJsText.includes('/api/nathan/verified-ids.csv') && !faqHtmlText.includes('quantity 1 = 1 month'),
      hasPkg: Boolean(nathPkgOrd && admPkgOrd),
      pkgActive: Boolean(nathPkgOrd && admPkgOrd && nathPkgOrd.subscriptionStateLabel === 'Active' && admPkgOrd.subscriptionStateLabel === 'Active'),
      pkgItems: Boolean(nathPkgOrd && admPkgOrd && nathPkgOrd.subscriptionItems.length === 3 && admPkgOrd.subscriptionItems.length === 3),
      refNa: Boolean(nathRefOrd && nathRefOrd.subscriptionStateLabel === 'Not applicable'),
      failNa: Boolean(admFailOrd && admFailOrd.subscriptionStateLabel === 'Not applicable'),
      histNa: Boolean(admHistExpOrd && admHistExpOrd.subscriptionStateLabel === 'Not activated'),
    };
    const dashAllOk = Object.values(dashChecks).every(Boolean);
    if (!dashAllOk) console.log('DEBUG_DASH_CHECKS:', JSON.stringify({ dashChecks }));
    ok(dashAllOk,
      'Admin & Nathan dashboards enforce per-product Subscription Status/From/To alignment without mixing product names or quantities into date columns');

    // End-to-end Automatic Get in Touch Support Email Notifications (including deduplication + SMTP failure + retry)
    const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));
    const { simpleParser } = require(path.join(twsDir, 'node_modules/mailparser'));
    const supInbox = [];
    let rejectSupportSmtpOnce = false;
    const supSmtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['AUTH', 'STARTTLS'],
      onData(stream, session, cb) {
        const chunks = [];
        stream.on('data', c => chunks.push(c));
        stream.on('end', () => {
          const toAddrs = session.envelope.rcptTo.map(r => r.address.toLowerCase());
          if (rejectSupportSmtpOnce && toAddrs.includes('nvallinger@traderworkstation.com')) {
            rejectSupportSmtpOnce = false;
            const err = new Error('Simulated temporary SMTP failure');
            err.responseCode = 550;
            return cb(err);
          }
          supInbox.push({ to: toAddrs, raw: Buffer.concat(chunks) });
          cb();
        });
      },
    });
    await new Promise(r => supSmtp.listen(0, '127.0.0.1', r));
    const supTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-sup-mail-'));
    const supEnvMock = path.join(supTmp, '.env.sup.mock');
    fs.writeFileSync(supEnvMock, '');
    const supPort = 3498;
    const { spawn: spawnSup } = require('child_process');
    const supDataDir = path.join(supTmp, 'data');
    fs.mkdirSync(supDataDir, { recursive: true });
    const supChild = spawnSup(process.execPath, [path.join(twsDir, 'server.js')], {
      cwd: twsDir,
      env: Object.assign({}, process.env, {
        ENV_FILE: supEnvMock,
        PORT: String(supPort),
        STORAGE_MODE: 'json',
        DATA_DIR: supDataDir,
        DL_DIR: path.join(supTmp, 'dl'),
        STRIPE_SECRET_KEY: 'sk_test_sup_mock',
        STRIPE_WEBHOOK_SECRET: whSecret,
        STRIPE_MOCK_PORT: String(mockStripe.port),
        STRIPE_CATALOG: 'off',
        YOUTUBE_AUTO_POLL: 'off',
        ASSISTANT: 'off',
        DRY_RUN: 'false',
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(supSmtp.server.address().port),
        SMTP_SECURE: 'false',
        SMTP_USER: '',
        SMTP_PASS: '',
        RESEND_API_KEY: '',
        MAIL_FROM: 'Trader WorkStation <store@example.com>',
        ADMIN_TOKEN: 'adm_sup_1',
        NATHAN_TOKEN: 'nath_sup_1',
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let supStderr = '';
    supChild.stderr.on('data', d => { supStderr += d.toString(); });
    try {
      const supBase = 'http://127.0.0.1:' + supPort;
      let supHealthy = false;
      for (let i = 0; i < 60; i++) {
        try { const h = await fetch(supBase + '/healthz'); if (h.ok) { supHealthy = true; break; } } catch {}
        await new Promise(r => setTimeout(r, 120));
      }
      if (!supHealthy) console.log('DEBUG_SUP_BOOT_FAILED:', supStderr);
      // 1) Normal support request + deduplication
      const s1Raw = await fetch(supBase + '/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'contact',
          name: 'Claire Support',
          email: 'claire@example.com',
          subject: 'Subscriptions & Activation',
          message: 'Please confirm when my 72-hour window finishes.',
          requestId: 'req_claire_1',
        }),
      });
      const s1Txt = await s1Raw.text();
      let s1 = {};
      try { s1 = JSON.parse(s1Txt); } catch { console.log('DEBUG_S1_NON_JSON:', s1Raw.status, s1Txt.slice(0, 200)); }
      const s1Dup = await fetch(supBase + '/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'contact',
          name: 'Claire Support',
          email: 'claire@example.com',
          subject: 'Subscriptions & Activation',
          message: 'Please confirm when my 72-hour window finishes.',
          requestId: 'req_claire_1',
        }),
      }).then(r => r.json());
      await new Promise(r => setTimeout(r, 150));
      const parsedSupMails = await Promise.all(supInbox.map(async m => ({ to: m.to, p: await simpleParser(m.raw) })));
      const adminAlerts1 = parsedSupMails.filter(m => m.to.includes('nvallinger@traderworkstation.com'));
      const admInbox1 = await fetch(supBase + '/api/admin/inbox', { headers: { Authorization: 'Bearer adm_sup_1' } }).then(r => r.json());
      const claireRec = admInbox1.find(x => x.email === 'claire@example.com');
      const alertText1 = adminAlerts1[0] ? ((adminAlerts1[0].p.text || '') + ' ' + (adminAlerts1[0].p.html || '')) : '';
      const supOk1 = Boolean(s1.ok && s1Dup.ok && s1Dup.deduplicated === true && s1Dup.referenceId === s1.referenceId
        && admInbox1.length === 1 && claireRec && claireRec.notificationStatus === 'sent'
        && claireRec.notificationRecipient === 'nvallinger@traderworkstation.com'
        && adminAlerts1.length === 1
        && adminAlerts1[0].p.subject === 'New Support Request – Trader WorkStation'
        && alertText1.includes('Claire Support') && alertText1.includes('claire@example.com')
        && alertText1.includes('Subscriptions & Activation') && alertText1.includes(s1.referenceId)
        && alertText1.includes('Please confirm when my 72-hour window finishes.'));
      if (!supOk1) console.log('DEBUG_SUP1:', JSON.stringify({ s1, s1Dup, admInbox1Len: admInbox1.length, claireRec, adminAlertsCount: adminAlerts1.length, subj: adminAlerts1[0] && adminAlerts1[0].p.subject }));
      ok(supOk1,
        'Support request saves to DB, appears in Admin Messages, deduplicates retries, and emails nvallinger@traderworkstation.com with full details');

      // 2) Failure + persistence + safe Admin retry + no-duplicate-after-sent
      rejectSupportSmtpOnce = true;
      const sFail = await fetch(supBase + '/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'contact',
          name: 'David Retry',
          email: 'david@example.com',
          subject: 'Downloads & Licence Keys',
          message: 'ZIP download question.',
          requestId: 'req_david_1',
        }),
      }).then(r => r.json());
      const admInboxFail = await fetch(supBase + '/api/admin/inbox', { headers: { Authorization: 'Bearer adm_sup_1' } }).then(r => r.json());
      const davidFailRec = admInboxFail.find(x => x.email === 'david@example.com');
      const retryRes = await fetch(supBase + '/api/admin/inbox/' + davidFailRec.id + '/retry', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm_sup_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).then(r => r.json());
      const retryDupRes = await fetch(supBase + '/api/admin/inbox/' + davidFailRec.id + '/retry', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm_sup_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }).then(r => r.json());
      const parsedAfterRetry = await Promise.all(supInbox.map(async m => ({ to: m.to, p: await simpleParser(m.raw) })));
      const davidAlerts = parsedAfterRetry.filter(m => m.to.includes('nvallinger@traderworkstation.com') && (m.p.text || '').includes('David Retry'));
      ok(sFail.ok && davidFailRec && davidFailRec.notificationStatus === 'failed' && /550/.test(davidFailRec.notificationError)
        && retryRes.ok && retryRes.sent === true && retryRes.message.notificationStatus === 'sent'
        && retryDupRes.ok && retryDupRes.alreadySent === true
        && davidAlerts.length === 1
        && contactHtmlText.includes('id="cSubject"')
        && adminJsText.includes('Retry notification'),
        'Failed support email keeps message saved with failed status and succeeds once on Admin retry without duplicate notifications');
    } finally {
      supChild.kill();
      supSmtp.close();
      fs.rmSync(supTmp, { recursive: true, force: true });
    }

    // OVERRIDE_PRICE_USD=1 applies ONLY to non-plan product purchases, keeping Subscription Plans & Combos at catalog prices
    const { spawn } = require('child_process');
    const ovTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-ov-'));
    const ovEnvMock = path.join(ovTmp, '.env.ov.mock');
    fs.writeFileSync(ovEnvMock, '');
    const ovPort = 3497;
    const ovEnv = Object.assign({}, process.env, {
      ENV_FILE: ovEnvMock,
      PORT: String(ovPort),
      STORAGE_MODE: 'json',
      DATA_DIR: path.join(ovTmp, 'data'),
      DL_DIR: path.join(ovTmp, 'dl'),
      OVERRIDE_PRICE_USD: '1',
      STRIPE_SECRET_KEY: 'sk_test_ov_mock',
      STRIPE_WEBHOOK_SECRET: whSecret,
      STRIPE_MOCK_PORT: String(mockStripe.port),
      STRIPE_CATALOG: 'off',
      YOUTUBE_AUTO_POLL: 'off',
      ASSISTANT: 'off',
      DRY_RUN: 'true',
      ADMIN_TOKEN: 'adm_ov_1',
      NATHAN_TOKEN: 'nath_ov_1',
    });
    const ovChild = spawn(process.execPath, [path.join(twsDir, 'server.js')], { env: ovEnv, cwd: twsDir, stdio: 'ignore' });
    try {
      const ovBase = 'http://127.0.0.1:' + ovPort;
      for (let i = 0; i < 60; i++) {
        try { const h = await fetch(ovBase + '/healthz'); if (h.ok) break; } catch {}
        await new Promise(r => setTimeout(r, 120));
      }
      const ovProds = await fetch(ovBase + '/api/products').then(r => r.json());
      const ofm = ovProds.find(x => x.id === 'order-flow-mastery');
      const prodChk = await fetch(ovBase + '/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1 }, { id: 'technical-analysis-blueprint', quantity: 1 }] }),
      }).then(r => r.json());
      const prodSess = mockStripe.getSession(prodChk.url.split('/').pop());
      const prodSum = [0, 1].reduce((s, i) => s + Number(prodSess.line_items_params[`line_items[${i}][price_data][unit_amount]`] || 0), 0);
      const plan6Chk = await fetch(ovBase + '/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 6 }] }),
      }).then(r => r.json());
      const plan6Sess = mockStripe.getSession(plan6Chk.url.split('/').pop());
      const plan12Chk = await fetch(ovBase + '/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 12 }] }),
      }).then(r => r.json());
      const plan12Sess = mockStripe.getSession(plan12Chk.url.split('/').pop());
      const comboPlanChk = await fetch(ovBase + '/api/checkout', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 1 }, { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 1 }] }),
      }).then(r => r.json());
      const comboPlanSess = mockStripe.getSession(comboPlanChk.url.split('/').pop());
      const comboPlanSum = [0, 1].reduce((s, i) => s + Number(comboPlanSess.line_items_params[`line_items[${i}][price_data][unit_amount]`] || 0), 0);
      ok(ofm && ofm.price === 1 && ofm.planPrice === undefined
        && prodSum === 150
        && plan6Sess.line_items_params['line_items[0][price_data][unit_amount]'] === '300'
        && plan12Sess.line_items_params['line_items[0][price_data][unit_amount]'] === '600'
        && comboPlanSum === 150,
      'OVERRIDE_PRICE_USD=1 applies $1 to ALL products and subscriptions (1-12 mos & combos) while respecting Stripe $0.50 floor');
    } finally {
      ovChild.kill();
      fs.rmSync(ovTmp, { recursive: true, force: true });
    }
  } finally {
    srv.close();
    mockStripe.srv.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nSubscription Dates tests: ${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run().catch(e => { console.error(e); process.exit(1); });
