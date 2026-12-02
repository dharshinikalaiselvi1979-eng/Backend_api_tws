'use strict';
const S = require('./_shared');

const ACTIVATION_STEPS = ['Order placed', 'Customer ID entered', 'Verified', 'Pack sent', 'Downloaded'];

module.exports = function buildCustomerIdVerified(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'TradeStation Indicator';
  const verDate = S.formatDate(o.verificationDate || o.date);
  const subject = `Customer ID Verified Successfully – ${prod}`;
  const preheader = 'Your TradeStation Customer ID has been verified.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'VERIFICATION COMPLETE',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your Customer ID Is Verified!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Good news! Your TradeStation Customer ID has been successfully verified and cleared for indicator delivery.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({
  title: 'VERIFICATION APPROVED',
  text: `Order ${ordNo}${o.customerId ? ' (Customer ID ' + o.customerId + ')' : ''} passed verification on ${verDate}.`,
  toneName: 'green',
})}
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.stepTrack('ACTIVATION PIPELINE', ACTIVATION_STEPS, 4)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('VERIFICATION DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  o.customerId ? ['Customer ID', o.customerId, null, 'mono'] : null,
  ['Verification status', 'Successful', 'green'],
  ['Verified on', verDate],
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">Your order can now proceed to the next activation stage. We'll send you another notification as soon as your product pack is ready.</div>
${S.ctaButton({ label: 'VIEW ACTIVATION STATUS →', url: o.orderUrl || d.L.activate })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['Good news! Your TradeStation Customer ID has been successfully verified.'],
    sections: [
      {
        heading: 'VERIFICATION DETAILS',
        lines: [
          `- Product: ${prod}`,
          `- Order number: ${ordNo}`,
          o.customerId ? `- Customer ID: ${o.customerId}` : null,
          '- Verification status: Successful',
          `- Verified on: ${verDate}`,
        ].filter(Boolean),
      },
      { lines: ["Your order can now proceed to the next activation stage. We'll send you another notification when your product pack is ready."] },
    ],
    cta: { label: 'VIEW ACTIVATION STATUS', url: o.orderUrl || d.L.activate },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
