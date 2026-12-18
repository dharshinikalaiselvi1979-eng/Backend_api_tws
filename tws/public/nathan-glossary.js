/* nathan-glossary.js
   Explains every term in the "Live session members" panel so Nathan
   understands it the moment he opens the tab.
   Add this line just before </body> in nathan.html:
   <script src="nathan-glossary.js"></script>
*/
(function () {
  var STATUS = {
    customer: "Customer: this person has a paid order.",
    account: "Account: this person has signed in on the website but has not paid for anything yet.",
    visitor: "Visitor: this person has not signed in or bought anything yet."
  };

  var COLUMNS = {
    "registered": "The date and time this person registered for the live session.",
    "name": "The name the person gave when registering.",
    "email": "The email address the person registered with.",
    "status": "How far along this person is with your site: Visitor, Account or Customer.",
    "session": "The live session this person registered for.",
    "why they want to join": "The reason the person gave for wanting to join."
  };

  var GLOSSARY = [
    ["Customer", "Has a paid order."],
    ["Account", "Has signed in on the website, but has not paid yet."],
    ["Visitor", "Has not signed in or bought anything yet."]
  ];

  function isLeaf(el) {
    return el.children.length === 0;
  }

  function addTooltips() {
    var els = document.querySelectorAll("th, td, div, span, a, button, p");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!isLeaf(el) || el.title) continue;
      var text = (el.textContent || "").trim().toLowerCase();
      if (STATUS[text]) {
        el.title = STATUS[text];
        el.style.cursor = "help";
      } else if (COLUMNS[text]) {
        el.title = COLUMNS[text];
        el.style.cursor = "help";
      }
    }
  }

  function addGlossaryBox() {
    if (document.getElementById("nathan-glossary")) return;

    // Anchor: the "1 shown · 0 already customers · 1 in total" line
    var anchor = null;
    var els = document.querySelectorAll("div, p, span");
    for (var i = 0; i < els.length; i++) {
      if (isLeaf(els[i]) && /already customers/i.test(els[i].textContent)) {
        anchor = els[i];
        break;
      }
    }
    if (!anchor) return;

    var box = document.createElement("details");
    box.id = "nathan-glossary";
    box.open = true;
    box.style.cssText =
      "margin:12px 0;padding:12px 16px;border:1px solid rgba(139,92,246,.30);" +
      "border-radius:14px;background:rgba(9,13,28,.75);font-size:.86rem;line-height:1.55;";

    var html = '<summary style="cursor:pointer;font-weight:600;">What do these terms mean?</summary><ul style="margin:8px 0 0;padding-left:18px;">';
    for (var g = 0; g < GLOSSARY.length; g++) {
      html += "<li><strong>" + GLOSSARY[g][0] + "</strong>: " + GLOSSARY[g][1] + "</li>";
    }
    html += "</ul>";
    box.innerHTML = html;

    anchor.parentNode.insertBefore(box, anchor.nextSibling);
  }

  function run() {
    addGlossaryBox();
    addTooltips();
  }

  // The panel is drawn after the page loads and redraws on Refresh,
  // so watch for changes and re-apply.
  var timer = null;
  new MutationObserver(function () {
    clearTimeout(timer);
    timer = setTimeout(run, 100);
  }).observe(document.body, { childList: true, subtree: true });

  run();
})();
