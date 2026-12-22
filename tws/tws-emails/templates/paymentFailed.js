'use strict';
const S = require('./_shared');

// Sent when Stripe reports that a payment attempt for an order failed.
module.exports = function buildPaymentFailed(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Payment Information – Trader WorkStation';
    const preheader = 'Information about payment attempts on your Trader WorkStation account.';
    const intro = 'If you recently attempted a checkout payment that could not be completed, no money was taken. You can review your orders or contact support if you need help.';
    const headerHtml = S.brandHeader(d, { badgeText: 'PAYMENT NOTICE', badgeTone: 'amber', accentColor: S.COLORS.amber });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Payment Information</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: 'NO CHARGE TAKEN', text: 'If you did not attempt a payment recently, no action is needed and you can safely ignore this notice.', toneName: 'amber' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDERS →', url: d.L.orders }, { label: 'Contact support', url: d.L.security })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ heading: 'NO CHARGE TAKEN', lines: ['If you did not attempt a payment recently, no action is needed.'] }],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      secondary: { label: 'Contact support', url: d.L.security },
      closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation order';
  const subject = `Payment Unsuccessful – ${ordNo}`;
  const preheader = 'Your payment could not be completed. No money was taken for this order.';
  const reason = o.reason ? String(o.reason).slice(0, 200) : 'The payment was declined.';
  const retryUrl = o.orderUrl || d.L.orders;

  const headerHtml = S.brandHeader(d, {
    badgeText: 'PAYMENT NOT COMPLETED',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your Payment Was Not Completed</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">We could not complete the payment for your order. Your order has not been confirmed yet.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: 'NO CHARGE TAKEN', text: `No money was taken for order ${ordNo}. You can try again with the same or another card.`, toneName: 'amber' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('PAYMENT DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  ['Reason', reason],
  ['Payment status', 'Not completed', 'amber'],
])}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">If the problem continues, contact your bank or card provider, or reply to this email and we will help.</div>
${S.ctaButton({ label: 'TRY PAYMENT AGAIN →', url: retryUrl })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['We could not complete the payment for your order. Your order has not been confirmed yet. No money was taken.'],
    sections: [{
      heading: 'PAYMENT DETAILS',
      lines: [`- Product: ${prod}`, `- Order number: ${ordNo}`, `- Reason: ${reason}`, '- Payment status: Not completed'],
    }],
    cta: { label: 'TRY PAYMENT AGAIN', url: retryUrl },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
