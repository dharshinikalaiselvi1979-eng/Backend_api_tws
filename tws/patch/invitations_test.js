'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-inv-'));
const sent = [];
const smtp = new SMTPServer({
  disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    let raw = '';
    stream.on('data', (c) => (raw += c.toString('utf8')));
    stream.on('end', () => {
      sent.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: raw.replace(/=\r?\n/g, '') });
      cb();
    });
  },
});

async function run() {
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');
  process.env.ENV_FILE = mockEnv;
  process.env.STRIPE_SECRET_KEY = 'sk_test_inv';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_inv';
  process.env.STRIPE_CATALOG = 'off';
  process.env.YOUTUBE_AUTO_POLL = 'off';
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.DL_DIR = path.join(tmp, 'dl');
  process.env.ADMIN_TOKEN = 'adm_inv_1';
  process.env.NATHAN_TOKEN = 'nath_inv_1';
  process.env.PUBLIC_SITE_URL = 'https://store.traderworkstation.example';
  process.env.BASE_URL = 'https://expired-quick-tunnel.trycloudflare.com';
  process.env.SITE_URL = 'http://localhost:3000';
  process.env.SUPPORT_EMAIL = 'support@traderworkstation.example';
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.server.address().port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'personal-gmail@gmail.com';
  process.env.MAIL_FROM = 'Trader WorkStation <hello@traderworkstation.example>';
  process.env.DRY_RUN = 'false';

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const admAuth = { Authorization: 'Bearer adm_inv_1', 'Content-Type': 'application/json' };
  const nathAuth = { Authorization: 'Bearer nath_inv_1', 'Content-Type': 'application/json' };

  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    // Seed store.json users/orders/registrations via public endpoints or direct API
    const storePath = path.join(tmp, 'data', 'store.json');
    const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    store.users.push(
      { id: 501, googleId: 'g1', email: 'buyer1@example.com', name: 'Buyer One', created_at: new Date().toISOString() },
      { id: 502, googleId: 'g2', email: 'buyer2@example.com', name: 'Buyer Two', created_at: new Date().toISOString() }
    );
    store.orders.push({
      id: 601, session_id: 'cs_seed_1', status: 'paid', email: 'buyer1@example.com', customer_name: 'Buyer One',
      amount: 3500, items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1 }],
      created_at: new Date().toISOString(), paid_at: new Date().toISOString(),
    });
    store.sessions.push({ id: 701, title: 'Live Q&A Session', start: new Date(Date.now() + 864e5).toISOString(), tz: 'UTC', cancelled: false });
    store.inbox.push({ id: 801, kind: 'live', name: 'Reg User', email: 'reg1@example.com', message: 'join', sessionId: 701, created_at: new Date().toISOString() });
    fs.writeFileSync(storePath, JSON.stringify(store));
    // Re-read app? store is in-memory in server.js, so let's seed via live HTTP endpoints instead!
  } catch (e) {}

  // Reset cleanly: seed registrant via POST /api/inbox and check both dashboards
  await srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'data'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'dl'), { recursive: true });

  // Seed store.json BEFORE requiring server (already required in Node cache, so use live HTTP endpoints)
  const srv2 = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv2.once('listening', r));
  const B2 = 'http://127.0.0.1:' + srv2.address().port;

  try {
    // Unauthorized rejected
    const unauth = await fetch(B2 + '/api/admin/invitations');
    ok(unauth.status === 401, 'Invitations endpoint requires auth');

    // Accessible by both Admin token and Nathan token
    const dAdm = await fetch(B2 + '/api/admin/invitations', { headers: admAuth }).then((r) => r.json());
    const dNath = await fetch(B2 + '/api/admin/invitations', { headers: nathAuth }).then((r) => r.json());
    ok(Array.isArray(dAdm.templates) && dAdm.templates.length === 14, 'All 14 active template cards registered in admin');
    ok(Array.isArray(dNath.templates) && dNath.templates.length === 14, 'All 14 active template cards accessible to Nathan role');
    const subPendTpl = dAdm.templates.find((t) => t.id === 'subscriptionPending');
    const subActTpl = dAdm.templates.find((t) => t.id === 'subscriptionActivated');
    ok(subPendTpl && subPendTpl.title === 'Subscription Pending Activation' && subPendTpl.kind === 'Notification'
      && subActTpl && subActTpl.title === 'Subscription Activated' && subActTpl.kind === 'Notification',
    'subscriptionPending and subscriptionActivated registered as Notification templates in Admin & Nathan Invitations');
    ok(dAdm.publicSiteUrl === 'https://store.traderworkstation.example', 'Uses PUBLIC_SITE_URL and ignores tunnel/localhost');

    // Preview every template: zero localhost, zero trycloudflare, zero personal gmail, zero sample order/device data, and zero paid download links
    let cleanPreviews = true;
    for (const tpl of dAdm.templates) {
      const prev = await fetch(B2 + '/api/admin/invitations/preview?template=' + encodeURIComponent(tpl.id), { headers: admAuth }).then((r) => r.json());
      const blob = (prev.html || '') + '\n' + (prev.text || '');
      if (/localhost|127\.0\.0\.1|trycloudflare\.com|personal-gmail@gmail\.com|dharshinikalaiselvi1979/i.test(blob)) {
        cleanPreviews = false;
        console.error('Leak in preview:', tpl.id);
      }
      if (/TWS-1042|\$49\.00|Institutional Order Flow Mastery|pi_sample_1042|re_sample_1042|Chrome on Windows|activate\.html|\/download\//i.test(blob)) {
        cleanPreviews = false;
        console.error('Sample data or paid file link leaked in preview:', tpl.id);
      }
      if (tpl.id === 'welcome' && !blob.includes('https://store.traderworkstation.example')) {
        cleanPreviews = false;
        console.error('Missing PUBLIC_SITE_URL in welcome preview');
      }
      if (tpl.id === 'subscriptionPending') {
        if (!/72 hours/i.test(blob) || !/not counted/i.test(blob) || !/Customer name/i.test(blob) || !/Product name/i.test(blob) || !/Payment status/i.test(blob) || !/Scheduled activation/i.test(blob) || !/Subscription duration/i.test(blob) || !/Expected expiry date/i.test(blob)) {
          cleanPreviews = false;
          console.error('Missing required fields in subscriptionPending preview:', blob);
        }
      }
      if (tpl.id === 'subscriptionActivated') {
        if (!/now active/i.test(blob) || !/Customer name/i.test(blob) || !/Product name/i.test(blob) || !/Activation date/i.test(blob) || !/Subscription duration/i.test(blob) || !/Expiry date/i.test(blob) || !/access/i.test(blob)) {
          cleanPreviews = false;
          console.error('Missing required fields in subscriptionActivated preview:', blob);
        }
      }
      if (tpl.id === 'liveSession-day' || tpl.id === 'liveSession-soon') {
        const fullPrev = (prev.subject || '') + '\n' + blob;
        if (!/US: .*(CST|CDT)/i.test(fullPrev) || !/India: .*IST/i.test(fullPrev) || /\bUTC\b/i.test(fullPrev)) {
          cleanPreviews = false;
          console.error('Missing dual US/India timezone or leaked UTC in preview:', tpl.id, fullPrev);
        }
      }
    }
    ok(cleanPreviews, 'All 12 previews use PUBLIC_SITE_URL with zero localhost/UTC/sample-order/paid-link leaks and show US Central + India time');

    // Single send + duplicate block + explicit resend
    const send1 = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'invitee@example.com' }),
    }).then((r) => r.json());
    ok(send1.ok && send1.results[0].status === 'sent' && sent.length === 1, 'Single invitation send succeeded and delivered SMTP');
    ok(send1.history.some((h) => h.template === 'welcome' && h.recipient === 'invitee@example.com' && h.status === 'sent' && h.date), 'Sent send logged to sent-log history with date, template, recipient, status');

    const dup = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: nathAuth,
      body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'invitee@example.com' }),
    }).then((r) => r.json());
    ok(dup.ok && dup.results[0].status === 'skipped' && sent.length === 1, 'Duplicate send prevented unless admin chooses resend');

    const resend = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: nathAuth,
      body: JSON.stringify({ template: 'welcome', mode: 'single', email: 'invitee@example.com', forceResend: true }),
    }).then((r) => r.json());
    ok(resend.ok && resend.results[0].status === 'sent' && sent.length === 2, 'Explicit forceResend sends cleanly from Nathan dashboard');

    // Segment send check (registrants of a live session)
    await fetch(B2 + '/api/admin/sessions', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ title: 'Segment QA Session', start: new Date(Date.now() + 864e5).toISOString(), durationMin: 60, tz: 'UTC' }),
    });
    await fetch(B2 + '/api/inbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'live', name: 'Seg Trader', email: 'seg@example.com', message: 'hi' }),
    });
    const dSeg = await fetch(B2 + '/api/admin/invitations', { headers: admAuth }).then((r) => r.json());
    const regSeg = dSeg.segments.find((s) => s.id.startsWith('registrants:') && s.label.includes('Segment QA Session'));
    const segSend = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'liveSession-day', mode: 'segment', segment: regSeg && regSeg.id }),
    }).then((r) => r.json());
    const segDelivered = sent.some((m) => m.to.includes('seg@example.com') && /Today: your live session/i.test(m.raw) && /US: .*(CST|CDT)/i.test(m.raw) && /India: .*IST/i.test(m.raw) && !/\bUTC\b/.test(m.raw));
    if (!regSeg || !segSend.ok || !segDelivered) console.log('DEBUG SEG:', { regSeg, segSend, sentToSeg: sent.filter((m) => m.to.includes('seg@example.com')) });
    ok(Boolean(regSeg) && segSend.ok && segSend.results.length === 1 && segSend.results[0].recipient === 'seg@example.com' && segSend.results[0].status === 'sent' && segDelivered, 'Segment send delivers liveSession-day with US Central + India time and no UTC');

    // Dry-run status check
    process.env.DRY_RUN = 'true';
    const dryRes = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'orderCompleted', mode: 'single', email: 'dry@example.com' }),
    }).then((r) => r.json());
    ok(dryRes.results[0].status === 'dry-run' && dryRes.history.some((h) => h.recipient === 'dry@example.com' && h.status === 'dry-run'), 'Dry-run send logs dry-run status in History');

    // "All users" restriction + separate emails + daily quota reporting + invalid timezone preview safety
    const prevTz = process.env.SESSION_TIMEZONE;
    process.env.SESSION_TIMEZONE = 'Invalid/Zone_Test';
    const tzPrev = await fetch(B2 + '/api/admin/invitations/preview?template=liveSession-day', { headers: admAuth });
    ok(tzPrev.status === 200, 'Live session preview safely falls back if SESSION_TIMEZONE is invalid');
    if (prevTz === undefined) delete process.env.SESSION_TIMEZONE; else process.env.SESSION_TIMEZONE = prevTz;

    for (const nonSafe of ['signedIn', 'orderPlaced', 'paymentReceived', 'subscriptionPending', 'subscriptionActivated', 'paymentFailed', 'packSent', 'orderCompleted', 'refundVerified', 'refundIssued', 'refundNotVerified']) {
      const rAll = await fetch(B2 + '/api/admin/invitations/send', {
        method: 'POST',
        headers: admAuth,
        body: JSON.stringify({ template: nonSafe, mode: 'all_users' }),
      });
      ok(rAll.status === 400, 'All users requires SEND ALL confirmation phrase for: ' + nonSafe);
    }

    // Verify All users (5 users): separate individual webhook calls, recipient-only order isolation (zero cross-customer/sample/paid leaks), & Gmail 100/day quota stop
    const { spawn } = require('child_process');
    const bulkTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-inv-bulk-'));
    const bulkData = path.join(bulkTmp, 'data');
    fs.mkdirSync(bulkData, { recursive: true });
    fs.writeFileSync(path.join(bulkTmp, '.env.mock'), '');
    fs.writeFileSync(path.join(bulkData, 'store.json'), JSON.stringify({
      users: [
        { id: 1, email: 'u1@example.com', name: 'User One', created_at: '2026-10-01T12:00:00.000Z' },
        { id: 2, email: 'u2@example.com', name: 'User Two', created_at: '2026-10-02T12:00:00.000Z' },
        { id: 3, email: 'u3@example.com', name: 'User Three', created_at: '2026-10-03T12:00:00.000Z' },
        { id: 4, email: 'u4@example.com', name: 'User Four', created_at: '2026-10-04T12:00:00.000Z' },
        { id: 5, email: 'u5@example.com', name: 'User Five', created_at: '2026-10-05T12:00:00.000Z' },
      ],
      orders: [
        {
          id: 101,
          session_id: 'cs_u1_only_101',
          email: 'u1@example.com',
          customer_name: 'User One',
          amount: 9900,
          status: 'paid',
          token: 'tok_u1_only_secret',
          items: [{ id: 'vwap-pro', name: 'VWAP Pro', quantity: 1 }],
          created_at: '2026-12-01T10:00:00.000Z',
          paid_at: '2026-12-01T10:05:00.000Z',
        },
      ],
      reviews: [], codes: [], posts: [], strategies: [], inbox: [], outbox: [], sessions: [], registrations: [], logins: [],
    }));
    const bulkWebhooks = [];
    let whQuotaCalls = 0;
    let simulateQuotaAt = 0;
    const quotaHook = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        whQuotaCalls++;
        const payload = JSON.parse(body || '{}');
        bulkWebhooks.push(payload);
        if (simulateQuotaAt > 0 && whQuotaCalls >= simulateQuotaAt) {
          res.statusCode = 200;
          return res.end('Error: Service invoked too many times for one day: email.');
        }
        res.statusCode = 200;
        res.end('ok');
      });
    });
    await new Promise((r) => quotaHook.listen(0, '127.0.0.1', r));
    const bulkPort = 3494;
    const bulkEnv = Object.assign({}, process.env, {
      ENV_FILE: path.join(bulkTmp, '.env.mock'),
      PORT: String(bulkPort),
      STORAGE_MODE: 'json',
      DATA_DIR: bulkData,
      DL_DIR: path.join(bulkTmp, 'dl'),
      EMAIL_LOG_FILE: path.join(bulkTmp, 'sent-log.json'),
      ADMIN_TOKEN: 'adm_bulk_1',
      NATHAN_TOKEN: 'nath_bulk_1',
      STRIPE_SECRET_KEY: 'sk_test_bulk',
      STRIPE_WEBHOOK_SECRET: 'whsec_bulk',
      STRIPE_CATALOG: 'off',
      YOUTUBE_AUTO_POLL: 'off',
      ASSISTANT: 'off',
      DRY_RUN: 'false',
      MAIL_WEBHOOK_URL: 'http://127.0.0.1:' + quotaHook.address().port + '/exec',
      MAIL_WEBHOOK_SECRET: 'wh_bulk_secret',
      PUBLIC_SITE_URL: 'https://store.traderworkstation.example',
    });
    delete bulkEnv.SUPPORT_EMAIL;
    delete bulkEnv.MAIL_REPLY_TO;
    const bulkChild = spawn(process.execPath, [path.join(twsDir, 'server.js')], {
      env: bulkEnv,
      cwd: twsDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let bulkLogs = '';
    bulkChild.stdout.on('data', (c) => { bulkLogs += c.toString('utf8'); });
    bulkChild.stderr.on('data', (c) => { bulkLogs += c.toString('utf8'); });
    try {
      const bulkBase = 'http://127.0.0.1:' + bulkPort;
      for (let i = 0; i < 60; i++) {
        try { const hz = await fetch(bulkBase + '/healthz'); if (hz.ok) break; } catch {}
        await new Promise((r) => setTimeout(r, 150));
      }
      ok(bulkLogs.includes('/admin.html') && !bulkLogs.includes('adm_bulk_1') && !bulkLogs.includes('nath_bulk_1'),
        'Server startup logs do not print Admin or Nathan tokens');

      const bulkMeta = await fetch(bulkBase + '/api/admin/invitations', { headers: { Authorization: 'Bearer adm_bulk_1' } }).then((r) => r.json());
      const welcomeTpl = bulkMeta.templates.find((t) => t.id === 'welcome');
      const signTpl = bulkMeta.templates.find((t) => t.id === 'signedIn');
      const orderTpl = bulkMeta.templates.find((t) => t.id === 'orderPlaced');
      ok(bulkMeta.allUsersCount === 5
        && bulkMeta.templates.every((t) => t.allowAllUsers === true)
        && welcomeTpl.requiresTypedConfirm === false
        && signTpl.requiresTypedConfirm === true
        && orderTpl.requiresTypedConfirm === true,
      'Invitations metadata reports allUsersCount=5, allows All users on every card, and marks every non-welcome/non-live card as SEND ALL protected');

      // 1) Privacy & accuracy check: send packSent AND orderPlaced to All users with SEND ALL
      const packAllOk = await fetch(bulkBase + '/api/admin/invitations/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm_bulk_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ template: 'packSent', mode: 'all_users', confirmPhrase: 'SEND ALL' }),
      }).then((r) => r.json());
      const ordAllOk = await fetch(bulkBase + '/api/admin/invitations/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm_bulk_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ template: 'orderPlaced', mode: 'all_users', confirmPhrase: 'SEND ALL' }),
      }).then((r) => r.json());
      const mailU1Pack = bulkWebhooks.find((w) => w.to === 'u1@example.com' && /Product Pack Is Ready/i.test(w.subject));
      const mailU1Ord = bulkWebhooks.find((w) => w.to === 'u1@example.com' && /Order Has Been Received/i.test(w.subject));
      const nonBuyerMails = bulkWebhooks.filter((w) => w.to !== 'u1@example.com');
      const u1PackBody = (mailU1Pack && (mailU1Pack.html + '\n' + mailU1Pack.text)) || '';
      const u1OrdBody = (mailU1Ord && (mailU1Ord.html + '\n' + mailU1Ord.text)) || '';
      const nonBuyerIsolated = nonBuyerMails.length === 8 && nonBuyerMails.every((m) => {
        const b = (m.html || '') + '\n' + (m.text || '');
        return !/TWS-101|\$99\.00|VWAP Pro|cs_u1_only_101|tok_u1_only_secret|TWS-1042|\$49\.00|activate\.html|\/download\//i.test(b)
          && Array.isArray(m.attachments) && m.attachments.length === 0
          && m.replyTo === 'traderworkstation.com@gmail.com'
          && b.includes('traderworkstation.com@gmail.com');
      });
      ok(packAllOk.ok && ordAllOk.ok
        && packAllOk.summary.sent === 5 && ordAllOk.summary.sent === 5
        && mailU1Pack && u1PackBody.includes('#TWS-101') && u1PackBody.includes('VWAP Pro') && u1PackBody.includes('cs_u1_only_101')
        && mailU1Ord && u1OrdBody.includes('#TWS-101') && u1OrdBody.includes('$99.00') && u1OrdBody.includes('cs_u1_only_101')
        && mailU1Ord.replyTo === 'traderworkstation.com@gmail.com'
        && Array.isArray(mailU1Pack.attachments) && mailU1Pack.attachments.length === 0
        && nonBuyerIsolated,
      'Buyer order emails show exact amount ($99.00) and download/order link with traderworkstation.com@gmail.com support; non-buyers never see them');

      // 2) Quota stop check on welcome All users
      whQuotaCalls = 0;
      simulateQuotaAt = 3;
      bulkWebhooks.length = 0;
      const bulkRes = await fetch(bulkBase + '/api/admin/invitations/send', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm_bulk_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ template: 'welcome', mode: 'all_users' }),
      }).then((r) => r.json());
      ok(bulkRes.ok
        && bulkRes.summary.sent === 2
        && bulkRes.summary.failed === 3
        && bulkRes.summary.dailyLimitReached === true
        && bulkRes.notSent.length === 3
        && bulkWebhooks.length === 4
        && bulkWebhooks.every((w) => w.to && !w.to.includes(',')),
      'All users sends 1 individual email per person, stops on Gmail daily quota error, and reports sent/failed/notSent');
    } finally {
      bulkChild.kill();
      await new Promise((r) => quotaHook.close(r));
      fs.rmSync(bulkTmp, { recursive: true, force: true });
    }

    // Manual live reminder + cancellation + registration show US Central (CST/CDT) + India (IST) and zero UTC
    process.env.DRY_RUN = 'false';
    const dSessBefore = await fetch(B2 + '/api/admin/sessions', { headers: admAuth }).then((r) => r.json());
    const segSess = dSessBefore.items.find((x) => x.title === 'Segment QA Session');
    await fetch(B2 + '/api/admin/sessions', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ id: segSess.id, title: 'Dual TZ Manual Reminder', start: '2026-12-22T12:31:00.000Z', durationMin: 60, tz: 'UTC', joinUrl: 'https://zoom.us/j/manual-dual-tz' }),
    });
    const sentBeforeManual = sent.length;
    const manRem = await fetch(B2 + '/api/admin/sessions', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ action: 'remind', id: segSess.id }),
    }).then((r) => r.json());
    const manMail = sent.slice(sentBeforeManual).find((m) => m.to.includes('seg@example.com'));
    ok(manRem.ok && manMail
      && manMail.raw.includes('US: Tue, Dec 22, 6:31 AM CST')
      && manMail.raw.includes('India: Tue, Dec 22, 6:01 PM IST')
      && manMail.raw.includes('https://zoom.us/j/manual-dual-tz')
      && !/\bUTC\b/.test(manMail.raw),
    'Manual reminder email shows US Central + India time, Admin joinUrl, and zero UTC');

    // Invitations Send liveSession-soon shows US Central + India time and no UTC
    await fetch(B2 + '/api/admin/sessions', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ title: 'Future 30m Dual TZ', start: '2027-07-15T12:31:00.000Z', durationMin: 60, tz: 'UTC', joinUrl: 'https://zoom.us/j/dst-future' }),
    });
    const sentBeforeSoon = sent.length;
    const soonSend = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'liveSession-soon', mode: 'single', email: 'soon-dual@example.com' }),
    }).then((r) => r.json());
    const soonMail = sent.slice(sentBeforeSoon).find((m) => m.to.includes('soon-dual@example.com'));
    ok(soonSend.ok && soonMail
      && /US: .*(CST|CDT)/i.test(soonMail.raw)
      && /India: .*IST/i.test(soonMail.raw)
      && !/\bUTC\b/.test(soonMail.raw),
    'Invitations Send liveSession-soon shows US Central + India time and zero UTC');

    // Automatic day-of and 30-min reminders use Admin joinUrl, never localhost, show US Central + India time (with DST), and fall back to PUBLIC_SITE_URL + /live.html
    const twsEmailsMod = require(path.join(twsDir, 'tws-emails'));
    const prevBaseUrl = process.env.BASE_URL;
    const prevLiveJoin = process.env.LIVE_JOIN_URL;
    const prevPubUrl = process.env.PUBLIC_SITE_URL;
    const prevDayHour = process.env.DAY_OF_REMINDER_HOUR;
    const prevDry = process.env.DRY_RUN;
    const prevEmailLog = process.env.EMAIL_LOG_FILE;
    process.env.EMAIL_LOG_FILE = path.join(tmp, 'rem-sent-log.json');
    process.env.DRY_RUN = 'false';
    process.env.BASE_URL = 'http://localhost:3000';
    process.env.PUBLIC_SITE_URL = 'https://store.traderworkstation.example';
    delete process.env.LIVE_JOIN_URL;
    process.env.DAY_OF_REMINDER_HOUR = '0';
    const fixedNow = new Date('2026-12-22T12:11:00.000Z');
    const mockDb = {
      sessions: [
        { id: 901, title: 'Admin Link Session', start: '2026-12-22T12:31:00.000Z', tz: 'UTC', joinUrl: 'https://zoom.us/j/tws-admin-room', cancelled: false },
        { id: 902, title: 'Fallback Public Session', start: '2026-12-22T14:30:00.000Z', tz: 'UTC', joinUrl: '', cancelled: false },
        { id: 903, title: 'Blocked Dev Link Session', start: '2026-12-22T15:30:00.000Z', tz: 'UTC', joinUrl: 'http://localhost:3000/secret', cancelled: false },
      ],
      inbox: [
        { kind: 'live', sessionId: 901, name: 'Member A', email: 'm901@example.com' },
        { kind: 'live', sessionId: 902, name: 'Member B', email: 'm902@example.com' },
        { kind: 'live', sessionId: 903, name: 'Member C', email: 'm903@example.com' },
      ],
    };
    const sentBeforeRem = sent.length;
    twsEmailsMod.setDbProvider(() => mockDb);
    try {
      const dstCheck = twsEmailsMod.formatDualSessionTimes('2026-07-15T12:31:00.000Z');
      ok(dstCheck.us === 'Wed, Jul 15, 7:31 AM CDT' && dstCheck.india === 'Wed, Jul 15, 6:01 PM IST',
        'formatDualSessionTimes handles US Central Daylight Time (CDT) and India Standard Time (IST)');
      const upList = await twsEmailsMod.getUpcomingSessions();
      const s901 = upList.find((x) => x.id === '901');
      const s902 = upList.find((x) => x.id === '902');
      const s903 = upList.find((x) => x.id === '903');
      ok(s901 && s901.joinUrl === 'https://zoom.us/j/tws-admin-room'
        && s902 && s902.joinUrl === 'https://store.traderworkstation.example/live.html'
        && s903 && s903.joinUrl === 'https://store.traderworkstation.example/live.html',
      'getUpcomingSessions uses Admin joinUrl, falls back to PUBLIC_SITE_URL + /live.html, and never returns localhost');
      await twsEmailsMod.runRemindersOnce(fixedNow);
      const remSent = sent.slice(sentBeforeRem);
      const r901 = remSent.find((m) => m.to.includes('m901@example.com'));
      const r902 = remSent.find((m) => m.to.includes('m902@example.com'));
      const r903 = remSent.find((m) => m.to.includes('m903@example.com'));
      ok(r901 && r901.raw.includes('https://zoom.us/j/tws-admin-room')
        && r901.raw.includes('US: Tue, Dec 22, 6:31 AM CST') && r901.raw.includes('India: Tue, Dec 22, 6:01 PM IST') && !/\bUTC\b/.test(r901.raw)
        && r902 && r902.raw.includes('https://store.traderworkstation.example/live.html') && !/localhost/i.test(r902.raw)
        && /US: .*CST/i.test(r902.raw) && /India: .*IST/i.test(r902.raw) && !/\bUTC\b/.test(r902.raw)
        && r903 && r903.raw.includes('https://store.traderworkstation.example/live.html') && !/localhost/i.test(r903.raw)
        && /US: .*CST/i.test(r903.raw) && /India: .*IST/i.test(r903.raw) && !/\bUTC\b/.test(r903.raw),
      'Automatic day-of and 30-minute reminders deliver Admin joinUrl or PUBLIC_SITE_URL + /live.html with US Central + India time and no localhost/UTC');
    } finally {
      process.env.BASE_URL = prevBaseUrl;
      if (prevLiveJoin !== undefined) process.env.LIVE_JOIN_URL = prevLiveJoin;
      process.env.PUBLIC_SITE_URL = prevPubUrl;
      if (prevDayHour === undefined) delete process.env.DAY_OF_REMINDER_HOUR; else process.env.DAY_OF_REMINDER_HOUR = prevDayHour;
      process.env.DRY_RUN = prevDry;
      if (prevEmailLog === undefined) delete process.env.EMAIL_LOG_FILE; else process.env.EMAIL_LOG_FILE = prevEmailLog;
    }

    // Failed send status check (unreachable SMTP port) + verify manual test send does NOT activate pending subscriptions
    const preSubOrdersCount = app._db.orders.length;
    app._db.orders.push({
      id: 9901,
      session_id: 'cs_pending_test_9901',
      status: 'paid',
      email: 'pending-test@example.com',
      customer_name: 'Pending Test Buyer',
      amount: 4900,
      items: [{ id: 'technical-analysis-blueprint', name: 'Technical Analysis Blueprint', quantity: 1, durationMonths: 1, scheduledActivationAt: '2027-02-01T12:00:00.000Z', subscriptionFromDate: '2027-02-01T12:00:00.000Z', subscriptionToDate: '2027-03-01T12:00:00.000Z', activatedAt: null }],
      created_at: '2027-01-29T12:00:00.000Z',
      paid_at: '2027-01-29T12:00:00.000Z',
      scheduledActivationAt: '2027-02-01T12:00:00.000Z',
      subscriptionFromDate: '2027-02-01T12:00:00.000Z',
      subscriptionToDate: '2027-03-01T12:00:00.000Z',
      activatedAt: null,
    });
    process.env.DRY_RUN = 'false';
    const actTestSend = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'subscriptionActivated', mode: 'single', email: 'pending-test@example.com' }),
    }).then((r) => r.json());
    const ord9901 = app._db.orders.find((o) => o.id === 9901);
    ok(actTestSend.ok && actTestSend.results[0].status === 'sent' && ord9901 && ord9901.activatedAt === null && ord9901.items[0].activatedAt === null,
      'Manual test send of subscriptionActivated succeeds without activating or modifying pending subscription');
    app._db.orders.splice(preSubOrdersCount);

    const smtpPort = Number(process.env.SMTP_PORT);
    await new Promise((r) => smtp.close(r));
    const failRes = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'signedIn', mode: 'single', email: 'fail@example.com' }),
    }).then((r) => r.json());
    ok(failRes.results[0].status === 'failed' && failRes.summary && failRes.summary.failed === 1 && Array.isArray(failRes.notSent) && failRes.notSent.length === 1 && failRes.history.some((h) => h.recipient === 'fail@example.com' && h.status === 'failed'), 'Failed delivery logs failed status, summary, and notSent cleanly without crashing');
    void smtpPort;

    // UI + 375px responsive checks
    const admJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const admCss = fs.readFileSync(path.join(twsDir, 'public', 'admin.css'), 'utf8');
    const nathHtml = fs.readFileSync(path.join(twsDir, 'public', 'nathan.html'), 'utf8');
    ok(admJs.includes('Invitations & Reminders') && admJs.includes('Preview') && admJs.includes('Send now') && admJs.includes('Send History') && admJs.includes('All users (') && admJs.includes('openInvPopup') && admJs.includes('Retry'), 'admin.js implements Invitations & Reminders popups, Preview, All users target, Send confirm, History, and Retry');
    ok(nathHtml.includes("TWS_ROLE = 'nathan'") && nathHtml.includes('/admin.js'), 'nathan.html shares admin.js cleanly');
    ok(admCss.includes('.inv-grid') && admCss.includes('480px'), 'admin.css handles 375px responsive card grid');

    console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
    process.exitCode = fail > 0 ? 1 : 0;
  } finally {
    await new Promise((r) => srv2.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(fail > 0 ? 1 : 0);
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
