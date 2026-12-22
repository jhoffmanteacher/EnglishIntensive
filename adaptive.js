/* ════════════════════════════════════════════════════════════════════
   adaptive.js — which words come up next, and how often.

   Everything here is PURE: no DOM, no storage, no clock of its own (the
   caller passes `now`), no randomness that isn't injected (`rnd`). That
   is what makes it testable — tests.html exercises the whole file — and
   it is why the scheduling rules live here rather than inside the game
   engines, which are full of mic state and timers.

   ── The model ─────────────────────────────────────────────────────────
   One stat record per word, per list:

     { n, r, w, s, box, last, lat, k, d, dd }
       n     times the word has come up
       r     times it came back RIGHT ON THE FIRST TRY
       w     times it didn't
       s     current run of first-try-correct answers
       box   Leitner box, 0–5 — how long the word has earned off
       last  epoch ms of the last time it came up
       lat   running average of how long a CORRECT answer took, in ms;
             0 where nothing has timed it (most modes can't)
     k     misses counted by kind (only Say It can tell)
     d     different days it was right on the first try, 0-3 (see Kept)
     dd    epoch ms of the last day counted in d

   Only first-try answers count as right. Getting a word after being told
   it isn't knowing it, and the whole point of the deck is to be honest
   about what the student can actually do cold. (This matches the rule the
   comeback deck already used: a word leaves it "the moment it's read
   correctly on the first try".)

   ── How often a word comes up ─────────────────────────────────────────
   Two independent pulls, multiplied:

     missWeight  how badly it's going — accuracy 0 → 6.0, 50 % → 3.5,
                 100 % → 1.0. A word missed most of the time is roughly
                 six times as likely to be picked as one that's solid.
     dueFactor   whether it's had its rest. Each box earns a longer break
                 (same day, 1 day, 2, 4, 8, 16). Inside the break the word
                 is damped rather than banned — it can still appear, just
                 far less often — because a hard ban makes short sessions
                 repeat the same handful of words and makes a long gap
                 dump everything at once.

   A word the student has never seen sits at a flat NEW_WEIGHT, between
   "solid" and "shaky" — new material keeps flowing without crowding out
   the words that are actually failing.

   ── Solid ─────────────────────────────────────────────────────────────
   A word is solid (isMastered) in the top box, once its last three
   answers were right on the first try OR it is right on 90 % of every
   first try it has had. Old misses are forgiven by a fresh run of three;
   the next miss takes the word out of the top box again.

   ── Kept ──────────────────────────────────────────────────────────────
   Solid can be earned in one sitting, so it says little about next week.
   A word is kept (isKept) once it has been right on the first try on
   KEPT_DAYS different days (local calendar days). A miss takes one day
   back, so it takes another day to make up. Until then a word from a
   finished list comes back now and then (pickReview). That is the other
   half of letting a student move on with words still shaky (the teacher,
   2026-12-22: "Make it possible to move on but students come back too").

   ── Moving on ─────────────────────────────────────────────────────────
   A way of a list reaches the bar when its solid words, plus its hard
   words (HARD_TRIES answers and still not solid and at pace) up to
   HARD_SHARE of the list, make the number the bar asks for. Without the
   second half a few words a student cannot get, or the mic cannot hear,
   held a list up for good (wayReached).

   ── The teacher's mark ────────────────────────────────────────────────
   The teacher can say a student reads a word fine (a mic that mishears
   it, say). The mark is stored on the assignment, never on the student's
   own record; withMarks lays it over the stats as `ok` wherever they are
   read to decide something. A marked word is solid, at pace and kept.

   ── Speed ─────────────────────────────────────────────────────────────
   A word decoded in three seconds is not a sight word. Where a mode can
   time an answer (the flash cards can; the mic and typing modes can't),
   a word averaging over SLOW_MS is pulled back into rotation harder than
   its accuracy alone would ask for. It does NOT stop counting as
   mastered: the student's own "12 of 20 solid" must not drop the day a
   stopwatch appears. Slow-but-right is the teacher's report, not the
   student's score.
   ════════════════════════════════════════════════════════════════════ */

window.Adaptive = (function(){
  "use strict";

  var DAY = 86400000;

  var NEW_WEIGHT   = 3.0;   // never-practiced word
  var MIN_WEIGHT   = 0.05;  // nothing is ever truly unpickable
  var MAX_BOX      = 5;
  // Days of rest each box earns. Box 0 is "same session is fine".
  var BOX_DAYS     = [0, 1, 2, 4, 8, 16];
  // How far a not-yet-due word is damped, at its floor (just practiced).
  var REST_FLOOR   = 0.22;
  // A word that has graduated (solid: see isMastered) gets damped again
  // on top of that — it has earned the right to stop taking up slots.
  var MASTERED_DAMP = 0.35;
  var MASTERED_ACC  = 0.9;
  // First-try rights in a row that make a top-box word solid whatever its
  // old misses were. See isMastered().
  var MASTERED_RUN  = 3;
  // Different days right on the first try before a word stops coming back.
  var KEPT_DAYS     = 3;
  /* Moving on (wayReached). Eight answers is two or three rounds of real
     trying; a quarter of the list is the most that can be set aside, so a
     student who is missing most of a list still stays on it. */
  var HARD_TRIES    = 8;
  var HARD_SHARE    = 0.25;
  var MARKS_CAP     = 500;  // teacher marks kept per student
  /* How long a word may take before it stops counting as read and starts
     counting as worked out. 2.5 s is generous for a one-syllable word on a
     flash card and still well short of what sounding out takes. A slow
     word is pulled back into rotation harder than its accuracy alone
     would ask for — being right about a word you had to decode is not the
     same as knowing it. */
  /* The seven things diagnose() can blame, and the only keys the stat's
     error tally will hold. A closed set on purpose: this is written from
     a game engine into a document the teacher reads, and an open map
     would let one bad build put anything in front of a class. */
  var ERROR_KINDS = ["blend","sound","vowel","consonant","missing","extra","other"];
  var MAX_KIND = 999;

  var SLOW_MS     = 2500;
  var SLOW_BOOST  = 1.5;
  var LAT_ALPHA   = 0.4;    // weight of the newest time in the running average
  var MAX_LAT_MS  = 60000;  // anything longer is a student who walked away

  function has(o, k){ return !!o && Object.prototype.hasOwnProperty.call(o, k); }
  function clamp(v, lo, hi){ return v < lo ? lo : v > hi ? hi : v; }
  function num(v, dflt){ return (typeof v === "number" && isFinite(v)) ? v : dflt; }

  function emptyStat(){ return { n:0, r:0, w:0, s:0, box:0, last:0, lat:0, k:{}, d:0, dd:0 }; }

  // The same LOCAL calendar day: a student's "today", not UTC's.
  function sameDay(a, b){ return new Date(a).toDateString() === new Date(b).toDateString(); }

  /* localStorage and Firestore are both hand-editable and outlive any
     change to this file, so nothing read back is trusted: a record is
     rebuilt field by field, out-of-range values are pulled back into
     range, and anything unrecognisable becomes a fresh stat. */
  function sanitizeStat(raw){
    if(!raw || typeof raw !== "object") return emptyStat();
    var n = Math.max(0, Math.floor(num(raw.n, 0)));
    var r = clamp(Math.floor(num(raw.r, 0)), 0, n);
    var w = clamp(Math.floor(num(raw.w, 0)), 0, n);
    var dd = Math.max(0, Math.floor(num(raw.dd, 0)));
    var out = {
      n: n, r: r, w: w,
      // The current run is part of r, so it can't be longer than r. It
      // decides solid (isMastered), so a hand-edited run is held to that.
      s: clamp(Math.floor(num(raw.s, 0)), 0, r),
      box: clamp(Math.floor(num(raw.box, 0)), 0, MAX_BOX),
      last: Math.max(0, Math.floor(num(raw.last, 0))),
      // Time to answer, in ms — 0 means "never timed", which is every
      // stat written before the flash cards started measuring and every
      // stat from a mode that can't measure.
      lat: clamp(Math.floor(num(raw.lat, 0)), 0, MAX_LAT_MS),
      // What kind of wrong, counted. Only Say It can say, and only on the
      // reveal; everything else leaves this empty.
      k: sanitizeKinds(raw.k),
      // A day counted is a first-try right, so never more than r, and
      // none without the date of the last one. A record from before days
      // were counted reads 0, so its word simply comes back.
      d: dd ? clamp(Math.floor(num(raw.d, 0)), 0, Math.min(KEPT_DAYS, r)) : 0,
      dd: dd
    };
    // Only ever set by withMarks. No key at all otherwise, so it can't
    // end up stored as false.
    if(raw.ok === true) out.ok = true;
    return out;
  }

  function sanitizeKinds(raw){
    var out = {};
    if(!raw || typeof raw !== "object") return out;
    for(var i=0;i<ERROR_KINDS.length;i++){
      var k = ERROR_KINDS[i];
      var v = clamp(Math.floor(num(raw[k], 0)), 0, MAX_KIND);
      if(v > 0) out[k] = v;
    }
    return out;
  }

  function sanitizeStats(raw){
    var out = {};
    if(!raw || typeof raw !== "object") return out;
    for(var k in raw){
      if(!Object.prototype.hasOwnProperty.call(raw, k)) continue;
      if(typeof k !== "string" || !k) continue;
      out[k] = sanitizeStat(raw[k]);
    }
    return out;
  }

  /* One answer. `correct` means right on the FIRST try.

     A miss drops the word one box rather than resetting it to 0. Resetting
     is the textbook Leitner move and it is too harsh here: a student who
     fumbles one word in the middle of a good run then sees it every single
     session for a week, which is how a practice deck turns into a
     punishment. One box back means it comes around soon, not constantly. */
  function updateStat(stat, correct, now, ms, kind){
    var s = sanitizeStat(stat);
    // The result is what gets stored, and the teacher's mark never is.
    delete s.ok;
    s.n += 1;
    /* One vote per miss for what kind of wrong it was. Only Say It knows
       — it is the only mode that hears what the student actually said —
       and only on the reveal, so this counts words given up on rather
       than words fumbled once. A kind that isn't one of the seven is
       simply not counted. */
    if(!correct && kind && ERROR_KINDS.indexOf(kind) !== -1){
      s.k[kind] = Math.min(MAX_KIND, (s.k[kind] || 0) + 1);
    }
    s.last = Math.max(0, Math.floor(num(now, 0)));
    if(correct){
      s.r += 1;
      s.s += 1;
      s.box = Math.min(MAX_BOX, s.box + 1);
      // One day counts once, however often the word is right on it.
      if(s.last && (!s.dd || !sameDay(s.dd, s.last))){
        s.d = Math.min(KEPT_DAYS, s.d + 1);
        s.dd = s.last;
      }
      /* Only correct answers are timed. A wrong answer's clock is
         measuring how long the student stared at a word they didn't
         know, which is a different thing and would drag the average
         toward "slow" for words they simply haven't learned yet.
         A running average, not the last reading: one interruption
         shouldn't reclassify a word. */
      var t = num(ms, 0);
      if(t > 0){
        t = clamp(Math.round(t), 0, MAX_LAT_MS);
        s.lat = s.lat ? Math.round((1 - LAT_ALPHA) * s.lat + LAT_ALPHA * t) : t;
      }
    } else {
      s.w += 1;
      s.s = 0;
      s.box = Math.max(0, s.box - 1);
      // dd stays: a day already counted can't be counted again today.
      s.d = Math.max(0, s.d - 1);
    }
    return s;
  }

  /* Laplace-smoothed accuracy: (r+1)/(n+2). Two purposes — it keeps a
     brand-new word off 0 % or 100 % after a single answer (one lucky
     guess is not mastery, one slip is not a crisis), and it means the
     first few answers move the estimate a lot while later ones move it
     little, which is the behaviour you want from a practice deck. */
  function accuracy(stat){
    var s = sanitizeStat(stat);
    return (s.r + 1) / (s.n + 2);
  }

  // The raw, unsmoothed number — this is what a teacher should see, since
  // "8 of 10" is a fact and the smoothed version is a modelling choice.
  function rawAccuracy(stat){
    var s = sanitizeStat(stat);
    return s.n ? s.r / s.n : null;
  }

  /* Solid: in the top box, AND either the last MASTERED_RUN answers were
     right on the first try or it is right on MASTERED_ACC of every first
     try it has ever had.

     The run is the half that forgives old misses (the teacher, 2026-12-03:
     "forgive old misses. every time is fresh"). Lifetime accuracy alone
     never forgets: one miss costs nine rights to pay off, so a student
     reading 90 % of words right on the first try — or one whose mic
     misheard them a few times — never got 18 of a 20-word list solid in
     300 rounds, and a sequence never moved on. Three right in a row is
     recent evidence; the top box still takes at least five rights to
     reach, and the next miss takes the word out of it again.

     The lifetime half is kept so this can only ever say yes more often
     than before: a word that was solid stays solid, and nobody's
     "12 of 20 solid" drops the day the rule changed. */
  function isMastered(stat){
    var s = sanitizeStat(stat);
    if(s.ok) return true;
    if(s.box < MAX_BOX || !s.n) return false;
    return s.s >= MASTERED_RUN || rawAccuracy(s) >= MASTERED_ACC;
  }

  /* Right, but not yet a sight word. Deliberately NOT part of
     isMastered(): the student's own tile says "12 of 20 solid", and a
     speed measurement arriving should never make that number go down —
     nothing about their reading changed the day the cards learned to use
     a stopwatch. Speed is the scheduler's business and the teacher's. */
  // A word the teacher marked is not slow either: the mark has to count
  // it toward the list (listSolid), whatever the stopwatch said before.
  function isSlow(stat){
    var s = sanitizeStat(stat);
    return !s.ok && s.lat > SLOW_MS;
  }

  function isKept(stat){
    var s = sanitizeStat(stat);
    return !!s.ok || s.d >= KEPT_DAYS;
  }

  // Tried plenty and still not solid. (A marked word is solid, so never.)
  function isHard(stat){
    var s = sanitizeStat(stat);
    return s.n >= HARD_TRIES && !isMastered(s);
  }

  /* ── the teacher's marks ─────────────────────────────────────────── */
  // { "<listId>|<word>": ms } off a document the teacher wrote.
  function sanitizeMarks(raw){
    var out = {}, count = 0;
    if(!raw || typeof raw !== "object") return out;
    for(var k in raw){
      if(!has(raw, k) || typeof k !== "string" || !k) continue;
      var v = num(raw[k], 0);
      if(v <= 0) continue;
      out[k] = v;
      if(++count >= MARKS_CAP) break;
    }
    return out;
  }

  /* A copy of the stats with `ok` on the marked words and on nothing else:
     an `ok` found on a stat (a student can write their own record) is
     dropped. A mark for a word never played has nothing to sit on. Pure. */
  function withMarks(stats, marks){
    var out = {};
    for(var k in stats){
      if(!has(stats, k)) continue;
      var from = stats[k], s = {};
      for(var f in from) if(has(from, f) && f !== "ok") s[f] = from[f];
      if(has(marks, k) && num(marks[k], 0) > 0) s.ok = true;
      out[k] = s;
    }
    return out;
  }

  function dueFactor(stat, now){
    var s = sanitizeStat(stat);
    if(!s.last) return 1;
    var restDays = BOX_DAYS[clamp(s.box, 0, MAX_BOX)];
    if(restDays <= 0) return 1;
    var ageDays = Math.max(0, (num(now, 0) - s.last)) / DAY;
    if(ageDays >= restDays) return 1;
    // Ramp from REST_FLOOR straight after practice up to 1 when due.
    return REST_FLOOR + (1 - REST_FLOOR) * (ageDays / restDays);
  }

  function weight(stat, now){
    if(!stat || !stat.n) return NEW_WEIGHT;
    var s = sanitizeStat(stat);
    if(s.ok) return MIN_WEIGHT;   // the teacher says they read it
    var missWeight = 1 + 5 * (1 - accuracy(s));
    var wgt = missWeight * dueFactor(s, now);
    if(isMastered(s)) wgt *= MASTERED_DAMP;
    // A word decoded in three seconds is not a sight word, however
    // reliably it comes back right. It keeps coming round.
    if(isSlow(s)) wgt *= SLOW_BOOST;
    return Math.max(MIN_WEIGHT, wgt);
  }

  /* Weighted sample without replacement.

     Without replacement matters: a session that can serve the same word
     twice feels broken, and the reveal-on-second-miss would show the
     answer before the repeat. So each pick removes its word from the pool
     and the remaining weights are re-normalised.

     `rnd` is injected so tests can pin the sequence; it defaults to
     Math.random. `words` is the pool (plain strings — dotted syllable
     entries are the caller's business, see keyFor). */
  function pickSession(words, stats, size, now, rnd){
    var pool = (words || []).slice();
    var random = rnd || Math.random;
    var want = Math.min(Math.max(0, Math.floor(num(size, 0))), pool.length);
    var weights = pool.map(function(word){ return weight(stats && stats[word], now); });
    var out = [];
    for(var picked = 0; picked < want; picked++){
      var total = 0, i;
      for(i = 0; i < weights.length; i++) total += weights[i];
      if(total <= 0) break;
      var target = random() * total, acc = 0, chosen = weights.length - 1;
      for(i = 0; i < weights.length; i++){
        acc += weights[i];
        if(target < acc){ chosen = i; break; }
      }
      out.push(pool[chosen]);
      pool.splice(chosen, 1);
      weights.splice(chosen, 1);
    }
    return out;
  }

  /* Which words from finished lists come back this round. `cands` is
     [{ listId, word, stat }]; the answer is at most `cap` of them: played
     before, not yet kept, not already answered today, never one word
     twice. OLDEST FIRST, and that is the fairness: a word a student cannot
     get goes to the back of the line each time it is tried, so it can't
     hold the few slots. `rnd` only breaks ties. */
  function pickReview(cands, cap, now, rnd){
    var random = rnd || Math.random, today = num(now, 0);
    var rows = [];
    (cands || []).forEach(function(c){
      var s = sanitizeStat(c && c.stat);
      if(!s.n || isKept(s)) return;
      if(s.last && sameDay(s.last, today)) return;
      rows.push({ c: c, last: s.last, tie: random() });
    });
    rows.sort(function(a, b){ return a.last !== b.last ? a.last - b.last : a.tie - b.tie; });
    var out = [], seen = {};
    for(var i=0;i<rows.length && out.length < cap;i++){
      var w = "w:" + rows[i].c.word;
      if(seen[w]) continue;
      seen[w] = true;
      out.push(rows[i].c);
    }
    return out;
  }

  /* Worst-first ordering, for the teacher's per-student view and for the
     "practice my missed words" run. Sorted by accuracy ascending, then by
     miss count descending, then alphabetically so the order is stable
     rather than dependent on object key order. Words never practiced are
     excluded — "unknown" is not "struggling". */
  function rank(stats){
    var rows = [];
    for(var word in stats){
      if(!has(stats, word)) continue;
      var s = sanitizeStat(stats[word]);
      if(!s.n) continue;
      rows.push({ word: word, stat: s, acc: rawAccuracy(s), misses: s.w });
    }
    rows.sort(function(a, b){
      if(a.acc !== b.acc) return a.acc - b.acc;
      if(a.misses !== b.misses) return b.misses - a.misses;
      return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
    });
    return rows;
  }

  /* One student's headline numbers, for the roster row and the end-screen
     summary. `attempts`/`right` are lifetime totals across every word. */
  function summarize(stats){
    var attempts = 0, right = 0, words = 0, mastered = 0, struggling = 0, slow = 0, last = 0;
    var kinds = {}, slowRight = 0;
    for(var word in stats){
      if(!has(stats, word)) continue;
      var s = sanitizeStat(stats[word]);
      if(!s.n) continue;
      words++; attempts += s.n; right += s.r;
      if(s.last > last) last = s.last;
      // Right, but not at pace — counted over every word, not just the
      // mastered ones, because "slow but right" is the phrase a teacher
      // uses about a word the student always gets and never gets quickly.
      if(isSlow(s) && s.r > 0) slowRight++;
      for(var kk in s.k){
        if(!has(s.k, kk)) continue;
        kinds[kk] = (kinds[kk] || 0) + s.k[kk];
      }
      if(isMastered(s)){
        mastered++;
        // Counted INSIDE mastered, not beside it: the useful question is
        // "how many of the words they own can they read at pace", so the
        // dashboard prints "12 solid (4 slow)" and the ready-to-move-up
        // rule uses mastered − slow. A word that is slow and not yet
        // mastered is already counted as shaky.
        if(isSlow(s)) slow++;
      }
      else if(rawAccuracy(s) < 0.6) struggling++;
    }
    return {
      words: words,
      attempts: attempts,
      right: right,
      accuracy: attempts ? right / attempts : null,
      mastered: mastered,
      struggling: struggling,
      // Solid words that are still slow. Never printed on a student page
      // — see isSlow(). The dashboard reads it; the tile does not.
      slow: slow,
      // Every word that comes back right and comes back slowly.
      slowRight: slowRight,
      // What kind of wrong, summed across every word.
      kinds: kinds,
      lastSeen: last
    };
  }

  /* Stats are keyed "<listId>|<word>" in one flat map on the student's
     document. Flat rather than nested because Firestore merge-writes and
     the sanitizer both stay simple, and "|" can't appear in a word.
     The list id is part of the key on purpose: "coin" in the reading game
     and "coin" in the spelling game are different skills, and a student
     can be fluent at one while failing the other. */
  function keyFor(listId, word){ return String(listId) + "|" + String(word); }
  function parseKey(key){
    var i = String(key).indexOf("|");
    if(i === -1) return { listId: null, word: String(key) };
    return { listId: key.slice(0, i), word: key.slice(i + 1) };
  }
  /* ── what the mic heard ────────────────────────────────────────────
     Not a stat — a short tail of the transcripts the recogniser returned
     for a word the student missed, keyed the same way stats are. It lives
     here beside sanitizeStats because this file owns the shape of
     students/{uid}, and both the student's store and the teacher's
     dashboard have to agree about it.

     Why keep it at all: a word that comes back as "bread" every time is a
     reading error, and a word that comes back as "crab, crabbe, crabb" is
     the recogniser failing, and only the transcripts tell those apart.
     Five is enough to see a pattern and short enough that a hundred words
     of it is still a few kilobytes. */
  var HEARD_CAP = 5;
  var HEARD_MAX_LEN = 40;

  // Whatever the recogniser said, reduced to something safe to store and
  // print: lowercase, letters/digits/apostrophe/space, and short.
  function cleanHeard(s){
    if(typeof s !== "string") return "";   // "[object Object]" is not a transcript
    return s.toLowerCase()
      .replace(/[^a-z0-9' ]/g, " ").replace(/\s+/g, " ").trim().slice(0, HEARD_MAX_LEN).trim();
  }

  // Newest last, no repeats, capped. A student who says "bread" four
  // times running should leave one entry, not fill the tail with it.
  function pushHeard(list, text, cap){
    var t = cleanHeard(text);
    var out = (Array.isArray(list) ? list : []).map(cleanHeard).filter(Boolean);
    if(!t) return out.slice(-(cap || HEARD_CAP));
    out = out.filter(function(x){ return x !== t; });
    out.push(t);
    return out.slice(-(cap || HEARD_CAP));
  }

  function sanitizeHeard(raw){
    var out = {};
    if(!raw || typeof raw !== "object") return out;
    for(var k in raw){
      if(!has(raw, k) || typeof k !== "string" || !k) continue;
      var v = Array.isArray(raw[k]) ? raw[k] : [];
      var clean = [], i;
      for(i=0;i<v.length;i++){
        var t = cleanHeard(v[i]);
        if(t && clean.indexOf(t) === -1) clean.push(t);
      }
      if(clean.length) out[k] = clean.slice(-HEARD_CAP);
    }
    return out;
  }

  /* ── fluency runs ──────────────────────────────────────────────────
     One entry per finished timed read, oldest first, per list. Not a
     stat: a rate belongs to a whole run, not to a word, and nothing in
     the scheduler reads it. It is here for the same reason the heard map
     is — this file owns the shape of students/{uid}, and the student's
     store and the teacher's dashboard have to agree about it.

     Thirty is a term's worth of weekly reads and a few kilobytes. The
     tail is what makes a sparkline; a single latest number would say
     nothing about whether anything is changing. */
  var FLUENCY_CAP = 30;
  var MAX_CWPM = 400;      // nobody reads faster; anything higher is a bug

  function sanitizeRun(raw){
    if(!raw || typeof raw !== "object") return null;
    // A run with no rate on it is not a run — it is a half-written
    // document, and averaging it in would drag a sparkline to the floor.
    var raw_cwpm = num(raw.cwpm, NaN);
    if(!isFinite(raw_cwpm)) return null;
    var cwpm = clamp(Math.floor(raw_cwpm), 0, MAX_CWPM);
    return {
      at: Math.max(0, Math.floor(num(raw.at, 0))),
      cwpm: cwpm,
      errors: Math.max(0, Math.floor(num(raw.errors, 0))),
      n: Math.max(0, Math.floor(num(raw.n, 0)))
    };
  }

  function sanitizeFluency(raw){
    var out = {};
    if(!raw || typeof raw !== "object") return out;
    for(var k in raw){
      if(!has(raw, k) || typeof k !== "string" || !k) continue;
      var list = Array.isArray(raw[k]) ? raw[k] : [];
      var clean = [], i, r;
      for(i=0;i<list.length;i++){
        r = sanitizeRun(list[i]);
        if(r) clean.push(r);
      }
      if(clean.length) out[k] = clean.slice(-FLUENCY_CAP);
    }
    return out;
  }

  function pushRun(list, run, cap){
    var r = sanitizeRun(run);
    var out = (Array.isArray(list) ? list : []).map(sanitizeRun).filter(Boolean);
    if(r) out.push(r);
    return out.slice(-(cap || FLUENCY_CAP));
  }

  // Latest and best of a list's runs — the two numbers a sparkline needs
  // a caption for.
  function fluencySummary(runs){
    var list = (Array.isArray(runs) ? runs : []).map(sanitizeRun).filter(Boolean);
    if(!list.length) return null;
    var best = 0, i;
    for(i=0;i<list.length;i++) if(list[i].cwpm > best) best = list[i].cwpm;
    return { latest: list[list.length-1].cwpm, best: best, runs: list.length, last: list[list.length-1] };
  }

  /* ── how far through a list ────────────────────────────────────────
     The share of a list's words that are solid AND at pace: the count
     behind a sequence's bar (listSolid), as a fraction, for the dashboard
     to say how far through a list a student is.

     `totalOf(listId)` is injected because this file knows nothing about
     the word library. Without it the share is 0, which is the safe way to
     be wrong: nobody gets moved on by accident. */
  function listShare(stats, listId, totalOf){
    var m = listMeasure(totalOf, listId);
    if(!m.total) return 0;
    return listSolid(stats, listId, m.words) / m.total;
  }

  /* What `totalOf(listId)` says about a list. The site passes the list's
     WORDS (store.js and teacher.js: an array of the plain words on the
     list now, empty for a list the library doesn't have), and then only
     those words count: a word taken off a list stops counting toward it,
     its stats stay where they are, and a list can never read "22 of 20".
     A bare number (the size alone) is the older form; with it every word
     ever answered under the id counts. */
  function listMeasure(totalOf, listId){
    var v = typeof totalOf === "function" ? totalOf(listId) : null;
    if(Array.isArray(v)) return { total: v.length, words: v };
    return { total: Math.max(0, Math.floor(num(v, 0))), words: null };
  }

  /* The count behind listShare: how many of one list's words are solid and
     at pace. Solid AND at pace, where anything timed it; a word that was
     never timed has lat 0 and is simply solid, which is every mode but the
     flash cards. With `words` (the list's plain words now) it counts those
     words only, so it is never more than the list's length; without, every
     word answered under the id. */
  function listSolid(stats, listId, words){
    var solid = 0, s;
    stats = stats || {};
    if(Array.isArray(words)){
      for(var i=0;i<words.length;i++){
        var key = keyFor(listId, words[i]);
        if(!has(stats, key)) continue;
        s = sanitizeStat(stats[key]);
        if(isMastered(s) && !isSlow(s)) solid++;
      }
      return solid;
    }
    var prefix = listId + "|";
    for(var k in stats){
      if(!has(stats, k) || k.indexOf(prefix) !== 0) continue;
      s = sanitizeStat(stats[k]);
      if(isMastered(s) && !isSlow(s)) solid++;
    }
    return solid;
  }

  /* How many of a list's words count as hard when moving on: HARD_TRIES
     answers and still not both solid and at pace — so a flash card that is
     always right but always slow can be set aside too. Over the same words
     listSolid counts, so the two never overlap. */
  function listHard(stats, listId, words){
    var keys = [], k, i, hard = 0;
    stats = stats || {};
    if(Array.isArray(words)){
      for(i=0;i<words.length;i++) keys.push(keyFor(listId, words[i]));
    } else {
      for(k in stats) if(k.indexOf(listId + "|") === 0) keys.push(k);
    }
    for(i=0;i<keys.length;i++){
      if(!has(stats, keys[i])) continue;
      var s = sanitizeStat(stats[keys[i]]);
      if(s.n >= HARD_TRIES && !(isMastered(s) && !isSlow(s))) hard++;
    }
    return hard;
  }

  /* One way of playing a list against the bar, in whole words: its solid
     words, the hard ones set aside (capped at HARD_SHARE of the list), what
     the bar asks for, and whether the two make it. The one place this is
     counted: wayReached and the dashboard's progress both read it, so the
     dashboard can't ask for more words of a list the student has finished.
     A list with no words (gone from the library) has nothing to wait for. */
  function wayCount(stats, listId, bar, totalOf){
    var m = listMeasure(totalOf, listId);
    var solid = listSolid(stats, listId, m.words);
    var aside = Math.min(listHard(stats, listId, m.words), Math.floor(HARD_SHARE * m.total));
    var need = stepNeed(bar, m.total);
    return { solid: solid, aside: aside, need: need, total: m.total,
             reached: m.total <= 0 || solid + aside >= need };
  }

  /* Has one way of playing a list reached the bar? stepFinished and openIds
     both ask here, so they cannot disagree. */
  function wayReached(stats, listId, bar, totalOf){
    return wayCount(stats, listId, bar, totalOf).reached;
  }

  /* May a list lend its words to another round, for a student with no
     sequence: the bar's worth of its words have been answered MAX_BOX times
     or more. Not wayReached: that is worked out again on every load and can
     go back down, so missing a borrowed word un-finished its list, its words
     stopped coming back and answers from the missed-words pile were dropped.
     Answers only go up, and every reached list passes (a solid word has had
     MAX_BOX rights, a hard one HARD_TRIES answers). */
  function wayPractised(stats, listId, totalOf){
    var m = listMeasure(totalOf, listId), keys = [], i, k, tried = 0;
    stats = stats || {};
    if(m.words){
      for(i=0;i<m.words.length;i++) keys.push(keyFor(listId, m.words[i]));
    } else {
      for(k in stats) if(k.indexOf(listId + "|") === 0) keys.push(k);
    }
    for(i=0;i<keys.length;i++){
      if(has(stats, keys[i]) && sanitizeStat(stats[keys[i]]).n >= MAX_BOX) tried++;
    }
    return tried >= stepNeed(DEFAULT_BAR, m.total);
  }

  /* ── a sequence: one student's lists, in order ─────────────────────
     A teacher gives a student a PLAN instead of a set: steps, in order, and
     the student moves to the next step when they have finished this one.
     A student can have two (Red Words and Other lists, see sanitizePlans
     below); everything here is about one of them, and the two never touch.

       plan: {
         steps: [ { ids: ["red-1-cards", "red-1-say"] }, ... ],   // each in its family's teaching order
         bar:   0.9,     // 0.5 to 1 in steps of 0.05: how much of a list must be solid
         at:    0,       // the step the teacher last set as current (0-based);
                         // steps.length means past the end: finished every list
         hold:  false,   // true: stay on step `at` until the teacher moves them
         setAt: <ms>     // when the teacher saved it
       }

     A step is a map, not a bare array: Firestore refuses an array directly
     inside an array. Every id in a step is one way of playing the same
     list. All of this is pure and has no clock and no word library of its
     own (`totalOf(id)` is injected, as it is for listShare), so the
     teacher's dashboard and the student's page run the SAME code on the
     same numbers and cannot disagree about where a student is.

     Position is worked out in the STUDENT'S browser, from their own
     stats, because only the student's browser has them while they play;
     see store.js for why that, and for the high-water mark that keeps a
     student from sliding backwards. */
  var DEFAULT_BAR = 0.9;
  var PLAN_MAX_STEPS = 60, STEP_MAX_IDS = 12, ID_MAX_LEN = 80;

  function sanitizeBar(v){
    // To the nearest 5 %, in whole twentieths so 0.9 stays 0.9.
    return Math.round(clamp(num(v, DEFAULT_BAR), 0.5, 1) * 20) / 20;
  }

  /* Nothing read back is trusted: this lives in a document a teacher
     writes and a student's browser reads, and outlives every version of
     this file. Wrong types are dropped, a bar or a position outside its
     range is pulled back in, and a plan with no usable step is null — no
     plan at all, so the student is shown their `lists`, in no order. */
  function sanitizePlan(raw){
    if(!raw || typeof raw !== "object" || !Array.isArray(raw.steps)) return null;
    var steps = [], i, j;
    for(i=0;i<raw.steps.length && steps.length<PLAN_MAX_STEPS;i++){
      var st = raw.steps[i];
      var list = st && typeof st === "object" && Array.isArray(st.ids) ? st.ids : [];
      var ids = [];
      for(j=0;j<list.length && ids.length<STEP_MAX_IDS;j++){
        var id = list[j];
        if(typeof id === "string" && id && id.length <= ID_MAX_LEN && ids.indexOf(id) === -1) ids.push(id);
      }
      if(ids.length) steps.push({ ids: ids });
    }
    if(!steps.length) return null;
    /* `at` may be steps.length: past the end, every list finished. That is
       how a re-save keeps a finished student finished (teacher.js planBody)
       without a mark: the new setAt drops the mark, and an `at` on the last
       step would start the walk there again (K1, README "Sequences").
       Anything past the end is pulled back to it. */
    return {
      steps: steps,
      bar: sanitizeBar(raw.bar),
      at: clamp(Math.floor(num(raw.at, 0)), 0, steps.length),
      hold: raw.hold === true,
      setAt: Math.max(0, Math.floor(num(raw.setAt, 0)))
    };
  }

  /* The student's high-water mark: { at, of, when }. `of` is the plan's
     setAt it belongs to, so a mark made under an older plan is ignored the
     moment a teacher saves a new one. `at` may equal the number of steps
     (finished everything). null when there is nothing usable. */
  function sanitizeSeq(raw){
    if(!raw || typeof raw !== "object" || typeof raw.at !== "number" || !isFinite(raw.at)) return null;
    return {
      at: clamp(Math.floor(raw.at), 0, PLAN_MAX_STEPS),
      of: Math.max(0, Math.floor(num(raw.of, 0))),
      when: Math.max(0, Math.floor(num(raw.when, 0)))
    };
  }

  /* How many words must be solid for a list of `total` words at `bar`.
     WHOLE WORDS, never two fractions compared: the number the dashboard
     prints ("18 of 20") is then the number that was measured. 20 words at
     90 % is 18; 28 words is 26. The 1e-9 is for floats (0.9 * 20 can come
     out a hair over 18, and would ask for 19). */
  function stepNeed(bar, total){
    var t = Math.max(0, Math.floor(num(total, 0)));
    return Math.ceil(clamp(num(bar, DEFAULT_BAR), 0, 1) * t - 1e-9);
  }

  /* Finished: every way of playing the teacher ticked has reached the bar.
     An id the library no longer has (total 0) is skipped, not waited on —
     a student must not be stuck behind a list that cannot be played. A
     step whose ids are ALL gone is therefore skipped whole. */
  function stepFinished(step, bar, stats, totalOf){
    for(var i=0;i<step.ids.length;i++){
      if(!wayReached(stats, step.ids[i], bar, totalOf)) return false;
    }
    return true;
  }

  /* Where a student is: { index, finished, hold }, or null for no plan.
     Start at the step the teacher set. If the student's own mark belongs to
     THIS plan and is further on, start there instead (so a list replayed
     and missed a few times cannot put them back). If the teacher is holding
     them, stop. Otherwise walk forward while the step is finished.
     `finished` means past the last step — which `at` itself may be (see
     sanitizePlan); a hold past the end holds nothing.

     Without `totalOf` there is no evidence, so nothing moves: the safe way
     to be wrong, as in listShare. */
  function planState(plan, stats, totalOf, seq){
    var p = sanitizePlan(plan);
    if(!p) return null;
    var n = p.steps.length, start = p.at;
    var sq = sanitizeSeq(seq);
    if(sq && sq.of === p.setAt && sq.at > start) start = Math.min(sq.at, n);
    if(p.hold && start === p.at && start < n) return { index: start, finished: false, hold: true };
    if(typeof totalOf !== "function") return { index: start, finished: start >= n, hold: false };
    var i = start;
    while(i < n && stepFinished(p.steps[i], p.bar, stats || {}, totalOf)) i++;
    return { index: i, finished: i >= n, hold: false };
  }

  /* ONE WAY AT A TIME (the teacher, 2026-11-27). Inside a sequence a
     student meets the ways of the list they are on one at a time, in the
     step's order (the dashboard writes every step in its family's teaching
     order: WordLists.inTeachingOrder). Which of a step's ids are OPEN — the
     student can see and play them — in the step's order:

       · the first is always open;
       · each next one opens when every one before it has reached the bar:
         wayReached, as for stepFinished, so an id the library no longer
         has (total 0) is skipped, not waited on;
       · and an id the student has already played (any stat for it) is
         open whatever the ones before it say, so a way they have played
         never disappears again when a word drops out of the top box.

     Nothing is stored: it is worked out from the stats on every load, like
     the position. So the step is finished exactly when every way reaches
     the bar, and the last way to open is the last to finish. Without `totalOf` there is no evidence: only the
     first, and what they have played, is open. Pure. */
  function playedAny(stats, listId){
    var prefix = listId + "|";
    for(var k in stats) if(has(stats, k) && k.indexOf(prefix) === 0) return true;
    return false;
  }
  function openIds(step, bar, stats, totalOf){
    var ids = step && Array.isArray(step.ids) ? step.ids : [], out = [], reached = true, i;
    stats = stats || {};
    for(i=0;i<ids.length;i++){
      var id = ids[i];
      if(reached || playedAny(stats, id)) out.push(id);
      if(typeof totalOf !== "function" || !wayReached(stats, id, bar, totalOf)) reached = false;
    }
    return out;
  }

  /* Where a student is in ONE plan, with what the screens need: the state,
     what they can play on the list they are on now (`current`: its OPEN
     ways, above; `step` is all of that step's ids), the finished steps' ids
     (every way: a finished list shows them all), and every id they can play
     (finished, then current). null for no plan. store.js (the student's
     browser) and teacher.js (the dashboard) both call this, so the two
     cannot disagree about what a student is shown. */
  function planPosition(plan, stats, totalOf, seq){
    var p = sanitizePlan(plan);
    if(!p) return null;
    var state = planState(p, stats, totalOf, seq);
    var step = state.finished ? [] : p.steps[state.index].ids.slice();
    var current = state.finished ? [] : openIds(p.steps[state.index], p.bar, stats, totalOf);
    var done = [], i, j, n = Math.min(state.index, p.steps.length);
    for(i=0;i<n;i++){
      for(j=0;j<p.steps[i].ids.length;j++){
        var id = p.steps[i].ids[j];
        if(step.indexOf(id) === -1 && done.indexOf(id) === -1) done.push(id);
      }
    }
    return { plan: p, state: state, step: step, current: current, finishedIds: done, ids: done.concat(current) };
  }

  /* ── a student's two sequences ────────────────────────────────────
     A student has at most two, each in its own fixed field on the same
     document (assignments/{uid}, or roster/{email} before they sign in):

       plan    Red Words: red lists only.     Its mark: students/{uid}.seq
       plan2   Other lists: every other list. Its mark: students/{uid}.seq2

     Each stands on its own — a student with only Other lists has `plan2`
     and no `plan` — and each moves on by itself. The dashboard never writes
     a step of the wrong kind; one read back anyway is dropped here, by its
     permanent id ("red-…", see isRedId), so both sides see the same
     thing. Pure; returns [plan or null, plan2 or null]. */
  var PLAN_FIELDS = ["plan", "plan2"];
  var SEQ_FIELDS  = ["seq", "seq2"];
  // A red list's ids all start "red-", and no other list's does (ids are permanent).
  function isRedId(id){ return typeof id === "string" && id.indexOf("red-") === 0; }
  function sanitizePlans(doc){
    return PLAN_FIELDS.map(function(f, k){
      var raw = doc && typeof doc === "object" ? doc[f] : null;
      if(!raw || typeof raw !== "object" || !Array.isArray(raw.steps)) return null;
      var copy = {};
      for(var key in raw) if(has(raw, key)) copy[key] = raw[key];
      copy.steps = raw.steps.map(function(st){
        var ids = st && typeof st === "object" && Array.isArray(st.ids) ? st.ids : [];
        return { ids: ids.filter(function(id){ return isRedId(id) === (k === 0); }) };
      });
      return sanitizePlan(copy);
    });
  }

  /* WHICH DOCUMENT. One document is the source of both sequences: the
     assignment when it holds a `lists` array or either plan, otherwise the
     roster row. Every dashboard write about sequences carries `lists` and
     BOTH fields (the one left alone exactly as read, or deleted when there
     is none), so the document it writes always holds the whole of it, and
     an assignment written for a student whose sequences were on their
     roster row takes both with it. Both sides call this. */
  function plansOf(assignment, roster){
    var a = sanitizePlans(assignment);
    if(a[0] || a[1] || (assignment && Array.isArray(assignment.lists))) return a;
    return sanitizePlans(roster);
  }

  /* Across a student's sequences (positions from planPosition, nulls
     allowed): what they can play — every finished list, then the current
     one of each. */
  function playableIds(positions){
    var current = [], done = [];
    positions.forEach(function(p){
      if(p) p.current.forEach(function(id){ if(current.indexOf(id) === -1) current.push(id); });
    });
    positions.forEach(function(p){
      if(p) p.finishedIds.forEach(function(id){ if(current.indexOf(id) === -1 && done.indexOf(id) === -1) done.push(id); });
    });
    return { current: current, finishedIds: done, ids: done.concat(current) };
  }

  /* ── the flag line ─────────────────────────────────────────────────
     One line per student, or none, under their name on the Students page. A dashboard that shows everything
     shows nothing: a teacher with thirty students and four numbers each
     has a hundred and twenty numbers and no next action, which is the
     state this site was in. So: at most one sentence per student, the
     first rule that fires wins, and the rules are ordered by how much
     the answer costs to get wrong.

     Pure, and takes a summary rather than reaching for anything —
     teacher.js assembles it out of what it has already loaded.

       nextSteps({
         lists: [{ id, title, mode, family, words, attempts, share, accuracy,
                   hasSay, hasMatch, sayId, cardsId, cardsShare,
                  hardWords,      // a Say it list's isHard words, worst first
                  reached }],     // that way has reached the bar (wayCount)
         lastRound,        // epoch ms of their last finished round
         now,
         plan              // only for a student in a sequence:
                           //   { finished, movedAt }  (movedAt: ms, or 0)
       })
       -> { rule, text, listId, addId, words } | null

     Stuck is said of Say it too (rule "stuck-say"). It used not to be, and
     a student the mic kept mishearing sat stuck in silence: nothing on the
     cards is wrong, so nothing was ever flagged. The line names the words,
     because the fix is the teacher listening to them. The hard words alone
     do not flag a way that has reached the bar; the numbers still can.

     A student in a sequence is judged on the list they are on now — the
     caller passes only that step's open ways of playing as `lists` (what
     the student can play: planPosition's `current`) — the second rule does
     not apply (the order is the site's), and the third rule changes with them: "coasting" (everything on a plain set
     is solid) becomes "finished every list" (the whole sequence is done),
     and fires only then; a student half way through a sequence is not
     coasting. A fifth, positive rule says when they last moved on.

     A student with two sequences is still one line: the caller passes the
     ways of playing of both current lists (so a stuck rule fires on
     whichever list it is true of, first one wins), `finished` only when
     both are done, and `movedAt` the more recent move of the two.

     `addId` is the list a one-click fix would add, where there is one; a
     line about a student who has finished everything or stopped
     practising has nothing to add and says so by leaving it out. */
  var STUCK_ATTEMPTS = 30;     // the least, whatever the list's size
  var STUCK_PER_WORD = 2;      // …or two answers per word, if that is more,
  var STUCK_ACC      = 0.6;    // …and under 60 % right over all of them
  var STUCK_LATE_PER_WORD = MAX_BOX;  // or: five answers per word (a perfect student is solid by then)
  var STUCK_LATE_ACC = 0.85;   // …and under 85 % right
  var STUCK_SHARE    = 0.4;    // either way, under 40 % solid
  var STUCK_HARD     = 3;      // Say it: or this many hard words, however solid the rest
  var MATCH_ACC      = 0.5;
  var CARDS_READY    = 0.6;
  var COASTING       = 0.9;
  var QUIET_DAYS     = 7;      // school days, not calendar days
  var MOVED_DAYS    = 7;      // calendar days: how long "moved to a new list" is news
  var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // Monday to Friday between two moments. A student who last practised
  // on a Friday has not "gone quiet" by Monday, and a rule that counted
  // calendar days would say they had every single weekend.
  function schoolDaysBetween(from, to){
    var a = Math.floor(num(from, 0)), b = Math.floor(num(to, 0));
    if(!a || b <= a) return 0;
    var days = Math.floor((b - a) / DAY);
    if(days <= 0) return 0;
    var count = 0, d = new Date(a), i;
    for(i=0;i<days && i<400;i++){
      d = new Date(d.getTime() + DAY);
      var wd = d.getDay();
      if(wd !== 0 && wd !== 6) count++;
    }
    return count;
  }

  // Stuck by the numbers, for a cards or a Say it list: rule 1 below.
  function stuckByNumbers(l){
    if(l.share >= STUCK_SHARE || l.accuracy == null) return false;
    var words = Math.max(0, num(l.words, 0));
    var early = l.attempts >= Math.max(STUCK_ATTEMPTS, STUCK_PER_WORD * words) && l.accuracy < STUCK_ACC;
    // The later line needs the list's size: without it there is no telling
    // when a perfect student would have been solid.
    var late  = words > 0 && l.attempts >= Math.max(STUCK_ATTEMPTS, STUCK_LATE_PER_WORD * words) && l.accuracy < STUCK_LATE_ACC;
    return early || late;
  }

  // Rule 1's Say it half: { rule: "stuck-say", ... } for this list, or null.
  function stuckSay(l){
    var hard = Array.isArray(l.hardWords) ? l.hardWords.slice() : [];
    // Hard words on a way already reached are set aside: the student has moved past them.
    if((l.reached || hard.length < STUCK_HARD) && !stuckByNumbers(l)) return null;
    var named = hard.slice(0, 3).join(", ") + (hard.length > 3 ? " and " + (hard.length - 3) + " more" : "");
    return { rule: "stuck-say", listId: l.id, words: hard,
      text: "Stuck on Say it, " + l.title + (hard.length ? ": " + named : "") +
            ". Listen to them read " + (hard.length > 1 ? "these." : "it.") };
  }

  function nextSteps(info){
    info = info || {};
    var lists = info.lists || [];
    var now = num(info.now, 0);

    /* 1. Stuck on cards, or on Say it (stuckSay), whichever list comes
          first. Cards: plenty of answers, under 40 % solid AND mostly
          wrong is a student who is being shown a word, saying "not yet",
          and being shown it again — for as long as anyone leaves them
          there. The answer is almost never more cards.
          Accuracy is not optional: a word needs several right answers in
          a row to reach the top box, so a student who is right every time
          is still under 40 % solid two or three rounds into a new list.
          That is a student doing fine, not a stuck one. So, two ways in:
          - mostly wrong (under 60 %) after two answers per word: plainly
            stuck, said early;
          - under 85 % after five answers per word, the point where a
            student who is right every time is solid. A word is solid only
            in the top box with its last three right (or 90 % overall: see
            isMastered), so a student at 75 % can sit under 40 % solid for a
            very long time, and that is stuck too.
          Both counts grow with the list (at least thirty answers): thirty
          is a round and a half of a 20-word list but barely one look at
          each word of a long one. */
    for(var i=0;i<lists.length;i++){
      var l = lists[i];
      if(l.mode === "say"){
        var said = stuckSay(l);
        if(said) return said;
      }
      if(l.mode !== "cards" || !stuckByNumbers(l)) continue;
      /* Inside a sequence the ways of a list open one at a time in the site's
         order, so "try Say It" or "Match it first" is advice the teacher
         cannot take: the plain line only. */
      if(!info.plan && l.hasSay && l.sayId){
        return { rule: "stuck", listId: l.id, addId: l.sayId,
          text: "Stuck on " + l.title + " — " + Math.round(l.share * 100) +
                "% solid after " + l.attempts + " answers. Try Say It on the same words." };
      }
      if(!info.plan && l.hasMatch && l.matchId){
        return { rule: "stuck", listId: l.id, addId: l.matchId,
          text: "Stuck on " + l.title + " — " + Math.round(l.share * 100) +
                "% solid after " + l.attempts + " answers. Match it first might be kinder." };
      }
      return { rule: "stuck", listId: l.id,
        text: "Stuck on " + l.title + " — " + Math.round(l.share * 100) +
              "% solid after " + l.attempts + " answers." };
    }

    /* 2. Match it before the cards are solid. Picking a word out of six
          look-alikes is harder than reading it, not easier, so a student
          failing at it on words they can't yet read has been given the
          two in the wrong order. Not inside a sequence: there the site
          sets the order (WordLists `order`, Match it first on purpose) and
          the teacher cannot change it, so "Cards first" would be advice
          nobody can take. */
    for(i=0;i<lists.length && !info.plan;i++){
      var m = lists[i];
      if(m.mode !== "match" || m.accuracy == null) continue;
      if(m.accuracy >= MATCH_ACC) continue;
      if(m.cardsShare == null || m.cardsShare >= CARDS_READY) continue;
      return { rule: "order", listId: m.id, addId: m.cardsId || null,
        text: m.title + ": " + Math.round(m.accuracy * 100) + "% on Match it, but the cards are only " +
              Math.round(m.cardsShare * 100) + "% solid. Cards first." };
    }

    /* 3. Finished everything. Nothing new arrives unless the teacher adds
          it. For a plain set that is "coasting": everything they have is
          solid. For a sequence it is the end of the sequence — and only
          that: a student part way through is not coasting, they are on
          the list they are meant to be on. */
    if(info.plan){
      if(info.plan.finished){
        return { rule: "finished", text: "Finished every list. Add the next ones." };
      }
    } else if(lists.length){
      var allSolid = lists.every(function(x){ return x.share >= COASTING; });
      if(allSolid){
        return { rule: "coasting",
          text: "Everything on their list is " + Math.round(COASTING * 100) +
                "%+ solid. Time to add the next list." };
      }
    }

    /* 4. Quiet. Last, because it is the one a teacher can already see —
          but it outranks nothing and gets said when there is nothing
          better to say. */
    if(info.lastRound && schoolDaysBetween(info.lastRound, now) > QUIET_DAYS){
      return { rule: "quiet",
        text: "Hasn't practiced in " + schoolDaysBetween(info.lastRound, now) + " school days." };
    }

    /* 5. Moved up. The one good-news line: a student who finished a list
          in the last week and is on the next. Last, because it is the
          least in need of a teacher — and gone after a week, so it never
          becomes wallpaper. */
    var moved = info.plan ? num(info.plan.movedAt, 0) : 0;
    if(moved && now >= moved && now - moved < MOVED_DAYS * DAY){
      return { rule: "moved",
        text: "Moved to a new list on " + WEEKDAYS[new Date(moved).getDay()] + "." };
    }
    return null;
  }

  /* The commonest kind of error in a tally, or null. Ties break by the
     order in ERROR_KINDS — which is diagnose()'s own order of
     specificity, so a tie goes to the more specific diagnosis. */
  function topKind(kinds){
    var best = null, bestN = 0;
    ERROR_KINDS.forEach(function(k){
      var v = (kinds && kinds[k]) || 0;
      if(v > bestN){ best = k; bestN = v; }
    });
    return best ? { kind: best, n: bestN } : null;
  }

  // The subset of a stat map belonging to one list, re-keyed by bare word
  // — which is the shape pickSession and rank want. With `words` (the
  // list's plain words now), only those: a word taken off the list drops
  // out of every count made from this (see listMeasure).
  function statsForList(stats, listId, words){
    var out = {}, prefix = listId + "|", on = null, i;
    if(Array.isArray(words)){
      on = {};
      for(i=0;i<words.length;i++) on[String(words[i])] = true;
    }
    for(var k in stats){
      if(!has(stats, k) || k.indexOf(prefix) !== 0) continue;
      var w = k.slice(prefix.length);
      if(on && !has(on, w)) continue;
      out[w] = sanitizeStat(stats[k]);
    }
    return out;
  }

  return {
    keyFor: keyFor,
    parseKey: parseKey,
    statsForList: statsForList,
    emptyStat: emptyStat,
    sanitizeStat: sanitizeStat,
    sanitizeStats: sanitizeStats,
    heardCap: HEARD_CAP,
    cleanHeard: cleanHeard,
    pushHeard: pushHeard,
    sanitizeHeard: sanitizeHeard,
    fluencyCap: FLUENCY_CAP,
    sanitizeFluency: sanitizeFluency,
    pushRun: pushRun,
    fluencySummary: fluencySummary,
    updateStat: updateStat,
    accuracy: accuracy,
    rawAccuracy: rawAccuracy,
    isMastered: isMastered,
    isSlow: isSlow,
    isKept: isKept,
    isHard: isHard,
    sanitizeMarks: sanitizeMarks,
    withMarks: withMarks,
    pickReview: pickReview,
    wayCount: wayCount,
    wayReached: wayReached,
    wayPractised: wayPractised,
    listShare: listShare,
    listSolid: listSolid,
    defaultBar: DEFAULT_BAR,
    sanitizePlan: sanitizePlan,
    sanitizeSeq: sanitizeSeq,
    stepNeed: stepNeed,
    planState: planState,
    openIds: openIds,
    planPosition: planPosition,
    sanitizePlans: sanitizePlans,
    plansOf: plansOf,
    playableIds: playableIds,
    isRedId: isRedId,
    planFields: PLAN_FIELDS.slice(),
    seqFields: SEQ_FIELDS.slice(),
    nextSteps: nextSteps,
    schoolDaysBetween: schoolDaysBetween,
    errorKinds: ERROR_KINDS.slice(),
    sanitizeKinds: sanitizeKinds,
    topKind: topKind,
    dueFactor: dueFactor,
    weight: weight,
    pickSession: pickSession,
    rank: rank,
    summarize: summarize,
    _constants: {
      NEW_WEIGHT: NEW_WEIGHT, MAX_BOX: MAX_BOX, BOX_DAYS: BOX_DAYS,
      REST_FLOOR: REST_FLOOR, MASTERED_DAMP: MASTERED_DAMP,
      MASTERED_ACC: MASTERED_ACC, MASTERED_RUN: MASTERED_RUN, DAY: DAY,
      KEPT_DAYS: KEPT_DAYS, HARD_TRIES: HARD_TRIES, HARD_SHARE: HARD_SHARE, MARKS_CAP: MARKS_CAP,
      SLOW_MS: SLOW_MS, SLOW_BOOST: SLOW_BOOST, LAT_ALPHA: LAT_ALPHA, MAX_LAT_MS: MAX_LAT_MS,
      STUCK_ATTEMPTS: STUCK_ATTEMPTS, STUCK_PER_WORD: STUCK_PER_WORD, STUCK_SHARE: STUCK_SHARE, STUCK_ACC: STUCK_ACC, STUCK_HARD: STUCK_HARD,
      STUCK_LATE_PER_WORD: STUCK_LATE_PER_WORD, STUCK_LATE_ACC: STUCK_LATE_ACC,
      MATCH_ACC: MATCH_ACC, CARDS_READY: CARDS_READY,
      COASTING: COASTING, QUIET_DAYS: QUIET_DAYS
    }
  };
})();
