/* ============================================================
   TraderWorkStation: business details for every legal page
   ------------------------------------------------------------
   EDIT ONLY THE BLOCK BELOW. Save the file, then refresh the
   browser (Ctrl+F5). The Terms, Privacy Policy, Refund Policy,
   Risk Disclosure, FAQ, About and Contact pages all update.
   Anything still in [SQUARE BRACKETS] shows highlighted on the
   page so you can see what is left to fill in.
   ============================================================ */
(function () {
  var C = {
    businessName: 'TraderWorkstation LLC',                         // exact legal name of the company
    brandName:    'TraderWorkStation',                             // the name customers see
    address:      '[STREET ADDRESS, CITY], TX [ZIP]',              // mailing address where legal notices can be sent
    county:       '[COUNTY]',                                      // Texas county for court venue, e.g. Harris (write the name only)
    email:        'traderworkstation.com@gmail.com',               // support + privacy-request email
    effective:    'November 25, 2026',                             // change this date each time you edit the legal pages
    hosting:      '[United States data center: St. Louis, New York or Seattle]', // where your Contabo server is, e.g. "a United States data center (St. Louis, Missouri)"
    aiProvider:   'Google (Gemini API)'                            // who powers the chat assistant
  };
  /* ---------------- do not edit below this line ---------------- */
  C.site = location.host;
  window.TWS_LEGAL = C;

  var css = '.legal-todo{background:rgba(245,158,11,.20);outline:1px dashed rgba(245,158,11,.75);border-radius:4px;padding:0 4px}' +
    '.legal-meta{margin:0 0 8px}' +
    '.legal ul,.legal ol{margin:0 0 16px;padding-left:1.35em;color:var(--text-muted)}' +
    '.legal ul{list-style:disc}.legal ol{list-style:decimal}' +
    '.legal li{margin:6px 0;line-height:1.8;font-size:1.04rem}' +
    '.legal strong{color:var(--text-main)}' +
    '.legal h2{scroll-margin-top:96px}' +
    '.legal .box{background:var(--card-bg);border:1px solid var(--card-border);border-radius:16px;padding:18px 22px;margin:18px 0;color:var(--text-muted);line-height:1.8}' +
    '.legal .box>.bt{display:block;margin-bottom:6px}' +
    '.legal .box p:last-child,.legal .box ul:last-child,.legal .box ol:last-child{margin-bottom:0}' +
    '.legal .box ul{margin-top:8px}' +
    '.legal .caps{border-color:var(--border-light);border-left:4px solid var(--primary)}' +
    '.legal .caps p{color:var(--text-main);font-weight:700;font-size:.93rem;line-height:1.7;letter-spacing:.01em;margin:0}' +
    '.legal .toc ol{columns:2;column-gap:32px;margin:6px 0 0}.legal .toc li{margin:3px 0;font-size:.98rem;break-inside:avoid}' +
    '.legal .tablewrap{overflow-x:auto;margin:12px 0 22px;border:1px solid var(--card-border);border-radius:14px}' +
    '.legal table{width:100%;border-collapse:collapse;min-width:640px;font-size:.95rem}' +
    '.legal th,.legal td{text-align:left;vertical-align:top;padding:12px 14px;border-bottom:1px solid var(--card-border);color:var(--text-muted);line-height:1.6}' +
    '.legal th{color:var(--text-main);font-weight:700;background:var(--section-alt)}.legal tr:last-child td{border-bottom:0}' +
    '.legal td:first-child{color:var(--text-main);font-weight:600}' +
    '@media(max-width:640px){.legal .toc ol{columns:1}}';
  var st = document.createElement('style'); st.textContent = css; (document.head || document.documentElement).appendChild(st);

  function fill() {
    var els = document.querySelectorAll('[data-legal]'), open = [];
    for (var i = 0; i < els.length; i++) {
      var el = els[i], k = el.getAttribute('data-legal'), v = C[k];
      if (v === undefined || v === null || v === '') continue;
      var todo = /\[[^\]]+\]/.test(v);
      if (el.tagName === 'A' && k === 'email' && !todo) el.setAttribute('href', 'mailto:' + v);
      el.textContent = v;
      el.classList.toggle('legal-todo', todo);
      if (todo && open.indexOf(k) < 0) open.push(k);
    }
    if (open.length && window.console && !/^(localhost|127\.)/.test(location.hostname)) console.warn('[legal.js] Still to fill in: ' + open.join(', '));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fill); else fill();
})();
