'use strict';
// Email & Subscription Delivery Audit test: verifies immediate Order Confirmation + Pack Ready ZIP email
// + ZIP download + Download Completed review invitation with ZERO Customer ID emails or triggers.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));
const { simpleParser } = require(path.join(twsDir, 'node_modules/mailparser'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-email-audit-'));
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
      const id = 'cs_test_mail_' + (++n);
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
  Object.assign(process.env, {
    ENV_FILE: mockEnv,
    STRIPE_SECRET_KEY: 'sk_test_mail_audit',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_mail_audit',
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
    ADMIN_TOKEN: 'adm_mail_tok',
    NATHAN_TOKEN: 'nath_mail_tok',
    YOUTUBE_AUTO_POLL: 'off'
  });

  const app = require(path.join(twsDir, 'server.js'));
  const twsEmails = require(path.join(twsDir, 'tws-emails'));
  const eventsMod = require(path.join(twsDir, 'tws-emails', 'events.js'));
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
    // 1. Verify Customer ID templates/events are completely removed
    const removedTplNames = ['customerIdEntered', 'customerIdVerified', 'customerIdUnsuccessful', 'customerIdRevoked', 'customerIdReactivated'];
    const removedEventFns = ['sendCustomerIdEntered', 'sendCustomerIdVerified', 'sendCustomerIdUnsuccessful', 'sendCustomerIdRevoked', 'sendCustomerIdReactivated'];
    ok(removedTplNames.every(t => !twsEmails.NAMES.includes(t)), 'All 5 obsolete Customer ID templates removed from template registry');
    ok(removedEventFns.every(fn => typeof eventsMod[fn] !== 'function'), 'All 5 obsolete Customer ID email event functions removed from events.js');

    // 2. End-to-end subscription email & 72-hour delayed ZIP pack delivery
    const subMod = require(path.join(twsDir, 'subscription.js'));
    const email = 'subbuyer@example.com';
    const co = await J('/api/checkout', { items: [{ id: 'order-flow-mastery', quantity: 2 }] });
    const sid = co.d.url.split('/').pop();
    await fetch(M + '/__pay/' + sid + '?' + encodeURIComponent(email));
    const ord = await J('/api/order?session_id=' + sid);

    await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Subscription Pending Activation/i.test(m.subject))).length >= 1);
    const confMails = await parsedMail(m => m.to.includes(email) && /Order Has Been Received/i.test(m.subject));
    const pendMails = await parsedMail(m => m.to.includes(email) && /Subscription Pending Activation/i.test(m.subject));
    const pendText = (pendMails[0] && pendMails[0].text) || '';
    ok(confMails.length === 1 && !/Customer ID/i.test(confMails[0].text) && ord.d.subscriptionStatus === 'pending',
      'Order confirmation email delivered cleanly as pending (72h wait) without Customer ID prompts');
    ok(pendMails.length === 1
      && /Customer name:\s*Test Buyer/i.test(pendText)
      && /Product name:.*Order Flow/i.test(pendText)
      && /Payment status:\s*Successful/i.test(pendText)
      && /Scheduled activation \(\+72h\):/i.test(pendText)
      && /Subscription duration:\s*2 calendar months/i.test(pendText)
      && /Expected expiry date:/i.test(pendText)
      && /72 hours/i.test(pendText)
      && /not counted/i.test(pendText),
    'Subscription Pending Activation email delivered automatically immediately after payment with all 72h schedule fields');

    // Re-running order reconciliation and due activation check before 72h does NOT send duplicate pending emails
    await J('/api/order?session_id=' + sid);
    await app.processDueActivations();
    await wait(120);
    const pendMailsAfterReconcile = await parsedMail(m => m.to.includes(email) && /Subscription Pending Activation/i.test(m.subject));
    ok(pendMailsAfterReconcile.length === 1, 'Duplicate webhook/reconcile/scheduler ticks never duplicate subscriptionPending email');

    // Age order past 72h and trigger due activation twice -> Pack Ready ZIP + Subscription Activated arrive cleanly ONCE
    const memOrd = app._db.orders.find(o => o.session_id === sid);
    const agedPaid = new Date(Date.now() - 73 * 3600 * 1000).toISOString();
    const agedSched = subMod.computeScheduledActivationAt(agedPaid);
    memOrd.paid_at = agedPaid;
    memOrd.scheduledActivationAt = agedSched;
    memOrd.subscriptionFromDate = agedSched;
    memOrd.subscriptionToDate = subMod.addCalendarMonthsUtc(agedSched, 2);
    memOrd.items[0].scheduledActivationAt = agedSched;
    memOrd.items[0].subscriptionFromDate = agedSched;
    memOrd.items[0].subscriptionToDate = subMod.addCalendarMonthsUtc(agedSched, 2);
    await app.processDueActivations();
    await app.processDueActivations();

    await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Subscription Is Now Active/i.test(m.subject))).length >= 1
      && (await parsedMail(m => m.to.includes(email) && /Pack Is Ready/i.test(m.subject))).length >= 1);
    await wait(120);
    const packMails = await parsedMail(m => m.to.includes(email) && /Pack Is Ready/i.test(m.subject));
    const actMails = await parsedMail(m => m.to.includes(email) && /Subscription Is Now Active/i.test(m.subject));
    const actText = (actMails[0] && actMails[0].text) || '';
    const packAtt = packMails[0] && packMails[0].attachments.find(a => a.filename === 'order-flow-mastery.zip');
    ok(packMails.length === 1 && !!packAtt && Buffer.compare(packAtt.content, fixtureBuf) === 0 && !/Customer ID/i.test(packMails[0].text),
      'Pack Ready email delivered after 72h activation with valid order-flow-mastery.zip attachment and zero Customer ID prompts');
    ok(actMails.length === 1
      && /Customer name:\s*Test Buyer/i.test(actText)
      && /Product name:.*Order Flow/i.test(actText)
      && /Activation date & time:/i.test(actText)
      && /Subscription duration:\s*2 calendar months/i.test(actText)
      && /Expiry date:/i.test(actText)
      && /access the purchased product/i.test(actText),
    'Subscription Activated email delivered exactly once upon 72h activation with all details and product access confirmation');

    // Registered account email preference & safe retry on failed delivery
    app._db.users.push({ id: 901, email: 'registered-owner@example.com', name: 'Registered Owner', created_at: new Date().toISOString() });
    const coReg = await J('/api/checkout', { items: [{ id: 'order-flow-mastery', quantity: 1 }] });
    const sidReg = coReg.d.url.split('/').pop();
    const memRegOrd = app._db.orders.find(o => o.session_id === sidReg);
    memRegOrd.userId = 901;
    // Simulate temporary SMTP outage by pointing webhook to dead URL while paying
    process.env.MAIL_WEBHOOK_URL = 'http://127.0.0.1:9/dead';
    process.env.MAIL_WEBHOOK_SECRET = 'sec';
    await fetch(M + '/__pay/' + sidReg + '?' + encodeURIComponent('checkout-alias@example.com'));
    await J('/api/order?session_id=' + sidReg);
    await waitFor(async () => twsEmails.getHistory().some(h => h.template === 'subscriptionPending' && h.recipient === 'registered-owner@example.com' && h.status === 'failed'));
    delete process.env.MAIL_WEBHOOK_URL;
    delete process.env.MAIL_WEBHOOK_SECRET;
    await app.processDueActivations();
    await waitFor(async () => (await parsedMail(m => m.to.includes('registered-owner@example.com') && /Subscription Pending Activation/i.test(m.subject))).length >= 1);
    const regPendMails = await parsedMail(m => m.to.includes('registered-owner@example.com') && /Subscription Pending Activation/i.test(m.subject));
    ok(regPendMails.length === 1 && !twsEmails.getHistory().some(h => h.recipient === 'checkout-alias@example.com' && h.template === 'subscriptionPending'),
      'Failed delivery logs failed status, uses registered account email, and retries safely once transport recovers');

    // 3. Download triggers completion email & updates downloaded_at without o.ts
    const dlRes = await fetch(B + '/download/' + ord.d.token + '/order-flow-mastery');
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Download Completed/i.test(m.subject))).length >= 1);
    const compMails = await parsedMail(m => m.to.includes(email) && /Download Completed/i.test(m.subject));
    const stored = readStore().orders.find(o => o.session_id === sid);
    ok(dlRes.status === 200 && Buffer.compare(dlBuf, fixtureBuf) === 0 && !!stored.downloaded_at && !stored.ts && !!stored.activatedAt && compMails.length === 1,
      'Download delivers ZIP, marks downloaded_at cleanly, creates no ts object, and sends Download Completed email');

    console.log('\nEmail & Subscription Delivery Audit tests: ' + pass + ' passed, ' + fail + ' failed');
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
