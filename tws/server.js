const express = require('express'), fs = require('fs'), path = require('path'), crypto = require('crypto'), Stripe = require('stripe'), sh = require('./stripe-help');
const ENV_PATH = sh.loadEnv(__dirname);
let KEY = String(process.env.STRIPE_SECRET_KEY || '').trim().replace(/^["']+|["']+$/g, ''); // tolerate stray spaces or quotes
try { KEY = sh.assertSafeStripeKey(ENV_PATH, KEY); } catch (e) { console.error(e.message); process.exit(1); }
if (!KEY) { console.error('Missing STRIPE_SECRET_KEY. Copy .env.example to .env and add your key.'); process.exit(1); }
if (/^pk_/.test(KEY)) { console.error('STRIPE_SECRET_KEY holds a PUBLISHABLE key (starts pk_). This site needs the SECRET key (starts sk_live_ or sk_test_): Stripe Dashboard > Developers > API keys > Secret key.'); process.exit(1); }
const sopts = process.env.STRIPE_MOCK_PORT ? { host: 'localhost', port: +process.env.STRIPE_MOCK_PORT, protocol: 'http' } : { maxNetworkRetries: 2, timeout: 20000 };
const stripe = new Stripe(KEY, sopts);
let lastCheckoutError = null; // shown in Admin > Stripe so a failed live checkout is never a mystery
const PORT = +process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const REFUND_DAYS = +process.env.REFUND_DAYS || 10; // one source; pages read it from /api/config
const PUB = path.join(__dirname, 'public'), DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data')), DL = path.resolve(process.env.DL_DIR || path.join(__dirname, 'downloads'));
const catalog = require('./catalog');
const subscriptionMod = require('./subscription');
const baseProducts = JSON.parse(fs.readFileSync(path.join(__dirname, 'products.json'), 'utf8')); // starting list and safety net
const priceOverride = () => { const v = Number(process.env.OVERRIDE_PRICE_USD); return Number.isFinite(v) && v >= 0.5 ? v : null; };
const applyPriceOverride = list => { const p = priceOverride(); if (p != null) list.forEach(x => { if (x && typeof x === 'object') x.price = p; }); return list; };
const products = applyPriceOverride(baseProducts.map(p => Object.assign({}, p))); // the LIVE list. Updated in place from Stripe (see "product catalogue" below), so every module sees changes
const catalogProducts = applyPriceOverride(baseProducts.map(p => Object.assign({}, p, { catalogPrice: p.price, active: true, archived: false, archivedAt: '' })));
const byId = id => products.find(p => p.id === id);
const byIdOrAlias = id => products.find(p => p.id === id || p.alias === id);
const byAnyProductId = id => products.find(p => p.id === id) || catalogProducts.find(p => p.id === id) || baseProducts.find(p => p.id === id);
const byAnyProductIdOrAlias = id => products.find(p => p.id === id || p.alias === id) || catalogProducts.find(p => p.id === id || p.alias === id) || baseProducts.find(p => p.id === id || p.alias === id);

// ---- storage: dual-mode (JSON file atomic writes OR Neon PostgreSQL via pg-store) ----
const dbMod = require('./db');
const pg = dbMod.isPostgresMode() ? require('./pg-store').createPgStore() : null;
if (!pg) { fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(DL, { recursive: true }); }
const FILE = path.join(DATA, 'store.json');
let db = { seq: 0, orders: [], inbox: [], codes: [], posts: null, outbox: [], lookups: [], strategies: [], uploads: {}, sessions: [], users: [], logins: [], customerSessions: [], indicatorSessions: [], reviews: [], notes: [], settings: {} };
if (!pg) {
  try {
    const stored = JSON.parse(fs.readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new Error('it does not hold shop data');
    db = Object.assign(db, stored);
  } catch (e) {
    if (e.code !== 'ENOENT') {
      console.error('STOPPED to protect your data. Could not read ' + FILE + ' (' + e.message + ').\nThe file has NOT been changed. Keep a copy of it, then repair it or restore your last backup.');
      process.exit(1);
    }
  }
}
const save = () => {
  if (pg) return;
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE);
};
const nextId = async () => (pg ? pg.nextSeq() : ++db.seq);
const syncOrderCache = ord => {
  if (!ord) return ord;
  const i = db.orders.findIndex(x => x.id === ord.id);
  if (i >= 0) db.orders[i] = ord; else db.orders.push(ord);
  return ord;
};
const syncUserCache = usr => {
  if (!usr) return usr;
  const i = db.users.findIndex(x => x.id === usr.id);
  if (i >= 0) db.users[i] = usr; else db.users.push(usr);
  return usr;
};
const storedFileKeys = new Set();
const seedPosts = () => {
  const seed = JSON.parse(fs.readFileSync(path.join(__dirname, 'posts-seed.json'), 'utf8'));
  return seed.map((p, i) => Object.assign({ id: i + 1, published: true, date: new Date(Date.now() - i * 864e5 * 3).toISOString() }, p));
};
if (!pg && !db.posts) {
  db.posts = seedPosts().map(p => Object.assign({}, p, { id: ++db.seq }));
  save();
}
let ADMIN = process.env.ADMIN_TOKEN;
const TOKFILE = path.join(DATA, 'admin-token.txt');
if (!ADMIN && !pg) { try { ADMIN = fs.readFileSync(TOKFILE, 'utf8').trim(); } catch { } }
if (!ADMIN) {
  ADMIN = crypto.randomBytes(12).toString('hex');
  if (!pg) fs.writeFileSync(TOKFILE, ADMIN);
  else console.warn('  !! ADMIN_TOKEN env var is missing in STORAGE_MODE=postgres; generated an ephemeral token for this run.');
}

// ---- TWS Email Lifecycle & Live Session Reminders ----
let twsEmails = null;
try {
  twsEmails = require('./tws-emails');
  if (pg && twsEmails.setPgStore) twsEmails.setPgStore(pg);
  if (twsEmails.setDbProvider) twsEmails.setDbProvider(() => db);
  if (twsEmails.setRecorder) {
    twsEmails.setRecorder(r => {
      const addOutbox = id => {
        const rec = { id, to: r.to, subject: r.subject, text: r.text, sent: !!r.sent, error: r.dryRun ? 'Dry run' : (r.error || ''), created_at: now() };
        db.outbox.push(rec);
        if (db.outbox.length > 200) db.outbox.shift();
        return rec;
      };
      if (pg) {
        pg.nextSeq().then(id => pg.insertOutbox(addOutbox(id))).catch(() => { });
      } else {
        addOutbox(++db.seq);
        try { save(); } catch { }
      }
    });
  }
  if (typeof twsEmails.startReminders === 'function') twsEmails.startReminders();
} catch (e) {
  console.error('[tws-emails] could not initialize:', e.message);
}

// ---- helpers ----
const now = () => new Date().toISOString();
const money = c => '$' + (c / 100).toFixed(2);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isPaidLike = o => o.status === 'paid' || o.status === 'refund_requested';
const baseUrl = req => {
  const b = process.env.BASE_URL;
  if (b && (sh.isTestEnvPath(ENV_PATH) || !/localhost|127\.0\.0\.1/.test(b))) return b.replace(/\/$/, '');
  return req.protocol + '://' + req.get('host');
};
const key16 = () => crypto.randomBytes(8).toString('hex').toUpperCase().match(/.{4}/g).join('-');
const refundUntil = o => new Date(new Date(o.paid_at).getTime() + REFUND_DAYS * 864e5);
const refundable = o => o.status === 'paid' && o.paid_at && new Date() < refundUntil(o);
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

// ---- email: Mail webhook / SMTP / Resend if configured, always logged in the outbox (never breaks checkout) ----
const {
  sendViaWebhook,
  webhookConfig,
  resolveSenderIdentity,
  ensurePlainText,
  buildDeliverabilityHeaders,
  createSmtpTransport,
  replaceCidWithPublicUrl,
  resolvePublicSiteUrl,
  redactSecret,
} = require('./tws-emails/mailer');
let smtpT = null;
let smtpKey = '';
const smtpTransport = () => {
  const nextKey = [
    process.env.SMTP_HOST || '',
    process.env.SMTP_PORT || '',
    process.env.SMTP_SECURE || '',
    process.env.SMTP_USER || '',
    process.env.SMTP_PASS || '',
  ].join('|');
  if (!smtpT || smtpKey !== nextKey) {
    smtpT = createSmtpTransport(process.env);
    smtpKey = nextKey;
  }
  return smtpT;
};
async function mail(to, subject, text, html, attachments, opts = {}) {
  const cleanText = ensurePlainText(text, html);
  const rec = { id: pg ? await nextId() : ++db.seq, to, subject, text: cleanText, html: html || undefined, sent: false, error: '', created_at: now() }, att = attachments || [];
  if (att.length) rec.text += '\n[Attached: ' + att.map(a => a.filename).join(', ') + ']';
  db.outbox.push(rec); if (db.outbox.length > 200) db.outbox.shift();
  if (process.env.DRY_RUN === 'true') {
    console.log('[DRY RUN] would send to ' + to + ': "' + subject + '"');
    rec.error = 'Dry run';
    if (pg) { try { await pg.insertOutbox(rec); } catch { } }
    else { try { save(); } catch { } }
    return rec;
  }
  const sender = resolveSenderIdentity(process.env, opts && opts.replyTo);
  const deliverMeta = buildDeliverabilityHeaders({ fromDomain: sender.fromDomain, extraHeaders: opts && opts.headers });
  const envSecs = [process.env.MAIL_WEBHOOK_SECRET, process.env.SMTP_PASS, process.env.RESEND_API_KEY].filter(Boolean);
  if (webhookConfig().configured) {
    try {
      await sendViaWebhook({ to, subject, text: cleanText, html, replyTo: sender.replyTo, attachments: att });
      rec.sent = true;
    } catch (e) { rec.error = redactSecret(String(e && e.message ? e.message : e), envSecs).slice(0, 200); }
  } else if (process.env.SMTP_HOST) {
    try {
      const sendOpts = {
        from: sender.from,
        to,
        subject,
        text: cleanText,
        html,
        replyTo: sender.replyTo,
        messageId: deliverMeta.messageId,
        headers: deliverMeta.headers,
        attachments: att.map(a => Buffer.isBuffer(a.content) ? { filename: a.filename, content: a.content } : { filename: a.filename, path: a.path }),
      };
      if (sender.envelopeFrom) {
        sendOpts.envelope = { from: sender.envelopeFrom, to: Array.isArray(to) ? to.join(', ') : String(to || '') };
      }
      await smtpTransport().sendMail(sendOpts);
      rec.sent = true;
    }
    catch (e) { rec.error = /Cannot find module/.test(e.message) ? 'Email sending is not installed. Run "npm install" and restart.' : redactSecret(String(e.message), envSecs).slice(0, 200); }
  } else if (process.env.RESEND_API_KEY) {
    try {
      const attPayload = att.length
        ? att.filter(a => a && (Buffer.isBuffer(a.content) || a.path)).map(a => ({
          filename: a.filename,
          content: (Buffer.isBuffer(a.content) ? a.content : fs.readFileSync(a.path)).toString('base64')
        }))
        : undefined;
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: sender.from,
          to: Array.isArray(to) ? to : [to],
          subject,
          text: cleanText,
          html: replaceCidWithPublicUrl(html),
          reply_to: sender.replyTo,
          headers: deliverMeta.headers,
          attachments: attPayload,
        }),
      });
      if (r.ok) rec.sent = true; else rec.error = 'Email service answered HTTP ' + r.status;
    } catch (e) { rec.error = redactSecret(e && e.message ? e.message : 'Resend failed', envSecs).slice(0, 200); }
  } else rec.error = 'Email service not set up. Message saved here only.';
  if (pg) { try { await pg.insertOutbox(rec); } catch { } }
  else { try { save(); } catch { } }
  return rec;
}
// Tells the owner (ADMIN_EMAIL / NATHAN_EMAIL) when something needs action. Never throws.
const alertAdmin = (subject, text) => [process.env.ADMIN_EMAIL, process.env.NATHAN_EMAIL].filter(Boolean).forEach(to => mail(to, subject, text).catch(() => { }));
const receipt = o => {
  const sub = subscriptionMod.normalizeOrderSubscriptions(o);
  const subLines = (sub.subscriptionFromDate || sub.subscriptionToDate)
    ? '\nSubscription From: ' + (fmtSubUtc(sub.subscriptionFromDate) || '—') + '\nSubscription To: ' + (fmtSubUtc(sub.subscriptionToDate) || '—')
    : '';
  return 'Thank you for your order at Trader WorkStation.\n\n' +
    sub.items.map(i => '- ' + i.name + ' x ' + i.quantity + ' (' + i.durationMonths + (i.durationMonths === 1 ? ' mo' : ' mos') + (i.subscriptionFromDate && i.subscriptionToDate ? ': ' + fmtSubUtc(i.subscriptionFromDate) + ' -> ' + fmtSubUtc(i.subscriptionToDate) : '') + ')').join('\n') +
    '\n\nTotal: ' + money(o.amount) + (o.code ? ' (code ' + o.code + ')' : '') + subLines +
    '\n\nLicence keys:\n' + (o.licenses || []).map(l => '- ' + l.name + ': ' + l.key).join('\n') +
    '\n\nYour order page (downloads, subscription dates, keys and refund requests):\n' + orderLink(o) +
    '\n\nFull refund within ' + REFUND_DAYS + ' days of payment. Keep this email.\n\nTrading involves substantial risk of loss. Educational use only, not financial advice.\n';
};

// ---- Historical TradeStation Customer ID records are preserved silently in DB only (workflow removed) ----
const needsTsId = () => false;
const tsPublic = () => null;
const MAXMAIL = 20 * 1024 * 1024;
const defaultPackFile = () => {
  const custom = String(process.env.DEFAULT_PACK_FILE || '').trim();
  const cand = custom ? (path.isAbsolute(custom) ? custom : path.resolve(__dirname, custom)) : path.join(DL, 'default-pack.zip');
  if (!cand || !fs.existsSync(cand)) return null;
  try {
    const st = fs.statSync(cand);
    if (!st.isFile() || st.size < 4) return null;
    const fd = fs.openSync(cand, 'r');
    const hdr = Buffer.alloc(4);
    fs.readSync(fd, hdr, 0, 4, 0);
    fs.closeSync(fd);
    if (hdr[0] !== 0x50 || hdr[1] !== 0x4b || hdr[2] !== 0x03 || hdr[3] !== 0x04) return null;
    return { path: cand, size: st.size };
  } catch { return null; }
};
const packFiles = o => {   // downloads/order-<id>.zip (personal pack) wins; then downloads/<product-id>.zip; then temporary shared default-pack.zip
  const one = path.join(DL, 'order-' + o.id + '.zip');
  if (fs.existsSync(one)) return [{ filename: 'indicator-pack.zip', path: one, size: fs.statSync(one).size }];
  const out = [];
  const def = defaultPackFile();
  for (const it of o.items) {
    const p = byAnyProductId(it.id); if (!p || !p.tradestation) continue;
    let matched = false;
    for (const n of [p.id, p.alias]) {
      const f = n && path.join(DL, n + '.zip');
      if (f && fs.existsSync(f)) { out.push({ filename: p.id + '.zip', path: f, size: fs.statSync(f).size }); matched = true; break; }
    }
    if (!matched && def) out.push({ filename: p.id + '.zip', path: def.path, size: def.size });
  }
  return out;
};
const packFilesAsync = async o => {
  if (!pg) return packFiles(o);
  const oneStored = await pg.getStoredFile('dl:order-' + o.id + '.zip');
  if (oneStored) return [{ filename: 'indicator-pack.zip', content: oneStored.data, size: oneStored.size }];
  const one = path.join(DL, 'order-' + o.id + '.zip');
  if (fs.existsSync(one)) return [{ filename: 'indicator-pack.zip', path: one, size: fs.statSync(one).size }];
  const out = [];
  let defStored = null;
  for (const it of o.items) {
    const p = byAnyProductId(it.id); if (!p || !p.tradestation) continue;
    let matched = false;
    for (const n of [p.id, p.alias].filter(Boolean)) {
      const row = await pg.getStoredFile('dl:' + n + '.zip');
      if (row) { out.push({ filename: p.id + '.zip', content: row.data, size: row.size }); matched = true; break; }
      const f = path.join(DL, n + '.zip');
      if (fs.existsSync(f)) { out.push({ filename: p.id + '.zip', path: f, size: fs.statSync(f).size }); matched = true; break; }
    }
    if (!matched) {
      if (defStored === null) defStored = (await pg.getStoredFile('dl:default-pack.zip')) || false;
      if (defStored) out.push({ filename: p.id + '.zip', content: defStored.data, size: defStored.size });
      else {
        const def = defaultPackFile();
        if (def) out.push({ filename: p.id + '.zip', path: def.path, size: def.size });
      }
    }
  }
  return out;
};
const emailUser = (email, fallbackName) => {
  const clean = String(email || '').trim();
  const found = clean && db.users.find(x => x.email && x.email.toLowerCase() === clean.toLowerCase());
  return found ? { name: found.name, email: found.email } : { name: fallbackName || (clean ? clean.split('@')[0] : 'there'), email: clean };
};
const orderUser = (o, fallbackName, overrideEmail) => {
  const byUid = o && o.userId ? db.users.find(x => x.id === o.userId) : null;
  const targetEmail = String(overrideEmail || (o && o.email) || (byUid && byUid.email) || '').trim();
  const base = byUid ? { name: byUid.name, email: targetEmail || byUid.email } : emailUser(targetEmail, (o && o.customer_name) || fallbackName);
  return { name: base.name || fallbackName || (o && o.customer_name) || 'there', email: targetEmail };
};
const registeredOrderUser = (o, fallbackName) => {
  const byUid = o && o.userId ? db.users.find(x => x.id === o.userId) : null;
  const regEmail = String((byUid && byUid.email) || (o && o.email) || '').trim();
  const baseName = (byUid && byUid.name) || (o && o.customer_name) || fallbackName || (regEmail ? regEmail.split('@')[0] : 'Customer');
  return { name: baseName, email: regEmail };
};
const shortDate = v => new Date(v || Date.now()).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtSubUtc = iso => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';
};
const buildSubEmailMeta = o => {
  const norm = subscriptionMod.normalizeOrderSubscriptions(o);
  const paidMs = o && o.paid_at ? Date.parse(o.paid_at) : NaN;
  const fromMs = norm.subscriptionFromDate ? Date.parse(norm.subscriptionFromDate) : NaN;
  const durParts = norm.items.map(it => {
    const d = Number(it.durationMonths || 1);
    const label = d === 1 ? '1 calendar month' : `${d} calendar months`;
    return norm.items.length > 1 ? `${it.name}: ${label}` : label;
  });
  const schedIso = norm.scheduledActivationAt || norm.subscriptionFromDate;
  const actIso = norm.activatedAt || norm.subscriptionFromDate || norm.scheduledActivationAt;
  return {
    paymentStatus: o && o.status === 'refunded' ? 'Refunded' : 'Successful',
    paymentDateTime: fmtSubUtc(o && (o.paid_at || o.created_at)),
    scheduledActivation: fmtSubUtc(schedIso),
    expectedActivation: fmtSubUtc(schedIso),
    activationDateTime: fmtSubUtc(actIso),
    subscriptionDuration: durParts.join(' · '),
    subscriptionFrom: fmtSubUtc(norm.subscriptionFromDate),
    subscriptionTo: fmtSubUtc(norm.subscriptionToDate),
    isRenewal: !Number.isNaN(paidMs) && !Number.isNaN(fromMs) && fromMs > paidMs + 1000,
    subscriptionItems: norm.items.map(it => {
      const d = Number(it.durationMonths || 1);
      return {
        name: it.name,
        quantity: it.quantity,
        durationMonths: d,
        durationLabel: d === 1 ? '1 calendar month' : `${d} calendar months`,
        expectedActivation: fmtSubUtc(it.scheduledActivationAt || it.subscriptionFromDate),
        subscriptionFrom: fmtSubUtc(it.subscriptionFromDate),
        subscriptionTo: fmtSubUtc(it.subscriptionToDate),
      };
    }),
  };
};
const activeBaseUrl = () => resolvePublicSiteUrl(process.env);
const orderLink = o => {
  const b = activeBaseUrl(o);
  if (!o || !o.session_id) return b + '/find-orders.html';
  return b + '/success.html?session_id=' + o.session_id;
};
const orderProductSummary = o => (o && o.items && o.items.length)
  ? o.items.map(i => (i.quantity > 1 ? `${i.name} × ${i.quantity}` : i.name) + (i.durationMonths ? ` (${i.durationMonths} mo${i.durationMonths > 1 ? 's' : ''})` : '')).join(', ')
  : 'Trader WorkStation Pack';

const orderMailChains = new Map();
function enqueueOrderMail(orderId, task) {
  const key = String(orderId || '0');
  const prev = orderMailChains.get(key) || Promise.resolve();
  const next = prev.catch(() => { }).then(() => task());
  orderMailChains.set(key, next);
  next.finally(() => { if (orderMailChains.get(key) === next) orderMailChains.delete(key); });
  return next;
}

async function sendPaymentCards(o, s) {
  if (!twsEmails || !o.email) return;
  const prodName = orderProductSummary(o);
  const firstOrder = !db.orders.some(x => x.id !== o.id && isPaidLike(x) && x.email && x.email.toLowerCase() === o.email.toLowerCase());
  let cardBrand = (s && s.customer_details && s.customer_details.card_brand) || o.card_brand || '';
  let cardLast4 = o.card_last4 || '';
  let receiptUrl = o.receipt_url || '';
  const ch = s && s.payment_intent && s.payment_intent.charges && s.payment_intent.charges.data && s.payment_intent.charges.data[0];
  if (ch) {
    cardBrand = (ch.payment_method_details && ch.payment_method_details.card && ch.payment_method_details.card.brand) || cardBrand;
    cardLast4 = (ch.payment_method_details && ch.payment_method_details.card && ch.payment_method_details.card.last4) || cardLast4;
    receiptUrl = ch.receipt_url || receiptUrl;
  } else if (o.payment_intent) {
    try {
      const pi = await stripe.paymentIntents.retrieve(o.payment_intent, { expand: ['latest_charge'] });
      const lc = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
      const card = lc && lc.payment_method_details && lc.payment_method_details.card;
      if (card) { cardBrand = card.brand || cardBrand; cardLast4 = card.last4 || cardLast4; }
      if (lc && lc.receipt_url) receiptUrl = lc.receipt_url;
    } catch { }
  }
  if (cardBrand) cardBrand = cardBrand.charAt(0).toUpperCase() + cardBrand.slice(1);
  if (cardBrand || cardLast4 || receiptUrl) {
    o.card_brand = cardBrand; o.card_last4 = cardLast4; o.receipt_url = receiptUrl;
    if (pg) { try { await pg.updateOrderFields(o.id, { card_brand: cardBrand, card_last4: cardLast4, receipt_url: receiptUrl }); } catch { } }
    else { try { save(); } catch { } }
  }
  const u = orderUser(o, s && s.customer_details && s.customer_details.name);
  const dateStr = shortDate();
  const licenseKeys = (o.licenses || []).map(l => ({ name: l.name, key: l.key }));
  const subMeta = buildSubEmailMeta(o);
  const ordMeta = Object.assign({ id: o.id, date: dateStr, product: prodName, amount: money(o.amount), orderStatus: subMeta.isRenewal ? 'Subscription Extended' : 'Confirmed', paymentStatus: 'Successful', hasActivationDelay: subscriptionMod.ACTIVATION_DELAY_HOURS > 0, needsCustomerId: false, orderUrl: orderLink(o), licenseKeys, transactionId: o.payment_intent || o.session_id || '', cardBrand, cardLast4, receiptUrl, isFirstOrder: firstOrder }, subMeta);
  await twsEmails.sendOrderPlaced(u, ordMeta).catch(() => { });
}

const tsHist = (o, what) => { if (o && o.ts) o.ts.history = (o.ts.history || []).concat({ at: now(), what }).slice(-30); };
const recordPackHist = (o, what) => {
  if (o && o.ts) tsHist(o, what);
  else if (o) o.pack_history = (o.pack_history || []).concat({ at: now(), what }).slice(-30);
};
async function persistPackState(o, fields) {
  if (o && o.ts) {
    if (pg) await pg.updateOrderFields(o.id, { ts: o.ts });
    else save();
    return;
  }
  if (pg) await pg.updateOrderFields(o.id, { extra_patch: fields });
  else save();
}
async function sendPack(o, resend) {
  const L = o.ts || o, to = L.delivery_email || o.email;
  if (!resend && L.pack_sent_at) return;
  if (!to) { L.pack_error = 'No email address on this order.'; await persistPackState(o, { pack_error: L.pack_error }); return; }
  const found = await packFilesAsync(o), size = found.reduce((n, f) => n + f.size, 0), link = orderLink(o);
  if (!found.length) {
    const why = 'No zip found. Put the pack in the downloads folder as <product-id>.zip (or order-' + o.id + '.zip for this customer only), then press Resend pack.';
    L.pack_error = why;
    recordPackHist(o, 'Pack not emailed: ' + why);
    await persistPackState(o, { pack_error: L.pack_error, pack_history: o.pack_history });
    alertAdmin('Pack missing: order #' + o.id, why + '\n\nCustomer: ' + o.email + '\nOrder page: ' + link + '\n');
    return;
  }
  // A zip over 20 MB cannot be attached, so the customer still gets the email with the download link.
  const files = size > MAXMAIL ? [] : found;
  if (!files.length) recordPackHist(o, 'Pack is over 20 MB, so the email carries a download link instead of an attachment');
  let delivered = false, errMsg = '';
  if (twsEmails) {
    try {
      const r = await twsEmails.sendPackSent(orderUser(o, '', to), Object.assign({
        id: o.id,
        product: orderProductSummary(o),
        deliveryDate: shortDate(),
        needsCustomerId: false,
        orderUrl: link,
        attachments: files,
        salt: resend ? String(Date.now()) : '',
      }, buildSubEmailMeta(o)));
      delivered = Boolean(r && r.sent && !(r.result && r.result.dryRun));
      if (!delivered) errMsg = r && r.reason === 'invalid_email' ? 'Invalid customer email.' : 'The email was not delivered.';
    } catch (e) { errMsg = String((e && e.message) || e || 'The email was not delivered.').slice(0, 200); }
  } else {
    const intro = 'Good news: your payment is confirmed and your pack is ready.';
    const text = intro + '\n\n' + (files.length ? 'Your pack is attached to this email as a zip file.\n\n' : '') + 'You can also download it any time from your order page:\n' + link + '\n';
    const rec = await mail(to, 'Your indicator pack is ready', text, undefined, files);
    delivered = !!rec.sent;
    if (!delivered) errMsg = rec.error || 'The email was not delivered.';
  }
  if (delivered) {
    L.pack_sent_at = now(); L.pack_error = ''; recordPackHist(o, 'Pack emailed with ZIP to ' + to);
  } else {
    L.pack_error = errMsg || 'The email was not delivered.';
    recordPackHist(o, 'Pack not emailed: ' + L.pack_error);
  }
  await persistPackState(o, { pack_sent_at: L.pack_sent_at || null, pack_error: L.pack_error || '', pack_history: o.pack_history });
}
// a refunded order must not leave an active indicator licence behind or activate later
const clearRefundedIndicatorSessions = o => {
  if (!o) return;
  const emailLow = String(o.email || '').trim().toLowerCase();
  const u = o.userId
    ? db.users.find(x => x.id === o.userId)
    : (emailLow ? db.users.find(x => x.email && x.email.toLowerCase() === emailLow) : null);
  if (!u) return;
  const itemIds = (Array.isArray(o.items) ? o.items : []).map(it => {
    const p = it && byAnyProductId(it.id);
    return subscriptionMod.resolveIndicatorIdentifier(p, it).toLowerCase();
  }).filter(Boolean);
  if (!itemIds.length) return;
  const stillActive = db.orders.some(other => {
    if (!other || other.id === o.id || (other.status !== 'paid' && other.status !== 'refund_requested')) return false;
    const sameUser = (o.userId && other.userId === o.userId) || (emailLow && other.email && other.email.toLowerCase() === emailLow);
    if (!sameUser) return false;
    return (Array.isArray(other.items) ? other.items : []).some(oit => {
      const op = oit && byAnyProductId(oit.id);
      const oidCode = subscriptionMod.resolveIndicatorIdentifier(op, oit).toLowerCase();
      return itemIds.includes(oidCode) && subscriptionMod.isSubscriptionActive(other.status, oit.subscriptionFromDate || other.subscriptionFromDate, oit.subscriptionToDate || other.subscriptionToDate);
    });
  });
  if (stillActive) return;
  if (pg && pg.clearIndicatorSessionsForUser) {
    pg.clearIndicatorSessionsForUser(u.id, itemIds).catch(() => { });
  } else if (Array.isArray(db.indicatorSessions)) {
    db.indicatorSessions = db.indicatorSessions.filter(s => !(s.userId === u.id && itemIds.includes(String(s.indicatorCode || '').toLowerCase())));
  }
};
const revokeOnRefund = o => {
  o.activatedAt = null;
  if (Array.isArray(o.items)) o.items.forEach(it => { if (it) it.activatedAt = null; });
  if (o.ts && o.ts.status !== 'revoked') { o.ts.status = 'revoked'; tsHist(o, 'Licence revoked: order refunded'); }
  clearRefundedIndicatorSessions(o);
};
async function sendSubscriptionPendingNotification(o, fallbackName) {
  if (!twsEmails || !twsEmails.sendSubscriptionPending || !o || !isPaidLike(o)) return;
  const u = registeredOrderUser(o, fallbackName);
  if (!u.email) return;
  const subMeta = buildSubEmailMeta(o);
  const meta = Object.assign({
    id: o.id,
    date: shortDate(o.paid_at || o.created_at),
    product: orderProductSummary(o),
    amount: money(o.amount),
    paymentStatus: 'Successful',
    orderUrl: orderLink(o),
    receiptUrl: o.receipt_url || '',
  }, subMeta);
  try {
    const r = await twsEmails.sendSubscriptionPending(u, meta);
    if (r && r.sent) {
      o.pending_email_sent_at = now();
      o.pending_email_error = '';
      o.pending_email_pending_retry = false;
      await persistPackState(o, { pending_email_sent_at: o.pending_email_sent_at, pending_email_error: '', pending_email_pending_retry: false });
    }
  } catch (e) {
    o.pending_email_error = String((e && e.message) || e || 'Subscription pending notification failed').slice(0, 200);
    o.pending_email_pending_retry = true;
    await persistPackState(o, { pending_email_error: o.pending_email_error, pending_email_pending_retry: true }).catch(() => { });
  }
}

async function sendSubscriptionActivatedNotification(o, fallbackName) {
  if (!twsEmails || !twsEmails.sendSubscriptionActivated || !o || !isPaidLike(o) || !o.activatedAt) return;
  const u = registeredOrderUser(o, fallbackName);
  if (!u.email) return;
  const subMeta = buildSubEmailMeta(o);
  const meta = Object.assign({
    id: o.id,
    date: shortDate(o.activatedAt || o.subscriptionFromDate || o.paid_at),
    product: orderProductSummary(o),
    amount: money(o.amount),
    orderUrl: orderLink(o),
  }, subMeta);
  try {
    const r = await twsEmails.sendSubscriptionActivated(u, meta);
    if (r && r.sent) {
      o.activated_email_sent_at = now();
      o.activated_email_error = '';
      o.activated_email_pending_retry = false;
      await persistPackState(o, { activated_email_sent_at: o.activated_email_sent_at, activated_email_error: '', activated_email_pending_retry: false });
    }
  } catch (e) {
    o.activated_email_error = String((e && e.message) || e || 'Subscription activated notification failed').slice(0, 200);
    o.activated_email_pending_retry = true;
    await persistPackState(o, { activated_email_error: o.activated_email_error, activated_email_pending_retry: true }).catch(() => { });
  }
}

let activationSweepPromise = null;
async function processDueActivations(nowInput = new Date()) {
  if (activationSweepPromise) return activationSweepPromise;
  activationSweepPromise = (async () => {
    const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
    const res = subscriptionMod.activateDueSubscriptions(ordersList, nowInput);
    let jsonChanged = false;
    for (const entry of res.activated) {
      const ord = entry.order;
      if (pg) {
        const updated = await pg.activateDueOrderAtomic(ord.id, {
          scheduledActivationAt: ord.scheduledActivationAt || null,
          activatedAt: ord.activatedAt || null,
          items: ord.items || [],
          subscriptionFromDate: ord.subscriptionFromDate || null,
          subscriptionToDate: ord.subscriptionToDate || null,
        });
        if (updated) Object.assign(ord, syncOrderCache(updated));
      } else {
        jsonChanged = true;
      }
      // Automatic 72-hour activation notification temporarily disabled by client decision;
      // manual sends from Admin > Invitations & Reminders remain available. Restore by setting ACTIVATION_DELAY_HOURS = 72.
      if (subscriptionMod.ACTIVATION_DELAY_HOURS > 0 && entry.newlyActivated && isPaidLike(ord) && ord.activatedAt) {
        enqueueOrderMail(ord.id, async () => { await sendSubscriptionActivatedNotification(ord).catch(() => { }); });
      }
      const L = ord.ts || ord;
      const shouldSendPack = entry.newlyActivated && !L.pack_sent_at && (ord.status === 'paid' || ord.status === 'refund_requested') &&
        Array.isArray(ord.items) && ord.items.some(i => (byAnyProductId(i.id) || {}).tradestation);
      if (shouldSendPack) {
        enqueueOrderMail(ord.id, async () => { await sendPack(ord).catch(() => { }); });
      }
    }
    if (subscriptionMod.ACTIVATION_DELAY_HOURS > 0) {
      for (const ord of ordersList) {
        if (!ord || !isPaidLike(ord)) continue;
        if (ord.pending_email_pending_retry && !ord.pending_email_sent_at && !ord.activatedAt) {
          enqueueOrderMail(ord.id, async () => { await sendSubscriptionPendingNotification(ord).catch(() => { }); });
        }
        if (ord.activated_email_pending_retry && !ord.activated_email_sent_at && ord.activatedAt) {
          enqueueOrderMail(ord.id, async () => { await sendSubscriptionActivatedNotification(ord).catch(() => { }); });
        }
      }
    }
    if (!pg && jsonChanged) save();
    return res;
  })().finally(() => { activationSweepPromise = null; });
  return activationSweepPromise;
}
async function markPaid(o, s, stripeEv) {
  if (!o) return;
  if (!pg && o.status !== 'pending' && o.status !== 'expired') return;
  const paidAt = o.paid_at || now();
  const paymentIntent = typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent && s.payment_intent.id) || o.payment_intent || null;
  const linkedUser = o.userId ? db.users.find(u => u.id === o.userId) : null;
  const email = (s.customer_details && s.customer_details.email) || s.customer_email || o.email || (linkedUser && linkedUser.email) || '';
  const customerName = s.customer_details && s.customer_details.name && !o.customer_name ? String(s.customer_details.name).slice(0, 100) : (o.customer_name || '');
  const licenses = [];
  for (const it of o.items) for (let i = 0; i < it.quantity; i++) licenses.push({ id: it.id, name: it.name, key: key16() });
  const tsInit = o.ts || null; // Customer ID verification removed for all new paid orders
  const allOrders = pg ? await pg.listOrders() : db.orders;
  const emailLow = String(email || '').trim().toLowerCase();
  const existingCustomerOrders = allOrders.filter(x => x.id !== o.id && isPaidLike(x) && ((o.userId && x.userId === o.userId) || (emailLow && x.email && x.email.toLowerCase() === emailLow)));
  const subInfo = subscriptionMod.buildOrderSubscriptions(o.items, paidAt, o, existingCustomerOrders);

  if (pg) {
    const res = await pg.markOrderPaidAtomic(o.id, {
      paidAt,
      paymentIntent,
      email,
      customerName,
      licenses,
      ts: tsInit,
      items: subInfo.items,
      scheduledActivationAt: subInfo.scheduledActivationAt,
      activatedAt: subInfo.activatedAt,
      subscriptionFromDate: subInfo.subscriptionFromDate,
      subscriptionToDate: subInfo.subscriptionToDate,
      code: o.code || '',
      stripeEventId: stripeEv && stripeEv.id ? String(stripeEv.id) : '',
      stripeEventType: stripeEv && stripeEv.type ? String(stripeEv.type) : '',
    });
    if (res.order) Object.assign(o, syncOrderCache(res.order));
    if (!res.updated) return;
    if (o.code) { const c = db.codes.find(x => x.code === o.code); if (c) c.used = (c.used || 0) + 1; }
  } else {
    o.status = 'paid'; o.paid_at = paidAt;
    o.payment_intent = paymentIntent;
    o.email = email;
    o.customer_name = customerName;
    o.items = subInfo.items;
    if (subInfo.scheduledActivationAt && !o.scheduledActivationAt) o.scheduledActivationAt = subInfo.scheduledActivationAt;
    if (subInfo.activatedAt !== undefined && o.activatedAt === undefined) o.activatedAt = subInfo.activatedAt;
    if (subInfo.subscriptionFromDate && !o.subscriptionFromDate) o.subscriptionFromDate = subInfo.subscriptionFromDate;
    if (subInfo.subscriptionToDate && !o.subscriptionToDate) o.subscriptionToDate = subInfo.subscriptionToDate;
    o.licenses = licenses;
    const c = o.code && db.codes.find(x => x.code === o.code); if (c) c.used = (c.used || 0) + 1;
    if (tsInit) o.ts = tsInit;
    save();
  }
  const subActiveNow = subscriptionMod.isSubscriptionActive(o.status, o.subscriptionFromDate || subInfo.subscriptionFromDate, o.subscriptionToDate || subInfo.subscriptionToDate, new Date());
  const shouldDeliverPackNow = subActiveNow && o.items.some(i => (byAnyProductId(i.id) || {}).tradestation);
  if (twsEmails) {
    enqueueOrderMail(o.id, async () => {
      await sendPaymentCards(o, s).catch(() => { });
      // Automatic 72-hour pending notification temporarily disabled by client decision;
      // new orders activate immediately and deliver TradeStation packs upon payment.
      if (subscriptionMod.ACTIVATION_DELAY_HOURS > 0 && !subActiveNow) {
        await sendSubscriptionPendingNotification(o, s && s.customer_details && s.customer_details.name).catch(() => { });
      } else if (shouldDeliverPackNow) {
        await sendPack(o).catch(() => { });
      }
    });
  } else if (o.email) {
    enqueueOrderMail(o.id, async () => {
      await mail(o.email, 'Your Trader WorkStation order', receipt(o)).catch(() => { });
      if (shouldDeliverPackNow) await sendPack(o).catch(() => { });
    });
  }
}
async function reconcile(o, stripeEv) {
  if (!o) return;
  if (pg) {
    const fresh = await pg.getOrderById(o.id);
    if (fresh) Object.assign(o, syncOrderCache(fresh));
  }
  if (o.status !== 'pending' && o.status !== 'expired') return;
  try {
    const s = await stripe.checkout.sessions.retrieve(o.session_id);
    if (s.payment_status === 'paid') await markPaid(o, s, stripeEv);
    else if (s.status === 'expired' && o.status === 'pending') {
      o.status = 'expired';
      if (pg) await pg.updateOrderFields(o.id, { status: 'expired' }); else save();
    }
  } catch (e) { console.error('reconcile failed:', e.message); }
}
const publicOrder = o => {
  const sub = subscriptionMod.normalizeOrderSubscriptions(o);
  return {
    id: o.id, status: o.status, email: o.email, customer_name: o.customer_name || '', items: sub.items, amount: o.amount, original_amount: o.original_amount != null ? o.original_amount : (o.amount + (o.discount || 0)), discount: o.discount || 0, code: o.code || '', token: isPaidLike(o) ? o.token : null,
    licenses: isPaidLike(o) ? o.licenses || [] : [], refundable: refundable(o), refund: refundPublic(o), refundUntil: o.paid_at ? refundUntil(o).toISOString() : null, ts: null, reviewed: db.reviews.some(r => r.order_id === o.id), placed_at: o.paid_at || o.created_at,
    created_at: o.created_at || null,
    paid_at: o.paid_at || null,
    scheduledActivationAt: sub.scheduledActivationAt,
    activatedAt: sub.activatedAt,
    subscriptionFromDate: sub.subscriptionFromDate,
    subscriptionToDate: sub.subscriptionToDate,
    subscriptionStatus: sub.subscriptionStatus,
    subscriptionActive: sub.subscriptionActive,
  };
};

// ---- cart, prices, discount codes ----
function cartItems(items) {
  if (!Array.isArray(items) || !items.length) return { error: 'Your cart is empty.' };
  const saved = [];
  for (const it of items) {
    const p = it && byId(it.id), q = it && it.quantity;
    const hasDur = it && it.durationMonths !== undefined && it.durationMonths !== null;
    const d = hasDur ? Number(it.durationMonths) : null;
    if (!p || !Number.isInteger(q) || q < 1 || q > 10 || saved.some(s => s.id === p.id)) return { error: 'Invalid item in cart.' };
    if (hasDur && (!Number.isInteger(d) || d < 1 || d > 12)) return { error: 'Invalid subscription duration (choose 1 to 12 months).' };
    saved.push(hasDur
      ? { id: p.id, name: p.name, quantity: q, durationMonths: d, _explicitDuration: true }
      : { id: p.id, name: p.name, quantity: q });
  }
  return { saved };
}
function parseDateBound(raw, endOfDay) {
  const s = String(raw || '').trim();
  if (!s) return { value: null };
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? (s + (endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z')) : s;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { error: 'Invalid date value: ' + s };
  return { value: d.toISOString() };
}
function discountStatus(c, refDate = new Date()) {
  if (!c || !c.active) return 'off';
  if (c.starts_at && new Date(c.starts_at) > refDate) return 'scheduled';
  if (c.expires_at && new Date(c.expires_at) <= refDate) return 'expired';
  if (c.max_uses && (c.used || 0) >= c.max_uses) return 'used_up';
  return 'active';
}
function getActiveGlobalDiscount(refDate = new Date()) {
  const matches = (db.codes || []).filter(c => discountStatus(c, refDate) === 'active');
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0];
  return matches.slice().sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')))[0];
}
function publicDiscountView(refDate = new Date()) {
  const d = getActiveGlobalDiscount(refDate);
  return d ? { code: d.code, percent: d.percent, startsAt: d.starts_at || null, expiresAt: d.expires_at || null } : null;
}
async function deactivateOtherDiscounts(keepCode) {
  let changed = false;
  for (const c of (db.codes || [])) {
    if (c.code !== keepCode && c.active) {
      c.active = false;
      c.updated_at = now();
      if (pg) await pg.upsertCode(c);
      changed = true;
    }
  }
  if (changed && !pg) save();
}
function findCode(raw) {
  if (!raw) return {};
  const c = db.codes.find(x => x.code === String(raw).trim().toUpperCase());
  if (!c || !c.active) return { error: 'That discount is not valid.' };
  if (c.starts_at && new Date(c.starts_at) > new Date()) return { error: 'That discount has not started yet.' };
  if (c.expires_at && new Date(c.expires_at) <= new Date()) return { error: 'That discount has expired.' };
  if (c.max_uses && (c.used || 0) >= c.max_uses) return { error: 'That discount has been used up.' };
  return { code: c };
}
// Dollars-off per month (in cents) for longer plans. Keep the same table in public/rocket.js.
const PLAN_OFF_CENTS = { 6: 200, 12: 300 };
// Combo packs: a flat saving (max $5, once per order) when every product in the combo is in the cart.
// Only the biggest matching combo applies. Keep the same list in public/rocket.js.
const COMBOS = [
  { name: 'Starter Combo', ids: ['trader-psychology-discipline', 'risk-management-playbook'], off: 3 },
  { name: 'Chart Reader Combo', ids: ['technical-analysis-blueprint', 'order-flow-mastery'], off: 4 },
  { name: 'Active Trader Combo', ids: ['order-flow-mastery', 'scalping-day-trading', 'risk-management-playbook'], off: 5 },
];
const bestCombo = ids => COMBOS.filter(c => c.ids.every(id => ids.includes(id))).sort((a, b) => b.off - a.off)[0] || null;
const linePriceData = (p, amount) => Object.assign({ currency: 'usd', unit_amount: amount }, p.stripe_id ? { product: p.stripe_id } : { product_data: { name: p.name, description: String(p.stripe_description || p.description || p.tagline || '').slice(0, 500) } });
function priceCart(saved, code) {
  let subtotal = 0, total = 0; const lines = [];
  for (const s of saved) {
    const p = byId(s.id), base = Math.round(p.price * 100);
    const billingMonths = s._explicitDuration ? s.durationMonths : 1;
    const subMonths = s._explicitDuration ? s.durationMonths : Math.min(12, Math.max(1, s.quantity || 1));
    const pkgBase = Math.max(50, base - (PLAN_OFF_CENTS[billingMonths] || 0)) * billingMonths;
    const unit = code ? Math.max(50, Math.round(pkgBase * (100 - code.percent) / 100)) : pkgBase;
    const lineSub = pkgBase * s.quantity;
    const lineTot = unit * s.quantity;
    subtotal += lineSub; total += lineTot;
    s.unitMonthlyCents = base;
    s.unitPackageCents = unit;
    s.amountCents = lineTot;
    s.durationMonths = subMonths;
    delete s._explicitDuration;
    // Use the synced Stripe Price ID directly when single-month undiscounted without override; otherwise use calculated package price_data.
    const usePriceId = !code && p.price_id && priceOverride() == null && billingMonths === 1;
    lines.push(usePriceId ? { quantity: s.quantity, price: p.price_id } : { quantity: s.quantity, price_data: linePriceData(p, unit) });
  }
  const combo = bestCombo(saved.map(s => s.id));
  let comboOff = 0;
  if (combo) {
    // take the saving off one unit, preferring a single-licence line so no line has to be split
    const pick = saved.map((s, i) => i).filter(i => combo.ids.includes(saved[i].id))
      .sort((a, b) => (saved[a].quantity > 1) - (saved[b].quantity > 1) || saved[b].unitPackageCents - saved[a].unitPackageCents)[0];
    const s = saved[pick], p = byId(s.id);
    comboOff = Math.min(combo.off * 100, s.unitPackageCents - 50);
    const cut = { quantity: 1, price_data: linePriceData(p, s.unitPackageCents - comboOff) };
    if (s.quantity === 1) lines[pick] = cut;
    else { lines[pick] = { quantity: s.quantity - 1, price_data: linePriceData(p, s.unitPackageCents) }; lines.push(cut); }
    s.amountCents -= comboOff; total -= comboOff;
  }
  return { lines, subtotal, total, combo: comboOff ? { name: combo.name, off: comboOff } : null };
}

// ---- product catalogue: Stripe Products are the source of truth (name, description, price, image, archive) ----
// products.json is only the starting list and the safety net: if Stripe is unreachable or has nothing, the shop keeps working.
// Turn the whole thing off with STRIPE_CATALOG=off. Re-sync every CATALOG_SYNC_SECONDS (default 300), on Stripe webhooks, or from Admin > Stripe.
const catalogOn = () => !/^(off|0|false|no)$/i.test(String(process.env.STRIPE_CATALOG || '').trim());
const CATALOG_SEC = Math.max(30, +process.env.CATALOG_SYNC_SECONDS || 300);
const CATFILE = path.join(DATA, 'catalog.json');
const cat = { at: null, ok: null, error: '', errorFix: '', stripeCount: 0, issues: [], items: [], allItems: [], ms: 0 };
const hasFile = p => [p.id, p.alias].some(n => n && ['pdf', 'zip', 'xlsx'].some(ext => storedFileKeys.has('dl:' + n + '.' + ext) || fs.existsSync(path.join(DL, n + '.' + ext)))) || storedFileKeys.has('dl:default-pack.zip') || !!defaultPackFile();
function applySavedProductImages(list) {
  const map = (db.settings && db.settings.productImages) || {};
  (list || []).forEach(p => {
    if (!p || !p.id) return;
    if (map[p.id]) {
      p.image = map[p.id];
      if (Array.isArray(p.images)) p.images = [map[p.id]];
    } else if (!p.image) {
      p.image = catalog.PLACEHOLDER_IMG;
    }
  });
  return list;
}
function applyCatalog(list) {
  if (!db.settings.slugByStripe) db.settings.slugByStripe = {};
  if (!db.settings.productImages) db.settings.productImages = {};
  const cleanMap = {};
  Object.keys(db.settings.slugByStripe).forEach(k => {
    if (catalog.cleanSlug(db.settings.slugByStripe[k])) cleanMap[k] = db.settings.slugByStripe[k];
  });
  db.settings.slugByStripe = cleanMap;
  const r = catalog.build(baseProducts, list, db.settings.slugByStripe, db.settings.productImages);
  if (Object.keys(r.slugAdds).length) {
    Object.assign(db.settings.slugByStripe, r.slugAdds);
    if (pg) pg.putAppState('settings', db.settings).catch(() => { });
    else save();
  }
  if (!r.products.length) {
    if (r.allProducts && r.allProducts.length) {
      catalogProducts.length = 0; r.allProducts.forEach(p => catalogProducts.push(p));
      applyPriceOverride(catalogProducts);
      applySavedProductImages(catalogProducts);
      cat.allItems = applyPriceOverride((r.allItems || []).map(i => Object.assign({}, i, { file: hasFile(i) })));
    }
    cat.issues = r.issues.concat([{ level: 'warn', product: '', text: 'Stripe would leave the shop empty, so the previous product list was kept.' }]);
    return false;
  }
  products.length = 0; r.products.forEach(p => products.push(p));
  applyPriceOverride(products);
  applySavedProductImages(products);
  catalogProducts.length = 0; (r.allProducts || r.products).forEach(p => catalogProducts.push(p));
  applyPriceOverride(catalogProducts);
  applySavedProductImages(catalogProducts);
  cat.items = applyPriceOverride(r.items.map(i => Object.assign({}, i, { file: hasFile(i) })));
  cat.allItems = applyPriceOverride((r.allItems || []).map(i => Object.assign({}, i, { file: hasFile(i) })));
  cat.issues = r.issues; cat.stripeCount = list.length;
  return true;
}
async function fetchStripeProducts() {
  const out = []; let after = '';
  for (let i = 0; i < 10; i++) {
    const page = await stripe.products.list(Object.assign({ limit: 100, expand: ['data.default_price'] }, after ? { starting_after: after } : {}));
    (page.data || []).forEach(sp => out.push(catalog.slim(sp)));
    if (!page.has_more || !(page.data || []).length) break; after = page.data[page.data.length - 1].id;
  }
  return out;
}
let catBusy = null;
function refreshCatalog() {
  if (!catalogOn()) return Promise.resolve(cat);
  if (catBusy) return catBusy;
  const t0 = Date.now();
  catBusy = (async () => {
    try {
      const list = await fetchStripeProducts();
      applyCatalog(list); cat.ok = true; cat.error = ''; cat.errorFix = ''; cat.at = now();
      if (pg) { try { await pg.putAppState('catalog_cache', { at: cat.at, list }); } catch { } }
      else { try { fs.writeFileSync(CATFILE + '.tmp', JSON.stringify({ at: cat.at, list })); fs.renameSync(CATFILE + '.tmp', CATFILE); } catch { } }
    } catch (e) { const hh = sh.hint(e); cat.ok = false; cat.error = hh.say; cat.errorFix = hh.fix; console.error('product sync failed: ' + String(e.message).slice(0, 200)); }
    cat.ms = Date.now() - t0; catBusy = null; return cat;
  })();
  return catBusy;
}
if (!pg && catalogOn()) { try { const c = JSON.parse(fs.readFileSync(CATFILE, 'utf8')); if (Array.isArray(c.list)) { applyCatalog(c.list); cat.at = c.at; } } catch { } } // last known Stripe data, so a restart never shows stale products.json prices
applySavedProductImages(products);
applySavedProductImages(catalogProducts);
const absImg = (b, i) => /^https?:\/\//.test(i) ? i : b + i;

const app = express();
app.set('trust proxy', 1);

// ---- optional Stripe webhook (raw body, before express.json) ----
app.post('/api/webhook', express.raw({ type: '*/*' }), async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(404).json({ error: 'Not enabled' });
  let ev;
  try { ev = stripe.webhooks.constructEvent(req.body, req.get('stripe-signature'), secret); } catch { return res.status(400).json({ error: 'Bad signature' }); }
  const t = ev.type, obj = ev.data.object;
  try {
    if (t === 'checkout.session.completed' || t === 'checkout.session.async_payment_succeeded') {
      const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
      const o = ordersList.find(x => x.session_id === obj.id || (obj.client_reference_id && x.id === Number(obj.client_reference_id)));
      if (o && obj.payment_status === 'paid') await markPaid(o, obj, ev);
    } else if (t === 'checkout.session.expired') {
      const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
      const o = ordersList.find(x => x.session_id === obj.id || (obj.client_reference_id && x.id === Number(obj.client_reference_id)));
      if (o && o.status === 'pending') {
        if (pg) {
          await pg.claimStripeEventAndRun(ev.id, t, async (c) => {
            const updated = await pg.updateOrderFields(o.id, { status: 'expired' }, c);
            if (updated) Object.assign(o, syncOrderCache(updated));
            return { updated: true };
          });
        } else {
          o.status = 'expired'; save();
        }
      }
    } else if (t === 'payment_intent.succeeded') {
      const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
      const o = ordersList.find(x => x.payment_intent === obj.id || (obj.metadata && obj.metadata.tws_order_id && x.id === Number(obj.metadata.tws_order_id)));
      if (o && (o.status === 'pending' || o.status === 'expired')) await reconcile(o, ev);
    } else if (t === 'payment_intent.payment_failed') {
      const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
      const o = ordersList.find(x => x.payment_intent === obj.id || (obj.metadata && obj.metadata.tws_order_id && x.id === Number(obj.metadata.tws_order_id)));
      const reason = (obj.last_payment_error && obj.last_payment_error.message) || 'Payment failed';
      console.warn('[webhook] payment_intent.payment_failed:', obj.id, reason);
      if (o && o.status === 'pending') {
        const cleanReason = String(reason).slice(0, 300);
        let sendNotice = true;
        if (pg) {
          const out = await pg.claimStripeEventAndRun(ev.id, t, async (c) => {
            const updated = await pg.updateOrderFields(o.id, { last_payment_error: cleanReason }, c);
            if (updated) Object.assign(o, syncOrderCache(updated));
            return { updated: true };
          });
          sendNotice = !out.duplicateEvent;
        } else {
          o.last_payment_error = cleanReason; save();
        }
        if (sendNotice && twsEmails && o.email) twsEmails.sendPaymentFailed(orderUser(o), { id: o.id, product: orderProductSummary(o), reason: String(reason).slice(0, 200), orderUrl: orderLink(o), attempt: obj.id }).catch(() => { });
      }
    } else if (t === 'charge.refunded' && obj.refunded && obj.amount_refunded > 0) {
      const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
      const o = ordersList.find(x => x.payment_intent === obj.payment_intent || (obj.metadata && obj.metadata.tws_order_id && x.id === Number(obj.metadata.tws_order_id)));
      if (o && o.status !== 'refunded') {
        const card = obj.payment_method_details && obj.payment_method_details.card;
        if (card && !o.card_last4) { o.card_brand = (card.brand || '').replace(/^./, c => c.toUpperCase()); o.card_last4 = card.last4 || ''; }
        o.status = 'refunded'; revokeOnRefund(o);
        let sendNotice = true;
        if (pg) {
          const out = await pg.claimStripeEventAndRun(ev.id, t, async (c) => {
            const updated = await pg.updateOrderFields(o.id, {
              status: 'refunded', card_brand: o.card_brand || '', card_last4: o.card_last4 || '', ts: o.ts || null,
              activatedAt: null, items: o.items || [],
            }, c);
            if (updated) Object.assign(o, syncOrderCache(updated));
            return { updated: true };
          });
          sendNotice = !out.duplicateEvent;
        } else {
          save();
        }
        if (sendNotice) {
          const u = orderUser(o);
          const refId = (obj.refunds && obj.refunds.data && obj.refunds.data[0] && obj.refunds.data[0].id) || o.refund_id || obj.id || '';
          if (twsEmails && u.email) twsEmails.sendRefundIssued(u, { id: o.id, product: orderProductSummary(o), amount: money(o.amount), cardBrand: o.card_brand || '', cardLast4: o.card_last4 || '', refundDate: shortDate(), refundReference: refId, orderUrl: orderLink(o) }).catch(() => { });
          else if (u.email) mail(u.email, 'Your refund', 'Your order was refunded in full. It can take a few days to show on your statement.\n').catch(() => { });
        }
      }
    } else if (/^(product|price)\.(created|updated|deleted)$/.test(t)) { refreshCatalog(); } // a change made in the Stripe Dashboard shows on the site within seconds
    res.json({ received: true });
  } catch (e) {
    console.error('[webhook] handler failed:', e && e.message ? e.message : e);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// The refund form can carry a PDF proof (up to 5 MB), so only that route gets a bigger limit.
app.use((req, res, next) => (req.path === '/api/refund' ? next() : express.json({ limit: '50kb' })(req, res, next)));
app.use((req, res, next) => (req.path === '/api/webhook' || req.path === '/api/refund' ? next() : express.urlencoded({ extended: false, limit: '50kb' })(req, res, next)));
const err = (res, code, msg) => res.status(code).json({ error: msg });

// ---- public API ----
app.get('/healthz', async (req, res) => {
  try {
    const status = await dbMod.healthCheck();
    res.json(status);
  } catch (e) {
    res.status(503).json({ ok: false, mode: 'postgres', error: 'Database unavailable' });
  }
});
app.get('/api/config', (req, res) => res.json({ refundDays: REFUND_DAYS, activeDiscount: publicDiscountView() }));
app.get('/api/discount/active', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const d = publicDiscountView();
  res.json({ active: !!d, discount: d });
});
app.get('/api/products', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (pg && !(db.codes && db.codes.length)) { try { await pg.hydrateDb(db); } catch { } }
  const d = getActiveGlobalDiscount();
  res.json(products.map(p => {
    const q = Object.assign({}, p);
    delete q.stripe_id; delete q.price_id; delete q.stripe_description;
    const orig = Number(q.price || 0);
    const discPct = d ? Number(d.percent || 0) : 0;
    const discPrice = d ? Math.max(0.5, Math.round(orig * (100 - discPct)) / 100) : orig;
    q.originalPrice = orig;
    q.discountPercent = discPct;
    q.discountCode = d ? d.code : '';
    q.discountedPrice = discPrice;
    q.isSale = discPct > 0;
    return q;
  }));
});
const postCard = p => ({ slug: p.slug, title: p.title, category: p.category, excerpt: p.excerpt, image: p.image || catalog.PLACEHOLDER_IMG, date: p.date, readMin: p.readMin });
app.get('/api/posts', (req, res) => res.json(db.posts.filter(p => p.published).sort((a, b) => b.date.localeCompare(a.date)).map(postCard)));
app.get('/api/posts/:slug', (req, res) => {
  const p = db.posts.find(x => x.slug === req.params.slug && x.published);
  p ? res.json(Object.assign(postCard(p), { body: p.body })) : err(res, 404, 'Not found');
});

app.post('/api/discount', (req, res) => {
  const ci = cartItems((req.body || {}).items); if (ci.error) return err(res, 400, ci.error);
  const activeDisc = getActiveGlobalDiscount();
  if (!activeDisc) return err(res, 400, 'No active global discount right now.');
  const pr = priceCart(ci.saved, activeDisc);
  res.json({ ok: true, code: activeDisc.code, percent: activeDisc.percent, subtotal: pr.subtotal, total: pr.total, combo: pr.combo });
});

app.post('/api/checkout', async (req, res) => {
  const ci = cartItems((req.body || {}).items); if (ci.error) return err(res, 400, ci.error);
  const activeDisc = getActiveGlobalDiscount();
  const pr = priceCart(ci.saved, activeDisc);
  try {
    const b = baseUrl(req);
    const me = await resolveCurrentUser(req);
    const oid = await nextId();
    const extras = sh.checkoutExtras(ci.saved.map(s => (byId(s.id) || {}).name));
    if (extras.payment_intent_data) extras.payment_intent_data.metadata = { tws_order_id: String(oid) };
    const session = await stripe.checkout.sessions.create(Object.assign({ mode: 'payment', line_items: pr.lines, client_reference_id: String(oid), metadata: { tws_order_id: String(oid) }, success_url: b + '/success.html?session_id={CHECKOUT_SESSION_ID}', cancel_url: b + '/cancel.html' }, extras, me ? { customer_email: me.email } : {}));
    lastCheckoutError = null;
    const ord = { id: oid, session_id: session.id, token: crypto.randomBytes(16).toString('hex'), payment_intent: null, email: me ? me.email : '', customer_name: me ? me.name : '', amount: pr.total, original_amount: pr.subtotal, status: 'pending', items: ci.saved, licenses: [], code: activeDisc ? activeDisc.code : '', discount: pr.subtotal - pr.total, discount_percent: activeDisc ? activeDisc.percent : 0, base: b, userId: me ? me.id : null, refund_reason: '', admin_note: '', created_at: now(), paid_at: null };
    if (pg) syncOrderCache(await pg.insertOrder(ord));
    else { db.orders.push(ord); save(); }
    res.json({ url: session.url });
  } catch (e) {
    const hh = sh.hint(e); lastCheckoutError = { at: now(), say: hh.say, fix: hh.fix, code: hh.code }; if (hh.code === 'other') refreshCatalog();
    console.error('checkout failed: ' + String(e.message).slice(0, 300) + '\n   -> ' + hh.say + ' ' + hh.fix);
    err(res, 500, 'Payment could not be started. Please try again in a minute, or contact us if it keeps happening.');
  }
});

// ---- refunds: customer application, owner verify/revoke, and the emails for each step ----
const PROOF_DIR = path.join(DATA, 'refund-proofs'), PROOF_MAX = 5 * 1024 * 1024;
const refundPublic = o => {
  const r = o.refund_request;
  if (!r && o.status !== 'refund_requested') return null;
  const status = o.status === 'refunded' ? 'verified' : o.status === 'refund_requested' && !(r && r.decision === 'verified') ? 'requested' : (r && r.decision) || 'requested';
  return { status, requested_at: r ? r.requested_at : null, decided_at: r ? r.decided_at || null : null, note: r && r.decision === 'revoked' ? r.decision_note || '' : '' };
};
// kind: applied | verified | revoked. The customer always gets it; the zip address too when it is a different email.
const refundMail = (o, kind, extra) => {
  if (!twsEmails) return;
  const r = o.refund_request || {};
  const base = { id: o.id, product: orderProductSummary(o), amount: money(o.amount), cardBrand: o.card_brand || '', cardLast4: o.card_last4 || '', orderUrl: orderLink(o) };
  const copy = r.delivery_email && r.delivery_email !== String(o.email || '').toLowerCase() ? [{ to: r.delivery_email, tag: ':zip' }] : [];
  [{ to: o.email, tag: '' }].concat(copy).forEach(rc => {
    if (!rc.to) return;
    const u = orderUser(o, '', rc.to), tag = rc.tag;
    if (kind === 'applied') twsEmails.sendRefundVerified(u, Object.assign({}, base, { requestDate: shortDate(r.requested_at), refundStatus: 'Refund Request Received', requestId: (r.requested_at || '') + tag })).catch(() => { });
    else if (kind === 'verified') twsEmails.sendRefundIssued(u, Object.assign({}, base, { refundDate: shortDate(), refundReference: (extra && extra.ref) || o.refund_id || '', requestId: tag })).catch(() => { });
    else if (kind === 'revoked') twsEmails.sendRefundNotVerified(u, Object.assign({}, base, { requestDate: shortDate(r.requested_at), decisionDate: shortDate(r.decided_at), note: (extra && extra.note) || '', requestId: (r.decided_at || '') + tag })).catch(() => { });
  });
};

app.get('/api/order', async (req, res, next) => {
  try {
    await processDueActivations();
    const o = pg ? syncOrderCache(await pg.getOrderBySession(req.query.session_id)) : db.orders.find(x => x.session_id === req.query.session_id);
    if (!o) return err(res, 404, 'Order not found');
    await reconcile(o); res.json(publicOrder(o));
  } catch (e) { next(e); }
});

app.get('/download/:token/:id', async (req, res, next) => {
  try {
    await processDueActivations();
    const o = pg ? syncOrderCache(await pg.getOrderByToken(req.params.token)) : db.orders.find(x => x.token === req.params.token);
    if (!o || !isPaidLike(o)) return res.status(403).send('Download not available.');
    const p = byAnyProductIdOrAlias(req.params.id);
    if (!p || !o.items.some(i => i.id === p.id)) return res.status(404).send('Not found.');
    const orderItem = o.items.find(i => i.id === p.id);
    const itemSubFrom = (orderItem && orderItem.subscriptionFromDate) || o.subscriptionFromDate || null;
    const itemSubTo = (orderItem && orderItem.subscriptionToDate) || o.subscriptionToDate || null;
    const subOk = !itemSubTo || subscriptionMod.isSubscriptionActive(o.status, itemSubFrom, itemSubTo);
    const subStatus = subscriptionMod.getSubscriptionStatus(o.status, itemSubFrom, itemSubTo);
    const isQueuedRenewal = !subOk && isPaidLike(o) && itemSubTo && Date.now() < Date.parse(itemSubTo) &&
      (pg ? await pg.listOrders() : db.orders).some(prev => prev.id !== o.id && isPaidLike(prev) &&
        ((o.userId && prev.userId === o.userId) || (o.email && prev.email && prev.email.toLowerCase() === o.email.toLowerCase())) &&
        Array.isArray(prev.items) && prev.items.some(pi => pi.id === p.id && subscriptionMod.isSubscriptionActive(prev.status, pi.subscriptionFromDate || prev.subscriptionFromDate, pi.subscriptionToDate || prev.subscriptionToDate)));
    if (itemSubTo && !subOk && !isQueuedRenewal) {
      if (subStatus === 'pending') {
        // 72-hour waiting period wording commented out per client decision (kept only for legacy scheduled orders):
        // return res.status(403).send('Your subscription for "' + p.name + '" is pending activation until ' + new Date(itemSubFrom).toUTCString() + ' (72-hour waiting period).');
        return res.status(403).send('Your subscription for "' + p.name + '" is pending activation until ' + new Date(itemSubFrom).toUTCString() + '.');
      }
      return res.status(403).send('Your subscription for "' + p.name + '" has expired.');
    }
    const markDownloaded = async () => {
      let changed = false;
      if (p.tradestation && o.ts && !o.ts.downloaded_at) { o.ts.downloaded_at = now(); tsHist(o, 'Customer downloaded'); changed = true; }
      if (!o.downloaded_at) {
        o.downloaded_at = now(); changed = true;
        if (twsEmails && o.email) {
          const isFirst = !db.orders.some(x => x.id !== o.id && isPaidLike(x) && x.email && x.email.toLowerCase() === o.email.toLowerCase());
          enqueueOrderMail(o.id, () => twsEmails.sendOrderCompleted(orderUser(o), { id: o.id, product: orderProductSummary(o), downloadDate: shortDate(), isFirstOrder: isFirst, orderUrl: orderLink(o) }).catch(() => { }));
        }
      }
      if (changed) {
        if (pg) { try { syncOrderCache(await pg.updateOrderFields(o.id, { downloaded_at: o.downloaded_at, ts: o.ts || null })); } catch { } }
        else save();
      }
    };
    const sendStored = async (row, downloadName) => {
      res.attachment(downloadName);
      if (row.mime) res.type(row.mime);
      res.send(row.data);
      await markDownloaded();
    };
    if (p.tradestation) {
      if (pg) {
        const mineStored = await pg.getStoredFile('dl:order-' + o.id + '.zip');
        if (mineStored) return await sendStored(mineStored, p.id + '.zip');
      }
      const mine = path.join(DL, 'order-' + o.id + '.zip');
      if (fs.existsSync(mine)) return res.download(mine, p.id + '.zip', e => { if (!e) markDownloaded(); });
    }
    for (const n of [p.id, p.alias]) for (const ext of ['pdf', 'zip', 'xlsx']) {
      if (n && pg) {
        const stored = await pg.getStoredFile('dl:' + n + '.' + ext);
        if (stored) return await sendStored(stored, p.id + '.' + ext);
      }
      const f = path.join(DL, n + '.' + ext);
      if (n && fs.existsSync(f)) return res.download(f, p.id + '.' + ext, e => { if (!e) markDownloaded(); });
    }
    if (pg) {
      const defStored = await pg.getStoredFile('dl:default-pack.zip');
      if (defStored) return await sendStored(defStored, p.id + '.zip');
    }
    const def = defaultPackFile();
    if (def) return res.download(def.path, p.id + '.zip', e => { if (!e) markDownloaded(); });
    res.attachment(p.id + '-readme.txt').type('text/plain').send('The file for "' + p.name + '" has not been uploaded yet. Please contact support and quote your order link.\n');
  } catch (e) { next(e); }
});

// Customer ID submission workflow removed: subscriptions activate automatically on Stripe payment confirmation.

// ---- reviews: only paying customers can write one, one per order; the owner can hide any review ----
app.get('/api/reviews', (req, res) => {
  const list = db.reviews.filter(r => !r.hidden), dist = [0, 0, 0, 0, 0]; list.forEach(r => dist[r.rating - 1]++);
  res.json({
    count: list.length, average: list.length ? Math.round(list.reduce((n, r) => n + r.rating, 0) / list.length * 10) / 10 : 0, dist,
    items: list.slice().reverse().slice(0, 100).map(r => ({ name: r.name, rating: r.rating, text: r.text, date: r.created_at, product: r.product }))
  });
});
app.post('/api/reviews', async (req, res, next) => {
  try {
    const b = req.body || {};
    const o = pg ? syncOrderCache(await pg.getOrderBySession(b.session_id)) : db.orders.find(x => x.session_id === b.session_id);
    if (!o || !isPaidLike(o)) return err(res, 404, 'We could not find a paid order for this review.');
    if (limited('rv:' + req.ip, 10)) return err(res, 429, 'Too many tries. Please try again later.');
    const rating = +b.rating; if (!Number.isInteger(rating) || rating < 1 || rating > 5) return err(res, 400, 'Please choose 1 to 5 stars.');
    if (db.reviews.some(r => r.order_id === o.id)) return err(res, 400, 'You already reviewed this order. Thank you!');
    const rv = { id: await nextId(), order_id: o.id, name: String(b.name || '').trim().slice(0, 40) || 'Verified buyer', rating, text: String(b.text || '').trim().slice(0, 600), product: o.items.map(i => i.name).join(', ').slice(0, 120), hidden: false, created_at: now() };
    if (pg) await pg.insertReview(rv);
    db.reviews.push(rv); save(); res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/refund', express.json({ limit: '8mb' }), async (req, res, next) => {
  try {
    const b = req.body || {};
    const o = pg ? syncOrderCache(await pg.getOrderBySession(b.session_id)) : db.orders.find(x => x.session_id === b.session_id);
    if (!o) return err(res, 404, 'Order not found');
    if (!refundable(o)) return err(res, 400, 'Refunds are possible within ' + REFUND_DAYS + ' days of payment.');
    const reason = String(b.reason || '').trim().slice(0, 500);
    if (!reason) return err(res, 400, 'Please tell us why you want a refund.');
    const payDate = String(b.payment_date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate) || isNaN(Date.parse(payDate)) || payDate > new Date().toISOString().slice(0, 10)) return err(res, 400, 'Please enter the date you paid for this order (not in the future).');
    const delivery = String(b.delivery_email || '').trim().toLowerCase();
    if (delivery && !validEmail(delivery)) return err(res, 400, 'Please enter a valid email address for the refund zip file.');
    let proof = null;
    const raw = String(b.proof_pdf || '').replace(/^data:application\/pdf;base64,/, '');
    if (raw) {
      const buf = Buffer.from(raw, 'base64');
      if (buf.length > PROOF_MAX) return err(res, 400, 'The PDF is larger than 5 MB. Please upload a smaller file.');
      if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return err(res, 400, 'Please upload a PDF file.');
      const file = o.id + '-' + crypto.randomBytes(8).toString('hex') + '.pdf';
      if (pg) {
        await pg.putStoredFile({ storageKey: 'proof:' + file, category: 'refund_proof', filename: file, mime: 'application/pdf', data: buf });
        storedFileKeys.add('proof:' + file);
      } else {
        fs.mkdirSync(PROOF_DIR, { recursive: true });
        fs.writeFileSync(path.join(PROOF_DIR, file), buf);
      }
      proof = { file, name: String(b.proof_name || 'proof.pdf').replace(/[^\w.\- ]/g, '').slice(0, 80) || 'proof.pdf', size: buf.length, uploaded_at: now() };
    }
    o.refund_request = { requested_at: now(), reason, delivery_email: delivery && delivery !== String(o.email || '').toLowerCase() ? delivery : '', payment_date: payDate, proof, decision: '', decided_at: null, decision_note: '' };
    o.refund_reason = reason;
    o.status = 'refund_requested';
    if (pg) syncOrderCache(await pg.updateOrderFields(o.id, { status: 'refund_requested', refund_reason: reason, refund_request: o.refund_request }));
    else save();
    refundMail(o, 'applied');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const hits = new Map();
const limited = (key, max) => { const t = Date.now(), l = (hits.get(key) || []).filter(x => t - x < 36e5); if (l.length >= max) return true; l.push(t); hits.set(key, l); return false; };
const validEmail = e => e.length <= 200 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// ---- live sessions: the owner sets the date and time in the admin ----
const sessStart = x => x.start || x.startsAt || '';
const sessEnd = x => new Date(new Date(sessStart(x) || 0).getTime() + (x.durationMin || 60) * 6e4);
const regsOf = x => db.inbox.filter(m => m.kind === 'live' && m.sessionId === x.id);
const activeSession = () => db.sessions.filter(x => !x.cancelled && sessStart(x) && sessEnd(x) > new Date()).sort((a, b) => sessStart(a).localeCompare(sessStart(b)))[0] || null;
const validTz = tz => { try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; } };
const { formatDualSessionTimes } = require('./tws-emails/reminders');
const whenParts = x => formatDualSessionTimes(sessStart(x));
const whenText = x => whenParts(x).inline;
const spotsLeft = x => x.capacity ? Math.max(0, x.capacity - regsOf(x).length) : null;
const sessOpen = x => !!x && x.open !== false && (spotsLeft(x) === null || spotsLeft(x) > 0);
const liveText = () => {
  const x = activeSession();
  if (!x) return 'No live session is scheduled right now. Leave your details with the Reserve my spot form on the home page (/#live) and we email you when the next one is set.';
  return `The next live session is "${x.title}" on ${whenText(x)} (about ${x.durationMin || 60} minutes).${x.description ? ' ' + x.description : ''} ${sessOpen(x) ? 'Register with the Reserve my spot form on the home page (/#live); we email the link before it starts.' : 'Registration for this session is closed or full.'}`;
};
app.get('/api/live', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const x = activeSession(); if (!x) return res.json({ state: 'none' });
  res.json({ state: new Date() >= new Date(x.start) ? 'live' : 'scheduled', session: { title: x.title, start: x.start, end: sessEnd(x).toISOString(), tz: x.tz, when: whenText(x), description: x.description || '', capacity: x.capacity || null, spotsLeft: spotsLeft(x), open: sessOpen(x) } });
});

const SUPPORT_NOTIFICATION_EMAIL = () => String(process.env.SUPPORT_NOTIFICATION_EMAIL || 'nvallinger@traderworkstation.com').trim();
const supportNotifyLocks = new Set();
async function sendSupportNotification(msgRec) {
  if (!msgRec || msgRec.kind !== 'contact') return { skipped: true };
  if (msgRec.notificationStatus === 'sent') return { ok: true, alreadySent: true, message: msgRec };
  if (supportNotifyLocks.has(msgRec.id)) return { ok: true, inFlight: true, message: msgRec };
  supportNotifyLocks.add(msgRec.id);
  try {
    const recipient = msgRec.notificationRecipient || SUPPORT_NOTIFICATION_EMAIL();
    const refId = msgRec.referenceId || ('SUP-' + String(msgRec.id).padStart(5, '0'));
    const category = msgRec.subject || msgRec.category || 'General Support';
    const submittedIso = msgRec.created_at || now();
    const submittedUtc = new Date(submittedIso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }) + ' UTC';
    const submittedCt = new Date(submittedIso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Chicago', timeZoneName: 'short' });
    const subjectLine = 'New Support Request – Trader WorkStation';
    const textBody = [
      'New Support Request – Trader WorkStation',
      '',
      'Reference ID: ' + refId,
      'Visitor Name: ' + (msgRec.name || ''),
      'Visitor Email: ' + (msgRec.email || ''),
      'Subject / Category: ' + category,
      'Submitted: ' + submittedUtc + ' (' + submittedCt + ')',
      '',
      'Message:',
      msgRec.message || '',
      '',
      '---',
      'Reply directly to the visitor at: ' + (msgRec.email || ''),
    ].join('\n');
    const htmlBody = [
      '<div style="font-family:Arial,Helvetica,sans-serif;max-width:620px;margin:0 auto;color:#0f172a;background:#f8fafc;padding:24px;border-radius:12px;border:1px solid #e2e8f0">',
      '<h2 style="margin:0 0 12px;color:#1e1b4b">New Support Request – Trader WorkStation</h2>',
      '<p style="margin:0 0 16px;font-size:14px;color:#475569">A visitor submitted a new support enquiry on the website.</p>',
      '<table style="width:100%;border-collapse:collapse;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:16px">',
      '<tr><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700;width:160px;color:#475569">Reference ID</td><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700">' + esc(refId) + '</td></tr>',
      '<tr><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#475569">Full Name</td><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0">' + esc(msgRec.name || '') + '</td></tr>',
      '<tr><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#475569">Email Address</td><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0"><a href="mailto:' + esc(msgRec.email || '') + '">' + esc(msgRec.email || '') + '</a></td></tr>',
      '<tr><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-weight:700;color:#475569">Subject / Category</td><td style="padding:10px 12px;border-bottom:1px solid #e2e8f0">' + esc(category) + '</td></tr>',
      '<tr><td style="padding:10px 12px;font-weight:700;color:#475569">Submitted</td><td style="padding:10px 12px">' + esc(submittedUtc) + ' (' + esc(submittedCt) + ')</td></tr>',
      '</table>',
      '<div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;padding:14px"><div style="font-weight:700;color:#475569;margin-bottom:6px;font-size:13px">MESSAGE</div><div style="white-space:pre-wrap;line-height:1.55;font-size:14px">' + esc(msgRec.message || '') + '</div></div>',
      '</div>',
    ].join('');

    msgRec.referenceId = refId;
    msgRec.notificationRecipient = recipient;
    msgRec.notificationAttempts = Number(msgRec.notificationAttempts || 0) + 1;
    let mailRec = null;
    try {
      mailRec = await mail(recipient, subjectLine, textBody, htmlBody, undefined, { replyTo: msgRec.email });
    } catch (e) {
      mailRec = { sent: false, error: String((e && e.message) || e || 'Delivery failed').slice(0, 200) };
    }
    if (mailRec && mailRec.sent) {
      msgRec.notificationStatus = 'sent';
      msgRec.notificationSentAt = now();
      msgRec.notificationError = '';
    } else if (process.env.DRY_RUN === 'true') {
      msgRec.notificationStatus = 'pending';
      msgRec.notificationError = 'Dry run (email simulated)';
    } else {
      msgRec.notificationStatus = 'failed';
      msgRec.notificationError = (mailRec && mailRec.error) || 'Email delivery failed.';
    }
    if (pg) {
      await pg.updateInboxNotification(msgRec.id, {
        status: msgRec.notificationStatus,
        recipient: msgRec.notificationRecipient,
        sentAt: msgRec.notificationSentAt || null,
        error: msgRec.notificationError,
        attempts: msgRec.notificationAttempts,
      }).catch(() => { });
    } else {
      save();
    }
    return { ok: msgRec.notificationStatus === 'sent', message: msgRec };
  } finally {
    supportNotifyLocks.delete(msgRec.id);
  }
}

app.post('/api/inbox', async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.website) return res.json({ ok: true }); // honeypot
    if (limited('in:' + req.ip, 5)) return err(res, 429, 'Too many messages. Please try again later.');
    const name = String(b.name || '').trim(), email = String(b.email || '').trim(), message = String(b.message || '').trim();
    const subject = String(b.subject || b.category || '').trim().slice(0, 150);
    const requestKey = String(b.requestId || '').trim().slice(0, 120);
    if (!['live', 'contact'].includes(b.kind) || !name || name.length > 100 || !validEmail(email) || !message || message.length > 2000) return err(res, 400, 'Please fill in every field with a valid email address.');
    if (b.kind === 'contact' && requestKey) {
      if (pg) await pg.hydrateDb(db);
      const existing = db.inbox.find(m => m.kind === 'contact' && m.requestKey && m.requestKey === requestKey);
      if (existing) {
        return res.json({ ok: true, referenceId: existing.referenceId || ('SUP-' + String(existing.id).padStart(5, '0')), deduplicated: true });
      }
    }
    let sess = null;
    if (b.kind === 'live') {
      sess = activeSession();
      if (sess && regsOf(sess).some(m => m.email.toLowerCase() === email.toLowerCase())) return res.json({ ok: true }); // already registered
      if (sess && !sessOpen(sess)) return err(res, 400, spotsLeft(sess) === 0 ? 'Sorry, this session is full.' : 'Registration for this session is closed.');
    }
    const id = await nextId();
    const referenceId = 'SUP-' + String(id).padStart(5, '0');
    const cleanCat = b.kind === 'contact' ? (subject || 'General Support') : '';
    const msgRec = {
      id,
      kind: b.kind,
      name,
      email,
      subject: cleanCat,
      category: cleanCat,
      message,
      referenceId,
      requestKey,
      notificationStatus: b.kind === 'contact' ? 'pending' : 'sent',
      notificationRecipient: b.kind === 'contact' ? SUPPORT_NOTIFICATION_EMAIL() : '',
      notificationSentAt: null,
      notificationError: '',
      notificationAttempts: 0,
      created_at: now(),
      sessionId: sess ? sess.id : null,
    };
    if (pg) await pg.insertInboxMessage(msgRec);
    db.inbox.push(msgRec); save();
    const liveMsg = sess ? 'Thanks ' + name + ', your spot for "' + sess.title + '" is saved.\n\nSession: ' + sess.title + '\n' + whenParts(sess).block + '\n\nWe will email the link before it starts.' : 'Thanks ' + name + ', you are on the list. We will email you when the next live session is scheduled.';
    mail(email, b.kind === 'live' ? (sess ? 'Your spot: ' + sess.title : 'You are on the live session list') : 'We received your message',
      (b.kind === 'live' ? liveMsg : 'Thanks ' + name + ', we received your message and will reply soon.') + '\n\nTrader WorkStation\n').catch(() => { });
    if (b.kind === 'contact') {
      await sendSupportNotification(msgRec).catch(() => { });
    }
    res.json({ ok: true, referenceId: msgRec.referenceId });
  } catch (e) { next(e); }
});

const linkBase = req => {
  const pub = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(pub) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok|\.onrender\.com/i.test(pub)) {
    return pub;
  }
  const urls = [process.env.BASE_URL, process.env.SITE_URL].map(v => String(v || '').trim().replace(/\/+$/, '')).filter(v => /^https?:\/\//i.test(v));
  const customPub = urls.find(v => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$|trycloudflare\.com|ngrok|\.onrender\.com/i.test(v));
  if (customPub) return customPub;
  const pubFallback = urls.find(v => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(v));
  if (pubFallback) return resolvePublicSiteUrl(process.env);
  const host = req.get('host') || '';
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) return urls[0] || (req.protocol + '://' + host);
  return '';
};
// find my orders: emailed 30-minute link; the answer never reveals whether an email has orders
app.post('/api/lookup', async (req, res, next) => {
  try {
    const email = String((req.body || {}).email || '').trim().toLowerCase();
    if (!validEmail(email)) return err(res, 400, 'Enter a valid email address.');
    if (limited('lk:' + req.ip, 5)) return err(res, 429, 'Too many requests. Please try again later.');
    const site = linkBase(req);
    if (!site) { console.error('Find my orders is off: set BASE_URL=https://your-domain in .env, then restart.'); return err(res, 503, 'We cannot send order links right now. Please contact us.'); }
    const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
    if (ordersList.some(o => o.email.toLowerCase() === email && (isPaidLike(o) || o.status === 'refunded'))) {
      const t = crypto.randomBytes(20).toString('hex');
      const rec = { token: t, email, expires: new Date(Date.now() + 30 * 6e4).toISOString() };
      if (pg) await pg.createLookup(rec);
      else { db.lookups = db.lookups.filter(l => new Date(l.expires) > new Date()).concat(rec); save(); }
      mail(email, 'Your Trader WorkStation orders', 'Open this link within 30 minutes to see your orders:\n' + site + '/my-orders.html?t=' + t + '\n\nIf you did not ask for this, ignore this email.\n').catch(() => { });
    }
    res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/my-orders', async (req, res, next) => {
  try {
    const l = pg ? await pg.getValidLookup(req.query.t) : db.lookups.find(x => x.token === req.query.t && new Date(x.expires) > new Date());
    if (!l) return err(res, 404, 'This link has expired. Request a new one.');
    const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
    res.json(ordersList.filter(o => o.email.toLowerCase() === l.email && (isPaidLike(o) || o.status === 'refunded')).reverse()
      .map(o => {
        const sub = subscriptionMod.normalizeOrderSubscriptions(o);
        return {
          id: o.id,
          session_id: o.session_id,
          created_at: o.created_at,
          paid_at: o.paid_at || null,
          status: o.status,
          amount: o.amount,
          items: sub.items,
          ts: null,
          subscriptionFromDate: sub.subscriptionFromDate,
          subscriptionToDate: sub.subscriptionToDate,
          subscriptionStatus: sub.subscriptionStatus,
          subscriptionActive: sub.subscriptionActive,
        };
      }));
  } catch (e) { next(e); }
});


// ---- Google sign-in (visitors) + welcome email ----
const GCLIENT = () => process.env.GOOGLE_CLIENT_ID || '';
const b64u = x => Buffer.from(String(x).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
let gcerts = { at: 0, keys: [] };
async function googleKeys(force) {
  if (!force && Date.now() - gcerts.at < 36e5 && gcerts.keys.length) return gcerts.keys;
  const r = await fetch(process.env.GOOGLE_CERTS_URL || 'https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error('certs HTTP ' + r.status);
  gcerts = { at: Date.now(), keys: (await r.json()).keys || [] }; return gcerts.keys;
}
async function verifyGoogle(idToken) {   // checks the signature and every claim ourselves, no extra package
  const p = String(idToken || '').split('.'); if (p.length !== 3) throw new Error('Bad token');
  const header = JSON.parse(b64u(p[0]).toString()), pay = JSON.parse(b64u(p[1]).toString());
  if (header.alg !== 'RS256') throw new Error('Bad algorithm');
  let jwk = (await googleKeys()).find(k => k.kid === header.kid); if (!jwk) jwk = (await googleKeys(true)).find(k => k.kid === header.kid); if (!jwk) throw new Error('Unknown key');
  if (!crypto.verify('RSA-SHA256', Buffer.from(p[0] + '.' + p[1]), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64u(p[2]))) throw new Error('Bad signature');
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(pay.iss)) throw new Error('Wrong issuer');
  if (!GCLIENT() || pay.aud !== GCLIENT()) throw new Error('Wrong app');
  if (!(pay.exp > Date.now() / 1000 - 30)) throw new Error('Expired');
  if (pay.email_verified !== true && pay.email_verified !== 'true') throw new Error('Email not verified');
  if (!pay.sub || !pay.email) throw new Error('Missing details');
  return pay;
}
const cookiesOf = req => { const o = {}; String(req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) { try { o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); } catch { } } }); return o; };
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const currentUser = req => { const t = cookiesOf(req).tws_session; if (!t) return null; const h = sha(t), l = db.logins.find(x => x.h === h && new Date(x.expires) > new Date()); return l ? db.users.find(u => u.id === l.userId) || null : null; };
const resolveCurrentUser = async req => {
  if (!pg) return currentUser(req);
  const t = cookiesOf(req).tws_session; if (!t) return null;
  const u = await pg.getUserBySessionHash(sha(t));
  return u ? syncUserCache(u) : null;
};
const pubUser = u => ({ name: u.name, email: u.email, picture: u.picture || '', hasPassword: Boolean(u.hasPassword || u.passwordHash) });
const userOrders = u => db.orders.filter(o => (o.userId === u.id || (o.email && o.email.toLowerCase() === u.email)) && (isPaidLike(o) || o.status === 'refunded'));
const resolveUserOrders = async u => {
  if (!pg) return userOrders(u);
  const all = await pg.listOrders();
  return all.filter(o => (o.userId === u.id || (o.email && o.email.toLowerCase() === u.email)) && (isPaidLike(o) || o.status === 'refunded'));
};
const setCookie = (req, res, val, maxAge) => res.setHeader('Set-Cookie', 'tws_session=' + val + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + maxAge + (req.secure ? '; Secure' : ''));
function welcomeMail(u) {
  const first = String(u.name || '').split(' ')[0] || 'there', site = resolvePublicSiteUrl(process.env);
  const text = `Hi ${first},\n\nWelcome to TraderWorkStation!\n\nYour account is ready. Here is what you can do:\n- Browse our PDF trading guides: ${site}/products\n- Read the strategies and articles: ${site}/strategies\n- Join a live session: ${site}/#live\n- Ask the assistant for help any time (the chat button on every page)\n\nEvery guide comes with a ${REFUND_DAYS}-day refund guarantee. Our material is educational only, not financial advice, and trading involves substantial risk of loss.\n\nIf you did not create this account, or you would like it deleted, reply to this email or use ${site}/contact.html.\n\nThe TraderWorkStation team\n`;
  const html = `<!doctype html><html><body style="margin:0;background:#0a0f1c;font-family:Arial,Helvetica,sans-serif"><table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px"><table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#111a2e;border:1px solid #1e2b47;border-radius:16px"><tr><td style="padding:32px;color:#e8edf8;font-size:16px;line-height:1.6"><div style="font-size:22px;font-weight:800;color:#fff">Trader<span style="color:#3b82f6">WorkStation</span></div><h1 style="font-size:26px;margin:22px 0 8px;color:#fff">Welcome, ${esc(first)}!</h1><p style="margin:0 0 16px;color:#b8c4dd">Your account is ready. Here is what you can do:</p><ul style="padding-left:18px;margin:0 0 22px;color:#b8c4dd"><li>Browse our PDF trading guides</li><li>Read the strategies and articles</li><li>Join a live session</li><li>Ask the assistant for help any time</li></ul><a href="${esc(site)}/products" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">Browse the guides</a><p style="margin:24px 0 0;color:#8f9db8;font-size:13px">Every guide has a ${REFUND_DAYS}-day refund guarantee. Our material is educational only, not financial advice, and trading involves substantial risk of loss. You got this email because you signed in with Google on TraderWorkStation. To delete your account, use our <a href="${esc(site)}/contact.html" style="color:#7aa8ff">contact page</a>.</p></td></tr></table></td></tr></table></body></html>`;
  return { subject: 'Welcome to TraderWorkStation', text, html };
}
const formatDevice = ua => {
  const s = String(ua || '');
  if (!s) return 'Browser';
  const br = /Edg\//.test(s) ? 'Edge' : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'Browser';
  const os = /Windows/.test(s) ? 'Windows' : /iPhone|iPad/.test(s) ? 'iOS' : /Android/.test(s) ? 'Android' : /Mac OS/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return os ? `${br} on ${os}` : br;
};
const cleanIp = ip => {
  const s = String(ip || '').replace(/^::ffff:/, '').trim();
  if (!s || s === '::1' || s === '127.0.0.1') return 'Local browser session';
  return s;
};

async function sendWelcome(u, base, force) {
  if (!u || !u.email) return;
  if (!force && u.welcomed_at && u.welcome_ok) return;
  let ok = false;
  if (twsEmails && !force) {
    try {
      const r = await twsEmails.sendWelcome({ name: u.name, email: u.email, created_at: shortDate(u.created_at) });
      ok = Boolean(r && (r.sent || r.skipped) && !(r.result && r.result.dryRun));
    } catch { ok = false; }
  } else {
    const m = welcomeMail(u, base), rec = await mail(u.email, m.subject, m.text, m.html);
    ok = !!rec.sent;
  }
  u.welcomed_at = now(); u.welcome_ok = ok;
  if (pg) { try { await pg.updateUserWelcome(u.id, u.welcomed_at, u.welcome_ok); } catch { } } else save();
}
app.get('/api/auth/config', (req, res) => res.json({ enabled: !!GCLIENT(), clientId: GCLIENT() }));
app.get('/api/auth/me', async (req, res, next) => {
  try { res.set('Cache-Control', 'no-store'); const u = await resolveCurrentUser(req); res.json({ user: u ? pubUser(u) : null }); } catch (e) { next(e); }
});
app.post('/api/auth/google', async (req, res, next) => {
  try {
    if (!GCLIENT()) return err(res, 404, 'Google sign-in is not set up on this site.');
    if (limited('auth:' + req.ip, 30)) return err(res, 429, 'Too many attempts. Please try again later.');
    let p; try { p = await verifyGoogle((req.body || {}).credential); } catch (e) { console.error('google sign-in rejected:', e.message); return err(res, 401, 'Google sign-in could not be verified. Please try again.'); }
    const pic = /^https:\/\/[\w.-]*googleusercontent\.com\//.test(p.picture || '') ? p.picture.slice(0, 300) : '';
    const token = crypto.randomBytes(32).toString('hex');
    const loginCreated = now(), loginExpires = new Date(Date.now() + 30 * 864e5).toISOString();
    let u, isNew;
    if (pg) {
      const existing = db.users.find(x => x.googleId === p.sub) || (await pg.listUsers()).find(x => x.googleId === p.sub);
      isNew = !existing;
      const candId = existing ? existing.id : await nextId();
      const cand = {
        id: candId, googleId: p.sub, email: String(p.email).toLowerCase(),
        name: String(p.name || p.email.split('@')[0]).slice(0, 100), picture: pic,
        created_at: existing ? existing.created_at : now(), last_login: now(),
        welcomed_at: existing ? existing.welcomed_at : null, welcome_ok: existing ? !!existing.welcome_ok : false,
      };
      u = syncUserCache(await pg.upsertGoogleUserAndLogin({ user: cand, tokenHash: sha(token), loginCreated, loginExpires }));
    } else {
      u = db.users.find(x => x.googleId === p.sub); isNew = false;
      if (!u) { u = { id: ++db.seq, googleId: p.sub, email: String(p.email).toLowerCase(), name: String(p.name || p.email.split('@')[0]).slice(0, 100), picture: pic, created_at: now(), last_login: now(), welcomed_at: null, welcome_ok: false }; db.users.push(u); isNew = true; }
      else { u.last_login = now(); u.email = String(p.email).toLowerCase(); u.picture = pic; if (p.name) u.name = String(p.name).slice(0, 100); }
      db.logins = db.logins.filter(l => new Date(l.expires) > new Date()).concat({ h: sha(token), userId: u.id, created: loginCreated, expires: loginExpires });
      save();
    }
    setCookie(req, res, token, 30 * 86400);
    if (isNew) {
      sendWelcome(u, baseUrl(req)).catch(e => console.error('welcome email failed:', e.message));
    } else {
      if (!u.welcome_ok) sendWelcome(u, baseUrl(req)).catch(e => console.error('welcome email failed:', e.message));
      if (twsEmails && u.email) twsEmails.sendSignedIn({ name: u.name, email: u.email }, {
        time: new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }),
        device: formatDevice(req.get('user-agent')),
        location: cleanIp(req.get('cf-connecting-ip') || req.ip)
      }).catch(() => { });
    }
    res.json({ ok: true, isNew, user: pubUser(u) });
  } catch (e) { next(e); }
});
app.post('/api/auth/logout', async (req, res, next) => {
  try {
    const t = cookiesOf(req).tws_session;
    if (t) {
      const h = sha(t);
      if (pg) await pg.deleteLoginByHash(h);
      else { db.logins = db.logins.filter(l => l.h !== h); save(); }
    }
    setCookie(req, res, '', 0); res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/auth/orders', async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store'); const u = await resolveCurrentUser(req); if (!u) return err(res, 401, 'Please sign in.');
    const list = await resolveUserOrders(u);
    res.json(list.reverse().map(o => {
      const sub = subscriptionMod.normalizeOrderSubscriptions(o);
      return {
        id: o.id,
        session_id: o.session_id,
        created_at: o.created_at,
        paid_at: o.paid_at || null,
        status: o.status,
        amount: o.amount,
        items: sub.items,
        ts: null,
        subscriptionFromDate: sub.subscriptionFromDate,
        subscriptionToDate: sub.subscriptionToDate,
        subscriptionStatus: sub.subscriptionStatus,
        subscriptionActive: sub.subscriptionActive,
      };
    }));
  } catch (e) { next(e); }
});
app.post('/api/auth/delete', async (req, res, next) => {
  try {
    const u = await resolveCurrentUser(req); if (!u) return err(res, 401, 'Please sign in.');
    if (pg) await pg.deleteUserAndLogins(u.id);
    db.users = db.users.filter(x => x.id !== u.id); db.logins = db.logins.filter(l => l.userId !== u.id);
    if (!pg) save();
    setCookie(req, res, '', 0); res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- admin (strict admin-only) vs nathan (Nathan + Admin) ----
const MAX_WRONG_TOK = 20;
const tokenOf = req => (req.get('authorization') || '').replace(/^Bearer\s*/, '');
const tokEq = (t, v) => { const a = Buffer.from(t), b = Buffer.from(v); return a.length === b.length && crypto.timingSafeEqual(a, b); };
const tokRateKey = req => 'tok:' + String(req.ip || (req.socket && req.socket.remoteAddress) || 'unknown').replace(/^::ffff:/, '');
const tokLockedOut = req => (hits.get(tokRateKey(req)) || []).filter(x => Date.now() - x < 36e5).length >= MAX_WRONG_TOK;
const tooManyTok = res => err(res, 429, 'Too many wrong tries. Please wait an hour.');
const wrongToken = (req, res, t) => { if (t) limited(tokRateKey(req), MAX_WRONG_TOK); err(res, 401, 'Unauthorized'); };
const admin = (req, res, next) => {
  if (tokLockedOut(req)) return tooManyTok(res);
  const t = tokenOf(req);
  if (t && tokEq(t, ADMIN)) { req.actor = 'Admin'; return next(); }
  if (t && typeof NATHAN === 'string' && tokEq(t, NATHAN)) return err(res, 403, 'Forbidden: admin access required.');
  wrongToken(req, res, t);
};
// ---- Nathan's dashboard: his own login (NATHAN_TOKEN, or auto-made in data/nathan-token.txt); the main admin token also works ----
let NATHAN = process.env.NATHAN_TOKEN;
const NTOKFILE = path.join(DATA, 'nathan-token.txt');
if (!NATHAN && !pg) { try { NATHAN = fs.readFileSync(NTOKFILE, 'utf8').trim(); } catch { } }
if (!NATHAN) {
  NATHAN = crypto.randomBytes(12).toString('hex');
  if (!pg) fs.writeFileSync(NTOKFILE, NATHAN);
  else console.warn('  !! NATHAN_TOKEN env var is missing in STORAGE_MODE=postgres; generated an ephemeral token for this run.');
}
const nathan = (req, res, next) => {
  if (tokLockedOut(req)) return tooManyTok(res);
  const t = tokenOf(req);
  if (t && tokEq(t, NATHAN)) { req.actor = 'Nathan'; return next(); }
  if (t && tokEq(t, ADMIN)) { req.actor = 'Admin'; return next(); }
  wrongToken(req, res, t);
};
const DASHBOARD_EXCLUDED_QA_ORDER_IDS = new Set([173, 174, 175]);
function isDashboardExcludedQaOrder(o) {
  if (!o || !DASHBOARD_EXCLUDED_QA_ORDER_IDS.has(Number(o.id))) return false;
  const email = String(o.email || '').trim().toLowerCase();
  const u = email
    ? db.users.find(x => x.email && x.email.toLowerCase() === email)
    : db.users.find(x => x.id === o.userId);
  const name = String(o.customer_name || (u && u.name) || '').trim().toLowerCase();
  if (email && email !== 'qa-tws@example.com' && name !== 'qa tws tester') return false;
  return true;
}
const nOrder = o => {
  const u = db.users.find(x => x.email && o.email && x.email.toLowerCase() === o.email.toLowerCase());
  const sub = subscriptionMod.normalizeOrderSubscriptions(o);
  return {
    id: o.id,
    created_at: o.created_at || null,
    paid_at: o.paid_at || null,
    placed_at: o.paid_at || o.created_at,
    email: o.email || '',
    name: o.customer_name || (u ? u.name || '' : ''),
    customer_name: o.customer_name || (u ? u.name || '' : ''),
    items: sub.items,
    subscriptionItems: sub.items,
    amount: o.amount,
    order_status: o.status,
    status: o.status,
    last_payment_error: o.last_payment_error || '',
    scheduledActivationAt: sub.scheduledActivationAt,
    activatedAt: sub.activatedAt,
    subscriptionFromDate: sub.subscriptionFromDate,
    subscriptionToDate: sub.subscriptionToDate,
    subscriptionStatus: sub.subscriptionStatus,
    subscriptionState: sub.subscriptionState,
    subscriptionStateLabel: sub.subscriptionStateLabel,
    subscriptionActive: sub.subscriptionActive,
    pack_sent_at: (o.ts && o.ts.pack_sent_at) || o.pack_sent_at || null,
    downloaded_at: (o.ts && o.ts.downloaded_at) || o.downloaded_at || null,
    reviewed: db.reviews.some(r => r.order_id === o.id)
  };
};
app.get('/api/nathan/data', nathan, async (req, res, next) => {
  try {
    await processDueActivations();
    if (pg) await pg.hydrateDb(db);
    const list = db.orders.filter(o => !isDashboardExcludedQaOrder(o) && (isPaidLike(o) || o.status === 'refunded')).slice().reverse().slice(0, 500), orders = list.map(nOrder), paid = list.filter(isPaidLike);
    const rv = db.reviews.filter(r => !r.hidden);
    res.json({
      actor: req.actor,
      summary: {
        orders: paid.length,
        sent: orders.filter(o => o.pack_sent_at && isPaidLike({ status: o.order_status })).length,
        downloaded: orders.filter(o => o.downloaded_at && isPaidLike({ status: o.order_status })).length,
        reviews: rv.length,
        rating: rv.length ? Math.round(rv.reduce((n, r) => n + r.rating, 0) / rv.length * 10) / 10 : 0
      },
      orders, notes: db.notes.slice().reverse(),
      reviews: db.reviews.slice().reverse().map(r => ({ id: r.id, name: r.name, rating: r.rating, text: r.text, product: r.product, hidden: !!r.hidden, created_at: r.created_at }))
    });
  } catch (e) { next(e); }
});
app.post('/api/nathan/notes', nathan, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.action === 'delete') {
      const n = db.notes.find(x => x.id === b.id); if (!n) return err(res, 404, 'Note not found.');
      if (pg) await pg.deleteNote(n.id);
      db.notes = db.notes.filter(x => x !== n); save(); return res.json({ ok: true });
    }
    const text = String(b.text || '').trim().slice(0, 1000), ref = b.kind === 'customer' ? String(b.ref || '').toLowerCase() : String(b.ref || '');
    if (!['order', 'customer', 'product'].includes(b.kind) || !ref || !text) return err(res, 400, 'Write a note first.');
    if (b.kind === 'order' && !db.orders.some(o => String(o.id) === ref)) return err(res, 404, 'Order not found.');
    if (b.kind === 'product' && !byAnyProductId(ref)) return err(res, 404, 'Product not found.');
    const noteRec = { id: await nextId(), kind: b.kind, ref, text, by: req.actor, at: now() };
    if (pg) await pg.insertNote(noteRec);
    db.notes.push(noteRec); save(); res.json({ ok: true });
  } catch (e) { next(e); }
});

app.post('/api/nathan/reviews', nathan, async (req, res, next) => {
  try {
    const { id, action } = req.body || {}, r = db.reviews.find(x => x.id === id);
    if (!r) return err(res, 404, 'Review not found.'); if (action !== 'hide' && action !== 'show') return err(res, 400, 'Bad action');
    r.hidden = action === 'hide';
    if (pg) await pg.setReviewHidden(r.id, r.hidden); else save();
    res.json({ ok: true });
  } catch (e) { next(e); }
});
// Verified Customer ID CSV export removed alongside Customer ID verification workflow.

// ---- live stream (YouTube / Mux): see live-stream.js ----
const liveMod = require('./live-stream')(app, {
  db, admin, nathan: (req, res, next) => nathan(req, res, next), err, save, limited, isPaidLike, now, DATA, currentUser, PUB, port: PORT,
  pg, resolveUser: resolveCurrentUser, listOrders: () => (pg ? pg.listOrders() : Promise.resolve(db.orders)),
});

app.get('/api/admin/orders', admin, async (req, res, next) => {
  try {
    await processDueActivations();
    if (pg) await pg.hydrateDb(db);
    for (const o of db.orders.filter(x => x.status === 'pending').slice(-20)) await reconcile(o);
    const visibleOrders = db.orders.filter(o => !isDashboardExcludedQaOrder(o));
    const counted = visibleOrders.filter(isPaidLike), today = now().slice(0, 10);
    res.json({
      totals: { orders: counted.length, cents: counted.reduce((n, o) => n + o.amount, 0), todayCents: counted.filter(o => (o.paid_at || '').startsWith(today)).reduce((n, o) => n + o.amount, 0) },
      pendingRefunds: visibleOrders.filter(o => o.status === 'refund_requested').length, messages: db.inbox.length, activeCodes: db.codes.filter(c => c.active).length, live: (() => { const x = activeSession(); return x ? { title: x.title, when: whenText(x), registrants: regsOf(x).length } : null; })(), stripeMode: process.env.STRIPE_MOCK_PORT ? 'test' : /^(sk|rk)_live_/.test(KEY) ? 'live' : 'test', users: db.users.length, tickerStocks: !!process.env.FINNHUB_API_KEY, tickerOff: process.env.TICKER === 'off',
      orders: visibleOrders.slice(-300).reverse().map(o => {
        const sub = subscriptionMod.normalizeOrderSubscriptions(o);
        const u = db.users.find(x => x.email && o.email && x.email.toLowerCase() === o.email.toLowerCase());
        const clean = Object.assign({}, o);
        delete clean.ts;
        return Object.assign(clean, {
          customer_name: o.customer_name || (u ? u.name || '' : ''),
          items: JSON.stringify(sub.items),
          subscriptionItems: sub.items,
          last_payment_error: o.last_payment_error || '',
          scheduledActivationAt: sub.scheduledActivationAt,
          activatedAt: sub.activatedAt,
          subscriptionFromDate: sub.subscriptionFromDate,
          subscriptionToDate: sub.subscriptionToDate,
          subscriptionStatus: sub.subscriptionStatus,
          subscriptionState: sub.subscriptionState,
          subscriptionStateLabel: sub.subscriptionStateLabel,
          subscriptionActive: sub.subscriptionActive,
        });
      })
    });
  } catch (e) { next(e); }
});
app.get('/api/admin/export.csv', admin, async (req, res, next) => {
  try {
    const ordersList = (pg ? await pg.listOrders() : db.orders).filter(o => !isDashboardExcludedQaOrder(o));
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['id', 'created', 'paid', 'customer_name', 'email', 'status', 'items', 'subscription_from', 'subscription_to', 'subscription_status', 'total_usd', 'code', 'discount_usd']].concat(ordersList.map(o => {
      const sub = subscriptionMod.normalizeOrderSubscriptions(o);
      return [o.id, o.created_at, o.paid_at, o.customer_name || '', o.email, o.status, sub.items.map(i => i.name + ' x' + i.quantity + ' (' + i.durationMonths + 'mo)').join('; '), sub.subscriptionFromDate || '', sub.subscriptionToDate || '', sub.subscriptionStatus, (o.amount / 100).toFixed(2), o.code, ((o.discount || 0) / 100).toFixed(2)];
    }));
    res.type('text/csv').send(rows.map(r => r.map(q).join(',')).join('\n'));
  } catch (e) { next(e); }
});
app.get('/api/admin/sessions', nathan, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    const t = new Date();
    res.json({
      interest: db.inbox.filter(m => m.kind === 'live' && !m.sessionId).length, items: db.sessions.slice().sort((a, b) => sessStart(b).localeCompare(sessStart(a))).map(x => Object.assign({}, x, {
        end: sessEnd(x).toISOString(), when: whenText(x), spotsLeft: spotsLeft(x), state: x.cancelled ? 'cancelled' : t >= sessEnd(x) ? 'ended' : t >= new Date(sessStart(x) || 0) ? 'live' : 'upcoming',
        registrants: regsOf(x).map(m => ({ name: m.name, email: m.email, created_at: m.created_at, message: m.message }))
      }))
    });
  } catch (e) { next(e); }
});
app.post('/api/admin/sessions', nathan, async (req, res, next) => {
  try {
    const b = req.body || {}, find = () => db.sessions.find(x => x.id === b.id);
    if (b.action === 'delete') { if (pg) await pg.deleteSession(b.id); db.sessions = db.sessions.filter(x => x.id !== b.id); save(); return res.json({ ok: true }); }
    if (b.action === 'cancel') {
      const x = find(); if (!x) return err(res, 404, 'Session not found');
      x.cancelled = !x.cancelled; if (pg) await pg.upsertSession(x); else save();
      if (x.cancelled && b.notify) for (const m of regsOf(x)) await mail(m.email, 'Live session cancelled: ' + x.title, 'The live session "' + x.title + '"\n' + whenParts(x).block + '\nhas been cancelled. We will email you when a new date is set.\n\nTrader WorkStation\n');
      return res.json({ ok: true });
    }
    if (b.action === 'remind') {
      const x = find(); if (!x) return err(res, 404, 'Session not found');
      const regs = regsOf(x);
      for (const m of regs) await mail(m.email, 'Reminder: ' + x.title, 'Hi ' + m.name + ',\n\n"' + x.title + '" starts:\n' + whenParts(x).block + '\n\n' + (x.joinUrl ? 'Join here: ' + x.joinUrl + '\n' : 'We will send the join link shortly.\n') + '\nTrader WorkStation\n');
      x.reminded_at = now(); if (pg) await pg.upsertSession(x); else save(); return res.json({ ok: true, sent: regs.length });
    }
    const start = new Date(b.start); if (isNaN(start)) return err(res, 400, 'Choose a valid date and time.');
    const joinUrl = String(b.joinUrl || '').trim(); if (joinUrl && !/^https?:\/\/\S+$/i.test(joinUrl)) return err(res, 400, 'The join link must start with http:// or https://');
    const rec = {
      title: String(b.title || '').trim().slice(0, 100) || 'Live session', start: start.toISOString(), tz: validTz(b.tz) ? b.tz : 'UTC',
      durationMin: Math.min(480, Math.max(15, Math.round(+b.durationMin) || 60)), capacity: Math.max(0, Math.min(10000, Math.round(+b.capacity) || 0)),
      description: String(b.description || '').trim().slice(0, 500), joinUrl, open: b.open !== false
    };
    const x = b.id && find();
    if (x) { Object.assign(x, rec); if (pg) await pg.upsertSession(x); }
    else {
      const created = Object.assign({ id: await nextId(), cancelled: false, created_at: now() }, rec);
      if (pg) await pg.upsertSession(created);
      db.sessions.push(created);
    }
    save(); res.json({ ok: true });
  } catch (e) { next(e); }
});

// ---- Stripe connection check and payment history (read-only, straight from Stripe) ----
const stripeMode = () => process.env.STRIPE_MOCK_PORT ? 'mock' : /^(sk|rk)_live_/.test(KEY) ? 'live' : 'test';
app.get('/api/admin/stripe', admin, async (req, res) => {
  const mode = stripeMode(), base = baseUrl(req), out = { mode, keyType: KEY.slice(0, 7), webhook: { enabled: !!process.env.STRIPE_WEBHOOK_SECRET, url: base + '/api/webhook' }, baseUrl: base, refundDays: REFUND_DAYS, warnings: [], india: /^(1|true|yes|on)$/i.test(String(process.env.STRIPE_INDIA_EXPORT || '')), lastCheckoutError };
  if (mode === 'live' && (/localhost|127\.0\.0\.1/.test(base) || !/^https:/.test(base))) out.warnings.push('Your site address is ' + base + '. For real payments it should be your public https address. Set BASE_URL in .env.');
  if (mode === 'live' && !process.env.STRIPE_WEBHOOK_SECRET) out.warnings.push('No webhook is set up. Orders still confirm when the buyer lands on the order page or you open the admin, but a webhook is safer (see STRIPE-SETUP.txt).');
  try {
    const a = await stripe.accounts.retrieve();
    out.account = { id: a.id, country: a.country, email: a.email, name: (a.business_profile && a.business_profile.name) || (a.settings && a.settings.dashboard && a.settings.dashboard.display_name) || '', charges_enabled: !!a.charges_enabled, payouts_enabled: !!a.payouts_enabled, details_submitted: !!a.details_submitted, currency: a.default_currency };
  } catch (e) { out.error = String(e.message || 'Could not reach Stripe').slice(0, 300); const hh = sh.hint(e); out.errorSay = hh.say; out.errorFix = hh.fix; }
  res.json(out);
});
const catView = () => ({
  mode: stripeMode(), enabled: catalogOn(), at: cat.at, ok: cat.ok, error: cat.error, errorFix: cat.errorFix, stripeCount: cat.stripeCount, everySeconds: CATALOG_SEC, issues: cat.issues,
  overridePriceUsd: priceOverride(),
  items: cat.items.length ? cat.items : products.map(p => ({ id: p.id, name: p.name, price: p.price, catalogPrice: p.catalogPrice != null ? p.catalogPrice : p.price, alias: p.alias || '', source: 'site file', stripe_id: '', tradestation: !!p.tradestation, file: hasFile(p) })),
  allItems: (cat.allItems && cat.allItems.length) ? cat.allItems : catalogProducts.map(p => ({
    id: p.id, alias: p.alias || '', name: p.name, tagline: p.tagline || '', description: p.description || '',
    category: p.category || 'General', format: p.format || 'PDF', price: p.price, catalogPrice: p.catalogPrice != null ? p.catalogPrice : p.price,
    price_id: p.price_id || '', stripe_id: p.stripe_id || '', image: p.image || '', features: p.features || [],
    tradestation: !!p.tradestation, indicator: p.indicator || '', allowedActiveSessions: p.allowedActiveSessions || null,
    active: p.active !== false, archived: !!p.archived, archivedAt: p.archivedAt || '',
    source: p.stripe_id ? 'stripe' : 'site file', file: hasFile(p)
  }))
});
app.get('/api/admin/catalog', admin, (req, res) => res.json(catView()));
app.post('/api/admin/catalog/sync', admin, async (req, res) => { await refreshCatalog(); res.json(catView()); });
app.get('/api/admin/google-test/config', admin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, enabled: !!GCLIENT(), clientId: GCLIENT() || '' });
});

// ---- Unified Product Management (Stripe-backed, available to Admin + Nathan dashboards) ----
let productWriteChain = Promise.resolve();
const withProductLock = fn => {
  const run = productWriteChain.then(() => fn());
  productWriteChain = run.catch(() => { });
  return run;
};
const seenProductReqIds = new Map();
function claimProductReqId(raw) {
  const id = String(raw || '').trim().slice(0, 80);
  if (!id) return null;
  const cutoff = Date.now() - 120000;
  for (const [k, ts] of seenProductReqIds) if (ts < cutoff) seenProductReqIds.delete(k);
  if (seenProductReqIds.has(id)) return false;
  seenProductReqIds.set(id, Date.now());
  return id;
}
function releaseProductReqId(id) { if (id) seenProductReqIds.delete(id); }
async function syncCatalogForce() {
  if (!catalogOn()) return cat;
  if (catBusy) await catBusy.catch(() => { });
  return refreshCatalog();
}
const findCatalogRecord = id => (cat.allItems && cat.allItems.find(p => p.id === id)) || catalogProducts.find(p => p.id === id) || byAnyProductId(id);
function parsePriceCents(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0.5 || n > 50000) return { error: 'Enter a valid USD price between $0.50 and $50,000.00.' };
  const cents = Math.round(n * 100);
  if (cents < 50) return { error: 'Price must be at least $0.50 USD.' };
  return { cents, usd: cents / 100 };
}
function validateProductFields(b, existing) {
  const name = String(b.name != null ? b.name : (existing && existing.name) || '').trim().slice(0, 120);
  if (name.length < 2) return { error: 'Product name must be at least 2 characters.' };
  const description = String(b.description != null ? b.description : (existing && existing.description) || '').trim().slice(0, 2000);
  if (!existing && description.length < 5) return { error: 'Enter a product description (at least 5 characters).' };
  const tagline = String(b.tagline != null ? b.tagline : (existing && existing.tagline) || '').trim().slice(0, 200);
  const category = String(b.category != null ? b.category : (existing && existing.category) || 'General').trim().slice(0, 60) || 'General';
  const format = String(b.format != null ? b.format : (existing && existing.format) || 'PDF').trim().slice(0, 60) || 'PDF';
  const alias = b.alias != null ? slugify(b.alias) : ((existing && existing.alias) || '');
  const tradestation = b.tradestation != null ? !!b.tradestation : !!(existing && existing.tradestation);
  const indicator = String(b.indicator != null ? b.indicator : (existing && existing.indicator) || '').trim().slice(0, 80);
  let allowedActiveSessions = null;
  if (b.allowedActiveSessions !== undefined && b.allowedActiveSessions !== null && String(b.allowedActiveSessions).trim() !== '') {
    const sess = Number(b.allowedActiveSessions);
    if (!Number.isInteger(sess) || sess < 1 || sess > 100) return { error: 'Allowed active sessions must be a whole number between 1 and 100.' };
    allowedActiveSessions = sess;
  } else if (b.allowedActiveSessions === undefined && existing && existing.allowedActiveSessions) {
    allowedActiveSessions = existing.allowedActiveSessions;
  }
  const image = b.image !== undefined
    ? String(b.image || '').trim().slice(0, 500)
    : String((existing && existing.image) || '').trim().slice(0, 500);
  if (image && !/^https?:\/\/\S+$/i.test(image) && !/^\/(?:images|product-images)\/[\w.\-\/]+$/i.test(image)) {
    return { error: 'Image must be an uploaded product image, /images/... path, or https:// URL.' };
  }
  const slug = existing ? existing.id : catalog.cleanSlug(b.slug || b.id || name);
  if (!slug || slug.length < 2) return { error: 'Product name must contain at least 2 valid letters or numbers.' };
  return { name, description, tagline, category, format, alias, tradestation, indicator, allowedActiveSessions, image, slug };
}
function findProductCollision(name, slug, alias, excludeId) {
  const nameLow = name.trim().toLowerCase();
  const seen = new Map();
  [...products, ...catalogProducts, ...baseProducts].forEach(p => { if (p && p.id && p.id !== excludeId) seen.set(p.id, p); });
  for (const p of seen.values()) {
    if (String(p.name || '').trim().toLowerCase() === nameLow) return 'A product named "' + p.name + '" already exists.';
    if (!excludeId && (p.id === slug || (p.alias && p.alias === slug))) return 'A product with slug "' + slug + '" already exists.';
    if (alias && (p.id === alias || p.alias === alias)) return 'Alias "' + alias + '" is already used by "' + p.name + '".';
  }
  return '';
}
async function persistSlugBinding(stripeId, slug) {
  if (!stripeId || !slug) return;
  if (!db.settings.slugByStripe) db.settings.slugByStripe = {};
  if (db.settings.slugByStripe[stripeId] !== slug) {
    db.settings.slugByStripe[stripeId] = slug;
    if (pg) await pg.putAppState('settings', db.settings).catch(() => { });
    else save();
  }
}
async function persistProductImageBinding(slug, imageUrl) {
  if (!slug) return;
  if (!db.settings.productImages) db.settings.productImages = {};
  const clean = String(imageUrl || '').trim();
  if (clean) db.settings.productImages[slug] = clean;
  else delete db.settings.productImages[slug];
  if (pg) await pg.putAppState('settings', db.settings).catch(() => { });
  else save();
}
async function recordAudit(actor, action, target, details) {
  if (!db.settings.auditLogs) db.settings.auditLogs = [];
  const entry = { at: now(), actor: String(actor || 'Admin'), action: String(action), target: String(target || ''), details: details || {} };
  db.settings.auditLogs = db.settings.auditLogs.concat(entry).slice(-300);
  if (pg) await pg.putAppState('settings', db.settings).catch(() => { });
  else save();
}
function buildStripeMeta(fields, slug, extra) {
  return Object.assign({
    slug,
    category: fields.category.slice(0, 60),
    format: fields.format.slice(0, 60),
    tagline: fields.tagline.slice(0, 200),
    tradestation: fields.tradestation ? 'true' : 'false',
    alias: fields.alias || '',
    indicator: fields.indicator || '',
    allowed_active_sessions: fields.allowedActiveSessions ? String(fields.allowedActiveSessions) : '',
    local_image: fields.image || '',
    archived: 'false',
    archived_at: ''
  }, extra || {});
}
async function ensureStripeBacked(record) {
  if (record.stripe_id) {
    return stripe.products.retrieve(record.stripe_id, { expand: ['default_price'] });
  }
  const unitAmount = Math.max(50, Math.round(Number(record.catalogPrice != null ? record.catalogPrice : record.price) * 100));
  const md = buildStripeMeta({
    category: record.category || 'General',
    format: record.format || 'PDF',
    tagline: record.tagline || '',
    tradestation: !!record.tradestation,
    alias: record.alias || '',
    indicator: record.indicator || '',
    allowedActiveSessions: record.allowedActiveSessions || null,
    image: record.image || ''
  }, record.id, {
    archived: record.archived ? 'true' : 'false',
    archived_at: record.archivedAt || ''
  });
  const createBody = {
    name: record.name,
    description: record.description || record.tagline || record.name,
    active: record.active !== false,
    metadata: md
  };
  if (/^https?:\/\/\S+$/i.test(String(record.image || ''))) createBody.images = [record.image];
  const sp = await stripe.products.create(createBody);
  try {
    const pr = await stripe.prices.create({ product: sp.id, currency: 'usd', unit_amount: unitAmount });
    await stripe.products.update(sp.id, { default_price: pr.id });
    await persistSlugBinding(sp.id, record.id);
    return stripe.products.retrieve(sp.id, { expand: ['default_price'] });
  } catch (e) {
    await stripe.products.update(sp.id, { active: false, metadata: Object.assign({}, md, { archived: 'true' }) }).catch(() => { });
    throw e;
  }
}
async function applyStripePriceChange(sp, target, nextCents) {
  const dp = sp.default_price;
  const oldPid = (dp && typeof dp === 'object' ? dp.id : (typeof dp === 'string' ? dp : '')) || (target && target.price_id) || '';
  if (dp && typeof dp === 'object' && dp.unit_amount === nextCents && String(dp.currency || '').toLowerCase() === 'usd' && dp.active !== false) {
    return { unchanged: true, oldPriceId: oldPid, priceId: oldPid };
  }
  const newPr = await stripe.prices.create({ product: sp.id, currency: 'usd', unit_amount: nextCents });
  await stripe.products.update(sp.id, { default_price: newPr.id });
  if (oldPid && oldPid !== newPr.id) {
    try { await stripe.prices.update(oldPid, { active: false }); } catch { }
  }
  return { unchanged: false, oldPriceId: oldPid, priceId: newPr.id };
}
const sendStripeWriteErr = (res, e, fallback) => {
  const code = e && e.statusCode >= 400 && e.statusCode < 500 ? 400 : 502;
  const hh = sh.hint(e);
  err(res, code, (hh && hh.say) ? hh.say : String((e && e.message) || fallback).slice(0, 220));
};
async function updateStripeProductLifecycle(id, nextActive, metaPatchFn) {
  return withProductLock(async () => {
    const target = findCatalogRecord(id);
    if (!target) return { status: 404, error: 'Product not found.' };
    const sp = await ensureStripeBacked(target);
    const exMd = sp.metadata || {};
    const slug = catalog.cleanSlug(exMd.slug) || target.id.replace(/--archived-[a-z0-9]+$/i, '');
    if (nextActive) {
      const collision = products.find(p => p.id === slug && p.stripe_id && p.stripe_id !== sp.id);
      if (collision) return { status: 409, error: 'Another active product already uses the slug "' + slug + '".' };
    }
    await stripe.products.update(sp.id, { active: nextActive, metadata: Object.assign({}, exMd, { slug }, metaPatchFn(exMd)) });
    await persistSlugBinding(sp.id, slug);
    await syncCatalogForce();
    return { status: 200, product: findCatalogRecord(slug) || findCatalogRecord(target.id) };
  });
}

// Persistent Image Upload & Serving shared by Product Images and Blog Images (Neon PostgreSQL stored_files or DATA subdirs)
const PROD_IMG_DIR = path.join(DATA, 'product-images');
const BLOG_IMG_DIR = path.join(DATA, 'blog-images');
if (!pg) { fs.mkdirSync(PROD_IMG_DIR, { recursive: true }); fs.mkdirSync(BLOG_IMG_DIR, { recursive: true }); }
const IMG_MIME_MAP = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
function receiveStoredImage(req, res, opts) {
  const orig = path.basename(String(req.query.name || 'image.jpg')).replace(/[^\w.\- ]/g, '_').slice(0, 120);
  const ext = (orig.split('.').pop() || '').toLowerCase();
  if (!IMG_MIME_MAP[ext]) return err(res, 400, 'Upload a JPG, PNG, or WebP image file.');
  const max = Math.min(8 * 1048576, PG_MAX_FILE_BYTES);
  if (+req.get('content-length') > max) return err(res, 413, 'Image is too large (limit ' + Math.round(max / 1048576) + ' MB).');
  const basePart = String(opts.baseName || 'img').slice(0, 40) || 'img';
  const bufs = []; let size = 0, head = Buffer.alloc(0), done = false;
  const reject = (code, msg) => { if (done) return; done = true; if (!res.headersSent) err(res, code, msg); };
  req.on('data', c => {
    size += c.length;
    if (head.length < 16) head = Buffer.concat([head, c]).slice(0, 16);
    if (size > max) reject(413, 'Image is too large (limit ' + Math.round(max / 1048576) + ' MB).');
    else if (!done) bufs.push(c);
  });
  req.on('aborted', () => reject(400, 'Upload interrupted.'));
  req.on('error', () => reject(400, 'Upload interrupted.'));
  req.on('end', async () => {
    if (done) return;
    if (!size) return reject(400, 'The image file is empty.');
    if (!magicOk('image', ext, head)) return reject(400, 'That file does not look like a real ' + ext.toUpperCase() + ' image.');
    const buf = Buffer.concat(bufs);
    const file = basePart + '-' + crypto.randomBytes(6).toString('hex') + '.' + ext;
    const urlPath = opts.urlPrefix + file;
    const mime = IMG_MIME_MAP[ext];
    try {
      if (pg) {
        const sk = opts.storagePrefix + file;
        await pg.putStoredFile({ storageKey: sk, category: opts.category, filename: file, mime, data: buf });
        storedFileKeys.add(sk);
      } else {
        fs.mkdirSync(opts.dir, { recursive: true });
        const tmpFile = path.join(opts.dir, file + '.tmp');
        fs.writeFileSync(tmpFile, buf);
        fs.renameSync(tmpFile, path.join(opts.dir, file));
      }
      if (opts.onSaved) await opts.onSaved({ urlPath, file, size, mime });
      done = true;
      res.json({ ok: true, url: urlPath, filename: file, size, mime });
    } catch (e) {
      reject(500, 'Could not save the uploaded image.');
    }
  });
}
async function serveStoredImage(req, res, next, opts) {
  try {
    const file = String(req.params.file || '').trim();
    if (!/^[a-z0-9._-]+\.(jpg|jpeg|png|webp)$/i.test(file)) return res.status(404).send('Not found');
    const ext = file.split('.').pop().toLowerCase();
    if (pg) {
      const row = await pg.getStoredFile(opts.storagePrefix + file);
      if (!row) return res.status(404).send('Not found');
      res.setHeader('Content-Type', row.mime || IMG_MIME_MAP[ext] || 'image/jpeg');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(row.data);
    }
    const full = path.join(opts.dir, file);
    if (!fs.existsSync(full)) return res.status(404).send('Not found');
    res.setHeader('Content-Type', IMG_MIME_MAP[ext] || 'image/jpeg');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.sendFile(full);
  } catch (e) { next(e); }
}

app.put('/api/admin/product-images', nathan, (req, res) => {
  const productId = catalog.cleanSlug(req.query.productId || '');
  receiveStoredImage(req, res, {
    baseName: productId || 'prod',
    storagePrefix: 'prodimg:',
    category: 'product-image',
    dir: PROD_IMG_DIR,
    urlPrefix: '/product-images/',
    onSaved: async ({ urlPath, file, size }) => {
      if (productId) {
        await persistProductImageBinding(productId, urlPath);
        applySavedProductImages(products);
        applySavedProductImages(catalogProducts);
      }
      await recordAudit(req.actor, 'product.image_upload', productId || file, { url: urlPath, size });
    }
  });
});
app.get('/product-images/:file', (req, res, next) => serveStoredImage(req, res, next, { storagePrefix: 'prodimg:', dir: PROD_IMG_DIR }));
app.put('/api/admin/blog-images', admin, (req, res) => {
  const postSlug = catalog.cleanSlug(req.query.postSlug || '') || 'blog';
  receiveStoredImage(req, res, {
    baseName: postSlug,
    storagePrefix: 'blogimg:',
    category: 'blog-image',
    dir: BLOG_IMG_DIR,
    urlPrefix: '/blog-images/',
    onSaved: async ({ urlPath, file, size }) => {
      await recordAudit(req.actor, 'blog.image_upload', postSlug || file, { url: urlPath, size });
    }
  });
});
app.get('/blog-images/:file', (req, res, next) => serveStoredImage(req, res, next, { storagePrefix: 'blogimg:', dir: BLOG_IMG_DIR }));
app.get('/api/admin/audit', nathan, (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: ((db.settings && db.settings.auditLogs) || []).slice().reverse().slice(0, 100) });
});

app.get('/api/admin/products', nathan, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (cat.ok === null && catalogOn()) await refreshCatalog();
  res.json(Object.assign(catView(), { actor: req.actor }));
});
app.post('/api/admin/products/sync', nathan, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  await syncCatalogForce();
  res.json(Object.assign(catView(), { actor: req.actor }));
});
app.post('/api/admin/products', nathan, async (req, res) => {
  const b = req.body || {};
  if (!catalogOn()) return err(res, 400, 'Stripe catalog sync is switched off (STRIPE_CATALOG=off).');
  const fields = validateProductFields(b, null);
  if (fields.error) return err(res, 400, fields.error);
  const prCheck = parsePriceCents(b.price);
  if (prCheck.error) return err(res, 400, prCheck.error);
  const reqId = claimProductReqId(b.requestId);
  if (reqId === false) return err(res, 409, 'Duplicate product submission ignored.');
  try {
    const result = await withProductLock(async () => {
      const dup = findProductCollision(fields.name, fields.slug, fields.alias, null);
      if (dup) return { status: 409, error: dup };
      const chosenImg = fields.image || catalog.PLACEHOLDER_IMG;
      fields.image = chosenImg;
      const md = buildStripeMeta(fields, fields.slug);
      const createBody = { name: fields.name, description: fields.description, active: b.active !== false, metadata: md };
      if (/^https?:\/\/\S+$/i.test(chosenImg)) createBody.images = [chosenImg];
      const sp = await stripe.products.create(createBody);
      try {
        const pr = await stripe.prices.create({ product: sp.id, currency: 'usd', unit_amount: prCheck.cents });
        await stripe.products.update(sp.id, { default_price: pr.id });
        await persistSlugBinding(sp.id, fields.slug);
        await persistProductImageBinding(fields.slug, chosenImg);
        await syncCatalogForce();
        await recordAudit(req.actor, 'product.create', fields.slug, { name: fields.name, priceUsd: prCheck.usd, image: chosenImg });
        return { status: 201, product: findCatalogRecord(fields.slug), stripeId: sp.id, priceId: pr.id };
      } catch (e) {
        await stripe.products.update(sp.id, { active: false, metadata: Object.assign({}, md, { archived: 'true' }) }).catch(() => { });
        throw e;
      }
    });
    if (result.error) { releaseProductReqId(reqId); return err(res, result.status, result.error); }
    res.status(201).json({ ok: true, actor: req.actor, product: result.product, stripeId: result.stripeId, priceId: result.priceId, catalog: catView() });
  } catch (e) {
    releaseProductReqId(reqId);
    sendStripeWriteErr(res, e, 'Could not create product in Stripe.');
  }
});
app.put('/api/admin/products/:id', nathan, async (req, res) => {
  if (!catalogOn()) return err(res, 400, 'Stripe catalog sync is switched off (STRIPE_CATALOG=off).');
  const b = req.body || {};
  let prCheck = null;
  if (b.price !== undefined && b.price !== null && String(b.price).trim() !== '') {
    prCheck = parsePriceCents(b.price);
    if (prCheck.error) return err(res, 400, prCheck.error);
  }
  try {
    const result = await withProductLock(async () => {
      const target = findCatalogRecord(req.params.id);
      if (!target) return { status: 404, error: 'Product not found.' };
      const fields = validateProductFields(b, target);
      if (fields.error) return { status: 400, error: fields.error };
      const dup = findProductCollision(fields.name, target.id, fields.alias, target.id);
      if (dup) return { status: 409, error: dup };
      const sp = await ensureStripeBacked(target);
      const exMd = sp.metadata || {};
      const slug = catalog.cleanSlug(exMd.slug) || target.id.replace(/--archived-[a-z0-9]+$/i, '');
      const hasActiveFlag = typeof b.active === 'boolean';
      const nextActive = hasActiveFlag ? b.active : (sp.active !== false);
      const nextImage = fields.image || target.image || catalog.PLACEHOLDER_IMG;
      fields.image = nextImage;
      const md = buildStripeMeta(fields, slug, {
        archived: hasActiveFlag && b.active ? 'false' : (exMd.archived || (target.archived ? 'true' : 'false')),
        archived_at: hasActiveFlag && b.active ? '' : (exMd.archived_at || target.archivedAt || '')
      });
      const patch = { name: fields.name, description: fields.description, active: nextActive, metadata: md };
      if (/^https?:\/\/\S+$/i.test(nextImage)) patch.images = [nextImage];
      await stripe.products.update(sp.id, patch);
      let priceChange = null;
      if (prCheck) {
        priceChange = await applyStripePriceChange(sp, target, prCheck.cents);
      }
      await persistSlugBinding(sp.id, slug);
      await persistProductImageBinding(slug, nextImage);
      await syncCatalogForce();
      await recordAudit(req.actor, 'product.update', slug, {
        name: fields.name,
        category: fields.category,
        image: nextImage,
        active: nextActive,
        ...(priceChange && !priceChange.unchanged ? { priceUsd: prCheck.usd, newPriceId: priceChange.priceId } : {})
      });
      return { status: 200, product: findCatalogRecord(slug) || findCatalogRecord(target.id) };
    });
    if (result.error) return err(res, result.status, result.error);
    res.json({ ok: true, actor: req.actor, product: result.product, catalog: catView() });
  } catch (e) { sendStripeWriteErr(res, e, 'Could not update product in Stripe.'); }
});
app.post('/api/admin/products/:id/price', nathan, async (req, res) => {
  if (!catalogOn()) return err(res, 400, 'Stripe catalog sync is switched off (STRIPE_CATALOG=off).');
  const prCheck = parsePriceCents((req.body || {}).price);
  if (prCheck.error) return err(res, 400, prCheck.error);
  try {
    const result = await withProductLock(async () => {
      const target = findCatalogRecord(req.params.id);
      if (!target) return { status: 404, error: 'Product not found.' };
      const sp = await ensureStripeBacked(target);
      const changed = await applyStripePriceChange(sp, target, prCheck.cents);
      if (changed.unchanged) return { status: 400, error: 'The new price is already the current Stripe price.' };
      await syncCatalogForce();
      await recordAudit(req.actor, 'product.price', target.id, { priceUsd: prCheck.usd, priceId: changed.priceId, oldPriceId: changed.oldPriceId });
      return { status: 200, priceId: changed.priceId, oldPriceId: changed.oldPriceId, unitAmount: prCheck.cents, product: findCatalogRecord(target.id) };
    });
    if (result.error) return err(res, result.status, result.error);
    res.json({ ok: true, actor: req.actor, priceId: result.priceId, oldPriceId: result.oldPriceId, unitAmount: result.unitAmount, product: result.product, catalog: catView() });
  } catch (e) { sendStripeWriteErr(res, e, 'Could not update product price in Stripe.'); }
});
app.post('/api/admin/products/:id/status', nathan, async (req, res) => {
  if (!catalogOn()) return err(res, 400, 'Stripe catalog sync is switched off (STRIPE_CATALOG=off).');
  const nextActive = (req.body || {}).active;
  if (typeof nextActive !== 'boolean') return err(res, 400, 'Pass active: true or false.');
  try {
    const result = await updateStripeProductLifecycle(req.params.id, nextActive, () => ({ archived: 'false', archived_at: '' }));
    if (result.error) return err(res, result.status, result.error);
    await recordAudit(req.actor, nextActive ? 'product.activate' : 'product.deactivate', req.params.id, { active: nextActive });
    res.json({ ok: true, actor: req.actor, active: nextActive, product: result.product, catalog: catView() });
  } catch (e) { sendStripeWriteErr(res, e, 'Could not update product status in Stripe.'); }
});
app.post('/api/admin/products/:id/archive', nathan, async (req, res) => {
  if (!catalogOn()) return err(res, 400, 'Stripe catalog sync is switched off (STRIPE_CATALOG=off).');
  try {
    const result = await updateStripeProductLifecycle(req.params.id, false, () => ({ archived: 'true', archived_at: now() }));
    if (result.error) return err(res, result.status, result.error);
    await recordAudit(req.actor, 'product.archive', req.params.id, { archived: true });
    res.json({ ok: true, actor: req.actor, archived: true, product: result.product, catalog: catView() });
  } catch (e) { sendStripeWriteErr(res, e, 'Could not archive product in Stripe.'); }
});
app.get('/api/admin/stripe/payments', admin, async (req, res) => {
  try {
    const list = await stripe.charges.list({ limit: 40 }), mode = stripeMode();
    res.json({
      mode, items: list.data.map(c => {
        const o = c.payment_intent && db.orders.find(x => x.payment_intent === (typeof c.payment_intent === 'string' ? c.payment_intent : c.payment_intent.id));
        const pi = typeof c.payment_intent === 'string' ? c.payment_intent : c.payment_intent && c.payment_intent.id;
        return { id: c.id, paymentIntent: pi || '', amount: c.amount, refunded: c.amount_refunded || 0, currency: c.currency, status: c.status, paid: !!c.paid, email: (c.billing_details && c.billing_details.email) || c.receipt_email || '', created: new Date(c.created * 1000).toISOString(), receipt: c.receipt_url || '', orderId: o ? o.id : null };
      })
    });
  } catch (e) { err(res, 502, 'Stripe said: ' + String(e.message || 'could not load payments').slice(0, 200)); }
});
app.get('/api/admin/users', admin, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    res.json(db.users.slice().reverse().map(u => ({ id: u.id, name: u.name, email: u.email, picture: u.picture, created_at: u.created_at, last_login: u.last_login, welcomed_at: u.welcomed_at, welcome_ok: !!u.welcome_ok, orders: userOrders(u).length })));
  } catch (e) { next(e); }
});
app.post('/api/admin/users', admin, async (req, res, next) => {
  try {
    const b = req.body || {}, u = db.users.find(x => x.id === b.id); if (!u) return err(res, 404, 'User not found');
    if (b.action === 'delete') {
      if (pg) await pg.deleteUserAndLogins(u.id);
      db.users = db.users.filter(x => x !== u); db.logins = db.logins.filter(l => l.userId !== u.id); save(); return res.json({ ok: true });
    }
    if (b.action === 'welcome') { await sendWelcome(u, baseUrl(req)); return res.json({ ok: true, sent: u.welcome_ok }); }
    err(res, 400, 'Bad action');
  } catch (e) { next(e); }
});
app.get('/api/admin/inbox', admin, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    res.json(db.inbox.slice(-300).reverse().map(m => Object.assign({}, m, {
      referenceId: m.referenceId || ('SUP-' + String(m.id).padStart(5, '0')),
      subject: m.subject || m.category || (m.kind === 'contact' ? 'General Support' : ''),
      notificationStatus: m.notificationStatus || (m.kind === 'contact' ? 'pending' : 'sent'),
      notificationRecipient: m.notificationRecipient || (m.kind === 'contact' ? SUPPORT_NOTIFICATION_EMAIL() : ''),
    })));
  } catch (e) { next(e); }
});
app.post('/api/admin/inbox/:id/retry', admin, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    const id = Number(req.params.id);
    const msgRec = db.inbox.find(x => Number(x.id) === id);
    if (!msgRec) return err(res, 404, 'Support message not found.');
    if (msgRec.kind !== 'contact') return err(res, 400, 'Notification retries apply only to support contact requests.');
    const result = await sendSupportNotification(msgRec);
    res.json({
      ok: true,
      alreadySent: !!result.alreadySent,
      sent: msgRec.notificationStatus === 'sent',
      message: msgRec,
    });
  } catch (e) { next(e); }
});
app.get('/api/admin/outbox', admin, async (req, res, next) => { try { if (pg) await pg.hydrateDb(db); res.json(db.outbox.slice(-100).reverse()); } catch (e) { next(e); } });
app.post('/api/admin/resend', admin, async (req, res, next) => {
  try {
    const id = (req.body || {}).id;
    const o = pg ? syncOrderCache(await pg.getOrderById(id)) : db.orders.find(x => x.id === id);
    if (!o || !isPaidLike(o) || !o.email) return err(res, 400, 'Order has no email or is not paid.');
    await mail(o.email, 'Your Trader WorkStation order', receipt(o));
    res.json({ ok: true });
  } catch (e) { next(e); }
});
const INV_META = {
  welcome: { title: 'Welcome Invitation', when: 'Sent once on a user\'s first Google sign-in', kind: 'Invitation' },
  signedIn: { title: 'Sign-In Security Notice', when: 'Sent after each Google sign-in', kind: 'Notification' },
  orderPlaced: { title: 'Order Confirmation', when: 'Sent when a checkout order is confirmed', kind: 'Notification' },
  paymentReceived: { title: 'Payment Receipt', when: 'Sent after Stripe confirms payment', kind: 'Notification' },
  subscriptionPending: { title: 'Subscription Pending Activation', when: 'Sent immediately after payment while waiting 72 hours for activation', kind: 'Notification' },
  subscriptionActivated: { title: 'Subscription Activated', when: 'Sent when subscription becomes active after the 72-hour waiting period', kind: 'Notification' },
  paymentFailed: { title: 'Payment Failed Notice', when: 'Sent when a payment attempt fails', kind: 'Reminder' },
  packSent: { title: 'Product Pack Delivered', when: 'Sent when the indicator ZIP pack is emailed', kind: 'Notification' },
  orderCompleted: { title: 'Download & Review Invitation', when: 'Sent after real product files are downloaded', kind: 'Invitation' },
  refundVerified: { title: 'Refund Request Under Review', when: 'Sent when a refund application is received', kind: 'Notification' },
  refundIssued: { title: 'Refund Processed', when: 'Sent after Stripe confirms a completed refund', kind: 'Notification' },
  refundNotVerified: { title: 'Refund Not Verified', when: 'Sent if a pending refund request is declined', kind: 'Notification' },
  'liveSession-day': { title: 'Live Session Day-Of Reminder', when: 'Sent on the morning of a scheduled live session', kind: 'Reminder' },
  'liveSession-soon': { title: 'Live Session 30-Min Reminder', when: 'Sent 30 minutes before a live session starts', kind: 'Reminder' },
};
const SAFE_ALL_USERS_TEMPLATES = new Set(['welcome', 'liveSession-day', 'liveSession-soon']);
const GMAIL_DAILY_LIMIT = 100;
const QUOTA_ERR_RE = /too many times|daily limit|quota|rate limit|limit exceeded|429/i;
const invRegistry = () => {
  const names = (twsEmails && Array.isArray(twsEmails.NAMES) ? twsEmails.NAMES : Object.keys(INV_META).filter(k => !k.startsWith('liveSession-'))).concat(['liveSession-day', 'liveSession-soon']);
  return names.map(id => Object.assign({
    id,
    title: id,
    when: 'Triggered by event',
    kind: 'Template',
    allowAllUsers: true,
    requiresTypedConfirm: !SAFE_ALL_USERS_TEMPLATES.has(id),
  }, INV_META[id] || {}));
};
const resolveSegment = seg => {
  const seen = new Map(), add = (email, name) => {
    const e = String(email || '').trim().toLowerCase();
    if (!validEmail(e) || seen.has(e)) return;
    seen.set(e, { email: e, name: String(name || e.split('@')[0]).slice(0, 100) });
  };
  if (seg === 'all_users') db.users.forEach(u => add(u.email, u.name));
  else if (String(seg).startsWith('buyers:')) {
    const pid = seg.slice(7);
    db.orders.filter(o => isPaidLike(o) && o.items.some(i => i.id === pid)).forEach(o => add(o.email, orderUser(o).name));
  } else if (String(seg).startsWith('registrants:')) {
    const sid = Number(seg.slice(12));
    db.inbox.filter(m => m.kind === 'live' && m.sessionId === sid).forEach(m => add(m.email, m.name));
  }
  return Array.from(seen.values());
};
const safePublicUrl = () => {
  const raw = String(process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  return raw && !/^https?:\/\/(localhost|127\.0\.0\.1)|trycloudflare\.com|ngrok/i.test(raw) ? raw : '';
};
const countSentToday = () => {
  const day = new Date().toISOString().slice(0, 10);
  const hist = twsEmails && twsEmails.getHistory ? twsEmails.getHistory() : [];
  const fromHist = hist.filter(h => h && h.status === 'sent' && String(h.date || '').slice(0, 10) === day).length;
  const fromOutbox = (db.outbox || []).filter(m => m && m.sent && String(m.created_at || '').slice(0, 10) === day).length;
  return Math.max(fromHist, fromOutbox);
};
app.get('/api/admin/invitations', nathan, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    const allUsers = resolveSegment('all_users');
    const segs = [{ id: 'all_users', label: 'All signed-in users (' + allUsers.length + ')' }]
      .concat(products.map(p => ({ id: 'buyers:' + p.id, label: 'Buyers: ' + p.name + ' (' + resolveSegment('buyers:' + p.id).length + ')' })))
      .concat((db.sessions || []).filter(s => !s.cancelled).map(s => ({ id: 'registrants:' + s.id, label: 'Registrants: ' + s.title + ' (' + resolveSegment('registrants:' + s.id).length + ')' })));
    const history = twsEmails && twsEmails.getHistory ? twsEmails.getHistory() : [];
    const pub = safePublicUrl();
    res.json({
      templates: invRegistry(),
      segments: segs,
      allUsersCount: allUsers.length,
      gmailDailyLimit: GMAIL_DAILY_LIMIT,
      sentToday: countSentToday(),
      history,
      publicSiteUrl: pub || 'https://traderworkstation.com',
      publicSiteConfigured: !!pub,
    });
  } catch (e) { next(e); }
});
app.get('/api/admin/invitations/preview', nathan, (req, res) => {
  if (!twsEmails || !twsEmails.renderPublicPreview) return err(res, 503, 'Email system not ready.');
  const tpl = String(req.query.template || '');
  if (!invRegistry().some(t => t.id === tpl)) return err(res, 404, 'Unknown template.');
  try {
    const rendered = twsEmails.renderPublicPreview(tpl);
    res.json({ template: tpl, subject: rendered.subject, html: rendered.html || '', text: rendered.text || '' });
  } catch (e) { err(res, 400, e.message || 'Could not preview template.'); }
});
const matchManualOrder = (tpl, email) => {
  const target = String(email || '').trim().toLowerCase();
  if (!target) return {};
  const mine = (db.orders || [])
    .filter(o => o && o.email && o.email.toLowerCase() === target)
    .slice()
    .sort((a, b) => String(b.paid_at || b.created_at || '').localeCompare(String(a.paid_at || a.created_at || '')));
  let o = null;
  if (tpl === 'orderPlaced' || tpl === 'paymentReceived') o = mine.find(x => isPaidLike(x)) || null;
  else if (tpl === 'subscriptionPending') o = mine.find(x => isPaidLike(x) && !x.activatedAt) || mine.find(x => isPaidLike(x)) || null;
  else if (tpl === 'subscriptionActivated') o = mine.find(x => isPaidLike(x) && x.activatedAt) || mine.find(x => isPaidLike(x)) || null;
  else if (tpl === 'packSent' || tpl === 'orderCompleted') o = mine.find(x => x.status === 'paid') || null;
  else if (tpl === 'paymentFailed') o = mine.find(x => x.status === 'pending' || x.status === 'failed') || null;
  else if (tpl === 'refundVerified') o = mine.find(x => x.status === 'refund_requested') || null;
  else if (tpl === 'refundIssued') o = mine.find(x => x.status === 'refunded') || null;
  else if (tpl === 'refundNotVerified') o = mine.find(x => x.refund_request && x.refund_request.decision === 'revoked') || null;
  if (!o) return {};
  const site = safePublicUrl() || 'https://traderworkstation.com';
  const ordMeta = {
    id: o.id,
    product: orderProductSummary(o),
    amount: money(o.amount),
    date: shortDate(o.paid_at || o.created_at),
    cardBrand: o.card_brand || '',
    cardLast4: o.card_last4 || '',
    transactionId: o.payment_intent || '',
    receiptUrl: o.receipt_url || '',
    deliveryDate: shortDate(o.pack_sent_at || o.paid_at || o.created_at),
    downloadDate: shortDate(o.downloaded_at || o.paid_at || o.created_at),
    requestDate: shortDate((o.refund_request && o.refund_request.requested_at) || o.paid_at || o.created_at),
    refundDate: shortDate((o.refund_request && o.refund_request.decided_at) || o.created_at),
    refundReference: o.refund_id || '',
    note: (o.refund_request && o.refund_request.decision_note) || o.admin_note || '',
    orderUrl: (o.status === 'paid' && o.session_id) ? (site + '/success.html?session_id=' + encodeURIComponent(o.session_id)) : (site + '/dashboard.html'),
  };
  if (isPaidLike(o)) Object.assign(ordMeta, buildSubEmailMeta(o));
  return ordMeta;
};
const nextActiveSession = () => {
  const pub = safePublicUrl() || 'https://traderworkstation.com';
  const upcoming = (db.sessions || [])
    .filter(s => s && !s.cancelled && new Date(s.start || s.startsAt || 0).getTime() > Date.now())
    .slice()
    .sort((a, b) => new Date(a.start || a.startsAt).getTime() - new Date(b.start || b.startsAt).getTime());
  const s = upcoming[0];
  if (!s) return null;
  const admJoin = String(s.joinUrl || '').trim();
  const safeJoin = /^https?:\/\//i.test(admJoin) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)|trycloudflare\.com|ngrok/i.test(admJoin) ? admJoin : '';
  return {
    id: s.id,
    title: s.title || 'Live session with Nathan',
    startsAt: new Date(s.start || s.startsAt).toISOString(),
    joinUrl: safeJoin || (pub + '/live.html'),
  };
};
app.post('/api/admin/invitations/send', nathan, async (req, res, next) => {
  try {
    if (!twsEmails || !twsEmails.sendManualTemplate) return err(res, 503, 'Email system not ready.');
    if (pg) await pg.hydrateDb(db);
    const b = req.body || {}, tpl = String(b.template || '');
    if (!invRegistry().some(t => t.id === tpl)) return err(res, 400, 'Unknown template.');
    const mode = b.mode === 'all_users' ? 'all_users' : (b.mode === 'segment' ? 'segment' : 'single');
    if (mode !== 'single' && !SAFE_ALL_USERS_TEMPLATES.has(tpl) && String(b.confirmPhrase || '').trim() !== 'SEND ALL') {
      return err(res, 400, 'Please type SEND ALL to send this email template to all users.');
    }
    let recipients = [], segLabel = '';
    if (mode === 'all_users') {
      segLabel = 'all_users';
      recipients = resolveSegment('all_users');
      if (!recipients.length) return err(res, 400, 'No signed-in users found.');
    } else if (mode === 'segment') {
      segLabel = String(b.segment || '');
      recipients = resolveSegment(segLabel);
      if (!recipients.length) return err(res, 400, 'No valid recipients found in that segment.');
    } else {
      const e = String(b.email || '').trim().toLowerCase();
      if (!validEmail(e)) return err(res, 400, 'Please enter a valid recipient email address.');
      const known = db.users.find(u => u.email && u.email.toLowerCase() === e);
      recipients = [{ email: e, name: (known && known.name) || String(b.name || e.split('@')[0]) }];
    }
    const results = [];
    let dailyLimitReached = false;
    const liveSess = (tpl === 'liveSession-day' || tpl === 'liveSession-soon') ? nextActiveSession() : null;
    const batchSize = mode === 'single' ? 1 : 4;
    for (let i = 0; i < recipients.length; i += batchSize) {
      if (dailyLimitReached) {
        for (const r of recipients.slice(i)) {
          results.push({ recipient: r.email, status: 'failed', reason: 'daily_limit', error: 'Gmail script daily limit (100 recipients/day) reached — not sent.' });
        }
        break;
      }
      const chunk = recipients.slice(i, i + batchSize);
      const chunkOut = await Promise.all(chunk.map(async r => {
        const uRec = db.users.find(u => u.email && u.email.toLowerCase() === r.email) || null;
        const extra = tpl === 'welcome' && uRec && uRec.created_at
          ? { registrationDate: shortDate(uRec.created_at) }
          : (tpl === 'signedIn' && uRec && uRec.last_login ? { time: shortDate(uRec.last_login) } : {});
        const order = matchManualOrder(tpl, r.email);
        if (mode === 'single' && !order.id) extra.testSample = true;
        const out = await twsEmails.sendManualTemplate({ template: tpl, to: r.email, name: r.name, order, session: liveSess, extra, forceResend: !!b.forceResend, segment: segLabel });
        return { recipient: r.email, status: out.status || (out.sent ? 'sent' : 'failed'), reason: out.reason || '', error: out.error || '' };
      }));
      for (const item of chunkOut) {
        results.push(item);
        if (item.status === 'failed' && QUOTA_ERR_RE.test(item.error)) dailyLimitReached = true;
      }
    }
    const counts = { total: results.length, sent: 0, dryRun: 0, skipped: 0, failed: 0 };
    for (const r of results) {
      if (r.status === 'sent') counts.sent++;
      else if (r.status === 'dry-run') counts.dryRun++;
      else if (r.status === 'skipped') counts.skipped++;
      else counts.failed++;
    }
    const notSent = results.filter(r => r.status !== 'sent' && r.status !== 'dry-run');
    res.json({ ok: true, results, summary: Object.assign({ dailyLimitReached }, counts), notSent, history: twsEmails.getHistory() });
  } catch (e) { next(e); }
});
app.post('/api/admin/refund', admin, async (req, res) => {
  const { id, action, note } = req.body || {};
  const o = pg ? syncOrderCache(await pg.getOrderById(id)) : db.orders.find(x => x.id === id);
  if (!['approve', 'reject'].includes(action)) return err(res, 400, 'Bad action');
  if (!o || !isPaidLike(o) || (action === 'reject' && o.status !== 'refund_requested')) return err(res, 400, 'Order cannot be changed.');
  const note_ = String(note || '').slice(0, 500);
  const decide = decision => { if (o.refund_request) { o.refund_request.decision = decision; o.refund_request.decided_at = now(); o.refund_request.decision_note = note_; } };
  // Revoke: the request is declined. The customer is emailed and can apply again.
  if (action === 'reject') {
    o.status = 'paid'; o.admin_note = note_; decide('revoked');
    if (pg) syncOrderCache(await pg.updateOrderFields(o.id, { status: 'paid', admin_note: note_, refund_request: o.refund_request || null })); else save();
    refundMail(o, 'revoked', { note: note_ }); return res.json({ ok: true });
  }
  // Verify: refund through Stripe, then the customer is emailed.
  if (!o.payment_intent) return err(res, 400, 'Cannot confirm Stripe refund: no Stripe payment intent on this order.');
  try {
    const ref = await stripe.refunds.create({ payment_intent: o.payment_intent });
    if (!ref || !ref.id || ref.status === 'failed' || ref.status === 'canceled') {
      return err(res, 502, 'Stripe did not confirm the refund' + (ref && ref.failure_reason ? ': ' + ref.failure_reason : '.'));
    }
    o.refund_id = ref.id; o.admin_note = note_;
    if (ref.status === 'succeeded') {
      o.status = 'refunded'; revokeOnRefund(o); decide('verified');
      if (pg) syncOrderCache(await pg.updateOrderFields(o.id, { status: 'refunded', refund_id: ref.id, admin_note: note_, ts: o.ts || null, refund_request: o.refund_request || null, activatedAt: null, items: o.items || [] })); else save();
      refundMail(o, 'verified', { ref: ref.id });
      return res.json({ ok: true });
    }
    decide('verified');
    if (pg) syncOrderCache(await pg.updateOrderFields(o.id, { refund_id: ref.id, admin_note: note_, refund_request: o.refund_request || null })); else save();
    return res.json({ ok: true, pending: true });
  } catch (e) { console.error('refund failed:', e.message); err(res, 502, 'Stripe refused the refund: ' + e.message); }
});
app.get('/api/admin/refunds', admin, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    res.set('Cache-Control', 'no-store');
    res.json(db.orders.filter(o => !isDashboardExcludedQaOrder(o) && (o.refund_request || o.status === 'refund_requested')).slice().reverse().map(o => {
      const r = o.refund_request || {};
      const status = o.status === 'refunded' || r.decision === 'verified' ? 'verified' : o.status === 'refund_requested' ? 'requested' : (r.decision || 'none');
      return { id: o.id, email: o.email || '', name: orderUser(o).name || '', product: orderProductSummary(o), amount: o.amount, order_status: o.status, reason: r.reason || o.refund_reason || '', delivery_email: r.delivery_email || '', payment_date: r.payment_date || '', requested_at: r.requested_at || null, decided_at: r.decided_at || null, decision_note: r.decision_note || '', status, proof: r.proof ? { name: r.proof.name, size: r.proof.size, uploaded_at: r.proof.uploaded_at } : null };
    }));
  } catch (e) { next(e); }
});
app.get('/api/admin/refund-proof/:id', admin, async (req, res, next) => {
  try {
    const o = pg ? syncOrderCache(await pg.getOrderById(Number(req.params.id))) : db.orders.find(x => String(x.id) === String(req.params.id));
    const f = o && o.refund_request && o.refund_request.proof && o.refund_request.proof.file;
    if (!f || !/^\d+-[a-f0-9]{16}\.pdf$/.test(f)) return err(res, 404, 'No proof was uploaded for this refund.');
    if (pg) {
      const stored = await pg.getStoredFile('proof:' + f);
      if (!stored) return err(res, 404, 'The proof file is missing from the server.');
      res.set('Cache-Control', 'no-store'); res.type('application/pdf'); return res.send(stored.data);
    }
    const full = path.join(PROOF_DIR, f);
    if (!fs.existsSync(full)) return err(res, 404, 'The proof file is missing from the server.');
    res.set('Cache-Control', 'no-store'); res.type('application/pdf'); res.sendFile(full);
  } catch (e) { next(e); }
});
// Customer ID verification dashboard API routes removed alongside the Customer ID verification workflow.
app.get('/api/admin/reviews', admin, (req, res) => res.json(db.reviews.slice().reverse()));
app.post('/api/admin/reviews', admin, async (req, res, next) => {
  try {
    const { id, action } = req.body || {}, r = db.reviews.find(x => x.id === id);
    if (!r) return err(res, 404, 'Review not found.');
    if (action === 'hide') { r.hidden = true; if (pg) await pg.setReviewHidden(r.id, true); }
    else if (action === 'show') { r.hidden = false; if (pg) await pg.setReviewHidden(r.id, false); }
    else if (action === 'delete') { if (pg) await pg.deleteReview(r.id); db.reviews = db.reviews.filter(x => x !== r); }
    else return err(res, 400, 'Bad action');
    save(); res.json({ ok: true });
  } catch (e) { next(e); }
});
app.get('/api/admin/codes', admin, async (req, res, next) => {
  try {
    if (pg) await pg.hydrateDb(db);
    res.set('Cache-Control', 'no-store');
    const items = (db.codes || []).map(c => Object.assign({}, c, { status: discountStatus(c) }));
    res.json({ items, activeDiscount: publicDiscountView() });
  } catch (e) { next(e); }
});
async function upsertAdminDiscount(req, res, overrideCode) {
  const b = req.body || {};
  const code = String(overrideCode || b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
  const pct = Math.round(+b.percent);
  if (!code || !(pct >= 1 && pct <= 90)) return err(res, 400, 'Enter a discount name/code and a percent from 1 to 90.');
  const sd = parseDateBound(b.starts, false); if (sd.error) return err(res, 400, sd.error);
  const ed = parseDateBound(b.expires, true); if (ed.error) return err(res, 400, ed.error);
  if (sd.value && ed.value && new Date(ed.value) <= new Date(sd.value)) return err(res, 400, 'Expiry date must be after start date.');
  const mu = Math.round(+b.maxUses) || 0;
  const wantActive = b.active !== false;
  if (wantActive && ed.value && new Date(ed.value) <= new Date()) return err(res, 400, 'Cannot activate an already expired discount.');
  let existing = db.codes.find(x => x.code === code);
  if (overrideCode && !existing) return err(res, 404, 'Discount not found.');
  if (!overrideCode && b.action !== 'edit' && existing) return err(res, 400, 'That discount code already exists.');
  if (wantActive) await deactivateOtherDiscounts(code);
  const ts = now();
  if (existing) {
    Object.assign(existing, {
      percent: pct,
      active: wantActive,
      max_uses: mu > 0 ? mu : null,
      starts_at: sd.value,
      expires_at: ed.value,
      updated_at: ts
    });
    if (pg) await pg.upsertCode(existing); else save();
    await recordAudit(req.actor, 'discount.update', code, { percent: pct, active: wantActive });
    return res.json({ ok: true, item: Object.assign({}, existing, { status: discountStatus(existing) }), activeDiscount: publicDiscountView() });
  }
  const codeRec = { code, percent: pct, active: wantActive, used: 0, max_uses: mu > 0 ? mu : null, starts_at: sd.value, expires_at: ed.value, created_at: ts, updated_at: ts };
  if (pg) await pg.upsertCode(codeRec);
  db.codes.push(codeRec); save();
  await recordAudit(req.actor, 'discount.create', code, { percent: pct, active: wantActive });
  res.json({ ok: true, item: Object.assign({}, codeRec, { status: discountStatus(codeRec) }), activeDiscount: publicDiscountView() });
}
app.put('/api/admin/codes/:code', admin, async (req, res, next) => {
  try { await upsertAdminDiscount(req, res, req.params.code); } catch (e) { next(e); }
});
app.post('/api/admin/codes', admin, async (req, res, next) => {
  try {
    const b = req.body || {}, code = String(b.code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 30);
    if (b.action === 'toggle') {
      const c = db.codes.find(x => x.code === code); if (!c) return err(res, 404, 'Discount not found');
      const nextActive = !c.active;
      if (nextActive) {
        if (c.expires_at && new Date(c.expires_at) <= new Date()) return err(res, 400, 'That discount has expired. Edit the expiry date before activating it.');
        if (c.max_uses && (c.used || 0) >= c.max_uses) return err(res, 400, 'That discount has reached its usage limit.');
        await deactivateOtherDiscounts(code);
      }
      c.active = nextActive; c.updated_at = now();
      if (pg) await pg.upsertCode(c); else save();
      await recordAudit(req.actor, 'discount.toggle', code, { active: nextActive });
      return res.json({ ok: true, active: nextActive, activeDiscount: publicDiscountView() });
    }
    if (b.action === 'delete') {
      if (pg) await pg.deleteCode(code);
      db.codes = db.codes.filter(x => x.code !== code); save();
      await recordAudit(req.actor, 'discount.delete', code, {});
      return res.json({ ok: true, activeDiscount: publicDiscountView() });
    }
    await upsertAdminDiscount(req, res, b.action === 'edit' ? code : null);
  } catch (e) { next(e); }
});
app.get('/api/admin/posts', admin, (req, res) => res.json(db.posts.slice().sort((a, b) => b.date.localeCompare(a.date))));
app.post('/api/admin/posts', admin, async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.action === 'delete') { if (pg) await pg.deletePost(b.id); db.posts = db.posts.filter(p => p.id !== b.id); save(); return res.json({ ok: true }); }
    const title = String(b.title || '').trim().slice(0, 140), body = String(b.body || '').trim().slice(0, 20000);
    if (!title || !body) return err(res, 400, 'A title and text are required.');
    const rawImg = b.image !== undefined ? String(b.image || '').trim().slice(0, 500) : undefined;
    if (rawImg !== undefined && rawImg !== '' && !/^https?:\/\/\S+$/i.test(rawImg) && !/^\/(?:images|blog-images)\/[\w.\-\/]+$/i.test(rawImg)) {
      return err(res, 400, 'Blog image must be an uploaded blog image, /images/... path, or https:// URL.');
    }
    const cat = String(b.category || 'Strategy').slice(0, 30), excerpt = String(b.excerpt || body.replace(/^## .*$/gm, '').trim().slice(0, 140)).slice(0, 220);
    const readMin = Math.max(1, Math.round(body.split(/\s+/).length / 200)), pub = b.published !== false;
    let p = b.id && db.posts.find(x => x.id === b.id);
    if (p) {
      const nextImg = rawImg !== undefined ? (rawImg || catalog.PLACEHOLDER_IMG) : (p.image || catalog.PLACEHOLDER_IMG);
      Object.assign(p, { title, body, category: cat, excerpt, readMin, published: pub, image: nextImg });
      if (pg) await pg.upsertPost(p);
    } else {
      let slug = slugify(title) || 'post', n = 2; while (db.posts.some(x => x.slug === slug)) slug = slugify(title) + '-' + n++;
      p = { id: await nextId(), slug, title, body, category: cat, excerpt, readMin, published: pub, date: now(), image: (rawImg && rawImg.length) ? rawImg : catalog.PLACEHOLDER_IMG };
      if (pg) await pg.upsertPost(p);
      db.posts.push(p);
    }
    save(); res.json({ ok: true, post: p });
  } catch (e) { next(e); }
});

const assistantMod = require('./assistant')(app, {
  db, products, byId, byIdOrAlias, REFUND_DAYS, admin, err, save, limited, isPaidLike, now, liveText, DATA, currentUser, userOrders,
  pg, nextId, resolveUser: resolveCurrentUser, resolveUserOrders,
});

// ---- live market ticker: cached so visitors never hit the data providers directly ----
// Crypto: Binance public market data (no key). US stocks/ETFs: Finnhub (free key in FINNHUB_API_KEY).
const symList = (v, d) => String(v || d).split(',').map(x => x.trim().toUpperCase()).filter(x => /^[A-Z0-9.\-]{1,10}$/.test(x)).slice(0, 12);
const T_CRYPTO = symList(process.env.TICKER_CRYPTO, 'BTC,ETH,SOL,BNB,XRP'), T_STOCKS = symList(process.env.TICKER_STOCKS, 'SPY,QQQ,AAPL,MSFT,NVDA,TSLA,AMZN');
const TNAMES = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', BNB: 'BNB', XRP: 'XRP', SPY: 'S&P 500 ETF', QQQ: 'Nasdaq 100 ETF', DIA: 'Dow ETF', AAPL: 'Apple', MSFT: 'Microsoft', NVDA: 'Nvidia', TSLA: 'Tesla', AMZN: 'Amazon' };
let tick = { at: 0, items: [], okAt: { crypto: 0, stock: 0 } }, tickBusy = null;
const getJson = async (url) => { const r = await fetch(url, { signal: AbortSignal.timeout(6000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
async function loadTicker() {
  const fresh = { crypto: [], stock: [] };
  const jobs = [(async () => {
    const arr = await getJson((process.env.BINANCE_URL || 'https://data-api.binance.vision') + '/api/v3/ticker/24hr?symbols=' + encodeURIComponent(JSON.stringify(T_CRYPTO.map(x => x + 'USDT'))));
    for (const x of T_CRYPTO) { const a = arr.find(q => q.symbol === x + 'USDT'); if (a && +a.lastPrice > 0) fresh.crypto.push({ symbol: x, name: TNAMES[x] || x, kind: 'crypto', price: +a.lastPrice, change: +a.priceChange || 0, pct: +a.priceChangePercent || 0, closed: false }); }
  })()];
  if (process.env.FINNHUB_API_KEY) jobs.push((async () => {
    const rs = await Promise.allSettled(T_STOCKS.map(async x => {
      const q = await getJson((process.env.FINNHUB_URL || 'https://finnhub.io/api/v1') + '/quote?symbol=' + encodeURIComponent(x) + '&token=' + encodeURIComponent(process.env.FINNHUB_API_KEY));
      if (!q || !(q.c > 0)) return null;
      return { symbol: x, name: TNAMES[x] || x, kind: 'stock', price: q.c, change: q.d || 0, pct: q.dp || 0, closed: !q.t || Date.now() / 1000 - q.t > 1800 };
    }));
    rs.forEach(r => { if (r.status === 'fulfilled' && r.value) fresh.stock.push(r.value); });
  })());
  (await Promise.allSettled(jobs)).forEach(r => { if (r.status === 'rejected') console.error('ticker:', r.reason.message); });
  const t = Date.now(), prev = tick.items, okAt = Object.assign({}, tick.okAt);
  const keep = k => { if (fresh[k].length) { okAt[k] = t; return fresh[k]; } return t - okAt[k] < 600000 ? prev.filter(i => i.kind === k) : []; };
  tick = { at: t, okAt, items: [].concat(keep('stock'), keep('crypto')) };
}
const getTicker = () => {
  if (Date.now() - tick.at < (+process.env.TICKER_CACHE_MS || 15000)) return Promise.resolve(tick);
  return tickBusy || (tickBusy = loadTicker().then(() => tick).finally(() => { tickBusy = null; }));
};
app.get('/api/ticker', async (req, res) => {
  res.set('Cache-Control', 'public, max-age=10');
  if (process.env.TICKER === 'off') return res.json({ items: [], sources: [] });
  try { const t = await getTicker(); res.json({ updated: new Date(t.at).toISOString(), items: t.items, sources: ['Binance'].concat(process.env.FINNHUB_API_KEY ? ['Finnhub'] : []) }); }
  catch (e) { res.json({ items: tick.items, sources: [] }); }
});

// ---- strategies: admin uploads PDF, video, AI audio and English captions ----
const UP = path.join(DATA, 'uploads'); if (!pg) fs.mkdirSync(UP, { recursive: true });
const PG_MAX_FILE_BYTES = (Number(process.env.PG_MAX_FILE_MB) || 25) * 1048576;
const MAXV = +process.env.MAX_VIDEO_MB || 1000;
const KINDS = {
  pdf: { exts: { pdf: 'application/pdf' }, max: 100 },
  video: { exts: { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm' }, max: MAXV },
  audio: { exts: { mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg' }, max: 200 },
  captions: { exts: { vtt: 'text/vtt; charset=utf-8', srt: 'text/vtt; charset=utf-8' }, max: 2 },
  image: { exts: { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }, max: 8 }
};
function magicOk(kind, ext, h) {
  const t = h.toString('latin1');
  if (kind === 'pdf') return t.startsWith('%PDF-');
  if (kind === 'video') return ext === 'webm' ? (h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) : t.slice(4, 8) === 'ftyp';
  if (kind === 'audio') return ext === 'mp3' ? (t.startsWith('ID3') || (h[0] === 0xff && (h[1] & 0xe0) === 0xe0)) : ext === 'm4a' ? t.slice(4, 8) === 'ftyp' : ext === 'wav' ? t.startsWith('RIFF') : t.startsWith('OggS');
  if (kind === 'image') return ext === 'png' ? t.startsWith('\x89PNG') : ext === 'webp' ? t.startsWith('RIFF') : (h[0] === 0xff && h[1] === 0xd8);
  return true;
}
const toVtt = txt => { txt = txt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); return /^WEBVTT/.test(txt) ? txt : 'WEBVTT\n\n' + txt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'); };
const upFile = u => path.join(UP, u.id + '.' + u.ext);
function addUpload(kind, name, ext, size) {
  const id = crypto.randomBytes(12).toString('hex');
  db.uploads[id] = { id, kind, name, ext, size, mime: KINDS[kind].exts[ext] || 'application/octet-stream', storageKey: 'upload:' + id + '.' + ext, created: now() }; return db.uploads[id];
}
function dropUpload(id) {
  const u = db.uploads[id]; if (!u) return;
  if (pg) {
    const sk = u.storageKey || ('upload:' + u.id + '.' + u.ext);
    pg.deleteStoredFile(sk).catch(() => { });
    pg.deleteUploadMeta(id).catch(() => { });
    storedFileKeys.delete(sk);
  } else fs.unlink(upFile(u), () => { });
  delete db.uploads[id];
}
app.put('/api/admin/upload', admin, (req, res) => {
  const kind = String(req.query.kind || ''), k = KINDS[kind];
  if (!k) return err(res, 400, 'Unknown file type.');
  const orig = path.basename(String(req.query.name || 'file')).replace(/[^\w.\- ]/g, '_').slice(0, 120), ext = (orig.split('.').pop() || '').toLowerCase();
  if (!k.exts[ext]) return err(res, 400, 'For ' + kind + ' use: ' + Object.keys(k.exts).join(', ') + '.');
  const max = pg ? Math.min(k.max * 1048576, PG_MAX_FILE_BYTES) : k.max * 1048576;
  if (+req.get('content-length') > max) return err(res, 413, 'File is too large (limit ' + Math.round(max / 1048576) + ' MB).');
  if (pg) {
    const bufs = []; let size = 0, head = Buffer.alloc(0), done = false;
    const reject = (code, msg) => { if (done) return; done = true; if (!res.headersSent) err(res, code, msg); };
    req.on('data', c => { size += c.length; if (head.length < 16) head = Buffer.concat([head, c]).slice(0, 16); if (size > max) reject(413, 'File is too large (limit ' + Math.round(max / 1048576) + ' MB).'); else if (!done) bufs.push(c); });
    req.on('aborted', () => reject(400, 'Upload interrupted.')); req.on('error', () => reject(400, 'Upload interrupted.'));
    req.on('end', async () => {
      if (done) return;
      if (!size) return reject(400, 'The file is empty.');
      if (!magicOk(kind, ext, head)) return reject(400, 'That does not look like a real ' + ext.toUpperCase() + ' file.');
      let buf = Buffer.concat(bufs);
      const storedExt = kind === 'captions' ? 'vtt' : ext;
      if (kind === 'captions') { buf = Buffer.from(toVtt(buf.toString('utf8')), 'utf8'); size = buf.length; }
      const u = addUpload(kind, orig, storedExt, size);
      try {
        await pg.putStoredFile({ storageKey: u.storageKey, category: 'upload', filename: u.name, mime: u.mime, data: buf });
        await pg.insertUploadMeta(u);
        storedFileKeys.add(u.storageKey);
        done = true; res.json({ id: u.id, name: u.name, size: u.size, kind });
      } catch (e) { delete db.uploads[u.id]; reject(500, 'Could not save the file.'); }
    });
    return;
  }
  const tmp = path.join(UP, crypto.randomBytes(8).toString('hex') + '.part'), out = fs.createWriteStream(tmp);
  let size = 0, head = Buffer.alloc(0), done = false;
  const reject = (code, msg) => { if (done) return; done = true; out.destroy(); fs.unlink(tmp, () => { }); if (!res.headersSent) err(res, code, msg); };
  req.on('data', c => { size += c.length; if (head.length < 16) head = Buffer.concat([head, c]).slice(0, 16); if (size > max) { req.unpipe(out); reject(413, 'File is too large (limit ' + k.max + ' MB).'); } });
  req.on('aborted', () => reject(400, 'Upload interrupted.')); req.on('error', () => reject(400, 'Upload interrupted.'));
  out.on('error', () => reject(500, 'Could not save the file.'));
  out.on('finish', () => {
    if (done) return;
    if (!size) return reject(400, 'The file is empty.');
    if (!magicOk(kind, ext, head)) return reject(400, 'That does not look like a real ' + ext.toUpperCase() + ' file.');
    const stored = kind === 'captions' ? 'vtt' : ext, u = addUpload(kind, orig, stored, size);
    try {
      if (kind === 'captions') { const t = fs.readFileSync(tmp, 'utf8'); fs.writeFileSync(tmp, toVtt(t)); u.size = fs.statSync(tmp).size; }
      fs.renameSync(tmp, upFile(u)); done = true; save(); res.json({ id: u.id, name: u.name, size: u.size, kind });
    } catch (e) { delete db.uploads[u.id]; reject(500, 'Could not save the file.'); }
  });
  req.pipe(out);
});
function splitText(t, n) { const out = []; let cur = ''; for (const s of t.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/)) { if ((cur + ' ' + s).length > n && cur) { out.push(cur); cur = ''; } cur = (cur ? cur + ' ' : '') + s; while (cur.length > n) { out.push(cur.slice(0, n)); cur = cur.slice(n); } } if (cur.trim()) out.push(cur); return out; }
async function ttsMp3(text) {
  const key = process.env.OPENAI_API_KEY; if (!key) throw new Error('AI voice is not set up. Add OPENAI_API_KEY to .env, or upload an audio file.');
  const bufs = [];
  for (const c of splitText(text, 3800)) {
    const r = await fetch(process.env.TTS_URL || 'https://api.openai.com/v1/audio/speech', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: process.env.TTS_MODEL || 'tts-1', voice: process.env.TTS_VOICE || 'alloy', input: c, response_format: 'mp3' })
    });
    if (!r.ok) throw new Error('The voice service answered HTTP ' + r.status + '.'); bufs.push(Buffer.from(await r.arrayBuffer()));
  }
  return Buffer.concat(bufs);
}
const stratImg = s => s.files.image ? '/media/' + s.files.image : '/images/guide-' + (s.id % 4 + 1) + '.jpg';
const stratCard = s => ({ slug: s.slug, title: s.title, category: s.category, summary: s.summary, image: stratImg(s), date: s.date, has: { video: !!s.files.video, pdf: !!s.files.pdf, audio: !!s.files.audio, captions: !!s.files.captions } });
app.get('/api/strategies', (req, res) => res.json(db.strategies.filter(s => s.published).sort((a, b) => b.date.localeCompare(a.date)).map(stratCard)));
app.get('/api/strategies/:slug', (req, res) => {
  const s = db.strategies.find(x => x.slug === req.params.slug && x.published); if (!s) return err(res, 404, 'Not found');
  const f = k => s.files[k] ? { url: '/media/' + s.files[k], name: db.uploads[s.files[k]].name, size: db.uploads[s.files[k]].size, mime: db.uploads[s.files[k]].mime } : null;
  res.json(Object.assign(stratCard(s), { body: s.body, aiAudio: s.aiAudio, files: { pdf: f('pdf'), video: f('video'), audio: f('audio'), captions: f('captions') } }));
});
app.get('/media/:id', async (req, res, next) => {
  try {
    const u = db.uploads[req.params.id];
    if (!u || !db.strategies.some(s => s.published && Object.values(s.files).includes(u.id))) return res.status(404).send('Not found.');
    if (pg) {
      const sk = u.storageKey || ('upload:' + u.id + '.' + u.ext);
      const stored = await pg.getStoredFile(sk);
      if (!stored) return res.status(404).send('Not found.');
      const total = stored.data.length;
      res.setHeader('Content-Type', u.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Accept-Ranges', 'bytes');
      if (u.kind === 'pdf') res.setHeader('Content-Disposition', (req.query.download ? 'attachment' : 'inline') + '; filename="' + u.name.replace(/"/g, '') + '"');
      const rng = String(req.headers.range || '');
      const m = /^bytes=(\d*)-(\d*)$/.exec(rng);
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (start >= total || start > end) return res.status(416).set('Content-Range', 'bytes */' + total).end();
        res.status(206).set({ 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) });
        return res.send(stored.data.subarray(start, end + 1));
      }
      return res.send(stored.data);
    }
    if (!fs.existsSync(upFile(u))) return res.status(404).send('Not found.');
    res.setHeader('Content-Type', u.mime); res.setHeader('X-Content-Type-Options', 'nosniff');
    if (u.kind === 'pdf') res.setHeader('Content-Disposition', (req.query.download ? 'attachment' : 'inline') + '; filename="' + u.name.replace(/"/g, '') + '"');
    res.sendFile(upFile(u));
  } catch (e) { next(e); }
});

// ---- pages (with search-engine tags filled in on the server) ----
function sendPage(res, file, meta) {
  let html = fs.readFileSync(path.join(PUB, file), 'utf8');
  if (meta) {
    const t = esc(meta.title), d = esc(meta.desc);
    html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + t + '</title>').replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + d + '">');
    html = html.replace('</head>', '<meta property="og:title" content="' + t + '"><meta property="og:description" content="' + d + '"><meta property="og:type" content="' + (meta.type || 'website') + '">' + (meta.image ? '<meta property="og:image" content="' + esc(meta.image) + '">' : '') + (meta.ld ? '<script type="application/ld+json">' + JSON.stringify(meta.ld).replace(/</g, '\\u003c') + '</script>' : '') + '</head>');
  }
  res.type('html').send(html);
}
const page = f => (req, res) => sendPage(res, f);
for (const r of ['/products', '/shop', '/shop.html']) app.get(r, page('products.html'));
app.get('/subscriptions', page('subscriptions.html'));
app.get('/blog', page('blog.html'));
app.get('/strategies', page('strategies.html'));
app.get('/strategies/:slug', (req, res) => {
  const s = db.strategies.find(x => x.slug === req.params.slug && x.published);
  if (!s) return res.status(404).send(fs.readFileSync(path.join(PUB, '404.html'), 'utf8'));
  sendPage(res, 'strategy.html', { title: s.title + ' | Trader WorkStation', desc: s.summary, type: 'article', image: baseUrl(req) + stratImg(s) });
});
app.get('/p/:id', (req, res) => {
  const p = byIdOrAlias(req.params.id);
  if (!p) return res.status(404).send(fs.readFileSync(path.join(PUB, '404.html'), 'utf8'));
  const b = baseUrl(req);
  sendPage(res, 'product.html', {
    title: p.name + ' | Trader WorkStation', desc: p.tagline + ' ' + p.format + ' guide. Educational use only.', type: 'product', image: absImg(b, p.image),
    ld: { '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description, image: absImg(b, p.image), offers: { '@type': 'Offer', price: p.price.toFixed(2), priceCurrency: 'USD', availability: 'https://schema.org/InStock', url: b + '/p/' + p.id } }
  });
});
app.get('/blog/:slug', (req, res) => {
  const p = db.posts.find(x => x.slug === req.params.slug && x.published);
  if (!p) return res.status(404).send(fs.readFileSync(path.join(PUB, '404.html'), 'utf8'));
  sendPage(res, 'post.html', { title: p.title + ' | Trader WorkStation', desc: p.excerpt, type: 'article', image: baseUrl(req) + p.image });
});
app.get('/robots.txt', (req, res) => res.type('text').send('User-agent: *\nDisallow: /admin.html\nDisallow: /api/\nSitemap: ' + baseUrl(req) + '/sitemap.xml\n'));
app.get('/sitemap.xml', (req, res) => {
  const b = baseUrl(req);
  const urls = ['/', '/products', '/subscriptions.html', '/blog', '/strategies', '/about.html', '/live.html', '/contact.html', '/faq.html', '/refund-policy.html', '/terms.html', '/privacy.html', '/risk-disclosure.html', '/find-orders.html', ...products.map(p => '/p/' + p.id), ...db.posts.filter(p => p.published).map(p => '/blog/' + p.slug), ...db.strategies.filter(p => p.published).map(p => '/strategies/' + p.slug)];
  res.type('xml').send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + urls.map(u => '<url><loc>' + b + u + '</loc></url>').join('') + '</urlset>');
});
require('./partner-api')(app, { DATA, ENV_PATH, sh, admin, err, db, byId: byAnyProductId, needsTsId, limited, sha, now, products, pg, processDueActivations });
require('./customer-api')(app, { DATA, err, db, save, byId: byAnyProductId, limited, sha, now, pg, nextId, syncUserCache, resolveCurrentUser, processDueActivations, verifyGoogle, GCLIENT });
app.get('/google-api-test.html', (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  res.sendFile(path.join(__dirname, 'private', 'google-api-test.html'));
});
// Backup copies (.bak, .before-..., .diff) are never served, even if one is left in /public.
app.use((req, res, next) => {
  let p = req.path; try { p = decodeURIComponent(p); } catch { }
  if (/\.(bak\d*|diff)(?![a-z])|\.before-/i.test(p)) return res.status(404).sendFile(path.join(PUB, '404.html'));
  next();
});
app.use(express.static(PUB, { extensions: ['html'] }));
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return err(res, 404, 'Not found');
  res.status(404).sendFile(path.join(PUB, '404.html'));
});

async function initPostgresApp() {
  if (!pg) return;
  await pg.initAndSync(seedPosts(), db.seq || 104);
  const meta = await pg.hydrateDb(db);
  storedFileKeys.clear();
  if (meta && meta.storedKeys) meta.storedKeys.forEach(k => storedFileKeys.add(k));
  if (twsEmails && twsEmails.hydrateSentLog) await twsEmails.hydrateSentLog();
  if (liveMod && liveMod.hydrateLive) await liveMod.hydrateLive();
  if (assistantMod && assistantMod.hydrateAssistantDocs) await assistantMod.hydrateAssistantDocs();
  if (catalogOn()) {
    const cached = await pg.getAppState('catalog_cache', null);
    if (cached && Array.isArray(cached.list)) { applyCatalog(cached.list); cat.at = cached.at || null; }
  }
  applySavedProductImages(products);
  applySavedProductImages(catalogProducts);
  await processDueActivations().catch(() => { });
  if (typeof app._cleanupInactiveIndicatorSessions === 'function') {
    await app._cleanupInactiveIndicatorSessions().catch(() => { });
  }
}

function runScheduledMaintenance() {
  processDueActivations().catch(() => { });
  if (typeof app._cleanupInactiveIndicatorSessions === 'function') {
    app._cleanupInactiveIndicatorSessions().catch(() => { });
  }
}

function startServer() {
  runScheduledMaintenance();
  setInterval(runScheduledMaintenance, 60 * 1000).unref();
  const server = app.listen(PORT, HOST, () => {
    if (app._hubContext && typeof app._hubContext.attachServer === 'function') app._hubContext.attachServer(server);
    const live = /^(sk|rk)_live_/.test(KEY);
    console.log('\n  Trader WorkStation store');
    console.log('  Store:  http://localhost:' + PORT);
    console.log('  Admin:  http://localhost:' + PORT + '/admin.html');
    console.log("  Nathan's dashboard:  http://localhost:" + PORT + '/nathan.html');
    console.log('  Stripe: ' + (live ? 'LIVE - real money' : 'test mode'));
    console.log('  Storage: ' + (pg ? 'Neon PostgreSQL (STORAGE_MODE=postgres)' : 'JSON (' + DATA + ')'));
    if (path.basename(ENV_PATH) !== '.env') console.log('  Env file: ' + path.basename(ENV_PATH) + '   Data dir: ' + DATA);
    const mailDesc = webhookConfig().configured ? 'HTTPS mail webhook enabled' : process.env.SMTP_HOST ? 'SMTP (' + process.env.SMTP_HOST + ')' : process.env.RESEND_API_KEY ? 'Resend enabled' : 'not set up (emails are saved in the admin Emails tab)';
    console.log('  Email:  ' + mailDesc);
    console.log('  Market ticker: ' + (process.env.TICKER === 'off' ? 'off' : 'crypto live (Binance); US stocks ' + (process.env.FINNHUB_API_KEY ? 'live (Finnhub)' : 'off - add FINNHUB_API_KEY, free at finnhub.io')));
    console.log('  Assistant: ' + (process.env.ASSISTANT === 'off' ? 'off' : (process.env.ASSISTANT_API_KEY || process.env.ANTHROPIC_API_KEY || process.env.OPENAI_API_KEY) ? 'AI answers on' : 'search mode (add ASSISTANT_API_KEY for free AI answers)'));
    console.log('  Google sign-in: ' + (process.env.GOOGLE_CLIENT_ID ? 'on' : 'off - add GOOGLE_CLIENT_ID (see GOOGLE-LOGIN-SETUP.txt)'));
    console.log('  YouTube OAuth:  ' + (liveMod && liveMod.youtubeStatus ? liveMod.youtubeStatus() : 'off'));
    console.log('  AI voice: ' + (process.env.OPENAI_API_KEY ? 'enabled' : 'not set up (you can still upload audio files)'));
    let envText = ''; try { envText = fs.readFileSync(ENV_PATH, 'utf8'); } catch { }
    const notes = sh.envProblems(envText);
    const pk = String(process.env.STRIPE_PUBLISHABLE_KEY || '').trim();
    if (pk && ((live && /^pk_test_/.test(pk)) || (!live && /^pk_live_/.test(pk)))) notes.push('STRIPE_PUBLISHABLE_KEY mode does not match STRIPE_SECRET_KEY mode.');
    ['MAIL_USER', 'MAIL_PASS', 'ADMIN_PASSWORD'].forEach(n => { if (process.env[n]) notes.push(n + ' is in .env but this site does not use it' + (n === 'ADMIN_PASSWORD' ? ' (the admin login is ADMIN_TOKEN).' : ' (email uses SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY).')); });
    if (live && (!process.env.BASE_URL || /localhost|127\.0\.0\.1|^http:/.test(process.env.BASE_URL))) notes.push('LIVE key, but BASE_URL is not a public https address. Customers cannot return from Stripe to a local address. Set BASE_URL=https://your-domain.');
    if (live && !process.env.STRIPE_WEBHOOK_SECRET) notes.push('LIVE key without STRIPE_WEBHOOK_SECRET: orders confirm only when the buyer lands back on the site. Add the live webhook (STRIPE-SETUP.txt step 3).');
    notes.forEach(n => console.log('  !! ' + n));
    if (catalogOn() && !process.env.STRIPE_MOCK_PORT) {
      const shown = () => console.log('  Products: ' + (cat.ok ? cat.items.filter(i => i.source === 'stripe').length + ' managed in Stripe, ' + cat.items.filter(i => i.source !== 'stripe').length + ' only in products.json' : 'could not read Stripe (' + cat.error + '). The shop uses the last known list.'));
      refreshCatalog().then(shown); setInterval(() => refreshCatalog(), CATALOG_SEC * 1000).unref();
    }
    if (!process.env.STRIPE_MOCK_PORT) stripe.accounts.retrieve().then(a => console.log('  Stripe check: connected' + (a.country ? ' (' + a.country + ')' : '') + '. Can take payments: ' + (a.charges_enabled ? 'YES' : 'NO - finish activating the account in the Stripe Dashboard') + '. Payouts: ' + (a.payouts_enabled ? 'yes' : 'not yet') + '.\n'))
      .catch(e => { const hh = sh.hint(e); console.log('  Stripe check: NOT connected. ' + hh.say + '\n     ' + hh.fix + '\n'); });
    else console.log('');
  }); server.requestTimeout = 0; server.timeout = 0;
  return server;
}

if (require.main === module) {
  if (pg) {
    initPostgresApp().then(startServer).catch(e => {
      console.error('Failed to initialize PostgreSQL storage:', e && e.message ? e.message : e);
      process.exit(1);
    });
  } else {
    startServer();
  }
}
app.initStorage = initPostgresApp;
app.processDueActivations = processDueActivations;
app._db = db;
app.pg = pg;
module.exports = app;
