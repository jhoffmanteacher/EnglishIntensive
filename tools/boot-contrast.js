/* The contrast guard for boot-check.html: every scenario there also checks
   that what it draws can be read, on the dark card and on the cream one
   (Reading view > Card color). A colour that suits only one of them, a hex
   in a card or a token the card doesn't set again, fails the run.

   Checked: each element in #app that holds text of its own, or is a box with
   something typed in it, against the background colours under it. 4.5:1, or
   3:1 for large text (24px, or 18.66px bold). Opacity is not counted (dimmed
   things are dim on purpose) and .star, the places on the end screen, is
   decoration. Gradients, shadows and states only a pointer makes (:hover)
   are not seen. */
(function(){
  "use strict";
  var PAGE = [17, 24, 39, 1];   // #111827, site.css --bg: what it all sits on
  var app = document.getElementById("app");
  var root = document.documentElement;
  var seen = {}, failures = [];
  var guard = window.ContrastGuard = { failures: failures, onFail: null, check: check };

  function rgba(s){
    var n = /^rgba?\(/.test(s) && s.match(/[\d.]+/g);
    if(!n) throw new Error("contrast guard: can't read the colour " + s);
    return [+n[0], +n[1], +n[2], n.length > 3 ? +n[3] : 1];
  }
  function over(top, under){
    var a = top[3];
    return [0, 1, 2].map(function(i){ return top[i] * a + under[i] * (1 - a); }).concat(1);
  }
  function backdrop(el){
    var layers = [];
    for(; el; el = el.parentElement) layers.push(rgba(getComputedStyle(el).backgroundColor));
    return layers.reduceRight(function(under, top){ return over(top, under); }, PAGE);
  }
  function luminance(c){
    var v = [0, 1, 2].map(function(i){
      var x = c[i] / 255;
      return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  }
  function ratio(a, b){
    var x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }
  function hex(c){
    return "#" + [0, 1, 2].map(function(i){ return (256 + Math.round(c[i])).toString(16).slice(1); }).join("");
  }
  function label(el){
    var cls = el.getAttribute("class");
    return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") +
      (cls && cls.trim() ? "." + cls.trim().split(/\s+/).join(".") : "");
  }
  function ownText(el){
    if(el.tagName === "INPUT") return el.value.trim();
    var s = "";
    for(var n = el.firstChild; n; n = n.nextSibling) if(n.nodeType === 3) s += n.nodeValue;
    return s.trim();
  }

  function pass(card){
    var els = app.getElementsByTagName("*");
    for(var i = 0; i < els.length; i++){
      var el = els[i], text = ownText(el);
      if(!text || !el.getClientRects().length || el.closest(".star")) continue;
      var cs = getComputedStyle(el);
      if(cs.visibility !== "visible") continue;
      var bg = backdrop(el), fg = over(rgba(cs.color), bg);
      var px = parseFloat(cs.fontSize);
      var need = px >= 24 || (px >= 18.66 && +cs.fontWeight >= 700) ? 3 : 4.5;
      var got = ratio(fg, bg);
      if(got >= need) continue;
      var what = label(el.parentElement) + " > " + label(el);
      var key = card + what + hex(fg) + hex(bg);
      if(seen[key]) continue;
      seen[key] = true;
      failures.push(card + " card: " + what + " \"" + text.slice(0, 24) + "\" " +
        hex(fg) + " on " + hex(bg) + " is " + got.toFixed(2) + ":1, needs " + need + ":1");
      if(guard.onFail) guard.onFail();
    }
  }

  /* Both card colours, one after the other, and the class put back before
     anything else can run. It writes nothing inside #app, so the observer
     below can't set itself off. */
  function check(){
    var had = root.classList.contains("view-cream");
    try{
      root.classList.add("view-cream"); pass("Cream");
      root.classList.remove("view-cream"); pass("Dark");
    } finally {
      root.classList.toggle("view-cream", had);
    }
  }

  // After every change the engine makes, timers included.
  new MutationObserver(check).observe(app, { subtree: true, childList: true, characterData: true, attributes: true });
})();
