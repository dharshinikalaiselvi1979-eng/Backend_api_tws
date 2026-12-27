'use strict';
const S = require('./_shared');

const ACTIVATED_STEPS = [
  'Order placed',
  'Payment confirmed',
  '72-hour waiting period',
  'Subscription activated',
  'Product access unlocked',
];

module.exports = function buildSubscriptionActivated(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  const isPreview = Boolean(d.extra && d.extra.isPreview);
  const isTestSample = Boolean(d.extra && d.extra.testSample);
  const hasOrder = Boolean(ordNo);

  if (!hasOrder && !isPreview && !isTestSample) {
    const subject = 'Trader WorkStation – Subscription Access Information';
    const preheader = 'Manage your active subscriptions and purchased products in your account dashboard.';
    const intro = 'Once a subscription completes its 72-hour waiting period, access to your purchased Trader WorkStation product unlocks automatically in your account dashboard.';
    const headerHtml = S.brandHeader(d, { badgeText: 'SUBSCRIPTION ACCESS', badgeTone: 'green', accentColor: S.COLORS.green });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Access Your Subscriptions</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({
  title: 'ACTIVE ACCOUNT ACCESS',
  text: 'Only paid, active subscriptions linked to your email address grant access to purchased products in your account dashboard.',
  toneName: 'green',
})}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'OPEN YOUR DASHBOARD →', url: d.L.account })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ heading: 'ACTIVE ACCOUNT ACCESS', lines: ['Open your dashboard to manage your active subscriptions and product access.'] }],
      cta: { label: 'OPEN YOUR DASHBOARD', url: d.L.account },
      closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }

  const useSample = !hasOrder && (isPreview || isTestSample);
  const prod = o.product || (useSample ? 'Sample Subscription Pack' : 'Trader WorkStation Pack');
  const actDateTime = o.activationDateTime || o.subscriptionFrom || (useSample ? 'Dec 30, 2026, 12:00 UTC' : '');
  const subDuration = o.subscriptionDuration || (useSample ? '1 calendar month' : '1 calendar month');
  const expiryDate = o.subscriptionTo || (useSample ? 'Jan 30, 2027, 12:00 UTC' : '');
  const subItems = Array.isArray(o.subscriptionItems) ? o.subscriptionItems.filter(it => it && (it.subscriptionFrom || it.subscriptionTo)) : [];

  const rightMeta = hasOrder ? ordNo : (isPreview ? 'SAMPLE PREVIEW' : 'TEST EMAIL');
  const accessNotice = 'Your subscription is now active and your full purchased duration is underway. You can now access the purchased product from your dashboard and order page.';
  const subject = hasOrder
    ? `Your Subscription Is Now Active – ${prod} (${ordNo})`
    : `Your Subscription Is Now Active – ${prod}`;
  const preheader = 'Your 72-hour waiting period is complete. You can now access your purchased product.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'SUBSCRIPTION ACTIVE',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
    rightMeta,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your subscription is now active!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Your 72-hour waiting period has finished and your Trader WorkStation subscription is now active. You can now access your purchased product immediately.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.greenBg}" style="background-color:${S.COLORS.greenBg};border:1px solid ${S.COLORS.greenBorder};border-radius:14px;">
<tr><td style="padding:18px 20px;">
<div style="font-size:10px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${S.COLORS.greenText};font-family:${S.FONT};">SUBSCRIPTION ACTIVATED &bull; ACCESS UNLOCKED</div>
<div style="font-size:18px;font-weight:900;color:${S.COLORS.text};margin-top:6px;font-family:${S.FONT};">${S.esc(prod)}</div>
<div style="font-size:13px;color:${S.COLORS.body};margin-top:6px;font-family:${S.FONT};">You can now access your purchased product anytime via your account.</div>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('ACTIVE SUBSCRIPTION DETAILS', [
  ['Customer name', d.customerName],
  ['Product name', prod],
  hasOrder ? ['Order number', ordNo, null, 'mono'] : null,
  ['Subscription status', 'Active', 'green'],
  actDateTime ? ['Activation date & time', actDateTime, 'green'] : null,
  ['Subscription duration', subDuration],
  expiryDate ? ['Expiry date', expiryDate, 'green'] : null,
].filter(Boolean))}
</td></tr>

${subItems.length > 1 ? `<tr><td style="padding-bottom:18px;">
${S.detailsTable('ACTIVE PRODUCT PERIODS', subItems.map((it) => [
  `${it.name} (Qty ${it.quantity} · ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`})`,
  `${it.subscriptionFrom || '—'} → ${it.subscriptionTo || '—'}`,
]))}
</td></tr>` : ''}

<tr><td style="padding-bottom:18px;">
${S.stepTrack('SUBSCRIPTION ACTIVATION PIPELINE', ACTIVATED_STEPS, 6)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'PRODUCT ACCESS CONFIRMED', text: accessNotice, toneName: 'green' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'ACCESS YOUR PRODUCT →', url: o.orderUrl || d.L.account })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [
      'Your 72-hour waiting period has finished and your Trader WorkStation subscription is now active.',
      accessNotice,
    ],
    sections: [
      {
        heading: 'ACTIVE SUBSCRIPTION DETAILS',
        lines: [
          `- Customer name: ${d.customerName}`,
          `- Product name: ${prod}`,
          hasOrder ? `- Order number: ${ordNo}` : null,
          '- Subscription status: Active',
          actDateTime ? `- Activation date & time: ${actDateTime}` : null,
          `- Subscription duration: ${subDuration}`,
          expiryDate ? `- Expiry date: ${expiryDate}` : null,
        ].filter(Boolean),
      },
      subItems.length > 1 ? {
        heading: 'ACTIVE PRODUCT PERIODS',
        lines: subItems.map((it) => `- ${it.name} (Qty ${it.quantity}, ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`}): ${it.subscriptionFrom || '—'} -> ${it.subscriptionTo || '—'}`),
      } : null,
    ],
    cta: { label: 'ACCESS YOUR PRODUCT', url: o.orderUrl || d.L.account },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
