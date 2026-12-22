/* ════════════════════════════════════════════════════════════════════
   tools/rules-test.mjs — firestore.rules against the Firestore emulator.

   tests.html can't touch the rules: they run on Google's servers, and
   they are the only thing that actually decides who reads what. This
   runs the real file in the local emulator and checks the claims the
   class model rests on — a co-teacher reads their class's students, a
   teacher not on the class can't, removing a co-teacher (once the member
   docs are rewritten) cuts them off, a student can only take the class
   their roster row names, nobody but the admin adds a teacher, a
   teacher can't take a record nobody has placed in a class, a student's
   name is text, only the admin deletes a student's practice, a class's maker is fixed, and a link between two
   teachers is asked by one and accepted only by the other.

   Not part of the site and not needed to run it. Two dependencies, kept
   OUT of the repo (there is no package.json here on purpose):

     # once, anywhere — e.g. a scratch folder
     npm i firebase-tools @firebase/rules-unit-testing firebase
     # then, from the repo root (needs Java 11+ for the emulator)
     RULES_TEST_DEPS=/path/to/that/folder \
       /path/to/that/folder/node_modules/.bin/firebase emulators:exec \
       --only firestore --project demo-ei "node tools/rules-test.mjs"

   Prints one line per case and "N/N rules cases passing".
   ════════════════════════════════════════════════════════════════════ */

import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const deps = process.env.RULES_TEST_DEPS
  ? path.join(path.resolve(process.env.RULES_TEST_DEPS), "package.json")
  : import.meta.url;
const require = createRequire(deps);
const {
  initializeTestEnvironment, assertSucceeds, assertFails
} = require("@firebase/rules-unit-testing");

const ADMIN = "jhoffman@seq.org";
const A = "teacher.a@seq.org";
const B = "teacher.b@seq.org";
const C = "teacher.c@seq.org";
const XT = [A, B];        // class X: A and B co-teach
const YT = [C];           // class Y: C alone
const ZT = [A];           // class Z: A alone
const WT = [A, B];        // class W: B will remove themselves

const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
const env = await initializeTestEnvironment({
  projectId: "demo-ei",
  firestore: {
    rules: readFileSync(path.join(here, "..", "firestore.rules"), "utf8"),
    host, port: Number(port)
  }
});

function as(uid, email){
  return env.authenticatedContext(uid, { email, email_verified: true }).firestore();
}
const admin = as("admin-uid", ADMIN);
const tA = as("a-uid", A);
const tB = as("b-uid", B);
const tC = as("c-uid", C);
const stranger = as("x-uid", "nobody@seq.org");
const s1 = as("s1", "101@seq.org");   // in X
const s3 = as("s3", "303@seq.org");   // roster says X, own doc not yet
const s9 = as("s9", "909@seq.org");   // a class-only entry says Y, own doc not yet

let pass = 0, total = 0;
async function check(desc, p){
  total++;
  try{ await p; pass++; console.log("PASS " + desc); }
  catch(e){ console.log("FAIL " + desc + " — " + (e && e.message || e).split("\n")[0]); }
}
const ok = (desc, fn) => check(desc, assertSucceeds(fn()));
const no = (desc, fn) => check(desc, assertFails(fn()));
const inX = { classId: "X", teachers: XT };

// ── fixture, written with rules off ───────────────────────────────────
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  for(const t of [A, B, C]) await db.doc("teachers/" + t).set({ email: t, name: t });
  await db.doc("classes/X").set({ name: "P3", teachers: XT, archived: {} });
  await db.doc("classes/Y").set({ name: "P5", teachers: YT, archived: {} });
  await db.doc("classes/Z").set({ name: "P6", teachers: ZT, archived: {} });
  await db.doc("classes/W").set({ name: "P7", teachers: WT, archived: {} });
  await db.doc("students/s1").set({ email: "101@seq.org", words: {}, ...inX });
  await db.doc("students/s2").set({ email: "202@seq.org", words: {}, classId: "Y", teachers: YT });
  await db.doc("students/s3").set({ email: "303@seq.org", words: {} });
  await db.doc("students/s8").set({ email: "808@seq.org", words: {} });          // no class, no roster row
  await db.doc("students/s4").set({ email: "404@seq.org", classId: "W", teachers: WT });
  await db.doc("roster/101@seq.org").set({ name: "One", ...inX });
  await db.doc("roster/202@seq.org").set({ name: "Two", classId: "Y", teachers: YT });
  await db.doc("roster/303@seq.org").set({ name: "Three", ...inX });
  await db.doc("roster/404@seq.org").set({ name: "Four", classId: "W", teachers: WT });
  await db.doc("roster/505@seq.org").set({ name: "Legacy", period: "3" });     // no owner
  // A student in C's class Y who has only a class-only entry: the class stamp and nothing else (teacher.js isClassOnly).
  await db.doc("students/s9").set({ email: "909@seq.org", words: {} });
  await db.doc("roster/909@seq.org").set({ classId: "Y", teachers: YT });
  await db.doc("roster/919@seq.org").set({ name: "Whole", id: "919", importedAt: 1, lists: ["red-1-say"], ...inX });   // a whole row in X, to be reduced
  // A student in C's class Y whose assignment and note have no owner on them
  // (legacy, or the admin's from before they had a class).
  await db.doc("students/s7").set({ email: "707@seq.org", classId: "Y", teachers: YT });
  await db.doc("assignments/s7").set({ lists: ["old"] });
  await db.doc("notes/s7").set({ text: "old" });
  await db.doc("assignments/s1").set({ lists: ["x"], ...inX });
  await db.doc("assignments/s2").set({ lists: ["y"], classId: "Y", teachers: YT });
  await db.doc("assignments/s4").set({ lists: [], classId: "W", teachers: WT });
  await db.doc("notes/s1").set({ text: "a", ...inX });
  await db.doc("notes/s2").set({ text: "b", classId: "Y", teachers: YT });
  await db.doc("config/class").set({ periods: ["3"] });
  for(let i = 0; i < 30; i++){
    await db.doc("students/bulk" + i).set({ email: "9" + i + "@seq.org", ...inX });
  }
});

// ── teachers/ ─────────────────────────────────────────────────────────
await ok("a teacher lists the site's teachers (the co-teacher picker)", () => tA.collection("teachers").get());
await no("someone who isn't a teacher can't", () => stranger.collection("teachers").get());
await ok("…but may read their own (that's how auth.js asks)", () => stranger.doc("teachers/nobody@seq.org").get());
await no("a teacher can't add a teacher to the site", () => tA.doc("teachers/d@seq.org").set({ email: "d@seq.org" }));
await no("a student can't add themselves", () => s1.doc("teachers/101@seq.org").set({ email: "101@seq.org" }));
await ok("the admin adds a teacher", () => admin.doc("teachers/d@seq.org").set({ email: "d@seq.org" }));
await ok("the admin removes one", () => admin.doc("teachers/d@seq.org").delete());

// ── classes/ ──────────────────────────────────────────────────────────
await ok("A lists the classes A teaches", () => tA.collection("classes").where("teachers", "array-contains", A).get());
await no("A can't list every class", () => tA.collection("classes").get());
await no("C can't read class X", () => tC.doc("classes/X").get());
await ok("A creates a class with A on it, made by A", () => tA.doc("classes/new1").set({ name: "New", teachers: [A], createdBy: A }));
await no("A can't create a class without A on it", () => tA.doc("classes/new2").set({ name: "New", teachers: [C], createdBy: A }));
/* createdBy decides which classes a linked co-teacher's dashboard shares
   (teacher.js shareBody), so it must name the maker and never change. */
await no("A can't create a class that says someone else made it", () => tA.doc("classes/new4").set({ name: "New", teachers: [A, B], createdBy: B }));
await no("…or one that says nobody did", () => tA.doc("classes/new5").set({ name: "New", teachers: [A] }));
await no("a co-teacher can't change who made a class", () => tB.doc("classes/X").update({ createdBy: B }));
await no("…not even the maker can", () => tA.doc("classes/new1").update({ createdBy: C }));
await ok("…but a rename keeps the maker and goes through", () => tA.doc("classes/new1").set({ name: "Newer" }, { merge: true }));
await no("a student can't create a class", () => s1.doc("classes/new3").set({ name: "Mine", teachers: ["101@seq.org"] }));
await ok("A renames X", () => tA.doc("classes/X").update({ name: "P3 Intensive" }));
await no("C can't rename X", () => tC.doc("classes/X").update({ name: "Hijacked" }));

/* Saved sequences live on the class document (classes/{id}.sequences.<key>),
   so every teacher on the class sees and can use them and no rule changed:
   the class rule already lets a teacher on the class write it, as long as
   `teachers` stays a non-empty list. */
let deleteField = null;
try{ ({ deleteField } = require("firebase/firestore")); }catch(e){}
const SEQ = { name: "Red Words, Lists 1 to 10", steps: [{ ids: ["red-1-say", "red-1-cards"] }], bar: 0.9, createdAt: 1795563000000 };
await ok("a teacher on the class saves a sequence on it", () => tA.doc("classes/X").set({ sequences: { k1: SEQ } }, { merge: true }));
await ok("a co-teacher on the class saves one too", () => tB.doc("classes/X").set({ sequences: { k2: { ...SEQ, name: "B's" } } }, { merge: true }));
await ok("…and a co-teacher reads what was saved", () => tB.doc("classes/X").get());
await ok("a teacher renames one (just its name)", () => tA.doc("classes/X").set({ sequences: { k1: { name: "Renamed" } } }, { merge: true }));
if(deleteField) await ok("a teacher deletes one (a field delete under `sequences`)", () => tA.doc("classes/X").set({ sequences: { k2: deleteField() } }, { merge: true }));
else console.log("SKIPPED the field-delete case: firebase/firestore could not be loaded from RULES_TEST_DEPS, so deleting a saved sequence is not covered by this run.");
await no("a teacher not on the class can't save one", () => tC.doc("classes/X").set({ sequences: { k3: SEQ } }, { merge: true }));
await no("…or read the class's", () => tC.doc("classes/X").get());
await no("a student can't save one", () => s1.doc("classes/X").set({ sequences: { k4: SEQ } }, { merge: true }));
await no("a save can't be used to empty the class's teachers", () => tA.doc("classes/X").set({ sequences: { k5: SEQ }, teachers: [] }, { merge: true }));
await ok("the admin saves one on any class", () => admin.doc("classes/Y").set({ sequences: { k6: SEQ } }, { merge: true }));
await no("a class can never have zero teachers", () => tA.doc("classes/Z").update({ teachers: [] }));
await ok("A deletes a class A teaches", () => tA.doc("classes/new1").delete());

// ── students/ ─────────────────────────────────────────────────────────
await ok("co-teacher B reads X's student", () => tB.doc("students/s1").get());
await no("C, not on X, can't", () => tC.doc("students/s1").get());
await ok("B's list query with array-contains B succeeds", () => tB.collection("students").where("teachers", "array-contains", B).get());
await no("B's unfiltered list is refused", () => tB.collection("students").get());
await no("C can't list X's students by naming B", () => tC.collection("students").where("teachers", "array-contains", B).get());
await ok("the admin lists everyone", () => admin.collection("students").get());
await no("a teacher still can't write a student's practice", () => tA.doc("students/s1").set({ words: { "a|b": 1 } }, { merge: true }));

await ok("a student saves their own doc without touching the class", () => s1.doc("students/s1").set({ words: { "a|b": 1 } }, { merge: true }));
/* The dashboard sorts and prints every student's name: a number or a map
   there broke it for the student's teachers (review M7). */
await ok("a student saves their own name as text", () => s1.doc("students/s1").set({ name: "One Student" }, { merge: true }));
await ok("…or as nothing, for an account with no display name", () => s1.doc("students/s1").set({ name: null }, { merge: true }));
await no("…but not as a number", () => s1.doc("students/s1").set({ name: 12345 }, { merge: true }));
await no("…or a map", () => s1.doc("students/s1").set({ name: { first: "x" } }, { merge: true }));
await no("…or a list", () => s1.doc("students/s1").set({ name: ["x"] }, { merge: true }));
await no("…not even on their first save", () => as("s6", "616@seq.org").doc("students/s6").set({ email: "616@seq.org", name: 1 }));
/* A record with no class on it is the admin's to place, never a teacher's
   to take: whoever stamped it into their class could then read it. */
await no("C can't take a student record that has no class into C's class", () => tC.doc("students/s8").update({ classId: "Y", teachers: YT }));
await no("…nor can A, even into the class the student's roster row names", () => tA.doc("students/s3").update(inX));
await no("a student can't set a class their roster row doesn't name", () => s1.doc("students/s1").set({ classId: "Y", teachers: YT }, { merge: true }));
await no("…or pad the teachers list", () => s1.doc("students/s1").set({ classId: "X", teachers: [A, B, C] }, { merge: true }));
await ok("a student copies their roster row's class", () => s3.doc("students/s3").set({ classId: "X", teachers: XT }, { merge: true }));
await ok("a brand-new student creates their doc with no class", () => as("s5", "606@seq.org").doc("students/s5").set({ email: "606@seq.org" }));
await no("a teacher can't take that new record into their class", () => tC.doc("students/s5").update({ classId: "Y", teachers: YT }));
await ok("…the admin places it", () => admin.doc("students/s5").update({ classId: "Y", teachers: YT }));
await ok("…after which C, on that class, holds it", () => tC.doc("students/s5").update({ classId: "Y", teachers: YT }));

await ok("A moves a student between two classes A teaches (X → Z)", () => tA.doc("students/s1").update({ classId: "Z", teachers: ZT }));
await no("…but not into a class A isn't on", () => tA.doc("students/s1").update({ classId: "Y", teachers: YT }));
await no("C can't move A's student", () => tC.doc("students/s1").update({ classId: "Y", teachers: YT }));
await no("a stamp must match the class's own teachers", () => tA.doc("students/s1").update({ classId: "Z", teachers: [A, C] }));
await no("a teacher may change only the class fields", () => tA.doc("students/s1").update({ classId: "X", teachers: XT, words: {} }));
await ok("A moves them back", () => tA.doc("students/s1").update(inX));
await ok("the admin moves anyone anywhere", () => admin.doc("students/s2").update({ classId: "Y", teachers: YT }));

/* Deleting a student's practice is the admin's alone (the dashboard's Delete
   student). Teachers could never erase practice and still can't; a student
   can't wipe their own record either. */
await no("a teacher on the class can't delete a student's practice", () => tA.doc("students/bulk0").delete());
await no("…nor can their co-teacher", () => tB.doc("students/bulk0").delete());
await no("…nor a teacher who isn't on the class", () => tC.doc("students/bulk0").delete());
await no("a student can't delete their own record", () => s1.doc("students/s1").delete());
await no("…or another student's", () => s1.doc("students/bulk0").delete());
await no("someone who isn't a teacher can't", () => stranger.doc("students/bulk0").delete());
await ok("the admin deletes one", () => admin.doc("students/bulk0").delete());
await check("…and it is gone", admin.doc("students/bulk0").get().then((snap) => { if(snap.exists) throw new Error("still there"); }));
await no("…a teacher's delete of it stays refused after the student is gone", () => tA.doc("students/bulk0").delete());
await ok("the admin deletes a student who has signed in", () => admin.doc("students/s5").delete());
await ok("…and if they sign in again they start a record with nothing", () => as("s5", "606@seq.org").doc("students/s5").set({ email: "606@seq.org" }));
await check("…which holds only that", as("s5", "606@seq.org").doc("students/s5").get().then((snap) => {
  const k = Object.keys(snap.data()).sort().join();
  if(k !== "email") throw new Error("the new record holds " + k);
}));

// ── roster/ ───────────────────────────────────────────────────────────
await ok("B gets a row in X", () => tB.doc("roster/101@seq.org").get());
await no("C can't get a row in X (that's how the import knows)", () => tC.doc("roster/101@seq.org").get());
await ok("C may get a row that doesn't exist", () => tC.doc("roster/999@seq.org").get());
await ok("C may get an unowned legacy row", () => tC.doc("roster/505@seq.org").get());
await ok("B's roster list with array-contains", () => tB.collection("roster").where("teachers", "array-contains", B).get());
await no("an unfiltered roster list is refused", () => tB.collection("roster").get());
await ok("A creates a row in X", () => tA.doc("roster/777@seq.org").set({ name: "New", ...inX }));
await no("A can't create a row in Y", () => tA.doc("roster/778@seq.org").set({ name: "New", classId: "Y", teachers: YT }));
await no("A can't create a row with a made-up teachers list", () => tA.doc("roster/779@seq.org").set({ name: "New", classId: "X", teachers: [A] }));
await no("C can't take X's row into Y", () => tC.doc("roster/101@seq.org").set({ classId: "Y", teachers: YT }, { merge: true }));
await ok("C claims the unowned legacy row", () => tC.doc("roster/505@seq.org").set({ classId: "Y", teachers: YT }, { merge: true }));
await no("C can't delete X's row", () => tC.doc("roster/101@seq.org").delete());
await ok("A deletes a row in X", () => tA.doc("roster/777@seq.org").delete());
await ok("a student reads their own roster row", () => s1.doc("roster/101@seq.org").get());
await no("…nobody else's", () => s1.doc("roster/202@seq.org").get());
await no("…and can't write it", () => s1.doc("roster/101@seq.org").set({ classId: "Y", teachers: YT }, { merge: true }));

/* A CLASS-ONLY ENTRY is a roster doc holding only the class stamp. Every student
   who is in a class keeps one (teacher.js: Remove from roster reduces a row to
   it, self-heal and the admin's setup make a missing one). The import finds out
   a student is in another teacher's class by being refused a get of their row,
   so a student with no row at all looked "new" to any teacher. These pin what
   the entry has to do: be refused to everyone but the class's teachers, and
   not be claimable. The rules cannot see a student who has no entry (a create
   asks only for a stamp), which is why the dashboard never leaves one without. */
await no("a teacher not on the class can't get a class-only entry (so the import skips the student)", () => tA.doc("roster/909@seq.org").get());
await ok("…a teacher on the class can", () => tC.doc("roster/909@seq.org").get());
await no("…and the first teacher can't claim the student by writing a row over it", () => tA.doc("roster/909@seq.org").set({ name: "Nine", id: "909", importedAt: 1, ...inX }));
await no("…nor by merging their class onto it", () => tA.doc("roster/909@seq.org").set({ classId: "X", teachers: XT }, { merge: true }));
await no("…nor by writing the stamp alone", () => tA.doc("roster/909@seq.org").set(inX));
await no("…nor by deleting it", () => tA.doc("roster/909@seq.org").delete());
await no("…nor can that teacher's co-teacher, who is no more on the student's class", () => tB.doc("roster/909@seq.org").set(inX));
await no("a student can't change their own class-only entry", () => s9.doc("roster/909@seq.org").set({ classId: "X", teachers: XT }, { merge: true }));
await ok("a student reads their own class-only entry", () => s9.doc("roster/909@seq.org").get());
await no("…and can't take another class from it", () => s9.doc("students/s9").set({ classId: "X", teachers: XT }, { merge: true }));
await ok("…but copies the class it names, as from any row", () => s9.doc("students/s9").set({ classId: "Y", teachers: YT }, { merge: true }));
// Remove from roster: a teacher on the class replaces the whole row with the stamp alone.
await ok("a teacher on the class reduces a whole row to a class-only entry (a replace, not a merge)", () => tC.doc("roster/202@seq.org").set({ classId: "Y", teachers: YT }));
await check("…and the document holds the stamp and nothing else", admin.doc("roster/202@seq.org").get().then((snap) => {
  const d = snap.data(), k = Object.keys(d).sort().join();
  if(k !== "classId,teachers") throw new Error("it holds " + k);
  if(d.classId !== "Y" || d.teachers.join() !== YT.join()) throw new Error("the stamp is " + JSON.stringify(d));
}));
await no("a teacher can't reduce another teacher's row that way", () => tA.doc("roster/101@seq.org").set({ classId: "Y", teachers: YT }));
await ok("a co-teacher can reduce one in their shared class", () => tB.doc("roster/919@seq.org").set(inX));
// Self-heal and the admin's setup create them.
await ok("a teacher creates a class-only entry for a student in their own class", () => tA.doc("roster/910@seq.org").set(inX));
await no("…but not one stamped for a class they aren't on", () => tA.doc("roster/911@seq.org").set({ classId: "Y", teachers: YT }));
await no("…nor one with a made-up teachers list", () => tA.doc("roster/912@seq.org").set({ classId: "X", teachers: [A] }));
await ok("the admin creates one for any class", () => admin.doc("roster/913@seq.org").set({ classId: "Y", teachers: YT }));
await no("…and once it exists no other teacher can take it, even though they could create a row for a student with none",
  () => tA.doc("roster/913@seq.org").set({ name: "Late", id: "913", ...inX }));
await ok("(for contrast) a teacher can still create a row for an address that has no entry at all", () => tA.doc("roster/914@seq.org").set({ name: "No entry", id: "914", ...inX }));

// ── assignments/ and notes/ ───────────────────────────────────────────
for(const col of ["assignments", "notes"]){
  await ok("co-teacher B reads " + col + " in X", () => tB.doc(col + "/s1").get());
  await no("C can't read " + col + " in X", () => tC.doc(col + "/s1").get());
  await ok("B lists " + col + " with array-contains", () => tB.collection(col).where("teachers", "array-contains", B).get());
  await no("an unfiltered " + col + " list is refused", () => tB.collection(col).get());
  await ok("B writes " + col + " for X's student", () => tB.doc(col + "/s1").set({ updatedAt: 1, ...inX }, { merge: true }));
  await no("C can't write " + col + " for X's student, even stamping Y", () => tC.doc(col + "/s1").set({ classId: "Y", teachers: YT }, { merge: true }));
  await no("A can't create " + col + " stamped for a class A isn't on", () => tA.doc(col + "/fresh").set({ classId: "Y", teachers: YT }));
  await no("A can't take an unowned " + col + " doc of a student in C's class", () => tA.doc(col + "/s7").set({ updatedAt: 2, ...inX }, { merge: true }));
  await ok("…C, on the student's class, can stamp it", () => tC.doc(col + "/s7").set({ updatedAt: 2, classId: "Y", teachers: YT }, { merge: true }));
  await ok("the admin writes any " + col, () => admin.doc(col + "/s2").set({ y: 1 }, { merge: true }));
}
await ok("a student reads their own assignment", () => s1.doc("assignments/s1").get());
await no("a student can't read their own note", () => s1.doc("notes/s1").get());
await no("a student can't write their assignment", () => s1.doc("assignments/s1").set({ lists: ["z"] }, { merge: true }));

/* ── sequences ──────────────────────────────────────────────────────────
   A teacher writes a `plan` (steps, a bar, where to start) on a student's
   assignment, or on their roster row if they haven't signed in. The
   student's browser works out where they are and records only a high-water
   mark, `seq`, on their OWN document. The student must never be able to
   write the plan: that is the rule that keeps "the site moves a student on
   by itself" from meaning "a student moves themselves on". No rule
   changed for any of this; these cases are what says so. */
const PLAN = { steps: [{ ids: ["red-1-say", "red-1-cards"] }, { ids: ["red-2-say"] }], bar: 0.9, at: 0, hold: false, setAt: 1795563000000 };
await ok("a student writes their own high-water mark (seq)", () =>
  s1.doc("students/s1").set({ seq: { at: 1, of: PLAN.setAt, when: 1795563000001 } }, { merge: true }));
await no("…but not another student's", () =>
  s1.doc("students/s2").set({ seq: { at: 1, of: 1, when: 1 } }, { merge: true }));
await no("a student can't write the plan on their own assignment", () =>
  s1.doc("assignments/s1").set({ plan: PLAN }, { merge: true }));
await no("…or replace the assignment with one that has a plan", () =>
  s1.doc("assignments/s1").set({ plan: PLAN, lists: ["red-1-say"], ...inX }));
await no("…or write a plan on their roster row", () =>
  s1.doc("roster/101@seq.org").set({ plan: PLAN }, { merge: true }));
await ok("a teacher on the class writes a plan and the lists of its current step", () =>
  tA.doc("assignments/s1").set({ plan: PLAN, lists: ["red-1-say", "red-1-cards"], updatedAt: 1, ...inX }, { merge: true }));
await ok("…and may move the student on (at) or hold them (hold)", () =>
  tA.doc("assignments/s1").set({ plan: { ...PLAN, at: 1, hold: true, setAt: PLAN.setAt + 1 }, ...inX }, { merge: true }));
await ok("a co-teacher on the class does the same", () =>
  tB.doc("assignments/s1").set({ plan: PLAN, ...inX }, { merge: true }));
await no("a teacher not on the class can't", () =>
  tC.doc("assignments/s1").set({ plan: PLAN, ...inX }, { merge: true }));
await ok("a teacher writes a plan on a roster row for a student who hasn't signed in", () =>
  tA.doc("roster/101@seq.org").set({ plan: PLAN, ...inX }, { merge: true }));
await ok("the student still reads their own assignment, plan and all", () => s1.doc("assignments/s1").get());

/* ── the teacher's "read it right" marks ─────────────────────────────────
   assignments/{uid}.readOk counts a word as solid, so the student must not
   be able to write it, and Undo is a nested field delete in a merge. No
   rule changed for this either. */
const MARK = { "red-1-say|said": 1795563000000 };
await ok("a teacher on the class marks a word read right on an existing assignment", () =>
  tA.doc("assignments/s1").set({ readOk: MARK, ...inX }, { merge: true }));
await ok("a teacher reads an assignment that isn't there yet (the dashboard reads before it writes)", () => tA.doc("assignments/mk1").get());
await ok("…and marks a word on it: an assignment with no lists", () =>
  tA.doc("assignments/mk1").set({ readOk: MARK, ...inX }, { merge: true }));
await ok("a co-teacher adds another mark", () =>
  tB.doc("assignments/s1").set({ readOk: { "red-1-say|was": 1795563000001 }, ...inX }, { merge: true }));
if(deleteField) await ok("…and takes one off (Undo)", () =>
  tB.doc("assignments/s1").set({ readOk: { "red-1-say|was": deleteField() }, ...inX }, { merge: true }));
if(deleteField) await check("…which leaves the other mark", admin.doc("assignments/s1").get().then((snap) => {
  const k = Object.keys(snap.data().readOk).join();
  if(k !== "red-1-say|said") throw new Error("readOk is " + k);
}));
await no("a student can't mark a word on their own assignment", () =>
  s1.doc("assignments/s1").set({ readOk: { "red-1-say|put": 1 } }, { merge: true }));
await no("…or make one for themselves that says so", () =>
  s3.doc("assignments/s3").set({ readOk: MARK, ...inX }));
await no("a teacher not on the class can't mark it", () =>
  tC.doc("assignments/s1").set({ readOk: MARK, ...inX }, { merge: true }));
await no("…even stamping their own class", () =>
  tC.doc("assignments/s1").set({ readOk: MARK, classId: "Y", teachers: YT }, { merge: true }));
await no("…or create one in a class they aren't on", () =>
  tC.doc("assignments/mk2").set({ readOk: MARK, ...inX }));

/* The Assign board saves a whole class in ONE batch. Each write's stamp
   is checked with a get() of the same class doc, which Firestore counts
   once; this is the case that proves a class of thirty saves. */
function thirty(){
  const batch = tA.batch();
  for(let i = 0; i < 30; i++) batch.set(tA.doc("assignments/bulk" + i), { lists: ["x" + Date.now()], ...inX }, { merge: true });
  return batch.commit();
}
await ok("A creates thirty assignments in one batch", thirty);
await ok("…and updates the same thirty in one batch", thirty);
await ok("A imports forty roster rows into X in one batch", () => {
  const batch = tA.batch();
  for(let i = 0; i < 40; i++) batch.set(tA.doc("roster/8" + i + "@seq.org"), { name: "R" + i, ...inX }, { merge: true });
  return batch.commit();
});

// ── changing a class's co-teachers ────────────────────────────────────
await ok("A removes B from X", () => tA.doc("classes/X").update({ teachers: [A] }));
await ok("…and rewrites X's members (roster, student, assignment, note) in one batch", () => {
  const batch = tA.batch();
  const st = { classId: "X", teachers: [A] };
  batch.set(tA.doc("roster/101@seq.org"), st, { merge: true });
  batch.set(tA.doc("students/s1"), st, { merge: true });
  batch.set(tA.doc("assignments/s1"), st, { merge: true });
  batch.set(tA.doc("notes/s1"), st, { merge: true });
  return batch.commit();
});
await no("B is cut off from the student", () => tB.doc("students/s1").get());
await no("…their roster row", () => tB.doc("roster/101@seq.org").get());
await no("…their note", () => tB.doc("notes/s1").get());
await no("…and the class", () => tB.doc("classes/X").get());
await ok("a half-finished rewrite can be finished by anyone on the class", () =>
  tA.doc("roster/303@seq.org").set({ classId: "X", teachers: [A] }, { merge: true }));

await ok("B removes themselves from W", () => tB.doc("classes/W").update({ teachers: [A] }));
await ok("…and may still rewrite W's members to the class's new list", () => {
  const batch = tB.batch();
  const st = { classId: "W", teachers: [A] };
  batch.set(tB.doc("roster/404@seq.org"), st, { merge: true });
  batch.set(tB.doc("students/s4"), st, { merge: true });
  batch.set(tB.doc("assignments/s4"), st, { merge: true });
  return batch.commit();
});
await no("…after which B can't read them", () => tB.doc("students/s4").get());

// ── links/ (linked co-teachers) ───────────────────────────────────────
// A < B < C alphabetically, so "A B" is the pair's one id.
const AB = A + " " + B, AC = A + " " + C;
const ask = (from, t) => ({ teachers: t, from, accepted: false, createdAt: 1 });
await ok("A asks to link with B", () => tA.doc("links/" + AB).set(ask(A, [A, B])));
await no("…a pair has one id: not under any other", () => tA.doc("links/" + B + " " + A).set(ask(A, [A, B])));
await no("…nor with the two addresses unsorted", () => tA.doc("links/" + AC).set(ask(A, [C, A])));
await no("a teacher can't ask on someone else's behalf", () => tA.doc("links/" + AC).set(ask(C, [A, C])));
await no("…or link two other teachers", () => tA.doc("links/" + B + " " + C).set(ask(A, [B, C])));
await no("…or make a link that starts accepted", () => tA.doc("links/" + AC).set({ ...ask(A, [A, C]), accepted: true }));
await no("…or with anyone who isn't a teacher", () => tA.doc("links/" + A + " nobody@seq.org").set(ask(A, [A, "nobody@seq.org"])));
await no("…or with themselves", () => tA.doc("links/" + A + " " + A).set(ask(A, [A, A])));
await no("…or carry extra fields", () => tA.doc("links/" + AC).set({ ...ask(A, [A, C]), classes: ["Y"] }));
await no("someone who isn't a teacher can't ask", () => stranger.doc("links/" + A + " nobody@seq.org").set(ask("nobody@seq.org", [A, "nobody@seq.org"])));
await no("a student can't ask", () => s1.doc("links/101@seq.org " + A).set(ask("101@seq.org", ["101@seq.org", A])));
await ok("A may link with the admin", () => tA.doc("links/" + ADMIN + " " + A).set(ask(A, [ADMIN, A])));
await ok("B lists the links that name them (the dashboard's query)", () => tB.collection("links").where("teachers", "array-contains", B).get());
await no("C can't read A and B's link", () => tC.doc("links/" + AB).get());
await no("…or list every link", () => tC.collection("links").get());
await no("the one who asked can't accept their own ask", () => tA.doc("links/" + AB).update({ accepted: true }));
await no("C can't accept it for B", () => tC.doc("links/" + AB).update({ accepted: true }));
await no("B can't change who is in it while accepting", () => tB.doc("links/" + AB).update({ accepted: true, teachers: [B, C] }));
await ok("B accepts", () => tB.doc("links/" + AB).update({ accepted: true }));
await no("…which still gives A nothing in a class only B teaches", () => tA.doc("classes/Y").get());
await no("C can't end A and B's link", () => tC.doc("links/" + AB).delete());
await ok("either of them can end it", () => tA.doc("links/" + AB).delete());
await ok("the admin can remove any link", () => admin.doc("links/" + ADMIN + " " + A).delete());

/* ── Delete student, as the dashboard sends it: one batch ────────────────
   The student's practice, note, roster row and assignment, and their keys on
   the class's archive map (a nested field delete), all in one commit by the
   admin. Docs are made here so no earlier case is disturbed. */
await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await db.doc("students/del1").set({ email: "d01@seq.org", words: { "a|b": { n: 1, r: 1 } }, ...inX });
  await db.doc("assignments/del1").set({ lists: ["x"], ...inX });
  await db.doc("notes/del1").set({ text: "n", ...inX });
  await db.doc("roster/d01@seq.org").set({ name: "Del One", ...inX });
  await db.doc("classes/D").set({ name: "P8", teachers: XT, archived: { del1: true, "roster:d01@seq.org": false, keep: true } });
  await db.doc("roster/d02@seq.org").set({ name: "Del Two", ...inX });          // a student who never signed in
});
await no("a teacher on the class can't delete the student's whole set", async () => {
  const batch = tA.batch();
  for(const d of ["students/del1", "assignments/del1", "notes/del1", "roster/d01@seq.org"]) batch.delete(tA.doc(d));
  return batch.commit();
});
await check("…and none of it went", (async () => {
  const gone = [];
  for(const d of ["students/del1", "notes/del1"]) if(!(await admin.doc(d).get()).exists) gone.push(d);
  if(gone.length) throw new Error("gone: " + gone.join());
})());
await ok("the admin deletes it all in one batch", async () => {
  const batch = admin.batch();
  for(const d of ["students/del1", "notes/del1", "roster/d01@seq.org", "assignments/del1"]) batch.delete(admin.doc(d));
  if(deleteField) batch.set(admin.doc("classes/D"), { archived: { del1: deleteField(), "roster:d01@seq.org": deleteField() } }, { merge: true });
  return batch.commit();
});
await check("…and every one of those is gone", (async () => {
  const left = [];
  for(const d of ["students/del1", "assignments/del1", "notes/del1", "roster/d01@seq.org"]) if((await admin.doc(d).get()).exists) left.push(d);
  if(left.length) throw new Error("still there: " + left.join());
})());
if(deleteField) await check("…the student's archive keys are gone, another student's stay", admin.doc("classes/D").get().then((snap) => {
  const a = snap.data().archived;
  if(Object.keys(a).sort().join() !== "keep" || a.keep !== true) throw new Error("archived is " + JSON.stringify(a));
  if(snap.data().teachers.join() !== XT.join()) throw new Error("the class's teachers changed");
}));
else console.log("SKIPPED the archive-key delete: firebase/firestore could not be loaded from RULES_TEST_DEPS, so deleting a student's keys on the class's archive map is not covered by this run.");
await ok("the admin deletes a student who never signed in: only a roster row", () => admin.doc("roster/d02@seq.org").delete());
await ok("…and may delete a doc that is already gone (a stale page)", () => admin.doc("notes/del1").delete());

// ── config/class ──────────────────────────────────────────────────────
await ok("the admin reads the old config/class", () => admin.doc("config/class").get());
await no("…which nobody writes any more", () => admin.doc("config/class").set({ periods: [] }));
await no("a teacher can't read config/class", () => tA.doc("config/class").get());

console.log(pass + "/" + total + " rules cases passing");
await env.cleanup();
process.exit(pass === total ? 0 : 1);
