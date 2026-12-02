'use strict';
const S = require('./_shared');

const ACTIVATION_STEPS = ['Order placed', 'Customer ID entered', 'Verified', 'Pack sent', 'Downloaded'];

module.exports = function buildCustomerIdEntered(d) {
  const o = d.order;
  const ordNo = S.formatOrderNo(o.id);
  const prod = o.product || 'TradeStation Indicator';
  const cid = o.customerId || 'Submitted';
  const subject = `TradeStation Customer ID Received – ${ordNo}`;
  const preheader = 'Your Customer ID has been submitted successfully.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'CUSTOMER ID SUBMITTED',
    badgeTone: 'amber',
    accentColor: S.COLORS.amber,
    rightMeta: ordNo,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">TradeStation Customer ID Received</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">We've successfully received the TradeStation Customer ID you submitted for your purchase.</div>
</td></tr>

<tr><td style="padding-bottom:16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${S.COLORS.panelAlt}" style="background-color:${S.COLORS.panelAlt};border:1px solid ${S.COLORS.amberBorder};border-radius:12px;">
<tr><td style="padding:16px 20px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle">
<div style="font-size:10px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:${S.COLORS.amberText};font-family:${S.FONT};">SUBMITTED TRADESTATION ID</div>
<div style="font-size:24px;font-weight:900;letter-spacing:1.5px;color:${S.COLORS.text};margin-top:4px;font-family:${S.MONO};">${S.esc(cid)}</div>
</td>
<td align="right" valign="middle">
${S.pill('Pending Verification', 'amber')}
</td>
</tr></table>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:16px;">
${S.stepTrack('ACTIVATION PIPELINE', ACTIVATION_STEPS, 2)}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('ACTIVATION STATUS', [
  ['Product', prod],
  ['Order number', ordNo, null, 'mono'],
  ['Customer ID', cid, null, 'mono'],
  ['Status', 'Awaiting verification', 'amber'],
])}
</td></tr>

<tr><td style="padding-bottom:18px;">
<div style="font-size:14px;line-height:1.6;color:${S.COLORS.body};margin-bottom:16px;font-family:${S.FONT};">Our activation process will proceed with the verification of your submitted details. We'll notify you when the status changes.</div>
${S.ctaButton({ label: 'TRACK YOUR ACTIVATION →', url: o.orderUrl || d.L.activate })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for your patience.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: ["We've successfully received the TradeStation Customer ID you submitted for your purchase."],
    sections: [
      {
        heading: 'ACTIVATION STATUS',
        lines: [
          `- Product: ${prod}`,
          `- Order number: ${ordNo}`,
          `- Customer ID: ${cid}`,
          '- Status: Awaiting verification',
        ],
      },
      { lines: ["Our activation process will proceed with the verification of your submitted details. We'll notify you when the status changes."] },
    ],
    cta: { label: 'TRACK YOUR ACTIVATION', url: o.orderUrl || d.L.activate },
    closing: ['Thank you for your patience.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
