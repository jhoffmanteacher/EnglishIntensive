#!/usr/bin/env node
/* plant-faults.mjs — prove the closed loops have teeth.

     node tools/plant-faults.mjs [--list] [--only=id,id]

   Copies the repo to a scratch folder, plants one mistake at a time (the
   `find` text, which must occur exactly once, becomes `replace`), runs the
   loop that should notice, and puts the file back. The loop must go RED
   (exit 1): CAUGHT. Anything else GOT THROUGH, which means a missing test.
   A `find` that no longer occurs exactly once is STALE: the code moved on,
   so update the table.

   The emulator faults need the emulators (GitHub runs them); the sequence
   loop's need only a Chrome (--only=played-way-closes,ways-out-of-order,solid-never-forgives,
   removed-words-count,hard-words-uncapped,first-finish-not-news,new-list-needs-the-note runs them anywhere). --list only checks that every `find` still occurs once and
   runs nothing.
   Exit 1 if anything got through or is stale, or a loop fails unplanted. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const emu = (only) => ["tools/emu-loop.mjs", `--only=${only}`];
/* The sequence loop needs no emulator, only a Chrome (CHROME=…). Six one-sequence cases: that family opens with
   Red Words given, its first way finished, the next one played, then the first slipping below the bar. */
const seq = ["tools/sequence-loop.mjs", "--family=one-sequence", "--cases=6"];

const FAULTS = [
  { id: "domain-check-off", expect: "school account", file: "auth.js", run: emu("turned away"),
    find: 'return String(email || "").toLowerCase().slice(-(DOMAIN.length + 1)) !== "@" + DOMAIN;', replace: "return false;",
    why: "the page lets any Google account past the sign-in screen" },
  { id: "rules-domain-loose", expect: "can read", file: "firestore.rules", run: emu("rules agree"),
    find: "request.auth.token.email.matches('^[^@]+@seq[.]org$')", replace: "request.auth.token.email.matches('.*seq.*')",
    why: "the database accepts look-alike addresses" },
  { id: "rules-unverified-ok", expect: "can read", file: "firestore.rules", run: emu("rules agree"),
    find: "&& request.auth.token.email_verified == true\n", replace: "\n",
    why: "the database accepts an address nobody has proved is theirs" },
  { id: "rules-student-reads-anyone", expect: "can read another student", file: "firestore.rules", run: emu("rules agree"),
    find: "allow read: if isSchool() && request.auth.uid == userId;", replace: "allow read: if isSchool();",
    why: "a student can read a classmate's practice record" },
  { id: "rules-student-reads-note", expect: "private note", file: "firestore.rules", run: emu("rules agree"),
    find: "match /notes/{userId} {", replace: "match /notes/{userId} {\n      allow get: if isSchool() && request.auth.uid == userId;",
    why: "a student can read the private note about them" },
  { id: "sign-out-does-not-save", expect: "sign-out", file: "auth.js", run: emu("survives reload"),
    find: "var flush = (window.EIStore && window.EIStore.flush) ? window.EIStore.flush() : Promise.resolve();", replace: "var flush = Promise.resolve();",
    why: "the last answers before Sign out are lost" },
  { id: "save-overwrites", expect: "stored", file: "store.js", run: emu("survives reload"),
    find: 'write = db.collection("students").doc(uid).set(body, { merge:true });', replace: 'write = db.collection("students").doc(uid).set(body);',
    why: "each save wipes the words saved before it" },
  { id: "lost-answer-not-resent", expect: "the stored record to match", file: "store.js", run: emu("Home straight after"),
    find: "got.keys.forEach(function(k){ unsent[k] = ++answers; dirty[k] = true; });", replace: "",
    why: "an answer whose save never left the page stays on the computer and is never sent" },
  { id: "other-tab-keeps-old-student", expect: "the first tab", file: "auth.js", run: emu("second tab follows"),
    find: "        showWall();\n        location.reload();\n        return;\n", replace: "",
    why: "after a sign-out in another tab the last student's page stays loaded, and waits for ever once someone else signs in" },
  { id: "class-not-copied", expect: "class", file: "store.js", run: emu("add, give games"),
    find: "if(dirtyClass){ p.classId = dirtyClass.classId; p.teachers = dirtyClass.teachers; }", replace: "",
    why: "a signed-in student never joins the teacher's class, so the teacher cannot see them" },
  { id: "note-without-class", expect: "note to be saved", file: "teacher.js", run: emu("who can read what"),
    find: "body = withStamp({ text: text, updatedAt: Date.now() }, uid);", replace: "body = { text: text, updatedAt: Date.now() };",
    why: "the rules refuse a new note, which only shows as a small line" },
  { id: "shared-missed-pile", expect: "Ben is offered", file: "game-core.js", run: emu("missed words"),
    find: 'return kind + "Comeback:" + (who ? who + ":" : "") + listId;', replace: 'return kind + "Comeback:" + listId;',
    why: "the next student on a shared computer is offered the last one's missed words" },
  { id: "match-own-pile-key", expect: "match-game.html", file: "match-game.js", run: emu("each game keeps"),
    find: 'var comebackKey = Core.comebackKey("match", cfg.listId || location.pathname);', replace: 'var comebackKey = "matchComeback:" + (cfg.listId || location.pathname);',
    why: "one game goes back to a pile shared by everyone on the computer" },
  /* The shared key alone is now hidden from this loop: Ben has no document and Ana's copy says Ana had one, so Ben's
     page takes it for a deleted record and starts empty. Both together is the hole. */
  { id: "shared-local-copy", expect: "Ben's page holds", file: "store.js", run: emu("gets none of it"),
    edits: [['localStorage.getItem(LOCAL_KEY + uid)', 'localStorage.getItem(LOCAL_KEY)'], ['localStorage.setItem(LOCAL_KEY + uid,', 'localStorage.setItem(LOCAL_KEY,'],
      ["var deleted = !server && mirror.had === true;", "var deleted = false;"]],
    why: "the next student on a shared computer starts with the last one's numbers" },
  { id: "student-view-saves", expect: "after a look", file: "store.js", run: emu("looks without writing"),
    edits: [["function record(listId, word, correct, ms, kind){\n    if(!uid || savesNothing()) return;", "function record(listId, word, correct, ms, kind){\n    if(!uid) return;"],
      ["function scheduleSave(){\n    if(loadFailed || preview ||", "function scheduleSave(){\n    if(loadFailed ||"],
      ["clearTimeout(saveTimer); saveTimer = null;\n    if(loadFailed || preview ||", "clearTimeout(saveTimer); saveTimer = null;\n    if(loadFailed ||"]],
    why: "playing inside Student view writes to a record" },
  { id: "test-student-keeps-pile", expect: "missed words to be forgotten", file: "auth.js", run: emu("test student"),
    find: 'k.indexOf("Comeback:" + uid + ":") !== -1) storage.removeItem(k);', replace: 'false) storage.removeItem(k);',
    why: "a removed test student still has its missed words" },
  { id: "signout-keeps-copy", expect: "C7", file: "auth.js", run: ["tools/save-loop.mjs", "--family=signout-ok", "--cases=8"],
    find: "if(settled && storeIsClean()) forgetDeviceData(who);", replace: "",
    why: "the next student on a shared Chromebook can open the browser's storage and find the last one's practice" },
  { id: "signout-forgets-unsaved", expect: "C7", file: "auth.js", run: ["tools/save-loop.mjs", "--family=signout-stalled", "--cases=8"],
    find: "if(settled && storeIsClean()) forgetDeviceData(who);", replace: "forgetDeviceData(who);",
    why: "a sign-out with the network down clears the only copy of the answers that were never saved" },
  { id: "refused-class-sticks", expect: "D2", file: "store.js", run: ["tools/save-loop.mjs", "--directed=class-refused"],
    find: 'var droppedClass = !!sendingClass && !!err && err.code === "permission-denied";', replace: "var droppedClass = false;",
    why: "one refused class stamp is sent again with every later save of the page, and each is refused, so nothing the student does is stored" },
  { id: "old-tab-overwrites", expect: "C1", file: "store.js", run: ["tools/save-loop.mjs", "--directed=old-tab"],
    find: 'window.addEventListener("storage", otherTab);', replace: "",
    why: "a tab left open writes yesterday's record of a word over what was answered today" },
  { id: "roster-drop-is-no-row", expect: "C4", file: "store.js", run: ["tools/save-loop.mjs", "--family=failed-load", "--cases=8"],
    find: 'if(e && e.code === "permission-denied") return null;\n    throw e;', replace: "return null;",
    why: "one dropped read tells a student set up before they signed in that they have no activities" },
  { id: "csv-drops-note", expect: "the note for", file: "teacher.js", run: emu("spreadsheets"),
    find: 's.pending ? "no" : "yes", noteOf(s.uid)', replace: 's.pending ? "no" : "yes", ""',
    why: "the roster spreadsheet silently leaves out the notes" },
  { id: "backup-drops-notes", expect: "notes in the backup", file: "teacher.js", run: emu("backup equals"),
    find: "cols.forEach(function(c, i){ out[c] = r[i]; });", replace: 'cols.forEach(function(c, i){ out[c] = c === "notes" ? {} : r[i]; });',
    why: "the backup looks complete and has no notes in it" },
  { id: "link-shares-nothing", expect: "accepting to share", file: "teacher.js", run: emu("linked co-teachers"),
    find: "          l.accepted = true;\n          return shareMine();", replace: "          l.accepted = true;\n          return null;",
    why: "accepting a link says Linked and shares none of the accepter's classes" },
  { id: "link-new-class-alone", expect: "new class's teachers while linked", file: "teacher.js", run: emu("linked co-teachers"),
    find: "teachers: [me].concat(myPartners())", replace: "teachers: [me]",
    why: "a class made while linked is not shared with the linked co-teacher" },
  { id: "link-shares-others-classes", expect: "a class another teacher made, after my load", file: "teacher.js", run: emu("linked co-teachers"),
    find: "      if(low(classMap[id].createdBy) !== who) return;\n", replace: "",
    why: "a link passes on a class another teacher made, and puts the partner back each time its maker takes them off" },
  { id: "odd-name-stops-dashboard", expect: "the dashboard did not open with these names", file: "teacher.js", run: emu("still opens the dashboard"),
    find: "          name: asText(d.name),", replace: '          name: d.name || "",',
    why: "a student's record with a name that isn't text stops the dashboard loading for all their teachers" },
  { id: "rules-name-any", expect: "a name that is a number", file: "firestore.rules", run: emu("still opens the dashboard"),
    find: "                         && (request.resource.data.get('name', null) == null\n                             || request.resource.data.name is string)\n", replace: "",
    why: "a student can write a name that isn't text onto their own record" },
  { id: "roster-out-drops-lists", expect: "moved to the student's assignment", file: "teacher.js", run: emu("keeps a sequence given before"),
    find: 'if(body) out.push({ col: "assignments", id: s.uid, data: body });', replace: "",
    why: "Remove from roster wipes the lists and sequences of a student who was given them before signing in" },
  /* Remove from roster alone would be put right by self-heal on the very next load (the student is in a class with no
     row), so a loop can't see it on its own; the unit tests pin the write. The old behaviour is both together. */
  { id: "roster-out-deletes-row", expect: "reduced to the class alone", file: "teacher.js", run: emu("removed from the roster stays"),
    edits: [['    if(keep.classId) out.push({ col: "roster", id: email, data: keep, replace: true });', '    if(false) out.push({ col: "roster", id: email, data: keep, replace: true });'],
      ['      out.push({ col: "roster", id: email, data: { classId: cid, teachers: c.teachers.slice() }, create: true });', ""]],
    why: "Remove from roster deletes the row and nothing writes an entry back, so another teacher's import sees the student as new and takes them out of their class" },
  { id: "heal-skips-entry", expect: "a class-only entry for a student in a class with no row", file: "teacher.js", run: emu("no roster row gets"),
    find: '      out.push({ col: "roster", id: email, data: { classId: cid, teachers: c.teachers.slice() }, create: true });', replace: "",
    why: "a student who is in a class with no roster row never gets an entry, so another teacher's import takes them" },
  { id: "heal-writes-refused-row", expect: "a class-only entry for a student in a class with no row", file: "teacher.js", run: emu("no roster row gets"),
    find: '      return db.collection("roster").doc(w.id).get().then(function(snap){ return !snap.exists; }, function(){ return false; });', replace: "      return Promise.resolve(true);",
    why: "one student whose row is in a class this teacher can't read gets a write the rules refuse, which sinks every other fix in the same batch" },
  /* The migration's entry alone is made good by self-heal on the load after it, and the reverse; both together is the hole. */
  { id: "migration-skips-entry", expect: "the migration's class-only entry for a student it placed", file: "teacher.js", run: emu("migration gives"),
    edits: [['        out.push({ col: "roster", id: email, data: stamp(c, null) });', ""], ['      out.push({ col: "roster", id: email, data: { classId: cid, teachers: c.teachers.slice() }, create: true });', ""]],
    why: "the admin's setup puts a student in a class and leaves them no roster entry, so another teacher's import takes them" },
  { id: "rules-class-only-readable", expect: "the other teacher can read the student's roster entry", file: "firestore.rules", run: emu("removed from the roster stays"),
    find: "                                        || !('teachers' in resource.data)\n                                        || me() in resource.data.teachers));", replace: "                                        || true));",
    why: "any teacher can read any roster entry, so the import can no longer tell whose student it is by being refused" },
  { id: "teacher-view-saves", expect: "the test student's record after playing in teacher view", file: "store.js", run: emu("teacher view saves nothing"),
    find: "    return !asTest && !!(window.EIAuth && EIAuth.isTeacher && EIAuth.isTeacher());", replace: "    return false;",
    why: "trying a game in teacher view changes the test student's record and can move its sequence" },
  { id: "delete-leaves-assignment", expect: "still stored: assignments/", file: "teacher.js", run: emu("Delete removes every document"),
    find: 'if(!s.pending && assignments[uid]) out.push({ col: "assignments", id: uid, del: true });', replace: "",
    why: "Delete student leaves the student's lists behind, so they come back with them if they sign in again" },
  { id: "delete-leaves-archive-key", expect: "archive keys after deleting Ana", file: "teacher.js", run: emu("Delete removes every document"),
    find: "      if(any) out.push({ col: \"classes\", id: id, data: { archived: patch } });\n", replace: "",
    why: "a deleted student's key stays on the class's archive map for good" },
  { id: "rules-teacher-deletes-practice", expect: "a teacher on the class can delete a student's practice", file: "firestore.rules", run: emu("Delete removes every document"),
    find: "      allow delete: if isAdmin();\n    }\n\n    /* Which lists a student has been assigned.", replace: "      allow delete: if isTeacher();\n    }\n\n    /* Which lists a student has been assigned.",
    why: "any teacher can erase a student's practice" },
  { id: "save-from-old-page", expect: "co-teacher's save from a page loaded earlier", file: "teacher.js", run: emu("page loaded earlier"),
    find: "  function freshen(list){\n    return Promise.all(", replace: "  function freshen(list){\n    return Promise.resolve(); Promise.all(",
    why: "a dashboard left open puts back what a co-teacher replaced when it saves a sequence" },
  { id: "co-teacher-from-old-page", expect: "after a co-teacher was added from a page loaded earlier", file: "teacher.js", run: emu("page loaded earlier"),
    find: "var next = teachersAfter(classRowOf(id, snap.data()).teachers, before, list.map(low));", replace: "var next = list.map(low);",
    why: "a dashboard left open drops a co-teacher someone else added when it adds another" },
  { id: "refused-read-stops-write", expect: "arrived from another class", file: "teacher.js", run: emu("arrived from another teacher"),
    find: 'function keepIfRefused(e){ if(!(e && e.code === "permission-denied")) throw e; }', replace: "function keepIfRefused(e){ throw e; }",
    why: "a student who moved in from another teacher's class can never be given lists again" },
  { id: "played-way-closes", expect: "a way they played disappeared", file: "adaptive.js", run: seq,
    find: "if(reached || playedAny(stats, id)) out.push(id);", replace: "if(reached) out.push(id);",
    why: "a way of playing the student has already played disappears when a word slips out of the top box" },
  { id: "solid-never-forgives", expect: "fresh: ", file: "adaptive.js", run: seq,
    find: "return s.s >= MASTERED_RUN || rawAccuracy(s) >= MASTERED_ACC;", replace: "return rawAccuracy(s) >= MASTERED_ACC;",
    why: "a word missed once is not solid after three right in a row, so a student reading 90 % right never moves on" },
  { id: "removed-words-count", expect: "ghost: ", file: "adaptive.js", run: seq,
    find: "    if(Array.isArray(words)){\n      for(var i=0;i<words.length;i++){", replace: "    if(false){\n      for(var i=0;i<words.length;i++){",
    why: "words taken off a list still count toward it, so a student moves on without reading the list's own words" },
  { id: "hard-words-uncapped", expect: "S1", file: "adaptive.js",
    run: ["tools/sequence-loop.mjs", "--family=hard-words", "--cases=4"],
    find: "var aside = Math.min(listHard(stats, listId, m.words), Math.floor(HARD_SHARE * m.total));", replace: "var aside = listHard(stats, listId, m.words);",
    why: "every hard word is set aside, so a student who is missing most of a list moves on from it" },
  { id: "first-finish-not-news", expect: "S4", file: "store.js", run: seq,
    find: "if(known && p.state.index <= stored) return;", replace: "if(p.state.index <= stored) return;",
    why: "no mark until a student moves, so the first list they finish looks like where they were put and is never news" },
  { id: "new-list-needs-the-note", expect: "S1", file: "practice.js", run: seq,
    find: ": sq.movedAt > 0 && Date.now() - sq.movedAt < NEWS_MS && !!sq.untried;", replace: ": false;",
    why: "a student who signed out before going Home meets a new list with no word about it" },
  { id: "ways-out-of-order", expect: "teaching order", file: "word-lists.js", run: seq,
    find: "    var list = Array.isArray(ids) ? ids.slice() : [];\n    return list.map(", replace: "    var list = Array.isArray(ids) ? ids.slice() : [];\n    return list; list.map(",
    why: "the dashboard writes a step's ways in the order they were ticked, not the order the student should meet them" },
];

const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const list = args.includes("--list");
const chosen = FAULTS.filter((f) => !only.length || only.includes(f.id));
const count = (text, find) => text.split(find).length - 1;
/* A fault is one find/replace, or several that only make sense together. */
const editsOf = (f) => f.edits || [[f.find, f.replace]];

if (list) {
  let stale = 0;
  for (const f of chosen) {
    const text = fs.readFileSync(path.join(ROOT, f.file), "utf8");
    const ok = editsOf(f).every(([find]) => count(text, find) === 1);
    if (!ok) stale++;
    console.log(`${ok ? "ok   " : "STALE"} ${f.id}  (${f.file}) ${f.why}`);
  }
  process.exit(stale ? 1 : 0);
}

const copy = fs.mkdtempSync(path.join(os.tmpdir(), "ei-faults-"));
fs.cpSync(ROOT, copy, { recursive: true, filter: (src) => !/^(\.git|\.claude|node_modules)(\/|$)/.test(path.relative(ROOT, src)) });
const run = (cmd) => spawnSync(process.execPath, [...cmd, `--root=${copy}`], { cwd: ROOT, encoding: "utf8", timeout: 600000, maxBuffer: 1 << 26 });

let bad = 0;
/* A loop that is already red on the clean copy proves nothing about a fault. */
const clean = new Map();
for (const f of chosen) {
  const key = f.run.join(" ");
  if (!clean.has(key)) {
    const r = run(f.run);
    clean.set(key, r.status === 0);
    if (r.status !== 0) console.log(`FAIL unplanted: ${key}\n${(r.stdout || "").trim().split("\n").slice(-4).join("\n")}`);
  }
  if (!clean.get(key)) { bad++; console.log(`GOT THROUGH ${f.id}: its loop is red without the fault, so nothing was proved`); continue; }
  const file = path.join(copy, f.file), original = fs.readFileSync(file, "utf8");
  if (!editsOf(f).every(([find]) => count(original, find) === 1)) { bad++; console.log(`STALE ${f.id}: a line to replace no longer occurs exactly once in ${f.file}`); continue; }
  fs.writeFileSync(file, editsOf(f).reduce((text, [find, replace]) => text.replace(find, () => replace), original));
  const r = run(f.run);
  fs.writeFileSync(file, original);
  /* Red is not enough: it has to be red for this mistake's reason, or a flake or a broken page would "prove" the loop. */
  // The emulator loops print "FAIL …"; the sequence loop prints "✗ <check> …".
  const fails = (r.stdout || "").split("\n").filter((l) => l.startsWith("FAIL") || l.startsWith("✗ "));
  if (r.status === 1 && fails.some((l) => l.includes(f.expect))) console.log(`CAUGHT ${f.id}: ${f.why}`);
  else { bad++; console.log(`GOT THROUGH ${f.id} (exit ${r.status}${fails.length ? ", red for another reason: " + fails[0].slice(0, 200) : ""}): ${f.why}`); }
}
fs.rmSync(copy, { recursive: true, force: true });
const line = bad ? `${bad} of ${chosen.length} planted mistakes were NOT caught` : `all ${chosen.length} planted mistakes were caught`;
console.log(line);
if (process.env.GITHUB_ACTIONS && bad) console.log(`::error title=planted faults::${line}`);
process.exit(bad ? 1 : 0);
