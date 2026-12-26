'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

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
    const m = /^([^[\]]+)\[([^\]]+)\](?:\[([^\]]+)\])?$/.exec(k);
    if (m) {
      if (!out[m[1]] || typeof out[m[1]] !== 'object') out[m[1]] = {};
      if (m[3] != null) {
        if (!out[m[1]][m[2]] || typeof out[m[1]][m[2]] !== 'object') out[m[1]][m[2]] = {};
        out[m[1]][m[2]][m[3]] = v;
      } else {
        out[m[1]][m[2]] = v;
      }
    } else {
      out[k] = v;
    }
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
    const allTabsMatch = /var ALL_TABS = \[([\s\S]*?)\];/.exec(adminJs);
    const nathTabsMatch = /var NATHAN_TABS = \[([\s\S]*?)\];/.exec(adminJs);
    ok(allTabsMatch && allTabsMatch[1].includes("['products', 'Product Management']"), 'Admin ALL_TABS includes Product Management tab');
    ok(nathTabsMatch && nathTabsMatch[1].includes("['products', 'Product Management']"), 'Nathan NATHAN_TABS includes Product Management tab');
    ok(nathTabsMatch && !nathTabsMatch[1].includes('strategies'), 'Nathan NATHAN_TABS does not expose Strategies list');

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

    // 9. Materializing & editing a seeded products.json item keeps exact slug/ID
    const seedEdit = await fetch(B + '/api/admin/products/risk-management-playbook', {
      method: 'PUT', headers: admHeaders,
      body: JSON.stringify({ name: 'Risk Management Playbook (Updated)', description: 'Updated playbook description for verification.' })
    });
    const seedJson = await seedEdit.json();
    ok(seedEdit.status === 200 && seedJson.product && seedJson.product.id === 'risk-management-playbook' && seedJson.product.source === 'stripe' && seedJson.product.stripe_id,
      'Editing a products.json-only item safely materializes it in Stripe while preserving its exact slug/ID');

    console.log(`\nProduct Management Test Summary: ${pass} passed, ${fail} failed`);
  } finally {
    try { if (typeof srv.closeAllConnections === 'function') srv.closeAllConnections(); } catch { }
    try { if (typeof mockStripe.closeAllConnections === 'function') mockStripe.closeAllConnections(); } catch { }
    await new Promise(r => srv.close(r));
    await new Promise(r => mockStripe.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  process.exit(fail ? 1 : 0);
})();
