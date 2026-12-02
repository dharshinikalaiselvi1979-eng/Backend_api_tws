'use strict';
const S = require('./_shared');

module.exports = function buildOrderPlaced(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'Trader WorkStation Product';
  const ordDate = S.formatDate(o.date);
  const ordStatus = o.orderStatus || (o.needsCustomerId ? 'Awaiting Customer ID' : 'Confirmed');
  const nextInfo = o.needsCustomerId
    ? 'To activate your TradeStation indicator, submit your TradeStation Customer ID from your order page so we can verify and prepare your pack.'
    : "We'll keep you informed as your order progresses and your digital access is ready on your order page.";
  const subject = `Your Trader WorkStation Order Has Been Received – ${ordNo}`;
  const preheader = 'Your order details are ready to review.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ORDER RECEIVED',
    badgeTone: 'blue',
    accentColor: S.COLORS.blue,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">We have received your order!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Thank you for placing your order with Trader WorkStation. We've received your order successfully.</div>
</td></tr>

<tr><td style="padding-bottom:14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0d1a38" style="background-color:#0d1a38;border:1px solid ${S.COLORS.blueBorder};border-radius:12px;">
<tr><td style="padding:16px 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle">
<div style="font-size:10px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:${S.COLORS.link};font-family:${S.FONT};">PURCHASED ITEM</div>
<div style="font-size:17px;font-weight:800;color:${S.COLORS.text};margin-top:4px;font-family:${S.FONT};">${S.esc(prod)}</div>
</td>
<td align="right" valign="middle" style="padding-left:12px;">
${S.pill(ordStatus, o.needsCustomerId ? 'amber' : 'green')}
</td>
</tr></table>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('ORDER SUMMARY', [
  ['Order number', ordNo, null, 'mono'],
  ['Product', prod],
  ['Order date', ordDate],
  ['Order status', ordStatus, o.needsCustomerId ? 'amber' : 'green'],
], o.amount ? { label: 'Order Total', value: o.amount } : null)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'NEXT STEP', text: nextInfo, toneName: 'blue' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDER →', url: o.orderUrl || d.L.orders })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for shopping with Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ["Thank you for placing your order with Trader WorkStation. We've received your order successfully."],
    sections: [
      {
        heading: 'ORDER SUMMARY',
        lines: [
          `- Order number: ${ordNo}`,
          `- Product: ${prod}`,
          `- Order date: ${ordDate}`,
          `- Order status: ${ordStatus}`,
          o.amount ? `- Amount: ${o.amount}` : null,
        ].filter(Boolean),
      },
      { heading: 'NEXT STEP', lines: [nextInfo] },
    ],
    cta: { label: 'VIEW YOUR ORDER', url: o.orderUrl || d.L.orders },
    closing: ['Thank you for shopping with Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
