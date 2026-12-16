// One-time helper: copies the products in products.json INTO your Stripe account, so that from then on you manage them in Stripe.
//   node stripe-import-products.js --dry-run     (shows what it would create, changes nothing)
//   node stripe-import-products.js               (creates them)
// Safe to run again: a product whose slug already exists in Stripe is skipped, never changed or duplicated.
// It uses the key in .env, so run it with the key of the mode you want (sk_live_ = real products, sk_test_ = test products).
const fs = require('fs'), path = require('path'), Stripe = require('stripe'), sh = require('./stripe-help');
const ENV_PATH = sh.loadEnv(__dirname);
const DRY = process.argv.includes('--dry-run');
const KEY = String(process.env.STRIPE_SECRET_KEY || '').trim().replace(/^["']+|["']+$/g, '');
try { sh.assertSafeStripeKey(ENV_PATH, KEY); } catch (e) { console.error('\n' + e.message + '\n'); process.exit(1); }
if (!KEY || /^pk_/.test(KEY)) { console.log('\nSTRIPE_SECRET_KEY is missing or is not a secret key. Fix .env first (node stripe-check.js helps).\n'); process.exit(1); }
const live = /^(sk|rk)_live_/.test(KEY);
const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '');
const pub = /^https:\/\//.test(base) && !/localhost|127\.0\.0\.1/.test(base);
const local = JSON.parse(fs.readFileSync(path.join(__dirname, 'products.json'), 'utf8'));
const stripe = new Stripe(KEY, { maxNetworkRetries: 1, timeout: 20000 });

(async () => {
  console.log('\n' + (DRY ? 'DRY RUN (nothing is created)' : 'IMPORTING PRODUCTS') + ' into your Stripe ' + (live ? 'LIVE' : 'TEST') + ' account\n');
  const have = new Map(); let after = '';
  for (let i = 0; i < 10; i++) {
    const page = await stripe.products.list(Object.assign({ limit: 100 }, after ? { starting_after: after } : {}));
    page.data.forEach(sp => { const s = (sp.metadata || {}).slug; if (s) have.set(s, sp); });
    if (!page.has_more || !page.data.length) break; after = page.data[page.data.length - 1].id;
  }
  let made = 0, skipped = 0;
  for (const p of local) {
    if (have.has(p.id)) { console.log('  skip    ' + p.name + ' (already in Stripe)'); skipped++; continue; }
    const body = {
      name: p.name, description: p.description || p.tagline || undefined,
      metadata: { slug: p.id, alias: p.alias || '', category: p.category || '', format: p.format || '', tagline: p.tagline || '', tradestation: p.tradestation ? 'true' : '' },
      marketing_features: (p.features || []).slice(0, 15).map(f => ({ name: String(f).slice(0, 80) })),
      default_price_data: { currency: 'usd', unit_amount: Math.round(p.price * 100) }
    };
    if (!body.marketing_features.length) delete body.marketing_features;
    Object.keys(body.metadata).forEach(k => { if (!body.metadata[k]) delete body.metadata[k]; }); // Stripe does not keep empty metadata values
    if (pub && p.image) body.images = [base + p.image];
    if (DRY) { console.log('  would create  ' + p.name + '  $' + Number(p.price).toFixed(2) + (body.images ? '  (image ' + body.images[0] + ')' : '')); made++; continue; }
    try { const sp = await stripe.products.create(body); console.log('  created ' + p.name + '  $' + Number(p.price).toFixed(2) + '  ' + sp.id); made++; }
    catch (e) { console.log('  FAILED  ' + p.name + ': ' + String(e.message).slice(0, 160)); }
  }
  console.log('\n' + (DRY ? 'Would create ' : 'Created ') + made + ', skipped ' + skipped + '.');
  if (!DRY && made) console.log('\nNext: restart the site (or Admin > Stripe > Products > "Sync now"). Then add each product\'s cover image in the Stripe Dashboard' + (pub ? '' : ' (images were not sent because BASE_URL is not a public https address)') + '.\n');
  else console.log('');
})().catch(e => { console.log('\nStopped: ' + String(e.message).slice(0, 220) + '\nCheck: node stripe-check.js\n'); process.exit(1); });
