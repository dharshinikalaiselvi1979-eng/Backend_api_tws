'use strict';
require('./load-env');

// Run:  node check-setup.js your@email.com
// It checks your setup, tells you what to fix in plain words, then sends a real welcome email to that address.

const fs = require('fs');
const path = require('path');

const problems = [];
const ok = (m) => console.log('  OK   ' + m);
const fix = (m) => {
  console.log('  FIX  ' + m);
  problems.push(m);
};

console.log('\nChecking your email setup...\n');

if (fs.existsSync(path.join(__dirname, '.env'))) ok('.env file found');
else fix('There is no ".env" file. Copy ".env.example" to a new file named ".env" and fill it in.');

if (String(process.env.MAIL_WEBHOOK_URL || '').trim() && String(process.env.MAIL_WEBHOOK_SECRET || '').trim()) {
  ok('MAIL_WEBHOOK_URL and MAIL_WEBHOOK_SECRET are set');
} else {
  for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM']) {
    const v = process.env[key];
    if (!v || /example\.com|your-app-password/.test(v)) fix(`${key} is empty or still the example value in .env`);
    else ok(`${key} is set`);
  }
}

if (process.env.DRY_RUN === 'true') fix('DRY_RUN=true in .env means nothing is really sent. Change it to DRY_RUN=false.');
else ok('DRY_RUN is off (emails will really be sent)');

try {
  require('nodemailer');
  ok('nodemailer is installed');
} catch (e) {
  fix('nodemailer is not installed. In this folder run:  npm install');
}

const to = process.argv[2];
if (!to) {
  console.log('\nNow run it again with your own address, for example:\n  node check-setup.js you@gmail.com\n');
  process.exit(problems.length ? 1 : 0);
}
if (problems.length) {
  console.log('\nFix the items marked FIX above, then run this again.\n');
  process.exit(1);
}

const { render } = require('./templates');
const { sendMail } = require('./mailer');

(async () => {
  try {
    const { subject, html, text } = render('welcome', { user: { name: 'Test', email: to } });
    await sendMail({ to, subject: '[TEST] ' + subject, html, text });
    console.log(`\nSUCCESS: a test welcome email was sent to ${to}. Check the inbox and the spam folder.\n`);
  } catch (err) {
    console.log('\nThe mail server refused the email: ' + err.message);
    if (err.code === 'EAUTH') console.log('Wrong SMTP_USER or SMTP_PASS. For Gmail you must use an "App password", not your normal password.');
    if (err.code === 'ECONNECTION' || err.code === 'ETIMEDOUT' || err.code === 'ESOCKET') console.log('Cannot reach the mail server. Check SMTP_HOST and SMTP_PORT (Gmail: smtp.gmail.com and 587).');
    console.log('');
    process.exit(1);
  }
})();
