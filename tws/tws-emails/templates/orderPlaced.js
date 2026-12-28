'use strict';
const S = require('./_shared');

module.exports = function buildOrderPlaced(d) {
  const o = d.order || {};
  const ordNo = S.formatOrderNo(o.id);
  const hasOrder = Boolean(ordNo);
  if (!hasOrder) {
    const subject = 'Trader WorkStation – Your Orders';
    const preheader = 'View your orders and purchases in your Trader WorkStation account.';
    const intro = 'Thank you for being with Trader WorkStation. You can view your order history and purchases in your account at any time.';
    const headerHtml = S.brandHeader(d, { badgeText: 'ORDERS', badgeTone: 'blue', accentColor: S.COLORS.blue });
    const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Your Trader WorkStation Orders</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro)}</div>
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'ORDER HISTORY', text: 'Only orders placed with your email address appear in your account. Open your orders page below to check your purchases.', toneName: 'blue' })}
</td></tr>
<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDERS →', url: d.L.orders })}
</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for visiting Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;
    const text = S.buildPlainText({
      greeting: `Hello ${d.customerName},`,
      intro: [intro],
      sections: [{ heading: 'ORDER HISTORY', lines: ['Only orders placed with your email address appear in your account.'] }],
      cta: { label: 'VIEW YOUR ORDERS', url: d.L.orders },
      closing: ['Thank you for visiting Trader WorkStation.', 'The Trader WorkStation Team'],
    });
    return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
  }
  const prod = o.product || 'Trader WorkStation Product';
  const ordDate = S.formatDate(o.date);
  const ordStatus = o.orderStatus || (o.isRenewal ? 'Subscription Extended' : 'Confirmed');
  const payStatus = o.paymentStatus || 'Successful';
  const cardLine = (o.cardBrand && o.cardLast4) ? `${o.cardBrand} ending in ${o.cardLast4}` : (o.cardBrand || '');
  const txRef = o.transactionId || o.paymentIntent || '';
  const keys = Array.isArray(o.licenseKeys) ? o.licenseKeys.filter(Boolean) : [];
  const payDateTime = o.paymentDateTime || '';
  const expectedAct = o.expectedActivation || o.subscriptionFrom || '';
  const subDuration = o.subscriptionDuration || '';
  const subFrom = o.subscriptionFrom || '';
  const subTo = o.subscriptionTo || '';
  const subItems = Array.isArray(o.subscriptionItems) ? o.subscriptionItems.filter(it => it && (it.subscriptionFrom || it.subscriptionTo)) : [];
  const hasDelay = Boolean(o.hasActivationDelay);
  const waitingNotice = hasDelay
    ? 'Your subscription will be activated within 3 days (72 hours) of successful payment. Your subscription period will begin only after activation. These initial 3 days will not be counted towards your subscription duration.'
    : 'Your subscription is active immediately from your successful payment date. Your purchased duration has started and access is unlocked on your order page and dashboard.';
  const nextInfo = o.isRenewal
    ? 'Your payment is confirmed and your subscription extension has been added cleanly from your prior active end date so zero days are lost. All subscription dates and downloads remain visible on your order page.'
    : (hasDelay
      ? 'Once your subscription is activated after the 72-hour waiting period, your purchased duration begins from the activation timestamp and your digital access unlocks automatically on your order page.'
      : 'Your subscription is active immediately—open your order page or dashboard below to view your subscription dates, licence keys, and downloads.');
  const subject = `${o.isRenewal ? 'Your Trader WorkStation Subscription Renewed & Order Has Been Received' : 'Your Trader WorkStation Order Has Been Received'} – ${ordNo}`;
  const preheader = hasDelay
    ? (o.isRenewal ? 'Your subscription order and payment are confirmed (72-hour activation notice included).' : 'Your payment is confirmed. Your subscription activates within 72 hours and duration begins after activation.')
    : (o.isRenewal ? 'Your subscription renewal and payment are confirmed.' : 'Your payment is confirmed and your subscription is now active.');

  const headerHtml = S.brandHeader(d, {
    badgeText: 'ORDER RECEIVED',
    badgeTone: 'blue',
    accentColor: S.COLORS.blue,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">We have received your order!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">Thank you for your order with Trader WorkStation. Your payment was successful and we've received your order.</div>
</td></tr>

<tr><td style="padding-bottom:14px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0d1a38" style="background-color:#0d1a38;border:1px solid ${S.COLORS.blueBorder};border-radius:12px;">
<tr><td style="padding:16px 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle">
<div style="font-size:10px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:${S.COLORS.link};font-family:${S.FONT};">PURCHASED ITEM</div>
<div style="font-size:17px;font-weight:800;color:${S.COLORS.text};margin-top:4px;font-family:${S.FONT};">${S.esc(prod)}</div>
</td>
<td align="right" valign="middle" style="padding-left:12px;">
${S.pill(ordStatus, 'green')}
</td>
</tr></table>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.calloutBox({ title: hasDelay ? 'SUBSCRIPTION ACTIVATION NOTICE (72 HOURS)' : 'SUBSCRIPTION ACTIVATED', text: waitingNotice, toneName: hasDelay ? 'blue' : 'green' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('ORDER SUMMARY', [
  ['Order number', ordNo, null, 'mono'],
  ['Product', prod],
  ['Order date', ordDate],
  payDateTime ? ['Payment date & time', payDateTime] : null,
  hasDelay && expectedAct ? ['Expected activation (+72h)', expectedAct, 'green'] : null,
  subDuration ? ['Subscription duration', subDuration] : null,
  subFrom ? ['Subscription From', subFrom, 'green'] : null,
  subTo ? [hasDelay ? 'Expected expiry (Subscription To)' : 'Subscription To', subTo, 'green'] : null,
  ['Order status', ordStatus, 'green'],
  ['Payment status', payStatus, 'green'],
  cardLine ? ['Payment method', cardLine] : null,
  txRef ? ['Transaction reference', txRef, null, 'mono'] : null,
].filter(Boolean), o.amount ? { label: 'Amount Paid', value: o.amount } : null)}
</td></tr>

${subItems.length > 1 ? `<tr><td style="padding-bottom:18px;">
${S.detailsTable('PRODUCT SUBSCRIPTION SCHEDULE', subItems.map((it) => [
  `${it.name} (Qty ${it.quantity} · ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`})`,
  `Activation: ${it.expectedActivation || it.subscriptionFrom || '—'} · Expiry: ${it.subscriptionTo || '—'}`,
]))}
</td></tr>` : ''}

${keys.length ? `<tr><td style="padding-bottom:18px;">
${S.detailsTable('LICENCE KEYS', keys.map((k) => [k.name || 'Licence key', k.key || k, null, 'mono']))}
</td></tr>` : ''}

<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'NEXT STEP', text: nextInfo, toneName: 'blue' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VIEW YOUR ORDER →', url: o.orderUrl || d.L.orders }, o.receiptUrl ? { label: 'View Stripe receipt', url: o.receiptUrl } : null)}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for shopping with Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ["Thank you for your order with Trader WorkStation. Your payment was successful and we've received your order.", waitingNotice],
    sections: [
      {
        heading: hasDelay ? 'SUBSCRIPTION ACTIVATION NOTICE' : 'SUBSCRIPTION STATUS',
        lines: [waitingNotice],
      },
      {
        heading: 'ORDER SUMMARY',
        lines: [
          `- Order number: ${ordNo}`,
          `- Product: ${prod}`,
          `- Order date: ${ordDate}`,
          payDateTime ? `- Payment date & time: ${payDateTime}` : null,
          hasDelay && expectedAct ? `- Expected activation (+72h): ${expectedAct}` : null,
          subDuration ? `- Subscription duration: ${subDuration}` : null,
          subFrom ? `- Subscription From: ${subFrom}` : null,
          subTo ? `- ${hasDelay ? 'Expected expiry (Subscription To)' : 'Subscription To'}: ${subTo}` : null,
          `- Order status: ${ordStatus}`,
          `- Payment status: ${payStatus}`,
          cardLine ? `- Payment method: ${cardLine}` : null,
          txRef ? `- Transaction reference: ${txRef}` : null,
          o.amount ? `- Amount paid: ${o.amount}` : null,
        ].filter(Boolean),
      },
      subItems.length > 1 ? {
        heading: 'PRODUCT SUBSCRIPTION SCHEDULE',
        lines: subItems.map((it) => `- ${it.name} (Qty ${it.quantity}, ${it.durationLabel || `${it.durationMonths} calendar month${it.durationMonths > 1 ? 's' : ''}`}): Activation ${it.expectedActivation || it.subscriptionFrom || '—'} -> Expiry ${it.subscriptionTo || '—'}`),
      } : null,
      keys.length ? {
        heading: 'Licence keys',
        lines: keys.map((k) => `- ${k.name ? k.name + ': ' : ''}${k.key || k}`),
      } : null,
      { heading: 'NEXT STEP', lines: [nextInfo] },
    ],
    cta: { label: 'VIEW YOUR ORDER', url: o.orderUrl || d.L.orders },
    secondary: o.receiptUrl ? { label: 'View Stripe receipt', url: o.receiptUrl } : null,
    closing: ['Thank you for shopping with Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
