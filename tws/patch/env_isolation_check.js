'use strict';
// Safe non-payment verification that --env=.env.test never inherits production .env or tws-emails/.env values.
// Never prints any secret values.
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const twsDir = path.resolve(__dirname, '..');
const parseEnvRaw = (filePath) => {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s[0] === '#') continue;
    const eq = s.indexOf('=');
    if (eq < 1) continue;
    let val = s.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[s.slice(0, eq).trim()] = val;
  }
  return out;
};

if (!process.argv.some((a) => a.startsWith('--env='))) {
  process.argv.push('--env=.env.test');
}

const sh = require(path.join(twsDir, 'stripe-help'));
const envPath = sh.loadEnv(twsDir);
require(path.join(twsDir, 'tws-emails', 'load-env'));
const { sendMail } = require(path.join(twsDir, 'tws-emails', 'mailer'));
const { links } = require(path.join(twsDir, 'tws-emails', 'templates', '_shared'));

const prodEnv = parseEnvRaw(path.join(twsDir, '.env'));
const emailEnv = parseEnvRaw(path.join(twsDir, 'tws-emails', '.env'));

let pass = 0;
let fail = 0;
const ok = (cond, msg) => {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
};

(async () => {
  ok(path.basename(envPath) === '.env.test', 'stripe-help.loadEnv resolves .env.test');
  ok(process.env.PORT === '3001', 'PORT is 3001');
  ok(process.env.BASE_URL === 'http://localhost:3001', 'BASE_URL is http://localhost:3001');
  ok(process.env.DATA_DIR === './data-test', 'DATA_DIR is ./data-test');
  ok(process.env.DL_DIR === './downloads-test', 'DL_DIR is ./downloads-test');
  ok(process.env.DRY_RUN === 'true', 'DRY_RUN is true');

  const isolatedKeys = [
    'STRIPE_SECRET_KEY',
    'STRIPE_WEBHOOK_SECRET',
    'STRIPE_PUBLISHABLE_KEY',
    'SMTP_USER',
    'SMTP_PASS',
    'MAIL_FROM',
    'MAIL_REPLY_TO',
    'RESEND_API_KEY',
    'ADMIN_EMAIL',
    'NATHAN_EMAIL',
    'OVERRIDE_PRICE_USD',
    'SITE_URL',
    'PUBLIC_SITE_URL',
    'GOOGLE_CLIENT_ID',
    'YOUTUBE_CLIENT_ID',
    'YOUTUBE_CLIENT_SECRET',
    'YOUTUBE_REDIRECT_URI',
    'ASSISTANT_API_KEY',
    'FINNHUB_API_KEY',
  ];

  for (const k of isolatedKeys) {
    const pv = prodEnv[k];
    const ev = emailEnv[k];
    const cur = process.env[k];
    const leakedFromProd = !!(pv && cur === pv);
    const leakedFromEmail = !!(ev && cur === ev);
    ok(!leakedFromProd && !leakedFromEmail, 'No production/tws-emails inheritance for ' + k);
  }

  ok(!process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY.startsWith('sk_test_'), 'STRIPE_SECRET_KEY is empty or test-mode only');
  ok(!process.env.LINK_ACTIVATE && !process.env.LINK_DOWNLOADS, 'tws-emails/.env links are not loaded into test env');

  const renderedLinks = links({});
  ok(renderedLinks.site === 'http://localhost:3001', 'Email template site link uses http://localhost:3001');

  const mailRes = await sendMail({ to: 'test-dry-run@example.com', subject: 'Isolation dry run check', text: 'dry run' });
  ok(mailRes && mailRes.dryRun === true, 'sendMail executes in DRY_RUN mode without sending email');

  // Verify email-sent-log resolves into ./data-test
  const logDir = path.resolve(twsDir, 'data-test');
  ok(path.resolve(process.env.DATA_DIR) === logDir, 'Sent-log DATA_DIR points inside tws/data-test');

  // Verify live-key guard in .env.test mode (no Stripe API calls, no real keys touched)
  let rejectedSkLive = false;
  try { sh.assertSafeStripeKey(path.join(twsDir, '.env.test'), 'sk_live_simulated12345'); }
  catch (e) { rejectedSkLive = /Only Stripe Test Mode keys/i.test(e.message); }
  ok(rejectedSkLive, 'assertSafeStripeKey rejects simulated sk_live_ key when .env.test is active');

  let rejectedRkLive = false;
  try { sh.assertSafeStripeKey(path.join(twsDir, '.env.test'), 'rk_live_simulated12345'); }
  catch (e) { rejectedRkLive = /Only Stripe Test Mode keys/i.test(e.message); }
  ok(rejectedRkLive, 'assertSafeStripeKey rejects simulated rk_live_ key when .env.test is active');

  let passedSkTest = false;
  try { passedSkTest = sh.assertSafeStripeKey(path.join(twsDir, '.env.test'), 'sk_test_simulated12345') === 'sk_test_simulated12345'; }
  catch { passedSkTest = false; }
  ok(passedSkTest, 'assertSafeStripeKey accepts simulated sk_test_ key when .env.test is active');

  let allowedProdLive = false;
  try { allowedProdLive = sh.assertSafeStripeKey(path.join(twsDir, '.env'), 'sk_live_simulated12345') === 'sk_live_simulated12345'; }
  catch { allowedProdLive = false; }
  ok(allowedProdLive, 'assertSafeStripeKey leaves normal production .env behavior unchanged');

  console.log('\nEnv isolation checks: ' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('ERROR:', e.message);
  process.exit(1);
});
