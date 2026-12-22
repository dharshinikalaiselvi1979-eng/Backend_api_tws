'use strict';
const S = require('./_shared');

module.exports = function buildOrderCompleted(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Trader WorkStation – Account & Reviews';
    const preheader = 'Manage your purchases or share feedback on Trader WorkStation.';
    const intro = 'You can review your purchases in your dashboard or leave a review to help fellow traders choose the right tools.';
    const headerHtml = S.brandHeader(d, { badgeText: 'ACCOUNT', badgeTone: 'green', accentColor: S.COLORS.green });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Thank You for Visiting Trader WorkStation</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.panelAlt}" style="background-color:${S.COLORS.panelAlt};border:1px solid ${S.COLORS.blueBorder};border-radius:12px;">
<tr><td style="padding:16px 18px;">
<div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${S.COLORS.link};font-family:${S.FONT};">SHARE YOUR EXPERIENCE</div>
<div style="font-size:13px;line-height:1.6;color:${S.COLORS.body};margin-top:6px;font-family:${S.FONT};">If you use any Trader WorkStation tools, leave a quick review to share your experience.</div>
</td></tr>
</table>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'OPEN YOUR DASHBOARD →', url: d.L.account }, { label: 'Write a review', url: d.L.review })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      cta: { label: 'OPEN YOUR DASHBOARD', url: d.L.account },
      secondary: { label: 'Write a review', url: d.L.review },
      closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Product';
  const dlDate = S.formatDate(o.downloadDate || o.date);
  const headline = o.isFirstOrder
    ? 'First Order Completed — Thank You!'
    : 'Your Download Is Complete!';
  const subject = `Download Completed – ${prod}`;
  const preheader = 'Your product download is complete.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ORDER COMPLETED',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">${S.esc(headline)}</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your product download has been completed successfully. You can return to your order page anytime to review your purchase and access links.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({
  title: 'FULFILLMENT COMPLETE',
  text: `${prod} (${ordNo}) was downloaded on ${dlDate}. Your access links remain available in your account.`,
  toneName: 'green',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('DOWNLOAD DETAILS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  ['Download date', dlDate],
  ['Status', 'Download completed', 'green'],
])}
</td></tr>

<tr><td style="padding-bottom:18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.panelAlt}" style="background-color:${S.COLORS.panelAlt};border:1px solid ${S.COLORS.blueBorder};border-radius:12px;">
<tr><td style="padding:16px 18px;">
<div style="font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${S.COLORS.link};font-family:${S.FONT};">SHARE YOUR EXPERIENCE</div>
<div style="font-size:13px;line-height:1.6;color:${S.COLORS.body};margin-top:6px;font-family:${S.FONT};">Finding value in your Trader WorkStation resource? Leave a quick review to help fellow traders choose the right tools.</div>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR PURCHASE →', url: o.orderUrl || d.L.orders }, { label: 'Write a review', url: d.L.review })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ['Your product download has been completed successfully.'],
    sections: [
      {
        heading: 'DOWNLOAD DETAILS',
        lines: [
          `- Product: ${prod}`,
          `- Order number: ${ordNo}`,
          `- Download date: ${dlDate}`,
          '- Status: Download completed',
        ],
      },
      { lines: ['You can return to your order page to review your purchase and available access links.'] },
    ],
    cta: { label: 'VIEW YOUR PURCHASE', url: o.orderUrl || d.L.orders },
    secondary: { label: 'Write a review', url: d.L.review },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
