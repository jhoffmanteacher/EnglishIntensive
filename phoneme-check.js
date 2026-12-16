/* ════════════════════════════════════════════════════════════════════
   phoneme-check.js — judge a made-up word by SOUND, not by a transcript.

   Why this exists. Chrome's speech recogniser only ever returns real
   words, so for "vab" it returns the nearest real word ("fab", "verb").
   On the teacher's recorded reads of the Nonsense list it accepted 7 of
   40 correct readings and 7 of 40 vowel-swapped misreadings — it cannot
   tell them apart (README, "sound-check.html"). A phoneme model has no
   dictionary to fall back on, so it can.

   What this file is. The PURE half of sound-check.html: no DOM, no
   fetch, no model. Given the model's output (per-frame scores over 44
   phoneme tokens) it says whether the word on screen was read right.
   It also holds the audio arithmetic the page needs (normalise, resample,
   a simple energy endpointer), so all of it can be unit-tested in
   tests.html and in Node:  node -e "require('./phoneme-check.js')".
   Nothing here is loaded by a student page.

   How a read is judged — FORCED CHOICE. The model is not asked "what did
   you hear?" (its transcript of a nonsense word is full of near misses:
   "pab" comes out "h ɑ b"). It is asked a narrower question: of the
   target word and its closest neighbours, which one best explains the
   audio? Each candidate is a phoneme sequence, and its score is the CTC
   log-likelihood of that exact sequence given the audio. The neighbours
   ("competitors") are the same word with each of the other four short
   vowels, plus any other word on the Nonsense list one sound away. The
   read is RIGHT when the target beats every competitor:

       margin = ll(target) − max over competitors of ll(competitor)
       right  ⇔  margin > MARGIN

   Forced choice is why this works where a transcript comparison does not:
   an accent, a noisy room or a wobbly vowel shifts every candidate's
   score together, so the ranking holds when the transcript doesn't. On
   one adult speaker, offline, it accepted 31 of 40 correct reads and 2 of
   40 vowel-swap misreads.

   Everything below is ES5 style, like the rest of the site.
   ════════════════════════════════════════════════════════════════════ */
(function(root){
  "use strict";

  /* ── The model, pinned ─────────────────────────────────────────────
     A commit, not "main": the bytes this URL serves can never change,
     and the page checks them against `sha256` anyway before it uses them.
     To move to another revision, change `revision`, `bytes` and `sha256`
     together (README, "sound-check.html"). */
  var MODEL = {
    repo: "robg/speako-phoneme-recognizer",
    revision: "ad0f63cd58fc1bb1e9c261a3b4135997a31c2e58",
    file: "onnx/model_quantized.onnx",
    bytes: 355216594,
    sha256: "1e03fc69aa5be1f365a94ffa17c060feafdadb626b8a662b7ba6b36cb9f0577e",
    license: "Apache-2.0",
    baseModel: "vitouphy/wav2vec2-xls-r-300m-timit-phoneme"
  };
  MODEL.url = "https://huggingface.co/" + MODEL.repo + "/resolve/" + MODEL.revision + "/" + MODEL.file;

  var SAMPLE_RATE = 16000;

  /* The verdict line. A read is right when the target's margin over its
     best competitor is greater than this. 0 = "the target is the single
     best explanation of the audio"; a larger number is stricter. */
  var MARGIN = 0;

  /* The model's token ids, copied from the model's own vocab.json at the
     pinned revision (44 entries; 41 is the CTC blank, "[PAD]"). Baked in
     so this file needs no fetch. Tokens are TIMIT phones in IPA. */
  var VOCAB = {
    "|": 0, "ɑ": 1, "æ": 2, "ə": 3, "aʊ": 4, "aɪ": 5, "b": 6, "ʧ": 7, "d": 8, "ð": 9,
    "ɾ": 10, "ɛ": 11, "ɝ": 12, "eɪ": 13, "f": 14, "g": 15, " ": 16, "h": 17, "ɪ": 18,
    "i": 19, "ʤ": 20, "k": 21, "l": 22, "m": 23, "n": 24, "ŋ": 25, "oʊ": 26, "ɔɪ": 27,
    "p": 28, "ɹ": 29, "s": 30, "ʃ": 31, "t": 32, "θ": 33, "ʊ": 34, "u": 35, "v": 36,
    "w": 37, "j": 38, "z": 39, "[UNK]": 40, "[PAD]": 41
  };
  var BLANK = 41;
  var VOCAB_SIZE = 44;          // the model emits 44 scores per frame (ids 42 and 43 are unused)
  var FRAME_MS = 20;            // one model frame is 20 ms of audio (320 samples at 16 kHz)

  /* Spelling → phones. Short vowels only (the Nonsense list is CVC) and
     the consonants it uses; the speako model's own symbols (ʤ, ɹ). A
     letter with two sounds is written out ("x" = k s), as the listening
     rules do. */
  var CONSONANTS = {
    b: "b", d: "d", f: "f", h: "h", l: "l", m: "m", n: "n", p: "p", s: "s", t: "t",
    v: "v", w: "w", z: "z", k: "k", c: "k", x: "k s", g: "g", j: "ʤ", r: "ɹ", y: "j"
  };
  var VOWELS = { a: "æ", e: "ɛ", i: "ɪ", o: "ɑ", u: "ə" };
  var VOWEL_LETTERS = "aeiou";

  var TOKEN_OF = [];   // id → token, the other way round
  for(var tk in VOCAB) if(Object.prototype.hasOwnProperty.call(VOCAB, tk)) TOKEN_OF[VOCAB[tk]] = tk;

  // Never shown in a transcript.
  var SKIP_TOKENS = { " ": 1, "|": 1, "<s>": 1, "</s>": 1, "<unk>": 1, "[UNK]": 1, "[PAD]": 1, "<pad>": 1 };

  /* ── Spelling to phones ─────────────────────────────────────────── */

  // The target's phones, or null if a letter has no entry (so the page
  // can say "can't judge this word" rather than judge it wrongly).
  function phonesOf(word){
    var w = String(word || "").toLowerCase(), out = [];
    if(!w) return null;
    for(var i = 0; i < w.length; i++){
      var c = w.charAt(i), p = VOWELS[c] || CONSONANTS[c];
      if(!p) return null;
      out.push.apply(out, p.split(" "));
    }
    return out;
  }

  function sameSeq(a, b){
    if(a.length !== b.length) return false;
    for(var i = 0; i < a.length; i++) if(a[i] !== b[i]) return false;
    return true;
  }

  // Levenshtein distance between two arrays of phones.
  function editDistance(a, b){
    var d = [], i, j;
    for(j = 0; j <= b.length; j++) d.push(j);
    for(i = 1; i <= a.length; i++){
      var prev = d.slice();
      d[0] = i;
      for(j = 1; j <= b.length; j++){
        d[j] = Math.min(prev[j] + 1, d[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
    }
    return d[b.length];
  }

  /* The words the target must beat. In this order (it is also the tie-break
     for "best competitor", the first of equals wins):
       1. the same word with each of the other four short vowels, a e i o u;
       2. every other word on `listWords`, in alphabetical order, that is
          exactly one phone away (substitute, add or drop one) and is not
          already a vowel swap.
     Each is { word, kind: "vowel" | "list", phones }. A word with no
     vowel letter has no vowel swaps; a word `phonesOf` can't spell has no
     competitors at all (null). */
  function competitorsOf(word, listWords){
    var w = String(word || "").toLowerCase(), tp = phonesOf(w);
    if(!tp) return null;
    var out = [], seen = {}, i;
    seen[w] = 1;
    var at = -1;
    for(i = 0; i < w.length; i++) if(VOWEL_LETTERS.indexOf(w.charAt(i)) >= 0){ at = i; break; }
    if(at >= 0){
      for(i = 0; i < VOWEL_LETTERS.length; i++){
        var v = VOWEL_LETTERS.charAt(i);
        if(v === w.charAt(at)) continue;
        var sw = w.slice(0, at) + v + w.slice(at + 1);
        out.push({ word: sw, kind: "vowel", phones: phonesOf(sw) });
        seen[sw] = 1;
      }
    }
    var words = (listWords || []).map(function(x){ return String(x).toLowerCase(); });
    words = words.filter(function(x, k){ return words.indexOf(x) === k; }).sort();
    words.forEach(function(x){
      if(seen[x]) return;
      var xp = phonesOf(x);
      if(xp && editDistance(xp, tp) === 1){ out.push({ word: x, kind: "list", phones: xp }); seen[x] = 1; }
    });
    return out;
  }

  /* ── CTC ────────────────────────────────────────────────────────── */

  var NEG = -1e30;   // "impossible", as a number so it survives JSON

  function logAddExp(a, b){
    var m = a > b ? a : b;
    return m + Math.log(1 + Math.exp(-Math.abs(a - b)));
  }

  /* The model's raw scores → log-probabilities, per frame. `logits` is a
     flat array of T×V numbers, frame after frame. Returns a Float64Array
     of the same shape (T×V). */
  function logSoftmax(logits, T, V){
    var out = new Float64Array(T * V);
    for(var t = 0; t < T; t++){
      var o = t * V, mx = -Infinity, k;
      for(k = 0; k < V; k++) if(logits[o + k] > mx) mx = logits[o + k];
      var s = 0;
      for(k = 0; k < V; k++) s += Math.exp(logits[o + k] - mx);
      var lse = mx + Math.log(s);
      for(k = 0; k < V; k++) out[o + k] = logits[o + k] - lse;
    }
    return out;
  }

  /* CTC forward log-likelihood: the log of the total probability of every
     alignment that spells exactly `phones`, given the frames `lp`
     (log-probabilities, flat T×V). The standard forward pass in log space
     over the blank-padded sequence [_ p1 _ p2 _ … pn _]: a state may stay,
     step on, or (from a phone to the next phone, when they differ and a
     blank sits between) skip the blank. Returns NEG when the audio is too
     short to spell the sequence. */
  function ctcLogLik(lp, T, V, phones){
    var ext = [BLANK], i, s, t;
    for(i = 0; i < phones.length; i++){
      var id = VOCAB[phones[i]];
      if(id === undefined) throw new Error("no token for phone " + phones[i]);
      ext.push(id, BLANK);
    }
    var S = ext.length;
    if(!T) return NEG;
    var skip = [];
    for(s = 0; s < S; s++) skip.push(s >= 2 && ext[s] !== BLANK && ext[s] !== ext[s - 2]);
    var a = [], b = [];
    for(s = 0; s < S; s++) a.push(NEG);
    a[0] = lp[ext[0]];
    a[1] = lp[ext[1]];
    for(t = 1; t < T; t++){
      var o = t * V;
      for(s = 0; s < S; s++){
        var x = a[s];
        if(s >= 1) x = logAddExp(x, a[s - 1]);
        if(skip[s]) x = logAddExp(x, a[s - 2]);
        b[s] = x + lp[o + ext[s]];
      }
      var tmp = a; a = b; b = tmp;
    }
    return logAddExp(a[S - 1], a[S - 2]);
  }

  // The model's best guess, frame by frame: collapse repeats, drop blanks.
  // For display only — the verdict never looks at it.
  function greedy(lp, T, V){
    var out = [], prev = -1;
    for(var t = 0; t < T; t++){
      var o = t * V, best = 0;
      for(var j = 1; j < V; j++) if(lp[o + j] > lp[o + best]) best = j;
      if(best !== prev && best !== BLANK){
        var tok = TOKEN_OF[best];
        if(tok !== undefined && !SKIP_TOKENS[tok]) out.push(tok);
      }
      prev = best;
    }
    return out;
  }

  /* The verdict. `lp` is log-probabilities (flat, T×V — run `logSoftmax`
     on the model's output first). Returns null if the word can't be
     spelled in phones or has nothing to be chosen against; otherwise
       { word, phones, ll, competitors: [{word, kind, ll}], best, margin,
         right, greedy }
     where `best` is the competitor with the highest score (the first of
     equals) and `right` is margin > MARGIN. */
  function score(lp, T, V, word, listWords){
    var tp = phonesOf(word), comps = competitorsOf(word, listWords);
    if(!tp || !comps || !comps.length) return null;   // nothing to choose between: no verdict
    var ll = ctcLogLik(lp, T, V, tp), best = null, out = [];
    comps.forEach(function(c){
      var l = ctcLogLik(lp, T, V, c.phones);
      out.push({ word: c.word, kind: c.kind, ll: l });
      if(!best || l > best.ll) best = out[out.length - 1];
    });
    var margin = ll - best.ll;
    return { word: String(word).toLowerCase(), phones: tp, ll: ll, competitors: out,
             best: best, margin: margin, right: margin > MARGIN, greedy: greedy(lp, T, V) };
  }

  /* ── Audio arithmetic ───────────────────────────────────────────── */

  /* Zero mean, unit variance over the whole clip — what the model's own
     preprocessor does (preprocessor_config.json: do_normalize) and what
     the offline experiment fed it. The 1e-7 keeps silence from dividing
     by zero. Returns a new Float32Array. */
  function normalize(samples){
    var n = samples.length, i, sum = 0;
    for(i = 0; i < n; i++) sum += samples[i];
    var mean = n ? sum / n : 0, v = 0;
    for(i = 0; i < n; i++){ var d = samples[i] - mean; v += d * d; }
    var inv = 1 / Math.sqrt((n ? v / n : 0) + 1e-7), out = new Float32Array(n);
    for(i = 0; i < n; i++) out[i] = (samples[i] - mean) * inv;
    return out;
  }

  /* Sample-rate conversion by windowed-sinc interpolation, with the cutoff
     pulled down to the new Nyquist when going down so nothing above 8 kHz
     folds back into the speech (a plain pick-every-third-sample from 48 kHz
     would). 8 lobes each side, Hann window. Returns a new Float32Array. */
  function resample(samples, fromRate, toRate){
    if(fromRate === toRate) return new Float32Array(samples);
    var ratio = fromRate / toRate, n = Math.floor(samples.length / ratio), out = new Float32Array(n);
    var cut = Math.min(1, toRate / fromRate) * 0.98, lobes = 8;
    var half = lobes / cut;                 // reach, in input samples
    for(var i = 0; i < n; i++){
      var c = i * ratio, lo = Math.max(0, Math.ceil(c - half)), hi = Math.min(samples.length - 1, Math.floor(c + half));
      var acc = 0, wsum = 0;
      for(var j = lo; j <= hi; j++){
        var x = (j - c) * cut, sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        var win = 0.5 + 0.5 * Math.cos(Math.PI * (j - c) / half);
        var w = sinc * win;
        acc += samples[j] * w; wsum += w;
      }
      out[i] = wsum ? acc / wsum : 0;       // dividing by the weights keeps the gain at 1 near the edges
    }
    return out;
  }

  function rms(frame){
    var s = 0, n = frame.length;
    for(var i = 0; i < n; i++) s += frame[i] * frame[i];
    return n ? Math.sqrt(s / n) : 0;
  }

  /* A simple energy endpointer, fed one frame's RMS at a time (the page
     feeds 20 ms frames; time here is counted in frames, so it is the same
     in a test as on a Chromebook).

     Phases:  "wait"   no speech yet
              "speech" speech began; waiting for it to end
              "done"   stop — `reason` says why:
                         "end"     `hangMs` of quiet after the speech
                         "cap"     the speech ran `capMs` (a runaway)
                         "nothing" `waitMs` passed and no speech began
                         "stopped" `stop()` was called (the Stop button)
     Speech begins when `startFrames` frames in a row are louder than the
     threshold, and the threshold is max(`minRms`, `ratio` × the room's
     noise floor). Once speech has begun, a frame still counts as speech
     while it is above `tail` × the threshold, so the soft end of a word
     (the release of a final t or b) is not cut off.

     Three things keep a non-word from being taken for one:
       · the first `holdoffMs` of every word are ignored — the Enter key
         that brought the word up is a loud click, and nobody reads that
         fast. (The teacher's recordings open with a burst, most likely that
         key, louder than the word; without this it was taken for speech.)
         The same frames measure the room's noise on the first word;
       · a burst shorter than `minLoudMs` that is followed by `hangMs` of
         quiet is thrown away and listening resumes;
       · the noise floor carries over between words (`reset` keeps it), so
         the room is learned once; after the first word it follows only
         frames that are not speech, as a slow running mean.

     `span()` is { startMs, endMs } of the speech (first and last loud
     frame, in ms from the last reset), or null. */
  function makeEndpointer(opts){
    var o = opts || {};
    var frameMs = o.frameMs || FRAME_MS, startFrames = o.startFrames || 3, hangMs = o.hangMs === undefined ? 600 : o.hangMs,
        capMs = o.capMs || 3000, waitMs = o.waitMs || 8000, minRms = o.minRms || 0.012, ratio = o.ratio || 4,
        minLoudMs = o.minLoudMs || 100, tail = o.tail || 0.4, holdoffMs = o.holdoffMs === undefined ? 300 : o.holdoffMs;
    // The room's noise floor. Until it has been measured it is a guess
    // (0.002). The first word's holdoff is the measurement: the quietest
    // frame in it (a click can only make frames louder, never quieter), so a
    // room that is steadily noisy is learned before anything is judged
    // speech. From then on the floor moves slowly with the quiet frames.
    // `opts.floor` starts it somewhere known.
    var seeded = o.floor !== undefined, floor = seeded ? o.floor : 0.002, holdMin;
    var phase, reason, frames, run, firstLoud, lastLoud, loudFrames, quiet, speechStartFrame;

    function reset(){
      phase = "wait"; reason = ""; frames = 0; run = 0; firstLoud = -1; lastLoud = -1; loudFrames = 0; quiet = 0; speechStartFrame = -1;
      holdMin = Infinity;
    }
    function threshold(){ return Math.max(minRms, ratio * floor); }
    function forget(){ run = 0; firstLoud = -1; lastLoud = -1; loudFrames = 0; quiet = 0; speechStartFrame = -1; }
    function push(level){
      if(phase === "done") return phase;
      var idx = frames++;
      if(idx * frameMs < holdoffMs){ if(!seeded && level < holdMin) holdMin = level; return phase; }
      if(!seeded && holdMin < Infinity){ floor = holdMin; seeded = true; }
      var thr = threshold();
      if(phase === "wait"){
        if(level > thr){
          if(run === 0) firstLoud = idx;
          run++;
          if(run >= startFrames){ phase = "speech"; speechStartFrame = firstLoud; lastLoud = idx; loudFrames = run; quiet = 0; }
        } else {
          run = 0;
          if(!seeded){ floor = level; seeded = true; }
          else floor = floor * 0.95 + level * 0.05;
        }
      } else {
        if(level > thr * tail){ lastLoud = idx; loudFrames++; quiet = 0; }
        else quiet++;
        if(quiet * frameMs >= hangMs){
          if(loudFrames * frameMs < minLoudMs){ phase = "wait"; forget(); }   // too short to be a word
          else { phase = "done"; reason = "end"; }
        } else if((idx - speechStartFrame + 1) * frameMs >= capMs){ phase = "done"; reason = "cap"; }
      }
      if(phase === "wait" && frames * frameMs >= waitMs){ phase = "done"; reason = "nothing"; }
      return phase;
    }
    reset();
    return {
      push: push,
      reset: reset,
      // Stop now (the teacher pressed Stop): whatever has been heard counts.
      stop: function(){ if(phase !== "done"){ reason = speechStartFrame >= 0 ? "stopped" : "nothing"; phase = "done"; } return phase; },
      phase: function(){ return phase; },
      reason: function(){ return reason; },
      floor: function(){ return floor; },
      threshold: threshold,
      frames: function(){ return frames; },
      span: function(){
        return speechStartFrame < 0 ? null : { startMs: speechStartFrame * frameMs, endMs: (lastLoud + 1) * frameMs };
      }
    };
  }

  /* The part of a clip worth sending to the model: the endpointer's span
     with `padMs` either side (clamped to the clip). With no span, the
     last `fallbackMs` of the clip. Times are ms; returns { from, to } in
     samples at `rate`. */
  function clipRange(totalSamples, rate, span, padMs, fallbackMs){
    var pad = padMs === undefined ? 300 : padMs, from, to;
    if(span){ from = Math.round((span.startMs - pad) * rate / 1000); to = Math.round((span.endMs + pad) * rate / 1000); }
    else { to = totalSamples; from = totalSamples - Math.round((fallbackMs || 3000) * rate / 1000); }
    return { from: Math.max(0, from), to: Math.min(totalSamples, to) };
  }

  /* ── Hex ────────────────────────────────────────────────────────── */
  function toHex(buffer){
    var b = new Uint8Array(buffer), s = "";
    for(var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16);
    return s;
  }

  var api = {
    MODEL: MODEL, SAMPLE_RATE: SAMPLE_RATE, MARGIN: MARGIN, VOCAB: VOCAB, BLANK: BLANK, VOCAB_SIZE: VOCAB_SIZE, FRAME_MS: FRAME_MS,
    CONSONANTS: CONSONANTS, VOWELS: VOWELS, NEG: NEG,
    phonesOf: phonesOf, editDistance: editDistance, competitorsOf: competitorsOf, sameSeq: sameSeq,
    logSoftmax: logSoftmax, ctcLogLik: ctcLogLik, greedy: greedy, score: score,
    normalize: normalize, resample: resample, rms: rms, makeEndpointer: makeEndpointer, clipRange: clipRange, toHex: toHex
  };
  root.EIPhoneme = api;
  if(typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);
