// Checks that a paid, verified TradeStation order gets its zip pack emailed.
// Uses a FAKE Stripe and a LOCAL mail sink: no money moves, nothing is sent to a real inbox.
// Works on Windows, Mac and Linux (Node only). Run from the tws folder:  node test/pack-zip-check.js
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { SMTPServer } = require('smtp-server');
const { simpleParser } = require('mailparser');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tws-pack-'));
const DL = path.join(tmp, 'dl'); fs.mkdirSync(DL, { recursive: true });
const FIXTURE = path.join(__dirname, 'fixtures', 'dummy-pack.zip');
// The pack the buyer should receive: the same file, placed where the store looks for it.
fs.copyFileSync(FIXTURE, path.join(DL, 'order-flow-mastery.zip'));

// Local mail sink: keeps every email the store sends.
const received = [];
const smtp = new SMTPServer({
  authOptional: true, disabledCommands: ['AUTH', 'STARTTLS'],
  onData(stream, session, cb) {
    const chunks = []; stream.on('data', c => chunks.push(c));
    stream.on('end', () => { received.push({ to: session.envelope.rcptTo.map(r => r.address), raw: Buffer.concat(chunks) }); cb(); });
  }
});

// Fake Stripe: creates checkout sessions and lets the test mark them paid.
let n = 0; const sessions = {};
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const send = o => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
    const u = req.url.split('?')[0];
    if (req.method === 'POST' && u === '/v1/checkout/sessions') { const id = 'cs_test_' + (++n); sessions[id] = { id, object: 'checkout.session', url: 'https://checkout.stripe.test/' + id, payment_status: 'unpaid', status: 'open' }; return send(sessions[id]); }
    if (req.method === 'GET' && u.startsWith('/v1/checkout/sessions/')) return send(sessions[u.split('/').pop()] || {});
    if (u.startsWith('/__pay/')) { const s = sessions[u.split('/').pop()]; Object.assign(s, { payment_status: 'paid', status: 'complete', payment_intent: 'pi_' + s.id, customer_details: { email: 'buyer@example.com' } }); return send(s); }
    res.statusCode = 404; send({ error: { message: 'no' } });
  });
});

// Lists the file names inside a zip, read straight from its directory (no unzip tool needed).
function zipNames(buf) {
  const names = []; let i = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  while (i >= 0) {
    const len = buf.readUInt16LE(i + 28); names.push(buf.toString('utf8', i + 46, i + 46 + len));
    i = i > 0 ? buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]), i - 1) : -1;
  }
  return names.reverse();
}

smtp.listen(0, '127.0.0.1', () => mock.listen(0, async () => {
  // Point the store at the fake Stripe and the local mail sink BEFORE loading server.js.
  // (Variables already set here win over anything in .env.)
  const mockEnv = path.join(tmp, '.env.mock'); fs.writeFileSync(mockEnv, '');
  Object.assign(process.env, {
    ENV_FILE: mockEnv,
    STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_test_mock', STRIPE_MOCK_PORT: String(mock.address().port), STRIPE_CATALOG: 'off',
    SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.server.address().port), SMTP_SECURE: 'false',
    SMTP_USER: '', SMTP_PASS: '', DRY_RUN: 'false', RESEND_API_KEY: '', MAIL_REPLY_TO: '',
    MAIL_FROM: 'Trader WorkStation <test@example.com>', DATA_DIR: path.join(tmp, 'data'), DL_DIR: DL,
    ADMIN_TOKEN: 'secret', BASE_URL: '', YOUTUBE_AUTO_POLL: 'off'
  });
  const app = require('../server.js'); const srv = app.listen(0);
  const B = 'http://localhost:' + srv.address().port, M = 'http://localhost:' + mock.address().port;
  const J = (u, body, tok) => fetch(B + u, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ s: r.status, d: await r.json().catch(() => null) }));
  let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + m); };

  try {
    const subMod = require('../subscription');
    const c = await J('/api/checkout', { items: [{ id: 'order-flow-mastery', quantity: 1 }] });
    ok(c.s === 200, 'checkout started (fake Stripe)');
    await fetch(M + '/__pay/cs_test_1');
    const paid = (await J('/api/order?session_id=cs_test_1')).d;
    ok(paid && paid.status === 'paid' && paid.ts === null && paid.subscriptionStatus === 'pending', 'payment marked paid cleanly as pending (72h wait) without Customer ID step');
    await new Promise(r => setTimeout(r, 150));
    const pendingOrd = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'store.json'), 'utf8')).orders[0];
    ok(!pendingOrd.pack_sent_at && !pendingOrd.activatedAt, 'pack email is held during 72-hour waiting period before activation');

    // Simulate 72-hour waiting period completing and run due-activation sweep
    const agedPaidIso = new Date(Date.now() - 73 * 3600 * 1000).toISOString();
    const agedSchedIso = subMod.computeScheduledActivationAt(agedPaidIso);
    const memOrd = app._db.orders[0];
    memOrd.paid_at = agedPaidIso;
    memOrd.scheduledActivationAt = agedSchedIso;
    memOrd.subscriptionFromDate = agedSchedIso;
    memOrd.subscriptionToDate = subMod.addCalendarMonthsUtc(agedSchedIso, 1);
    memOrd.items[0].scheduledActivationAt = agedSchedIso;
    memOrd.items[0].subscriptionFromDate = agedSchedIso;
    memOrd.items[0].subscriptionToDate = subMod.addCalendarMonthsUtc(agedSchedIso, 1);
    await app.processDueActivations();

    for (let w = 0; w < 40; w++) {
      const cur = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'store.json'), 'utf8')).orders[0];
      if (cur && cur.pack_sent_at) break;
      await new Promise(r => setTimeout(r, 100));
    }

    const after = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'store.json'), 'utf8')).orders[0];
    ok(!!after.pack_sent_at && !!after.activatedAt, 'pack marked as sent once 72h activation completes');
    ok(!after.pack_error, 'no pack error: ' + (after.pack_error || 'none'));

    // Find the pack email by its subject, then read it properly.
    let packMail = null, parsed = null;
    for (const m of received) {
      if (!m.to.includes('buyer@example.com')) continue;
      const p = await simpleParser(m.raw);
      if (/Pack Is Ready/i.test(p.subject || '')) { packMail = m; parsed = p; break; }
    }
    ok(!!packMail, 'buyer@example.com received the pack email' + (parsed ? ': ' + parsed.subject : ''));
    const zipAtt = parsed && (parsed.attachments || []).find(a => /\.zip$/i.test(a.filename || ''));
    ok(!!zipAtt, 'the email has a zip attachment' + (zipAtt ? ': ' + zipAtt.filename : ''));
    if (zipAtt) {
      const names = zipNames(zipAtt.content).sort();
      ok(names.length === 3, 'zip holds 3 files: ' + names.join(', '));
      ok(names.includes('dummy_document.pdf') && names.includes('dummy_video.mp4') && names.includes('dummy_script.py'), 'zip holds the PDF, video and script');
      ok(Buffer.compare(zipAtt.content, fs.readFileSync(FIXTURE)) === 0, 'attached zip is identical to the pack in downloads');
    }
  } catch (e) { fail++; console.log('ERROR ' + e.message); }

  console.log(`\n${pass} passed, ${fail} failed`);
  srv.close(); mock.close(); smtp.close(); process.exit(fail ? 1 : 0);
}));
