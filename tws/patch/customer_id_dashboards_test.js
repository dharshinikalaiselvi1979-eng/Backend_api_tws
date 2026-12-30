'use strict';
// Regression test verifying complete removal of Customer ID Verification feature across Customer UI, Admin & Nathan dashboards,
// API routes, and emails — while preserving historical records safely in storage and preserving all Admin/Nathan features.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const twsDir = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-nocid-dash-'));
const DL = path.join(tmp, 'dl');
const DATA = path.join(tmp, 'data');
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

let n = 0;
const sessions = {};
const mockStripe = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => {
    const send = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const u = urlObj.pathname;
    if (req.method === 'POST' && u === '/v1/checkout/sessions') {
      const id = 'cs_test_' + (++n);
      sessions[id] = { id, object: 'checkout.session', url: 'https://checkout.stripe.test/' + id, payment_status: 'unpaid', status: 'open' };
      return send(sessions[id]);
    }
    if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
      return send(sessions[u.split('/').pop()] || {});
    }
    if (u.startsWith('/__pay/')) {
      const id = u.slice('/__pay/'.length);
      const email = urlObj.search ? decodeURIComponent(urlObj.search.slice(1)) : 'buyer@example.com';
      const s = sessions[id];
      Object.assign(s, {
        payment_status: 'paid',
        status: 'complete',
        payment_intent: 'pi_' + id,
        customer_details: { email, name: 'Jordan Trader' }
      });
      return send(s);
    }
    res.statusCode = 404;
    send({ error: { message: 'not found' } });
  });
});

let pass = 0, fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
};

async function run() {
  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));
  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');

  // Pre-seed historical order #100, genuine order #168, and QA test orders #173-#175 in storage -> storage rows stay untouched on disk
  const nowIso = new Date().toISOString();
  const prevIso = new Date(Date.now() - 864e5).toISOString();
  const expIso = new Date(Date.now() + 29 * 864e5).toISOString();
  fs.writeFileSync(path.join(DATA, 'store.json'), JSON.stringify({
    seq: 200,
    orders: [
      {
        id: 100, session_id: 'cs_hist_100', token: 'tok_hist_100', payment_intent: 'pi_hist_100',
        email: 'legacy@example.com', customer_name: 'Legacy Trader', amount: 4900, status: 'paid',
        items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
        licenses: [], code: '', discount: 0, base: '', userId: null, refund_reason: '', admin_note: '',
        ts: { status: 'active', id: '11223344', submitted_at: '2026-12-01T10:00:00.000Z', verified_at: '2026-12-01T10:05:00.000Z', verified_by: 'Nathan', history: [] },
        created_at: prevIso, paid_at: prevIso,
      },
      {
        id: 168, session_id: 'cs_real_168', token: 'tok_real_168', payment_intent: 'pi_real_168',
        email: 'dharshinimahendran98@gmail.com', customer_name: 'Dharshini Mahendran', amount: 4900, status: 'paid',
        items: [{ id: 'crypto-market-structure', name: 'Crypto Market Structure', quantity: 1, durationMonths: 1, activatedAt: prevIso, expiresAt: expIso }],
        licenses: [], code: '', discount: 0, base: '', userId: 161, refund_reason: '', admin_note: '',
        activatedAt: prevIso, expiresAt: expIso,
        created_at: prevIso, paid_at: prevIso,
      },
      {
        id: 173, session_id: 'cs_qa_173', token: 'tok_qa_173', payment_intent: 'pi_qa_173',
        email: 'qa-tws@example.com', customer_name: 'QA TWS Tester', amount: 4900, status: 'paid',
        items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
        licenses: [], code: '', discount: 0, base: '', userId: 172, refund_reason: '', admin_note: '',
        created_at: nowIso, paid_at: nowIso,
      },
      {
        id: 174, session_id: 'cs_qa_174', token: 'tok_qa_174', payment_intent: 'pi_qa_174',
        email: 'qa-tws@example.com', customer_name: 'QA TWS Tester', amount: 4900, status: 'paid',
        items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1 }],
        licenses: [], code: '', discount: 0, base: '', userId: 172, refund_reason: '', admin_note: '',
        created_at: nowIso, paid_at: nowIso,
      },
      {
        id: 175, session_id: 'cs_qa_175', token: 'tok_qa_175', payment_intent: 'pi_qa_175',
        email: 'qa-tws@example.com', customer_name: 'QA TWS Tester', amount: 4900, status: 'refunded',
        items: [{ id: 'risk-management-playbook', name: 'Risk Management Playbook', quantity: 1 }],
        licenses: [], code: '', discount: 0, base: '', userId: 172, refund_reason: '', admin_note: '',
        created_at: nowIso, paid_at: nowIso,
      }
    ],
    inbox: [], codes: [], posts: null, outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [],
    users: [{ id: 172, name: 'QA TWS Tester', email: 'qa-tws@example.com', created_at: prevIso, last_login: nowIso }],
    logins: [], reviews: [], notes: [], settings: {}
  }));

  process.env.ENV_FILE = mockEnv;
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: 'sk_test_nocid_dash',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_nocid_dash',
    STRIPE_MOCK_PORT: String(mockStripe.address().port),
    STRIPE_CATALOG: 'off',
    YOUTUBE_AUTO_POLL: 'off',
    OVERRIDE_PRICE_USD: '0',
    DRY_RUN: 'true',
    RESEND_API_KEY: '',
    SMTP_HOST: '',
    ADMIN_EMAIL: '',
    NATHAN_EMAIL: '',
    DATA_DIR: DATA,
    DL_DIR: DL,
    ADMIN_TOKEN: 'adm_nocid_tok',
    NATHAN_TOKEN: 'nath_nocid_tok',
    SITE_URL: 'http://127.0.0.1',
    PUBLIC_SITE_URL: 'https://traderworkstation.example'
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const J = (u, body, tok) => fetch(B + u, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));

  try {
    // 1. All obsolete Customer ID verification endpoints return 404
    const removedRoutes = await Promise.all([
      J('/api/admin/licenses', undefined, 'adm_nocid_tok'),
      J('/api/nathan/licenses', undefined, 'nath_nocid_tok'),
      J('/api/admin/licenses', { id: 100, action: 'approve' }, 'adm_nocid_tok'),
      J('/api/nathan/licenses', { id: 100, action: 'revoke' }, 'nath_nocid_tok'),
      J('/api/order/customer-id', { session_id: 'cs_hist_100', customer_id: '123456', confirm_id: '123456' }),
      J('/api/nathan/settings', { autoVerify: true }, 'nath_nocid_tok'),
      fetch(B + '/api/nathan/verified-ids.csv', { headers: { Authorization: 'Bearer nath_nocid_tok' } }).then(r => ({ s: r.status }))
    ]);
    ok(removedRoutes.every(r => r.s === 404), 'All obsolete Customer ID verification routes return 404');

    // 2. Role separation & normal Admin / Nathan features remain 100% functional
    const forbiddenForNathan = ['/api/admin/orders', '/api/admin/users', '/api/admin/refunds', '/api/admin/codes', '/api/admin/partner-keys'];
    const nathBlocked = await Promise.all(forbiddenForNathan.map(u => J(u, undefined, 'nath_nocid_tok')));
    const admOk = await Promise.all(['/api/admin/orders', '/api/admin/users', '/api/admin/refunds', '/api/admin/reviews', '/api/admin/invitations'].map(u => J(u, undefined, 'adm_nocid_tok')));
    const nathOk = await Promise.all(['/api/nathan/data', '/api/admin/sessions', '/api/nathan/live-members', '/api/admin/invitations', '/api/reviews'].map(u => J(u, undefined, 'nath_nocid_tok')));
    const nathRevPost = await J('/api/nathan/reviews', { id: 99999, action: 'hide' }, 'nath_nocid_tok');
    ok(nathBlocked.every(r => r.s === 403), 'Nathan token remains blocked (403) from admin-only endpoints');
    ok(admOk.every(r => r.s === 200) && nathOk.every(r => r.s === 200) && nathRevPost.s === 404, 'Admin and Nathan active endpoints (Orders, Users, Refunds, Reviews, Live Sessions, Invitations) all work');

    // 2b. Verify QA test orders #173, #174, #175 are excluded from Admin & Nathan dashboards and counts while genuine #168 & DB rows remain intact
    const admOrdersBody = admOk[0].d || {};
    const nathDataBody = nathOk[0].d || {};
    const admIds = (admOrdersBody.orders || []).map(o => o.id);
    const nathIds = (nathDataBody.orders || []).map(o => o.id);
    const real168Adm = (admOrdersBody.orders || []).find(o => o.id === 168);
    const real168Nath = (nathDataBody.orders || []).find(o => o.id === 168);
    const csvRes = await fetch(B + '/api/admin/export.csv', { headers: { Authorization: 'Bearer adm_nocid_tok' } });
    const csvText = await csvRes.text();
    const qaOrderLookup = await J('/api/order?session_id=cs_qa_173');
    const storedAfter = JSON.parse(fs.readFileSync(path.join(DATA, 'store.json'), 'utf8'));
    ok(!admIds.includes(173) && !admIds.includes(174) && !admIds.includes(175)
      && admIds.includes(100) && admIds.includes(168)
      && admOrdersBody.totals && admOrdersBody.totals.orders === 2 && admOrdersBody.totals.cents === 9800,
      'Admin dashboard excludes QA orders #173-#175 from table and totals while preserving genuine orders including #168');
    ok(!nathIds.includes(173) && !nathIds.includes(174) && !nathIds.includes(175)
      && nathIds.includes(100) && nathIds.includes(168)
      && nathDataBody.summary && nathDataBody.summary.orders === 2,
      'Nathan dashboard excludes QA orders #173-#175 from table and summary counts while preserving genuine orders including #168');
    ok(!!real168Adm && real168Adm.customer_name === 'Dharshini Mahendran' && real168Adm.status === 'paid' && real168Adm.activatedAt === prevIso
      && !!real168Nath && real168Nath.customer_name === 'Dharshini Mahendran' && real168Nath.activatedAt === prevIso,
      'Genuine order #168 (Dharshini Mahendran) retains exact payment status and subscription dates in both dashboards');
    ok(csvRes.status === 200 && !csvText.includes('qa-tws@example.com') && csvText.includes('dharshinimahendran98@gmail.com'),
      'Admin CSV export excludes QA orders #173-#175 while keeping genuine customer orders');
    ok(storedAfter.orders.some(x => x.id === 173) && storedAfter.orders.some(x => x.id === 174) && storedAfter.orders.some(x => x.id === 175)
      && qaOrderLookup.s === 200,
      'Database/storage QA order records (#173-#175) are preserved intact without deletion');

    // 3. Historical order #100 preserved safely on disk without breaking /api/admin/orders, /api/nathan/data, or /download
    const storedBefore = JSON.parse(fs.readFileSync(path.join(DATA, 'store.json'), 'utf8'));
    const ord100 = storedBefore.orders.find(x => x.id === 100);
    const ord100Pub = await J('/api/order?session_id=cs_hist_100');
    const dl100 = await fetch(B + '/download/tok_hist_100/order-flow-mastery');
    ok(ord100 && ord100.ts && ord100.ts.id === '11223344' && ord100Pub.s === 200 && ord100Pub.d.ts === null && dl100.status === 200,
      'Historical DB order ts field preserved silently on disk while /api/order & /download operate without Customer ID gating');

    // 4. Refunds no longer require Customer ID for indicator orders
    const refundRes = await J('/api/refund', { session_id: 'cs_hist_100', reason: 'No longer needed', payment_date: new Date().toISOString().slice(0, 10) });
    ok(refundRes.s === 200 && refundRes.d.ok, 'POST /api/refund succeeds cleanly without customer_id');

    // 5. UI Verification: zero Customer ID Verification tables/tabs/buttons/inputs in admin.js & page.js
    const adminJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const nathanHtml = fs.readFileSync(path.join(twsDir, 'public', 'nathan.html'), 'utf8');
    const pageJs = fs.readFileSync(path.join(twsDir, 'public', 'page.js'), 'utf8');
    ok(nathanHtml.includes("TWS_ROLE = 'nathan'") && nathanHtml.includes('/admin.js'), 'Nathan dashboard HTML still loads shared admin.js');
    ok(!adminJs.includes('Customer ID Verification') && !adminJs.includes('Verify Customer ID') && !adminJs.includes('Reject Customer ID')
      && !adminJs.includes('function licenses(') && !adminJs.includes('function licenseTools(')
      && !adminJs.includes("['licenses'") && !adminJs.includes('/api/admin/licenses') && !adminJs.includes('/api/nathan/licenses'),
      'Admin and Nathan dashboards completely exclude Customer ID verification tabs, buttons, and API calls');
    ok(!pageJs.includes('function tsPanel') && !pageJs.includes('var tsPanel') && !pageJs.includes('/api/order/customer-id')
      && !pageJs.includes('Enter my Customer ID') && !pageJs.includes('TradeStation Customer ID'),
      'Customer website JS (page.js) contains zero Customer ID prompts, forms, or API calls');

    ok(adminJs.includes('isExcludedQaOrder') && adminJs.includes('173') && adminJs.includes('qa-tws@example.com'),
      'Shared dashboard client script enforces consistent client-side filtering for QA orders #173-#175');

    console.log('\nCustomer ID Removal & Dashboards Audit tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    srv.close();
    mockStripe.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(f => process.exit(f ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
