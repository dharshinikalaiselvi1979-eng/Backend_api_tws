'use strict';
const S = require('./_shared');

const PENDING_STEPS = [
  'Order placed',
  'Payment confirmed',
  '72-hour waiting period',
  'Subscription activated',
  'Product access unlocked',
];

module.exports = function buildSubscriptionPending(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  const isPreview = Boolean(d.extra && d.extra.isPreview);
  const isTestSample = Boolean(d.extra && d.extra.testSample);
  const hasOrder = Boolean(ordNo);

  if (!hasOrder && !isPreview && !isTestSample) {
    const subject = 'Trader WorkStation – Subscription Activation Schedule';
    const preheader = 'Subscriptions are scheduled to activate 72 hours after successful payment.';
    const intro = 'After a successful Stripe payment, Trader WorkStation schedules subscription activation exactly 72 hours later. The 72-hour waiting period is not counted toward your purchased subscription duration.';
    const headerHtml = S.brandHeader(d, { badgeText: 'SUBSCRIPTION NOTICE', badgeTone: 'amber', accentColor: S.COLORS.amber });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Subscription Activation Schedule</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({
  title: '72-HOUR WAITING PERIOD RULE',
  text: 'Only active orders linked to your email address have scheduled activation dates. View your orders and subscription status below.',
  toneName: 'amber',
})}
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
      sections: [{ heading: '72-HOUR WAITING PERIOD RULE', lines: ['View your orders and subscription schedule in your account.'] }],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }

  const useSample = !hasOrder && (isPreview || isTestSample);
  const prod = o.product || (useSample ? 'Sample Subscription Pack' : 'Trader WorkStation Pack');
  const payStatus = o.paymentStatus || 'Successful';
  const payDateTime = o.paymentDateTime || (useSample ? 'Dec 27, 2026, 12:00 UTC' : '');
  const schedAct = o.scheduledActivation || o.expectedActivation || o.subscriptionFrom || (useSample ? 'Dec 30, 2026, 12:00 UTC' : 'Scheduled (+72 hours)');
  const subDuration = o.subscriptionDuration || (useSample ? '1 calendar month' : '1 calendar month');
  const expectedExpiry = o.subscriptionTo || (useSample ? 'Jan 30, 2027, 12:00 UTC' : '');
  const subItems = Array.isArray(o.subscriptionItems) ? o.subscriptionItems.filter(it => it && (it.subscriptionFrom || it.subscriptionTo)) : [];

  const rightMeta = hasOrder ? ordNo : (isPreview ? 'SAMPLE PREVIEW' : 'TEST EMAIL');
  const waitingNotice = 'Your subscription activation is scheduled exactly 72 hours after successful payment. This 72-hour waiting period is NOT counted as part of your subscription duration—your purchased duration begins only after activation.';
  const subject = hasOrder
    ? `Subscription Pending Activation (72 Hours) – ${prod} (${ordNo})`
    : `Subscription Pending Activation (72 Hours) – ${prod}`;
  const preheader = 'Payment confirmed. Your subscription activates in 72 hours and the waiting period does not count against your duration.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'PENDING ACTIVATION',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your subscription activation is scheduled</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Thank you for your payment with Trader WorkStation. Your payment has been confirmed and your subscription is scheduled for automatic activation exactly 72 hours after payment.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: '72-HOUR ACTIVATION SCHEDULE', text: waitingNotice, toneName: 'amber' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('SUBSCRIPTION SCHEDULE', [
  ['Customer name', d.customerName],
  ['Product name', prod],
  hasOrder ? ['Order number', ordNo, null, 'mono'] : null,
  ['Payment status', payStatus, 'green'],
  payDateTime ? ['Payment date & time', payDateTime] : null,
  ['Scheduled activation (+72h)', schedAct, 'amber'],
  ['Subscription duration', subDuration],
  expectedExpiry ? ['Expected expiry date', expectedExpiry, 'blue'] : null,
].filter(Boolean))}
</td></tr>

${subItems.length > 1 ? `<tr><td style="padding-bottom:18px;">
${S.detailsTable('PRODUCT SUBSCRIPTION SCHEDULE', subItems.map((it) => [
  `${it.name} (Qty ${it.quantity} · ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`})`,
  `Activation: ${it.expectedActivation || it.subscriptionFrom || '—'} · Expiry: ${it.subscriptionTo || '—'}`,
]))}
</td></tr>` : ''}

<tr><td style="padding-bottom:18px;">
${S.stepTrack('SUBSCRIPTION ACTIVATION PIPELINE', PENDING_STEPS, 3)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW ORDER & STATUS →', url: o.orderUrl || d.L.orders })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [
      'Thank you for your payment with Trader WorkStation. Your payment has been confirmed and your subscription activation is scheduled exactly 72 hours after payment.',
      waitingNotice,
    ],
    sections: [
      {
        heading: 'SUBSCRIPTION SCHEDULE',
        lines: [
          `- Customer name: ${d.customerName}`,
          `- Product name: ${prod}`,
          hasOrder ? `- Order number: ${ordNo}` : null,
          `- Payment status: ${payStatus}`,
          payDateTime ? `- Payment date & time: ${payDateTime}` : null,
          `- Scheduled activation (+72h): ${schedAct}`,
          `- Subscription duration: ${subDuration}`,
          expectedExpiry ? `- Expected expiry date: ${expectedExpiry}` : null,
        ].filter(Boolean),
      },
      subItems.length > 1 ? {
        heading: 'PRODUCT SUBSCRIPTION SCHEDULE',
        lines: subItems.map((it) => `- ${it.name} (Qty ${it.quantity}, ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`}): Activation ${it.expectedActivation || it.subscriptionFrom || '—'} -> Expiry ${it.subscriptionTo || '—'}`),
      } : null,
    ],
    cta: { label: 'VIEW ORDER & STATUS', url: o.orderUrl || d.L.orders },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
