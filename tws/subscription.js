'use strict';
/**
 * Deterministic subscription date helpers for Trader WorkStation (TWS).
 *
 * Business rule:
 * - Start date: verified Stripe payment confirmation timestamp (paid_at).
 * - Duration: purchased product quantity in calendar months (1 qty = 1 month, N qty = N months).
 * - Orders without a verified successful payment timestamp receive no invented dates (null).
 * - Refunded orders are never treated as active subscriptions.
 */

function parseValidDate(isoOrDate) {
  if (!isoOrDate) return null;
  const d = isoOrDate instanceof Date ? new Date(isoOrDate.getTime()) : new Date(String(isoOrDate));
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Add `months` calendar months in UTC, clamping end-of-month days cleanly
 * (e.g. Jan 31 + 1 month -> Feb 28/29 instead of overflowing into March).
 */
function addCalendarMonthsUtc(isoOrDate, months) {
  const start = parseValidDate(isoOrDate);
  const count = Number(months);
  if (!start || !Number.isInteger(count) || count < 1) return null;

  const startYear = start.getUTCFullYear();
  const startMonth = start.getUTCMonth();
  const startDay = start.getUTCDate();

  const totalMonths = startMonth + count;
  const targetYear = startYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(startDay, lastDayOfTargetMonth);

  return new Date(Date.UTC(
    targetYear,
    targetMonth,
    clampedDay,
    start.getUTCHours(),
    start.getUTCMinutes(),
    start.getUTCSeconds(),
    start.getUTCMilliseconds()
  )).toISOString();
}

/**
 * Find the latest active subscription end date (strictly after `startDate`) held by
 * the same customer for a given product across their prior paid orders.
 */
function findRenewalStartIso(productId, startDate, existingCustomerOrders, excludeOrderId) {
  if (!productId || !startDate || !Array.isArray(existingCustomerOrders) || !existingCustomerOrders.length) {
    return null;
  }
  const baseMs = startDate.getTime();
  let bestIso = null;
  let bestMs = baseMs;
  for (const prev of existingCustomerOrders) {
    if (!prev || (excludeOrderId != null && prev.id === excludeOrderId)) continue;
    if (prev.status !== 'paid' && prev.status !== 'refund_requested') continue;
    const prevItems = Array.isArray(prev.items) ? prev.items : [];
    for (const pit of prevItems) {
      if (!pit || pit.id !== productId) continue;
      const candidateTo = pit.subscriptionToDate || prev.subscriptionToDate || null;
      const parsed = parseValidDate(candidateTo);
      if (parsed && parsed.getTime() > bestMs) {
        bestMs = parsed.getTime();
        bestIso = parsed.toISOString();
      }
    }
  }
  return bestIso;
}

function resolveItemDurationMonths(item) {
  if (item && Number.isInteger(item.durationMonths) && item.durationMonths >= 1 && item.durationMonths <= 12) {
    return item.durationMonths;
  }
  if (item && Number.isInteger(item.quantity) && item.quantity >= 1) {
    return item.quantity;
  }
  return 1;
}

/**
 * Compute per-product and order-level subscription dates from a verified `paidAt` timestamp.
 * Preserves existing item/order dates if already set (idempotent across Stripe webhook retries),
 * and extends safely from any existing active subscription end date on renewal purchases.
 */
function buildOrderSubscriptions(items, paidAt, existingOrder = null, existingCustomerOrders = []) {
  const list = Array.isArray(items) ? items : [];
  const startDate = parseValidDate(paidAt);
  if (!startDate) {
    return {
      items: list.map(it => Object.assign({}, it)),
      subscriptionFromDate: existingOrder && existingOrder.subscriptionFromDate ? existingOrder.subscriptionFromDate : null,
      subscriptionToDate: existingOrder && existingOrder.subscriptionToDate ? existingOrder.subscriptionToDate : null,
    };
  }

  const startIso = startDate.toISOString();
  const excludeId = existingOrder && existingOrder.id != null ? existingOrder.id : null;
  const nextItems = list.map(it => {
    const qty = Number.isInteger(it && it.quantity) && it.quantity >= 1 ? it.quantity : 1;
    const durationMonths = resolveItemDurationMonths(it);
    const hasExisting = Boolean(it && it.subscriptionFromDate && it.subscriptionToDate);
    const renewalFrom = hasExisting ? null : findRenewalStartIso(it && it.id, startDate, existingCustomerOrders, excludeId);
    const fromIso = hasExisting ? it.subscriptionFromDate : (renewalFrom || (it && it.subscriptionFromDate) || startIso);
    const toIso = hasExisting ? it.subscriptionToDate : (addCalendarMonthsUtc(fromIso, durationMonths) || null);
    return Object.assign({}, it, {
      quantity: qty,
      durationMonths,
      subscriptionFromDate: fromIso,
      subscriptionToDate: toIso,
    });
  });

  const existingFrom = existingOrder && existingOrder.subscriptionFromDate ? existingOrder.subscriptionFromDate : null;
  const existingTo = existingOrder && existingOrder.subscriptionToDate ? existingOrder.subscriptionToDate : null;

  const fromCandidates = nextItems.map(it => it.subscriptionFromDate).filter(Boolean).sort();
  const toCandidates = nextItems.map(it => it.subscriptionToDate).filter(Boolean).sort();

  return {
    items: nextItems,
    subscriptionFromDate: existingFrom || fromCandidates[0] || startIso,
    subscriptionToDate: existingTo || (toCandidates.length ? toCandidates[toCandidates.length - 1] : null),
  };
}

/**
 * Evaluate whether a subscription period is currently active.
 * Refunded, unpaid, missing-date, or expired records always evaluate to false.
 */
function isSubscriptionActive(orderStatus, subscriptionFromDate, subscriptionToDate, nowInput = new Date()) {
  if (orderStatus !== 'paid' && orderStatus !== 'refund_requested') return false;
  const from = parseValidDate(subscriptionFromDate);
  const to = parseValidDate(subscriptionToDate);
  const nowDate = parseValidDate(nowInput);
  if (!from || !to || !nowDate) return false;
  return nowDate.getTime() >= from.getTime() && nowDate.getTime() < to.getTime();
}

function getSubscriptionStatus(orderStatus, subscriptionFromDate, subscriptionToDate, nowInput = new Date()) {
  if (orderStatus === 'refunded') return 'refunded';
  if (orderStatus !== 'paid' && orderStatus !== 'refund_requested') return 'none';
  const from = parseValidDate(subscriptionFromDate);
  const to = parseValidDate(subscriptionToDate);
  const nowDate = parseValidDate(nowInput);
  if (!from || !to || !nowDate) return 'none';
  if (nowDate.getTime() >= to.getTime()) return 'expired';
  if (nowDate.getTime() < from.getTime()) return 'pending';
  return 'active';
}

function toUnixSeconds(isoOrDate) {
  const d = parseValidDate(isoOrDate);
  return d ? Math.floor(d.getTime() / 1000) : null;
}

/**
 * Resolve configured indicator code without inventing names.
 * Prefers explicit product.indicator if configured, else product.id (slug) / item.id.
 */
function resolveIndicatorIdentifier(product, item) {
  if (product && typeof product.indicator === 'string' && product.indicator.trim()) {
    return product.indicator.trim();
  }
  return (product && product.id) || (item && item.id) || '';
}

/**
 * Resolve allowed concurrent sessions per product (defaults to 1; never uses quantity).
 */
function resolveAllowedActiveSessions(product) {
  const raw = product && Number(product.allowedActiveSessions);
  return Number.isInteger(raw) && raw >= 1 ? raw : 1;
}

function matchesIndicatorQuery(query, product, item) {
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return false;
  const candidates = [
    product && product.indicator,
    product && product.id,
    product && product.alias,
    item && item.id,
  ].filter(v => typeof v === 'string' && v.trim()).map(v => v.trim().toLowerCase());
  return candidates.includes(needle);
}

module.exports = {
  addCalendarMonthsUtc,
  buildOrderSubscriptions,
  resolveItemDurationMonths,
  isSubscriptionActive,
  getSubscriptionStatus,
  toUnixSeconds,
  resolveIndicatorIdentifier,
  resolveAllowedActiveSessions,
  matchesIndicatorQuery,
};
