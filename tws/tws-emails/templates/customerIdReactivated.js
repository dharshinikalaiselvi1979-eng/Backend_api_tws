'use strict';
const S = require('./_shared');

// Sent when an Admin or Nathan reactivates a previously revoked TradeStation Customer ID.
module.exports = function buildCustomerIdReactivated(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'TradeStation Indicator';
  const note = o.note ? String(o.note).slice(0, 300) : '';
  const reactDate = S.formatDate(o.reactivatedDate || o.decidedAt || o.date);
  const subject = 'Your TWS Customer ID Access Has Been Reactivated';
  const preheader = `Your TradeStation Customer ID access for ${ordNo} has been restored.`;

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ACCESS REACTIVATED',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Customer ID Access Reactivated</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Good news! Your TradeStation Customer ID access for order ${ordNo} has been restored by our team, and your indicator access is now active again.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({
  title: 'ACCESS RESTORED',
  text: note ? `Note: ${note}` : `Customer ID access for ${ordNo}${o.customerId ? ' (' + o.customerId + ')' : ''} was reactivated on ${reactDate}.`,
  toneName: 'green',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('REACTIVATION DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  o.customerId ? ['Customer ID', o.customerId, null, 'mono'] : null,
  ['Access status', 'Active (Reactivated)', 'green'],
  note ? ['Note', note] : null,
  ['Reactivated on', reactDate],
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">You can open your order page anytime to view your licence keys and download access.</div>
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
    '- Access status: Active (Reactivated)',
    note ? `- Note: ${note}` : null,
    `- Reactivated on: ${reactDate}`,
  ].filter(Boolean);

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [`Good news! Your TradeStation Customer ID access for order ${ordNo} has been restored by our team, and your indicator access is now active again.`],
    sections: [
      {
        heading: 'ACCESS RESTORED',
        lines: [note ? `Note: ${note}` : `Customer ID access for ${ordNo}${o.customerId ? ' (' + o.customerId + ')' : ''} was reactivated on ${reactDate}.`],
      },
      { heading: 'REACTIVATION DETAILS', lines: detailLines },
    ],
    cta: { label: 'VIEW YOUR ORDER', url: o.orderUrl || d.L.orders },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
