'use strict';
const S = require('./_shared');

module.exports = function buildPaymentReceived(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Trader WorkStation – Payment & Billing History';
    const preheader = 'Check your confirmed payments and billing receipts in your account.';
    const intro = 'You can review any confirmed payments, receipts, and active orders associated with your Trader WorkStation account anytime.';
    const headerHtml = S.brandHeader(d, { badgeText: 'BILLING', badgeTone: 'green', accentColor: S.COLORS.green });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your Payment History</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'YOUR RECEIPTS', text: 'If you have completed a purchase with this email address, your receipts and subscription dates are available on your orders page.', toneName: 'blue' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDERS →', url: d.L.orders })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ lines: ['If you have completed a purchase with this email address, your receipts are available on your orders page.'] }],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Product';
  const payDate = S.formatDate(o.date);
  const txRef = o.transactionId || o.paymentIntent || '';
  const cardLine = o.cardBrand && o.cardLast4 ? `${o.cardBrand} ending in ${o.cardLast4}` : '';
  const subject = ordNo ? `Payment Successful – Your TWS Order ${ordNo}` : 'Payment Successful – Your Trader WorkStation Order';
  const preheader = 'Your payment has been successfully confirmed.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'PAYMENT CONFIRMED',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your payment was successful!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Great news! Your payment has been successfully processed and confirmed via Stripe.</div>
</td></tr>

${o.amount ? `<tr><td style="padding-bottom:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.greenBg}" style="background-color:${S.COLORS.greenBg};border:1px solid ${S.COLORS.greenBorder};border-radius:14px;">
<tr><td align="center" style="padding:20px 18px;">
<div style="font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${S.COLORS.greenText};font-family:${S.FONT};">AMOUNT PAID IN FULL</div>
<div style="font-size:34px;line-height:1.15;font-weight:900;color:${S.COLORS.text};margin:6px 0;font-family:${S.FONT};">${S.esc(o.amount)}</div>
<div style="font-size:12px;color:${S.COLORS.body};font-family:${S.FONT};">Paid on ${S.esc(payDate)}${cardLine ? ' &bull; ' + S.esc(cardLine) : ''}</div>
</td></tr>
</table>
</td></tr>` : ''}

<tr><td style="padding-bottom:18px;">
${S.detailsTable('PAYMENT RECEIPT', [
  ['Order number', ordNo, null, 'mono'],
  ['Product', prod],
  ['Payment date', payDate],
  ['Payment status', 'Successful', 'green'],
  cardLine ? ['Payment method', cardLine] : null,
  txRef ? ['Transaction reference', txRef, null, 'mono'] : null,
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">Your purchase is now confirmed. You can view your order details and billing receipt using the button below.</div>
${S.ctaButton({ label: 'VIEW PAYMENT DETAILS →', url: o.orderUrl || d.L.orders }, o.receiptUrl ? { label: 'View Stripe receipt', url: o.receiptUrl } : null)}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['Great news! Your payment has been successfully processed.'],
    sections: [
      {
        heading: 'PAYMENT RECEIPT',
        lines: [
          `- Order number: ${ordNo}`,
          `- Product: ${prod}`,
          `- Payment date: ${payDate}`,
          '- Payment status: Successful',
          cardLine ? `- Payment method: ${cardLine}` : null,
          txRef ? `- Transaction reference: ${txRef}` : null,
          o.amount ? `- Amount paid: ${o.amount}` : null,
        ].filter(Boolean),
      },
      { lines: ['Your purchase is now confirmed. You can view your order details using the button below.'] },
    ],
    cta: { label: 'VIEW PAYMENT DETAILS', url: o.orderUrl || d.L.orders },
    secondary: o.receiptUrl ? { label: 'View Stripe receipt', url: o.receiptUrl } : null,
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
