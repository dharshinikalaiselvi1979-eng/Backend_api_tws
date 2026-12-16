'use strict';
// One-off isolated delivery check: uses .env.test, data-test, downloads-test, fake Stripe, and test/fixtures/dummy-pack.zip.
// Sends ONLY to the explicitly specified test recipient (CLI arg or TEST_RECIPIENT_EMAIL). Never prints secrets.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const twsDir = path.resolve(__dirname, '..');
const TARGET_EMAIL = process.argv[2] || process.env.TEST_RECIPIENT_EMAIL || 'test-recipient@example.com';
const FIXTURE = path.join(twsDir, 'test', 'fixtures', 'dummy-pack.zip');
const DL_TEST = path.join(twsDir, 'downloads-test');
const DATA_TEST = path.join(twsDir, 'data-test');

function zipNames(buf) {
  const names = [];
  let i = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (i >= 0) {
    const len = buf.readUInt16LE(i + 28);
    names.push(buf.toString('utf8', i + 46, i + 46 + len));
    i = i > 0 ? buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i - 1) : -1;
  }
  return names.reverse();
}

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function run() {
  // Fresh clean test dirs inside tws/data-test and tws/downloads-test
  fs.rmSync(DATA_TEST, { recursive: true, force: true });
  fs.mkdirSync(DATA_TEST, { recursive: true });
  fs.mkdirSync(DL_TEST, { recursive: true });
  const targetPack = path.join(DL_TEST, 'order-flow-mastery.zip');
  fs.copyFileSync(FIXTURE, targetPack);

  // Fake Stripe HTTP server (no real Stripe API, no charges)
  let n = 0;
  const sessions = {};
  const mockStripe = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => { b += c; });
    req.on('end', () => {
      const send = (o) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      const u = req.url.split('?')[0];
      if (req.method === 'POST' && u === '/v1/checkout/sessions') {
        const id = 'cs_test_inbox_' + (++n);
        sessions[id] = { id, object: 'checkout.session', url: 'https://checkout.stripe.test/' + id, payment_status: 'unpaid', status: 'open' };
        return send(sessions[id]);
      }
      if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
        return send(sessions[u.split('/').pop()] || {});
      }
      if (u.startsWith('/__pay/')) {
        const id = u.slice('/__pay/'.length);
        const s = sessions[id];
        Object.assign(s, {
          payment_status: 'paid',
          status: 'complete',
          payment_intent: 'pi_' + id,
          customer_details: { email: TARGET_EMAIL, name: 'Test Recipient' },
        });
        return send(s);
      }
      res.statusCode = 404;
      send({ error: { message: 'not found' } });
    });
  });

  await new Promise((r) => mockStripe.listen(0, '127.0.0.1', r));

  if (!process.argv.some((a) => a.startsWith('--env='))) {
    process.argv.push('--env=.env.test');
  }
  // Load .env.test cleanly first, then overlay only fake-Stripe test flags
  const sh = require(path.join(twsDir, 'stripe-help'));
  const envPath = sh.loadEnv(twsDir);
  if (path.basename(envPath) !== '.env.test') throw new Error('Expected .env.test, got ' + envPath);
  if (process.env.STRIPE_SECRET_KEY && /^(sk|rk)_live_/i.test(process.env.STRIPE_SECRET_KEY)) {
    throw new Error('Refusing live Stripe key');
  }
  Object.assign(process.env, {
    STRIPE_SECRET_KEY: 'sk_test_fake_local_mock_only',
    STRIPE_MOCK_PORT: String(mockStripe.address().port),
    STRIPE_CATALOG: 'off',
    YOUTUBE_AUTO_POLL: 'off',
    DATA_DIR: './data-test',
    DL_DIR: './downloads-test',
  });

  // Spy on real mailer.sendMail without modifying mailer.js or hiding SMTP errors
  const mailer = require(path.join(twsDir, 'tws-emails', 'mailer'));
  const origSendMail = mailer.sendMail;
  const smtpEvents = [];
  mailer.sendMail = async (opts) => {
    const res = await origSendMail(opts);
    smtpEvents.push({
      to: opts.to,
      subject: opts.subject,
      text: opts.text || '',
      attachments: (opts.attachments || []).map((a) => ({
        filename: a.filename,
        path: a.path,
        bytes: a.path && fs.existsSync(a.path) ? fs.statSync(a.path).size : 0,
        sha256: a.path && fs.existsSync(a.path) ? sha256(fs.readFileSync(a.path)) : '',
      })),
      accepted: res && res.accepted,
      rejected: res && res.rejected,
      response: res && res.response,
      messageId: res && res.messageId,
      dryRun: !!(res && res.dryRun),
    });
    return res;
  };

  const testPort = +process.env.PORT || 3001;
  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(testPort, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const B = 'http://localhost:' + srv.address().port;
  const M = 'http://127.0.0.1:' + mockStripe.address().port;
  const adminTok = process.env.ADMIN_TOKEN;

  const J = (u, body, tok) => fetch(B + u, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }).then(async (r) => ({ s: r.status, d: await r.json().catch(() => null) }));
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  let pass = 0, fail = 0;
  const ok = (c, msg) => {
    if (c) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    const fixBuf = fs.readFileSync(FIXTURE);
    const dlBuf = fs.readFileSync(targetPack);
    ok(Buffer.compare(fixBuf, dlBuf) === 0, 'downloads-test/order-flow-mastery.zip matches dummy-pack.zip byte-for-byte');
    ok(zipNames(dlBuf).sort().join(',') === 'dummy_document.pdf,dummy_script.py,dummy_video.mp4', 'ZIP fixture entries verified (dummy_document.pdf, dummy_script.py, dummy_video.mp4)');

    // 1. Mocked Checkout
    const co = await J('/api/checkout', { items: [{ id: 'order-flow-mastery', quantity: 1 }] });
    ok(co.s === 200 && co.d && String(co.d.url).includes('cs_test_inbox_1'), 'Mocked checkout created session');

    // 2. Mark mocked session paid
    await fetch(M + '/__pay/cs_test_inbox_1');
    const ordRes = await J('/api/order?session_id=cs_test_inbox_1');
    ok(ordRes.s === 200 && ordRes.d && ordRes.d.status === 'paid', 'Mocked order marked paid');

    // 3. Submit TradeStation Customer ID
    const cidRes = await J('/api/order/customer-id', {
      session_id: 'cs_test_inbox_1',
      customer_id: '88776655',
      confirm_id: '88776655',
    });
    ok(cidRes.s === 200 && cidRes.d && cidRes.d.ts && cidRes.d.ts.status === 'pending', 'TradeStation Customer ID submitted');

    // 4. Admin approve triggers sendPack()
    const store0 = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'store.json'), 'utf8'));
    const order0 = store0.orders[0];
    const apRes = await J('/api/admin/licenses', { id: order0.id, action: 'approve' }, adminTok);
    ok(apRes.s === 200, 'Admin license approval accepted');

    // Wait for async Gmail SMTP deliveries to settle (up to 20s across 4 sequential emails)
    for (let i = 0; i < 40; i++) {
      await wait(500);
      const st = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'store.json'), 'utf8'));
      if (st.orders[0].ts.pack_sent_at || st.orders[0].ts.pack_error) break;
    }

    const store1 = JSON.parse(fs.readFileSync(path.join(DATA_TEST, 'store.json'), 'utf8'));
    const ord1 = store1.orders[0];
    ok(!!ord1.ts.pack_sent_at && !ord1.ts.pack_error, 'Order marked pack_sent_at without pack_error' + (ord1.ts.pack_error ? ' (' + ord1.ts.pack_error + ')' : ''));

    const subjs = smtpEvents.map((e) => e.subject || '');
    const seqIdx = [
      subjs.findIndex((s) => /Order Has Been Received/i.test(s)),
      subjs.findIndex((s) => /Customer ID Received/i.test(s)),
      subjs.findIndex((s) => /Verified Successfully/i.test(s)),
      subjs.findIndex((s) => /Pack Is Ready/i.test(s)),
    ];
    ok(smtpEvents.length === 4 && seqIdx.every((i) => i >= 0) && seqIdx[0] < seqIdx[1] && seqIdx[1] < seqIdx[2] && seqIdx[2] < seqIdx[3], 'Gmail SMTP sent exactly 4 emails in strict sequence (' + seqIdx.join(' < ') + ')');
    const orderEvt = smtpEvents[seqIdx[0]];
    const licKey0 = ord1.licenses && ord1.licenses[0] && ord1.licenses[0].key;
    ok(!!(orderEvt && /Successful/i.test(orderEvt.text) && /\$49\.00/.test(orderEvt.text) && /pi_cs_test_inbox_1/.test(orderEvt.text) && licKey0 && orderEvt.text.includes(licKey0)), 'Order Confirmation includes payment status, amount paid, transaction ref, and licence key');

    const packEvt = smtpEvents.find((e) => /Pack Is Ready/i.test(e.subject || ''));
    const packAtt = packEvt && packEvt.attachments.find((a) => a.filename === 'order-flow-mastery.zip');
    ok(!!packEvt && !packEvt.dryRun && Array.isArray(packEvt.accepted) && packEvt.accepted.includes(TARGET_EMAIL), 'Gmail SMTP accepted pack email: ' + (packEvt ? packEvt.response : 'none'));
    ok(!!packAtt && packAtt.sha256 === sha256(fixBuf) && packAtt.bytes === fixBuf.length, 'Attached ZIP matches dummy-pack.zip SHA-256 and byte length (' + (packAtt ? packAtt.bytes : 0) + ' bytes)');

    console.log('\nSMTP_DELIVERY_SUMMARY=' + JSON.stringify({
      recipient: TARGET_EMAIL,
      totalEmailsSent: smtpEvents.length,
      emails: smtpEvents.map((e, i) => ({
        step: i + 1,
        to: e.to,
        subject: e.subject,
        accepted: e.accepted || [],
        rejected: e.rejected || [],
        response: e.response || '',
        messageId: e.messageId || '',
        dryRun: e.dryRun,
        attachments: e.attachments.map((a) => ({ filename: a.filename, bytes: a.bytes, sha256: a.sha256 })),
      })),
      orderPackSentAt: ord1.ts.pack_sent_at || null,
      orderPackError: ord1.ts.pack_error || '',
    }, null, 2));

    console.log('\nReal Inbox Dummy ZIP test: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (srv.closeAllConnections) srv.closeAllConnections();
    srv.close();
    if (mockStripe.closeAllConnections) mockStripe.closeAllConnections();
    mockStripe.close();
  }
}

run().then((f) => process.exit(f ? 1 : 0)).catch((e) => { console.error(e); process.exit(1); });
