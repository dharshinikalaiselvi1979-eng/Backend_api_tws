// Turns Stripe Products into the product list the website uses.
// Pure functions only (no network, no files), so they are easy to test.
//
// Rules in one place:
//  - A product is matched to the website by its "slug" (Stripe metadata key `slug`). The slug is the website's product id:
//    it names the download file and is stored on every order, so it must never change. If a Stripe product has no slug
//    yet, one is made from its name ONCE and remembered (slugMap), so renaming the product later does not change it.
//  - Stripe wins for: name, description, price, image, feature list, category, tagline, format, alias, TradeStation flag.
//    Anything Stripe does not have falls back to the website's own products.json.
//  - Archived in Stripe  -> the product disappears from the shop.
//  - Only in products.json (never put in Stripe) -> stays in the shop unchanged.
//  - Only in Stripe -> appears in the shop with sensible defaults.
//  - Prices must be ONE-TIME, USD, fixed amount, at least $0.50. Anything else is skipped with a clear note.

const slugify = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const cleanSlug = v => {
  const s = slugify(v);
  return (!s || s === 'undefined' || s === 'null' || s === 'nan') ? '' : s;
};
const truthy = v => /^(1|true|yes|on)$/i.test(String(v == null ? '' : v).trim());
const firstSentence = t => { const s = String(t || '').trim().replace(/\s+/g, ' '); const m = s.match(/^(.{20,140}?[.!?])(\s|$)/); return (m ? m[1] : s.slice(0, 120)).trim(); };
const PLACEHOLDER_IMG = '/images/product-placeholder.svg';

// Keep only what we need from a Stripe product (this is also what is cached on disk).
function slim(sp) {
  const dp = sp.default_price && typeof sp.default_price === 'object' ? sp.default_price : null;
  return {
    id: sp.id, active: sp.active !== false, name: String(sp.name || '').trim(), description: String(sp.description || '').trim(),
    image: (sp.images && sp.images[0]) || '', metadata: sp.metadata || {}, created: sp.created || 0,
    features: (sp.marketing_features || []).map(f => String((f && f.name) || '').trim()).filter(Boolean),
    price: dp ? { id: dp.id || '', currency: String(dp.currency || '').toLowerCase(), amount: dp.unit_amount, type: dp.type || 'one_time', active: dp.active !== false, custom: !!dp.custom_unit_amount, tiered: dp.billing_scheme === 'tiered' } : null
  };
}

// Why a Stripe price cannot be used (or '' when it is fine).
function priceProblem(pr) {
  if (!pr) return 'has no default price. In Stripe open the product and set a default price';
  if (pr.type !== 'one_time') return 'has a recurring price. The shop only sells one-time prices';
  if (pr.currency !== 'usd') return 'is priced in ' + (pr.currency || '?').toUpperCase() + '. The shop sells in USD';
  if (pr.custom || pr.tiered || !Number.isInteger(pr.amount)) return 'has a customer-chosen or tiered price. Use a fixed price';
  if (pr.amount < 50) return 'costs less than $0.50, which Stripe does not allow';
  return '';
}

// base: products.json list. list: slim Stripe products. slugMap: { prod_xxx: slug } remembered from earlier syncs.
function build(base, list, slugMap, productImages) {
  slugMap = slugMap || {};
  productImages = productImages || {};
  const issues = [], slugAdds = {}, items = [], localById = new Map(base.map(p => [p.id, p]));
  const localByName = new Map(base.map(p => [String(p.name || '').trim().toLowerCase(), p]));
  const taken = new Set(), claimed = new Set(), hide = new Set(), out = new Map(), inactiveOut = [];
  const slugOf = sp => cleanSlug((sp.metadata || {}).slug) || cleanSlug(slugMap[sp.id]) || '';
  const uniq = want => { let s = want, n = 2; while (taken.has(s)) s = want + '-' + n++; return s; };
  const isStripeActive = sp => sp.active !== false && !truthy((sp.metadata || {}).archived);

  // Filter out accidental orphan duplicates whose Stripe metadata.slug was saved literally as "undefined" when base already has that product name.
  const filteredList = (list || []).filter(sp => {
    const rawMdSlug = String((sp.metadata && sp.metadata.slug) || '').trim().toLowerCase();
    const mapped = String(slugMap[sp.id] || '').trim().toLowerCase();
    if ((rawMdSlug === 'undefined' || mapped === 'undefined') && sp.name && localByName.has(sp.name.trim().toLowerCase())) {
      issues.push({ level: 'warn', product: sp.name, text: 'Skipped orphan Stripe duplicate with invalid "undefined" slug.' });
      return false;
    }
    return true;
  });

  // active products first, so a re-created product beats an inactive/archived one that has the same slug
  const active = filteredList.filter(isStripeActive).sort((a, b) => (a.created || 0) - (b.created || 0));
  const inactive = filteredList.filter(sp => !isStripeActive(sp)).sort((a, b) => (a.created || 0) - (b.created || 0));
  // explicit or remembered slugs are reserved before any new slug is invented
  const slugs = new Map();
  active.forEach(sp => { const s = slugOf(sp); if (s && !taken.has(s)) { taken.add(s); slugs.set(sp.id, s); } });
  active.forEach(sp => { if (slugs.has(sp.id)) return; const s = uniq(cleanSlug(sp.name) || sp.id.toLowerCase()); taken.add(s); slugs.set(sp.id, s); });

  const makeRecord = (sp, slug, loc, prob, price, isActive, isArchived, archivedAt) => {
    const md = sp.metadata || {};
    const desc = sp.description || (loc && loc.description) || md.tagline || '';
    const mdLocalImg = md.local_image && (/^https?:\/\/\S+$/i.test(md.local_image) || /^\/(?:images|product-images)\/[\w.\-\/]+$/i.test(md.local_image)) ? md.local_image : '';
    const persistedImg = productImages[slug] || mdLocalImg || sp.image || (loc && loc.image) || PLACEHOLDER_IMG;
    const p = Object.assign({}, loc || {}, {
      id: slug,
      alias: md.alias ? slugify(md.alias) : ((loc && loc.alias) || ''),
      name: sp.name || (loc && loc.name) || sp.id,
      tagline: md.tagline || (loc && loc.tagline) || firstSentence(desc),
      description: desc,
      category: md.category || (loc && loc.category) || 'General',
      price,
      catalogPrice: price,
      format: md.format || (loc && loc.format) || 'PDF',
      features: sp.features && sp.features.length ? sp.features : ((loc && loc.features) || []),
      image: persistedImg,
      stripe_id: sp.id,
      price_id: !prob && sp.price && sp.price.id ? sp.price.id : ((loc && loc.price_id) || ''),
      active: isActive,
      archived: isArchived,
      archivedAt: archivedAt || ''
    });
    if (Array.isArray(loc && loc.images) && (productImages[slug] || mdLocalImg || sp.image)) {
      p.images = [persistedImg];
    }
    const indRaw = md.indicator != null ? String(md.indicator).trim() : ((loc && loc.indicator) || '');
    if (indRaw) p.indicator = indRaw;
    const sessRaw = Number(md.allowed_active_sessions != null ? md.allowed_active_sessions : (md.allowedActiveSessions != null ? md.allowedActiveSessions : (loc && loc.allowedActiveSessions)));
    if (Number.isInteger(sessRaw) && sessRaw >= 1) p.allowedActiveSessions = sessRaw;
    if (md.tradestation != null && md.tradestation !== '') { if (truthy(md.tradestation)) p.tradestation = true; else delete p.tradestation; }
    return p;
  };

  for (const sp of active) {
    const slug = slugs.get(sp.id), md = sp.metadata || {}, loc = localById.get(slug) || null, label = sp.name || sp.id;
    if (slugMap[sp.id] !== slug) slugAdds[sp.id] = slug;
    const prob = priceProblem(sp.price);
    let price;
    if (!prob) price = sp.price.amount / 100;
    else if (loc) { price = loc.price; issues.push({ level: 'warn', product: label, text: 'Stripe price ignored: the product ' + prob + '. The shop keeps showing $' + Number(loc.price).toFixed(2) + ' from products.json.' }); }
    else { issues.push({ level: 'warn', product: label, text: 'Not shown on the website: the product ' + prob + '.' }); continue; }
    if (!sp.name && !(loc && loc.name)) { issues.push({ level: 'warn', product: sp.id, text: 'Not shown: the product has no name.' }); continue; }
    const p = makeRecord(sp, slug, loc, prob, price, true, false, '');
    if (!p.description) issues.push({ level: 'info', product: p.name, text: 'No description yet. Add one in Stripe (Product > Description).' });
    if (!sp.image && !(loc && loc.image)) issues.push({ level: 'info', product: p.name, text: 'No image yet. Add one in Stripe (Product > Images); a placeholder is shown meanwhile.' });
    out.set(slug, p); claimed.add(slug); items.push({ id: slug, source: 'stripe' });
  }
  for (const sp of inactive) {
    const md = sp.metadata || {};
    const rawSlug = slugOf(sp) || slugify(sp.name) || sp.id.toLowerCase();
    const displaySlug = !taken.has(rawSlug) ? (taken.add(rawSlug), rawSlug) : (rawSlug + '--archived-' + sp.id.slice(-6));
    if (rawSlug && !claimed.has(rawSlug) && localById.has(rawSlug)) hide.add(rawSlug);
    if (slugMap[sp.id] !== rawSlug) slugAdds[sp.id] = rawSlug;
    const loc = localById.get(rawSlug) || null;
    const prob = priceProblem(sp.price);
    const price = (!prob && sp.price) ? (sp.price.amount / 100) : (sp.price && Number.isInteger(sp.price.amount) ? sp.price.amount / 100 : ((loc && loc.price) || 0));
    const isArch = truthy(md.archived);
    inactiveOut.push(makeRecord(sp, displaySlug, loc, prob, price, false, isArch, String(md.archived_at || '')));
  }

  // keep the website's own order first, then products that exist only in Stripe (oldest first)
  const products = [];
  const allProducts = [];
  const toPublic = p => {
    const q = Object.assign({}, p);
    delete q.active; delete q.archived; delete q.archivedAt; delete q.catalogPrice;
    return q;
  };
  for (const lp of base) {
    if (out.has(lp.id)) {
      const full = out.get(lp.id);
      products.push(toPublic(full));
      allProducts.push(full);
      out.delete(lp.id);
    } else if (hide.has(lp.id)) {
      issues.push({ level: 'info', product: lp.name, text: (inactiveOut.some(x => x.id === lp.id && x.archived) ? 'Archived' : 'Deactivated') + ' in Stripe, so it is hidden from the website.' });
    } else {
      const overrideImg = productImages[lp.id] || lp.image || PLACEHOLDER_IMG;
      const full = Object.assign({}, lp, {
        image: overrideImg,
        ...(Array.isArray(lp.images) && productImages[lp.id] ? { images: [overrideImg] } : {}),
        catalogPrice: lp.price, active: true, archived: false, archivedAt: ''
      });
      const pubCopy = toPublic(full);
      products.push(pubCopy);
      allProducts.push(full);
      items.push({ id: lp.id, source: 'site file' });
    }
  }
  out.forEach(full => {
    products.push(toPublic(full));
    allProducts.push(full);
  });
  inactiveOut.forEach(full => allProducts.push(full));

  const src = new Map(items.map(i => [i.id, i.source]));
  const toAdminItem = p => ({
    id: p.id, alias: p.alias || '', name: p.name, tagline: p.tagline || '', description: p.description || '',
    category: p.category || 'General', format: p.format || 'PDF', price: p.price, catalogPrice: p.catalogPrice != null ? p.catalogPrice : p.price,
    price_id: p.price_id || '', stripe_id: p.stripe_id || '', image: p.image || '', features: p.features || [],
    tradestation: !!p.tradestation, indicator: p.indicator || '', allowedActiveSessions: p.allowedActiveSessions || null,
    active: p.active !== false, archived: !!p.archived, archivedAt: p.archivedAt || '',
    source: p.stripe_id ? 'stripe' : (src.get(p.id) || 'site file')
  });
  return {
    products,
    allProducts,
    issues,
    slugAdds,
    items: products.map(p => ({ id: p.id, name: p.name, price: p.price, price_id: p.price_id || '', alias: p.alias || '', image: p.image || PLACEHOLDER_IMG, source: src.get(p.id) || 'stripe', stripe_id: p.stripe_id || '', tradestation: !!p.tradestation })),
    allItems: allProducts.map(toAdminItem)
  };
}

module.exports = { slim, build, priceProblem, slugify, cleanSlug, PLACEHOLDER_IMG };
