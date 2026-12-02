'use strict';
require('./load-env');

// Try the emails without touching real customers.
//
//   node test-send.js --preview            writes every email into the "previews" folder (open the .html files in a browser)
//   node test-send.js you@example.com      sends every email, marked [TEST], to that address
//
// Remember: with DRY_RUN=true in .env nothing is really sent (it only prints). Set DRY_RUN=false to send for real.

const fs = require('fs');
const path = require('path');
const { render, NAMES } = require('./templates');
const { buildReminder } = require('./reminders');
const { sendMail } = require('./mailer');

const arg = process.argv[2];
if (!arg) {
  console.log('Usage:\n  node test-send.js --preview\n  node test-send.js you@example.com');
  process.exit(1);
}
const preview = arg === '--preview';
const to = preview ? 'alex@example.com' : arg;

const user = { name: 'Alex Sample', email: to, created_at: 'Nov 30, 2026' };
const order = {
  id: 'TWS-10245',
  product: 'Institutional Order Flow Mastery',
  amount: '$49.00',
  orderStatus: 'Confirmed',
  cardBrand: 'Visa',
  cardLast4: '4242',
  date: 'Dec 1, 2026',
  transactionId: 'pi_3QxExample123456',
  customerId: '123456',
  verificationDate: 'Dec 1, 2026',
  deliveryDate: 'Dec 1, 2026',
  downloadDate: 'Dec 1, 2026',
  requestDate: 'Dec 2, 2026',
  refundStatus: 'Under review',
  refundDate: 'Dec 3, 2026',
  refundReference: 're_3QxRefund7890',
  receiptUrl: 'https://pay.stripe.com/receipts/example',
  orderUrl: 'https://cable-visitor-montana-adsl.trycloudflare.com/success.html?session_id=cs_sample',
  isFirstOrder: true,
};
const extra = {
  registrationDate: 'Nov 30, 2026',
  time: 'Dec 1, 2026, 3:42 PM',
  device: 'Chrome on Windows',
  location: 'Chennai, India',
};

const session = {
  id: 'sample',
  title: 'Live session with Nathan',
  startsAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
  joinUrl: 'https://cable-visitor-montana-adsl.trycloudflare.com/live.html',
};
const tz = process.env.SESSION_TIMEZONE || 'UTC';

async function main() {
  const outDir = path.join(__dirname, 'previews');
  if (preview) fs.mkdirSync(outDir, { recursive: true });

  const previewExtra = preview ? Object.assign({}, extra, { previewLogoUrl: '../assets/tws-logo.png' }) : extra;
  const emails = NAMES.map((name) => ({ name, ...render(name, { user, order, extra: previewExtra }) }));
  ['day', 'soon'].forEach((kind) => {
    const r = buildReminder(kind, session, user, tz);
    emails.push({ name: 'liveSession-' + kind, subject: r.subject, text: r.text }); // no html: plain text
  });

  const previewBanner = '<div style="background:#0f172a;border-bottom:1px solid #1e3a8a;color:#93c5fd;font:700 11px/1.4 Segoe UI,Arial,sans-serif;letter-spacing:0.8px;padding:8px 12px;text-align:center;text-transform:uppercase;">PREVIEW ONLY &bull; SAMPLE DUMMY DATA &mdash; NOT AN ACTUAL CUSTOMER EMAIL</div>';

  for (const e of emails) {
    if (preview) {
      if (e.html) fs.writeFileSync(path.join(outDir, e.name + '.html'), e.html.replace(/<body([^>]*)>/i, `<body$1>\n${previewBanner}`));
      fs.writeFileSync(path.join(outDir, e.name + '.txt'), `[PREVIEW ONLY - SAMPLE DUMMY DATA - NOT AN ACTUAL CUSTOMER EMAIL]\nSubject: ${e.subject}\n\n${e.text}\n`);
      console.log('wrote previews/' + e.name);
    } else {
      await sendMail({ to, subject: '[TEST] ' + e.subject, html: e.html, text: e.text });
      console.log('sent ' + e.name);
    }
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
