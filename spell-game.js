/* Shared engine for the "type the word you hear" spelling games.
 *
 * The blend games are DECODING practice (the student reads, the computer
 * listens). This is the mirror image — ENCODING practice: the computer says
 * a word and the student spells it. That flips two things:
 *
 *   1. No microphone anywhere. Nothing to allow, nothing to mute, no mic
 *      check screen — which also means it works in a noisy room with only
 *      headphones, where the speech-recognition games struggle.
 *   2. The page supplies a `rule` — a short spelling generalisation shown on
 *      the start screen. Encoding without the rule is just a memory test, so
 *      the micro-lesson is half the game, not decoration.
 *
 *   SpellGame.start({
 *     title: "Spell it: oi / oy",   // glyph: "keyboard" puts a line icon after it
 *     rule:  "<b>oy</b> at the end… <b>oi</b> in the middle…",   // HTML ok
 *     highlight: /oi|oy/i,        // optional — gilds the pattern in the
 *     words: ["coin","annoy", ...]  //          end screen's missed list
 *   });
 *
 * Screens, scoring and the end-of-round summary match blend-game.js exactly
 * so a student moving between the two games sees one scoring system.
 */
window.SpellGame = (function(){
  "use strict";

  // What this engine takes from game-core.js. Aliased once here rather than
  // reached through GameCore at every call site, so the code below reads the
  // same as it did when these lived in this file — and so the list of what's
  // shared is in one visible place.
  var Core = window.GameCore;
  var shuffled        = Core.shuffled,
      escapeHtml      = Core.escapeHtml,
      comboMultiplier = Core.comboMultiplier,
      pointsFor       = Core.pointsFor;

  // Speaking rates. The first read is close to natural — a distorted word is
  // harder to spell, not easier. The slow read is only for repeats and
  // misses, and stops short of the range where the synthesiser starts
  // smearing the vowel it is trying to demonstrate.
  var NORMAL_RATE = 0.95, SLOW_RATE = 0.75;
  /* After a first miss, the same text sent again this soon is the second
     half of a double press on Enter or Check, not a second try. Counted as
     one, it showed the answer to a student who never got to try again. */
  var SAME_AGAIN_MS = 700;
  // performance.now() where it exists: monotonic, and the tests can move it.
  var now = (window.performance && window.performance.now)
    ? function(){ return window.performance.now(); }
    : function(){ return Date.now(); };

  /* ---------------- answer checking (pure, testable) ----------------
     Spelling is the skill being assessed, so the comparison is deliberately
     strict about LETTERS and forgiving about everything else: case, stray
     spaces, a trailing period, and the curly apostrophe a Chromebook
     substitutes are all typing noise rather than spelling errors. */
  /* The letters that go in each sound box, in order. One entry per sound;
     an entry may be one letter ("c"), two ("oi"), or four ("eigh"), and
     that mismatch is the entire lesson — a student who writes one letter
     per box has already found the thing they were about to get wrong.

     Pure and module-level so tests.html can pin it: the boxes decide what
     counts as right, and a wrong split would mark a correct spelling
     wrong. */
  function boxGraphemes(word){
    var w = String(word == null ? "" : word).toLowerCase().replace(/[^a-z]/g, "");
    return window.GameCore.phonemeSpans(w).map(function(sp){ return w.slice(sp.start, sp.end); });
  }

  /* Accents fold to the plain letter before anything else: "resumé" is on
     a red list, a Chromebook has no é key, and stripping the é as
     punctuation (as this did) made "resum" the answer. */
  function normalizeAnswer(s){
    return String(s === null || s === undefined ? "" : s)
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[‘’ʼ]/g, "'")   // smart quotes -> plain
      .replace(/[^a-z']/g, "");                // spaces, digits, punctuation
  }

  function isCorrect(typed, target){
    var a = normalizeAnswer(typed);
    return a.length > 0 && a === normalizeAnswer(target);
  }

  // Aligns what the student typed against the correct spelling so the reveal
  // can show WHICH letters went wrong instead of just flashing the answer.
  // Plain Levenshtein with a backtrace; the result is one entry per letter of
  // the TARGET, ok:false wherever the student didn't actually produce that
  // letter in that position relative to the rest of the word. Extra letters
  // they typed have no slot in the correct spelling — their raw attempt is
  // echoed underneath the reveal, so nothing is lost.
  //
  // A word can come back all-ok and still have been wrong ("coinn" contains
  // every letter of "coin" in order); the echo covers that case too.
  function diffLetters(typed, target){
    var a = normalizeAnswer(typed), b = normalizeAnswer(target);
    var m = a.length, n = b.length, i, j;
    var d = [];
    for(i=0;i<=m;i++){ d[i] = [i]; }
    for(j=0;j<=n;j++){ d[0][j] = j; }
    for(i=1;i<=m;i++){
      for(j=1;j<=n;j++){
        var cost = a.charAt(i-1) === b.charAt(j-1) ? 0 : 1;
        d[i][j] = Math.min(d[i-1][j] + 1, d[i][j-1] + 1, d[i-1][j-1] + cost);
      }
    }
    var out = [];
    i = m; j = n;
    while(j > 0){
      var same = i > 0 && a.charAt(i-1) === b.charAt(j-1);
      if(i > 0 && d[i][j] === d[i-1][j-1] + (same ? 0 : 1)){
        out.unshift({ ch: b.charAt(j-1), ok: same });
        i--; j--;
      } else if(i > 0 && d[i][j] === d[i-1][j] + 1){
        i--;                                             // a letter they added
      } else {
        out.unshift({ ch: b.charAt(j-1), ok: false });   // a letter they dropped
        j--;
      }
    }
    return out;
  }

  /* ---------------- styles ----------------
     Everything this game needs beyond blend-game.css is the answer box, the
     big typed echo and the rule panel — a handful of rules. They ship inside
     the engine instead of a spell-game.css so a game page stays two
     stylesheets and one script, and so the engine can never be loaded
     without them. */
  var STYLE_ID = "spell-game-style";
  var STYLE = `
  /* the micro-lesson panel on the start screen */
  .rule{background:var(--panel2);border:1px solid var(--line);border-left:5px solid var(--accent);
    border-radius:16px;padding:16px 20px;margin:0 0 22px;font-size:17px;line-height:1.65}
  .rule .tag{font-size:12px;letter-spacing:1.5px;text-transform:uppercase;
    color:var(--accent);font-weight:800;margin-bottom:8px}
  .rule b{color:var(--accent)}
  .rule ul{margin:8px 0 0;padding-left:20px}
  .rule li{margin:5px 0}
  .rule .tip{margin:10px 0 0;color:var(--muted);font-size:16px}
  /* The reveal's syllable line (partsLine) — the dotted form, in the
     chunk colours the cards' back uses. */
  .parts{display:inline-block;margin-top:8px}
  /* …and on a red word, its heart letters in red, as on the card back. */
  .parts .hword{font-size:26px;font-weight:800;letter-spacing:.5px;color:var(--ink)}
  .parts .heart{color:var(--bad);text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:5px}

  /* The big slot on the word card echoes what the student is typing, then
     becomes the reveal after a second miss. Smaller than the blend games'
     .word — this one has to hold a 7-letter word plus letter-spacing. */
  .word.typed{font-size:clamp(38px,10vw,88px);letter-spacing:8px;
    min-height:1.15em;word-break:break-all}
  .word .ghost{color:var(--muted);opacity:.55;letter-spacing:0}
  /* Letters the student missed are gold, not red: they are the CORRECT
     letters to look at, and red would read as "these are wrong". */
  .word .fix{color:var(--accent);text-decoration:underline;
    text-decoration-thickness:5px;text-underline-offset:10px}

  .spellform{display:flex;gap:10px;justify-content:center;align-items:center;
    flex-wrap:wrap;margin-top:10px}
  .spellinput{
    font-family:inherit;font-size:28px;font-weight:700;letter-spacing:3px;text-align:center;
    width:min(340px,78%);padding:14px 18px;border-radius:16px;
    background:var(--bg);color:var(--ink);border:2px solid var(--edge);outline:none;
    transition:border-color .15s ease;
  }
  .spellinput:focus{border-color:var(--accent)}
  .spellinput:disabled{opacity:.55}
  .wordcard.wrong .spellinput{border-color:var(--bad)}
  .wordcard.correct .spellinput{border-color:var(--good)}

  /* ---- sound boxes ----
     One box per SOUND, not per letter — which is the whole teaching
     point: "coin" is three sounds and four letters, and a student who
     writes one letter per box has already gone wrong. The boxes say how
     many sounds; how many letters go in each is the thing being learned. */
  .boxrow{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin:0}
  .boxrow[hidden]{display:none}
  .sbox{
    font-family:inherit;font-size:30px;font-weight:800;letter-spacing:2px;text-align:center;
    width:74px;padding:12px 4px;border-radius:14px;
    background:var(--bg);color:var(--ink);border:2px solid var(--edge);outline:none;
    transition:border-color .15s ease, background .15s ease, color .15s ease;
  }
  .sbox:focus{border-color:var(--accent)}
  .sbox:disabled{opacity:.75}
  .sbox.ok{border-color:var(--good);color:var(--good)}
  .sbox.no{border-color:var(--bad);color:var(--bad);animation:sboxShake .34s}
  @keyframes sboxShake{
    0%,100%{transform:translateX(0)}
    20%{transform:translateX(-7px)}40%{transform:translateX(7px)}
    60%{transform:translateX(-4px)}80%{transform:translateX(4px)}
  }
  @media (prefers-reduced-motion: reduce){ .sbox.no{animation:none} }
  `;
  // One template literal rather than a hundred lines of string concatenation —
  // this is markup, and it should still read like markup.
  function shell(cfg){
    return `
  <section id="s-start" class="screen on">
    <div class="card">
      <h1>${cfg.title}${Core.icon(cfg.glyph, "ei-icon-title")}</h1>
      <p class="sub">${cfg.intro}</p>
      <div id="compatWarn" class="warn" style="display:none"></div>
      <div class="rule">
        <div class="tag">The rule</div>
        ${cfg.rule}
      </div>
      <button class="btn ghost" id="btnDirections" type="button" style="margin-bottom:16px">${Core.icon("volume-2")}Read directions aloud</button>
      <ol class="steps">
        <li>Put on your <b>headphones</b>.</li>
        <li>${cfg.hasSentences === "all"
          ? "Listen to the word and the sentence."
          : cfg.hasSentences === "some"
          ? "Listen to the word. Some words come with a sentence."
          : "Listen to the word."}</li>
        <li><b>Type</b> the word. Press <kbd>Enter</kbd>.</li>
        <li>You get two tries.</li>
      </ol>
      ${window.GameCore.readingViewButton()}
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnStart">Start</button>
        <button class="btn ghost" id="btnShuffle">Shuffle: <span id="shufLbl">On</span></button>
      </div>
    </div>
  </section>

  <section id="s-play" class="screen">
    <div class="hud">
      <div class="stat"><div class="lbl">Score</div><div class="val" id="uiScore">0</div></div>
      <div class="stat"><div class="lbl">Streak</div><div class="val flame" id="uiStreak">0</div><div class="combo" id="uiCombo"></div></div>
      <div class="stat"><div class="lbl">Word</div><div class="val" id="uiCount">1/${cfg.count}</div></div>
    </div>
    ${cfg.progress}

    <div class="wordcard" id="wordCard">
      <div class="popup" id="popup"></div>
      <div class="hint" id="uiHint">Type the word you hear</div>
      <div class="word typed" id="uiWord"><span class="ghost">${Core.icon("volume-2", "ei-icon-solo")}</span></div>
      <div class="meaning" id="uiMeaning" hidden></div>
      <form class="spellform" id="spellForm" autocomplete="off">
        <!-- One of these two is used, never both: cfg.boxes swaps the
             single box for a row of sound boxes. The <form> and its
             Check button are shared, so Enter behaves the same either way. -->
        <div class="boxrow" id="uiBoxes" hidden aria-label="One box per sound"></div>
        <input class="spellinput" id="uiInput" type="text" inputmode="text"
               autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
               aria-label="Type the word you hear">
        <button class="btn" id="btnCheck" type="submit">Check</button>
      </form>
      <div class="miclabel" id="uiMsg" aria-live="polite">Listen, then type it.</div>
      <div class="keyhint">Press <kbd>Enter</kbd> to check — or with the box empty, to hear the word again.</div>
    </div>

    <div class="toolbar">
      <button class="btn ghost" id="btnHear" type="button">${Core.icon("volume-2")}Say it again</button>
      <button class="btn ghost" id="btnSkip" type="button">Skip ▸</button>
      <button class="btn ghost" id="btnQuit" type="button">End practice</button>
    </div>
  </section>

  <section id="s-end" class="screen">
    <div class="card">
      <div class="stars" id="uiStars" aria-hidden="true"></div>
      <h2 id="uiTitle">Nice work!</h2>
      <p class="sub" id="uiSummary"></p>
      <div class="hud" style="margin-bottom:0">
        <div class="stat"><div class="lbl">Score</div><div class="val" id="uiFScore">0</div></div>
        <div class="stat"><div class="lbl">Correct</div><div class="val" id="uiFRight">0</div></div>
        <div class="stat"><div class="lbl">Best streak</div><div class="val flame" id="uiFStreak">0</div></div>
      </div>
      <div id="missBlock" style="display:none">
        <h3>Words to practice again</h3>
        <div class="grid" id="uiMissed"></div>
      </div>
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnAgain">Practice again</button>
        <a class="btn ghost" id="btnHomeEnd" href="index.html">Back to my activities</a>
        <button class="btn ghost" id="btnRetryMissed">Practice missed words</button>
      </div>
    </div>
  </section>
`;
  }

  function start(cfg){
    /* Entries may carry the library's display marks: syllable dots
       ("fan·tas·tic") and, on the red words, braces round the heart
       letters. Everything that speaks, checks, boxes or reports a word
       uses the PLAIN word (Core.parseEntry), exactly as every other
       engine does; the marks are kept by plain word so the reveal can
       show them once the word has been answered. */
    var ENTRY = {};
    function plainList(list){
      return (list || []).map(function(e){
        var p = Core.parseEntry(e);
        if(!ENTRY[p.word]) ENTRY[p.word] = p;
        return p.word;
      });
    }
    var WORDS = plainList(cfg.words);
    plainList(cfg.reviewWords);   // words from finished lists (practice.js)
    var highlightRe = cfg.highlight || null;
    /* Sound boxes: one input per SOUND rather than one for the whole
       word. The teaching point is the mismatch — "coin" is three sounds
       and four letters, and a student who puts one letter in each box has
       already found the thing they were going to get wrong. Off by
       default; the oi/oy list turns it on, because a vowel team is
       exactly the case where sounds and letters come apart. */
    var BOXES = !!cfg.boxes;
    // Optional word -> context sentence map for the spelling-bee read.
    // Words without an entry just get the plain word — no error, less help.
    var SENTENCES = cfg.sentences || {};
    var MEANINGS = cfg.meanings || null;
    /* word -> the long ways a student may type it (cfg.longForms, the red
       lists). "Mr." is heard "mister", so typing mister means the word was
       heard right and only the short way is missing. */
    var LONG = cfg.longForms || {};
    function isLongForm(raw, target){
      var typed = normalizeAnswer(raw);
      return Object.prototype.hasOwnProperty.call(LONG, target) &&
             LONG[target].some(function(w){ return normalizeAnswer(w) === typed; });
    }

    /* Outcome reporting — identical contract to blend-game.js, so one
       scheduler can drive both engines. Reported once per word, at the
       point it's finished with: right, missed twice, or skipped. */
    var onResult  = typeof cfg.onResult === "function" ? cfg.onResult : null;
    var onFinish  = typeof cfg.onFinish === "function" ? cfg.onFinish : null;
    var nextRound = typeof cfg.nextRound === "function" ? cfg.nextRound : null;
    function report(word, correct, tryCount){
      if(!onResult) return;
      try{ onResult(word, !!correct, tryCount|0); }catch(e){}
    }

    // The one calm progress track every game shares (GameCore.progress).
    var prog = Core.progress();

    Core.injectStyle(STYLE_ID, STYLE);
    var mount = document.getElementById(cfg.mount || "app");
    mount.className = "wrap";
    mount.innerHTML = shell({
      title: cfg.title,
      glyph: cfg.glyph,
      intro: cfg.intro || "Listen to the word.<br>Then type it.",
      rule: cfg.rule || "",
      count: WORDS.length,
      /* "all" when every word of the list has a sentence (oi/oy), "some"
         when only a few do (the red words: just the ones a listener could
         spell another way), "" for none. The second step says which. */
      hasSentences: (function(){
        var pool = plainList(cfg.allWords && cfg.allWords.length ? cfg.allWords : cfg.words);
        var n = pool.filter(function(w){ return SENTENCES[w]; }).length;
        return !n ? "" : n === pool.length ? "all" : "some";
      })(),
      progress: prog.markup()
    });
    // The Reading view panel is markup the core supplied; the core wires it.
    Core.mountReadingView();

    /* ---------------- state ---------------- */
    var queue = [], idx = 0, score = 0, streak = 0, best = 0, right = 0;
    var missed = [], tries = 0, busy = false;
    var fixing = false;    // second miss: the word is showing and they copy it
    // The first miss, for SAME_AGAIN_MS: what was sent, when, and the field
    // the retry started in.
    var missText = "", missAt = 0, retryField = null;
    var replay = null;   // the slow re-read after a first miss; cleared by next() and finish()
    var repeats = 0;       // how many times this word has been replayed
    var pending = null;    // the timer that moves on to the next word

    var shuffleOn = true;
    try{
      var savedShuffle = localStorage.getItem("spellShuffle");
      if(savedShuffle !== null) shuffleOn = savedShuffle === "1";
    }catch(e){}

    var $ = function(id){ return document.getElementById(id); };

    /* The button on the meaning line (only there once the word is showing)
       reads it, then hands typing back to the box they were in. */
    var lastField = null;
    $("spellForm").addEventListener("focusin", function(e){
      if(e.target.tagName === "INPUT") lastField = e.target;
    });
    Core.wireMeaning($("uiMeaning"), function(text){
      say(text, NORMAL_RATE);
      if(lastField && lastField.isConnected && !lastField.disabled) lastField.focus();
      else focusInput();
    });

    /* ---------------- audio blips ---------------- */
    var snd = Core.sounds();

    /* ---------------- speech ----------------
       The voice itself is picked once for the whole site in game-core.js;
       what happens around an utterance is the engine's own business, which
       is why sayParts() lives here. There's no mic-hold bookkeeping in this
       one — nothing is listening. */
    // Each part is [text, rate]. Separate utterances rather than one long
    // string because the synthesiser's gap between utterances is the pause
    // that makes a spelling-bee read parse as word / sentence / word.
    function sayParts(parts){
      if(!window.speechSynthesis) return;
      try{
        // Cancel first: a student hammering "Say it again" should hear the
        // newest read immediately, not a queue of stacked-up ones.
        window.speechSynthesis.cancel();
        parts.forEach(function(p){
          var u = new SpeechSynthesisUtterance(p[0]);
          u.lang = "en-US";
          u.rate = p[1] || NORMAL_RATE;
          var v = Core.voice();
          if(v) u.voice = v;
          window.speechSynthesis.speak(u);
        });
      }catch(e){}
    }
    function say(text, rate){ sayParts([[text, rate]]); }

    // The whole game is this line: the word is only ever spoken, never shown.
    // A lone synthesised word is the hardest possible listening task — no
    // prosody, no context — so the first read runs spelling-bee style:
    // word, the word in a sentence, word again. Replays (withSentence
    // false) are just the word; by then the student has the context and
    // wants the sounds.
    function speakWord(slow, withSentence){
      var w = queue[idx];
      var rate = slow ? SLOW_RATE : NORMAL_RATE;
      var s = withSentence && SENTENCES[w];
      // The sentence always stays at natural rate — slowing a whole
      // sentence drones, and the smearing note on SLOW_RATE applies double.
      if(s) sayParts([[w, rate], [s, NORMAL_RATE], [w, rate]]);
      else say(w, rate);
    }

    /* ---------------- screens ---------------- */
    function show(id){
      ["s-start","s-play","s-end"].forEach(function(s){ $(s).classList.toggle("on", s===id); });
    }
    function playing(){ return $("s-play").classList.contains("on"); }

    // Speech synthesis is in every current Chrome, but a locked-down profile
    // or a stripped browser can still leave it missing — and with no voice
    // there is no game at all, so say so on the start screen rather than
    // letting a student stare at a silent card.
    if(!window.speechSynthesis){
      var w = $("compatWarn");
      w.style.display = "block";
      w.innerHTML = "<b>This browser can't talk.</b> Open this page in <b>Google Chrome</b> on the Chromebook — " +
                    "this activity works by reading words out loud.";
      $("btnStart").disabled = true;
    }

    /* ---------------- helpers ---------------- */
    // The end screen's chips can gild the pattern being practised (oi/oy)
    // once the round is over — the same trick the blend games use on the
    // word card, but only ever AFTER the words have been answered.
    function chipMarkup(word){
      if(!highlightRe) return escapeHtml(word);
      var m = highlightRe.exec(word);
      if(!m) return escapeHtml(word);
      return escapeHtml(word.slice(0, m.index)) +
        '<span class="b">' + escapeHtml(m[0]) + '</span>' +
        escapeHtml(word.slice(m.index + m[0].length));
    }

    /* After a miss, the word's own marks: the syllables on a dotted
       entry ("Syllables: fan·tas·tic"). Only ever shown on the reveal —
       the word has been answered by then, so nothing is given away.
       Empty for a word with no marks. */
    function partsLine(word){
      var p = ENTRY[word];
      if(!p) return "";
      if(p.chunks) return '<br><span class="parts">Syllables: ' + Core.chunkMarkup(p.chunks, p.heart) + "</span>";
      /* A red word's heart letters, as the card back shows them. The
         plain front-first rule of the cards doesn't apply: the student
         has not seen the word at all until this reveal. */
      if(p.heart) return '<br><span class="parts">Remember the red letters: <span class="hword">' + Core.heartMarkup(p.word, p.heart) + "</span></span>";
      return "";
    }

    /* Gives typing back to the answer. With sound boxes #uiInput is
       hidden, and focusing it sent keys nowhere (and Enter replayed the
       word), so there it is the first empty box, or the first box. */
    function focusInput(){
      if(BOXES){
        var open = boxEls().filter(function(b){ return !b.disabled; });
        if(!open.length) return;
        var empty = open.filter(function(b){ return !b.value; })[0];
        try{ (empty || open[0]).focus(); }catch(e){}
        return;
      }
      var el = $("uiInput");
      if(el && !el.disabled) el.focus();
    }

    /* ---------------- render ---------------- */
    function renderCombo(){
      var m = comboMultiplier(streak);
      $("uiCombo").textContent = m > 1 ? "×" + m + " combo!" : "";
    }
    // The big slot mirrors the answer box so the student's spelling is
    // readable from across the room — and so the reveal has somewhere to
    // land that isn't the box they are about to type in again.
    function renderTyped(){
      // While they copy a missed word, the slot keeps the word itself.
      if(fixing) return;
      var v = readAnswer();
      $("uiWord").innerHTML = v ? escapeHtml(v) : '<span class="ghost">' + Core.icon("volume-2", "ei-icon-solo") + '</span>';
    }

    /* ---------------- sound boxes ----------------
       Everything below is inert unless cfg.boxes is on; with it off,
       readAnswer() is the single input and nothing else here ever runs. */
    var boxSpans = [];        // the target's phoneme spans, one per box

    function boxEls(){
      return Array.prototype.slice.call($("uiBoxes").querySelectorAll(".sbox"));
    }

    // What the student has written, boxes joined or the single input.
    function readAnswer(){
      if(!BOXES) return $("uiInput").value;
      return boxEls().map(function(b){ return b.value; }).join("");
    }

    function buildBoxes(word){
      boxSpans = Core.phonemeSpans(word);
      var row = $("uiBoxes");
      row.innerHTML = "";
      boxSpans.forEach(function(sp, i){
        var b = document.createElement("input");
        b.type = "text";
        b.className = "sbox";
        b.id = "sbox" + i;
        b.setAttribute("inputmode", "text");
        b.setAttribute("autocomplete", "off");
        b.setAttribute("autocorrect", "off");
        b.setAttribute("autocapitalize", "off");
        b.setAttribute("spellcheck", "false");
        // Exactly as long as the sound's spelling ("c", "oi", "eigh"): a
        // box that took more would stop being a sound box, and a student
        // could type the whole word into one.
        b.maxLength = Math.max(1, (boxGraphemes(word)[i] || "").length);
        b.setAttribute("aria-label", "Sound " + (i+1) + " of " + boxSpans.length);
        row.appendChild(b);
      });
      row.hidden = false;
      $("uiInput").hidden = true;
    }

    // The letters this box is supposed to hold.
    function graphemeAt(word, i){
      var g = boxGraphemes(word);
      return g[i] || "";
    }

    /* Auto-advance when a box is as long as the sound it holds. That
       length IS the scaffold — a paper sound-box grid tells a student the
       same thing by how wide the box is drawn — and it is what stops a
       student typing the whole word into box one. Backspace out of an
       empty box goes back, the way every code-entry field works. */
    function wireBoxes(word){
      boxEls().forEach(function(b, i){
        b.addEventListener("input", function(){
          renderTyped();
          b.classList.remove("no", "ok");
          var want = graphemeAt(word, i).length;
          if(want && b.value.length >= want){
            /* After a miss the boxes already right stay green. Moving into
               one lost the letters typed next: it is full. So go on to the
               next box that isn't green, with its letters selected to be
               typed over, or stay. On a first try none is green, and the
               next box is simply the next one. */
            var after = boxEls().slice(i+1).filter(function(x){ return !x.classList.contains("ok"); })[0];
            if(after){
              after.focus();
              if(tries) after.select();
            }
          }
        });
        b.addEventListener("keydown", function(e){
          if(e.key === "Backspace" && !b.value){
            var prev = $("sbox" + (i-1));
            if(prev){ e.preventDefault(); prev.focus(); prev.value = prev.value.slice(0, -1); renderTyped(); }
          }
        });
      });
    }

    // Which boxes are wrong. Pure enough to be worth its own name: the
    // shake and the spoken hint both ask the same question.
    function wrongBoxes(word){
      var out = [];
      boxEls().forEach(function(b, i){
        if(normalizeAnswer(b.value) !== graphemeAt(word, i)) out.push(i);
      });
      return out;
    }

    function markBoxes(word){
      var bad = wrongBoxes(word);
      boxEls().forEach(function(b, i){
        b.classList.remove("ok", "no");
        b.classList.add(bad.indexOf(i) === -1 ? "ok" : "no");
      });
      return bad;
    }

    function focusFirstBox(){
      var b = $("sbox0");
      if(b){ try{ b.focus(); }catch(e){} }
    }
    function render(){
      var input = $("uiInput");
      input.value = "";
      input.disabled = false;
      if(BOXES){
        buildBoxes(queue[idx]);
        wireBoxes(queue[idx]);
      }
      $("uiWord").innerHTML = '<span class="ghost">' + Core.icon("volume-2", "ei-icon-solo") + '</span>';
      Core.showMeaning($("uiMeaning"), null, "");
      $("uiHint").textContent = "Type the word you hear";
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      $("uiCount").textContent = (idx+1) + "/" + queue.length;
      prog.update(idx/queue.length*100);
      $("wordCard").className = "wordcard";
      $("uiMsg").innerHTML = BOXES
        ? "One box for each <b>sound</b> — not each letter."
        : "Listen, then type it.";
      repeats = 0;
      if(BOXES) focusFirstBox(); else focusInput();
      speakWord(false, true);
    }
    /* ---------------- game flow ---------------- */
    function startGame(list){
      queue = shuffleOn ? shuffled(list) : list.slice();
      idx = 0; score = 0; streak = 0; best = 0; right = 0; missed = []; tries = 0; busy = false; fixing = false;
      show("s-play");
      render();
    }

    // Every "move on" goes through here so an impatient Enter can cut the
    // pause short without ever double-advancing.
    function scheduleNext(ms){
      if(pending) clearTimeout(pending);
      pending = setTimeout(function(){ pending = null; busy = false; next(); }, ms);
    }
    function flushNext(){
      if(!pending) return false;
      clearTimeout(pending); pending = null; busy = false; next();
      return true;
    }

    function next(){
      if(replay){ clearTimeout(replay); replay = null; }
      tries = 0;
      fixing = false;
      idx++;
      if(idx >= queue.length){ finish(); return; }
      render();
    }

    function finish(){
      if(pending){ clearTimeout(pending); pending = null; }
      // The slow replay after a first miss: End practice inside its 0.4s wait
      // would otherwise have it speak a card that is no longer there.
      if(replay){ clearTimeout(replay); replay = null; }
      busy = false;
      fixing = false;
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
      show("s-end");
      $("uiFScore").textContent = score;
      $("uiFRight").textContent = right + "/" + queue.length;
      $("uiFStreak").textContent = best;
      var pct = queue.length ? Math.round(right/queue.length*100) : 0;
      var perfect = queue.length > 0 && right === queue.length;
      $("uiTitle").textContent = perfect ? "Perfect round!"
                               : pct >= 90 ? "Spelling master!"
                               : pct >= 70 ? "Nice work!"
                               : "Good practice!";
      // Ended on the first word: nothing was tried, so no "0 of 0".
      $("uiSummary").textContent = queue.length
        ? "You spelled " + right + " of " + queue.length + " words correctly (" + pct + "%)." : "";

      Core.renderStars($("uiStars"), pct);
      var block = $("missBlock"), grid = $("uiMissed");
      grid.innerHTML = "";
      if(missed.length){
        block.style.display = "block";
        missed.forEach(function(word){
          var d = document.createElement("div");
          d.className = "chip";
          d.innerHTML = chipMarkup(word);
          grid.appendChild(d);
        });
        $("btnRetryMissed").style.display = "";
      } else {
        block.style.display = "none";
        $("btnRetryMissed").style.display = "none";
      }
      // Confetti only for a perfect round: a good one is already marked by its stars.
      if(perfect) Core.confettiBurst($("s-end").querySelector(".card"), 26);
      $("btnHomeEnd").href = Core.homeHref();
      snd.win();
      if(onFinish && queue.length){ try{ onFinish({ right: right, total: queue.length }); }catch(e){} }
      // Enter should keep working without touching the mouse — the round is
      // over, so the obvious next action takes the focus.
      $("btnAgain").focus();
    }

    function handleCorrect(){
      busy = true;
      right++;
      streak++;
      report(queue[idx], tries === 0, tries);
      if(streak > best) best = streak;
      var pts = pointsFor(streak);
      var mult = comboMultiplier(streak);
      var milestone = streak > 0 && streak % 5 === 0;
      score += pts;
      $("uiInput").disabled = true;
      if(BOXES){ markBoxes(queue[idx]); boxEls().forEach(function(b){ b.disabled = true; }); }
      $("wordCard").className = "wordcard correct";
      $("uiHint").textContent = "Spelled it";
      $("uiMsg").innerHTML = "<b>Correct!</b> +" + pts + " points" +
        (mult > 1 ? " <b>(×" + mult + " combo)</b>" : "");
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      if(milestone){
        Core.popup($("popup"), streak + " in a row!", "var(--accent)", true);
        Core.confettiBurst($("wordCard"), 18);
        snd.combo();
      } else {
        Core.popup($("popup"), "✓ +" + pts, "var(--good)");
        snd.good();
      }
      scheduleNext(1100);
    }

    function handleWrong(typedRaw){
      var target = queue[idx];
      streak = 0;
      $("uiStreak").textContent = 0;
      renderCombo();
      tries++;
      $("wordCard").className = "wordcard wrong";
      Core.popup($("popup"), "✗", "var(--bad)");
      snd.bad();

      if(tries < 2){
        // Nothing is revealed yet — the point of the retry is to listen
        // harder, so the word comes back slower and their attempt stays in
        // the box, selected, ready to be typed over or edited.
        /* With boxes, the first miss says WHICH box — that is the whole
           advantage of splitting the word up, and it costs nothing: the
           letters are still the student's own, only the wrong ones are
           marked, and they type over them. */
        var bad = BOXES ? markBoxes(target) : [];
        $("uiMsg").innerHTML = BOXES
          ? (bad.length === 1 ? "One sound is wrong — the red box." : "Some sounds are wrong — the red boxes.")
          : "Not quite — listen again.";
        repeats = 2;                // every replay from here on is the slow one
        // A beat of silence first, so the replay doesn't collide with the
        // wrong-answer beep the student is still hearing.
        // The sentence comes back too — a student who misheard the word
        // needs the context again more than anyone.
        if(replay) clearTimeout(replay);
        replay = setTimeout(function(){ replay = null; speakWord(true, true); }, 420);
        missText = typedRaw;
        missAt = now();
        retryField = BOXES ? $("sbox" + (bad.length ? bad[0] : 0)) : $("uiInput");
        retryField.focus();
        retryField.select();
        setTimeout(function(){
          if($("wordCard").className === "wordcard wrong") $("wordCard").className = "wordcard";
        }, 900);
        return;
      }

      // Second miss: show the spelling, with the letters they didn't produce
      // gilded, and their own attempt underneath so they can see the
      // difference rather than just being handed the answer. Then they type
      // it once with the word still up (checkCopy) before moving on: seeing
      // a word go past is not the same as having written it.
      if(replay){ clearTimeout(replay); replay = null; }
      fixing = true;
      if(missed.indexOf(target) === -1) missed.push(target);
      report(target, false, tries);
      // Read before clearAnswer() empties the boxes.
      var badBoxes = BOXES ? wrongBoxes(target) : [];
      var diff = diffLetters(typedRaw, target), gilded = false;
      var parts = diff.map(function(p){
        if(p.ok) return escapeHtml(p.ch);
        gilded = true;
        return '<span class="fix">' + escapeHtml(p.ch) + "</span>";
      });
      $("uiHint").textContent = "The word was";
      $("uiWord").innerHTML = parts.join("");
      Core.markWordCase($("uiWord"), target);
      // What it means, under the word. Its own element: checkCopy() rewrites
      // uiMsg, and this stays while they copy.
      Core.showMeaning($("uiMeaning"), MEANINGS, target);
      var typed = normalizeAnswer(typedRaw);
      // Nothing gets gilded when every correct letter is present in order and
      // the only error was an extra letter ("coinn") — pointing at gold
      // letters that aren't there would just be confusing.
      /* One wrong box is a diagnosable error: the student got every other
         sound and missed one, and diagnose() can say which. Two or more
         and there is no single thing to point at, so it says nothing
         rather than guessing. */
      var boxHint = "";
      if(BOXES && badBoxes.length === 1){
        var dx = Core.diagnose(typedRaw, target, {
          atStart: true, blendLength: 0, soundSeq: null, highlight: highlightRe,
          typed: true
        });
        if(dx) boxHint = dx.message;
      }
      // The boxes are about to be emptied, so the gold to point at is in the
      // word above them, boxes or not.
      $("uiMsg").innerHTML =
        (gilded ? "Watch the gold letters." : "So close — count the letters again.") +
        " <b>Now you type it.</b>" +
        (typed ? '<br><span class="heard">You typed: ' + escapeHtml(typed) + "</span>" : "") +
        (boxHint ? '<br><span class="dxmsg">' + escapeHtml(boxHint) + "</span>" : "") +
        partsLine(target);
      // The word slowly, and then the one thing that went wrong.
      if(boxHint) sayParts([[target, SLOW_RATE], [boxHint.replace(/:\s*/, ", ") + ".", 0.95]]);
      else say(target, SLOW_RATE);
      // Plain, not "wrong": the red edge and red bold text would sit on the
      // fresh box they are about to type in.
      $("wordCard").className = "wordcard";
      clearAnswer();
    }

    // An empty answer, ready for typing: the one box, or every sound box.
    function clearAnswer(){
      var input = $("uiInput");
      input.value = "";
      input.disabled = false;
      boxEls().forEach(function(b){
        b.value = "";
        b.disabled = false;
        b.classList.remove("ok", "no");
      });
      if(BOXES) focusFirstBox(); else focusInput();
    }

    /* The copy after the reveal. Practice only, like Say it's say-back: the
       miss is already reported, so nothing here touches the score, the
       streak, the right count, the missed list or the record. No limit on
       tries and no timer; Skip is the way out. */
    function checkCopy(ok){
      if(!ok){
        $("uiMsg").innerHTML = "Not quite. Look at the word and type it.";
        clearAnswer();
        speakWord(true);
        return;
      }
      fixing = false;
      busy = true;
      $("uiInput").disabled = true;
      boxEls().forEach(function(b){ b.disabled = true; b.classList.add("ok"); });
      $("wordCard").className = "wordcard correct";
      $("uiMsg").innerHTML = "<b>Good.</b> That's the word.";
      snd.good();
      scheduleNext(900);
    }

    function submit(){
      // Mid-feedback, Enter means "get on with it" rather than "check this".
      if(busy){ flushNext(); return; }
      var raw = readAnswer();
      if(!normalizeAnswer(raw)){
        // An empty box is never a wrong answer — it's a student asking to
        // hear the word one more time.
        repeats++;
        speakWord(repeats >= 2);
        return;
      }
      // Heard right, typed long: no try used and nothing reported.
      if(isLongForm(raw, queue[idx])){
        $("uiMsg").innerHTML = "That's the word. Now type the short way to write it.";
        $("uiInput").focus();
        $("uiInput").select();
        return;
      }
      if(tries === 1 && !fixing && raw === missText && now() - missAt < SAME_AGAIN_MS){
        // A double click took the focus to Check; give it back to the answer.
        retryField.focus();
        retryField.select();
        return;
      }
      /* In sound boxes every box has to be right, not just the joined
         letters: "ci" + "on" would spell the word and still be wrong. */
      var target = queue[idx];
      var ok = isCorrect(raw, target) &&
               (!BOXES || /'/.test(target) || wrongBoxes(target).length === 0);
      if(fixing) checkCopy(ok);
      else if(ok) handleCorrect();
      else handleWrong(raw);
    }

    // Reads the intro line, the rule box, and every step on the start
    // screen, in order — pulled live from the DOM (textContent strips the
    // <b>/<kbd> markup for us) so this never drifts out of sync with the
    // visible directions.
    function spokenText(el){
      // Collapse the markup's indentation whitespace to single spaces, and
      // spell out the rule box's "→" arrows — TTS engines either skip the
      // glyph in silence or read it as "right arrow", neither of which
      // parses as "leads to" for a listening student.
      return el.textContent.replace(/\s+/g, " ").replace(/→/g, "leads to").trim();
    }
    // Read from the live DOM (Core.directionParts) rather than a second
    // copy of the strings, and spoken one fragment at a time so the
    // sentence breaks land where they are written.
    function readDirections(){
      sayParts(Core.directionParts($("s-start")).map(function(t){ return [t, NORMAL_RATE]; }));
    }

    /* ---------------- events ---------------- */
    // Greyed out rather than silently dead on a browser that can't speak.
    if(!window.speechSynthesis) $("btnDirections").disabled = true;
    else $("btnDirections").addEventListener("click", readDirections);
    function renderShuffle(){
      $("shufLbl").textContent = shuffleOn ? "On" : "Off";
    }
    $("btnShuffle").addEventListener("click", function(){
      shuffleOn = !shuffleOn;
      try{ localStorage.setItem("spellShuffle", shuffleOn ? "1" : "0"); }catch(e){}
      renderShuffle();
    });
    renderShuffle();

    $("btnStart").addEventListener("click", function(){ snd.click(); startGame(WORDS); });

    $("spellForm").addEventListener("submit", function(e){
      e.preventDefault();
      submit();
    });
    $("uiInput").addEventListener("input", renderTyped);

    // Every toolbar button hands focus straight back to the box, so a
    // student who reaches for the mouse once doesn't have to reach for it
    // again to keep typing.
    $("btnHear").addEventListener("click", function(){
      if(busy) return;
      repeats++;
      speakWord(repeats >= 2);   // second read onward is the slow one
      focusInput();
    });
    Core.onePress($("btnSkip"));
    $("btnSkip").addEventListener("click", function(){
      if(busy) return;
      // Skipping the copy: the miss is already on the record.
      if(fixing){ next(); return; }
      var t = queue[idx];
      if(missed.indexOf(t) === -1) missed.push(t);
      report(t, false, tries);
      streak = 0;
      next();
    });
    $("btnQuit").addEventListener("click", function(){
      // A word answered a moment ago (busy, waiting to advance) is already
      // in right/score, so it stays in the total. So does one missed twice
      // that they are still copying.
      queue = queue.slice(0, busy || fixing ? idx + 1 : idx);
      finish();
    });
    // With a scheduler attached, "Practice again" asks it for a fresh set.
    $("btnAgain").addEventListener("click", function(){
      var list = null;
      if(nextRound){ try{ list = plainList(nextRound()); }catch(e){ list = null; } }
      startGame(list && list.length ? list : WORDS);
    });
    $("btnRetryMissed").addEventListener("click", function(){
      var list = missed.slice();
      if(list.length) startGame(list);
    });

    document.addEventListener("keydown", function(e){
      if(e.key !== "Enter" || !playing()) return;
      // A held key is one press. Its repeats sent the same answer again and
      // used up both tries.
      if(e.repeat){ e.preventDefault(); return; }
      // The form already handles Enter in the box or a sound box, and a
      // focused button handles it natively — stepping in there would submit
      // twice, and then move the focus off the red box. This only covers
      // focus having drifted somewhere inert (a stray click on the card),
      // where Enter would otherwise do nothing at all.
      if(e.target === $("uiInput")) return;
      if(e.target && e.target.classList && e.target.classList.contains("sbox")) return;
      if(e.target && e.target.tagName === "BUTTON") return;
      e.preventDefault();
      submit();
      focusInput();
    });

    window.addEventListener("beforeunload", function(){
      // speechSynthesis is window-global — a word mid-utterance would
      // otherwise keep talking over the next page for a beat.
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
    });

    $("btnStart").focus();
  }

  // _internals exposes the pure, state-free helpers for tests.html.
  // Not part of the public game API — don't build games against it.
  return {
    start: start,
    _internals: {
      boxGraphemes: boxGraphemes,
      normalizeAnswer: normalizeAnswer,
      isCorrect: isCorrect,
      diffLetters: diffLetters,
      comboMultiplier: Core.comboMultiplier,
      pointsFor: Core.pointsFor
    }
  };
})();
