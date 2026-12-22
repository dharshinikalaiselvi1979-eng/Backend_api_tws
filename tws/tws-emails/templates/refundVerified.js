'use strict';
const S = require('./_shared');

const REFUND_STEPS = ['Refund requested', 'Under review', 'Refund processed'];

module.exports = function buildRefundVerified(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Refund Review Information – Trader WorkStation';
    const preheader = 'How refund requests and review status work on your Trader WorkStation account.';
    const intro = 'If you submitted a refund request on an eligible purchase, you can track its review status anytime from your Trader WorkStation orders page.';
    const headerHtml = S.brandHeader(d, { badgeText: 'REFUND INFO', badgeTone: 'amber', accentColor: S.COLORS.amber });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Refund Request Information</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'ORDER & REFUND STATUS', text: 'No order details or pending charges are attached to this notice. Check your orders page to view your own purchases.', toneName: 'blue' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDERS →', url: d.L.orders }, { label: 'Contact support', url: d.L.security })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
For assistance, please contact our support team.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ lines: ['Check your orders page to view your own purchases and any refund status.'] }],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      secondary: { label: 'Contact support', url: d.L.security },
      closing: ['For assistance, please contact our support team.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Product';
  const reqDate = S.formatDate(o.requestDate || o.date);
  const statusText = o.refundStatus || 'Under review';
  const cardLine = o.cardBrand && o.cardLast4 ? `${o.cardBrand} ending in ${o.cardLast4}` : '';
  const subject = `Refund Request Received – Order ${ordNo}`;
  const preheader = "We've received your refund request.";

  const headerHtml = S.brandHeader(d, {
    badgeText: 'REFUND UNDER REVIEW',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Refund Request Received</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">We've received your refund request for your Trader WorkStation purchase and opened a review ticket.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({
  title: 'REVIEW IN PROGRESS',
  text: 'Your request is currently being reviewed. This email confirms receipt of your request and does not mean the refund has been processed yet. We will notify you as soon as there is an update.',
  toneName: 'amber',
})}
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.stepTrack('REFUND PROGRESS', REFUND_STEPS, 2)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('REFUND DETAILS', [
  ['Order number', ordNo, null, 'mono'],
  ['Product', prod],
  ['Request date', reqDate],
  cardLine ? ['Original method', cardLine] : null,
  ['Status', statusText, 'amber'],
].filter(Boolean), o.amount ? { label: 'Requested Amount', value: o.amount } : null)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW ORDER DETAILS →', url: o.orderUrl || d.L.orders }, { label: 'Contact support', url: d.L.security })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
For assistance, please contact our support team.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ["We've received your refund request for your Trader WorkStation purchase."],
    sections: [
      {
        heading: 'REFUND DETAILS',
        lines: [
          `- Order number: ${ordNo}`,
          `- Product: ${prod}`,
          `- Request date: ${reqDate}`,
          cardLine ? `- Original method: ${cardLine}` : null,
          `- Status: ${statusText}`,
          o.amount ? `- Requested amount: ${o.amount}` : null,
        ].filter(Boolean),
      },
      {
        lines: [
          'Your request is currently being reviewed. This email confirms receipt of your request and does not mean the refund has been processed.',
          "We'll notify you when there is an update.",
        ],
      },
    ],
    cta: { label: 'VIEW ORDER DETAILS', url: o.orderUrl || d.L.orders },
    secondary: { label: 'Contact support', url: d.L.security },
    closing: ['For assistance, please contact our support team.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
