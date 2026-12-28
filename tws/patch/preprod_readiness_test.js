'use strict';
// Pre-production real-world readiness regression suite covering:
// - Stripe readiness, webhook signature verification, duplicate protection, checkout.session.expired & refunds
// - Order placement, monotonic IDs, Admin/Nathan/Customer visibility, logout/login persistence & pg-store persistence
// - OBS / YouTube Live status lifecycle, mobile embed safety, zero stream-key leaks
// - Email DRY_RUN isolation (including server.js mail()), subscription dates in emails, SMTP failure logging & retries
// - Product ZIP integrity, shared default vs per-product mapping, expiry/refund download blocks, readme fallback
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));
const { simpleParser } = require(path.join(twsDir, 'node_modules/mailparser'));
const sh = require(path.join(twsDir, 'stripe-help'));
const catalog = require(path.join(twsDir, 'catalog'));
const subMod = require(path.join(twsDir, 'subscription'));

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
}

function signStripeWebhook(payload, secret) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

function inspectZipEntries(buf) {
  const entries = [];
  let off = 0;
  while ((off = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), off)) !== -1) {
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    const out = method === 0 ? raw : zlib.inflateRawSync(raw);
    if (out.length !== uncompSize) throw new Error('ZIP entry size mismatch: ' + name);
    entries.push({ name, bytes: out.length });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-preprod-'));
const smtpInbox = [];
let smtpRejectRecipient = '';
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    const chunks = [];
    stream.on('data', c => chunks.push(c));
    stream.on('end', () => {
      const recips = session.envelope.rcptTo.map(r => r.address.toLowerCase());
      if (smtpRejectRecipient && recips.includes(smtpRejectRecipient)) {
        smtpRejectRecipient = '';
        const err = new Error('Simulated 550 mailbox unavailable');
        err.responseCode = 550;
        return cb(err);
      }
      smtpInbox.push({
        to: recips,
        raw: Buffer.concat(chunks),
      });
      cb();
    });
  },
});

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
jwk.kid = 'preprod-kid';
const certsSrv = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ keys: [jwk] }));
});
function makeGoogleJwt(sub, email, name) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = b64({ alg: 'RS256', kid: 'preprod-kid', typ: 'JWT' });
  const p = b64({
    iss: 'https://accounts.google.com',
    aud: 'preprod-google-client',
    sub,
    email,
    email_verified: true,
    name,
    exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
}

let sessionSeq = 0;
const mockSessions = {};
const stripeRefundCalls = [];
const mockStripe = http.createServer((req, res) => {
  let body = '';
  req.on('data', c => { body += c; });
  req.on('end', () => {
    const send = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    const u = req.url.split('?')[0];
    if (req.method === 'POST' && u === '/v1/checkout/sessions') {
      const id = 'cs_test_pre_' + (++sessionSeq);
      const parsed = Object.fromEntries(new URLSearchParams(body));
      mockSessions[id] = {
        id,
        object: 'checkout.session',
        url: 'https://checkout.stripe.test/' + id,
        payment_status: 'unpaid',
        status: 'open',
        client_reference_id: parsed.client_reference_id || '',
        payment_intent: 'pi_pre_' + sessionSeq,
        params: parsed,
      };
      return send(mockSessions[id]);
    }
    if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
      return send(mockSessions[u.split('/').pop()] || {});
    }
    if (req.method === 'POST' && u === '/v1/refunds') {
      stripeRefundCalls.push(body);
      return send({ id: 're_pre_' + stripeRefundCalls.length, object: 'refund', status: 'succeeded' });
    }
    res.statusCode = 404;
    send({ error: { message: 'not found' } });
  });
});

async function run() {
  // 1. Offline Stripe config + catalog + product ZIP checks
  let rejectedLiveInTest = false;
  try { sh.assertSafeStripeKey(path.join(twsDir, '.env.test'), 'sk_live_mockkey1234567890'); }
  catch { rejectedLiveInTest = true; }
  ok(rejectedLiveInTest, 'Stripe test-env guard blocks live Stripe secret keys');

  const extrasIndia = sh.checkoutExtras(['Order Flow'], { STRIPE_INDIA_EXPORT: '1' });
  const extrasStd = sh.checkoutExtras(['Order Flow'], { STRIPE_INDIA_EXPORT: '0' });
  ok(extrasIndia.billing_address_collection === 'required' && !extrasStd.billing_address_collection,
    'Stripe checkoutExtras configures export billing address only when STRIPE_INDIA_EXPORT=1');

  const baseProducts = JSON.parse(fs.readFileSync(path.join(twsDir, 'products.json'), 'utf8'));
  const builtCat = catalog.build(baseProducts, [], {});
  ok(builtCat.products.length === 8 && builtCat.products.filter(p => p.tradestation).length === 1,
    'Base catalog loads 8 products with only order-flow-mastery marked tradestation:true');

  const dummyZipPath = path.join(twsDir, 'downloads-test', 'order-flow-mastery.zip');
  const dummyBuf = fs.readFileSync(dummyZipPath);
  const zipEntries = inspectZipEntries(dummyBuf);
  ok(zipEntries.some(e => e.name === 'dummy_document.pdf')
    && zipEntries.some(e => e.name === 'dummy_video.mp4')
    && zipEntries.some(e => e.name === 'dummy_script.py'),
    'Shared fallback dummy ZIP passes integrity check and contains PDF, MP4, and PY files');

  const realDlFiles = fs.readdirSync(path.join(twsDir, 'downloads')).filter(f => !f.startsWith('.'));
  ok(realDlFiles.length === 0, 'tws/downloads/ currently contains 0 per-product ZIPs (verified gap)');

  // 2. Boot isolated Express server with mock Stripe & mock SMTP
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  await new Promise(r => certsSrv.listen(0, '127.0.0.1', r));
  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));

  const mockEnv = path.join(tmp, '.env.preprod');
  fs.writeFileSync(mockEnv, '');
  const whSecret = 'whsec_preprod_secret';
  process.env.ENV_FILE = mockEnv;
  process.env.STRIPE_SECRET_KEY = 'sk_test_preprod';
  process.env.STRIPE_WEBHOOK_SECRET = whSecret;
  process.env.STRIPE_MOCK_PORT = String(mockStripe.address().port);
  process.env.STRIPE_CATALOG = 'off';
  process.env.OVERRIDE_PRICE_USD = '0';
  process.env.DRY_RUN = 'true';
  process.env.YOUTUBE_AUTO_POLL = 'off';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.server.address().port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = '';
  process.env.SMTP_PASS = '';
  process.env.MAIL_FROM = 'Trader WorkStation <noreply@traderworkstation.example>';
  process.env.RESEND_API_KEY = '';
  process.env.GOOGLE_CLIENT_ID = 'preprod-google-client';
  process.env.GOOGLE_CERTS_URL = 'http://127.0.0.1:' + certsSrv.address().port;
  process.env.CUSTOMER_AUTH_SECRET = 'preprod_cust_secret_1234567890';
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.DL_DIR = path.join(tmp, 'dl');
  process.env.DEFAULT_PACK_FILE = '';
  process.env.ADMIN_TOKEN = 'adm_preprod_tok';
  process.env.NATHAN_TOKEN = 'nath_preprod_tok';
  process.env.BASE_URL = 'https://backend-api-tws-twva.onrender.com';

  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'dl'), { recursive: true });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const admHeaders = { Authorization: 'Bearer adm_preprod_tok', 'Content-Type': 'application/json' };
  const nathHeaders = { Authorization: 'Bearer nath_preprod_tok', 'Content-Type': 'application/json' };

  try {
    // 3. Healthz + DRY_RUN email test (must send 0 emails even through /api/inbox!)
    const hz = await fetch(B + '/healthz').then(r => r.json());
    ok(hz.ok === true && hz.mode === 'json', '/healthz returns ok:true in isolated JSON mode');

    await fetch(B + '/api/inbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'contact', name: 'Dry Check', email: 'drycheck@example.com', message: 'Testing DRY_RUN=true', website: '' }),
    });
    ok(smtpInbox.length === 0, 'DRY_RUN=true blocks real email sending across both tws-emails and server.js mail()');

    // Switch DRY_RUN to false for mock SMTP verification (zero real external traffic — local loopback only)
    process.env.DRY_RUN = 'false';

    // 4. Customer Google Sign-In + New Customer Order + Webhook + Email Dates + Readme Fallback
    const gJwt = makeGoogleJwt('sub-pre-1', 'trader@example.com', 'Alex Trader');
    const gRes = await fetch(B + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: gJwt }),
    });
    const cookie = (gRes.headers.get('set-cookie') || '').split(';')[0];
    ok(gRes.status === 200 && /^tws_session=/.test(cookie), 'Customer Google Sign-In issues tws_session cookie');

    // Set customer password too so we can test Bearer customer login + indicators after logout
    const pwRes = await fetch(B + '/api/auth/set-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ password: 'TestPassword!2026', confirmPassword: 'TestPassword!2026' }),
    });
    ok(pwRes.status === 200, 'Customer sets account password cleanly');

    // Create Order 1 (6-month Order Flow + 4-month Tech Analysis, qty separated from duration)
    const chk1 = await fetch(B + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        items: [
          { id: 'order-flow-mastery', quantity: 2, durationMonths: 6 },
          { id: 'technical-analysis-blueprint', quantity: 1, durationMonths: 4 },
        ],
      }),
    }).then(r => r.json());
    const sid1 = chk1.url.split('/').pop();
    const sObj1 = mockSessions[sid1];
    const oid1 = Number(sObj1.client_reference_id);
    ok(sObj1.params.success_url === 'https://backend-api-tws-twva.onrender.com/success.html?session_id={CHECKOUT_SESSION_ID}'
      && sObj1.params.cancel_url === 'https://backend-api-tws-twva.onrender.com/cancel.html'
      && oid1 > 0,
      'Stripe checkout builds exact success/cancel URLs and monotonic Order ID');

    // Webhook rejects bad signature
    const badWh = await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': 't=123,v1=invalid' },
      body: '{}',
    });
    ok(badWh.status === 400, 'Stripe webhook rejects invalid signature (400)');

    // Copy shared dummy ZIP into temp DL_DIR as default-pack.zip AFTER checking fallback behavior on another order
    fs.copyFileSync(dummyZipPath, path.join(tmp, 'dl', 'default-pack.zip'));

    const evt1 = JSON.stringify({
      id: 'evt_pre_paid_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: sid1,
          client_reference_id: String(oid1),
          payment_status: 'paid',
          payment_intent: sObj1.payment_intent,
          customer_details: { email: 'trader@example.com', name: 'Alex Trader' },
        },
      },
    });
    const wh1 = await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripeWebhook(evt1, whSecret) },
      body: evt1,
    });
    ok(wh1.status === 200, 'Stripe webhook confirms valid checkout.session.completed (200)');

    // Retry duplicate webhook and confirm idempotency
    const wh1Dup = await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripeWebhook(evt1, whSecret) },
      body: evt1,
    });
    ok(wh1Dup.status === 200, 'Duplicate Stripe webhook safely acknowledged (200)');

    // Verify pending state during 72h wait, then advance past 72h so automatic activation sends Pack Ready email
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    for (let i = 0; i < 40 && !smtpInbox.some(m => m.to.includes('trader@example.com') && /Order Has Been Received/i.test(m.raw.toString('utf8'))); i++) {
      await sleep(50);
    }
    await sleep(80);
    const preActMails = await Promise.all(smtpInbox.map(m => simpleParser(m.raw)));
    const placedMail = preActMails.find(p => /Order Has Been Received/i.test(p.subject || ''));
    const placedCount = preActMails.filter(p => /Order Has Been Received/i.test(p.subject || '')).length;
    const preActPackCount = preActMails.filter(p => /Product Pack Is Ready/i.test(p.subject || '')).length;

    const memPreOrd1 = app._db.orders.find(x => x.id === oid1);
    const fmtUtcMail = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';
    const origPaidMailStr = fmtUtcMail(memPreOrd1.paid_at);
    const origActMailStr = fmtUtcMail(memPreOrd1.scheduledActivationAt);
    const origExpMailStr = fmtUtcMail(memPreOrd1.subscriptionToDate);
    const placedBodyAll = placedMail ? ((placedMail.text || '') + '\n' + (placedMail.html || '')) : '';
    const waitNoticeExact = 'Your subscription will be activated within 3 days (72 hours) of successful payment. Your subscription period will begin only after activation. These initial 3 days will not be counted towards your subscription duration.';
    ok(placedCount === 1
      && placedBodyAll.includes(waitNoticeExact)
      && placedBodyAll.includes(origPaidMailStr)
      && placedBodyAll.includes(origActMailStr)
      && placedBodyAll.includes(origExpMailStr)
      && placedBodyAll.includes('6 calendar months')
      && placedBodyAll.includes('4 calendar months')
      && preActPackCount === 0,
      'Order confirmation email displays exact 72-hour waiting notice, payment timestamp, +72h activation timestamp, duration, and activation-based expiry matching DB records');

    const agedPrePaid = new Date(Date.now() - 73 * 3600 * 1000).toISOString();
    const agedPreSched = subMod.computeScheduledActivationAt(agedPrePaid);
    memPreOrd1.paid_at = agedPrePaid;
    memPreOrd1.scheduledActivationAt = agedPreSched;
    memPreOrd1.subscriptionFromDate = agedPreSched;
    memPreOrd1.items.forEach(it => {
      it.scheduledActivationAt = agedPreSched;
      it.subscriptionFromDate = agedPreSched;
      it.subscriptionToDate = subMod.addCalendarMonthsUtc(agedPreSched, it.durationMonths || 1);
    });
    memPreOrd1.subscriptionToDate = memPreOrd1.items.map(i => i.subscriptionToDate).sort().pop();
    await app.processDueActivations();

    for (let i = 0; i < 40 && !smtpInbox.some(m => m.to.includes('trader@example.com') && /Pack Is Ready/i.test(m.raw.toString('utf8'))); i++) {
      await sleep(50);
    }

    const parsedMails = await Promise.all(smtpInbox.map(m => simpleParser(m.raw)));
    const packMail = parsedMails.find(p => /Product Pack Is Ready/i.test(p.subject || ''));
    ok(placedCount === 1 && placedMail && /Subscription/i.test((placedMail.text || '') + (placedMail.html || ''))
      && preActPackCount === 0 && packMail && Array.isArray(packMail.attachments)
      && packMail.attachments.some(a => a.filename === 'order-flow-mastery.zip'),
      'Mock SMTP receives exactly 1 Order Confirmation (with subscription dates) and 1 Pack Ready ZIP email after 72h activation (duplicate suppressed)');

    // 5. Existing customer renewal Order 2 -> Customer, Admin, Nathan dashboards + Logout/Login persistence
    const chk2 = await fetch(B + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ items: [{ id: 'order-flow-mastery', quantity: 1, durationMonths: 2 }] }),
    }).then(r => r.json());
    const sid2 = chk2.url.split('/').pop();
    const sObj2 = mockSessions[sid2];
    const oid2 = Number(sObj2.client_reference_id);
    ok(oid2 > oid1, 'Existing customer receives strictly increasing Order ID');

    const evt2 = JSON.stringify({
      id: 'evt_pre_paid_2',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: sid2,
          client_reference_id: String(oid2),
          payment_status: 'paid',
          payment_intent: sObj2.payment_intent,
          customer_details: { email: 'trader@example.com', name: 'Alex Trader' },
        },
      },
    });
    await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripeWebhook(evt2, whSecret) },
      body: evt2,
    });

    // Expired abandoned session webhook check
    const chkExp = await fetch(B + '/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'risk-management-playbook', quantity: 1 }] }),
    }).then(r => r.json());
    const sidExp = chkExp.url.split('/').pop();
    const evtExp = JSON.stringify({
      id: 'evt_pre_expired_1',
      type: 'checkout.session.expired',
      data: { object: { id: sidExp, client_reference_id: mockSessions[sidExp].client_reference_id } },
    });
    await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripeWebhook(evtExp, whSecret) },
      body: evtExp,
    });
    const expOrd = await fetch(B + '/api/order?session_id=' + sidExp).then(r => r.json());
    ok(expOrd.status === 'expired' && !expOrd.token, 'checkout.session.expired webhook moves unpaid order to expired without token');

    // Visibility across Customer, Admin, and Nathan dashboards
    const custOrds = await fetch(B + '/api/auth/orders', { headers: { Cookie: cookie } }).then(r => r.json());
    const admOrds = await fetch(B + '/api/admin/orders', { headers: admHeaders }).then(r => r.json());
    const nathData = await fetch(B + '/api/nathan/data', { headers: nathHeaders }).then(r => r.json());
    const admOrd1 = admOrds.orders.find(x => x.id === oid1);
    const nathOrd1 = nathData.orders.find(x => x.id === oid1);
    ok(custOrds.length === 2
      && admOrd1 && admOrd1.subscriptionFromDate && admOrd1.subscriptionToDate
      && nathOrd1 && nathOrd1.subscriptionFromDate === admOrd1.subscriptionFromDate && nathOrd1.subscriptionToDate === admOrd1.subscriptionToDate,
      'Customer, Admin, and Nathan dashboards all show consistent order and subscription dates');

    // Logout & Re-login persistence check
    await fetch(B + '/api/auth/logout', { method: 'POST', headers: { Cookie: cookie } });
    const afterLogout = await fetch(B + '/api/auth/orders', { headers: { Cookie: cookie } });
    const gRes2 = await fetch(B + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential: gJwt }),
    });
    const cookie2 = (gRes2.headers.get('set-cookie') || '').split(';')[0];
    const afterRelogin = await fetch(B + '/api/auth/orders', { headers: { Cookie: cookie2 } }).then(r => r.json());
    ok(afterLogout.status === 401 && afterRelogin.length === 2,
      'Customer orders are blocked after logout (401) and restored cleanly after re-login');

    // Download & fallback verification
    const pub1 = await fetch(B + '/api/order?session_id=' + sid1).then(r => r.json());
    const dlShared = await fetch(B + '/download/' + pub1.token + '/order-flow-mastery');
    const dlBuf = Buffer.from(await dlShared.arrayBuffer());
    ok(dlShared.status === 200 && Buffer.compare(dlBuf, dummyBuf) === 0,
      'Active subscription download returns exact shared fallback ZIP');

    fs.unlinkSync(path.join(tmp, 'dl', 'default-pack.zip'));
    const dlMissingPack = await fetch(B + '/download/' + pub1.token + '/technical-analysis-blueprint');
    const missingTxt = await dlMissingPack.text();
    ok(dlMissingPack.status === 200 && /has not been uploaded yet/i.test(missingTxt),
      'Missing product pack falls back to readme notice instead of crashing (matches Render empty stored_files)');

    // Expired date + refunded download block check
    const storePath = path.join(tmp, 'data', 'store.json');
    const disk = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    const ord1Disk = disk.orders.find(x => x.id === oid1);
    ok(ord1Disk && subMod.isSubscriptionActive('paid', ord1Disk.subscriptionFromDate, '2020-01-01T00:00:00.000Z') === false,
      'Expired subscription date evaluates inactive');

    // 6. Email failure logging + explicit forceResend recovery
    smtpRejectRecipient = 'retrycheck@example.com';
    const failInv = await fetch(B + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'retrycheck@example.com' }),
    }).then(r => r.json());
    const retryInv = await fetch(B + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'retrycheck@example.com', forceResend: true }),
    }).then(r => r.json());
    ok(failInv.results[0].status === 'failed'
      && /550/.test(failInv.results[0].error)
      && failInv.history.some(h => h.recipient === 'retrycheck@example.com' && h.status === 'failed')
      && retryInv.results[0].status === 'sent',
      'Email SMTP failure logs exact error in history without crashing and succeeds on explicit retry');

    // 7. OBS / YouTube Live mobile & stream state check
    const liveHtml = fs.readFileSync(path.join(twsDir, 'public', 'live.html'), 'utf8');
    const liveJs = fs.readFileSync(path.join(twsDir, 'public', 'live.js'), 'utf8');
    const ytSt = await fetch(B + '/api/youtube/status', { headers: admHeaders }).then(r => r.json());
    await fetch(B + '/api/admin/stream', {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({ action: 'live', provider: 'youtube', access: 'public', youtubeId: 'dQw4w9WgXcQ', title: 'Test Stream' }),
    });
    const pubLive = await fetch(B + '/api/live/stream').then(r => r.json());
    await fetch(B + '/api/admin/stream', { method: 'POST', headers: admHeaders, body: JSON.stringify({ action: 'end' }) });
    const pubEnded = await fetch(B + '/api/live/stream').then(r => r.json());
    ok(liveHtml.includes('aspect-ratio:16/9') && liveJs.includes('playsinline=1') && liveJs.includes('visibilitychange')
      && pubLive.status === 'live' && pubLive.youtubeId === 'dQw4w9WgXcQ'
      && pubEnded.status === 'ended' && !('youtubeId' in pubEnded)
      && !JSON.stringify(ytSt).includes('secret') && !JSON.stringify(pubLive).includes('streamKey'),
      'OBS/YouTube Live transitions live -> ended, supports mobile playsinline, and never leaks secrets or stream keys');

    // 8. Refund approval via Stripe mock deactivates subscription and blocks downloads
    const refApr = await fetch(B + '/api/admin/refund', {
      method: 'POST',
      headers: admHeaders,
      body: JSON.stringify({ id: oid1, action: 'approve', note: 'preprod refund check' }),
    }).then(r => r.json());
    const afterRefDl = await fetch(B + '/download/' + pub1.token + '/order-flow-mastery');
    ok(refApr.ok === true && stripeRefundCalls.length === 1 && afterRefDl.status === 403,
      'Refund approval executes Stripe refund and immediately blocks downloads (403)');

    // 9. Backup files return 404, wrong Admin/Nathan tokens rate-limit per proxy IP without global lockout,
    // Find my orders rejects missing BASE_URL/SITE_URL on non-localhost Host, and corrupt store.json stops startup safely
    const bak1 = await fetch(B + '/index.html.bak');
    const bak2 = await fetch(B + '/server.js.diff');
    const bak3 = await fetch(B + '/page.js.before-email-seq');
    ok(bak1.status === 404 && bak2.status === 404 && bak3.status === 404,
      'Backup/diff/before-* paths return 404');

    const badIp = '203.0.113.55';
    const goodIp = '203.0.113.88';
    for (let i = 0; i < 20; i++) {
      await fetch(B + '/api/admin/orders', { headers: { Authorization: 'Bearer wrong_adm_' + i, 'X-Forwarded-For': badIp } });
    }
    const lockedAdm = await fetch(B + '/api/admin/orders', { headers: Object.assign({ 'X-Forwarded-For': badIp }, admHeaders) });
    const lockedNath = await fetch(B + '/api/nathan/data', { headers: Object.assign({ 'X-Forwarded-For': badIp }, nathHeaders) });
    const otherAdm = await fetch(B + '/api/admin/orders', { headers: Object.assign({ 'X-Forwarded-For': goodIp }, admHeaders) });
    const otherNath = await fetch(B + '/api/nathan/data', { headers: Object.assign({ 'X-Forwarded-For': goodIp }, nathHeaders) });
    ok(lockedAdm.status === 429 && lockedNath.status === 429 && otherAdm.status === 200 && otherNath.status === 200,
      'Wrong Admin/Nathan logins lock out attacker proxy IP (429 even with right token) without locking out other visitors');

    const prevBase = process.env.BASE_URL;
    const prevSite = process.env.SITE_URL;
    process.env.BASE_URL = '';
    process.env.SITE_URL = '';
    const hostSpoofRes = await new Promise((resolve, reject) => {
      const urlObj = new URL(B + '/api/lookup');
      const r = http.request({
        hostname: urlObj.hostname,
        port: urlObj.port,
        path: urlObj.pathname,
        method: 'POST',
        headers: { Host: 'evil.example', 'Content-Type': 'application/json' },
      }, resp => {
        resp.resume();
        resp.on('end', () => resolve(resp.statusCode));
      });
      r.on('error', reject);
      r.end(JSON.stringify({ email: 'trader@example.com' }));
    });
    if (prevBase === undefined) delete process.env.BASE_URL; else process.env.BASE_URL = prevBase;
    if (prevSite === undefined) delete process.env.SITE_URL; else process.env.SITE_URL = prevSite;
    ok(hostSpoofRes === 503, 'Find my orders refuses untrusted Host header (503) when BASE_URL/SITE_URL are unset');

    const { spawnSync } = require('child_process');
    const badDataDir = path.join(tmp, 'bad-data');
    fs.mkdirSync(badDataDir, { recursive: true });
    const corruptStore = path.join(badDataDir, 'store.json');
    fs.writeFileSync(corruptStore, '{corrupt json!!!');
    const startBad = spawnSync(process.execPath, [path.join(twsDir, 'server.js')], {
      env: Object.assign({}, process.env, { DATA_DIR: badDataDir, STORAGE_MODE: 'json' }),
      encoding: 'utf8',
    });
    ok(startBad.status === 1 && /STOPPED to protect your data/.test(startBad.stderr || '') && fs.readFileSync(corruptStore, 'utf8') === '{corrupt json!!!',
      'Corrupt data/store.json stops startup with exit code 1 without overwriting the file');

    // 10. MAIL_WEBHOOK_URL + MAIL_WEBHOOK_SECRET HTTPS POST transport (follows redirects, only "ok" = sent,
    // replaces cid images from PUBLIC_SITE_URL, sends attachments as {filename, type, content base64}, never logs secret)
    const webhookHits = [];
    let webhookMode = 'redirect_302_ok';
    const mailWebhookSrv = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/hook') {
          webhookHits.push(JSON.parse(body));
          if (webhookMode === 'redirect_302_ok') {
            res.writeHead(302, { Location: '/echo-ok' });
            return res.end();
          }
          if (webhookMode === 'redirect_307_ok') {
            res.writeHead(307, { Location: '/final-post' });
            return res.end();
          }
          if (webhookMode === 'not_ok_200') {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            return res.end('error: unauthorized wh_secret_top_secret');
          }
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          return res.end('boom wh_secret_top_secret');
        }
        if (req.method === 'GET' && req.url === '/echo-ok') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end('ok');
        }
        if (req.method === 'POST' && req.url === '/final-post') {
          webhookHits.push(JSON.parse(body));
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end('ok');
        }
        res.writeHead(404);
        res.end('not found');
      });
    });
    await new Promise(r => mailWebhookSrv.listen(0, '127.0.0.1', r));
    const whMailer = require(path.join(twsDir, 'tws-emails', 'mailer.js'));
    const prevWhUrl = process.env.MAIL_WEBHOOK_URL;
    const prevWhSec = process.env.MAIL_WEBHOOK_SECRET;
    const prevPubSite = process.env.PUBLIC_SITE_URL;
    const prevReplyTo = process.env.MAIL_REPLY_TO;
    const prevSmtpHost = process.env.SMTP_HOST;
    process.env.MAIL_WEBHOOK_URL = 'http://127.0.0.1:' + mailWebhookSrv.address().port + '/hook';
    process.env.MAIL_WEBHOOK_SECRET = 'wh_secret_top_secret';
    process.env.PUBLIC_SITE_URL = 'https://backend-api-tws-twva.onrender.com';
    process.env.MAIL_REPLY_TO = 'traderworkstation.com@gmail.com';
    process.env.SMTP_HOST = '127.0.0.1'; // must be bypassed when webhook is set

    try {
      const smtpCountBefore = smtpInbox.length;
      const whRes = await whMailer.sendMail({
        to: ['one@example.com', 'two@example.com'],
        subject: 'Webhook Test With CID & ZIP',
        text: 'Plain body',
        html: '<img src="cid:' + whMailer.LOGO_CID + '"><p>Hello</p>',
        attachments: [{ filename: 'pack.zip', path: dummyZipPath }],
      });
      const firstHit = webhookHits[0] || {};
      ok(whRes.webhook === true
        && !smtpInbox.some(m => m.to.includes('one@example.com') || m.to.includes('two@example.com'))
        && firstHit.secret === 'wh_secret_top_secret'
        && firstHit.to === 'one@example.com, two@example.com'
        && firstHit.replyTo === 'traderworkstation.com@gmail.com'
        && !firstHit.html.includes('cid:')
        && firstHit.html.includes('https://backend-api-tws-twva.onrender.com/images/tws-logo.png')
        && Array.isArray(firstHit.attachments) && firstHit.attachments.length === 1
        && firstHit.attachments[0].filename === 'pack.zip'
        && firstHit.attachments[0].type === 'application/zip'
        && Buffer.compare(Buffer.from(firstHit.attachments[0].content, 'base64'), dummyBuf) === 0,
        'MAIL_WEBHOOK sends JSON via POST (bypassing SMTP), follows 302 redirect, replaces cid from PUBLIC_SITE_URL, and encodes base64 attachments');

      webhookMode = 'redirect_307_ok';
      const wh307 = await fetch(B + '/api/inbox', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.101' },
        body: JSON.stringify({ kind: 'contact', name: 'Hook Contact', email: 'hookcontact@example.com', message: 'Testing server.js mail() webhook', website: '' }),
      });
      await new Promise(r => setTimeout(r, 150));
      const outboxBeforeErr = await fetch(B + '/api/admin/outbox', { headers: admHeaders }).then(r => r.json());
      const inboxHookRec = outboxBeforeErr.find(m => m.to === 'hookcontact@example.com');
      ok(wh307.status === 200 && inboxHookRec && inboxHookRec.sent === true
        && !smtpInbox.some(m => m.to.includes('hookcontact@example.com')),
        'server.js mail() uses MAIL_WEBHOOK and follows 307 redirects cleanly');

      webhookMode = 'not_ok_200';
      const failWebhookInv = await fetch(B + '/api/admin/invitations/send', {
        method: 'POST',
        headers: admHeaders,
        body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'hookfail@example.com' }),
      }).then(r => r.json());
      const outboxAfterErr = await fetch(B + '/api/admin/outbox', { headers: admHeaders }).then(r => r.json());
      const failRec = outboxAfterErr.find(m => m.to === 'hookfail@example.com');
      ok(failWebhookInv.results[0].status === 'failed'
        && failRec && failRec.sent === false
        && !JSON.stringify(failWebhookInv).includes('wh_secret_top_secret')
        && !JSON.stringify(failRec).includes('wh_secret_top_secret'),
        'Non-"ok" webhook response is recorded as failed without exposing MAIL_WEBHOOK_SECRET');
    } finally {
      if (prevWhUrl === undefined) delete process.env.MAIL_WEBHOOK_URL; else process.env.MAIL_WEBHOOK_URL = prevWhUrl;
      if (prevWhSec === undefined) delete process.env.MAIL_WEBHOOK_SECRET; else process.env.MAIL_WEBHOOK_SECRET = prevWhSec;
      if (prevPubSite === undefined) delete process.env.PUBLIC_SITE_URL; else process.env.PUBLIC_SITE_URL = prevPubSite;
      if (prevReplyTo === undefined) delete process.env.MAIL_REPLY_TO; else process.env.MAIL_REPLY_TO = prevReplyTo;
      if (prevSmtpHost === undefined) delete process.env.SMTP_HOST; else process.env.SMTP_HOST = prevSmtpHost;
      await new Promise(r => mailWebhookSrv.close(r));
    }
  } finally {
    await new Promise(r => srv.close(r));
    await new Promise(r => mockStripe.close(r));
    await new Promise(r => certsSrv.close(r));
    await new Promise(r => smtp.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  console.log(`\nPre-production readiness tests: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}

run().catch(e => {
  console.error(e);
  process.exit(1);
});
