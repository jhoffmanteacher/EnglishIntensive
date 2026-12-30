/* Engine for "Blend it" — hear the sounds, say the word.
 *
 * Every other mode on this site starts from letters. This one starts from
 * SOUND, and it is the only one that can: a synthesiser asked for an
 * isolated /b/ says "buh", and a word sounded out as "buh-a-tuh" does not
 * blend into "bat". A student who has been taught that way has been doing
 * it faithfully for years and getting a different word every time. The
 * clips in audio/ph/ are the fix — real isolated sounds — and this is the
 * game built on them.
 *
 * The shape is deliberately narrow. The word is never on screen until the
 * student has had their go: they hear /k/ /r/ /a/ /b/ spread out, then the
 * same sounds close together, then they say the word. That is phonological
 * blending with nothing to read off, which is exactly the sub-skill the
 * printed lists cannot ask about.
 *
 *   BlendItGame.start({
 *     title: "Nonsense Words",   // glyph: "audio-lines" puts a line icon after it
 *     words: ["jag","baz", …],
 *     phonetic: true      // made-up words: judge by sound, not spelling
 *   });
 *
 * Without audio/ph/manifest.json there is no game here at all, and the
 * start screen says so rather than playing silence at a student.
 *
 * With cfg.selfCheck (the Nonsense list, 2026-12-16) the game does not
 * listen. The sounds play as ever, the student says the word aloud and
 * presses Check, the word appears with its sounds lit, and they rate
 * themselves Got it / Not yet, as on the flash cards. No microphone, no
 * permission prompt, no recogniser. Chrome's recogniser returns only real
 * words, so on a made-up one it scored a right reading and a wrong one
 * alike; see `selfCheck` in word-lists.js for the measurement. The
 * listening code below stays for any list that is judged by ear.
 *
 * With cfg.wordClips too (the same list, 2026-12-30) there is a recording
 * of each word (GameCore.wordAudio; the synthesiser would say "verb" for
 * "vab"). It plays only after the student has had their go: at Check, after
 * the sounds, on Hear it again / H, and once more on Not yet. Before Check,
 * Sounds again plays the sounds and never the word.
 */
window.BlendItGame = (function(){
  "use strict";

  var Core = window.GameCore;
  var shuffled        = Core.shuffled,
      comboMultiplier = Core.comboMultiplier,
      pointsFor       = Core.pointsFor;

  var SLOW_GAP = 700;    // sounds apart: this is a /k/, this is a /r/
  var FAST_GAP = 250;    // sounds together: now hear the word
  var MIC_SETTLE = 350;  // let the speakers stop before listening again

  var MIC_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3z"/>' +
      '<path d="M19 11a1 1 0 1 0-2 0 5 5 0 0 1-10 0 1 1 0 1 0-2 0 7 7 0 0 0 6 6.92V21a1 1 0 1 0 2 0v-3.08A7 7 0 0 0 19 11z"/>' +
    '</svg>';

  var STYLE_ID = "blend-it-style";
  var STYLE = `
  .note{background:var(--panel2);border:1px solid var(--line);border-left:5px solid var(--accent);
    border-radius:16px;padding:16px 20px;margin:0 0 22px;font-size:17px;line-height:1.65}
  .note .tag{font-size:12px;letter-spacing:1.5px;text-transform:uppercase;
    color:var(--accent);font-weight:800;margin-bottom:8px}
  .note b{color:var(--accent)}
  .note p{margin:0}
  .note p + p{margin-top:8px}

  /* ---- the sound dots ----
     One dot per sound, lighting up as it plays. The student can't see the
     word, so this is the only thing telling them how many sounds are
     coming — and "four sounds" is itself a useful thing to know before
     you try to blend them. */
  .dots{display:flex;justify-content:center;gap:14px;margin:10px 0 26px;min-height:26px}
  .dot{
    width:20px;height:20px;border-radius:50%;
    background:var(--panel2);border:2px solid var(--edge);
    transition:transform .12s ease, background .12s ease, border-color .12s ease;
  }
  .dot.on{background:var(--accent);border-color:var(--accent);transform:scale(1.35)}
  .dot.done{background:var(--edge);border-color:var(--edge)}

  /* The word, hidden until the reveal. The letters light in the order the
     sounds play, so the student sees WHICH letters made the sound they
     just heard — the join between the two halves of decoding. */
  .revealword{
    font-size:clamp(46px,12vw,110px);font-weight:800;letter-spacing:3px;
    line-height:1.05;margin:6px 0 4px;min-height:1.1em;color:var(--muted);
  }
  .revealword .ph{transition:color .12s ease}
  .revealword .ph.lit{color:var(--accent)}
  .revealword.shown{color:var(--ink)}
  `;

  function shell(cfg){
    return `
  <section id="s-start" class="screen on">
    <div class="card">
      <h1>${cfg.title}${Core.icon(cfg.glyph, "ei-icon-title")}</h1>
      <p class="sub">${cfg.intro}</p>
      <div id="compatWarn" class="warn" style="display:none"></div>
      ${cfg.note ? `<div class="note"><div class="tag">Good to know</div>${cfg.note}</div>` : ""}
      <button class="btn ghost" id="btnDirections" type="button" style="margin-bottom:16px">${Core.icon("volume-2")}Read directions aloud</button>
      <ol class="steps">${cfg.selfCheck ? `
        <li>Put on <b>headphones</b>.</li>
        <li>Listen to the <b>sounds</b>.</li>
        <li>Say the <b>whole word</b> out loud.</li>
        <li>Press <b>Check</b>${cfg.wordClips ? " to hear the word" : ""}. Then click <b>Got it</b> or <b>Not yet</b>.</li>` : `
        <li>Put on <b>headphones with a mic</b>.</li>
        <li>Click <b>Allow</b> for the mic.</li>
        <li>Listen to the <b>sounds</b>.</li>
        <li>Say the <b>whole word</b> out loud.</li>`}
      </ol>
      ${window.GameCore.readingViewButton()}
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnStart">Start</button>
      </div>
    </div>
  </section>

  <!-- Copied from blend-game.js. What is worth having twice is the
       ordering: the permission prompt happens before the first word.
       A self-check has no permission to ask for, so no such screen. -->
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
      <div class="stat"><div class="lbl">Word</div><div class="val" id="uiCount">1/1</div></div>
    </div>
    ${cfg.progress}

    <div class="wordcard" id="wordCard">
      <div class="popup" id="popup"></div>
      <div class="hint" id="uiHint">Listen</div>
      <div class="dots" id="uiDots"></div>
      <div class="revealword" id="uiWord"></div>${cfg.selfCheck ? `
      <div class="rate" id="rateRow" tabindex="-1" role="group" aria-label="Check yourself" style="outline:none">
        <button class="btn" id="btnCheck" type="button" disabled>Check</button>
        <button class="btn yes" id="btnGot" type="button" style="display:none">✓ Got it<span class="key">1</span></button>
        <button class="btn no" id="btnMiss" type="button" style="display:none">✗ Not yet<span class="key">2</span></button>
      </div>
      <div class="keyhint" id="uiMicState" role="status" style="margin-top:14px">Wait for the sounds.</div>` : `
      <div class="micwrap">
        <button class="mic" id="btnMic" aria-label="Mute or unmute the microphone">${MIC_SVG}</button>
        <div class="keyhint" id="uiMicState" role="status">Listening…</div>
      </div>`}
      <div class="miclabel" id="uiMic" aria-live="polite">Wait for the sounds.</div>
    </div>

    <div class="toolbar">
      <button class="btn ghost" id="btnHear">${Core.icon("volume-2")}Sounds again <span class="kbd">H</span></button>${cfg.wordClips ? `
      <button class="btn ghost" id="btnWord" type="button" style="display:none">${Core.icon("volume-2")}Hear it again <span class="kbd">H</span></button>` : ""}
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
        <div class="stat"><div class="lbl">Blended</div><div class="val" id="uiFRight">0</div></div>
        <div class="stat"><div class="lbl">Best streak</div><div class="val flame" id="uiFStreak">0</div></div>
      </div>
      <div id="missBlock" style="display:none">
        <h3>Words to blend again</h3>
        <div class="grid" id="uiMissed"></div>
      </div>
      <div class="row" style="margin-top:26px">
        <button class="btn" id="btnAgain">Practice again</button>
        <a class="btn ghost" id="btnHomeEnd" href="index.html">Back to my activities</a>
      </div>
    </div>
  </section>
`;
  }

  function start(cfg){
    var WORDS = (cfg.words || []).map(function(e){ return Core.parseEntry(e).word; });
    var MATCH_OPTS = { homophones: cfg.homophones || null, phonetic: !!cfg.phonetic };
    var SPEAK = cfg.speak !== false;   // nonsense words are never said aloud
    /* selfCheck: nothing listens (header). Every mic path below is closed
       behind this one flag, so no later edit can open a recogniser on a
       list the student checks themselves. */
    var SELF_CHECK = !!cfg.selfCheck;
    // The recordings of the words (header). Read only in a self-check.
    var WORD_CLIPS = SELF_CHECK && !!cfg.wordClips;
    // The one calm progress track every game shares (GameCore.progress).
    var prog = Core.progress();

    Core.injectStyle(STYLE_ID, STYLE);
    var mount = document.getElementById(cfg.mount || "app");
    mount.className = "wrap";
    mount.innerHTML = shell({
      title: cfg.title,
      glyph: cfg.glyph,
      intro: cfg.intro || "Hear the sounds, then say the word.",
      note: cfg.note || "",
      selfCheck: SELF_CHECK,
      wordClips: WORD_CLIPS,
      progress: prog.markup()
    });
    // The Reading view panel is markup the core supplied; the core wires it.
    Core.mountReadingView();

    var $ = function(id){ return document.getElementById(id); };

    var onResult = typeof cfg.onResult === "function" ? cfg.onResult : null;
    var onHeard  = typeof cfg.onHeard  === "function" ? cfg.onHeard  : null;
    var onFinish = typeof cfg.onFinish === "function" ? cfg.onFinish : null;
    var nextRound = typeof cfg.nextRound === "function" ? cfg.nextRound : null;
    function report(word, correct, tries){
      if(!onResult) return;
      try{ onResult(word, !!correct, tries|0); }catch(e){}
    }
    function reportHeard(word, text){
      if(!onHeard || !text) return;
      try{ onHeard(word, text); }catch(e){}
    }

    /* ---------------- state ---------------- */
    var queue = [], idx = 0, score = 0, streak = 0, best = 0, right = 0;
    var missed = [], tries = 0, busy = true, playing = false;
    var answered = false;   // this word already counted (right, or revealed): End practice must keep it
    var checked = false;    // self-check: Check was pressed on the word now on screen
    /* Which round this is. Every pause after an answer is a timer, and
       End practice then Practice again inside that pause used to let the old
       round's timer move the NEW round on a word (or say the old word
       over it). playingNow() can't tell the two rounds apart; this can.
       A callback notes the round it was made in and does nothing if a
       new one has started since. */
    var round = 0;
    function sameRound(r){ return r === round && playingNow(); }
    /* Words skipped while the mic was down (see micDown): left out of the
       round, as in Say it. No miss, no chip, and not in the total. */
    var unheard = 0;
    var audio = null;                 // the clip player, or null
    var soundRun = 0;                 // the newest playSounds (see there)
    var snd = Core.sounds({ onPlay: function(ms){ holdMic(ms + 120); } });

    /* ---------------- the word recordings ---------------- */
    var wAudio = null;                // the word player, or null
    var revealed = false;             // the word on screen has been shown and said
    // Asked for again at each new card until it answers.
    function loadWords(){
      if(!WORD_CLIPS || wAudio) return;
      Core.wordAudio().then(function(p){
        if(!p) return;
        wAudio = p;
        if(playingNow()) p.load(queue[idx]);
      });
    }
    function hasClip(word){ return !!(wAudio && wAudio.has(word)); }
    // Stop whatever this card has playing or waiting to play.
    function hush(){
      if(!WORD_CLIPS) return;
      if(wAudio) wAudio.cancel();
      if(audio) audio.cancel();
    }
    function hearWord(){
      if(revealed && playingNow() && hasClip(queue[idx])) wAudio.play(queue[idx]);
    }

    /* ---------------- the sounds ---------------- */
    function spansOf(word){ return Core.phonemeSpans(word); }

    function renderDots(n){
      var box = $("uiDots");
      box.innerHTML = "";
      for(var i=0;i<n;i++){
        var d = document.createElement("span");
        d.className = "dot";
        d.id = "dot" + i;
        box.appendChild(d);
      }
    }

    function litDot(i, state){
      for(var k=0;k<40;k++){
        var d = $("dot" + k);
        if(!d) break;
        d.classList.remove("on");
        if(state === "reset") d.classList.remove("done");
      }
      if(i >= 0){
        var el = $("dot" + i);
        if(el) el.classList.add("on");
        for(var j=0;j<i;j++){ var p = $("dot" + j); if(p) p.classList.add("done"); }
      }
    }

    /* Play one word's sounds, lighting a dot (and, on the reveal, a run
       of letters) as each one goes. The player calls back as each clip
       STARTS, so the light is on while its own sound plays and not a
       guess from a timer (the clips are ~0.5 s now; a timer set for the
       old ~0.25 s ones ran ahead and went dark before the last sound).
       x is one letter and one dot but two clips (K then S), so clips are
       mapped back to the span they belong to. Everything is cleared when
       play() settles, however it ends. */
    function playSounds(word, gap, showLetters){
      if(!audio) return Promise.resolve(false);
      var spans = spansOf(word);
      var tokens = spans.map(function(s){ return s.ph; });
      // clipSpan[i] is the span the i-th clip belongs to.
      var clipSpan = [];
      spans.forEach(function(s, k){
        Core.expandPhonemes([s.ph]).forEach(function(){ clipSpan.push(k); });
      });
      // A run from a round that has ended must not light the next round's
      // dots, or put the old word's letters on a card meant to be blank.
      // A newer run (Sounds again, pressed twice) cuts this one off at once,
      // and from then on the dots and the mic hold are the newer one's.
      var r = round, run = ++soundRun;
      litDot(-1, "reset");
      holdMic(audio.estimate(tokens, gap));
      return audio.play(tokens, gap, function(i){
        if(r !== round) return;
        var k = clipSpan[i];
        if(k == null) return;
        litDot(k);
        if(showLetters) litLetters(word, spans, k);
      }).then(function(ok){
        if(r !== round || run !== soundRun) return false;
        litDot(-1);
        if(showLetters) litLetters(word, spans, -1);
        holdMic(MIC_SETTLE);
        return ok;
      });
    }

    // The letters behind the sound currently playing. phonemeSpans is what
    // makes this possible: every sound knows which letters spell it.
    function litLetters(word, spans, at){
      var html = "", i;
      for(i=0;i<spans.length;i++){
        var text = word.slice(spans[i].start, spans[i].end);
        html += '<span class="ph' + (i === at ? " lit" : "") + '">' + Core.escapeHtml(text) + "</span>";
      }
      $("uiWord").innerHTML = html;
    }

    /* The whole prompt: sounds apart, then sounds together, then over to
       the student. Two passes because they are two different questions —
       "what are these sounds" and "what word do they make". */
    function promptWord(){
      busy = true;
      $("uiHint").textContent = "Listen";
      $("uiMic").textContent = "Sounds, one at a time…";
      if(SELF_CHECK){
        checked = false;
        $("btnCheck").style.display = ""; $("btnCheck").disabled = true;
        $("btnGot").style.display = "none"; $("btnMiss").style.display = "none";
        $("btnHear").style.display = "";
        revealed = false;
        if($("btnWord")) $("btnWord").style.display = "none";
        $("uiMicState").textContent = "Wait for the sounds.";
      }
      $("uiWord").innerHTML = "";
      var word = queue[idx];
      renderDots(spansOf(word).length);
      // play() resolves false when something else cut it off; that other
      // caller owns the dots now, so this prompt stops rather than racing it.
      return playSounds(word, SLOW_GAP, false).then(function(ok){
        if(ok === false || !playingNow()) return false;
        $("uiMic").textContent = "…and again, together.";
        return playSounds(word, FAST_GAP, false);
      }).then(function(ok){
        if(ok === false || !playingNow()) return false;
        $("uiHint").textContent = "Say the word";
        if(SELF_CHECK){
          $("uiMic").textContent = "Say the whole word out loud. Then press Check.";
          $("uiMicState").innerHTML = "Press <kbd>Space</kbd> to check.";
          $("btnCheck").disabled = false;
          $("btnCheck").focus();
          busy = false;
          return true;
        }
        // With the mic down, the reason stays on screen: it is why Skip
        // is the only way on, and why a Skip then isn't a miss.
        if(micFault) $("uiMic").innerHTML = micFault;
        else $("uiMic").textContent = "Say the whole word out loud.";
        busy = false;
        armMic();
        return true;
      });
    }

    function playingNow(){ return $("s-play").classList.contains("on"); }

    /* ---------------- game flow ---------------- */
    function render(){
      $("uiScore").textContent = score;
      $("uiStreak").textContent = streak;
      renderCombo();
      $("uiCount").textContent = (idx+1) + "/" + queue.length;
      prog.update(idx / queue.length * 100);
      $("wordCard").className = "wordcard";
      $("uiWord").className = "revealword";
      answered = false;
      hush();       // the last card's word must not be heard over this one
      if(wAudio) wAudio.load(queue[idx]);
      else loadWords();
      promptWord();
    }

    function renderCombo(){
      var m = comboMultiplier(streak);
      $("uiCombo").textContent = m > 1 ? "×" + m + " combo!" : "";
    }

    function startGame(list){
      round++;
      queue = shuffled(list.map(function(e){ return Core.parseEntry(e).word; }));
      idx = 0; score = 0; streak = 0; best = 0; right = 0; missed = []; tries = 0;
      unheard = 0;
      micOn = !SELF_CHECK && !!SR;
      // A fresh try: a mic still broken says so again, and a connection
      // that gave out last round gets its retries back.
      micFault = ""; micStop.ok(); net.ok();
      show("s-play");
      render();
      if(!SELF_CHECK) startMicLoop();
    }

    function next(){
      if(!playingNow()) return;   // a feedback timer outliving End practice
      tries = 0;
      idx++;
      if(idx >= queue.length){ finish(); return; }
      render();
    }

    function handleRight(){
      busy = true;
      answered = true;
      right++;
      streak++;
      if(streak > best) best = streak;
      var pts = pointsFor(streak);
      var mult = comboMultiplier(streak);
      var milestone = streak % 5 === 0;
      score += pts;
      if(tries === 0) report(queue[idx], true, 0);
      else report(queue[idx], false, tries);
      $("wordCard").className = "wordcard correct";
      $("uiWord").className = "revealword shown";
      $("uiWord").textContent = queue[idx];
      $("uiMic").innerHTML = "<b>Yes — " + Core.escapeHtml(queue[idx]) + "</b>";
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
      var r = round;
      setTimeout(function(){ if(!sameRound(r)) return; busy = false; next(); }, 1200);
    }

    /* ---------------- self-check ----------------
       Check: the sounds once more, slowly, with the letters lit as each
       one plays (the same reveal a second miss gets), then the word, shown
       and (with a recording) said, then the two ratings. The rating buttons
       wait for all of it, so a rating can never move the game on while the
       old word's letters are still being lit.

       The focus goes to the row, not to "Got it": Space, the key that just
       checked the card, would otherwise be a click on it, and Space-Space
       would rate every word as known (card-game.js has the trap and the
       fix). Nothing is timed: this game's clock would be the sounds, the
       blending and the saying together, which is not a number the
       scheduler's slow line was drawn for. */
    function selfCheck(){
      if(!SELF_CHECK || busy || checked || !playingNow()) return;
      checked = true;
      busy = true;
      var word = queue[idx], r = round;
      $("btnCheck").style.display = "none";
      $("btnHear").style.display = "none";
      $("uiHint").textContent = "The word is";
      $("uiMic").textContent = "";
      $("uiMicState").textContent = "";
      $("uiWord").className = "revealword shown";
      snd.beep([520,720],0.09);
      playSounds(word, SLOW_GAP, true).then(function(){
        if(!sameRound(r) || queue[idx] !== word) return;
        $("uiWord").textContent = word;
        if(!hasClip(word)){ askRating(); return; }
        wAudio.play(word).then(function(){
          if(!sameRound(r) || queue[idx] !== word) return;
          revealed = true;
          $("btnWord").style.display = "";
          askRating();
        });
      });
    }

    function askRating(){
      $("uiHint").textContent = "Did you say it right?";
      $("uiMicState").innerHTML = "Press <kbd>1</kbd> if you got it, <kbd>2</kbd> if you didn't.";
      $("btnGot").style.display = "";
      $("btnMiss").style.display = "";
      busy = false;
      $("rateRow").focus();
    }

    function selfRate(gotIt){
      if(!SELF_CHECK || busy || !checked || answered) return;
      busy = true;
      answered = true;
      hush();       // rating cuts the word off
      var word = queue[idx], r = round;
      report(word, gotIt, 0);
      if(gotIt){
        right++;
        streak++;
        if(streak > best) best = streak;
        var pts = pointsFor(streak);
        var mult = comboMultiplier(streak);
        var milestone = streak % 5 === 0;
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
        setTimeout(function(){ if(!sameRound(r)) return; busy = false; next(); }, 900);
      } else {
        streak = 0;
        $("uiStreak").textContent = 0;
        renderCombo();
        if(missed.indexOf(word) === -1) missed.push(word);
        $("wordCard").className = "wordcard notyet";
        // No scolding: a word you didn't get yet is the reason to be here,
        // and it is coming back either way.
        $("uiMic").innerHTML = "<b>That one comes back.</b> Say it once more.";
        Core.popup($("popup"), "✗", "var(--bad)");
        snd.bad();
        // With a recording: the word once more, after the beep (it runs
        // 340 ms), and a second longer to say it back.
        var heard = hasClip(word);
        if(heard) wAudio.play(word, 350);
        setTimeout(function(){ if(!sameRound(r)) return; busy = false; next(); }, heard ? 2600 : 1600);
      }
    }

    function handleWrong(heardText){
      busy = true;
      streak = 0;
      $("uiStreak").textContent = 0;
      renderCombo();
      tries++;
      var word = queue[idx];
      var r = round;
      var said = Core.normalize(heardText);
      reportHeard(word, said);
      $("wordCard").className = "wordcard wrong";
      Core.popup($("popup"), "✗", "var(--bad)");
      snd.bad();

      if(tries < 2){
        $("uiMic").innerHTML = "Not that one — listen again." +
          (said ? '<br><span class="heard">I heard: ' + Core.escapeHtml(said) + "</span>" : "");
        setTimeout(function(){
          if(!sameRound(r)) return;
          $("wordCard").className = "wordcard";
          promptWord();
        }, 1100);
        return;
      }

      /* The reveal. The sounds one more time, and this time the letters
         light with them — which is the join the whole game exists to
         make: THAT sound is spelled by THOSE letters. */
      if(missed.indexOf(word) === -1) missed.push(word);
      answered = true;
      report(word, false, tries);
      $("uiHint").textContent = "The word was";
      $("uiMic").innerHTML = (said ? '<span class="heard">I heard: ' + Core.escapeHtml(said) + "</span>" : "") ;
      $("uiWord").className = "revealword shown";
      playSounds(word, SLOW_GAP, true).then(function(){
        if(!sameRound(r)) return;
        $("uiWord").textContent = word;
        // Nothing to say for a made-up word: a synthesiser handed "vab"
        // guesses, and it guesses "verb".
        if(SPEAK) say(word, 0.85);
        setTimeout(function(){ if(!sameRound(r)) return; busy = false; next(); }, SPEAK ? 1500 : 900);
      });
    }

    function finish(){
      micOn = false;
      stopMicLoop();
      stopListening();
      // Sound clips would otherwise keep playing over the end screen.
      if(audio) audio.cancel();
      hush();
      show("s-end");
      // Words the mic never had a chance at are not part of the round.
      var total = queue.length - unheard;
      $("uiFScore").textContent = score;
      $("uiFRight").textContent = right + "/" + total;
      $("uiFStreak").textContent = best;
      var pctv = total ? Math.round(right/total*100) : 0;
      // "Mic problem" only when the mic really did lose words.
      $("uiTitle").textContent = !total ? (unheard > 0 ? "Mic problem" : "Good practice!")
                               : pctv >= 90 ? "You can hear it!"
                               : pctv >= 70 ? "Nice work!"
                               : "Good practice!";
      $("uiSummary").textContent = [
        total ? "You blended " + right + " of " + total + " words (" + pctv + "%)." : "",
        Core.unheardNote(unheard)
      ].filter(Boolean).join(" ");
      Core.renderStars($("uiStars"), pctv);
      var block = $("missBlock"), grid = $("uiMissed");
      grid.innerHTML = "";
      if(missed.length){
        block.style.display = "block";
        missed.forEach(function(w){
          var b = document.createElement("button");
          b.type = "button";
          b.className = "chip";
          b.textContent = w;
          Core.markWordCase(b, w);
          // The chips are playable: the point of the takeaway list is the
          // sounds, not the spelling.
          b.addEventListener("click", function(){ if(audio) audio.play(Core.phonemes(w), SLOW_GAP); });
          grid.appendChild(b);
        });
      } else {
        block.style.display = "none";
      }
      // Confetti only for a perfect round: a good one is already marked by its stars.
      if(total && right === total) Core.confettiBurst($("s-end").querySelector(".card"), 26);
      $("btnHomeEnd").href = Core.homeHref();
      if(total) snd.win();
      if(onFinish && total){ try{ onFinish({ right: right, total: total }); }catch(e){} }
      $("btnAgain").focus();
    }

    /* ---------------- the microphone ----------------
       Copied from blend-game.js and cut down. Same principle — the mic is
       always on and only goes quiet while the page is making sound — but
       here the page makes sound on every single word, so the hold is the
       normal state rather than the exception. */
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var rec = null, listening = false, micOn = false, restartOnEnd = false;
    var holdUntil = 0, loopTimer = null, restartTimer = null, rearmTimer = null;
    var speaking = false;
    // A dropped second of Wi-Fi is waited out, not fatal — see game-core.js.
    var net = Core.netRetry(), sessionNetErr = false;
    /* Why a problem, not the student, switched the mic off; "" otherwise.
       Same rules as Say it (blend-game.js explains): set only with
       micOn = false, cleared whenever the mic is switched on again. */
    var micFault = "";
    var micStop = Core.micGiveUp();   // when an error means stop
    function micFailed(html){
      micFault = html;
      micOn = false;
      stopListening();
      $("uiMic").innerHTML = html;
    }
    // The game can't hear the student right now, and not by their choice.
    function micDown(){ return !!micFault || (micOn && net.failing()); }
    function micSwitch(){
      micOn = !micOn;
      if(micOn){ micFault = ""; micStop.ok(); }
      if(!micOn) stopListening(); else armMic();
      updateMicUI();
    }

    function now(){ return Date.now(); }
    function audioBusy(){ return speaking || now() < holdUntil; }

    function holdMic(ms){
      if(SELF_CHECK) return;      // nothing is listening, so nothing to hold off
      var until = now() + (ms || 0);
      if(until > holdUntil) holdUntil = until;
      stopListening();
      updateMicUI();
      if(rearmTimer) clearTimeout(rearmTimer);
      rearmTimer = setTimeout(function(){ rearmTimer = null; armMic(); }, (ms || 0) + 20);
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
        s.textContent = "Listening — say the word";
      } else {
        b.classList.add("paused");
        s.textContent = audioBusy() ? "Mic paused while the sounds play…" : "Mic is on";
      }
    }

    function stopListening(){
      restartOnEnd = false;
      if(restartTimer){ clearTimeout(restartTimer); restartTimer = null; }
      if(rearmTimer){ clearTimeout(rearmTimer); rearmTimer = null; }
      if(rec){ try{ rec.onresult = rec.onerror = rec.onend = null; rec.abort(); }catch(e){} rec = null; }
      listening = false;
    }

    function armMic(){
      if(SELF_CHECK) return;      // never: see SELF_CHECK, above
      if(!SR || !micOn || listening || busy) return;
      // Not in another tab: whatever is said there is not a try at the word.
      if(!playingNow() || audioBusy() || document.hidden) return;
      try{ rec = new SR(); }
      catch(e){ rec = null; micFailed("Microphone not available."); updateMicUI(); return; }
      rec.lang = "en-US";
      rec.interimResults = true;
      rec.continuous = false;
      restartOnEnd = true;
      sessionNetErr = false;

      rec.onresult = function(ev){
        net.ok();
        micStop.ok();
        if(busy) return;
        var lastFinal = null, i, j, r;
        for(i = ev.resultIndex; i < ev.results.length; i++){
          r = ev.results[i];
          for(j = 0; j < r.length; j++){
            if(Core.spokenMatch(r[j].transcript, queue[idx], MATCH_OPTS)){
              stopListening();
              handleRight();
              return;
            }
          }
          if(r.isFinal) lastFinal = r[0].transcript;
        }
        /* Only a FINAL result that matched nothing is a miss. Silence
           never costs a try; the mic is open the whole time. Nor does
           noise that was never an attempt at the word — see
           Core.isNonAnswer. */
        if(lastFinal !== null && Core.normalize(lastFinal) && !Core.isNonAnswer(lastFinal)){
          stopListening();
          handleWrong(lastFinal);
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
            holdMic(wait);
          }
        }
        updateMicUI();
      };

      rec.onend = function(){
        listening = false; rec = null;
        if(!sessionNetErr) net.ok();
        updateMicUI();
        if(restartOnEnd && micOn){
          restartTimer = setTimeout(function(){ restartTimer = null; armMic(); }, 200);
        }
      };

      try{ rec.start(); listening = true; }
      catch(e){ listening = false; rec = null; }
      updateMicUI();
    }

    function startMicLoop(){
      if(loopTimer) return;
      loopTimer = setInterval(function(){
        if(!micOn || busy) return;
        if(!listening && !audioBusy() && playingNow()) armMic();
        updateMicUI();
      }, 700);
    }
    function stopMicLoop(){ if(loopTimer){ clearInterval(loopTimer); loopTimer = null; } }

    function say(text, rate){
      if(!window.speechSynthesis) return;
      try{
        window.speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.rate = rate || 0.9;
        var v = Core.voice();
        if(v) u.voice = v;
        speaking = true;
        stopListening();
        updateMicUI();
        var release = function(){ speaking = false; holdMic(MIC_SETTLE); };
        u.onend = release;
        u.onerror = release;
        setTimeout(function(){ if(speaking) release(); }, 1200 + 90 * text.length);
        window.speechSynthesis.speak(u);
      }catch(e){ speaking = false; }
    }

    function sayParts(parts){
      if(!window.speechSynthesis) return;
      parts = (parts || []).filter(function(p){ return p; });
      if(!parts.length) return;
      try{
        window.speechSynthesis.cancel();
        var v = Core.voice();
        parts.forEach(function(text){
          var u = new SpeechSynthesisUtterance(text);
          u.lang = "en-US";
          if(v) u.voice = v;
          window.speechSynthesis.speak(u);
        });
      }catch(e){}
    }

    /* ---------------- mic check + level meter ----------------
       Copied from blend-game.js; see the note there. */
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
      var pctv = Math.min(100, Math.pow(Math.min(rms,0.35)/0.35, 0.6) * 100);
      meterPeak = Math.max(pctv, meterPeak - 1.6);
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

    var checkToken = 0;   // a stream that resolves after Back is dropped, not leaked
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
        meterSrc.connect(analyser);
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
        $("btnPlay").disabled = false;
      });
    }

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

    /* ---------------- screens and events ---------------- */
    function show(id){
      ["s-start","s-check","s-play","s-end"].forEach(function(s){ if($(s)) $(s).classList.toggle("on", s===id); });
    }

    if(!SR && !SELF_CHECK){
      var warn = $("compatWarn");
      warn.style.display = "block";
      warn.innerHTML = "<b>This browser can't listen.</b> Open this page in <b>Google Chrome</b> on the Chromebook. " +
                       "Speech recognition needs Chrome and an internet connection.";
      $("btnStart").disabled = true;
    }

    /* No clips, no game. Saying so is the only honest option: the
       alternative is a start button that leads to a screen of silent
       dots, which a student would read as their own headphones failing. */
    $("btnStart").disabled = true;
    /* One dropped request must not end the game until a reload, so a
       failed load is asked for again a few times, a moment apart. Only
       then does the student get told. */
    var LOAD_TRIES = 4, LOAD_WAIT = 1000;
    function loadClips(attempt){
      Core.phonemeAudio(attempt > 0).then(function(player){
        if(!player){
          if(attempt + 1 < LOAD_TRIES){ setTimeout(function(){ loadClips(attempt + 1); }, LOAD_WAIT); return; }
          var w = $("compatWarn");
          w.style.display = "block";
          w.innerHTML = "<b>Couldn't load the sounds.</b> Reload the page. " +
                        "Every other activity still works.";
          return;
        }
        audio = player;
        if(SR || SELF_CHECK) $("btnStart").disabled = false;
      });
    }
    loadClips(0);
    loadWords();

    if(!window.speechSynthesis) $("btnDirections").disabled = true;
    else $("btnDirections").addEventListener("click", function(){ sayParts(Core.directionParts($("s-start"))); });

    // A self-check has no mic-check screen: Start goes straight to the first word.
    $("btnStart").addEventListener("click", function(){ snd.click(); if(SELF_CHECK) startGame(WORDS); else startMicCheck(); });
    if(!SELF_CHECK){
      $("btnBack").addEventListener("click", function(){ stopMicCheck(); show("s-start"); });
      $("btnPlay").addEventListener("click", function(){ stopMicCheck(); startGame(WORDS); });
    } else {
      $("btnCheck").addEventListener("click", selfCheck);
      $("btnGot").addEventListener("click", function(){ selfRate(true); });
      $("btnMiss").addEventListener("click", function(){ selfRate(false); });
      if($("btnWord")) $("btnWord").addEventListener("click", hearWord);
    }
    $("btnHear").addEventListener("click", function(){
      if(!playingNow() || busy || checked) return;
      playSounds(queue[idx], SLOW_GAP, false);
      // Back to Check, so Space does what the screen says, not the sounds again.
      if(SELF_CHECK) $("btnCheck").focus();
    });
    Core.onePress($("btnSkip"));
    $("btnSkip").addEventListener("click", function(){
      if(busy || !playingNow()) return;
      // The mic is down, so this word was never heard: it leaves the
      // round instead of going on the record as a miss. A word already
      // missed once keeps that miss, as in Say it.
      if(micDown() && tries === 0){ unheard++; streak = 0; next(); return; }
      var w = queue[idx];
      if(missed.indexOf(w) === -1) missed.push(w);
      report(w, false, tries);
      streak = 0;
      next();
    });
    $("btnQuit").addEventListener("click", function(){
      queue = queue.slice(0, answered ? idx + 1 : idx);
      finish();
    });
    if(!SELF_CHECK) $("btnMic").addEventListener("click", micSwitch);
    $("btnAgain").addEventListener("click", function(){
      var list = null;
      if(nextRound){ try{ list = nextRound(); }catch(e){ list = null; } }
      startGame(list && list.length ? list : WORDS);
    });

    document.addEventListener("keydown", function(e){
      if(!playingNow()) return;
      if(SELF_CHECK){
        if(e.ctrlKey || e.metaKey || e.altKey) return;
        // A focused button handles Space and Enter natively — stepping in
        // there would fire the same action twice. 1 and 2 are the game's
        // own and have to work wherever the focus is.
        var onButton = e.target && e.target.tagName === "BUTTON";
        if(e.key === " " || e.code === "Space" || e.key === "Enter"){
          if(onButton) return;
          e.preventDefault();
          selfCheck();
        } else if(checked && e.key === "1"){ e.preventDefault(); selfRate(true); }
        else if(checked && e.key === "2"){ e.preventDefault(); selfRate(false); }
        else if(e.key === "h" || e.key === "H"){
          // Whatever has the focus: the button says H, and Check has it.
          e.preventDefault();
          if(revealed) hearWord();      // after Check: the word
          else if(!busy && !checked) playSounds(queue[idx], SLOW_GAP, false);
        }
        return;
      }
      if(e.target && e.target.tagName === "BUTTON") return;
      if(e.key === "h" || e.key === "H"){ e.preventDefault(); if(busy) return; playSounds(queue[idx], SLOW_GAP, false); }
      else if(e.key === " "){ e.preventDefault(); micSwitch(); }
    });

    /* Another tab: stop listening, as Say it does (blend-game.js says why).
       micOn is left alone, so a muted mic stays muted. */
    document.addEventListener("visibilitychange", function(){
      if(SELF_CHECK || !playingNow()) return;
      if(document.hidden) stopListening();
      else holdMic(MIC_SETTLE);   // a short hold, so a stray tail isn't judged
    });

    window.addEventListener("beforeunload", function(){
      micOn = false;
      stopMicLoop(); stopListening(); stopMicCheck();
      if(audio) audio.cancel();
      hush();
      if(window.speechSynthesis){ try{ window.speechSynthesis.cancel(); }catch(e){} }
    });
  }

  return { start: start };
})();
