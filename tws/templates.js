'use strict';
require('./load-env');

// ---------------------------------------------------------------------------
// Trader WorkStation customer emails. Premium dark design: midnight navy, metallic silver,
// electric blue. Every email is built from the same parts (header, badge, banner, panels,
// progress tracker, button, footer), so all 14 match.
//
// render(name, { user, order, extra }) returns { subject, html, text }.
// Email-safe HTML: tables and inline styles only, no scripts, no web fonts.
// ---------------------------------------------------------------------------

// Palette. Change these values to restyle every email at once.
const C = {
  outer: '#050914',    // page behind the card
  card: '#0a1530',     // midnight navy card
  panel: '#0f1d42',    // inner panels (order summary, tracker)
  footer: '#070e22',
  line: '#1f2e5e',     // borders
  text: '#f4f7fd',     // headings
  body: '#c0cae3',     // paragraphs
  muted: '#8694b8',    // labels
  silver: '#cfd8ea',   // metallic silver accents
  blue: '#2563eb',     // electric blue
  cyan: '#22d3ee',     // cyan accent
  green: '#10b981',
  amber: '#f59e0b',
};
// Status tones: solid colour (icon circle), panel background, text colour
const TONE = {
  success: { solid: '#10b981', iconFg: '#04281d', bg: '#0b2e28', fg: '#6ee7b7', line: '#1c6b57' },
  info: { solid: '#2563eb', iconFg: '#ffffff', bg: '#0f2757', fg: '#bfdbfe', line: '#2d4fa8' },
  warn: { solid: '#f59e0b', iconFg: '#2a1a00', bg: '#33230a', fg: '#fde68a', line: '#8a5d12' },
  brand: { solid: '#22d3ee', iconFg: '#04202a', bg: '#0e2452', fg: '#ffffff', line: '#1d5f86' },
};
const F = "font-family:'Segoe UI',Helvetica,Arial,sans-serif;";
const LOGO_TEXT = 'TRADER WORKSTATION';

const ACTIVATION_STEPS = ['Order placed', 'Customer ID entered', 'Verified', 'Pack sent to your email', 'Downloaded', 'Review (optional)'];
const REFUND_STEPS = ['Refund requested', 'Refund verified', 'Refund issued'];

// Change these to your real page addresses (or set LINK_* / LOGO_URL in .env).
function links() {
  const site = (process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
  return {
    site,
    logo: process.env.LOGO_URL || site + '/images/tws-logo.png',
    activate: process.env.LINK_ACTIVATE || site + '/', // activation page (Customer ID step, order status)
    downloads: process.env.LINK_DOWNLOADS || site + '/', // where the customer downloads the pack
    review: process.env.LINK_REVIEW || site + '/', // review page
    security: process.env.LINK_SECURITY || site + '/', // password / account security page
    contact: process.env.LINK_CONTACT || site + '/contact.html',
    products: process.env.LINK_PRODUCTS || site + '/products',
  };
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

function paidWith(o) {
  return o.cardBrand && o.cardLast4 ? `${o.cardBrand} ending ${o.cardLast4}` : 'your original payment method';
}

// ---------------------------------------------------------------------------
// The content of each email. The layout below turns it into the HTML card and the plain-text version.
//   kicker   small label above the title          pill    status badge { text, icon, tone }
//   title    big heading                          banner  { tone, icon, headline, sub }
//   paragraphs, panel { title, rows: [[label, value]] }, steps { labels, current, tag, title }
//   list     numbered guide [{ title, text }]     alert   { tone, title, text }
//   after    paragraphs below the panel           button  { label, url }   link { label, url }
//   footerNote  replaces the default help line in the footer
// ---------------------------------------------------------------------------
const TEMPLATES = {
  // 1. First time someone signs in with their email
  welcome(d) {
    return {
      subject: `Welcome to Trader WorkStation, ${d.first}`,
      preheader: 'Your account is ready. Here is how to get your first pack.',
      kicker: 'Account created',
      pill: { text: 'Account active', icon: '&#10003;', tone: 'success' },
      title: 'Welcome to Trader WorkStation',
      banner: { tone: 'brand', icon: '&#10022;', headline: `Welcome aboard, ${d.first}`, sub: `You are signed in as ${d.email}. Your account is ready.` },
      paragraphs: ['Here is how getting your first indicator pack works:'],
      list: [
        { title: 'Place your order', text: 'Pick your pack and pay securely with Stripe.' },
        { title: 'Add your TradeStation Customer ID', text: 'So the indicator works only on your TradeStation account.' },
        { title: 'Get your pack by email', text: 'We verify your ID, then send your files to your inbox.' },
      ],
      button: { label: 'Explore Trader WorkStation', url: d.L.site },
    };
  },

  // 2. Signed in from a new device. extra: { time, device, location }
  signedIn(d) {
    return {
      subject: 'You are signed in to Trader WorkStation',
      preheader: 'A new sign-in to your account.',
      kicker: 'Account security',
      pill: { text: 'New sign-in', icon: '&#9679;', tone: 'info' },
      title: 'New sign-in to your account',
      paragraphs: [`Hi ${d.first}, your Trader WorkStation account was just signed in with ${d.email}. Here are the details:`],
      panel: {
        title: 'Sign-in activity',
        rows: [
          ['Time', d.extra.time || new Date().toUTCString()],
          ['Device', d.extra.device],
          ['Location', d.extra.location],
        ],
      },
      alert: { tone: 'warn', title: 'Was this you?', text: 'If this was you, there is nothing to do. If it was not, secure your account now and reply to this email so we can help.' },
      button: { label: 'Secure my account', url: d.L.security },
    };
  },

  // 3. Order placed. order: { id, date }
  orderPlaced(d) {
    const o = d.order;
    return {
      subject: `We have your order, ${d.first} (Order ${o.id})`,
      preheader: 'One last step: add your TradeStation Customer ID.',
      kicker: 'Order confirmation',
      pill: { text: 'Order placed', icon: '&#10003;', tone: 'success' },
      title: 'We have your order',
      paragraphs: [`Hi ${d.first}, thank you for your order. One last step: add your TradeStation Customer ID so the indicator works only on your TradeStation account.`],
      panel: { title: 'Order summary', rows: [['Order ID', o.id], ['Placed on', o.date]] },
      steps: { labels: ACTIVATION_STEPS, current: 2, tag: 'Your next step', title: 'Your progress' },
      button: { label: 'Add my Customer ID', url: d.L.activate },
    };
  },

  // 4. Stripe confirmed the payment. order: { id, product, amount, cardBrand, cardLast4, date, receiptUrl }
  paymentReceived(d) {
    const o = d.order;
    return {
      subject: `Payment received, thank you (Order ${o.id})`,
      preheader: 'Your Stripe payment went through.',
      kicker: 'Payment',
      pill: { text: 'Payment received', icon: '&#10003;', tone: 'success' },
      title: 'Payment received, thank you',
      banner: { tone: 'success', icon: '&#10003;', headline: 'Payment successful', sub: o.amount ? `${o.amount} paid to Trader WorkStation` : 'Paid to Trader WorkStation' },
      paragraphs: [`Hi ${d.first}, Stripe has confirmed your payment. Here is your receipt:`],
      panel: {
        title: 'Receipt',
        rows: [
          ['Order ID', o.id],
          ['Product', o.product],
          ['Amount paid', o.amount],
          ['Paid with', paidWith(o) === 'your original payment method' ? '' : paidWith(o)],
          ['Date', o.date],
        ],
      },
      after: ['What is next: add your TradeStation Customer ID. We will verify it and email your pack.'],
      button: { label: 'Add my Customer ID', url: d.L.activate },
      link: o.receiptUrl ? { label: 'View Stripe receipt', url: o.receiptUrl } : null,
    };
  },

  // 5. Customer entered their Customer ID. order: { id, customerId }
  customerIdEntered(d) {
    const o = d.order;
    return {
      subject: 'We received your Customer ID',
      preheader: 'We are verifying it now.',
      kicker: 'Activation',
      pill: { text: 'Customer ID received', icon: '&#9679;', tone: 'info' },
      title: 'We received your Customer ID',
      paragraphs: [`Hi ${d.first}, you entered TradeStation Customer ID ${o.customerId} for order ${o.id}. Our team is now verifying it, and we will email you as soon as it is done.`],
      panel: { title: 'Submission status', rows: [['Order ID', o.id], ['Customer ID', o.customerId], ['Status', 'Verifying']] },
      steps: { labels: ACTIVATION_STEPS, current: 3, tag: 'In progress', title: 'Your progress' },
      after: ['Entered it wrong? Reply to this email with the correct number and we will fix it.'],
      button: { label: 'View my order status', url: d.L.activate },
    };
  },

  // 6. Customer ID verified. order: { id, customerId }
  customerIdVerified(d) {
    const o = d.order;
    return {
      subject: 'Your Customer ID is verified',
      preheader: 'We are getting your pack ready.',
      kicker: 'Activation',
      pill: { text: 'Verified', icon: '&#10003;', tone: 'success' },
      title: 'Your Customer ID is verified',
      banner: { tone: 'success', icon: '&#10003;', headline: 'Verification successful', sub: 'Your indicator is now linked to your TradeStation account.' },
      paragraphs: [`Good news, ${d.first}. TradeStation Customer ID ${o.customerId} has been verified for order ${o.id}. We are getting your pack ready and will email it to ${d.email} shortly.`],
      panel: { title: 'Verification', rows: [['Order ID', o.id], ['Customer ID', o.customerId], ['Status', 'Verified']] },
      steps: { labels: ACTIVATION_STEPS, current: 4, tag: 'Coming up next', title: 'Your progress' },
      button: { label: 'View my order status', url: d.L.activate },
    };
  },

  // 7. Pack sent
  packSent(d) {
    return {
      subject: 'Your Trader WorkStation pack is in your inbox',
      preheader: 'Your pack is ready to download.',
      kicker: 'Delivery',
      pill: { text: 'Pack sent', icon: '&#9993;', tone: 'info' },
      title: 'Your pack is in your inbox',
      banner: { tone: 'brand', icon: '&#8595;', headline: 'Your Trader WorkStation pack is ready', sub: `Sent to ${d.email}` },
      paragraphs: [`Hi ${d.first}, we have sent your Trader WorkStation pack to ${d.email}. Download the files and follow the install steps inside.`],
      steps: { labels: ACTIVATION_STEPS, current: 5, tag: 'Your next step', title: 'Your progress' },
      button: { label: 'Go to my downloads', url: d.L.downloads },
      footerNote: 'Cannot see the email? Check your spam or promotions folder. Need help installing? Just reply to this email.',
    };
  },

  // 8. Customer downloaded the pack. order.isFirstOrder = false changes the wording for repeat customers.
  orderCompleted(d) {
    const first = d.order.isFirstOrder !== false;
    const headline = first ? 'Your first order with TWS is completed successfully' : 'Your order with TWS is completed successfully';
    return {
      subject: headline,
      preheader: 'Thank you for trusting us.',
      kicker: 'Order complete',
      pill: { text: 'Completed', icon: '&#10003;', tone: 'success' },
      title: headline,
      banner: { tone: 'success', icon: '&#9733;', headline: 'Congratulations, you are all set', sub: 'Your pack has been downloaded.' },
      paragraphs: [`Hi ${d.first}, you have downloaded your pack, which means your ${first ? 'first ' : ''}order with Trader WorkStation is complete. Thank you for trusting us. If you have a minute, we would love to hear how it went.`],
      steps: { labels: ACTIVATION_STEPS, current: 6, tag: 'Optional', title: 'Your progress' },
      button: { label: 'Write a review', url: d.L.review },
    };
  },

  // 9. Refund requested by the customer, not yet checked. order: { id, amount }
  refundRequested(d) {
    const o = d.order;
    return {
      subject: `We received your refund request (Order ${o.id})`,
      preheader: 'We have received your refund request and will review it.',
      kicker: 'Refund',
      pill: { text: 'Refund requested', icon: '&#9679;', tone: 'info' },
      title: 'We received your refund request',
      paragraphs: [`Hi ${d.first}, we have successfully received your refund request for order ${o.id}. Our team will review it and email you once a decision has been made.`],
      panel: { title: 'Refund details', rows: [['Order ID', o.id], ['Requested amount', o.amount], ['Status', 'Under review']] },
      steps: { labels: REFUND_STEPS, current: 1, tag: 'Under review', title: 'Refund progress' },
      footerNote: 'We will notify you as soon as the refund has been reviewed.',
    };
  },

  // 10. Refund verified by you: 2 to 3 working days. order: { id, amount, cardBrand, cardLast4 }
  refundVerified(d) {
    const o = d.order;
    return {
      subject: 'Your refund is verified: expect it in 2 to 3 working days',
      preheader: 'Your refund will arrive within 2 to 3 working days.',
      kicker: 'Refund',
      pill: { text: 'Refund verified', icon: '&#10003;', tone: 'success' },
      title: 'Your refund is verified',
      banner: { tone: 'success', icon: '&#10003;', headline: 'Refund approved', sub: 'Expected within 2 to 3 working days' },
      paragraphs: [`Hi ${d.first}, we have verified your refund request for order ${o.id}. The amount will be refunded to ${paidWith(o)} within 2 to 3 working days.`],
      panel: { title: 'Refund details', rows: [['Order ID', o.id], ['Refund amount', o.amount], ['Refunded to', paidWith(o)], ['Expected', 'Within 2 to 3 working days']] },
      steps: { labels: REFUND_STEPS, current: 2, tag: '2 to 3 working days', title: 'Refund progress' },
      footerNote: 'We will email you again as soon as the refund is issued. Questions? Just reply to this email.',
    };
  },

  // 11. Refund issued through Stripe. order: { id, amount, cardBrand, cardLast4, refundDate }
  refundIssued(d) {
    const o = d.order;
    return {
      subject: `We have refunded your payment (Order ${o.id})`,
      preheader: 'Your refund has been issued.',
      kicker: 'Refund',
      pill: { text: 'Refund issued', icon: '&#10003;', tone: 'success' },
      title: 'We have refunded your payment',
      banner: { tone: 'success', icon: '&#10003;', headline: 'Refund completed', sub: `${o.amount || 'Your payment'} refunded to ${paidWith(o)}` },
      paragraphs: [`Hi ${d.first}, we have refunded ${o.amount || 'your payment'} for order ${o.id}. Depending on your bank, it may take a little longer to show on your statement.`],
      panel: { title: 'Refund receipt', rows: [['Order ID', o.id], ['Amount refunded', o.amount], ['Refunded to', paidWith(o)], ['Date refunded', o.refundDate]] },
      steps: { labels: REFUND_STEPS, current: 4, tag: '', title: 'Refund progress' },
      footerNote: 'We are sorry it did not work out this time. If there is anything we could have done better, reply to this email, we read every message.',
    };
  },

  // 12. Customer ID could not be verified, sent back by you. order: { id, customerId, reason }
  customerIdUnsuccessful(d) {
    const o = d.order;
    return {
      subject: `Action needed: please check your Customer ID (Order ${o.id})`,
      preheader: 'We could not verify your Customer ID. Please submit it again.',
      kicker: 'Action required',
      pill: { text: 'Action required', icon: '!', tone: 'warn' },
      title: 'We need to check your Customer ID',
      alert: { tone: 'warn', title: 'Customer ID not verified', text: o.reason || 'Please check the number and submit it again.' },
      paragraphs: [`Hi ${d.first}, we could not verify the TradeStation Customer ID ${o.customerId || ''} for order ${o.id}. Please check it and submit it again so we can continue preparing your pack.`],
      panel: { title: 'Verification status', rows: [['Order ID', o.id], ['Customer ID entered', o.customerId], ['Status', 'Not verified']] },
      steps: { labels: ACTIVATION_STEPS, current: 2, tag: 'Needs a correction', title: 'Your progress' },
      after: ['Use your TradeStation Customer ID (numbers only). Never share your TradeStation password with anyone. We will never ask for it.'],
      button: { label: 'Update my Customer ID', url: d.L.activate },
      footerNote: 'If you need assistance, reply to this email and our team will help you.',
    };
  },

  // 13. Payment was not completed. order: { id, product, amount }
  paymentFailed(d) {
    const o = d.order;
    return {
      subject: `Your payment was not completed (Order ${o.id})`,
      preheader: 'Your payment did not go through. Your order is not marked as paid.',
      kicker: 'Payment',
      pill: { text: 'Payment unsuccessful', icon: '!', tone: 'warn' },
      title: "Your payment wasn't completed",
      alert: { tone: 'warn', title: 'Your order is not marked as paid', text: 'If your bank shows a pending charge, reply to this email before trying again, so we can check it first.' },
      paragraphs: [`Hi ${d.first}, unfortunately, your payment for ${o.product || 'your order'} was unsuccessful. Don't worry, nothing has been charged for this order.`],
      panel: { title: 'Payment details', rows: [['Order ID', o.id], ['Product', o.product], ['Amount', o.amount], ['Payment status', 'Unsuccessful']] },
      button: { label: 'Try payment again', url: d.L.products },
    };
  },

  // 14. Installation help, sent a day after the pack. order: { id, product }
  installationHelp(d) {
    const o = d.order;
    return {
      subject: 'Your pack is ready: need help installing it?',
      preheader: 'Installation steps and support are here.',
      kicker: 'Support',
      pill: { text: 'Installation help', icon: '?', tone: 'info' },
      title: 'Ready to get started?',
      banner: { tone: 'brand', icon: '&#10022;', headline: 'Need help installing your indicator?', sub: 'Follow the steps in your pack, or reply to this email.' },
      paragraphs: [`Hi ${d.first}, your Trader WorkStation pack is ready. Follow the installation steps included in your pack, or reply to this email and our team will help you.`],
      panel: { title: 'Your pack', rows: [['Product', o.product], ['Order ID', o.id]] },
      button: { label: 'Get installation help', url: d.L.downloads },
      link: { label: 'Contact support', url: d.L.contact },
      footerNote: "We're here to help you get started with Trader WorkStation.",
    };
  },
};

// ---------------------------------------------------------------------------
// Layout pieces (email-safe: tables and inline styles)
// ---------------------------------------------------------------------------
function badgeHtml(p) {
  const t = TONE[p.tone] || TONE.info;
  return `<span style="display:inline-block;padding:7px 14px;border-radius:999px;background:${t.bg};border:1px solid ${t.line};color:${t.fg};font-size:12px;font-weight:700;letter-spacing:0.6px;${F}">${p.icon}&nbsp;&nbsp;${esc(p.text).toUpperCase()}</span>`;
}

function bannerHtml(b) {
  const t = TONE[b.tone] || TONE.info;
  const bg = b.tone === 'brand' ? `background:${t.bg};background-image:linear-gradient(135deg,#1e3a8a 0%,#0e7490 100%);` : `background:${t.bg};`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="${bg}border:1px solid ${t.line};border-radius:16px;"><tr><td style="padding:20px 22px;${F}">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" width="50" style="width:50px;"><div style="width:42px;height:42px;line-height:42px;border-radius:21px;background:${t.solid};color:${t.iconFg};font-size:20px;font-weight:700;text-align:center;">${b.icon}</div></td>
<td valign="middle" style="padding-left:12px;"><div style="font-size:17px;font-weight:800;color:#ffffff;">${esc(b.headline)}</div><div style="margin-top:3px;font-size:14px;line-height:1.5;color:${C.body};">${esc(b.sub)}</div></td>
</tr></table></td></tr></table>`;
}

function panelWrap(inner) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.panel};border:1px solid ${C.line};border-radius:14px;"><tr><td style="padding:0;${F}">${inner}</td></tr></table>`;
}

function panelHtml(p) {
  const shown = p.rows.filter((r) => r[1]);
  if (!shown.length) return '';
  const head = p.title
    ? `<tr><td colspan="2" style="padding:14px 18px 8px;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.silver};${F}">${esc(p.title)}</td></tr>`
    : '';
  const body = shown
    .map((r, i) => {
      const top = i ? `border-top:1px solid ${C.line};` : '';
      return `<tr>
<td style="padding:12px 18px;${top}font-size:14px;color:${C.muted};${F}">${esc(r[0])}</td>
<td align="right" style="padding:12px 18px;${top}font-size:14px;font-weight:700;color:${C.text};${F}">${esc(r[1])}</td>
</tr>`;
    })
    .join('');
  return panelWrap(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${head}${body}</table>`);
}

function stepsHtml(st) {
  const rows = st.labels
    .map((label, i) => {
      const n = i + 1;
      const done = n < st.current;
      const cur = n === st.current;
      const dotBg = done ? C.green : cur ? C.blue : C.card;
      const dotBorder = done ? C.green : cur ? '#93c5fd' : '#33457a';
      const dotFg = done ? '#04281d' : cur ? '#ffffff' : C.muted;
      const mark = done ? '&#10003;' : String(n);
      const labelColor = done || cur ? C.text : C.muted;
      const tag = cur && st.tag ? esc(st.tag) : '';
      return `<tr>
<td width="34" style="padding:6px 0;"><div style="width:26px;height:26px;line-height:26px;border-radius:13px;border:1px solid ${dotBorder};background:${dotBg};color:${dotFg};font-size:13px;font-weight:700;text-align:center;${F}">${mark}</div></td>
<td style="padding:6px 0 6px 6px;font-size:15px;font-weight:${cur ? '700' : '400'};color:${labelColor};${F}">${esc(label)}</td>
<td align="right" style="padding:6px 0;font-size:12px;font-weight:700;color:${C.cyan};${F}">${tag}</td>
</tr>`;
    })
    .join('');
  const title = st.title ? `<div style="padding:0 0 6px;font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.silver};${F}">${esc(st.title)}</div>` : '';
  return panelWrap(`<div style="padding:14px 18px;">${title}<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></div>`);
}

function listHtml(items) {
  const rows = items
    .map(
      (it, i) => `<tr>
<td width="44" valign="top" style="padding:0 0 14px 0;"><div style="width:32px;height:32px;line-height:32px;border-radius:16px;background:${C.blue};color:#ffffff;font-size:14px;font-weight:700;text-align:center;${F}">${i + 1}</div></td>
<td valign="top" style="padding:4px 0 14px 6px;${F}"><div style="font-size:15px;font-weight:700;color:${C.text};">${esc(it.title)}</div><div style="margin-top:2px;font-size:14px;line-height:1.5;color:${C.muted};">${esc(it.text)}</div></td>
</tr>`
    )
    .join('');
  return panelWrap(`<div style="padding:16px 18px 2px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></div>`);
}

function alertHtml(a) {
  const t = TONE[a.tone] || TONE.info;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${t.bg};border-left:4px solid ${t.solid};border-radius:10px;"><tr><td style="padding:14px 16px;${F}">
<div style="font-size:14px;font-weight:700;color:${t.fg};">${esc(a.title)}</div>
<div style="margin-top:4px;font-size:14px;line-height:1.55;color:${C.body};">${esc(a.text)}</div></td></tr></table>`;
}

function buttonHtml(button, link, L) {
  const btn = `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${C.blue}" style="border-radius:12px;background:${C.blue};background-image:linear-gradient(135deg,#2563eb 0%,#0891b2 100%);">
<a href="${esc(button.url)}" style="display:inline-block;padding:15px 30px;font-size:15px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px;${F}">${esc(button.label)}&nbsp;&rsaquo;</a></td></tr></table>`;
  const second = link ? `<div style="margin-top:14px;${F}"><a href="${esc(link.url)}" style="font-size:14px;font-weight:700;color:${C.cyan};text-decoration:none;">${esc(link.label)}&nbsp;&rsaquo;</a></div>` : '';
  return btn + second;
}

function footerHtml(c, L) {
  const addr = process.env.BUSINESS_ADDRESS ? `<div style="padding-top:6px;font-size:12px;line-height:1.6;color:#6b7aa0;${F}">${esc(process.env.BUSINESS_ADDRESS)}</div>` : '';
  return `<tr><td style="padding:24px 36px 30px;background:${C.footer};border-top:1px solid ${C.line};${F}">
<div style="font-size:13px;font-weight:700;letter-spacing:1.5px;color:${C.text};">${LOGO_TEXT}</div>
<div style="padding-top:8px;font-size:13px;line-height:1.6;color:${C.muted};">${esc(c.footerNote || 'Need help? Just reply to this email.')} &middot; <a href="${esc(L.contact)}" style="color:${C.cyan};text-decoration:none;">Contact us</a></div>
${addr}
<div style="padding-top:14px;font-size:12px;line-height:1.6;color:#6b7aa0;">Trading involves substantial risk of loss. Our material is educational only and is not financial advice. You receive this email because of your Trader WorkStation account or order.</div>
</td></tr>`;
}

function renderHtml(c, L) {
  const pill = badgeHtml(c.pill);
  const parts = [];
  const add = (html) => parts.push(`<tr><td class="pad" style="padding:0 36px 22px;${F}">${html}</td></tr>`);

  if (c.kicker) add(`<div style="font-size:11px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;color:${C.cyan};">${esc(c.kicker)}</div>`);
  add(`${pill}<h1 class="h1" style="margin:14px 0 0;font-size:30px;line-height:1.2;font-weight:800;color:${C.text};">${esc(c.title)}</h1>`);
  if (c.banner) add(bannerHtml(c.banner));
  (c.paragraphs || []).forEach((p) => add(`<p style="margin:0;font-size:15px;line-height:1.65;color:${C.body};">${esc(p)}</p>`));
  if (c.alert) add(alertHtml(c.alert));
  if (c.list) add(listHtml(c.list));
  if (c.panel) { const p = panelHtml(c.panel); if (p) add(p); }
  if (c.steps) add(stepsHtml(c.steps));
  (c.after || []).forEach((p) => add(`<p style="margin:0;font-size:14px;line-height:1.65;color:${C.muted};">${esc(p)}</p>`));
  if (c.button) add(buttonHtml(c.button, c.link, L));
  else if (c.link) add(`<a href="${esc(c.link.url)}" style="font-size:14px;font-weight:700;color:${C.cyan};text-decoration:none;">${esc(c.link.label)}&nbsp;&rsaquo;</a>`);

  const header = `<tr><td class="pad" style="padding:30px 36px 26px;${F}">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td valign="middle" width="44" style="width:44px;"><img src="${esc(L.logo)}" width="40" height="40" alt="TWS" style="display:block;width:40px;height:40px;border:0;border-radius:10px;"></td>
<td valign="middle" style="padding-left:12px;"><div style="font-size:14px;font-weight:800;letter-spacing:2.5px;color:${C.text};">${LOGO_TEXT}</div><div style="font-size:11px;letter-spacing:2px;color:${C.silver};">PREMIUM TRADING TOOLS</div></td>
</tr></table></td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<meta name="supported-color-schemes" content="dark">
<title>${esc(c.subject)}</title>
<style>
@media only screen and (max-width: 620px) {
  .wrap { width: 100% !important; }
  .pad { padding-left: 20px !important; padding-right: 20px !important; }
  .h1 { font-size: 24px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background:${C.outer};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(c.preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${C.outer}" style="background:${C.outer};">
<tr><td align="center" style="padding:28px 12px;">
<table role="presentation" class="wrap" width="600" cellpadding="0" cellspacing="0" bgcolor="${C.card}" style="width:600px;max-width:600px;background:${C.card};border:1px solid ${C.line};border-radius:20px;overflow:hidden;">
<tr><td height="5" bgcolor="${C.blue}" style="height:5px;font-size:0;line-height:0;background:${C.blue};background-image:linear-gradient(90deg,#1d4ed8 0%,#22d3ee 60%,#cfd8ea 100%);">&nbsp;</td></tr>
${header}
${parts.join('\n')}
${footerHtml(c, L)}
</table>
</td></tr>
</table>
</body>
</html>`;
}

function renderText(c, L) {
  const lines = [];
  if (c.kicker) lines.push(c.kicker.toUpperCase());
  lines.push(c.title, '');
  if (c.banner) lines.push(`${c.banner.headline}`, c.banner.sub, '');
  (c.paragraphs || []).forEach((p) => lines.push(p, ''));
  if (c.alert) lines.push(`${c.alert.title}: ${c.alert.text}`, '');
  if (c.list) {
    c.list.forEach((it, i) => lines.push(`${i + 1}. ${it.title} - ${it.text}`));
    lines.push('');
  }
  if (c.panel) {
    const shown = c.panel.rows.filter((r) => r[1]);
    if (shown.length) {
      if (c.panel.title) lines.push(c.panel.title.toUpperCase());
      shown.forEach((r) => lines.push(`${r[0]}: ${r[1]}`));
      lines.push('');
    }
  }
  if (c.steps) {
    if (c.steps.title) lines.push(c.steps.title.toUpperCase());
    c.steps.labels.forEach((label, i) => {
      const n = i + 1;
      const mark = n < c.steps.current ? '[x]' : n === c.steps.current ? '[>]' : '[ ]';
      lines.push(`${mark} ${label}${n === c.steps.current && c.steps.tag ? ' (' + c.steps.tag + ')' : ''}`);
    });
    lines.push('');
  }
  (c.after || []).forEach((p) => lines.push(p, ''));
  if (c.button) lines.push(`${c.button.label}: ${c.button.url}`);
  if (c.link) lines.push(`${c.link.label}: ${c.link.url}`);
  lines.push('', '--', c.footerNote || 'Need help? Just reply to this email.', 'Trader WorkStation');
  if (process.env.BUSINESS_ADDRESS) lines.push(process.env.BUSINESS_ADDRESS);
  lines.push('Trading involves substantial risk of loss. Educational material only, not financial advice.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
function render(name, { user, order, extra } = {}) {
  const build = TEMPLATES[name];
  if (!build) throw new Error('Unknown email: ' + name);
  if (!user || !user.email) throw new Error('user.email is required');
  const L = links();
  const d = {
    user,
    email: user.email,
    first: firstName(user.name),
    order: order || {},
    extra: extra || {},
    L,
  };
  const c = build(d);
  return { subject: c.subject, html: renderHtml(c, L), text: renderText(c, L) };
}

module.exports = { render, NAMES: Object.keys(TEMPLATES), firstName };
