'use strict';

const fs = require('fs');
const path = require('path');

const LOGO_CID = 'tws-logo@traderworkstation';
const LOGO_PATH = path.join(__dirname, '..', 'assets', 'tws-logo.png');

const COLORS = {
  page: '#050814',
  shell: '#0b1120',
  shellBorder: '#1b2847',
  headerBg: '#070d1d',
  panel: '#0e172e',
  panelAlt: '#111d38',
  panelBorder: '#1e3057',
  blue: '#2563eb',
  blueDark: '#1d4ed8',
  blueSoft: '#0d1b3e',
  blueBorder: '#274c9b',
  cyan: '#38bdf8',
  link: '#7aa7ff',
  text: '#f8fafc',
  body: '#cbd5e1',
  muted: '#94a3b8',
  dim: '#64748b',
  green: '#10b981',
  greenBg: '#092721',
  greenBorder: '#155e4c',
  greenText: '#34d399',
  amber: '#f59e0b',
  amberBg: '#271c0a',
  amberBorder: '#6b4710',
  amberText: '#fbbf24',
  divider: '#1a2642',
};

const FONT = "'Segoe UI',-apple-system,BlinkMacSystemFont,Arial,Helvetica,sans-serif";
const MONO = "Consolas,'Courier New',monospace";

const TONES = {
  green: { bg: COLORS.greenBg, border: COLORS.greenBorder, fg: COLORS.greenText, bar: COLORS.green },
  blue: { bg: COLORS.blueSoft, border: COLORS.blueBorder, fg: COLORS.link, bar: COLORS.blue },
  amber: { bg: COLORS.amberBg, border: COLORS.amberBorder, fg: COLORS.amberText, bar: COLORS.amber },
  cyan: { bg: '#0b2238', border: '#1b4b72', fg: COLORS.cyan, bar: COLORS.cyan },
};

function isUnsafeHost(url) {
  return /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok|\.onrender\.com/i.test(String(url || ''));
}

function links(extra) {
  const pub = String(process.env.PUBLIC_SITE_URL || '').trim();
  const pubClean = pub && !isUnsafeHost(pub) ? pub.replace(/\/+$/, '') : '';
  if (extra && extra.publicOnly) {
    const site = pubClean || 'https://traderworkstation.com';
    return {
      site,
      account: site + '/dashboard.html',
      orders: site + '/find-orders.html',
      activate: site + '/activate.html',
      downloads: site + '/activate.html',
      review: site + '/reviews.html',
      security: site + '/contact.html',
    };
  }
  const baseRaw = String(process.env.BASE_URL || '').trim();
  const base = baseRaw && !isUnsafeHost(baseRaw) ? baseRaw : '';
  const siteRawVal = String(process.env.SITE_URL || '').trim();
  const siteRaw = siteRawVal && !isUnsafeHost(siteRawVal) ? siteRawVal : '';
  const useBase = /^https:\/\//i.test(base) && !siteRaw;
  const site = (pubClean || (useBase ? base : (siteRaw || base || 'https://traderworkstation.com'))).replace(/\/+$/, '');
  const pick = (envVal, fallbackPath) => {
    if (pubClean) return site + fallbackPath;
    if (envVal && !isUnsafeHost(envVal)) return envVal;
    return site + fallbackPath;
  };
  return {
    site,
    account: site + '/dashboard.html',
    orders: site + '/find-orders.html',
    activate: pick(process.env.LINK_ACTIVATE, '/activate.html'),
    downloads: pick(process.env.LINK_DOWNLOADS, '/activate.html'),
    review: pick(process.env.LINK_REVIEW, '/reviews.html'),
    security: pick(process.env.LINK_SECURITY, '/contact.html'),
  };
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

function customerDisplayName(user) {
  const raw = String((user && user.name) || '').trim();
  if (raw) return raw;
  const email = String((user && user.email) || '').trim();
  return email ? email.split('@')[0] : 'Customer';
}

function formatOrderNo(id) {
  const s = String(id == null ? '' : id).trim();
  if (!s) return '';
  if (/^#TWS-/i.test(s)) return s;
  if (/^TWS-/i.test(s)) return '#' + s;
  return `#TWS-${s}`;
}

function formatDate(v) {
  if (v) return String(v);
  return new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function supportAddress(d) {
  if (d && d.extra && d.extra.publicOnly) {
    return process.env.SUPPORT_EMAIL || 'traderworkstation.com@gmail.com';
  }
  return process.env.SUPPORT_EMAIL || process.env.MAIL_REPLY_TO || 'traderworkstation.com@gmail.com';
}

function resolveLogoSrc(d) {
  if (d && d.extra && d.extra.previewLogoUrl) return d.extra.previewLogoUrl;
  if (fs.existsSync(LOGO_PATH)) return 'cid:' + LOGO_CID;
  return d.L.site + '/images/tws-logo.png';
}

function tone(name) {
  return TONES[name] || TONES.blue;
}

function pill(text, toneName) {
  const t = tone(toneName);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;"><tr>
<td bgcolor="${t.bg}" style="background-color:${t.bg};border:1px solid ${t.border};border-radius:999px;padding:5px 13px;font-size:11px;font-weight:800;letter-spacing:0.9px;text-transform:uppercase;color:${t.fg};font-family:${FONT};line-height:1;">${esc(text)}</td>
</tr></table>`;
}

function brandHeader(d, { badgeText, badgeTone, accentColor, rightMeta }) {
  const logoSrc = resolveLogoSrc(d);
  const accent = accentColor || tone(badgeTone).bar || COLORS.blue;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.headerBg}" style="background-color:${COLORS.headerBg};border-bottom:1px solid ${COLORS.shellBorder};">
<tr><td height="4" bgcolor="${accent}" style="height:4px;line-height:4px;font-size:0;background-color:${accent};">&nbsp;</td></tr>
<tr><td style="padding:20px 28px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="left" valign="middle">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><a href="${esc(d.L.site)}" target="_blank" style="text-decoration:none;"><img src="${esc(logoSrc)}" width="112" height="63" alt="TWS - Trader WorkStation" style="display:block;border:0;outline:none;text-decoration:none;width:112px;max-width:112px;height:auto;color:#ffffff;font-family:${FONT};font-size:15px;font-weight:900;"></a></td>
<td valign="middle" style="padding-left:14px;">
<div style="font-size:13px;font-weight:800;letter-spacing:1.4px;color:${COLORS.text};font-family:${FONT};">TRADER WORKSTATION</div>
<div style="font-size:11px;color:${COLORS.muted};margin-top:3px;font-family:${FONT};">Professional Trading Resources &amp; Tools</div>
</td>
</tr></table>
</td>
<td align="right" valign="middle" style="padding-left:10px;">
${badgeText ? pill(badgeText, badgeTone) : ''}
${rightMeta ? `<div style="margin-top:6px;font-size:11px;font-weight:700;color:${COLORS.muted};font-family:${MONO};">${esc(rightMeta)}</div>` : ''}
</td>
</tr></table>
</td></tr>
</table>`;
}

function ctaButton(primary, secondary) {
  if (!primary && !secondary) return '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
${primary ? `<td align="center" bgcolor="${COLORS.blue}" style="background-color:${COLORS.blue};border-radius:10px;"><!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" href="${esc(primary.url)}" style="height:44px;v-text-anchor:middle;width:250px;" arcsize="20%" fillcolor="${COLORS.blue}" stroke="f"><center style="color:#ffffff;font-family:Segoe UI,Arial,sans-serif;font-size:13px;font-weight:bold;">${esc(primary.label)}</center></v:roundrect><![endif]--><!--[if !mso]><!-- --><a href="${esc(primary.url)}" target="_blank" style="display:inline-block;padding:13px 24px;font-size:13px;font-weight:800;letter-spacing:0.5px;color:#ffffff;text-decoration:none;font-family:${FONT};border-radius:10px;background-color:${COLORS.blue};">${esc(primary.label)}</a><!--<![endif]--></td>` : ''}
${secondary ? `<td valign="middle" style="padding-left:18px;"><a href="${esc(secondary.url)}" target="_blank" style="font-size:13px;font-weight:700;color:${COLORS.link};text-decoration:underline;font-family:${FONT};">${esc(secondary.label)}</a></td>` : ''}
</tr></table>`;
}

function detailsTable(title, rows, footerRow) {
  const visible = (rows || []).filter((r) => r && r[1] != null && String(r[1]).trim() !== '');
  if (!visible.length && !footerRow) return '';
  const bodyRows = visible.map((r, idx) => {
    const label = r[0];
    const value = r[1];
    const badgeTone = r[2];
    const mono = r[3] === 'mono';
    const topBorder = idx === 0 ? '' : `border-top:1px solid ${COLORS.divider};`;
    let valHtml;
    if (badgeTone) {
      const t = tone(badgeTone);
      valHtml = `<span style="display:inline-block;padding:3px 10px;border-radius:999px;background-color:${t.bg};border:1px solid ${t.border};color:${t.fg};font-size:12px;font-weight:700;font-family:${FONT};">${esc(value)}</span>`;
    } else {
      valHtml = `<span style="color:${COLORS.text};font-size:13px;font-weight:700;font-family:${mono ? MONO : FONT};">${esc(value)}</span>`;
    }
    return `<tr>
<td style="padding:11px 18px;${topBorder}font-size:13px;color:${COLORS.muted};font-family:${FONT};width:44%;">${esc(label)}</td>
<td align="right" style="padding:11px 18px;${topBorder}text-align:right;">${valHtml}</td>
</tr>`;
  }).join('\n');

  const foot = footerRow
    ? `<tr><td colspan="2" bgcolor="${COLORS.panelAlt}" style="background-color:${COLORS.panelAlt};border-top:1px solid ${COLORS.panelBorder};padding:13px 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-size:12px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;color:${COLORS.link};font-family:${FONT};">${esc(footerRow.label)}</td>
<td align="right" style="font-size:21px;font-weight:900;color:${COLORS.text};font-family:${FONT};">${esc(footerRow.value)}</td>
</tr></table>
</td></tr>`
    : '';

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.panel}" style="background-color:${COLORS.panel};border:1px solid ${COLORS.panelBorder};border-radius:12px;overflow:hidden;">
${title ? `<tr><td colspan="2" bgcolor="${COLORS.panelAlt}" style="background-color:${COLORS.panelAlt};padding:10px 18px;border-bottom:1px solid ${COLORS.panelBorder};font-size:11px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:${COLORS.muted};font-family:${FONT};">${esc(title)}</td></tr>` : ''}
${bodyRows}
${foot}
</table>`;
}

function calloutBox({ title, text, toneName }) {
  const t = tone(toneName || 'blue');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${t.bg}" style="background-color:${t.bg};border:1px solid ${t.border};border-left:4px solid ${t.bar};border-radius:10px;">
<tr><td style="padding:14px 16px;">
${title ? `<div style="font-size:12px;font-weight:800;letter-spacing:0.6px;text-transform:uppercase;color:${t.fg};margin-bottom:5px;font-family:${FONT};">${esc(title)}</div>` : ''}
<div style="font-size:13px;line-height:1.6;color:${COLORS.body};font-family:${FONT};">${esc(text)}</div>
</td></tr>
</table>`;
}

function stepTrack(title, labels, currentStep) {
  const pct = Math.min(100, Math.max(0, Math.round((currentStep / labels.length) * 100)));
  const items = labels.map((label, i) => {
    const n = i + 1;
    const done = n < currentStep || currentStep > labels.length;
    const active = n === currentStep;
    const bg = done ? COLORS.green : active ? COLORS.blue : COLORS.shell;
    const border = done ? COLORS.green : active ? COLORS.blue : '#334155';
    const fg = done ? '#04281d' : active ? '#ffffff' : COLORS.dim;
    const mark = done ? '&#10003;' : String(n);
    const statusLabel = done ? 'Completed' : active ? 'In progress' : 'Pending';
    const statusCol = done ? COLORS.greenText : active ? COLORS.link : COLORS.dim;
    return `<tr>
<td width="30" valign="middle" style="padding:6px 0;"><div style="width:22px;height:22px;line-height:22px;border-radius:11px;background-color:${bg};border:1px solid ${border};color:${fg};font-size:11px;font-weight:800;text-align:center;font-family:${FONT};">${mark}</div></td>
<td valign="middle" style="padding:6px 8px 6px 10px;font-size:13px;font-weight:${active || done ? '700' : '500'};color:${active || done ? COLORS.text : COLORS.dim};font-family:${FONT};">${esc(label)}</td>
<td align="right" valign="middle" style="padding:6px 0;font-size:11px;font-weight:700;color:${statusCol};font-family:${FONT};">${statusLabel}</td>
</tr>`;
  }).join('');

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.panel}" style="background-color:${COLORS.panel};border:1px solid ${COLORS.panelBorder};border-radius:12px;">
<tr><td style="padding:14px 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:10px;"><tr>
<td style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${COLORS.muted};font-family:${FONT};">${esc(title)}</td>
<td align="right" style="font-size:11px;font-weight:800;color:${COLORS.link};font-family:${MONO};">${pct}% COMPLETE</td>
</tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#16213d" style="background-color:#16213d;border-radius:4px;overflow:hidden;margin-bottom:10px;">
<tr><td width="${pct}%" height="5" bgcolor="${COLORS.blue}" style="height:5px;line-height:5px;font-size:0;background-color:${pct === 100 ? COLORS.green : COLORS.blue};">&nbsp;</td><td width="${100 - pct}%" height="5" style="height:5px;line-height:5px;font-size:0;">&nbsp;</td></tr>
</table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${items}</table>
</td></tr>
</table>`;
}

function footerHtml(d) {
  const support = supportAddress(d);
  const year = String(new Date().getFullYear());
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.headerBg}" style="background-color:${COLORS.headerBg};border-top:1px solid ${COLORS.shellBorder};">
<tr><td style="padding:22px 28px;font-size:12px;line-height:1.7;color:${COLORS.muted};font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="top">
<div style="font-size:13px;font-weight:800;color:${COLORS.text};">Trader WorkStation</div>
<div style="color:${COLORS.muted};">Professional Trading Resources &amp; Tools</div>
</td>
<td align="right" valign="top">
<a href="${esc(d.L.site)}" target="_blank" style="color:${COLORS.link};text-decoration:none;font-weight:700;">Store</a>
<span style="color:${COLORS.dim};">&nbsp;&bull;&nbsp;</span>
<a href="${esc(d.L.orders)}" target="_blank" style="color:${COLORS.link};text-decoration:none;font-weight:700;">Orders</a>
<span style="color:${COLORS.dim};">&nbsp;&bull;&nbsp;</span>
<a href="${esc(d.L.security)}" target="_blank" style="color:${COLORS.link};text-decoration:none;font-weight:700;">Support</a>
</td>
</tr></table>
<div style="margin-top:12px;padding-top:12px;border-top:1px solid ${COLORS.divider};">
Need assistance? Contact our support team: <a href="mailto:${esc(support)}" style="color:${COLORS.link};text-decoration:underline;">${esc(support)}</a>
</div>
<div style="margin-top:6px;color:${COLORS.dim};">This is an automated transactional notification related to your Trader WorkStation account or purchase.</div>
<div style="margin-top:4px;color:${COLORS.dim};">&copy; ${esc(year)} Trader WorkStation. All rights reserved.</div>
</td></tr>
</table>`;
}

function wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }) {
  return `<!doctype html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>${esc(subject)}</title>
<style>
@media only screen and (max-width: 600px) {
  .tws-stack { display: block !important; width: 100% !important; box-sizing: border-box !important; }
  .tws-stack-gap { display: block !important; width: 100% !important; height: 10px !important; line-height: 10px !important; font-size: 0 !important; }
  .tws-pad { padding: 20px 18px !important; }
}
</style>
<!--[if mso]>
<xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml>
<![endif]-->
</head>
<body style="margin:0;padding:0;background-color:${COLORS.page};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.page}" style="background-color:${COLORS.page};">
<tr><td align="center" style="padding:26px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.shell}" style="width:100%;max-width:600px;background-color:${COLORS.shell};border:1px solid ${COLORS.shellBorder};border-radius:16px;overflow:hidden;">
<tr><td>${headerHtml}</td></tr>
<tr><td class="tws-pad" style="padding:26px 28px;font-family:${FONT};">${bodyHtml}</td></tr>
<tr><td>${footerHtml(d)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

function buildPlainText({ greeting, intro, sections, cta, secondary, closing, support }) {
  const supportEmail = support || supportAddress();
  const year = String(new Date().getFullYear());
  const out = [];
  if (greeting) out.push(greeting, '');
  (intro || []).forEach((p) => out.push(p, ''));
  (sections || []).forEach((sec) => {
    if (!sec) return;
    if (sec.heading) out.push(sec.heading);
    (sec.lines || []).forEach((l) => out.push(l));
    out.push('');
  });
  if (cta) out.push(`${cta.label.replace(/\s*→$/, '')}: ${cta.url}`);
  if (secondary) out.push(`${secondary.label}: ${secondary.url}`);
  if (cta || secondary) out.push('');
  if (closing && closing.length) {
    closing.forEach((l) => out.push(l));
    out.push('');
  }
  out.push(
    '--',
    'Trader WorkStation',
    'Professional Trading Resources & Tools',
    `Need assistance? Contact our support team: ${supportEmail}`,
    'This is an automated transactional notification related to your Trader WorkStation account or purchase.',
    `© ${year} Trader WorkStation. All rights reserved.`
  );
  return out.join('\n');
}

module.exports = {
  COLORS,
  FONT,
  MONO,
  LOGO_CID,
  LOGO_PATH,
  links,
  esc,
  firstName,
  customerDisplayName,
  formatOrderNo,
  formatDate,
  supportAddress,
  pill,
  brandHeader,
  ctaButton,
  detailsTable,
  calloutBox,
  stepTrack,
  wrapDocument,
  buildPlainText,
};
