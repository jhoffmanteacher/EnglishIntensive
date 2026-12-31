/* Every text the site can say that has a recording, worked out from the site's
   own tables. One copy, read twice: collect.cjs records from it, and
   tests.html fails when something on it has no recording. A browser script;
   game-core.js, word-lists.js and practice.js must be loaded. The directions
   are not here: both readers take them off each list's own start screen
   (GameCore.directionParts). Build-time only. */
window.SpokenTexts = (function(){
  "use strict";

  /* Lines still built in code. Each needle is a piece of the source this file
     assumes; a missing one means what is said changed, so fix fromLists(). */
  var SOURCE = {
    "card-game.js": ["Core.spellOut(word)"],
    "game-core.js": [
      '"Look at the blend: " + letters', '"The " + letters + " sound is the key"',
      '"Check the vowel: " + letters', '"Listen to the " + letters + " sound"',
      '"You dropped a sound: " + letters', '"That\'s one sound too many"',
      '"Read it slowly, left to right"',
      // The added ending, and every ending addedEnding() can name.
      '"You added an ending: " + ending', '[word, ["s"]]', '["ed","er","ing","y"]',
      '["es","ed","er","ing","y"]', '["d","r"]'
    ]
  };

  function fromLists(){
    var C = window.GameCore, L = C.LINES;
    var out = { word: [], partner: [], sentence: [], coach: [], syllable: [], directions: [] };
    var stats = { hintPairs: 0, fuzzLines: 0, fuzzMissed: [] };
    var vowel = function(p){ return C.isVowelPhone(p); };
    var hints = new Set(), diagnosed = [];
    // game-core.js addedEnding(): a student's reading is the word plus one of these.
    var ENDINGS = ["s", "es", "d", "ed", "r", "er", "y", "ing"];

    window.WORD_LISTS.forEach(function(l){
      var cfg = l.config, speak = cfg.speak !== false;
      var entries = l.words.map(function(e){ return C.parseEntry(e); });
      if(speak){
        entries.forEach(function(p){
          out.word.push(p.word);
          (p.chunks || []).forEach(function(c){ out.syllable.push(c); });
          // The cards spell a missed red word out, then say it.
          if(l.mode === "cards" && p.heart) out.coach.push(C.spellOut(p.word));
        });
        Object.values(cfg.pairs || {}).forEach(function(a){ a.forEach(function(w){ out.partner.push(w); }); });
        Object.values(cfg.sentences || {}).forEach(function(s){ out.sentence.push(s); });
      }
      // Say it names the part that was wrong; so does Spell it with sound boxes.
      var say = l.mode === "say" && !cfg.irregular && !cfg.selfCheck;
      var spell = l.mode === "spell" && cfg.boxes && !cfg.irregular;
      if(say || spell) diagnosed.push({ l: l, say: say, words: entries.map(function(p){ return p.word; }) });
    });

    // The options each engine hands diagnose() (blend-game.js, spell-game.js).
    // A Say it list that teaches one sound has no blend to blame.
    function optionsFor(cfg, say){
      return say
        ? { atStart: cfg.blend !== "end",
            blendLength: cfg.sound ? 0 : cfg.blendLength === undefined ? 2 : cfg.blendLength,
            soundSeq: cfg.sound ? [cfg.sound] : null, highlight: cfg.highlight || null }
        : { atStart: true, blendLength: 0, soundSeq: null, highlight: cfg.highlight || null, typed: true };
    }

    diagnosed.forEach(function(d){
      var cfg = d.l.config, opts = optionsFor(cfg, d.say);
      d.words.forEach(function(w){
        if(!/^[a-z]+$/i.test(w)) throw new Error("a diagnosed word that is not all letters: " + w);
        var add = function(kind, letters){ hints.add(kind + "\t" + letters); };
        // diagnose() blames: the blend; the list's one sound; or a phonemeSpans span.
        if(opts.blendLength > 0) add("blend", opts.atStart ? w.slice(0, opts.blendLength) : w.slice(-opts.blendLength));
        if(opts.soundSeq){ var hit = opts.highlight ? w.match(opts.highlight) : null; add("sound", hit ? hit[0] : w); }
        C.phonemeSpans(w).forEach(function(s){
          var letters = w.slice(s.start, s.end);
          if(vowel(s.ph)) add("vowel", letters);
          add("consonant", letters);    // a consonant heard for a vowel is also this
          add("missing", letters);
        });
        hints.add("extra\t"); hints.add("other\t");
      });
    });

    // diagnosisMessage() is private: each kind's wording, held by SOURCE.
    var WORDING = {
      blend: function(x){ return "Look at the blend: " + x; },
      sound: function(x){ return "The " + x + " sound is the key"; },
      vowel: function(x){ return "Check the vowel: " + x; },
      consonant: function(x){ return "Listen to the " + x + " sound"; },
      missing: function(x){ return "You dropped a sound: " + x; },
      extra: function(){ return "That's one sound too many"; },
      other: function(){ return "Read it slowly, left to right"; } };
    var lines = new Set();
    hints.forEach(function(k){ var p = k.split("\t"); lines.add(C.spokenHint(WORDING[p[0]](p[1]))); });
    // Said after a miss on a Say it list: "You added an ending, ing." All eight.
    if(diagnosed.some(function(d){ return d.say; }))
      ENDINGS.forEach(function(e){ lines.add(C.spokenHint("You added an ending: " + e)); });
    stats.hintPairs = hints.size;
    lines.forEach(function(t){ out.coach.push(t); });

    /* A cross-check on the reasoning above: run the real diagnose() over many
       wrong readings of every word. Every line it produces must be listed. */
    var pool = Array.from(new Set(out.word.concat(out.partner)));
    var made = new Set();
    diagnosed.forEach(function(d){
      var opts = optionsFor(d.l.config, d.say);
      d.words.forEach(function(w){
        var wrong = new Set(pool);
        ENDINGS.forEach(function(e){ wrong.add(w + e); wrong.add(w + w.slice(-1) + e); wrong.add(w.slice(0, -1) + e); });
        var abc = "abcdefghijklmnopqrstuvwxyz";
        for(var i = 0; i <= w.length; i++){
          wrong.add(w.slice(0, i) + w.slice(i + 1));
          for(var j = 0; j < abc.length; j++){
            wrong.add(w.slice(0, i) + abc[j] + w.slice(i));
            wrong.add(w.slice(0, i) + abc[j] + w.slice(i + 1));
          }
        }
        wrong.forEach(function(h){ var x = C.diagnose(h, w, opts); if(x) made.add(C.spokenHint(x.message)); });
      });
    });
    stats.fuzzLines = made.size;
    stats.fuzzMissed = Array.from(made).filter(function(t){ return !lines.has(t); });

    // The lines every engine shares (GameCore.LINES). The three about
    // listening are Spell it's second step, which is read with the directions.
    Object.keys(L).forEach(function(k){
      (/^listen/.test(k) ? out.directions : out.coach).push(L[k]);
    });

    // Streak praise: a round is at most this long (practice.js), and every
    // fifth answer in a row is named. Twenty is the last number spelled out.
    var longest = Math.max(window.EIPractice.SESSION_SIZE, C.comebackCap);
    for(var n = 5; n <= Math.max(longest, C.numberWords.length - 1); n += 5) out.coach.push(C.streakLine(n));
    stats.longestRound = longest;
    return { out: out, stats: stats };
  }

  return { fromLists: fromLists, SOURCE: SOURCE };
})();
