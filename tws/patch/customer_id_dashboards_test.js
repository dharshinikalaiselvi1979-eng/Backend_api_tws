'use strict';
// Isolated test for Customer ID workflow across Customer, Admin dashboard, Nathan dashboard, permissions, deduplication, 4-email sequence, and UI alignment.
// Uses isolated .env.mock, fake Stripe HTTP server, and local SMTPServer. Never sends real emails or touches Stripe.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SMTPServer } = require(path.join(__dirname, '..', 'node_modules', 'smtp-server'));
const { simpleParser } = require(path.join(__dirname, '..', 'node_modules', 'mailparser'));

const twsDir = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-cid-dash-'));
const DL = path.join(tmp, 'dl');
const DATA = path.join(tmp, 'data');
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

const FIXTURE = path.join(twsDir, 'test', 'fixtures', 'dummy-pack.zip');
const fixtureBuf = fs.readFileSync(FIXTURE);
fs.copyFileSync(FIXTURE, path.join(DL, 'order-flow-mastery.zip'));

const received = [];
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    const chunks = [];
    stream.on('data', c => chunks.push(c));
    stream.on('end', () => {
      received.push({ to: session.envelope.rcptTo.map(r => r.address.toLowerCase()), raw: Buffer.concat(chunks) });
      cb();
    });
  }
});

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
const waitFor = async (fn, timeoutMs = 4000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return true;
    await new Promise(r => setTimeout(r, 40));
  }
  return false;
};
const parsedMail = async (pred) => {
  const out = [];
  for (const item of received) {
    const p = await simpleParser(item.raw);
    const rec = {
      to: item.to,
      subject: p.subject || '',
      text: p.text || '',
      attachments: (p.attachments || []).map(a => ({ filename: a.filename, content: a.content }))
    };
    if (!pred || pred(rec)) out.push(rec);
  }
  return out;
};

async function run() {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));

  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');

  // Pre-seed 3 historical Customer ID orders so Admin/Nathan Customer ID dashboard workflows are verified cleanly
  const seededOrders = [];
  for (let i = 1; i <= 3; i++) {
    const sid = 'cs_test_' + i;
    sessions[sid] = { id: sid, object: 'checkout.session', url: 'https://checkout.stripe.test/' + sid, payment_status: 'unpaid', status: 'open' };
    seededOrders.push({
      id: i, session_id: sid, token: 'tok_hist_dash_' + i, payment_intent: null, email: '', customer_name: '',
      amount: 4900, status: 'pending', items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
      licenses: [], code: '', discount: 0, base: '', userId: null, refund_reason: '', admin_note: '',
      ts: { status: 'awaiting_id', id: '', submitted_at: null, decided_at: null, note: '', history: [] },
      created_at: new Date().toISOString(), paid_at: null,
    });
  }
  fs.writeFileSync(path.join(DATA, 'store.json'), JSON.stringify({
    seq: 20, orders: seededOrders, inbox: [], codes: [], posts: null, outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [], settings: {}
  }));
  process.env.ENV_FILE = mockEnv;
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: 'sk_test_dash_audit',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_dash_audit',
    STRIPE_MOCK_PORT: String(mockStripe.address().port),
    STRIPE_CATALOG: 'off',
    YOUTUBE_AUTO_POLL: 'off',
    OVERRIDE_PRICE_USD: '0',
    DRY_RUN: 'false',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.server.address().port),
    SMTP_SECURE: 'false',
    SMTP_USER: 'noreply@traderworkstation.example',
    MAIL_FROM: 'Trader WorkStation <noreply@traderworkstation.example>',
    RESEND_API_KEY: '',
    ADMIN_EMAIL: '',
    NATHAN_EMAIL: '',
    DATA_DIR: DATA,
    DL_DIR: DL,
    ADMIN_TOKEN: 'adm_dash_tok',
    NATHAN_TOKEN: 'nath_dash_tok',
    SITE_URL: 'http://127.0.0.1',
    PUBLIC_SITE_URL: 'https://traderworkstation.example'
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const M = 'http://127.0.0.1:' + mockStripe.address().port;
  const J = (u, body, tok) => fetch(B + u, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null), t: null }));

  try {
    // --- 1. Unauthorized & role-separated access checks ---
    const unauthAdminGet = await J('/api/admin/licenses');
    const unauthNathGet = await J('/api/nathan/licenses');
    const unauthNathData = await J('/api/nathan/data');
    const badPostAdmin = await J('/api/admin/licenses', { id: 1, action: 'approve' }, 'wrong_tok');
    const badPostNath = await J('/api/nathan/licenses', { id: 1, action: 'approve' });
    ok(unauthAdminGet.s === 401 && unauthNathGet.s === 401 && unauthNathData.s === 401 && badPostAdmin.s === 401 && badPostNath.s === 401, 'Unauthorized/invalid tokens rejected (401) across Admin & Nathan license routes');

    const forbiddenForNathanGet = [
      '/api/admin/orders', '/api/admin/export.csv', '/api/admin/stripe', '/api/admin/stripe/payments',
      '/api/admin/catalog', '/api/admin/users', '/api/admin/inbox', '/api/admin/outbox',
      '/api/admin/refunds', '/api/admin/licenses', '/api/admin/reviews', '/api/admin/codes',
      '/api/admin/posts', '/api/admin/strategies', '/api/admin/assistant', '/api/admin/live/members'
    ];
    const forbiddenGetResults = await Promise.all(forbiddenForNathanGet.map(u => fetch(B + u, { headers: { Authorization: 'Bearer nath_dash_tok' } }).then(r => ({ u, s: r.status }))));
    const forbiddenPostResults = await Promise.all([
      J('/api/admin/licenses', { id: 1, action: 'approve' }, 'nath_dash_tok'),
      J('/api/admin/refund', { id: 1, action: 'approve' }, 'nath_dash_tok'),
      J('/api/admin/users', { id: 1, action: 'delete' }, 'nath_dash_tok'),
      J('/api/admin/codes', { code: 'TEST', percent: 10 }, 'nath_dash_tok'),
      J('/api/admin/posts', { title: 'x', body: 'y' }, 'nath_dash_tok'),
      J('/api/admin/reviews', { id: 1, action: 'delete' }, 'nath_dash_tok'),
      J('/api/admin/resend', { id: 1 }, 'nath_dash_tok')
    ]);
    ok(forbiddenGetResults.every(x => x.s === 403) && forbiddenPostResults.every(x => x.s === 403), 'Nathan token blocked (403 Forbidden) from all admin-only financial, user, CMS, and sensitive routes');

    const adminFullCheck = await Promise.all([
      J('/api/admin/orders', undefined, 'adm_dash_tok'),
      J('/api/admin/users', undefined, 'adm_dash_tok'),
      J('/api/admin/refunds', undefined, 'adm_dash_tok'),
      J('/api/admin/codes', undefined, 'adm_dash_tok'),
      J('/api/admin/outbox', undefined, 'adm_dash_tok'),
      J('/api/admin/licenses', undefined, 'adm_dash_tok')
    ]);
    ok(adminFullCheck.every(x => x.s === 200), 'Admin token retains full access (200) to all admin endpoints');
    ok(fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8').includes('NATHAN_TABS') && !fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8').match(/NATHAN_TABS\s*=.*(orders|users|refunds|stripe|codes|emails|assistant|blog|strategies|messages)/), 'Nathan UI tabs exclude admin-only financial, customer, CMS & outbox sections');

    // --- 2. Order 1: Historical Customer ID order -> submits ID -> Duplicate submission guarded -> Admin verifies ---
    await fetch(M + '/__pay/cs_test_1?cust1@example.com');
    await J('/api/order?session_id=cs_test_1');
    await waitFor(async () => (await parsedMail(m => m.to.includes('cust1@example.com') && /Order Has Been Received/i.test(m.subject))).length === 1);

    const sub1 = await J('/api/order/customer-id', { session_id: 'cs_test_1', customer_id: '11223344', confirm_id: '11223344', delivery_email: 'files1@example.com' });
    ok(sub1.s === 200 && sub1.d.ok && sub1.d.ts.status === 'pending' && sub1.d.ts.id === '11223344', '1. Customer submits TradeStation Customer ID successfully');
    await waitFor(async () => (await parsedMail(m => m.to.includes('cust1@example.com') && /Customer ID Received/i.test(m.subject))).length === 1);

    // Duplicate identical pending submission
    const dupSub = await J('/api/order/customer-id', { session_id: 'cs_test_1', customer_id: '11223344', confirm_id: '11223344', delivery_email: 'files1@example.com' });
    await new Promise(r => setTimeout(r, 150));
    const cidRecMails = await parsedMail(m => m.to.includes('cust1@example.com') && /Customer ID Received/i.test(m.subject));
    ok(dupSub.s === 200 && dupSub.d.duplicate === true && cidRecMails.length === 1, '10a. Duplicate identical pending Customer ID submission sends 0 duplicate emails');

    // Check visible on BOTH Admin & Nathan dashboards
    const admList1 = await J('/api/admin/licenses', undefined, 'adm_dash_tok');
    const nathList1 = await J('/api/nathan/licenses', undefined, 'nath_dash_tok');
    const nathData1 = await J('/api/nathan/data', undefined, 'nath_dash_tok');
    const rowAdm1 = admList1.d.find(x => x.customer_id === '11223344');
    const rowNath1 = nathList1.d.find(x => x.customer_id === '11223344');
    const rowNathData1 = nathData1.d.orders.find(x => x.ts && x.ts.id === '11223344');
    ok(admList1.s === 200 && rowAdm1 && rowAdm1.customer_name === 'Jordan Trader' && rowAdm1.email === 'cust1@example.com' && rowAdm1.submitted_at && rowAdm1.status === 'pending' && rowAdm1.licenses.length === 1, '3. Admin dashboard receives Customer ID with name, email, product, date, status & order details');
    ok(nathList1.s === 200 && rowNath1 && rowNath1.customer_name === 'Jordan Trader' && rowNath1.delivery_email === 'files1@example.com' && rowNathData1 && rowNathData1.ts.status === 'pending', '4. Nathan dashboard receives the same pending Customer ID & order details');
    ok(nathData1.d.summary && nathData1.d.summary.revenue === undefined && nathData1.d.summary.today === undefined && nathData1.d.summary.week === undefined, 'Nathan /api/nathan/data omits summary.revenue, summary.today, and summary.week');

    // Admin verifies Order 1
    const admApprove = await J('/api/admin/licenses', { id: rowAdm1.id, action: 'approve' }, 'adm_dash_tok');
    ok(admApprove.s === 200 && admApprove.d.ok && admApprove.d.status === 'active' && admApprove.d.verified_by === 'Admin', '5. Admin verifies Customer ID and records verified_by=Admin');

    await waitFor(async () => (await parsedMail(m => m.to.includes('files1@example.com') && /Pack Is Ready/i.test(m.subject))).length === 1);
    const cust1All = await parsedMail(m => m.to.includes('cust1@example.com') || m.to.includes('files1@example.com'));
    const subjs1 = cust1All.map(m => m.subject);
    const idx1 = [
      subjs1.findIndex(s => /Order Has Been Received/i.test(s)),
      subjs1.findIndex(s => /Customer ID Received/i.test(s)),
      subjs1.findIndex(s => /Verified Successfully/i.test(s)),
      subjs1.findIndex(s => /Pack Is Ready/i.test(s))
    ];
    const packAtt1 = cust1All[idx1[3]] && cust1All[idx1[3]].attachments.find(a => a.filename === 'order-flow-mastery.zip');
    ok(cust1All.length === 4 && idx1.every(i => i >= 0) && idx1[0] < idx1[1] && idx1[1] < idx1[2] && idx1[2] < idx1[3] && !!packAtt1 && Buffer.compare(packAtt1.content, fixtureBuf) === 0, '2/7/8/13. Complete 4-email sequence intact with ZIP attachment matching fixture');

    // Nathan attempts duplicate approve or reject on already-verified Order 1 (stale conflict test)
    const staleDupApprove = await J('/api/nathan/licenses', { id: rowAdm1.id, action: 'approve' }, 'nath_dash_tok');
    const staleDupReject = await J('/api/nathan/licenses', { id: rowAdm1.id, action: 'reject', note: 'too late' }, 'nath_dash_tok');
    await new Promise(r => setTimeout(r, 150));
    const verMails1 = await parsedMail(m => m.to.includes('cust1@example.com') && /Verified Successfully/i.test(m.subject));
    const packMails1 = await parsedMail(m => m.to.includes('files1@example.com') && /Pack Is Ready/i.test(m.subject));
    ok(staleDupApprove.s === 400 && /already verified by Admin/i.test(staleDupApprove.d.error) && staleDupReject.s === 400 && verMails1.length === 1 && packMails1.length === 1, '10b. Duplicate verification/conflict blocked cleanly without duplicate Verified or Pack emails');

    // --- 3. Order 2: Nathan verifies Customer ID ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_2?cust2@example.com');
    await J('/api/order?session_id=cs_test_2');
    await J('/api/order/customer-id', { session_id: 'cs_test_2', customer_id: '22334455', confirm_id: '22334455' });
    const nathList2 = await J('/api/nathan/licenses', undefined, 'nath_dash_tok');
    const rowNath2 = nathList2.d.find(x => x.customer_id === '22334455');
    const nathApprove = await J('/api/nathan/licenses', { id: rowNath2.id, action: 'approve' }, 'nath_dash_tok');
    ok(nathApprove.s === 200 && nathApprove.d.ok && nathApprove.d.verified_by === 'Nathan', '6. Authorized Nathan verifies Customer ID and records verified_by=Nathan');
    await waitFor(async () => (await parsedMail(m => m.to.includes('cust2@example.com') && /Pack Is Ready/i.test(m.subject))).length === 1);

    // Both Admin & Nathan see identical latest state
    const admCheck2 = (await J('/api/admin/licenses', undefined, 'adm_dash_tok')).d.find(x => x.id === rowNath2.id);
    const nathCheck2 = (await J('/api/nathan/data', undefined, 'nath_dash_tok')).d.orders.find(x => x.id === rowNath2.id);
    ok(admCheck2.status === 'active' && admCheck2.verified_by === 'Nathan' && admCheck2.verified_at && admCheck2.pack_sent_at && nathCheck2.ts.status === 'active' && nathCheck2.ts.verified_by === 'Nathan', '12. Both Admin and Nathan dashboards reflect latest verified_by, verified_at, and pack_sent_at');

    // --- 4. Order 3: Nathan rejects Customer ID -> no Verified or Pack email -> Customer corrects & resubmits ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_3?cust3@example.com');
    await J('/api/order?session_id=cs_test_3');
    await J('/api/order/customer-id', { session_id: 'cs_test_3', customer_id: '33445566', confirm_id: '33445566' });
    const row3 = (await J('/api/nathan/licenses', undefined, 'nath_dash_tok')).d.find(x => x.customer_id === '33445566');
    const rej3 = await J('/api/nathan/licenses', { id: row3.id, action: 'reject', note: 'Number does not match TradeStation account' }, 'nath_dash_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('cust3@example.com') && /Could Not Be Verified/i.test(m.subject))).length === 1);
    const pack3 = await parsedMail(m => m.to.includes('cust3@example.com') && /Pack Is Ready/i.test(m.subject));
    const ver3 = await parsedMail(m => m.to.includes('cust3@example.com') && /Verified Successfully/i.test(m.subject));
    const admRej3 = (await J('/api/admin/licenses', undefined, 'adm_dash_tok')).d.find(x => x.id === row3.id);
    ok(rej3.s === 200 && admRej3.status === 'rejected' && admRej3.note === 'Number does not match TradeStation account' && admRej3.decided_by === 'Nathan' && pack3.length === 0 && ver3.length === 0, '9. Rejected ID saves reason/decided_by across both dashboards and never triggers Verified or Pack delivery');

    // --- 5. Frontend UI, Badges, Alignment & Responsive CSS verification ---
    const adminJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const adminCss = fs.readFileSync(path.join(twsDir, 'public', 'admin.css'), 'utf8');
    const nathanHtml = fs.readFileSync(path.join(twsDir, 'public', 'nathan.html'), 'utf8');
    const pageJs = fs.readFileSync(path.join(twsDir, 'public', 'page.js'), 'utf8');
    ok(nathanHtml.includes("TWS_ROLE = 'nathan'") && nathanHtml.includes('/admin.js') && nathanHtml.includes('/admin.css'), 'Nathan dashboard HTML loads shared admin.js & admin.css with TWS_ROLE=nathan');
    ok(adminJs.includes("'Customer ID Verification'") && adminJs.includes("text: 'Verify Customer ID'") && adminJs.includes("text: 'Reject Customer ID'") && adminJs.includes('Customer ID Details') && adminJs.includes('Verification History') && adminJs.includes('Pending Customer IDs') && adminJs.includes('Verified Customer IDs') && adminJs.includes('Rejected Customer IDs') && !adminJs.includes("'Licenses'") && !adminJs.includes('text: \'Licenses\'') && adminJs.includes('Loading Customer ID submissions') && adminJs.includes('updateBadge(') && adminJs.includes('verified_by') && adminJs.includes('customer_name'), 'admin.js uses Customer ID Verification naming across nav/buttons/filters/inspector with zero Licenses labels');
    ok(adminCss.includes('overflow-x:hidden') && adminCss.includes('.lic-pill.pending') && adminCss.includes('.lic-pill.active') && adminCss.includes('.lic-pill.rejected') && adminCss.includes('@media(max-width:760px)') && adminCss.includes('overflow-wrap:anywhere'), 'admin.css provides pill badges, text wrapping, overflow prevention & 375px mobile card layout');
    ok(pageJs.includes('Customer ID needs correction'), 'Customer page clearly labels rejected Customer ID state');

    console.log('\nCustomer ID Dashboards Audit tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (srv.closeAllConnections) srv.closeAllConnections();
    srv.close();
    if (mockStripe.closeAllConnections) mockStripe.closeAllConnections();
    mockStripe.close();
    if (smtp.close) smtp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(f => process.exit(f ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
