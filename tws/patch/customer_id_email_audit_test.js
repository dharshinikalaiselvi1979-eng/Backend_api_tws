'use strict';
// Audit test for Points 1-8: TradeStation Customer ID submission -> Admin verification -> sendPack() -> Resend & failure handling.
// Uses isolated .env.mock, fake Stripe HTTP server, and local SMTPServer. Never accesses real Stripe or sends real emails.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));
const { simpleParser } = require(path.join(twsDir, 'node_modules/mailparser'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-cid-audit-'));
const DL = path.join(tmp, 'dl');
const DATA = path.join(tmp, 'data');
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

const FIXTURE = path.join(twsDir, 'test', 'fixtures', 'dummy-pack.zip');
const fixtureBuf = fs.readFileSync(FIXTURE);

let rejectRecipient = null;
const received = [];

const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['AUTH', 'STARTTLS'],
  onRcptTo(address, session, cb) {
    if (rejectRecipient && address.address.toLowerCase() === rejectRecipient.toLowerCase()) {
      const err = new Error('Simulated 550 mailbox unavailable');
      err.responseCode = 550;
      return cb(err);
    }
    cb();
  },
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
      Object.assign(s, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_' + id, customer_details: { email, name: 'Test Buyer' } });
      return send(s);
    }
    res.statusCode = 404;
    send({ error: { message: 'not found' } });
  });
});

async function parsedMail(filterFn) {
  const out = [];
  for (const m of received) {
    const p = await simpleParser(m.raw);
    const entry = { to: m.to, subject: p.subject || '', text: p.text || '', attachments: p.attachments || [] };
    if (!filterFn || filterFn(entry)) out.push(entry);
  }
  return out;
}

async function run() {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));

  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');

  // Pre-seed 7 historical orders with legacy o.ts so historical Customer ID email & Admin/Nathan workflows are verified cleanly
  const seededOrders = [];
  for (let i = 1; i <= 7; i++) {
    const sid = 'cs_test_' + i;
    sessions[sid] = { id: sid, object: 'checkout.session', url: 'https://checkout.stripe.test/' + sid, payment_status: 'unpaid', status: 'open' };
    seededOrders.push({
      id: i, session_id: sid, token: 'tok_hist_cid_' + i, payment_intent: null, email: '', customer_name: '',
      amount: 4900, status: 'pending', items: [{ id: 'order-flow-mastery', name: 'Institutional Order Flow Mastery', quantity: 1 }],
      licenses: [], code: '', discount: 0, base: '', userId: null, refund_reason: '', admin_note: '',
      ts: { status: 'awaiting_id', id: '', submitted_at: null, decided_at: null, note: '', history: [] },
      created_at: new Date().toISOString(), paid_at: null,
    });
  }
  fs.writeFileSync(path.join(DATA, 'store.json'), JSON.stringify({
    seq: 20, orders: seededOrders, inbox: [], codes: [], posts: null, outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], reviews: [], notes: [], settings: {}
  }));
  Object.assign(process.env, {
    ENV_FILE: mockEnv,
    STRIPE_SECRET_KEY: 'sk_test_audit_mock',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_audit_mock',
    STRIPE_MOCK_PORT: String(mockStripe.address().port),
    STRIPE_CATALOG: 'off',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.server.address().port),
    SMTP_SECURE: 'false',
    SMTP_USER: '',
    SMTP_PASS: '',
    RESEND_API_KEY: '',
    MAIL_FROM: 'Trader WorkStation <store@example.com>',
    ADMIN_EMAIL: 'owner@example.com',
    NATHAN_EMAIL: '',
    DRY_RUN: 'false',
    DATA_DIR: DATA,
    DL_DIR: DL,
    ADMIN_TOKEN: 'adm_audit_tok',
    NATHAN_TOKEN: 'nath_audit_tok',
    YOUTUBE_AUTO_POLL: 'off'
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
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async (fn, maxMs = 4000) => {
    const end = Date.now() + maxMs;
    while (Date.now() < end) {
      if (await fn()) return true;
      await wait(40);
    }
    return false;
  };
  const readStore = () => JSON.parse(fs.readFileSync(path.join(DATA, 'store.json'), 'utf8'));

  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    // --- Case A: Missing ZIP behavior (Point 7) on historical Customer ID order ---
    await fetch(M + '/__pay/cs_test_1?missing@example.com');
    await J('/api/order?session_id=cs_test_1');
    const badCid = await J('/api/order/customer-id', { session_id: 'cs_test_1', customer_id: '123456', confirm_id: '654321' });
    ok(badCid.s === 400, 'Customer ID mismatch rejected cleanly');
    const cidA = await J('/api/order/customer-id', { session_id: 'cs_test_1', customer_id: '11223344', confirm_id: '11223344' });
    const ordA0 = readStore().orders.find(o => o.session_id === 'cs_test_1');
    ok(cidA.s === 200 && ordA0.ts.status === 'pending' && ordA0.ts.id === '11223344', 'Customer ID saved on order with pending status');
    await waitFor(async () => (await parsedMail(m => m.to.includes('missing@example.com') && /Customer ID/i.test(m.subject))).length >= 1);
    const enteredMailsA = await parsedMail(m => m.to.includes('missing@example.com') && /Customer ID/i.test(m.subject));
    const adminAlertA = await parsedMail(m => m.to.includes('owner@example.com') && /New licence request/i.test(m.subject));
    ok(enteredMailsA.length >= 1 && adminAlertA.length >= 1, 'Customer ID entered triggers customer confirmation and admin notice');

    const apA = await J('/api/admin/licenses', { id: ordA0.id, action: 'approve' }, 'adm_audit_tok');
    await waitFor(async () => !!readStore().orders.find(o => o.id === ordA0.id).ts.pack_error && (await parsedMail(m => m.to.includes('owner@example.com') && /Pack missing/i.test(m.subject))).length >= 1);
    const ordA1 = readStore().orders.find(o => o.id === ordA0.id);
    const packMissingCustomerMail = await parsedMail(m => m.to.includes('missing@example.com') && /Pack Is Ready/i.test(m.subject));
    const packMissingAdminAlert = await parsedMail(m => m.to.includes('owner@example.com') && /Pack missing/i.test(m.subject));
    ok(apA.s === 200 && !ordA1.ts.pack_sent_at && /No zip found/i.test(ordA1.ts.pack_error), 'Missing ZIP leaves pack_sent_at unset and records pack_error');
    ok(packMissingCustomerMail.length === 0 && packMissingAdminAlert.length === 1, 'Missing ZIP does not email customer pack and alerts admin');

    // --- Case B: Delivery email override + standard product ZIP + resend (Points 2, 3, 4, 5, 6, 8) ---
    fs.copyFileSync(FIXTURE, path.join(DL, 'order-flow-mastery.zip'));
    received.length = 0;
    await fetch(M + '/__pay/cs_test_2?buyer2@example.com');
    await J('/api/order?session_id=cs_test_2');
    const cidB = await J('/api/order/customer-id', {
      session_id: 'cs_test_2',
      customer_id: '22334455',
      confirm_id: '22334455',
      delivery_email: 'zipbox@example.com'
    });
    const ordB0 = readStore().orders.find(o => o.session_id === 'cs_test_2');
    ok(cidB.s === 200 && ordB0.ts.delivery_email === 'zipbox@example.com', 'Optional delivery_email stored separately from order email');

    await J('/api/admin/licenses', { id: ordB0.id, action: 'approve' }, 'adm_audit_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordB0.id).ts.pack_sent_at);
    const ordB1 = readStore().orders.find(o => o.id === ordB0.id);
    const verifiedB = await parsedMail(m => m.to.includes('buyer2@example.com') && /Verified/i.test(m.subject));
    const packB = await parsedMail(m => /Pack Is Ready/i.test(m.subject));
    const zipAttB = packB[0] && packB[0].attachments.find(a => /\.zip$/i.test(a.filename || ''));
    ok(!!ordB1.ts.pack_sent_at && !ordB1.ts.pack_error, 'pack_sent_at recorded after successful SMTP delivery');
    ok(verifiedB.length === 1 && packB.length === 1 && packB[0].to.includes('zipbox@example.com') && !packB[0].to.includes('buyer2@example.com'), 'sendPack sends ZIP to delivery_email when specified');
    ok(!!zipAttB && zipAttB.filename === 'order-flow-mastery.zip' && Buffer.compare(zipAttB.content, fixtureBuf) === 0, 'sendPack attaches matching order-flow-mastery.zip byte-for-byte');

    // Resend (Point 8): sends new pack email without duplicating Customer ID Verified email
    await wait(50);
    const rsB = await J('/api/admin/licenses', { id: ordB0.id, action: 'resend' }, 'adm_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('zipbox@example.com') && /Pack Is Ready/i.test(m.subject))).length >= 2);
    const verifiedB2 = await parsedMail(m => m.to.includes('buyer2@example.com') && /Verified/i.test(m.subject));
    const packB2 = await parsedMail(m => m.to.includes('zipbox@example.com') && /Pack Is Ready/i.test(m.subject));
    ok(rsB.s === 200 && packB2.length === 2 && verifiedB2.length === 1, 'Admin resend delivers pack again without duplicating Verified email');

    // --- Case C: SMTP delivery failure does NOT mark pack_sent_at (Points 6 & 7) ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_3?smtpfail@example.com');
    await J('/api/order?session_id=cs_test_3');
    await J('/api/order/customer-id', { session_id: 'cs_test_3', customer_id: '33445566', confirm_id: '33445566' });
    const ordC0 = readStore().orders.find(o => o.session_id === 'cs_test_3');
    await waitFor(async () => (await parsedMail(m => m.to.includes('smtpfail@example.com') && /Customer ID Received/i.test(m.subject))).length >= 1);
    rejectRecipient = 'smtpfail@example.com';
    await J('/api/admin/licenses', { id: ordC0.id, action: 'approve' }, 'adm_audit_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordC0.id).ts.pack_error);
    const ordC1 = readStore().orders.find(o => o.id === ordC0.id);
    const sentC = await parsedMail(m => m.to.includes('smtpfail@example.com') && /Pack Is Ready/i.test(m.subject));
    ok(!ordC1.ts.pack_sent_at && !!ordC1.ts.pack_error && sentC.length === 0, 'SMTP failure does NOT set pack_sent_at and records pack_error');

    // Retry via resend after SMTP recovers -> succeeds and marks pack_sent_at!
    rejectRecipient = null;
    await wait(50);
    await J('/api/admin/licenses', { id: ordC0.id, action: 'resend' }, 'adm_audit_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordC0.id).ts.pack_sent_at);
    const ordC2 = readStore().orders.find(o => o.id === ordC0.id);
    const sentC2 = await parsedMail(m => m.to.includes('smtpfail@example.com') && /Pack Is Ready/i.test(m.subject));
    ok(!!ordC2.ts.pack_sent_at && !ordC2.ts.pack_error && sentC2.length === 1, 'Resend after SMTP recovery delivers pack and sets pack_sent_at');

    // --- Case D: Per-order custom zip priority (downloads/order-<id>.zip -> indicator-pack.zip) ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_4?customzip@example.com');
    await J('/api/order?session_id=cs_test_4');
    await J('/api/order/customer-id', { session_id: 'cs_test_4', customer_id: '44556677', confirm_id: '44556677' });
    const ordD0 = readStore().orders.find(o => o.session_id === 'cs_test_4');
    const customBuf = Buffer.concat([fixtureBuf, Buffer.from('CUSTOM')]);
    fs.writeFileSync(path.join(DL, 'order-' + ordD0.id + '.zip'), customBuf);
    await J('/api/admin/licenses', { id: ordD0.id, action: 'approve' }, 'adm_audit_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordD0.id).ts.pack_sent_at);
    const packD = await parsedMail(m => m.to.includes('customzip@example.com') && /Pack Is Ready/i.test(m.subject));
    const zipAttD = packD[0] && packD[0].attachments.find(a => /\.zip$/i.test(a.filename || ''));
    ok(!!zipAttD && zipAttD.filename === 'indicator-pack.zip' && Buffer.compare(zipAttD.content, customBuf) === 0, 'Per-order order-<id>.zip takes priority and attaches as indicator-pack.zip');

    // --- Case E: Reject / Unsuccessful verification emails customer without sending pack ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_5?reject@example.com');
    await J('/api/order?session_id=cs_test_5');
    await J('/api/order/customer-id', { session_id: 'cs_test_5', customer_id: '55667788', confirm_id: '55667788' });
    const ordE0 = readStore().orders.find(o => o.session_id === 'cs_test_5');
    const rejE = await J('/api/admin/licenses', { id: ordE0.id, action: 'reject', note: 'ID must be 8 digits' }, 'adm_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('reject@example.com') && /Could Not Be Verified/i.test(m.subject))).length >= 1);
    const ordE1 = readStore().orders.find(o => o.id === ordE0.id);
    const rejMails = await parsedMail(m => m.to.includes('reject@example.com') && !/Pack Is Ready/i.test(m.subject) && /Could Not Be Verified|Check/i.test(m.subject + m.text));
    const packE = await parsedMail(m => m.to.includes('reject@example.com') && /Pack Is Ready/i.test(m.subject));
    ok(rejE.s === 200 && ordE1.ts.status === 'rejected' && !ordE1.ts.pack_sent_at && packE.length === 0 && rejMails.length >= 1, 'Reject emails Customer ID unsuccessful notice and does not send pack');

    // --- Case F: Strict 4-email sequential delivery order (combined Order + Payment Confirmation, licence keys preserved) ---
    received.length = 0;
    await fetch(M + '/__pay/cs_test_6?seq1@example.com');
    await J('/api/order?session_id=cs_test_6');
    await J('/api/order/customer-id', { session_id: 'cs_test_6', customer_id: '66778899', confirm_id: '66778899' });
    const ordF0 = readStore().orders.find(o => o.session_id === 'cs_test_6');
    await J('/api/admin/licenses', { id: ordF0.id, action: 'approve' }, 'adm_audit_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordF0.id).ts.pack_sent_at);
    const seqMailsF = await parsedMail(m => m.to.includes('seq1@example.com'));
    const subjsF = seqMailsF.map(m => m.subject);
    const idxF = [
      subjsF.findIndex(s => /Order Has Been Received/i.test(s)),
      subjsF.findIndex(s => /Customer ID Received/i.test(s)),
      subjsF.findIndex(s => /Verified Successfully/i.test(s)),
      subjsF.findIndex(s => /Pack Is Ready/i.test(s))
    ];
    const noSeparatePaymentF = !subjsF.some(s => /Payment Successful/i.test(s));
    const noLegacyPlainF = !subjsF.some(s => s === 'Your Trader WorkStation order');
    const orderMailF = seqMailsF[idxF[0]];
    const hasCombinedDetailsF = !!(orderMailF
      && /Successful/i.test(orderMailF.text)
      && /\$49\.00/.test(orderMailF.text)
      && /pi_cs_test_6/.test(orderMailF.text)
      && /Licence keys/i.test(orderMailF.text)
      && orderMailF.text.includes(ordF0.licenses[0].key));
    ok(seqMailsF.length === 4 && noSeparatePaymentF && idxF.every(i => i >= 0) && idxF[0] < idxF[1] && idxF[1] < idxF[2] && idxF[2] < idxF[3], 'Back-to-back manual approve triggers exactly 4 customer emails in strict sequence (' + idxF.join(' < ') + ')');
    ok(noLegacyPlainF && hasCombinedDetailsF, 'Combined Order Confirmation preserves payment status, amount paid, transaction ref, and licence keys without duplicate receipt');

    // Verify receipt link rendering in combined Order Confirmation template
    const buildOrderPlaced = require(path.join(twsDir, 'tws-emails', 'templates', 'orderPlaced'));
    const renderedReceipt = buildOrderPlaced({
      customerName: 'Test Buyer',
      L: { orders: 'http://localhost:3001/orders.html' },
      order: {
        id: 'TWS-9999',
        date: 'Dec 10, 2026',
        product: 'Institutional Order Flow Mastery',
        amount: '$49.00',
        orderStatus: 'Awaiting Customer ID',
        paymentStatus: 'Successful',
        cardBrand: 'Visa',
        cardLast4: '4242',
        transactionId: 'pi_test_receipt_1',
        receiptUrl: 'https://pay.stripe.com/receipts/test_123',
        needsCustomerId: true,
        orderUrl: 'http://localhost:3001/order.html?id=1',
        licenseKeys: [{ name: 'Institutional Order Flow Mastery', key: 'TWS-TEST-KEY-1234' }]
      }
    });
    ok(renderedReceipt.html.includes('View Stripe receipt') && renderedReceipt.html.includes('https://pay.stripe.com/receipts/test_123') && renderedReceipt.text.includes('https://pay.stripe.com/receipts/test_123') && renderedReceipt.text.includes('Visa ending in 4242') && renderedReceipt.text.includes('pi_test_receipt_1') && renderedReceipt.text.includes('TWS-TEST-KEY-1234'), 'Combined Order Confirmation includes Stripe receipt link, card details, transaction ref, and licence key');

    // --- Case G: Strict 4-email sequential delivery order when autoVerify is ON ---
    received.length = 0;
    await J('/api/nathan/settings', { autoVerify: true }, 'adm_audit_tok');
    await fetch(M + '/__pay/cs_test_7?seq2@example.com');
    await J('/api/order?session_id=cs_test_7');
    await J('/api/order/customer-id', { session_id: 'cs_test_7', customer_id: '77889900', confirm_id: '77889900' });
    const ordG0 = readStore().orders.find(o => o.session_id === 'cs_test_7');
    await waitFor(() => !!readStore().orders.find(o => o.id === ordG0.id).ts.pack_sent_at);
    const seqMailsG = await parsedMail(m => m.to.includes('seq2@example.com'));
    const subjsG = seqMailsG.map(m => m.subject);
    const idxG = [
      subjsG.findIndex(s => /Order Has Been Received/i.test(s)),
      subjsG.findIndex(s => /Customer ID Received/i.test(s)),
      subjsG.findIndex(s => /Verified Successfully/i.test(s)),
      subjsG.findIndex(s => /Pack Is Ready/i.test(s))
    ];
    const noSeparatePaymentG = !subjsG.some(s => /Payment Successful/i.test(s));
    ok(seqMailsG.length === 4 && noSeparatePaymentG && idxG.every(i => i >= 0) && idxG[0] < idxG[1] && idxG[1] < idxG[2] && idxG[2] < idxG[3], 'Auto-verify triggers exactly 4 customer emails in strict sequence (' + idxG.join(' < ') + ')');

    // --- Case H: Admin & Nathan Revoke Customer ID -> Customer ID Revoked email, zero ZIP, duplicate prevention & SMTP failure ---
    // 1. Admin revokes active Order B (which has a separate delivery_email): must notify registered email (buyer2@example.com), never attach ZIP
    const nonInlineAtts = m => (m.attachments || []).filter(a => a.contentDisposition !== 'inline');
    received.length = 0;
    const revAdm = await J('/api/admin/licenses', { id: ordB0.id, action: 'revoke', note: 'Licence terms violated' }, 'adm_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('buyer2@example.com') && /Access Revoked/i.test(m.subject))).length >= 1);
    const ordBRev = readStore().orders.find(o => o.id === ordB0.id);
    const revMailsAdm = await parsedMail(m => /Access Revoked/i.test(m.subject));
    const revMailAdm = revMailsAdm[0];
    const hasRevContent = !!(revMailAdm
      && revMailAdm.to.includes('buyer2@example.com')
      && !revMailAdm.to.includes('zipbox@example.com')
      && revMailAdm.text.includes('Institutional Order Flow Mastery')
      && revMailAdm.text.includes('22334455')
      && /Revoked/i.test(revMailAdm.text)
      && revMailAdm.text.includes('Licence terms violated')
      && revMailAdm.text.includes(String(ordB0.id))
      && nonInlineAtts(revMailAdm).length === 0);
    ok(revAdm.s === 200 && ordBRev.ts.status === 'revoked' && ordBRev.ts.decided_by === 'Admin' && hasRevContent, 'Admin revoke updates status, records actor, emails registered customer with reason/details, and attaches no ZIP');

    // 2. Duplicate revoke rejected cleanly with 0 extra emails + direct event dedupe check
    const revDup = await J('/api/admin/licenses', { id: ordB0.id, action: 'revoke', note: 'Duplicate check' }, 'adm_audit_tok');
    const twsEmailsMod = require(path.join(twsDir, 'tws-emails', 'events'));
    const directDup = await twsEmailsMod.sendCustomerIdRevoked(
      { name: 'Test Buyer', email: 'buyer2@example.com' },
      { id: ordB0.id, product: 'Institutional Order Flow Mastery', customerId: '22334455', decidedAt: ordBRev.ts.decided_at }
    );
    await wait(80);
    const revMailsAfterDup = await parsedMail(m => /Access Revoked/i.test(m.subject));
    ok(revDup.s === 400 && /Only active licences can be revoked/i.test(revDup.d && revDup.d.error || '') && directDup && directDup.skipped && directDup.reason === 'duplicate' && revMailsAfterDup.length === 1, 'Duplicate revoke blocked by API and event deduplication without extra emails');

    // 3. Nathan revokes active Order F via /api/nathan/licenses
    received.length = 0;
    const revNath = await J('/api/nathan/licenses', { id: ordF0.id, action: 'revoke', note: 'Account closed by Nathan' }, 'nath_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('seq1@example.com') && /Access Revoked/i.test(m.subject))).length >= 1);
    const ordFRev = readStore().orders.find(o => o.id === ordF0.id);
    const revMailsNath = await parsedMail(m => m.to.includes('seq1@example.com') && /Access Revoked/i.test(m.subject));
    ok(revNath.s === 200 && ordFRev.ts.status === 'revoked' && ordFRev.ts.decided_by === 'Nathan' && revMailsNath.length === 1 && revMailsNath[0].text.includes('Account closed by Nathan') && nonInlineAtts(revMailsNath[0]).length === 0, 'Nathan revoke updates status, records Nathan as actor, emails customer, and attaches no ZIP');

    // 4. SMTP 550 failure during revoke leaves revoked status intact and logs failed status without crashing
    received.length = 0;
    rejectRecipient = 'customzip@example.com';
    const revFail = await J('/api/admin/licenses', { id: ordD0.id, action: 'revoke', note: 'SMTP failure check' }, 'adm_audit_tok');
    await waitFor(() => twsEmailsMod.getHistory('customerIdRevoked').some(e => e.recipient === 'customzip@example.com' && e.status === 'failed'));
    rejectRecipient = null;
    const ordDRev = readStore().orders.find(o => o.id === ordD0.id);
    const revFailHist = twsEmailsMod.getHistory('customerIdRevoked').find(e => e.recipient === 'customzip@example.com' && e.status === 'failed');
    ok(revFail.s === 200 && ordDRev.ts.status === 'revoked' && !!revFailHist && /550|Simulated/i.test(revFailHist.error || ''), 'SMTP failure on revoke keeps revoked status and logs failed send cleanly');

    // --- Case I: Admin & Nathan Reactivate Customer ID -> Customer ID Reactivated email, zero ZIP, failure & duplicate prevention ---
    // 1. Admin reactivates revoked Order B (has separate delivery_email): must notify registered email (buyer2@example.com), never attach ZIP
    received.length = 0;
    const reactAdm = await J('/api/admin/licenses', { id: ordB0.id, action: 'reactivate', note: 'Restored after support review' }, 'adm_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('buyer2@example.com') && m.subject === 'Your TWS Customer ID Access Has Been Reactivated')).length >= 1);
    const ordBReact = readStore().orders.find(o => o.id === ordB0.id);
    const reactMailsAdm = await parsedMail(m => m.subject === 'Your TWS Customer ID Access Has Been Reactivated');
    const reactMailAdm = reactMailsAdm[0];
    const hasReactContent = !!(reactMailAdm
      && reactMailAdm.to.includes('buyer2@example.com')
      && !reactMailAdm.to.includes('zipbox@example.com')
      && reactMailAdm.text.includes('Institutional Order Flow Mastery')
      && reactMailAdm.text.includes('22334455')
      && /Reactivated|restored/i.test(reactMailAdm.text)
      && reactMailAdm.text.includes('Restored after support review')
      && reactMailAdm.text.includes(String(ordB0.id))
      && nonInlineAtts(reactMailAdm).length === 0);
    ok(reactAdm.s === 200 && ordBReact.ts.status === 'active' && ordBReact.ts.decided_by === 'Admin' && hasReactContent, 'Admin reactivate restores active status, records actor, emails registered customer with details, and attaches no ZIP');

    // 2. Duplicate / failed reactivation sends 0 extra emails + direct event dedupe check
    const reactDup = await J('/api/admin/licenses', { id: ordB0.id, action: 'reactivate' }, 'adm_audit_tok');
    const reactMissing = await J('/api/admin/licenses', { id: 999999, action: 'reactivate' }, 'adm_audit_tok');
    const directReactDup = await twsEmailsMod.sendCustomerIdReactivated(
      { name: 'Test Buyer', email: 'buyer2@example.com' },
      { id: ordB0.id, product: 'Institutional Order Flow Mastery', customerId: '22334455', decidedAt: ordBReact.ts.decided_at }
    );
    await wait(80);
    const reactMailsAfterDup = await parsedMail(m => m.subject === 'Your TWS Customer ID Access Has Been Reactivated');
    ok(reactDup.s === 400 && /Only revoked licences can be re-activated/i.test(reactDup.d && reactDup.d.error || '') && reactMissing.s === 404 && directReactDup && directReactDup.skipped && directReactDup.reason === 'duplicate' && reactMailsAfterDup.length === 1, 'Duplicate and failed reactivate blocked by API and event deduplication without extra emails');

    // 3. Nathan reactivates revoked Order F via /api/nathan/licenses
    received.length = 0;
    const reactNath = await J('/api/nathan/licenses', { id: ordF0.id, action: 'reactivate', note: 'Restored by Nathan' }, 'nath_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('seq1@example.com') && m.subject === 'Your TWS Customer ID Access Has Been Reactivated')).length >= 1);
    const ordFReact = readStore().orders.find(o => o.id === ordF0.id);
    const reactMailsNath = await parsedMail(m => m.to.includes('seq1@example.com') && m.subject === 'Your TWS Customer ID Access Has Been Reactivated');
    ok(reactNath.s === 200 && ordFReact.ts.status === 'active' && ordFReact.ts.decided_by === 'Nathan' && reactMailsNath.length === 1 && reactMailsNath[0].text.includes('Restored by Nathan') && nonInlineAtts(reactMailsNath[0]).length === 0, 'Nathan reactivate updates status, records Nathan as actor, emails customer, and attaches no ZIP');

    // 4. Round-trip revoke -> reactivate works cleanly with distinct decision emails
    await wait(20);
    received.length = 0;
    const revAgain = await J('/api/admin/licenses', { id: ordF0.id, action: 'revoke', note: 'Second revoke after reactivation' }, 'adm_audit_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('seq1@example.com') && /Access Revoked/i.test(m.subject))).length >= 1);
    const revAgainMails = await parsedMail(m => m.to.includes('seq1@example.com') && /Access Revoked/i.test(m.subject));
    ok(revAgain.s === 200 && revAgainMails.length === 1 && revAgainMails[0].text.includes('Second revoke after reactivation'), 'Re-revoking a reactivated order sends fresh revocation email cleanly');

    console.log('\nCustomer ID -> Email Audit tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (srv.closeAllConnections) srv.closeAllConnections();
    srv.close();
    if (mockStripe.closeAllConnections) mockStripe.closeAllConnections();
    mockStripe.close();
    smtp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(fail => process.exit(fail ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
