'use strict';
const S = require('./_shared');

module.exports = function buildWelcome(d) {
  const u = d.user;
  const regRaw = d.extra.registrationDate || u.created_at;
  const regDate = regRaw ? S.formatDate(regRaw) : '';
  const subject = 'Welcome to Trader WorkStation – Your Trading Journey Starts Here';
  const preheader = 'Your account is ready. Explore your Trader WorkStation experience.';
  const intro1 = "We're delighted to have you with us. Your account has been successfully created, and you can now explore our collection of trading guides, indicators and learning resources.";
  const nextStep = 'Explore our collection and discover the resources available to support your trading journey.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'WELCOME',
    badgeTone: 'green',
    accentColor: S.COLORS.green,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0b1834" style="background-color:#0b1834;border:1px solid ${S.COLORS.blueBorder};border-radius:14px;">
<tr><td style="padding:22px 22px 20px 22px;">
<div style="font-size:11px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:${S.COLORS.cyan};font-family:${S.FONT};">ACCOUNT READY</div>
<h1 style="margin:6px 0 10px 0;font-size:26px;line-height:1.22;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">Welcome to Trader WorkStation!</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${S.esc(intro1)}</div>
</td></tr>
</table>
</td></tr>

<tr><td style="padding-bottom:18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td class="tws-stack" width="32%" valign="top" bgcolor="${S.COLORS.panel}" style="background-color:${S.COLORS.panel};border:1px solid ${S.COLORS.panelBorder};border-radius:10px;padding:12px;">
<div style="font-size:11px;font-weight:800;color:${S.COLORS.link};text-transform:uppercase;letter-spacing:0.7px;font-family:${S.FONT};">01 / Indicators</div>
<div style="font-size:12px;line-height:1.45;color:${S.COLORS.body};margin-top:5px;font-family:${S.FONT};">Precision TradeStation tools</div>
</td>
<td class="tws-stack-gap" width="2%">&nbsp;</td>
<td class="tws-stack" width="32%" valign="top" bgcolor="${S.COLORS.panel}" style="background-color:${S.COLORS.panel};border:1px solid ${S.COLORS.panelBorder};border-radius:10px;padding:12px;">
<div style="font-size:11px;font-weight:800;color:${S.COLORS.cyan};text-transform:uppercase;letter-spacing:0.7px;font-family:${S.FONT};">02 / Guides</div>
<div style="font-size:12px;line-height:1.45;color:${S.COLORS.body};margin-top:5px;font-family:${S.FONT};">Structured trading playbooks</div>
</td>
<td class="tws-stack-gap" width="2%">&nbsp;</td>
<td class="tws-stack" width="32%" valign="top" bgcolor="${S.COLORS.panel}" style="background-color:${S.COLORS.panel};border:1px solid ${S.COLORS.panelBorder};border-radius:10px;padding:12px;">
<div style="font-size:11px;font-weight:800;color:${S.COLORS.greenText};text-transform:uppercase;letter-spacing:0.7px;font-family:${S.FONT};">03 / Delivery</div>
<div style="font-size:12px;line-height:1.45;color:${S.COLORS.body};margin-top:5px;font-family:${S.FONT};">Fast activation &amp; access</div>
</td>
</tr></table>
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.detailsTable('YOUR ACCOUNT', [
  ['Account', u.email],
  ['Status', 'Successfully registered', 'green'],
  regDate ? ['Registration date', regDate] : null,
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({ title: 'YOUR NEXT STEP', text: nextStep, toneName: 'blue' })}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'EXPLORE TRADER WORKSTATION →', url: d.L.site })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
Thank you for choosing Trader WorkStation.<br>
<strong style="color:${S.COLORS.text};">The Trader WorkStation Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [intro1],
    sections: [
      {
        heading: 'YOUR ACCOUNT',
        lines: [
          `- Account: ${u.email}`,
          '- Status: Successfully registered',
          regDate ? `- Registration date: ${regDate}` : null,
        ].filter(Boolean),
      },
      { heading: 'YOUR NEXT STEP', lines: [nextStep] },
    ],
    cta: { label: 'EXPLORE TRADER WORKSTATION', url: d.L.site },
    closing: ['Thank you for choosing Trader WorkStation.', 'The Trader WorkStation Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
