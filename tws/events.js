'use strict';
// One function per step. Call each one from your website code at the moment it happens.
//
//   user  = { name, email }
//   order = { id, product, amount: '$99.00', cardBrand, cardLast4, date, customerId,
//             receiptUrl, refundDate, isFirstOrder, reason, eventId }
//
// Emails that belong to a single step of an order are sent only once (dedupe key), so a repeated
// Stripe webhook or a double click will not email the customer twice. Steps that an admin or a
// customer can legitimately repeat (a refund request, a Customer ID sent back) are not deduped.

const { render } = require('./templates');
const { sendMail } = require('./mailer');
const { hasSent, markSent } = require('./sent-log');

async function send(name, data, dedupeKey) {
  if (dedupeKey && hasSent(dedupeKey)) return { skipped: true };
  const { subject, html, text } = render(name, data);
  const result = await sendMail({ to: data.user.email, subject, html, text });
  if (dedupeKey) markSent(dedupeKey);
  return { sent: true, result };
}

module.exports = {
  // 1. first time someone signs in with their email (welcome card)
  sendWelcome: (user) => send('welcome', { user }, `welcome:${user.email}`),

  // 2. signed in from a new device. extra = { time, device, location }
  sendSignedIn: (user, extra) => send('signedIn', { user, extra }),

  // 3. order placed
  sendOrderPlaced: (user, order) => send('orderPlaced', { user, order }, `order-placed:${order.id}`),

  // 4. Stripe payment confirmed
  sendPaymentReceived: (user, order) => send('paymentReceived', { user, order }, `payment:${order.id}`),

  // 5. customer entered their TradeStation Customer ID
  sendCustomerIdEntered: (user, order) => send('customerIdEntered', { user, order }, `id-entered:${order.id}:${order.customerId}`),

  // 6. Customer ID verified by you
  sendCustomerIdVerified: (user, order) => send('customerIdVerified', { user, order }, `id-verified:${order.id}`),

  // 7. pack sent to the customer's email
  sendPackSent: (user, order) => send('packSent', { user, order }, `pack-sent:${order.id}`),

  // 8. customer downloaded the pack: "Your first order with TWS is completed successfully"
  sendOrderCompleted: (user, order) => send('orderCompleted', { user, order }, `completed:${order.id}`),

  // 9. refund requested by the customer, not yet checked (card 11)
  sendRefundRequested: (user, order) => send('refundRequested', { user, order }),

  // 10. refund verified by you: 2 to 3 working days (card 9)
  sendRefundVerified: (user, order) => send('refundVerified', { user, order }, `refund-verified:${order.id}`),

  // 11. refund issued through Stripe (card 10)
  sendRefundIssued: (user, order) => send('refundIssued', { user, order }, `refund-issued:${order.id}`),

  // 12. Customer ID could not be verified, you sent it back (card 12). Not deduped: can happen more than once.
  sendCustomerIdUnsuccessful: (user, order) => send('customerIdUnsuccessful', { user, order }),

  // 13. payment did not complete (card 13). Deduped per Stripe event, so a retried webhook sends once.
  sendPaymentFailed: (user, order) => send('paymentFailed', { user, order }, `payment-failed:${order.eventId || order.id}`),

  // 14. installation help, sent a day after the pack (card 14)
  sendInstallationHelp: (user, order) => send('installationHelp', { user, order }, `install-help:${order.id}`),
};
