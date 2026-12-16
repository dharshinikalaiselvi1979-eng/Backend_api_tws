'use strict';
// Automated test suite for the read-only Co-Developer Partner API & hashed key management.
// Tests isolated production-mode vs demo-mode servers in temp dirs without touching real data/emails/Stripe.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const twsDir = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-partner-api-'));

function freshServer(envVars) {
  for (const k of Object.keys(require.cache)) {
    if (k.startsWith(twsDir) && !k.includes('node_modules')) delete require.cache[k];
  }
  Object.assign(process.env, envVars);
  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  return new Promise(resolve => srv.once('listening', () => resolve({ app, srv, base: 'http://127.0.0.1:' + srv.address().port })));
}

async function run() {
  const prodData = path.join(tmp, 'prod-data');
  const demoData = path.join(tmp, 'demo-data');
  const dlDir = path.join(tmp, 'dl');
  fs.mkdirSync(prodData, { recursive: true });
  fs.mkdirSync(demoData, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });

  const prodStore = {
    seq: 100,
    orders: [{
      id: 42,
      session_id: 'cs_prod_secret_42',
      token: 'dl_secret_prod_tok_42',
      payment_intent: 'pi_prod_42',
      email: 'prod.buyer@example.com',
      customer_name: 'Prod Buyer',
      amount: 4900,
      status: 'paid',
      items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
      licenses: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', key: 'KEY-PROD-SECRET-1' }],
      code: '',
      discount: 0,
      base: 'http://localhost:3000',
      userId: 7,
      refund_reason: 'private refund reason',
      admin_note: 'SUPER_PRIVATE_ADMIN_NOTE',
      created_at: '2026-12-10T10:00:00.000Z',
      paid_at: '2026-12-10T10:01:00.000Z',
      ts: {
        status: 'active',
        id: '11122233',
        delivery_email: 'zip.prod@example.com',
        submitted_at: '2026-12-10T10:02:00.000Z',
        verified_at: '2026-12-10T10:05:00.000Z',
        decided_at: '2026-12-10T10:05:00.000Z',
        verified_by: 'Admin',
        decided_by: 'Admin',
        note: 'PRIVATE_TS_INTERNAL_NOTE',
        pack_sent_at: '2026-12-10T10:05:10.000Z',
        downloaded_at: '2026-12-10T10:06:00.000Z',
        history: []
      }
    }, {
      id: 43,
      session_id: 'cs_prod_secret_43',
      token: 'dl_secret_prod_tok_43',
      email: 'subdates@example.com',
      customer_name: 'Sub Buyer',
      amount: 4900,
      status: 'paid',
      items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
      created_at: '2026-12-12T10:00:00.000Z',
      paid_at: '2026-12-12T10:01:00.000Z',
      subscriptionFromDate: '2026-12-12T10:05:00.000Z',
      subscriptionToDate: '2027-12-12T10:05:00.000Z',
      ts: { status: 'active', id: '44455566', submitted_at: '2026-12-12T10:02:00.000Z', verified_at: '2026-12-12T10:05:00.000Z', decided_at: '2026-12-12T10:05:00.000Z', history: [] }
    }],
    inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [{ text: 'PRIVATE_INTERNAL_NOTE' }], settings: {}
  };

  const demoStore = {
    seq: 200,
    orders: [{
      id: 99,
      session_id: 'cs_demo_secret_99',
      token: 'dl_secret_demo_tok_99',
      email: 'demo.buyer@example.com',
      customer_name: 'Demo Buyer',
      amount: 3500,
      status: 'paid',
      items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1 }],
      licenses: [],
      created_at: '2026-12-11T12:00:00.000Z',
      paid_at: '2026-12-11T12:01:00.000Z'
    }],
    inbox: [], codes: [], posts: [], outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [], settings: {}
  };

  fs.writeFileSync(path.join(prodData, 'store.json'), JSON.stringify(prodStore));
  fs.writeFileSync(path.join(demoData, 'store.json'), JSON.stringify(demoStore));

  const envProdMock = path.join(tmp, '.env.prod.mock');
  const envDemoMock = path.join(tmp, '.env.test');
  fs.writeFileSync(envProdMock, '');
  fs.writeFileSync(envDemoMock, '');

  const prodSrv = await freshServer({
    ENV_FILE: envProdMock,
    STRIPE_SECRET_KEY: 'sk_test_partner_prod_mock',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_partner_mock',
    STRIPE_CATALOG: 'off',
    DATA_DIR: prodData,
    DL_DIR: dlDir,
    DRY_RUN: 'true',
    SMTP_HOST: '',
    RESEND_API_KEY: '',
    ADMIN_TOKEN: 'adm_partner_test_tok',
    NATHAN_TOKEN: 'nath_partner_test_tok',
    YOUTUBE_AUTO_POLL: 'off',
    PARTNER_RATE_LIMIT_PER_HOUR: '120',
  });

  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  const req = (base, urlPath, opts = {}) => fetch(base + urlPath, {
    method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null), raw: '' }));

  let demoSrv = null;
  try {
    // 1. Nathan forbidden on partner-key admin endpoints; Admin creates key
    const nathDenied = await req(prodSrv.base, '/api/admin/partner-keys', { headers: { Authorization: 'Bearer nath_partner_test_tok' } });
    ok(nathDenied.s === 403, 'Nathan token blocked (403) from partner key management');

    const created = await req(prodSrv.base, '/api/admin/partner-keys', {
      headers: { Authorization: 'Bearer adm_partner_test_tok' },
      body: { label: 'Co-Dev Primary Key' }
    });
    const prodKey = created.d && created.d.apiKey;
    const prodKeyId = created.d && created.d.key && created.d.key.id;
    ok(created.s === 201 && typeof prodKey === 'string' && prodKey.startsWith('tws_live_') && prodKey.length > 40, 'Admin generates cryptographically random tws_live_ API key once');

    // Verify ONLY SHA-256 hash is stored on disk (never plaintext!)
    const diskKeysText = fs.readFileSync(path.join(prodData, 'partner-keys.json'), 'utf8');
    const diskKeys = JSON.parse(diskKeysText).keys;
    const expectedHash = crypto.createHash('sha256').update(prodKey).digest('hex');
    ok(!diskKeysText.includes(prodKey) && diskKeys.length === 1 && diskKeys[0].keyHash === expectedHash, 'Only SHA-256 hash saved on disk; plaintext key never stored');

    // 2. Missing, non-Bearer, and invalid API keys rejected
    const missingRes = await req(prodSrv.base, '/api/partner/customers');
    const xApiKeyOnly = await req(prodSrv.base, '/api/partner/customers', { headers: { 'X-API-Key': prodKey } });
    const queryKeyOnly = await req(prodSrv.base, '/api/partner/customers?api_key=' + encodeURIComponent(prodKey));
    const invalidRes = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer tws_live_not_a_real_key' } });
    ok(missingRes.s === 401 && xApiKeyOnly.s === 401 && queryKeyOnly.s === 401 && invalidRes.s === 401, 'Missing, non-Bearer, query-param, and invalid partner API keys rejected (401)');

    // 3. Valid Bearer key retrieves customer list, products, and individual record (and preserves genuine dates if present)
    const listRes = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey } });
    const singleRes = await req(prodSrv.base, '/api/partner/customers/42', { headers: { Authorization: 'Bearer ' + prodKey } });
    const subDatesRes = await req(prodSrv.base, '/api/partner/customers/43', { headers: { Authorization: 'Bearer ' + prodKey } });
    const prodsRes = await req(prodSrv.base, '/api/partner/products', { headers: { Authorization: 'Bearer ' + prodKey } });
    const rec = singleRes.d && singleRes.d.record;
    const subRec = subDatesRes.d && subDatesRes.d.record;
    ok(listRes.s === 200 && listRes.d.environment === 'production' && listRes.d.total === 2 && listRes.d.records.some(r => r.orderId === 42), 'Valid Bearer partner key retrieves production customer records');
    ok(prodsRes.s === 200 && prodsRes.d.count === 8 && prodsRes.d.products[0].id === 'order-flow-mastery', 'Valid Bearer partner key retrieves sanitized product list');
    ok(singleRes.s === 200
      && rec.orderId === 42
      && rec.customerEmail === 'prod.buyer@example.com'
      && rec.payment.status === 'paid'
      && rec.customerIdVerification.customerId === '11122233'
      && rec.customerIdVerification.status === 'active'
      && rec.subscription.subscriptionFromDate === null
      && rec.subscription.subscriptionToDate === null
      && rec.subscription.timestamps.paidAt === '2026-12-10T10:01:00.000Z'
      && rec.subscription.timestamps.verifiedAt === '2026-12-10T10:05:00.000Z',
      'Individual lookup returns actual fields & null subscription dates when absent');
    ok(subDatesRes.s === 200
      && subRec.subscription.subscriptionFromDate === '2026-12-12T10:05:00.000Z'
      && subRec.subscription.subscriptionToDate === '2027-12-12T10:05:00.000Z',
      'Returns genuine subscriptionFromDate & subscriptionToDate when stored on record');

    // External HTTPS enforcement (simulated external Host without vs with X-Forwarded-Proto: https)
    const extHttp = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey, 'X-Forwarded-Host': 'api.traderworkstation.com' } });
    const extHttps = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey, 'X-Forwarded-Host': 'api.traderworkstation.com', 'X-Forwarded-Proto': 'https' } });
    ok(extHttp.s === 403 && extHttps.s === 200, 'External production requests require HTTPS (403 over HTTP, 200 over HTTPS)');

    // 4. Sensitive field filtering verified on JSON payload
    const serialized = JSON.stringify(listRes.d) + JSON.stringify(singleRes.d);
    const forbiddenFragments = ['dl_secret_prod_tok_42', 'cs_prod_secret_42', 'KEY-PROD-SECRET-1', 'SUPER_PRIVATE_ADMIN_NOTE', 'PRIVATE_TS_INTERNAL_NOTE', 'PRIVATE_INTERNAL_NOTE', 'private refund reason', 'adm_partner_test_tok', 'nath_partner_test_tok', 'sk_test_'];
    ok(forbiddenFragments.every(f => !serialized.includes(f)) && !('token' in rec) && !('session_id' in rec) && !('admin_note' in rec) && !('licenses' in rec),
      'Partner API strictly filters download tokens, licence keys, session IDs, internal notes & credentials');

    // 5. Read-only permissions & unauthorized route blocking
    const postAttempt = await req(prodSrv.base, '/api/partner/customers', { method: 'POST', headers: { Authorization: 'Bearer ' + prodKey }, body: { test: 1 } });
    const putAttempt = await req(prodSrv.base, '/api/partner/customers/42', { method: 'PUT', headers: { Authorization: 'Bearer ' + prodKey }, body: { status: 'revoked' } });
    const delAttempt = await req(prodSrv.base, '/api/partner/customers/42', { method: 'DELETE', headers: { Authorization: 'Bearer ' + prodKey } });
    const adminAttempt = await req(prodSrv.base, '/api/admin/orders', { headers: { Authorization: 'Bearer ' + prodKey } });
    const nathanAttempt = await req(prodSrv.base, '/api/nathan/licenses', { headers: { Authorization: 'Bearer ' + prodKey } });
    ok(postAttempt.s === 405 && putAttempt.s === 405 && delAttempt.s === 405 && adminAttempt.s === 401 && nathanAttempt.s === 401,
      'Write methods blocked (405) and partner key rejected on Admin/Nathan routes (401)');

    // 6. Deactivate -> blocked (403), Activate -> restored (200), Revoke -> permanently blocked (403 + 400 on reactivate)
    await req(prodSrv.base, '/api/admin/partner-keys/' + prodKeyId + '/deactivate', { method: 'POST', headers: { Authorization: 'Bearer adm_partner_test_tok' } });
    const deactRes = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey } });
    await req(prodSrv.base, '/api/admin/partner-keys/' + prodKeyId + '/activate', { method: 'POST', headers: { Authorization: 'Bearer adm_partner_test_tok' } });
    const reactRes = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey } });
    await req(prodSrv.base, '/api/admin/partner-keys/' + prodKeyId + '/revoke', { method: 'POST', headers: { Authorization: 'Bearer adm_partner_test_tok' } });
    const revRes = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey } });
    const reEnableRevoked = await req(prodSrv.base, '/api/admin/partner-keys/' + prodKeyId + '/activate', { method: 'POST', headers: { Authorization: 'Bearer adm_partner_test_tok' } });
    ok(deactRes.s === 403 && reactRes.s === 200 && revRes.s === 403 && reEnableRevoked.s === 400,
      'Key deactivation (403), activation (200), and permanent revocation (403 / 400 reactivate block) work cleanly');

    // Verify request audit log recorded attempts without storing plaintext key
    const auditText = fs.readFileSync(path.join(prodData, 'partner-audit.json'), 'utf8');
    const auditLogs = JSON.parse(auditText).logs;
    ok(auditLogs.length >= 6 && !auditText.includes(prodKey), 'Request logging captures access history without exposing plaintext key');

    // 7. Production / Demo separation & Rate limiting test (create fresh prod key BEFORE switching server to demo)
    const prodKey2Res = await req(prodSrv.base, '/api/admin/partner-keys', { headers: { Authorization: 'Bearer adm_partner_test_tok' }, body: { label: 'Prod Check 2' } });
    const prodKey2 = prodKey2Res.d.apiKey;

    demoSrv = await freshServer({
      ENV_FILE: envDemoMock,
      STRIPE_SECRET_KEY: 'sk_test_partner_demo_mock',
      STRIPE_WEBHOOK_SECRET: 'whsec_test_partner_demo',
      STRIPE_CATALOG: 'off',
      DATA_DIR: demoData,
      DL_DIR: dlDir,
      DRY_RUN: 'true',
      ADMIN_TOKEN: 'adm_partner_demo_tok',
      NATHAN_TOKEN: 'nath_partner_demo_tok',
      YOUTUBE_AUTO_POLL: 'off',
      PARTNER_RATE_LIMIT_PER_HOUR: '3',
    });

    const demoKeyCreate = await req(demoSrv.base, '/api/admin/partner-keys', { headers: { Authorization: 'Bearer adm_partner_demo_tok' }, body: { label: 'Demo Key' } });
    const demoKey = demoKeyCreate.d.apiKey;
    ok(demoKey.startsWith('tws_demo_'), 'Demo server generates tws_demo_ key isolated in data-test');

    // Prod key blocked on demo; demo key blocked on prod; demo key sees ONLY demo order #99
    const prodKeyOnDemo = await req(demoSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + prodKey2 } });
    const demoKeyOnProd = await req(prodSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + demoKey } });
    const demoList = await req(demoSrv.base, '/api/partner/customers', { headers: { Authorization: 'Bearer ' + demoKey } });
    const demoLookupProdOrder = await req(demoSrv.base, '/api/partner/customers/42', { headers: { Authorization: 'Bearer ' + demoKey } });
    ok(prodKeyOnDemo.s === 403 && demoKeyOnProd.s === 403 && demoList.s === 200 && demoList.d.environment === 'demo' && demoList.d.records.length === 1 && demoList.d.records[0].orderId === 99 && demoLookupProdOrder.s === 404,
      'Production and Demo Partner APIs are strictly isolated across keys and records');

    // Rate limiting check (PARTNER_RATE_LIMIT_PER_HOUR=3: 2 requests already used by demoKey above, 3rd succeeds, 4th -> 429)
    const r3 = await req(demoSrv.base, '/api/partner/products', { headers: { Authorization: 'Bearer ' + demoKey } });
    const r4 = await req(demoSrv.base, '/api/partner/products', { headers: { Authorization: 'Bearer ' + demoKey } });
    ok(r3.s === 200 && r4.s === 429, 'Per-key Partner API rate limiting enforces HTTP 429 after quota');

    // Verify Admin dashboard includes Partner API tab while Nathan dashboard excludes it
    const adminJsText = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const nathLine = (adminJsText.match(/var NATHAN_TABS\s*=.*$/m) || [''])[0];
    ok(adminJsText.includes("['partner', 'Partner API']") && adminJsText.includes('function partnerTab(') && !nathLine.includes('partner'),
      'Admin UI exposes Partner API tab while keeping it hidden from Nathan role');

    console.log('\nPartner API tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (prodSrv.srv.closeAllConnections) prodSrv.srv.closeAllConnections();
    prodSrv.srv.close();
    if (demoSrv) {
      if (demoSrv.srv.closeAllConnections) demoSrv.srv.closeAllConnections();
      demoSrv.srv.close();
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(fail => process.exit(fail ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
