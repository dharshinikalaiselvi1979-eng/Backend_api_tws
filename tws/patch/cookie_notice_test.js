'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-cookie-'));
const sent = [];
const smtp = new SMTPServer({
  disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    let raw = '';
    stream.on('data', (c) => (raw += c.toString('utf8')));
    stream.on('end', () => {
      const m = raw.replace(/\r?\n[ \t]+/g, ' ').match(/^Subject:\s*(.+)$/mi);
      sent.push({ to: session.envelope.rcptTo.map((r) => r.address), subject: m ? m[1].trim() : '' });
      cb();
    });
  },
});

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
jwk.kid = 'cookie-test-kid';
const certsSrv = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ keys: [jwk] }));
});

function makeGoogleJwt(sub, email, name) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const h = b64({ alg: 'RS256', kid: 'cookie-test-kid', typ: 'JWT' });
  const p = b64({ iss: 'https://accounts.google.com', aud: 'test-client-id', sub, email, email_verified: true, name, exp: Math.floor(Date.now() / 1000) + 3600 });
  const s = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), privateKey).toString('base64url');
  return `${h}.${p}.${s}`;
}

async function run() {
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  await new Promise((r) => certsSrv.listen(0, '127.0.0.1', r));

  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');
  process.env.ENV_FILE = mockEnv;
  process.env.STRIPE_SECRET_KEY = 'sk_test_cookie';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_cookie';
  process.env.STRIPE_CATALOG = 'off';
  process.env.YOUTUBE_AUTO_POLL = 'off';
  process.env.DATA_DIR = path.join(tmp, 'data');
  process.env.DL_DIR = path.join(tmp, 'dl');
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CERTS_URL = 'http://127.0.0.1:' + certsSrv.address().port;
  process.env.SMTP_HOST = '127.0.0.1';
  process.env.SMTP_PORT = String(smtp.server.address().port);
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = 'noreply@traderworkstation.example';
  process.env.DRY_RUN = 'false';

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  let pass = 0, fail = 0;
  const ok = (c, msg) => {
    if (c) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    const token = makeGoogleJwt('sub_cookie_1', 'cookieuser@example.com', 'Cookie User');

    // 1. First Google sign-in: sets tws_session cookie, sends Welcome, sends 0 sign-in notices
    const login1 = await fetch(B + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/120.0 Windows' },
      body: JSON.stringify({ credential: token }),
    });
    const cookie1 = (login1.headers.get('set-cookie') || '').split(';')[0];
    await wait(250);
    const notices1 = () => sent.filter((m) => /New Sign-in/i.test(m.subject));
    ok(login1.status === 200 && cookie1.startsWith('tws_session='), 'First Google sign-in issues tws_session cookie');
    ok(sent.some((m) => /Welcome/i.test(m.subject)) && notices1().length === 0, 'First Google sign-in sends welcome and 0 sign-in notices');

    // 2. Browsing with valid tws_session cookie does NOT send any sign-in notice
    const me1 = await fetch(B + '/api/auth/me', { headers: { Cookie: cookie1 } });
    const orders1 = await fetch(B + '/api/auth/orders', { headers: { Cookie: cookie1 } });
    const prods1 = await fetch(B + '/api/products', { headers: { Cookie: cookie1 } });
    await wait(250);
    const meJson = await me1.json();
    ok(me1.status === 200 && meJson.user && meJson.user.email === 'cookieuser@example.com' && orders1.status === 200 && prods1.status === 200, 'Authenticated cookie requests succeed');
    ok(notices1().length === 0, 'Valid tws_session cookie requests send 0 sign-in notices');

    // 3. Explicit POST /api/auth/google DOES send a sign-in notice
    const login2 = await fetch(B + '/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 Chrome/121.0 Windows' },
      body: JSON.stringify({ credential: token }),
    });
    const cookie2 = (login2.headers.get('set-cookie') || '').split(';')[0];
    await wait(250);
    ok(login2.status === 200 && notices1().length === 1, 'POST /api/auth/google sends 1 sign-in notice for returning user');

    // 4. Subsequent cookie requests still do NOT send extra sign-in notices
    await fetch(B + '/api/auth/me', { headers: { Cookie: cookie2 } });
    await fetch(B + '/api/auth/orders', { headers: { Cookie: cookie2 } });
    await wait(250);
    ok(notices1().length === 1, 'Subsequent tws_session cookie requests do not trigger extra sign-in notices');

    console.log(`\nSUMMARY: ${pass} passed, ${fail} failed`);
    process.exitCode = fail > 0 ? 1 : 0;
  } finally {
    await new Promise((r) => srv.close(r));
    await new Promise((r) => certsSrv.close(r));
    await new Promise((r) => smtp.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(fail > 0 ? 1 : 0);
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
