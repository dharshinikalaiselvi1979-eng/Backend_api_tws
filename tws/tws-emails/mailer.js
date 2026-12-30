'use strict';
require('./load-env');

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LOGO_CID = 'tws-logo@traderworkstation';
const LOGO_PATH = path.join(__dirname, 'assets', 'tws-logo.png');
const DEFAULT_BRAND_NAME = 'Trader WorkStation';
const DEFAULT_SUPPORT_EMAIL = 'traderworkstation.com@gmail.com';
const DEFAULT_PUBLIC_SITE = 'https://traderworkstation.com';

let transport = null;
let transportKey = '';

function isUnsafePublicHost(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok|\.onrender\.com/i.test(String(url || '').trim());
}

function resolvePublicSiteUrl(env = process.env) {
  const pub = String(env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(pub) && !isUnsafePublicHost(pub)) {
    return pub;
  }
  for (const cand of [env.BASE_URL, env.SITE_URL]) {
    const clean = String(cand || '').trim().replace(/\/+$/, '');
    if (/^https:\/\//i.test(clean) && !isUnsafePublicHost(clean)) return clean;
  }
  return DEFAULT_PUBLIC_SITE;
}

function extractEmailAddress(headerVal) {
  const raw = String(headerVal || '').trim();
  const angle = raw.match(/<([^<>\s]+@[^<>\s]+)>/);
  if (angle) return angle[1].trim().toLowerCase();
  if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) return raw.toLowerCase();
  return '';
}

function resolveSenderIdentity(env = process.env, explicitReplyTo = '') {
  const rawFrom = String(env.MAIL_FROM || '').trim();
  const smtpUser = String(env.SMTP_USER || '').trim();
  let from = '';
  if (rawFrom) {
    from = /<[^<>]+>/.test(rawFrom) ? rawFrom : `${DEFAULT_BRAND_NAME} <${rawFrom}>`;
  } else if (smtpUser) {
    from = `${DEFAULT_BRAND_NAME} <${smtpUser}>`;
  } else if (env.RESEND_API_KEY) {
    from = `${DEFAULT_BRAND_NAME} <onboarding@resend.dev>`;
  }

  const fromEmail = extractEmailAddress(from);
  const fromDomain = fromEmail.includes('@') ? fromEmail.split('@')[1] : '';
  const replyRaw = String(explicitReplyTo || env.MAIL_REPLY_TO || env.SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL).trim();
  const replyEmail = extractEmailAddress(replyRaw) || DEFAULT_SUPPORT_EMAIL;
  const envFromRaw = String(env.MAIL_ENVELOPE_FROM || '').trim();
  const envelopeFrom = extractEmailAddress(envFromRaw) || '';
  return {
    from,
    fromEmail,
    fromDomain,
    replyTo: replyEmail,
    envelopeFrom,
  };
}

function decodeBasicEntities(s) {
  return String(s || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&bull;/gi, '-')
    .replace(/&mdash;|&ndash;/gi, '-');
}

function htmlToPlainText(html) {
  const raw = String(html || '').trim();
  if (!raw) return '';
  let text = raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
      const cleanLabel = label.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const cleanHref = String(href || '').trim();
      if (!cleanLabel) return cleanHref;
      if (!cleanHref || cleanHref === cleanLabel || cleanHref.startsWith('mailto:' + cleanLabel)) return cleanLabel;
      return `${cleanLabel} (${cleanHref})`;
    })
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h1|h2|h3|h4|h5|h6|table)>/gi, '\n');
  text = decodeBasicEntities(text.replace(/<[^>]+>/g, ' '));
  return text
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function ensurePlainText(text, html) {
  const clean = String(text || '').trim();
  if (clean) return String(text);
  return htmlToPlainText(html);
}

function buildDeliverabilityHeaders({ fromDomain, extraHeaders } = {}) {
  const entityRef = crypto.randomBytes(12).toString('hex');
  const messageId = fromDomain ? `<${entityRef}.${Date.now()}@${fromDomain}>` : undefined;
  const headers = Object.assign({
    'X-Entity-Ref-ID': entityRef,
    'Auto-Submitted': 'auto-generated',
    'X-Auto-Response-Suppress': 'OOF, AutoReply',
  }, extraHeaders && typeof extraHeaders === 'object' ? extraHeaders : {});
  return { messageId, headers };
}

function createSmtpTransport(env = process.env) {
  const nodemailer = require('nodemailer');
  const host = String(env.SMTP_HOST || '').trim();
  const port = Number(env.SMTP_PORT || 587);
  const secure = env.SMTP_SECURE
    ? /^(1|true|yes)$/i.test(String(env.SMTP_SECURE))
    : port === 465;
  const requireTlsEnv = String(env.SMTP_REQUIRE_TLS || '').trim();
  const isLoopback = /^(127\.0\.0\.1|localhost|::1)$/i.test(host);
  return nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: requireTlsEnv ? /^(1|true|yes)$/i.test(requireTlsEnv) : (!secure && !isLoopback && port === 587),
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    tls: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: !isLoopback,
    },
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
}

function getTransport() {
  const key = [
    process.env.SMTP_HOST || '',
    process.env.SMTP_PORT || '',
    process.env.SMTP_SECURE || '',
    process.env.SMTP_USER || '',
    process.env.SMTP_PASS || '',
  ].join('|');
  if (!transport || transportKey !== key) {
    transport = createSmtpTransport(process.env);
    transportKey = key;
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
  const rawPub = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  const site = (rawPub && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok/i.test(rawPub))
    ? rawPub
    : resolvePublicSiteUrl(process.env);
  if (!site) return String(html);
  return String(html)
    .replaceAll('cid:' + LOGO_CID, site + '/images/tws-logo.png')
    .replace(/cid:([A-Za-z0-9._-]+)(?:@[A-Za-z0-9._-]+)?/g, (_m, name) => site + '/images/' + name);
}

function formatToList(to) {
  if (Array.isArray(to)) return to.map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  return String(to || '').trim();
}

function redactSecret(msg, secret = envSecrets()) {
  let text = String(msg || '');
  const secrets = Array.isArray(secret) ? secret : [secret];
  for (const s of secrets) {
    if (s) text = text.split(s).join('[redacted]');
  }
  return text;
}

function envSecrets() {
  return [process.env.MAIL_WEBHOOK_SECRET, process.env.SMTP_PASS, process.env.RESEND_API_KEY].filter(Boolean);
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
  const sender = resolveSenderIdentity(process.env, replyTo);
  const plain = ensurePlainText(text, html);
  const payload = {
    secret,
    to: formatToList(to),
    subject: String(subject || ''),
    text: String(plain || ''),
    html: html ? replaceCidWithPublicUrl(html) : '',
    replyTo: sender.replyTo,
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
    throw new Error(redactSecret(err && err.message ? err.message : 'Mail webhook request failed', envSecrets()));
  }
  const body = (await res.text().catch(() => '')).trim();
  if (!res.ok) {
    throw new Error(redactSecret(`Mail webhook HTTP ${res.status}${body ? ': ' + body.slice(0, 120) : ''}`, envSecrets()));
  }
  if (body !== 'ok') {
    throw new Error(redactSecret(`Mail webhook unexpected response: ${body.slice(0, 120) || '(empty)'}`, envSecrets()));
  }
  return { webhook: true, status: 'ok' };
}

// html is optional: leave it out to send a plain-text email (used for live session reminders).
async function sendMail({ to, subject, text, html, replyTo, attachments, headers }) {
  const plainText = ensurePlainText(text, html);
  if (process.env.DRY_RUN === 'true') {
    console.log(`[DRY RUN] would send to ${formatToList(to)}: "${subject}"${html ? ' (with card)' : ' (plain text)'}`);
    return { dryRun: true };
  }

  if (webhookConfig().configured) {
    return sendViaWebhook({ to, subject, text: plainText, html, replyTo, attachments });
  }

  const sender = resolveSenderIdentity(process.env, replyTo);
  if (!sender.from) throw new Error('Set MAIL_WEBHOOK_URL/MAIL_WEBHOOK_SECRET or MAIL_FROM (with SMTP_HOST or RESEND_API_KEY) in .env.');
  const meta = buildDeliverabilityHeaders({ fromDomain: sender.fromDomain, extraHeaders: headers });

  if (process.env.SMTP_HOST) {
    try {
      const mailOpts = {
        from: sender.from,
        to,
        subject,
        text: plainText,
        html,
        attachments: buildAttachments(html, attachments),
        replyTo: sender.replyTo,
        messageId: meta.messageId,
        headers: meta.headers,
      };
      if (sender.envelopeFrom) {
        mailOpts.envelope = { from: sender.envelopeFrom, to: formatToList(to) };
      }
      return await getTransport().sendMail(mailOpts);
    } catch (err) {
      throw new Error(redactSecret(err && err.message ? err.message : 'SMTP delivery failed', envSecrets()));
    }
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
        from: sender.from,
        to: Array.isArray(to) ? to : [to],
        subject,
        text: plainText,
        html: resendHtml,
        attachments: resendAtt.length ? resendAtt : undefined,
        reply_to: sender.replyTo,
        headers: meta.headers,
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(redactSecret(`Resend HTTP ${res.status}: ${errText.slice(0, 160)}`, envSecrets()));
    }
    return res.json();
  }

  throw new Error('Set MAIL_WEBHOOK_URL/MAIL_WEBHOOK_SECRET, SMTP_HOST (with SMTP_USER/SMTP_PASS), or RESEND_API_KEY in .env.');
}

module.exports = {
  sendMail,
  sendViaWebhook,
  webhookConfig,
  replaceCidWithPublicUrl,
  resolveSenderIdentity,
  resolvePublicSiteUrl,
  ensurePlainText,
  htmlToPlainText,
  buildDeliverabilityHeaders,
  createSmtpTransport,
  redactSecret,
  LOGO_CID,
  LOGO_PATH,
};
