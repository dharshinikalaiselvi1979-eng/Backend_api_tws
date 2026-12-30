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
    const entry = {
      to: m.to,
      from: p.from,
      replyTo: p.replyTo,
      messageId: p.messageId || '',
      subject: p.subject || '',
      text: p.text || '',
      html: typeof p.html === 'string' ? p.html : '',
      headers: p.headers,
      attachments: p.attachments || []
    };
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

    // 2. End-to-end immediate subscription activation & ZIP pack delivery (no automatic 72h delay)
    const email = 'subbuyer@example.com';
    const co = await J('/api/checkout', { items: [{ id: 'order-flow-mastery', quantity: 2 }] });
    const sid = co.d.url.split('/').pop();
    await fetch(M + '/__pay/' + sid + '?' + encodeURIComponent(email));
    const ord = await J('/api/order?session_id=' + sid);

    await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Order Has Been Received/i.test(m.subject))).length >= 1
      && (await parsedMail(m => m.to.includes(email) && /Pack Is Ready/i.test(m.subject))).length >= 1);
    await wait(120);
    const confMails = await parsedMail(m => m.to.includes(email) && /Order Has Been Received/i.test(m.subject));
    const autoPendMails = await parsedMail(m => m.to.includes(email) && /Subscription Pending Activation/i.test(m.subject));
    const packMails = await parsedMail(m => m.to.includes(email) && /Pack Is Ready/i.test(m.subject));
    const packAtt = packMails[0] && packMails[0].attachments.find(a => a.filename === 'order-flow-mastery.zip');
    ok(confMails.length === 1 && !/Customer ID/i.test(confMails[0].text)
      && !/72 hours/i.test(confMails[0].text)
      && ord.d.subscriptionStatus === 'active' && ord.d.subscriptionActive === true && !!ord.d.activatedAt,
      'Order confirmation email delivered immediately with active status and zero automatic 72h delay or Customer ID prompts');
    ok(autoPendMails.length === 0,
      'Automatic subscriptionPending email does NOT fire when automatic 72h waiting period is disabled');
    ok(packMails.length === 1 && !!packAtt && Buffer.compare(packAtt.content, fixtureBuf) === 0 && !/Customer ID/i.test(packMails[0].text),
      'Pack Ready email delivered immediately after payment with valid order-flow-mastery.zip attachment and zero Customer ID prompts');

    // Manual Admin Panel delay notification remains available without activating or modifying any subscription
    const manualDelayEmail = await J('/api/admin/invitations/send', {
      template: 'subscriptionPending',
      mode: 'single',
      email: 'manual-delay@example.com',
    }, 'adm_mail_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes('manual-delay@example.com') && /Subscription Pending Activation/i.test(m.subject))).length >= 1);
    const regManualMails = await parsedMail(m => m.to.includes('manual-delay@example.com') && /Subscription Pending Activation/i.test(m.subject));
    ok(manualDelayEmail.s === 200 && manualDelayEmail.d.ok && regManualMails.length === 1,
      'Admin Panel manual customer delay email functionality remains available on demand');

    // 3. Download triggers completion email & updates downloaded_at without o.ts
    const dlRes = await fetch(B + '/download/' + ord.d.token + '/order-flow-mastery');
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Download Completed/i.test(m.subject))).length >= 1);
    const compMails = await parsedMail(m => m.to.includes(email) && /Download Completed/i.test(m.subject));
    const stored = readStore().orders.find(o => o.session_id === sid);
    ok(dlRes.status === 200 && Buffer.compare(dlBuf, fixtureBuf) === 0 && !!stored.downloaded_at && !stored.ts && !!stored.activatedAt && compMails.length === 1,
      'Download delivers ZIP, marks downloaded_at cleanly, creates no ts object, and sends Download Completed email');

    // 4. Deliverability checks: sender identity, Reply-To, Message-ID domain, MIME headers, plain-text, and template fidelity
    const mailerMod = require(path.join(twsDir, 'tws-emails', 'mailer.js'));
    const sharedMod = require(path.join(twsDir, 'tws-emails', 'templates', '_shared.js'));
    const cm = confMails[0];
    const fromAddr = cm && cm.from && cm.from.value && cm.from.value[0];
    const replyAddr = cm && cm.replyTo && cm.replyTo.value && cm.replyTo.value[0];
    ok(!!fromAddr && fromAddr.name === 'Trader WorkStation' && fromAddr.address === 'store@example.com'
      && !!replyAddr && replyAddr.address === 'traderworkstation.com@gmail.com'
      && /@example\.com>$/i.test(cm.messageId)
      && cm.headers.get('auto-submitted') === 'auto-generated'
      && cm.headers.get('x-auto-response-suppress') === 'OOF, AutoReply'
      && !!cm.headers.get('x-entity-ref-id')
      && cm.html.length > 200 && cm.text.length > 50,
      'Delivered emails include consistent From, Reply-To, aligned Message-ID, MIME deliverability headers, and HTML+plain-text parts');

    // Verify all 12 templates preserve branded HTML structure, non-empty plain-text, and default https://traderworkstation.com URLs
    const origPub = process.env.PUBLIC_SITE_URL;
    const origBase = process.env.BASE_URL;
    try {
      delete process.env.PUBLIC_SITE_URL;
      process.env.BASE_URL = 'https://backend-api-tws-twva.onrender.com';
      const tplChecks = twsEmails.NAMES.map(tplName => {
        const rendered = twsEmails.render(tplName, {
          user: { name: 'Alex Trader', email },
          order: {
            id: 'TWS-AUDIT-1',
            session_id: 'cs_audit_1',
            product_id: 'order-flow-mastery',
            product_name: 'Institutional Order Flow Mastery',
            amount_total: 4900,
            download_token: 'tok_audit_1',
            created_at: new Date().toISOString(),
            activated_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
            quantity: 1
          },
          extra: {
            joinUrl: 'https://traderworkstation.com/live.html',
            sessionTitle: 'Live NY Session',
            when: 'Tue, Dec 22, 6:31 AM CST',
            reason: 'Verification check'
          }
        });
        return {
          tplName,
          hasBrand: rendered.html.includes('TRADER WORKSTATION')
            && rendered.html.includes(sharedMod.COLORS.page)
            && rendered.html.includes(sharedMod.COLORS.shell)
            && rendered.html.includes('Need assistance?'),
          hasText: typeof rendered.text === 'string' && rendered.text.trim().length > 30 && !/<[a-z]+[\s>]/i.test(rendered.text),
          safeUrls: !/\.onrender\.com|trycloudflare\.com|localhost/i.test(rendered.html) && rendered.html.includes('https://traderworkstation.com')
        };
      });
      ok(tplChecks.length === 12 && tplChecks.every(c => c.hasBrand && c.hasText && c.safeUrls),
        'All 12 email templates preserve existing dark-card visual design, readable plain text, and https://traderworkstation.com links');

      ok(mailerMod.resolvePublicSiteUrl({ PUBLIC_SITE_URL: 'https://demo.trycloudflare.com' }) === 'https://traderworkstation.com'
        && mailerMod.resolvePublicSiteUrl({ PUBLIC_SITE_URL: 'https://backend-api-tws-twva.onrender.com' }) === 'https://traderworkstation.com'
        && mailerMod.resolvePublicSiteUrl({ PUBLIC_SITE_URL: 'https://traderworkstation.com/' }) === 'https://traderworkstation.com',
        'resolvePublicSiteUrl filters temporary/onrender preview hosts and defaults to https://traderworkstation.com');
    } finally {
      if (origPub !== undefined) process.env.PUBLIC_SITE_URL = origPub; else delete process.env.PUBLIC_SITE_URL;
      if (origBase !== undefined) process.env.BASE_URL = origBase; else delete process.env.BASE_URL;
    }

    // Verify mailer auto-generates plain text when HTML-only is sent and redacts secrets cleanly
    const prevSecret = process.env.SMTP_PASS;
    process.env.SMTP_PASS = 'super_secret_smtp_pw_123';
    try {
      const redacted = mailerMod.redactSecret('SMTP auth failed using super_secret_smtp_pw_123');
      ok(!redacted.includes('super_secret_smtp_pw_123') && redacted.includes('[redacted]'),
        'redactSecret scrubs SMTP/webhook credentials before error logging');
    } finally {
      if (prevSecret !== undefined) process.env.SMTP_PASS = prevSecret; else delete process.env.SMTP_PASS;
    }
    const htmlOnlyEmail = 'htmlonly@example.com';
    const htmlOnlyRes = await mailerMod.sendMail({
      to: htmlOnlyEmail,
      subject: 'HTML Only Fallback Check',
      html: '<html><body><h1>Hello Trader</h1><p>Open <a href="https://traderworkstation.com/dashboard.html">Dashboard</a>.</p></body></html>'
    });
    await waitFor(async () => (await parsedMail(m => m.to.includes(htmlOnlyEmail))).length >= 1);
    const htmlOnlyParsed = await parsedMail(m => m.to.includes(htmlOnlyEmail));
    ok(htmlOnlyRes && Array.isArray(htmlOnlyRes.accepted) && htmlOnlyRes.accepted.includes(htmlOnlyEmail)
      && htmlOnlyParsed.length === 1 && htmlOnlyParsed[0].text.includes('Hello Trader') && htmlOnlyParsed[0].text.includes('https://traderworkstation.com/dashboard.html'),
      'mailer.sendMail automatically generates readable plain-text alternative when caller omits text');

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
