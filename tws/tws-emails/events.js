'use strict';
// One function per step. Call each one from your website code at the moment it happens.
//
//   user  = { name, email }
//   order = { id, product, amount: '$99.00', cardBrand, cardLast4, date, customerId,
//             receiptUrl, refundDate, isFirstOrder, needsCustomerId, orderUrl,
//             requestId, salt, attachments }
//
// Every email is sent once per key. The key is the order plus the step, plus requestId/salt when given,
// so a repeated Stripe webhook never emails twice, while a new refund request, a zip copy to another
// address, or a deliberate "resend" is still sent.

const { render, NAMES } = require('./templates');
const { sendMail } = require('./mailer');
const { hasSent, markSent, recordHistory, getHistory } = require('./sent-log');

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const inFlight = new Set();
let recorder = null;

function setRecorder(fn) {
  recorder = typeof fn === 'function' ? fn : null;
}

function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}

// Builds the dedupe key for one step of one order.
function keyOf(base, order) {
  return base + (order.requestId ? ':' + order.requestId : '') + (order.salt ? ':' + order.salt : '');
}

async function send(name, data, dedupeKey) {
  const email = data && data.user ? String(data.user.email || '').trim() : '';
  if (!EMAIL_RE.test(email)) return { skipped: true, reason: 'invalid_email' };
  const cleanData = Object.assign({}, data, { user: Object.assign({}, data.user, { email }) });
  const key = dedupeKey ? dedupeKey + '|' + normEmail(email) : null;
  if (key && (hasSent(key) || inFlight.has(key))) return { skipped: true, reason: 'duplicate' };
  if (key) inFlight.add(key);
  const { subject, html, text } = render(name, cleanData);
  const attachments = data && data.order && Array.isArray(data.order.attachments) ? data.order.attachments : undefined;
  try {
    const result = await sendMail({ to: email, subject, html, text, attachments });
    const status = result && result.dryRun ? 'dry-run' : 'sent';
    if (key) await markSent(key);
    await recordHistory({ template: name, to: email, subject, status });
    if (recorder) {
      try { recorder({ name, to: email, subject, text, sent: status === 'sent', dryRun: status === 'dry-run', error: '' }); } catch {}
    }
    return { sent: true, status, result };
  } catch (err) {
    const errMsg = String(err && err.message || err).slice(0, 200);
    await recordHistory({ template: name, to: email, subject, status: 'failed', error: errMsg });
    if (recorder) {
      try { recorder({ name, to: email, subject, text, sent: false, dryRun: false, error: errMsg }); } catch {}
    }
    throw err;
  } finally {
    if (key) inFlight.delete(key);
  }
}

function isLiveReminder(template) {
  return template === 'liveSession-day' || template === 'liveSession-soon';
}

function publicOrderSample(siteUrl) {
  const site = String(siteUrl || 'https://traderworkstation.com').replace(/\/+$/, '');
  return {
    id: 'TWS-1042',
    product: 'Institutional Order Flow Mastery',
    amount: '$49.00',
    orderStatus: 'Confirmed',
    cardBrand: 'Visa',
    cardLast4: '4242',
    date: 'Dec 1, 2026',
    transactionId: 'pi_sample_1042',
    customerId: '123456',
    verificationDate: 'Dec 1, 2026',
    deliveryDate: 'Dec 1, 2026',
    downloadDate: 'Dec 1, 2026',
    requestDate: 'Dec 2, 2026',
    refundStatus: 'Under review',
    refundDate: 'Dec 3, 2026',
    refundReference: 're_sample_1042',
    reason: 'TradeStation account verification needed correction',
    orderUrl: site + '/find-orders.html',
    isFirstOrder: true,
  };
}

function buildManualPayload(template, user, opts = {}) {
  const publicSite = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  const safeSite = publicSite && !/^https?:\/\/(localhost|127\.0\.0\.1)|trycloudflare\.com|ngrok/i.test(publicSite)
    ? publicSite
    : 'https://traderworkstation.com';

  if (isLiveReminder(template)) {
    const { buildReminder } = require('./reminders');
    const kind = template === 'liveSession-soon' ? 'soon' : 'day';
    const session = opts.session || {
      id: 'preview-session',
      title: 'Live Trading Session',
      startsAt: new Date(Date.now() + (kind === 'soon' ? 30 : 240) * 60000).toISOString(),
      joinUrl: safeSite + '/live.html',
    };
    const tz = opts.tz || process.env.SESSION_TIMEZONE || 'UTC';
    const r = buildReminder(kind, session, user, tz);
    return { subject: r.subject, text: r.text, html: null };
  }

  const extra = Object.assign({
    publicOnly: true,
    time: 'Dec 7, 2026, 10:30 AM',
    device: 'Chrome on Windows',
    location: 'Recognized session',
    registrationDate: 'Dec 1, 2026',
  }, opts.extra || {});
  if (opts.preview) extra.previewLogoUrl = '/images/tws-logo.png';
  const sampleOrder = Object.assign(publicOrderSample(safeSite), opts.order || {});
  return render(template, { user, order: sampleOrder, extra });
}

function renderPublicPreview(template, opts = {}) {
  const user = { name: opts.name || 'Alex Trader', email: opts.email || 'member@traderworkstation.com' };
  return buildManualPayload(template, user, Object.assign({}, opts, { preview: true }));
}

async function sendManualTemplate({ template, to, name, order, session, extra, forceResend, segment }) {
  const cleanEmail = String(to || '').trim();
  if (!EMAIL_RE.test(cleanEmail)) return { skipped: true, reason: 'invalid_email', status: 'failed' };
  const dedupeKey = `manual:${template}|${normEmail(cleanEmail)}`;
  if (hasSent(dedupeKey) && !forceResend) {
    return { skipped: true, reason: 'already_sent', status: 'skipped', recipient: cleanEmail };
  }
  const user = { name: name || cleanEmail.split('@')[0], email: cleanEmail };
  const payload = buildManualPayload(template, user, { order, session, extra });
  try {
    const result = await sendMail({ to: cleanEmail, subject: payload.subject, html: payload.html || undefined, text: payload.text });
    const status = result && result.dryRun ? 'dry-run' : 'sent';
    await markSent(dedupeKey);
    await recordHistory({ template, to: cleanEmail, subject: payload.subject, status, segment });
    if (recorder) {
      try { recorder({ name: template, to: cleanEmail, subject: payload.subject, text: payload.text, sent: status === 'sent', dryRun: status === 'dry-run', error: '' }); } catch {}
    }
    return { sent: true, status, recipient: cleanEmail, result };
  } catch (err) {
    const errMsg = String(err && err.message || err).slice(0, 200);
    await recordHistory({ template, to: cleanEmail, subject: payload.subject, status: 'failed', error: errMsg, segment });
    if (recorder) {
      try { recorder({ name: template, to: cleanEmail, subject: payload.subject, text: payload.text, sent: false, dryRun: false, error: errMsg }); } catch {}
    }
    return { sent: false, status: 'failed', recipient: cleanEmail, error: errMsg };
  }
}

const hasId = order => order && order.id != null;

module.exports = {
  setRecorder,
  NAMES,
  getHistory,
  hasSent,
  renderPublicPreview,
  sendManualTemplate,

  // 1. first time someone signs in with their email
  sendWelcome: (user) => send('welcome', { user }, user && user.email ? `welcome:${normEmail(user.email)}` : null),

  // 2. every sign-in. extra = { time, device, location }
  sendSignedIn: (user, extra) => send('signedIn', { user, extra }),

  // 3. order placed
  sendOrderPlaced: (user, order) => send('orderPlaced', { user, order }, hasId(order) ? keyOf(`order-placed:${order.id}`, order) : null),

  // 4. Stripe payment confirmed
  sendPaymentReceived: (user, order) => send('paymentReceived', { user, order }, hasId(order) ? keyOf(`payment:${order.id}`, order) : null),

  // 5. payment attempt failed (Stripe). Once per failed attempt.
  sendPaymentFailed: (user, order) => send('paymentFailed', { user, order }, hasId(order) ? keyOf(`payment-failed:${order.id}:${order.attempt || ''}`, order) : null),

  // 6. customer ID entered
  sendCustomerIdEntered: (user, order) => send('customerIdEntered', { user, order }, hasId(order) ? keyOf(`id-entered:${order.id}:${order.customerId}`, order) : null),

  // 7. customer ID verified
  sendCustomerIdVerified: (user, order) => send('customerIdVerified', { user, order }, hasId(order) ? keyOf(`id-verified:${order.id}`, order) : null),

  // 8. customer ID could not be verified (once per decision)
  sendCustomerIdUnsuccessful: (user, order) => send('customerIdUnsuccessful', { user, order }, hasId(order) ? keyOf(`id-unsuccessful:${order.id}:${order.decidedAt || ''}`, order) : null),

  // 8b. customer ID access revoked (once per decision)
  sendCustomerIdRevoked: (user, order) => send('customerIdRevoked', { user, order }, hasId(order) ? keyOf(`id-revoked:${order.id}:${order.decidedAt || ''}`, order) : null),

  // 8c. customer ID access reactivated (once per decision)
  sendCustomerIdReactivated: (user, order) => send('customerIdReactivated', { user, order }, hasId(order) ? keyOf(`id-reactivated:${order.id}:${order.decidedAt || ''}`, order) : null),

  // 9. pack sent to the customer's email (salt is set when the owner presses "Resend pack")
  sendPackSent: (user, order) => send('packSent', { user, order }, hasId(order) ? keyOf(`pack-sent:${order.id}`, order) : null),

  // 10. customer downloaded the pack
  sendOrderCompleted: (user, order) => send('orderCompleted', { user, order }, hasId(order) ? keyOf(`completed:${order.id}`, order) : null),

  // 11. refund request received (applied). Once per request.
  sendRefundVerified: (user, order) => send('refundVerified', { user, order }, hasId(order) ? keyOf(`refund-verified:${order.id}`, order) : null),

  // 12. refund verified and issued
  sendRefundIssued: (user, order) => send('refundIssued', { user, order }, hasId(order) ? keyOf(`refund-issued:${order.id}`, order) : null),

  // 13. refund request not verified (revoked). Once per decision.
  sendRefundNotVerified: (user, order) => send('refundNotVerified', { user, order }, hasId(order) ? keyOf(`refund-not-verified:${order.id}`, order) : null),
};
