'use strict';
const S = require('./_shared');

// Sent when an Admin or Nathan revokes an active TradeStation Customer ID.
module.exports = function buildCustomerIdRevoked(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'TradeStation Indicator';
  const note = o.note ? String(o.note).slice(0, 300) : (o.reason ? String(o.reason).slice(0, 300) : '');
  const revDate = S.formatDate(o.revokedDate || o.decidedAt || o.date);
  const subject = `Customer ID Access Revoked – ${prod} (${ordNo})`;
  const preheader = `Your TradeStation Customer ID access for ${ordNo} has been revoked.`;

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ACCESS REVOKED',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Customer ID Access Revoked</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your TradeStation Customer ID access for order ${ordNo} has been revoked by our team, and indicator access linked to that Customer ID has been removed.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({
  title: 'ACCESS STATUS UPDATE',
  text: note ? `Revocation reason: ${note}` : `Customer ID access for ${ordNo}${o.customerId ? ' (' + o.customerId + ')' : ''} was revoked on ${revDate}.`,
  toneName: 'amber',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('REVOCATION DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  o.customerId ? ['Customer ID', o.customerId, null, 'mono'] : null,
  ['Access status', 'Revoked', 'amber'],
  note ? ['Reason', note] : null,
  ['Revoked on', revDate],
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">If you believe this was done in error or need help with your licence access, please reply to our support team with your order number.</div>
${S.ctaButton({ label: 'VIEW YOUR ORDER →', url: o.orderUrl || d.L.orders })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const detailLines = [
    `- Product: ${prod}`,
    `- Order number: ${ordNo}`,
    o.customerId ? `- Customer ID: ${o.customerId}` : null,
    '- Access status: Revoked',
    note ? `- Reason: ${note}` : null,
    `- Revoked on: ${revDate}`,
  ].filter(Boolean);

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [`Your TradeStation Customer ID access for order ${ordNo} has been revoked by our team, and indicator access linked to that Customer ID has been removed.`],
    sections: [
      {
        heading: 'ACCESS STATUS UPDATE',
        lines: [note ? `Revocation reason: ${note}` : `Customer ID access for ${ordNo}${o.customerId ? ' (' + o.customerId + ')' : ''} was revoked on ${revDate}.`],
      },
      { heading: 'REVOCATION DETAILS', lines: detailLines },
    ],
    cta: { label: 'VIEW YOUR ORDER', url: o.orderUrl || d.L.orders },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
