'use strict';
// One function per step. Call each one from your website code at the moment it happens.
//
//   user  = { name, email }
//   order = { id, product, amount: '$99.00', cardBrand, cardLast4, date, customerId,
//             receiptUrl, refundDate, isFirstOrder, needsCustomerId, orderUrl }
//
// Every email that belongs to an order is sent only once per order, so calling a function
// twice by mistake (for example a repeated Stripe webhook) will not email the customer twice.

const { render } = require('./templates');
const { sendMail } = require('./mailer');
const { hasSent, markSent } = require('./sent-log');

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const inFlight = new Set();
let recorder = null;

function setRecorder(fn) {
  recorder = typeof fn === 'function' ? fn : null;
}

function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}

async function send(name, data, dedupeKey) {
  const email = data && data.user ? String(data.user.email || '').trim() : '';
  if (!EMAIL_RE.test(email)) return { skipped: true, reason: 'invalid_email' };
  const cleanData = Object.assign({}, data, { user: Object.assign({}, data.user, { email }) });
  if (dedupeKey && (hasSent(dedupeKey) || inFlight.has(dedupeKey))) return { skipped: true, reason: 'duplicate' };
  if (dedupeKey) inFlight.add(dedupeKey);
  const { subject, html, text } = render(name, cleanData);
  const attachments = data && data.order && Array.isArray(data.order.attachments) ? data.order.attachments : undefined;
  try {
    const result = await sendMail({ to: email, subject, html, text, attachments });
    if (dedupeKey) markSent(dedupeKey);
    if (recorder) {
      try { recorder({ name, to: email, subject, text, sent: !result.dryRun, dryRun: !!result.dryRun, error: '' }); } catch {}
    }
    return { sent: true, result };
  } catch (err) {
    if (recorder) {
      try { recorder({ name, to: email, subject, text, sent: false, dryRun: false, error: String(err && err.message || err).slice(0, 200) }); } catch {}
    }
    throw err;
  } finally {
    if (dedupeKey) inFlight.delete(dedupeKey);
  }
}

module.exports = {
  setRecorder,

  // 1. first time someone signs in with their email
  sendWelcome: (user) => send('welcome', { user }, user && user.email ? `welcome:${normEmail(user.email)}` : null),

  // 2. signed in from a new device. extra = { time, device, location }
  sendSignedIn: (user, extra) => send('signedIn', { user, extra }),

  // 3. order placed
  sendOrderPlaced: (user, order) => send('orderPlaced', { user, order }, order && order.id != null ? `order-placed:${order.id}` : null),

  // 4. Stripe payment confirmed
  sendPaymentReceived: (user, order) => send('paymentReceived', { user, order }, order && order.id != null ? `payment:${order.id}` : null),

  // 5. customer entered their TradeStation Customer ID
  sendCustomerIdEntered: (user, order) => send('customerIdEntered', { user, order }, order && order.id != null ? `id-entered:${order.id}:${order.customerId}` : null),

  // 6. you clicked Verify on the Customer ID
  sendCustomerIdVerified: (user, order) => send('customerIdVerified', { user, order }, order && order.id != null ? `id-verified:${order.id}` : null),

  // 7. pack sent to the customer's email
  sendPackSent: (user, order) => send('packSent', { user, order }, order && order.id != null ? `pack-sent:${order.id}` : null),

  // 8. customer downloaded the pack: "your first order with TWS is completed successfully"
  sendOrderCompleted: (user, order) => send('orderCompleted', { user, order }, order && order.id != null ? `completed:${order.id}` : null),

  // 9. refund verified (2 to 3 working days)
  sendRefundVerified: (user, order) => send('refundVerified', { user, order }, order && order.id != null ? `refund-verified:${order.id}` : null),

  // 10. refund issued
  sendRefundIssued: (user, order) => send('refundIssued', { user, order }, order && order.id != null ? `refund-issued:${order.id}` : null),
};
