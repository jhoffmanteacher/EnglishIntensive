/* Shared engine for the flash-card games — read the card, flip it, check
 * yourself.
 *
 * The other two engines both judge the answer for the student: blend-game.js
 * listens, spell-game.js compares letters. This one deliberately doesn't,
 * because the skill it drills can't be typed or reliably heard — INSTANT
 * RECOGNITION of irregular ("red") words. A red word is one the sounding-out
 * rules lie about (said, would, Wednesday); the only question worth asking is
 * whether the student knew it on sight, and the student is the only one who
 * can answer that. So:
 *
 *   1. The word shows. The student reads it out loud from the card.
 *   2. They flip it. Only now does the computer say the word — hearing it
 *      first would hand over the answer and turn the drill into a repeat-
 *      after-me exercise.
 *   3. They tell the game whether they got it. That self-rating is the
 *      score, and it's what feeds the comeback deck.
 *
 * No mic and no typing, so it works in a loud room and on a Chromebook with a
 * dead microphone — and words carrying punctuation (Mrs., they'd) need no
 * special handling, since nothing is ever matched against what a student
 * typed or said.
 *
 * With cfg.split the same engine runs "Split it" instead: the word shows
 * with clickable gaps and the student marks where it comes apart, which
 * is the one thing about a long word that can be checked without a mic
 * and without typing. Same deck, same scoring, same screens. There is no
 * Listen there: the mic only suggests Got it or Not yet.
 *
 * The optional "Listen" toggle (listen.js) does not change that. With it on
 * the mic keeps whatever the student said while the card was face up and
 * shows it on the back — the game SUGGESTS a rating and the student still
 * presses it. Off by default, and off is the state everything above
 * describes. A list that sets cfg.selfCheck (Nonsense Words: a recogniser
 * can't judge a made-up word, so nothing it suggested could be trusted)
 * doesn't offer the toggle at all.
 *
 * A list the computer can't say (cfg.speak false) that sets cfg.wordClips
 * has a recording of each word instead (GameCore.wordAudio; Nonsense Words,
 * 2026-12-30). It plays where the synthesiser would have spoken, so never
 * before the flip.
 *
 *   CardGame.start({
 *     title: "Red Words",   // glyph: "layers" puts a line icon after it
 *     intro: "…",                       // HTML ok
 *     note:  "<p>What a red word is…</p>",       // optional micro-lesson
 *     decks: [{ name:"List 1", words:["you","should", …] }, …],
 *     mastered: ["you","said"]           // optional; unlocks the speed round
 *   });
 *
 * With more than one deck the start screen grows a picker, and the engine
 * adds two decks of its own on the end: a random "Mixed 20" drawn from
 * everything (re-drawn every round) and one "All words" deck. Screens,
 * scoring and the end-of-round summary match the other two engines exactly,
 * so a student moving between games sees one scoring system.
 */
window.CardGame = (function(){
  "use strict";

  // What this engine takes from game-core.js. Aliased once here rather than
  // reached through GameCore at every call site, so the code below reads the
  // same as it did when these lived in this file — and so the list of what's
  // shared is in one visible place.
  var Core = window.GameCore;
  var dedupeWords     = Core.dedupeWords,
      sampleWords     = Core.sampleWords,
      shuffled        = Core.shuffled,
      comboMultiplier = Core.comboMultiplier,
      pointsFor       = Core.pointsFor;

  var NORMAL_RATE = 0.95, SLOW_RATE = 0.75;
  var MIX_SIZE = 20;        // cards in the engine's "Mixed" deck

  /* ---- speed ----
     FAST_MS is the "fast" pill: read without hesitation. It is a lower
     bar than adaptive.js's SLOW_MS threshold on purpose — there is a wide
     middle where a student is neither quick nor working it out, and
     saying nothing is the right thing to say about it.
     SPEED_MIN is how many mastered words a list needs before the speed
     round is worth offering; below that it is a four-card round.
     SPEED_FLIP_MS is how long a card waits before flipping itself. */
  var FAST_MS = 1500;
  var SPEED_MIN = 8;
  var SPEED_FLIP_MS = 2000;
  /* Split it only: how long a missed split stays face up, with the right
     split marked over the student's own, before the card turns. It used to
     turn in the same instant, so nobody saw the marks. */
  var SPLIT_HOLD_MS = 2000;
  // Split it's front note, under the word. A Check with nothing marked
  // changes it; the next click on a gap puts it back.
  var SPLIT_NOTE = "Then check the split.";

  /* ---- which flips are timed ----
     A flip's time goes into the word's running average, and a word whose
     average is over adaptive.js's SLOW_MS (2.5 s) doesn't count toward
     finishing a list. The rule (capped at MAX_FLIP_MS, and no time at all
     for a flip where the student left the tab) is in game-core.js now,
     because Say it on the Nonsense list times its Check the same way; the
     explanation went with it. */
  var MAX_FLIP_MS = Core.MAX_FLIP_MS;
  var timedMs = Core.timedMs;

  /* ---- words in context ----
     Once a word is solid on its own, the next thing worth asking is
     whether it survives a sentence — which is where a word actually gets
     read, and where a student who has memorised a shape rather than a
     word comes unstuck. One card in three, and only for words the
     scheduler already counts as solid, so it reads as a step up rather
     than as the game getting harder. */
  var CONTEXT_EVERY = 3;

  /* The target word inside its sentence, bold, with the rest muted. A
     word-boundary match so "one" doesn't light up inside "money", and
     case-insensitive so a sentence-initial "The" still matches "the"
     (Core.wordPattern). */
  function contextMarkup(sentence, word){
    var text = String(sentence == null ? "" : sentence);
    var w = String(word == null ? "" : word);
    if(!w) return escapeHtmlLocal(text);
    var m = Core.wordPattern(w).exec(text);
    if(!m) return escapeHtmlLocal(text);
    var at = m.index + m[1].length;
    return '<span class="ctxrest">' + escapeHtmlLocal(text.slice(0, at)) + "</span>" +
           '<b class="ctxword">' + escapeHtmlLocal(text.slice(at, at + m[2].length)) + "</b>" +
           '<span class="ctxrest">' + escapeHtmlLocal(text.slice(at + m[2].length)) + "</span>";
  }
  function escapeHtmlLocal(x){ return Core.escapeHtml(x); }

  /* ---- Split it (pure) ----
     A split is a set of positions in the word: "fan·tas·tic" splits after
     3 and after 6. Comparing sets rather than strings is what lets the
     answer be checked without caring how the student got there, and lets
     a one-syllable word have the perfectly good answer "no splits". */
  function boundariesOf(chunks){
    var out = [], at = 0;
    (chunks || []).forEach(function(c, i){
      at += c.length;
      if(i < chunks.length - 1) out.push(at);
    });
    return out;
  }

  function sameSplit(a, b){
    var x = (a || []).slice().sort(function(p,q){ return p-q; });
    var y = (b || []).slice().sort(function(p,q){ return p-q; });
    return x.length === y.length && x.every(function(v, i){ return v === y[i]; });
  }

  var SPEECH_SETTLE_MS = 400;   // let the speakers stop before listening again
  var NEXT_GUARD_MS = 500;      // after Not yet, or a checked split, a press this soon is a double press

  /* ---------------- judging a spoken answer (pure, testable) ----------------
     Deliberately generous, and deliberately not the score. This decides
     which of the two rating buttons to point at, and the student still
     presses one — so a false "Got it" costs a pulse on the wrong button,
     not a wrong stat.

     Core.spokenMatch does the judging (the fluency engine judges the same
     way, so the rule lives in one place); this is the part that is only
     the cards': try the whole transcript before its words, because
     normalize folds "they would" into "they'd" and splitting undoes it. */
  function judgeHeard(heardText, word, groups, allowPhonetic, soundalikes){
    var said = Core.normalize(heardText);
    if(!said) return false;
    var target = Core.normalize(word);
    if(!target) return false;
    // "no" for "know": a sound-alike that is on no list, so no group
    // holds it. Whole transcript only — see Core.soundsLike.
    if(soundalikes && Core.soundsLike(said, target, soundalikes)) return true;
    var opts = { homophones: groups, phonetic: !!allowPhonetic };
    // The whole transcript first: normalize folds "they would" into
    // "they'd", and that fold is undone the moment it is split on spaces.
    var parts = [said].concat(said.indexOf(" ") === -1 ? [] : said.split(" "));
    for(var i=0;i<parts.length;i++){
      if(parts[i] && Core.spokenMatch(parts[i], target, opts)) return true;
    }
    return false;
  }

  // performance.now() where it exists; it is monotonic, so a card doesn't
  // read as instant because the clock moved under it.
  var now = (window.performance && window.performance.now)
    ? function(){ return window.performance.now(); }
    : function(){ return Date.now(); };

  /* ---------------- styles ----------------
     Everything beyond blend-game.css: the card itself, the deck picker and
     the note panel. They ship inside the engine (like spell-game.js's) so a
     game page stays two stylesheets and one script, and so the engine can
     never be loaded without them. */
  var STYLE_ID = "card-game-style";
  var STYLE = `
  /* the optional micro-lesson panel on the start screen */
  .note{background:var(--panel2);border:1px solid var(--line);border-left:5px solid var(--accent);
    border-radius:16px;padding:16px 20px;margin:0 0 22px;font-size:17px;line-height:1.65}
  .note .tag{font-size:12px;letter-spacing:1.5px;text-transform:uppercase;
    color:var(--accent);font-weight:800;margin-bottom:8px}
  .note b{color:var(--accent)}
  .note p{margin:0}
  .note p + p{margin-top:8px}

  /* ---- deck picker ----
     Ten lists of twenty is the shape of the paper screener, and it's also
     the right shape for a round: a student picks the list they're working
     on rather than being handed 200 cards. */
  .decks{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 6px}
  .deckbtn{
    background:var(--panel2);color:var(--ink);border:2px solid var(--line);
    font-family:inherit;font-size:16px;font-weight:700;
    padding:10px 16px;border-radius:12px;
    transition:border-color .15s ease, transform .12s ease;
  }
  .deckbtn:hover{border-color:var(--accent)}
  .deckbtn:active{transform:translateY(2px)}
  .deckbtn.on{background:var(--accent-fill);color:#1a1206;border-color:var(--accent)}
  .deckbtn .n{opacity:.7;font-weight:700;font-size:14px;margin-left:6px}
  .decklbl{color:var(--muted);font-size:15px;margin:0 0 10px}

  /* ---- the card ----
     A real flip, because the flip IS the moment of self-checking: the
     student commits to an answer, then turns the card over to see whether
     they were right. Two stacked faces on a rotating parent — the front
     turns away as the back turns in. */
  .flip{perspective:1200px;margin-bottom:4px}
  .flipinner{
    position:relative;transform-style:preserve-3d;
    transition:transform .5s cubic-bezier(.4,.2,.2,1);
  }
  .flip.flipped .flipinner{transform:rotateY(180deg)}
  .flipface{
    background:var(--panel);border:1px solid var(--line);border-radius:24px;
    box-shadow:0 24px 60px rgba(0,0,0,.45);
    padding:34px 26px;text-align:center;
    backface-visibility:hidden;-webkit-backface-visibility:hidden;
  }
  /* The back is laid on top of the front and pre-rotated, so both faces
     occupy the same box and the card's height is the taller of the two —
     no jump when it turns. */
  .flipface.back{position:absolute;inset:0;transform:rotateY(180deg);
    display:flex;flex-direction:column;justify-content:center;
    border-color:var(--accent);box-shadow:0 0 0 4px rgba(255,201,77,.16),0 24px 60px rgba(0,0,0,.45)}
  .flip.rated-yes .flipface.back{border-color:var(--good);box-shadow:0 0 0 4px rgba(61,220,151,.18),0 24px 60px rgba(0,0,0,.45)}
  /* .held is Split it's missed split, red on the front while it waits. It
     stays on through the turn, so the edge doesn't vanish halfway. */
  .flip.rated-no .flipface.back,
  .flip.held .flipface.front{border-color:var(--bad);box-shadow:0 0 0 4px rgba(255,107,107,.16),0 24px 60px rgba(0,0,0,.45)}

  /* With a meaning under the word the back can be taller than the front, so
     both faces share one grid cell and the card is as tall as the taller
     one. Only then: an absolute back takes the front's height. */
  .flipinner.hasmeaning{display:grid}
  .flipinner.hasmeaning .flipface,
  .flipinner.hasmeaning .flipface.back{grid-area:1/1;position:relative;inset:auto;min-width:0}
  .flipinner.hasmeaning .flipface.front{display:flex;flex-direction:column;justify-content:center}

  /* The word is the whole interface — as big as the card allows, and the
     same size on both faces so nothing shifts through the turn. */
  #uiWordBack .chunkword{font-size:inherit;letter-spacing:inherit;font-weight:inherit}
  .flipface .word{font-size:clamp(40px,11vw,92px);font-weight:800;letter-spacing:1px;
    line-height:1.15;margin:6px 0;word-break:break-word}
  .flipface .facehint{color:var(--muted);font-size:16px;line-height:1.5;margin-top:14px;min-height:24px}
  .flipface .facehint b{color:var(--ink)}
  /* The card sits on a stage so the score pop-up and the milestone
     confetti have a plain positioned ancestor to hang off. They can't live
     inside .flip itself: that's a 3D perspective container whose children
     get placed in the card's rotating space, and they can't live inside a
     face either, since a face is hidden for half of every turn. Nothing
     clips the stage, so confetti falls on past the card — hence
     pointer-events, or a piece mid-fall would swallow a click on the
     rating buttons underneath it. */
  .cardstage{position:relative}
  /* Both sit ON the card, and the card is opaque and later in the DOM, so
     they need a layer of their own to paint into — .flip makes a stacking
     context of its own the moment it gets a perspective. */
  .cardstage > .popup,
  .cardstage > .confetti-piece{z-index:5}
  /* Higher than the blend games' 80px: their word sits low on a taller card,
     this one is centred, and the word is the one thing on the card that must
     never be obscured. From here the pop-up rises up out of the card. */
  .cardstage > .popup{top:26px}
  .cardstage > .confetti-piece{pointer-events:none}

  /* .rate, .btn.yes, .btn.no and .rate .key — the two rating buttons —
     are in blend-game.css now: Say it and Blend it on the Nonsense list
     rate themselves with the same two buttons. */

  /* ---- the fast pill ----
     Only ever shown for a fast answer, never for a slow one. "You were
     quick" is worth saying out loud; "you were slow" is a thing the
     scheduler acts on quietly and the student never gets told, because
     being told would make the next card slower, not faster. */
  .fastpill{
    display:inline-block;align-self:center;margin-top:10px;padding:4px 12px;border-radius:99px;
    background:rgba(255,201,77,.16);border:1px solid rgba(255,201,77,.42);
    color:var(--accent);font-size:14px;font-weight:800;letter-spacing:.4px;
  }
  .fastpill[hidden]{display:none}

  /* ---- what the mic heard, and the rating it points at ----
     A pulse, not a pre-press: the student's own judgement is the score in
     this game, and a suggestion that looked like an answer would quietly
     take it over. */
  .heardline{
    display:inline-block;margin-top:8px;padding:5px 14px;border-radius:99px;
    background:var(--panel2);border:1px solid var(--line);
    font-size:15px;color:var(--ink);font-weight:600;
  }
  .heardline[hidden]{display:none}
  .heardline i{font-style:italic;opacity:.85}

  /* ---- heart letters ----
     Red, and underlined so the mark survives a colour-blind reader and a
     black-and-white printout of a screenshot. Back of the card only: the
     front has to be read cold. */
  .heart{color:var(--bad);text-decoration:underline;text-decoration-thickness:3px;text-underline-offset:6px}

  /* ---- a word inside its sentence ----
     Smaller than a lone word, because it is a line of text now and not a
     flash card's headline; the word itself keeps the card's weight so the
     eye still lands on it first. */
  .word.sentence{font-size:clamp(24px,4.6vw,42px);letter-spacing:0;line-height:1.35;font-weight:600}
  .word.sentence .ctxrest{color:var(--muted);font-weight:500}
  .word.sentence .ctxword{color:var(--ink);font-weight:800}

  /* ---- Split it ----
     The gaps are the interactive part, so they get the affordance and the
     letters stay letters. A placed divider is a solid gold bar; an empty
     gap is invisible until the pointer finds it, because a word pre-drawn
     with six faint bars in it is a word nobody can read. */
  .splitword{display:inline-flex;align-items:center;flex-wrap:wrap;justify-content:center}
  .splitword .ltr{font-size:inherit}
  /* font-size: a button does not take the word's, so .86em was 11px of bar
     beside a 96px word. */
  .gap{
    font-size:inherit;
    width:16px;height:.86em;margin:0 -2px;padding:0;border:none;border-radius:3px;
    background:transparent;cursor:pointer;vertical-align:middle;
    transition:background .12s ease;
  }
  .gap:hover{background:rgba(255,201,77,.28)}
  .gap.on{background:var(--accent);width:7px;margin:0 3px}
  .gap:disabled{cursor:default}
  .gap.miss{background:rgba(255,107,107,.5)}
  .gap.want{background:var(--accent);width:7px;margin:0 3px;animation:gapIn .3s ease}
  @keyframes gapIn{ from{transform:scaleY(.1);opacity:0} to{transform:scaleY(1);opacity:1} }
  @media (prefers-reduced-motion: reduce){ .gap.want{animation:none} }
  .chunkword .heart{text-underline-offset:4px}
  .btn.suggest{animation:suggestPulse 1.1s ease-in-out infinite}
  @keyframes suggestPulse{
    0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,0)}
    50%{box-shadow:0 0 0 6px rgba(255,255,255,.18)}
  }
  .listennote{color:var(--muted);font-size:14px;line-height:1.5;margin:10px 0 0}
  .listennote.bad{color:var(--bad)}
  @media (prefers-reduced-motion: reduce){
    .btn.suggest{animation:none;outline:2px solid rgba(255,255,255,.35)}
  }

  @media (prefers-reduced-motion: reduce){
    .flipinner{transition:none}
  }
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
      ${cfg.note ? `<div class="note"><div class="tag">Good to know</div>${cfg.note}</div>` : ""}
      <button class="btn ghost" id="btnDirections" type="button" style="margin-bottom:16px">${Core.icon("volume-2")}Read directions aloud</button>
      <ol class="steps">${cfg.split ? `
        <li>Click <b>between</b> letters to split the word.</li>
        <li>Press <kbd>Enter</kbd>.</li>` : `
        <li><b>Read</b> the word out loud.</li>
        <li><b>Flip</b> the card. Press <kbd>Space</kbd> or click it.</li>
        <li>Be honest. Did you read it right? Click <b>Got it</b> or <b>Not yet</b>.</li>`}
      </ol>
      ${cfg.hasPicker ? `
      <p class="decklbl" style="margin-top:22px">Pick a list:</p>
      <div class="decks" id="deckPicker"></div>` : ""}
      ${window.GameCore.readingViewButton()}
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnStart">Start</button>
        <button class="btn ghost" id="btnShuffle">Shuffle: <span id="shufLbl">On</span></button>
        <button class="btn ghost" id="btnListen" style="display:none">${Core.icon("mic")}Listen: <span id="lisLbl">Off</span></button>
        <button class="btn ghost" id="btnComeback" style="display:none">${Core.icon("repeat")}Words you missed (<span id="cbCount">0</span>)</button>
        <button class="btn ghost" id="btnSpeed" style="display:none">${Core.icon("zap")}Speed round (<span id="spCount">0</span>)</button>
      </div>
      <p class="listennote" id="listenNote" hidden></p>
    </div>
  </section>

  <section id="s-play" class="screen">
    <div class="hud">
      <div class="stat"><div class="lbl">Score</div><div class="val" id="uiScore">0</div></div>
      <div class="stat"><div class="lbl">Streak</div><div class="val flame" id="uiStreak">0</div><div class="combo" id="uiCombo"></div></div>
      <div class="stat"><div class="lbl">Card</div><div class="val" id="uiCount">1/1</div></div>
    </div>
    ${cfg.progress}

    <div class="cardstage" id="cardStage">
      <div class="popup" id="popup"></div>
      <div class="flip" id="flipCard">
        <div class="flipinner" id="flipInner">
          <div class="flipface front">
            <div class="hint" id="uiFrontHint">Read it out loud</div>
            <div class="word" id="uiWord"></div>
            <div class="facehint" id="uiFrontNote">Then flip the card to check yourself.</div>
          </div>
          <div class="flipface back" id="flipBack" aria-hidden="true">
            <div class="hint">The word is</div>
            <div class="word" id="uiWordBack"></div>
            <div class="meaning" id="uiMeaning" hidden></div>
            <div class="facehint" id="uiBackHint">Did you read it right?</div>
            <div class="fastpill" id="uiFast" hidden>${Core.icon("zap")}fast</div>
            <div class="heardline" id="uiHeard" hidden></div>
          </div>
        </div>
      </div>
    </div>

    <div class="rate" id="rateRow" tabindex="-1" role="group" aria-label="Rate yourself" style="outline:none">
      <button class="btn" id="btnFlip" type="button">${Core.icon("rotate-cw")}Flip the card</button>
      <button class="btn yes" id="btnGot" type="button" style="display:none">✓ Got it<span class="key">1</span></button>
      <button class="btn no" id="btnMiss" type="button" style="display:none">✗ Not yet<span class="key">2</span></button>
      <button class="btn" id="btnNext" type="button" style="display:none">Next ▸<span class="key">${cfg.split ? "Enter" : "Space"}</span></button>
    </div>
    <div class="keyhint" style="margin-top:14px" id="uiKeyhint">Press <kbd>Space</kbd> to flip the card.</div>

    <div class="toolbar">
      <button class="btn ghost" id="btnHear" type="button" style="display:none">${Core.icon("volume-2")}Hear it again</button>
      <button class="btn ghost" id="btnSelf" type="button" style="display:none">${Core.icon("mic")}Hear yourself</button>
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
        <div class="stat"><div class="lbl">Got it</div><div class="val" id="uiFRight">0</div></div>
        <div class="stat"><div class="lbl">Best streak</div><div class="val flame" id="uiFStreak">0</div></div>
        <div class="stat"><div class="lbl">Fast</div><div class="val" id="uiFFast">0</div></div>
      </div>
      <div id="missBlock" style="display:none">
        <h3>Words to practice again</h3>
        <div class="grid" id="uiMissed"></div>
      </div>
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnAgain">Practice again</button>
        <a class="btn ghost" id="btnHomeEnd" href="index.html">Back to my activities</a>
        <button class="btn ghost" id="btnRetryMissed">Practice missed words</button>
        <button class="btn ghost" id="btnPick">Pick another list</button>
      </div>
    </div>
  </section>
`;
  }

  function start(cfg){
    /* Whether the flip reads the word out loud. True everywhere except the
       nonsense-word list, where it must be off: "vab" and "hux" aren't
       words, and a synthesiser asked to say one guesses — it reads "vab"
       as "verb" often enough that the check would be teaching the wrong
       answer. There the flip is the printed word alone, which is all that
       list was ever testing. Directions are still spoken; this only
       silences the word itself. */
    var SPEAK = cfg.speak !== false;
    // …unless there is a recording of each word to play instead (header).
    var CLIPS = !SPEAK && !!cfg.wordClips;

    /* selfCheck (the Nonsense list, 2026-12-16): no Listen. The recogniser
       returns only real words, so on a made-up one it scored a right
       reading and a wrong one alike (14 vs 15 of 40 on the teacher's real
       takes), and a hint that pulses the wrong button is worse than none.
       So the toggle is not offered, nothing starts the recogniser or asks
       for the microphone, and a "Listen: On" left in this browser's
       storage by an earlier version is ignored. The cards were already a
       self-rating; this only takes the mic hint away. */
    var SELF_CHECK = !!cfg.selfCheck;

    /* Syllable-dotted entries ("fan·tas·tic") arrive from the word list.
       The deck only ever holds the PLAIN word, so every rating reported,
       every stat key stored and every spoken read matches the rest of the
       site; the dotted form is kept aside here and shown on the card's
       BACK — after the student has read it cold off the front. */
    var CHUNKS = {}, HEART = {};
    function plainList(list){
      return dedupeWords((list || []).map(function(e){
        var p = Core.parseEntry(e);
        if(p.chunks) CHUNKS[p.word] = p.chunks;
        // The red lists mark the part the phonics rules get wrong —
        // "s{ai}d". Same deal as the dots: display only, back of the card
        // only, and the plain word is what everything else ever sees.
        if(p.heart) HEART[p.word] = p.heart;
        return p.word;
      }));
    }
    // The whole list goes through once at the start, so a word that
    // arrives plain (the comeback deck, from an earlier day) still has
    // its dots and heart letters for the back of the card.
    plainList(cfg.allWords);
    plainList(cfg.reviewWords);   // words from finished lists (practice.js)
    function heartOf(w){ return Object.prototype.hasOwnProperty.call(HEART, w) ? HEART[w] : null; }

    // The word with a clickable gap between every pair of letters.
    function splitMarkup(word){
      var out = '<span class="splitword">';
      for(var i=0;i<word.length;i++){
        if(i > 0) out += '<button type="button" class="gap' + (splitAt.indexOf(i) !== -1 ? " on" : "") +
                         '" data-gap="' + i + '" aria-label="Split after letter ' + i + '"></button>';
        out += '<span class="ltr">' + Core.escapeHtml(word.charAt(i)) + "</span>";
      }
      return out + "</span>";
    }

    function renderSplit(){
      var w = queue[idx];
      $("uiWord").innerHTML = splitMarkup(w);
      $("uiWord").className = "word";
      Core.markWordCase($("uiWord"), w);
    }

    // What the back face's tap buttons currently stand for. The listener
    // itself is bound once, further down, after the shell exists.
    var tapList = [], tapWord = "";

    /* The sentence to put on the front of this card, or null. Three gates,
       all of them deliberate: the list has to carry sentences at all, the
       student has to already own the word (this is a step up, not extra
       difficulty on a word they are still learning), and the speed round
       is exempt — that round is about reading one word fast, and a
       sentence in it would just be a slower card. */
    function contextFor(word){
      if(speedRound || !SENTENCES) return null;
      if(!Object.prototype.hasOwnProperty.call(SENTENCES, word)) return null;
      if(!MASTERED[word]) return null;
      ctxTick++;
      return (ctxTick % CONTEXT_EVERY === 1) ? SENTENCES[word] : null;
    }

    // A game page may pass a single `words` list instead of decks; the picker
    // then never appears and the round is simply that list.
    var DECKS = (cfg.decks && cfg.decks.length)
      ? cfg.decks.slice()
      : [{ name: cfg.deckName || "All words", words: cfg.words || [] }];

    // Everything on every list, in printed order, for the two decks the
    // engine adds itself. Deduplicated once here rather than per round.
    var ALL = dedupeWords(DECKS.reduce(function(acc, d){
      return acc.concat(d.words || []);
    }, []));

    // The engine's own decks only earn their place when there's more than one
    // list to mix. `build` is a function so the Mixed deck is re-drawn on
    // every round rather than being one frozen sample.
    var CHOICES = DECKS.map(function(d){
      return { name: d.name, count: dedupeWords(d.words).length, build: (function(words){
        return function(){ return dedupeWords(words); };
      })(d.words) };
    });
    if(DECKS.length > 1){
      CHOICES.push({ name: "Mixed", count: Math.min(MIX_SIZE, ALL.length), mixed: true,
                     build: function(){ return sampleWords(ALL, MIX_SIZE); } });
      CHOICES.push({ name: "All words", count: ALL.length,
                     build: function(){ return ALL.slice(); } });
    }

    /* Which of these words the student already owns, from the scheduler.
       Only the speed round reads it: a round of words you can already
       read is pointless as practice and exactly right as a fluency drill,
       so it is offered separately rather than mixed in. */
    var MASTERED = {};
    (cfg.mastered || []).forEach(function(w){ MASTERED[Core.parseEntry(w).word] = true; });
    // ALL holds the list's ENTRIES, which may carry syllable dots; the
    // scheduler speaks in plain words. parseEntry is the bridge, same as
    // everywhere else in this engine.
    // The pool is the WHOLE list when the scheduler hands it over
    // (cfg.allWords): cfg.words is only the weighted draw, and a draw that
    // damps solid words would starve this deck. Pages that pass decks have
    // no scheduler, and ALL is already everything there.
    var POOL = (cfg.allWords && cfg.allWords.length) ? dedupeWords(cfg.allWords) : ALL;
    function masteredDeck(){
      return POOL.filter(function(e){ return MASTERED[Core.parseEntry(e).word]; });
    }
    // The set is read once at page load, so it goes stale as the student
    // plays. When the scheduler's own pieces are on the page, re-read it.
    function refreshMastered(){
      if(!(window.EIStore && window.Adaptive && cfg.listId)) return;
      try{
        var stats = window.EIStore.statsFor(cfg.listId);
        var fresh = {};
        POOL.forEach(function(e){
          var w = Core.parseEntry(e).word;
          if(window.Adaptive.isMastered(stats[w])) fresh[w] = true;
        });
        MASTERED = fresh;
      }catch(e){}
    }

    // The one calm progress track every game shares (GameCore.progress).
    var prog = Core.progress();

    Core.injectStyle(STYLE_ID, STYLE);
    var mount = document.getElementById(cfg.mount || "app");
    mount.className = "wrap";
    mount.innerHTML = shell({
      title: cfg.title,
      glyph: cfg.glyph,
      // The split steps (and the "Read directions aloud" text, which is read
      // from those steps) only appear when the shell is told this is Split
      // it; the plain-cards default intro would also be wrong for it.
      split: !!cfg.split,
      intro: cfg.intro || (cfg.split ? "Split the long word into parts.<br>Then press Enter."
        : "Read the word out loud, then flip the card to check yourself."),
      note: cfg.note || "",
      speak: SPEAK,
      hasPicker: CHOICES.length > 1,
      progress: prog.markup()
    });
    // The Reading view panel is markup the core supplied; the core wires it.
    Core.mountReadingView();

    /* ---------------- state ---------------- */
    var queue = [], idx = 0, score = 0, streak = 0, best = 0, right = 0;
    var missed = [], mastered = [], flipped = false, busy = false;
    /* After Not yet the card stays until the student says go: that is when
       they say the word again, and a timer took it away while they were
       still looking. waitSince is for NEXT_GUARD_MS. */
    var waiting = false, waitSince = 0;
    /* Time to flip. shownAt is set when a card lands on screen; flipMs is
       what that came to, and it rides along with the rating rather than
       being reported on its own — one answer, one report. */
    var shownAt = 0, flipMs = 0, fastCount = 0;
    // The student left the tab while this card was face down: no time for it.
    var awayThisCard = false;
    document.addEventListener("visibilitychange", function(){
      if(document.hidden && !flipped) awayThisCard = true;
    });
    var speedRound = false, speedTimer = null;
    // The mic, if the student turned it on. heardText is whatever was said
    // while the card was face up; it is cleared with every new card.
    var listenOn = false, heardText = "";
    var HOMOPHONES = cfg.homophones || null;
    var SOUNDALIKES = cfg.soundalikes || null;
    // A list the spelling rules get wrong: no sounding-out by machine.
    // See `irregular` on the red family in word-lists.js.
    var IRREGULAR = !!cfg.irregular;
    var SENTENCES = cfg.sentences || null;
    var MEANINGS = cfg.meanings || null;
    var meaningReading = false;   // the last thing said was the meaning
    /* Split it: the same deck and the same scoring, but the card asks
       where the word comes apart instead of whether it was read. The
       rating is automatic here — there is a right answer — so the two
       rating buttons never appear. */
    var SPLIT = !!cfg.split;
    var splitAt = [];        // the dividers the student has placed
    var splitDone = false;   // checked, showing the answer
    var splitRight = false;  // …and the split matched
    /* A missed split waits face up before it turns (SPLIT_HOLD_MS), and
       holdTimer is set for exactly that long. heldAt is for NEXT_GUARD_MS:
       a double press on Check must not turn the card. Once it has turned,
       right or missed, the card waits for Next like a Not yet. */
    var holdTimer = null, heldAt = 0;
    // The phoneme clips, if they are on the server. Everything built on
    // them checks for null and simply doesn't appear — a missing folder
    // must never mean a card that plays silence at a student.
    var phAudio = null;
    Core.phonemeAudio().then(function(p){ phAudio = p; });
    /* The word recordings, or null while they load or if there are none.
       Asked for again at each new card until they answer. cardNo moves on
       with every new card and at the end of a round: whatever is queued for
       a card does nothing on any other. */
    var wAudio = null, cardNo = 0;
    function loadWords(){
      if(!CLIPS || wAudio) return;
      Core.wordAudio().then(function(p){
        if(!p) return;
        wAudio = p;
        if(playing()) p.load(queue[idx]);
      });
    }
    function hasClip(word){ return !!(wAudio && wAudio.has(word)); }
    // Stop whatever this card has playing or waiting to play.
    function hush(){
      if(!CLIPS) return;
      if(wAudio) wAudio.cancel();
      if(phAudio) phAudio.cancel();
    }

    /* Recording the student while the card is face up, in memory only.
       Enabled with the Listen toggle and nowhere else: that is where the
       microphone prompt happens, and a game that asked for the mic on its
       own would be asking for it from a student who chose not to use it. */
    var selfRec = SELF_CHECK || SPLIT ? null : Core.selfRecorder();
    var haveSelf = false;
    // Counts only the cards that COULD have shown a sentence, so "one in
    // three" means one in three of those and not one in three of the round.
    var ctxTick = 0;
    var pending = null;    // the timer that moves on to the next card
    var pendingList = null;   // a one-off list (comeback / missed words) to run instead of the deck
    var deckIdx = 0;

    var $ = function(id){ return document.getElementById(id); };

    /* Two listeners bound ONCE to elements that keep their contents
       rewritten — the front face on every card in Split it, the back face
       on every card with tap-to-hear. Both have to come after the shell
       is in the DOM, which is why they sit here rather than beside the
       code that renders what they listen to. */
    $("uiWord").addEventListener("click", function(ev){
      if(!SPLIT || splitDone || busy) return;
      var t = ev.target;
      if(!t || !t.getAttribute || t.getAttribute("data-gap") === null) return;
      var at = parseInt(t.getAttribute("data-gap"), 10);
      if(!isFinite(at)) return;
      var i = splitAt.indexOf(at);
      if(i === -1) splitAt.push(at); else splitAt.splice(i, 1);
      t.classList.toggle("on", i === -1);
      $("uiFrontNote").textContent = SPLIT_NOTE;
      snd.click();
    });

    Core.wireTaps($("uiWordBack"), function(){ return tapList; }, function(piece, i, el){
      if(!phAudio) return;
      hushMeaning();
      var at = idx, w = tapWord, tapped = cardNo;
      // The piece, then the whole word — the part on its own is only
      // useful next to the thing it is part of.
      Core.playLit(phAudio, el, piece.tokens, 220, function(ok){
        if(!ok || !w) return;
        if(!SPEAK){
          // A recording waits inside its player, so a new card stops it.
          if(tapped === cardNo && playing() && flipped && hasClip(w)) wAudio.play(w, 200);
          return;
        }
        setTimeout(function(){
          // Only if that card is still up and face up: a later card's word
          // would be read before the student had tried it.
          if(playing() && flipped && idx === at && queue[idx] === w) say(w, SLOW_RATE);
        }, 200);
      });
    });

    Core.wireMeaning($("uiMeaning"), function(text){
      if(!flipped) return;
      say(text, NORMAL_RATE);
      meaningReading = true;
    });

    /* Outcome reporting — the same optional contract as the other three
       engines, so one scheduler (practice.js) can drive all four. Here
       "correct" is the student's own rating: Got it on the flip. Reported
       once per card, when it's rated or skipped. */
    var onResult  = typeof cfg.onResult === "function" ? cfg.onResult : null;
    var onHeard   = typeof cfg.onHeard === "function" ? cfg.onHeard : null;
    var onFinish  = typeof cfg.onFinish === "function" ? cfg.onFinish : null;
    var nextRound = typeof cfg.nextRound === "function" ? cfg.nextRound : null;
    /* The 4th argument is this engine's alone: the other three can't time
       an answer (a mic answer's clock includes the recogniser, a typed
       one includes the typing) and simply don't pass it. */
    function report(word, correct, ms){
      if(!onResult) return;
      try{ onResult(word, !!correct, 0, { ms: ms || 0 }); }catch(e){}
    }
    // Same contract as Say It's: what the mic returned on a card the
    // student rated "Not yet". Nothing scores it; the teacher reads it.
    function reportHeard(word, text){
      if(!onHeard || !text) return;
      try{ onHeard(word, text); }catch(e){}
    }

    var shuffleOn = true;
    try{
      var savedShuffle = localStorage.getItem("cardShuffle");
      if(savedShuffle !== null) shuffleOn = savedShuffle === "1";
    }catch(e){}
    // Which list the student was working on last time. Stored per page so two
    // flash-card games don't fight over one setting.
    var deckKey = "cardDeck:" + location.pathname;
    try{
      var savedDeck = parseInt(localStorage.getItem(deckKey), 10);
      if(isFinite(savedDeck) && savedDeck >= 0 && savedDeck < CHOICES.length) deckIdx = savedDeck;
    }catch(e){}

    /* ---------------- audio blips ---------------- */
    var snd = Core.sounds();
    var sndFlip = function(){ snd.beep([520,720],0.09); };

    /* ---------------- speech ----------------
       The voice itself is picked once for the whole site in game-core.js;
       what happens around an utterance is the engine's own business, which
       is why say() lives here. */
    function say(text, rate){
      if(!window.speechSynthesis) return;
      meaningReading = false;
      try{
        // Cancel first: a student hammering "Hear it again" should hear the
        // newest read immediately, not a queue of stacked-up ones.
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.rate = rate || NORMAL_RATE;
        var v = Core.voice();
        if(v) u.voice = v;
        window.speechSynthesis.speak(u);
      }catch(e){}
    }

    // The meaning must not talk over what comes after its card.
    function hushMeaning(){
      if(meaningReading && window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
      meaningReading = false;
    }

    // The word reads specifically, as opposed to the directions: these are
    // the places the card speaks the answer, and the only ones speak:false
    // turns off. There a recording stands in, after `delay` ms so it does
    // not start on the beep that came with it.
    function sayWord(text, rate, delay){
      if(SPEAK) say(text, rate);
      else if(hasClip(text)) wAudio.play(text, delay || 0);
    }

    /* ---------------- screens ---------------- */
    function show(id){
      ["s-start","s-play","s-end"].forEach(function(s){ $(s).classList.toggle("on", s===id); });
      if(id === "s-start"){ renderComeback(); renderSpeed(); }
    }
    function playing(){ return $("s-play").classList.contains("on"); }

    // Unlike the other two engines, a missing speechSynthesis doesn't stop
    // this game: the card still shows the word and the student still reads
    // it. Only the check-yourself read is lost, so this warns and lets them
    // play on rather than disabling Start.
    // (A list with recordings doesn't need the synthesiser for its words.)
    if(!window.speechSynthesis && !CLIPS){
      var warn = $("compatWarn");
      warn.style.display = "block";
      warn.innerHTML = "<b>This browser can't talk.</b> The cards still work — you just won't hear the word when you " +
                       "flip one. For the read-aloud check, open this page in <b>Google Chrome</b>.";
    }

    /* ---------------- the persistent comeback deck ----------------
       Keyed by pathname so each flash-card page keeps its own deck, and so a
       deck can never be read by a game with a different word list. */
    var comebackKey = Core.comebackKey("card", cfg.listId || location.pathname);
    var comebackList = [];    // the deck the button will play, built at render time

    var comeback = Core.comebackStore(comebackKey);
    // Written after every answer, so leaving mid-round keeps it. The round's
    // own copy of the deck, made in startGame (Core.comebackRound).
    var deckRound = null;
    function persistComeback(){ deckRound.save(mastered, missed, Date.now()); }

    /* ---------------- render ---------------- */
    function renderCombo(){
      var m = comboMultiplier(streak);
      $("uiCombo").textContent = m > 1 ? "×" + m + " combo!" : "";
    }

    // Before the flip: one button, one key, nothing that gives the word away.
    // After it: the two ratings, and only then the "hear it again" button.
    function renderFace(){
      // Only a "Not yet" waits, so say its rating again: this rewrites the
      // class, and the red edge was gone before anyone saw it.
      $("flipCard").className = "flip" + (flipped ? " flipped" : "") +
        (waiting ? (splitRight ? " rated-yes" : " rated-no") : "") + (holdTimer ? " held" : "");
      $("flipBack").setAttribute("aria-hidden", flipped ? "false" : "true");
      // Invisible while face down: that also keeps its button from Tab and
      // from a screen reader, which the turned-away face alone does not.
      $("uiMeaning").style.visibility = flipped ? "" : "hidden";
      if(SPLIT){
        // No self-rating: the split is either right or it isn't, so the
        // only button is the one that checks it.
        $("btnFlip").style.display = flipped ? "none" : "";
        // Already checked while it is held. Hidden, not removed, so nothing moves.
        $("btnFlip").style.visibility = holdTimer ? "hidden" : "";
        $("btnFlip").innerHTML = Core.icon("scissors") + "Check the split";
        $("btnGot").style.display  = "none";
        $("btnMiss").style.display = "none";
        $("btnNext").style.display = waiting ? "" : "none";
        $("rateRow").setAttribute("aria-label", holdTimer ? "Turn the card" : flipped ? "Next word" : "Check the split");
        $("btnHear").style.display = (flipped && SPEAK) ? "" : "none";
        $("uiKeyhint").innerHTML = holdTimer
          ? "Press <kbd>Enter</kbd> to turn the card."
          : flipped
          ? "Say it out loud, then press <kbd>Enter</kbd> for the next word."
          : "Click between the letters, then press <kbd>Enter</kbd>.";
        return;
      }
      $("btnFlip").style.display = flipped ? "none" : "";
      $("btnGot").style.display  = flipped && !waiting ? "" : "none";
      $("btnMiss").style.display = flipped && !waiting ? "" : "none";
      $("btnNext").style.display = waiting ? "" : "none";
      $("rateRow").setAttribute("aria-label", waiting ? "Next card" : "Rate yourself");
      $("btnHear").style.display = (flipped && (SPEAK || hasClip(queue[idx]))) ? "" : "none";
      $("uiKeyhint").innerHTML = waiting
        ? "Press <kbd>Space</kbd> for the next card."
        : flipped
        ? "Press <kbd>1</kbd> if you got it, <kbd>2</kbd> if you didn't."
        : "Press <kbd>Space</kbd> to flip the card.";
    }

    /* What the mic caught, and which button it points at. No transcript
       means no line and no suggestion — an empty mic must look like the
       game has always looked, not like a broken feature. */
    function showHeard(){
      if(!listenOn || !heardText){ $("uiHeard").hidden = true; return; }
      var word = queue[idx];
      var said = Core.normalize(heardText);
      if(!said){ $("uiHeard").hidden = true; return; }
      $("uiHeard").innerHTML = "I heard: <i>" + Core.escapeHtml(said) + "</i>";
      $("uiHeard").hidden = false;
      // Nonsense words have no dictionary entry to come back as, so the
      // recogniser returns the nearest real word and only a phonetic
      // comparison is fair. Real words are judged on the word.
      var ok = judgeHeard(heardText, word, HOMOPHONES, !SPEAK, SOUNDALIKES);
      $(ok ? "btnGot" : "btnMiss").classList.add("suggest");
    }

    function render(){
      var w = queue[idx];
      hush();       // the last card's word must not be heard over this one
      cardNo++;
      if(wAudio) wAudio.load(w);
      else loadWords();
      flipped = false;
      waiting = false;
      splitRight = false;
      // textContent, not innerHTML — these lists carry apostrophes and
      // periods (they'd, Mrs.) and nothing here needs markup.
      if(SPLIT){
        splitAt = [];
        splitDone = false;
        renderSplit();
        $("uiFrontHint").textContent = "Where does it split?";
        // There is no flip in Split it; the button below is the check.
        $("uiFrontNote").textContent = SPLIT_NOTE;
      } else {
      var sentence = contextFor(w);
      if(sentence){
        $("uiWord").innerHTML = contextMarkup(sentence, w);
        $("uiWord").className = "word sentence";
        $("uiFrontHint").textContent = "Read the sentence out loud";
      } else {
        $("uiWord").textContent = w;
        $("uiWord").className = "word";
        $("uiFrontHint").textContent = "Read it out loud";
      }
      }
      // The back is always the word alone — the sentence was the question.
      Core.markWordCase($("uiWord"), w);
      Core.markWordCase($("uiWordBack"), w);
      // The front is the plain word — the student has to read it cold.
      // The back is where the syllable split earns its keep, showing HOW
      // the word came apart once they've already had their go at it.
      var chunks = Object.prototype.hasOwnProperty.call(CHUNKS, w) ? CHUNKS[w] : null;
      var heart = heartOf(w);
      /* What it means, under the word on the back. Filled now, so the card
         doesn't grow as it turns; renderFace() keeps it invisible until the
         flip. Not in the speed round (about pace) or Split it (about where
         the word breaks). */
      $("flipInner").classList.toggle("hasmeaning",
        Core.showMeaning($("uiMeaning"), speedRound || SPLIT ? null : MEANINGS, w));
      /* With the clips available the back of the card is pressable: each
         syllable, or each sound on a one-syllable word, plays itself and
         then the whole word. A student who has been told a word twice and
         still can't read it usually can't hear which part they are
         getting wrong, and this is the cheapest way to find out. */
      /* Not on an irregular list. tapPieces sounds a word out by rule,
         and by rule "said" is S·EY·D — pressing the card played "sayed",
         next to the red letters saying that is exactly the part you
         can't sound out. Those cards show the heart letters and nothing
         to press. */
      var canTap = !!phAudio && !IRREGULAR;
      if(canTap){
        tapWord = w;
        tapList = Core.tapPieces(w, chunks);
        $("uiWordBack").innerHTML = Core.tapMarkup(tapList, heart, chunks ? Core.chunkSep : "");
      }
      else if(chunks) $("uiWordBack").innerHTML = Core.chunkMarkup(chunks, heart);
      else if(heart) $("uiWordBack").innerHTML = Core.heartMarkup(w, heart);
      else $("uiWordBack").textContent = w;
      $("uiBackHint").textContent = heart && !chunks
        ? "Remember the red letters. They don't sound the way they look."
        : canTap ? "Tap a part of the word to hear it."
        : "Did you read it right?";
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      $("uiCount").textContent = (idx+1) + "/" + queue.length;
      prog.update(idx/queue.length*100);
      $("uiFast").hidden = true;
      $("uiHeard").hidden = true;
      $("btnGot").classList.remove("suggest");
      $("btnMiss").classList.remove("suggest");
      renderFace();
      $("btnFlip").focus();
      // Last, so the clock starts when the card is actually on screen and
      // not while the rest of the HUD is still being written.
      shownAt = now();
      flipMs = 0;
      awayThisCard = !!document.hidden;
      /* A new card, a new answer: whatever was said about the last one is
         forgotten before the mic comes back. hold() rather than a plain
         start() so the previous card's read-aloud has stopped coming out
         of the speakers before the mic is open to hear it. */
      heardText = "";
      haveSelf = false;
      $("btnSelf").style.display = "none";
      if(selfRec && selfRec.available()){ selfRec.drop(); selfRec.start(); }
      if(listenOn && window.EIListen){
        window.EIListen.clear();
        window.EIListen.start();
        window.EIListen.hold(SPEECH_SETTLE_MS);
      }
      armSpeedFlip();
    }

    /* In a speed round the card flips itself. The point of that round is
       recognition at pace, and a card that waits forever lets a student
       work the word out — which is the thing being timed. */
    function armSpeedFlip(){
      if(speedTimer){ clearTimeout(speedTimer); speedTimer = null; }
      if(!speedRound) return;
      speedTimer = setTimeout(function(){ speedTimer = null; flip(true); }, SPEED_FLIP_MS);
    }

    /* ---------------- game flow ---------------- */
    function startGame(list, isSpeed){
      speedRound = !!isSpeed;
      list = plainList(list);
      queue = shuffleOn ? shuffled(list) : list.slice();
      idx = 0; score = 0; streak = 0; best = 0; right = 0;
      missed = []; mastered = []; busy = false; waiting = false;
      deckRound = Core.comebackRound(comeback);
      fastCount = 0;
      ctxTick = 0;
      show("s-play");
      render();
      armRecorder();
    }

    /* Listen left on from last time: nobody clicks the toggle, which was the
       only place the recorder was enabled, so Hear yourself never showed.
       Only with Listen on, so a student who never turned it on is not asked
       for the microphone by this. The card up when it is ready, if it is
       still face down, is recorded from then. */
    function armRecorder(){
      if(!listenOn || !selfRec || selfRec.available()) return;
      selfRec.enable().then(function(ok){
        if(ok && listenOn && playing() && !flipped) selfRec.start();
      });
    }

    /* A spelled-out red word ("s. a. i. d. said", at 0.75) runs 4-6 s,
       longer than the beat below. With Listen on, the next card opened the
       mic ~400 ms after rendering, on the computer's own voice. After a Not
       yet in the speed round, the next card came up with the voice still
       spelling the last word. So the beat is the least wait, and in those
       two cases (Listen on, or `afterVoice`) the card then waits for the
       voice to stop. Got it with Listen off does not wait: the speed round
       is about pace. The cap is for a browser that leaves `speaking` stuck
       on, which must not stall the game. */
    var SPEECH_WAIT_MAX = 9000;
    function scheduleNext(ms, afterVoice){
      if(pending) clearTimeout(pending);
      pending = setTimeout(function(){
        pending = null;
        function go(){ busy = false; next(); }
        if(!(window.speechSynthesis && (afterVoice || (listenOn && window.EIListen)))){ go(); return; }
        var since = now();
        (function wait(){
          var talking = false;
          try{ talking = !!(window.speechSynthesis.speaking || window.speechSynthesis.pending); }catch(e){}
          if(!talking || now() - since >= SPEECH_WAIT_MAX){ pending = null; go(); return; }
          pending = setTimeout(wait, 120);
        })();
      }, ms);
    }

    function next(){
      hushMeaning();
      idx++;
      if(idx >= queue.length){ finish(); return; }
      render();
    }

    /* byTimer is the speed round's own turn. It saves no time: 2 s is under
       adaptive.js's SLOW_MS, so a word the student needed 4-5 s for was
       averaged down by each Got it until it counted as "at pace". Tested
       against true because the Flip button hands this a click event. */
    function flip(byTimer){
      if(busy || flipped) return;
      if(SPLIT){ checkSplit(); return; }
      if(speedTimer){ clearTimeout(speedTimer); speedTimer = null; }
      flipMs = byTimer === true ? 0 : timedMs(shownAt ? now() - shownAt : 0, awayThisCard);
      flipped = true;
      renderFace();
      if(flipMs && flipMs < FAST_MS){ fastCount++; $("uiFast").hidden = false; }
      sndFlip();
      /* Stop listening BEFORE the card speaks. The recogniser would
         happily transcribe the computer's own read of the word and hand
         it back as the student's answer, which would mark every card
         correct. */
      if(listenOn && window.EIListen) window.EIListen.stop();
      if(selfRec && selfRec.available()){
        selfRec.stop().then(function(ok){
          haveSelf = !!ok;
          if(ok && flipped) $("btnSelf").style.display = "";
        });
      }
      showHeard();
      // The word is spoken only now, on the way over — before the flip it
      // would be the answer, after it it's the check.
      sayWord(queue[idx], NORMAL_RATE, 250);
      /* Focus goes to the row, not to "Got it". With the button focused,
         Space — the key that just flipped the card, and the key a student
         is still pressing when a speed-round card turns itself over — was
         a click on "Got it", so Space-Space rated every word as known.
         From the row, Space does nothing, 1 and 2 rate, and Tab lands on
         "Got it" next. */
      $("rateRow").focus();
    }

    /* Checking a split. The answer is the entry's own syllable marks, so
       the list is the answer key and nothing here has to know anything
       about syllables. A word with no dots has the perfectly good answer
       "no splits", which is why this compares SETS of positions rather
       than strings. A right split turns the card at once. A wrong one is
       scored at once too, but the card waits (turnHeld). Either way the
       turned card then waits for Next: reading the parts at the slow rate
       takes longer than the old timer, and the card asks the student to say
       the word out loud. */
    function chunksOf(word){
      return Object.prototype.hasOwnProperty.call(CHUNKS, word) ? CHUNKS[word] : null;
    }

    function checkSplit(){
      if(busy || splitDone) return;
      var word = queue[idx];
      var want = boundariesOf(chunksOf(word) || [word]);
      /* Nothing marked on a word that has parts is not an answer. It was
         scored and saved as a miss, often for a word nobody had read yet:
         an Enter meant for the word before. */
      if(want.length && !splitAt.length){
        $("uiFrontNote").textContent = "Click between the letters first.";
        return;
      }
      var ok = sameSplit(splitAt, want);
      splitDone = true;
      splitRight = ok;
      busy = true;
      flipped = ok;
      if(!ok){
        heldAt = now();
        holdTimer = setTimeout(turnHeld, SPLIT_HOLD_MS);
      }
      renderFace();

      right += ok ? 1 : 0;
      report(word, ok, flipMs);
      if(ok){
        streak++;
        if(streak > best) best = streak;
        var pts = pointsFor(streak);
        var mult = comboMultiplier(streak);
        var milestone = streak % 5 === 0;
        score += pts;
        if(mastered.indexOf(word) === -1) mastered.push(word);
        persistComeback();
        $("flipCard").className = "flip flipped rated-yes";
        $("uiBackHint").innerHTML = "<b>+" + pts + " points</b>" + (mult > 1 ? " (×" + mult + " combo)" : "") +
          " — now say it out loud.";
        $("uiScore").textContent = score;
        $("uiStreak").textContent = streak;
        renderCombo();
        if(milestone){
          Core.popup($("popup"), streak + " in a row!", "var(--accent)", true);
          Core.confettiBurst($("cardStage"), 18);
          snd.combo();
        } else {
          Core.popup($("popup"), "✓ +" + pts, "var(--good)");
          snd.good();
        }
        readSplit(word);
        waitForNext();
      } else {
        streak = 0;
        $("uiStreak").textContent = 0;
        renderCombo();
        if(missed.indexOf(word) === -1) missed.push(word);
        persistComeback();
        // The gaps the student marked and didn't need go red where they
        // are; the ones they missed slide in gold. Both stay on the front
        // face, next to the letters they belong between.
        markSplitAnswer(want);
        $("uiFrontNote").textContent = "The gold lines show the split.";
        $("uiBackHint").textContent = "Here's where it comes apart. Say it out loud.";
        Core.popup($("popup"), "✗", "var(--bad)");
        snd.bad();
        // The last card's read may still be going; this card's comes with the turn.
        if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
        /* The focus was on the Check button or a gap, and both are gone
           now. From the row, Enter and Space turn the card. */
        $("rateRow").focus();
      }
    }

    // A missed split turns over: after SPLIT_HOLD_MS, or sooner on a press.
    function turnHeld(){
      dropHold();
      flipped = true;
      readSplit(queue[idx]);
      waitForNext();
      // The front keeps its red edge as it turns away.
      $("flipCard").className += " held";
    }

    function pressTurn(){
      if(now() - heldAt >= NEXT_GUARD_MS) turnHeld();
    }

    function dropHold(){
      if(holdTimer){ clearTimeout(holdTimer); holdTimer = null; }
    }

    // The back shows the dotted word either way — that IS the answer.
    function readSplit(word){
      if(!SPEAK) return;
      var chunks = chunksOf(word);
      if(chunks) sayChunks(chunks, word);
      else sayWord(word, SLOW_RATE);
    }

    // Marks the correct split on the front face, over the student's own.
    function markSplitAnswer(want){
      Array.prototype.forEach.call($("uiWord").querySelectorAll("[data-gap]"), function(g){
        var at = parseInt(g.getAttribute("data-gap"), 10);
        g.disabled = true;
        g.classList.remove("on");
        if(want.indexOf(at) !== -1) g.classList.add("want");
        else if(splitAt.indexOf(at) !== -1) g.classList.add("miss");
      });
    }

    /* "fan, tas, tic" and then the whole word — two utterances queued
       rather than two say() calls, since say() cancels whatever is
       already talking. */
    function sayChunks(chunks, word){
      if(!SPEAK || !window.speechSynthesis) return;
      try{
        window.speechSynthesis.cancel();
        var v = Core.voice();
        var u1 = new SpeechSynthesisUtterance(chunks.join(", "));
        var u2 = new SpeechSynthesisUtterance(word);
        u1.lang = u2.lang = "en-US";
        u1.rate = 0.7; u2.rate = NORMAL_RATE;
        if(v){ u1.voice = v; u2.voice = v; }
        window.speechSynthesis.speak(u1);
        window.speechSynthesis.speak(u2);
      }catch(e){}
    }

    function rate(gotIt){
      if(busy || !flipped) return;
      busy = true;
      hushMeaning();
      var word = queue[idx];
      // Only a "Got it" carries a time. adaptive.js ignores the clock on a
      // wrong answer anyway; not sending it keeps that decision in one place.
      report(word, gotIt, gotIt ? flipMs : 0);
      if(gotIt){
        right++;
        streak++;
        if(streak > best) best = streak;
        var pts = pointsFor(streak);
        var mult = comboMultiplier(streak);
        var milestone = streak % 5 === 0;
        score += pts;
        if(mastered.indexOf(word) === -1) mastered.push(word);
        persistComeback();
        $("flipCard").className = "flip flipped rated-yes";
        $("uiBackHint").innerHTML = "<b>+" + pts + " points</b>" + (mult > 1 ? " (×" + mult + " combo)" : "");
        $("uiScore").textContent = score;
        $("uiStreak").textContent = streak;
        renderCombo();
        if(milestone){
          Core.popup($("popup"), streak + " in a row!", "var(--accent)", true);
          Core.confettiBurst($("cardStage"), 18);
          snd.combo();
        } else {
          Core.popup($("popup"), "✓ +" + pts, "var(--good)");
          snd.good();
        }
      } else {
        streak = 0;
        $("uiStreak").textContent = 0;
        renderCombo();
        // "fast" beside a miss reads as praise for it. The count still has it.
        $("uiFast").hidden = true;
        if(missed.indexOf(word) === -1) missed.push(word);
        persistComeback();
        // Only on a miss: a transcript that matched teaches nobody anything.
        reportHeard(word, heardText);
        $("flipCard").className = "flip flipped rated-no";
        // No scolding, and no "wrong" — a card you didn't know yet is the
        // entire reason to be here, and it's coming back either way.
        $("uiBackHint").textContent = "That one comes back. Say it once more." +
          (speedRound ? "" : " Then press Next.");
        Core.popup($("popup"), "✗", "var(--bad)");
        snd.bad();
        /* For a word with heart letters the slow read isn't the lesson —
           the spelling is. "s. a. i. d. said", one utterance, because four
           utterances come out as four separate thoughts. */
        if(heartOf(word)) sayWord(Core.spellOut(word), SLOW_RATE);
        else sayWord(word, SLOW_RATE, 350);    // a recording: after the beep (340 ms)
      }
      // A miss waits for Next. Not in the speed round, which is about pace.
      if(!gotIt && !speedRound){ waitForNext(); return; }
      // A miss that gets here is the speed round's: wait out its spelling,
      // and with a recording leave a second longer to say the word back.
      scheduleNext(gotIt ? 900 : hasClip(word) ? 2600 : 1600, !gotIt);
    }

    function waitForNext(){
      waiting = true;          // busy stays true: the card is rated
      waitSince = now();
      renderFace();
      /* Focus on the row, never on Next, for the reason it isn't put on
         "Got it" after a flip: a second Space would press it unread. */
      $("rateRow").focus();
    }

    function goNext(){
      if(!waiting) return;
      waiting = false;
      busy = false;
      // The slow read may still be going, and the next card opens the mic.
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
      next();
    }

    // Next from its button, Space or Enter. A double press or double click
    // on "Not yet" must not carry on through the card it just asked to stay.
    function pressNext(){
      if(now() - waitSince >= NEXT_GUARD_MS) goNext();
    }

    function finish(){
      if(pending){ clearTimeout(pending); pending = null; }
      if(speedTimer){ clearTimeout(speedTimer); speedTimer = null; }
      dropHold();
      hush();
      cardNo++;
      // The round is over; the mic has no business staying open on the
      // end screen. It comes back with the next card.
      if(window.EIListen) window.EIListen.stop();
      // Nor the recorder: a round can end on a card still face down.
      if(selfRec) selfRec.drop();
      busy = false;
      waiting = false;
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
      persistComeback();
      if(onFinish && queue.length){ try{ onFinish({ right: right, total: queue.length }); }catch(e){} }
      refreshMastered();
      renderSpeed();
      show("s-end");
      $("uiFScore").textContent = score;
      $("uiFRight").textContent = right + "/" + queue.length;
      $("uiFStreak").textContent = best;
      $("uiFFast").textContent = fastCount + " of " + queue.length;
      var pct = queue.length ? Math.round(right/queue.length*100) : 0;
      var perfect = queue.length > 0 && right === queue.length;
      $("uiTitle").textContent = perfect ? "Perfect round!"
                               : pct >= 90 ? "You know these!"
                               : pct >= 70 ? "Nice work!"
                               : "Good practice!";
      /* "On sight" is true of real words flipped and rated. It is not true
         of Split it (the student marks a split, and "right" means the
         split matched), or of made-up words (nobody can know one on
         sight), and Split it has no clock, so no Fast count. */
      var what = SPLIT ? "You split " + right + " of " + queue.length + " words right"
               : SELF_CHECK ? "You read " + right + " of " + queue.length + " made-up words right"
               : "You knew " + right + " of " + queue.length + " words on sight";
      // Ended on the first card: nothing was tried, so no "0 of 0".
      $("uiSummary").textContent = queue.length ? what + " (" + pct + "%)." : "";
      $("uiFFast").parentNode.style.display = SPLIT ? "none" : "";

      Core.renderStars($("uiStars"), pct);
      var block = $("missBlock"), grid = $("uiMissed");
      grid.innerHTML = "";
      if(missed.length){
        block.style.display = "block";
        missed.forEach(function(word){
          var d = document.createElement("div");
          d.className = "chip";
          d.textContent = word;
          grid.appendChild(d);
        });
        $("btnRetryMissed").style.display = "";
      } else {
        block.style.display = "none";
        $("btnRetryMissed").style.display = "none";
      }
      $("btnPick").style.display = CHOICES.length > 1 ? "" : "none";
      // Confetti only for a perfect round: a good one is already marked by its stars.
      if(perfect) Core.confettiBurst($("s-end").querySelector(".card"), 26);
      $("btnHomeEnd").href = Core.homeHref();
      snd.win();
      $("btnAgain").focus();
    }

    // Reads the intro line, the note box and every step on the start screen,
    // in order — pulled live from the DOM (textContent strips the <b>/<kbd>
    // markup for us) so this never drifts out of sync with the visible
    // directions.
    /* One utterance per fragment rather than one glued string. Reading
       the intro with .textContent used to swallow its <br>, welding two
       sentences into a run-on, and joining fragments that already end in
       full stops doubled the punctuation up. Core.directionParts does the
       walk for all four engines now, so a fix lands in one place. */
    function sayParts(parts){
      if(!window.speechSynthesis) return;
      parts = (parts || []).filter(function(p){ return p; });
      if(!parts.length) return;
      try{
        window.speechSynthesis.cancel();
        parts.forEach(function(text){
          var u = new SpeechSynthesisUtterance(text);
          u.lang = "en-US";
          u.rate = NORMAL_RATE;
          var v = Core.voice();
          if(v) u.voice = v;
          window.speechSynthesis.speak(u);
        });
      }catch(e){}
    }
    function readDirections(){
      sayParts(Core.directionParts($("s-start")));
    }

    /* ---------------- events ---------------- */
    // Greyed out rather than silently dead on a browser that can't speak.
    if(!window.speechSynthesis) $("btnDirections").disabled = true;
    else $("btnDirections").addEventListener("click", readDirections);

    function renderPicker(){
      var picker = $("deckPicker");
      if(!picker) return;
      picker.innerHTML = "";
      CHOICES.forEach(function(choice, i){
        var b = document.createElement("button");
        b.type = "button";
        b.className = "deckbtn" + (i === deckIdx ? " on" : "");
        b.textContent = choice.name;
        var n = document.createElement("span");
        n.className = "n";
        n.textContent = choice.count;
        b.appendChild(n);
        b.addEventListener("click", function(){
          deckIdx = i;
          try{ localStorage.setItem(deckKey, String(i)); }catch(e){}
          renderPicker();
          snd.click();
        });
        picker.appendChild(b);
      });
    }
    renderPicker();

    function renderShuffle(){
      $("shufLbl").textContent = shuffleOn ? "On" : "Off";
    }

    /* ---------------- the Listen toggle ----------------
       Off by default and remembered per device, like Shuffle and Voice.
       Off is not a degraded mode: it is what this game has always been,
       and everything about the flip works the same without a mic. */
    // Not in Split it either: a Listen left on from the cards started the mic
    // there, and there is no Got it or Not yet for it to point at.
    function listenAvailable(){ return !SELF_CHECK && !SPLIT && !!(window.EIListen && window.EIListen.available()); }

    function listenNote(text, bad){
      var el = $("listenNote");
      el.hidden = !text;
      el.className = "listennote" + (bad ? " bad" : "");
      el.innerHTML = text || "";
    }

    function renderListen(){
      $("btnListen").style.display = listenAvailable() ? "" : "none";
      $("lisLbl").textContent = listenOn ? "On" : "Off";
    }

    // Chrome asks for the microphone the first time recognition starts, so
    // the toggle is where the prompt happens — not in the middle of a card.
    function setListen(on){
      listenOn = !!on && listenAvailable();
      try{ localStorage.setItem("cardListen", listenOn ? "1" : "0"); }catch(e){}
      if(listenOn){
        window.EIListen.start();
        // The mic prompt is happening right here anyway.
        if(selfRec) selfRec.enable();
        listenNote("Click <b>Allow</b> if Chrome asks for the microphone. " +
                   "The card still waits for you — the mic only suggests which button to press.");
      } else {
        if(window.EIListen) window.EIListen.stop();
        if(selfRec) selfRec.release();
        listenNote("");
      }
      renderListen();
    }

    if(listenAvailable()){
      try{ listenOn = localStorage.getItem("cardListen") === "1"; }catch(e){ listenOn = false; }
      window.EIListen.onTranscript(function(text){
        // Only while the front is up: after the flip the page is about to
        // say the word itself, and that is not the student's answer.
        if(!flipped) heardText = text;
      });
      window.EIListen.onError(function(name){
        if(name === "not-allowed" || name === "service-not-allowed"){
          listenOn = false;
          try{ localStorage.setItem("cardListen", "0"); }catch(e){}
          renderListen();
          listenNote("<b>Microphone blocked.</b> Click the lock icon or the mic icon next to the web address. " +
                     "Turn the microphone on. Then reload this page. The cards work fine without it.", true);
        } else if(name === "network"){
          listenOn = false;
          renderListen();
          listenNote("<b>No connection.</b> Listening needs the internet. The cards work fine without it.", true);
        } else if(name === "audio-capture"){
          listenOn = false;
          renderListen();
          listenNote("<b>No microphone found.</b> The cards work fine without it.", true);
        } else if(name === "language-not-supported"){
          listenOn = false;
          renderListen();
          listenNote("<b>This browser can't listen in this language.</b> The cards work fine without it.", true);
        }
      });
      if(listenOn) window.EIListen.start();
    }
    renderListen();
    $("btnListen").addEventListener("click", function(){ snd.click(); setListen(!listenOn); });
    $("btnShuffle").addEventListener("click", function(){
      shuffleOn = !shuffleOn;
      try{ localStorage.setItem("cardShuffle", shuffleOn ? "1" : "0"); }catch(e){}
      renderShuffle();
    });
    renderShuffle();

    // The deck is rebuilt at Start rather than at pick time, so the Mixed
    // deck is a fresh draw every round.
    function currentDeck(){
      var choice = CHOICES[deckIdx] || CHOICES[0];
      return choice ? choice.build() : [];
    }
    function playPending(){
      var list = pendingList;
      pendingList = null;
      startGame(list && list.length ? list : currentDeck());
    }

    $("btnStart").addEventListener("click", function(){
      snd.click();
      var list = currentDeck();
      if(list.length) startGame(list);
    });

    function renderComeback(){
      comebackList = Core.comebackDeck(comeback.read(), Core.comebackCap);
      $("btnComeback").style.display = comebackList.length ? "" : "none";
      $("cbCount").textContent = comebackList.length;
    }
    $("btnComeback").addEventListener("click", function(){
      if(!comebackList.length) return;
      pendingList = comebackList.slice();
      playPending();
    });
    renderComeback();

    /* ---- speed round ----
       A deck of nothing but words this student already owns. As practice
       it would be pointless; as a fluency drill it is the only thing on
       the site that asks "can you read this without thinking about it",
       and the answer changes long after accuracy has stopped moving. The
       cards flip themselves, so there is no waiting the clock out. */
    /* Never in Split it: a speed round flips the card by itself after two
       seconds, and in Split it that flip is the check, so a half-finished
       split would be saved as a miss. */
    function renderSpeed(){
      var deck = masteredDeck();
      $("btnSpeed").style.display = !SPLIT && deck.length >= SPEED_MIN ? "" : "none";
      $("spCount").textContent = deck.length;
    }
    $("btnSpeed").addEventListener("click", function(){
      var deck = masteredDeck();
      if(SPLIT || deck.length < SPEED_MIN) return;
      snd.click();
      startGame(shuffleOn ? shuffled(deck) : deck, true);
    });
    renderSpeed();

    $("btnFlip").addEventListener("click", flip);
    // The card itself is the biggest target on the screen, so it flips too —
    // but only on the way over. Once it's face-up, clicking it must not
    // count as a rating.
    // In Split it a click never checks. There the gaps between the letters
    // are buttons INSIDE this card, so a click on one bubbled up to here and
    // checked the answer after the first split — a three-syllable word could
    // not be got right. Only the button and Enter check; a click on a missed
    // split that is being held turns it.
    $("flipCard").addEventListener("click", function(){
      if(SPLIT){ if(holdTimer) pressTurn(); return; }
      if(!flipped) flip();
    });
    $("btnGot").addEventListener("click", function(){ rate(true); });
    $("btnMiss").addEventListener("click", function(){ rate(false); });
    $("btnNext").addEventListener("click", pressNext);

    $("btnHear").addEventListener("click", function(){
      if(!flipped) return;
      sayWord(queue[idx], SLOW_RATE);
    });

    /* Plays the student back, then reads the word properly. A student who
       marked themselves "Got it" and hears something else has learned
       more in four seconds than any message could tell them. */
    $("btnSelf").addEventListener("click", function(){
      if(!haveSelf || !selfRec) return;
      $("btnSelf").disabled = true;
      // The playback outlives a "Not yet" advance. Read back the word
      // this card showed, and only if it is still the card on screen — a
      // new card must not be spoken while it is face up.
      var at = idx, w = queue[idx];
      selfRec.play().then(function(){
        $("btnSelf").disabled = false;
        if(idx === at && queue[idx] === w) sayWord(w, SLOW_RATE);
      });
    });
    Core.onePress($("btnSkip"));
    // A skipped card counts as missed: the student didn't know it, whatever
    // the reason, so it belongs in the comeback deck.
    $("btnSkip").addEventListener("click", function(){
      // After Not yet, or a checked split, the card is already rated, so
      // Skip is just Next.
      if(waiting){ goNext(); return; }
      // So is a missed split that hasn't turned: it must not turn, or speak,
      // over the next word.
      if(holdTimer){
        dropHold();
        busy = false;
        if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
        next();
        return;
      }
      if(busy) return;
      var t = queue[idx];
      if(missed.indexOf(t) === -1) missed.push(t);
      persistComeback();
      report(t, false);
      streak = 0;
      next();
    });
    $("btnQuit").addEventListener("click", function(){
      // Only the cards actually seen count toward the round's total, so
      // ending early doesn't score as a pile of misses.
      // A card rated a moment ago (busy, waiting to advance) is already
      // in right/score, so it stays in the total.
      queue = queue.slice(0, busy ? idx + 1 : idx);
      finish();
    });
    // With a scheduler attached, "Practice again" asks it for a fresh set;
    // a queued comeback/missed list still takes precedence via playPending.
    $("btnAgain").addEventListener("click", function(){
      var list = null;
      if(nextRound && !pendingList){ try{ list = nextRound(); }catch(e){ list = null; } }
      if(list && list.length) startGame(list); else playPending();
    });
    $("btnRetryMissed").addEventListener("click", function(){
      var list = missed.slice();
      if(list.length) startGame(list);
    });
    $("btnPick").addEventListener("click", function(){ show("s-start"); $("btnStart").focus(); });

    document.addEventListener("keydown", function(e){
      if(!playing()) return;
      // A focused button handles Space and Enter natively — stepping in there
      // would fire the same action twice. Only those two keys: 1, 2 and H
      // are the game's own and have to work wherever the focus is, or a
      // click on "Hear it again" leaves the answer keys dead.
      var onButton = e.target && e.target.tagName === "BUTTON";
      if(e.ctrlKey || e.metaKey || e.altKey) return;
      if(e.key === " " || e.key === "Enter"){
        // A held key is one press: held from "Not yet" it must not press
        // Next, or the next card's Flip.
        if(e.repeat){ e.preventDefault(); return; }
        /* In Split it the gaps between the letters are buttons, and the
           one just clicked keeps the focus. Space toggles it, as a button
           should; Enter is "check the word", as the hint under the card
           says — left to the button it would un-split the last gap. */
        var onGap = onButton && SPLIT && e.target.getAttribute("data-gap") !== null;
        if(onButton && !(onGap && e.key === "Enter")) return;
        e.preventDefault();
        if(holdTimer){ pressTurn(); return; }
        // pressNext also ignores a press that was on its way to turn a
        // missed split, which had just turned by itself.
        if(waiting){ pressNext(); return; }
        if(!flipped) flip();
        return;
      }
      if(!flipped) return;
      if(e.key === "1"){ e.preventDefault(); rate(true); }
      else if(e.key === "2"){ e.preventDefault(); rate(false); }
      else if(e.key === "h" || e.key === "H"){ e.preventDefault(); sayWord(queue[idx], SLOW_RATE); }
    });

    window.addEventListener("beforeunload", function(){
      // Home during a held split: the next page can be slow to arrive, and
      // the card must not turn and speak while it does. holdTimer stays set,
      // so if the page stays after all, a press still turns the card.
      if(holdTimer) clearTimeout(holdTimer);
      hush();
      if(window.EIListen) window.EIListen.stop();
      if(selfRec) selfRec.release();
      // speechSynthesis is window-global — a word mid-utterance would
      // otherwise keep talking over the next page for a beat.
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
    });

    loadWords();
    $("btnStart").focus();
  }

  // _internals exposes the pure, state-free helpers for tests.html.
  // Not part of the public game API — don't build games against it.
  return {
    start: start,
    _internals: {
      judgeHeard: judgeHeard,
      contextMarkup: contextMarkup,
      boundariesOf: boundariesOf,
      sameSplit: sameSplit,
      timedMs: timedMs,
      maxFlipMs: MAX_FLIP_MS,
      dedupeWords: Core.dedupeWords,
      sampleWords: Core.sampleWords,
      comboMultiplier: Core.comboMultiplier,
      pointsFor: Core.pointsFor,
      sanitizeComeback: Core.sanitizeComeback,
      comebackMerge: Core.comebackMerge,
      comebackMastered: Core.comebackMastered,
      comebackDeck: Core.comebackDeck,
      comebackCap: Core.comebackCap,
      mixSize: MIX_SIZE
    }
  };
})();
