// Run:  node stripe-check.js
// Tells you in plain words whether your Stripe key works and whether a customer checkout can start.
// It never charges anyone: the one test checkout it opens is expired straight away. It never prints your keys.
const fs = require('fs'), path = require('path'), Stripe = require('stripe'), sh = require('./stripe-help');
const ENV_PATH = sh.loadEnv(__dirname);

const KEY = String(process.env.STRIPE_SECRET_KEY || '').trim().replace(/^["']+|["']+$/g, '');
try { sh.assertSafeStripeKey(ENV_PATH, KEY); } catch (e) { console.error('  [FAIL] ' + e.message + '\n'); process.exit(1); }
const ok = t => console.log('  [ OK ] ' + t), bad = (t, f) => { console.log('  [FAIL] ' + t); if (f) console.log('         -> ' + f); problems++; }, warn = (t, f) => { console.log('  [ !! ] ' + t); if (f) console.log('         -> ' + f); }, info = t => console.log('         ' + t);
let problems = 0;
console.log('\nSTRIPE CHECK (nothing is charged, no keys are shown)\n');
console.log('         Env file: ' + path.basename(ENV_PATH) + '\n');

(async () => {
  // 1. .env file itself
  let text = ''; try { text = fs.readFileSync(ENV_PATH, 'utf8'); } catch { bad('No ' + path.basename(ENV_PATH) + ' file next to this script.', 'Copy .env.example (or .env.test.example) and put your Stripe secret key in it.'); }
  sh.envProblems(text).forEach(p => warn(p));

  // 2. the key
  if (!KEY) { bad('STRIPE_SECRET_KEY is empty or missing in .env.', 'Add  STRIPE_SECRET_KEY=sk_live_...  (Stripe Dashboard > Developers > API keys > Secret key).'); return done(); }
  if (/^pk_/.test(KEY)) { bad('STRIPE_SECRET_KEY holds a PUBLISHABLE key (starts pk_).', 'This site needs the Secret key (sk_live_...). The publishable key is not used.'); return done(); }
  if (!/^(sk|rk)_(live|test)_[A-Za-z0-9]{20,}$/.test(KEY)) warn('The key does not look like a normal Stripe secret key (sk_live_ / sk_test_ followed by letters and numbers).', 'Copy it again; make sure no spaces, quotes or line breaks are in it.');
  const live = /^(sk|rk)_live_/.test(KEY);
  ok((live ? 'LIVE' : 'TEST') + ' key found (' + KEY.slice(0, 8) + '...).');
  if (!live) warn('This is a TEST key. No real money will move.', 'For real payments put the live secret key in .env (sk_live_...).');

  const stripe = new Stripe(KEY, { maxNetworkRetries: 1, timeout: 15000 });

  // 3. can we reach Stripe and what is the account state
  let acct = null;
  try {
    acct = await stripe.accounts.retrieve();
    ok('Connected to Stripe' + (acct.country ? ' (account country: ' + acct.country + ')' : '') + '.');
    acct.charges_enabled ? ok('The account can accept payments.') : bad('The account CANNOT accept payments yet.', 'Stripe Dashboard > finish "Activate your account" (business details, identity, bank account). Check the Dashboard for any red notice from Stripe.');
    acct.payouts_enabled ? ok('Payouts to your bank are enabled.') : warn('Payouts are not enabled yet.', 'Add / verify the bank account in the Stripe Dashboard.');
    const rq = acct.requirements || {};
    if (rq.disabled_reason) bad('Stripe has limited the account: ' + rq.disabled_reason + '.', 'Open the Stripe Dashboard and follow the notice, or contact Stripe support.');
    else if ((rq.currently_due || []).length) warn('Stripe still needs ' + rq.currently_due.length + ' detail(s) from you.', 'Dashboard > Settings > Business > complete the requested information.');
  } catch (e) {
    const hh = sh.hint(e);
    if (hh.code === 'restricted_key') warn('Could not read the account (restricted key). Continuing.', hh.fix);
    else { bad(hh.say, hh.fix); if (hh.code === 'bad_key' || hh.code === 'network') return done(); }
  }
  if (acct && acct.country === 'IN') {
    if (/^(1|true|yes|on)$/i.test(String(process.env.STRIPE_INDIA_EXPORT || ''))) ok('India export mode is ON (STRIPE_INDIA_EXPORT=1): billing address is collected.');
    else warn('Your Stripe account is in India but STRIPE_INDIA_EXPORT is not set.', 'Payments from customers outside India are declined without export details. Add STRIPE_INDIA_EXPORT=1 to .env and restart. Also: individuals cannot take international payments; the account must be a registered business with export enabled in Stripe settings.');
  }

  // 4. can a customer checkout start (this is what the Buy button does)
  const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '');
  const ret = base && !/localhost|127\.0\.0\.1/.test(base) ? base : 'https://example.com';
  try {
    const s = await stripe.checkout.sessions.create(Object.assign({
      mode: 'payment', success_url: ret + '/success.html?session_id={CHECKOUT_SESSION_ID}', cancel_url: ret + '/cancel.html',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 100, product_data: { name: 'Stripe connection test (never charged)' } } }]
    }, sh.checkoutExtras(['connection test'])));
    ok('A customer checkout can be started (Stripe accepted a test session, USD).');
    try { await stripe.checkout.sessions.expire(s.id); info('The test session was closed again. Nothing was charged.'); } catch { }
  } catch (e) { const hh = sh.hint(e); bad('Starting a checkout failed. ' + hh.say, hh.fix); info('Stripe\'s own words: ' + String(e.message || '').slice(0, 240)); }

  // 4b. products: the website reads name, description, price, image from Stripe Products
  try {
    const pl = await stripe.products.list({ limit: 100, active: true }), linked = pl.data.filter(x => (x.metadata || {}).slug).length;
    if (!pl.data.length) warn('Your Stripe account has no products yet, so the shop uses products.json.', 'Copy your current products into Stripe once:  node stripe-import-products.js --dry-run   then   node stripe-import-products.js');
    else ok('Stripe has ' + pl.data.length + (pl.has_more ? '+' : '') + ' active product(s); ' + linked + ' linked to the shop by slug.');
    pl.data.forEach(x => { const pr = x.default_price; if (!pr) warn('Product "' + x.name + '" has no default price, so it is not shown on the website.', 'Stripe > Product catalogue > the product > set a default one-time USD price.'); });
  } catch (e) { warn('Could not read products from Stripe (' + sh.hint(e).say + ')', sh.hint(e).fix); }

  // 5. things that make it work for REAL customers
  if (live) {
    if (!base) bad('BASE_URL is empty.', 'Set BASE_URL=https://your-domain in .env (the public address of your site).');
    else if (/localhost|127\.0\.0\.1/.test(base)) bad('BASE_URL is a local address (' + base.replace(/^https?:\/\//, '') + ').', 'Customers cannot come back to your computer after paying. Put the site on a public https address and set BASE_URL=https://your-domain. (Buying yourself from your own computer still works.)');
    else if (!/^https:/.test(base)) bad('BASE_URL is not https.', 'Use https://... for live payments.');
    else ok('BASE_URL is a public https address.');
    process.env.STRIPE_WEBHOOK_SECRET ? ok('Webhook secret is set.') : warn('STRIPE_WEBHOOK_SECRET is not set.', 'Stripe Dashboard > Developers > Webhooks > Add endpoint  https://YOUR-DOMAIN/api/webhook  with events checkout.session.completed, checkout.session.async_payment_succeeded, charge.refunded, product.created, product.updated, product.deleted, price.created, price.updated, price.deleted. Copy its signing secret into .env.');
    if (process.env.STRIPE_WEBHOOK_SECRET && !/^whsec_/.test(process.env.STRIPE_WEBHOOK_SECRET.trim())) warn('STRIPE_WEBHOOK_SECRET should start with whsec_.');
  }
  done();
})().catch(e => { console.log('\nUnexpected error: ' + e.message); process.exit(1); });

function done() {
  console.log('\n' + (problems ? 'RESULT: ' + problems + ' thing(s) to fix (see [FAIL] lines above). Fix, then run this again.' : 'RESULT: all good. Restart the site (npm start) and do ONE small real purchase, then refund it from Admin > Orders.') + '\n');
  process.exit(problems ? 1 : 0);
}
