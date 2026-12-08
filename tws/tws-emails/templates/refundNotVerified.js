'use strict';
const S = require('./_shared');

// Sent when a refund request could not be verified and was revoked by the owner.
module.exports = function buildRefundNotVerified(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'Trader WorkStation order';
  const subject = `Refund Request Not Verified – ${ordNo}`;
  const preheader = 'We could not verify your refund request. You can apply again or contact us.';
  const note = o.note ? String(o.note).slice(0, 300) : '';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'REFUND NOT VERIFIED',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">We Could Not Verify Your Refund</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your refund request for order ${ordNo} could not be verified, so no refund has been issued.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: 'NOT VERIFIED', text: note ? `Reason: ${note}` : 'Please contact us if you think this is a mistake.', toneName: 'amber' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('REFUND DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  ['Refund status', 'Not verified', 'amber'],
  ['Decision date', S.formatDate(o.decisionDate || o.date)],
])}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">If you have more proof of your payment, you can apply again from your dashboard while the refund window is open.</div>
${S.ctaButton({ label: 'OPEN YOUR DASHBOARD →', url: o.orderUrl || d.L.account })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [`Your refund request for order ${ordNo} could not be verified, so no refund has been issued.`],
    sections: [
      { heading: 'NOT VERIFIED', lines: [note ? `Reason: ${note}` : 'Please contact us if you think this is a mistake.'] },
      { heading: 'REFUND DETAILS', lines: [`- Product: ${prod}`, `- Order number: ${ordNo}`, '- Refund status: Not verified'] },
    ],
    cta: { label: 'OPEN YOUR DASHBOARD', url: o.orderUrl || d.L.account },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
