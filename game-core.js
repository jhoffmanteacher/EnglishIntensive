/* Shared core for the game engines.
 *
 * There are six engines on this site — blend-game.js (say it), spell-game.js
 * (type it), card-game.js (flip it), match-game.js (find it),
 * blend-it-game.js (blend it) and fluency-game.js (one minute) — and they
 * deliberately share a look, a scoring system and a set of habits, so a
 * student moving between them sees one game with different questions. That
 * agreement used to be maintained by copying code between the engines and
 * writing "keep this in step" on top of each copy. At two copies that was
 * the right trade against a no-build site. By four it wasn't: the scoring
 * was in four places, the comeback deck in three, the vault-run SVG in three
 * more, and every one of them was a chance for two games to quietly start
 * behaving differently.
 *
 * So the parts that MUST agree live here, once, and the engines load this
 * file first:
 *
 *   <script src="game-core.js"></script>
 *   <script src="blend-game.js"></script>
 *
 * What belongs here is what would be a bug if it differed between games:
 * scoring, the comeback deck, the progress graphic, the stars, the confetti,
 * the speaker and its voice ranking. What stays in an engine is what SHOULD differ — how it
 * asks its question, how it judges the answer, and what it does with the
 * microphone. blend-game.js speaks and beeps around a live recognizer, so it
 * keeps its own say() and passes its mic-hold in as a callback here rather
 * than pushing microphone bookkeeping into shared code.
 *
 * Still no build step: this is one more plain <script> on a page that
 * already had two.
 */
window.GameCore = (function(){
  "use strict";

  /* ---------------- scoring (pure, testable) ----------------
     10 points × a streak-driven multiplier (×1, ×2 from a streak of 5, ×3
     from 10 up, capped there), plus a +25 milestone on every 5th in a row.
     `streak` INCLUDES the answer being scored, so streak 5 pays
     10×2+25 = 45. */
  function comboMultiplier(streak){
    return Math.min(3, 1 + Math.floor(streak/5));
  }
  function pointsFor(streak){
    return 10 * comboMultiplier(streak) + (streak > 0 && streak % 5 === 0 ? 25 : 0);
  }

  /* ---------------- which self-rated answers are timed ----------------
     Shared by the flash cards (the flip) and Say it on the Nonsense list,
     which rates itself the same way (the Check, 2026-12-16), so the rule
     lives in one place. A time goes into the word's running average, and a word
     whose average is over adaptive.js's SLOW_MS (2.5 s) doesn't count
     toward finishing a list. One long pause used to hold a word over that
     line for five more right answers. So a time is capped at MAX_FLIP_MS:
     still well over the slow line, so a student who really takes ten
     seconds a word is still told apart from a fluent one (a dropped time
     would have made them look fluent), but one 30-second pause on a word
     read in a second keeps it slow for one more answer, not five. A time
     where the student left the tab while the card was up carries no time
     at all: that clock measured a student who was somewhere else. Either
     way the answer still counts. */
  var MAX_FLIP_MS = 5000;
  function timedMs(ms, wasAway){
    ms = Math.round(Number(ms) || 0);
    if(wasAway || ms <= 0) return 0;
    return Math.min(ms, MAX_FLIP_MS);
  }

  // 0–3 stars: 3 at 90%+, 2 at 70%+, 1 at 50%+. Unearned slots still render
  // as dim outlines, so a 2-star finish visibly has room to grow.
  function starsFor(pct){
    return pct >= 90 ? 3 : pct >= 70 ? 2 : pct >= 50 ? 1 : 0;
  }
  function renderStars(el, pct){
    if(!el) return;
    var lit = starsFor(pct);
    el.innerHTML = "";
    for(var i=0; i<3; i++){
      var st = document.createElement("span");
      st.className = "star" + (i < lit ? " lit" : "");
      st.style.animationDelay = (0.25 + i*0.3) + "s";
      st.textContent = "★";
      el.appendChild(st);
    }
  }

  /* ---------------- word lists (pure, testable) ---------------- */
  function shuffled(a){
    var b = a.slice();
    for(var i=b.length-1;i>0;i--){ var j = Math.floor(Math.random()*(i+1)); var t=b[i]; b[i]=b[j]; b[j]=t; }
    return b;
  }

  // Printed word lists repeat words across lists on purpose (the red-word
  // screener re-tests "you", "friend", "sure" and "enough" at a harder
  // point). Across rounds that's intended; inside one round the same card
  // coming round twice just reads as a bug. First occurrence wins, so a deck
  // keeps its printed order.
  function dedupeWords(list){
    var out = [], seen = {};
    if(!list) return out;
    for(var i=0;i<list.length;i++){
      var w = list[i];
      if(typeof w !== "string" || !w) continue;
      if(has(seen, w)) continue;
      seen[w] = 1;
      out.push(w);
    }
    return out;
  }

  /* ---------------- the start screen, read aloud ----------------
     Every game has a "Read directions aloud" button, and every game was
     building the text for it itself: four copies of the same DOM walk,
     which had drifted into four copies of the same two bugs.

     The first was `.sub`.textContent. An intro is deliberately two short
     sentences split by a <br>, and textContent drops the <br> silently —
     so the two sentences came out welded into one run-on with no pause
     exactly where the pause was meant to be. Splitting the innerHTML on
     <br> first, then taking textContent of each half, keeps the break.

     The second was joining the fragments with ". ". Every fragment
     already ends in its own full stop, so the glue doubled it up, and it
     all went to the synthesiser as ONE utterance — which is not how the
     rest of this site speaks anything. An engine speaks these as separate
     utterances queued back to back, which gives a truer pause between
     them than any punctuation would.

     So the walk lives here and returns fragments; each engine keeps its
     own speaking, because that part legitimately differs — the blend game
     has to stand its microphone down first and the others don't. */

  // Collapse whitespace, and say the arrow rather than skipping it.
  function spokenText(el){
    return String(el && el.textContent || "").replace(/\s+/g, " ").replace(/→/g, "leads to").trim();
  }

  /* The start screen as an ordered list of things to say: the intro (one
     fragment per <br>-separated sentence), then the rule box if there is
     one, then any "good to know" note, then the numbered steps. Takes the
     screen's element so it can be tested against a detached one. */
  function directionParts(root){
    var parts = [];
    if(!root) return parts;

    var intro = root.querySelector(".sub");
    if(intro){
      // innerHTML, not textContent: the <br> is the sentence break, and
      // it has to survive into its own utterance.
      intro.innerHTML.split(/<br\s*\/?>/i).forEach(function(html){
        var tmp = document.createElement("div");
        tmp.innerHTML = html;
        var t = spokenText(tmp);
        if(t) parts.push(t);
      });
    }
    /* The rule box and the "Good to know" note, in the order they appear
       on screen. Each starts with its own .tag — "The rule", "Good to
       know" — spoken as its own fragment: it is a heading a sighted
       student reads before the paragraph under it, and a listening
       student should get the same warning that the subject just changed.
       Announcing it from the tag rather than from a hard-coded string is
       the same rule as everything else here — say what is on screen, so
       there is no second copy to drift. */
    [".rule", ".note"].forEach(function(sel){
      var box = root.querySelector(sel);
      if(!box) return;
      var tag = box.querySelector(".tag");
      if(tag){
        var label = spokenText(tag);
        // A heading, so it wants a full stop the paragraph won't supply.
        if(label) parts.push(/[.!?]$/.test(label) ? label : label + ".");
      }
      box.querySelectorAll(":scope > *:not(.tag), :scope > *:not(.tag) li").forEach(function(el){
        // A <ul> and its <li>s would otherwise be read twice over.
        if(el.querySelector("li")) return;
        var t = spokenText(el);
        if(t) parts.push(t);
      });
    });
    root.querySelectorAll(".steps li").forEach(function(li){
      var t = spokenText(li);
      if(t) parts.push(t);
    });
    return parts;
  }

  /* ---------------- phonetic encoding (pure, testable) ----------------
     Everything here compares SOUNDS, not letters, so "krab" can match
     "crab" (same sounds, different spelling) while "bled" still never
     matches "bred" (different sounds, similar spelling). None of this is
     full text-to-speech phoneme conversion (G2P) — it's a small rule-based
     encoder good enough for the 1–2 syllable classroom words used here.

     phonemeSpans(word) walks the string left to right, matching the
     longest applicable rule at each position first: digraphs/trigraphs
     (ch, th, igh, dge…), then vowel teams (ai, ee, oo…) and r-controlled
     vowels (ar, er…), then magic-e (silent final e that lengthens the
     vowel before it), then plain letters. Examples:
       phonemes("crab")  -> ["K","R","AE","B"]
       phonemes("krab")  -> ["K","R","AE","B"]   (same — passes)
       phonemes("plum")  -> ["P","L","UH","M"]
       phonemes("plumb") -> ["P","L","UH","M"]   (silent b after m — same)
       phonemes("sled")  -> ["S","L","EH","D"]
       phonemes("slade") -> ["S","L","EY","D"]   (differ only in the vowel)

     This lived in blend-game.js while Say It was the only thing that
     listened. It is core now because three other things need it: the
     cards page judges a spoken answer without loading the say engine,
     the phoneme clips in audio/ph are keyed by these tokens, and
     diagnose() below has to point at the LETTERS behind a wrong sound —
     which is what the spans are for. A span carries the sound and the
     slice of the word that spells it, so a diagnosis can highlight "ai"
     rather than "the third phoneme". */

  var SHORT_VOWEL = { a:"AE", e:"EH", i:"IH", o:"AO", u:"UH" };
  var LONG_VOWEL  = { a:"EY", e:"IY", i:"AY", o:"OW", u:"UW" };
  var VOWEL_PHONES = { AE:1,EH:1,IH:1,AO:1,UH:1,EY:1,IY:1,AY:1,OW:1,UW:1,AW:1,OY:1,AR:1,OR:1,ER:1 };

  function isVowelPhone(p){ return !!VOWEL_PHONES[p]; }
  function isVowelLetter(ch){ return ch==="a"||ch==="e"||ch==="i"||ch==="o"||ch==="u"; }
  function isConsonantLetter(ch){ return /[a-z]/.test(ch) && !isVowelLetter(ch); }

  // c/g are "soft" before e, i or y (cent, gem); x and everything else is
  // a fixed letter-to-sound mapping.
  function consonantToken(ch, next){
    if(ch === "c") return (next==="e"||next==="i"||next==="y") ? "S" : "K";
    if(ch === "g") return (next==="e"||next==="i"||next==="y") ? "J" : "G";
    if(ch === "x") return "KS";
    return ch.toUpperCase();
  }

  // The word as [{ ph, start, end }] — `start`/`end` index the lowercased,
  // letters-only word, so the spans are contiguous and together cover all
  // of it. A silent letter has no sound of its own, so it is folded into
  // the span before it ("said" is S + ai + D, "slide" is S+L + i + d-e)
  // rather than left as a hole a highlight could fall through.
  /* ---- endings ----
     -s, -es, -ed and -ing sound different depending on the word they are
     added to: jumped ends in /t/, filled in /d/, landed in /ɪd/; hands
     ends in /z/, jumps in /s/. Letters alone can't tell — "shed", "bed"
     and "red" end in -ed and are not base + ending — so these rules run
     ONLY where a list entry marks the boundary ("jump+ed", see the Endings
     family in word-lists.js). WordLists.endingAt(word) says where it is;
     every other word, on every other list, encodes exactly as before.

     The base word is encoded on its own, then the ending:
       -ed   /ɪd/ (IH D) after T or D, /t/ after a voiceless sound, else /d/
       -s    /s/ after a voiceless sound, else /z/
       -es   /ɪz/ (IH Z)
       -ing  /ɪŋ/ (IH NG) — what the plain rules already gave
     Read lazily, because game-core.js loads before word-lists.js on some
     pages (tests.html, mic-takes.html); with no library, nothing is marked. */
  var VOICELESS = { P:1, T:1, K:1, F:1, TH:1, S:1, SH:1, C:1, KS:1 };
  function endingAt(word){
    var W = typeof window !== "undefined" ? window.WordLists : null;
    return W && typeof W.endingAt === "function" ? W.endingAt(word) : -1;
  }
  function endingSpans(word, cut){
    var out = plainSpans(word.slice(0, cut)), suf = word.slice(cut);
    var last = out.length ? out[out.length-1].ph : "";
    function add(ph, s, e){ out.push({ ph: ph, start: cut + s, end: cut + e }); }
    if(suf === "ed"){
      if(last === "T" || last === "D"){ add("IH", 0, 1); add("D", 1, 2); }
      else add(VOICELESS[last] ? "T" : "D", 0, 2);
    }
    else if(suf === "s")   add(VOICELESS[last] ? "S" : "Z", 0, 1);
    else if(suf === "es"){ add("IH", 0, 1); add("Z", 1, 2); }
    else if(suf === "ing"){ add("IH", 0, 1); add("NG", 1, 3); }
    else return plainSpans(word);       // an ending these rules don't know
    return out;
  }

  function phonemeSpans(word){
    word = String(word||"").toLowerCase().replace(/[^a-z]/g,"");
    var cut = endingAt(word);
    return cut > 0 && cut < word.length ? endingSpans(word, cut) : plainSpans(word);
  }

  // The spelling rules alone, with no knowledge of endings.
  function plainSpans(word){
    var out = [], i = 0, n = word.length;
    function at(s){ return word.substr(i, s.length) === s; }
    function push(ph, len){ out.push({ ph: ph, start: i, end: i + len }); i += len; }
    // Extend the previous sound over letters that make no sound of their own.
    function absorb(len){
      if(out.length) out[out.length-1].end += len;
      i += len;
    }
    while(i < n){
      var c = word.charAt(i);

      // Trigraphs/tetragraphs first, longest match wins.
      if(at("eigh")){ push("EY", 4); continue; }
      if(at("igh")){ push("AY", 3); continue; }
      if(at("tch")){ push("C", 3); continue; }
      if(at("dge")){ push("J", 3); continue; }
      if(at("mb") && i+2===n){ push("M", 2); continue; }   // silent b, end only

      // Digraphs.
      if(at("ch")){ push("C", 2); continue; }
      if(at("sh")){ push("SH", 2); continue; }
      if(at("th")){ push("TH", 2); continue; }
      if(at("ph")){ push("F", 2); continue; }
      if(at("wh")){ push("W", 2); continue; }
      if(at("ck")){ push("K", 2); continue; }
      if(at("ng")){ push("NG", 2); continue; }
      if(at("qu")){ push("KW", 2); continue; }
      if(i===0 && at("wr")){ push("R", 2); continue; }
      if(i===0 && at("kn")){ push("N", 2); continue; }
      if(i===0 && at("gn")){ push("N", 2); continue; }

      // Vowel teams and r-controlled vowels.
      if(at("ai")||at("ay")){ push("EY", 2); continue; }
      if(at("ee")||at("ea")){ push("IY", 2); continue; }
      if(at("oa")||at("ow")){ push("OW", 2); continue; }
      if(at("oo")){ push("UW", 2); continue; }
      if(at("ou")){ push("AW", 2); continue; }
      if(at("oi")||at("oy")){ push("OY", 2); continue; }
      if(at("ar")){ push("AR", 2); continue; }
      if(at("or")){ push("OR", 2); continue; }
      if(at("er")||at("ir")||at("ur")){ push("ER", 2); continue; }

      // Magic e: vowel + single consonant + silent final e lengthens the vowel.
      if(isVowelLetter(c) && (i+2)===(n-1) && word.charAt(i+2)==="e" && isConsonantLetter(word.charAt(i+1))){
        push(LONG_VOWEL[c], 1); continue;
      }
      // A word-final e that wasn't just consumed above is silent.
      if(c==="e" && i===n-1 && n>1){ absorb(1); continue; }

      // Doubled consonants collapse to one sound ("ll" -> L, "ss" -> S…).
      if(isConsonantLetter(c) && word.charAt(i+1)===c){
        push(consonantToken(c, word.charAt(i+2)), 2); continue;
      }

      if(c==="y"){
        push(i===0 ? "Y" : (i===n-1 ? "IY" : "IH"), 1); continue;
      }
      if(isVowelLetter(c)){ push(SHORT_VOWEL[c], 1); continue; }
      push(consonantToken(c, word.charAt(i+1)), 1);
    }
    return out;
  }

  // The sounds alone. Derived from the spans rather than walked separately,
  // so the two can never disagree about how a word is encoded.
  function phonemes(word){
    return phonemeSpans(word).map(function(s){ return s.ph; });
  }

  // Phoneme-level edit distance. Recognisers mangle vowels far more than
  // consonants, so swapping one vowel sound for another costs half as much
  // as any other kind of change. A plain consonant-for-consonant swap costs
  // *more* than a full point (not exactly 1) so it never fits inside
  // Regular's budget of 1 — a wrong consonant almost always means a
  // different word entirely (e.g. "vest" heard as "nest"), not a mishearing,
  // so Regular shouldn't forgive it the same way it forgives vowel drift.
  function subCostOf(a, b){
    if(a === b) return 0;
    return (isVowelPhone(a) && isVowelPhone(b)) ? 0.5 : 1.5;
  }

  function phoneticDistance(a, b){
    var m=a.length, n=b.length, i, j, prev=[], cur=[];
    for(j=0;j<=n;j++) prev[j]=j;
    for(i=1;i<=m;i++){
      cur[0]=i;
      for(j=1;j<=n;j++){
        cur[j] = Math.min(prev[j]+1, cur[j-1]+1, prev[j-1]+subCostOf(a[i-1], b[j-1]));
      }
      for(j=0;j<=n;j++) prev[j]=cur[j];
    }
    return prev[n];
  }

  var NUM_WORDS = ["zero","one","two","three","four","five","six","seven","eight","nine","ten",
                    "eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen",
                    "eighteen","nineteen","twenty"];

  /* A student saying "they'd" out loud is saying exactly the two words the
     recogniser writes down as "they would", and there is no way to tell
     from the audio which one they meant — that is what a contraction IS.
     So both forms fold to the same string, and the fold goes toward the
     contraction because that is the form the word list writes.

     Folded only when the transcript is EXACTLY the phrase. Folding inside
     a longer transcript would quietly destroy tokens the matcher needs:
     "they have" is the expansion of "they've", and it is also a student
     reading the word "have" with a run-up. One is worth catching; the
     other is a word on the list. */
  var EXPANSIONS = {
    "they would": "they'd",
    "you would":  "you'd",
    "we are":     "we're",
    "they are":   "they're",
    "you are":    "you're",
    "are not":    "aren't",
    "were not":   "weren't",
    "have not":   "haven't",
    "they will":  "they'll",
    "they have":  "they've"
  };

  /* Single words, folded wherever they appear, because there is no word on
     any list they could be shadowing. "Mrs." is not something a
     recogniser can return — it returns what it heard, which is one of
     these. */
  var SPOKEN_WORDS = { missus: "mrs", misses: "mrs", mistress: "mrs", mister: "mr" };

  function normalize(s){
    s = String(s||"");
    // The recogniser sometimes returns a number instead of a short word
    // ("tent" -> "10"); spell 0-20 back out before stripping non-letters,
    // since that stripping would otherwise just delete the digits.
    s = s.replace(/\b\d{1,2}\b/g, function(d){
      var v = parseInt(d,10);
      return NUM_WORDS[v] !== undefined ? NUM_WORDS[v] : d;
    });
    /* Fold accents first: a recogniser that hears "résumé" can hand back
       the accents, and [^a-z] below turned each é into a space ("r sum").
       NFD splits é into e + a combining mark, which is then dropped. */
    s = s.normalize ? s.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : s;
    s = s.toLowerCase().replace(/[^a-z' ]/g," ").replace(/\s+/g," ").trim();
    if(has(EXPANSIONS, s)) return EXPANSIONS[s];
    if(s.indexOf(" ") === -1) return has(SPOKEN_WORDS, s) ? SPOKEN_WORDS[s] : s;
    return s.split(" ").map(function(w){
      return has(SPOKEN_WORDS, w) ? SPOKEN_WORDS[w] : w;
    }).join(" ");
  }

  /* ---- noise that isn't an answer ----
     A final result the matcher can't place is normally a wrong answer,
     and Say It is built to catch those. But some of what comes back was
     never an attempt at the word: a filler, a cough the recogniser
     rendered as "uh", somebody else in the room. Counting those costs a
     try, and two of them show a student the answer to a word they never
     tried to read.

     A closed set, and deliberately only non-lexical noises: no token
     here is a word on any list (a test checks that), so forgiving them
     can never forgive a real misread. Notably absent is "what", which is
     a red word — a student reading "put" as "what" has misread it, and
     the fact that they might also have been asking a question is not
     something a transcript can settle.

     Only when the WHOLE transcript is noise. "um crab" is an attempt at
     crab, and "um bled" is an attempt that got the word wrong. */
  var NON_ANSWERS = {
    um:1, umm:1, uh:1, uhh:1, er:1, erm:1, hmm:1, hm:1, mm:1, mmm:1,
    mhm:1, huh:1, ah:1, eh:1, oh:1
  };

  // The transcript with its fillers taken out: "um no" -> "no". For the
  // two judgements that look at the WHOLE of what was said, where an
  // "um" in front must not turn one word into two.
  function stripNoise(text){
    return normalize(text).split(" ").filter(function(t){
      return t && !has(NON_ANSWERS, t);
    }).join(" ");
  }

  function isNonAnswer(text){
    var t = normalize(text);
    if(!t) return false;                 // silence is handled elsewhere
    var parts = t.split(" ");
    for(var i=0;i<parts.length;i++){
      if(parts[i] && !has(NON_ANSWERS, parts[i])) return false;
    }
    return true;
  }

  /* ---------------- which results belong to this word ----------------
     A continuous recogniser numbers its results for the whole session,
     and a session outlives a word: the beeps don't restart it, only the
     computer's own voice does. So the recogniser can still be revising
     what was said for the LAST word — its final version of an utterance
     arrives well after the interim guess that already matched — when the
     next word is on screen. Scored there, that late final is a wrong
     answer the student never gave, and a try they never used.

     The gate remembers how many results the session has produced. When a
     new word appears, everything up to that point — including a result
     still being revised — belongs to the old word and is skipped. A new
     utterance gets a new index and counts.

       gate.session()   a new recogniser session: indices restart at 0
       gate.see(ev)     every onresult, busy or not, before anything else
       gate.nextItem()  a new word is on screen
       gate.from(ev)    the first result index worth scoring */
  function resultGate(){
    var seen = 0, floor = 0;
    return {
      session: function(){ seen = 0; floor = 0; },
      see: function(ev){
        var n = ev && ev.results ? ev.results.length : 0;
        if(n > seen) seen = n;
      },
      nextItem: function(){ floor = seen; },
      from: function(ev){
        var i = ev && typeof ev.resultIndex === "number" ? ev.resultIndex : 0;
        return i > floor ? i : floor;
      }
    };
  }

  /* ---------------- riding out a Wi-Fi blip ----------------
     Chrome's recogniser sends audio to a server, and a "network" error
     used to switch the mic off for the rest of the round with "check wifi
     and reload". On school Wi-Fi most of those are a dropped second, not
     an outage. So: wait and try again, longer each time, and only give up
     after several failures in a row. Anything that shows the connection
     working — a result, or a session that ends without a network error —
     resets the count.

       net.fail()  a network error: ms to wait before retrying, or -1 to give up
       net.ok()    the connection worked
       net.failing() whether the last thing that happened was a failure */
  function netRetry(opts){
    var max = (opts && opts.max) || 3, base = (opts && opts.baseMs) || 1000;
    var fails = 0;
    return {
      fail: function(){
        fails++;
        return fails > max ? -1 : base * Math.pow(2, fails - 1);
      },
      ok: function(){ fails = 0; },
      failing: function(){ return fails > 0; }
    };
  }

  /* ---------------- a mic that won't come back ----------------
     The recogniser errors that fail the same way on every retry, with
     what to tell the student. "" for anything else: "no-speech" and
     "aborted" are ordinary, and "network" is waited out (netRetry).
     Say it, Blend it and One minute used to ignore "audio-capture" (no
     microphone on the device) and restart every 200 ms forever, so the
     student sat at a mic that looked on and heard nothing. Now they
     stop and say why, as listen.js already did for the cards. */
  var MIC_FATAL = {
    "not-allowed": "<b>Microphone blocked.</b> Click the lock icon or the mic icon next to the web address. Turn the microphone on. Then reload this page.",
    "audio-capture": "<b>No microphone found.</b> Plug in the headset.",
    "language-not-supported": "<b>This browser can't listen in English.</b> Ask your teacher."
  };
  MIC_FATAL["service-not-allowed"] = MIC_FATAL["not-allowed"];
  function micFatal(err){
    return Object.prototype.hasOwnProperty.call(MIC_FATAL, err) ? MIC_FATAL[err] : "";
  }

  /* When to stop. A blocked mic is final at once. "audio-capture" may be
     a one-off (a headset going in or out), so it gets two quick retries
     first and stops on the third in a row; a result in between resets
     the count. A device with no microphone fails all three in under a
     second, so it still stops almost at once.

       stop.fail(err)  the student message if the mic should stop now, else ""
       stop.ok()       the mic heard something, or is being started afresh */
  function micGiveUp(opts){
    var tries = (opts && opts.captureTries) || 3, capture = 0;
    return {
      fail: function(err){
        var html = micFatal(err);
        if(html && err === "audio-capture" && ++capture < tries) return "";
        return html;
      },
      ok: function(){ capture = 0; }
    };
  }

  /* The end-of-round line for words skipped while the mic was down. Say
     it and Blend it leave those words out of the round: the game never
     had a chance to hear them, so they say nothing about the reading. */
  function unheardNote(n){
    n = n | 0;
    if(n <= 0) return "";
    return "The mic didn't work for " + n + (n === 1 ? " word. It doesn't" : " words. They don't") + " count.";
  }

  /* The homophone group a word belongs to, from a list's own groups. Used
     by everything that judges a spoken answer: no amount of listening
     separates "to" from "two", so every member of a group is the same
     answer to a microphone. */
  function homophoneGroup(word, groups){
    var w = normalize(word);
    for(var i=0;i<(groups||[]).length;i++){
      for(var j=0;j<groups[i].length;j++){
        if(normalize(groups[i][j]) === w) return groups[i];
      }
    }
    return null;
  }

  function sameHomophone(a, b, groups){
    var g = homophoneGroup(b, groups);
    if(!g) return false;
    var x = normalize(a);
    for(var i=0;i<g.length;i++) if(normalize(g[i]) === x) return true;
    return false;
  }

  /* Sound-alikes that are NOT on any list. homophoneGroup above only
     knows pairs a list holds both halves of ("to"/"two"), because Match
     It needs both to keep them off the screen together. But a recogniser
     that hears "know" is at least as likely to write "no", and "no" is
     on no list — so the student who read the card correctly was marked
     wrong, and then told they had dropped a sound.

     `map` is { word: [other spellings of the same sound] }. `said` must
     be the WHOLE transcript, and that is deliberate: "no", "I", "so",
     "for" and "by" turn up in anything a student says out loud, and
     "I don't know" must not count as reading the word "eye". Fillers
     are dropped first, so "um, no" is still "no". */
  function soundsLike(said, word, map){
    if(!map) return false;
    var t = stripNoise(said), w = normalize(word);
    if(!t || !w || !has(map, w)) return false;
    var alts = map[w] || [];
    for(var i=0;i<alts.length;i++) if(normalize(alts[i]) === t) return true;
    return false;
  }

  /* One spoken thing against one written word. Four ways to be right, in
     order of how sure they are: it is the word; it is a homophone of the
     word (the list has to say so — no recogniser separates "to" from
     "two", and neither does a listener); it is a mishearing already
     recorded for that word in ACCEPT; or, where the caller allows it,
     it is within one sound of the word.

     That last one is off by default and on only for made-up words. "vab"
     has no dictionary entry to come back as, so the recogniser returns
     whatever is nearest and an exact match is a bar no student could
     clear. Real words must not get it: "bread" for "bred" is precisely
     the error worth catching.

     opts = { homophones, phonetic }. Both the flash cards' Listen toggle
     and the fluency engine judge this way, so it lives here rather than
     in either of them. */
  function spokenMatch(said, word, opts){
    opts = opts || {};
    var t = normalize(said), w = normalize(word);
    if(!t || !w) return false;
    if(t === w) return true;
    if(opts.homophones && sameHomophone(t, w, opts.homophones)) return true;
    var accepted = ACCEPT[w] || ACCEPT[word];
    if(accepted && accepted.indexOf(t) !== -1) return true;
    /* Compared as SOUNDS, so x and qu are opened out first. As single
       tokens, "tix" (T IH KS) and "ticks" (T IH K S) were 2.5 apart and
       the only real word a recogniser can return for "tix" could never
       match it. */
    if(opts.phonetic && phoneticDistance(expandPhonemes(phonemes(t)), expandPhonemes(phonemes(w))) <= 1) return true;
    return false;
  }

  // Locate a phoneme subsequence (e.g. ["OY"]) anywhere in a phoneme array —
  // used by "sound" mode, where the target sound isn't pinned to the start
  // or end of the word (the oi/oy diphthong can land anywhere: "coin",
  // "boyish", "annoy"). Returns the index it starts at, or -1.
  function findPhonemeSeq(arr, seq){
    for(var i=0;i+seq.length<=arr.length;i++){
      var ok = true;
      for(var j=0;j<seq.length;j++){ if(arr[i+j]!==seq[j]){ ok=false; break; } }
      if(ok) return i;
    }
    return -1;
  }

  /* Transcripts the recogniser returns for a word that was READ RIGHT,
     seeded from mishearings actually observed in class — not a guess at
     every possible one. Every mode that listens accepts them: Say It, the
     cards' Listen, One minute and Blend it.

     The test for adding a line: the student said the word correctly and
     the microphone wrote something else. The dashboard's "most often
     heard as" line is where that shows itself — one word coming back the
     same wrong way from students who can read it.

     What must NOT go in: a transcript that is what a real misreading
     sounds like. An entry forgives that reading for every student, on
     every list, for good. A dropped or swapped sound is the error these
     lists exist to catch — which is why gasp <- "gas" was taken out. It
     is the final blend with its last sound missing, on the final-blend
     list, and diagnose() has a message for exactly that.

     Keys are the word as normalize() leaves it: lowercase, no dots. */
  var ACCEPT = {
    tent: ["tenth"]    // recogniser adds a trailing "th" sound
  };


  /* ---------------- diagnosis (pure, testable) ----------------
     A red ✗ tells a student they were wrong. It does not tell them WHICH
     part was wrong, and for a reader who is guessing at blends or sliding
     off vowels that is the only part worth knowing. diagnose() takes what
     the recogniser heard and the word that was on screen, lines the two
     up sound by sound, and names the first thing that went wrong — with
     the letters that spell it, so the reveal can light them up.

     It is deliberately one answer, not a list. A wrong reading usually
     has one cause; showing three guesses at once is how a hint becomes
     noise. The order the rules are tried in is the order a teacher would
     look: the blend being practised first, then the target sound, then
     the vowel, then everything else. */

  // The edit script behind phoneticDistance: the same costs and the same
  // total, plus a backtrace saying what happened where. `i` indexes the
  // heard sounds, `j` the target's; an "ins" is a sound the student added
  // and a "del" one they dropped.
  function phoneticAlign(a, b){
    var m = a.length, n = b.length, i, j;
    var d = [];
    for(i=0;i<=m;i++){ d[i] = []; d[i][0] = i; }
    for(j=0;j<=n;j++) d[0][j] = j;
    for(i=1;i<=m;i++){
      for(j=1;j<=n;j++){
        d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + subCostOf(a[i-1], b[j-1]));
      }
    }
    var ops = [];
    i = m; j = n;
    while(i > 0 || j > 0){
      if(i > 0 && j > 0 && d[i][j] === d[i-1][j-1] + subCostOf(a[i-1], b[j-1])){
        ops.push({ op: a[i-1] === b[j-1] ? "match" : "sub", i: i-1, j: j-1 });
        i--; j--;
      } else if(i > 0 && d[i][j] === d[i-1][j] + 1){
        ops.push({ op: "ins", i: i-1, j: j });
        i--;
      } else {
        ops.push({ op: "del", i: i, j: j-1 });
        j--;
      }
    }
    ops.reverse();
    return ops;
  }

  // phonemeSpans indexes the letters-only word; a highlight has to index
  // the word as written, apostrophes and periods included ("they'd").
  function letterOffsets(word){
    var s = String(word == null ? "" : word), out = [], i;
    for(i=0;i<s.length;i++) if(/[a-z]/i.test(s.charAt(i))) out.push(i);
    return out;
  }

  // A [start,end) over the letters-only word, as a [start,end) over the
  // word as written.
  function spanInWord(word, start, end){
    var off = letterOffsets(word);
    if(!off.length) return [0, String(word || "").length];
    if(start < 0) start = 0;
    if(end > off.length) end = off.length;
    if(end <= start) end = start + 1;
    if(end > off.length) return [off[0], off[off.length-1] + 1];
    return [off[start], off[end-1] + 1];
  }

  // ≤ 8 words each, and never a term a ninth grader hasn't been taught.
  // The letters go in the sentence rather than beside it because the
  // whole point is to send the eye back to that piece of the word.
  function diagnosisMessage(kind, letters){
    if(kind === "blend")     return "Look at the blend: " + letters;
    if(kind === "sound")     return "The " + letters + " sound is the key";
    if(kind === "vowel")     return "Check the vowel: " + letters;
    if(kind === "consonant") return "Listen to the " + letters + " sound";
    if(kind === "missing")   return "You dropped a sound: " + letters;
    if(kind === "extra")     return "That's one sound too many";
    return "Read it slowly, left to right";
  }

  /* The word with an ending on it: "makes" for make, "costs" for cost. The
     word on screen was read, so blaming its vowel or blend would be false
     (2026-12-30 review). The letters added, or "". Judged by spelling: the
     sound rules have no endings and read "makes" as "mak-ess".

     A short word (one vowel, then one consonant) needs that consonant
     doubled before a vowel: "hopping" is hop + ing, but "hoping" is hope,
     and there the vowel really was read wrong. */
  function addedEnding(heard, word){
    if(word.length < 3) return "";
    var last = word.charAt(word.length - 1);
    var short = /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(word);
    var forms = [ [word, ["s"]] ];
    if(short) forms.push([word + last, ["ed","er","ing","y"]]);
    else forms.push([word, ["es","ed","er","ing","y"]]);
    // "d" and "r" alone are endings only after an e: "grind" is not grin + d.
    if(last === "e"){
      forms.push([word, ["d","r"]]);
      forms.push([word.slice(0, -1), ["es","ed","er","ing","y"]]);
    }
    for(var i=0;i<forms.length;i++){
      for(var j=0;j<forms[i][1].length;j++){
        if(heard === forms[i][0] + forms[i][1][j]) return forms[i][1][j];
      }
    }
    return "";
  }

  /* What was heard, as sounds, with the ending the word on screen has. A
     misreading of "wishes" ("witches") is not on any list, so it has no mark
     of its own, and encoding it plain made one wrong sound look like many.
     Only when it ends in the same letters and has a vowel before them:
     "shed" is not sh + ed. */
  function heardPhonemes(said, word){
    var cut = endingAt(word);
    var w = word.replace(/[^a-z]/g, ""), h = said.replace(/[^a-z]/g, "");
    if(cut > 0 && cut < w.length){
      var suf = w.slice(cut), at = h.length - suf.length;
      if(h.slice(at) === suf && /[aeiouy]/.test(h.slice(0, at))){
        return endingSpans(h, at).map(function(s){ return s.ph; });
      }
    }
    return phonemes(said);
  }

  /* Speech that is nothing like the word ("banana" or "I don't know" for
     dark). There is no part to point at: the first difference would tell a
     student they added a sound or dropped a d when they never tried the
     word (2027-01-02). `said` is the transcript without its fillers, `hPh`
     its closest word and `tPh` the word, as sounds.

     A phrase is not a try at a short word: its closest word alone can be near
     by luck ("know" for snow). More than two different words is far off, or,
     for a long word, more words than it has vowel sounds.

     One word is a try when at least half of the word's sounds were heard and
     the changes are fewer than the word has sounds, or when more than one
     sound was heard and no more than two thirds of the word changed. The
     second test needs two sounds because one vowel is always close to a
     short word. A distance limit alone would not do: "sought" for spot is as
     far as many unrelated words, but half the word is there. */
  function farOff(said, hPh, tPh){
    var words = said.split(" ").filter(function(w, i, all){ return w && all.indexOf(w) === i; });
    if(words.length > Math.max(2, tPh.filter(isVowelPhone).length)) return true;
    var n = tPh.length, d = phoneticDistance(hPh, tPh);
    var m = phoneticAlign(hPh, tPh).filter(function(o){ return o.op === "match"; }).length;
    if(m * 2 >= n && d < n) return false;
    if(hPh.length > 1 && d * 3 <= n * 2) return false;
    return true;
  }

  /* Common words the sound rules read wrong ("great" as "greet", "one" as
     "own"). Comparing them with the word on screen blames a part the student
     read right (grape read "great" said "Check the vowel"), so no part is
     named. Built from the Say it lists: everyday words one sound from a list
     word, whose real sounds differ from phonemes() and which drew a false
     hint (2026-12-30). A word left off only means the old hint. */
  var IRREGULAR_HEARD = {};
  ("the to you be he she by go why who whom whose two one they where " +
   "great love use both four fourth whole move buy bye type heard field goes " +
   "share died tied lied owed played showed viewed weighed signed hour gold cold " +
   "roll bold bolt key keys hey grey gross range change chief built build guest " +
   "guide guard guild girl course court fear wear caught youth fuel suit fruit " +
   "launch chair rough raw tie wire ghost aunt flew flu thief steak waste paste " +
   "calf chef tomb crawl stare tour scent scheme queue mall bro wrestling")
    .split(" ").forEach(function(w){ IRREGULAR_HEARD[w] = 1; });

  /* diagnose(heard, target, opts) -> null when they match, else
       { kind, span:[start,end], heard, message }
     opts is what Say It already knows about the list: { atStart,
     blendLength, soundSeq, highlight }. `typed: true` says `heard` is what
     the student typed (Spell it's sound boxes), not what a mic heard. Rule 0,
     farOff() and IRREGULAR_HEARD are about reading out loud and are skipped:
     "fear" typed for "far" is a wrong vowel, not a word to read slowly. */
  function diagnose(heard, target, opts){
    opts = opts || {};
    var word = String(target == null ? "" : target);
    var tPh = phonemes(word);
    var text = normalize(heard);
    if(!text) return null;

    // A transcript can be several words ("bread crab"). Judge the one that
    // was the best attempt at the target, not the first thing said.
    var parts = text.split(" "), best = parts[0], bestD = Infinity, k;
    for(k=0;k<parts.length;k++){
      if(!parts[k]) continue;
      var dd = phoneticDistance(heardPhonemes(parts[k], normalize(word)), tPh);
      if(dd < bestD){ bestD = dd; best = parts[k]; }
    }
    var hPh = heardPhonemes(best, normalize(word));
    // Only the word itself is "no diagnosis". Same sounds spelled another
    // way ("krab") still gets one: it is a miss at Challenge, and telling
    // that student to slow down is the only honest thing left to say.
    if(best === normalize(word)) return null;

    function out(kind, span){
      var letters = word.slice(span[0], span[1]);
      return { kind: kind, span: span, heard: text, message: diagnosisMessage(kind, letters) };
    }

    var spans = phonemeSpans(word);
    function spanOf(idx){
      if(!spans.length) return [0, word.length];
      if(idx < 0) idx = 0;
      if(idx >= spans.length) idx = spans.length - 1;
      return spanInWord(word, spans[idx].start, spans[idx].end);
    }

    // 0. The word, with an ending added. First, or rules 1 and 3 would
    //    blame the blend or the vowel for it.
    var ending = opts.typed ? "" : addedEnding(best, normalize(word));
    if(ending){
      var tail = out("extra", spanOf(spans.length - 1));
      tail.message = "You added an ending: " + ending;
      return tail;
    }

    // No part can be named, so this goes before the blend and sound rules.
    // Nothing like the word (farOff), or the word read in pieces ("nap kin"):
    // the words put together are nearer than any one of them, so the sounds
    // one piece lacks were not dropped.
    if(!opts.typed){
      var said = stripNoise(text);
      var inPieces = parts.length > 1 && phoneticDistance(phonemes(said), tPh) < bestD;
      if(inPieces || farOff(said, hPh, tPh)) return out("other", [0, word.length]);
    }

    // 1. The blend being practised. It is the skill on the page, so a
    //    wrong blend is the answer even when something else is wrong too.
    var blendLength = opts.blendLength;
    if(blendLength > 0){
      var atStart = !!opts.atStart;
      var tBlend = phonemes(atStart ? word.slice(0, blendLength) : word.slice(-blendLength));
      var hBlend = phonemes(atStart ? best.slice(0, blendLength) : best.slice(-blendLength));
      if(tBlend.join(" ") !== hBlend.join(" ")){
        var letters = word.replace(/[^a-z]/gi, "").length;
        return out("blend", atStart ? spanInWord(word, 0, blendLength)
                                    : spanInWord(word, letters - blendLength, letters));
      }
    }

    // 2. Sound mode: the one sound the list exists for is simply absent.
    if(opts.soundSeq && findPhonemeSeq(hPh, opts.soundSeq) === -1){
      var hit = opts.highlight ? word.match(opts.highlight) : null;
      var span = hit ? [hit.index, hit.index + hit[0].length] : [0, word.length];
      return out("sound", span);
    }

    // The sounds of an irregular word can't be compared (IRREGULAR_HEARD).
    if(!opts.typed && has(IRREGULAR_HEARD, best)) return out("other", [0, word.length]);

    // 3-6. The first thing the alignment disagrees about.
    var ops = phoneticAlign(hPh, tPh), o;
    for(k=0;k<ops.length;k++){
      o = ops[k];
      if(o.op === "sub"){
        var vowels = isVowelPhone(hPh[o.i]) && isVowelPhone(tPh[o.j]);
        return out(vowels ? "vowel" : "consonant", spanOf(o.j));
      }
      if(o.op === "del") return out("missing", spanOf(o.j));
      if(o.op === "ins") return out("extra", spanOf(o.j > 0 ? o.j - 1 : 0));
    }

    // 7. Same sounds, different word — nothing to point at.
    return out("other", [0, word.length]);
  }

  /* ---------------- syllable chunks (pure, testable) ----------------
     A word list may write a word with middle dots marking its syllable
     boundaries — "fan·tas·tic". The dots are a teaching aid for the
     display only: the plain word is the ONLY form that reaches phoneme
     matching, TTS, or a stored stat key, so a dotted entry and an
     undotted one are the same word everywhere it counts.

     This used to live in blend-game.js alone, because it was the only
     engine playing the multisyllable list. Now that every list can be
     played as cards or Match it, all three need the same answer to
     "what word is this really?" — so it lives here, with the rest of
     what the engines must agree about. */
  var CHUNK_SEP = "\u00b7";   // middle dot (·)

  /* ---------------- heart letters ----------------
     A second, independent mark an entry may carry: braces around the part
     of a word the phonics rules get WRONG — "s{ai}d", "c{oul}d". Red words
     are taught as if they were unsplittable wholes, and they mostly
     aren't: "said" is s + d with one impossible middle, and the student
     only has to remember the middle. Naming that part is the difference
     between memorising four letters and memorising one chunk.

     Deliberately hand-marked, not derived. phonemes() would flag the vowel
     team in every regular word too, and "the part you can't sound out" is
     a teaching judgement, not a rule the encoder knows.

     Braces and dots combine ("al{th}·ough" is legal) and both are display
     only: the plain word is the ONLY form that reaches matching, TTS or a
     stored stat key, exactly as with the dots alone. */
  var HEART_OPEN = "{", HEART_CLOSE = "}", ENDING_MARK = "+";

  function parseEntry(entry){
    /* A third mark, "+", sits before an ending ("jump+ed"). It is for the
       encoder only (WordLists.endingAt, read by phonemeSpans): nothing
       displays it, so it goes first, before the other two are read. */
    var s = String(entry == null ? "" : entry).split(ENDING_MARK).join("");
    var hasHeart = s.indexOf(HEART_OPEN) !== -1;
    var hasChunk = s.indexOf(CHUNK_SEP) !== -1;
    if(!hasHeart){
      if(!hasChunk) return { word: s, chunks: null, heart: null };
      return { word: s.split(CHUNK_SEP).join(""), chunks: s.split(CHUNK_SEP), heart: null };
    }
    // One walk, because the two marks index the same string: heart ranges
    // are positions in the PLAIN word, so they have to be counted as the
    // dots and the braces themselves are dropped.
    var word = "", chunks = [], cur = "", heart = [], open = -1, i, ch;
    for(i=0;i<s.length;i++){
      ch = s.charAt(i);
      if(ch === HEART_OPEN){ open = word.length; continue; }
      if(ch === HEART_CLOSE){
        if(open >= 0 && word.length > open) heart.push([open, word.length]);
        open = -1;
        continue;
      }
      if(ch === CHUNK_SEP){ chunks.push(cur); cur = ""; continue; }
      word += ch; cur += ch;
    }
    chunks.push(cur);
    return {
      word: word,
      chunks: chunks.length > 1 ? chunks : null,
      heart: heart.length ? heart : null
    };
  }

  /* `text` is a slice of the plain word starting at `offset`; the heart
     ranges are in whole-word coordinates. Returns escaped markup with the
     overlapping parts wrapped. Shared by the two markup functions below so
     a dotted word and an undotted one mark their hearts the same way. */
  function markHeart(text, offset, heart){
    if(!heart || !heart.length) return escapeHtml(text);
    var out = "", at = 0, i, s, e;
    for(i=0;i<heart.length;i++){
      s = Math.max(0, heart[i][0] - offset);
      e = Math.min(text.length, heart[i][1] - offset);
      if(e <= s || s >= text.length) continue;
      if(s > at) out += escapeHtml(text.slice(at, s));
      out += '<span class="heart">' + escapeHtml(text.slice(s, e)) + "</span>";
      at = e;
    }
    return out + escapeHtml(text.slice(at));
  }

  // The plain word with its heart letters marked, and nothing else.
  function heartMarkup(word, heart){
    return markHeart(String(word == null ? "" : word), 0, heart);
  }

  // The dotted word as markup: alternating syllable colours with the dot
  // between (echoing the "·" the word list itself is written with). Heart
  // letters, where the entry has any, are marked inside the syllables.
  function chunkMarkup(chunks, heart){
    var at = 0;
    return '<span class="chunkword">' + chunks.map(function(c, i){
      var start = at;
      at += c.length;
      return (i > 0 ? '<span class="chunk-sep">' + CHUNK_SEP + '</span>' : '') +
             '<span class="chunk ' + (i % 2 === 0 ? "chunk-a" : "chunk-b") + '">' + markHeart(c, start, heart) + '</span>';
    }).join("") + '</span>';
  }

  /* "s. a. i. d. said" — the word spelled out, then said. One string, so
     it is one recording: a spelled word read as four separate parts
     comes out as four separate thoughts. Used on the card's reveal, where
     the letters are the thing that has to be remembered. */
  function spellOut(word){
    var letters = String(word == null ? "" : word).split("").filter(function(ch){ return /[a-z']/i.test(ch); });
    if(!letters.length) return String(word == null ? "" : word);
    return letters.join(". ") + ". " + word;
  }

  // Random sample without replacement. `rnd` is a parameter rather than a
  // direct Math.random() call so tests can feed it a predictable sequence;
  // games never pass it.
  function sampleWords(list, n, rnd){
    var pool = dedupeWords(list);
    var random = typeof rnd === "function" ? rnd : Math.random;
    if(typeof n !== "number" || !isFinite(n) || n < 0) n = 0;
    n = Math.min(Math.floor(n), pool.length);
    // Partial Fisher-Yates: shuffle only the n slots actually being taken.
    for(var i=0;i<n;i++){
      var j = i + Math.floor(random() * (pool.length - i));
      if(j >= pool.length) j = pool.length - 1;   // guards rnd() returning 1
      var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, n);
  }

  function escapeHtml(s){
    return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  }

  function has(o, k){ return Object.prototype.hasOwnProperty.call(o, k); }

  /* ---------------- what a word means ----------------
     meanings.js is a flat map, plain word -> a very short text. practice.js
     hands it to the engine as cfg.meanings. The cards, Match it and Spell it
     show it only after the student has tried the word, and these pieces keep
     the three the same. */

  // The word as a whole word, any case: "one" does not match inside "money".
  // Group 1 is the character before it, group 2 the word as written.
  function wordPattern(word, flags){
    return new RegExp("(^|[^A-Za-z'])(" + String(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(?![A-Za-z'])", flags || "i");
  }

  function meaningOf(meanings, word){
    if(!meanings || !has(meanings, word)) return "";
    return typeof meanings[word] === "string" ? meanings[word] : "";
  }

  /* THE ONE PLACE TO CHANGE what a meaning plays. It is the recording of its
     text, audio/meanings/<clipSlug(text)>.mp3 (tools/kokoro-meanings makes
     them; MEAN_DIR is beside SAY_DIR). As with any part, the browser's voice
     reads the text only if that file won't play. So the button needs only
     what the speaker needs to play a file. */
  function meaningPart(text){ return { text: text, src: clipSrc(MEAN_DIR, text) }; }
  function canReadMeaning(){ return speaker().can(); }

  /* The text, with the word in bold where the text holds it (an example,
     "a cup of water"), and the button that reads it. No button where nothing
     could play it. */
  function meaningMarkup(text, word){
    var t = String(text), out = "", at = 0, m;
    var re = wordPattern(word, "gi");
    while(word && (m = re.exec(t))){
      var s = m.index + m[1].length;
      out += escapeHtml(t.slice(at, s)) + "<b>" + escapeHtml(m[2]) + "</b>";
      at = s + m[2].length;
    }
    out += escapeHtml(t.slice(at));
    return '<span class="meantext">' + out + "</span>" +
      (canReadMeaning() ? '<button type="button" class="meanbtn" aria-label="Hear what it means">' +
        icon("volume-2", "ei-icon-solo") + "</button>" : "");
  }

  // Fills an engine's meaning line for `word`, or empties and hides it when
  // there is none. Returns whether there is one. Its recording is fetched as
  // the line goes up, so a press on the button plays at once.
  function showMeaning(el, meanings, word){
    var text = meaningOf(meanings, word);
    el.innerHTML = text ? meaningMarkup(text, word) : "";
    el.hidden = !text;
    if(text && canReadMeaning()) speaker().preload(meaningPart(text));
    return !!text;
  }

  // Bound once to the meaning line: a press on its button hands the part for
  // the text shown to `read`, the engine's own say().
  function wireMeaning(el, read){
    el.addEventListener("click", function(e){
      if(!e.target.closest || !e.target.closest(".meanbtn")) return;
      var t = el.querySelector(".meantext");
      if(t) read(meaningPart(t.textContent));
    });
  }


  /* ---------------- Reading view (pure parts testable) ----------------
     Four switches a student sets once and keeps: which typeface, how far
     apart the letters sit, whether words are lowercased, and whether the
     card is dark or cream. None of them is a preference in the decorative
     sense. A reader who loses their place between b and d, or who can't
     hold a word together when the letters are tight, is not being fussy —
     they are describing the thing that is actually hard.

     Applied as classes on <html>, so a setting reaches every page and
     every engine without any of them knowing about it. Stored in
     localStorage, per device, like Shuffle and Voice: a shared Chromebook
     cart means the setting belongs to the seat, and a student who moves
     seats would rather re-tick four boxes than have the site follow them
     around in a form nobody can find.

     The classes are also cached as a plain string under `eiViewClass`, so
     each page's <head> can apply them in one line before first paint —
     without that line the page renders in the default face and then jumps.
     The cache is derived and disposable: readView() rebuilds it from the
     real object on load, so a missing or stale cache costs one frame. */
  var VIEW_KEY = "eiView";
  var VIEW_CLASS_KEY = "eiViewClass";
  var VIEW_VERSION = 1;

  /* One table, in the order the panel shows them. `cls` is what a value
     puts on <html>; a value with no class is the default and adds none. */
  var VIEW_FIELDS = [
    { key:"font", label:"Font", dflt:"default", options:[
      { value:"default",  label:"Site default" },
      { value:"lexend",   label:"Lexend",   cls:"view-lexend" },
      { value:"atkinson", label:"Atkinson", cls:"view-atkinson" }
    ]},
    { key:"spacing", label:"Letter spacing", dflt:"normal", options:[
      { value:"normal", label:"Normal" },
      { value:"wide",   label:"Wide", cls:"view-wide" }
    ]},
    { key:"wordCase", label:"Word case", dflt:"as-written", options:[
      { value:"as-written", label:"As written" },
      { value:"lower",      label:"lowercase", cls:"view-lower" }
    ]},
    { key:"card", label:"Card color", dflt:"dark", options:[
      { value:"dark",  label:"Dark" },
      { value:"cream", label:"Cream", cls:"view-cream" }
    ]}
  ];

  function viewFieldFor(key){
    for(var i=0;i<VIEW_FIELDS.length;i++) if(VIEW_FIELDS[i].key === key) return VIEW_FIELDS[i];
    return null;
  }

  // localStorage is hand-editable and outlives any change to this file, so
  // an unrecognised value is not an error — it is simply the default.
  function sanitizeView(raw){
    var out = { v: VIEW_VERSION };
    var src = (raw && typeof raw === "object") ? raw : {};
    VIEW_FIELDS.forEach(function(f){
      var want = src[f.key], ok = f.dflt, i;
      for(i=0;i<f.options.length;i++) if(f.options[i].value === want) ok = want;
      out[f.key] = ok;
    });
    return out;
  }

  function viewClasses(view){
    var v = sanitizeView(view), out = [];
    VIEW_FIELDS.forEach(function(f){
      f.options.forEach(function(o){ if(o.value === v[f.key] && o.cls) out.push(o.cls); });
    });
    return out;
  }

  function readView(){
    var raw = null;
    try{ raw = JSON.parse(localStorage.getItem(VIEW_KEY)); }catch(e){ raw = null; }
    return sanitizeView(raw);
  }

  function applyView(view){
    var el = document.documentElement;
    var keep = (el.className || "").split(/\s+/).filter(function(c){
      return c && c.indexOf("view-") !== 0;
    });
    el.className = keep.concat(viewClasses(view)).join(" ").trim();
  }

  function writeView(view){
    var v = sanitizeView(view);
    try{
      localStorage.setItem(VIEW_KEY, JSON.stringify(v));
      localStorage.setItem(VIEW_CLASS_KEY, viewClasses(v).join(" "));
    }catch(e){}
    applyView(v);
    return v;
  }

  /* A word carrying a capital is left in the case the list wrote it in.
     "Mrs." lowercased is a different word, and "Wednesday" lowercased is
     a spelling error — so the lowercase switch is deliberately not a
     blanket text-transform. The engines put this class on the element
     holding the word. */
  function wordCaseClass(word){
    return /[A-Z]/.test(String(word == null ? "" : word)) ? "has-cap" : "";
  }
  // Convenience for the engines: set it on an element they just wrote.
  function markWordCase(el, word){
    if(!el) return;
    if(wordCaseClass(word)) el.classList.add("has-cap");
    else el.classList.remove("has-cap");
  }

  /* The button and its panel, as markup an engine drops into its start
     screen. One helper rather than four copies, because four copies of a
     settings panel is four places for the option list to drift. */
  function readingViewButton(){
    var v = readView();
    var rows = VIEW_FIELDS.map(function(f){
      return '<div class="rvrow"><b>' + escapeHtml(f.label) + "</b>" +
        f.options.map(function(o){
          return '<button type="button" class="rvopt" data-rv="' + f.key + '" data-rvval="' + o.value +
                 '" aria-pressed="' + (v[f.key] === o.value ? "true" : "false") + '">' +
                 escapeHtml(o.label) + "</button>";
        }).join("") + "</div>";
    }).join("");
    return '<div class="rvwrap">' +
      readingViewToggle() +
      '<div class="rvpanel" id="rvPanel" hidden>' +
        "<h3>Reading view</h3>" +
        '<p class="rvnote">Change how the words look. This sticks on this computer, ' +
        "in every activity — so set it once and forget it.</p>" + rows +
      "</div></div>";
  }
  function readingViewToggle(){
    return '<button class="btn ghost" id="btnReadingView" type="button" aria-expanded="false" ' +
           'aria-controls="rvPanel">' + icon("eye") + 'Reading view</button>';
  }

  // Wires whatever readingViewButton() rendered. Safe to call on a page
  // that didn't render it.
  function mountReadingView(){
    var btn = document.getElementById("btnReadingView");
    var panel = document.getElementById("rvPanel");
    if(!btn || !panel) return;
    btn.addEventListener("click", function(){
      var open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    panel.addEventListener("click", function(ev){
      var t = ev.target;
      if(!t || !t.getAttribute || !t.getAttribute("data-rv")) return;
      var key = t.getAttribute("data-rv"), val = t.getAttribute("data-rvval");
      if(!viewFieldFor(key)) return;
      var v = readView();
      v[key] = val;
      v = writeView(v);
      // Re-press the row this click belonged to, and nothing else.
      var row = t.parentNode;
      Array.prototype.forEach.call(row.querySelectorAll("[data-rv]"), function(b){
        b.setAttribute("aria-pressed", b.getAttribute("data-rvval") === v[key] ? "true" : "false");
      });
    });
  }

  // Belt and braces: view-boot.js applies the cached class string before
  // first paint, and this re-derives it from the real object once the core
  // loads, so a cleared or stale cache costs one frame and nothing else.
  applyView(readView());

  /* ---------------- hear yourself ----------------
     A student who has just read a word wrong twice has no idea what they
     actually said. They heard the word in their head, correctly, the
     whole time. Playing the last few seconds back is the shortest route
     from "the computer is broken" to "oh — I said *bred*", and it is the
     one piece of feedback on this site that needs no interpreting at all.

     Only the end of a recording is played (LAST_SECS): the recorder runs
     from when the student may start, so the front of it is thinking time.

     In MEMORY ONLY. The clip lives as a blob URL for exactly as long as
     the card is on screen and is revoked when the next one arrives.
     Nothing is stored and nothing is uploaded: a recording of a
     fifteen-year-old struggling to read is not a thing to keep, and the
     moment it is kept somebody has to decide who may hear it.

     Returns null where MediaRecorder isn't available, and stays inert
     until enable() is called — which the engines only do once the mic
     permission prompt has already been answered, so this never causes one
     of its own. */
  function selfRecorder(){
    if(!window.MediaRecorder || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return null;

    var stream = null, rec = null, parts = [], url = null, armed = false;
    var audio = null, settle = null;   // settle ends the playback now running
    /* `gen` moves on with every drop(), so a stop() still on its way for an
       older card can't bring that card's recording back. The two times are
       how long the clip is, for a browser whose audio doesn't say. */
    var gen = 0, startedAt = 0, clipSecs = 0;
    var LAST_SECS = 6;
    /* getUserMedia can resolve long after the caller has moved on. The
       epoch moves on every release(); a stream that arrives under an old
       epoch belongs to nobody and is shut on arrival, or the mic light
       stays on with no one holding it. `pending` makes a second enable()
       share the first request instead of opening (and leaking) another. */
    var epoch = 0, pending = null;

    // Everything: the recording now running, the finished clip, and the
    // playing of it.
    function drop(){
      gen++;
      if(rec){ try{ rec.stop(); }catch(e){} rec = null; }
      if(settle) settle(false);
      if(url){ try{ URL.revokeObjectURL(url); }catch(e){} url = null; }
      parts = [];
    }

    return {
      // Asks for the microphone. Only call this where permission has
      // already been granted for something else, or it is a second prompt
      // in the middle of a game.
      enable: function(){
        if(armed) return Promise.resolve(true);
        if(pending) return pending;
        var mine = epoch;
        var req = navigator.mediaDevices.getUserMedia({ audio: true }).then(function(s){
          if(mine !== epoch){
            try{ s.getTracks().forEach(function(t){ t.stop(); }); }catch(e){}
            return false;
          }
          stream = s;
          armed = true;
          return true;
        }).catch(function(){ armed = false; return false; }).then(function(ok){
          if(pending === req) pending = null;
          return ok;
        });
        pending = req;
        return req;
      },
      available: function(){ return armed; },

      // A new recording. The finished clip stays playable until this one
      // has stopped with sound in it.
      start: function(){
        if(!armed || !stream || rec) return;
        var mine = parts = [];
        try{
          rec = new MediaRecorder(stream);
          rec.ondataavailable = function(e){ if(e.data && e.data.size) mine.push(e.data); };
          rec.start();
          startedAt = Date.now();
        }catch(e){ rec = null; }
      },

      // Resolves to true if there is now something to play back: this
      // recording, or else the one before it.
      stop: function(){
        if(!rec) return Promise.resolve(!!url);
        var r = rec, mine = parts, was = gen, secs = (Date.now() - startedAt) / 1000;
        rec = null;
        return new Promise(function(resolve){
          r.onstop = function(){
            if(was !== gen){ resolve(false); return; }   // dropped meanwhile
            if(mine.length){
              try{
                var next = URL.createObjectURL(new Blob(mine, { type: mine[0].type || "audio/webm" }));
                if(url) URL.revokeObjectURL(url);
                url = next;
                clipSecs = secs;
              }catch(e){}
            }
            resolve(!!url);
          };
          try{ r.stop(); }catch(e){ resolve(!!url); }
        });
      },

      has: function(){ return !!url; },

      /* Plays the last LAST_SECS of the clip. Resolves when the playback
         finishes, so a caller can follow it with the correct read of the
         word — which is the comparison the whole feature exists to make.
         It also resolves (false) if drop() cuts it off, so nothing a caller
         held for the playback stays held. */
      play: function(){
        if(settle) settle(false);
        if(!url) return Promise.resolve(false);
        return new Promise(function(resolve){
          function done(ok){
            if(settle !== done) return;
            settle = null;
            audio.onended = audio.onerror = audio.onloadedmetadata = null;
            if(!ok){ try{ audio.pause(); }catch(e){} }
            resolve(ok);
          }
          settle = done;
          try{
            if(!audio) audio = new Audio();
            audio.onended = function(){ done(true); };
            audio.onerror = function(){ done(false); };
            audio.onloadedmetadata = function(){
              var len = isFinite(audio.duration) ? audio.duration : clipSecs;
              if(len > LAST_SECS){ try{ audio.currentTime = len - LAST_SECS; }catch(e){} }
            };
            audio.src = url;
            var p = audio.play();
            if(p && p.catch) p.catch(function(){ done(false); });
          }catch(e){ done(false); }
        });
      },

      drop: drop,

      release: function(){
        epoch++; pending = null;
        drop();
        if(stream){ try{ stream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){} stream = null; }
        armed = false;
      }
    };
  }

  /* ---------------- what a word is PLAYED as ----------------
     phonemeSpans() is spelling rules, and matching, diagnosis and the
     listening counts stand on them. Some list words they read wrong, and
     hearing that teaches the mistake: "noise" with an s, "cute" as "coot".
     These are the sounds to play for them, one entry for each span
     phonemeSpans() gives, and only playback reads them (playSpans).
     tests.html fails on an entry whose count is off.
     YUW is u saying its name and GZ is the x in exam (PH_COMPOUND). DH is
     the voiced th.
     (README.md, "Phoneme clips".) */
  var PLAY_AS = {
    // s that says z
    noise: "N OY Z", poison: "P OY Z UH N", these: "DH IY Z",
    // u that says its name
    cute: "K YUW T", mule: "M YUW L", huge: "H YUW J",
    // e that is long, or says the i in "it"
    decoy: "D IY K OY", deploy: "D IH P L OY", destroy: "D IH S T R OY", devoid: "D IH V OY D",
    // a that says uh
    annoy: "UH N OY", appoint: "UH P OY N T", avoid: "UH V OY D",
    loyal: "L OY UH L", royal: "R OY UH L",
    // eg-ZAM
    exam: "IH GZ AE M",
    // -ed after t says id
    disgusted: "D IH S G UH S T IH D",
    // n before k says ng
    honk: "H AO NG K", hunk: "H UH NG K", sank: "S AE NG K", mink: "M IH NG K",
    link: "L IH NG K", thinking: "TH IH NG K IH NG"
  };

  // phonemeSpans(), with the sounds above put in for the words that need them.
  function playSpans(word){
    var spans = phonemeSpans(word);
    var key = String(word == null ? "" : word).toLowerCase().replace(/[^a-z]/g, "");
    var as = has(PLAY_AS, key) ? PLAY_AS[key].split(" ") : null;
    if(!as || as.length !== spans.length) return spans;
    return spans.map(function(s, i){ return { ph: as[i], start: s.start, end: s.end }; });
  }
  function playTokens(word){ return playSpans(word).map(function(s){ return s.ph; }); }

  /* ---------------- tap-to-hear ----------------
     A revealed word broken into pieces you can press. Syllables where the
     entry marks them ("fan·tas·tic"); otherwise one piece per sound, from
     phonemeSpans, which is the finest split that still corresponds to
     something a student can hear.

     The point is the join. A student who has been told a word twice and
     still can't read it usually can't hear which part of it they are
     getting wrong; pressing "tas" and hearing /t/ /a/ /s/ answers that
     without anybody having to explain it. Press-only, deliberately —
     these sit inside games where 1 and 2 are the answer keys, and a
     tab-stop on every syllable would put a dozen new stops between the
     student and the button they actually need. */
  function tapPieces(word, chunks){
    var w = String(word == null ? "" : word);
    var spans = playSpans(w);
    if(!spans.length) return [];
    function inWord(s){ return spanInWord(w, s.start, s.end); }
    var ranges = [];
    if(chunks && chunks.length > 1){
      var at = 0;
      chunks.forEach(function(ch){ ranges.push([at, at + ch.length]); at += ch.length; });
    } else {
      spans.forEach(function(s){ ranges.push(inWord(s)); });
    }
    return ranges.map(function(r){
      // Every sound whose letters fall inside this piece. Overlap rather
      // than containment: a syllable break can land mid-digraph in a
      // hand-dotted entry, and half a /th/ is not a sound.
      var toks = [];
      spans.forEach(function(s){
        var sr = inWord(s);
        if(sr[0] < r[1] && sr[1] > r[0]) toks.push(s.ph);
      });
      return { text: w.slice(r[0], r[1]), start: r[0], end: r[1], tokens: toks };
    }).filter(function(p){ return p.text; });
  }

  // The pieces as pressable markup. `sep` is drawn between them where the
  // split is a syllable split, so the word still reads as one word.
  function tapMarkup(pieces, heart, sep){
    return '<span class="tapword">' + pieces.map(function(p, i){
      return (i > 0 && sep ? '<span class="tapsep">' + escapeHtml(sep) + "</span>" : "") +
        '<button type="button" class="tapbit" tabindex="-1" data-tap="' + i + '" ' +
        'aria-label="Hear ' + escapeHtml(p.text) + '">' + markHeart(p.text, p.start, heart) + "</button>";
    }).join("") + "</span>";
  }

  /* Wires whatever tapMarkup rendered inside `root`. Bound once to the
     container, not to each button, so an engine that rewrites the word on
     every card pays nothing for it — which is why `pieces` may be a
     function: the binding outlives the pieces it is bound over.
     Blurring after a press hands the keyboard back to the game, where 1
     and 2 are still the answer keys. */
  function wireTaps(root, pieces, onTap){
    if(!root) return;
    root.addEventListener("click", function(ev){
      var list = typeof pieces === "function" ? pieces() : pieces;
      if(!list || !list.length) return;
      var t = ev.target;
      while(t && t !== root && !(t.getAttribute && t.getAttribute("data-tap") !== null)) t = t.parentNode;
      if(!t || t === root) return;
      var i = parseInt(t.getAttribute("data-tap"), 10);
      if(!isFinite(i) || !list[i]) return;
      try{ t.blur(); }catch(e){}
      onTap(list[i], i, t);
    });
  }

  /* A piece's sounds, with the piece lit (.playing) while they play, then
     `done(ok)`. A play that is cut off resolves false at once, so the light
     goes out with the sound; but a second press of the same piece is a newer
     play of it, and the light is then that one's. */
  function playLit(player, el, tokens, gap, done){
    var run = el.litRun = (el.litRun || 0) + 1;
    el.classList.add("playing");
    return player.play(tokens, gap).then(function(ok){
      if(el.litRun === run) el.classList.remove("playing");
      if(done) done(ok);
      return ok;
    });
  }

  /* ---------------- one sound at a time ----------------
     Phoneme clips, whole-word clips (wordAudio, below) and the speaker share
     this: a new play() or say() of any of them, or a phoneme or word
     player's cancel(), ends whatever was on, at once. `clipRun` is the run
     now wanted, and a phoneme chain that finds it has moved on stops.
     `stopClipNow` quiets what is on and settles its caller; each sets it
     while it has something on. Nothing is left to run out: a word is the
     student's answer key, and it must not start on top of a sound. */
  var clipRun = 0;
  var stopClipNow = null;
  function newClipRun(){
    clipRun++;
    // A loop, so nothing a stopped caller starts in its callback is left on.
    while(stopClipNow){ var stop = stopClipNow; stopClipNow = null; stop(); }
    return clipRun;
  }

  /* ---------------- the lines no word list holds ----------------
     Said from here and recorded from here (tools/kokoro-say/texts.js reads
     this table), so an edited line can't miss its recording. */
  var LINES = {
    wordIs: "The word is",
    sayIt: "Now you say it.",
    yes: "Yes!",
    nice: "Nice!",
    gotIt: "Got it!",
    saidIt: "You said it!",
    correct: "Correct!",
    good: "Good!",
    perfect: "Perfect!",
    listenBoth: "Listen to the word and the sentence.",
    listenSome: "Listen to the word. Some words come with a sentence.",
    listen: "Listen to the word."
  };
  // "Five in a row!"
  function streakLine(n){
    var w = NUM_WORDS[n];
    return (w ? w.charAt(0).toUpperCase() + w.slice(1) : String(n)) + " in a row!";
  }
  // A written hint as it is said: a colon is a pause, not a word.
  function spokenHint(message){
    return String(message || "").replace(/:\s*/, ", ") + ".";
  }

  /* ---------------- the speaker ----------------
     Everything the site says goes through this one object, so there is one
     voice and one thing to cancel. What has to happen around speech (the
     microphone, the "talking" button) stays in each engine, hung on onstart
     and onend.

     say(parts, opts): parts is a string, { text, src, rate, pitch, synth },
     or an array of either. A part plays a recording: `src`, or the one its
     text is saved under, audio/say/<clipSlug(text)>.mp3 (tools/kokoro-say
     makes them). The synthesiser reads the `text` only if the file won't
     play, or for a part marked `synth`, which has no recording. opts is
     { delay, onstart, onend(ran) }. onend is called exactly once, whatever
     happens, because engines hold a microphone shut until it is. It must not
     be left to the browser: Chrome sometimes never fires an utterance's
     onend. */
  var SAY_DIR = "audio/say/";      // one recording for each text
  var PART_DIR = "audio/parts/";   // and one for each syllable, said as that syllable
  var MEAN_DIR = "audio/meanings/";   // and one for what each word means (meaningPart)
  var CLIP_GAP_MS = 250;       // between a clip and the part beside it
  var WORD_GAP_MS = 400;       // after the last syllable of a split word, before the word
  var CLIP_START_MS = 4000;    // a file not playing by now is given up on
  var CLIP_MAX_MS = 20000;     // no clip is this long
  var SYNTH_GRACE_MS = 10000;  // how long past its estimate a voice still talking is waited for
  var SYLLABLE_RATE = 0.7;

  // The file name a text's clip is saved under. tools' build script must
  // agree. An accent is noted, so "resumé" and "resume" are two clips.
  function clipSlug(text){
    var s = String(text == null ? "" : text).normalize("NFD");
    var accent = /[\u0300-\u036f]/.test(s);
    if(accent) s = s.replace(/[\u0300-\u036f]/g, "");
    s = s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    return accent ? s + "-accent" : s;
  }

  function clipSrc(dir, text){
    var slug = clipSlug(text);
    return slug ? dir + slug + ".mp3" : "";
  }

  /* Part rates are synthesiser rates. The recordings were made at an
     unhurried pace already, so a clip plays as recorded and only the slow
     repeat (0.75) is slowed, gently. Pitch is not applied to a clip. */
  function clipRate(rate){ return rate && rate < 0.8 ? 0.85 : 1; }

  // A string or a part, as a new part; `rate` fills in a missing one.
  function speechPart(p, rate){
    var o = p && typeof p === "object" ? p : { text: p };
    var text = String(o.text == null ? "" : o.text);
    return { text: text, src: o.src || (o.synth ? "" : clipSrc(SAY_DIR, text)), synth: !!o.synth,
             rate: o.rate || rate || 0, pitch: o.pitch || 0, clipAt: o.clipAt || 0 };
  }

  // A chunked word's syllables, each said on its own and slowly: recorded
  // slow, so played as recorded.
  function syllableParts(chunks){
    return (chunks || []).map(function(c){
      return { text: c, src: clipSrc(PART_DIR, c), rate: SYLLABLE_RATE, clipAt: 1 };
    });
  }

  // A moment of silence as a file, for the tap that unlocks the element.
  // (Built here: the pages' CSP lets media be a blob, not a data: address.)
  function silentClip(){
    var samples = 400, bytes = new ArrayBuffer(44 + samples * 2), v = new DataView(bytes);
    function tag(at, s){ for(var i=0;i<s.length;i++) v.setUint8(at + i, s.charCodeAt(i)); }
    tag(0, "RIFF"); v.setUint32(4, 36 + samples * 2, true); tag(8, "WAVE");
    tag(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    tag(36, "data"); v.setUint32(40, samples * 2, true);
    return window.URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  }

  function makeSpeaker(){
    var el = null;          // one element for every clip: iPad Safari unlocks each one on a tap
    var current = null;     // stops the say() that is on, or null
    var held = null;        // Chrome can drop the events of an utterance nothing holds
    var loaded = Object.create(null);   // src -> its blob: address, "" while it is coming
    var unlocked = false, waitingForTap = false;

    function can(){ return !!window.Audio; }
    function synthOn(){
      var s = window.speechSynthesis;
      try{ return !!(s && (s.speaking || s.pending)); }catch(e){ return false; }
    }
    function synthCancel(){
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
    }

    function say(parts, opts){
      opts = opts || {};
      var list = [].concat(parts || []).map(function(p){ return speechPart(p); })
        .filter(function(p){ return p.text || p.src; });
      if(!list.length){ if(opts.onend) opts.onend(true); return; }
      newClipRun();
      synthCancel();        // a queued utterance would otherwise go first
      // What comes after the first part is fetched while the first plays.
      load(list.slice(1).map(function(p){ return p.src === list[0].src ? "" : p.src; }));

      var over = false, began = false, ran = true;
      var wait = null;      // the delay, or the pause between parts
      var silence = null;   // quiets the part that is on

      function end(ok){
        if(over) return;
        over = true;
        clearTimeout(wait);
        if(silence){ var quiet = silence; silence = null; quiet(); }
        if(current === stop) current = null;
        if(stopClipNow === stop) stopClipNow = null;
        if(opts.onend) opts.onend(ok);
      }
      function stop(){ end(false); }
      function begin(){
        if(over || began) return;
        began = true;
        if(opts.onstart) opts.onstart();
      }
      function from(i){
        if(over) return;
        if(i >= list.length){ end(ran); return; }
        if(i && (list[i - 1].src || list[i].src)) wait = setTimeout(function(){ part(i); }, gapBefore(i));
        else part(i);
      }
      function syllable(p){ return p.src.indexOf(PART_DIR) === 0; }
      function gapBefore(i){ return syllable(list[i - 1]) && !syllable(list[i]) ? WORD_GAP_MS : CLIP_GAP_MS; }
      function part(i){
        if(list[i].src){ clip(list[i], function(){ from(i + 1); }); return; }
        // Utterances queue in the browser, so a run of them goes in at once.
        var j = i;
        while(j < list.length && !list[j].src) j++;
        synth(list.slice(i, j), function(){ from(j); });
      }

      function synth(group, then){
        var done = false, watch = null, chars = 0;
        function finish(ok){
          if(over || done) return;
          done = true;
          clearTimeout(watch);
          silence = null;
          if(!ok) ran = false;
          then();
        }
        if(!window.speechSynthesis){ finish(false); return; }
        try{
          var voice = currentVoice();
          var utterances = group.map(function(p){
            chars += p.text.length;
            var u = new SpeechSynthesisUtterance(p.text);
            u.lang = "en-US";
            if(p.rate) u.rate = p.rate;
            if(p.pitch) u.pitch = p.pitch;
            if(voice) u.voice = voice;
            return u;
          });
          var last = utterances[utterances.length - 1];
          utterances[0].onstart = begin;
          last.onend = function(){ finish(true); };
          last.onerror = function(){ finish(false); };
          held = utterances;
          silence = function(){ done = true; clearTimeout(watch); synthCancel(); };
          // Past the estimate, a voice still talking is waited for (a
          // spelled-out word runs well past it); a silent one has finished.
          var waited = 0;
          watch = setTimeout(function look(){
            if(!synthOn()){ finish(true); return; }
            if(waited >= SYNTH_GRACE_MS){ synthCancel(); finish(false); return; }
            waited += 100;
            watch = setTimeout(look, 100);
          }, 1200 + 90 * chars);
          utterances.forEach(function(u){ window.speechSynthesis.speak(u); });
        }catch(e){ finish(false); }
      }

      function clip(p, then){
        var a = null, done = false, playing = false, startBy = null, limit = null;
        var rate = p.clipAt || clipRate(p.rate);
        var url = loaded[p.src] || p.src;   // the fetched copy, where there is one
        function close(){
          done = true;
          clearTimeout(startBy);
          clearTimeout(limit);
          if(a) a.onplaying = a.onended = a.onerror = a.ondurationchange = null;
          silence = null;
        }
        function pause(){ try{ a.pause(); }catch(e){} }
        function finish(ok){
          if(over || done) return;
          close();
          if(!ok) ran = false;
          then();
        }
        // The file won't play: the synthesiser says this part instead. A
        // fetched copy that won't is dropped first, and the file asked for.
        function fallback(){
          if(over || done) return;
          close();
          pause();
          if(url !== p.src){ delete loaded[p.src]; clip(p, then); }
          else synth([p], then);
        }
        // Once playing, a clip has its own length and a little more.
        function bound(){
          if(done || !playing) return;
          clearTimeout(limit);
          var d = a.duration;
          limit = setTimeout(function(){ pause(); finish(false); },
            d > 0 && isFinite(d) ? Math.min(CLIP_MAX_MS, d * 1000 / rate + 2000) : CLIP_MAX_MS);
        }
        function started(){
          if(over || done || playing) return;
          playing = unlocked = true;
          clearTimeout(startBy);
          begin();
          bound();
        }
        try{
          a = el || (el = new Audio());
          a.onplaying = started;
          a.onended = function(){ finish(true); };
          a.onerror = fallback;
          a.ondurationchange = bound;
          silence = function(){ close(); pause(); };
          startBy = setTimeout(fallback, CLIP_START_MS);
          a.src = url;
          // After src: loading a new file puts playbackRate back to the default.
          a.defaultPlaybackRate = a.playbackRate = rate;
          a.preservesPitch = a.webkitPreservesPitch = true;
          var playRequest = a.play();
          // (Our own pause() rejects a pending play(): done is set by then.)
          if(playRequest && playRequest.then) playRequest.then(started, fallback);
        }catch(e){ fallback(); }
      }

      current = stopClipNow = stop;
      if(opts.delay) wait = setTimeout(function(){ from(0); }, opts.delay);
      else from(0);       // at once, so a first clip starts inside the tap that asked
    }

    // Stops what say() has on, and only that: a phoneme or word clip that
    // came after it is left playing.
    function cancel(){
      if(current) current();
      else if(synthOn()) synthCancel();
    }
    function busy(){ return !!current; }
    /* Fetch files ahead, so a clip starts without a lag. What is fetched is
       kept and played from memory: a media element does not reliably reuse
       what fetch() left in the browser's cache (Safari never does). A round
       fetches a few small files, so nothing is let go. */
    function load(srcs){
      [].concat(srcs || []).forEach(function(src){
        if(!src || src in loaded || !window.fetch) return;
        loaded[src] = "";
        window.fetch(src)
          .then(function(r){ if(!r.ok) throw new Error("no file"); return r.blob(); })
          .then(function(b){ loaded[src] = window.URL.createObjectURL(b); })
          .then(null, function(){ delete loaded[src]; });
      });
    }
    // load(), from the texts or parts say() would be given.
    function preload(parts){
      load([].concat(parts || []).filter(Boolean).map(function(p){ return speechPart(p).src; }));
    }

    /* iPad Safari lets an Audio element play from a timer only once it has
       played inside a tap, and the games speak from timers. So the first
       tap or key press plays a moment of silence on the speaker's element
       (unless something is being said, which has then done it). An engine
       asks for this as it starts. */
    function unlockOnTap(){
      if(unlocked || waitingForTap || !window.Audio) return;
      waitingForTap = true;
      var TAPS = ["click", "keydown"];
      function off(){ TAPS.forEach(function(t){ document.removeEventListener(t, tap, true); }); }
      function tap(e){
        if(!e.isTrusted) return;
        if(unlocked){ off(); return; }
        if(current) return;
        try{
          var a = el || (el = new Audio());
          a.onplaying = a.onended = a.onerror = a.ondurationchange = null;
          a.src = silentClip();
          var p = a.play();
          if(p && p.then) p.then(function(){ unlocked = true; off(); }, function(){});
        }catch(err){}
      }
      TAPS.forEach(function(t){ document.addEventListener(t, tap, true); });
    }
    return { say: say, cancel: cancel, busy: busy, load: load, preload: preload, can: can,
             unlockOnTap: unlockOnTap };
  }

  var theSpeaker = null;
  function speaker(){ return theSpeaker || (theSpeaker = makeSpeaker()); }

  /* ---------------- phoneme clips ----------------
     A synthesiser will not say an isolated /b/. Asked for one it says
     "buh", which is the single most common thing a struggling reader has
     been taught wrong: a word sounded out as "buh-a-tuh" does not blend
     into "bat", and the student who has been doing that for years has
     been doing it faithfully. So the sounds come from files instead —
     audio/ph/<TOKEN>.mp3, one per token phonemes() can emit, cut out of
     carrier words spoken by Kokoro (voice af_heart) by
     tools/kokoro-phonemes/ (see README.md, "Phoneme clips").

     The manifest is the feature switch. Fetched once per page; if it
     isn't there (a stale checkout, a deploy that missed the folder)
     phonemeAudio() resolves to null and every feature built on it hides
     itself rather than playing silence at a student.

     Two tokens are compound: x is /k/+/s/ and qu is /k/+/w/. They stay
     single tokens everywhere else — the distance arithmetic depends on
     it — and are expanded only here, where they have to become two
     actual sounds. */
  var PH_DIR = "audio/ph/";
  var PH_COMPOUND = { KS: ["K","S"], KW: ["K","W"], GZ: ["G","Z"], YUW: ["Y","UW"] };
  var phAudioPromise = null;
  var phAudioFailed = false;   // the last try resolved null (see phonemeAudio)

  // The sounds a list of tokens actually plays as. Pure, so a test can
  // pin it without any audio at all.
  function expandPhonemes(tokens){
    var out = [];
    (tokens || []).forEach(function(t){
      var c = PH_COMPOUND[t];
      if(c) out = out.concat(c);
      else if(t) out.push(t);
    });
    return out;
  }

  /* `retry` is for a caller that has to have the sounds (Blend it): if the
     last try failed, ask again now instead of waiting out the few seconds
     the failure is remembered for. A good answer is never re-fetched. */
  function phonemeAudio(retry){
    if(retry && phAudioFailed){ phAudioPromise = null; phAudioFailed = false; }
    if(phAudioPromise) return phAudioPromise;
    phAudioPromise = (window.fetch
      // The ordinary cache, never "force-cache": a stale copy would hide a
      // clip added since (DH).
      ? window.fetch(PH_DIR + "manifest.json")
          .then(function(r){ if(!r.ok) throw new Error("no manifest"); return r.json(); })
      : Promise.reject(new Error("no fetch"))
    ).then(function(m){
      var have = {};
      var list = (m && m.tokens) || [];
      list.forEach(function(t){ have[t] = true; });
      if(!list.length) return null;
      var ext = "." + String((m && m.format) || "mp3");
      var cache = {};

      function clip(token){
        if(!cache[token]){
          var a = new Audio(PH_DIR + token + ext);
          a.preload = "auto";
          cache[token] = a;
        }
        return cache[token];
      }

      // True only if every sound the tokens need is actually on disk.
      function has(tokens){
        var want = expandPhonemes([].concat(tokens));
        if(!want.length) return false;
        for(var i=0;i<want.length;i++) if(!have[want[i]]) return false;
        return true;
      }

      /* Plays the sounds one after another with `gapMs` between them, and
         resolves when the last one is done — which is what a caller needs
         to know: the microphone stays shut until then, the same way it
         does around anything the page says out loud.

         `onClip(i, token)`, if given, is called as each clip starts.

         A new call cancels the one before it, a word clip's too: the sound
         that is on is paused and that call resolves false at once. Two
         overlapping reads of a word is not a slower version of one read;
         it is noise. */
      function play(tokens, gapMs, onClip){
        // `want` keeps each clip's place in the full expanded list, so
        // onClip(i, token) means the same thing whether or not a file
        // was missing: i counts clips as expandPhonemes() lists them
        // (x is two: K then S).
        var want = expandPhonemes([].concat(tokens)).map(function(t, i){
          return { t: t, i: i };
        }).filter(function(c){ return have[c.t]; });
        var mine = newClipRun();
        var gap = typeof gapMs === "number" ? gapMs : 300;
        return want.reduce(function(chain, c){
          var token = c.t;
          return chain.then(function(){
            if(mine !== clipRun) return null;
            return new Promise(function(resolve){
              var a = clip(token);
              var over = false, limit = null, rest = null;
              // The gap is sat out, or there is none to sit: on to the next.
              function next(){
                if(stopClipNow === stop) stopClipNow = null;
                resolve();
              }
              // Done with this clip. Its element is kept for the next time
              // this sound plays, so no handler or timer of ours stays on it.
              function close(){
                over = true;
                clearTimeout(limit);
                a.onended = a.onerror = null;
              }
              function finish(){
                if(over) return;
                close();
                rest = setTimeout(next, gap);
              }
              // A new run: quiet at once, and no gap to sit through.
              function stop(){
                if(!over){ close(); try{ a.pause(); }catch(e){} }
                clearTimeout(rest);
                next();
              }
              // A clip that never fires ended (a tab that lost focus mid
              // word) must not leave the caller's mic shut forever. Paused
              // too, so one still loading can't sound over what comes next.
              function giveUp(){
                if(over) return;
                try{ a.pause(); }catch(e){}
                finish();
              }
              a.onended = finish;
              a.onerror = finish;
              stopClipNow = stop;
              // Fires as each clip starts, so a caller can light a dot or a
              // letter with the sound itself instead of guessing from a
              // timer. A throw in it must not stop the sounds.
              if(typeof onClip === "function"){
                try{ onClip(c.i, token); }catch(e){}
              }
              if(over) return;      // onClip started something else
              try{
                a.currentTime = 0;
                var p = a.play();
                // (pause() also rejects a pending play(): finish() is over by then.)
                if(p && p.catch) p.catch(finish);
              }catch(e){ finish(); return; }
              limit = setTimeout(giveUp, 1400);
            });
          });
        }, Promise.resolve()).then(function(){ return mine === clipRun; });
      }

      function cancel(){ newClipRun(); }

      // Roughly how long play() will take, for a caller that has to hold
      // a microphone shut before the promise can tell it anything.
      // 450 ms per clip: the Kokoro (af_heart) clips of 2026-12-18 run
      // continuants ~0.45 s, stops ~0.2 s, vowels ~0.5-0.57 s, longest
      // 0.57 s; mean of all 37 is 0.455 s. The per-clip safety timeout
      // above (1400 ms) must stay above the longest clip. It was 400, then 260.
      function estimate(tokens, gapMs){
        var n = expandPhonemes([].concat(tokens)).length;
        return n * (450 + (typeof gapMs === "number" ? gapMs : 300)) + 200;
      }

      return { play: play, has: has, cancel: cancel, estimate: estimate, tokens: list.slice() };
    }).catch(function(){
      /* A failed fetch is not "no clips on this site" — it may be one
         dropped request. Forget it so a later call can try again, but not
         for a few seconds, so a manifest that really is missing isn't
         re-requested on every card. */
      phAudioFailed = true;
      setTimeout(function(){ phAudioPromise = null; phAudioFailed = false; }, 5000);
      return null;
    });
    return phAudioPromise;
  }

  /* ---------------- word clips ----------------
     Whole words the synthesiser can't say. Asked for "vab" it says "verb",
     so the Nonsense list's words are recordings in the site's natural
     voice: audio/words/<word>.mp3, listed in audio/words/manifest.json
     (made by tools/kokoro-words/). The engines play one only after the
     student has tried the word (README.md, "Word clips").

     Built like phonemeAudio(): the manifest is fetched once per page, and
     wordAudio() resolves to a player, or to null when there is none, which
     hides everything that would use it. A failed fetch is forgotten after
     a few seconds. The manifest comes through the browser's ordinary
     cache, never "force-cache": a stale copy would hide words that have
     been added since. */
  var WORD_DIR = "audio/words/";
  var WORD_MAX_MS = 5000;      // clips are under 1.6 s; one that never ends must not hang a caller
  var wordAudioPromise = null;

  function wordAudio(){
    if(wordAudioPromise) return wordAudioPromise;
    wordAudioPromise = (window.fetch
      ? window.fetch(WORD_DIR + "manifest.json")
          .then(function(r){ if(!r.ok) throw new Error("no manifest"); return r.json(); })
      : Promise.reject(new Error("no fetch"))
    ).then(function(m){
      var list = (m && m.words) || [];
      if(!list.length) return null;
      var have = {};
      list.forEach(function(w){ have[w] = true; });
      var ext = "." + String(m.format || "mp3");
      var cache = {};

      function has(word){ return Object.prototype.hasOwnProperty.call(have, word); }
      function clip(word){
        if(!cache[word]){
          var a = new Audio(WORD_DIR + encodeURIComponent(word) + ext);
          a.preload = "auto";
          cache[word] = a;
        }
        return cache[word];
      }
      // Fetch a word's clip ahead of time, so it plays without a lag.
      function load(word){ if(has(word)) clip(word); }

      /* Say the word after `delayMs` (to let a beep finish). Resolves true
         when the clip ran its course, false when something cut it off or
         there was nothing to play. The delay lives in here so that a
         cancel() during it stops the word too: no caller is left holding a
         timer that could fire on a later card. */
      function play(word, delayMs){
        newClipRun();
        if(!has(word)) return Promise.resolve(false);
        return new Promise(function(resolve){
          var a = null, wait = null, limit = null, done = false;
          function end(ran){
            if(done) return;
            done = true;
            clearTimeout(wait);
            clearTimeout(limit);
            if(stopClipNow === stop) stopClipNow = null;
            if(a) a.onended = a.onerror = null;
            resolve(ran);
          }
          function stop(){
            if(a){ try{ a.pause(); }catch(e){} }
            end(false);
          }
          // A clip that failed is dropped, so the next play asks for it
          // again. (pause() also rejects a pending play(); by then we are
          // done, and the good clip is kept.)
          function failed(){
            if(done) return;
            delete cache[word];
            end(false);
          }
          stopClipNow = stop;
          wait = setTimeout(function(){
            a = clip(word);
            a.onended = function(){ end(true); };
            a.onerror = failed;
            limit = setTimeout(stop, WORD_MAX_MS);
            try{
              a.currentTime = 0;
              var p = a.play();
              if(p && p.catch) p.catch(failed);
            }catch(e){ failed(); }
          }, delayMs || 0);
        });
      }

      return { has: has, load: load, play: play, cancel: function(){ newClipRun(); } };
    }).catch(function(){
      setTimeout(function(){ wordAudioPromise = null; }, 5000);
      return null;
    });
    return wordAudioPromise;
  }


  /* ---------------- roster parsing (pure, testable) ----------------
     A class exists on the dashboard only once every student has signed in,
     which makes day one an empty roster and a teacher typing periods in
     by hand. A roster export fixes that, and the join is the ID number:
     students sign in as <student id>@seq.org, so the address is knowable
     in August and the uid is not.

     What comes out of a student information system is never the same
     twice — tabs one year and semicolons the next, "Perm ID" or "Local
     ID", one Name column or Last and First — so this reads what it is
     given rather than a format. What it will NOT do is guess an ID: a row
     without one is rejected and listed, because a guessed ID is a student
     matched to somebody else's record. */

  // The one identity rule on the site. Everything else joins through it.
  function emailForId(id){
    var s = String(id == null ? "" : id).trim().toLowerCase();
    return s ? s + "@seq.org" : "";
  }

  /* Header names as normHeader() leaves them: lowercase, and "#", "No."
     and "Num" after a word read as "number", so "Student ID #", "ID No."
     and "ID Number" arrive here as "student id number", "id number", "id
     number". A bare "#" stays "#": that is a row-number column, and taking
     it as the ID would match every student to the wrong account.
     A State ID (SSID) is a different number from the one students sign in
     with, and a School ID is usually the school's own code, so neither is
     here: a file with only those is told it has no ID column. */
  var ROSTER_HEADERS = {
    id:     ["id","student id","studentid","student number","perm id","permid",
             "local id","permanent id","sis id","sisid","number","id number",
             "student id number","studentid number","perm id number","perm number",
             "permanent id number","local id number","local number","sis id number",
             "sis number","stu id","stu id number","stu number","district id",
             "district id number"],
    name:   ["name","student","student name","full name"],
    last:   ["last name","last","surname"],
    first:  ["first name","first","given name"],
    // "Expression" is PowerSchool's name for the period column (3(A)).
    period: ["period","per","pd","section","class","block","expression"]
  };

  /* Which delimiter an export used, found the way the teachertools roster
     reader finds it: each of tab, comma, semicolon and pipe is scored over
     the first 25 non-blank lines by how consistently it splits them into
     the same number of cells (outside quotes). Sniffing the first line
     alone was fooled by a title line above the header ("Sequoia High
     School, Period 3"); one such line is outvoted by the thirty rows
     under it, and a title with no delimiter at all counts for nothing.
     A tie goes to tab, then comma: names pasted out of a spreadsheet have
     commas in them ("Ruiz, Ana"), and tabs in a CSV are rare. */
  function fieldCount(line, d){
    var n = 1, inQ = false, cellStart = true, i, ch;
    for(i=0;i<line.length;i++){
      ch = line.charAt(i);
      if(inQ){
        if(ch === '"'){ if(line.charAt(i+1) === '"') i++; else inQ = false; }
        continue;
      }
      if(ch === '"' && cellStart){ inQ = true; cellStart = false; continue; }
      if(ch === d){ n++; cellStart = true; continue; }
      if(ch !== " " && ch !== "\t") cellStart = false;
    }
    return n;
  }
  function bestDelimiter(text){
    var lines = String(text == null ? "" : text).replace(/\r\n?/g, "\n").split("\n")
      .filter(function(l){ return l.trim(); }).slice(0, 25);
    var best = ",", bestScore = 0;
    ["\t", ",", ";", "|"].forEach(function(d){
      var counts = {}, mode = 0, modeN = 0;
      lines.forEach(function(l){
        var c = fieldCount(l, d);
        if(c < 2) return;
        counts[c] = (counts[c] || 0) + 1;
        if(counts[c] > modeN || (counts[c] === modeN && c > mode)){ mode = c; modeN = counts[c]; }
      });
      var score = modeN * mode;
      if(score > bestScore){ best = d; bestScore = score; }
    });
    return best;
  }

  /* A whole file into rows of cells. Written as one pass rather than
     split("\n").map(split(delim)) because a quoted field may contain the
     delimiter, a newline, or a doubled quote, and all three turn up in
     real exports (a name like "O'Brien, Jr." does it on its own; Excel
     quotes a Notes cell that has a line break in it).

     A quote only opens a quoted field at the start of a cell; one in the
     middle (Ana "Annie" Ruiz, or a stray O"Brien) is just a character.
     A quote that is never closed used to swallow the rest of the file into
     one name. Now the line it opened on comes back as a row marked `bad`,
     with no cells, and reading starts again on the next line. That
     happens when the file ends inside the quote, or when the next line
     inside it is a whole row of its own (as many delimiters as the first
     row has): a real line break in a Notes cell isn't, and the next
     student's row after a stray quote is.

     Each row carries `line`, its line in the file, for the error list. */
  function parseDelimited(text, delim){
    var s = String(text == null ? "" : text).replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
    // Blank lines are not rows. A bad row is kept as it is.
    return readRows(s, delim)
      .filter(function(r){ return r.bad || r.some(function(c){ return String(c).trim(); }); })
      .map(function(r){
        if(r.bad) return r;
        var t = r.map(function(c){ return String(c).trim(); });
        t.line = r.line;
        return t;
      });
  }
  function readRows(s, delim){
    var rows = [], row = [], cell = "", inQ = false, i = 0, rowStart = 0, qAt = 0;
    var width = 0;   // cells in the widest early row: the header, as a rule
    // Line numbers, counted forward from the last one asked for.
    var cPos = 0, cLine = 1;
    function lineAt(pos){
      if(pos < cPos){ cPos = 0; cLine = 1; }
      for(; cPos < pos; cPos++) if(s.charAt(cPos) === "\n") cLine++;
      return cLine;
    }
    // The width is the widest of the first dozen rows with anything in
    // them, not the first: title lines ("Class Roster") above the header
    // are narrower than the table, and a width of 1 would make every
    // quoted line break look like a new row.
    var counted = 0;
    function push(r){
      r.line = lineAt(rowStart);
      if(counted < 12 && r.some(function(c){ return String(c).trim(); })){ counted++; if(r.length > width) width = r.length; }
      rows.push(r);
    }
    // Is `at` the end of a cell: spaces at most, then the delimiter, a
    // line break or the end of the file?
    function endsCell(at){
      while(at < s.length && (s.charAt(at) === " " || s.charAt(at) === "\t") && s.charAt(at) !== delim) at++;
      return at >= s.length || s.charAt(at) === delim || s.charAt(at) === "\n";
    }
    // Does the line starting at `at` look like a whole row of its own:
    // as many delimiters, outside quotes, as the first row has? A line
    // break inside a Notes cell ("Meds:\n2, daily") has fewer.
    function looksLikeRow(at){
      if(width < 2) return true;
      var n = 0, q = false, empty = true, j, c;
      for(j = at; j < s.length; j++){
        c = s.charAt(j);
        if(q){
          if(c === '"'){ if(s.charAt(j+1) === '"') j++; else q = false; }
          continue;
        }
        if(c === "\n") break;
        if(c === '"' && empty){ q = true; continue; }
        if(c === delim){ n++; empty = true; continue; }
        if(c !== " " && c !== "\t") empty = false;
      }
      return n >= width - 1;
    }
    // The row whose quote opened at qAt is bad: keep its first line as
    // text, and go on from the line after the one the quote opened on.
    function bad(){
      var nl = s.indexOf("\n", qAt);
      var end = nl === -1 ? s.length : nl;
      var r = [];
      r.bad = "quote";
      r.text = s.slice(rowStart, end).replace(/\n/g, " ").trim();
      push(r);
      row = []; cell = ""; inQ = false;
      i = rowStart = end + 1;
    }
    while(i < s.length){
      var ch = s.charAt(i);
      if(inQ){
        if(ch === '"'){
          if(s.charAt(i+1) === '"'){ cell += '"'; i += 2; continue; }
          // A quoted cell that ran over a line has to end cleanly: the
          // quote, then the delimiter or the end of the line. Anything
          // else means this quote was another cell's opening one, paired
          // up with a stray quote lines above (short rows that leave off
          // their empty cells don't look like whole rows, so that test
          // misses them).
          if(cell.indexOf("\n") !== -1 && !endsCell(i + 1)){ bad(); continue; }
          inQ = false; i++; continue;
        }
        if(ch === "\n" && looksLikeRow(i + 1)){ bad(); continue; }
        cell += ch; i++; continue;
      }
      if(ch === '"' && !cell.trim()){ cell = ""; inQ = true; qAt = i; i++; continue; }
      if(ch === delim){ row.push(cell); cell = ""; i++; continue; }
      if(ch === "\n"){ row.push(cell); push(row); row = []; cell = ""; i++; rowStart = i; continue; }
      cell += ch; i++;
    }
    if(inQ){
      // The file ended inside a quote. Go back and read on from the line
      // after the one it opened on.
      bad();
      return rowStart < s.length ? rows.concat(readRows(s.slice(rowStart), delim).map(function(r){
        r.line += lineAt(rowStart) - 1; return r;
      })) : rows;
    }
    row.push(cell);
    push(row);
    return rows;
  }

  // "LastName", "StudentID" and "student.lastName" are two words run
  // together, so they are split before the letters are lower-cased.
  function normHeader(s){
    return String(s || "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .toLowerCase()
      .replace(/([a-z0-9])\s*#/g, "$1 number ")
      .replace(/[_.:]/g, " ")
      .replace(/\s+/g, " ").trim()
      .replace(/ (no|num)$/, " number")
      .replace(/ number number$/, " number");
  }

  /* Which column is which. Header cells are walked left to right and the
     first one that names a column it hasn't found yet claims it, so a file
     with two columns of one kind uses the one that comes first rather than
     whichever the alias list happens to mention first. */
  /* Aliases that name the period only when nothing better turns up. An
     SIS export with "Student ID,Name,Class,Period" has Class holding
     "English 9 Intensive", and a first-match-wins scan claimed it as the
     period, turned it into "9", and ignored the real Period column —
     with a preview that looked entirely plausible. A weak claim is held
     until the whole header row has been read, so a strong alias later in
     the row can take the column off it. */
  /* The same holds for the ID, in three steps: "Number" or "District ID"
     is the ID only when nothing better is in the row, and a bare "ID" or
     "Stu#" gives way to Student ID, Student Number, Perm ID and the like. */
  var WEAK_HEADERS = {
    period: { section:1, "class":1, block:1 },
    id: { number:1, "district id":1, "district id number":1 }
  };
  function isWeak(k, h){ return !!(WEAK_HEADERS[k] && WEAK_HEADERS[k][h]); }
  var BARE_ID = { id:1, "stu number":1, "id number":1 };
  // How sure a header is that it names this column: 0, 1 or 2 (surest).
  function headerRank(k, h){ return isWeak(k, h) ? 0 : (k === "id" && has(BARE_ID, h)) ? 1 : 2; }

  function mapColumns(header){
    var out = {}, rank = {}, i, k, h, r;
    for(i=0;i<header.length;i++){
      h = normHeader(header[i]);
      for(k in ROSTER_HEADERS){
        if(!has(ROSTER_HEADERS, k)) continue;
        if(ROSTER_HEADERS[k].indexOf(h) === -1) continue;
        r = headerRank(k, h);
        // Take the column if the field is free, or if this header is surer
        // than the one holding it. Otherwise fall through to the next
        // field, as a first-match scan always did.
        if(has(out, k) && !(r > rank[k])) continue;
        out[k] = i; rank[k] = r;
        break;
      }
    }
    return out;
  }

  function looksLikeHeader(row){
    var found = mapColumns(row);
    // An ID and something else. One lone match is as likely to be a name
    // that happens to read like a header ("Class" is a surname).
    if(has(found, "id") && Object.keys(found).length > 1) return true;
    // Two known headers and not one number in the row is a header too,
    // just one whose ID column has a name we don't know. Read as a header
    // it gets one clear "no ID column" message, where read as data every
    // row came back "No ID number".
    return Object.keys(found).length > 1 && !row.some(function(c){ return /\d/.test(c); });
  }

  /* No header row is common enough to handle: a paste out of a
     spreadsheet's body, or an export with the header already stripped.
     The shapes are distinctive — the all-digits column is the ID, the one
     with spaces and letters is the name, a column of one- or two-digit
     values is the period. */
  // A student ID may be written "#828758" or "# 828758": one leading "#" is
  // dropped, so the value is read as 828758. Anything else is left alone.
  function stripHash(v){
    return String(v == null ? "" : v).trim().replace(/^#\s*(?=\d)/, "");
  }

  // A roster export may put a grade or seat number before the name
  // ("09 Angulo"): one leading 1-2 digit number and a space is dropped.
  function stripLead(v){
    return String(v == null ? "" : v).replace(/^\d{1,2}\s+(?=\S)/, "");
  }

  function guessColumns(rows){
    var width = 0;
    rows.forEach(function(r){ if(r.length > width) width = r.length; });
    var out = {}, c, i, vals;
    // An address says whose it is, so it is taken before any column of digits.
    for(c=0;c<width && !has(out, "id");c++) if(isAddressColumn(bodyValues(rows, c))) out.id = c;
    for(c=0;c<width;c++){
      if(c === out.id) continue;
      vals = [];
      for(i=0;i<rows.length;i++) if(!rows[i].bad && rows[i][c]) vals.push(rows[i][c]);
      if(!vals.length) continue;
      var allDigits = vals.every(function(v){ return /^\d+$/.test(stripHash(v)); });
      var shortS = vals.every(function(v){ return /^\d{1,2}$/.test(stripHash(v)); });
      var hashed = vals.some(function(v){ return /^\s*#/.test(v); });
      // "#3" is not a period and not an ID: a "#" value needs 4+ digits.
      var short = shortS && !hashed;
      if(shortS && hashed) allDigits = false;
      // A column whose every value is 9 to 12 is a grade (09, 10, 11), not
      // a period: with no header to say so, sending students to "Period
      // 10" classes would be a worse guess than leaving the period blank.
      if(short && vals.every(function(v){ var n = parseInt(v, 10); return n >= 9 && n <= 12; })) continue;
      var wordy = vals.every(function(v){ return /[A-Za-z]/.test(v) && v.length > 1; });
      if(allDigits && !short && !has(out, "id")) out.id = c;
      else if(short && !has(out, "period")) out.period = c;
      else if(wordy && !has(out, "name")) out.name = c;
      else if(allDigits && !has(out, "id")) out.id = c;
    }
    if(has(out, "name") && firstNameBeside(rows, out.name)){
      out.last = out.name;
      out.first = out.name + 1;
      delete out.name;
    }
    return out;
  }

  /* With no header, "500001,Ruiz,Ana,3" holds a surname and a first name in
     two columns, and taking the name column alone saved "Ruiz". The column
     after it is the first name when the name column isn't mostly full names
     already, and that next column is words, filled on most rows, and (from
     three values up) mostly different: a teacher's name, "Spanish" or a
     grade word repeats down a column. */
  function firstNameBeside(rows, c){
    var last = bodyValues(rows, c), first = bodyValues(rows, c + 1);
    if(first.length * 2 <= last.length) return false;
    if(!first.every(function(v){ return v.length > 1 && /[A-Za-z]/.test(v) && !/[\d@]/.test(v); })) return false;
    var full = last.filter(function(v){ return /[ ,]/.test(stripLead(v)); });
    if(full.length * 2 >= last.length) return false;
    var seen = {}, different = 0;
    first.forEach(function(v){
      var k = v.toLowerCase();
      if(!has(seen, k)){ seen[k] = true; different++; }
    });
    return first.length < 3 || different * 2 > first.length;
  }

  /* "Period 3", "P3", "Per. 3", "3rd", "1st Period", "Mod 3", " 03 " → "3";
     "2A", "Period 2b", "P1(A)" → "2A", "2B", "1A"; "1(A-E)" → "1", since a
     day range is every day. A value of that shape is a period, and 2A and
     2B stay two classes, which reading the first number made one.

     Anything else depends on the column. From a real Period column
     (`weak` false) the first number is still the period ("Period 1 - Room
     104" is 1), and a value with no digits keeps its own text, because a
     period called "A" is a real thing. From a Class, Section or Block
     column (`weak` true) it is a course title ("English 9 Intensive"),
     not period 9, and so it is no period at all: that row stays in the
     class it is already in, and the preview shows it. */
  var PERIOD_SHAPE = new RegExp("^(?:period|per|prd|pd|p|mod|block|blk)?[\\s.#:-]*0*(\\d{1,2})" +
    "(?:st|nd|rd|th)?(?:\\s*(?:period|per|prd|pd))?" +
    "\\s*(?:([a-z])|\\(([a-z])\\))?(?:\\s*\\([a-z]\\s*[-,][a-z ,-]*\\))?$", "i");
  function normalizePeriod(v, weak){
    var s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
    if(!s) return "";
    var m = PERIOD_SHAPE.exec(s);
    if(m){
      var letter = m[2] || m[3] || "";
      return String(parseInt(m[1], 10)) + letter.toUpperCase();
    }
    if(weak) return /^[a-z]{1,2}$/i.test(s) ? s : "";
    var n = /\d+/.exec(s);
    return n ? String(parseInt(n[0], 10)) : s;
  }

  function clip(t){ return t.length > 40 ? t.slice(0, 40) + "…" : t; }

  /* A comma file with an unquoted "Last, First" name ("828758,Angulo,
     Maria") has one cell too many, and everything after the name would
     read one column to the right. When a row is exactly one cell wider
     than the header (empty cells at the end don't count), the extra cell
     is the word right after the name column's, and it is a word and not a
     number, the two are joined back into "Angulo, Maria". Any other
     wider row can't be read with confidence, so it is left out with a
     message rather than saved under half a name. Returns the row to read,
     or null. */
  function trimmedLength(r){
    var n = r.length;
    while(n > 0 && !String(r[n - 1] == null ? "" : r[n - 1]).trim()) n--;
    return n;
  }
  function joinSplitName(r, head, cols){
    var rw = trimmedLength(r), hw = trimmedLength(head);
    if(rw <= hw) return r;
    if(rw !== hw + 1 || !has(cols, "name")) return null;
    var n = cols.name, a = String(r[n] == null ? "" : r[n]).trim(), b = String(r[n + 1] == null ? "" : r[n + 1]).trim();
    if(!a || !b || !/[A-Za-z\u00C0-\u024F]/.test(b) || /\d|@/.test(b)) return null;
    var out = r.slice(0, n).concat([a + ", " + b], r.slice(n + 2));
    out.line = r.line;
    return out;
  }

  /* Bytes of a roster file as text. Excel's "CSV (Comma delimited)" is
     Windows-1252 with no BOM, and reading it as UTF-8 turned "José" into
     "Jos\ufffd", which was then saved as the student's name. So UTF-8 is
     tried strictly first, and any byte string that isn't valid UTF-8 is
     read as Windows-1252. A UTF-16 file (Excel's "Unicode Text") is told
     by its BOM. A UTF-8 BOM is dropped. */
  function decodeRosterBytes(buf){
    var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if(b.length >= 2 && b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder("utf-16le").decode(b.subarray(2));
    if(b.length >= 2 && b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder("utf-16be").decode(b.subarray(2));
    var t;
    try{ t = new TextDecoder("utf-8", { fatal: true }).decode(b); }
    catch(err){ t = new TextDecoder("windows-1252").decode(b); }
    return t.replace(/^\ufeff/, "");
  }

  function cellAt(row, cols, key){
    return has(cols, key) && row[cols[key]] !== undefined ? String(row[cols[key]]).trim() : "";
  }

  /* ---- reading columns by what is in them ----
     A header row whose ID or name column has a name the alias list doesn't
     know ("Pupil Number", "Learner") used to fail. The columns are now also
     read by shape, but never loosely: an ID is a student matched to a
     sign-in, so a column is taken as the ID only when every value in it is
     all digits, at least four long and different from every other, and its
     header isn't something that is a number but not this one (a phone, a
     zip, a state ID, a grade, a room). A column of
     <digits>@seq.org addresses is the same ID, read out of the address.
     When two columns pass, a header that sounds like an ID decides; when
     that doesn't, nothing is picked and the teacher is asked. Names are
     only ever a display label, so they are read more freely. */
  var HDR_EDGE = "(?:^|[^a-z])", HDR_END = "(?:[^a-z]|$)";
  function hdrWords(list){ return new RegExp(HDR_EDGE + "(?:" + list + ")" + HDR_END); }
  // Numbers that are not the sign-in ID.
  var ID_EXCLUDED = hdrWords("state|school|phone|tel|telephone|zip|zipcode|grade|gr|birth\\w*|dob|date|year|room|teacher|course|row|line|seq|index|rank|count");
  var ID_HINT = hdrWords("id|ids|perm|permanent|number|num|no|stu|student|sis|local|pupil");
  // Not a student's name, whatever is in the column.
  var NAME_EXCLUDED = hdrWords("state|school|phone|tel|telephone|zip|zipcode|grade|gr|birth\\w*|dob|date|year|room|teacher|" +
    "course|class|section|gender|sex|email|mail|counselor|counsellor|advisor|adviser|ell|status|program|ethnicity|race|" +
    "language|iep|homeroom|house|address|city|parent|guardian|contact|notes?|comments?|subject|dept|department|level|" +
    "user|login|district|middle|site|" +
    "cohort|track|team|lunch|bus|locker|id|ids|perm|number|period|per|pd|hour|block");
  var NAME_HINT = hdrWords("name|learner|pupil|student");
  var LAST_WORD = hdrWords("last|surname|family");
  var FIRST_WORD = hdrWords("first|given|forename");
  var PERIOD_HINT = hdrWords("hour|per|period|pd|prd");
  var SEQ_EMAIL = /^\d+@seq\.org$/i;
  var ANY_SEQ = /^[^@\s]+@seq\.org$/i;
  /* A column of school addresses: every value one, at least half of them
     <ID>@seq.org. The others are a teacher's, and are left out one by one. */
  function isAddressColumn(vals){
    return vals.length > 0 && vals.every(function(v){ return ANY_SEQ.test(v); }) &&
      vals.filter(function(v){ return SEQ_EMAIL.test(v); }).length * 2 >= vals.length;
  }

  function bodyValues(body, c){
    var vals = [];
    body.forEach(function(r){
      if(r.bad || r[c] === undefined) return;
      var v = String(r[c]).trim();
      if(v) vals.push(v);
    });
    return vals;
  }
  function rowWidth(head, body){
    var w = head.length;
    body.forEach(function(r){ if(r.length > w) w = r.length; });
    return w;
  }

  /* Columns that could be the ID, left to right: { col, email, hint, ids }.
     `claimed` is the columns a known header has already taken. */
  function idCandidates(head, body, claimed){
    var out = [], width = rowWidth(head, body), c, h, vals, email, ids, seen, i;
    for(c=0;c<width;c++){
      if(claimed[c]) continue;
      h = normHeader(head[c]);
      if(h && (ID_EXCLUDED.test(h) || /^(no|num)$/.test(h))) continue;
      vals = bodyValues(body, c);
      if(!vals.length) continue;
      email = isAddressColumn(vals);
      if(!email && !vals.every(function(v){ return /^\d{4,}$/.test(stripHash(v)); })) continue;
      ids = vals.map(function(v){ return email ? v.replace(/@seq\.org$/i, "") : stripHash(v); });
      seen = {};
      for(i=0;i<ids.length;i++){ if(has(seen, ids[i])) break; seen[ids[i]] = true; }
      if(i < ids.length) continue;
      out.push({ col: c, email: email, hint: ID_HINT.test(h) || h === "#", ids: ids.join(",") });
    }
    return out;
  }

  /* One column to take as the ID, or null, or (when it can't tell) the
     candidates it was choosing between. */
  function pickId(cands){
    var hinted, kept = [];
    // An ID column and an email column holding the same IDs are one
    // answer; the one with an ID-sounding header, or else the plain digits,
    // stands for both.
    function worth(c){ return (c.hint ? 2 : 0) + (c.email ? 0 : 1); }
    cands.forEach(function(c){
      for(var i=0;i<kept.length;i++){
        if(kept[i].ids !== c.ids) continue;
        if(worth(c) > worth(kept[i])) kept[i] = c;
        return;
      }
      kept.push(c);
    });
    if(kept.length <= 1) return { pick: kept[0] || null };
    hinted = kept.filter(function(c){ return c.hint; });
    if(hinted.length === 1) return { pick: hinted[0] };
    return { pick: null, ambiguous: hinted.length > 1 ? hinted : kept };
  }

  // Is row 0 a label row, though no alias in it is known? It is when the
  // body has an ID-shaped column whose row-0 cell is a word, or when row 0
  // has no number-only cell and most rows after it do.
  function headerByShape(rows){
    var head = rows[0], body = rows.slice(1).filter(function(r){ return !r.bad; });
    if(!body.length || !head.some(function(c){ return String(c).trim(); })) return false;
    var cands = idCandidates(head, body, {});
    if(cands.some(function(c){
      var t = String(head[c.col] == null ? "" : head[c.col]).trim();
      return t && /[A-Za-z]/.test(t) && !/\d/.test(t) && !ANY_SEQ.test(t);
    })) return true;
    function digits(c){ return /^\d+$/.test(stripHash(c)); }
    if(body.length < 2 || head.some(digits)) return false;
    return body.filter(function(r){ return r.some(digits); }).length * 2 > body.length;
  }

  // The leftmost unclaimed column that reads like names, preferring one
  // whose header says name, then one whose values have a space or comma.
  function nameByShape(head, body, claimed){
    var best = -1, bestScore = -1, width = rowWidth(head, body), c, h, vals, score;
    for(c=0;c<width;c++){
      if(claimed[c]) continue;
      h = normHeader(head[c]);
      if(h && NAME_EXCLUDED.test(h)) continue;
      vals = bodyValues(body, c);
      if(!vals.length) continue;
      if(!vals.every(function(v){
        v = stripLead(v);
        return v.length > 1 && /[A-Za-z\u00C0-\u024F]/.test(v) && !/\d/.test(v) && !/@/.test(v);
      })) continue;
      score = (NAME_HINT.test(h) ? 2 : 0) +
        (vals.filter(function(v){ return /[ ,]/.test(v); }).length * 2 >= vals.length ? 1 : 0);
      if(score > bestScore){ best = c; bestScore = score; }
    }
    return best;
  }

  /* With a header row: whatever mapColumns left unfound is looked for in
     the headers' wording, then in the body. Fills `cols` and `guessed`
     (field -> header text, for what was found by content). Returns
     { email } when the ID column holds @seq.org addresses, or { error }. */
  function fillColumns(head, body, cols, guessed){
    var claimed = {}, info = {}, k, i, h, r;
    for(k in cols) if(has(cols, k)) claimed[cols[k]] = true;
    function label(c){ var t = String(head[c] == null ? "" : head[c]).trim(); return t || "column " + (c + 1); }
    function take(field, c, byShape){
      cols[field] = c; claimed[c] = true;
      if(byShape) guessed[field] = label(c);
    }

    if(!has(cols, "id")){
      r = pickId(idCandidates(head, body, claimed));
      if(r.pick){ take("id", r.pick.col, true); info.email = r.pick.email; }
      else if(r.ambiguous){
        info.error = "More than one column could be the student ID: " +
          r.ambiguous.map(function(c){ return "“" + label(c.col) + "”"; }).join(" and ") +
          ". Name the right one Student ID and import again.";
        return info;
      }
    }
    // "Student Last Name", "Legal First Name", "Class Period", "Hour".
    for(i=0;i<head.length;i++){
      h = normHeader(head[i]);
      if(claimed[i] || !h) continue;
      if(/(?:^|[^a-z])name(?:[^a-z]|$)/.test(h)){
        if(NAME_EXCLUDED.test(h)) continue;
        if(LAST_WORD.test(h)){ if(!has(cols, "last")) take("last", i); }
        else if(FIRST_WORD.test(h)){ if(!has(cols, "first")) take("first", i); }
        else if(!has(cols, "name") && !has(cols, "last") && !has(cols, "first")) take("name", i);
      } else if(!has(cols, "period") && PERIOD_HINT.test(h) && !hdrWords("teacher|room").test(h)){
        take("period", i);
      }
    }
    if(!has(cols, "name") && !has(cols, "last") && !has(cols, "first")){
      i = nameByShape(head, body, claimed);
      if(i >= 0) take("name", i, true);
    }
    return info;
  }

  /* Other columns headed as an ID whose digits are not the ones in the
     column taken. A file with two of these holds two different numbers,
     and only one of them signs a student in. */
  function otherIdColumns(head, body, col){
    var out = [], i;
    function digits(r, c){
      var v = stripHash(r[c]).replace(/\s+/g, "").replace(/@seq\.org$/i, "");
      return /^\d+$/.test(v) ? v : "";
    }
    for(i=0;i<head.length;i++){
      var h = normHeader(head[i]);
      if(i === col || ROSTER_HEADERS.id.indexOf(h) === -1) continue;
      if(body.some(function(r){
        if(r.bad) return false;
        var a = digits(r, col), b = digits(r, i);
        return a && b && a !== b;
      })) out.push({ col: i, rank: headerRank("id", h) });
    }
    return out;
  }

  /* ---- title lines, repeated headers and footers ----
     A printed or exported roster is not only a table: "Class Roster",
     "Teacher: Smith", "Period 3" and a school name sit above the header,
     and page 2 of an export repeats the header and ends in "Total
     students: 28". Ported from the teachertools roster reader (its JUNK
     test and findHeader), and as careful as it about the one thing that
     matters here: a row with an ID-shaped value in it is a student, so it
     is never skipped silently, whatever the rest of the row says. */
  var ROSTER_JUNK = new RegExp("^(?:page\\s+\\d|class\\s+roster|students?\\s*(?::|$)|student\\s+(?:name|id)|" +
    "(?:printed|report|total|roster|teacher|instructor|school|term|date|period|grade)" +
    "(?![A-Za-z\\u00C0-\\u024F'\u2019-])(?!\\s*,\\s*[A-Za-z\\u00C0-\\u024F]))", "i");
  function nonEmptyCount(r){
    var n = 0;
    for(var i=0;i<r.length;i++) if(String(r[i]).trim()) n++;
    return n;
  }
  // A cell that is plainly a student ID: four or more digits (after one
  // "#"), or a <digits>@seq.org address.
  function hasIdShape(r){
    return r.some(function(c){
      c = String(c == null ? "" : c).trim();
      return /^\d{4,}$/.test(stripHash(c).replace(/\s+/g, "")) || SEQ_EMAIL.test(c);
    });
  }
  function firstCell(r){
    for(var i=0;i<r.length;i++){ var t = String(r[i]).trim(); if(t) return t; }
    return "";
  }
  // The header again (page 2), or a title / footer line, with no ID in it.
  function isNoiseRow(r, head){
    if(r.bad || hasIdShape(r) || ANY_SEQ.test(firstCell(r))) return false;
    if(head){
      var a = r.map(normHeader).filter(Boolean).join("|"), b = head.map(normHeader).filter(Boolean).join("|");
      if(a && a === b) return true;
      if(looksLikeHeader(r)) return true;
    }
    return ROSTER_JUNK.test(firstCell(r));
  }

  /* Which row is the header: its index in `rows`, or -1 for none. Looked
     for in the first twelve rows that aren't bad. The first one
     looksLikeHeader accepts wins. Failing that, the shape test
     (headerByShape: an ID-shaped column under a word) is tried from each
     of them in turn, but a row is only taken as a header that way when it
     is as full as any row under it (a title line has fewer cells than the
     table) and no row above it has an ID-shaped value (so a student is
     never skipped as a "title"). Last of all, the old test on row 0. */
  function findHeaderRow(rows){
    var idx = [], i, j;
    for(i=0;i<rows.length && idx.length<12;i++) if(!rows[i].bad) idx.push(i);
    for(i=0;i<idx.length;i++) if(looksLikeHeader(rows[idx[i]])) return idx[i];
    for(i=0;i<idx.length;i++){
      var k = idx[i], most = 0, above = false, below = rows.slice(k + 1, k + 41);
      for(j=0;j<i;j++) if(hasIdShape(rows[idx[j]])) above = true;
      if(above) break;
      below.forEach(function(r){ if(!r.bad && nonEmptyCount(r) > most) most = nonEmptyCount(r); });
      if(nonEmptyCount(rows[k]) < most) continue;
      if(headerByShape(rows.slice(k))) return k;
    }
    return !rows[0].bad && headerByShape(rows) ? 0 : -1;
  }

  /* parseRoster(text) -> { rows, errors, columns, hadHeader, guessed }
     `idFrom` and `idNot` are set when two ID columns disagreed: the header
     taken, and the ones passed over.
     `guessed` says which of id / name / period came from what was in the
     column rather than from its header: { id: "Pupil Number" }, or
     { id: "column 1" } when there was no header row. With no header row a
     surname and first name in two columns come back as last and first.
     ID, name and period. Which lists a student gets is chosen on the
     dashboard, not in the export. Lines above the header, a header
     repeated further down, and "Page 2" / "Total students" lines are
     skipped without a word; every error line is a line in the file. */
  function parseRoster(text){
    var raw = String(text == null ? "" : text).replace(/^\ufeff/, "");
    var delim = bestDelimiter(raw);
    var rows = parseDelimited(raw, delim);
    var out = { rows: [], errors: [], columns: {}, hadHeader: false, guessed: {}, delimiter: delim };
    if(!rows.length) return out;

    if(rows[0].bad){
      out.errors.push({ line: rows[0].line, name: clip(rows[0].text),
        message: "The first line has a quote mark (\") that is never closed. Fix it and import again." });
      return out;
    }

    var body, cols, idEmail = false, head = null, h = findHeaderRow(rows);
    if(h >= 0){
      head = rows[h];
      out.hadHeader = true;
      cols = mapColumns(head);
      body = rows.slice(h + 1).filter(function(r){ return !isNoiseRow(r, head); });
      var filled = fillColumns(head, body, cols, out.guessed);
      if(filled.error){
        out.columns = cols;
        out.errors.push({ line: head.line, message: filled.error });
        return out;
      }
      idEmail = !!filled.email;
    } else {
      body = rows.filter(function(r){ return !isNoiseRow(r, null); });
      cols = guessColumns(body);
      Object.keys(cols).forEach(function(k){ out.guessed[k] = "column " + (cols[k] + 1); });
      idEmail = has(cols, "id") && body.some(function(r){ return ANY_SEQ.test(cellAt(r, cols, "id")); });
    }
    out.columns = cols;

    if(out.hadHeader && has(cols, "id") && !has(out.guessed, "id")){
      var named = function(c){ return "“" + String(head[c]).trim() + "”"; };
      // Rows as they will be read: a comma name shifts the cells after it.
      var read = delim !== "," ? body : body.map(function(r){ return r.bad ? r : joinSplitName(r, head, cols); }).filter(Boolean);
      var others = otherIdColumns(head, read, cols.id);
      var equals = others.filter(function(o){ return o.rank === 2; });
      if(equals.length && headerRank("id", normHeader(head[cols.id])) === 2){
        out.errors.push({ line: head.line, message: "More than one column could be the student ID: " +
          [cols.id].concat(equals.map(function(o){ return o.col; })).map(named).join(" and ") +
          ". Delete the wrong one and import again." });
        return out;
      }
      if(others.length){
        out.idFrom = String(head[cols.id]).trim();
        out.idNot = others.map(function(o){ return String(head[o.col]).trim(); });
      }
    }

    if(!has(cols, "id") && !(has(cols, "last") || has(cols, "name"))){
      out.errors.push({ line: 1, message: "Couldn't find an ID column or a name column. Check the header row." });
      return out;
    }
    if(out.hadHeader && !has(cols, "id")){
      out.errors.push({ line: head.line, message: "Couldn't find the student ID column, the number students sign in with. Name that column Student ID." });
      return out;
    }
    // A period read out of a Class, Section or Block column.
    var weakPeriod = out.hadHeader && has(cols, "period") && isWeak("period", normHeader(head[cols.period]));

    var seen = {};
    body.forEach(function(r){
      var line = r.line;
      if(r.bad){
        out.errors.push({ line: line, name: clip(r.text),
          message: "A quote mark (\") on this line is never closed. Fix it and import again." });
        return;
      }
      if(delim === "," && out.hadHeader){
        var fixed = joinSplitName(r, head, cols);
        if(!fixed){
          out.errors.push({ line: line, name: clip(cellAt(r, cols, "name")),
            message: "This row has more cells than the header. If a name has a comma in it, put the name in quotes." });
          return;
        }
        r = fixed;
      }
      var id = stripHash(cellAt(r, cols, "id")).replace(/\s+/g, "");
      if(idEmail && ANY_SEQ.test(id) && !SEQ_EMAIL.test(id)){
        out.errors.push({ line: line, name: clip(cellAt(r, cols, "name")), message: "Not a student address: " + clip(id) });
        return;
      }
      if(idEmail) id = id.replace(/@seq\.org$/i, "");
      var name = stripLead(cellAt(r, cols, "name"));
      if(!name && (has(cols, "last") || has(cols, "first"))){
        // "Last, First" columns are the other common shape. Printed the
        // way a person says it, because this ends up on screen.
        // The lead number is dropped from each part: "09 Angulo" is the last name here.
        name = [stripLead(cellAt(r, cols, "first")), stripLead(cellAt(r, cols, "last"))].filter(Boolean).join(" ");
      }
      if(!id){ out.errors.push({ line: line, name: name, message: "No ID number" }); return; }
      if(!/^\d+$/.test(id)){ out.errors.push({ line: line, name: name, message: "ID isn't a number: " + id }); return; }
      if(has(seen, id)){ out.errors.push({ line: line, name: name, message: "Duplicate ID: " + id }); return; }
      seen[id] = true;

      out.rows.push({
        id: id,
        name: name,
        email: emailForId(id),
        period: normalizePeriod(cellAt(r, cols, "period"), weakPeriod),
        line: line
      });
    });
    return out;
  }

  /* A sheet's rows (an array of arrays of cell text, the way an .xlsx
     reads out) as tab-separated text for parseRoster. A cell with a tab, a
     quote or a line break in it is quoted CSV-style, so it stays one cell.
     An empty row stays an empty line, which parseRoster ignores but still
     counts, so an error's "line" is the sheet's row number. */
  function tableToText(rows){
    return (rows || []).map(function(r){
      return (r || []).map(function(c){
        var t = c == null ? "" : String(c);
        return /[\t"\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
      }).join("\t");
    }).join("\n");
  }

  /* ---------------- comeback deck (pure, testable) ----------------
     Missed words don't vanish when the round ends — they're kept per game
     page so the next session can start with the words that are actually
     hard for this student. A word leaves the deck the moment it comes back
     right on the FIRST try, which is the whole pedagogy: the deck holds only
     what isn't mastered yet, so it shrinks as the student improves instead
     of growing into a punishment list.

     Store shape:  { v:1, words: { soft: {n:3, t:1717000000000}, … } }
       n — how many rounds the word has been missed in (drives priority)
       t — when it was last missed (breaks ties toward fresher trouble)

     Everything here is pure — a store goes in, a new store comes out — so
     localStorage only ever appears inside comebackStore() below. */
  var COMEBACK_VERSION = 1;
  var COMEBACK_CAP = 15;    // a warm-up, not a second full round

  // localStorage is shared, hand-editable and outlives any change to this
  // file, so whatever comes back out is treated as untrusted input: anything
  // that isn't an entry with a real positive miss count is dropped. A
  // corrupted deck should cost a student their review list, never the game.
  function sanitizeComeback(raw){
    var out = { v: COMEBACK_VERSION, words: {} };
    if(!raw || typeof raw !== "object" || !raw.words || typeof raw.words !== "object") return out;
    for(var w in raw.words){
      if(!has(raw.words, w) || !w) continue;
      var e = raw.words[w];
      if(!e || typeof e !== "object") continue;
      var n = Math.floor(Number(e.n)), t = Number(e.t);
      if(!isFinite(n) || n < 1) continue;
      out.words[w] = { n: n, t: (isFinite(t) && t > 0) ? t : 0 };
    }
    return out;
  }

  // Fold one round's missed words into the store. `at` is passed in rather
  // than read from Date.now() in here so the tie-breaking is testable. A
  // word repeated in one round's misses still only counts once — n counts
  // rounds gone wrong, not individual wrong tries.
  function comebackMerge(store, words, at){
    var out = sanitizeComeback(store), seen = {};
    if(!words) return out;
    for(var i=0;i<words.length;i++){
      var w = words[i];
      if(typeof w !== "string" || !w || has(seen, w)) continue;
      seen[w] = 1;
      out.words[w] = { n: (has(out.words, w) ? out.words[w].n : 0) + 1, t: at };
    }
    return out;
  }

  // A word earns its way out by coming back right on the first try. Getting
  // it on the second try doesn't count — that's still the stumble the deck
  // exists to catch.
  function comebackMastered(store, word){
    var out = sanitizeComeback(store);
    if(typeof word === "string" && has(out.words, word)) delete out.words[word];
    return out;
  }

  // Most-missed first, so a capped deck keeps the words that keep going
  // wrong rather than an arbitrary slice. Ties go to the most recently
  // missed word, then alphabetically — the last step is arbitrary but makes
  // the deck stable instead of following whatever order the object's keys
  // happen to come back in. The sort decides *which* words make the cap;
  // Shuffle may still reorder them within the round, which is fine.
  function comebackDeck(store, cap){
    var s = sanitizeComeback(store), list = [], w;
    for(w in s.words){ if(has(s.words, w)) list.push(w); }
    list.sort(function(a, b){
      if(s.words[b].n !== s.words[a].n) return s.words[b].n - s.words[a].n;
      if(s.words[b].t !== s.words[a].t) return s.words[b].t - s.words[a].t;
      return a < b ? -1 : (a > b ? 1 : 0);
    });
    if(typeof cap !== "number" || !isFinite(cap) || cap < 0) cap = COMEBACK_CAP;
    return list.slice(0, cap);
  }

  // The one place localStorage is touched. Keyed per game page, so each game
  // keeps its own deck and a deck can never be read by a game with a
  // different word list. Storage being unavailable (a locked-down profile,
  // private browsing) costs the review list and nothing else.
  function comebackStore(key){
    return {
      read: function(){
        try{ return sanitizeComeback(JSON.parse(localStorage.getItem(key))); }
        catch(e){ return sanitizeComeback(null); }
      },
      write: function(store){
        /* Teacher view (and a preview) saves nothing, this pile included:
           the teacher's pile is the test student's. See store.js. */
        if(window.EIStore && typeof window.EIStore.savesNothing === "function" && window.EIStore.savesNothing()) return;
        try{ localStorage.setItem(key, JSON.stringify(store)); }catch(e){}
      }
    };
  }

  /* One round's writes to the deck. It is written as the round goes, not
     only at the end: a student who presses Home at the bell never reaches
     the end screen, and lost the round's missed words.

     The stored deck is read once, when the round starts, and every save is
     worked out from that copy: (base minus mastered) plus missed. So a
     save after every answer is safe to repeat, and n still counts rounds,
     not saves. Not on pagehide or unload instead: a write made while the
     page is going away could land after sign-out has cleared the computer
     for the next student. */
  function comebackRound(store){
    var base = store.read();
    return {
      save: function(mastered, missed, at){
        if(!mastered.length && !missed.length) return;
        var out = base;
        // Removals first, then misses: a word in both stays in the deck.
        mastered.forEach(function(w){ out = comebackMastered(out, w); });
        store.write(comebackMerge(out, missed, at));
      }
    };
  }

  /* ---------------- voice ----------------
     Which voice the synthesiser speaks with, picked once and re-picked when
     Chrome finishes loading its list. The speaker (above) reads it. */
  var voice = null;

  // macOS/iOS ship joke voices (Albert croaks, Zarvox is a robot, Bahh is a
  // sheep) in the same en-US list as the real ones. "First local en-US voice"
  // used to be the fallback, and alphabetically that's Albert — so on Safari
  // a game could sound like a frog. Never pick these, even as a last resort;
  // a word-only fallback beats an unintelligible voice.
  var NOVELTY = /Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Deranged|Eddy|Flo|Good News|Grandma|Grandpa|Hysterical|Jester|Junior|Kathy|Organ|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox|Fred/;

  function pickVoice(){
    if(!window.speechSynthesis) return;
    var all = window.speechSynthesis.getVoices() || [];
    var en = all.filter(function(v){
      return /^en/i.test(v.lang) && !NOVELTY.test(v.name);
    });
    if(!en.length) return;   // list not loaded yet; voiceschanged will retry
    function find(test){
      for(var i=0;i<en.length;i++){ if(test(en[i])) return en[i]; }
      return null;
    }
    voice =
      find(function(v){ return v.lang === "en-US" && /Google/.test(v.name); }) ||
      find(function(v){ return /Natural|Online/.test(v.name); }) ||
      find(function(v){ return /Samantha|Ava|Allison|Alex/.test(v.name); }) ||
      find(function(v){ return v.lang === "en-US" && v.localService; }) ||
      find(function(v){ return v.lang === "en-US"; }) ||
      en[0];
  }
  pickVoice();
  if(window.speechSynthesis) window.speechSynthesis.onvoiceschanged = pickVoice;

  function currentVoice(){ return voice; }

  /* ---------------- sounds ----------------
     The four feedback blips, identical across the games so right and wrong
     sound the same wherever a student hears them. `onPlay` is called with
     how long the sound will run, in ms, before it plays: blend-game.js uses
     it to hold the microphone open so the game never transcribes its own
     beep. Nothing else needs it. */
  function sounds(opts){
    opts = opts || {};
    var onPlay = typeof opts.onPlay === "function" ? opts.onPlay : null;
    var actx = null;
    function beep(freqs, dur){
      if(onPlay) onPlay(((freqs.length - 1) * dur * 0.7 + dur) * 1000);
      try{
        if(!actx){ var C = window.AudioContext || window.webkitAudioContext; if(!C) return; actx = new C(); }
        if(actx.state === "suspended") actx.resume();
        freqs.forEach(function(f,i){
          var o = actx.createOscillator(), g = actx.createGain();
          o.type = "triangle"; o.frequency.value = f;
          var t = actx.currentTime + i * (dur*0.7);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(0.22, t + 0.02);
          g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          o.connect(g); g.connect(actx.destination);
          o.start(t); o.stop(t + dur + 0.02);
        });
      }catch(e){}
    }
    return {
      beep:  beep,
      good:  function(){ beep([660,880,1180],0.16); },
      bad:   function(){ beep([300,200],0.20); },
      win:   function(){ beep([660,880,1180,1560],0.18); },
      combo: function(){ beep([660,990,1320,1760],0.14); },   // milestone fanfare
      click: function(){ beep([440],0.06); }
    };
  }

  /* ---------------- confetti ---------------- */
  var CONFETTI_COLORS = ["#ffc94d","#3ddc97","#ff6b6b","#7dd3fc","#c084fc"];
  function confettiBurst(container, count){
    if(!container) return;
    for(var i=0;i<count;i++){
      var s = document.createElement("span");
      s.className = "confetti-piece";
      s.style.left = Math.random()*100 + "%";
      s.style.background = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      s.style.animationDelay = (Math.random()*0.3) + "s";
      s.style.setProperty("--r", Math.floor(Math.random()*360) + "deg");
      container.appendChild(s);
      (function(el){ setTimeout(function(){ el.remove(); }, 1700); })(s);
    }
  }

  /* ---------------- the score pop-up ---------------- */
  function popup(el, txt, color, big){
    if(!el) return;
    el.textContent = txt;
    el.style.color = color;
    el.classList.toggle("big", !!big);
    el.classList.toggle("miss", txt === "✗");   // a corner of the card, never over a button or the prompt
    el.classList.remove("go"); void el.offsetWidth; el.classList.add("go");
    /* Clears itself. The animation is what normally hides it, but under
       prefers-reduced-motion there is no animation and "go" would just
       leave the last score sitting over the next word. */
    if(el._popupTimer) clearTimeout(el._popupTimer);
    el._popupTimer = setTimeout(function(){
      el._popupTimer = null;
      el.classList.remove("go");
      el.textContent = "";
    }, big ? 1500 : 1000);   // just past the 1.4s / 1s animations
  }

  /* ---------------- progress track ----------------
     One calm look in every game: a thin rail, a fill in the accent colour
     that grows as the round goes, and a small round marker on its leading
     edge. It used to be a themed graphic — a car racing to a flag, a
     ninja running a laser corridor — and a ninth grader on a Chromebook
     read that as a game for small children. All of the look is in
     blend-game.css (.track*); this supplies the markup and the arithmetic.

     The fill grows by width alone (the marker is its ::after), and the
     whole thing is aria-hidden: the "Word 3/10" tile beside it is what a
     screen reader gets, so nothing is lost by hiding the drawing.

     progress() takes no theme now. The engines used to pass "race" or
     "maze" (and a `theme` in word-lists.js); both are gone. */
  function progress(){
    function markup(){
      return '<div class="track" aria-hidden="true">' +
               '<div class="track-rail"><i class="track-fill" id="uiTrackFill"></i></div>' +
             '</div>';
    }
    function update(pct){
      var fill = document.getElementById("uiTrackFill");
      if(!fill) return;
      var p = Math.max(0, Math.min(100, Number(pct) || 0));
      fill.style.width = p + "%";
    }
    return { markup: markup, update: update };
  }

  /* ---------------- line icons ----------------
     icons.js (Lucide, ISC) draws them; this is the way the engines ask,
     so a page that doesn't load icons.js shows no icon rather than
     throwing. The label beside an icon always says the same thing in words. */
  function icon(name, cls){
    return window.EIIcons ? window.EIIcons.svg(name, cls) : "";
  }

  /* Where the page's own Home link goes, for the end screen's "Back to my
     games". Read off the link rather than written again, so whatever the
     link carries (a preview, say) goes along with it. */
  function homeHref(){
    var a = document.querySelector("a.home");
    return (a && a.getAttribute("href")) || "index.html";
  }

  /* One press of Skip is one skip. The second click of a double click, and
     the click a held Enter repeats, skipped the next word too, and saved it
     as a miss though nobody had seen it. Call this BEFORE the engine's own
     click listener on the button, so it can keep the extra click from it. A
     single click (detail 1) and a script's or a key's (detail 0) go through. */
  function onePress(btn){
    btn.addEventListener("click", function(e){
      if(e.detail > 1) e.stopImmediatePropagation();
    });
    btn.addEventListener("keydown", function(e){
      if(e.repeat && e.key === "Enter") e.preventDefault();
    });
  }

  /* ---------------- style injection ----------------
     An engine's own CSS ships inside it rather than as another stylesheet,
     so a game page stays two <link>s however many engines exist, and so an
     engine can never be loaded without its styles. */
  function injectStyle(id, css){
    if(document.getElementById(id)) return;
    var el = document.createElement("style");
    el.id = id;
    el.textContent = css;
    document.head.appendChild(el);
  }

  /* Where a game keeps its missed-word pile. It is the student's, not the
     Chromebook's: keyed by who is signed in, so the next student at the
     same computer is not handed it. With nobody signed in (tests.html) it
     is keyed by the list alone. */
  function comebackKey(kind, listId){
    var who = window.EIAuth && window.EIAuth.uid && window.EIAuth.uid();
    return kind + "Comeback:" + (who ? who + ":" : "") + listId;
  }

  /* The page's Home link gets its house icon here, so it is not repeated in
     twenty pages' HTML. The link reads "Home" with or without it. */
  (function(){
    var a = document.querySelector && document.querySelector("a.home");
    if(a && !a.querySelector(".ei-icon")) a.insertAdjacentHTML("afterbegin", icon("house", "ei-icon-solo"));
  })();

  return {
    comboMultiplier: comboMultiplier,
    pointsFor: pointsFor,
    timedMs: timedMs,
    MAX_FLIP_MS: MAX_FLIP_MS,
    starsFor: starsFor,
    renderStars: renderStars,

    shuffled: shuffled,
    dedupeWords: dedupeWords,
    sampleWords: sampleWords,
    escapeHtml: escapeHtml,

    wordPattern: wordPattern,
    meaningOf: meaningOf,
    meaningMarkup: meaningMarkup,
    showMeaning: showMeaning,
    wireMeaning: wireMeaning,

    chunkSep: CHUNK_SEP,
    parseEntry: parseEntry,
    chunkMarkup: chunkMarkup,
    heartMarkup: heartMarkup,
    spellOut: spellOut,

    phonemeSpans: phonemeSpans,
    phonemes: phonemes,
    isVowelPhone: isVowelPhone,
    phoneticDistance: phoneticDistance,
    normalize: normalize,
    numberWords: NUM_WORDS,
    findPhonemeSeq: findPhonemeSeq,
    ACCEPT: ACCEPT,
    homophoneGroup: homophoneGroup,
    sameHomophone: sameHomophone,
    soundsLike: soundsLike,
    spokenMatch: spokenMatch,
    isNonAnswer: isNonAnswer,
    stripNoise: stripNoise,
    resultGate: resultGate,
    netRetry: netRetry,
    micFatal: micFatal,
    micGiveUp: micGiveUp,
    unheardNote: unheardNote,
    nonAnswers: Object.keys(NON_ANSWERS),
    expandPhonemes: expandPhonemes,
    phonemeAudio: phonemeAudio,
    playLit: playLit,
    wordAudio: wordAudio,
    selfRecorder: selfRecorder,
    playSpans: playSpans,
    playTokens: playTokens,
    PLAY_AS: PLAY_AS,
    tapPieces: tapPieces,
    tapMarkup: tapMarkup,
    wireTaps: wireTaps,
    phoneticAlign: phoneticAlign,
    diagnose: diagnose,

    spokenText: spokenText,
    directionParts: directionParts,

    emailForId: emailForId,
    parseRoster: parseRoster,
    decodeRosterBytes: decodeRosterBytes,
    tableToText: tableToText,
    normalizePeriod: normalizePeriod,

    sanitizeView: sanitizeView,
    viewClasses: viewClasses,
    readView: readView,
    writeView: writeView,
    wordCaseClass: wordCaseClass,
    markWordCase: markWordCase,
    readingViewButton: readingViewButton,
    mountReadingView: mountReadingView,

    comebackCap: COMEBACK_CAP,
    sanitizeComeback: sanitizeComeback,
    comebackMerge: comebackMerge,
    comebackMastered: comebackMastered,
    comebackDeck: comebackDeck,
    comebackStore: comebackStore,
    comebackRound: comebackRound,
    comebackKey: comebackKey,

    voice: currentVoice,
    LINES: LINES,
    streakLine: streakLine,
    spokenHint: spokenHint,
    speaker: speaker,
    clipSlug: clipSlug,
    clipRate: clipRate,
    speechPart: speechPart,
    syllableParts: syllableParts,
    sounds: sounds,
    confettiBurst: confettiBurst,
    popup: popup,
    progress: progress,
    icon: icon,
    homeHref: homeHref,
    onePress: onePress,
    injectStyle: injectStyle
  };
})();
