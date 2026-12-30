/* Shared engine for the "say the word" blend games.
 *
 * A game page supplies a word list and which end of the word the blend is
 * on; everything else — screens, scoring, the mic check meter, the
 * always-on microphone, speech matching — lives here.
 *
 *   BlendGame.start({
 *     title: "Starting Blends",   // glyph: "mic" puts a line icon after it
 *     blend: "start",              // "start" or "end"
 *     words: ["blip","crop", ...]
 *   });
 *
 * With cfg.selfCheck (the Nonsense list, 2026-12-16) this engine does not
 * listen at all: the student reads the word aloud, presses Check, sees the
 * word's sounds, and rates themselves Got it / Not yet, as on the flash
 * cards. No microphone, no permission prompt, no recogniser, no mic-check
 * screen. A recogniser returns only real words, so on a made-up one it
 * scored a right reading and a wrong one alike. See `selfCheck` in
 * word-lists.js for the measurement. Everything below that is about the
 * mic is for the lists that still listen.
 *
 * With cfg.wordClips too (the same list, 2026-12-30) there is a recording
 * of each word (GameCore.wordAudio; the synthesiser would say "verb" for
 * "vab"). It plays only after the student has tried the word: at Check
 * after the sounds, after a tapped sound, on Hear it again / H, and once
 * more on Not yet. Nothing queued for a card may sound on another one.
 */
window.BlendGame = (function(){
  "use strict";

  // What this engine takes from game-core.js. Aliased once here rather than
  // reached through GameCore at every call site, so the code below reads the
  // same as it did when these lived in this file — and so the list of what's
  // shared is in one visible place. What ISN'T shared is everything to do
  // with the microphone: say() and the beeps have to coordinate with a live
  // recognizer, so they stay here and hand the core a mic-hold callback.
  var Core = window.GameCore;
  var shuffled        = Core.shuffled,
      comboMultiplier = Core.comboMultiplier,
      pointsFor       = Core.pointsFor;

  var MIC_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/>' +
      '<path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.92V21a1 1 0 1 0 2 0v-3.08A7 7 0 0 0 19 11z"/>' +
    '</svg>';

  /* ---------------- phonetic matching ----------------
     The encoder itself — phonemes(), the spans behind them, the edit
     distance, transcript normalising and the ACCEPT table — lives in
     game-core.js now, because the cards page has to judge a spoken answer
     without loading this engine and the phoneme clips are keyed by the
     same tokens. Aliased here the way dedupeWords is, so the matching code
     below reads exactly as it did when the encoder lived in this file.
     What stays is what only Say It does: slicing the blend out of a word,
     and the level rules for how much drift a match forgives. */
  var phonemes         = Core.phonemes,
      phonemeSpans     = Core.phonemeSpans,
      isVowelPhone     = Core.isVowelPhone,
      phoneticDistance = Core.phoneticDistance,
      normalize        = Core.normalize,
      findPhonemeSeq   = Core.findPhonemeSeq,
      ACCEPT           = Core.ACCEPT,
      NUM_WORDS        = Core.numberWords;

  function blendPart(word, atStart, blendLength){
    return atStart ? word.slice(0, blendLength) : word.slice(-blendLength);
  }

  // diagnose()'s seven kinds as something that fits on a chip. Deliberately
  // the student's words, not a phonics term: the end screen is read by the
  // student first and the teacher second.
  var KIND_LABEL = {
    blend: "blend", sound: "the sound", vowel: "vowel", consonant: "consonant",
    missing: "dropped a sound", extra: "extra sound", other: "read it slower"
  };

  // True if `heard` sounds more like some OTHER word in the same list than
  // it sounds like `target` — i.e. the distance budget below only forgives
  // an error when the target is still the best explanation for what was
  // heard. Without this, "honk" (heard) passes for "hunk" (target) at
  // Regular purely because the vowel swap fits the budget, even though
  // "honk" is sitting right there in the list as its own word.
  function closerToAnotherWord(hRest, hBlend, target, distToTarget, wordList, atStart, blendLength){
    for(var i=0;i<wordList.length;i++){
      var w = wordList[i];
      if(w === target) continue;
      var wBlend = phonemes(blendPart(w, atStart, blendLength));
      if(wBlend.join(" ") !== hBlend.join(" ")) continue;
      var wFull = phonemes(w);
      var wRest = atStart ? wFull.slice(wBlend.length) : wFull.slice(0, wFull.length - wBlend.length);
      if(phoneticDistance(Core.expandPhonemes(hRest), Core.expandPhonemes(wRest)) < distToTarget) return true;
    }
    return false;
  }

  function wordMatchesCore(heard, target, level, atStart, blendLength, wordList, soundSeq, homophones){
    /* `heard` arrives normalised (lowercase, no punctuation); the target
       is the list entry as written. "Mrs." and "Wednesday" never equal
       "mrs" and "wednesday" unless the target is folded the same way. */
    var plainTarget = normalize(target);
    if(heard === plainTarget) return true;
    /* Before the level rules, not after: a homophone is not a near miss
       the game is being generous about, it is the same sound. No listener
       separates "to" from "two" either, and a student who reads the card
       correctly must not be marked wrong because the recogniser guessed
       the other spelling. Accepted at Challenge for the same reason. */
    if(homophones && Core.sameHomophone(heard, target, homophones)) return true;
    /* Also before the level rules, for the same reason. An ACCEPT entry
       is a transcript the recogniser returns when the word WAS read
       right ("tenth" for "tent") — its mistake, not the student's, and
       not a near miss either. This used to sit below the line under it,
       which made the table dead in Say It: the one mode whose misheard
       transcripts reach the dashboard, and so the one place a teacher
       adding an entry expects it to work. */
    if(ACCEPT[plainTarget] && ACCEPT[plainTarget].indexOf(heard) !== -1) return true;
    if(level === 0) return false;                              // Challenge: exact only

    var hFull = phonemes(heard), tFull = phonemes(target);
    var hBlend, hRest, tRest;

    if(soundSeq){
      // "sound" mode: the target sound (e.g. the oi/oy diphthong) can land
      // anywhere in the word, not just the start or end, so it's located by
      // searching the phoneme array rather than slicing fixed letter
      // positions. It still must be exactly right, same principle as a
      // start/end blend — that's the skill being practiced.
      var tIdx = findPhonemeSeq(tFull, soundSeq);
      if(tIdx === -1) return false;
      tRest = tFull.slice(0, tIdx).concat(tFull.slice(tIdx + soundSeq.length));
      var hIdx = findPhonemeSeq(hFull, soundSeq);
      if(hIdx === -1) return false;
      hBlend = soundSeq;
      hRest = hFull.slice(0, hIdx).concat(hFull.slice(hIdx + soundSeq.length));
    } else {
      // The blend must match exactly in phoneme space — stricter and fairer
      // than a letter check: "krab" now passes for "crab" (K-R = K-R), but
      // "bled" still never passes for "bred" (B-L vs B-R).
      hBlend = phonemes(blendPart(heard, atStart, blendLength));
      var tBlend = phonemes(blendPart(target, atStart, blendLength));
      if(hBlend.join(" ") !== tBlend.join(" ")) return false;

      // Slice the *whole word's* phonemes rather than re-encoding the
      // leftover letters on their own — otherwise a remainder that happens to
      // end in "e" (e.g. "vest" minus the "st" blend leaves "ve") gets misread
      // as a silent word-final e that was never actually there.
      hRest = atStart ? hFull.slice(hBlend.length) : hFull.slice(0, hFull.length - hBlend.length);
      tRest = atStart ? tFull.slice(hBlend.length) : tFull.slice(0, tFull.length - hBlend.length);
    }

    // x and qu opened out into the two sounds they are, so "ticks" can
    // match "tix" — see spokenMatch in game-core.js.
    var distToTarget = phoneticDistance(Core.expandPhonemes(hRest), Core.expandPhonemes(tRest));
    if(distToTarget <= 1){
      if(!soundSeq && wordList && closerToAnotherWord(hRest, hBlend, target, distToTarget, wordList, atStart, blendLength)) return false;
      return true;
    }

    return false;
  }

  /* opts = { soundalikes, join } — both off unless a list asks.

     Two different questions are asked of a transcript here, and they are
     kept apart on purpose.

     1. Is THE WORD in it? Exact, or a homophone the list names. Asked of
        every word of the transcript, so a filler, a false start or a
        self-correction costs nothing: "um crab", "cram crab".

     2. (Made-up words only — level 1.) Does it SOUND like the word?
        Asked once, of the whole transcript with its fillers out, and
        only if that is a single word at least as long as the target.
        Asking it of every word would let chatter read the card: "it" is
        one sound from "rit", "on" from "pon", "hmm" from "hom", and
        "I give up" would be a correct reading of "rup". */
  function isMatchCore(heardText, target, level, atStart, blendLength, wordList, soundSeq, homophones, opts){
    opts = opts || {};
    var said = normalize(heardText);
    // A sound-alike that is on no list ("no" for "know") — the whole
    // transcript only. See Core.soundsLike for why not its words.
    if(opts.soundalikes && Core.soundsLike(said, target, opts.soundalikes)) return true;
    // The whole transcript is a candidate before it is split, because
    // normalize folds "they would" into "they'd" and splitting undoes it.
    var tokens = said.indexOf(" ") === -1 ? [] : said.split(" ");
    var parts = [said].concat(tokens);
    /* One word that came back as two. The recogniser writes "upset" as
       "up set" and "hubcap" as "hub cap" when it likes — its split, not
       the student's — and neither half is the word. So the transcript
       closed up, and each neighbouring pair closed up, are candidates
       too. (The one-minute run has always joined pairs.)

       Only where the list asks (`join`), and only the multisyllable list
       does: its words are closed syllables, so the parts said apart are
       the same sounds as the word. On the red words that is false, and
       closing up would forgive the classic misreadings — "is land" for
       island, "fat her" for father, "no thing" for nothing. */
    if(opts.join && tokens.length > 1){
      parts.push(tokens.join(""));
      for(var k=0;k+1<tokens.length;k++) parts.push(tokens[k] + tokens[k+1]);
    }
    for(var i=0;i<parts.length;i++){
      if(parts[i] && wordMatchesCore(parts[i], target, 0, atStart, blendLength, wordList, soundSeq, homophones)) return true;
    }
    if(!level) return false;

    var attempt = Core.stripNoise(said);
    if(!attempt || attempt.indexOf(" ") !== -1) return false;
    // No pure deletions: "ed" is one sound from "ted" and is not it.
    if(Core.expandPhonemes(phonemes(attempt)).length < Core.expandPhonemes(phonemes(target)).length) return false;
    return wordMatchesCore(attempt, target, level, atStart, blendLength, wordList, soundSeq, homophones);
  }

  /* ---------------- syllable chunk parsing ----------------
     Entries in cfg.words may mark syllable boundaries with a middle dot
     ("fan·tas·tic") so the engine can scaffold the reveal on a second miss
     into its syllables instead of just re-showing the whole word.
     parseWordEntry splits an entry into the plain word — the only form
     anything outside the chunk display ever sees: phoneme matching, TTS,
     the recogniser comparison, the comeback deck, localStorage — and a
     chunks array. Entries with no dot get chunks:null and behave exactly
     as before; nothing downstream has to know the difference.

     Both functions moved to game-core.js when the cards and Match it
     engines started playing the same dotted lists: three engines needing
     the same answer to "what word is this really?" is exactly what the
     core is for. They stay exported from _internals here because that is
     where tests.html has always reached for them. */
  var CHUNK_SEP = Core.chunkSep;
  var parseWordEntry = Core.parseEntry;
  var chunkMarkup = Core.chunkMarkup;

  // One template literal rather than a hundred lines of string concatenation —
  // this is markup, and it should still read like markup.
  function shell(cfg){
    return `
  <section id="s-start" class="screen on">
    <div class="card">
      <h1>${cfg.title}${Core.icon(cfg.glyph, "ei-icon-title")}</h1>
      <p class="sub">${cfg.intro}</p>
      <div id="compatWarn" class="warn" style="display:none"></div>
      <button class="btn ghost" id="btnDirections" type="button" style="margin-bottom:16px">${Core.icon("volume-2")}Read directions aloud</button>
      <ol class="steps">${cfg.selfCheck ? `${cfg.wordClips ? `
        <li>Put on <b>headphones</b>.</li>` : ""}
        <li><b>Read</b> the word out loud.</li>
        <li>Press <b>Check</b>${cfg.wordClips ? " to hear the word" : ""}. Click it, or press <kbd>Space</kbd>.</li>
        <li>Be honest. Did you read it right? Click <b>Got it</b> or <b>Not yet</b>.</li>` : `
        <li>Put on <b>headphones with a mic</b>.</li>
        <li>Click <b>Allow</b> for the mic.</li>
        <li>Check the <b>mic meter</b>. Then start.</li>
        <li>Say each word clearly. The mic <b>stays on</b>.</li>`}
      </ol>
      ${window.GameCore.readingViewButton()}
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnStart">Start</button>
        <!-- Only rendered once there's actually a deck to practise — see
             renderComeback(). Sits next to Start because it's another
             way to start a round, not a setting. -->
        <button class="btn ghost" id="btnComeback" style="display:none">${Core.icon("repeat")}Words you missed (<span id="cbCount">0</span>)</button>
        <button class="btn ghost" id="btnShuffle">Shuffle: <span id="shufLbl">On</span></button>
        ${cfg.selfCheck ? "" : `<button class="btn ghost" id="btnVoice">Voice: <span id="voiceLbl">On</span></button>`}
      </div>
    </div>
  </section>

  ${cfg.selfCheck ? "" : `<section id="s-check" class="screen">
    <div class="card">
      <h1>Mic check</h1>
      <p class="sub">Say your name out loud. The bar should jump past the line and turn green.</p>
      <div id="checkWarn" class="warn" style="display:none"></div>
      <div class="meter"><i id="meterFill"></i><span class="mark"></span></div>
      <div class="marklbl"><span class="lo">Quiet</span><span class="at">↑ Loud enough</span><span class="hi">Too loud</span></div>
      <p class="meterMsg" id="meterMsg" aria-live="polite">Waiting for the microphone…</p>
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnPlay" disabled>Start reading</button>
        <button class="btn ghost" id="btnBack">Back</button>
      </div>
    </div>
  </section>`}

  <section id="s-play" class="screen">
    <div class="hud">
      <div class="stat"><div class="lbl">Score</div><div class="val" id="uiScore">0</div></div>
      <div class="stat"><div class="lbl">Streak</div><div class="val flame" id="uiStreak">0</div><div class="combo" id="uiCombo"></div></div>
      <div class="stat"><div class="lbl">Word</div><div class="val" id="uiCount">1/${cfg.words.length}</div></div>
    </div>
    ${cfg.progress}

    <div class="wordcard" id="wordCard">
      <div class="popup" id="popup"></div>
      <div class="hint" id="uiHint">${cfg.selfCheck ? "Read this word out loud" : "Say this word"}</div>
      <div class="word" id="uiWord"></div>${cfg.selfCheck ? `
      <div class="rate" id="rateRow" tabindex="-1" role="group" aria-label="Check yourself" style="outline:none">
        <button class="btn" id="btnCheck" type="button">Check</button>
        <button class="btn yes" id="btnGot" type="button" style="display:none">✓ Got it<span class="key">1</span></button>
        <button class="btn no" id="btnMiss" type="button" style="display:none">✗ Not yet<span class="key">2</span></button>
      </div>
      <div class="keyhint" id="uiMicState" role="status" style="margin-top:14px">Press <kbd>Space</kbd> to check.</div>
      <div class="miclabel" id="uiMic" aria-live="polite"></div>` : `
      <div class="micwrap">
        <button class="mic" id="btnMic" aria-label="Mute or unmute the microphone">${MIC_SVG}</button>
        <div class="keyhint" id="uiMicState" role="status">Mic is on — just say the word</div>
      </div>
      <div class="miclabel" id="uiMic" aria-live="polite">Say the word out loud</div>`}
    </div>

    <div class="toolbar">${cfg.selfCheck ? (cfg.wordClips ? `
      <button class="btn ghost" id="btnWord" type="button" style="display:none">${Core.icon("volume-2")}Hear it again</button>` : "") : `
      <button class="btn ghost" id="btnHear">${Core.icon("volume-2")}Hear it</button>
      <button class="btn ghost" id="btnSelf" style="display:none">${Core.icon("mic")}Hear yourself</button>`}
      <button class="btn ghost" id="btnSkip">Skip ▸</button>
      <button class="btn ghost" id="btnQuit">End practice</button>
    </div>
  </section>

  <section id="s-end" class="screen">
    <div class="card">
      <div class="stars" id="uiStars" aria-hidden="true"></div>
      <h2 id="uiTitle">Nice work!</h2>
      <p class="sub" id="uiSummary"></p>
      <div class="hud" style="margin-bottom:0">
        <div class="stat"><div class="lbl">Score</div><div class="val" id="uiFScore">0</div></div>
        <div class="stat"><div class="lbl">${cfg.selfCheck ? "Got it" : "Correct"}</div><div class="val" id="uiFRight">0</div></div>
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
    // cfg.words entries may be dotted ("fan·tas·tic") to carry syllable-chunk
    // data for the scaffolded reveal. Parse once here so every other line in
    // this file — matching, TTS, the comeback deck, localStorage — only ever
    // sees the plain word; no dot leaks past this point.
    //
    // The chunks are kept for every entry the game is handed, not just
    // the first draw: Practice again brings a fresh draw and the comeback deck
    // brings words from earlier days, and a word missing here loses its
    // syllable reveal. So the whole list (cfg.allWords) goes in at the
    // start, and every new draw goes through plainWords() as well.
    var CHUNKS = {};
    function plainWords(list){
      return (list || []).map(function(e){
        var p = parseWordEntry(e);
        if(p.chunks) CHUNKS[p.word] = p.chunks;
        return p.word;
      });
    }
    var WORDS = plainWords(cfg.words);
    plainWords(cfg.allWords);
    plainWords(cfg.reviewWords);   // words from finished lists (practice.js)
    function chunksFor(word){
      return Object.prototype.hasOwnProperty.call(CHUNKS, word) ? CHUNKS[word] : null;
    }
    // Whether the blend sits at the front of the word or the back.
    var atStart = cfg.blend !== "end";
    // Number of letters in the blend — 2 for today's games ("bl", "nk"), but
    // kept configurable so a future str/spl/scr game can pass 3 without
    // touching this file.
    var blendLength = cfg.blendLength === undefined ? 2 : cfg.blendLength;
    /* speak: false (the nonsense list) — the computer never says the word.
       A synthesiser handed "vab" guesses at it, so every place this game
       says the word — Hear it, the H key, the reveal, the tap-to-hear,
       "Yes — vab!", the replay after Hear yourself — would read the
       student a wrong answer. The coach still talks; it just never says
       the word. Same switch, same reason, as the cards and Blend it. */
    var SPEAK = cfg.speak !== false;
    /* selfCheck: nothing listens. See the header, and `selfCheck` in
       word-lists.js. Every mic path below is closed behind this one flag
       (armMic and holdMic return at once; nothing starts the mic loop;
       the mic-check screen is never built), so no future edit can open a
       recogniser on a list that is checked by the student. */
    var SELF_CHECK = !!cfg.selfCheck;
    // The recordings of the words (header). Read only in a self-check.
    var WORD_CLIPS = SELF_CHECK && !!cfg.wordClips;
    // The one calm progress track every game shares (GameCore.progress).
    var prog = Core.progress();
    // "sound" mode (cfg.blend === "sound"): the target phoneme (e.g. "OY"
    // for oi/oy) can land anywhere in the word instead of a fixed start/end
    // position — see findPhonemeSeq. cfg.highlight is the regex used to show
    // the matching letters on the word card.
    var soundSeq = cfg.sound ? [cfg.sound] : null;
    var highlightRe = cfg.highlight || null;

    /* ---------------- outcome reporting (optional) ----------------
       The engine stays storage-agnostic: it announces what happened and
       has no idea whether anyone is listening. EIPractice passes these in
       to feed the adaptive scheduler; a page that calls start() directly
       passes nothing and behaves exactly as it always did.

         onResult(word, firstTryCorrect, tries)  once per word, per visit
         onHeard(word, transcript)               on every miss, so the
                                                 teacher can see what the
                                                 recogniser actually heard
         onFinish({right, total})                once per round
         nextRound()                             a fresh word list for
                                                 "Practice again", so the
                                                 second round re-weights
                                                 instead of replaying the
                                                 first one's picks

       Reported at the three points a word is actually FINISHED with —
       right, missed twice, or skipped — never on the first miss, so the
       retry doesn't get counted as its own answer. */
    var onResult   = typeof cfg.onResult === "function" ? cfg.onResult : null;
    var onHeard    = typeof cfg.onHeard === "function" ? cfg.onHeard : null;
    var onFinish   = typeof cfg.onFinish === "function" ? cfg.onFinish : null;
    var nextRound  = typeof cfg.nextRound === "function" ? cfg.nextRound : null;
    function report(word, correct, tryCount, opts){
      if(!onResult) return;
      try{ onResult(word, !!correct, tryCount|0, opts || {}); }catch(e){}
    }
    // Every miss, not just the reveal: the first wrong transcript is often
    // the honest one, and the retry is where the student has already been
    // told to slow down.
    function reportHeard(word, text){
      if(!onHeard || !text) return;
      try{ onHeard(word, text); }catch(e){}
    }

    var mount = document.getElementById(cfg.mount || "app");
    mount.className = "wrap";
    mount.innerHTML = shell({
      title: cfg.title,
      glyph: cfg.glyph,
      intro: cfg.intro || "Say each word out loud.<br>The computer tells you if you're right.",
      words: WORDS,
      selfCheck: SELF_CHECK,
      wordClips: WORD_CLIPS,
      progress: prog.markup()
    });
    // The Reading view panel is markup the core supplied; the core wires it.
    Core.mountReadingView();

    /* Bound once to the word, not to each piece: the reveal rewrites its
       contents on every miss. */
    Core.wireTaps(document.getElementById("uiWord"), function(){ return revealPieces; },
      function(piece, i, el){
        if(!phAudio) return;
        sayBackClock();
        var tapped = cardNo;
        holdMic(phAudio.estimate(piece.tokens, 220) + 900);
        Core.playLit(phAudio, el, piece.tokens, 220, function(ok){
          // The part, then the whole — a piece on its own is only useful
          // next to the thing it is part of.
          // (Not on a list the computer can't say: the sounds are recorded
          // clips and stay; only the synthesised whole word goes.)
          if(ok && revealWord && SPEAK) setTimeout(function(){ say(revealWord, { rate: 0.85 }); }, 200);
          // A recorded word waits inside its player, so a new card stops it.
          else if(ok && tapped === cardNo) sayWordClip(200);
        });
      });

    /* ---------------- state ---------------- */
    var queue = [], idx = 0, score = 0, streak = 0, best = 0, right = 0;
    var missed = [], missKind = {}, tries = 0, busy = false;
    /* Hear it was pressed on the word now on screen. A word read right
       after hearing it is help, not a first try: it still shows Correct
       and scores, but it is reported as not first try, so it can't make
       a word solid or take it out of the comeback deck (2026-12-03). */
    var helped = false;
    /* Words skipped while the mic was down (see micDown). They are left
       out of the round: no miss, no chip, and not in the total. */
    var unheard = 0;
    // Right-word-but-unsure results on the word now on screen. See onresult.
    var quietReads = 0, quietIdx = -1;
    var lastInterim = null;   // { slot, idx, text }: the newest unfinalised guess for the word on screen (see rec.onend)
    /* Self-check only. `checked`: Check was pressed on the word now on
       screen, so the two ratings are showing. */
    var checked = false;
    var advance = null;   // the timer that moves on after feedback; cleared by finish()
    /* Moved on by every new card and by the end of a round. Whatever is
       queued for a card notes it, and does nothing on any other. (idx alone
       won't do: Practice again starts at 0, maybe on the same word.) */
    var cardNo = 0;
    /* Say it back. After the second miss the word is shown and read aloud,
       and the student says it once before the game moves on. It is
       practice, not an answer: the miss was already reported, and nothing
       here touches the score, the streak or the record. Two wrong tries,
       a Skip, or SAYBACK_MS without a match moves on, so it never traps. */
    var sayBack = false, sayBackMisses = 0, sayBackTimer = null;
    var SAYBACK_MS = 10000;
    /* The ten seconds, from now. Started again by anything that shows the
       student is still working on the word (a tapped sound, Hear it, Hear
       yourself, a wrong say-back): it moved on in the middle of a tap. It
       doesn't run while the page is hidden. */
    function sayBackClock(){
      if(!sayBack) return;
      if(sayBackTimer) clearTimeout(sayBackTimer);
      sayBackTimer = null;
      if(document.hidden) return;
      sayBackTimer = setTimeout(function(){
        sayBackTimer = null;
        if(sayBack && playing()) moveOnFromSayBack("Let's move on.");
      }, SAYBACK_MS);
    }

    var shuffleOn = true;
    try{
      var savedShuffle = localStorage.getItem("blendShuffle");
      if(savedShuffle !== null) shuffleOn = savedShuffle === "1";
    }catch(e){}

    // Off by default — correctness is shown visually (checkmark/cross + glow),
    // voice is an opt-in extra for students who want spoken praise/coaching.
    var voiceOn = false;
    try{
      var savedVoice = localStorage.getItem("blendVoice");
      if(savedVoice !== null) voiceOn = savedVoice === "1";
    }catch(e){}

    /* ---------------- the persistent comeback deck ----------------
       Keyed by page path so every game keeps its own deck — trouble with
       final blends has nothing to do with the oi/oy list, and a shared key
       would mix them. Both accessors swallow their errors: with storage
       unavailable (private mode, quota, a locked-down profile) the deck is
       simply always empty and the button never appears. */
    var comebackKey = Core.comebackKey("blend", cfg.listId || location.pathname);
    var comebackList = [];    // the deck the button will play, built at render time
    var mastered = [];        // this round's first-try-correct words
    // Which list "Start reading" on the mic-check screen will use — the full
    // word list or the comeback deck, depending on which button got us here.
    var pendingList = WORDS;

    var comeback = Core.comebackStore(comebackKey);
    // Written after every answer, so leaving mid-round keeps it. The round's
    // own copy of the deck, made in startGame (Core.comebackRound).
    var deckRound = null;
    function persistComeback(){ deckRound.save(mastered, missed, Date.now()); }

    /* mic state: micOn is the session-wide switch (mic stays on once the game
       starts); listening is whether recognition is actually running now. */
    var micOn = false, listening = false, restartOnEnd = false;
    var rec = null, restartTimer = null, tickTimer = null, rearmTimer = null;
    // Which recogniser results belong to the word on screen, and how to
    // ride out a dropped second of Wi-Fi. Both explained in game-core.js.
    var gate = Core.resultGate(), net = Core.netRetry(), sessionNetErr = false;
    /* What to tell the student when a problem, not the student, switched
       the mic off: blocked, no microphone, no connection. "" otherwise.
       Set only together with micOn = false, and cleared whenever the mic
       is switched on again, so a mic still broken just says so again. */
    var micFault = "";
    // When a recogniser error means stop (Core.micGiveUp explains).
    var micStop = Core.micGiveUp();
    function micFailed(html){
      micFault = html;
      micOn = false;
      stopListening();
      $("uiMic").innerHTML = html;
    }
    /* The game can't hear the student right now, and not by their
       choice: the mic failed, or a dropped connection is being waited
       out. A Skip then is not a miss (M3 of the 2026-12-03 review). A
       mic the student muted is their choice, and Skip is a miss as ever. */
    function micDown(){ return !!micFault || (micOn && net.failing()); }
    function micSwitch(){
      micOn = !micOn;
      if(micOn){ micFault = ""; micStop.ok(); }
      if(!micOn) stopListening(); else armMic();
      updateMicUI();
    }

    /* audio-output gate: the mic is held off while the computer makes sound so
       it never hears its own beeps or the "Hear it" voice. */
    var holdUntil = 0, speaking = false;
    /* "Hear yourself" playing: the student's own voice is coming out of the
       speakers and must not be judged as a new try. A flag rather than a
       holdMic() length, because a hold can only be made longer and this one
       has to end when the clip does. SELF_MAX is for a browser that never
       says it did. */
    var clipPlaying = null, SELF_MAX = 20000;

    var $ = function(id){ return document.getElementById(id); };
    var now = function(){ return Date.now(); };

    /* ---------------- audio blips ----------------
       Held off the mic for however long the sound will actually play, plus a
       little slack for the speakers and the room, so the game never
       transcribes itself. keepAlive=true: a beep is just a tone, never
       mistaken for a word, so there's no need to tear down an already-running
       recognizer for it — doing that anyway was the main cause of the "say it
       twice" lag, since every restart pays the recognition engine's connect
       delay again. */
    var snd = Core.sounds({ onPlay: function(ms){ holdMic(ms + 180, true); } });

    /* ---------------- screens ---------------- */
    function show(id){
      ["s-start","s-check","s-play","s-end"].forEach(function(s){ if($(s)) $(s).classList.toggle("on", s===id); });
      // The deck changes every round, so the button and its count are rebuilt
      // whenever the start screen comes back into view — hooking it here
      // rather than on each caller means no path can leave a stale count.
      if(id === "s-start") renderComeback();
    }
    function playing(){ return $("s-play").classList.contains("on"); }

    /* ---------------- speech support ---------------- */
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    // Self-check never looks for a recogniser: a browser without one plays it as well as any.
    if(!SR && !SELF_CHECK){
      var w = $("compatWarn");
      w.style.display = "block";
      w.innerHTML = "<b>This browser can't listen.</b> Open this page in <b>Google Chrome</b> on the Chromebook. " +
                    "Speech recognition needs Chrome and an internet connection.";
      $("btnStart").disabled = true;
    }

    /* ---------------- helpers ---------------- */
    // A real word has to come back exactly right to be marked correct —
    // no forgiving near-misses, since saying the word is the whole point.
    //
    // A made-up word can't be held to that. "vab" has no dictionary entry
    // for the recogniser to return, so it returns the nearest real word
    // ("verb") and an exact match is a bar no student could clear. A list
    // that sets `phonetic: true` is judged by sound instead: within one
    // sound of the target, and not closer to another word on the list
    // (so "sig" never passes for "sug"). Only the nonsense list sets it —
    // the same switch, for the same reason, as Blend it and the
    // one-minute run. See isMatchCore for what is and isn't forgiven.
    var level = cfg.phonetic ? 1 : 0;
    /* "Another word on the list" has to mean the LIST. cfg.words is one
       round — 18 of the 40 — and judged against that alone, "rit" passed
       for "sug" in every round "sig" hadn't been drawn into. practice.js
       passes the whole list as allWords; a page that calls start()
       directly falls back to the words it gave. */
    var GUARD_WORDS = (cfg.allWords && cfg.allWords.length)
      ? cfg.allWords.map(function(e){ return parseWordEntry(e).word; })
      : null;

    /* The phoneme clips, if they are on the server. The reveal uses them
       to make the word pressable; without them it just shows the word,
       which is what it always did. */
    var phAudio = null;
    Core.phonemeAudio().then(function(p){ phAudio = p; });
    var revealPieces = [], revealWord = "";

    /* The word recordings, or null while they load or if there are none.
       Asked for again at each new card until they answer. */
    var wAudio = null, sayRun = 0;
    function loadWords(){
      if(!WORD_CLIPS || wAudio) return;
      Core.wordAudio().then(function(p){
        if(!p) return;
        wAudio = p;
        if(playing()) p.load(queue[idx]);
      });
    }
    function hasClip(word){ return !!(wAudio && wAudio.has(word)); }
    /* The recording of the word on screen, after `delay` ms (so it never
       starts on a beep), with all its pieces lit while it plays. */
    function sayWordClip(delay){
      var word = queue[idx];
      if(!hasClip(word)) return;
      var whole = $("uiWord").querySelector(".tapword"), run = ++sayRun;
      if(whole) whole.classList.add("saying");
      wAudio.play(word, delay).then(function(){
        if(whole && run === sayRun) whole.classList.remove("saying");
      });
    }
    /* Stop whatever recording this card has playing or waiting. Only a
       wordClips list has anything that must not outlive its card. */
    function hush(){
      if(!WORD_CLIPS) return;
      if(wAudio) wAudio.cancel();
      if(phAudio) phAudio.cancel();
    }

    /* Recording the student, in memory, for as long as one word is on
       screen. Enabled only after the mic check — the permission prompt
       has already happened by then, so this never causes a second one. */
    var selfRec = Core.selfRecorder();
    var haveSelf = false;
    // A fresh recording, for the try the student is about to make.
    function recordTry(){ if(selfRec && selfRec.available() && playing()) selfRec.start(); }

    /* Homophone groups, where the list carries them. Only the red words do
       — and only they need to: their near-misses are words that sound
       identical ("to"/"two"), while the phonics lists' near-misses are
       minimal pairs ("sled"/"bled") whose difference is the whole exercise.
       (Their few same-sounding spellings, "heard" for herd, are in
       SOUNDALIKES below.) */
    var HOMOPHONES = cfg.homophones || null;
    var SOUNDALIKES = cfg.soundalikes || null;
    /* A list of words the spelling rules get wrong (the red words). The
       reveal's two helpers — "which part went wrong" and the pressable
       sounds — both run on phonemes(), which sounds "said" out as
       "sayed". On such a list they are switched off rather than wrong. */
    var IRREGULAR = !!cfg.irregular;

    function blendOf(word){ return atStart ? word.slice(0,blendLength) : word.slice(-blendLength); }

    function markup(word){
      if(highlightRe){
        var m = highlightRe.exec(word);
        if(!m) return word;
        return word.slice(0, m.index) + '<span class="blend">' + m[0] + '</span>' + word.slice(m.index + m[0].length);
      }
      return atStart
        ? '<span class="blend">' + word.slice(0,blendLength) + '</span>' + word.slice(blendLength)
        : word.slice(0, word.length-blendLength) + '<span class="blend">' + word.slice(-blendLength) + '</span>';
    }

    /* The reveal's own highlight: the letters diagnose() blamed, in the
       accent colour, over the top of whatever markup() would have drawn.
       markup() colours the blend being practised — the same colour on
       every word, so it fades into the background. This one moves. */
    function dxMarkup(word, span){
      if(!span) return markup(word);
      var a = Math.max(0, span[0]), b = Math.min(word.length, span[1]);
      if(b <= a) return markup(word);
      return Core.escapeHtml(word.slice(0, a)) +
             '<span class="dx">' + Core.escapeHtml(word.slice(a, b)) + '</span>' +
             Core.escapeHtml(word.slice(b));
    }

    /* diagnose() blamed some letters; the reveal is now made of buttons,
       so the blame goes on whichever buttons those letters fall in. Same
       gold, same meaning — it just has to survive the word being cut into
       pieces for a different reason. */
    function markDx(span){
      if(!span) return;
      revealPieces.forEach(function(p, i){
        if(p.start < span[1] && p.end > span[0]){
          var el = $("uiWord").querySelector('[data-tap="' + i + '"]');
          if(el) el.classList.add("dx");
        }
      });
    }

    // The written hint read aloud: a colon is a pause, not a word.
    function spokenHint(message){
      return String(message || "").replace(/:\s*/, ", ") + ".";
    }

    function wordMatches(heard, target){
      return wordMatchesCore(heard, target, level, atStart, blendLength, WORDS, soundSeq, HOMOPHONES);
    }

    function isMatch(heardText, target){
      return isMatchCore(heardText, target, level, atStart, blendLength, GUARD_WORDS || WORDS, soundSeq, HOMOPHONES,
                         { soundalikes: SOUNDALIKES, join: !!cfg.join });
    }

    /* ---------------- mic check + level meter ----------------
       Runs before the game so the student can see the mic is actually picking
       them up, and so the permission prompt happens here rather than in the
       middle of play. The analyser is never connected to the destination, so
       there is no chance of feedback howl. */
    var micStream = null, meterCtx = null, meterSrc = null, analyser = null;
    var meterRAF = null, meterData = null, meterPeak = 0, meterState = "";

    function meterSay(state, html){
      if(meterState === state) return;
      meterState = state;
      $("meterMsg").innerHTML = html;
    }

    function tickMeter(){
      meterRAF = requestAnimationFrame(tickMeter);
      if(!analyser) return;
      analyser.getByteTimeDomainData(meterData);
      var sum = 0;
      for(var i=0;i<meterData.length;i++){ var v = (meterData[i]-128)/128; sum += v*v; }
      var rms = Math.sqrt(sum/meterData.length);
      // Speech sits well below full scale, so curve it to make the bar lively.
      var pct = Math.min(100, Math.pow(Math.min(rms,0.35)/0.35, 0.6) * 100);
      meterPeak = Math.max(pct, meterPeak - 1.6);   // fall back slowly
      var fill = $("meterFill");
      fill.style.width = meterPeak.toFixed(1) + "%";
      if(meterPeak < 14){
        fill.style.background = "#4a5b7a";
        meterSay("quiet", "Too quiet — talk louder, or move the mic closer to your mouth.");
      } else if(meterPeak < 88){
        fill.style.background = "var(--good)";
        meterSay("good", "<b>That's the level.</b> You're ready.");
      } else {
        fill.style.background = "var(--bad)";
        meterSay("loud", "A little too loud — move the mic away from your mouth a bit.");
      }
    }

    // getUserMedia can resolve after the student has already left the check
    // screen; the token lets that late stream be dropped, not leaked.
    var checkToken = 0;
    function startMicCheck(){
      var myCheck = ++checkToken;
      show("s-check");
      meterPeak = 0; meterState = "";
      $("btnPlay").disabled = true;
      $("checkWarn").style.display = "none";
      $("meterMsg").textContent = "Waiting for the microphone…";

      if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
        $("checkWarn").style.display = "block";
        $("checkWarn").innerHTML = "<b>This browser can't show the meter,</b> but you can still practice.";
        $("btnPlay").disabled = false;
        return;
      }

      navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
        if(myCheck !== checkToken){
          try{ stream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){}
          return;
        }
        micStream = stream;
        var C = window.AudioContext || window.webkitAudioContext;
        if(!C){ $("btnPlay").disabled = false; return; }
        meterCtx = new C();
        if(meterCtx.state === "suspended") meterCtx.resume();
        meterSrc = meterCtx.createMediaStreamSource(stream);
        analyser = meterCtx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.5;
        meterData = new Uint8Array(analyser.fftSize);
        meterSrc.connect(analyser);          // deliberately not to destination
        $("btnPlay").disabled = false;
        meterSay("quiet", "Too quiet — talk louder, or move the mic closer to your mouth.");
        tickMeter();
      }).catch(function(err){
        var name = err && err.name;
        $("checkWarn").style.display = "block";
        $("checkWarn").innerHTML = (name === "NotAllowedError" || name === "SecurityError")
          ? "<b>Microphone blocked.</b> Click the lock icon or the mic icon next to the web address. Turn the microphone on. Then reload this page."
          : "<b>No microphone found.</b> Plug in the headset, then reload this page.";
        $("meterMsg").textContent = "";
        // Don't dead-end the student — the game shows its own mic message too.
        $("btnPlay").disabled = false;
      });
    }

    // Release the mic before the game starts — speech recognition opens its own.
    function stopMicCheck(){
      if(SELF_CHECK) return;      // there is no mic-check screen
      checkToken++;
      if(meterRAF){ cancelAnimationFrame(meterRAF); meterRAF = null; }
      if(meterSrc){ try{ meterSrc.disconnect(); }catch(e){} meterSrc = null; }
      analyser = null;
      if(meterCtx){ try{ meterCtx.close(); }catch(e){} meterCtx = null; }
      if(micStream){
        try{ micStream.getTracks().forEach(function(t){ t.stop(); }); }catch(e){}
        micStream = null;
      }
      $("meterFill").style.width = "0";
    }

    /* ---------------- render ---------------- */
    // The badge under the streak number — only visible once the multiplier
    // is actually doing something, so ×1 shows nothing.
    function renderCombo(){
      var m = comboMultiplier(streak);
      $("uiCombo").textContent = m > 1 ? "×" + m + " combo!" : "";
    }
    function render(){
      var w = queue[idx];
      hush();       // the last card's word must not be heard over this one
      cardNo++;
      if(wAudio) wAudio.load(w);
      else loadWords();
      $("uiWord").innerHTML = markup(w);
      Core.markWordCase($("uiWord"), w);
      // Anything the recogniser is still saying about the last word stays
      // with the last word.
      gate.nextItem();
      lastInterim = null;
      quietReads = 0;
      helped = false;
      revealPieces = []; revealWord = "";
      // A new word, a new recording. The old one is dropped rather than
      // kept: nothing here is worth keeping past the card it belongs to.
      haveSelf = false;
      if($("btnSelf")) $("btnSelf").style.display = "none";
      // drop() also stops the last card's clip if it is still playing.
      if(selfRec){ selfRec.drop(); recordTry(); }
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      $("uiCount").textContent = (idx+1) + "/" + queue.length;
      prog.update((idx)/queue.length*100);
      $("wordCard").className = "wordcard";
      // With the mic down, the reason stays on screen: it is why Skip
      // is the only way on, and why a Skip then isn't a miss.
      if(SELF_CHECK) renderSelfFace();
      else $("uiMic").innerHTML = micFault || "Say the word out loud";
      $("btnSkip").textContent = "Skip ▸";
    }

    /* ---------------- self-check ----------------
       A new word: Check is the one button, and nothing gives the sounds
       away. Nothing is timed (see selfRate). */
    function renderSelfFace(){
      checked = false;
      $("wordCard").className = "wordcard";
      $("uiHint").textContent = "Read this word out loud";
      $("uiMic").innerHTML = "";
      $("uiMicState").innerHTML = "Press <kbd>Space</kbd> to check.";
      $("btnCheck").style.display = "";
      $("btnGot").style.display = "none";
      $("btnMiss").style.display = "none";
      if($("btnWord")) $("btnWord").style.display = "none";   // nothing to hear before Check
      $("btnCheck").focus();
    }

    /* Check: the word's sounds, one after another, each piece lighting as
       its clip plays (the same pieces tap-to-hear makes), then the word
       from its recording (never the synthesiser: speak: false, it says
       "verb" for "vab"), and the two ratings, which don't wait for either.
       Without the sound clips the word just stays as it was and is said;
       without the recording too, the student rates it in silence.

       The focus goes to the row, not to "Got it". With the button focused,
       Space — the key that just checked the card — was a click on "Got
       it", and Space-Space rated every word as known (card-game.js has the
       same trap, and the same fix). From the row, Space does nothing, 1
       and 2 rate, and Tab lands on "Got it" next. */
    function selfCheck(){
      if(!SELF_CHECK || checked || busy || !playing()) return;
      checked = true;
      var word = queue[idx], chunks = chunksFor(word);
      $("uiHint").textContent = "Did you read it right?";
      if(phAudio){
        revealWord = word;
        revealPieces = Core.tapPieces(word, chunks);
        $("uiWord").innerHTML = Core.tapMarkup(revealPieces, null, chunks ? CHUNK_SEP : "");
        $("uiMic").textContent = "Tap a sound to hear it.";
      }
      $("uiMicState").innerHTML = "Press <kbd>1</kbd> if you got it, <kbd>2</kbd> if you didn't.";
      $("btnCheck").style.display = "none";
      $("btnGot").style.display = "";
      $("btnMiss").style.display = "";
      snd.beep([520,720],0.09);
      $("rateRow").focus();
      if(hasClip(word)) $("btnWord").style.display = "";
      checkAloud();
    }

    // The sounds, then the word. Rating, a tapped sound, Hear it again or a
    // new card cuts it off, and then no word follows.
    function checkAloud(){
      if(!phAudio || !revealPieces.length){ sayWordClip(250); return; }   // after the Check beep
      var mine = cardNo;
      soundOut().then(function(ok){
        if(ok && mine === cardNo && !busy) sayWordClip(0);
      });
    }

    // The pieces in order, each lit while it plays. Stops if the student
    // moves on, or taps a piece (a new play cancels the one before it).
    function soundOut(){
      var mine = cardNo;
      return revealPieces.reduce(function(chain, piece, i){
        return chain.then(function(go){
          if(!go || mine !== cardNo || !playing()) return false;
          var el = $("uiWord").querySelector('[data-tap="' + i + '"]');
          return el ? Core.playLit(phAudio, el, piece.tokens, 500) : phAudio.play(piece.tokens, 500);
        });
      }, Promise.resolve(true));
    }

    /* Got it or Not yet. Reported as a card rating is, but with no time
       either way: Got it is right on the first try, Not yet is a miss.
       Nothing is timed because the clock here would be the student reading
       the word aloud and reaching for Check, not how quickly they knew it.
       That is well past adaptive.js SLOW_MS (2.5 s) on most words, so a
       time would keep them from ever becoming solid and could stall the
       sequence (blend-it-game.js's self-check is untimed for the same
       reason). Nothing was heard, so nothing goes to onHeard and there is
       no error kind. */
    function selfRate(gotIt){
      if(!SELF_CHECK || busy || !checked) return;
      busy = true;
      if(phAudio) phAudio.cancel();
      hush();       // rating cuts the word off too
      var word = queue[idx];
      report(word, gotIt, 0, null);
      if(gotIt){
        right++;
        streak++;
        if(mastered.indexOf(word) === -1) mastered.push(word);
        persistComeback();
        if(streak > best) best = streak;
        var pts = pointsFor(streak);
        var mult = comboMultiplier(streak);
        var milestone = streak > 0 && streak % 5 === 0;
        score += pts;
        $("wordCard").className = "wordcard correct";
        $("uiMic").innerHTML = "<b>+" + pts + " points</b>" + (mult > 1 ? " <b>(×" + mult + " combo)</b>" : "");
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
        advance = setTimeout(function(){ advance = null; busy = false; next(); }, 900);
      } else {
        streak = 0;
        $("uiStreak").textContent = 0;
        renderCombo();
        if(missed.indexOf(word) === -1) missed.push(word);
        persistComeback();
        $("wordCard").className = "wordcard notyet";
        // No scolding, and no "wrong": a word you didn't know yet is the
        // reason to be here, and it is coming back either way.
        $("uiMic").innerHTML = "<b>That one comes back.</b> Say it once more.";
        Core.popup($("popup"), "✗", "var(--bad)");
        snd.bad();
        // With a recording: the word once more, after the beep (it runs
        // 340 ms), and a second longer to say it back.
        var heard = hasClip(word);
        if(heard) sayWordClip(350);
        advance = setTimeout(function(){ advance = null; busy = false; next(); }, heard ? 2600 : 1600);
      }
    }
    /* ---------------- game flow ---------------- */
    function startGame(list){
      queue = shuffleOn ? shuffled(list) : list.slice();
      idx = 0; score = 0; streak = 0; best = 0; right = 0; missed = []; missKind = {}; mastered = []; tries = 0; busy = false;
      unheard = 0;
      deckRound = Core.comebackRound(comeback);
      show("s-play");
      micOn = !SELF_CHECK && !!SR;   // mic is on for the whole game from here (never, in a self-check)
      // A fresh try: a mic still broken says so again. A connection that
      // gave out last round gets its retries back, as One minute's do.
      micFault = ""; micStop.ok(); net.ok();
      render();
      if(!SELF_CHECK) startMicLoop();
    }

    function endSayBack(){
      sayBack = false; sayBackMisses = 0;
      if(sayBackTimer){ clearTimeout(sayBackTimer); sayBackTimer = null; }
    }

    function next(){
      endSayBack();
      tries = 0;
      idx++;
      if(idx >= queue.length){ finish(); return; }
      render();
    }

    function finish(){
      // End practice can land mid-feedback; the advance timer would otherwise
      // call next() into an emptied queue and finish() a second time.
      if(advance){ clearTimeout(advance); advance = null; }
      hush();
      cardNo++;
      if(selfRec) selfRec.drop();   // the clip doesn't outlive its card
      endSayBack();
      busy = false;
      micOn = false;
      stopMicLoop();
      stopListening();
      persistComeback();
      show("s-end");
      // Words the mic never had a chance at are not part of the round.
      var total = queue.length - unheard;
      $("uiFScore").textContent = score;
      $("uiFRight").textContent = right + "/" + total;
      $("uiFStreak").textContent = best;
      var pct = total ? Math.round(right/total*100) : 0;
      var perfect = total > 0 && right === total;
      // "Mic problem" only when the mic really did lose words. A student who
      // ends on the first word gets no scolding and no false alarm.
      $("uiTitle").textContent = !total ? (unheard > 0 ? "Mic problem" : "Good practice!")
                               : perfect ? "Perfect round!"
                               : pct >= 90 ? "Great reading!"
                               : pct >= 70 ? "Nice work!"
                               : "Good practice!";
      $("uiSummary").textContent = [
        total ? (SELF_CHECK ? "You read " + right + " of " + total + " words right (" + pct + "%)."
                            : "You said " + right + " of " + total + " words correctly (" + pct + "%).") : "",
        Core.unheardNote(unheard)
      ].filter(Boolean).join(" ");

      // 0–3 stars, popping in one after another. Same thresholds a game
      // would use: 3 at 90%+, 2 at 70%+, 1 at 50%+ — unearned slots still
      // render as dim outlines so a 2-star finish visibly has room to grow.
      Core.renderStars($("uiStars"), pct);
      var block = $("missBlock"), grid = $("uiMissed");
      grid.innerHTML = "";
      if(missed.length){
        block.style.display = "block";
        missed.forEach(function(w){
          var d = document.createElement("div");
          d.className = "chip";
          var wChunks = chunksFor(w);
          // Chunked words show their dotted form (fan·tas·tic) on the
          // takeaway list itself, so the practice list teaches the split —
          // words without chunk data keep the plain highlighted markup.
          if(wChunks) d.textContent = wChunks.join(CHUNK_SEP);
          else d.innerHTML = markup(w).replace(/class="blend"/g,'class="b"');
          /* One word tells you nothing; four words all tagged "vowel" tell
             you what to teach tomorrow. The tag is the same word diagnose()
             used, so the chip and the hint the student saw agree. */
          if(missKind[w]) d.innerHTML += '<span class="kind">' + Core.escapeHtml(KIND_LABEL[missKind[w]] || missKind[w]) + "</span>";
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
      if(total) snd.win();
      if(onFinish && total){ try{ onFinish({ right: right, total: total }); }catch(e){} }
      $("btnAgain").focus();
    }

    // A one-shot burst of falling confetti pieces on a good finish — pure CSS
    // animation, each piece removes itself once its fall finishes.
    // The word is finished with, so the recording of it is too. Offered
    // rather than played: a student who got it right does not need to
    // hear themselves, and one who didn't may not want to in a full room.
    function keepRecording(){
      if(!selfRec || !selfRec.available()) return;
      var card = cardNo;
      // Never back to false on the same card: a retry that recorded
      // nothing leaves the clip before it to be heard.
      selfRec.stop().then(function(ok){
        if(!ok || card !== cardNo) return;
        haveSelf = true;
        if(playing()) $("btnSelf").style.display = "";
      });
    }

    function handleCorrect(){
      busy = true;
      keepRecording();
      right++;
      streak++;
      // First try, no stumble: the word has earned its way out of the
      // comeback deck. Getting it on the retry (tries > 0) doesn't count,
      // and nor does saying it back after Hear it read it out.
      var firstTry = tries === 0 && !helped;
      if(firstTry && mastered.indexOf(queue[idx]) === -1) mastered.push(queue[idx]);
      persistComeback();
      report(queue[idx], firstTry, tries);
      if(streak > best) best = streak;
      var pts = pointsFor(streak);
      var mult = comboMultiplier(streak);
      var milestone = streak > 0 && streak % 5 === 0;
      score += pts;
      $("wordCard").className = "wordcard correct";
      $("uiMic").innerHTML = "<b>Correct!</b> +" + pts + " points" +
        (mult > 1 ? " <b>(×" + mult + " combo)</b>" : "");
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      if(milestone){
        // The full celebration: big banner, confetti in the
        // word card (it's already position:relative + overflow:hidden), and
        // a fanfare instead of the ordinary correct-beep.
        Core.popup($("popup"), streak + " in a row!", "var(--accent)", true);
        Core.confettiBurst($("wordCard"), 18);
        snd.combo();
      } else {
        Core.popup($("popup"), "✓ +" + pts, "var(--good)");
        snd.good();
      }
      if(voiceOn){
        var phrase = milestone ? (numberWord(streak) + " in a row!") : praisePhrase(queue[idx]);
        say(phrase, { rate: 1.0, pitch: 1.05 });
      }
      // Give the praise room to finish before the next word's beep cuts it off.
      advance = setTimeout(function(){ advance = null; busy = false; next(); }, voiceOn ? 1600 : 1150);
    }

    function handleWrong(heard){
      busy = true;
      keepRecording();
      streak = 0;
      $("uiStreak").textContent = 0;
      renderCombo();
      tries++;
      $("wordCard").className = "wordcard wrong";
      Core.popup($("popup"), "✗", "var(--bad)");
      snd.bad();
      var target = queue[idx];
      var targetChunks = tries >= 2 ? chunksFor(target) : null;
      var heardTxt = normalize(heard);
      reportHeard(target, heardTxt);
      /* Which part went wrong — but only on the reveal. On the first miss
         the student gets the transcript and nothing else: they are about
         to try again, and a hint they haven't asked for yet just slows
         the retry down. */
      // A list that teaches one sound (oi/oy) has no blend to practise, so
      // no blend is blamed: "call" for coil said "Look at the blend: co".
      var dx = (tries >= 2 && !IRREGULAR) ? Core.diagnose(heard, target, {
        atStart: atStart, blendLength: soundSeq ? 0 : blendLength,
        soundSeq: soundSeq, highlight: highlightRe
      }) : null;
      var msg;
      if(tries < 2){
        msg = "Not quite — try once more.";
      } else if(targetChunks){
        // Scaffold the reveal into syllables instead of just re-showing the
        // whole word — the whole point of the chunk data is to teach the
        // split, not just hand back the answer.
        msg = "The word is " + chunkMarkup(targetChunks) + ". <b>Now you say it.</b>";
      } else {
        msg = "The word is <b>" + target + "</b>. <b>Now you say it.</b>";
      }
      $("uiMic").innerHTML = msg +
        (heardTxt ? '<br><span class="heard">I heard: ' + Core.escapeHtml(heardTxt) + "</span>"
                  : '<br><span class="heard">I didn\'t catch that</span>') +
        (dx ? '<br><span class="dxmsg">' + Core.escapeHtml(dx.message) + "</span>" : "");
      if(tries >= 2){
        /* The reveal, pressable where the clips exist: each syllable (or
           each sound on a one-syllable word) plays itself. A student who
           has just been told a word twice usually cannot hear which part
           they were getting wrong, and this is where they can find out
           without anyone standing over them. */
        if(phAudio && !IRREGULAR){
          revealWord = target;
          revealPieces = Core.tapPieces(target, targetChunks);
          $("uiWord").innerHTML = Core.tapMarkup(revealPieces, null, targetChunks ? CHUNK_SEP : "");
          if(dx) markDx(dx.span);
        } else if(dx && !targetChunks){
          $("uiWord").innerHTML = dxMarkup(target, dx.span);
        }
        if(missed.indexOf(target) === -1) missed.push(target);
        persistComeback();
        if(dx) missKind[target] = dx.kind;
        // The diagnosis rides along with the result: the dashboard counts
        // these per word, and Say It is the only mode that can name one.
        report(target, false, tries, dx ? { kind: dx.kind } : null);
        /* Never on the first miss — that stays fast so the retry isn't
           slowed down. On the second, the word is read aloud whatever the
           Voice setting: a student who has just missed it twice is the one
           who most needs to hear it, and Voice starts off. The hint about
           which part went wrong stays a Voice extra. A made-up word is
           never read (SPEAK false): the student says it back from the
           letters alone. */
        var hint = voiceOn && dx ? spokenHint(dx.message) : null;
        if(!SPEAK){
          // The hint names letters, not the word, so it can still be said.
          if(hint) say(hint, { rate: 0.9 });
        } else if(targetChunks){
          sayChunked(targetChunks, target, hint);
        } else {
          say("The word is, " + target + ". " + (hint ? hint + " " : "") + "Now you say it.", { rate: 0.9 });
        }
        startSayBack();
      } else {
        var card = cardNo;
        setTimeout(function(){
          if(card !== cardNo) return;
          busy = false;
          $("wordCard").className = "wordcard";
          recordTry();   // the retry is what they will most want to hear
        }, 900);
      }
    }

    /* Listening for the say-back starts once the miss has had a moment to
       land; a spoken reveal holds the mic itself until it has finished. The
       gate floor moves up so the miss that got us here is not judged
       again as the say-back.

       With nothing spoken (a made-up word, which is never read aloud) the
       recogniser used to carry straight on, so whatever the student was
       still saying from the miss, or said before they had even seen the
       reveal, came back 900 ms later as a say-back and was marked "Not
       quite" (2026-12-01: Nonsense Words "not working"). So the session
       is ended here as a spoken reveal ends it, and a new one opens when
       busy lifts: the say-back is judged only on what is said after the
       student has been shown the word. */
    function startSayBack(){
      sayBack = true; sayBackMisses = 0;
      gate.nextItem();
      lastInterim = null;
      if(!speaking) stopListening();
      advance = setTimeout(function(){
        advance = null;
        if(!sayBack) return;
        busy = false;
        $("wordCard").className = "wordcard";
      }, 900);
      sayBackClock();
    }

    function moveOnFromSayBack(html){
      endSayBack();
      busy = true;
      $("uiMic").innerHTML = html;
      advance = setTimeout(function(){ advance = null; busy = false; next(); }, 1100);
    }

    // A final result while the student is saying the word back.
    function sayBackResult(matched, heard){
      if(matched){
        $("wordCard").className = "wordcard correct";
        snd.good();
        moveOnFromSayBack("<b>Good.</b> That's the word.");
        return;
      }
      sayBackMisses++;
      if(sayBackMisses >= 2){ moveOnFromSayBack("Let's move on."); return; }
      sayBackClock();
      $("uiMic").innerHTML = "Not quite. <b>Say it one more time.</b>" +
        '<br><span class="heard">I heard: ' + Core.escapeHtml(normalize(heard)) + "</span>";
      if(SPEAK){ say(queue[idx], { rate: 0.85 }); return; }
      /* Nothing to say, so nothing restarts the mic: do it here, and give
         the student a moment to read the line before the next take, the
         same pause the spoken word gives a real word. */
      busy = true;
      stopListening();
      advance = setTimeout(function(){ advance = null; if(sayBack) busy = false; }, 900);
    }

    /* ---------------- mic: always on while playing ----------------
       The mic is not push-to-talk. Once the game starts it listens
       continuously and only goes quiet while the computer is making sound
       (beeps or the "Hear it" voice), then comes back by itself. */

    function audioBusy(){ return speaking || !!clipPlaying || now() < holdUntil; }

    // keepAlive: leave an already-running recognizer alone (used for the
    // short UI beeps) instead of aborting it — abort only for real speech
    // (the TTS coach), which the mic must never be allowed to overhear.
    // Either way, schedule a re-arm attempt right as the hold ends, instead
    // of waiting on the polling loop, so listening resumes as fast as
    // possible.
    function holdMic(ms, keepAlive){
      if(SELF_CHECK) return;      // nothing is listening, so nothing to hold off
      var until = now() + ms;
      if(until > holdUntil) holdUntil = until;
      if(!keepAlive) stopListening();
      updateMicUI();
      if(rearmTimer) clearTimeout(rearmTimer);
      rearmTimer = setTimeout(function(){ rearmTimer = null; armMic(); }, ms + 20);
    }

    function updateMicUI(){
      var b = $("btnMic"), s = $("uiMicState");
      if(!b || !s) return;
      b.classList.remove("listening","paused","off");
      if(!micOn){
        b.classList.add("off");
        s.textContent = "Mic is off — click it (or press Space) to turn it back on";
      } else if(net.failing()){
        b.classList.add("paused");
        s.textContent = "Reconnecting to the internet…";
      } else if(listening){
        b.classList.add("listening");
        s.textContent = "Listening — say the word" + (SPEAK ? " (press H to hear it)" : "");
      } else if(clipPlaying){
        b.classList.add("paused");
        s.textContent = "Mic paused while you listen…";
      } else if(audioBusy()){
        b.classList.add("paused");
        s.textContent = "Mic paused while the computer talks…";
      } else {
        b.classList.add("paused");
        s.textContent = "Mic is on — just say the word" + (SPEAK ? " (press H to hear it)" : "");
      }
    }

    function stopListening(){
      restartOnEnd = false;
      if(restartTimer){ clearTimeout(restartTimer); restartTimer = null; }
      if(rearmTimer){ clearTimeout(rearmTimer); rearmTimer = null; }
      if(rec){ try{ rec.onresult = rec.onerror = rec.onend = null; rec.abort(); }catch(e){} rec = null; }
      listening = false;
    }

    // Called on a timer; starts recognition whenever the conditions are right.
    function armMic(){
      if(SELF_CHECK) return;      // never: see SELF_CHECK, above
      if(!SR || !micOn || listening || busy) return;
      // Not in another tab: whatever is said there is not a try at the word.
      if(!playing() || audioBusy() || document.hidden) return;

      try{ rec = new SR(); }
      catch(e){ rec = null; micFailed("Microphone not available."); updateMicUI(); return; }

      rec.lang = "en-US";
      rec.interimResults = true;   // catch the guess early, don't wait for final
      rec.continuous = true;

      listening = true;
      restartOnEnd = true;
      gate.session();
      lastInterim = null;
      quietIdx = -1;          // result indexes start again with the session
      sessionNetErr = false;

      rec.onresult = function(ev){
        gate.see(ev);           // before the busy check: a result seen now is not this word's
        net.ok();
        micStop.ok();
        if(busy) return;
        var target = queue[idx], lastFinal = null, unsure = false;
        for(var r = gate.from(ev); r < ev.results.length; r++){
          var res = ev.results[r];
          // Only the recogniser's own top-ranked guess counts. Chrome's
          // language model is biased toward common dictionary words, so a
          // lower-ranked alternative frequently contains the target word
          // even when it wasn't actually said (e.g. "mill" said, but
          // "milk" shows up further down the list) — checking every
          // alternative defeats the pronunciation check entirely. The
          // phonetic engine already supplies the intended tolerance.
          var alt = res[0];
          if(!sayBack){
            // Remembered for rec.onend, below: the latest guess for this word
            // that has not had its final.
            if(!res.isFinal) lastInterim = { slot: r, idx: idx, text: alt.transcript };
            else if(lastInterim && lastInterim.slot <= r) lastInterim = null;
          }
          if(sayBack){
            // Practice, so an unsure read of the right word is good enough.
            if(isMatch(alt.transcript, target)){ sayBackResult(true); return; }
            if(res.isFinal) lastFinal = alt.transcript;
            continue;
          }
          if(isMatch(alt.transcript, target)){
            /* The right word, but the recogniser isn't sure of it — a
               quiet or mumbled read. That is not a right answer yet, and
               it is certainly not a wrong one: it used to fall through
               to the miss below, so a student who read "crab" correctly
               was told "Not quite — I heard: crab". Now it costs nothing
               and asks for the word again; the same thing twice on one
               word is taken as read. */
            if(alt.confidence > 0 && alt.confidence < 0.35){
              // Once per result: a later event can carry the same final
              // again, and that is one read, not two.
              if(res.isFinal && r !== quietIdx){ quietIdx = r; unsure = true; }
              continue;
            }
            handleCorrect();
            return;
          }
          if(res.isFinal) lastFinal = res[0].transcript;
        }
        /* Only a *final* result we couldn't match counts as a miss —
           interim guesses are just the recogniser thinking out loud.
           Silence never costs a try, since the mic is always on, and
           neither does noise that was never an attempt at the word: a
           filler, a cough, somebody else in the room. */
        if(lastFinal !== null && normalize(lastFinal) && !Core.isNonAnswer(lastFinal)){
          if(sayBack) sayBackResult(false, lastFinal);
          else handleWrong(lastFinal);
        } else if(unsure){
          quietReads++;
          if(quietReads >= 2){ handleCorrect(); return; }
          $("uiMic").innerHTML = "I think I heard it. <b>Say it one more time, a little louder.</b>";
        }
      };

      rec.onerror = function(ev){
        var err = ev && ev.error;
        var fatal = micStop.fail(err);
        if(fatal){
          // Blocked, or no microphone at all: every retry fails the same
          // way, so stop rather than spin a dead mic every 200 ms.
          micFailed(fatal);
        } else if(err === "network"){
          sessionNetErr = true;
          var wait = net.fail();
          if(wait < 0){
            micFailed("<b>No connection.</b> Speech needs the internet. Check wifi and reload.");
          } else {
            // Wait it out rather than give up: holdMic stops this session
            // and re-arms once the wait is over.
            holdMic(wait);
          }
        }
        // "no-speech" and "aborted" are normal here — onend restarts the mic.
        updateMicUI();
      };

      rec.onend = function(){
        listening = false; rec = null;
        if(!sessionNetErr) net.ok();
        updateMicUI();
        if(restartOnEnd && micOn){
          restartTimer = setTimeout(function(){ restartTimer = null; armMic(); }, 200);
        }
        /* Chrome sometimes closes a session after a silence having sent only
           an interim for the word, never the final — and a final is the only
           thing scored above, because an interim's confidence is always 0.01
           (the quiet-read rule skips it) and only a final can be a miss. So
           a right read got no answer at all and the student had to say it
           again. In the recorded takes (tools/mic-takes/) that happened on 6
           right reads (blip, snip, cabin, they, are, would) and on none of
           the 21 wrong ones. So when the session ends with the last interim
           for the word still on screen unfinalised, and it matches, take it
           as read. This only ever accepts: if it doesn't match nothing
           happens (no miss, no "again"), because an interim is a guess and
           guesses are not held against anyone. This is rec.onend, which
           only Chrome's own ends reach; our own aborts null it first. */
        var li = lastInterim; lastInterim = null;
        if(li && !busy && !sayBack && li.idx === idx && queue[idx] !== undefined && isMatch(li.text, queue[idx])){
          handleCorrect();
        }
      };

      try{ rec.start(); }
      catch(e){ listening = false; rec = null; }
      updateMicUI();
    }

    function startMicLoop(){
      if(tickTimer) return;
      // Safety-net poll — the real re-arm trigger is the timer holdMic()
      // schedules for the exact moment each hold ends. This just catches
      // anything that falls through (e.g. an error path that didn't).
      tickTimer = setInterval(function(){
        if(micOn && !listening) armMic();
        updateMicUI();
      }, 150);
      armMic();
      updateMicUI();
    }
    function stopMicLoop(){
      if(tickTimer){ clearInterval(tickTimer); tickTimer = null; }
    }

    /* ---------------- speak: the word + the coach ----------------
       The voice itself is picked once for the whole site in game-core.js.
       say() stays here because of what has to happen around an utterance in
       THIS game: the recognizer is stopped first so the computer is never
       transcribed as the student, and the mic is held a beat afterwards to
       let the speakers settle. */
    // Rotate through short praise phrases; substitute the actual word into
    // one of them so it doesn't always feel canned. Never the same phrase
    // twice in a row — with only six options, back-to-back repeats happen
    // often enough by chance to sound broken.
    var lastPraise = -1;
    function praisePhrase(word){
      var options = ["Nice!", "Got it!", "You said it!", "Correct!", SPEAK ? "Yes — " + word + "!" : "Good!", "Perfect!"];
      var i;
      do { i = Math.floor(Math.random() * options.length); } while(i === lastPraise);
      lastPraise = i;
      return options[i];
    }
    function numberWord(n){
      var w = NUM_WORDS[n];
      return w ? (w.charAt(0).toUpperCase() + w.slice(1)) : String(n);
    }

    // currentUtterance guards against a stale utterance's onend firing after
    // a newer say() has already cancelled and replaced it — that would
    // release the mic hold early while the new utterance is still talking.
    var currentUtterance = null;

    function say(text, opts){
      if(!window.speechSynthesis) return;
      opts = opts || {};
      try{
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.rate = opts.rate || 1;
        if(opts.pitch) u.pitch = opts.pitch;
        var v = Core.voice();
        if(v) u.voice = v;
        currentUtterance = u;
        speaking = true;
        stopListening();
        updateMicUI();
        var release = function(){
          if(currentUtterance !== u) return;   // superseded by a newer say()
          currentUtterance = null;
          speaking = false;
          holdMic(350);   // let the speakers settle before listening again
        };
        u.onend = release;
        u.onerror = release;
        // Safety net in case onend never fires (Chrome does this sometimes).
        setTimeout(function(){ if(currentUtterance === u) release(); }, 1200 + 90 * text.length);
        window.speechSynthesis.speak(u);
      }catch(e){ speaking = false; }
    }

    function hearIt(){
      // 0.75 sounded noticeably more robotic/stretched than a lighter
      // slowdown — 0.85 still gives a struggling reader a clear, unhurried
      // word without pushing the synthesis into its worst-sounding range.
      if(!SPEAK) return;
      // Help is fine; it just isn't a first try. render() clears it.
      helped = true;
      sayBackClock();
      say(queue[idx], { rate: 0.85 });
    }

    // Speaks a chunked word syllable-by-syllable ("fan, tas, tic" — the
    // commas give the pauses), then the whole word. Two native utterances
    // queued back-to-back rather than two say() calls, since say() cancels
    // whatever's already talking — calling it twice in a row would just
    // clip the first utterance instead of letting both play in sequence.
    function sayChunked(chunks, word, tail){
      if(!window.speechSynthesis) return;
      try{
        window.speechSynthesis.cancel();
        var u1 = new SpeechSynthesisUtterance(chunks.join(", "));
        var u2 = new SpeechSynthesisUtterance(word + (tail ? ". " + tail : ""));
        var v = Core.voice();
        [u1, u2].forEach(function(u){ u.lang = "en-US"; if(v) u.voice = v; });
        u1.rate = 0.7;
        u2.rate = 0.9;
        currentUtterance = u2;
        speaking = true;
        stopListening();
        updateMicUI();
        var release = function(){
          if(currentUtterance !== u2) return;   // superseded by a newer say()/sayChunked()
          currentUtterance = null;
          speaking = false;
          holdMic(350);   // let the speakers settle before listening again
        };
        u2.onend = release;
        u2.onerror = release;
        // Safety net in case onend never fires (Chrome does this sometimes).
        var totalChars = chunks.join(", ").length + word.length + (tail ? tail.length : 0);
        setTimeout(function(){ if(currentUtterance === u2) release(); }, 1200 + 90 * totalChars);
        window.speechSynthesis.speak(u1);
        window.speechSynthesis.speak(u2);
      }catch(e){ speaking = false; }
    }

    /* One native utterance per fragment, queued back to back, rather than
       one string glued together with ". " — each fragment already ends in
       its own punctuation, and separate utterances give a truer pause
       between them than any punctuation would. Generalises sayChunked()
       above; the mic bookkeeping is why this engine can't just use a
       plain say() the way the quiet games do. */
    function sayParts(parts){
      if(!window.speechSynthesis) return;
      parts = (parts || []).filter(function(p){ return p; });
      if(!parts.length) return;
      try{
        window.speechSynthesis.cancel();
        // Core.voice(), not a local `voice`: the branch this came from
        // predates the shared core, and the bare identifier it used no
        // longer exists — which the try/catch below was quietly hiding.
        var v = Core.voice();
        var utterances = parts.map(function(text){
          var u = new SpeechSynthesisUtterance(text);
          u.lang = "en-US";
          if(v) u.voice = v;
          return u;
        });
        var last = utterances[utterances.length - 1];
        currentUtterance = last;
        speaking = true;
        stopListening();
        updateMicUI();
        var release = function(){
          if(currentUtterance !== last) return;   // superseded by a newer say()/sayChunked()/sayParts()
          currentUtterance = null;
          speaking = false;
          holdMic(350);   // let the speakers settle before listening again
        };
        last.onend = release;
        last.onerror = release;
        // Safety net in case onend never fires (Chrome does this sometimes).
        var totalChars = parts.join(" ").length;
        setTimeout(function(){ if(currentUtterance === last) release(); }, 1200 + 90 * totalChars);
        utterances.forEach(function(u){ window.speechSynthesis.speak(u); });
      }catch(e){ speaking = false; }
    }

    // Read from the live DOM (Core.directionParts) rather than a second
    // copy of the strings, so the spoken directions can't drift from the
    // ones on screen.
    function readDirections(){
      sayParts(Core.directionParts($("s-start")));
    }

    /* ---------------- events ---------------- */
    /* "Hear yourself" plays the student back and then reads the word
       properly, which is the comparison the button exists to make. A
       student who has just been marked wrong twice usually believes they
       said it right — they heard it right in their head the whole time —
       and there is no argument with the recording. */
    if($("btnSelf")) $("btnSelf").addEventListener("click", function(){
      if(!haveSelf || !selfRec) return;
      $("btnSelf").disabled = true;
      // The word the recording is of. Pressed during the feedback after a
      // right answer, the next word can be up by the time it finishes,
      // and reading THAT one aloud would hand the student its first try.
      var card = cardNo, word = queue[idx], mine = {}, cap;
      // No listening until the clip is over (clipPlaying), then the usual
      // moment for the speakers to settle.
      clipPlaying = mine;
      stopListening();
      updateMicUI();
      sayBackClock();
      function done(){
        if(clipPlaying !== mine) return;
        clipPlaying = null;
        clearTimeout(cap);
        $("btnSelf").disabled = false;
        holdMic(350);
        sayBackClock();   // the ten seconds are for saying it, after hearing it
      }
      cap = setTimeout(done, SELF_MAX);
      selfRec.play().then(function(){
        done();
        // Always, whatever the Voice setting says: the point of the
        // button is the comparison, and half of it is the correct read.
        // A list the computer can't say has no correct read to offer, so
        // there the recording plays on its own.
        if(SPEAK && playing() && cardNo === card) say(word, { rate: 0.85 });
      });
    });

    // Greyed out rather than silently dead on a browser that can't speak.
    if(!window.speechSynthesis) $("btnDirections").disabled = true;
    else $("btnDirections").addEventListener("click", readDirections);
    /* A self-check has no mic-check screen: Start goes straight to the
       first word, because there is no permission to ask for. */
    function begin(){ if(SELF_CHECK) startGame(pendingList); else startMicCheck(); }
    $("btnStart").addEventListener("click", function(){
      pendingList = WORDS;
      snd.click(); begin();
    });

    if(!SELF_CHECK){
      $("btnPlay").addEventListener("click", function(){
        stopMicCheck();
        // The permission prompt has just been answered, so asking for a
        // second stream costs nothing and prompts nobody. If it fails, the
        // button simply never appears.
        // The stream arrives after the first word is up, so that word's
        // recording starts here.
        if(selfRec) selfRec.enable().then(function(){ if(!busy && !sayBack) recordTry(); });
        startGame(pendingList);
      });
      $("btnBack").addEventListener("click", function(){ stopMicCheck(); show("s-start"); });
    }

    // The count has to be right at the moment the student looks at it, so
    // the deck is rebuilt from storage here rather than cached at load —
    // finish() has usually rewritten the store since the last render.
    function renderComeback(){
      comebackList = Core.comebackDeck(comeback.read(), Core.comebackCap);
      $("btnComeback").style.display = comebackList.length ? "" : "none";
      $("cbCount").textContent = comebackList.length;
    }
    $("btnComeback").addEventListener("click", function(){
      if(!comebackList.length) return;
      pendingList = comebackList.slice();
      snd.click(); begin();
    });
    renderComeback();

    function renderShuffle(){
      $("shufLbl").textContent = shuffleOn ? "On" : "Off";
    }
    $("btnShuffle").addEventListener("click", function(){
      shuffleOn = !shuffleOn;
      try{ localStorage.setItem("blendShuffle", shuffleOn ? "1" : "0"); }catch(e){}
      renderShuffle();
    });
    renderShuffle();

    function renderVoice(){
      $("voiceLbl").textContent = voiceOn ? "On" : "Off";
    }
    // No coach in a self-check: nothing to praise or hint at that the
    // student has not already rated themselves.
    if(!SELF_CHECK){
      $("btnVoice").addEventListener("click", function(){
        voiceOn = !voiceOn;
        try{ localStorage.setItem("blendVoice", voiceOn ? "1" : "0"); }catch(e){}
        renderVoice();
      });
      renderVoice();

      // The mic button is a mute switch, not push-to-talk.
      $("btnMic").addEventListener("click", micSwitch);
      $("btnHear").addEventListener("click", hearIt);
      if(!SPEAK) $("btnHear").style.display = "none";
    } else {
      voiceOn = false;
      $("btnCheck").addEventListener("click", selfCheck);
      if($("btnWord")) $("btnWord").addEventListener("click", function(){ if(checked) sayWordClip(0); });
      $("btnGot").addEventListener("click", function(){ selfRate(true); });
      $("btnMiss").addEventListener("click", function(){ selfRate(false); });
    }
    Core.onePress($("btnSkip"));
    $("btnSkip").addEventListener("click", function(){
      if(busy) return;
      // Saying it back: the miss is already reported, so Skip just moves on.
      if(sayBack){ next(); return; }
      /* The mic is down, so this word was never heard. It used to be
         reported as a miss, and a broken mic could put a whole round of
         misses on a student's record. Now an untried word just leaves the
         round. A word already missed once keeps that miss: the mic was
         working when it heard it, and Skip reports it as before. */
      if(micDown() && tries === 0){ unheard++; streak = 0; next(); return; }
      var t = queue[idx];
      if(missed.indexOf(t) === -1) missed.push(t);
      persistComeback();
      report(t, false, tries);
      streak = 0; next();
    });
    $("btnQuit").addEventListener("click", function(){
      // A word answered a moment ago (feedback showing, advance pending) is
      // already in right/score, so it stays in the total.
      queue = queue.slice(0, advance || sayBack ? idx + 1 : idx);
      finish();
    });
    // With a scheduler attached, "Practice again" asks it for a fresh set —
    // the words that were missed a moment ago are now the likeliest picks.
    $("btnAgain").addEventListener("click", function(){
      var list = null;
      if(nextRound){ try{ list = nextRound(); }catch(e){ list = null; } }
      startGame(list && list.length ? plainWords(list) : WORDS);
    });
    $("btnRetryMissed").addEventListener("click", function(){
      var list = missed.slice();
      if(list.length) startGame(list);
    });

    document.addEventListener("keydown", function(e){
      if(SELF_CHECK){
        if(!playing() || e.ctrlKey || e.metaKey || e.altKey) return;
        // A focused button handles Space and Enter natively — stepping in
        // there would fire the same action twice. 1 and 2 are the game's
        // own and have to work wherever the focus is.
        var onButton = e.target && e.target.tagName === "BUTTON";
        if(e.key === " " || e.code === "Space" || e.key === "Enter"){
          if(onButton) return;
          e.preventDefault();
          if(!checked) selfCheck();
          return;
        }
        if(!checked) return;
        if(e.key === "1"){ e.preventDefault(); selfRate(true); }
        else if(e.key === "2"){ e.preventDefault(); selfRate(false); }
        else if(e.key === "h" || e.key === "H"){ e.preventDefault(); sayWordClip(0); }
        return;
      }
      if(e.code === "Space" && playing()){
        // A focused button (Skip, End practice…) takes Space as a click.
        if(e.target && e.target.tagName === "BUTTON") return;
        e.preventDefault();
        micSwitch();
      } else if(e.code === "KeyH" && playing() && !busy){
        e.preventDefault();
        hearIt();
      }
    });

    /* Another tab, or the lid shut: stop listening and stop the say-back
       clock. The recogniser carried on, and chatter there was judged and
       saved as misses (2026-12-30 review). micOn is left alone, so a student
       who switched the mic off comes back to it off. */
    document.addEventListener("visibilitychange", function(){
      if(SELF_CHECK || !playing()) return;
      if(document.hidden){
        stopListening();
        if(sayBackTimer){ clearTimeout(sayBackTimer); sayBackTimer = null; }
        return;
      }
      // As a say-back starts: nothing already heard counts, and a short
      // hold so the tail of what was being said isn't judged.
      gate.nextItem();
      lastInterim = null;
      holdMic(350);
      sayBackClock();
    });

    window.addEventListener("beforeunload", function(){
      hush();
      micOn = false; stopMicLoop(); stopListening(); stopMicCheck();
      if(selfRec) selfRec.release();
      // A coach utterance mid-sentence would otherwise keep talking over
      // the next page for a beat — speechSynthesis is window-global.
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
    });
  }

  // _internals exposes the pure, state-free matching, scoring,
  // comeback-deck and word-list-parsing helpers for tests.html.
  // Not part of the public game API — don't build games against it.
  return {
    start: start,
    _internals: {
      normalize: normalize,
      phonemes: phonemes,
      phonemeSpans: phonemeSpans,
      isVowelPhone: isVowelPhone,
      phoneticDistance: phoneticDistance,
      wordMatches: wordMatchesCore,
      isMatch: isMatchCore,
      findPhonemeSeq: findPhonemeSeq,
      comboMultiplier: Core.comboMultiplier,
      pointsFor: Core.pointsFor,
      sanitizeComeback: Core.sanitizeComeback,
      comebackMerge: Core.comebackMerge,
      comebackMastered: Core.comebackMastered,
      comebackDeck: Core.comebackDeck,
      comebackCap: Core.comebackCap,
      parseWordEntry: parseWordEntry
    }
  };
})();
