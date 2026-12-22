'use strict';
const S = require('./_shared');

const SUBSCRIPTION_ACTIVATION_STEPS = ['Order placed', 'Payment confirmed', 'Subscription active', 'Pack sent', 'Ready to download'];

module.exports = function buildPackSent(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  if (!ordNo) {
    const subject = 'Trader WorkStation – Product Access Information';
    const preheader = 'Manage your purchases and active subscriptions in your account dashboard.';
    const intro = 'When you purchase a Trader WorkStation product, your files and subscription details become available inside your account dashboard.';
    const headerHtml = S.brandHeader(d, { badgeText: 'PRODUCT ACCESS', badgeTone: 'blue', accentColor: S.COLORS.blue });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Access Your Purchases</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'ACCOUNT ACCESS', text: 'Only customers with a paid, active order can download product files from their dashboard.', toneName: 'blue' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'OPEN YOUR DASHBOARD →', url: d.L.account })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
If you need help with your account, contact our support team.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ lines: ['Only customers with a paid, active order can download product files from their dashboard.'] }],
      cta: { label: 'OPEN YOUR DASHBOARD', url: d.L.account },
      closing: ['The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Pack';
  const delivDate = S.formatDate(o.deliveryDate || o.date);
  const subFrom = o.subscriptionFrom || '';
  const subTo = o.subscriptionTo || '';
  const subItems = Array.isArray(o.subscriptionItems) ? o.subscriptionItems.filter(it => it && (it.subscriptionFrom || it.subscriptionTo)) : [];
  const steps = SUBSCRIPTION_ACTIVATION_STEPS;
  const accessReminder = 'Use the secure link below to access your product files and subscription details. Keep your account credentials and order link private.';
  const subject = `Your Product Pack Is Ready – ${prod}`;
  const preheader = 'Your files have been delivered and are ready to access.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'PACK DELIVERED',
    badgeTone: 'green',
    accentColor: S.COLORS.blue,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your Product Pack Is Ready!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your product pack is ready! We've successfully sent the purchased files associated with your order.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0d1b3e" style="background-color:#0d1b3e;border:1px solid ${S.COLORS.blue};border-radius:14px;">
<tr><td style="padding:18px 20px;">
<div style="font-size:10px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${S.COLORS.cyan};font-family:${S.FONT};">DIGITAL DELIVERY VAULT &bull; READY FOR ACCESS</div>
<div style="font-size:18px;font-weight:900;color:${S.COLORS.text};margin-top:6px;font-family:${S.FONT};">${S.esc(prod)}</div>
<div style="font-size:13px;color:${S.COLORS.body};margin-top:6px;font-family:${S.FONT};">Delivered on ${S.esc(delivDate)} &bull; Order ${S.esc(ordNo)}</div>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.detailsTable('PRODUCT DELIVERY', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  subFrom ? ['Subscription From', subFrom, 'green'] : null,
  subTo ? ['Subscription To', subTo, 'green'] : null,
  ['Delivery status', 'Successfully sent', 'green'],
  ['Delivery date', delivDate],
].filter(Boolean))}
</td></tr>

${subItems.length > 1 ? `<tr><td style="padding-bottom:16px;">
${S.detailsTable('PRODUCT SUBSCRIPTION PERIODS', subItems.map((it) => [
  `${it.name} (Qty ${it.quantity} · ${it.durationMonths} mo)`,
  `${it.subscriptionFrom || '—'} → ${it.subscriptionTo || '—'}`,
]))}
</td></tr>` : ''}

<tr><td style="padding-bottom:16px;">
${S.stepTrack('ACTIVATION PIPELINE', steps, 4)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({
  title: 'ACCESS & SECURITY REMINDER',
  text: accessReminder,
  toneName: 'blue',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'ACCESS YOUR PRODUCT PACK →', url: o.orderUrl || d.L.downloads })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
If you experience any difficulty accessing your files, contact our support team.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ["Your product pack is ready! We've successfully sent the purchased files associated with your order."],
    sections: [
      {
        heading: 'PRODUCT DELIVERY',
        lines: [
          `- Product: ${prod}`,
          `- Order number: ${ordNo}`,
          subFrom ? `- Subscription From: ${subFrom}` : null,
          subTo ? `- Subscription To: ${subTo}` : null,
          '- Delivery status: Successfully sent',
          `- Delivery date: ${delivDate}`,
        ].filter(Boolean),
      },
      {
        lines: [
          'Use the secure link below to access your product files.',
          'Please keep your purchase and activation details safe. If you experience any difficulty accessing your files, contact our support team.',
        ],
      },
    ],
    cta: { label: 'ACCESS YOUR PRODUCT PACK', url: o.orderUrl || d.L.downloads },
    closing: ['The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
