'use strict';
require('./load-env');

const fs = require('fs');
const path = require('path');

const LOGO_CID = 'tws-logo@traderworkstation';
const LOGO_PATH = path.join(__dirname, 'assets', 'tws-logo.png');

let transport = null;

function getTransport() {
  if (!transport) {
    const nodemailer = require('nodemailer'); // loaded only when a real email is sent
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = /^(1|true|yes)$/i.test(String(process.env.SMTP_SECURE || '')) || port === 465;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
    });
  }
  return transport;
}

function buildAttachments(html, extraAttachments) {
  const list = [];
  if (html && html.includes('cid:' + LOGO_CID) && fs.existsSync(LOGO_PATH)) {
    list.push({
      filename: 'tws-logo.png',
      path: LOGO_PATH,
      cid: LOGO_CID,
      contentDisposition: 'inline',
      contentType: 'image/png',
    });
  }
  if (Array.isArray(extraAttachments)) {
    for (const a of extraAttachments) {
      if (!a) continue;
      if (Buffer.isBuffer(a.content)) {
        list.push({ filename: a.filename || 'attachment.bin', content: a.content });
      } else if (a.path && fs.existsSync(a.path)) {
        list.push({ filename: a.filename || path.basename(a.path), path: a.path });
      }
    }
  }
  return list.length ? list : undefined;
}

// html is optional: leave it out to send a plain-text email (used for live session reminders).
async function sendMail({ to, subject, text, html, attachments }) {
  if (process.env.DRY_RUN === 'true') {
    console.log(`[DRY RUN] would send to ${to}: "${subject}"${html ? ' (with card)' : ' (plain text)'}`);
    return { dryRun: true };
  }
  const from = process.env.MAIL_FROM || (process.env.SMTP_USER ? `Trader WorkStation <${process.env.SMTP_USER}>` : (process.env.RESEND_API_KEY ? 'Trader WorkStation <onboarding@resend.dev>' : ''));
  if (!from) throw new Error('Set MAIL_FROM (and SMTP_HOST/USER/PASS or RESEND_API_KEY) in .env.');

  if (process.env.SMTP_HOST) {
    return getTransport().sendMail({
      from,
      to,
      subject,
      text,
      html,
      attachments: buildAttachments(html, attachments),
      replyTo: process.env.MAIL_REPLY_TO || undefined,
    });
  }

  if (process.env.RESEND_API_KEY) {
    const site = String(process.env.BASE_URL || process.env.SITE_URL || '').replace(/\/+$/, '');
    const resendHtml = html && site ? html.replaceAll('cid:' + LOGO_CID, site + '/images/tws-logo.png') : html;
    const resendAtt = Array.isArray(attachments)
      ? attachments
        .filter((a) => a && (Buffer.isBuffer(a.content) || (a.path && fs.existsSync(a.path))))
        .map((a) => ({
          filename: a.filename || (a.path ? path.basename(a.path) : 'attachment.bin'),
          content: (Buffer.isBuffer(a.content) ? a.content : fs.readFileSync(a.path)).toString('base64'),
        }))
      : [];
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + process.env.RESEND_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject,
        text,
        html: resendHtml,
        attachments: resendAtt.length ? resendAtt : undefined,
        reply_to: process.env.MAIL_REPLY_TO || undefined,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }
    return res.json();
  }

  throw new Error('Set SMTP_HOST (with SMTP_USER/SMTP_PASS) or RESEND_API_KEY in .env.');
}

module.exports = { sendMail, LOGO_CID, LOGO_PATH };
