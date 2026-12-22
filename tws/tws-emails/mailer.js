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

function webhookConfig(env = process.env) {
  const url = String(env.MAIL_WEBHOOK_URL || '').trim();
  const secret = String(env.MAIL_WEBHOOK_SECRET || '').trim();
  return { configured: Boolean(url && secret), url, secret };
}

function mimeTypeForFilename(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  return {
    '.zip': 'application/zip',
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain',
    '.csv': 'text/csv',
    '.json': 'application/json',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }[ext] || 'application/octet-stream';
}

function replaceCidWithPublicUrl(html) {
  if (!html || !String(html).includes('cid:')) return html;
  const site = String(process.env.PUBLIC_SITE_URL || process.env.BASE_URL || process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (!site) return String(html);
  return String(html)
    .replaceAll('cid:' + LOGO_CID, site + '/images/tws-logo.png')
    .replace(/cid:([A-Za-z0-9._-]+)(?:@[A-Za-z0-9._-]+)?/g, (_m, name) => site + '/images/' + name);
}

function formatToList(to) {
  if (Array.isArray(to)) return to.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  return String(to || '').trim();
}

function redactSecret(msg, secret) {
  const text = String(msg || '');
  return secret ? text.split(secret).join('[redacted]') : text;
}

function encodeWebhookAttachments(attachments) {
  if (!Array.isArray(attachments)) return [];
  return attachments
    .filter((a) => a && (Buffer.isBuffer(a.content) || (a.path && fs.existsSync(a.path))))
    .map((a) => {
      const filename = a.filename || (a.path ? path.basename(a.path) : 'attachment.bin');
      const buf = Buffer.isBuffer(a.content) ? a.content : fs.readFileSync(a.path);
      return {
        filename,
        type: a.type || a.contentType || mimeTypeForFilename(filename),
        content: buf.toString('base64'),
      };
    });
}

async function sendViaWebhook({ to, subject, text, html, replyTo, attachments }) {
  const { configured, url, secret } = webhookConfig();
  if (!configured) throw new Error('Set MAIL_WEBHOOK_URL and MAIL_WEBHOOK_SECRET in .env.');
  const payload = {
    secret,
    to: formatToList(to),
    subject: String(subject || ''),
    text: String(text || ''),
    html: html ? replaceCidWithPublicUrl(html) : '',
    replyTo: String(replyTo || process.env.MAIL_REPLY_TO || process.env.SUPPORT_EMAIL || 'traderworkstation.com@gmail.com').trim(),
    attachments: encodeWebhookAttachments(attachments),
  };
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new Error(redactSecret(err && err.message ? err.message : 'Mail webhook request failed', secret));
  }
  const body = (await res.text().catch(() => '')).trim();
  if (!res.ok) {
    throw new Error(redactSecret(`Mail webhook HTTP ${res.status}${body ? ': ' + body.slice(0, 120) : ''}`, secret));
  }
  if (body !== 'ok') {
    throw new Error(redactSecret(`Mail webhook unexpected response: ${body.slice(0, 120) || '(empty)'}`, secret));
  }
  return { webhook: true, status: 'ok' };
}

// html is optional: leave it out to send a plain-text email (used for live session reminders).
async function sendMail({ to, subject, text, html, replyTo, attachments }) {
  if (process.env.DRY_RUN === 'true') {
    console.log(`[DRY RUN] would send to ${formatToList(to)}: "${subject}"${html ? ' (with card)' : ' (plain text)'}`);
    return { dryRun: true };
  }

  if (webhookConfig().configured) {
    return sendViaWebhook({ to, subject, text, html, replyTo, attachments });
  }

  const from = process.env.MAIL_FROM || (process.env.SMTP_USER ? `Trader WorkStation <${process.env.SMTP_USER}>` : (process.env.RESEND_API_KEY ? 'Trader WorkStation <onboarding@resend.dev>' : ''));
  if (!from) throw new Error('Set MAIL_WEBHOOK_URL/MAIL_WEBHOOK_SECRET or MAIL_FROM (with SMTP_HOST or RESEND_API_KEY) in .env.');

  if (process.env.SMTP_HOST) {
    return getTransport().sendMail({
      from,
      to,
      subject,
      text,
      html,
      attachments: buildAttachments(html, attachments),
      replyTo: replyTo || process.env.MAIL_REPLY_TO || process.env.SUPPORT_EMAIL || 'traderworkstation.com@gmail.com',
    });
  }

  if (process.env.RESEND_API_KEY) {
    const resendHtml = replaceCidWithPublicUrl(html);
    const resendAtt = encodeWebhookAttachments(attachments).map((a) => ({
      filename: a.filename,
      content: a.content,
    }));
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
        reply_to: replyTo || process.env.MAIL_REPLY_TO || process.env.SUPPORT_EMAIL || 'traderworkstation.com@gmail.com',
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Resend HTTP ${res.status}: ${errText.slice(0, 160)}`);
    }
    return res.json();
  }

  throw new Error('Set MAIL_WEBHOOK_URL/MAIL_WEBHOOK_SECRET, SMTP_HOST (with SMTP_USER/SMTP_PASS), or RESEND_API_KEY in .env.');
}

module.exports = { sendMail, sendViaWebhook, webhookConfig, replaceCidWithPublicUrl, LOGO_CID, LOGO_PATH };
