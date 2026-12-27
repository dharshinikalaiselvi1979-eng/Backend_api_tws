'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { spawn } = require('child_process');
const twsDir = path.resolve(__dirname, '..');

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log('PASS:', msg); }
  else { fail++; console.error('FAIL:', msg); }
}

function signStripeWebhook(payload, secret) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${payload}`).digest('hex');
  return `t=${ts},v1=${sig}`;
}

function createFakeZip() {
  const data = Buffer.from('TWS test pack content');
  const name = Buffer.from('indicator.txt');
  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 8);
  lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
  cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28);
  const cdOff = lh.length + name.length + data.length;
  const cdSize = cd.length + name.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdSize, 12); eocd.writeUInt32LE(cdOff, 16);
  return Buffer.concat([lh, name, data, cd, name, eocd]);
}

function parseFormBody(raw) {
  const params = new URLSearchParams(raw);
  const out = {};
  for (const [k, v] of params.entries()) {
    const parts = [];
    const baseMatch = /^([^[\]]+)/.exec(k);
    if (!baseMatch) continue;
    parts.push(baseMatch[1]);
    const rest = k.slice(baseMatch[0].length);
    const rx = /\[([^\]]*)\]/g;
    let rm;
    while ((rm = rx.exec(rest)) !== null) parts.push(rm[1]);
    let cur = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!cur[p] || typeof cur[p] !== 'object') cur[p] = {};
      cur = cur[p];
    }
    cur[parts[parts.length - 1]] = v;
  }
  return out;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-pm-test-'));
  const stripeProducts = new Map();
  const stripePrices = new Map();
  const stripeSessions = new Map();
  let prodSeq = 1, priceSeq = 1, sessSeq = 1, createdBaseCounter = 1700000000;

  // Stateful HTTP Stripe Mock supporting Products, Prices, Charges, Account & Checkout Sessions
  const mockStripe = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const raw = Buffer.concat(chunks).toString('utf8');
      const form = raw ? parseFormBody(raw) : {};
      res.setHeader('Content-Type', 'application/json');

      const expandProd = p => {
        const clone = JSON.parse(JSON.stringify(p));
        if (clone.default_price && typeof clone.default_price === 'string' && stripePrices.has(clone.default_price)) {
          clone.default_price = JSON.parse(JSON.stringify(stripePrices.get(clone.default_price)));
        }
        return clone;
      };

      if (req.method === 'GET' && url.pathname === '/v1/account') {
        return res.end(JSON.stringify({ id: 'acct_mock_pm', country: 'US', charges_enabled: true, payouts_enabled: true, business_profile: { name: 'TWS Mock' } }));
      }
      if (req.method === 'GET' && url.pathname === '/v1/charges') {
        return res.end(JSON.stringify({ object: 'list', data: [], has_more: false }));
      }
      if (req.method === 'GET' && url.pathname === '/v1/products') {
        const data = Array.from(stripeProducts.values()).map(expandProd);
        return res.end(JSON.stringify({ object: 'list', data, has_more: false }));
      }
      if (req.method === 'POST' && url.pathname === '/v1/products') {
        const id = 'prod_mock_' + (prodSeq++);
        const md = Object.assign({}, form.metadata || {});
        for (const k of Object.keys(md)) if (md[k] === '') delete md[k];
        const imgs = Array.isArray(form.images) ? form.images : (form.images && typeof form.images === 'object' ? Object.values(form.images) : []);
        const rec = {
          id,
          object: 'product',
          active: form.active !== 'false',
          name: form.name || '',
          description: form.description || '',
          images: imgs,
          metadata: md,
          marketing_features: [],
          default_price: null,
          created: createdBaseCounter++
        };
        stripeProducts.set(id, rec);
        return res.end(JSON.stringify(expandProd(rec)));
      }
      const pm = /^\/v1\/products\/([^/]+)$/.exec(url.pathname);
      if (pm) {
        const rec = stripeProducts.get(pm[1]);
        if (!rec) return res.statusCode = 404, res.end(JSON.stringify({ error: { message: 'No such product' } }));
        if (req.method === 'GET') return res.end(JSON.stringify(expandProd(rec)));
        if (req.method === 'POST') {
          if (form.name !== undefined) rec.name = form.name;
          if (form.description !== undefined) rec.description = form.description;
          if (form.active !== undefined) rec.active = form.active !== 'false';
          if (form.default_price !== undefined) rec.default_price = form.default_price;
          if (form.images && typeof form.images === 'object') rec.images = Object.values(form.images);
          if (form.metadata && typeof form.metadata === 'object') {
            for (const [mk, mv] of Object.entries(form.metadata)) {
              if (mv === '') delete rec.metadata[mk];
              else rec.metadata[mk] = mv;
            }
          }
          return res.end(JSON.stringify(expandProd(rec)));
        }
      }
      if (req.method === 'POST' && url.pathname === '/v1/prices') {
        const id = 'price_mock_' + (priceSeq++);
        const rec = {
          id,
          object: 'price',
          product: form.product,
          currency: String(form.currency || 'usd').toLowerCase(),
          unit_amount: Number(form.unit_amount),
          type: 'one_time',
          active: true
        };
        stripePrices.set(id, rec);
        return res.end(JSON.stringify(rec));
      }
      const prm = /^\/v1\/prices\/([^/]+)$/.exec(url.pathname);
      if (prm) {
        const rec = stripePrices.get(prm[1]);
        if (!rec) return res.statusCode = 404, res.end(JSON.stringify({ error: { message: 'No such price' } }));
        if (req.method === 'POST' && form.active !== undefined) rec.active = form.active !== 'false';
        return res.end(JSON.stringify(rec));
      }
      if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
        const id = 'cs_pm_' + (sessSeq++);
        const lineItems = [];
        const rawLines = form.line_items || {};
        for (const idx of Object.keys(rawLines)) {
          const li = rawLines[idx];
          let amt = 0;
          if (li.price && stripePrices.has(li.price)) amt = stripePrices.get(li.price).unit_amount;
          else if (li.price_data && li.price_data.unit_amount) amt = Number(li.price_data.unit_amount);
          lineItems.push({ quantity: Number(li.quantity || 1), unit_amount: amt, price: li.price || null });
        }
        const total = lineItems.reduce((n, l) => n + l.quantity * l.unit_amount, 0);
        const sObj = {
          id,
          object: 'checkout.session',
          url: 'https://checkout.stripe.mock/' + id,
          payment_status: 'unpaid',
          payment_intent: 'pi_pm_' + sessSeq,
          amount_total: total,
          line_items: lineItems,
          client_reference_id: form.client_reference_id || '',
          customer_email: form.customer_email || 'buyer@example.com'
        };
        stripeSessions.set(id, sObj);
        return res.end(JSON.stringify(sObj));
      }
      const csm = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(url.pathname);
      if (csm && req.method === 'GET') {
        const sObj = stripeSessions.get(csm[1]);
        if (!sObj) return res.statusCode = 404, res.end(JSON.stringify({ error: { message: 'No such session' } }));
        return res.end(JSON.stringify(sObj));
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'Unhandled mock endpoint: ' + req.method + ' ' + url.pathname } }));
    });
  });

  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));
  const mockEnv = path.join(tmp, '.env.pm');
  fs.writeFileSync(mockEnv, '');
  const dataDir = path.join(tmp, 'data');
  const dlDir = path.join(tmp, 'dl');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });
  fs.writeFileSync(path.join(dlDir, 'default-pack.zip'), createFakeZip());

  const whSecret = 'whsec_pm_test_secret';
  process.env.ENV_FILE = mockEnv;
  process.env.STRIPE_SECRET_KEY = 'sk_test_pm_mock';
  process.env.STRIPE_WEBHOOK_SECRET = whSecret;
  process.env.STRIPE_MOCK_PORT = String(mockStripe.address().port);
  process.env.STRIPE_CATALOG = 'on';
  process.env.OVERRIDE_PRICE_USD = '0';
  process.env.DRY_RUN = 'true';
  process.env.YOUTUBE_AUTO_POLL = 'off';
  process.env.CUSTOMER_AUTH_SECRET = 'pm_customer_auth_secret_1234567890';
  process.env.DATA_DIR = dataDir;
  process.env.DL_DIR = dlDir;
  process.env.ADMIN_TOKEN = 'adm_pm_secret_tok';
  process.env.NATHAN_TOKEN = 'nath_pm_secret_tok';
  process.env.BASE_URL = 'http://127.0.0.1:3000';

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const admHeaders = { Authorization: 'Bearer adm_pm_secret_tok', 'Content-Type': 'application/json' };
  const nathHeaders = { Authorization: 'Bearer nath_pm_secret_tok', 'Content-Type': 'application/json' };

  try {
    // 1. UI contract & static integrity check
    const adminJs = fs.readFileSync(path.join(twsDir, 'public', 'admin.js'), 'utf8');
    const rocketJs = fs.readFileSync(path.join(twsDir, 'public', 'rocket.js'), 'utf8');
    const pageJs = fs.readFileSync(path.join(twsDir, 'public', 'page.js'), 'utf8');
    const catalogMod = require(path.join(twsDir, 'catalog'));
    const baseProds = JSON.parse(fs.readFileSync(path.join(twsDir, 'products.json'), 'utf8'));
    const allTabsMatch = /var ALL_TABS = \[([\s\S]*?)\];/.exec(adminJs);
    const nathTabsMatch = /var NATHAN_TABS = \[([\s\S]*?)\];/.exec(adminJs);
    ok(allTabsMatch && allTabsMatch[1].includes("['products', 'Product Management']") && !allTabsMatch[1].includes('strategies'),
      'Admin ALL_TABS includes Product Management tab and removes Strategies tab');
    ok(nathTabsMatch && nathTabsMatch[1].includes("['products', 'Product Management']") && !nathTabsMatch[1].includes('strategies'),
      'Nathan NATHAN_TABS includes Product Management tab and does not expose Strategies');

    // Simplified Add/Edit modal verification + manual cart input removal verification
    const pmFnMatch = /function openProductModal[\s\S]*?overlay\.appendChild\(box\);/.exec(adminJs);
    ok(pmFnMatch && pmFnMatch[0].includes('Product Name *') && pmFnMatch[0].includes('Product Description *')
      && pmFnMatch[0].includes('Product Price (USD') && pmFnMatch[0].includes('Product Image')
      && !pmFnMatch[0].includes('API Indicator Identifier') && !pmFnMatch[0].includes('Allowed Active Sessions')
      && !pmFnMatch[0].includes('TradeStation indicator pack') && !pmFnMatch[0].includes('URL Alias'),
      'Simplified Add/Edit product modal contains only the 6 clean fields without technical clutter');
    ok(!rocketJs.includes("placeholder: 'Discount code'") && !pageJs.includes("placeholder: 'Promo code (optional)'"),
      'Manual discount code entry inputs are removed from public cart and subscription bag');

    // Verify all 8 products have distinct, non-duplicated local image files and catalog rejects "undefined" duplicates
    const uniqImgs = new Set(baseProds.map(p => p.image));
    const allFilesExist = baseProds.every(p => fs.existsSync(path.join(twsDir, 'public', p.image.replace(/^\//, ''))));
    const orderFlowProd = baseProds.find(p => p.id === 'order-flow-mastery');
    const orphanBuilt = catalogMod.build(baseProds, [{
      id: 'prod_orphan_undef', active: true, name: 'Institutional Order Flow Mastery', description: 'Dup',
      image: 'https://files.stripe.com/links/bad', metadata: { slug: 'undefined' }, created: 1, features: [],
      price: { id: 'pr_x', currency: 'usd', amount: 4900, type: 'one_time', active: true, custom: false, tiered: false }
    }], {});
    ok(uniqImgs.size === baseProds.length && allFilesExist && orderFlowProd && orderFlowProd.image === '/images/products/order-flow-mastery.jpg'
      && orphanBuilt.products.every(p => p.id !== 'undefined') && orphanBuilt.products.filter(p => p.id === 'order-flow-mastery').length === 1,
      'All 8 products map to unique verified image files (Order Flow Mastery verified) and orphan "undefined" duplicates are filtered');

    // 2. Backend authorization enforcement
    const unauthGet = await fetch(B + '/api/admin/products');
    const badAuthPost = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: { Authorization: 'Bearer wrong-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Hacker Product', price: 10, description: 'Should fail auth' })
    });
    ok(unauthGet.status === 401 && badAuthPost.status === 401, 'Backend rejects unauthenticated and invalid-token Product Management requests with 401');

    const nathList = await fetch(B + '/api/admin/products', { headers: nathHeaders }).then(r => r.json());
    const admList = await fetch(B + '/api/admin/products', { headers: admHeaders }).then(r => r.json());
    ok(nathList.actor === 'Nathan' && admList.actor === 'Admin' && Array.isArray(nathList.allItems) && nathList.allItems.length >= 8,
      'Both Nathan and Admin tokens can load unified Product Management catalog');

    // 3. Input validation & add new product (by Nathan)
    const invalidRes = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: nathHeaders,
      body: JSON.stringify({ name: 'Invalid Cheap', price: 0.25, description: 'Too cheap' })
    });
    ok(invalidRes.status === 400, 'Rejects invalid USD price below $0.50 with 400');

    const addRes = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: nathHeaders,
      body: JSON.stringify({
        name: 'Gamma Scalping Edge',
        price: 79,
        category: 'Strategy',
        format: 'Indicator Pack',
        tagline: 'Intraday gamma breakout signals',
        description: 'Complete TradeStation indicator pack for intraday gamma breakouts.',
        tradestation: true,
        indicator: 'GammaEdge',
        allowedActiveSessions: 3,
        requestId: 'pm-test-req-1'
      })
    });
    const addJson = await addRes.json();
    ok(addRes.status === 201 && addJson.ok && addJson.product && addJson.product.id === 'gamma-scalping-edge' && addJson.product.price === 79 && addJson.product.stripe_id,
      'Nathan creates new Stripe-backed product cleanly (Stripe Product + default Price set)');

    // Verify immediately published on public site & sitemap
    const pubList = await fetch(B + '/api/products').then(r => r.json());
    const newPub = pubList.find(p => p.id === 'gamma-scalping-edge');
    const prodPage = await fetch(B + '/p/gamma-scalping-edge');
    const siteMap = await fetch(B + '/sitemap.xml').then(r => r.text());
    ok(newPub && newPub.price === 79 && newPub.name === 'Gamma Scalping Edge' && prodPage.status === 200 && siteMap.includes('/p/gamma-scalping-edge'),
      'Newly added product immediately appears on /api/products, /p/:id, and /sitemap.xml');

    // Duplicate prevention (name, slug, requestId)
    const dupReq = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ name: 'Another Unique Name', price: 39, description: 'Testing request dedup', requestId: 'pm-test-req-1' })
    });
    const dupName = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ name: 'gamma scalping edge', price: 39, description: 'Duplicate name test' })
    });
    const dupSlug = await fetch(B + '/api/admin/products', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ name: 'Different Name Same Slug', slug: 'gamma-scalping-edge', price: 39, description: 'Duplicate slug test' })
    });
    ok(dupReq.status === 409 && dupName.status === 409 && dupSlug.status === 409 && stripeProducts.size === 1,
      'Duplicate requestId, duplicate name, and duplicate slug all return 409 without duplicate Stripe objects');

    // 4. Create historical order + customer account for gamma-scalping-edge BEFORE editing/repricing/archiving
    await fetch(B + '/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Gamma Buyer', email: 'gammabuyer@example.com', password: 'BuyerPassword!2026' })
    }).catch(() => {});

    const loginBuyerRes = await fetch(B + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ login: 'gammabuyer@example.com', password: 'BuyerPassword!2026' })
    }).then(r => r.json());
    const buyerAccessToken = loginBuyerRes.accessToken;

    const chk1 = await fetch(B + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'gamma-scalping-edge', quantity: 1, durationMonths: 1 }] })
    }).then(r => r.json());
    const sid1 = chk1.url.split('/').pop();
    const sObj1 = stripeSessions.get(sid1);
    ok(sObj1 && sObj1.amount_total === 7900, 'Checkout uses current $79 Stripe price before reprice');

    sObj1.payment_status = 'paid';
    const wh1 = JSON.stringify({ id: 'evt_pm_1', type: 'checkout.session.completed', data: { object: sObj1 } });
    await fetch(B + '/api/webhook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'stripe-signature': signStripeWebhook(wh1, whSecret) },
      body: wh1
    });
    const orderObj = await fetch(B + '/api/admin/orders', { headers: admHeaders }).then(r => r.json());
    const paidOrder = orderObj.orders.find(o => o.id === Number(sObj1.client_reference_id));
    ok(paidOrder && paidOrder.status === 'paid' && paidOrder.amount === 7900, 'Historical customer order is paid at $79.00');
    // Age order past 72h waiting window so historical download rights represent an active/unlocked historical subscription
    const subModPm = require(path.join(twsDir, 'subscription.js'));
    const memPmOrd = app._db.orders.find(o => o.id === paidOrder.id);
    const agedPmPaid = new Date(Date.now() - 73 * 3600 * 1000).toISOString();
    const agedPmSched = subModPm.computeScheduledActivationAt(agedPmPaid);
    memPmOrd.paid_at = agedPmPaid;
    memPmOrd.scheduledActivationAt = agedPmSched;
    memPmOrd.subscriptionFromDate = agedPmSched;
    memPmOrd.subscriptionToDate = subModPm.addCalendarMonthsUtc(agedPmSched, 1);
    memPmOrd.items.forEach(it => {
      it.scheduledActivationAt = agedPmSched;
      it.subscriptionFromDate = agedPmSched;
      it.subscriptionToDate = memPmOrd.subscriptionToDate;
    });
    await app.processDueActivations();

    // Also link order email to buyer customer session & test Partner API
    const pKeyCreate = await fetch(B + '/api/admin/partner-keys', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ label: 'PM Test Partner Key' })
    }).then(r => r.json());
    const partnerHeaders = { Authorization: 'Bearer ' + pKeyCreate.apiKey };

    // 5. Edit product details (preserves slug & historical orders)
    const editRes = await fetch(B + '/api/admin/products/gamma-scalping-edge', {
      method: 'PUT', headers: admHeaders,
      body: JSON.stringify({
        name: 'Gamma Scalping Pro',
        description: 'Updated description for Gamma Scalping Pro.',
        tagline: 'Updated intraday gamma toolkit',
        category: 'Technical',
        format: 'Indicator Pack',
        tradestation: true,
        indicator: 'GammaEdge',
        allowedActiveSessions: 3
      })
    });
    const editJson = await editRes.json();
    const afterEditPub = (await fetch(B + '/api/products').then(r => r.json())).find(p => p.id === 'gamma-scalping-edge');
    ok(editRes.status === 200 && editJson.product.name === 'Gamma Scalping Pro' && afterEditPub && afterEditPub.name === 'Gamma Scalping Pro' && afterEditPub.id === 'gamma-scalping-edge',
      'Edit updates name/description/category cleanly while locking slug and updating public store');

    // 6. Change Price via Stripe price-creation + default_price update + old price deactivation
    const samePriceRes = await fetch(B + '/api/admin/products/gamma-scalping-edge/price', {
      method: 'POST', headers: nathHeaders,
      body: JSON.stringify({ price: 79 })
    });
    ok(samePriceRes.status === 400, 'Rejects no-op price update matching existing Stripe price');

    const oldPriceId = addJson.priceId;
    const priceRes = await fetch(B + '/api/admin/products/gamma-scalping-edge/price', {
      method: 'POST', headers: nathHeaders,
      body: JSON.stringify({ price: 99.50 })
    });
    const priceJson = await priceRes.json();
    const newPriceId = priceJson.priceId;
    const oldStripePrice = stripePrices.get(oldPriceId);
    const pubAfterPrice = (await fetch(B + '/api/products').then(r => r.json())).find(p => p.id === 'gamma-scalping-edge');
    const chk2 = await fetch(B + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'gamma-scalping-edge', quantity: 1, durationMonths: 1 }] })
    }).then(r => r.json());
    const sid2 = chk2.url.split('/').pop();
    ok(priceRes.status === 200 && newPriceId !== oldPriceId && oldStripePrice.active === false && pubAfterPrice.price === 99.5 && stripeSessions.get(sid2).amount_total === 9950,
      'Change Price creates new Stripe Price ($99.50), sets default_price, deactivates old price, and updates storefront & checkout');

    // 7. Deactivate product -> hidden from public & checkout, visible in Admin/Nathan, historical access preserved
    const deactRes = await fetch(B + '/api/admin/products/gamma-scalping-edge/status', {
      method: 'POST', headers: nathHeaders,
      body: JSON.stringify({ active: false })
    });
    const pubAfterDeact = await fetch(B + '/api/products').then(r => r.json());
    const pageAfterDeact = await fetch(B + '/p/gamma-scalping-edge');
    const chkDeact = await fetch(B + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'gamma-scalping-edge', quantity: 1 }] })
    });
    const admAfterDeact = await fetch(B + '/api/admin/products', { headers: nathHeaders }).then(r => r.json());
    const itemAfterDeact = admAfterDeact.allItems.find(i => i.id === 'gamma-scalping-edge');
    ok(deactRes.status === 200 && !pubAfterDeact.some(p => p.id === 'gamma-scalping-edge') && pageAfterDeact.status === 404 && chkDeact.status === 400
      && itemAfterDeact && itemAfterDeact.active === false && itemAfterDeact.archived === false,
      'Deactivate hides product from public website/checkout while showing it as Inactive in Product Management');

    // Verify historical buyer download & Partner API still work while deactivated
    const dlWhileDeact = await fetch(B + '/download/' + encodeURIComponent(paidOrder.token) + '/gamma-scalping-edge');
    const partnerCust = await fetch(B + '/api/partner/customers?email=buyer@example.com', { headers: partnerHeaders }).then(r => r.json());
    ok(dlWhileDeact.status === 200 && partnerCust.records && partnerCust.records.length === 1 && partnerCust.records[0].products.some(p => p.id === 'gamma-scalping-edge'),
      'Historical paid download (HTTP 200) and Partner API remain intact when product is deactivated');

    // Reactivate product -> returns to public catalog
    const actRes = await fetch(B + '/api/admin/products/gamma-scalping-edge/status', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ active: true })
    });
    const pubAfterAct = await fetch(B + '/api/products').then(r => r.json());
    ok(actRes.status === 200 && pubAfterAct.some(p => p.id === 'gamma-scalping-edge'),
      'Reactivate restores product on public /api/products catalog');

    // 8. Archive product -> removes from public website while preserving order, payment, partner API & download
    const archRes = await fetch(B + '/api/admin/products/gamma-scalping-edge/archive', {
      method: 'POST', headers: nathHeaders, body: JSON.stringify({})
    });
    const archJson = await archRes.json();
    const pubAfterArch = await fetch(B + '/api/products').then(r => r.json());
    const admAfterArch = await fetch(B + '/api/admin/products', { headers: admHeaders }).then(r => r.json());
    const itemAfterArch = admAfterArch.allItems.find(i => i.id === 'gamma-scalping-edge');
    const dlAfterArch = await fetch(B + '/download/' + encodeURIComponent(paidOrder.token) + '/gamma-scalping-edge');
    const ordAfterArch = await fetch(B + '/api/admin/orders', { headers: admHeaders }).then(r => r.json());
    const histOrderStill = ordAfterArch.orders.find(o => o.id === paidOrder.id);
    ok(archRes.status === 200 && archJson.archived === true && !pubAfterArch.some(p => p.id === 'gamma-scalping-edge')
      && itemAfterArch && itemAfterArch.archived === true && itemAfterArch.active === false && !!itemAfterArch.archivedAt
      && dlAfterArch.status === 200 && histOrderStill && histOrderStill.amount === 7900,
      'Archive removes product from public store while preserving historical orders, payment amounts, and downloads');

    // 9. Materializing & editing a seeded products.json item keeps exact slug/ID + Edit can also change price & upload image
    const pngBuf = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(64, 7)]);
    const badImgUp = await fetch(B + '/api/admin/product-images?name=bad.png&productId=risk-management-playbook', {
      method: 'PUT', headers: { Authorization: 'Bearer nath_pm_secret_tok', 'Content-Type': 'application/octet-stream' }, body: Buffer.from('not-an-image')
    });
    const imgUp = await fetch(B + '/api/admin/product-images?name=risk-custom.png&productId=risk-management-playbook', {
      method: 'PUT', headers: { Authorization: 'Bearer nath_pm_secret_tok', 'Content-Type': 'application/octet-stream' }, body: pngBuf
    });
    const imgUpJson = await imgUp.json();
    const imgFetch = imgUpJson.url ? await fetch(B + imgUpJson.url) : null;
    ok(badImgUp.status === 400 && imgUp.status === 200 && imgUpJson.url && imgUpJson.url.startsWith('/product-images/') && imgFetch && imgFetch.status === 200,
      'Persistent product image upload rejects invalid magic bytes (400) and serves valid uploaded images cleanly (200)');

    const seedEdit = await fetch(B + '/api/admin/products/risk-management-playbook', {
      method: 'PUT', headers: nathHeaders,
      body: JSON.stringify({ name: 'Risk Management Playbook (Updated)', description: 'Updated playbook description with custom price and image.', price: 45, image: imgUpJson.url, category: 'Risk' })
    });
    const seedJson = await seedEdit.json();
    const pubSeedUpdated = (await fetch(B + '/api/products').then(r => r.json())).find(p => p.id === 'risk-management-playbook');
    ok(seedEdit.status === 200 && seedJson.product && seedJson.product.id === 'risk-management-playbook'
      && seedJson.product.source === 'stripe' && seedJson.product.stripe_id
      && pubSeedUpdated && pubSeedUpdated.price === 45 && pubSeedUpdated.image === imgUpJson.url,
      'Nathan Edit updates name, description, Stripe price ($45), and uploaded image on a seeded product while preserving slug/ID');

    // 10. Automatic Global Discount Management (Admin CRUD, edit, start/expiry, single active rule, checkout enforcement)
    const futureDate = new Date(Date.now() + 86400000 * 5).toISOString().slice(0, 10);
    const pastDate = '2020-01-01';
    const dCreate1 = await fetch(B + '/api/admin/codes', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ code: 'SPRING20', percent: 20, active: true })
    });
    const pubWithDisc = await fetch(B + '/api/products').then(r => r.json());
    const riskDisc = pubWithDisc.find(p => p.id === 'risk-management-playbook');
    const actState1 = await fetch(B + '/api/discount/active').then(r => r.json());
    ok(dCreate1.status === 200 && actState1.active === true && actState1.discount.code === 'SPRING20' && actState1.discount.percent === 20
      && riskDisc && riskDisc.originalPrice === 45 && riskDisc.discountPercent === 20 && riskDisc.discountedPrice === 36 && riskDisc.isSale === true,
      'Activating global discount SPRING20 (20%) immediately updates /api/discount/active and /api/products');

    // Creating/activating a 2nd discount prevents stacking by automatically turning off the 1st discount
    const dCreate2 = await fetch(B + '/api/admin/codes', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ code: 'FLASH30', percent: 30, active: true })
    });
    const codesAfter2 = await fetch(B + '/api/admin/codes', { headers: admHeaders }).then(r => r.json());
    const s20 = codesAfter2.items.find(x => x.code === 'SPRING20');
    const f30 = codesAfter2.items.find(x => x.code === 'FLASH30');
    ok(dCreate2.status === 200 && s20 && s20.active === false && f30 && f30.active === true && codesAfter2.activeDiscount.code === 'FLASH30',
      'Activating FLASH30 automatically deactivates SPRING20 to prevent discount stacking');

    // Checkout ignores manipulated browser discount fields and charges backend FLASH30 (-30% off $45 = $31.50 = 3150c)
    const chkTamper = await fetch(B + '/api/checkout', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ id: 'risk-management-playbook', quantity: 1 }], code: 'HACK90', percent: 90, amount: 50 })
    }).then(r => r.json());
    const sidTamper = chkTamper.url.split('/').pop();
    const ordListDisc = await fetch(B + '/api/admin/orders', { headers: admHeaders }).then(r => r.json());
    const ordTamper = ordListDisc.orders.find(o => o.session_id === sidTamper);
    ok(stripeSessions.get(sidTamper).amount_total === 3150 && ordTamper && ordTamper.amount === 3150 && ordTamper.original_amount === 4500 && ordTamper.discount === 1350 && ordTamper.code === 'FLASH30',
      'Checkout ignores client manipulation, charges exact Stripe discounted cents (3150), and saves original/discount/final amounts');

    // Edit discount to 15% and verify future start date disables it immediately
    const dEdit = await fetch(B + '/api/admin/codes/FLASH30', {
      method: 'PUT', headers: admHeaders,
      body: JSON.stringify({ percent: 15, starts: futureDate, active: true })
    });
    const actScheduled = await fetch(B + '/api/discount/active').then(r => r.json());
    ok(dEdit.status === 200 && actScheduled.active === false, 'Future-scheduled discount is not applied before its start date');

    // Edit discount to active right now (no start delay) then deactivate and verify return to full price
    await fetch(B + '/api/admin/codes/FLASH30', {
      method: 'PUT', headers: admHeaders,
      body: JSON.stringify({ percent: 15, starts: pastDate, active: true })
    });
    const actBack = await fetch(B + '/api/discount/active').then(r => r.json());
    await fetch(B + '/api/admin/codes', { method: 'POST', headers: admHeaders, body: JSON.stringify({ action: 'toggle', code: 'FLASH30' }) });
    const actOff = await fetch(B + '/api/discount/active').then(r => r.json());
    const prodNoDisc = (await fetch(B + '/api/products').then(r => r.json())).find(p => p.id === 'risk-management-playbook');
    ok(actBack.active === true && actBack.discount.percent === 15 && actOff.active === false && prodNoDisc.discountPercent === 0 && prodNoDisc.discountedPrice === 45,
      'Admin discount Edit and Deactivate synchronize live storefront prices cleanly without redeploy');

    // 11. Blog Image Upload, Replacement, Placeholder, Public Display & Persistence across Restart
    const badBlogImg = await fetch(B + '/api/admin/blog-images?name=bad.png', {
      method: 'PUT', headers: { Authorization: 'Bearer adm_pm_secret_tok', 'Content-Type': 'application/octet-stream' }, body: Buffer.from('bad')
    });
    const blogImg1 = await fetch(B + '/api/admin/blog-images?name=cover1.png&postSlug=custom-blog-test', {
      method: 'PUT', headers: { Authorization: 'Bearer adm_pm_secret_tok', 'Content-Type': 'application/octet-stream' }, body: pngBuf
    }).then(r => r.json());
    const blogImg2 = await fetch(B + '/api/admin/blog-images?name=cover2.png&postSlug=custom-blog-test', {
      method: 'PUT', headers: { Authorization: 'Bearer adm_pm_secret_tok', 'Content-Type': 'application/octet-stream' }, body: pngBuf
    }).then(r => r.json());
    ok(badBlogImg.status === 400 && blogImg1.ok && blogImg1.url.startsWith('/blog-images/') && blogImg2.ok && blogImg2.url !== blogImg1.url,
      'Blog image upload validates magic bytes and returns distinct persistent /blog-images/ URLs');

    const blogCreate = await fetch(B + '/api/admin/posts', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ title: 'Custom Blog Test', category: 'Risk', excerpt: 'Testing blog image.', body: 'Paragraph one.\n\nParagraph two.', published: true, image: blogImg1.url })
    }).then(r => r.json());
    const blogNoImg = await fetch(B + '/api/admin/posts', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ title: 'Blog Placeholder Test', category: 'General', body: 'Placeholder body text.', published: true, image: '' })
    }).then(r => r.json());
    const pubPosts1 = await fetch(B + '/api/posts').then(r => r.json());
    const post1 = pubPosts1.find(p => p.slug === 'custom-blog-test');
    const postPh = pubPosts1.find(p => p.slug === 'blog-placeholder-test');
    const blogImgRes1 = await fetch(B + blogImg1.url);
    ok(blogCreate.ok && blogNoImg.ok && post1 && post1.image === blogImg1.url && blogImgRes1.status === 200
      && postPh && postPh.image === '/images/product-placeholder.svg',
      'Published blog post displays uploaded image publicly and defaults missing images cleanly to placeholder');

    await fetch(B + '/api/admin/posts', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ id: blogCreate.post.id, title: 'Custom Blog Test Edited', category: 'Risk', body: 'Updated blog body.', published: true, image: blogImg2.url })
    });
    const pubPosts2 = await fetch(B + '/api/posts').then(r => r.json());
    const postUpdated = pubPosts2.find(p => p.slug === 'custom-blog-test');
    ok(postUpdated && postUpdated.title === 'Custom Blog Test Edited' && postUpdated.image === blogImg2.url
      && (await fetch(B + blogImg2.url)).status === 200,
      'Editing blog post replaces image cleanly and serves replacement on public /api/posts');

    // Audit log check
    const auditRes = await fetch(B + '/api/admin/audit', { headers: nathHeaders }).then(r => r.json());
    ok(auditRes && Array.isArray(auditRes.items) && auditRes.items.some(a => a.action === 'product.create')
      && auditRes.items.some(a => a.action === 'discount.create') && auditRes.items.some(a => a.action === 'product.archive')
      && auditRes.items.some(a => a.action === 'blog.image_upload'),
      'Audit log records Admin and Nathan Product, Image, Blog Image, and Discount actions');

    // 12. Server restart persistence check (re-activate a 25% global discount first, close first server, boot fresh child process)
    await fetch(B + '/api/admin/codes', {
      method: 'POST', headers: admHeaders,
      body: JSON.stringify({ code: 'PERSIST25', percent: 25, active: true })
    });
    try { if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); } catch { }
    await new Promise(r => srv.close(r));

    const childPort = await new Promise((resolve, reject) => {
      const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
    const child = spawn(process.execPath, [path.join(twsDir, 'server.js')], {
      cwd: twsDir,
      env: Object.assign({}, process.env, { PORT: String(childPort), HOST: '127.0.0.1' }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    try {
      const C = 'http://127.0.0.1:' + childPort;
      for (let i = 0; i < 60; i++) {
        try { const hz = await fetch(C + '/healthz'); if (hz.ok) break; } catch { }
        await new Promise(r => setTimeout(r, 100));
      }
      const cProds = await fetch(C + '/api/products').then(r => r.json());
      const cRisk = cProds.find(p => p.id === 'risk-management-playbook');
      const cDisc = await fetch(C + '/api/discount/active').then(r => r.json());
      const cPosts = await fetch(C + '/api/posts').then(r => r.json());
      const cPost = cPosts.find(p => p.slug === 'custom-blog-test');
      const cProdImg = await fetch(C + imgUpJson.url);
      const cBlogImg = await fetch(C + blogImg2.url);
      ok(cRisk && cRisk.name === 'Risk Management Playbook (Updated)' && cRisk.price === 45 && cRisk.discountPercent === 25 && cRisk.discountedPrice === 33.75
        && cRisk.image === imgUpJson.url && cProdImg.status === 200
        && cDisc.active && cDisc.discount.code === 'PERSIST25'
        && cPost && cPost.image === blogImg2.url && cBlogImg.status === 200,
        'Products, prices, uploaded product images, blog images, and active global discounts all persist across server restart');
    } finally {
      child.kill();
      await new Promise(r => child.once('exit', r));
    }

    console.log(`\nProduct Management Test Summary: ${pass} passed, ${fail} failed`);
  } finally {
    try { if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); } catch { }
    try { if (typeof mockStripe.closeAllConnections === 'function') mockStripe.closeAllConnections(); } catch { }
    await new Promise(r => srv.listening ? srv.close(r) : r());
    await new Promise(r => mockStripe.listening ? mockStripe.close(r) : r());
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(fail ? 1 : 0);
})();
