'use strict';
require('./load-env');

// ---------------------------------------------------------------------------
// Trader WorkStation — Aggregator for 13 Distinct Responsive Email Templates
// ---------------------------------------------------------------------------

const S = require('./templates/_shared');

const TEMPLATES = {
  welcome: require('./templates/welcome'),
  signedIn: require('./templates/signedIn'),
  orderPlaced: require('./templates/orderPlaced'),
  paymentReceived: require('./templates/paymentReceived'),
  customerIdEntered: require('./templates/customerIdEntered'),
  customerIdVerified: require('./templates/customerIdVerified'),
  packSent: require('./templates/packSent'),
  orderCompleted: require('./templates/orderCompleted'),
  refundVerified: require('./templates/refundVerified'),
  refundIssued: require('./templates/refundIssued'),
  paymentFailed: require('./templates/paymentFailed'),
  customerIdUnsuccessful: require('./templates/customerIdUnsuccessful'),
  customerIdRevoked: require('./templates/customerIdRevoked'),
  customerIdReactivated: require('./templates/customerIdReactivated'),
  refundNotVerified: require('./templates/refundNotVerified'),
};

function render(name, { user, order, extra } = {}) {
  const build = TEMPLATES[name];
  if (!build) throw new Error('Unknown email: ' + name);
  if (!user || !user.email) throw new Error('user.email is required');
  const d = {
    user,
    email: user.email,
    first: S.firstName(user.name),
    customerName: S.customerDisplayName(user),
    order: order || {},
    extra: extra || {},
    L: S.links(extra),
  };
  return build(d);
}

module.exports = {
  render,
  NAMES: Object.keys(TEMPLATES),
  firstName: S.firstName,
  formatOrderNo: S.formatOrderNo,
};
