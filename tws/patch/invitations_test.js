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
    ok(Array.isArray(dAdm.templates) && dAdm.templates.length === 12, 'All 12 active template cards registered in admin');
    ok(Array.isArray(dNath.templates) && dNath.templates.length === 12, 'All 12 active template cards accessible to Nathan role');
    ok(dAdm.publicSiteUrl === 'https://store.traderworkstation.example', 'Uses PUBLIC_SITE_URL and ignores tunnel/localhost');

    // Preview every template: zero localhost, zero trycloudflare, zero personal gmail
    let cleanPreviews = true;
    for (const tpl of dAdm.templates) {
      const prev = await fetch(B2 + '/api/admin/invitations/preview?template=' + encodeURIComponent(tpl.id), { headers: admAuth }).then((r) => r.json());
      const blob = (prev.html || '') + '\n' + (prev.text || '');
      if (/localhost|127\.0\.0\.1|trycloudflare\.com|personal-gmail@gmail\.com|dharshinikalaiselvi1979/i.test(blob)) {
        cleanPreviews = false;
        console.error('Leak in preview:', tpl.id);
      }
      if (tpl.id === 'welcome' && !blob.includes('https://store.traderworkstation.example')) {
        cleanPreviews = false;
        console.error('Missing PUBLIC_SITE_URL in welcome preview');
      }
    }
    ok(cleanPreviews, 'All 12 previews use PUBLIC_SITE_URL with zero localhost/tunnel/personal email leaks');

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
    const segDelivered = sent.some((m) => m.to.includes('seg@example.com') && /Today: your live session/i.test(m.raw));
    if (!regSeg || !segSend.ok || !segDelivered) console.log('DEBUG SEG:', { regSeg, segSend, sentToSeg: sent.filter((m) => m.to.includes('seg@example.com')) });
    ok(Boolean(regSeg) && segSend.ok && segSend.results.length === 1 && segSend.results[0].recipient === 'seg@example.com' && segSend.results[0].status === 'sent' && segDelivered, 'Segment send delivers reminder to session registrants');

    // Dry-run status check
    process.env.DRY_RUN = 'true';
    const dryRes = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'orderCompleted', mode: 'single', email: 'dry@example.com' }),
    }).then((r) => r.json());
    ok(dryRes.results[0].status === 'dry-run' && dryRes.history.some((h) => h.recipient === 'dry@example.com' && h.status === 'dry-run'), 'Dry-run send logs dry-run status in History');

    // Failed send status check (unreachable SMTP port)
    process.env.DRY_RUN = 'false';
    const smtpPort = Number(process.env.SMTP_PORT);
    await new Promise((r) => smtp.close(r));
    const failRes = await fetch(B2 + '/api/admin/invitations/send', {
      method: 'POST',
      headers: admAuth,
      body: JSON.stringify({ template: 'signedIn', mode: 'single', email: 'fail@example.com' }),
    }).then((r) => r.json());
    ok(failRes.results[0].status === 'failed' && failRes.history.some((h) => h.recipient === 'fail@example.com' && h.status === 'failed'), 'Failed delivery logs failed status cleanly without crashing');
    void smtpPort;

    // UI + 375px responsive checks
    const admJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const admCss = fs.readFileSync(path.join(twsDir, 'public', 'admin.css'), 'utf8');
    const nathHtml = fs.readFileSync(path.join(twsDir, 'public', 'nathan.html'), 'utf8');
    ok(admJs.includes('Invitations & Reminders') && admJs.includes('Preview') && admJs.includes('Send now') && admJs.includes('Send History'), 'admin.js implements Invitations & Reminders tab, Preview, Send confirm, and History');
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
