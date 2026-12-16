'use strict';
// Isolated test for reusing the exact existing Order Flow dummy ZIP (./downloads-test/order-flow-mastery.zip)
// as the temporary shared default package across ALL 9 Stripe-synced catalog products.
// Uses .env.mock, fake Stripe HTTP server, and local SMTPServer. Creates 0 extra ZIP files and sends 0 real emails.
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

function inspectZipBuffer(buf) {
  const entries = [];
  let off = 0;
  while ((off = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), off)) !== -1) {
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const uncompSize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.slice(off + 46, off + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    const out = method === 0 ? raw : zlib.inflateRawSync(raw);
    if (out.length !== uncompSize) throw new Error('Size mismatch for ' + name);
    entries.push({ name, bytes: out.length });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

const twsDir = path.resolve(__dirname, '..');
const { SMTPServer } = require(path.join(twsDir, 'node_modules/smtp-server'));
const { simpleParser } = require(path.join(twsDir, 'node_modules/mailparser'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-shared-zip-'));
const DL = path.join(tmp, 'dl');
const DATA = path.join(tmp, 'data');
fs.mkdirSync(DL, { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

// Reuse the exact original Order Flow dummy ZIP without copying or inventing any ZIP file
const SOURCE_ZIP = path.join(twsDir, 'downloads-test', 'order-flow-mastery.zip');
const sourceBuf = fs.readFileSync(SOURCE_ZIP);
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

// Seed all 9 Stripe-synced catalog entries in temp DATA_DIR (no production customer/order data touched)
const cachedCatFile = path.join(twsDir, 'data', 'catalog.json');
if (fs.existsSync(cachedCatFile)) {
  fs.copyFileSync(cachedCatFile, path.join(DATA, 'catalog.json'));
}

const received = [];
const smtp = new SMTPServer({
  authOptional: true,
  disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    const chunks = [];
    stream.on('data', c => chunks.push(c));
    stream.on('end', () => {
      received.push({ to: session.envelope.rcptTo.map(r => r.address.toLowerCase()), raw: Buffer.concat(chunks) });
      cb();
    });
  }
});

let n = 0;
const sessions = {};
const mockStripe = http.createServer((req, res) => {
  let b = '';
  req.on('data', c => { b += c; });
  req.on('end', () => {
    const send = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const u = urlObj.pathname;
    if (req.method === 'GET' && u === '/v1/products') {
      const cat = fs.existsSync(path.join(DATA, 'catalog.json')) ? JSON.parse(fs.readFileSync(path.join(DATA, 'catalog.json'), 'utf8')) : { list: [] };
      const data = (cat.list || []).map(x => ({
        id: x.id,
        name: x.name,
        description: x.description || '',
        active: true,
        metadata: x.metadata || {},
        default_price: x.price_id ? { id: x.price_id, unit_amount: x.cents || 4900, currency: 'usd' } : null
      }));
      return send({ object: 'list', has_more: false, data });
    }
    if (req.method === 'POST' && u === '/v1/checkout/sessions') {
      const id = 'cs_test_defzip_' + (++n);
      sessions[id] = { id, object: 'checkout.session', url: 'https://checkout.stripe.test/' + id, payment_status: 'unpaid', status: 'open' };
      return send(sessions[id]);
    }
    if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) {
      return send(sessions[u.split('/').pop()] || {});
    }
    if (u.startsWith('/__pay/')) {
      const id = u.slice('/__pay/'.length);
      const email = urlObj.search ? decodeURIComponent(urlObj.search.slice(1)) : 'buyer@example.com';
      const s = sessions[id];
      Object.assign(s, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_' + id, customer_details: { email, name: 'Test Buyer' } });
      return send(s);
    }
    res.statusCode = 404;
    send({ error: { message: 'not found' } });
  });
});

async function parsedMail(filterFn) {
  const out = [];
  for (const m of received) {
    const p = await simpleParser(m.raw);
    const entry = { to: m.to, subject: p.subject || '', text: p.text || '', attachments: p.attachments || [] };
    if (!filterFn || filterFn(entry)) out.push(entry);
  }
  return out;
}

async function run() {
  await new Promise(r => smtp.listen(0, '127.0.0.1', r));
  await new Promise(r => mockStripe.listen(0, '127.0.0.1', r));

  const mockEnv = path.join(tmp, '.env.mock');
  fs.writeFileSync(mockEnv, '');
  Object.assign(process.env, {
    ENV_FILE: mockEnv,
    STRIPE_SECRET_KEY: 'sk_test_shared_zip',
    STRIPE_WEBHOOK_SECRET: 'whsec_test_shared_zip',
    STRIPE_MOCK_PORT: String(mockStripe.address().port),
    STRIPE_CATALOG: 'on',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.server.address().port),
    SMTP_SECURE: 'false',
    SMTP_USER: '',
    SMTP_PASS: '',
    RESEND_API_KEY: '',
    MAIL_FROM: 'Trader WorkStation <store@example.com>',
    ADMIN_EMAIL: 'owner@example.com',
    NATHAN_EMAIL: '',
    DRY_RUN: 'false',
    DATA_DIR: DATA,
    DL_DIR: DL,
    DEFAULT_PACK_FILE: './downloads-test/order-flow-mastery.zip',
    ADMIN_TOKEN: 'adm_defzip_tok',
    NATHAN_TOKEN: 'nath_defzip_tok',
    YOUTUBE_AUTO_POLL: 'off'
  });

  const app = require(path.join(twsDir, 'server.js'));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  const B = 'http://127.0.0.1:' + srv.address().port;
  const M = 'http://127.0.0.1:' + mockStripe.address().port;

  const J = (u, body, tok) => fetch(B + u, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const waitFor = async (fn, maxMs = 4000) => {
    const end = Date.now() + maxMs;
    while (Date.now() < end) {
      if (await fn()) return true;
      await wait(40);
    }
    return false;
  };
  const readStore = () => JSON.parse(fs.readFileSync(path.join(DATA, 'store.json'), 'utf8'));

  let pass = 0, fail = 0;
  const ok = (cond, msg) => {
    if (cond) { pass++; console.log('PASS:', msg); }
    else { fail++; console.error('FAIL:', msg); }
  };

  try {
    // 1. Validate source Order Flow dummy ZIP header, decompression & entry list without copying
    const parsedEntries = inspectZipBuffer(sourceBuf);
    const zipEntries = parsedEntries.map(e => e.name).sort();
    ok(sourceBuf[0] === 0x50 && sourceBuf[1] === 0x4b && zipEntries.length === 3 && zipEntries.includes('dummy_document.pdf') && zipEntries.includes('dummy_script.py') && zipEntries.includes('dummy_video.mp4'),
      'Existing Order Flow dummy ZIP valid (' + sourceBuf.length + ' B, sha256=' + sha256(sourceBuf).slice(0, 12) + '..., entries: ' + parsedEntries.map(e => e.name + ':' + e.bytes + 'B').join(', ') + ')');

    // 2. Admin catalog shows file:true for all 9 products using DEFAULT_PACK_FILE
    const cat = await J('/api/admin/catalog', undefined, 'adm_defzip_tok');
    const prods = await J('/api/products');
    ok(cat.s === 200 && prods.s === 200 && prods.d.length === 9 && cat.d.items.length === 9 && cat.d.items.every(i => i.file === true),
      'All 9 catalog products report deliverable file:true using shared Order Flow dummy ZIP');

    // 3. Test all 8 non-TradeStation products end-to-end (including institutional-order-flow-mastery)
    const nonTs = prods.d.filter(p => !p.tradestation);
    for (const p of nonTs) {
      received.length = 0;
      const email = 'buyer_' + p.id + '@example.com';
      const co = await J('/api/checkout', { items: [{ id: p.id, quantity: 1 }] });
      const sid = co.d.url.split('/').pop();
      await fetch(M + '/__pay/' + sid + '?' + encodeURIComponent(email));
      const ord = await J('/api/order?session_id=' + sid);
      await waitFor(async () => (await parsedMail(m => m.to.includes(email) && /Order Has Been Received/i.test(m.subject))).length >= 1);
      const confMail = await parsedMail(m => m.to.includes(email) && /Order Has Been Received/i.test(m.subject));
      const dl = await fetch(B + '/download/' + ord.d.token + '/' + p.id);
      const dlBuf = Buffer.from(await dl.arrayBuffer());
      const disp = dl.headers.get('content-disposition') || '';
      ok(ord.s === 200 && ord.d.status === 'paid' && confMail.length === 1 && confMail[0].text.includes('session_id=' + sid)
        && dl.status === 200 && disp.includes(p.id + '.zip') && !disp.includes('readme.txt') && Buffer.compare(dlBuf, sourceBuf) === 0,
        'Product [' + p.id + '] order confirmation + direct shared ZIP download passed');
    }

    // 4. Test TradeStation product (order-flow-mastery) full lifecycle using ONLY DEFAULT_PACK_FILE
    received.length = 0;
    const tsProd = prods.d.find(p => p.tradestation);
    const tsEmail = 'tsbuyer@example.com';
    const coTs = await J('/api/checkout', { items: [{ id: tsProd.id, quantity: 1 }] });
    const sidTs = coTs.d.url.split('/').pop();
    await fetch(M + '/__pay/' + sidTs + '?' + encodeURIComponent(tsEmail));
    const ordTs0 = await J('/api/order?session_id=' + sidTs);
    const dlLocked = await fetch(B + '/download/' + ordTs0.d.token + '/' + tsProd.id);
    ok(dlLocked.status === 403, 'TradeStation order blocked (403) before Customer ID verification');

    await J('/api/order/customer-id', { session_id: sidTs, customer_id: '99887766', confirm_id: '99887766' });
    const storedTs = readStore().orders.find(o => o.session_id === sidTs);
    await J('/api/admin/licenses', { id: storedTs.id, action: 'approve' }, 'adm_defzip_tok');
    await waitFor(() => !!readStore().orders.find(o => o.id === storedTs.id).ts.pack_sent_at);

    const packMails = await parsedMail(m => m.to.includes(tsEmail) && /Pack Is Ready/i.test(m.subject));
    const zipAtt = packMails[0] && packMails[0].attachments.find(a => a.filename === tsProd.id + '.zip');
    ok(!!zipAtt && Buffer.compare(zipAtt.content, sourceBuf) === 0, 'TradeStation Pack Ready email attaches shared dummy ZIP as ' + tsProd.id + '.zip');

    const dlActive = await fetch(B + '/download/' + ordTs0.d.token + '/' + tsProd.id);
    const dlActiveBuf = Buffer.from(await dlActive.arrayBuffer());
    ok(dlActive.status === 200 && Buffer.compare(dlActiveBuf, sourceBuf) === 0, 'Verified TradeStation download returns 200 with shared dummy ZIP');

    received.length = 0;
    await J('/api/admin/licenses', { id: storedTs.id, action: 'revoke', note: 'Demo revoke test' }, 'adm_defzip_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes(tsEmail) && /Access Revoked/i.test(m.subject))).length >= 1);
    const dlRevoked = await fetch(B + '/download/' + ordTs0.d.token + '/' + tsProd.id);
    ok(dlRevoked.status === 403, 'Revocation blocks download with HTTP 403');

    received.length = 0;
    await J('/api/nathan/licenses', { id: storedTs.id, action: 'reactivate', note: 'Demo restore' }, 'nath_defzip_tok');
    await waitFor(async () => (await parsedMail(m => m.to.includes(tsEmail) && /Reactivated/i.test(m.subject))).length >= 1);
    const dlRestored = await fetch(B + '/download/' + ordTs0.d.token + '/' + tsProd.id);
    const dlRestoredBuf = Buffer.from(await dlRestored.arrayBuffer());
    ok(dlRestored.status === 200 && Buffer.compare(dlRestoredBuf, sourceBuf) === 0, 'Reactivation restores HTTP 200 download with shared dummy ZIP');

    // 5. Verify specific per-product file STILL overrides DEFAULT_PACK_FILE when present later
    fs.writeFileSync(path.join(DL, 'technical-analysis-blueprint.pdf'), '%PDF-1.4 specific-override');
    const ordPdf = readStore().orders.find(o => o.items[0].id === 'technical-analysis-blueprint');
    const dlCustomPdf = await fetch(B + '/download/' + ordPdf.token + '/technical-analysis-blueprint');
    ok(dlCustomPdf.status === 200 && (await dlCustomPdf.text()) === '%PDF-1.4 specific-override', 'Specific per-product file takes priority over temporary DEFAULT_PACK_FILE');

    console.log('\nShared Default ZIP (9 products) tests: ' + pass + ' passed, ' + fail + ' failed');
    return fail;
  } finally {
    if (srv.closeAllConnections) srv.closeAllConnections();
    srv.close();
    if (mockStripe.closeAllConnections) mockStripe.closeAllConnections();
    mockStripe.close();
    smtp.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

run().then(fail => process.exit(fail ? 1 : 0)).catch(e => { console.error(e); process.exit(1); });
