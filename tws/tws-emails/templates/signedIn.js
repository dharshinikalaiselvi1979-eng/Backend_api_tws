'use strict';
const S = require('./_shared');

module.exports = function buildSignedIn(d) {
  const u = d.user;
  const loginTime = d.extra.time || '';
  const device = d.extra.device || '';
  const location = d.extra.location || '';
  const hasMeta = Boolean(loginTime || device || location);
  const subject = 'New Sign-in to Your Trader WorkStation Account';
  const preheader = 'Your account security notice.';

  const headerHtml = S.brandHeader(d, {
    badgeText: 'SECURITY NOTICE',
    badgeTone: 'cyan',
    accentColor: S.COLORS.cyan,
  });

  const bodyHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="padding-bottom:16px;">
<h1 style="margin:0 0 8px 0;font-size:25px;line-height:1.25;font-weight:900;color:${S.COLORS.text};font-family:${S.FONT};">${hasMeta ? 'New Sign-in to Your Account' : 'Account Security Notice'}</h1>
<div style="font-size:15px;font-weight:700;color:${S.COLORS.text};margin-bottom:8px;font-family:${S.FONT};">Hello ${S.esc(d.customerName)},</div>
<div style="font-size:14px;line-height:1.65;color:${S.COLORS.body};font-family:${S.FONT};">${hasMeta ? 'This is a confirmation that your Trader WorkStation account was successfully accessed.' : 'This is a security notice regarding your Trader WorkStation account.'}</div>
</td></tr>

${hasMeta ? `<tr><td style="padding-bottom:18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#0b1f38" style="background-color:#0b1f38;border:1px solid #1b4b72;border-radius:12px;">
<tr><td style="padding:14px 18px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle">
<div style="font-size:10px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:${S.COLORS.cyan};font-family:${S.FONT};">VERIFIED SESSION ACCESS</div>
<div style="font-size:15px;font-weight:800;color:${S.COLORS.text};margin-top:3px;font-family:${S.FONT};">${S.esc(device || 'Web session')}</div>
</td>
<td align="right" valign="middle">
${loginTime ? `<div style="font-size:12px;font-weight:700;color:${S.COLORS.body};font-family:${S.MONO};">${S.esc(loginTime)}</div>` : ''}
${location ? `<div style="font-size:11px;color:${S.COLORS.muted};margin-top:2px;font-family:${S.FONT};">${S.esc(location)}</div>` : ''}
</td>
</tr></table>
</td></tr>
</table>
</td></tr>` : ''}

<tr><td style="padding-bottom:18px;">
${S.detailsTable('SIGN-IN DETAILS', [
  ['Account', u.email],
  loginTime ? ['Date and time', loginTime] : null,
  device ? ['Device', device] : null,
  location ? ['Location', location] : null,
  ['Access status', hasMeta ? 'Authorized sign-in' : 'Active account', 'green'],
].filter(Boolean))}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.calloutBox({
  title: 'ACCOUNT SECURITY CHECK',
  text: "If this was you, no action is required. If you don't recognize this activity, please secure your account and contact our support team immediately.",
  toneName: 'amber',
})}
</td></tr>

<tr><td style="padding-bottom:18px;">
${S.ctaButton({ label: 'VISIT YOUR ACCOUNT →', url: d.L.account }, { label: 'Contact support', url: d.L.security })}
</td></tr>

<tr><td style="font-size:14px;line-height:1.6;color:${S.COLORS.body};font-family:${S.FONT};">
<strong style="color:${S.COLORS.text};">The Trader WorkStation Security Team</strong>
</td></tr>
</table>`;

  const text = S.buildPlainText({
    greeting: `Hello ${d.customerName},`,
    intro: [hasMeta ? 'This is a confirmation that your Trader WorkStation account was successfully accessed.' : 'This is a security notice regarding your Trader WorkStation account.'],
    sections: [
      {
        heading: 'SIGN-IN DETAILS',
        lines: [
          `- Account: ${u.email}`,
          loginTime ? `- Date and time: ${loginTime}` : null,
          device ? `- Device: ${device}` : null,
          location ? `- Location: ${location}` : null,
        ].filter(Boolean),
      },
      {
        heading: 'SECURITY NOTICE',
        lines: [
          'If this was you, no action is required.',
          "If you don't recognize this activity, please secure your account and contact our support team.",
        ],
      },
    ],
    cta: { label: 'VISIT YOUR ACCOUNT', url: d.L.account },
    secondary: { label: 'Contact support', url: d.L.security },
    closing: ['The Trader WorkStation Security Team'],
  });

  return { subject, html: S.wrapDocument(d, { subject, preheader, headerHtml, bodyHtml }), text };
};
