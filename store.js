/* ════════════════════════════════════════════════════════════════════
   store.js — one student's practice record, in Firestore.

   Three documents matter to a signed-in student:

     students/{uid}      their own. Read/write by them, read-only to the
                         teacher. Holds the per-word stats (adaptive.js
                         owns their shape), lifetime totals, a short
                         tail of finished rounds, and `seq` and `seq2` —
                         how far through each of a teacher's sequences
                         they have got (see "A sequence" below).
     assignments/{uid}   written by the TEACHER, read-only to the student:
                         which lists they get — a plain set, or sequences
                         of steps (`plan`, Red Words; `plan2`, Other
                         lists) — which class they're in, and `readOk`,
                         the words the teacher says they read fine
                         ({"<listId>|<word>": ms}; Adaptive.withMarks).
                         Separate from students/{uid} precisely so the
                         teacher never needs write access to a student's
                         work — see firestore.rules.
     roster/{email}      the imported class list, keyed by the address
                         this student signs in with. Teacher-written; a
                         student may read exactly one document, their
                         own. It is how a student the teacher set up
                         before they ever signed in finds their lists
                         waiting on the first sign-in.

   One more copy sits on the device (localStorage, see "local mirror"):
   it keeps the answers that have not reached Firestore, and the next good
   load sends them.

   ── Two rules that are easy to get wrong ──────────────────────────────
   1. A FAILED READ IS NOT AN EMPTY RECORD. If the progress read fails —
      blocked network, offline Chromebook — every local map is empty,
      which is indistinguishable from a brand-new student. Writing then
      would overwrite a term of practice with nothing. So `loadFailed`
      latches and every write is held back until a reload succeeds.
   2. Writes are debounced, and the debounce has to be flushed before
      sign-out (and when the page is hidden or closed — flushOnHide). A round of practice that ends with the student clicking
      "Sign out" is exactly the round most likely to be lost. The debounce
      also has a ceiling (SAVE_MAX_WAIT_MS): a student answering faster than
      it would otherwise never let it fire — see scheduleSave.

   ── Whose class ───────────────────────────────────────────────────────
   The roster row's `classId` and `teachers` say which class this student
   is in and who teaches it. On every load, if they differ from what is
   on students/{uid}, they are copied across — that is how a student
   imported into a class reaches its teachers' dashboards, since a
   teacher can only list students whose own doc names them.
   firestore.rules allows the student exactly that change and no other.

   ── A sequence ────────────────────────────────────────────────────────
   When the assignment (or roster row) carries a `plan`, the student's
   lists are not a fixed set: they are the OPEN ways of the current step
   (one at a time, in the step's teaching order: Adaptive.openIds), plus
   every way of every step before it (finished lists stay playable). Later
   steps, and the ways of this one not yet open, are never shown. Where
   the student IS is worked out here, in their browser, from their own
   stats, by the same Adaptive.planPosition the dashboard runs.

   TWO AT ONCE. A student has at most two sequences, in fixed fields:
   `plan` (Red Words, its mark `seq`) and `plan2` (Other lists, its mark
   `seq2`). Either may be there without the other. Each is worked out on
   its own, from its own mark, so finishing a list in one never moves the
   other. The student plays the current list of each, plus the finished
   lists of both. Everything below about "the plan" and "the mark" is true
   of each pair separately. Which document they come from, and what is
   dropped on the way in, is Adaptive.plansOf — the dashboard calls the
   same function.

   Why not on the teacher's page and written down? Because the student
   can never write assignments/{uid} (firestore.rules), and a teacher's
   browser does not have a student's stats until it opens the dashboard.
   So position is a pure function of two documents the student can read
   and one they can write.

   It is worked out ONCE per page load, never in the middle of a round: a
   student who finishes the last word of a list mid-round plays out the
   round on that list and meets the next one on the next page.

   THE HIGH-WATER MARK. A finished list can be replayed, and a word can
   drop out of the top box. So position is never recomputed from nothing.
   The first load under a plan writes where the student is to
   students/{uid}.seq = { at, of, when } (seq2 for Other lists); after that,
   when it comes out further on than what was stored for this plan, the new
   index is written, and next time the walk starts from there. `of` is the
   plan's `setAt`, so a mark made under an older plan is ignored the moment
   a teacher saves a new one. `when` is 0 on that first mark (where they
   landed) and the time of a later move (news: see settle). A student could edit their own `seq` (the rules let them write
   their own document); the worst that does is move themselves along or
   back their own sequence, which the dashboard shows on the student's
   page as where they are.

   ── Preview ───────────────────────────────────────────────────────────
   index.html?preview=<uid | roster:email>, opened by a TEACHER from the
   dashboard's Student view button, loads that student's assignment,
   roster row and progress instead of the teacher's own, so myLists() is
   what the student would see. Nothing is written while previewing — not
   to the student (the rules would refuse it anyway) and not to the
   teacher's own doc either. Ignored for anyone who isn't a teacher.

   ── The test student ──────────────────────────────────────────────────
   index.html?as=test, opened from the dashboard's Test student panel,
   turns a TEACHER's own account into a student for that browser tab:
   seesEverything() goes false, so myLists() is only what the teacher gave
   their test student (assignments/{their uid}), a sequence moves, and
   everything played is saved — to the teacher's own students/{uid}, which
   is the test student's record. Unlike a preview it IS written; that is
   the point, it is how a sequence is tried for real. The mode lives in
   sessionStorage, so it belongs to one tab: the teacher's other tabs stay
   the teacher's, and closing the tab ends it. Ignored for anyone who
   isn't a teacher.

   ── Teacher view saves nothing ────────────────────────────────────────
   A teacher who is NOT playing as their test student (the ordinary home
   page, every game opened from it, a game opened off a preview) is in
   teacher view, and nothing they play is saved: not an answer, what the
   mic heard, a reading rate, a finished round, the sign-in stamp, the
   device's mirror, the games' missed-word piles (game-core's
   comebackStore asks savesNothing()). The teacher's own students/{uid} IS
   the test student's record, so trying a game "before assigning it" used
   to change the test student's numbers and could move its sequence.
   Plays are saved only with ?as=test, on purpose. A teacher in teacher
   view also gets no sequence position (seesEverything()), so no mark
   moves. savesNothing() is the one test, shared by preview.
   ════════════════════════════════════════════════════════════════════ */

window.EIStore = (function(){
  "use strict";

  var SAVE_DEBOUNCE_MS = 1200;
  var SAVE_MAX_WAIT_MS = 5000;  // the longest an answer waits unsent — see scheduleSave
  var RECENT_CAP = 40;          // finished rounds kept on the doc
  var LOCAL_KEY = "eiStats:";   // + uid — offline mirror, see below

  var uid = null, user = null;
  var stats = {};               // "<listId>|<word>" → stat (adaptive.js shape)
  var heard = {};               // same keys → the last few mishearings
  var fluency = {};             // listId → [{at, cwpm, errors, n}] oldest first
  var totals = { n:0, r:0 };
  var recent = [];              // [{list, at, right, total}] newest last
  var assignment = null;        // { lists, classId, teachers } or null
  var rosterRow = null;         // roster/{email} — the imported class list
  var docClass = null;          // { classId, teachers } as stored on students/{uid}
  var seqs = [null, null];      // students/{uid}.seq and .seq2 — the high-water marks (sanitized)
  var pos = null;               // this page load's position in its sequences, or null
  var dirtySeqs = [false, false]; // a mark moved and hasn't been written
  var dirtyClass = null;        // the roster's, when it needs copying
  var preview = null;           // { id, name, failed } while a teacher previews
  var asTest = false;           // a teacher playing as their test student, this tab
  var loadFailed = false;
  var dirty = {};               // stat keys changed since the last write
  var unsent = {};              // stat keys no acknowledged write has carried as they are now → the answer's number
  var answers = 0;              // numbers the entries of `unsent`
  var had = false;              // the student's document has been seen, or a write acknowledged
  var dirtyHeard = {};          // heard keys changed since the last write
  var dirtyFluency = {};        // fluency lists changed since the last write
  var dirtyMeta = false;
  var saveTimer = null, inFlight = null;
  var handOver = Promise.resolve(); // settles once the latest flush's set() has been called — see flush()
  var firstUnsent = 0;          // Date.now() of the oldest change not yet taken by flush(); 0 = none
  var retryMs = 0;              // 0 = last save worked; else the next retry's wait

  var readyResolve = null;
  var readyPromise = new Promise(function(res){ readyResolve = res; });

  function has(o, k){ return !!o && Object.prototype.hasOwnProperty.call(o, k); }

  /* ── local mirror ──────────────────────────────────────────────────
     Firestore is the record of truth; this is a same-device copy, scoped
     by uid so a shared Chromebook can't leak one student's deck into the
     next student's session. It does two jobs. A student whose network
     drops mid-period still sees sensible word selection for the rest of
     the round. And an answer that never reached Firestore is sent from
     here by the next good load: a page can die before its last write
     leaves (Home within a second of an answer lost it about 4 times in
     10), and a sign-out on a dead network leaves answers behind.

       { words: every stat, unsent: { "<key>": 1 }, had: true|false }

     `unsent` are the words whose current value no acknowledged write has
     carried. Only those are ever merged back up (mergeUnsent); the rest of
     the mirror never is. `had` is whether the student's document has been
     seen or a write acknowledged, so a missing document can be told apart:
     deleted by the admin, or never saved at all. An older mirror has
     `words` only.

     A page whose load failed builds on this copy or on nothing, so a word
     answered there can look brand new while the server holds a term of
     history (rule 1). It never ADDS to `unsent`; it keeps what is already
     there. There is one copy per student and two tabs overwrite each
     other's, so only a single tab's answers are sure to be recovered.
     What the mic heard, reading rates and finished rounds are not kept.
     Nor is a teacher's mark: `words` are the raw stats, and an `ok` found
     in one is dropped on the way in (cleanStats), as on every stored stat,
     so a recovered word can't carry it into students/{uid}. */

  // The mirror's text → { words, unsent, had }; nothing in it is trusted. Pure.
  function parseMirror(text){
    var raw = null;
    try{ raw = JSON.parse(text); }catch(e){}
    if(!raw || typeof raw !== "object") raw = {};
    var words = cleanStats(raw.words), keys = {};
    for(var k in raw.unsent){ if(has(raw.unsent, k) && has(words, k)) keys[k] = 1; }
    return { words: words, unsent: keys, had: typeof raw.had === "boolean" ? raw.had : undefined };
  }
  function localText(){
    try{ return localStorage.getItem(LOCAL_KEY + uid); }catch(e){ return null; }
  }
  function readLocal(){ return parseMirror(localText()); }
  function writeLocal(){
    if(savesNothing()) return;
    var kept = loadFailed ? readLocal() : null, flags = {};
    for(var k in unsent){ if(has(unsent, k)) flags[k] = 1; }
    try{
      localStorage.setItem(LOCAL_KEY + uid, JSON.stringify({
        words: stats, unsent: kept ? kept.unsent : flags, had: kept ? kept.had : had }));
    }catch(e){}
  }

  /* Is `L`, another copy of a word's stat, ahead of `S`? More answers AND its
     last one no older; where there is no `S`, when `L` has any answer. */
  function ahead(L, S){ return S ? L.n > S.n && L.last >= S.last : L.n > 0; }

  /* Which of the mirror's unsent words the server does not have. Pure. A
     word is taken when the server has none of it, or the mirror has more
     answers AND its last one is no older: anything else means the write
     did land, or another device has more since. Run again on its own
     result it takes nothing, so it can't count an answer twice. `n` and
     `r` are what the taken words add to the lifetime totals. */
  function mergeUnsent(server, local, unsent){
    var out = {}, keys = [], n = 0, r = 0, k;
    for(k in server){ if(has(server, k)) out[k] = server[k]; }
    for(k in unsent){
      if(!has(unsent, k) || !has(local, k)) continue;
      var L = local[k], S = has(server, k) ? server[k] : null;
      if(!ahead(L, S)) continue;
      out[k] = L; keys.push(k);
      n += L.n - (S ? S.n : 0);
      r += Math.max(0, L.r - (S ? S.r : 0));
    }
    return { stats: out, keys: keys, n: n, r: r };
  }

  /* What a good load holds: mergeUnsent's answer for the server's stats
     (null: the student has no document) and this device's mirror. Pure.
     `saves` false (teacher view) takes nothing. No document but the mirror
     `had` one: the admin deleted this student, and the mirror must not
     bring the record back. No document and it never had one: a first save
     that never landed (or an older mirror); the mirror's words stand. */
  function afterLoad(server, mirror, saves){
    var deleted = !server && mirror.had === true;
    var got = mergeUnsent(server || {}, mirror.words, saves && !deleted ? mirror.unsent : {});
    if(!server) got.stats = deleted ? {} : mirror.words;
    return got;
  }

  /* ── which lists is this student supposed to be practicing? ────────
     Exactly the ones the teacher gave them, and nothing else. Pure, so
     tests.html can pin it.

     Their own assignment first. Then their roster row's lists: a student
     the teacher set up on the dashboard before they had ever signed in
     has no uid to write an assignment against, so those lists wait on the
     row keyed by their email. An assignment written later outranks it.

     Nothing assigned means nothing shown. There is no period list, no
     class default and no "everything" to fall back to — the teacher
     decides what each student sees, one student at a time, and an empty
     home page says "ask your teacher" rather than guessing. */
  function effectiveLists(assignment, roster){
    if(assignment && Array.isArray(assignment.lists)) return assignment.lists.slice();
    if(roster && Array.isArray(roster.lists)) return roster.lists.slice();
    return [];
  }

  /* The student's sequences, [Red Words or null, Other lists or null],
     from the one document that is their source (Adaptive.plansOf). With
     neither, effectiveLists decides, so a student with no plan is exactly
     what they would be without sequences. Pure. */
  function effectivePlans(assignment, roster){
    return Adaptive.plansOf(assignment, roster);
  }

  /* Everything the home page and the games need to know about one
     student's lists, in one place. With no plan it is effectiveLists and
     nothing else (`positions` empty). With sequences: where they are in
     each (`positions`, one Adaptive.planPosition per sequence they have,
     each with `which`: 0 Red Words, 1 Other lists), and across both the
     current lists, the finished ones, and every id they can play
     (finished, then current). Pure — stats, the two marks [seq, seq2] and
     totalOf come in. */
  function resolve(assignment, roster, st, marks, totalOf){
    var plans = effectivePlans(assignment, roster), positions = [];
    marks = marks || [null, null];
    st = overlay(st, assignment);
    plans.forEach(function(p, k){
      if(!p) return;
      var ps = Adaptive.planPosition(p, st, totalOf, marks[k] || null);
      ps.which = k;
      positions.push(ps);
    });
    if(!positions.length) return { positions: positions, ids: effectiveLists(assignment, roster) };
    var all = Adaptive.playableIds(positions);
    return { positions: positions, current: all.current, finishedIds: all.finishedIds, ids: all.ids };
  }

  /* The stats as every decision reads them: with the teacher's marks
     (assignments/{uid}.readOk) laid over. `stats` itself stays raw, and is
     all that is ever written. */
  function overlay(st, asg){
    return Adaptive.withMarks(st, Adaptive.sanitizeMarks(asg && asg.readOk));
  }
  function marked(){ return overlay(stats, assignment); }
  // Only the teacher's assignment says `ok`; one found on a stored stat goes.
  function cleanStats(raw){ return Adaptive.withMarks(Adaptive.sanitizeStats(raw), {}); }

  /* A list's words now, for Adaptive (listMeasure): only words still on a
     list count toward it. 0 for a list the library doesn't have. */
  function totalOf(id){
    return WordLists.exists(id) ? WordLists.wordsOf(id) : 0;
  }

  /* Work out this page load's position, once, and move the high-water
     mark if it went forward. Nothing here for the teacher's own page (it
     shows every game and ignores plans) or when the read failed. */
  function settle(){
    pos = null;
    if(loadFailed) return;
    if(!preview && seesEverything()) return;
    var r = resolve(assignment, rosterRow, stats, seqs, totalOf);
    if(!r.positions.length) return;
    pos = r;
    if(preview) return;
    // Each sequence against its own mark: seq for Red Words, seq2 for Other lists.
    r.positions.forEach(function(p){
      var plan = p.plan, k = p.which, mark = seqs[k];
      var known = !!mark && mark.of === plan.setAt;
      var stored = known && mark.at > plan.at ? mark.at : plan.at;
      if(known && p.state.index <= stored) return;
      /* `when` is when they last MOVED ON by finishing a list, and the
         dashboard and the home page read it as news ("Moved to a new list on
         Tuesday", "New list: ..."). The first load under a plan writes a mark
         where the student stands, even if that is the teacher's own `at`, with
         when 0: a LANDING. A teacher who gives a sequence to students already
         solid on its first lists puts them on a later list at once, which is
         where they land, not something they did that week. Only a later move
         (a mark for this plan already exists) carries the time. The mark has
         to be there before the first finish: written only on moving, the first
         list a student finished looked like a landing too, and was never news.
         No extra write: the load's own save carries it. */
      seqs[k] = { at: p.state.index, of: plan.setAt, when: known ? Date.now() : 0 };
      dirtySeqs[k] = true;
      scheduleSave();
    });
  }

  /* The roster row's class stamp, when it isn't already on the student's
     own doc — the only fields store.js ever copies from the roster. Copied
     exactly as the row has them: the rules compare them for equality. */
  function classToCopy(row, current){
    if(!row || typeof row.classId !== "string" || !row.classId || !Array.isArray(row.teachers)) return null;
    current = current || {};
    if(current.classId === row.classId &&
       JSON.stringify(current.teachers || null) === JSON.stringify(row.teachers)) return null;
    return { classId: row.classId, teachers: row.teachers.slice() };
  }

  // ?preview=<id> from the address, or null. Pure.
  function previewParam(search){
    var m = /[?&]preview=([^&#]*)/.exec(String(search || ""));
    if(!m) return null;
    try{ return decodeURIComponent(m[1].replace(/\+/g, " ")) || null; }catch(e){ return null; }
  }

  /* ?as=test in the address, or "" . Pure. */
  function asParam(search){
    var m = /[?&]as=([^&#]*)/.exec(String(search || ""));
    return m ? m[1] : "";
  }
  var TEST_KEY = "ei.asTest";   // sessionStorage: one tab's mode, gone when it closes
  /* Whether this page load plays as the test student. Only a teacher can;
     ?as=test turns it on for this tab and it then holds across the pages a
     tab walks through (home → game → home), none of which carry the
     address. Anyone else's flag is ignored and left alone. */
  function wantTest(search, isTeacher){
    if(!isTeacher) return false;
    try{
      if(asParam(search) === "test") sessionStorage.setItem(TEST_KEY, "1");
      return sessionStorage.getItem(TEST_KEY) === "1";
    }catch(e){ return false; }
  }
  function leaveTest(){
    try{ sessionStorage.removeItem(TEST_KEY); }catch(e){}
    asTest = false;
  }

  /* A teacher who isn't playing as their test student: teacher view. Not
     the dev bypass (isTeacher() is false there), which stays local as
     before. */
  function teacherView(){
    return !asTest && !!(window.EIAuth && EIAuth.isTeacher && EIAuth.isTeacher());
  }
  /* Nothing is to be written: a preview (the student's record is not the
     teacher's to touch) or teacher view (the teacher's record is the test
     student's, and only test-student mode writes it). Every place that
     sets something to be saved asks this first. flush() and scheduleSave()
     do not: they only send what was marked, and nothing is marked while
     this is true. (They must keep working after leaveTest(), which turns
     the mode off a moment before the last round is flushed.) */
  function savesNothing(){ return !!preview || teacherView(); }

  /* A teacher looking at one student's home page. Read-only from start
     to finish: `preview` being set is what turns every write below into
     a no-op, and the local mirror is never touched. A read that fails
     leaves the student's lists empty and says so on the banner, rather
     than quietly showing the teacher's own. */
  function loadPreview(id){
    preview = { id: id, name: "", failed: false };
    stats = {}; heard = {}; fluency = {}; totals = { n:0, r:0 }; recent = [];
    return EIAuth.db().then(function(db){
      if(!db) throw new Error("no db");
      if(id.indexOf("roster:") === 0){
        var em = id.slice(7).toLowerCase();
        return db.collection("roster").doc(em).get().then(function(r){
          rosterRow = r.exists ? r.data() : null;
          preview.name = (rosterRow && rosterRow.name) || em;
        });
      }
      return Promise.all([
        db.collection("students").doc(id).get(),
        db.collection("assignments").doc(id).get()
      ]).then(function(snaps){
        var d = snaps[0].exists ? (snaps[0].data() || {}) : {};
        stats  = cleanStats(d.words);
        heard  = Adaptive.sanitizeHeard(d.heard);
        fluency = Adaptive.sanitizeFluency(d.fluency);
        assignment = snaps[1].exists ? snaps[1].data() : null;
        seqs = marksOf(d);
        preview.name = (assignment && assignment.test === true) ? "Test student" : (d.name || d.email || "this student");
        var em = String(d.email || "").toLowerCase();
        return em ? db.collection("roster").doc(em).get().catch(noRowIfRefused).then(function(r){
          rosterRow = r && r.exists ? r.data() : null;
        }) : null;
      });
    }).catch(function(){
      preview.failed = true;
    }).then(function(){
      settle();
      readyResolve({ preview:true });
      return readyPromise;
    });
  }

  /* ── loading ─────────────────────────────────────────────────────── */
  /* The roster is the one optional read. A refusal is the rules for it not
     being published (firestore.rules) and must look exactly like "not imported
     yet". Anything else (offline, blocked) is a failed load: a student set up
     before they ever signed in has their lists on that row only, and was told
     they had none. */
  function noRowIfRefused(e){
    if(e && e.code === "permission-denied") return null;
    throw e;
  }

  function load(u){
    uid = u.uid; user = u;
    var pv = previewParam(location.search);
    if(pv && !u._dev && EIAuth.isTeacher()) return loadPreview(pv);
    asTest = !u._dev && wantTest(location.search, EIAuth.isTeacher());
    stats = readLocal().words; // something sensible to work with either way

    if(u._dev){                // dev bypass never authenticates — stay local
      readyResolve({ local:true });
      return readyPromise;
    }

    return EIAuth.db().then(function(db){
      if(!db){ loadFailed = true; readyResolve({ offline:true }); return readyPromise; }
      var mine = db.collection("students").doc(uid);
      /* All three reads fail the load when they fail. A missing DOCUMENT comes
         back as exists:false, not as an error, so a rejection is a real one
         (offline, blocked) — swallowing it would show a student "no games yet"
         for what is really a dead network. A student with no roster row is a
         student nobody has imported, and effectiveLists has an answer for that;
         the one rejection of the roster read that means the same is a refusal
         (noRowIfRefused), which it gets until the rules for it are published. */
      var email = String((u && u.email) || "").toLowerCase();
      return Promise.all([
        mine.get(),
        db.collection("assignments").doc(uid).get(),
        email ? db.collection("roster").doc(email).get().catch(noRowIfRefused)
              : Promise.resolve(null)
      ]).then(function(snaps){
        var d = snaps[0] && snaps[0].exists ? snaps[0].data() : null;
        // Read again now: a slow get() leaves time for another tab to write it.
        var got = afterLoad(d ? cleanStats(d.words) : null, readLocal(), !savesNothing());
        stats = got.stats;
        had = !!d;
        if(d){
          heard  = Adaptive.sanitizeHeard(d.heard);
          fluency = Adaptive.sanitizeFluency(d.fluency);
          totals = { n: Math.max(0, d.totals && d.totals.n || 0), r: Math.max(0, d.totals && d.totals.r || 0) };
          recent = Array.isArray(d.recent) ? d.recent.slice(-RECENT_CAP) : [];
        }
        assignment = snaps[1] && snaps[1].exists ? snaps[1].data() : null;
        rosterRow  = snaps[2] && snaps[2].exists ? snaps[2].data() : null;
        seqs = marksOf(d);
        docClass = d ? { classId: d.classId, teachers: d.teachers } : null;
        dirtyClass = savesNothing() ? null : classToCopy(rosterRow, docClass);
        // What an earlier page never got stored goes out with this load's save.
        got.keys.forEach(function(k){ unsent[k] = ++answers; dirty[k] = true; });
        totals.n += got.n; totals.r += got.r;
        writeLocal();
        settle();
        // Stamp identity on every sign-in: it is what turns an opaque uid
        // into a name on the teacher's roster, and it keeps up with a
        // student whose display name changes mid-year. Not in teacher
        // view: that would write the test student's record (savesNothing).
        if(!savesNothing()){
          dirtyMeta = true;
          scheduleSave();
        }
        readyResolve({ ok:true });
        return readyPromise;
      });
    }).catch(function(){
      // Latches. See rule 1 at the top of the file.
      loadFailed = true;
      readyResolve({ failed:true });
      return readyPromise;
    });
  }

  // The two high-water marks off a student's own document, sanitized.
  function marksOf(d){
    return d ? [Adaptive.sanitizeSeq(d.seq), Adaptive.sanitizeSeq(d.seq2)] : [null, null];
  }

  /* ── saving ──────────────────────────────────────────────────────── */

  /* How long to wait before the next save. A trailing debounce on its own
     — wait 1.2 s after the LAST change — is starved by a fast student:
     Match it clicks and "Got it" on the cards come quicker than that, so
     every answer pushes the save back again and nothing is written until
     the round ends. If the Wi-Fi stalls or the tab dies before then, the
     whole run of answers goes with it. So the wait is also capped by the
     age of the OLDEST unsent change: once that is SAVE_MAX_WAIT_MS old, the
     save goes now, however fast the answers keep coming. 5 s bounds what a
     dead network or a crashed tab can cost. It does not raise the write
     rate for ordinary play, where answers are already more than 1.2 s
     apart and each one is its own write; only a burst gets one write
     every 5 s instead of none. Pure, so tests.html can pin it. */
  function saveDelay(now, first){
    if(!first) return SAVE_DEBOUNCE_MS;
    return Math.max(0, Math.min(SAVE_DEBOUNCE_MS, first + SAVE_MAX_WAIT_MS - now));
  }

  function scheduleSave(){
    if(loadFailed || preview || !uid || (user && user._dev)) return;
    var now = Date.now();
    if(!firstUnsent) firstUnsent = now;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function(){ flush(); }, saveDelay(now, firstUnsent));
  }

  function payload(){
    var words = {}, any = false;
    for(var k in dirty){ if(has(dirty, k) && has(stats, k)){ words[k] = stats[k]; any = true; } }
    var heardOut = {}, anyHeard = false;
    for(k in dirtyHeard){ if(has(dirtyHeard, k) && has(heard, k)){ heardOut[k] = heard[k]; anyHeard = true; } }
    var flOut = {}, anyFl = false;
    for(k in dirtyFluency){ if(has(dirtyFluency, k) && has(fluency, k)){ flOut[k] = fluency[k]; anyFl = true; } }
    var p = {};
    if(any) p.words = words;
    if(anyHeard) p.heard = heardOut;
    if(anyFl) p.fluency = flOut;
    if(dirtyClass){ p.classId = dirtyClass.classId; p.teachers = dirtyClass.teachers; }
    Adaptive.seqFields.forEach(function(f, k){
      if(dirtySeqs[k] && seqs[k]) p[f] = { at: seqs[k].at, of: seqs[k].of, when: seqs[k].when };
    });
    if(dirtyMeta){
      p.name  = (user && user.displayName) || null;
      p.email = (user && user.email) || null;
      p.photo = (user && user.photoURL) || null;
    }
    p.totals = { n: totals.n, r: totals.r };
    p.recent = recent.slice(-RECENT_CAP);
    p.lastSeen = Date.now();
    return p;
  }

  /* Is anything this page changed still not in Firestore, or can it not be
     told? True after a failed load (rule 1), in preview and for the dev
     bypass (nothing is ever written there), and while any change waits to be
     sent, which includes what a refused write put back. auth.js asks after
     the sign-out flush: only when this is false may the device's copies of
     the student's practice be cleared. */
  function unsaved(){
    if(loadFailed || preview || (user && user._dev)) return true;
    return !!(Object.keys(dirty).length || Object.keys(dirtyHeard).length || Object.keys(dirtyFluency).length ||
      dirtyMeta || dirtyClass || dirtySeqs[0] || dirtySeqs[1]);
  }

  /* Merge-write, not overwrite: `set(..., {merge:true})` deep-merges map
     fields, so sending only the words that changed leaves every other
     word's history untouched. That matters on a shared Chromebook where
     two tabs of the same account can be open at once. The word that IS sent
     is sent whole, so a tab must not build it on an old record: see
     otherTab, below. */
  function flush(){
    clearTimeout(saveTimer); saveTimer = null;
    if(loadFailed || preview || !uid || (user && user._dev)) return Promise.resolve();
    if(!Object.keys(dirty).length && !Object.keys(dirtyHeard).length &&
       !Object.keys(dirtyFluency).length && !dirtyMeta && !dirtyClass && !dirtySeqs[0] && !dirtySeqs[1]){
      firstUnsent = 0;            // nothing waiting, so nothing is old
      return inFlight || Promise.resolve();
    }
    var sending = dirty, sendingHeard = dirtyHeard, sendingFluency = dirtyFluency, sendingMeta = dirtyMeta;
    var sendingClass = dirtyClass, sendingSeqs = dirtySeqs.slice();
    var body = payload();
    /* The unsent words this body carries, at their numbers now: one answered
       again while it is on the wire gets a new number and stays unsent. */
    var sent = {};
    for(var key in sending){ if(has(unsent, key)) sent[key] = unsent[key]; }
    dirty = {}; dirtyHeard = {}; dirtyFluency = {}; dirtyMeta = false; dirtyClass = null; dirtySeqs = [false, false];
    /* Everything waiting is taken, so the max-wait clock starts again with
       the next change. A failed write below puts its keys back but NOT this
       time: the retry timer owns them, and an old time here would make
       every later answer save at once — a tight loop against a failing
       write. The next answer starts a fresh 5 s like any other. */
    firstUnsent = 0;
    /* Handed to the SDK NOW, not after the previous write is acknowledged.
       This used to be chained behind the write already on the wire, so that
       two overlapping writes could not land out of order. The SDK already
       promises that: one client's writes go through a single local queue
       and are sent and acknowledged in the order set() was called. So the
       chain bought no ordering, and it cost the save that matters most: a
       flush on pagehide or a closed lid sat waiting for the earlier write's
       reply, and a tab that closed first never issued it at all.

       What IS still chained is the hand-over (`handOver`): each set() is
       called only after the previous flush's set() has been called, never
       before, so the SDK's queue order is the order flush() ran even when
       EIAuth.db() answers one call faster than another (the first call
       waits on the SDK script; later ones get a resolved promise). That
       wait is a few microtasks, never a round trip.

       ONE FAILS, A LATER ONE LANDS. With two writes outstanding the first
       can be refused and the second succeed. Putting the first's keys back
       and sending them again later is still right, because a retry never
       re-sends the old `body`: flush() builds a fresh payload(), and every
       field in it is the CURRENT whole value — words[k] the whole stat (its
       `k` kind counts only ever go up), heard[k] and fluency[k] the whole
       tail, totals both counts, recent the whole array, seq/seq2 the whole
       mark, lastSeen now. So the re-send is never older than the write that
       landed before it (the SDK sends it after), and nothing goes back.

       `inFlight`, and the promise flush() returns, stay pending until EVERY
       write issued so far has settled: signOut waits on it and must not
       reload mid-write, and an older write settling must not make inFlight
       look empty while a newer one is pending. */
    var write = null;
    var handed = handOver.then(function(){
      return EIAuth.db();
    }).then(function(db){
      if(!db) throw new Error("no db");
      write = db.collection("students").doc(uid).set(body, { merge:true });
    });
    handOver = handed.then(null, function(){});
    var me = handed.then(function(){ return write; }).then(function(){
      retryMs = 0;
      had = true;
      for(var k in sent){ if(has(sent, k) && unsent[k] === sent[k]) delete unsent[k]; }
      /* Written down again, but only over a copy that is still there: one
         that sign-out (this tab's or another's) or a reset removed stays
         removed. */
      if(localText() !== null) writeLocal();
      if(sendingClass) docClass = sendingClass;
    }, function(err){
      // Put the unsent keys back so the next save retries them rather than
      // dropping a round of practice on one bad request.
      for(var k in sending){ if(has(sending, k)) dirty[k] = true; }
      for(k in sendingHeard){ if(has(sendingHeard, k)) dirtyHeard[k] = true; }
      for(k in sendingFluency){ if(has(sendingFluency, k)) dirtyFluency[k] = true; }
      if(sendingMeta) dirtyMeta = true;
      /* A write that carried the class stamp and was refused: the stamp is
         the likeliest reason (the rules compare it with the roster row, and
         the row can have changed since this page loaded). Put back, it would
         be sent again with every later save of this page load and refuse
         each one, silently. So it is dropped, the rest is sent again, and
         the next load works the stamp out afresh from the roster row. */
      var droppedClass = !!sendingClass && !!err && err.code === "permission-denied";
      if(sendingClass && !dirtyClass && !droppedClass) dirtyClass = sendingClass;
      if(sendingSeqs[0]) dirtySeqs[0] = true;
      if(sendingSeqs[1]) dirtySeqs[1] = true;
      console.warn("EIStore: save failed", err);
      /* A denied write will be denied again; the next round's own flush
         can still try, but a timer hammering the rules would not help.
         Anything else (a dropped connection) is retried with a modest
         backoff, so a student who never records another answer still
         gets their last round saved once the Wi-Fi is back. */
      if(!(err && err.code === "permission-denied")){
        retryMs = Math.min(retryMs ? retryMs * 2 : 5000, 60000);
        clearTimeout(saveTimer);
        saveTimer = setTimeout(function(){ flush(); }, retryMs);
      } else if(droppedClass){
        // Once, without the stamp. If this is refused too, it is not the
        // stamp, nothing carries it any more, and no timer is left running.
        scheduleSave();
      }
    });
    // Every write so far, this one included. `me` never rejects (its
    // failure branch handles the error), so neither does this.
    var all = inFlight ? Promise.all([inFlight, me]) : me;
    var tracked = all.then(function(){
      if(inFlight === tracked) inFlight = null;
    });
    inFlight = tracked;
    return tracked;
  }

  /* ANOTHER TAB OF THE SAME STUDENT. A word's record is written whole, and
     each tab holds the stats as it loaded them, so a tab left open since
     yesterday wrote yesterday's record + 1 over everything done today: a solid
     word fell back to box 1. The mirror is what the tabs share, and its
     `storage` event says another one has written it: take every word whose
     record there is ahead of ours (`ahead`, the test mergeUnsent uses). Our
     own copies of it, this page's memory and the mirror it writes whole, are
     then the newer ones. `dirty` and `unsent` are left alone.

     A word this tab has not sent yet is taken too. The other tab had our
     answer before it gave its own (it heard this same event, or loaded after
     us), so its record holds ours and one more. If it did not (a page whose
     load failed takes nothing), the record with more answers stands and a tie
     keeps our own: two records cannot be added up, because box, the run of
     right answers and the days right depend on the order.

     Nothing is taken when the load failed (rule 1), when nothing is saved, or
     when the copy was removed (a sign-out, a reset). Totals, finished rounds
     (`recent`), what the mic heard and reading rates are not covered: last
     writer wins (K1, tools/save-loop.mjs). Neither is a tab on another
     computer, which has its own mirror. */
  function otherTab(e){
    if(!uid || loadFailed || savesNothing() || !e || e.key !== LOCAL_KEY + uid || e.newValue === null) return;
    var words = parseMirror(e.newValue).words;
    for(var k in words){
      if(has(words, k) && ahead(words[k], has(stats, k) ? stats[k] : null)) stats[k] = words[k];
    }
  }

  /* The debounce means the last ~1.2 s of answers (5 s at most) are only in memory.
     Closing the tab or the Chromebook lid would drop them, so commit them
     the moment the page is hidden or going away. `pagehide` covers a
     close or navigation; `visibilitychange` to "hidden" covers a lid,
     a tab switch, and phones that never fire pagehide. Just flush():
     its own guards (failed read, preview, dev user, nothing to send)
     decide whether anything is written. Returns flush()'s promise when it
     flushed, so a test can tell, and undefined when it didn't. */
  function flushOnHide(type, visibility){
    if(type === "pagehide" || (type === "visibilitychange" && visibility === "hidden")) return flush();
  }
  if(typeof window !== "undefined" && window.addEventListener){
    window.addEventListener("pagehide", function(){ flushOnHide("pagehide"); });
    window.addEventListener("storage", otherTab);
  }
  if(typeof document !== "undefined" && document.addEventListener){
    document.addEventListener("visibilitychange", function(){
      flushOnHide("visibilitychange", document.visibilityState);
    });
  }

  /* ── the two things a game calls ──────────────────────────────────── */

  /* One answer. `correct` means right on the FIRST try — the engines pass
     tries===0, and adaptive.js explains why nothing else counts. `ms` is
     how long it took, where the mode can tell (the flash cards time the
     flip); everything else omits it and the timing stays 0. `kind` is
     what sort of wrong it was, which only Say It can say. */
  function record(listId, word, correct, ms, kind){
    if(!uid || savesNothing()) return;
    var key = Adaptive.keyFor(listId, WordLists.plain(word));
    stats[key] = Adaptive.updateStat(stats[key], !!correct, Date.now(), ms, kind);
    totals.n += 1; if(correct) totals.r += 1;
    dirty[key] = true;
    if(!loadFailed) unsent[key] = ++answers;   // rule 1: see "local mirror"
    writeLocal();
    scheduleSave();
  }

  /* What the recogniser thought it heard on a miss. Say It calls this
     with the final transcript, once per wrong answer — never on a right
     one, since there is nothing to learn from a transcript that matched.
     Separate from record() because it is teacher-facing evidence, not a
     score: nothing in the scheduler reads it. */
  function recordHeard(listId, word, text){
    if(!uid || savesNothing()) return;
    var key = Adaptive.keyFor(listId, WordLists.plain(word));
    var next = Adaptive.pushHeard(heard[key], text, Adaptive.heardCap);
    if(!next.length) return;
    heard[key] = next;
    dirtyHeard[key] = true;
    scheduleSave();
  }

  /* One finished timed read. Kept per list, oldest first, capped — the
     tail is what makes the dashboard's sparkline, and a single latest
     number would say nothing about whether anything is changing. */
  function recordFluency(listId, run){
    if(!uid || savesNothing()) return;
    var key = String(listId);
    var r = { at: Date.now(), cwpm: run && run.cwpm, errors: run && run.errors, n: run && run.n };
    var next = Adaptive.pushRun(fluency[key], r, Adaptive.fluencyCap);
    if(!next.length) return;
    fluency[key] = next;
    dirtyFluency[key] = true;
    scheduleSave();
    return flush();     // end of a run is a natural, cheap moment to commit
  }

  // One finished round, for the teacher's "last active" column and the
  // student's own history. Capped — this is a tail, not a log.
  function finishRound(listId, right, total){
    if(!uid || savesNothing()) return;
    recent.push({ list:String(listId), at:Date.now(), right:right|0, total:total|0 });
    if(recent.length > RECENT_CAP) recent = recent.slice(-RECENT_CAP);
    dirtyMeta = true;
    scheduleSave();
    return flush();     // end of a round is a natural, cheap moment to commit
  }

  /* ── reads for the pages ──────────────────────────────────────────── */
  // Only words still on the list: a word taken off it stops counting on the
  // student's tile, as it does for the sequence's bar (totalOf, above).
  function statsFor(listId){
    return Adaptive.statsForList(marked(), listId, WordLists.exists(listId) ? WordLists.wordsOf(listId) : null);
  }

  /* ── words that come back ──────────────────────────────────────────
     The finished lists a round of `hostId` may borrow words from. Finished
     is the sequence's own word for it; a student with a plain set has no
     sequence, so there it is a list of theirs that has been practiced
     enough (Adaptive.wayPractised, which never goes back down). Nothing in
     teacher view or a preview: nothing played there counts. */
  function reviewLists(hostId){
    if(preview || seesEverything()) return [];
    var done;
    if(pos) done = pos.finishedIds;
    else {
      var st = marked();
      done = myLists().filter(function(id){ return Adaptive.wayPractised(st, id, totalOf); });
    }
    return done.filter(function(id){ return WordLists.canShare(hostId, id); });
  }

  /* The words a round of `hostId` could bring back, each with the list it
     belongs to and its stat: [{ listId, word, stat }]. Only words still on
     that list, and never one the host list has itself. Adaptive.pickReview
     chooses among them. */
  function reviewFor(hostId){
    var onHost = {}, out = [];
    WordLists.wordsOf(hostId).forEach(function(w){ onHost["w:" + w] = true; });
    reviewLists(hostId).forEach(function(id){
      var st = statsFor(id);
      for(var w in st){
        if(has(st, w) && !onHost["w:" + w]) out.push({ listId: id, word: w, stat: st[w] });
      }
    });
    return out;
  }
  /* The teacher and the localhost dev bypass see every list: the teacher
     to try a game before assigning it, the bypass so a game can be opened
     locally without an account. Nobody else is handed a list they
     weren't given. A teacher playing as their test student is the one
     teacher who doesn't: they see what the test student was given. */
  function seesEverything(){
    return !asTest && !!(window.EIAuth && (EIAuth.isTeacher() || EIAuth.isDev()));
  }

  function myLists(){
    /* The teacher's own view shows what is on offer, so a mode the
       library has retired stops appearing on their home page. A STUDENT
       who still holds a retired id keeps it: it is in their assignment,
       so it is in the list below, and it plays. A teacher previewing a
       student gets that student's list, exactly. */
    /* With a sequence, the open ways of the current step and every way of
       the ones before it — see "A sequence" at the top. `pos` is this page
       load's, so the answer does not change under a student in the middle
       of a round: a way that opens mid-round is there on the next page. */
    var mine = pos ? pos.ids.slice() : effectiveLists(assignment, rosterRow);
    var ids = preview ? mine
            : seesEverything()
      ? WordLists.all.filter(function(l){ return !l.retired; }).map(function(l){ return l.id; })
      : mine;
    // Drop assignments naming a list that no longer exists, so a deleted
    // list doesn't render a broken tile.
    return ids.filter(function(id){ return WordLists.exists(id); });
  }

  EIAuth.ready().then(function(u){
    if(u) load(u);
    // No user (EI_REQUIRE_AUTH === false, e.g. tests.html): stay idle. The
    // ready promise deliberately never resolves there — nothing on such a
    // page waits on it.
  });

  return {
    ready: function(){ return readyPromise; },
    record: record,
    recordHeard: recordHeard,
    recordFluency: recordFluency,
    fluencyFor: function(listId){
      return Adaptive.fluencySummary(fluency[String(listId)]);
    },
    finishRound: finishRound,
    flush: flush,
    unsaved: unsaved,
    statsFor: statsFor,
    allStats: marked,
    reviewLists: reviewLists,
    reviewFor: reviewFor,
    totals: function(){ return { n: totals.n, r: totals.r }; },
    recent: function(){ return recent.slice(); },
    myLists: myLists,
    seesEverything: seesEverything,
    // True in a preview and in teacher view: nothing played is written (see the top of this file).
    savesNothing: savesNothing,
    /* null for a student with no sequence (and for the teacher's own
       page); otherwise what the home page draws:

         { uid,
           current,        // the ids they can play on the list they are on now
                           // (its open ways), in every sequence
           finishedIds,    // the ids of every finished list, in every sequence
           finishedCount,  // how many finished lists, all sequences together
           finished,       // true only when EVERY sequence is finished
           sequences: [ { which, setAt, index, count, finished, hold,
                          current, finishedIds, finishedCount }, … ] }

       `sequences` has one entry per sequence they have, Red Words first;
       `which` is 0 for Red Words, 1 for Other lists. Ids the library no
       longer has are left out. Each entry also has `movedAt` (when the
       student's mark says they moved onto this list by finishing one, else 0)
       and `untried` (nothing on this list has been answered yet). */
    plan: function(){
      if(!pos) return null;
      var alive = function(id){ return WordLists.exists(id); };
      var seqsOut = pos.positions.map(function(p){
        var n = Math.min(p.state.index, p.plan.steps.length), fin = 0, i;
        for(i=0;i<n;i++) if(p.plan.steps[i].ids.some(alive)) fin++;
        var mark = seqs[p.which];
        return {
          which: p.which,
          setAt: p.plan.setAt,
          index: p.state.index, count: p.plan.steps.length,
          finished: p.state.finished, hold: p.state.hold,
          current: p.current.filter(alive),
          finishedIds: p.finishedIds.filter(alive),
          finishedCount: fin,
          movedAt: mark && mark.of === p.plan.setAt && mark.at === p.state.index ? mark.when : 0,
          untried: !p.step.some(function(id){ return Object.keys(Adaptive.statsForList(stats, id)).length > 0; })
        };
      });
      return {
        uid: uid,
        current: pos.current.filter(alive),
        finishedIds: pos.finishedIds.filter(alive),
        finishedCount: seqsOut.reduce(function(a, x){ return a + x.finishedCount; }, 0),
        finished: seqsOut.every(function(x){ return x.finished; }),
        sequences: seqsOut
      };
    },
    // The class this student is in, by id, or null. Their roster row is
    // the record of it; their own doc follows it (see classToCopy).
    classId: function(){
      return (rosterRow && rosterRow.classId) || (docClass && docClass.classId) || null;
    },
    roster: function(){ return rosterRow; },
    failed: function(){ return loadFailed; },
    // { id, name, failed } while a teacher previews a student, else null.
    preview: function(){ return preview ? { id: preview.id, name: preview.name, failed: preview.failed } : null; },
    // True while a teacher is playing as their test student in this tab.
    asTest: function(){ return asTest; },
    leaveTest: leaveTest,
    _internals: {
      previewParam: previewParam,
      asParam: asParam,
      wantTest: wantTest,
      TEST_KEY: TEST_KEY,
      effectiveLists: effectiveLists,
      effectivePlans: effectivePlans,
      resolve: resolve,
      settle: settle,
      totalOf: totalOf,
      classToCopy: classToCopy,
      // The write body, for a test that can assert its shape without a
      // Firestore. Reads the module's live state, so a test drives it
      // through the same recordHeard() a game calls.
      payload: payload,
      load: load,
      loadPreview: loadPreview,
      parseMirror: parseMirror,
      mergeUnsent: mergeUnsent,
      afterLoad: afterLoad,
      flushOnHide: flushOnHide,
      saveDelay: saveDelay,
      SAVE_DEBOUNCE_MS: SAVE_DEBOUNCE_MS,
      SAVE_MAX_WAIT_MS: SAVE_MAX_WAIT_MS,
      _feed: function(st){
        uid = st.uid || "test"; user = st.user || { _dev:true };
        unsent = st.unsent || {}; had = !!st.had;
        stats = st.stats || {}; heard = st.heard || {}; fluency = st.fluency || {};
        dirty = st.dirty || {}; dirtyHeard = st.dirtyHeard || {};
        dirtyFluency = st.dirtyFluency || {}; dirtyMeta = !!st.dirtyMeta;
        totals = st.totals || { n:0, r:0 }; recent = st.recent || [];
        assignment = st.assignment || null; rosterRow = st.roster || null;
        seqs = [st.seq ? Adaptive.sanitizeSeq(st.seq) : null, st.seq2 ? Adaptive.sanitizeSeq(st.seq2) : null];
        dirtySeqs = [false, false];
        preview = st.preview || null; loadFailed = !!st.loadFailed; pos = null;
        asTest = !!st.asTest;
      },
      seq: function(){ return seqs[0]; },
      seq2: function(){ return seqs[1]; },
      dirtySeq: function(){ return dirtySeqs[0]; },
      dirtySeq2: function(){ return dirtySeqs[1]; }
    }
  };
})();
