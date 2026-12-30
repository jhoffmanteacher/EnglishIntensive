/* Teacher to student, with the dashboard's own buttons against the real
   rules. After each action: what is stored, what the student's own page
   shows, and who else can read it. */
import { ADMIN, assert, same, until, sleep, person } from "./harness.mjs";
import { TEACHER, CO, OTHER, ANA, BEN, seedTeachers, seedClass, homeLists, playCards, openDashboard, reloadDashboard, view,
  openStudent, tab, createClass, quickAdd, giveGames, noRefusals } from "./flows.mjs";

const stamp = (d) => d && { classId: d.classId, teachers: [...(d.teachers || [])].sort() };
const FOUR = person("teacher.four@seq.org", "Teacher Four");
const CY = person("103003@seq.org", "Cy Park");
/* Press a student page's Save and wait for the page to draw itself again after it: saved, or told why not. Until it
   has, the editor ignores presses (a write is on the wire). */
async function pressSave(c) {
  await c.eval(`document.querySelector("#seqSave").__old = true`);
  await c.click(`#tBody [data-seq="save"]`);
  await c.wait(`!!document.querySelector("#seqSave") && !document.querySelector("#seqSave").__old`, "the page to draw itself again after Save");
}
const NOTE = 'Reads well, freezes when timed. "Sounds it out" – José.';
/* Open Classes → Import roster as this teacher, choose the class and paste the file; resolves once the lookup of every
   address has finished and the preview says what will happen to each. */
async function openImportWith(c, classId, text) {
  await view(c, "groups");
  await c.click("#tImport");
  await c.set("#riClass", classId);
  await c.set("#riPaste", text);
  await c.wait(`!!document.querySelector("#riPreview table") && !/checking…/.test(document.querySelector("#riPreview").textContent)`,
    "the import's lookup of every address");
}
const statusOf = (c, email) => c.eval(`(function(){ var rows = Array.from(document.querySelectorAll("#riPreview tbody tr")).filter(function(tr){
  return tr.children[1].textContent === ${JSON.stringify(email)}; }); return rows.length ? rows[0].lastChild.textContent : null; })()`);

export const loops = [
  {
    name: "teacher to student: add, give games, change, move class, remove",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, CO);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const p3 = await createClass(dash, b, "P3");
      same(stamp(await b.stored(`classes/${p3}`)).teachers, [TEACHER.email], "the new class's teachers");

      await quickAdd(dash, b, "101001", p3);
      await openStudent(dash, `roster:${ANA.email}`);
      await giveGames(dash, ["red-1-cards", "red-2-cards"]);
      await until(async () => { same((await b.stored(`roster/${ANA.email}`)).lists?.slice().sort(), ["red-1-cards", "red-2-cards"], "roster lists"); return true; },
        "games saved for a student who has not signed in");

      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      same(await homeLists(kid), ["red-1-cards", "red-2-cards"], "the student's home page, first sign-in");
      const ana = await b.account(ANA);
      await until(async () => { same(stamp(await b.stored(`students/${ana.uid}`)), { classId: p3, teachers: [TEACHER.email] }, "class stamp"); return true; },
        "the student's record to carry the class");
      const tally = await playCards(kid, "red-1-cards", [true, false]);
      await until(async () => (await b.stored(`students/${ana.uid}`))?.totals?.n === 2, "the practice to be saved");

      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await tab(dash, "data");
      const chips = Object.entries(tally).map(([w, v]) => `${w} ${v.r}/${v.n}`).sort();
      await dash.wait(`document.querySelectorAll("#stuPanel-data .wordchip").length > 0`, "the student's words on the data tab");
      same(await dash.eval(`Array.from(document.querySelectorAll("#stuPanel-data .wordchip")).map(function(el){
        return el.firstChild.textContent + " " + el.querySelector("small").textContent.split(" ")[0]; }).sort()`), chips, "the words and scores on the teacher's data tab");

      await giveGames(dash, ["red-3-cards"]);
      await until(async () => { same((await b.stored(`assignments/${ana.uid}`))?.lists, ["red-3-cards"], "assigned lists"); return true; }, "the change to be saved");
      same(await homeLists(kid), ["red-3-cards"], "the student's home page after the change");

      const p5 = await createClass(dash, b, "P5");
      await dash.set(`#tBody [data-class-for="${ana.uid}"]`, p5);
      for (const path of [`students/${ana.uid}`, `assignments/${ana.uid}`, `roster/${ANA.email}`]) {
        await until(async () => { same(stamp(await b.stored(path)), { classId: p5, teachers: [TEACHER.email] }, path); return true; }, `${path} to move class`);
      }
      same(await homeLists(kid), ["red-3-cards"], "the student's home page after moving class");

      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await tab(dash, "notes");
      await dash.click("#tRosterOut");
      /* The row goes, and a class-only entry (the class stamp, nothing else) stays, so no other teacher's import can
         take the student (loop "a student removed from the roster stays in their class …"). */
      await until(async () => { same(await b.stored(`roster/${ANA.email}`), { classId: p5, teachers: [TEACHER.email] }, "the roster entry left after Remove from roster"); return true; },
        "the roster row to be reduced to the class alone");
      same(await homeLists(kid), ["red-3-cards"], "the student keeps their games after leaving the roster");
      assert((await b.stored(`students/${ana.uid}`)).totals.n === 2, "the practice record was lost");
      noRefusals(dash);
    },
  },
  {
    name: "teacher to student: a note and a co-teacher, and who can read what",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, CO, OTHER);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const p3 = await createClass(dash, b, "P3");
      await quickAdd(dash, b, "101001", p3);
      await quickAdd(dash, b, "102002", p3);

      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      const ana = await b.account(ANA), ben = await b.account(BEN), co = await b.account(CO), other = await b.account(OTHER);
      await until(() => b.stored(`students/${ana.uid}`), "the student's record");

      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await giveGames(dash, ["red-1-cards"]);
      await tab(dash, "notes");
      await dash.set("#tNote", NOTE);
      await dash.click("#tNoteSave");
      await until(async () => { same((await b.stored(`notes/${ana.uid}`))?.text, NOTE, "the note"); return true; }, "the note to be saved");
      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      same(await dash.eval(`document.querySelector("#tNote").value`), NOTE, "the note after a reload");

      const paths = [`students/${ana.uid}`, `assignments/${ana.uid}`, `roster/${ANA.email}`, `notes/${ana.uid}`];
      assert(!(await b.canRead(ana, `notes/${ana.uid}`)), "the student can read the note about them");
      assert(!(await b.canRead(ben, `students/${ana.uid}`)), "a classmate can read the student's record");
      for (const p of paths) {
        assert(!(await b.canRead(co, p)), `a teacher not yet on the class can read ${p}`);
        assert(!(await b.canRead(other, p)), `another teacher can read ${p}`);
      }
      assert(!(await b.canWrite(ana, `assignments/${ana.uid}`, { lists: ["red-10-cards"] })), "a student can change their own games");
      assert(!(await b.canWrite(other, `notes/${ana.uid}`, { text: "x" })), "another teacher can change the note");

      await view(dash, "groups");
      await dash.set(`#tBody [data-co-pick="${p3}"]`, CO.email);
      await until(async () => { for (const p of paths) assert((await b.stored(p)).teachers.includes(CO.email), p); return true; },
        "every record of the student to name the co-teacher");
      for (const p of paths) assert(await b.canRead(co, p), `the co-teacher cannot read ${p}`);
      assert(await b.canList(co, "students", CO.email), "the co-teacher cannot list the class");
      const second = await t.computer("co-teacher");
      await openDashboard(second, CO);
      await openStudent(second, ana.uid);
      same(await second.eval(`document.querySelector("#tNote").value`), NOTE, "the note on the co-teacher's dashboard");
      noRefusals(second);

      await view(dash, "groups");
      await dash.click(`#tBody [data-unco="${p3}|${CO.email}"]`);
      await until(async () => { for (const p of paths) assert(!(await b.stored(p)).teachers.includes(CO.email), p); return true; },
        "the co-teacher to be taken off every record");
      for (const p of paths) assert(!(await b.canRead(co, p)), `a removed co-teacher can still read ${p}`);
      noRefusals(dash);
    },
  },
  {
    name: "teacher to teacher: linked co-teachers share the classes they made, only once accepted",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, CO, OTHER);
      const one = await t.computer("teacher");
      await openDashboard(one, TEACHER);
      const p3 = await createClass(one, b, "P3");
      await quickAdd(one, b, "101001", p3);
      const two = await t.computer("co-teacher");
      await openDashboard(two, CO);
      const p5 = await createClass(two, b, "P5");
      await quickAdd(two, b, "102002", p5);
      const me = await b.account(TEACHER), co = await b.account(CO), other = await b.account(OTHER);
      const id = [TEACHER.email, CO.email].sort().join(" ");

      await view(one, "groups");
      await one.set("#tLinkPick", CO.email);
      await until(async () => { same((await b.stored(`links/${id}`))?.accepted, false, "the ask"); return true; }, "the ask to link to be saved");
      assert(!(await b.canRead(co, `roster/${ANA.email}`)), "an ask alone shares a class");
      assert(!(await b.canRead(me, `roster/${BEN.email}`)), "an ask alone shares the other teacher's class");
      assert(!(await b.canRead(other, `links/${id}`)), "another teacher can read the link");

      await reloadDashboard(two);
      await two.wait(`(function(){ var d = document.querySelector('#tNav [data-view="groups"] .tNavDot'); return !!d && !d.hidden && d.textContent === "1"; })()`,
        "the ask counted on Classes");
      await view(two, "groups");
      await two.click(`#tBody [data-acceptlink="${id}"]`);
      await until(async () => {
        assert((await b.stored(`classes/${p5}`)).teachers.includes(TEACHER.email), "P5's teachers");
        assert((await b.stored(`roster/${BEN.email}`)).teachers.includes(TEACHER.email), "the P5 student's roster row");
        return true;
      }, "accepting to share the accepter's classes");
      same((await b.stored(`links/${id}`)).accepted, true, "the link after accepting");
      assert(await b.canRead(me, `roster/${BEN.email}`), "the linked teacher cannot read the other's student");

      await reloadDashboard(one);
      await until(async () => {
        assert((await b.stored(`classes/${p3}`)).teachers.includes(CO.email), "P3's teachers");
        assert((await b.stored(`roster/${ANA.email}`)).teachers.includes(CO.email), "the P3 student's roster row");
        return true;
      }, "the asker's classes to be shared on their next load");
      assert(await b.canRead(co, `roster/${ANA.email}`), "the linked teacher cannot read the asker's student");
      assert(!(await one.eval(`!!document.querySelector('#tBody [data-unco="${p3}|${CO.email}"]')`)), "a linked co-teacher can be taken off one class");

      /* A class another teacher made and added me to is theirs to share: my link does not pass it on to my partner
         (review M10). A class of mine missing my partner, seeded with an id that sorts after any auto id, shows when
         my load's sharing has run to the end. */
      const three = await t.computer("other teacher");
      await openDashboard(three, OTHER);
      const p8 = await createClass(three, b, "P8");
      await view(three, "groups");
      await three.set(`#tBody [data-co-pick="${p8}"]`, TEACHER.email);
      await until(async () => (await b.stored(`classes/${p8}`)).teachers.includes(TEACHER.email), "the other teacher to add me to their class");
      await b.seed("classes/~mine", { name: "P9", teachers: [TEACHER.email], archived: {}, createdAt: 1, createdBy: TEACHER.email });
      await reloadDashboard(one);
      await until(async () => (await b.stored("classes/~mine")).teachers.includes(CO.email), "a class I made to be shared on my next load");
      await sleep(1500);
      same((await b.stored(`classes/${p8}`)).teachers.slice().sort(), [OTHER.email, TEACHER.email].sort(), "a class another teacher made, after my load");
      assert(!(await b.canRead(co, `classes/${p8}`)), "my linked partner can read a class another teacher made");
      /* Its maker adds my partner by hand, then I take them off: on a class neither of us made, the link locks
         nobody (both of us have a ×), and the removal sticks through my next load. */
      await view(three, "groups");
      await three.set(`#tBody [data-co-pick="${p8}"]`, CO.email);
      await until(async () => (await b.stored(`classes/${p8}`)).teachers.includes(CO.email), "the other teacher to add my partner to their class");
      await reloadDashboard(one);
      await view(one, "groups");
      for (const who of [CO, TEACHER]) {
        assert(await one.eval(`!!document.querySelector('#tBody [data-unco="${p8}|${who.email}"]')`), `the link locks ${who.email} onto a class another teacher made`);
      }
      await one.click(`#tBody [data-unco="${p8}|${CO.email}"]`);
      await until(async () => !(await b.stored(`classes/${p8}`)).teachers.includes(CO.email), "my partner to be taken off the other teacher's class");
      await reloadDashboard(one);
      await sleep(1500);
      same((await b.stored(`classes/${p8}`)).teachers.slice().sort(), [OTHER.email, TEACHER.email].sort(),
        "a partner taken off another teacher's class, after my next load");
      noRefusals(three);

      const p6 = await createClass(one, b, "P6");
      same((await b.stored(`classes/${p6}`)).teachers.slice().sort(), [TEACHER.email, CO.email].sort(), "a new class's teachers while linked");
      for (const p of [`roster/${ANA.email}`, `roster/${BEN.email}`, `classes/${p6}`]) assert(!(await b.canRead(other, p)), `a teacher not linked can read ${p}`);

      await reloadDashboard(two);
      await view(two, "groups");
      await two.click(`#tBody [data-unlink="${id}"]`);
      await until(async () => (await b.stored(`links/${id}`)) === null, "unlinking");
      assert((await b.stored(`classes/${p3}`)).teachers.includes(CO.email), "unlinking took a shared class away");
      await reloadDashboard(one);
      const p7 = await createClass(one, b, "P7");
      same((await b.stored(`classes/${p7}`)).teachers, [TEACHER.email], "a new class's teachers after unlinking");
      noRefusals(one);
      noRefusals(two);
    },
  },
  {
    name: "teacher to student: archive, unarchive and a sequence for several",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const [ana, ben] = await seedClass(b, "p3", [TEACHER], [ANA, BEN], []);
      for (const a of [ana, ben]) await b.seed(`students/${a.uid}`, { email: a.email, name: a.name, classId: "p3", teachers: [TEACHER.email] });
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const row = (a) => `!!document.querySelector('#tBody tr.clickable[data-uid="${a.uid}"]')`;

      await openStudent(dash, ben.uid);
      await tab(dash, "notes");
      await dash.click("#tArchive");
      await until(async () => !!(await b.stored("classes/p3")).archived?.[ben.uid], "the archive to be saved");
      await reloadDashboard(dash);
      await dash.wait(row(ana), "the table");
      assert(!(await dash.eval(row(ben))), "an archived student is still in the table");

      await view(dash, "manage");
      await dash.click(`#tBody [data-section="archived"]`);
      await dash.click(`#tBody [data-unarchive="${ben.uid}"]`);
      await until(async () => !(await b.stored("classes/p3")).archived?.[ben.uid], "the unarchive to be saved");
      await reloadDashboard(dash);
      await dash.wait(row(ben), "the unarchived student to return");

      for (const a of [ana, ben]) await dash.click(`#tBody [data-pick="${a.uid}"]`);
      await dash.click("#stGive");
      /* "Red Words, Lists 1 to 10", written out here from the README rather than read back from the dashboard: Say it
         and Cards, in the Red Words teaching order (Match it, Cards, Say it, Spell it), so Cards first. */
      const steps = Array.from({ length: 10 }, (_, i) => [`red-${i + 1}-cards`, `red-${i + 1}-say`]);
      await dash.wait(`!!document.querySelector('#giveSrc option[value="rm:red"]')`, "the ready-made Red Words sequence");
      await dash.set("#giveSrc", "rm:red");
      await dash.click("#giveGo");
      for (const a of [ana, ben]) {
        const doc = await until(async () => { const d = await b.stored(`assignments/${a.uid}`); return d && d.plan ? d : null; }, `a sequence for ${a.email}`);
        same(doc.plan.steps.map((s) => s.ids.slice()), steps, "the lists in the sequence, in order, each in its teaching order");
        same(doc.lists.slice().sort(), steps[0], "the lists of the first step");
        const kid = await t.computer(a.email);
        await kid.signIn({ ...ANA, sub: a.sub, email: a.email, name: a.name });
        await kid.unlocked();
        /* One way at a time (README "Sequences"): a student who has never practised sees only the first way of the
           first list. The other opens when that one reaches the bar. */
        same(await homeLists(kid), [steps[0][0]], `${a.name}'s home page`);
      }
      noRefusals(dash);
    },
  },
  {
    name: "teacher to student: a record with a name that isn't text still opens the dashboard",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const [ana, ben] = await seedClass(b, "p3", [TEACHER], [ANA, BEN], ["red-1-cards"]);
      /* The student's own browser writes `name`. Seeded past the rules here, as a doc from before they checked it would
         be: a number and a map. Either one threw in the dashboard's sort and stopped it loading (review M7). */
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: 12345, classId: "p3", teachers: [TEACHER.email] });
      await b.seed(`students/${ben.uid}`, { email: BEN.email, name: { first: "Ben" }, classId: "p3", teachers: [TEACHER.email] });
      const dash = await t.computer("teacher");
      try { await openDashboard(dash, TEACHER); }
      catch (e) { throw new Error("the dashboard did not open with these names: " + e.message); }
      await view(dash, "roster");
      for (const a of [ana, ben]) await dash.wait(`!!document.querySelector('#tBody tr.clickable[data-uid="${a.uid}"]')`, `${a.email} in the table`);
      await openStudent(dash, ana.uid);
      same(await dash.eval(`document.querySelector("#stuHead") ? document.querySelector("#stuHead").textContent.indexOf("12345") : -2`), -1,
        "the number in the student's heading (a name that isn't text should read as no name)");
      /* …and the rules no longer let a student write one. */
      assert(!(await b.canWrite(ana, `students/${ana.uid}`, { name: 678 })), "a student can write a name that is a number");
      assert(!(await b.canWrite(ana, `students/${ana.uid}`, { name: { first: "x" } })), "a student can write a name that is a map");
      assert(await b.canWrite(ana, `students/${ana.uid}`, { name: ANA.name }), "a student cannot write their name as text");
      noRefusals(dash);
    },
  },
  {
    name: "teacher to student: Student view looks without writing",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const [ana] = await seedClass(b, "p3", [TEACHER], [ANA], ["red-1-cards"]);
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name, classId: "p3", teachers: [TEACHER.email], totals: { n: 0, r: 0 }, lastSeen: 5 });
      const before = await b.stored(`students/${ana.uid}`);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const me = await b.account(TEACHER);
      await dash.goto(`/index.html?preview=${encodeURIComponent(ana.uid)}`);
      await dash.unlocked();
      await dash.wait(`!!document.querySelector("#sections a[href*='list=red-1-cards']")`, "the student's games in Student view");
      /* Play a game inside Student view: answers are what would be written. */
      await playCards(dash, "red-1-cards", [true, false], {}, `&preview=${encodeURIComponent(ana.uid)}`);
      await sleep(7000);
      same(await b.stored(`students/${ana.uid}`), before, "the student's record after a look");
      same(await b.stored(`students/${me.uid}`), null, "the teacher's own record after a look");
      noRefusals(dash);
    },
  },
  {
    /* README "The test student": the teacher's own students/{uid} IS the test student's record, so what a teacher plays
       on the ordinary home page (to try a game before assigning it) must not reach it. Only "Practice as test student"
       saves; leaving it goes back to saving nothing, and the last round before leaving still lands. */
    name: "teacher to student: teacher view saves nothing; only test-student mode does",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const mine = { classId: "p3", teachers: [TEACHER.email] };
      await b.seed("classes/p3", { name: "P3", teachers: [TEACHER.email] });
      const me = await b.account(TEACHER);
      await b.seed(`assignments/${me.uid}`, { test: true, lists: ["red-1-cards"], updatedAt: 1, ...mine });
      await b.seed(`students/${me.uid}`, { email: TEACHER.email, name: TEACHER.name, totals: { n: 0, r: 0 }, lastSeen: 5 });
      const before = await b.stored(`students/${me.uid}`);
      const c = await t.computer("teacher");
      await c.signIn(TEACHER);
      await c.unlocked();

      // Teacher view: every game is on offer, the line says plays aren't saved, and nothing is.
      await c.wait(`!!document.querySelector(".teacherView")`, "the teacher-view line on the home page");
      assert(/Teacher view/.test(await c.text(".teacherView")) && /Practice as test student/.test(await c.text(".teacherView")),
        "the home page does not say that plays in teacher view are not saved, and how to save them");
      await playCards(c, "red-1-cards", [true, false]);
      await sleep(7000);
      same(await b.stored(`students/${me.uid}`), before, "the test student's record after playing in teacher view");
      assert(await c.eval(`localStorage.getItem("eiStats:${me.uid}") === null`), "teacher view left a copy of the answers on the device");

      // Test-student mode: the same play is saved.
      await c.goto("/index.html?as=test");
      await c.unlocked();
      await c.wait(`!!document.getElementById("ei-testbar")`, "the test student's strip");
      const tally = await playCards(c, "red-1-cards", [true, false]);
      const saved = await until(async () => { const d = await b.stored(`students/${me.uid}`); return d && d.totals && d.totals.n === 2 ? d : null; },
        "the test student's two answers to be saved in test-student mode");
      same(Object.keys(saved.words || {}).map((k) => k.split("|")[1]).sort(), Object.keys(tally).sort(), "the words saved in test-student mode");

      // Back to teacher view: the strip flushes the last round, and what is played after that is not saved.
      await c.eval("window.__old = true");
      await c.click("#ei-testbar button");
      await c.wait(`!window.__old && document.readyState === "complete" && !document.getElementById("ei-testbar")`, "teacher view again");
      await c.unlocked();
      const afterTest = await b.stored(`students/${me.uid}`);
      await playCards(c, "red-1-cards", [false, false, false]);
      await sleep(7000);
      same(await b.stored(`students/${me.uid}`), afterTest, "the test student's record after playing in teacher view again");
      noRefusals(c);
    },
  },
  {
    name: "teacher to student: the test student is added and removed",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      await b.seed("classes/p3", { name: "P3", teachers: [TEACHER.email] });
      const me = await b.account(TEACHER);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      await view(dash, "roster");
      await dash.click("#tTestAdd");
      await until(async () => (await b.stored(`assignments/${me.uid}`))?.test === true, "the test student to be saved");
      await dash.wait(`!!document.querySelector("#tTestOpen")`, "the test student's panel");
      await dash.click("#tTestOpen");
      await dash.eval(`localStorage.setItem("cardComeback:${me.uid}:red-1-cards", JSON.stringify({ words: { you: { n: 2, t: 1 } } }))`);
      await dash.click("#tTestRemove");
      await until(async () => (await b.stored(`assignments/${me.uid}`)) === null, "the test student to be removed");
      await dash.wait(`localStorage.getItem("cardComeback:${me.uid}:red-1-cards") === null`, "the test student's missed words to be forgotten");
      noRefusals(dash);
    },
  },
  {
    /* README "Delete a student": the admin's button, and only the admin's. A student who has signed in (archived, so
       reached through Manage → Archived) and one who never has (a roster row, and the dead `false` an Unarchive
       leaves). Every document about each goes, and their keys on the class's archive map; a classmate's stay. */
    name: "admin to student: Delete removes every document of a student, signed in or not",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const admin = person(ADMIN, "Admin");
      const mine = { classId: "p3", teachers: [ADMIN, TEACHER.email] };
      const ana = await b.account(ANA);
      const ben = `roster:${BEN.email}`, cy = `roster:${CY.email}`;
      await b.seed("classes/p3", { name: "P3", teachers: [ADMIN, TEACHER.email], archived: { [ana.uid]: true, [ben]: false, [cy]: true } });
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name, words: {}, totals: { n: 2, r: 1 }, ...mine });
      await b.seed(`assignments/${ana.uid}`, { lists: ["red-1-cards"], updatedAt: 1, ...mine });
      await b.seed(`notes/${ana.uid}`, { text: NOTE, updatedAt: 1, ...mine });
      await b.seed(`roster/${ANA.email}`, { name: ANA.name, id: "101001", ...mine });
      await b.seed(`roster/${BEN.email}`, { name: BEN.name, id: "102002", lists: ["red-2-cards"], ...mine });
      await b.seed(`roster/${CY.email}`, { name: CY.name, id: "103003", ...mine });

      // Only the admin may delete a student's practice: not a teacher on the class, not the student.
      assert(!(await b.canDelete(await b.account(TEACHER), `students/${ana.uid}`)), "a teacher on the class can delete a student's practice");
      assert(!(await b.canDelete(ana, `students/${ana.uid}`)), "a student can delete their own record");
      assert(!!(await b.stored(`students/${ana.uid}`)), "(the scene) the student's record is gone before the admin deleted it");

      const dash = await t.computer("admin");
      await openDashboard(dash, admin);
      const row = (uid) => `!!document.querySelector('#tBody tr.clickable[data-uid="${uid}"]')`;
      await dash.wait(row(ben), "the roster to show Ben");
      const left = async (paths) => {
        const still = [];
        for (const p of paths) if (await b.stored(p)) still.push(p);
        if (still.length) throw new Error("still stored: " + still.join(", "));
        return true;
      };
      const archived = async () => Object.keys((await b.stored("classes/p3")).archived || {}).sort();

      // Ana is archived: Manage → Archived → Open reaches her page.
      await view(dash, "manage");
      await dash.click(`#tBody [data-section="archived"]`);
      await dash.click(`#tBody [data-open="${ana.uid}"]`);
      await dash.wait(`!!document.querySelector("#stuHead")`, "Ana's page");
      await tab(dash, "notes");
      await dash.click("#tDelete");
      await until(() => left([`students/${ana.uid}`, `notes/${ana.uid}`, `roster/${ANA.email}`, `assignments/${ana.uid}`]),
        "Ana's four documents to go");
      same(await archived(), [ben, cy].sort(), "the class's archive keys after deleting Ana");
      assert(dash.dialogs.some((m) => m.indexOf("Ana Lopez") !== -1), "the question did not name the student");
      await dash.wait(`!document.querySelector("#stuHead")`, "the page to go back to the class list");
      assert(!(await dash.eval(row(ana.uid))), "Ana is still in the list");

      // Ben never signed in: a roster row, and an Unarchive's `false`.
      await openStudent(dash, ben);
      await tab(dash, "notes");
      await dash.click("#tDelete");
      await until(() => left([`roster/${BEN.email}`]), "Ben's roster row to go");
      same(await archived(), [cy], "the class's archive keys after deleting Ben");
      await dash.wait(`!document.querySelector("#stuHead")`, "the page to go back to the class list");
      assert(!(await dash.eval(row(ben))), "Ben is still in the list");
      assert(!!(await b.stored(`roster/${CY.email}`)), "a classmate's roster row went too");
      assert((await b.stored("classes/p3")).archived[cy] === true, "a classmate's archive key went too");
      same((await b.stored("classes/p3")).teachers, [ADMIN, TEACHER.email], "the class's teachers");
      await reloadDashboard(dash);
      assert(!(await dash.eval(row(ben))) && !(await dash.eval(row(ana.uid))), "a deleted student came back on a fresh load");
      noRefusals(dash);

      // Signing in again starts with nothing.
      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      same(await homeLists(kid), [], "the home page of a student who signed in after being deleted");
      const fresh = await until(async () => { const d = await b.stored(`students/${ana.uid}`); return d && d.email === ANA.email ? d : null; },
        "the student's new record");
      assert(!fresh.words || Object.keys(fresh.words).length === 0, "the new record has the old words");
      same(fresh.totals, { n: 0, r: 0 }, "the new record's totals");
      assert(!(await b.stored(`assignments/${ana.uid}`)) && !(await b.stored(`notes/${ana.uid}`)), "an assignment or note came back");

      // A teacher who isn't the admin is not offered it.
      await seedClass(b, "p4", [TEACHER], [BEN], ["red-1-cards"]);
      const tch = await t.computer("teacher");
      await openDashboard(tch, TEACHER);
      await openStudent(tch, `roster:${BEN.email}`);
      await tab(tch, "notes");
      assert(await tch.eval(`!!document.querySelector("#tArchive")`), "(the scene) the teacher's student page did not open");
      assert(!(await tch.eval(`!!document.querySelector("#tDelete")`)), "a teacher who is not the admin is offered Delete student");
      noRefusals(tch);
    },
  },
  {
    /* README "Roster import": removal is one explicit button, and a signed-in student's practice and lists stay. The
       usual setup is the hard case: a sequence given on the roster row before the student ever signed in, so the row
       is still where their lists are read from. */
    name: "teacher to student: Remove from roster keeps a sequence given before they signed in",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const p3 = await createClass(dash, b, "P3");
      await quickAdd(dash, b, "101001", p3);
      await dash.click(`#tBody [data-pick="roster:${ANA.email}"]`);
      await dash.click("#stGive");
      await dash.wait(`!!document.querySelector('#giveSrc option[value="rm:red"]')`, "the ready-made Red Words sequence");
      await dash.set("#giveSrc", "rm:red");
      await dash.click("#giveGo");
      const row = await until(async () => { const r = await b.stored(`roster/${ANA.email}`); return r && r.plan ? r : null; },
        "the sequence to be saved on the roster row");

      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      const first = await homeLists(kid);
      same(first, ["red-1-cards"], "the student's home page, first sign-in");
      const ana = await b.account(ANA);
      await until(async () => (await b.stored(`students/${ana.uid}`))?.classId === p3, "the student's record to carry the class");

      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await tab(dash, "notes");
      await dash.click("#tRosterOut");
      await until(async () => { same(await b.stored(`roster/${ANA.email}`), { classId: p3, teachers: [TEACHER.email] }, "the roster entry left after Remove from roster"); return true; },
        "the roster row to be reduced to the class alone");
      const a = await b.stored(`assignments/${ana.uid}`);
      same(a?.plan ?? null, row.plan, "the sequence moved to the student's assignment, exactly as it was");
      same(stamp(a), { classId: p3, teachers: [TEACHER.email] }, "the assignment's class stamp");
      same(await homeLists(kid), first, "the student's home page after leaving the roster");
      noRefusals(dash);
    },
  },
  {
    /* README "Roster import" → "Every student in a class keeps a roster entry". A signed-in student pressed Remove
       from roster on: their row goes but their class stays, so the entry the row is reduced to is what the import's
       one-student-one-class lookup is refused for. Without it another teacher importing the ID saw "new", wrote a
       row in their own class, and on the student's next sign-in the class was copied onto them: they left their
       teacher's class without a word. */
    name: "teacher to teacher: a student removed from the roster stays in their class when another teacher imports their ID",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, OTHER);
      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      const p3 = await createClass(dash, b, "P3");
      await quickAdd(dash, b, "101001", p3);
      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      const ana = await b.account(ANA), other = await b.account(OTHER);
      const mine = { classId: p3, teachers: [TEACHER.email] };
      await until(async () => { same(stamp(await b.stored(`students/${ana.uid}`)), mine, "class stamp"); return true; }, "the student's record to carry the class");

      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await tab(dash, "notes");
      await dash.click("#tRosterOut");
      await until(async () => { same(await b.stored(`roster/${ANA.email}`), mine, "the roster entry left after Remove from roster"); return true; },
        "the roster row to be reduced to the class alone");
      await reloadDashboard(dash);
      await openStudent(dash, ana.uid);
      await tab(dash, "notes");
      assert(await dash.eval(`!!document.querySelector("#tArchive")`), "(the scene) the student's page did not open");
      assert(!(await dash.eval(`!!document.querySelector("#tRosterOut") || /Roster row/.test(document.querySelector("#tBody").textContent)`)),
        "a student who is in the class but off the roster is shown a Roster row and offered Remove from roster again");

      // Another teacher, with a class of their own, imports a file with her ID in it (and a new student's).
      const second = await t.computer("other teacher");
      await openDashboard(second, OTHER);
      const p7 = await createClass(second, b, "P7");
      await openImportWith(second, p7, "Student ID,Name\n101001,Ana Lopez\n102002,Ben Tran");
      same(await statusOf(second, ANA.email), "in another class — skipped", "what the import says about a student who was removed from the roster");
      same(await statusOf(second, BEN.email), "new", "what the import says about a student nobody has");
      same(await second.text("#riGo"), "Import 1 student", "the import button");
      await second.click("#riGo");
      await until(() => b.stored(`roster/${BEN.email}`), "the new student's row to be written");
      await second.wait(`/already in another class/.test((document.querySelector("#tQuickNote") || {}).textContent || "")`,
        "the import to say a student was left out because they are in another class");
      same(await b.stored(`roster/${ANA.email}`), mine, "the removed student's entry after another teacher's import");
      assert(!(await b.canRead(other, `roster/${ANA.email}`)), "the other teacher can read the student's roster entry");
      assert(!(await b.canRead(other, `students/${ana.uid}`)), "the other teacher can read the student's record");

      // She signs in again: still in her teacher's class, and the other teacher still can't see her.
      await kid.goto("/index.html");
      await kid.unlocked();
      await sleep(1500);
      same(stamp(await b.stored(`students/${ana.uid}`)), mine, "the student's class after signing in again");
      assert(!(await b.canRead(other, `students/${ana.uid}`)), "the other teacher can read the student's record after she signed in again");
      await reloadDashboard(dash);
      await dash.wait(`!!document.querySelector('#tBody tr.clickable[data-uid="${ana.uid}"]')`, "the student to still be in the first teacher's class");
      noRefusals(dash);
      noRefusals(second);
    },
  },
  {
    /* The same hole from the other side: a student who is in a class and has no roster row at all (a class the
       admin's setup made, or a row removed before this existed). The dashboard's own upkeep gives them an entry on
       the next load, once, and only where there is none. */
    name: "teacher to teacher: a student in a class with no roster row gets a class-only entry, and another teacher's import skips them",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, OTHER, CO);
      await b.seed("classes/p3", { name: "P3", teachers: [TEACHER.email] });
      await b.seed("classes/py", { name: "PY", teachers: [CO.email] });
      const ana = await b.account(ANA), ben = await b.account(BEN), cy = await b.account(CY);
      const mine = { classId: "p3", teachers: [TEACHER.email] };
      // Ana: in P3 by her own record and assignment, no row. Ben: a whole row, which must stay as it is.
      // Cy: his record says P3 but his row is in CO's class, which this teacher can't read: a write there is refused.
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name, ...mine });
      await b.seed(`assignments/${ana.uid}`, { lists: ["red-1-cards"], updatedAt: 1, ...mine });
      await b.seed(`students/${ben.uid}`, { email: BEN.email, name: BEN.name, ...mine });
      await b.seed(`roster/${BEN.email}`, { name: BEN.name, id: "102002", importedAt: 1, ...mine });
      await b.seed(`students/${cy.uid}`, { email: CY.email, name: CY.name, ...mine });
      await b.seed(`roster/${CY.email}`, { name: CY.name, id: "103003", importedAt: 1, classId: "py", teachers: [CO.email] });
      const benBefore = await b.stored(`roster/${BEN.email}`), cyBefore = await b.stored(`roster/${CY.email}`);

      const dash = await t.computer("teacher");
      await openDashboard(dash, TEACHER);
      await until(async () => { same(await b.stored(`roster/${ANA.email}`), mine, "the roster entry made for a student with none"); return true; },
        "a class-only entry for a student in a class with no row (and the batch it is in, past a row this teacher cannot read)");
      assert(!dash.log.some((l) => /Class upkeep didn't finish/.test(l)), "the dashboard's upkeep was refused: " + dash.log.find((l) => /Class upkeep/.test(l)));
      same(await b.stored(`roster/${BEN.email}`), benBefore, "a student who already has a row, after the load");
      same(await b.stored(`roster/${CY.email}`), cyBefore, "a row in another teacher's class, after the load");
      // A second load changes nothing (and so cannot undo a co-teacher's later change to the row).
      await reloadDashboard(dash);
      await sleep(1500);
      same(await b.stored(`roster/${ANA.email}`), mine, "the entry after a second load");

      const second = await t.computer("other teacher");
      await openDashboard(second, OTHER);
      const p7 = await createClass(second, b, "P7");
      await openImportWith(second, p7, "Student ID,Name\n101001,Ana Lopez");
      same(await statusOf(second, ANA.email), "in another class — skipped", "what the import says about a student in a class with no imported row");
      assert(await second.eval(`document.querySelector("#riGo").disabled`), "the import offers to take a student who is in another teacher's class");
      noRefusals(dash);
      noRefusals(second);
    },
  },
  {
    /* The admin's setup places a student who has no class (a "No class yet" class is made when it has to be); that
       student keeps a class-only entry too. */
    name: "admin to student: the migration gives a student it places a class-only entry",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER);
      const ana = await b.account(ANA);
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name });
      const admin = person(ADMIN, "Admin");
      const dash = await t.computer("admin");
      await openDashboard(dash, admin);
      const entry = await until(async () => {
        const r = await b.stored(`roster/${ANA.email}`);
        return r && r.classId ? r : null;
      }, "the migration's class-only entry for a student it placed");
      const placed = await b.stored(`students/${ana.uid}`);
      same(entry, { classId: placed.classId, teachers: placed.teachers }, "the migration's class-only entry beside the student's own class");
      same(placed.teachers, [ADMIN], "the class the migration made");
      const other = await t.computer("teacher");
      await openDashboard(other, TEACHER);
      const p7 = await createClass(other, b, "P7");
      await openImportWith(other, p7, "Student ID,Name\n101001,Ana Lopez");
      same(await statusOf(other, ANA.email), "in another class — skipped", "what the import says about a student the migration placed");
      noRefusals(dash);
    },
  },
  {
    /* Two teachers on one class, each with the dashboard open. The second page was loaded before the first teacher
       saved; whatever it saves must not put back what the first teacher replaced (README "Sequences", "Writing it";
       "Classes, teachers and the admin"). */
    name: "teacher to teacher: a page loaded earlier does not undo a co-teacher's save",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, CO, OTHER, FOUR);
      const both = [TEACHER.email, CO.email];
      const [ana] = await seedClass(b, "p3", [TEACHER, CO], [ANA], []);
      const red = { steps: [{ ids: ["red-1-cards", "red-1-say"] }, { ids: ["red-2-cards", "red-2-say"] }], bar: 0.9, at: 0, hold: false, setAt: 1 };
      const other = { steps: [{ ids: ["initial-blends"] }, { ids: ["final-blends"] }], bar: 0.9, at: 0, hold: false, setAt: 1 };
      await b.seed(`assignments/${ana.uid}`, { lists: ["red-1-cards", "initial-blends"], plan: red, plan2: other, updatedAt: 1, classId: "p3", teachers: both });
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name, classId: "p3", teachers: both });
      const stored = () => b.stored(`assignments/${ana.uid}`);
      const one = await t.computer("teacher");
      await openDashboard(one, TEACHER);
      const two = await t.computer("co-teacher");
      await openDashboard(two, CO);
      await openStudent(one, ana.uid);
      await openStudent(two, ana.uid);

      // One saves Red Words. The other page, loaded before that, saves Other lists.
      await one.click(`#tBody [data-which="0"] [data-seq="bar-"]`);
      await pressSave(one);
      const mine = await until(async () => { const d = await stored(); return d.plan.setAt !== 1 ? d.plan : null; }, "the first teacher's Red Words to be saved");
      await two.click(`#tBody [data-which="1"] [data-seq="bar-"]`);
      await pressSave(two);
      const theirs = await until(async () => { const d = await stored(); return d.plan2.setAt !== 1 ? d.plan2 : null; }, "the co-teacher's Other lists to be saved");
      same((await stored()).plan, mine, "Red Words after the co-teacher's save from a page loaded earlier");

      // The first page, now behind in its turn, saves Red Words again: Other lists stays the co-teacher's.
      await one.click(`#tBody [data-which="0"] [data-seq="bar-"]`);
      await pressSave(one);
      const mine2 = await until(async () => { const d = await stored(); return d.plan.setAt !== mine.setAt ? d.plan : null; }, "the first teacher's second save");
      same((await stored()).plan2, theirs, "Other lists after a save from a page that had the old one");

      // The second page changes Red Words from the version it last read: nothing is written over the newer one unseen …
      await two.click(`#tBody [data-which="0"] [data-seq="bar+"]`);
      await pressSave(two);
      await two.wait(`/^Not saved\\. Another teacher changed Ana Lopez’s Red Words/.test(document.querySelector("#seqNote").textContent)`,
        "the page to say another teacher changed Red Words");
      same((await stored()).plan, mine2, "Red Words after a save that would have written over a newer one");
      // … until Save is pressed again, which replaces it on purpose.
      await pressSave(two);
      await until(async () => (await stored()).plan.setAt !== mine2.setAt, "the second Save to replace it");
      same((await stored()).plan2, theirs, "Other lists after that");

      // A co-teacher added on one page; the other page, loaded before, adds another. Neither is dropped.
      await view(one, "groups");
      await one.set(`#tBody [data-co-pick="p3"]`, OTHER.email);
      await until(async () => (await b.stored("classes/p3")).teachers.includes(OTHER.email), "the first co-teacher to be added");
      await view(two, "groups");
      await two.set(`#tBody [data-co-pick="p3"]`, FOUR.email);
      await until(async () => (await b.stored("classes/p3")).teachers.includes(FOUR.email), "the second co-teacher to be added");
      const all = [...both, OTHER.email, FOUR.email].sort();
      same([...(await b.stored("classes/p3")).teachers].sort(), all, "the class's teachers after a co-teacher was added from a page loaded earlier");
      await until(async () => { same(stamp(await stored()).teachers, all, "the student's copy of the class's teachers"); return true; },
        "the student's documents to name all four");
      noRefusals(one);
      noRefusals(two);
    },
  },
  {
    /* A student who has arrived in this teacher's class from one they can't see: their own record and roster row
       name the new class, but their assignment still carries the old class's teachers. The rules let this teacher
       write that assignment (their record names them) and not read it, and the dashboard reads before it writes
       (README "Read again before writing"): a refused read must not stop the write that brings it into the class. */
    name: "teacher to student: a student who arrived from another teacher's class can be given a sequence",
    async run(t) {
      const b = t.backend;
      await seedTeachers(b, TEACHER, CO);
      await b.seed("classes/px", { name: "PX", teachers: [TEACHER.email] });
      await b.seed("classes/py", { name: "PY", teachers: [CO.email] });
      const ana = await b.account(ANA);
      const old = { steps: [{ ids: ["red-9-cards", "red-9-say"] }], bar: 0.9, at: 0, hold: false, setAt: 1 };
      await b.seed(`assignments/${ana.uid}`, { lists: ["red-9-cards"], plan: old, updatedAt: 1, classId: "px", teachers: [TEACHER.email] });
      await b.seed(`roster/${ANA.email}`, { name: ANA.name, id: "101001", classId: "py", teachers: [CO.email] });
      await b.seed(`students/${ana.uid}`, { email: ANA.email, name: ANA.name, classId: "py", teachers: [CO.email] });
      const co = await b.account(CO);
      assert(!(await b.canRead(co, `assignments/${ana.uid}`)), "(the scene) the new teacher can read the old class's assignment");

      const dash = await t.computer("co-teacher");
      await openDashboard(dash, CO);
      await view(dash, "roster");
      await dash.click(`#tBody [data-pick="${ana.uid}"]`);
      await dash.click("#stGive");
      await dash.wait(`!!document.querySelector('#giveSrc option[value="rm:red"]')`, "the ready-made Red Words sequence");
      await dash.set("#giveSrc", "rm:red");
      await dash.click("#giveGo");
      const a = await until(async () => { const d = await b.stored(`assignments/${ana.uid}`); return d && d.plan && d.plan.setAt !== 1 ? d : null; },
        "the sequence to be given to a student who arrived from another class");
      same(stamp(a), { classId: "py", teachers: [CO.email] }, "the assignment's class stamp after the give");
      same(a.plan.steps.length, 10, "the lists in the sequence given");
      const kid = await t.computer("student");
      await kid.signIn(ANA);
      await kid.unlocked();
      same(await homeLists(kid), ["red-1-cards"], "the student's home page after the give");
      noRefusals(dash);
    },
  },
];
