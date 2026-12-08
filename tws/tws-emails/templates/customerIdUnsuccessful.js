'use strict';
const S = require('./_shared');

// Sent when the TradeStation Customer ID on an order could not be verified and must be entered again.
module.exports = function buildCustomerIdUnsuccessful(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'TradeStation Indicator';
  const subject = `Action Needed: Customer ID Could Not Be Verified – ${ordNo}`;
  const preheader = 'We could not verify your TradeStation Customer ID. Please enter it again.';
  const note = o.note ? String(o.note).slice(0, 300) : '';
  const url = o.orderUrl || d.L.activate;

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ACTION REQUIRED',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">We Could Not Verify Your Customer ID</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">The TradeStation Customer ID on your order could not be confirmed, so your indicator has not been released yet.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: 'ACTION REQUIRED', text: note ? `Note from us: ${note}` : 'Please open your order page, check the Customer ID and enter it again.', toneName: 'amber' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('ORDER DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  ['Status', 'Customer ID needs a correction', 'amber'],
])}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">Never share your TradeStation password with anyone. We will never ask for it.</div>
${S.ctaButton({ label: 'ENTER CUSTOMER ID AGAIN →', url })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['We could not verify the TradeStation Customer ID on your order, so your indicator has not been released yet.'],
    sections: [
      { heading: 'ACTION REQUIRED', lines: [note ? `Note from us: ${note}` : 'Please open your order page, check the Customer ID and enter it again.'] },
      { heading: 'ORDER DETAILS', lines: [`- Product: ${prod}`, `- Order number: ${ordNo}`, '- Status: Customer ID needs a correction'] },
    ],
    cta: { label: 'ENTER CUSTOMER ID AGAIN', url },
    closing: ['Never share your TradeStation password with anyone.', 'Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
