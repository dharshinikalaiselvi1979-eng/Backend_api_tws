// Small helpers shared by server.js and stripe-check.js. No secrets are ever printed here.

// Turn a Stripe error into plain words + the next step. Returns { code, say, fix }.
function hint(e) {
  const m = String((e && e.message) || e || ''), t = (e && (e.type || e.code)) || '', status = e && e.statusCode;
  const is = re => re.test(m) || re.test(String(t));
  if (is(/Invalid API Key|api_key_invalid|StripeAuthenticationError/i) || status === 401)
    return { code: 'bad_key', say: 'Stripe rejected the secret key.', fix: 'Copy the key again from Stripe → Developers → API keys (Secret key, starts sk_live_), paste it after STRIPE_SECRET_KEY= with no spaces or quotes, save .env and restart. If you rolled the key, the old one stops working.' };
  if (is(/permission|does not have the required permissions|StripePermissionError/i) || status === 403)
    return { code: 'restricted_key', say: 'This key is a restricted key without enough permissions.', fix: 'Use the normal Secret key (sk_live_...), or give the restricted key write access to "Checkout Sessions", "PaymentIntents", "Refunds" and read access to "Charges", "Account", "Products" and "Prices".' };
  if (is(/Indian regulations|export transactions?|export charges?|purpose code|\bIEC\b|exports? (is|are) not enabled/i))
    return { code: 'india_export', say: 'Stripe India needs export details for payments from outside India.', fix: 'In .env add STRIPE_INDIA_EXPORT=1 and restart (the site then sends a description and asks for the billing address). In the Stripe Dashboard → Settings → Business details, make sure "I am exporting to customers outside India" is turned on, your Importer-Exporter Code is added if Stripe asks, and a transaction purpose code is chosen. Individuals cannot take international payments: the account must be a registered business.' };
  if (is(/cannot currently make live charges|activate your account|account.*not.*(activated|enabled)|live mode.*(not|cannot)|charges.*not.*enabled|account_invalid/i))
    return { code: 'not_activated', say: 'Your Stripe account is not activated for live payments yet.', fix: 'In the Stripe Dashboard finish "Activate your account": business details, identity, bank account. Until Stripe approves it, only test mode works.' };
  if (is(/currency|not supported|presentment/i))
    return { code: 'currency', say: 'Stripe does not allow this currency for your account.', fix: 'The shop prices in USD. For India accounts USD is an export currency, so export must be enabled (see STRIPE_INDIA_EXPORT in STRIPE-SETUP.txt). Ask Stripe support to enable USD if it is a different country.' };
  if (is(/Invalid URL|success_url|cancel_url/i))
    return { code: 'bad_url', say: 'Stripe did not accept the return address.', fix: 'Set BASE_URL=https://your-real-domain in .env (no trailing slash, no localhost) and restart.' };
  if (is(/ECONN|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|connection|network|timed? ?out|StripeConnectionError/i))
    return { code: 'network', say: 'This computer or host could not reach api.stripe.com.', fix: 'Check the internet connection, a firewall, a VPN or a proxy. Then restart. Some hosts block outgoing connections: allow https to api.stripe.com.' };
  if (is(/rate limit|too many requests|429/i) || status === 429)
    return { code: 'rate', say: 'Stripe is asking us to slow down.', fix: 'Wait a minute and try again.' };
  return { code: 'other', say: 'Stripe said: ' + m.slice(0, 220), fix: 'Open the Stripe Dashboard → Developers → Logs to see the full request and reason.' };
}

// Extra Checkout fields. The description is always sent (it also helps you read the Stripe dashboard).
// STRIPE_INDIA_EXPORT=1 additionally makes Checkout collect the buyer's billing address (name + country),
// which Stripe India requires for payments from customers outside India.
function checkoutExtras(names, env) {
  const e = env || process.env;
  const desc = ('Digital trading education: ' + (names || []).filter(Boolean).join(', ')).slice(0, 500);
  const x = { payment_intent_data: { description: desc } };
  if (/^(1|true|yes|on)$/i.test(String(e.STRIPE_INDIA_EXPORT || '').trim())) x.billing_address_collection = 'required';
  return x;
}

// Look at the raw .env text and report mistakes that dotenv silently ignores. Returns an array of plain sentences.
function envProblems(text) {
  const out = [];
  String(text || '').split(/\r?\n/).forEach((line, i) => {
    const s = line.trim(); if (!s || s[0] === '#') return;
    const m = s.match(/^(?:export\s+)?([^=]+?)\s*=/);
    if (!m) { out.push('.env line ' + (i + 1) + ' is not NAME=value (it is ignored).'); return; }
    if (/\s/.test(m[1])) out.push('.env line ' + (i + 1) + ': the name "' + m[1] + '" has a space, so the whole line is ignored. Names use underscores, like STRIPE_WEBHOOK_SECRET.');
  });
  return out;
}

const fs = require('fs'), path = require('path');

// Resolve active .env path (--env=.env.test or ENV_FILE=.env.test), defaulting to .env
function resolveEnvPath(dir) {
  const arg = process.argv.find(a => a.startsWith('--env='));
  const rel = arg ? arg.slice(6).trim() : (process.env.ENV_FILE || '.env').trim();
  return path.isAbsolute(rel) ? rel : path.join(dir, rel || '.env');
}

function isTestEnvPath(envPath) {
  return path.basename(String(envPath || '')).toLowerCase() === '.env.test';
}

function assertSafeStripeKey(envPath, key) {
  const k = String(key || '').trim().replace(/^["']+|["']+$/g, '');
  if (isTestEnvPath(envPath) && /^(sk|rk)_live_/i.test(k)) {
    throw new Error('Refusing live Stripe key (' + k.slice(0, 8) + '...) while ' + path.basename(String(envPath)) + ' is active. Only Stripe Test Mode keys (sk_test_ or rk_test_) are allowed.');
  }
  return k;
}

function loadEnv(dir) {
  const envPath = resolveEnvPath(dir);
  require('dotenv').config({ path: envPath });
  return envPath;
}

module.exports = { hint, checkoutExtras, envProblems, resolveEnvPath, isTestEnvPath, assertSafeStripeKey, loadEnv };
