'use strict';
/**
 * Deterministic subscription date helpers for Trader WorkStation (TWS).
 *
 * Business rule:
 * - Start date: verified Stripe payment confirmation timestamp (paid_at), or end of active prior subscription on renewal.
 * - Duration: explicit selected calendar months (durationMonths 1..12, default 1).
 * - Quantity controls seats/licenses ONLY and never multiplies subscription duration.
 * - Duration controls calendar months ONLY and never multiplies seats/licenses.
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

// Client decision (2026-12-28): Temporarily disable automatic 72-hour activation delay
// so verified paid subscriptions activate immediately from paid_at.
// To restore the 72-hour waiting period later, uncomment `= 72` and comment `= 0`:
// const ACTIVATION_DELAY_HOURS = 72;
const ACTIVATION_DELAY_HOURS = 0;

function addHoursUtc(isoOrDate, hours) {
  const start = parseValidDate(isoOrDate);
  if (!start) return null;
  const h = Number(hours);
  if (!Number.isFinite(h)) return null;
  return new Date(start.getTime() + h * 3600 * 1000).toISOString();
}

function computeScheduledActivationAt(paidAt, delayHours = ACTIVATION_DELAY_HOURS) {
  return addHoursUtc(paidAt, delayHours);
}

function resolveItemDurationMonths(item) {
  if (item && Number.isInteger(item.durationMonths) && item.durationMonths >= 1 && item.durationMonths <= 12) {
    return item.durationMonths;
  }
  if (item && Number.isInteger(item.quantity) && item.quantity >= 1) {
    return Math.min(12, item.quantity);
  }
  return 1;
}

/**
 * Compute per-product and order-level subscription dates from a verified `paidAt` timestamp.
 * With ACTIVATION_DELAY_HOURS = 0, subscriptions activate immediately from `paidAt` (or prior active expiry on renewal).
 * Preserves existing dates on webhook retries.
 * (Historical 72-hour delay behavior is preserved cleanly via ACTIVATION_DELAY_HOURS = 72 when restored.)
 */
function buildOrderSubscriptions(items, paidAt, existingOrder = null, existingCustomerOrders = []) {
  const list = Array.isArray(items) ? items : [];
  const startDate = parseValidDate(paidAt);
  if (!startDate) {
    return {
      items: list.map(it => Object.assign({}, it)),
      scheduledActivationAt: existingOrder && existingOrder.scheduledActivationAt ? existingOrder.scheduledActivationAt : null,
      activatedAt: existingOrder && existingOrder.activatedAt ? existingOrder.activatedAt : null,
      subscriptionFromDate: existingOrder && existingOrder.subscriptionFromDate ? existingOrder.subscriptionFromDate : null,
      subscriptionToDate: existingOrder && existingOrder.subscriptionToDate ? existingOrder.subscriptionToDate : null,
    };
  }

  const paidIso = startDate.toISOString();
  const scheduledActivationIso = (existingOrder && existingOrder.scheduledActivationAt)
    || computeScheduledActivationAt(paidIso, ACTIVATION_DELAY_HOURS)
    || paidIso;
  const scheduledActivationDate = parseValidDate(scheduledActivationIso) || startDate;
  const excludeId = existingOrder && existingOrder.id != null ? existingOrder.id : null;
  const nextItems = list.map(it => {
    const qty = Number.isInteger(it && it.quantity) && it.quantity >= 1 ? it.quantity : 1;
    const durationMonths = resolveItemDurationMonths(it);
    const hasExisting = Boolean(it && it.subscriptionFromDate && it.subscriptionToDate);
    const itemScheduledIso = (it && it.scheduledActivationAt) || scheduledActivationIso;
    const itemScheduledDate = parseValidDate(itemScheduledIso) || scheduledActivationDate;
    const renewalFrom = hasExisting ? null : findRenewalStartIso(it && it.id, itemScheduledDate, existingCustomerOrders, excludeId);
    const renewalDate = parseValidDate(renewalFrom);
    const baseFromIso = renewalDate && renewalDate.getTime() > itemScheduledDate.getTime()
      ? renewalDate.toISOString()
      : itemScheduledIso;
    const fromIso = hasExisting ? it.subscriptionFromDate : ((it && it.subscriptionFromDate) || baseFromIso);
    const toIso = hasExisting ? it.subscriptionToDate : (addCalendarMonthsUtc(fromIso, durationMonths) || null);
    // Immediate activation when delay is disabled (ACTIVATION_DELAY_HOURS === 0);
    // when 72h delay is restored, leave itemActivatedAt null until due activation.
    const itemActivatedAt = (it && it.activatedAt) || (ACTIVATION_DELAY_HOURS === 0 ? paidIso : null);
    return Object.assign({}, it, {
      quantity: qty,
      durationMonths,
      scheduledActivationAt: itemScheduledIso,
      activatedAt: itemActivatedAt,
      subscriptionFromDate: fromIso,
      subscriptionToDate: toIso,
    });
  });

  const existingFrom = existingOrder && existingOrder.subscriptionFromDate ? existingOrder.subscriptionFromDate : null;
  const existingTo = existingOrder && existingOrder.subscriptionToDate ? existingOrder.subscriptionToDate : null;
  const existingScheduled = existingOrder && existingOrder.scheduledActivationAt ? existingOrder.scheduledActivationAt : null;
  const existingActivated = existingOrder && existingOrder.activatedAt ? existingOrder.activatedAt : null;

  const fromCandidates = nextItems.map(it => it.subscriptionFromDate).filter(Boolean).sort();
  const toCandidates = nextItems.map(it => it.subscriptionToDate).filter(Boolean).sort();
  const schedCandidates = nextItems.map(it => it.scheduledActivationAt).filter(Boolean).sort();

  return {
    items: nextItems,
    scheduledActivationAt: existingScheduled || schedCandidates[0] || scheduledActivationIso,
    // Immediate activation when ACTIVATION_DELAY_HOURS === 0; restores to `existingActivated || null` when delay > 0.
    activatedAt: existingActivated || (ACTIVATION_DELAY_HOURS === 0 ? paidIso : null),
    subscriptionFromDate: existingFrom || fromCandidates[0] || scheduledActivationIso,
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

/**
 * Normalize an order and its line items into one backend source of truth
 * for Subscription From / To dates, status, duration, and active state.
 * Unpaid orders or records lacking reliable dates never receive invented dates.
 */
function computeDashboardDisplayState({ orderStatus, paymentFailed = false, fromDate, toDate, activatedAt, nowInput = new Date() }) {
  const st = String(orderStatus || 'pending').toLowerCase();
  if (st === 'refunded' || st === 'failed' || (st === 'pending' && Boolean(paymentFailed))) {
    return { subscriptionState: 'not_applicable', subscriptionStateLabel: 'Not applicable' };
  }
  if (st !== 'paid' && st !== 'refund_requested') {
    return { subscriptionState: 'not_activated', subscriptionStateLabel: 'Not activated' };
  }
  const fromParsed = parseValidDate(fromDate);
  const toParsed = parseValidDate(toDate);
  if (!fromParsed || !toParsed) {
    return { subscriptionState: 'not_recorded', subscriptionStateLabel: 'Not recorded' };
  }
  const nowDate = parseValidDate(nowInput) || new Date();
  const nowMs = nowDate.getTime();
  if (nowMs >= toParsed.getTime()) {
    return { subscriptionState: 'expired', subscriptionStateLabel: 'Expired' };
  }
  const actParsed = parseValidDate(activatedAt);
  if (!actParsed && nowMs < fromParsed.getTime()) {
    return { subscriptionState: 'activation_scheduled', subscriptionStateLabel: 'Activation scheduled' };
  }
  return { subscriptionState: 'active', subscriptionStateLabel: 'Active' };
}

function normalizeOrderSubscriptions(order, nowInput = new Date()) {
  const o = order || {};
  const status = o.status || 'pending';
  const paymentFailed = Boolean(o.last_payment_error);
  const nowDate = parseValidDate(nowInput) || new Date();
  const rawItems = Array.isArray(o.items) ? o.items : [];
  const hasPayment = status === 'paid' || status === 'refund_requested' || (status === 'refunded' && Boolean(o.paid_at));
  const isRefunded = status === 'refunded';
  const paidParsed = parseValidDate(o.paid_at);
  const ordSchedFallback = hasPayment && o.scheduledActivationAt
    ? (parseValidDate(o.scheduledActivationAt) ? parseValidDate(o.scheduledActivationAt).toISOString() : null)
    : (hasPayment && paidParsed && o.subscriptionFromDate && Date.parse(o.subscriptionFromDate) > paidParsed.getTime()
      ? computeScheduledActivationAt(paidParsed.toISOString(), ACTIVATION_DELAY_HOURS)
      : null);

  const items = rawItems.map(it => {
    const qty = Number.isInteger(it && it.quantity) && it.quantity >= 1 ? it.quantity : 1;
    const dur = resolveItemDurationMonths(it);
    const fromRaw = hasPayment ? ((it && it.subscriptionFromDate) || o.subscriptionFromDate || null) : null;
    const toRaw = hasPayment ? ((it && it.subscriptionToDate) || o.subscriptionToDate || null) : null;
    const schedRaw = hasPayment ? ((it && it.scheduledActivationAt) || ordSchedFallback || null) : null;
    const fromParsed = parseValidDate(fromRaw);
    const toParsed = parseValidDate(toRaw);
    const schedParsed = parseValidDate(schedRaw);
    const itemFrom = fromParsed ? fromParsed.toISOString() : null;
    const itemTo = toParsed ? toParsed.toISOString() : null;
    const itemSched = schedParsed ? schedParsed.toISOString() : itemFrom;
    const persistedAct = !isRefunded && hasPayment && parseValidDate(it && it.activatedAt)
      ? parseValidDate(it.activatedAt).toISOString()
      : null;
    const itemActivatedAt = persistedAct || (!isRefunded && hasPayment && itemFrom && nowDate.getTime() >= Date.parse(itemFrom) ? itemFrom : null);
    const disp = computeDashboardDisplayState({
      orderStatus: status,
      paymentFailed,
      fromDate: itemFrom,
      toDate: itemTo,
      activatedAt: itemActivatedAt,
      nowInput: nowDate,
    });
    return Object.assign({}, it, {
      id: (it && it.id) || '',
      name: (it && it.name) || 'Product',
      quantity: qty,
      durationMonths: dur,
      amountCents: Number.isFinite(it && it.amountCents) ? it.amountCents : null,
      scheduledActivationAt: itemSched,
      activatedAt: itemActivatedAt,
      subscriptionFromDate: itemFrom,
      subscriptionToDate: itemTo,
      subscriptionStatus: getSubscriptionStatus(status, itemFrom, itemTo, nowDate),
      subscriptionActive: isSubscriptionActive(status, itemFrom, itemTo, nowDate),
      subscriptionState: disp.subscriptionState,
      subscriptionStateLabel: disp.subscriptionStateLabel,
    });
  });

  const itemFroms = items.map(x => x.subscriptionFromDate).filter(Boolean).sort();
  const itemTos = items.map(x => x.subscriptionToDate).filter(Boolean).sort();
  const itemScheds = items.map(x => x.scheduledActivationAt).filter(Boolean).sort();
  const ordFromParsed = hasPayment ? parseValidDate(o.subscriptionFromDate || itemFroms[0] || null) : null;
  const ordToParsed = hasPayment ? parseValidDate(o.subscriptionToDate || (itemTos.length ? itemTos[itemTos.length - 1] : null) || null) : null;
  const ordSchedParsed = hasPayment ? parseValidDate(o.scheduledActivationAt || itemScheds[0] || ordSchedFallback || (ordFromParsed ? ordFromParsed.toISOString() : null)) : null;
  const subscriptionFromDate = ordFromParsed ? ordFromParsed.toISOString() : null;
  const subscriptionToDate = ordToParsed ? ordToParsed.toISOString() : null;
  const scheduledActivationAt = ordSchedParsed ? ordSchedParsed.toISOString() : null;
  const persistedOrdAct = !isRefunded && hasPayment && parseValidDate(o.activatedAt)
    ? parseValidDate(o.activatedAt).toISOString()
    : null;
  const activatedAt = persistedOrdAct || (!isRefunded && hasPayment && subscriptionFromDate && nowDate.getTime() >= Date.parse(subscriptionFromDate) ? subscriptionFromDate : null);
  const ordDisp = computeDashboardDisplayState({
    orderStatus: status,
    paymentFailed,
    fromDate: subscriptionFromDate,
    toDate: subscriptionToDate,
    activatedAt,
    nowInput: nowDate,
  });

  return {
    items,
    scheduledActivationAt,
    activatedAt,
    subscriptionFromDate,
    subscriptionToDate,
    subscriptionStatus: getSubscriptionStatus(status, subscriptionFromDate, subscriptionToDate, nowDate),
    subscriptionActive: isSubscriptionActive(status, subscriptionFromDate, subscriptionToDate, nowDate),
    subscriptionState: ordDisp.subscriptionState,
    subscriptionStateLabel: ordDisp.subscriptionStateLabel,
  };
}

/**
 * Automatically activate any paid subscriptions whose 72-hour waiting period has elapsed.
 * Safe and idempotent across restarts and delayed background runs.
 * Refunded, failed, and unpaid orders never activate.
 */
function activateDueSubscriptions(orders, nowInput = new Date()) {
  const list = Array.isArray(orders) ? orders : [];
  const nowDate = parseValidDate(nowInput) || new Date();
  const nowMs = nowDate.getTime();
  const activated = [];

  for (const o of list) {
    if (!o || (o.status !== 'paid' && o.status !== 'refund_requested')) continue;
    const paidDate = parseValidDate(o.paid_at);
    if (!paidDate) continue;

    const items = Array.isArray(o.items) ? o.items : [];
    const hasScheduledOrder = Boolean(o.scheduledActivationAt || o.subscriptionFromDate || items.some(it => it && (it.scheduledActivationAt || it.subscriptionFromDate)));
    if (!hasScheduledOrder) continue;

    const defaultSchedIso = o.scheduledActivationAt || o.subscriptionFromDate || computeScheduledActivationAt(paidDate.toISOString(), ACTIVATION_DELAY_HOURS);
    let changed = false;
    let newlyActivated = false;

    const orderSchedBase = o.scheduledActivationAt || o.subscriptionFromDate || defaultSchedIso;
    for (const it of items) {
      if (!it) continue;
      if (!it.scheduledActivationAt && orderSchedBase) {
        it.scheduledActivationAt = orderSchedBase;
        changed = true;
      }
      const targetFrom = parseValidDate(it.subscriptionFromDate || it.scheduledActivationAt || orderSchedBase);
      if (!targetFrom) continue;
      if (!it.subscriptionFromDate) {
        it.subscriptionFromDate = targetFrom.toISOString();
        changed = true;
      }
      if (!it.subscriptionToDate && it.subscriptionFromDate) {
        it.subscriptionToDate = addCalendarMonthsUtc(it.subscriptionFromDate, resolveItemDurationMonths(it));
        changed = true;
      }
      if (nowMs >= targetFrom.getTime() && !it.activatedAt) {
        it.activatedAt = targetFrom.toISOString();
        changed = true;
        newlyActivated = true;
      }
    }

    if (!o.scheduledActivationAt && orderSchedBase) {
      o.scheduledActivationAt = orderSchedBase;
      changed = true;
    }
    const ordTargetFrom = parseValidDate(o.subscriptionFromDate || o.scheduledActivationAt || orderSchedBase);
    if (ordTargetFrom) {
      if (!o.subscriptionFromDate) {
        o.subscriptionFromDate = ordTargetFrom.toISOString();
        changed = true;
      }
      if (nowMs >= ordTargetFrom.getTime() && !o.activatedAt) {
        o.activatedAt = ordTargetFrom.toISOString();
        changed = true;
        newlyActivated = true;
      }
    }

    if (changed) activated.push({ order: o, newlyActivated });
  }

  return { activated, checked: list.length };
}

/**
 * Safely audit existing orders and optionally backfill subscription dates
 * ONLY when reliable `paid_at` timestamps exist. Never invents dates for
 * unpaid/expired orders or records missing `paid_at`. Safe and idempotent to rerun.
 */
function auditAndBackfillOrders(orders, { apply = false } = {}) {
  const list = Array.isArray(orders) ? orders : [];
  const summary = {
    total: list.length,
    unpaidOrSkipped: 0,
    alreadyComplete: 0,
    backfilled: [],
    flaggedAmbiguous: [],
  };
  const paidSorted = list
    .filter(o => o && (o.status === 'paid' || o.status === 'refund_requested' || o.status === 'refunded'))
    .slice()
    .sort((a, b) => String(a.paid_at || a.created_at || '').localeCompare(String(b.paid_at || b.created_at || '')));

  for (const o of list) {
    if (!o || !['paid', 'refund_requested', 'refunded'].includes(o.status)) {
      summary.unpaidOrSkipped++;
      continue;
    }
    const paidDate = parseValidDate(o.paid_at);
    if (!paidDate) {
      summary.flaggedAmbiguous.push({ id: o.id, status: o.status, reason: 'missing_or_invalid_paid_at' });
      continue;
    }
    const items = Array.isArray(o.items) ? o.items : [];
    const needsOrderDates = !parseValidDate(o.subscriptionFromDate) || !parseValidDate(o.subscriptionToDate);
    const needsItemDates = items.some(it => !parseValidDate(it && it.subscriptionFromDate) || !parseValidDate(it && it.subscriptionToDate));
    if (!needsOrderDates && !needsItemDates) {
      summary.alreadyComplete++;
      continue;
    }
    const emailLow = String(o.email || '').trim().toLowerCase();
    const prior = paidSorted.filter(x => x.id !== o.id && (x.status === 'paid' || x.status === 'refund_requested')
      && ((o.userId && x.userId === o.userId) || (emailLow && x.email && x.email.toLowerCase() === emailLow))
      && parseValidDate(x.paid_at) && Date.parse(x.paid_at) <= paidDate.getTime());
    const computed = buildOrderSubscriptions(items, paidDate.toISOString(), o, prior);
    if (apply) {
      o.items = computed.items;
      if (!parseValidDate(o.scheduledActivationAt) && computed.scheduledActivationAt) o.scheduledActivationAt = computed.scheduledActivationAt;
      if (!parseValidDate(o.subscriptionFromDate) && computed.subscriptionFromDate) o.subscriptionFromDate = computed.subscriptionFromDate;
      if (!parseValidDate(o.subscriptionToDate) && computed.subscriptionToDate) o.subscriptionToDate = computed.subscriptionToDate;
    }
    summary.backfilled.push({
      id: o.id,
      status: o.status,
      scheduledActivationAt: computed.scheduledActivationAt,
      subscriptionFromDate: computed.subscriptionFromDate,
      subscriptionToDate: computed.subscriptionToDate,
    });
  }
  return summary;
}

module.exports = {
  ACTIVATION_DELAY_HOURS,
  addHoursUtc,
  computeScheduledActivationAt,
  addCalendarMonthsUtc,
  buildOrderSubscriptions,
  resolveItemDurationMonths,
  isSubscriptionActive,
  getSubscriptionStatus,
  toUnixSeconds,
  resolveIndicatorIdentifier,
  resolveAllowedActiveSessions,
  matchesIndicatorQuery,
  normalizeOrderSubscriptions,
  computeDashboardDisplayState,
  activateDueSubscriptions,
  auditAndBackfillOrders,
};
