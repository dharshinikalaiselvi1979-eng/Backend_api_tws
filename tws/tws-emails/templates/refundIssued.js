'use strict';
const S = require('./_shared');

const REFUND_STEPS = ['Refund requested', 'Under review', 'Refund processed'];

module.exports = function buildRefundIssued(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Refund Information – Trader WorkStation';
    const preheader = 'Check your refund status and billing history in your Trader WorkStation account.';
    const intro = 'If a refund has been processed for an order on your account, you can verify its status on your Trader WorkStation orders page.';
    const headerHtml = S.brandHeader(d, { badgeText: 'REFUND INFO', badgeTone: 'green', accentColor: S.COLORS.green });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Refund Status &amp; Billing</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'YOUR ORDERS PAGE', text: 'Only orders placed with your email address show refund status and billing details in your account.', toneName: 'blue' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDERS →', url: d.L.orders })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      closing: ['Thank you.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Product';
  const refDate = S.formatDate(o.refundDate || o.date);
  const refCode = o.refundReference || o.refundId || '';
  const cardLine = o.cardBrand && o.cardLast4 ? `${o.cardBrand} ending in ${o.cardLast4}` : '';
  const subject = ordNo ? `Refund Processed Successfully – Order ${ordNo}` : 'Refund Processed Successfully – Trader WorkStation';
  const preheader = 'Your refund has been successfully processed.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'REFUND PROCESSED',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Refund Processed Successfully</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your refund has been successfully processed through our payment provider and sent back to your original payment method.</div>
</td></tr>

${o.amount ? `<tr><td style="padding-bottom:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.greenBg}" style="background-color:${S.COLORS.greenBg};border:1px solid ${S.COLORS.greenBorder};border-radius:14px;">
<tr><td align="center" style="padding:20px 18px;">
<div style="font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${S.COLORS.greenText};font-family:${S.FONT};">REFUNDED AMOUNT</div>
<div style="font-size:34px;line-height:1.15;font-weight:900;color:${S.COLORS.text};margin:6px 0;font-family:${S.FONT};">${S.esc(o.amount)}</div>
${refCode ? `<div style="font-size:12px;color:${S.COLORS.body};font-family:${S.MONO};">Reference: ${S.esc(refCode)}</div>` : ''}
</td></tr>
</table>
</td></tr>` : ''}

<tr><td style="padding-bottom:16px;">
${S.stepTrack('REFUND PROGRESS', REFUND_STEPS, 4)}
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.detailsTable('REFUND CONFIRMATION', [
  ['Order number', ordNo, null, 'mono'],
  ['Product', prod],
  ['Refund date', refDate],
  ['Refund status', 'Successfully processed', 'green'],
  cardLine ? ['Returned to', cardLine] : null,
  refCode ? ['Refund reference', refCode, null, 'mono'] : null,
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({
  title: 'BANK SETTLEMENT TIMELINE',
  text: 'Depending on your bank or payment provider, it may take additional business days for the refunded amount to appear on your statement.',
  toneName: 'blue',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW REFUND DETAILS →', url: o.orderUrl || d.L.orders })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for your understanding.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['Your refund has been successfully processed through our payment provider.'],
    sections: [
      {
        heading: 'REFUND CONFIRMATION',
        lines: [
          `- Order number: ${ordNo}`,
          `- Product: ${prod}`,
          `- Refund date: ${refDate}`,
          '- Refund status: Successfully processed',
          cardLine ? `- Returned to: ${cardLine}` : null,
          refCode ? `- Refund reference: ${refCode}` : null,
          o.amount ? `- Refunded amount: ${o.amount}` : null,
        ].filter(Boolean),
      },
      { lines: ['Depending on your bank or payment provider, it may take additional time for the refunded amount to appear in your account.'] },
    ],
    cta: { label: 'VIEW REFUND DETAILS', url: o.orderUrl || d.L.orders },
    closing: ['Thank you for your understanding.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
