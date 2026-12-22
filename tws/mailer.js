'use strict';
require('./load-env');

let transport = null;

function getTransport() {
  if (!transport) {
    const nodemailer = require('nodemailer'); // loaded only when a real email is sent
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

const { sendViaWebhook, webhookConfig } = require('./tws-emails/mailer');

// html is optional: leave it out to send a plain-text email (used for live session reminders).
async function sendMail({ to, subject, text, html, replyTo, attachments }) {
  if (process.env.DRY_RUN === 'true') {
    console.log(`[DRY RUN] would send to ${to}: "${subject}"${html ? ' (with card)' : ' (plain text)'}`);
    return { dryRun: true };
  }
  if (webhookConfig().configured) {
    return sendViaWebhook({ to, subject, text, html, replyTo, attachments });
  }
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  if (!from) throw new Error('Set MAIL_WEBHOOK_URL/MAIL_WEBHOOK_SECRET or MAIL_FROM (and SMTP_ settings) in the .env file.');
  return getTransport().sendMail({
    from,
    to,
    subject,
    text,
    html,
    replyTo: replyTo || process.env.MAIL_REPLY_TO || process.env.SUPPORT_EMAIL || 'traderworkstation.com@gmail.com',
  });
}

module.exports = { sendMail };
