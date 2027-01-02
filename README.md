# English Intensive

Plain static HTML/JS activities for practicing reading in English.
No build step, no dependencies (one exception, in a teacher-only page:
`vendor/onnxruntime-web/`, see "The sound check"). The audience is **9th–10th graders in
reading intervention** — older students practising skills usually taught
younger, so every visual and line of copy stays age-respectful:
arcade/neon fictions, no grade labels, no elementary-coded imagery or
phrasing ("Multisyllable Words", not "Big Words"). Visible text says
"activity" or "practice", never "game" or "play" (owner's decision,
2026-12-30). File names, ids and code keep `game` because links and saved data
depend on them.

Serve it over HTTPS (GitHub Pages) or `http://localhost`, **not** off disk.
Chrome's speech recognition and microphone both require a secure context,
so the games will not listen from a `file://` URL.

```bash
python3 -m http.server 8000
```

## The overview page

`overview.html` is this site described for a **reading teacher** rather than
an editor: what students practise, what each mode asks, what the dashboard
reports, and what the site deliberately does not do. It is served from the
repo like every other page —

    https://jhoffmanteacher.github.io/EnglishIntensive/overview.html

— and that is the link to hand somebody.

Not one of the games: no `auth.js` (the reader has no account and shouldn't
need one) and no JavaScript, which its CSP states outright
(`script-src 'none'`). The body face is the self-hosted Atkinson
Hyperlegible that `site.css` serves.

**The file is the published page.** There is no second copy, so the committed
version and the one a teacher reads are the same by construction. That is
why it lives here: publishing elsewhere and keeping it in step by hand is
what fails.

The masthead carries an **Updated &lt;date&gt;** stamp, and moving it is part
of changing the page: a summary of a moving target is worth only as much as
the reader's ability to tell how old it is.

Anything a teacher would notice — a new mode or family, a changed rule about
how rounds are drawn or what unlocks, a claim about what a number means —
goes in the same commit as the code. `CLAUDE.md` says the same.

The two documents divide by audience only: this one explains why the code
is shaped as it is; that one explains what the site does to a reader who
will never open it.

## Accounts

Every page is behind a Google sign-in wall (`auth.js`), restricted to
**@seq.org** accounts. Sign-in is what makes per-student tracking and
per-student list assignment possible, so there is no guest mode.

Set the project up once with **`SETUP-FIREBASE.md`** — until
`firebase-config.js` has real values, every page shows a "sign-in isn't set
up yet" panel instead of the games.

The wall's logo (a book-open icon on the sign-in card, a triangle-alert on the
"Can't reach Google" card) is an inline Lucide SVG inside `auth.js`, not a call
to `EIIcons`: `auth.js` is on every page, and some pages don't load `icons.js`,
so the wall must not depend on script order. Size and colour are `.ei-wall-logo`
in `site.css` (`currentColor`, so it follows the card).

The @seq.org restriction, the teacher-account check and the wall itself
are client-side and bypassable from DevTools. `firestore.rules` is the half
that actually enforces any of it — see the header of that file, and
re-publish it in the Firebase console whenever it changes. Nothing else
deploys it.

### Classes, teachers and the admin

There is **one admin**, `jhoffman@seq.org`, named twice: `ADMIN_EMAILS` in
`firebase-config.js` (the dashboard's half) and `isAdmin()` in
`firestore.rules` (the half that's enforced). Every other teacher is a
`teachers/{email}` document the admin adds on the dashboard (Manage →
Teachers) — no teacher address is hard-coded anywhere else. `auth.js` reads
that one document at sign-in, before `EIAuth.ready()` resolves, so
`EIAuth.isTeacher()` stays a plain synchronous call; any failure reads as
"not a teacher", which at worst costs a teacher their dashboard for one
load. But "couldn't check" is not "no": when the read fails (or there is no
database to ask) `EIAuth.teacherUnknown()` is true, and the dashboard shows
*Couldn't load the class* instead of *Not this account*, which used to send a
teacher off to switch accounts over a network drop. A refusal from the rules
is a real no. Student pages ask only `isTeacher()`. `EIAuth.isAdmin()` is the
config check alone.

**A class replaced the period.** A class (`classes/{classId}`, auto id) is
`{name, teachers: [emails], archived, createdAt, createdBy}` — "P3
Intensive", taught by one or more teachers. Every student is in exactly one
class. Any teacher on a class can rename it, add or remove co-teachers
(picked from the approved `teachers/` list, which any teacher may read for
the names), archive its students, and delete it once it's empty; the rules
refuse a class with zero teachers. Only the admin adds or removes teachers
on the **site**. A teacher sees only the students in classes they teach;
the admin sees every class.

**The copy is the trick.** Every document about a student —
`roster/{email}`, `students/{uid}`, `assignments/{uid}`, `notes/{uid}` —
carries the student's `classId` **and a copy of that class's `teachers`
array**. Firestore rules are not filters: a teacher's list query is allowed
only when the rule can be proven from the query, and `me() in
resource.data.teachers` is provable from `where('teachers',
'array-contains', me)` — the where clause on every teacher-side query in
`teacher.js` (`mine()`). The admin's queries have none. A teacher's write
must stamp a class's *own* teachers array (one `get()` of that class doc —
the same doc for a whole class's batch, which Firestore counts once) with
them in it; an update must also be to a doc that already names them or
belongs to a class they teach. `withStamp()`/`stampFor()` add the stamp to
every write.

**A record with no class is the admin's to place.** A student who signs in
before any import has a `students/{uid}` with no `teachers`. The way a
teacher claims such a student is the import: a roster row, which the
student's own next sign-in copies, behind the one-student-one-class probe.
Until December 2026 any teacher with the student's uid could also stamp the
record itself into their class, at once and silently, even for a student
already on another teacher's roster. Now only the admin moves a doc that has
no class (the admin's migration puts those students in *No class yet*). An
unowned roster row (legacy, from before classes) is the one exception: the
import may still claim it, as below. The cost: an assignment or note with no
owner falls through to the rules' per-student `get()` of the student's doc,
so a teacher's batch over many of them could hit the 20-get limit. Only the
admin writes those, and the admin's next load stamps them.

What a **create** of an assignment or note does *not* check is that the
student is in the stamped class: that takes a `get()` of each student's own
doc, Firestore allows 20 per batch, and giving a class of thirty its lists is
one batch of mostly creates. So a teacher who knew the uid of a student with
no assignment yet (a co-teacher since removed from the class, say) could make
one in their own class, with any lists or sequence. It reads nothing of the
student's, but the student would practice what it says, and their own
teacher's dashboard can't see it; it is gone the next time that teacher
saves anything for the student. Teachers are admin-approved, so it is left
open on purpose. `tools/rules-test.mjs` pins all of this.

**A student's own fields are read as text.** The student's browser writes
`name`, `email` and `photo` on their own record, so a student with the
console could write a number or a map there. The dashboard sorts and prints
every name, and one such name used to stop it loading for every teacher of
the class (review M7, December 2026). The rules now take only text or null
for `name` (`email` was already pinned to the sign-in address), and
`loadAll()` reads all three through `asText()` anyway, for a record written
before the rule.

When a class's co-teachers change, `setClassTeachers()` writes the class doc
and then rewrites the copy on every member's docs (`restampBody()`, batches
of ≤400). It reads the class doc again first and makes this page's change
(who it added, who it took off) to the list stored *now*
(`teachersAfter()`): a dashboard left open since before someone else added
a co-teacher would otherwise write its old list back and drop them. A
class deleted since is not made again. A removed co-teacher loses access as soon as their address is
gone from the copies. If that rewrite is cut off, **self-heal** finishes it:
on every dashboard load `healBody()` compares each visible member doc with
its class and rewrites any whose `classId` or `teachers` differ (a
student's class is read from their roster row first — the record — then
their own doc, then their assignment). A student in a class with no roster
doc at all is given a class-only entry here too (see *Every student in a
class keeps a roster entry*, below). A teacher can remove themselves; the
rules let someone who *was* on a doc restamp it to the same class's current
list, never move it elsewhere.

**Two teachers can each have a *Period 3*.** The admin can place a student
in every class (`placeableClasses()`), so the admin's menus hold them all.
The class menus and the import's *Class* column therefore name the teachers
of a class the account does not teach, or of one whose name matches another
in the same list, ignoring case: *Period 3 (Bea T)*, or *Period 3 (you)* for
your own (`classLabel()`). Two of your own with one name (you made one, a
co-teacher added you to theirs) name who made the other: *Period 5 (Cal T)*
beside *Period 5 (you)*, which the class chips and the class cards show too
(`shownName()`), and an import by period picks the one you made. A teacher
with no look-alikes sees plain names.
*Add by student ID* lists your own classes first with the first one picked;
an admin who teaches none gets *a new class* picked. *Create class*, *Rename*
and an import into *a new class…* refuse a name only when a class *you teach*
has it (`haveClassCalled()`), and the import writes nothing. An import by
period reuses that class instead. A new class that an import made before its
rows failed to write is reused by the next press in the same dialog
(`importMade`).

**Linked co-teachers** share the classes each of them *made*, not one at a
time. A link is
`links/{"<a> <b>"}` — the two addresses sorted and joined by a space, so a
pair has exactly one doc — `{teachers: [a, b], from, accepted, createdAt}`.
One teacher asks (Classes → *Linked co-teachers*), only the other can
accept (the rules let them flip `accepted` and nothing else), and either
can end it. **A link grants nothing in `firestore.rules`**: no other rule
reads `links/`. Each dashboard acts on an accepted link with the ordinary
class rules: the last step of `maintain()` (`shareWithLinked()`) runs
`shareBody()` — the classes this teacher *made* (`createdBy`) and is still
*on* that are missing a partner — and `setClassTeachers()` adds them, and
`createClass()` starts a class with the partners on it. So a teacher only
ever shares classes they made and are on: accepting shares the accepter's
at once, and the asker's are shared the next time they open the dashboard.
The admin's own classes (the migration's included: the admin made them)
are shared, never every class the admin can see.

*Made*, not just *on* (review M10, December 2026, Jonathan's call): before,
if A and B were linked and C added A to C's class, A's dashboard added B
too, and put B back on every load after C took B off. A class someone else
made is theirs to share; to share one with a partner, add them by hand,
and it stays. A class whose maker has left it is not passed on either.
`createdBy` is set to the maker on create and can't change afterwards
(`firestore.rules`), so one teacher can't steer another's dashboard into
sharing a class it never made; it grants nothing in the rules either way.
All classes have it: it came in with classes.

A partner the admin has removed from the site is ignored (and removing a
teacher deletes their links). While linked, on a class either of them made,
neither can take the other (or themselves) off it (no ×): the next load
would only put them back. On a class another teacher made, the × is there.
The lock is a page's best guess, since a teacher can read only their own
links: it also locks the maker, whom nothing would put back, and it can't
see the maker's *other* partners, so taking one of those off a partner's
class shows a × and is undone by the maker's next load. A class shared
before this change keeps its teachers; its maker can now take the extra
partner off, and that sticks. Unlinking deletes the doc and changes no
class. The Classes nav item counts unanswered asks.

**Membership starts at the roster row.** An import writes each row with the
chosen class's stamp; `store.js` copies the row's `classId`/`teachers` onto
the student's own doc on their next sign-in (`classToCopy()` — the one
change the rules let a student make to those fields), and from then on the
class's list queries find them. The import asks which class: by default it
matches the file's period column to a class name of the teacher's ("3" ↔
*3*, *Period 3*, *P3*, *P3 Intensive*), creating *Period 3* if nothing
matches. Only classes the importer **teaches** are matched, *No class yet*
included: matching every class the admin can place into took the first
*Period 3* of any teacher (`importTargets()`'s `mine`; choosing another
teacher's class in the menu still works for the admin). When several of them
match, the one the student is **already in** wins, so importing period 3
does not empty *P3 Support* into *P3 Intensive*; the order of the steps does
not change (an exact *1A* class before *Period 1*). Or it puts everyone in one chosen class, or in a new one. With the
default, a row with no period stays in the class it is already in when that
is one the importer can place into, and otherwise goes to *No class yet*. (A file with
no period column used to move a whole class out of its real one, and away
from a co-teacher.) One student, one class: the import first `get()`s every address
not already on the teacher's roster, and the rules answer a get of a row in
somebody else's class with *permission-denied* — that refusal is the
answer. Those rows are skipped and reported ("already in another class —
ask a teacher on that class or the admin to move them"), never written; a
refusal at write time (a race) re-checks and retries once so one row can't
sink the batch. `importPlan()`, `classifyProbe()` and `importTargets()` are
the pure half.

**Every student in a class keeps a roster entry** (December 2026, Jonathan's
call). That `get()` can only warn about a student who has a roster doc to
refuse, and the rules cannot see a student who has none: a teacher not on
the class would read "no document" and treat them as new, and the student's
next sign-in would move them out of the first teacher's class with no word.
So a student in a class who has no imported row still has a **class-only
entry**: `roster/{email}` holding only `{classId, teachers}`, the stamp and
nothing else. To the import it is a row in somebody else's class, so it is
refused and reported like any other. `isClassOnly()` / `isImported()` in
`teacher.js` tell the two apart (no `id`, `name`, `importedAt`, `lists`,
`plan` or `plan2`; an old move's name-only row still counts as imported). The
dashboard shows no Roster-row panel or Remove button for one, counts it in no
"on roster" number, and does not list it as a pending student; `store.js`
reads it exactly as it reads a row that has only a class (`classToCopy()`
takes the stamp; `effectiveLists` and `effectivePlans` find nothing in it).
Three things make one:

- **Remove from roster** on a signed-in student reduces the row to the entry
  (`rosterOutBody()`: a non-merge `set`, so the rest of the row goes and the
  stamp stays; `commitWrites` has a `replace: true` flag for it). A pending
  student's row is still deleted whole, since the row is all of them, and so
  is one with no class to keep or whose class can't be read.
- **Self-heal and the migration** make a missing one (`keepEntry()` in
  `healBody`, `canKeepEntry()` in `migrationBody`) for a placed student whose
  email has no roster doc at all. They only ever *create*: a set-merge of the
  stamp, flagged `create: true`. `maintain()` runs those writes through
  `confirmCreates()` first, which reads each roster doc again and drops the
  write if it now exists (a co-teacher may have just written it), reads the
  class doc again and restamps from *its* `teachers` (dropping the write if
  this teacher is no longer on the class), and drops it if the doc can't be
  read at all, because a row in a class this teacher is not on would refuse
  the whole batch. A read that fails rejects the pass: nothing is written
  and the next load tries again. Creates are skipped when the roster wasn't
  readable on this load (`raw.rosterReadable`) or the address is empty or has
  a `/`. Because the pass only fills a gap and re-reads first, it can't
  fight a co-teacher's write or loop.

`firestore.rules` needed no change for any of this: a teacher on the class
may already create and replace a row, and one who isn't may not read,
change or delete it. `tools/rules-test.mjs` pins that a second teacher can't
claim a student who has a class-only entry (read, claim, merge, stamp-only
write and delete are all refused), what the student and the admin may do
with one, and the contrast case the entry exists for.

Self-heal masks a single fault at the loop level: Remove that deletes the
row is repaired by the next load's heal, and a migration that forgets the
entry is repaired by the load after. So the planted mistakes combine each of
those with heal's create line (`roster-out-deletes-row`,
`migration-skips-entry`), and `tests.html` pins the single piece.

**Moving** a student is the *Class* box on their page or the *Who's in which
class* table: a teacher can move between classes they teach; the admin,
anywhere. `moveBody()` set-merges the new stamp onto the roster row (making a
class-only entry, with no name, when the student had none), the
student's doc (a teacher may change exactly those two fields on it), the
assignment and the note — the last two written even when missing.
**Removing a site teacher** (admin) deletes their `teachers/` doc — that
alone ends their access — then takes them off every class; it is refused
while they are the only teacher on a class.

**The admin's migration** runs on every admin load and is a no-op once done
(`migrationBody()`, pinned in `tests.html`): each distinct old period (the
assignment's, else the roster row's — the old precedence) becomes a class
`{name: <period>, teachers: [admin]}`, reusing a class of that name if the
admin teaches one (another teacher's *3* or *No class yet* is theirs, and an
unplaced student must not land in it); every doc without a `classId` gets its
student's class and its `period` field deleted; students with no period go to
a class called *No class yet*; and when there are no classes at all, every period named in the
old `config/class` becomes a class too, even an empty one. The admin then
redistributes by adding co-teachers or moving students. A student the
migration places, who has no roster doc, also gets a class-only entry (above),
so the import warns about them from the first day.

Why the per-student `get()` is only a fallback: Firestore allows about ten
`get()`s per request, and giving a sequence to a class (like the roster import)
saves a whole class in one batch.
Checking each student's own doc on every write failed at the tenth in the
emulator; checking the one class doc does not.

`tools/rules-test.mjs` runs `firestore.rules` in the Firestore emulator
against all of this — co-teachers, removal cutting a teacher off, a student
unable to pick a class their roster row doesn't name, whole-class batches
(see its header for how to run it; it needs Java and two npm packages kept
out of the repo).

## Word lists

`word-lists.js` is the single source of truth for what a practice list
**is**. The game page that plays a list, the home page that advertises it
and the dashboard that assigns it have to agree, so it is defined once.

### Families and modes

Every list belongs to a **family**, and every family declares the
**modes** it can be played in. A mode is an engine plus the habits that
come with it:

| icon | mode | engine | what it asks |
|---|---|---|---|
| `mic` | `say` | `blend-game.js` | read it out loud, the computer listens |
| `keyboard` | `spell` | `spell-game.js` | the computer says it, you type it |
| `layers` | `cards` | `card-game.js` | read it, flip it, rate yourself |
| `target` | `match` | `match-game.js` | hear it, find it among look-alikes |
| `timer` | `fluency` | `fluency-game.js` | read down the list for one minute |
| `audio-lines` | `blendit` | `blend-it-game.js` | hear the sounds, blend them, say the word |
| `scissors` | `split` | `card-game.js` | mark where a long word comes apart |

**One mark per mode and family.** `glyph` is the name of a line icon in
`icons.js` (the first column above, and the family icons below); it is what a
student sees. There is no emoji anywhere on the site. The teacher dashboard's
compact summary lines (`describeAssignment`), where markup can't go and a
label like `<optgroup label>` can't hold an SVG, spell the modes out with
their titles ("Say it, Cards"), never a symbol. The dashboard's own labels
(the picker's checkboxes, column heads, the Word lists tab) show the title
alone. See *Student look* under Shared core for why.

The red words worked this way first: the same "List 3" as flash cards
*or* as Match it, because knowing *would* on sight and picking it out of
six look-alikes are different skills and a student can have one without
the other. That holds for every list — reading *moist* cold, spelling it,
and finding it among look-alikes are three separate things. So the
registry generates **one entry per (family, list, mode)**, each with its
own id and therefore its own stats.

The eleven families:

| family | lists | modes |
|---|---|---|
| Starting Blends (`arrow-right-from-line`) | 1 | Say it, Spell it, Cards, Match it (One minute and Blend it retired) |
| Blend Words (`arrow-right-to-line`) | 1 | Say it, Spell it, Cards, Match it (One minute and Blend it retired) |
| Nonsense Words (`shuffle`) | 1 | Say it, Cards, Blend it (One minute retired; all three are self-checked, see *Self-check*) |
| sh / ch / th (`link`) | 1 | Say it, Spell it, Cards, Match it |
| Silent e (`move-horizontal`) | 1 | Say it, Spell it, Cards, Match it |
| ar / or / er (`waypoints`) | 1 | Say it, Spell it, Cards, Match it |
| Vowel Teams (`users`) | 1 | Say it, Spell it, Cards, Match it |
| oi / oy (`coins`) | 1 | Say it, Spell it, Cards, Match it |
| Endings (`flag`) | 1 | Say it, Spell it, Cards, Match it |
| Multisyllable (`blocks`) | 1 | Say it, Spell it, Cards, Match it, Split it |
| Red Words (`bookmark`) | 10 | Say it, Spell it, Cards, Match it |

Silent e's mark is a line stretched both ways, because the silent *e* makes
the vowel long. It was a muted speaker, which read as "sound off" (2027-01-02).

**The four pattern lists** (`digraphs`, `silent-e`, `r-vowels`,
`vowel-teams`, added 2026-11-27) fill the gap between the blends and
oi / oy: digraphs, silent e, r-controlled vowels and long-vowel teams.
Programs for older readers teach all four before multisyllable words,
which are full of them. They have no page of their own: Say it is
`say-game.html` with the plain coaching (`blend: "start", blendLength:
0`, as on Multisyllable), because each list has several target sounds and
the `sound` option takes one. Spell it is `spell-game.html` with sound
boxes on three of them; Silent e has one box, because `phonemeSpans` puts
the e with the consonant (`m|a|ke`) and the lesson is that it belongs to
the vowel. No One minute and no Blend it, for the reasons under *Retired
modes*. `config.highlight` colours each list's target letters. Spell it
says the few words a listener could spell another way (*which*, *herd*,
*plane*…) with a sentence. The word list choices are explained above
the families in `word-lists.js` (*girl* left out, *gray* swapped for
*tray*).

**Endings** (`endings`, added 2026-11-27) sits after oi / oy and before
Multisyllable: base words a student can already read, plus -s, -es, -ed
or -ing. Each entry marks where the base word stops with a `+`
(`"jump+ed"`), and that mark is the only reason the encoder gives
*jumped* a /t/ at the end (see *Which part went wrong*). Like the dot and
the braces it is display-free and stripped by `WordLists.plain()` and
`GameCore.parseEntry`, so no stat key, match or Firestore write ever sees
it; `tests.html` checks that no word on any other list has one. Spell it
has one box, because the lesson is that -ed is spelled the same whichever
of its three sounds it makes, and a /t/ box would say the opposite.

**The teaching order.** Inside a sequence a student meets a list's ways one at
a time (see *Sequences*), in one fixed order per family — hear it, read it with
help, read it alone and checked, read it fast; spelling after reading (the
teacher, 2026-11-27). The site sets it; the teacher only ticks which ways. It is
the family's `order` in `word-lists.js`:

| family | a student meets its ways in this order |
|---|---|
| Starting Blends | Match it → Say it → Cards → Spell it |
| Blend Words | Match it → Say it → Cards → Spell it |
| Nonsense Words | Blend it → Say it → Cards |
| sh / ch / th | Match it → Say it → Cards → Spell it |
| Silent e | Match it → Say it → Cards → Spell it |
| ar / or / er | Match it → Say it → Cards → Spell it |
| Vowel Teams | Match it → Say it → Cards → Spell it |
| oi / oy | Match it → Say it → Cards → Spell it |
| Endings | Match it → Say it → Cards → Spell it |
| Multisyllable | Split it → Match it → Say it → Cards → Spell it |
| Red Words | Match it → Cards → Say it → Spell it |

`order` names every mode the family offers, once, and no retired one (a test
pins that). `WordLists.inTeachingOrder(ids)` sorts a list's ids by it — a mode it
does not name (a retired one a student still holds) after the named ones, an id
the library does not know last, nothing added or lost — and `withSay` (*Say it
is on by default*, under *Sequences*) and the dashboard's edits run it, so every
step the dashboard writes is in this order. `orderOf(family)` gives the mode keys. On the home
page, a sequence's tiles list their Start rows in this order too, so a way that
opens only ever adds a row at the bottom. Lists given without a sequence are
not affected: their rows stay in the family's `modes` order, every way at once.

The 40 **nonsense words** are the teacher's own list. Don't swap words in
it, or in any word list the teacher supplied, even ones a review flags as
real words or soundalikes (*ted*, *wat*, *lim*). On 3 December 2026 five
were swapped for review reasons and put back the same day for that reason.
Raise a doubtful word with the teacher instead.

Some gaps are deliberate. **Nonsense words** have no Match it and no Spell
it. Both *say* a word and ask the student to find it or type it. All 40 words
have been recorded since 2026-12-30 (*Word clips*), so either could be built
on those recordings; neither has been. Without that the word would come from
the speaker, which has no recording of a made-up word and would fall back to
the browser's voice, and a synthesiser handed "vab" guesses (often "verb"),
so the answer key would be wrong. Every mode on the list runs with
`speak: false` for the same reason, and that key means **the speaker is never
handed the word**: Say It has no Hear it button, tap-to-hear says no word
after a sound, and One minute lists the missed words without reading them
back. Where the student hears the word, it is the
recording, and only after they have tried it (`wordClips`). The student
reads, and since 2026-12-16 **checks themselves**: the computer no longer
listens to this list at all (see *Self-check*). One minute is retired here
too, so it is offered nowhere (see *Retired modes*). Blend It is offered only
on Nonsense Words, self-checked. Split It is only for the multisyllable list, the only
list with syllable dots to check against. The **red words** got a say-it mode
late, after the reason they lacked one proved wrong — see *Say It for the
red words* below.

### Ids are permanent

An id is half of every Firestore stat key (`"<id>|<word>"`) and is what an
assignment stores, so renaming one orphans a class's history. Generated
ids are `<family>-<n>-<mode>` — `red-3-cards`, `multi-1-match`. A family's
`ids` map overrides that per mode, and every id that predates families is
pinned there, unchanged:

```js
lists: [{ n:1, ids:{ say:"oi-oy-read", spell:"oi-oy-spell" }, words: OI_OY_WORDS }]
```

`final-blends`, `initial-blends`, `nonsense`, `oi-oy-read`,
`oi-oy-spell` and `multisyllable` all still resolve to exactly the engine
and page they always did; `tests.html` pins each by hand, the single check
between a refactor and a year of practice detached from its list. `title`
is the display name and can change freely.

### Retired modes

A family can list modes in `retired: [...]`. A retired mode stays in
`modes`, so its entries and ids are still generated and still resolve.
It is just no longer **offered**: `WordLists.offeredModesOf(family)` drops
it, `idsOfList` / `idsOfFamily` leave its ids
out, and `isRetired(id)` says which is which. `modesOf` and `idFor` stay
complete, because the picker has to show a retired mode a student still
holds. Deleting the id instead would orphan their history and leave
dangling ids in every stored assignment.

Today that is **Blend it** and **One minute** on Starting Blends and
Blend Words (25 list × mode combinations became 21), and **One minute** on
Nonsense Words (2026-12-16), which leaves One minute offered on no list at
all. Reasons:

- **Blend it** is for blending sounds into a word. On a 28–31 word list
  of *real* words it is an easier Say it: a student who can read *clam*
  gains nothing from hearing /k/ /l/ /a/ /m/ first. It stays on Nonsense
  Words, where blending is the point (there the student checks themselves;
  see *Self-check*).
- **One minute** is a rate measure. A decent reader laps a 28–31 word
  list twice, so the number is mostly noise. Nonsense Words has 40 words,
  and the rate of *decoding* was the real question there, but its count
  comes from the recogniser, which cannot tell a made-up word read right
  from one read wrong (9 right readings scored correct against 7 wrong
  ones, of 40 each, on the teacher's real takes; *The sound check*). A
  rate built on that is noise, so it is retired there too. The engine, its
  record and its sparkline stay for a student who still holds it.
- **Red Words · Match it** is *not* retired. It is the only red-word
  activity with no microphone and no self-report. It carries a teacher
  tooltip instead (`hints` on the family, shown by `hintOf`): red words
  are for reading on sight, and Match it gives the word by ear.

What happens to a student who already has one:

- Nothing, until the teacher unticks it. It stays in their assignment, on
  their home page, and plays. Silently migrating would change what a
  student sees without the teacher doing anything.
- In the student picker it shows dashed with a "Retired — still in this
  student's list" tooltip, and can be unticked. It is never offered fresh:
  the family's *all* leaves a held one ticked (only *none* clears it), a
  picker whose student does not hold one draws no box for it, and the
  flag line ignores it (a retired list a student still holds is not part of
  the plan). A sequence's ready-made steps never include one.
- The teacher's own preview home page lists offered ids only; a game page
  still opens for a retired id.
- "Everything" in a description means everything on offer.

To un-retire a mode, delete its string from `retired`, and add it to the
family's `order` where a student should meet it in a sequence (until then a
held one sorts after the ordered ways; the test that `order` names every
offered mode goes red as a reminder). Nothing else changes.

### Adding to the library

- **another red list** — one array in `RED_LISTS`, and a line in
  `meanings.js` for each new word in it.
- **any new real word** — a line in `meanings.js` (*Word meanings*) and two
  recordings, the word's and the meaning's (*Recording a text*); `tests.html`
  fails on a missing one. A nonsense word has no meaning, and its clip is made
  another way (*Word clips*).
- **another mode on an existing list** — one key in that family's
  `modes`, and the same key in its `order`, where a sequence should open it
  (the test that `order` names every offered mode fails until it is there).
- **a whole new family** — one entry in `LIST_FAMILIES`, with its teaching
  `order` (every mode it offers, in the order a sequence opens them). Every mode has
  a shared page that takes the list from `?list=` — `cards-game.html`,
  `match-game.html`, `say-game.html`, `spell-game.html`,
  `fluency-game.html`, `blend-it-game.html` — so nothing new is needed
  unless the family wants list-specific coaching on its start screen. The
  five phonics families name their own say-it page in `pages` for that
  reason (the oi/oy rule box, the blend explainer), and oi/oy keeps its
  own spelling page (`spelling-oi-oy-game.html`, id `oi-oy-spell`). A
  family that offers `spell` must give `modeConfig.spell.rule`: the rule
  box is half of that game, and `tests.html` fails on an empty one.

`config` is what every mode of the family passes to its engine;
`modeConfig[mode]` is what only that mode passes, and it wins on a clash.
The home page and the dashboard pick it all up with no further edits.

Helpers on `WordLists`: `families()`, `familyOf()`, `modesOf(family)`,
`listNumsOf(family)`, `idFor(family, n, mode)`, `idsOfList(family, n)`,
`idsOfFamily(family)`, `hrefOf(id)`, `orderOf(family)`, `inTeachingOrder(ids)`,
`withSay(ids)`, and the pure `describeAssignment(ids)`
/ `describeFamily(family, ids)` that turn a set of ids into the one line
the roster, the picker and a student's page all show: *"Starting Blends:
Say it, Cards · Red Words: 1–3 Cards; 1 Match it"*. Modes are named by their
titles, in plain text (the string goes into `textContent` and `title`
attributes, and the roster CSV). A family with one list prints only the modes,
joined by ", "; a family with ten prints the list numbers per mode, as ranges
("1–10", not ten numbers), joined by "; ". Families are joined by " · ".

### Heart letters

A red word is rarely irregular all the way through: "said" is s + d around
one impossible middle. The lists mark that middle with braces — `"s{ai}d"`,
`"c{oul}d"` — and the flash cards show it in red on the **back**, under
"Remember the red letters. They don't sound the way they look." The front
stays plain: the card must be read cold first.

The point is the size of the thing memorised. "Learn s-a-i-d" is four
letters with no pattern; "*said* has an **ai** in the middle" is one chunk,
and the s and the d are just reading.

Marks are display only and stack with the syllable dots (`"al{th}·ough"`).
`GameCore.parseEntry` returns `{ word, chunks, heart }` — the heart ranges
index the **plain** word, apostrophes and periods included — and
`WordLists.plain()` strips braces as well as dots. Everything that stores or
matches a word sees the plain form, so the marks changed no stat key;
`tests.html` pins all ten red lists' `wordsOf()` byte for byte against what
they produced before, because those strings have a term of practice behind
them.

A mark covers what the phonics lists don't get a student to, and no more.
*wh* is red in *who* because it says /h/ there, not what it says in *when* on
the sh / ch / th list; *ea* in *feature* and *ee* in *guarantee* say "ee", as
Vowel Teams teaches, so they are not red.

Marking is by hand, deliberately: `phonemes()` could flag the vowel team in
every word, regular ones included, but "which part can't be sounded out" is
a teaching judgement the encoder doesn't know. Unmarked words are unmarked
on purpose: *carrot*, *spirit*, *radio* and *about* are regular enough to
sound out; *Mrs.*, *Mr.* and *wind* are an abbreviation and a heteronym, a
different problem.

On **Not yet**, a word with heart letters is spelled rather than just
re-read: "s. a. i. d. said", as one utterance, because four utterances come
out as four separate thoughts.

**One message to the student** (2027-01-02). The home shelf and the start
screens of Cards and Match it said red words can't be sounded out, while
Spell it and the red letters said most of the word is spelled the way it
sounds. All now give Spell it's message: "Most of the word is spelled the way
it sounds. Learn the **red letters** by heart." Match it and the home page
never show the red letters, so they say "Learn the rest by heart."
`tests.html` fails on copy that brings the old claim back.

### Syllable dots

The multisyllable list writes words with middle dots marking syllable
breaks — `fan·tas·tic`. A display aid only: `GameCore.parseEntry` splits an
entry into the plain word and its chunks, and the plain word is the only
form that reaches phoneme matching, TTS, the comeback deck or a stat key.
This used to live in `blend-game.js`, the only engine playing that list; now
every list can be played as cards or Match it, so it belongs in the core.
Cards shows the chunked form on the **back**, after the cold read of the
front; Match it strips the dots, since a dotted tile would give the split
away and mark itself out from its distractors.

An engine has to keep the chunks for **every** entry it is handed, not just
the first draw: Practice again brings a fresh draw, and the comeback deck brings
plain words from earlier days. Say It and Cards read the chunks (and Cards
the heart letters) off the whole list (`cfg.allWords`) at the start and off
each new draw, so the syllable reveal and the back of the card survive both
(`say-again-chunks`, `say-again-chunks-all` and `cards-comeback-chunks` in
`tools/boot-check.html`). Spell keeps the whole list's entries the same
way.

### Pages

`cards-game.html`, `match-game.html`, `say-game.html`,
`fluency-game.html` and `blend-it-game.html` each serve every family that
has the mode, and take the list from the query string:
`cards-game.html?list=red-3-cards`. They call `EIPractice.play()` with no
id. The per-family say-it pages and the spelling page name their one list
outright, and `hrefOf` gives them a clean address with no `?list=`, because
a page that serves one list already knows which.

`red-words-game.html` and `red-words-match-game.html` are now six-line
redirects that carry the `?list=` across to the generic pages. They stay
because students bookmark game pages and copy them off the board, and a
dead link mid-class costs more than the file does.

## Home page

`index.html` builds its tile grid from `word-lists.js`, filtered to the
lists the signed-in student is assigned (`EIStore.myLists()`), so students
with different assignments see different games.

The registry's (list × mode) entries fold back into **one tile per
list** — "Red Words · List 3", or just "Blend Words" for a single-list
family — with a Start row per mode that student has, each carrying its own
progress. A student assigned both modes of three red lists sees three
tiles, not six. Every row links to its page with the list named:
`cards-game.html?list=red-3-cards`.

The two shelves are **Sounding It Out** and **Red Words**. They used to
be one shelf per modality (speaking, typing), which stopped meaning anything
once every list could be played four ways. What divides this library is the
reading: words you can build from their sounds, and words with a part that has
to be learned by heart. Each mode's row carries a small `mic` or
`headphones` tag, so a student on a Chromebook with neither finds out before
opening the game. Cards and Split it say the word out loud after the try, so
theirs is `headphones`, and their start screens ask for them first
(2027-01-02).

A shared page with no `?list=`, or a stale one, isn't an error: it shows a
chooser of the student's own lists that have that mode, so a bookmarked or
hand-typed address still lands somewhere useful. Where two lists in the
chooser would carry the same title (Multisyllable has a Cards list and a
Split it list), each tile adds its mode's name. A list id belonging to a
different page redirects there.

The browser's Back can bring a page back from memory without running it again:
the tiles showed the old counts, and a student who had just finished their
list still saw it. So a page restored that way reloads itself (`practice.js`,
`pageshow` with `persisted`). Every student page loads that file; the
dashboard, which keeps unsaved edits, does not.

A student in a sequence sees, of the list they are on, only the ways open so
far (*One way at a time*, under *Sequences*): a new Start row appears at the
bottom of the tile as each opens (a sequence's tiles list their rows in the
teaching order, `appendSections(…, inOrder)` → `familyTile`; a plain set keeps
the `modes` order), and the finished fold shows every way. "What they were
given" is then what is open: `EIStore.myLists()` holds only the open ways of
the current list, so a way not yet open is exactly an unassigned id to a game
page.

A student only ever plays what they were given. Opening a list they weren't
assigned — an address copied off a neighbour's screen, or a way of their list
that has not opened yet — shows the same chooser, or one line saying the game
isn't on their list. A student with
nothing assigned gets an empty home page saying the teacher will add games,
not the whole library. The teacher's account (and the localhost dev bypass)
sees every list, so a game can be tried before it's handed out; the
teacher's home page says so in one line so it isn't mistaken for what the
class sees. That switch is `EIStore.seesEverything()`.

## Reading view

Four switches on every game's start screen, under **Reading view** (an eye icon):

| | |
|---|---|
| **Font** | Site default · **Lexend** · **Atkinson Hyperlegible** |
| **Letter spacing** | Normal · Wide |
| **Word case** | As written · lowercase |
| **Card color** | Dark · Cream |

None of these is decoration. A reader who loses their place between b and d,
or can't hold a word together when the letters sit tight, is describing the
thing that is actually hard. Lexend was drawn against reading-speed research;
Atkinson Hyperlegible by the Braille Institute for low vision, its b/d/p/q
and I/l/1 made to be told apart at a glance.

Both fonts are **self-hosted** (`fonts/`, latin subset, 400 and 700, OFL
licences included). Linking them from Google would mean a school network
that blocks `fonts.gstatic.com` silently falls back to the default face —
for exactly the student the setting exists for.

The settings live in `localStorage` under `eiView`, per device, like Shuffle
and Voice: on a shared Chromebook cart the setting belongs to the seat.
They are applied as classes on `<html>` (`view-lexend`, `view-wide`,
`view-lower`, `view-cream`), so a setting reaches every page and engine
without any of them knowing about it. `game-core.js` owns the object, the
panel and the sanitizer — an unrecognised stored value is the default, not
an error.

`view-boot.js` runs in each page's `<head>`, before any stylesheet, and
copies a cached class string out of `localStorage` onto `<html>`. Without it
a student with Lexend on watches every page render in the default face, then
jump. It reads only the derived cache and scrubs it to `[a-z- ]` before it
touches `className`, because localStorage is hand-editable; the cache is
disposable and `game-core.js` re-derives it from the real object on load.

**Wide** has to name every place a word is read (`site.css`), because buttons
take none of their parent's letter-spacing and some engines set their own.
Match it's tiles stop at .08em ("Wednesday" broke in two at .10em). A split
or a red word standing alone in a message line gets the body's .06em; inside
`.word` it keeps the word's spacing. The missed-word chips take the full
.10em: they are a wrapping row, not columns, and each is as wide as what is
in it (`blend-game.css`).

**lowercase** is the one switch that isn't blanket. Lowercasing "Mrs." makes
a different word and lowercasing "Wednesday" makes a spelling error, so the
engines mark any word carrying a capital and CSS leaves those alone. The
four such words in the whole library — *Mr.*, *Mrs.*, *Tuesday*,
*Wednesday* — are pinned by a test, so a new one can't slip in unnoticed.

**Cream** reaches the card faces, and the pop-up over them, and nothing else. A
student who wants paper-coloured words is not asking for a beige teacher
dashboard; the score tiles, the toolbar, Match it's tiles and One minute's grid
stay dark too.

It works by setting the colour tokens again on the card (`.wordcard`,
`.flipface` and the Cards pop-up, in `site.css`), with dark inks that can be
read on paper. So **anything new in a card takes its colours from tokens, never
a hex**, and then needs no cream rule. It used to work the other way, a cream
rule for each element by name: the four it named were right and everything
else in the card stayed white, gold or pale green on cream.

| token | for |
|---|---|
| `--ink`, `--muted` | text |
| `--accent`, `--good`, `--bad` | coloured text, edges, and plain shapes with nothing on them (dots, gaps) |
| `--accent-fill`, `--good-fill`, `--bad-fill` | a fill with dark letters or an icon on it (buttons, the mic, a sound that is playing). Cream leaves these bright |
| `--panel`, `--panel2`, `--bg` | the card, a chip on it, a box you type in |
| `--line`, `--edge` | a divider; the outline of something you type in or count (sound boxes, sound dots) |

A card sets no `border-color` or `background` for cream: it already uses
`--line` and `--panel`, and a cream rule for either outranks the green and red
edges.

## Shared core

`game-core.js` holds the parts that **must** agree between games, and every
page loads it before its engine:

```html
<script src="game-core.js"></script>
<script src="blend-game.js"></script>
```

There are six engines — blend (say it), spell (type it), card (flip it, and
Split it), match (find it), fluency (one minute) and blend-it (hear the
sounds, blend them) — and they deliberately share a look, scoring and
habits, so moving between them feels like one game asking different
questions. That used to be kept by copying code between engines with "keep
this in step" on each copy: right at two copies against a no-build site,
wrong by four. Scoring was in four places, the comeback deck in three, the
vault-run SVG in three more, and each copy was a chance for two games to
quietly diverge.

In the core: combo scoring and the star thresholds, the comeback deck (and
the one function that touches `localStorage`), the one progress track, the line-icon helper, the confetti, the score pop-up, the feedback blips, the speaker
and its voice ranking (*The speaker*, below), the syllable-chunk parser (`parseEntry`, `chunkMarkup` — every
engine handles dotted entries and all need the same answer to
"what word is this really?"), the start screen's read-aloud
(`directionParts`, below), the meaning line (*Word meanings*), and the word-list helpers (`shuffled`,
`dedupeWords`, `sampleWords`, `escapeHtml`).

### Directions, and reading them aloud

The intro and numbered steps on every start screen are short and plain. This
is a phonics class, not a reading test: the *how to play* copy must not be a
decoding challenge. Each intro is one or two short sentences separated by a
`<br>`, and that break is load-bearing — see below.

Write them for a beginning reader (cut hard, 2026-11-30): short sentences,
one-syllable words where possible, no dashes, no "why". The steps say what
to do, not how scoring works (bonus points, comeback decks); a "Good to
know" note is one or two sentences at most. The teacher reasons belong in
this README and in `overview.html`, not on the student's screen.

Every game has a **Read directions aloud** button (a speaker icon), speaking that text in
the same voice as the words. It reads the live DOM, not a second copy of the
strings, so spoken and visible directions cannot drift. Each fragment has its
own recording, so an edited direction needs a new one (*Recording a text*).

`Core.directionParts(startScreen)` does the walk and returns the fragments
to speak, in screen order: the intro, then the rule box or "good to know"
note if there is one, then the numbered steps. Boxed sections lead with
their own on-screen `.tag` — "The rule", "Good to know" — so a listening
student gets the same heading a sighted one reads.

It lives in the core because the engines had each grown their own copy of
this walk, with the same two bugs. First: reading the intro with
`.textContent` drops the `<br>`, welding two sentences into a run-on with no
pause. Second: joining fragments with `". "` doubled the full stop every
fragment already ends in, and sent the lot to the synthesiser as **one**
utterance. The fragments go to the speaker as separate parts, a truer pause
than punctuation.

Still in each engine: how it asks its question, how it judges the answer,
its own screens and styles, and anything to do with the microphone.
`blend-game.js` and `blend-it-game.js` wrap the speaker in their own `say()`
because they have to stop a live recognizer first so the game never
transcribes itself, and hold the mic a beat after `onend`. They pass their
mic-hold in to the core's sounds as a callback rather than pushing
microphone bookkeeping into shared code:

```js
var snd = Core.sounds({ onPlay: function(ms){ holdMic(ms + 180, true); } });
```

Each engine aliases what it takes at the top of its file, so what's shared
is visible in one place. `tests.html` asserts every engine points at the
*same function object* as the core, so a reintroduced local copy fails
immediately.

### The speaker

Everything the site says goes through `GameCore.speaker()`, one object per
page, and plays a recording: Kokoro `af_heart`, the same natural voice as the
phoneme and word clips. The browser's synthesiser is only the fallback for a
file that won't play. Only `game-core.js` touches `speechSynthesis`.

- `say(parts, opts)`: `parts` is a string, a `{ text, src, rate, pitch,
  synth }` object, or an array of either, said in order. A part with no `src`
  plays `audio/say/<slug>.mp3`; `syllableParts()` gives
  `audio/parts/<slug>.mp3`, and `meaningPart()` gives
  `audio/meanings/<slug>.mp3`. `synth: true` asks for the synthesiser and
  requests no file (nothing on the site does; `tests.html` uses it to watch
  what the engines say). `opts` is `{ delay, onstart, onend(ran) }`.
- `cancel()`, `busy()` (from `say()` until `onend`, delay and loading
  included), `can()` (whether the browser has `Audio`), `load(srcs)` and
  `preload(parts)` (fetch files ahead), `unlockOnTap()`.

**`onend` is called exactly once**: true if everything was said, false if it
was cancelled, cut off by a newer sound, or a part failed. Say It and Blend It
hold the microphone shut on it, so it cannot be left to the browser. A clip
that starts and never ends is given up on after its own length and 2 s. Chrome
sometimes never fires an utterance's `onend`, so for the fallback the speaker
waits 1.2 s plus 90 ms a character, then as long as `speechSynthesis` still
says it is talking (a spelled-out word runs well past the estimate), up to
10 s more.

**A file that won't play is read by the synthesiser instead**, and the rest
carries on: it errors, the browser refuses `play()`, or it has not started in
4 s. A fetched copy that fails is dropped and the file itself asked for once
first.

Parts are sentences, words and syllables rather than glued lines ("The word
is", the word, "Now you say it."), so each has its own recording. Clips get a
250 ms pause between them, and 400 ms between a split word's last syllable and
the word. Part rates are synthesiser rates. The words were recorded at an
unhurried pace, so a normal read plays a clip as recorded, and only a slow
repeat (a rate under 0.8) plays it at 0.85, pitch kept (`clipRate`).
Syllables were recorded slowly and play as they are. The praise lines' raised
pitch is for the fallback only.

**Fetched ahead.** A clip that has to load makes a word start late, so engines
fetch what is about to be needed: the card's word and sentence, the next
card's where it is known, the syllables where a card can show the split, a
word's meaning as its line goes up, and the coach lines when **Voice** is
turned on. Never a whole list: a class shares one Wi-Fi. A fetched file is kept as a `blob:` address and played from
memory, because a media element doesn't reliably reuse what `fetch()` left in
the browser's cache (Safari never does), and GitHub Pages lets it cache for
only ten minutes.

All clips go through **one `Audio` element**, because iPad Safari unlocks
each element separately, on a tap, and engines speak from timers. Where the
first thing said is not inside a tap, `unlockOnTap()` plays a moment of
silence on that element in the first click or key press. This has not been
tried on a real iPad.

A clip's file name is `clipSlug(text)`: lowercase, every run of anything but
letters and digits a single `-`, and `-accent` on the end if the text had an
accent (*resume* and *resumé* are two words).

**One sound at a time.** The speaker shares its run counter with the phoneme
and word clips (*Phoneme clips*): any of them starting cuts off whatever was
on. Engines also cancel when the card changes, so nothing is heard on a later
card. A `speak: false` word is never handed to the speaker.

### Recording a text

A new or edited word, sentence, partner word, direction or coach line needs
its recording, in the same commit. Setup is in `tools/kokoro-say/README.md`.

```
node tools/kokoro-say/collect.cjs           # lists what is new and gone
python tools/kokoro-say/build.py --missing  # records the new, deletes the gone
python tools/kokoro-say/check.py "The new text."
```

`tools/kokoro-say/texts.js` is the one list of what can be said (directions
are read off each list's start screen). A line an engine says from code
belongs in `GameCore.LINES` (or `streakLine()`, `spokenHint()`), never typed
into the engine. `tests.html` fails on a text with no recording, and on a line
typed into an engine. `tools/boot-check.sh` fails if a started engine hands
the synthesiser anything at all, or a listed recording has no file.

**A word's meaning has its own tool** (*Word meanings*). After adding or
changing a line in `meanings.js`, in the same commit (setup in
`tools/kokoro-meanings/README.md`):

```
python tools/kokoro-meanings/build.py --missing  # records the new, deletes the unused
python tools/kokoro-meanings/check.py "The new meaning."
```

`tests.html` fails on a meaning with no recording, and on a recording no
meaning uses.

### Student look: icons, directions, the end screen, the progress track

The students are 9th–10th graders in reading intervention, on school
Chromebooks. The look was made calmer and older on purpose (2026-12-20), in
four ways. None of it changes scoring, listening or saving.

**Line icons, not emoji.** `icons.js` holds a small set of SVG line icons
copied from Lucide (ISC licence; the version is in the file's header), no
dependency and no CDN. `EIIcons.svg(name, cls)` returns the markup; each icon
is `stroke="currentColor"`, `fill="none"`, stroke-width 2 and `aria-hidden`,
so it takes the colour of the text next to it and the label beside it is what
a screen reader reads. Size comes from `.ei-icon` in `site.css` (in em, so a
button gets a button-sized icon). Emoji were dropped because they read as a
children's game, and because they look different on every device. Pages that
don't load `icons.js` are fine: `GameCore.icon()` and `practice.js` fall back
to nothing. A new icon is one more entry in `icons.js`, copied from
`lucide-static`'s `icons/<name>.svg`; `tests.html` fails if a mode or family
names an icon that isn't there, or two families share one.

Where they show: the tiles on the home page (`glyph` on each family and
mode in `word-lists.js`), after each game page's title, the Home link
(`game-core.js` adds the house on load, so it isn't in twenty pages of HTML),
and the buttons the engines draw (Read directions aloud, Hear it again,
Reading view, Flip the card, Check the split, Words you missed, Speed round,
the "fast" pill). The ✓ and ✗ marks in feedback are text and stay. The
confetti colours are unchanged.

**Directions in normal sentences.** The line above the word ("Which word did
you hear?", "Read it out loud", "The word is", "Listen") is `.hint` in
`blend-game.css`: 18px, sentence case, no letter-spacing, the muted colour. It
used to be 15px spaced capitals. Capitals take away word shape, which is what
a weak reader leans on, so a direction is never set in capitals. The small
uppercase labels are a different job, a one-word name on a number or chip,
not something to read: `.stat .lbl` (Score, Streak, Card), `.chip .kind`,
`.marklbl` and the `.tag` on a rule box. Keep the two apart: a new line of
student copy that is a sentence uses `.hint`, a new tile label uses `.lbl`.

**A quiet end screen.** The headline is words only ("Perfect round!", "Nice
work!", "Good practice!"), with the stars and the stat tiles. Confetti
falls only on a perfect round (`right === total`; in One minute, the top stars
with nothing missed); a good round is already marked by its stars. Each end
screen has a secondary **Back to my activities** button beside **Practice again**. It
is a link styled like the other ghost buttons, and its address is copied from
the page's own Home link (`GameCore.homeHref()`), so whatever that link
carries goes along. The streak banner mid-round (a milestone every five) still
bursts confetti in the word card.

**One progress track.** `Core.progress()` draws the same thing in every
game: a thin rounded rail in `var(--line)`, a fill in `var(--accent)` that
grows by `width` as words are finished (`update(pct)`, 0–100, clamped), and a
small round marker on its leading edge (the fill's `::after`). There is no
runner, no car, no emoji. It is `aria-hidden`: the "Word 3/10" tile beside it
is what a screen reader gets. Under `prefers-reduced-motion` the fill does not
glide. It replaced a themed track (`"race"`: a car on a dashed road to a
flag; `"maze"`: a ninja in a laser corridor to a diamond), which `word-lists.js`
picked per list with a `theme` key. The key, the `celebrate()` and `reset()`
calls, and the SVG and keyframes behind them are deleted; `tests.html` pins the
fill growing as the round goes.

**Short screens.** A 1366×768 school Chromebook leaves a page about
**608px** tall (768 less Chrome's bars, the shelf and a bookmarks bar; an
estimate, not measured on the carts). At full size every round ran past it,
so after a miss the "I heard" chip, the hint and the buttons were out of
sight. The `@media (max-height: 760px)` block at the end of `blend-game.css`
tightens the game pages there: score tiles on one line, less padding, a
smaller mic. Taller screens don't see it, and neither does
anything narrower than 700px. The engines inject their styles after that
file, so each rule in the block starts with `#app` to beat them. **Anything
added to a game screen must be checked at 1366×608**, in Reading view too:
nothing fails on its own when a screen grows past the bottom.

**Site icon.** An open book, dark on gold. `favicon.svg` is the design and the
tab icon. `apple-touch-icon.png` (180px), `icon-192.png` and `icon-512.png`
are rendered from it for phone home screens and the Chromebook shelf, so a
change to the SVG means rendering all three again. In the PNGs the gold is a
full square with no transparency, because each device rounds the corners
itself, and the book is scaled to 85% so it stays inside the maskable safe
zone (the central circle, 80% across). `site.webmanifest` names the app and
lists the two larger icons. Its `display` is `"browser"` on purpose:
`"standalone"` would change how the Google sign-in popup behaves.

## Word meanings

A student sees what a real word means, in a few words, after trying it.
`meanings.js` holds them: `window.WORD_MEANINGS`, plain word to text.

**Why only after the try.** The practice is reading the word from its
letters. A meaning shown first is a clue: it is a way to guess the word, or
to pick its tile, without reading it. Afterwards it ties the word they have
just worked on to what it means, which many of these students (beginning
readers, many of them English learners) don't yet know.

**Where it shows.** Only where the word stays up until the student moves on,
and never before they have tried it.

| Activity | When |
|---|---|
| Cards | on the back, under the word, from the flip. It stays through rating and the *Not yet* wait. Not in the speed round (that round is about pace) or in Split it (that activity is about where a word breaks). |
| Match it | after the second miss, while the gold word waits for a click |
| Spell it | after the second miss, while they copy the word; gone on the next word |

Not in Say it, Blend it or One minute: the microphone is live there, or the
word moves on by itself.

**What it does.** There is no label ("It means:"), because some entries are
examples. The speaker button plays its recording through the engine's own
`say()`; nothing reads it by itself. It never flips or rates a card, moving on
to the next card stops it, and Spell it gives the focus back to the box they
were typing in.
There is no button where the browser can't play a recording. Nothing about
score, streak, stats, comeback decks or anything saved changes.

**How it reaches an engine.** `practice.js` passes `cfg.meanings`, the way
sentences are passed; no engine reads the global. It is not passed for a list
with `selfCheck` or `speak: false` (the made-up words). The map is flat, so a
word coming back from a finished list brings its meaning with it. An engine
given none behaves as if the feature weren't there. The shared pieces are in
`game-core.js`: `meaningOf`, `showMeaning`, `wireMeaning` and
`meaningMarkup`, which escapes the text and bolds the word where an example
holds it (`wordPattern`, the same whole-word match as the cards' sentence
fronts).

On the cards the line is filled when the card is drawn and kept
`visibility: hidden` until the flip. The card therefore doesn't grow as it
turns, and neither Tab nor a screen reader reaches the button while it is face
down. A card with a meaning stacks its two faces in one grid cell
(`.flipinner.hasmeaning`), so it is as tall as the taller face. On a short
screen the line needs its own room, so the `max-height` block in
`blend-game.css` closes the gaps around it while it is showing.

**Adding or changing one.** One line in `meanings.js`, under its list, keyed
by the plain word (no syllable dots or braces). The teacher approves the
wording. The rules:

- under about 9 words;
- words simpler than the word itself;
- one sense, the same sense as the list's sentences in `word-lists.js`;
- a definition never contains the word, and an example (*a cup of water*)
  always does. That is how an example gets its word in bold.

A word on two lists has one entry. A word with no entry simply shows nothing.

**Its recording.** Every meaning is an mp3 in the site's Kokoro voice,
`audio/meanings/<slug>.mp3`, listed in a `manifest.json` of the same shape as
`audio/say/`'s. `meaningPart()` in `game-core.js` names the file from the text,
and `showMeaning()` fetches it as the line goes up. If the file won't load or
play, the browser's voice reads the text (*The speaker*). A clip is named for
its text, not its word (lower case, accents off, hyphens, and `-accent` on the
end of a text that had one; no text has one today), so an edited meaning finds
no file instead of playing the old recording; after adding or changing one,
record it (*Recording a text*).

**The test.** `tests.html` fails on a real word with no meaning, an entry for
a word that is on no such list, a word written twice, and a text that is
empty, untrimmed, has angle brackets or runs past 12 words, and on a meaning
with no recording. It also runs the three engines and checks that the line is
not there before the try, and `tools/boot-check.sh` presses the button in each
of them. Neither can judge the wording or how a clip sounds.

## Listening: what every mic mode shares

The helpers live in `game-core.js` and are pinned in `tests.html`; the
Skip rule lives in the two engines. All of it is driven through the real
engines with a fake recogniser in `tools/boot-check.html`.

**A late result stays with its own word** (`resultGate`). Say It's recogniser
runs across many words — only the computer's voice restarts it, not the
beeps — and scores on an interim guess so a right answer lands quickly.
Chrome then sends its *final* version of the same speech, sometimes after
the next word is up. Scored there, it was a wrong answer and a lost try on a
word not yet read. Now everything the session produced before a word
appeared belongs to the word before it. (`say-late`)

**A dropped second of Wi-Fi is waited out** (`netRetry`). Chrome's recogniser
runs on a server, and one "network" error used to switch the mic off for the
round with "check wifi and reload". Now each mode waits 1, 2, then 4 seconds,
retries, shows *Reconnecting…*, and gives up only after four failures in a
row. A result, or a session ending without a network error, resets the
count. Say It, Blend it, One minute and the flash cards' listening all use
it. (`say-net`)

**A mic that can't come back stops and says why** (`micFatal`,
`micGiveUp`). Some recogniser errors fail the same way on every retry: the
mic is blocked (`not-allowed`), there is no microphone on the device
(`audio-capture`), or the browser can't listen in English
(`language-not-supported`). Say It, Blend it and One minute used to stop
only for the first; with no microphone they restarted the recogniser every
150–200 ms for the rest of the round while the mic button looked on. Now
all three switch the mic off and show the reason, as `listen.js` already
did for the cards. A blocked mic stops at once. "audio-capture" might be a
one-off (a headset going in or out), so it gets two quick retries and stops
on the third in a row; a result in between resets the count. A device with
no microphone still stops in under a second. In Say It and Blend it the
student turns the mic back on with the mic button or Space once the
headset is in; the round carries on. (`say-nomic`, `blendit-nomic`,
`fluency-nomic`)

**Another tab is not listening** (2026-12-30). Say it and Blend it stop the
recogniser when the page is hidden (another tab, the lid shut) and open a new
one when it is back, after the usual short hold. It used to carry on, and what
a student said in another tab was judged and saved as misses. The mic button's
state is left as the student set it, and the say-back's ten seconds wait too.

**Skip with the mic down is not a miss** (2026-12-03 review, M3). In Say
It and Blend it, a Skip while the mic is off because of one of those
errors, or because the connection gave out, or while a dropped connection
is being waited out (*Reconnecting…*), used to report the word as a miss.
A broken mic could put a whole round of misses on a student's record, and
each one takes many right answers to pay off. Now an untried word skipped
then just leaves the round: nothing reported, no missed-word chip, nothing
for the comeback deck, and it is not in the round total the end screen and
`finishRound` see. The end screen says "The mic didn't work for 3 words.
They don't count." A word already missed once keeps that miss, since the
mic was working when it heard it. A mic the **student** muted is their
choice, and Skip is a miss as ever. The reason stays on screen for each
new word while the mic is down; turning the mic back on, or a new round,
clears it, and a mic still broken just says so again. A new round also
resets the connection's retry count, as One minute's `begin()` always did,
so a round that ended mid-*Reconnecting…* doesn't hand the next one free
Skips. A round where every word was skipped this way is titled "Mic
problem", plays no win sound and isn't saved as a round. A round ended before
any word was answered, with nothing lost to the mic, is "Good practice!" with
no summary line: it used to say "Mic problem" too. (`say-skip`,
`say-skip-missed`, `blendit-skip`)

Chrome also offers on-device recognition (`processLocally`, with
`SpeechRecognition.available()` / `install()` for the language pack;
Chrome 138 on desktop, by its intent-to-ship thread) and word boosting
(`phrases`, Chrome 140 desktop); neither is used. Chrome's own ship notes say on-device recognition
is Windows, Mac and Linux, with ChromeOS "to follow" — the Chrome 150 notes
still list ChromeOS as unsupported — so on the class Chromebooks it is not
an option yet; `mic-takes.html` offers it as a variant where the browser has
it. Boosting the target word must never touch scoring — it makes the
recogniser hear the word whether or not it was read. The recorder offers it
only as a variant labelled BIASED, to measure exactly that.

## Blend games

`blend-game.js` + `blend-game.css` are a shared engine for the "say the word
out loud" phonics games. A game page is now one line —

```html
<script>EIPractice.play("initial-blends");</script>
```

— and the list it names lives in `word-lists.js`, where the family's
`modeConfig.say` is exactly what `BlendGame.start()` takes minus the
words:

```js
{
  key:"blends-start", title:"Starting Blends", modes:["say","cards","match"],
  pages: { say: "initial-blends-game.html" },
  modeConfig: {
    say: {
      blend: "start"    // "start", "end", or "sound" — see below
    }
  },
  lists: [{ n:1, ids:{ say:"initial-blends" }, words:["blip","crop","clam"] }]
}
```

`title` and `intro` are generated from the family and the mode unless the
family sets them, so the same words played three ways get three headings
that read as one game asking different questions.

### Say It for the red words

The red words got a say-it mode late, after the reason they lacked one
proved wrong. "A phoneme matcher has nothing to check an irregular word
against" is true and beside the point: Say It takes an **exact transcript**
first and falls back to phonemes only after, and a red word is an ordinary
dictionary word Chrome returns reliably. Two things actually blocked it,
both now fixed where they belong.

**Homophones.** No amount of listening separates *to* from *two*, and a
student who read the card correctly must not be marked wrong because the
recogniser guessed the other spelling. A list may carry `homophones` groups
(the red words pass the `RED_HOMOPHONES` Match it already used); any member
of the target's group is accepted, checked *before* the level rules,
including at Challenge, because a homophone is not a near miss the game is
being generous about. The phonics lists deliberately have no groups: their
near-misses are minimal pairs (*sled* / *bled*), and telling those apart is
the exercise. (Some do have sound-alikes, next, which is a different thing.)

**Sound-alikes that aren't on a list.** `RED_HOMOPHONES` holds only pairs
with both words on a list, which is what Match it needs. A recogniser has no
such limit: *know* is at least as likely to come back "no"; *eye* as "I",
*buy* as "by", *hour* as "our". Those were misses, and the reveal then told
the student they had dropped a sound. `RED_SOUNDALIKES` in `word-lists.js`
is a second, say-only map — `{ know: ["no"], eye: ["i", "aye"], … }` —
passed to Say It and the cards' Listen as `soundalikes`, never to Match it,
which would need a sentence for every entry. `GameCore.soundsLike` accepts
one **only as the whole transcript** (fillers aside — "um, no" is "no"):
"no", "I", "so" and "for" are in everything a student says, and "I don't
know" must not count as reading *eye*. Tests pin that no entry is itself a
list word and every key is one. It wants one check on a Chromebook: the map
is built from which words sound the same, not from a log of what Chrome
returned.

**The pattern lists have a map too.** A correct reading of *herd* can come
back "heard", and on an exact match that was a miss with "Check the vowel:
er" under it. `PATTERN_SOUNDALIKES` (`herd: ["heard"]`, `which: ["witch"]`,
`road: ["rode", "rowed"]`, …) goes to Say It and the cards' Listen on
Starting Blends, sh / ch / th, Silent e, ar / or / er, Vowel Teams and
Endings, never to Match it. It is safe because each pair is the same sounds
(checked against a pronunciation dictionary), so accepting both can't hide a
reading mistake: *hard* for *herd*, *plan* for *plane* and *wet* for *wait*
are still misses, and "I heard" is not *herd*. It must never hold a near
miss, or a spelling that is a word on the same list. A name counts as a
spelling when it is the same sounds: Chrome writes "Glenn" for *glen* (it did
on a recorded take), so a right read of *glen* was a miss.

It is **one map, not one per family**, because a finished list's words come
back inside another family's round (`canShare`) and are judged by that
round's config: *herd* reviewed in a Vowel Teams round still needs its
entry. An entry only fires when its key is the word on screen. The cards of
Blend Words, oi / oy and Multisyllable have the map for that reason alone:
they have no key of their own, but a key word can come back into one of those
decks. Their Say it rounds never host those words, so they don't have it. To
add a pair, add it here and run the listen loop: its virtual reader reads this
map, so it also starts "mishearing" the new key that way (compare with
`--root=` an older copy of the site to separate the reads that changed from the
verdicts that did).

**Contractions.** "they'd" said aloud *is* "they would", and the recogniser
writes down whichever it likes. `GameCore.normalize` folds the expansion to
the contraction so both are the same string — but only when the transcript is
exactly that phrase. Folding inside a longer transcript would destroy tokens
the matcher needs: "they have" is the expansion of "they've" and also a
student reading *have* with a run-up.

**Accents.** `GameCore.normalize` folds accents before it strips anything
that isn't a letter (NFD, then the combining marks are dropped), so a
recogniser that returns *résumé* gives "resume", not "r sum" (each é used to
become a space). `spell-game.js` already folded the same way for typed
answers. This is a listening-rule change, so it went through the listening
loop: 0 of 1464 verdicts moved against the unchanged code, on the takes and
the virtual reader alike, and the pin held as it was (no takes contain an
accented word; the fold is for words a list may gain).

The mode runs on a generic `say-game.html?list=red-3-say`, the way
`cards-game.html` already works; so do the four pattern lists. The five
older phonics families keep their own pages, because each carries a rule
box or mic note that only makes sense for that list.

Three matching modes for `blend`, depending on what's being drilled:

- `"start"` / `"end"` — a fixed-length blend at one end of the word
  (`blendLength`, default 2). The blend must come back phonetically exact;
  the rest of the word gets the usual tolerance.
- `"sound"` — a target phoneme that can land anywhere in the word (e.g. the
  oi/oy diphthong: "coin", "boyish", "annoy"). Pass `sound` (one phoneme
  token from `phonemes()`, e.g. `"OY"`) and `highlight` (a regex matching the
  letters to show highlighted, e.g. `/oi|oy/i`) instead of `blendLength`. The
  sound is located by searching the word's phoneme sequence, since its
  spelling position varies.
- No blend at all (plain word reading — nonsense words, multisyllable
  words): pass `blend: "start"` with `blendLength: 0`. The "blend" is then
  always empty, so nothing is force-matched or highlighted — a plain
  whole-word fuzzy match.

Every game draws the same calm progress track (`Core.progress()`; see
*Student look* under Shared core). There used to be a `theme: "race"` (a car
on a dashed track) and a `theme: "maze"` (a ninja in a laser corridor) in a
list's config; both are gone, and so is the `theme` key.

Word-list entries may carry **syllable marks** with a middle dot
(`"fan·tas·tic"`). The engine strips the dots everywhere that matters
(matching, speech, storage) and uses them only to scaffold: after a second
miss the reveal shows the word broken into its chunks, pronounces it syllable
by syllable, then whole, then "Now you say it." (2027-01-02), and the end
screen's missed-word chips keep the chunked form. Undotted words behave exactly
as before. `multisyllable-words-game.html` uses this throughout.

The engine renders every screen, so adding a game means copying an existing
page and swapping the word list. Chrome only — it uses the Web Speech API.

Current games:

- `blend-words-game.html` — words **ending** in a consonant blend.
- `initial-blends-game.html` — words **starting** with a consonant blend.
- `nonsense-words-game.html` — made-up CVC words, pure decoding practice.
- `oi-oy-words-game.html` — words with the oi/oy diphthong, anywhere in the word.
- `multisyllable-words-game.html` — two- and three-syllable real words, with
  syllable-chunk scaffolding.
- `spelling-oi-oy-game.html` — the site's first **spelling** game (see below).
- `spell-game.html` — the shared spelling page for every other list with
  Spell it, told which by `?list=`.

### Comeback words (missed-word persistence)

> Still per-device, and now the *inner* of two loops: the comeback deck is a
> within-page warm-up in `localStorage`, while the adaptive scheduler below
> is the cross-session, cross-device one in Firestore. They don't conflict —
> one picks a warm-up out of the last few rounds on this machine, the other
> picks the round itself.

Each game keeps a deck of not-yet-mastered words in `localStorage`, one per
student per list (`GameCore.comebackKey`: `blendComeback:<uid>:<list>`, and
`cardComeback:` / `matchComeback:` for the two sight-word games). The `uid`
matters on a shared Chromebook: without it the next student was offered the
words the last one missed. A word joins the deck
when it's missed twice or skipped in a round, and **leaves the deck the
moment it's read correctly on the first try** in any later round. When the
deck has words, the start screen grows a "Words you missed (N)" button (a repeat icon)
that runs just those words — most-missed first, capped at 15 so it stays a
warm-up.

The deck is written after every answer and Skip, and again when the round
ends, so a student who presses Home at the bell keeps the words they missed.
`GameCore.comebackRound` reads the stored deck once, as the round starts, and
every write is that copy minus the words mastered plus the words missed, so
writing it again and again still counts a missed word once per round. It is
not written as the page is left (`pagehide`, `unload`): that write could land
after sign-out has cleared the computer for the next student.

The storage layer treats localStorage as untrusted (versioned,
sanitized on read, silently absent if storage is unavailable), and the pure
deck logic (`comebackMerge` / `comebackMastered` / `comebackDeck`) lives in
`game-core.js` and is covered by `tests.html`. The session-level "Practice
missed words" button on the end screen is unchanged and separate.

## Spelling game

`spell-game.js` is a second engine for **encoding** practice: the computer
says the word, the student types it. Deliberately mic-free, so it works in a
noisy room. A page passes `SpellGame.start({title, intro, rule, words})`;
`rule` is a short spelling rule on the start screen (the oi/oy page teaches:
*oy* before nothing-or-a-vowel — enjoy, royal; *oi* before a consonant —
coin, moist). The word is spoken (auto, plus "Say it again", slower after a
miss) but never printed before it's answered; a second miss reveals the
spelling with the letters the student failed to produce in gold (a
Levenshtein backtrace, `diffLetters()`), and then the student types it once
(*Fixing a missed word*, below). Scoring, streaks,
stars and the missed-words list match the blend games, and the pure helpers
are covered by `tests.html`. Every button that hands typing back (Say it
again) goes through `focusInput()`, which in sound-box mode focuses the first
empty box (or the first box), because `#uiInput` is hidden there and focusing
it sent the keys nowhere.

Every list but Nonsense Words can be spelled. oi/oy has its own page and
sound boxes; every other list plays on the shared `spell-game.html`, with
sound boxes on sh / ch / th, ar / or / er and Vowel Teams. Starting
Blends, Blend Words and Multisyllable (`?list=blends-start-1-spell` and so
on) have one box, because every letter in a blend word is its own sound and
the boxes would only say how long the word is. Endings has one box too
(see the families above). Each family's rule box is its
`modeConfig.spell.rule` in `word-lists.js`. The engine takes library
entries, so a dotted multisyllable word is spoken, checked, boxed and
stored as the plain word (`Core.parseEntry`), and the reveal after a
second miss adds its syllables (`partsLine`). Adding Spell it to a list
adds nothing to any student's assignment or sequence: it is offered in
the sequence editor (*Add a list*, *Assign activities*) and in the picker
behind *Change these activities*, and a teacher ticks it.

**Red Words** spell on the same page (`red-1-spell` … `red-10-spell`). The
red-word rule that sounding out teaches the wrong thing is about
*reading*; spelling a red word is mostly by sound plus the heart letters,
and that is the rule box (`RED_SPELL_RULE`). Three things are red-only:

- every red word a listener could spell another way is said with a
  sentence — each member of `RED_HOMOPHONES` and each key of
  `RED_SOUNDALIKES`, and *Mr.* and *Mrs.* (heard alone, "mister" is most
  naturally spelled *mister*). The map is `RED_SPELL_SENTENCES`:
  `RED_SENTENCES` plus a sentence for each of those that had none. The cards
  and Match it keep `RED_SENTENCES` unchanged. `tests.html` fails on a
  sound-alike key, *Mr.* or *Mrs.* without one.
- the reveal adds the word with its heart letters in red (`partsLine`),
  as on the card back. The cards' front-first rule doesn't apply: the
  student hasn't seen the word until the reveal.
- typing the long way is not a miss. *Mr.* and *Mrs.* are heard "mister" and
  "missus", so *mister* for *Mr.*, and *missus*, *misses* or *missis* for
  *Mrs.* (`longForms` in the family's `modeConfig.spell`), mean the word was
  heard right: no try is used, nothing is reported, the card says "That's the
  word. Now type the short way to write it." and what they typed stays
  selected.

**One press, one try.** A held Enter (`e.repeat`) never submits, and after a
first miss the very same text sent again within 700 ms (`SAME_AGAIN_MS`) is
ignored: a double press on Enter or Check used up both tries on one answer and
showed the word to a student who never got a second go.

### Fixing a missed word

After the second miss in Spell it, Match it or the cards, the student does
one thing with the right word before the game goes on. A timer used to move
on for them, so the answer went past whether they had looked or not.

- **Spell it:** the word stays up and the boxes are emptied. They type it
  once (`checkCopy()`). Wrong: "Not quite. Look at the word and type it.",
  the word is said slowly, and they try again, with no limit. An empty Enter
  says the word.
- **Match it:** the gold tile is the only one left enabled. Clicking it, or
  pressing its number, moves on (`handleFixed()`).
- **Cards:** after **Not yet** a **Next** button takes the place of the
  rating buttons (`waitForNext()`), so they can say the word again with it
  in front of them. Click, Space or Enter. The speed round still moves on by
  itself, because that round is about pace. Split it shows Next after every
  check, right or missed (*Split it*, below).

It is practice only, the same rule as Say it's *Saying it back*: the miss
was reported when the word was revealed (or rated), and nothing afterwards
touches the score, the streak, the right count, the missed list, the
comeback deck or `report()`. Skip is the way out and reports nothing more;
End practice counts the word as done, since its miss is already in the total.

On the cards, Next is never given the focus, a held key is ignored, and a
press within half a second of Not yet is ignored (`NEXT_GUARD_MS`): a
double-pressed Space or a double click would otherwise go straight past the
card it had just asked to stay. Next also stops any speech, so the next
card's microphone (Listen) can't hear the computer.

Answers are strict about letters and apostrophes (`aren't` needs its
apostrophe; a curly one is fine) and fold accents (`resumé` takes
`resume`, since a Chromebook has no é key). The start screen's second step
says "Some words come with a sentence" when only some of the list's words
have one.

### How the listening works

The mic is not push-to-talk. Each game opens on a mic-check screen with a
live level meter, then the mic stays on for the whole game, pausing only
while the computer speaks words aloud (the coach's praise, "The word
was...", "Hear it") — never for the short feedback beeps, so it needn't
reconnect between words. Silence never counts as a wrong answer.

Neither does **the right word heard faintly**. Chrome reports how sure it is
of a transcript, and Say It doesn't take an exact match as right under 0.35
confidence — a quiet read is where the recogniser fills in a likely word. But
"not sure it was right" is not "wrong": that result used to fall through to
the miss and tell a student who had read *crab* "Not quite — I heard: crab".
Now it costs no try and asks for the word once more, a little louder; the
same word twice is taken as read. (`say-quiet` in `tools/boot-check.html`.)

**A session that ends holding only an interim.** Say It scores finals, since
Chrome's interims always carry confidence 0.01 (under the quiet-read bar) and
only a final can be a miss. But Chrome sometimes closes a session itself,
after a silence, having sent an interim for the word and no final — and then
a right read got no answer and the student had to say it again. In the
recorded takes that happened on 6 right reads (*blip*, *snip*, *cabin*,
*they*, *are*, and *would* heard as "wood", a listed homophone) and on 0 of
21 wrong reads. So `rec.onend` in `blend-game.js` now takes the newest
unfinalised interim for the word on screen (from results at or after
`gate.from(ev)`; cleared by that slot's final, a new word, and a new session)
and, if `isMatch` says it is the word, calls `handleCorrect()`. Confidence is
ignored. It only ever accepts: an interim that doesn't match costs nothing and
asks nothing. Our own aborts null `onend` first, so only Chrome's ends reach
it. The loop sees this because it now replays a take's own per-session `end`
events (`tools/listen-fake.js`, check F11); virtual streams have none, so the
virtual pins did not move.

A real word has to come back exactly right to be marked correct — no
forgiving near-misses, since the student actually saying the word correctly
is the whole point. A more forgiving phonetic matcher lives in
`game-core.js` (`phonemes()`, `phoneticDistance()`, the `ACCEPT` table of
known recogniser mishearings); it compares **sounds** rather than letters, so
"krab" would pass for "crab". The games no longer expose it as a level, but
it is not dead code: the encoder underneath tells a student which part of a
word went wrong (below), names the phoneme clips in `audio/ph/`, and is what
the flash cards use to judge a spoken answer.

**The nonsense list was the one exception, in every mic mode, and since
2026-12-16 it is not listened to at all** (*Self-check*, below). A recogniser
handed "vab" has no dictionary entry to return, so it returns the nearest
real word — "verb" — and a letter-perfect match is a bar no student could
clear. A list that sets `phonetic: true` is judged by sound: within one sound
of the word. Say It, One minute and Blend It set it for the nonsense words
and nothing else (the cards' Listen got the same rule from `speak: false`).
Today only **One minute** on Nonsense Words still sets it, for a student who
holds that retired mode; Say It and Blend It there use `selfCheck` instead,
and the cards hide Listen. The engines' phonetic code and its tests stay,
because One minute still runs it, and because a list that *can* be judged by
ear may want it again. `x` and `qu` are opened out into two sounds for this
comparison, or "ticks" could never match *tix*.

In Say It, "by sound" (when a list sets it) is fenced three ways, because one
sound is a wide margin on a three-sound word:

- **Once, on the whole transcript** with its fillers out — not on each word
  of it, the way an exact match is. "it" is one sound from *rit*, "on" from
  *pon*, "hmm" from *hom*; asked of every word, "I give up" was a correct
  reading of *rup*.
- **No pure deletions.** "ed" is one sound from *ted* and is not it.
- **Not closer to another word on the list**, so "sig" never passes for
  *sug*. "The list" is all 40: `practice.js` passes `allWords` beside the
  18-word round, because judged against the round alone the twin was
  usually not there to be seen.

What it still forgives is a wrong short vowel said as a real word — "pin"
for *pon* — because that is also exactly what the recogniser returns for a
correct reading. A transcript can't tell those apart; the cards can. (Nor
can any rule on a transcript: see "The sound check" for the experiment on
judging these words by sound instead.)
`say-back-quiet` in `tools/boot-check.html` still drives Say It's phonetic
path through the real engine, by switching the nonsense config's `selfCheck`
off and `phonetic` on (no list uses that combination today); the twin guard
and the other fences are pinned by the matcher tests in `tests.html` and by
the listen loop's directed cases on One minute.

**`ACCEPT` is the other exception, and it applies to every list.** It holds
transcripts the recogniser returns for a word that was read right — *tent*
comes back as "tenth" — and every listening mode accepts them: Say It, the
cards' Listen, One minute and Blend It. It used to be checked only at the
forgiving level, which Say It never runs at, so adding an entry did nothing
in the one mode whose transcripts reach the dashboard.

An entry forgives that reading for every student, so the bar is narrow: the
student said the word correctly and the microphone wrote something else. A
transcript that is what a real misreading sounds like does not belong.
*gasp* ← "gas" was taken out for that reason — it is the final blend with its
last sound dropped, the error that list exists to catch (and the example
under *Which part went wrong*, below).

Run `tests.html` (served like the games) to check the matcher and everything
shared in `game-core.js` (scoring, stars, the comeback deck, the progress
graphics, the sound contract the mic games rely on), the syllable parser,
the spelling checker, the flash-card deck builders and the matching game's
distractor picker. It renders a pass/fail table with a summary line, and holds
its `load` event until then (60 s at most): headless Chrome's `--dump-dom`
reads the page right after `load`, before the async tests have finished.
It also fails on any text the site can say that has no recording (*Recording a
text*).

Three scripts in `tools/` run the checks headlessly, against a plain
`python3 -m http.server`:

| | |
|---|---|
| `tools/run-tests.sh` | `tests.html` in headless Chrome; prints the summary line |
| `tools/check-pages.sh <pages…>` | loads each page and reports console errors and CSP violations |
| `tools/boot-check.sh` | **starts every engine** against its real list, clicks a few steps through it, and checks the contrast of what it drew (below) |
| `tools/listen-loop.mjs` | replays recogniser output through the engines that listen (not Nonsense Words' self-checked games) and counts false rejects and false accepts (below) |

The last one exists for the gap the other two leave: `tests.html` covers
pure logic, and page loads stop at the sign-in wall, so an engine's `start()`
never runs on a real page without an account. A listener bound to an element
before the shell exists throws on the first card and passes both other
checks — which happened once.

**Contrast.** Every `boot-check.html` scenario also fails if something it draws
is hard to read (`tools/boot-contrast.js`). After each change to the page, and
once at the end, it takes each element in `#app` that holds text of its own, or
is a box with something typed in it, and compares its colour with the
backgrounds under it: 4.5:1, or 3:1 for large text. It does this with Cream on
and with it off, whatever the scenario was about, and names the element, the
two colours and which card colour failed. It reads colours only, so it does not
see edges or dots, a state only a pointer makes (`:hover`), or a state no
scenario reaches. Opacity is not counted and the end screen's stars are skipped.
The page has CSS transitions off so a colour caught mid-fade is not reported.

### The closed loop

`node tools/save-loop.mjs` answers the question the three scripts above
can't, because they never sign in: after students practise on shared
Chromebooks — answers, finished rounds, tabs hidden and closed, the network
dropping and stalling, Sign out and the next student signing in — does each
student's `students/{uid}` hold what that student did, does nobody see or
receive anyone else's work, and does Sign out always finish? Node 22, no
dependencies, no browser, about two seconds for the default 160 cases (plus
the directed ones).

**What is real:** `firebase-config.js`, `auth.js`, `adaptive.js`,
`word-lists.js` and `store.js`, unmodified, loaded into one Node `vm`
context per page. Sign-in is the wall's own button, Sign out the chip's own
button, and the student answers through `EIStore.record` and
`EIStore.finishRound`. **What is fake:** a virtual clock; a stub DOM; a
device with one `localStorage` for every tab and every student and one
`sessionStorage` per tab; one Firebase Auth user per device; and a small
Firestore server with merge writes, minimal rules and a network that can be
`ok`, `offline` or `stalled`. Offline, a write does **not** fail — it waits
for the network, as the real SDK's does, and is lost if its tab closes or
its student signs out first. One page's writes land in the order they were
issued, whatever latency each drew, because the real SDK sends one client's
writes from a single queue in `set()` order — `store.js` relies on that and
hands each write over at once rather than chaining it behind the last. The
fake checks itself at the start of every run, and `--fake-fault=merge`,
`--fake-fault=clock` and `--fake-fault=order` break it on purpose to show
the run goes red. A write issued at `pagehide` here is on the wire and lands
unless a case says to drop it (`close-fast` half the time, `lost-write`): a
real browser may never send it (no keepalive), and what is checked then is
that the next page does.

It plays eight families of seeded schedules (`--list`), then eight directed
cases (`first-fails`: two writes outstanding, the first refused, the second
landing, and the retry must not put anything back; `class-refused`: the
roster row changes after the page loads, the first save's class stamp is
refused, and the rest must still be sent and stored; `lost-write`: a page's
last write never leaves it, for an old record and a first-ever save, plus one
that lands with no reply heard and a word answered again while on the wire;
`dead-signout`: answers left by a sign-out with the network down are stored
after the student signs in again; `deleted`: a computer's copy does not bring
a deleted record back; `failed-history`: words answered on a failed-load page
leave the server's history of them alone; `second-tab`: a sign-out and another
student's sign-in in one tab reload the other; `old-tab`: a tab left open
answers a word another tab has since practised, and the newer record
survives), and compares the
stored documents with its own ledger of what each virtual student did:

- **C1 saved** — an answer on a page that loaded, followed by 6 s open with
  the network up or by a hide, close, reload or Sign out with the network
  up, is in `words[key]` with the right `n` and `r`. So is one that was not,
  once a later page of that student on that computer has stayed open 6 s with
  the network up (not promised with two tabs: one mirror between them). The 6 s is what the
  store promises (a save within 5 s of the first unsent answer) plus the
  slowest fake write and a margin — `OWED_OPEN_MS` in the tool.
- **C2 no leak** — a student's doc holds only keys they answered, and a
  page's `EIStore.allStats()` only its own student's keys.
- **C3 Sign out finishes** — within 10 s, offline or not, with the user
  signed out before the reload.
- **C4 rule 1** — a page whose first read failed (a dropped roster read too)
  writes nothing.
- **C5 the high-water mark** — `seq.at` (and `seq2.at`) never go down, and a
  reloaded page is at or past the mark and still offers every earlier list.
- **C7 sign-out leaves nothing, or keeps what is unsaved** — before Sign out
  the tool puts this student's `ei.plan.seen*` and `*Comeback:` keys, and a
  bystander's, in `localStorage`. With the network ok throughout, nothing
  keyed by the signed-out uid is left and the bystander's keys are all there;
  otherwise the `eiStats` mirror is still there. Planted:
  `signout-keeps-copy`, `signout-forgets-unsaved`, `refused-class-sticks`
  (D2, the directed case) in `tools/plant-faults.mjs`.
- **C6 totals** — single-tab cases. Two tabs of one student are known to be
  last-writer-wins on `totals`; that prints as a `~ known` line, not a
  failure.

Every failing line names the seed, the case, the family, the step, what was
expected and what was stored, and ends with its replay command:
`node tools/save-loop.mjs --seed=1 --case=4 --verbose` prints that case's
whole timeline — every write issued, landed, denied or lost, the stored
documents and every compare. `--root=DIR` runs it against another copy of
the five scripts (a fix, or a planted fault). The same seed gives the same
output byte for byte. The header of the file has the flags and the exact
rules of the fake.

Say It has no alignment to lose, unlike the fluency run. One word is on
screen at a time and the matcher **searches** the whole transcript for it
rather than walking a pointer down a list, so a filler, a false start or a
self-correction inside one utterance costs nothing: "um crab", "crab um"
and "cram crab" all match *crab*.

**On the multisyllable list only** (`join: true`), the same search closes up
a word the recogniser wrote as two. Chrome returns *upset* as "up set" and
*hubcap* as "hub cap" when it likes — its split, not the student's — so the
whole transcript with the spaces out, and each neighbouring pair, are
candidates too (the rule the one-minute run already had). It works inside
one result: "nap kin" said in a breath is *napkin*, but a pause long enough
for Chrome to finalise "nap" on its own is still a miss. That is why the
directions changed: they used to say "Say each part, then say the whole
word", with the mic live from the first sound; they now say to break the
word up in your head and say it whole.

It is off everywhere else on purpose. Those words are closed syllables, so
the parts said apart are the same sounds as the word. On the red words they
are not, and closing up would forgive the classic misreadings: "is land"
for *island*, "fat her" for *father*, "no thing" for *nothing*.

What did cost something was a final transcript with no attempt in it — a
filler on its own, a cough rendered as "uh", another student's voice. That
counted as a miss, and two of them showed the answer to a word nobody had
tried to read. `GameCore.isNonAnswer()` now excuses a transcript that is
**entirely** noise, from a closed set of non-lexical sounds (`um`, `uh`,
`er`, `hmm`, `huh`, `ah`…). Say It and Blend It both use it, and the fluency
run filters the same set out of every transcript before aligning it.

Two things keep that from forgiving real misreads. It fires only when every
token is noise — "um bled" is an attempt that got the word wrong, and
counts. And no token in the set is a word on any list, which a test checks;
"what" is deliberately excluded, since a student reading *put* as *what* has
misread it and a transcript cannot tell that from somebody asking a
question.

If a student's correct answers keep getting marked wrong, check the meter on
the mic-check screen first: a quiet input is an OS-level microphone setting
(ChromeOS → Settings → Device → Audio → Input), not something the page can fix.

### The second closed loop: sequences

`node tools/sequence-loop.mjs` answers what the save loop can't reach,
because it never opens the dashboard: when a teacher gives, changes and
removes sequences and students practise, do the dashboard and the student's
own home page **agree** about which list the student is on, which lists (and
which ways of that list, one at a time) they can play and which are finished —
with one sequence and with two — and is
that what *Sequences*, *A student's page*, *The class page* and *Saved
sequences* say? Node 22 and a Chrome (`CHROME=…`, as for the other scripts),
no dependencies, no server of your own: it serves the site itself on a free
port and runs headless Chrome under a virtual clock, so store.js's debounce
costs nothing. About 100 s for the default 64 cases on two cores.

**What is real:** the pages. `teacher.html` and `index.html` are served as
they are on disk except that their two gstatic Firebase tags become one
`tools/sequence-loop-fake.js`; each keeps its own CSP, and each runs in a
same-origin iframe of the harness page `tools/sequence-loop.html` — the
dashboard with `teacher.js`, each student's home page with `store.js` and
`practice.js`, and Student view at the address its button opens. The teacher
acts only through the dashboard's own controls, in both sections of a
student's page — Red Words and Other lists (Give Red Words, Use a saved
sequence, Copy from another student, Add a list, ▲ ▼, Take out on the Now, a finished or a later row (and now and then on every list in turn, which empties the section and ends in a Save that removes the sequence), the percent,
Move on now, Go back to this list, Put these in order, Save, Stop using this
sequence) — and Give a sequence to N selected, whose warning it reads; every
write goes through `teacher.js`'s own batch. A student
practises through their own page's `EIStore.record`, and a student set up on
the roster before signing in meets the real sign-in wall and its button.
**What is fake:** one Firestore (merge writes, `FieldValue.delete()`,
`where`, batches, minimal rules) and one Auth, shared by every frame; `confirm`
always says yes; `window.open` is caught so Student view opens in a frame.
The fake checks itself before every batch (T1–T10), and
`--fake-fault=merge|delete|where` breaks it on purpose to show the run goes red.

The **answer key** is the README written again — it never calls
`adaptive.js`: a ledger of every answer (a word is solid in the top box with
its last three right or 90 % right, see *Solid*; hard at 8 answers and not
solid, counted up to a quarter of the list), whole-word bars, the walk, the high-water mark, one way at a time
and the teaching order (the table under *Families and modes*, typed in again),
and each dashboard control as this README words it. After every step, for every
student:

- **S1 agree** — the Students row (Now on, Place, Red Words first, labelled)
  and the student's page (each section's rows, Now, the held line, the
  percent, the Now row's *"Open: … · Next: …"*) state the same place in each
  sequence as the key; the freshly loaded home page shows the key's open ways of
  each current list, *Lists you finished (N)* and the notice (*New list*,
  *New: Cards for …*); the dashboard's Now and Finished rows name the home page's tiles;
  Give's warning says what the key counts; and what was stored in `plan` and
  `plan2` is the plan the key expects. Every third home page load has had its
  notes removed first (a sign-out, another Chromebook), so *New list* is also
  read from the mark alone.
- **S2 only theirs** — the home page never shows a later list, a way of the
  current list not open yet, one never given, or one taken out (unless the
  other sequence holds it).
- **S3 independent** — a step on one sequence leaves the other's stored plan
  byte for byte and its place unchanged.
- **S4 no backwards** — replaying a finished list with misses never moves a
  student back, nor does any edit but Go back or a raised percent; Go back
  holds them through practice until Move on now; a stored mark never goes down
  for the same plan. And K1 as a property of the **home page**, after every
  Save, Give and Stop: worked out from what is stored (the documents and the
  student's own marks, with the key's walk — never from the dashboard's
  draft), every list in the finished fold before is there after, and every
  current list is current or finished after; a held list stays held. Exempt
  only: Go back, a raised percent, a list taken out, and the sequence Give
  replaced or Stop removed. The dashboard's own "at or past where they were"
  allows for the finished lists an edit took out (taking one out makes *List 3
  of 8* read *List 2 of 7*); the home-page check above is by list and allows
  nothing more.
- **S5 new plan, fresh start** — a sequence saved afresh has a setAt new for
  that field, and the student lands where the walk from its `at` puts them;
  Give starts each on the first list they haven't finished.
- **S6 each in its place** — `plan` holds only red lists and `plan2` none, and
  Add a list offers only its section's kind.
- **S7 before sign-in** — a roster-only student's first home page is what
  the dashboard's page for their roster row said; after they sign in, the
  dashboard's writes go to their assignment and S1 checks both sequences are
  still there.
- **S8 the preview** — Student view shows what the student's own page shows,
  and writes nothing.
- **S9 Say it on by default** — Say it starts ticked, not locked, in Add a list
  and Assign activities, with the line that says why it matters. The harness
  keeps that default, so every stored step and every saved sequence holds its
  list's Say it; the home page shows the Say it tile of each current list once
  it is open; no step is walked past with its Say it below the bar. Unticking
  it is pinned in `tests.html`.
- **S10 one way at a time** — every stored step and every saved sequence is in
  its family's teaching order; Add a list and Assign activities show their boxes in
  it; a way the student has played never disappears from the home page while
  they are on that list (read from one page load to the next, not from the
  key's rule); and the Now row's *"Open: …"* names exactly the ways the home
  page shows of that list. The student's practice includes *touch* (a few right
  answers on each open way below the bar: played, not finished) and *slip* (a
  way at the bar, with a played way after it, drops one word below), and the
  one-sequence family usually opens with Red Words given, its first way
  finished, the next touched, then the first slipping. It also includes
  *fresh* (words that had a miss first, then five right: solid only because
  *Solid* forgives old misses, up to exactly the bar; then, half the time, one
  of them misses and comes back with two right, not solid, or three, solid),
  and half the time the one-sequence opening finishes its first way that way,
  without the slip back, so the way is at the bar and the opening still tests
  S10. And *ghost* (words that are not on a list made solid under its id,
  enough to reach the bar if they counted; they must count nowhere), which the
  one-sequence opening also plays first half the time. Two more make words
  hard (8 answers or more): *set-aside*, up to a quarter of the list hard and
  just enough solid, so the student moves on; and *too-hard*, more than a
  quarter hard and one solid word too few, so they stay. The teacher also marks every hard Say it
  word through the panel's own button, or takes the marks off, and the key
  counts a marked word as solid on both sides.
- **S11 read it right** — the *Say it words to check* panel offers exactly the
  words the key says are hard and lists what it says is marked, and after a
  press the dashboard and the student's page still agree. The Now row's
  progress lines and the Students row's count, set-aside words included, are
  part of S1.

Eight families (`--list`) play seeded schedules: one-sequence, two-sequences,
teacher-steps-in, re-plan, bulk, roster-first, stop and hard-words. A student given Other
lists alone holds `plan2` and no `plan`; that comes about on its own. Every failing line names
the seed, case, step, expected and got, and ends with its replay command:
`node tools/sequence-loop.mjs --seed=1 --case=16 --verbose` prints that case's
whole timeline. `--root=DIR` serves another copy of the site (a fix, or a
planted fault). The same seed gives the same output byte for byte. A real site
fault the loop finds can be listed as **KNOWN** in `tools/sequence-loop.js`,
which prints `~ known` instead of failing; the list is empty. The headers of `tools/sequence-loop.mjs` and
`tools/sequence-loop.js` have the flags, the exact rules of the fake and the
checks.

### The emulator loops

The two loops above run against hand-written stand-ins for Firebase, whose
rules are far looser than `firestore.rules`. `tools/emu-loop.mjs` closes that
gap: the site's own pages, the real Firebase SDK and the real rules, against
the Firebase **emulators**. It does something through the page's own
controls and reads the result back another way.

| file | what goes in | what it is compared with |
|---|---|---|
| `tools/emu/signin.loop.mjs` | school, outside, look-alike and unverified accounts; two tabs, signing out in one and in as another student | the sign-in screen, and separately what the rules let each one read and write; whose page the other tab shows |
| `tools/emu/progress.loop.mjs` | flash cards rated with the real buttons, counted by the loop | the stored record, after a reload, after sign-out and in, on a second computer, after Home pressed straight after an answer (and after one whose save never left the page); the next student on the same computer |
| `tools/emu/teacher.loop.mjs` | dashboard actions: class, add, games, note, co-teacher, linked co-teachers (and a class another teacher made, which the link must not pass on), move, remove (also after a sequence given before sign-in; the student stays in their class, and another teacher's import skips them), a student in a class with no roster row (given a class-only entry; the import skips them), the admin's migration giving a placed student that entry, archive, Delete student (the admin's; a teacher is refused and not offered it), sequence, Student view, test student, teacher view saving nothing (only test-student mode saves); a stored name that isn't text; two teachers saving from pages loaded at different times; a student who arrived from another teacher's class | the student's home page, the stored documents, and who else can read them |
| `tools/emu/downloads.loop.mjs` | known class data | the two spreadsheets and the backup, read back |

**It runs on GitHub only** (`.github/workflows/emulator.yml`, every push), so
nothing is installed on anyone's computer. To try a change before it is on
`main`, push it to a side branch. A failed loop puts its reason in the run's
annotations. Only Google's sign-in popup and the project id are replaced
(`tools/emu/shim.js`, `harness.mjs`); Chrome is blocked from every Firebase
and Google API address, and a loop fails if a page asks for one.

`node tools/plant-faults.mjs` plants one mistake at a time in a scratch copy
and requires the loop that should notice to go red; GitHub runs it beside the
loops. `--list` (no emulator needed) checks that each planted line still
exists. Where self-heal would quietly repair a single planted fault (Remove
that deletes the roster row, a migration that skips the class-only entry),
the plant removes heal's create line too, so the loop has to notice. A new loop should come with a planted mistake. Five of them are the
sequence loop's (S10: a played way closing again, and steps written out of
teaching order; *Solid* that never forgives an old miss; words taken off a
list still counting toward it; and hard words set aside without the quarter
cap); they need only a Chrome, so
`node tools/plant-faults.mjs --only=played-way-closes,ways-out-of-order,solid-never-forgives,removed-words-count,hard-words-uncapped`
runs them anywhere.

`node tools/live-check.mjs` compares every published file with the repo.
`.github/workflows/live.yml` runs it after each push to `main`.

**Never weaken a loop to make it pass.**

### The listening loop, and recording takes

Every rule above is a trade between two errors: a **false reject** (the
student read the word right and was marked wrong) and a **false accept**
(read it wrong, marked right). Until now neither rate had been measured;
each rule was reasoned. Two tools make them measurable.

**`mic-takes.html`** is a teacher-only recorder (the auth wall, then
`EIAuth.isTeacher()`; anyone else gets "This page is for teachers."). It is
linked from nowhere — open it by its address. The teacher picks a list and a
script — `right` (read each word as written) or `wrong` (each word shows a
specific misreading to say on purpose, plus four noise items: nothing, a
cough, "um", "I don't know") — and reads. For each item the page opens a
recogniser **exactly as Say It does** (`lang` en-US, `continuous`,
`interimResults`, no `maxAlternatives`, `start()` with no track) and keeps
everything Chrome sends: every result event with its time from the word
appearing, every alternative with its confidence, errors, starts and ends.
Enter moves on (the session is stopped gently, so a late final is still
caught), A records the item again. **Download takes** saves one JSON file
(`tools/mic-takes/README.md` has the schema). It writes nothing to Firestore,
and nothing leaves the computer except the file the teacher downloads. Other
settings can be recorded as named variants without touching the games:
`nbest5` (five alternatives — the site reads only the top one, so these show
whether the right word was in the list when the top guess was wrong),
`on-device` (where the browser has it) and `biased-phrases`, labelled BIASED
for the reason above. An optional audio copy of each item goes only into a
separate "with audio" download, for replaying the same reads into the
recogniser under other settings later (`start(audioTrack)`, Chrome 135+).

The misreadings come from `tools/wrong-readings.js`, by rule from the
lists' own data where a rule gives a sensible one: a blend sound dropped or
swapped (*crab* → cab, clab), a final blend cut short (*gasp* → gas), the
nonsense word's twin on the list (*sug* → sig), the oi/oy read as another
vowel (*moist* → most), a syllable dropped (*fan·tas·tic* → fantic); for the
red words a small hand table of classic misreadings (*said* → sayed,
*island* → is land), then a short vowel for a one-vowel heart, then a
look-alike red word.

**`node tools/listen-loop.mjs`** is the closed loop. It replays event streams
through the **real** engines — Say It, the cards' Listen, One minute and
Blend It, with `game-core.js`, `word-lists.js` and the lists' real configs —
in headless Chrome, one iframe per case, through a fake recogniser and a
virtual clock (`tools/listen-fake.js`, self-tested on every run). A verdict
is read off what the engine **did** — the card turning green or red, the
"say it one more time" line, the rating button the flip pulses, the
per-word result One minute reports — never by calling a matcher. Two sources:

- **Takes** — every file in `tools/mic-takes/`, replayed with its original
  timing; the script is the answer key. These are measurements.
- **A virtual reader** with a recogniser model, for coverage and for now,
  when there are no takes. Every behaviour of the model is copied from a
  passage of this README or a boot-check case (late finals, revised
  interims, homophone spellings, contractions written out, *upset* as "up
  set", a nonsense word returned as the nearest real word, a quiet read at
  low confidence, an interim that passes through the target on the way to a
  misreading's final), and fifteen **directed** reads pin the cases this
  README names. Its numbers show the engines' **logic** under the model's
  stated assumptions. They are not measurements, and the output says so.

It prints, per mode and family, false rejects and false accepts with their
denominators, then every error with the target, what was said, the stream's
key lines, what the engine did and a replay command (`--case=N --verbose`
prints the whole timeline). For takes it also says, for each false reject,
whether the target was in a lower-ranked alternative or an interim — the
evidence for or against "top guess only" and scoring on interims.

**Judging a candidate rule.** `--rule=NAME` rewrites a few lines of
`blend-game.js` in memory (no file is edited; each rewrite must match exactly
once): `final-only`, `stable-interim`, `nbest`, `conf-low`, `conf-high`,
`no-quiet-rule`, and `same`, which changes nothing and must reproduce the
base run. Run the base with `--json=base.json`, then the rule with
`--against=base.json`: every verdict that moved is ranked better or worse by
the answer key. A listening rule changes only with that before/after — on
takes when there are any.

The default run's virtual counts are pinned in
`tools/listen-loop-pinned.json`, so a change that moves any verdict turns
the check (and CI) red until it is re-pinned on purpose with `--measure`.
About 45 seconds; `--list` names the modes, families, lists, rules and fake
faults; the header of the file has the rest.

**What it no longer covers (2026-12-16).** Nonsense Words' Say it, Blend it
and Cards do not listen (*Self-check*), so there is no recogniser behaviour
to measure there: `idsByList()` skips any list whose config sets `selfCheck`,
and skips retired modes except `nonsense/fluency` (`KEEP_RETIRED`), which a
student can still hold and which still listens. The Nonsense takes in
`tools/mic-takes/` are replayed into One minute only. The change took 1604
items down to 1226 in 826 cases (377 removed: the nonsense Say it, Cards and
Blend it items, 84 take items each and 41–42 virtual ones each), and **no
verdict on any remaining item moved** (the other 1226 matched one for one;
false rejects 29 of 770 and false accepts 75 of 456 on what is left). The
literal `--against=` refused the comparison, as it should, because the case
set is different by design, so the before and after were joined on (source,
mode, list, take file and number, target, kind, what was said). The re-pin
(`--measure`) removed exactly three mode/family cells from
`tools/listen-loop-pinned.json`: `say/nonsense`, `cards/nonsense` and
`blendit/nonsense`, each with its right, wrong and noise rows (24 cells
became 21); no other cell changed. The measurements that decided it are the
ones in *The sound check*; they came from this loop's takes, before the
change.

### The sound check

**`sound-check.html`** is a teacher-only page (the same auth wall as
`mic-takes.html`, linked from nowhere) for finding out whether a phoneme
model can do what Chrome's recogniser cannot: tell a right reading of a
made-up word from a wrong one. **Nothing a student sees uses it, and
nothing will:** on 2026-12-16 the teacher judged it not accurate enough to
build a game on and decided that students **check themselves** on Nonsense
Words instead (*Self-check*, below). It stays as a teacher-only page, kept
as the record of the attempt, for anyone who wants to try a better model.
It lets the teacher try it on a school Chromebook and read three things off
the page: does the model download and start, how long a word takes, and
whether the verdict matches what was read. Files:
`sound-check.html` / `sound-check.js` (the page), `sound-check-worklet.js`
(microphone frames), `phoneme-check.js` (the pure half, `window.EIPhoneme`,
also `require`-able from Node, tested in `tests.html`).

**Why.** Chrome's recogniser returns only real words, so "vab" comes back as
"fab" or "verb". On the teacher's real takes of the Nonsense list
(`mic-takes.html`, one adult speaker) it accepted **7 of 40** correct reads
and **7 of 40** vowel-swap misreads: no rule on its transcript can separate
the two. The same 40 + 40 reads, offline, through a phoneme CTC model and
scored by forced choice, were accepted **31 of 40** (right) and **2 of 40**
(wrong), and 0 of the 4 noise items. Through this page's own endpointing,
trimming and resampling (48 kHz decoded from the same recordings) it is
**30 of 40** and **2 of 40**, and the vendored onnxruntime-web running in
Chromium gives the same counts on those clips (1 of 84 verdicts differs from
Python's onnxruntime, a noise item; margins differ by up to 0.9, because the
INT8 kernels are not bit-identical across backends). These are one speaker,
offline, nothing yet measured on a Chromebook's microphone: that is what the
page is for.

**Forced choice.** The model's own transcript of a made-up word is full of
near misses ("pab" comes out "h ɑ b"), so comparing it to the word fails.
Instead the page asks which of a short list of candidate words best explains
the audio. The target is spelled as phones (consonants as written, `c`=k,
`x`=k s, `j`=ʤ, `r`=ɹ, `y`=j; `a e i o u` = æ ɛ ɪ ɑ ə), and the competitors
are the same word with each of the other four short vowels plus any other
Nonsense word one phone away (read from `WordLists`, not copied). Each gets
the CTC forward log-likelihood of its exact phone sequence;
`margin = ll(target) − max ll(competitor)`; the read is **right when
`margin > MARGIN`** (`EIPhoneme.MARGIN`, 0). An accent or a noisy room moves
every candidate's score together, which is why the ranking holds when the
transcript does not. The scoring was checked three ways: `tests.html` counts
every alignment by brute force on small matrices; a one-off script ran
`phoneme-check.js` over the offline experiment's 84 saved score matrices and
reproduced its margins to 1e-13 and its 31/40 and 2/40 exactly (that script
and the recordings are not in the repo); and the page was driven end to end
in headless Chromium (real model, real onnxruntime-web, Chromium's fake
microphone playing the recordings).

**The model.** `robg/speako-phoneme-recognizer` on Hugging Face,
`onnx/model_quantized.onnx` (355,216,594 bytes): an ONNX export, INT8 on the
MatMuls only, of `vitouphy/wav2vec2-xls-r-300m-timit-phoneme`, a wav2vec2
XLS-R 300M fine-tuned for TIMIT phones. **Apache-2.0.** The page downloads it
from a URL pinned to commit `ad0f63cd58fc1bb1e9c261a3b4135997a31c2e58` and
refuses it unless its SHA-256 is
`1e03fc69aa5be1f365a94ffa17c060feafdadb626b8a662b7ba6b36cb9f0577e`. Both
live in `EIPhoneme.MODEL`; to move to another revision change them together
and redo the check below. The 44-score vocabulary (CTC blank `[PAD]` = 41) is
copied into `phoneme-check.js` from that revision's `vocab.json` (SHA-256
`27effdfa…b6d76d`) rather than fetched. Input is 16 kHz mono float32,
normalised to zero mean and unit variance over the clip, shape `[1, N]`
(input `input_values`, output `logits`).
The download starts only when the teacher presses **Load the model**, is
checked, and is kept in the browser's Cache Storage (`ei-sound-check-model-v1`)
so the next visit does not download it again; a saved copy is re-checked every
time it is read and dropped if it fails. Stored as a `Blob`: Chrome refuses
`put(new Response(<355 MB Uint8Array>))` with "Unexpected internal error".
A private window has a small quota, so the copy may not keep there; the page
says so and carries on. **Memory is the thing to watch on a small
Chromebook.** The file is held whole, copied to hash it and copied again into
the runtime; in headless Chromium on Linux the browser's processes held about
1.2 GB more than an idle page (summed resident size, so it overcounts shared
pages) and stayed there while the model was loaded. A 4 GB Chromebook may
struggle; the page shows the browser's reported memory and any load error.

**The one dependency.** This site has no libraries; this page needs a
WebAssembly runtime, and writing one is not an option. `vendor/onnxruntime-web/1.31.1/`
holds onnxruntime-web **1.31.1** (MIT, Microsoft; from the npm tarball,
`sha512-5GeH+bWQ…k82URw==`), only what the CPU/WebAssembly backend needs:
`ort.wasm.min.js` (54 KB), `ort-wasm-simd-threaded.mjs` (25 KB),
`ort-wasm-simd-threaded.wasm` (14.8 MB), and `LICENSE` (the npm package
ships none; this is the repo's MIT text at tag v1.31.1). It is vendored and
pinned rather than loaded from a CDN so the page works on a school network
that blocks one, behaves the same every day, and the CSP can stay narrow
(`script-src 'self' 'wasm-unsafe-eval'`). To update: take the three files from
`dist/` of the new tarball, change the path in `sound-check.html` and `ORT_DIR`
in `sound-check.js`, and redo the checks. WebGPU is not offered: it needs a
second 29 MB runtime build, ONNX Runtime's WebGPU backend has no kernel for the
INT8 ops this model uses (`MatMulInteger`, `DynamicQuantizeLinear`; they would
fall back to the CPU one op at a time), and many Chromebooks have no WebGPU.
**Threads:** more than one needs `SharedArrayBuffer`, which needs the page
served with COOP and COEP headers, and GitHub Pages cannot send headers. So
`numThreads` is 1 unless `crossOriginIsolated`, and the page says "1 thread".
In headless Chromium on a 4-core PC that is about 1 s of model time per
1 s of audio.

**What the page does.** It reads the Nonsense list in order or shuffled, as
written ("right") or as a wrong reading to say on purpose (the `twin` /
`vowel` reading `tools/wrong-readings.js` makes for `mic-takes.html`, so the
answer key is known). It opens the microphone with echo cancellation and noise
suppression on, takes 20 ms frames from an AudioWorklet, and waits for the
word with an energy endpointer (`EIPhoneme.makeEndpointer`): the first 300 ms
of each word are ignored (the real takes open with a loud burst, most likely
the Enter key, louder than the word itself; without this it was taken for
speech), speech starts after three loud
frames, a soft tail still counts, a burst under 100 ms is dropped, it stops
600 ms after the speech ends or 3 s after it began (8 s of nothing gives up),
and the clip is the speech plus 300 ms each side. Enter or the Stop button
ends listening at once; Enter again moves on; A records the word again.
It shows the verdict, margin, next-best word, the model's own transcript, the
target's phones, the model time and the clip length, and a running tally
against the answer key. **Download results** saves one JSON
(`ei-sound-check/1`): every item's target, script, verdict, margin, scores,
transcript, timings and stop reason, plus the device, runtime and model
details. **No audio**: the page keeps the clip in memory only until it has
been judged. Nothing is uploaded, nothing is written to Firestore; the one
request that leaves the machine is the model download (no cookies, no
referrer).

**CSP.** `mic-takes.html`'s, plus `'wasm-unsafe-eval'` in `script-src`
(compiling WebAssembly), `https://huggingface.co https://*.hf.co` in
`connect-src` (the pinned URL answers with a redirect to Hugging Face's file
servers, today `us.aws.cdn.hf.co`, and every hop of a redirect is checked;
the subdomain has changed before and varies by region), and `media-src` cut to
`'self'` (nothing is played). `tools/check-pages.sh` lists every `*.html` itself, so this page is
covered without being added anywhere; it must stay clean, so nothing heavy
may happen before a click. The
script tag for `ort.wasm.min.js` only defines `ort`; the `.wasm` is fetched
when the model is loaded. `tools/live-check.mjs` now includes `vendor/`.

**Not done / next.** Nothing here feeds a game, and by the teacher's decision
of 2026-12-16 nothing is planned to (*Self-check*). If a better model ever
makes the verdicts hold up, wiring it into a mode is a listening rule and
changes only with a before/after from `tools/listen-loop.mjs`, per
`CLAUDE.md`; it would replace `selfCheck` on a list, not sit beside it.

### Self-check (Nonsense Words)

**What it is.** On the nonsense list the computer does not listen. A list
whose `modeConfig` sets `selfCheck: true` for a mode (Say it, Blend it and
Cards on Nonsense Words) is played by reading the word aloud and judging
yourself. The engines read the flag (`cfg.selfCheck`, `SELF_CHECK` in each);
none of them tests a family name, so a list that *can* be judged by ear
would just not set it.

**Why (2026-12-16, the teacher's decision).** The measurement under
*The sound check*: on the teacher's real takes of this list a correct reading
and a vowel-swapped misreading were about equally likely to be scored right,
in every game: Say it 7 vs 7 of 40, Cards 14 vs 15, Blend it 15 vs 15, One
minute 9 vs 7. Chrome's recogniser returns only real words, so nothing on a
transcript can separate them. A phoneme model was tried on the same takes
(`sound-check.html`) and was not accurate enough either. A mark that is right
as often as it is wrong teaches a student nothing, so the nonsense words are
kept (they are the only list where nothing can be read by sight) and the
student is the judge.

**The flow, Say it** (`blend-game.js`): no microphone, no permission prompt,
no recogniser, no Voice button, no Hear it. The word shows. The student reads
it aloud and presses **Check** (the button, or Space or Enter). The check
plays the word's sounds, one clip at a time, the letters lighting as each
plays (the same clips and `GameCore.tapPieces` as *Tap to hear*), and then
the whole word from its recording, every letter lit (*Word clips*). Without
the sound clips it is just the word. **✓ Got it** (key 1) and **✗ Not yet**
(key 2) are there from the moment of Check, and pressing one cuts the audio
off. **Hear it again** (the button, or H) appears then too, and only then. A
tapped sound is followed by the word. Got it counts right, with the streak, points and stars of Say it;
Not yet is a miss, and the word comes back in the round and the comeback pass.
The result is reported like a card rating: `onResult(word, true, 0, null)` for
Got it and `onResult(word, false, 0, null)` for Not yet. Neither carries a time
(*Timing*, below). There is no `onHeard`
and no error kind, because nothing was heard.

**The flow, Blend it** (`blend-it-game.js`): the sounds play as before (spread
out, then closer). The student says the whole word and presses **Check**
(enabled once the sounds have played). The word appears with its sounds lit,
as in Blend it's reveal, is then spoken from its recording, and then the same
Got it / Not yet pair appears, with **Hear it again** (the button, or H).
**Sounds again** before Check plays only the sounds; H does the same whatever
has the focus, and after a click the focus goes back to Check, so Space still
checks. It is not timed: the
clock would include the prompt and the blending.

**The flow, Cards** (`card-game.js`): the cards already were self-rated. Only
the optional **Listen** hint goes: `listenAvailable()` is false under
`selfCheck`, so no toggle, no pulse, no recogniser, and a stored
`cardListen=1` is ignored. Other lists keep Listen. The word is heard when
the card is flipped, again after Not yet, from **Hear it again** (or H) and
after a tapped sound: nothing before the flip.

**Not yet says it once more.** In all three, the word is said again just
after the "not yet" beep, so the last thing the student hears is the word, and
they have time to say it back. Say it and Blend it move on after 2.6 s
instead of 1.6; the cards wait for Next anyway, except in the speed round,
which waits the same 2.6 s. Where there is no recording, the pace is as it
was.

**Timing.** Say it and Blend it report no `ms` on Got it or Not yet. (Say it was
timed to Check briefly on 2026-12-16 and was changed back.) The clock would run from the word showing to
Check, which includes the student reading it aloud and reaching for the button.
That puts most Got its over `adaptive.js` `SLOW_MS` (2.5 s), so words would
never become solid and a sequence could stall on Nonsense Words. Say it sent no
time before the self-check, and sends none now. `tools/boot-check.html`
(`say-nonsense`) fails if a time comes back. The cards keep their own flip
timing (`GameCore.timedMs`).

**Keys.** After Check, focus moves to the rating row, not to Got it, so a
second Space (or Enter) cannot rate the word the student has only just
checked. The handler ignores Space and Enter whose target is a button;
**1** and **2** work anywhere.

**Dashboard and home.** `WordLists.needsOf(family, mode)` is the mode's
`needs` ("mic", "headphones" or "") with the family's own override
(`needs` on the family): Say it and Blend it on Nonsense Words are both
headphones. Say it needs no microphone there, but since 2026-12-30 what the
student checks themselves against is heard. The home page's chip and the dashboard's picker read it. One
minute on Nonsense is retired (*Retired modes*), so the order there is Blend
it → Say it → Cards.

**Tests.** `tests.html` pins both flags (which lists have them, that no other
does, the intro copy), `needsOf`, the word-clip player and the manifest
against the list. The `*-word` cases in `tools/boot-check.html` drive the
recordings through all three engines: nothing before the try, the right word
after it, nothing on the next card or the end screen, and no button without a
file. The flow itself is driven there too, through the real engines with no
recogniser: `say-nonsense`,
`say-nonsense-keys`, `say-nonsense-quiet`, `blendit-nonsense`,
`blendit-nonsense-again`, `cards-nonsense`, and three cases that count
`FakeSR`, `getUserMedia` and `EIListen` and must see none (`nomic-say-nonsense`,
`nomic-blendit-nonsense`, and `cards-nonsense` itself), against
`nomic-control` and `cards-listen`, which prove the counters do see a
listening game. The listen loop no longer replays Nonsense Say it, Blend it or
Cards (*The listening loop*).

### Which part went wrong

A red ✗ tells a student they were wrong, not *which part*, and for a reader
guessing at blends or sliding off vowels that is the only part worth
knowing. `GameCore.diagnose()` lines up what the mic heard against the word
on screen, sound by sound, and names one thing:

| kind | what it means | what the student sees |
|---|---|---|
| `blend` | the blend being practised came back wrong | Look at the blend: **bl** |
| `sound` | the sound the list exists for is missing | The **oi** sound is the key |
| `vowel` | one vowel swapped for another | Check the vowel: **e** |
| `consonant` | one consonant swapped for another | Listen to the **s** sound |
| `missing` | a sound was dropped | You dropped a sound: **st** |
| `extra` | a sound was added | That's one sound too many; for an ending, You added an ending: **s** |
| `other` | right sounds, wrong word; an everyday irregular word was heard; the speech was nothing like the word; or the word came in pieces | Read it slowly, left to right |

One answer, never a list. A wrong reading usually has one cause, and three
guesses at once is how a hint becomes noise. The rules are tried in the
order a teacher would look — the blend on the page first, then the target
sound, then the vowel, then the rest — so on the Blend Words list "gasp"
read as "gas" points at the blend, and everywhere else at the dropped **p**.
A list that teaches one sound (oi / oy) has no blend, so Say it passes a
`blendLength` of 0 there and names the sound: it used to read the first two
letters as a blend and say "Look at the blend: co" for *coil* read as "call".

Three answers come before the sound-by-sound comparison, because there it
would blame a part the student read right, or never tried: an added ending, a
common irregular word (both 2026-12-30) and speech that is nothing like the
word (2027-01-02).

**An added ending** (*makes* for make, *costs* for cost, *hoping* for hope):
the word on screen was read, so the message names the letters added. It is
judged by spelling, and a short word has to double its last letter
(*hopping*): *hoping* for **hop** is a vowel read wrong. **A common irregular
word** heard (*great*, *one*, *they*, *both*, *died*): the sound rules read it
wrong ("great" as "greet"), so grape read as "great" said "Check the vowel".
No part is named. The list is `IRREGULAR_HEARD` in `game-core.js`, built from
the everyday words one sound from a list word whose real sounds differ from
`phonemes()`; a word left off it only means the old hint. Neither changes what
counts as right.

**Speech that is nothing like the word** (*banana* or "I don't know" for
**dark**) names no part either, not even the blend or the target sound. The
first difference used to be reported as if the student had tried the word:
*banana* was "That's one sound too many", "I don't know" was "You dropped a
sound: d", and the dashboard counted each as that kind of error. `farOff()`
looks at two things. A phrase is not a try at a short word: only its closest
word is compared, and that one can be near by luck (*know* for **snow**). So
more than two different words is too far, or, for a long word, more words than
it has vowel sounds. Fillers such as "um" don't count. Otherwise the closest
word is a try when at least half of the word's sounds were heard and the
changes are fewer than the word has sounds, or when more than one sound was
heard and no more than two thirds of the word changed. The second test needs
two sounds because one vowel is always close to a short word. A plain distance
limit would not do: *sought* for **spot** and *clam* for **crab** are as far
off as some unrelated words, but half the word is there and the blend is the
right thing to point at. A word read in pieces ("fan tas tick", "nap kin")
gets the same hint (`diagnose()`): when the words put together are nearer than
the closest one, the sounds one piece lacks were not dropped.

Measured before and after on every Say it list (2027-01-02): of 309 misreadings
(`tools/wrong-readings.js`, which covers four of the nine lists, and the
teacher's real "wrong" takes) 309 named a part before and 304 after; of 1,609
likely misreadings written out for all nine lists, 1,553 before and 1,448
after, and those that lost it mostly have two parts wrong, are a fragment of the
word, or are words the sound rules misread (*so* for **show**); of 3,587 unrelated single words 3,587 before and 111 after; of 1,934
unrelated phrases 1,893 before and 47 after; "I don't know" names no part on any
of the 276 words. What is still named is an unrelated word that happens to share
half its sounds (*stop* for **spot**). It changes only the hint and the kind
counted, never what is right.

Spell it's sound boxes call `diagnose()` on what the student typed, with
`typed: true`, which skips all three: they are about reading out loud. "fear"
typed for **far** is a wrong vowel, not a word to read slowly.

It is built on `phonemeSpans()`, which is `phonemes()` with the letters kept:
each sound carries the slice of the word that spells it, so the reveal can
light up **cr** rather than say "the second phoneme". Silent letters fold
into the sound before them, so every letter belongs to something.

**Endings are read only at a marked boundary.** The encoder has no
morphology, and a rule on every word-final -ed would turn *shed*, *bed* and
*red* into two sounds. So the Endings list marks the boundary (`"jump+ed"`),
`WordLists.endingAt()` hands its position to `phonemeSpans`, and only there
does the suffix get its real sound, decided by the last sound of the base:

- **-ed** is /ɪd/ after /t/ or /d/ (*landed*, *tested*), /t/ after a
  voiceless sound (*jumped*, *wished*), /d/ otherwise (*filled*).
- **-s** is /z/ after a voiced sound (*hands*), /s/ after a voiceless one
  (*jumps*).
- **-es** is /ɪz/ (*wishes*), **-ing** is /ɪŋ/.

`diagnose()` reads what was heard with the same ending as the word on screen,
so *witches* for **wishes** is one wrong sound, not most of the word
(`heardPhonemes()`).

The ending stays one piece (`j|u|m|p|ed`), so tap-to-hear plays the -ed of
*jumped* as one /t/ and "You dropped a sound: ed" points at the whole
ending. A word with no mark encodes exactly as before: on the day this went
in, every one of the 481 words on the other lists encoded the same before
and after. `game-core.js` loads before `word-lists.js` on `tests.html` and
`mic-takes.html`, so it reads `WordLists` when it encodes, not when it
loads.

The first miss doesn't get any of this — just "I heard: *bred*", because the
student is about to retry and an unasked-for hint slows that down. The
reveal is where it lands: the letters turn gold, the message appears under
the word, and with **Voice** on it is read out as one sentence after the
word ("The word is, crab. Look at the blend, cr. Now you say it.").

### Saying it back

After the second miss the word is **always** read aloud, Voice on or off
(2026-12-01). The student who has just missed a word twice is the one who
most needs to hear it, and Voice starts off, so before this most students
only saw the word for two seconds. Then the student says it once: "The word
is **crab**. Now you say it." The mic judges the say-back with the same
matcher as an answer, except that an unsure read of the right word is good
enough. Right: "Good." and on. Wrong: the word is read again and they get one
more go. Two wrong say-backs, a Skip, or ten seconds with no match moves on,
so it never traps a student. The ten seconds start again when the student taps
a sound, presses Hear it or Hear yourself (and once more when the recording
ends), or gets a wrong say-back: they are for a student who has stopped, and
it used to move on in the middle of a tap. They don't start until the
reveal has been read out (the recordings and their pauses take a few seconds),
and they don't run while the page is hidden.

The say-back is practice, not an answer. The miss was already reported with
the reveal, and nothing in the say-back touches the score, the streak, the
comeback deck or the student's record: getting a word after being told it
isn't knowing it. The listening path never reads a made-up word aloud
(`speak: false`, and it plays no recording either: `wordClips` is read only
under `selfCheck`, because an open microphone would hear the clip); the
student says it back from the letters. `tools/boot-check` drives both
paths (`say-back`, `say-back-miss`).

The say-back is judged on a fresh recogniser session. A spoken reveal
ends the old one anyway; a made-up word has no spoken reveal, so
`startSayBack` ends it itself, and a wrong say-back on a made-up word does
the same with a 900 ms pause. Without that, whatever the student was still
saying from the miss reached the say-back before they had seen the word,
and Nonsense Words gave two quick "Not quite"s and moved on
(`say-back-nonsense`, 2026-12-01; Nonsense Words has no say-back now, being
self-checked, and `say-back-quiet` keeps the listening path under test).

The end screen's missed-word chips carry the kind of error too, so a round
that went wrong in four different ways looks different from one that went
wrong the same way four times.

### Scoring

Each correct word is worth 10 points times a **combo multiplier** driven by
the streak: ×1 to start, ×2 from a streak of 5, ×3 from 10 up (capped
there). Every 5th in a row is a milestone — +25 bonus, an "N in a row!"
banner, confetti in the word card, and a fanfare. A wrong
answer or a Skip resets the streak and multiplier; a "×2 combo!" badge under
the Streak stat shows the tier. The end screen adds a **0–3 star rating** (3
at 90 %+, 2 at 70 %+, 1 at 50 %+) and a "Perfect round!" when every word was
said right (and, only then, confetti). A round ended before anything was tried
has no summary line (it read "0 of 0 words (0%)"). The scoring math is a pure
function (`Core.pointsFor()` in `game-core.js`) covered by `tests.html`.

**One press of Skip is one skip**, in every activity that has Skip
(`Core.onePress`, registered on the button before the engine's own listener):
the second click of a double click, and the repeats of a held Enter, used to
skip the next word too and store it as a miss though nobody had seen it. In
One minute, where Space skips, a held Space skips one word.

### Correct/wrong feedback

Right and wrong answers are shown visually — a green "✓ +10" or red "✗"
pop-up over the word, plus a matching glow on the card and colored status
text — so nothing depends on the student hearing anything.

The **Voice** button (default **Off**, remembered per device like the other
settings) turns on a short spoken coach on top of that: quick praise on a
correct answer ("Nice!", "Got it!"…, with a bigger call-out every 5-streak),
and the hint about which part went wrong after the second miss (the word
itself is read then whatever the setting; see *Saying it back*). The next
word waits for the praise to finish (3 s past its beat at most), because a
new card cuts off whatever is being said. Press **H** any time during
play to hear the current word again — same as clicking "Hear it" —
regardless of the Voice setting. Neither the key nor the button does anything
while the word is answered and its feedback is showing. Hearing it is help, not a first try
(Jonathan, 2026-12-03, review M4): a word said right after Hear it still
shows Correct and scores, but it is reported as **not** first try, so it
can't make a word solid or take it out of the comeback deck. To the
scheduler that is the same as a word read right on the second try: a miss
(see *Adaptive practice*), so a word a student keeps needing to hear comes
up more and shows in Trouble spots. Before this a
student could press Hear it, repeat the word, and finish a list without
decoding any of it. The flag is per word (`helped`, cleared in `render()`).
**Hear yourself** reads the word too, after the recording; it only ever
reads the word the recording is of, since pressed during the feedback
after a right answer it used to finish on the next word and read that one
out before the student had tried it. (`say-hear-help`) All of it is the
recorded voice (*The speaker*). Only the fallback uses the browser's:
`Core.voice` in `game-core.js` picks the best `en-US` one, preferring
Chrome/ChromeOS's natural voice over the flat default, and re-picks once
Chrome finishes loading its voice list.

## Flash-card game

> On this site the flash cards run through `practice.js` like every other
> game — one list per round, drawn by the adaptive scheduler, results
> reported to the student's record. The `decks` picker described below is
> the engine's own start screen, used when a page calls `CardGame.start()`
> directly; `cards-game.html` doesn't, it plays whichever list `?list=`
> names.

`card-game.js` is the third engine, and the only one that doesn't judge the
answer itself. It drills **sight recognition** — knowing a word without
working for it. It began as a red-word game, for words the decoding rules lie
about; every list can be played this way now, because reading a decodable
word without stopping to decode it is what makes reading fluent. Whether the
student knew the word on sight only the student can answer, so the game asks
them:

1. The word shows on a card. The student reads it out loud.
2. They flip it (Space, or click the card). **Only now** is the word spoken —
   hearing it first would hand over the answer and turn the drill into
   repeat-after-me.
3. They rate themselves: **Got it** (`1`) or **Not yet** (`2`).

No mic and no typing, so it works on a Chromebook with a dead microphone. The
flip says the word, so `needs` is headphones and the first step on the start
screen asks for them (2027-01-02). A list where nothing would be said
(`speak: false` and no `wordClips`) leaves the step out.

A page passes decks rather than one word list:

```html
<script src="card-game.js"></script>
<script>
CardGame.start({
  title: "Red Words",   // glyph: "layers" adds a line icon after it
  intro: "…",
  note: "<p>What a red word is…</p>",      // optional micro-lesson, HTML ok
  decks: [{ name: "List 1", words: ["you","should", …] }, …]
});
</script>
```

With more than one deck the start screen grows a picker and the engine adds
two decks of its own: a random **Mixed** 20 from everything (re-drawn every
round) and one **All words** deck. The last-picked list is remembered per
device. A single `words:` array works too — the picker then never appears.
Deck lists are deduplicated per round, because printed word lists repeat
words across lists on purpose.

`cards-game.html` serves every family's cards mode, taking the list from
`?list=`. Two config keys are worth knowing:

- `speak: false` — the speaker is never handed the word. The nonsense-word
  list needs this: nothing under `audio/say/` says a made-up word, and a
  synthesiser handed "vab" guesses, wrong often enough to teach the wrong
  answer. Directions are still read aloud.
  By itself the key leaves the flip silent, with no "Hear it again" button.
- `wordClips: true` — beside `speak: false`, the word is said from a
  recording instead (*Word clips*). The button comes back, on a flipped card
  whose word has a file.
- Syllable-dotted entries (`fan·tas·tic`) show plain on the front — the
  student has to read it cold — and chunked on the back, where the split
  earns its keep. The plain word is what gets spoken, rated and stored.

The ten red-word lists live in `data/red-words.md` as the source of
record; the arrays in `word-lists.js` are that file transcribed, so
corrections belong in both.

**Wording that isn't "on sight".** The end screen says *You knew X of N words
on sight* only for real words flipped and rated. Split it says *You split X of
N words right* and hides the Fast figure (there is no clock to be fast on, so
it always read "0 of N"), and its card front says *Then check the split.*
instead of telling the student to flip. A self-checked list (Nonsense Words)
says *You read X of N made-up words right*: nobody knows a made-up word on
sight.

**Not yet waits.** The card stays until the student presses **Next**, except
in the speed round (*Fixing a missed word*).

**The spelling-out waits for the mic.** After Not yet on a red word the card
spells it ("s. a. i. d. said", one recording, up to about 8 s when slowed). In the speed round a
missed card moves on by itself (elsewhere Next cuts the voice off), and the
next one used to come up 1.6 s later: the voice talked over it, and with
Listen on the mic opened on the computer's own voice about 400 ms after
that. `scheduleNext()` keeps its 1.6 s beat and then waits until the speaker
is no longer busy (checked every 120 ms), for at most 9 s
(`SPEECH_WAIT_MAX`) so a voice that never reports it has stopped can't stall
the round. It waits after a speed-round Not yet, Listen on or off, and
whenever Listen is on. Got it with Listen off keeps the old pace, because
the speed round is about pace. End practice still ends the round at once. These
are the `cards-red-spell` and `cards-red-spell-quiet` cases in
`tools/boot-check.html`, and "cards speed round, voice" in `tests.html`.

Scoring, streaks, stars, the missed-word list and the comeback deck all match
the other two engines exactly. A skipped card counts as missed, and ending a
round early scores only the cards actually seen.

One thing to know as a teacher: the score is a **self-rating**, so it
measures honesty as much as reading. That's the trade the format makes —
nothing can listen to a student read "Wednesday" and tell you they knew it
on sight rather than worked it out. The start screen asks for honesty
directly ("Be honest. Did you read it right?") in its last step.

## Matching game

> Same arrangement as the flash cards: `match-game.html` plays the one
> list `?list=` names, through `practice.js`, and reports first-try picks
> to the student's record. Its comeback deck is separate from the cards'
> on purpose — they're different skills.

`match-game.js` is the checked counterpart to the flash cards: the computer
says a word and the student picks the printed word that matches, out of six.
Same skill, but the game knows whether they were right instead of taking
their word for it. Mic-free, so it works in a loud room.

```html
<script src="match-game.js"></script>
<script>
MatchGame.start({
  title: "Red Words: Match it",   // glyph: "target" adds a line icon after it
  intro: "…",
  note: "<p>…</p>",                      // optional micro-lesson, HTML ok
  choices: 6,                            // tiles per word (default 6)
  decks: [{ name: "List 1", words: [ … ] }, …],
  homophones: [["to","two"], …],         // never shown together
  sentences: { to: "I need to finish my homework." },
  pairs: { hope: ["hop"], … }            // close partners (see Close pairs)
});
</script>
```

Decks, the picker, Mixed/All words, the comeback deck and the scoring all
work exactly as in `card-game.js` — both reach the same code in
`game-core.js`. Two tries per word: a wrong tile greys out and stays on
screen (so the retry narrows the field instead of being a coin flip), and a
second miss gilds the right one, says it slowly, and waits for the student to
click it (*Fixing a missed word*). Only a first-try pick clears a word from
the comeback deck.

### Picking the wrong answers

The whole difficulty of the game is in **which wrong words it shows**. Six
random words off the list can be beaten without reading — the first letter
is enough. So `nearestWords()` ranks the list by how confusable each word is
with the target (edit distance, then shared opening letters, then length),
and the tiles come from the top of that ranking. For red words that gives
exactly the sets students really mix up: `should` with could/would/said,
`through` with though/although/enough, `there` with where/here/were. Getting
it right means reading to the end of the word.

Pushed all the way, the same idea breaks the game: the most confusable word
of all is a **homophone**, and no amount of listening separates "to" from
"two". Any word list with a homophone pair needs both guards:

- `homophones` groups words that sound alike. No two members of a group ever
  appear on screen together — enforced as the set is built, so it also stops
  two *distractors* pairing up (`to` and `two` as wrong answers under some
  third word), and it catches "resumé"/"resume", which are the same letters
  once the accent is stripped.
- `sentences` gives a word a spelling-bee read — word, sentence, word — so
  the student hears *which* word it is rather than inferring it from what
  isn't on screen. Every homophone-group member needs one. They also settle
  heteronyms: the recording of "does", "live" or "minute" says one of its two
  readings (set by hand in `PRON`, `tools/kokoro-say/build.py`), and the
  sentence shows which word is meant.

This is not hypothetical for the red-word lists: `to`/`two` are both on
List 1 and `there`/`their` both on List 2, so without the guards the very
first list deals unanswerable items. `tests.html` draws every word of those
two lists 40 times over and fails if any tile set holds two words that sound
alike.

Distractors normally come from the round's own list, so the wrong answers are
words the student is working on (the pattern lists add *Close pairs*, below).
A round too short to fill its tiles (a three-word comeback deck) widens to the
whole word list. So does a set the round's words can't fill because too many
of them sound alike (a red comeback deck of to, two, there, their, they're and
your has only one of each to offer): the empty places are filled from the whole
list, still never two that sound the same (`topUp()`).

`match-game.html` serves every family's Match it mode except the nonsense
words, which have none — the game works by *saying* the word, and it hasn't
been built to take that from the recordings of the 40 made-up words (*Word
clips*), though they exist. Syllable dots are stripped
on the way in: a dotted tile would both give the split away and mark that
tile out from its distractors.

Cards and Match it on the same list keep **separate** ids, stats and
comeback decks, on purpose: knowing a word on sight and picking it out of
five look-alikes are different days' work.

### Close pairs

The round's own list can't supply the near miss a pattern list needs: every
word on Silent e has a silent e, so *hope* never sat beside *hop*, and a
student could answer without looking at the thing being taught.
`CLOSE_PAIRS` in `word-lists.js` gives every word on the nine pattern lists
one or two real words to sit beside it, passed to the engine as `pairs`.
Nearly all differ in exactly what the list teaches (*hope* / *hop*, *ship* /
*sip*, *jumped* / *jump*). The exceptions have no better real word: *grin* /
*green*, *stem* / *steam*, *drum* / *dream* and *plum* / *plump* keep the
starting blend, *lump* (*limp*, *lamp*) keeps its ending blend and *broil* /
*boil* keeps *oi*.
The word lists are the teacher's and don't change. Red Words passes none: its
lists already hold look-alikes.

- **A set is three pairs, not one** (`pairedTiles`). If only the answer had
  its twin on screen, the twin would give the answer away.
- **Partners are asked for too** (`withPartnerTurns`). A partner that was only
  ever a wrong answer would teach "always pick the one with the e". So a full
  round gets one extra turn for every six list words, asking for a partner:
  never first, never within two turns of its own list word, never two in a
  row. *Words you missed* and *Practice missed words* add none.
- **Partners are not list words.** An extra turn scores, counts on the
  student's end screen and can be practiced again if missed, but it is never
  reported to the record, saved to the comeback deck or counted in the round
  total the teacher sees.

To add one: never a word that sounds the same as its list word, or as anything
else that can share the screen (one map serves every family, because finished
lists' words come back in other rounds), never a heteronym, nothing crude. Say
the partner alone and out loud first: the computer says it to a teenager with
nothing around it, so a slur, or a word that comes out as a swear, is out
however plain it looks. `tests.html` keeps a short blocked list; it is a
backstop, not the check. It also compares sounds with `phonemes()`, which
can't tell *car* from *care* or *her* from *here*; it names those two as
known.

### Words in context

Once a word is solid on its own, the next question is whether it survives a
sentence — where a word actually gets read, and where a student who has
memorised a shape rather than a word comes unstuck. On lists that carry
sentences (the red words and oi/oy), **one card in three** shows a mastered
word inside its sentence on the front, the word in full weight and the rest
muted. The back is the word alone: the sentence was the question.

Three gates, all deliberate. The word must already be solid to the
scheduler, so this reads as a step up, not the game getting harder; the
counter advances only on cards that *could* have shown a sentence, so "one
in three" means one in three of those; and the speed round is exempt, being
about reading one word fast.

The bold lands on the word and nowhere else — a word-boundary match, so
"one" doesn't light up inside "money", and case-insensitive, so a
sentence-initial "The" still matches "the". A test walks every sentence a
card can show and checks the word is actually in it.

### Listen (optional)

Off by default and remembered per device, like Shuffle and Voice. With it
on, the mic keeps whatever the student said while the card was face up; on
the flip the back shows "I heard: *could*" and **pulses** the rating button
it thinks is right. The student still presses one — the self-rating is still
the score, and a pre-pressed suggestion would quietly take the game over. No
transcript means no line and no pulse: an empty mic looks exactly like
Listen off.

Turning it on is where Chrome asks for the microphone, so the prompt
happens on the start screen, not mid-card. A blocked mic snaps the toggle
back to Off with the same message Say It gives, and the cards carry on.

**Not offered in Split it** (*Split it*), which has nothing for it to point
at.

**Not offered on Nonsense Words** (2026-12-16): a list that sets `selfCheck`
has no Listen toggle, never pulses a button and never starts the recogniser,
and a `cardListen=1` left in `localStorage` from before is ignored there
(`listenAvailable()` in `card-game.js`). The self-rating is the whole game on
that list (*Self-check*). The cards' Listen is unchanged on every other list.

`judgeHeard()` (pure, in `tests.html`) accepts four things, in order of how
sure they are: the word; a homophone of it (the red lists pass their
`RED_HOMOPHONES` groups — no recogniser separates *to* from *two*, and
neither does a listener — and the red and pattern lists also pass a
sound-alike map, *Say It for the red words*); a mishearing already recorded for it in `ACCEPT`;
and, **on the nonsense list only**, anything within one sound of it. That
last one is off for real words on purpose: "bread" for "bred" is exactly
the error worth catching, while "vab" has no dictionary entry to come back
as and a letter-perfect match would be a bar no student could clear. (Since
2026-12-16 the nonsense list's cards never listen, so that branch is not
reached on the site; it stays, tested, for a list that can be judged by ear.)

The listening itself is `listen.js` (`EIListen`) — a small wrapper over
`SpeechRecognition` with `start`/`stop`/`hold`/`onTranscript`. It is
deliberately **not** a refactor of Say It's loop. That one is the whole game:
it holds the mic open for a round, mutes around every beep and utterance, and
its hold lengths were tuned by ear against a room of Chromebooks. The cards
want something much smaller, and touching a tuned thing to serve a second
caller is how it stops being tuned. The mic is stopped before the card
speaks, so the recogniser can never transcribe the computer's own read back
as the student's answer.

## One minute (word-list rate)

Every other mode asks whether a student knows a word. This one asks how
fast, which stays worth asking long after accuracy has stopped moving: a
student can be right about *would* every time and still take three seconds.

`fluency-game.js` + `fluency-game.html`: the word list in rows of five,
sixty seconds, the deck cycling so a fast reader never runs out. Space
skips. Score: **correct words per minute**, plus the delta since last time,
which is the reason to do it twice. **Offered on no list** since 2026-12-16
(retired on the two blends families and on Nonsense Words; see *Retired
modes*). The engine, its record and its sparkline stay for a student who
still holds it: it keeps playing and listening, with the nonsense list's
`phonetic` rule, until the teacher unticks it.

It is called a rate rather than *fluency* on purpose. A list of words
measures **automaticity of word recognition** — whether a word comes back
without effort — a real construct, the one timed word-list tests like TOWRE
assess. It cannot measure prosody, phrasing, or holding meaning across a
sentence, which exist only in connected text. A passage also hands a weak
decoder context to lean on and a list takes that away, which is the point
here and why a good rate on this list is not evidence a paragraph goes well.
Passage reading wants its own probe.

The clock starts on the **first word actually read**, not on the button: a
student fumbling with headphones for four seconds has not been reading for
four seconds. And the run is scored over the minute it was given even if
the student presses Done early — the number means "words in a minute", and
a forty-second run that stopped early is not a faster reader.

### Following a reader

`consume()` (pure, in `tests.html`) walks a transcript's tokens against the
words still to be read. The obvious rule — every token answers the current
word, right or wrong — fails in a way that took a while to see: one **extra**
token knocks the alignment out for the rest of the run. Say "um" at word
three and "um" eats *golf*, then "golf" is judged against *honk*, and every
word after reads as wrong. The student never resyncs, because they're
reading straight down a fixed list. A reader who hesitated once ended the
minute at nought — and hesitating is what the students this measures do.

So a token that doesn't match the current word isn't automatically a
misread. Five rules decide, in order:

1. It matches the word **just read** — a repeat. Saying a word twice is not
   an error and must never cost the next word.
2. **Joined to the next token** it matches the word we're on — the
   recogniser split one word in two ("hubcap" comes back as "hub cap"),
   which is its mistake, not the student's.
3. One of the next couple of tokens matches the word we're on, so this one
   was **noise** — a filler, half a self-correction — and the real read is
   coming. Drop the token, hold the pointer.
4. It matches the **next** word — the student skipped the one we're on.
   Mark that one wrong and judge this token against the next. This is the
   mirror of rule 3: a *missing* token must not knock the run out of step
   any more than an extra one does.
5. Otherwise it's a **misread**: mark it wrong and move on.

Rule 3 needs to see two tokens after this one before it can rule the
possibility out, so until those arrive the decision is *held* rather than
guessed; `flush` forces one when the recogniser finalises, which keeps the
pointer honest across the gap between utterances. The forgiving rules only
fire when a *later* token matches the word we're on — the signature of
noise — so a wrong word followed by the next right word is still a misread
and still counts. Three fillers in a row is past what a two-token window
can tell from a run of misreads; that limit is pinned by a test rather than
chased, because widening the window until nothing desyncs is the same as
forgiving every misread.

Interim results drive the pointer, not just finals — a reader at sixty words
a minute is four words past whatever the recogniser is still thinking about,
and waiting would leave the highlight hopelessly behind. But an interim is a
guess Chrome keeps **revising**: "cost" becomes "cast" a beat later. So each
result is scored from a snapshot of the run taken before it was first seen,
and a revision rolls back to that snapshot and rescores from scratch. Nothing
reaches the scheduler until the result goes final: a stat write can't be
rolled back, and reporting a word wrong on a guess about to be withdrawn is
worse than reporting it a moment late. A final result is still only queued:
the words go to the scheduler when the run ends, and only if it is kept (see
*What gets stored*).

That path is the one mic behaviour that *can* be tested headlessly, and
`tools/boot-check.sh` does: a fake recogniser emits a bad interim and then
the corrected final, and the run has to end with three words right and no
errors.

Stars are the usual three tiers against a target rate: **60 CWPM** for real
words, **40** for the nonsense list, with two stars at 70 % of that and one
at 50 %.

> **Connected text is deliberately not here.** An earlier build had a
> second mode, *Read it*, with eight hand-written passages whose every word
> came off a list the student had been taught. It was removed: this is a
> word-practice site, and the vocabulary rule that kept the passages honest
> also made them read like nothing anybody would write. If reading a
> paragraph is wanted later, it wants real prose and a different answer to
> "which words are allowed", not the one that was here.

### What gets stored

`students/{uid}.fluency[listId]` is a list of `{at, cwpm, errors, n}`,
oldest first, capped at **30** — a term of weekly reads, and a few
kilobytes. It is not a stat: a rate belongs to a run, not to a word, and
nothing in the scheduler reads it. The tail makes the dashboard's
sparkline; a single latest number would say nothing about whether anything
is changing.

**A run the mic wasn't there for isn't stored.** If the connection dropped
at any point in the minute, or the recogniser heard nothing at all, the end
screen shows what happened and says the run wasn't saved — no rate, no
round, no "since last time". A dropped connection isn't a slower reader,
and saving it would put a cliff in the trend line.

"Not saved" includes the **words**. Every per-word result waits in a queue
until the run ends, and `finish()` hands the queue over just before the rate
(whose save is the one that commits) or drops it with the rate. Sending each
word as it went final, the way the other modes do, meant a connection that
dropped at second 45 dropped after forty words had already reached the
scheduler, and a silent run's Space presses still counted as misses. A run
left before it ends (Home, a closed tab) keeps nothing either, the same as
its rate. Driven in `tools/boot-check.html` (`fluency-net`, `fluency-silent`,
`fluency-saved`).

The student page draws one inline-SVG sparkline per fluency list (no
library, no axes, no labels — the question is "is this going up", and the
latest and best are printed beside it), and the roster CSV gains a
*latest*/*best* pair of columns for each fluency list somebody has actually
read.

## Phoneme clips

A synthesiser will not say an isolated /b/. Asked for one it says **"buh"** —
and a word sounded out as "buh-a-tuh" does not blend into "bat". That is the
most common thing a struggling reader has been taught wrong, and they have
done it faithfully for years.

So the sounds come from files. `audio/ph/<TOKEN>.mp3`, one per token
`phonemes()` can emit (37 of them) and one more, `DH`, the voiced th of *this*
(38 files), made by `tools/kokoro-phonemes/` from
**Kokoro** (hexgrad/Kokoro-82M, Apache-2.0), voice `af_heart` — the same
voice as the teacher's article read-alouds. The first set came from espeak-ng
(`tools/make-phonemes.sh`, kept as a fallback that would overwrite these
clips); it was intelligible but sounded robotic to students.

**How a natural voice gives an isolated sound (2026-12-18).** Kokoro says
"buh" for a lone /b/, so no clip is synthesised from the bare sound. Each is
**cut out of a carrier word** it says well: *hat* for /æ/ and /h/, *hum* for
/m/, *bus* for /s/, *bat* for /b/, and so on (the table is `SPEC` in
`build.py`). The model's `pred_dur` per-phoneme timings are only a hint of
where to look; the cut points are found acoustically (energy, periodicity,
spectral flux, high-band burst):

- **Stops** are cut from the burst to the vowel onset + 25 ms (voiced
  b d g: at least 75 ms after the burst), so there is the release and a trace of voicing but no
  "uh". Clips stay ~0.18–0.21 s.
- **Short continuants and vowels** are time-stretched to about 0.4–0.45 s
  (vowels up to ~0.57 s) with rubberband; fricatives and /h/ (noise, where
  rubberband smears) are extended granularly. Stretch is capped at 2.6×.
- **`DH` is built, not cut.** The voice's ð lasts a few hundredths of a
  second, so `dh_clip` draws out the ð at the start of *these* and lays the
  friction of the `TH` clip under it. Blending never plays it: `phonemes()`
  says `TH` for every "th".
- **`V` and `Z` come from between two vowels.** Cut from the end of *love* and
  *buzz* they had no voice in them and sounded like f and s. `held_clip` takes
  them from two made-up strings the voice says voiced throughout.
- **Levels:** every clip is gained to the same −20 dB mean and limited to
  −2 dBFS (the first espeak set had loud vowels and near-silent F, TH, V),
  with a 10 ms fade-in and 40 ms fade-out (stops 3/15 ms), 22.05 kHz mono
  mp3 at `-q:a 2`.

Setup and the one rebuild command are in `tools/kokoro-phonemes/README.md`.
The tool is build-time only; the clips are committed and nothing on the site
needs it. `tools/boot-check.sh` reports a clip too small to hold a sound
(under 800 bytes; the smallest stop is about 1.5 KB), here and in
`audio/words/`. Whenever clips change
length, update the per-clip figure in `phonemeAudio().estimate()` (now
450 ms; mean clip 0.455 s, longest 0.57 s), which sets how long the
microphone stays shut, and check the 1400 ms per-clip safety timeout still
exceeds the longest clip. A clip that timeout gives up on is paused, so one
still loading can't sound over whatever comes next.

`GameCore.phonemeAudio()` fetches `audio/ph/manifest.json` once per page and
resolves to a player — `play(tokens, gapMs, onClip)`, `has()`, `estimate()`,
`cancel()` — or to **null**. `onClip(i, token)` is called as each clip
*starts*, `i` counting clips as `expandPhonemes()` lists them (x is two), so a
caller can show which sound is playing instead of running a timer beside the
audio. A failed fetch is remembered for 5 s so a missing folder isn't
re-requested on every card; `phonemeAudio(true)` asks again at once if the
last try failed (Blend It's retry; a good answer is never re-fetched). Null is the feature switch: without the folder,
everything built on it hides rather than playing silence at a student. `x`
and `qu` stay single tokens everywhere else (the distance arithmetic depends
on it) and are expanded to two clips only here.

Only **one sound is on at a time**: a single run counter in `game-core.js`,
shared with the word clips and the speaker. Starting a phoneme run, a word or
speech cuts off whichever was going, and either player's `cancel()` stops all
three. The
clip that is on, sound or word, is **paused at once** and its `play()`
resolves false straight away, with no gap to sit out. Nothing is left to run
out: pressing *Hear it again* or *Not yet* while the sounds were playing would
otherwise start the word, which is the student's answer key, on top of a
sound.

So a cut-off run's caller hears back while the run that cut it is just
starting, and it must not clear the newer run's lights. A pressed piece is lit
by `GameCore.playLit()`, which leaves the light alone if the same piece has
been pressed again, and Blend It's `playSounds()` leaves the dots and the mic
hold to a newer run.

Playing goes through the same microphone hold the spoken coach uses, so the
recogniser never transcribes the computer's own sounds as the student's. A
tapped part in Say It shuts the mic until `play()` settles rather than for a
guessed length: a guess ran out mid-read on a slow load, and it held the mic
on the next card after a Skip. Blend It still holds for `estimate()`.

**Played as.** The clips are chosen by `phonemeSpans()`, which is spelling
rules, and a few list words the rules read wrong: *noise* with /s/, *cute* as
"coot", *these* with the *th* of *thin*. `PLAY_AS` in `game-core.js` gives the
sounds to play for those, one entry per span, and `playSpans()` /
`playTokens()` read it. **Only playback does**: tap to hear, the Check reveal
and Blend It. Matching, `diagnose()` and every listening count still read
`phonemes()`, so adding a word here moves no verdict. Two compound tokens
exist for it, `YUW` (/y/ /oo/) and `GZ` (the *x* in *exam*). `DH`, the voiced
*th*, has its own clip, `audio/ph/DH.mp3`. The player skips a sound that
`audio/ph/manifest.json` does not list, and fetches the manifest with the
ordinary cache so a new clip is found. *n* before *k* (*honk*, *sank*,
*thinking*) is listed there too, to play /ng/. When adding a word to a list
that sounds words out, tap it and listen; if a sound is wrong, add it to
`PLAY_AS`.

### Blend It

A mode that starts from **sound** rather than letters, and the only one that
can. The student hears /k/ /r/ /a/ /b/ spread 700 ms apart, then 250 ms
apart, then says the word. The word is not on screen until they have had
their go — phonological blending with nothing to read off, the sub-skill
every printed list has to assume.

Dots under the prompt show how many sounds are coming, worth knowing before
trying to blend them. Each dot (and, on the reveal, each run of letters) is
lit by the player's `onClip` as *its* sound starts, and cleared when the run
ends; an earlier version stepped them on a timer sized for the old 0.25 s
clips and ran ahead of the 0.5 s ones. A dot is a spelled sound, not a clip:
*tix* has three dots and four clips, and x's dot stays lit through its K and
its S (`clipSpan` in `playSounds()`; the `blendit-lights` boot-check case).
If the sound list doesn't load, the game asks again (four tries, a second
apart) before telling the student *Couldn't load the sounds. Reload the page.*
(`blendit-retry`, `blendit-retry-fail`). On the second miss the sounds play once more and **the
letters light up with them**, in order, using `phonemeSpans` — *that* sound
is spelled by *those* letters, the join the whole game exists to make. Then
the whole word, from the speaker; not for the nonsense list, whose word is a
recording from `audio/words/`, after Check.

Every pause after an answer is a timer (1.2 s after a right answer, the
reveal after a second miss), and each one notes the **round** it was made
in. End practice then Practice again inside that pause used to let the old round's
timer move the new round on a word, or put the old word's letters on the new
card; `playingNow()` couldn't tell the two rounds apart, and the round number
can (`blendit-again`, `blendit-again-reveal` in `tools/boot-check.html`, which
run on Starting Blends' Blend it, retired but still listening, so they keep
the listening path under test; `blendit-nonsense-again` does the same for
the self-checked one).

Offered on the nonsense words only (retired on the two blends families;
see *Retired modes*), and there it is **self-checked** (*Self-check*): the
sounds play, the student says the word and presses Check, the word appears
with its sounds lit and is said, and they press Got it or Not yet. No
microphone. On a
retired list a student still holds, it listens as above.
`blend-it-game.js` + `blend-it-game.html`.

### Tap to hear

The back of a flash card and Say It's reveal are pressable where the clips
exist: each syllable on a dotted word, each sound on a one-syllable one.
Press one and it plays itself, then the whole word — a part is only useful
next to the thing it is part of. On a card the word follows only if that card
is still up and face up when the clip ends: rating it in the meantime moved the
round on, and the last card's word was read over the new one. On a
`wordClips` list the word that follows is the recording, under the same rule.

A student who has been told a word twice and still can't read it usually
can't hear *which part* is going wrong. Pressing "tas" and hearing /t/ /a/
/s/ answers that without anyone explaining.

**Not on the red words.** `tapPieces` and `diagnose()` both stand on
`phonemes()`, a set of regular spelling rules — and the red words are the
ones the rules get wrong. By rule *said* is S·EY·D, so pressing the back of
that card played "sayed", beside the red letters marking exactly the part
that can't be sounded out; *one* played as "own". The red family sets
`config: { irregular: true }`: the cards show the heart letters with nothing
to press and Say It reveals the word without naming a part (so those misses
carry no error kind to the dashboard — an encoder's guess is worse than a
blank). Bringing the taps back means hand-written sounds per word, as the
heart letters are hand-marked.

Press-only on purpose (`tabindex="-1"`): these sit inside games where 1 and 2
are the answer keys, and a tab stop on every syllable would put a dozen new
stops between the student and the button they need.

## Word clips

**The made-up words, recorded (2026-12-30).** A student reads *vab* and
checks themselves. Until now the site never said the whole word, so a student
who sounded it out wrong could not find that out: the sounds one at a time are
not the word, and the browser's voice says "verb". The 40 words of the
Nonsense list are now recorded, in `audio/words/<word>.mp3` with
`audio/words/manifest.json`, made by `tools/kokoro-words/` in the same Kokoro
voice as the phoneme clips. The model is handed each word's sounds, never its
spelling, because the clip is the answer key.

**After the try, never before.** Heard first, the word is something to repeat,
not to decode. So nothing plays until Check (Say it, Blend it) or the flip
(cards), and there is no button for it until then.

`wordClips: true` in a mode's `modeConfig` turns it on (`say`, `blendit` and
`cards` on Nonsense Words; not the retired `fluency`). The list keeps
`speak: false`, which is about the speaker only: `audio/say/` holds no
made-up word. `needs` is headphones.

`GameCore.wordAudio()` fetches the manifest once per page and resolves to a
player — `has(word)`, `load(word)`, `play(word, delayMs)`, `cancel()` — or to
**null**, which hides the feature as with the phonemes: no button, no clip,
and the old pace. (The printed directions still say the word is heard.) The
manifest is fetched with the ordinary HTTP cache, not `force-cache`: a stale
copy would hide any word added since. An engine calls `load()` as a card goes
up, so the word starts without a lag.

**A clip must never outlive its card.** The failure that matters is the next
card's word heard before the student has tried it, or an old word said over a
new one. So:

- `play()` resolves true only if the clip ran its course. Next, Skip, End
  practice, the finish, Practice again, leaving the page and a rating (Say it,
  Blend it) all cancel.
- The **delay is inside the player**, so a cancel during it works too. Engines
  set no timer of their own to start a word.
- A word queued behind something else (the sounds at Check, a tapped sound)
  checks it is still the same card before it plays.

The delays let a beep finish first: 250 ms after the flip or Check, 350 ms
after the "not yet" beep, which runs 340 ms. A clip that never says it ended
is given up after 5 s (`WORD_MAX_MS`; the clips are under 1.6 s), so no
caller can hang on it. To add a word to a `wordClips` list, record it first:
`tests.html` and `tools/boot-check.sh` fail while the manifest and the list
disagree.

## Sound boxes, splitting and hearing yourself

Three smaller things, each aimed at a sub-skill the other modes step over.

### Sound boxes (oi/oy spelling)

One input per **sound**, not per word. "coin" is three sounds and four
letters, and a student who puts one letter in each box has already found
what they would get wrong. Typing auto-advances when a box is as long as the
sound it holds — that length is the scaffold, as the width of a drawn box is
on paper — and Backspace out of an empty box goes back.

The first miss marks the wrong boxes red and says how many, and puts the
cursor in the first of them; the student types over them. The boxes already
right stay green, and auto-advance goes past them to the next box that isn't,
selecting its letters; with none left it stays. (It used to move into a full
green box, where the next letters were lost.) Enter in a box is the form's own
Enter: the document's stray-Enter handler leaves `.sbox` alone as it does
`#uiInput`, or it checks the word and then moves the cursor off the red box.
The second shows the word above with the missed letters in gold
and empties every box for them to type it (*Fixing a missed word*); the boxes
keep no colour from the miss. When exactly **one** box is wrong there is a
single thing to point at, so `diagnose()` says what it is and the voice reads
it after the word; two or more and it says nothing rather than guess.

Stats are unchanged: correct means every box right first try.

### Split it (multisyllable)

A variant inside the flash-card engine — same deck, same scoring, same
screens — where the word shows with a clickable gap between every pair of
letters. The student marks where it comes apart and presses Enter. Their extra
splits go red where they put them; the ones they missed slide in gold. The
turned card reads the word in its syllables, so it asks for headphones, as
Cards does.

A right split turns the card at once. A wrong one does not: the front stays
up for 2 s (`SPLIT_HOLD_MS`) with those marks, a red edge and "The gold lines
show the split.", and only then turns over and reads the syllables. It used to
turn in the same instant, so the marks were on a face nobody could see. The
miss is scored and reported at the check, not at the turn, so leaving during
the wait loses nothing. Enter, Space or a click on the card turns it sooner,
but not within half a second of the check (`NEXT_GUARD_MS`, so a double press
can't). Skip, End practice and leaving the page all drop the pending turn.

Once the card has turned, right or missed, it waits: **Next** takes the Check
button's place and Enter, Space or a click on it goes on, as after **Not yet**
on the cards (`waitForNext()`). For half a second after the turn those don't:
a press meant to turn the card can land just after it turned by itself, and a
double press on Check must not pass the answer. Until 30 December 2026 a timer
moved on (1.8 s after a right split, 2.6 s after a missed one turned) while the
card told the student to press Enter for the next word. Reading a three-part
word at the slow rate takes longer than that, the card asks them to say it out
loud, and an Enter just after the timer checked the next word with nothing
marked: a stored miss for a word nobody had read.

For the same reason a **Check with nothing marked, on a word that has parts**,
does nothing: no score, no report, and the front says "Click between the
letters first." until the next click on a gap. A one-part word's right answer
is still "no splits".

There is no **Listen** in Split it, and no recorder (`listenAvailable()`): the
mic only suggests Got it or Not yet, and Split it has neither. A Listen left on
from the cards used to start the mic there. The setting itself is left alone.

The answer key is the list itself: the entry's own syllable dots. Splits are
compared as **sets of positions**, which is what lets a one-syllable word
have the perfectly good answer "no splits at all".

### Hear yourself

A student who has just read a word wrong twice usually has no idea what they
actually said — they heard the word correctly in their own head the whole
time. "Hear yourself" plays the last few seconds back, then reads the word
properly: the comparison the button exists for. There is no arguing with the
recording.

What plays is the end of the recording, about six seconds (`LAST_SECS`): the
recorder runs from when the student may start, so the front of it is thinking
time. In Say it a recording starts with each word and again when the retry
opens, and the one before stays playable until a newer one has sound in it.
It used to start only with the word, so after a second miss, when it is
wanted most, the button did nothing. While it plays, Say it does not listen,
however long it runs (20 s at most, in case the browser never says it
finished), so the student's own voice from the speakers is never judged. A
new card stops it.

**In memory only.** The clip is a blob URL, alive only while its card is on
screen and revoked when the next arrives, or when the round ends (which also
stops a recording still running). Nothing is stored or uploaded: a recording
of a fifteen-year-old struggling to read is not a thing to keep, and the
moment it is kept somebody has to decide who may hear it.

Feature-detected (`MediaRecorder`), and only enabled where the microphone
prompt has already been answered: after Say It's mic check, when the cards'
Listen toggle is switched on, or as a cards round starts with Listen left on
from last time. The stream arrives a moment after the first word is up, so
that word's recording starts then (on the cards, only if the card is still
face down). It never causes a prompt of its own: a student who never turned
Listen on is not asked, and where there is no permission the button never
appears.

## Adaptive practice

A round is no longer the whole word list. `EIPractice.play()` draws
**18 words** out of the list (up to 4 of them given instead to words coming
back from finished lists, see *Kept*), weighted by how that student is actually
doing — the scheduling rules are in `adaptive.js`, which is pure (no DOM,
no storage, no clock or randomness of its own) and covered end to end by
`tests.html`.

Two independent pulls decide how often a word comes up:

- **How badly it's going.** Accuracy 0 % → weight 6.0, 50 % → 3.5,
  100 % → 1.0. A word missed most of the time is about six times as likely
  to be drawn as one that's solid. Accuracy is Laplace-smoothed
  (`(r+1)/(n+2)`) so a single lucky guess isn't mastery and a single slip
  isn't a crisis.
- **Whether it's had its rest.** Each word sits in a Leitner box 0–5,
  earning breaks of 0/1/2/4/8/16 days. Inside its break a word is damped
  rather than banned, so short sessions don't loop the same handful and a
  long gap doesn't dump everything at once.

Only **first-try** answers count as right. Getting a word after being told it
isn't knowing it — the rule the comeback deck already used. In Say It that
includes being told by Hear it before answering. A miss drops a
word one box rather than resetting it: resetting is the textbook Leitner
move and turns one fumble into a week of seeing that word every session.

### Solid

A word is **solid** (`Adaptive.isMastered`) when it is in the top box (5)
**and** either its last three answers were right on the first try (the stat's
`s`, the current run) **or** it is right on 90 % of every first try it has ever
had. Solid is what the student's tile counts ("12 of 20 solid"), what damps a
word in the draw, what unlocks the speed round, and, with *at pace*, what a
sequence's bar counts (`listSolid`). A word the teacher has marked is solid too
(*The teacher's mark*, below).

Until 2026-12-03 it was the top box and 90 % lifetime, with no run. Lifetime
accuracy never forgets: a word missed once needs nine rights to pay it off, so
in a simulation on the real code a student reading 90 % of words right on the
first try (or one the mic misheard a few times) never got 18 of a 20-word list
solid in 300 rounds, and their sequence never moved on. The review of that
date found it; the teacher chose *"forgive old misses. every time is fresh"*.
With the run, rounds to finish one way of a 20-word list (median, and 10th to
90th percentile, 300 simulated students each): 100 % first try 6; 97 % 7
(6–9); 95 % 8 (7–11); 90 % 14 (10–29); 85 % 78 (16–263); 80 % mostly not in
300. Lowering a sequence's bar did not fix the old rule; the run does.

What still makes solid mean something: the top box takes at least five
first-try rights to reach, each miss moves a word down one box, and the next
miss takes a solid word out of the top box. One right puts it back in the
top box; it is solid again once three in a row are right, or sooner if it is
still at 90 % overall. Several misses in a row move it down several boxes,
and then it takes more rights to climb back. The lifetime half
is kept so the new rule only ever says yes more often than the old one: no
word that was solid stops being solid, and nobody's count went down the day it
changed (a test in `tests.html` checks this over thousands of random histories).
`sanitizeStat` holds `s` to at most `r`, since a run is made of rights and it
now decides solid.

### Kept: words that come back

Solid can be earned in one sitting, and since a student may now leave a list
with words still shaky (*What "finished" means*, under *Sequences*), something
has to bring those words back. The teacher, 2026-12-22: *"Make it possible to
move on but students come back too."*

A stat counts `d`, the different **local calendar days** the word was right on
the first try (0 to 3), and `dd`, the time of the last day counted. A second
right on the same day adds nothing. A miss takes one day back and leaves `dd`,
so it takes another day to make up. A word is **kept** (`Adaptive.isKept`) at
three days. A record written before days were counted reads none, so its words
simply come back.

Every word on a **finished** list that has been played and isn't kept can come
back in a round of another list. `practice.js` (`drawRound`) gives up to **4**
of the round's 18 places to them (`REVIEW_CAP`), spread through the round, so
the list the student is on is always most of it. `Adaptive.pickReview` chooses:
no word already answered today, never one word twice, **oldest first**. Oldest
first is the fairness: a word a student cannot get goes to the back of the line
each time it is tried, so it can't hold the four places.

- **Finished** is the sequence's finished lists. A student with a plain set of
  lists has no sequence, so there it is a list of theirs that has been
  practiced: 90 % of its words answered 5 times or more, right or wrong
  (`Adaptive.wayPractised`). It was the bar itself (`wayReached`), worked out
  again on every load, and that could go back down: miss a borrowed word and its
  list was no longer finished, so its words stopped coming back and answers from
  the *Words you missed* pile were dropped. Answers only go up, and every list
  that has reached the bar passes. So a list still being learned can lend words
  too, once nearly all of it has been tried 5 times.
- **Which lists can share** (`WordLists.canShare`): the same mode, and only
  Say it, Spell it, Cards and Match it (one minute, Blend it and Split it never
  get review words); `irregular`, `selfCheck`, `phonetic` and `speak` equal, so
  Red Words share only with Red Words and Nonsense Words with nothing else.
  Within a family that is enough. Across families, Say it's host must give no
  sound-specific help (not Starting Blends, Blend Words or oi / oy, whose
  coaching would name their own sound on someone else's word) and neither side
  may be Multisyllable (`join`); and a Spell it list with sound boxes takes
  words only from another with sound boxes.
- A word the two lists both hold stays the host's.
- **The answer is recorded on the list the word came from.** A word that turns
  up some other way (the *Words you missed* pile on a later day) goes to the
  finished list that has it, or failing that to any list of theirs that can
  share with the host, since the student did answer it; if none has it, it
  isn't recorded. The round itself (`finishRound`) stays the host's.
- The engines get every word of those lists (finished or not) as
  `cfg.reviewWords`, only to know its syllable dots and heart letters. It is not in `cfg.allWords`, which
  is Say it's "another word on this list" guard and Spell it's sentence count.
  A donor word's sentence comes with it.
- Nothing comes back in teacher view or a preview.

The student reads nothing new about any of this.

### The teacher's mark

The teacher can say a student reads a word fine, a mic that keeps mishearing it
being the usual reason. The marks are on the **assignment**, which the teacher
writes and the student can only read, so no rules change:

    assignments/{uid}.readOk = { "<listId>|<word>": <ms> }   // at most 500

`Adaptive.withMarks(stats, marks)` lays them over the stats as `ok: true`
wherever stats are read to decide something (`store.js`: `resolve`, `statsFor`,
`allStats`, review words, the preview). A marked word is solid, not slow, not
hard and kept, and is drawn rarely. A mark for a word never played does
nothing. `ok` is **never written** to `students/{uid}` or the device's copy: an
`ok` found on a stored stat is dropped, so a student cannot mark their own
words.

**The dashboard side.** `teacher.js` lays the same marks over `s.stats`
(`overlayMarks`) when it loads a student or the test student, and again each
time that student's assignment changes in memory, rollback included. Every
number there then agrees with the student's own page. It writes no stats:
backups read the database raw. The CSVs are made from `s.stats`, so a marked
word reads as solid in them.

The marking is done on *A student's page* → *All practice data*, first panel,
**Say it words to check**: every hard Say it word on any list (8 answers or
more, still not solid), worst first, with right out of tries and the last three
things the mic heard. A word the mic keeps mishearing and a word the student
can't read look the same in the numbers, and only an ear can tell them apart.
**Read it right** merges one key into `readOk`, with the class stamp; **Undo**
deletes that key. It saves like any other write about a student (read again
first, shown at once, put back if it fails) and shares the sequence editor's
"saving" flag, because each one's rollback puts the whole document back. A
student who hasn't signed in has no panel: they have no practice.

A mark can **create** `assignments/{uid}`, with no `lists` in it. That is safe
because every reader asks for the array, not the document: the roster row's
lists still decide. Every write to an assignment is a merge, so none drops the
marks. **Reset** on the test student clears them too: they are practice.

### Speed

A word decoded in three seconds is not a sight word, however reliably it
comes back right. The flash cards time the flip (`performance.now()` when
the card lands, again when it turns) and pass the milliseconds with the
rating; the other engines can't measure anything meaningful per word — a mic
answer's clock includes the recogniser and a typed one the typing — and
don't pass it. (The one-minute run measures speed differently: correct words
per minute across the run, kept in its own `fluency` record, not as a
per-word `lat`.)

A flip's time is capped. One long pause on a word read in a second used to
hold its average over the line for five more right answers, and a slow word
never counts toward finishing a list in a sequence. So a flip passes at most
`MAX_FLIP_MS` (5 s, `card-game.js`, `timedMs()`): one 30-second pause now
keeps a word slow for one more right answer. It is capped, not dropped: a
dropped time would make a student who takes ten seconds on every word look
fluent, and they are who the slow line is for. A flip where the tab was hidden
while the card was face down (`visibilitychange`) passes no time at all: that
clock measured a student who was somewhere else. A card the Speed round
turned by itself passes none either (below). The answer still counts.

The stat gains `lat`, a running average of how long a **correct** answer took.
Wrong answers aren't timed: that clock measures how long a student stared at
a word they didn't know. Over `SLOW_MS` (2.5 s) a word counts as slow and the
scheduler weights it ×1.5, so it keeps coming round after its accuracy has
stopped moving.

What slow does **not** do is change `isMastered`. The student's tile says "12
of 20 solid", and that number must not drop the day the cards learn to use a
stopwatch — nothing about their reading changed. Speed is the scheduler's
business and the teacher's: the dashboard's per-list breakdown reads "12 / 20
(4 slow)", and a sequence counts a word as finished only when it is solid *and*
at pace (`Adaptive.listSolid`), so nobody advances on thirty words they can
decode but not read. So one list can read *14 of 20* on its row and in the
editor, and *18 / 20 (4 slow)* on All practice data and the student's tile:
the first counts what finishes a list, the second what is solid. A slow word
can still be set aside as a hard one, up to a quarter of the list (*What
"finished" means*).

On the card, a flip under 1.5 s earns a "fast" pill and the end screen
counts them. The pill goes away on *Not yet*: the card waits there, and "fast"
beside the ✗ read as praise for the miss. There is deliberately no slow pill: "you were quick" is worth
saying aloud, while "you were slow" the scheduler acts on quietly, because
being told would make the next card slower.

A list with at least eight solid words also offers a **Speed round** on the
start screen — only words the student already owns, the cards flipping
themselves after two seconds so there is no waiting the clock out. Useless
as practice; the only thing on the site that asks whether a word can be read
without thinking about it. Not offered in Split it (`SPLIT`): the self-flip
is that mode's check, so a half-finished split would be saved as a miss.

A card the timer turned passes no time, exactly like an away flip, and never
counts as fast. It used to pass the timer's own 2 s, which is under
`SLOW_MS`: a word that took a student 4-5 s was averaged down round after
round of only pressing *Got it*, was at pace by about the fourth, and could
finish a list. The answer still counts right or wrong, and a card the student
flips before the timer is timed like any other.

Never-practiced words sit at a flat weight of 3.0, between "solid" and
"shaky", so new material keeps flowing without crowding out what's failing.
"Practice again" redraws — the words missed a minute ago are now the likeliest
picks.

Stats are stored per **list and word** (`"<listId>|<word>"`), not per word:
"coin" in the reading game and "coin" in the spelling game are different
skills, and a student can be fluent at one while failing the other. One record
is `{ n, r, w, s, box, last, lat, k, d, dd }` (`adaptive.js`'s header says what
each is).

## Per-student tracking

`store.js` keeps one document per student at `students/{uid}` — the
per-word stats, lifetime totals, and a short tail of finished rounds. Two
rules in that file matter before touching it:

- **A failed read is not an empty record.** If the load fails (blocked
  network, offline Chromebook) every local map is empty, which is
  indistinguishable from a brand-new student. Writing then would overwrite
  a term of practice with nothing, so a failed load latches and holds back
  every write until a reload succeeds. All three reads count: the student's
  document, their assignment and their roster row (a student set up before
  they first signed in has their lists on that row only). The one exception is
  a roster read the rules refuse (`permission-denied`, rules not yet
  published), which means "no row" and nothing else.
- **Writes are debounced and must be flushed before sign-out.** A save
  goes 1.2 s after the last answer, but never more than 5 s after the first
  unsent one: a student clicking through Match it or the cards faster than
  1.2 s an answer would otherwise put the save off until the round ended,
  and a stalled network or a closed tab before then would take the whole
  run with it. The round that ends with a student clicking "Sign out" is
  exactly the round most likely to be lost. Sign-out waits for that flush,
  but for four seconds at most (the button reads "Signing out…" meanwhile):
  Firestore's write never settles on a stalled network, and a sign-out that
  hangs leaves the next student on the Chromebook in the last one's
  account, which is worse than losing one save. The store also flushes when
  the page is hidden or closed (`pagehide`, or `visibilitychange` to
  hidden), so the answers from the last second before a closed tab or lid
  aren't lost to the debounce. Each write is handed to Firestore the moment
  it is made, even with an earlier one still waiting for its reply: the SDK
  already sends one client's writes in order, and waiting for the reply
  first meant a tab that closed in the meantime never sent its last save.

There's also a per-device mirror in `localStorage`, scoped by uid so a
shared Chromebook can't leak one student's deck into the next student's
session. It keeps word selection sensible if the network drops mid-round,
and it is how **an answer that never reached Firestore is sent later**. Two
things used to lose answers: a student who pressed Home within about a second
of an answer lost it about 4 times in 10 with the real SDK (the write is
handed over on `pagehide`, then the page dies before it leaves), and answers
left behind by a sign-out on a dead network were overwritten by the next load.
Both were in the mirror all along, so the mirror now says which words are not
yet stored:

```
{ "words": { …every stat… }, "unsent": { "<listId>|<word>": 1 }, "had": true }
```

The words in it are the raw stats, whole. A recovered word brings its days
right (`d`, `dd`) with it as it brings its `box`, and a teacher's mark (`ok`)
is never part of it: every stored stat, the mirror's included, is read through
`cleanStats`, so recovery cannot carry a mark into `students/{uid}`.

- A word is `unsent` from `record()` until the write that carried its
  **current** value is acknowledged. One answered again while its write is on
  the wire stays unsent; a refused write leaves its words unsent.
- A good load (`afterLoad`, `mergeUnsent`), before the sequence position is
  worked out, takes an unsent word when the server has none of it, or the
  device has more answers and a last answer no older. It adds the difference
  to the totals and sends it with the on-load save. Anything else is dropped:
  the write did land, or another device has more. Running it twice adds
  nothing. Words not marked are never merged back up. A preview, teacher view
  and the developer bypass send nothing.
- **Rule 1 holds.** A page whose load failed works from the mirror or from
  nothing, so a word can look brand new while the server holds a term of it.
  Such a page never adds to `unsent`; it keeps what was already there.
- `had` is true once the student's document has been seen or a write
  acknowledged. No document but `had: true` means the admin deleted the
  student: the page starts with nothing. `had: false` is a first save that
  never landed, and its words are sent. A mirror from before this has only
  `words` and behaves as it did.

What it does not cover. What the mic heard, reading rates and round history
are not in the mirror and are not recovered (a round or a run is sent the
moment it ends, with the page still there, and in the same test those were
stored every time). And there is one mirror per student, written whole, so
with two tabs of one student open, one tab's unsent words drop out of it when
the other writes: only a single tab's answers are sure to be recovered.

**Two tabs of one student.** A word's record is written whole, and each tab
holds the stats as it loaded them, so a tab left open since yesterday wrote
yesterday's record + 1 over everything done today: a solid word fell back to
box 1. Each tab now listens for the mirror's `storage` event (`otherTab` in
`store.js`) and takes every word whose record there has more answers and a last
answer no older (`ahead`, the same test `mergeUnsent` uses). `dirty` and
`unsent` are left alone, and a page whose load failed takes nothing. When both
tabs answer one word the answers chain, because each tab builds on what it just
took. Still last writer wins: totals and finished rounds (`K1` in
`tools/save-loop.mjs`), what the mic heard and reading rates. Not covered
either: a tab on another computer, which has its own mirror, and two tabs both
offline with writes of one word waiting, which can land in either order.

Sign-out removes the mirror, along with the "new list"
notes (`ei.plan.seen:<uid>`, `ei.plan.seen2:<uid>`, practice.js) and the games'
missed-word piles (`blend|card|matchComeback:<uid>:<list>`, game-core.js) for
that uid, **but only when everything had been saved** (`EIStore.unsaved()` is
false after the flush): a timed-out flush, a refused write or a failed load
keeps them, because the mirror is then the only copy of those answers. An
acknowledged write never puts a removed mirror back (a second tab's reply can
arrive after the sign-out). The key list is `EIAuth.forgetDeviceData`, which the test student's reset uses
too. A new per-student `localStorage` key goes in that function.

**A second tab follows the sign-in.** Once a page has had a signed-in
student, a later change to nobody or to another account reloads it (`auth.js`,
`onAuthStateChanged`), unless it is doing its own sign-out (which reloads
anyway) or is on the developer bypass. Without this the old student's page
stayed loaded behind the wall, and after someone else signed in it sat on
"Loading your words…" for ever, because `EIStore.ready()` had already settled
for the first student. A page that never had a student does not reload, so
there is no loop and the personal-account message still shows.

A refused write that carried the class stamp (`dirtyClass`, copied from the
roster row, which the rules compare for equality) drops the stamp rather than
putting it back: put back, every later save of that page load carried the
same stale stamp and was refused too, silently. The rest is sent again once,
and the next page load works the stamp out afresh.

The document also carries a `seq` — a student's high-water mark through a
teacher's sequence, written by their own browser (see *Sequences*) — and,
for a student with two sequences, `seq2`, the same thing for the one stored
as `plan2`.

The document also carries a `heard` map: for each word Say It marked wrong,
the last **five** transcripts the recogniser returned, cleaned (lowercase,
letters/digits/apostrophe/space, 40 characters) and deduplicated. It is
evidence, not a score — nothing in the scheduler reads it. A word that keeps
coming back as "bread" is a reading error worth a lesson; a word that comes
back as three spellings of itself is the recogniser failing and wants a
line in `ACCEPT` instead. The shape lives in `adaptive.js` (`cleanHeard`,
`pushHeard`, `sanitizeHeard`) beside `sanitizeStats`, because the student's
store and the teacher's dashboard both have to agree about it. Both
sanitize on the way in: the document is hand-editable and outlives any
change to this repo.

## Teacher dashboard

`teacher.html` — for teachers only (see *Classes, teachers and the admin*
above), with a link on the home page for those accounts. Each teacher's
dashboard holds the students in the classes they teach; the admin's holds
every class.

### The console

The layout *and the look* are ported from the guitar-class site's teacher
console: light plum by default, the same palette in dark plum when the
computer is set to dark (`prefers-color-scheme`), Fraunces for titles. It is
deliberately nothing like the student pages (dark navy and gold), so a
teacher can tell at a glance which side of the site they are on.

- **Where the colours live.** In `teacher.css`, as tokens redefined on
  `body.teacher` (light) and in a `prefers-color-scheme: dark` block for the
  same selector — not in `site.css`, which serves every student page and must
  not change. Because the sign-in wall, the user chip and the dialogs are
  children of `<body>`, they take the console's palette too. The tokens
  that have no `site.css` counterpart (`--brand`, `--sel-*`, `--warn`,
  `--info`, `--tint`, `--scrim`) exist because the old single gold did three
  jobs — *selected*, *main button*, *accent text* — and a fourth, *warning*;
  each now has its own colour, so a warning does not turn plum with the
  accent. `site.css` still hard-codes dark text on its gold `.btn`, so
  `teacher.css` restates the button here (the white Google sign-in button on
  the wall is left alone).
- **The type is the console's own.** System sans for text, self-hosted
  Fraunces (`fonts/fraunces.woff2`, `FRAUNCES-OFL.txt`) for the title, panel
  headings and the brand. A student's *Reading view* choice is made on a
  shared computer and `game-core.js` applies it to every page; the dashboard
  sets its own face and puts letter- and word-spacing back, so a student's
  setting never restyles it.
- **A plum bar across the top** holds the brand ("English Intensive", a link
  back to the games) at the left and the signed-in chip at the right.
  `auth.js` fills any element with `id="ei-user-chip"` and does not pin it
  to the corner, so the bar hosts the chip and nothing needs padding to
  avoid it. The sidebar sticks below the bar.
- **A grouped sidebar** (216px, sticky, scrolls on its own): small uppercase
  group headings and icon + label items (16px stroke SVGs, inline, so no
  icon font and no request), the current one on the *selected* colour.
  Below 900px it becomes one strip that scrolls sideways under the bar,
  the group headings dropped. The groups:
  - *Students* — **Students**, **Trouble spots**
  - *Assign* — **Saved sequences**, **All word lists**
  - *Set up* — **Classes**, **Manage**
- **A slim top bar**: the view's title and a one-line subtitle on the
  left; on the right the **class filter**, **Refresh** and **Student
  view**.
- **The class filter is the page's, not a view's.** A segmented control
  — *All*, each of my classes somebody is in, and *No class (n)*, which
  disappears at zero — that the Students table, its cards and Trouble
  spots all follow. It is remembered
  in `localStorage` (`ei.class.filter`), and a filter that matches nobody
  — a class since emptied or deleted, a stale key — **falls back to All**
  (`effectiveFilter()`) rather than drawing an empty page under a button
  that claims otherwise. It replaced three per-view period selects.
  Classes and Manage hide it: it means nothing there.
- **Refresh** re-runs `loadAll()` and draws the current view again with no
  page reload, so the open student, the filter and the Manage section all
  hold. With unsaved board edits it asks first, exactly as leaving the
  board does, and drops only those: an edit made while the new data was
  being read is kept (`keepLaterEdits`). While it reads, **Save**, **Stop**,
  **Save activities** and **Read it right** wait, and while one of those is
  being written Refresh waits (`syncBusy`): a read that started before a write
  would put the page back as it was. A roster-only student who has signed in
  since stays open, under their account.
- **Student view** opens a small chooser (defaulting to the student whose
  page is open), then `index.html?preview=<uid | roster:email>` in a new
  tab — see *Previewing a student* below. **Esc** closes it and puts focus
  back on the button, and a class chip keeps focus through the redraw its own
  press causes.

**A dropped network must not look like an empty class.** With the database out
of reach, the SDK's plain `.get()` on a collection or query does not fail: it
answers, empty, from the local cache. Refresh then said *No students have
signed in yet*, Backup saved a file with nothing in it and said *Downloaded*,
and a roster import on top of that empty page moved everybody out of their real
class. So every read in `loadAll()` and `fetchBackup()` asks the server
(`{ source: "server" }`), which rejects instead: Refresh alerts and keeps the
page as it was, the first load says *Couldn't load the class*, and Backup saves
nothing. The optional reads (roster, teachers, config, the teacher's own
record, links) forgive only a **refusal** by the rules (`ifRefused()`), the
state the site is designed to survive; a dropped one fails the load, or it
would read as "the roster rules aren't published", or an empty teachers list
would let the upkeep treat teachers as students with no class.

A write that worked, followed by a reload that didn't (import, add by ID, add
the test student, a move or a removal on a student's page, taking yourself off
a class), says it was saved and to press Refresh (`notReloaded()`). Saying
*Nothing added*, or nothing, gets it all done a second time. An import's or
quick add's note sits under the Students table, so when it is an error the page
scrolls to it (`showQuickError()`).

The reload after the upkeep's own writes (`maintain()`, `shareWithLinked()`)
is different: the first read already worked, so a dropped reload there is
warned in the console and the page is kept; the next load tries again.

The views:

- **Students** — one calm row per student (*The class page*, below): the
  list they are on, a bar toward finishing it, their place in their
  sequence, and at most one line saying what needs a teacher. Four **summary
  cards**, all counts of students and all inside the filter. Tick rows and
  **Give a sequence to N selected…** to put several students on one. Two CSV
  exports live here too. On an empty class the view is a three-step *Get
  started*. Under the table, the **Test student** panel (*The test student*,
  below) — a student of the teacher's own to try things on, kept out of every
  count here.
- **Trouble spots** — the same words aggregated across the class, sorted
  by *how many students* are struggling with each rather than by raw
  accuracy, so one student's bad day doesn't top the list. This is the
  "what do I reteach tomorrow" view.
- **Saved sequences** — the sequences kept for each class: rename, delete.
  *Saved sequences*, below.
- **All word lists** — read-only: every word of every list, a panel per
  family (its count, its description, the ways it is offered) and a block per
  list, `data-wl="<family>-<n>"`. It exists because the picker shows only four
  words of a list as a reminder, so nothing showed what a list holds. It draws
  from `WordLists` and keeps nothing of its own, so a new list appears by being
  added to `word-lists.js`. A word shows with its syllable dots (they help a
  teacher read *fan·tas·tic*) and without the `{}` round a red word's heart
  letters or the `+` before an ending. *Find a word* matches the plain word
  and works in place (it hides and `<mark>`s what is on the page, never
  redraws, so the box keeps focus). The jump links are plain `#wl-<family>`
  anchors: the dashboard has no hash router. The class filter is hidden here
  (not in `FILTERED`): a word list belongs to no class. Retired modes are not
  shown, as in the picker. The nav label is *All word lists* because a
  student's page already has a *Word lists* tab.
- **Classes** — built to fit a screen without scrolling past boxes. One
  panel (`#tClasses`): its header line holds the title at the left and *"24 on
  the roster now"* with **Import roster** (`#tImport`, roster import into a
  class — see above) at the right; one short line (*"Everyone on a class sees
  its students. A class never changes what a student sees."*); **one row per
  class** (still `.clsCard`, a grid: name · size · teachers · add a co-teacher
  from the approved list / rename / delete when empty; remove a co-teacher
  with its × while more than one is left; the teachers column has a 180px floor
  and the buttons wrap under each other before they would run over it — the
  sidebar takes 216px, so the content is narrow well above the 900px
  breakpoint, and a long co-teacher name used to push its chips over Rename);
  *Create class* as one row at the
  foot; and at the very foot a slim **Linked co-teachers** section (`#tLinks`,
  *Linked co-teachers* — ask, accept, unlink — see "Linked co-teachers" above):
  its heading and each link as an inline chip group on one wrapping line
  (*Linked · Maya Ortiz · Unlink*), the pick box at the end, and the long
  explanation behind a `<details>` (*How linking works*, same text). A link's
  one-line sentence (*You share the classes you each made.*) is kept as a
  hover title and visually hidden text (`.vh`) rather than shown. The click
  handler for unco / rename / delete is bound to `#tClasses` by id, not to
  "the second panel" as before the import panel went. Then a *Who's in which
  class* table that moves a student when you pick a class and say yes (as adding
  a co-teacher and asking to link also ask first: one slip of a menu used to
  do it; a no puts the menu back): dense rows, the email
  beside the name, the note line small under it, and the **Activities** cell on one
  line with an ellipsis and its full text in `title` (`table.t.moveTable`).
  A class decides who sees a student, never what the student sees.
- **Manage** — one page, one section at a time behind a row of tabs: a
  real `role="tablist"` (arrows, Home and End move between tabs), the open
  one remembered in `localStorage` (`ei.manage.section`).
  - **Archived** — every archived student, with *Unarchive* and *Open*.
  - **Backup** — one JSON file of everything this account can read,
    fetched fresh from the database rather than from the page (which has
    sanitized and folded it): the teacher's roster rows, assignments,
    notes, students' docs and class docs of every class they teach, the
    teachers list and the co-teacher links that name them; for the admin,
    every collection including the old `config/class`. Named
    `english-intensive-backup-YYYY-MM-DD.json`. There is no restore, on
    purpose: putting data back is a decision for a person in the console.
  - **Teachers** — admin only, and absent entirely for anyone else: each
    site teacher with their classes and student count, add by @seq.org
    address and name, and remove (refused while they're the only teacher
    on a class; otherwise it deletes their `teachers/` doc and takes them
    off every class — nothing else is deleted).

### Archive

An archived student is **hidden from every view and deleted from
nothing**: the table, the cards, Trouble
spots. They keep practising whatever they were given. The flag is on the
CLASS, shared by its co-teachers: `classes/{id}.archived` as
`{<key>: true}`, keyed by the id the
page uses — the uid, or `roster:<email>` before they've signed in — and
both keys are checked, so a student archived while pending stays archived
once they sign in. Unarchive writes `false` (a set-merge can't delete a
map key without `FieldValue`, and `false` reads the same).

**Archive writes one class, Unarchive may write several.** `archivedMap()`
reads every class's map, and a student can be moved or imported into another
class after they were archived. So `setArchived(st, false)` writes `false`
into every class on the page that holds `true` for either key, and into the
current class; otherwise the old class would hide them with nothing on the
dashboard able to undo it. It is one batch, and a failure puts every map back.
A student in no class can still be unarchived (their page offers *Unarchive*
whenever they are hidden). A class this teacher is not on is not on the page,
so it neither hides the student from them nor gets written. In `teacher.js`
`students` is the class with them taken out and `everyone` still has them,
for the lookups a hidden row must not fool: whether an address has signed
in, how big a class is (a class of archived students is not empty), a
co-teacher rewrite.

### Deleting a class

Only an empty class offers *Delete*, but that was worked out from the page as
loaded, which may be hours old, and a class deleted from under a student
strands them. So after the confirm the handler runs `loadAll()` again and
`inTheWay()` looks once more: anyone in `membersOf()` (archived and not yet
signed in included), the teacher's own test student, and any other teacher's,
which is on no list here and is found by its assignment (`test === true` with
this `classId`). Another teacher's counts only while the class has a teacher
besides the one deleting: one left behind by a teacher since taken off strands
nobody, and would otherwise block the delete for good. Somebody there: nothing is deleted, the page is redrawn and
says why (*"Not deleted. Period 3 has 2 students now."*). The class already
gone: just the redraw. The reload failed: nothing is deleted. What is left is
one round trip; the rules do not check that a class is empty.

### Delete a student

Archive hides and *Remove from roster* takes the imported row. **Delete
student** (a panel under Archive on the student's page, Notes tab) is the only
thing that erases a student, and it is **the admin's alone**: the panel is
drawn only when `admin` is true (`EIAuth.isAdmin()`, read once at boot; never
for the test student, which has its own Remove), and `deleteStudent()` refuses
anyone else. `firestore.rules` is what enforces it: `students/{uid}` has
`allow delete: if isAdmin()`. Until December 2026 it had no delete rule at
all, on purpose (a compromised teacher session must not be able to erase a
term of practice), and that still holds for teachers and for students
themselves. `assignments/`, `notes/` and `roster/` already let the admin
delete, and the class rule lets the admin edit `archived`. **Re-publish the
rules in the Firebase console** or the button will be refused for everyone.

What it removes, as `deleteStudentBody(s)` (pure, pinned in `tests.html`):

- `students/{uid}`, only once they have signed in (a pending student's uid is
  the made-up `roster:<email>`, which is not a document);
- `notes/{uid}` and `assignments/{uid}`, only when one exists (the page
  reads the note again first, and `freshen()` the assignment and row, so a
  co-teacher's change since the page loaded is not left behind);
- `roster/{email}`;
- their keys in `classes/{id}.archived` on **every** class that holds one:
  the uid and `roster:<email>`, and a `false` an Unarchive left behind. These
  are real field deletes (a nested `DELETE` marker, which `commitWrites` now
  turns into `FieldValue.delete()` anywhere inside a plain map, not only at
  the top level), so the archive map keeps no dead keys. A set-merge with
  `archived: { key: delete }` leaves every other student's key alone.

**One batch, in the order above.** All of it is at most six writes, so it is
one `commitWrites` batch: it lands whole or not at all. A failure part-way
therefore cannot exist; the student is exactly as they were and the same
button is pressed again ("Didn't delete — check the network and try again.").
The order is only the order the plan reads in. A document the page knows is
gone is left out of the plan, so what the plan says is what is there. On
success the page drops its local copies (assignment, note, roster row, the
archive keys, the student from `everyone` and so `students`) and goes back to
the class list; it does not reload.

**If they sign in again they start with nothing**, on any other device: there
is no `students/{uid}` doc, no roster row and no assignment, so the home page
is empty and the doc is made fresh with only name, email, photo and totals. The
same address is no longer on any roster, so they join no class until a teacher
imports them again. Two things this does not reach, both on the student's own
computer and both in `store.js`:

- **The offline mirror.** Sign-out removes the mirror, the "new list" notes
  and the missed-word piles of the student signing out
  (`EIAuth.forgetDeviceData(uid)`), so after a normal sign-out there is
  nothing on the Chromebook to bring back. It does so only when the last flush
  settled with nothing left unsaved, so a student who closed the lid or signed
  out with the network down may still have a mirror there. That mirror says
  the student `had` a document, so a load that finds none starts with nothing
  and sends nothing ("Per-student tracking"). Two cases still reach it: a
  mirror written before the `had` flag existed behaves the old way (the words
  stay on the page and are written up with their old history if answered
  again); and if the student first signs in on another computer, there is a
  document again, so words still unsent on the old computer are sent to it
  with their old history.
- **A tab left open writes the record back.** A student playing while the
  admin deletes them recreates `students/{uid}` at their next save (a
  merge-write makes the doc), with only what changed since. Delete when they
  are not at the site.

Tests: `tests.html` ("Delete student …") pins the plan and the batch, the
button and its confirm, and a failure; `tools/rules-test.mjs` the rules (admin
yes; a teacher on the class, a co-teacher, another teacher and the student no;
the batch the dashboard sends; a student starts over after a delete);
`tools/emu/teacher.loop.mjs` ("Delete removes every document") does it with
the real button against the real rules, for a student who has signed in and
one who hasn't, and checks a teacher who isn't the admin is not offered it.
Planted: `delete-leaves-assignment`, `delete-leaves-archive-key`,
`rules-teacher-deletes-practice`.

### Previewing a student

`index.html?preview=<id>` is the home page as one student sees it. Only a
**teacher** gets it (`EIAuth.isTeacher()`; anyone else's `?preview=` is
ignored): `store.js` loads that student's `students/{uid}`, assignment and
roster row — all readable by their teacher — so `myLists()` returns the
student's effective lists and the tiles carry the student's progress. A
one-line banner says *"Previewing Ana's games — nothing you play here is
saved to them."*, and **nothing is written**: while `preview` is set every
save path in `store.js` is a no-op, including the teacher's own doc and the
local mirror. A tile still opens the game page, which has no `?preview` and
so plays as the teacher. **Teacher view saves nothing either** (see *Teacher
view saves nothing*, below), so the teacher's own record is not touched.

### The test student

A teacher can try the whole site — give a list, give a sequence, play it,
watch the dashboard follow — without touching a real class. The **Test
student** panel sits under the Students table (and under *Get started* when
a teacher has no students yet): *Add a test student*, then *Open their page*
and *Practice as test student*.

**It is the teacher's own account.** Nothing else could work without a
rules change: a student writes only their own `students/{uid}`, so a made-up
uid could never accumulate practice, and a roster-row ("pending") student
can only be previewed, read-only. The teacher's own uid already has a
`students/{uid}` they may write, an `assignments/{uid}` they may write for
anyone, and no new collection is involved — **`firestore.rules` did not
change**, so there is nothing to re-publish.

**What marks it** is `test: true` on the teacher's own `assignments/{uid}`.
That document carries its lists and sequence like anyone's, plus the class
stamp the rules want on every write (`addTestStudent()`: the first class
the teacher teaches by name, or a class called *Test class* made on the
spot for a teacher with none; empty `lists` only when there was no
assignment already, so adding never clobbers one). `buildTestStudent()`
turns that doc and the teacher's own student doc into a student; the
dashboard names it *Test student* whatever the account is called.

A teacher taken off the site is no longer in `knownTeachers()`, so their
record would turn up as a student. `loadAll()` therefore also skips any
record whose assignment is marked `test`, and neither upkeep job (migration,
self-heal) is given it.

**It is in no list.** It is not in `students` or `everyone`, and every
count, table, class filter, Trouble spots, both CSVs and each class's size
are made from those two, so none of them can include it and none had to be
taught to leave it out. `studentByUid()` falls back to it, which is all its
own page (the sequence editor, the numbers, notes) needs: `positionOf`,
`planFor`, `saveSeq` and `notePanelHtml` all reach a student through it. Its
page drops the Class, Roster-row and Archive panels — there is nothing to
move, import or hide — and gains a strip with *Practice as*, *Reset practice*
and *Remove*. A class that holds it shows "· your test student" and has no
Delete button (a class counts as empty without it, and deleting one under
it would strand it); `restampBody()` includes its assignment when that
class's teachers change. Self-heal (`healBody`) does not reach it — it
works from `raw.students`, which leaves teachers out. Taking *yourself* off
the class that holds it removes the test student first (`dropTestStudent()`),
because afterwards the rules would no longer let you write it; add one again
when you are on a class. If a *co-teacher* takes you off, or deletes the
class, it is left holding a stamp you can't write with: its page opens but
saving a list is refused, and *Remove* is the way out (it needs only that your
address is still on the document).

**Practice as test student** opens `index.html?as=test`. `store.js` turns that,
for a teacher, into a flag in `sessionStorage` (`ei.asTest`) — per tab, so
the teacher's other tabs stay the teacher's and closing the tab ends it, and
it holds across home → game → home, none of which carry the address.
`seesEverything()` is then false, so `myLists()`, `plan()` and `settle()`
are exactly a student's and a sequence moves (and writes its `seq` mark, or
`seq2` for Other lists).
Unlike a preview it **writes**: plays are saved to the teacher's own
`students/{uid}`, which *is* the test student's practice. It is also the
*only* thing that does: a teacher not in test-student mode saves nothing
(next section). A thin strip
(`#ei-testbar`, in `practice.js` so every game page gets it) says so and
holds *Back to teacher view*, which flushes the last round before leaving.
It is pinned to the top, the body is padded down by its height
(`site.css` is border-box, so a `height:100%` body shrinks its content
rather than scrolling), and the games' fixed Home link and account chip
move down with it (`--ei-strip-h`). Two other places were tried and failed
on the game pages: a floating pill and a bottom strip both covered Start and
Shuffle, and a strip in the flow became a box beside the game, because those
pages' `<body>` is a centred flex row.

**Reset** (`resetBody()`) deletes `words`, `heard`, `fluency`, `seq` and
`seq2` from the teacher's own student doc, zeroes the totals, and clears the
device's mirror, "new list" notes and missed-word piles (`eiStats:<uid>`,
`ei.plan.seen:<uid>`, `ei.plan.seen2:<uid>`,
`blend|card|matchComeback:<uid>:*`); the lists and sequences stay. **Remove** does that and then deletes the
assignment — and the note only when there is one, because the rules error on
deleting a document that doesn't exist (there is no `resource` to check).
Both write a clear note beside the buttons and leave the panel as it was on
failure.

The admin's load reads every teacher's assignments, so other teachers'
test-student documents are present on the admin's page; only the one for
the admin's own uid is ever looked up.

**Teacher view saves nothing** (December 2026, Jonathan's call). Before, a
teacher trying a game from the ordinary home page wrote to their own
`students/{uid}`, which is the test student's record, and could move the
test student along its sequence without meaning to. Now `store.js` has
`teacherView()` (`!asTest && EIAuth.isTeacher()`) and
`savesNothing()` (a preview or teacher view), exported as
`EIStore.savesNothing`. `record`, `recordHeard`, `recordFluency`,
`finishRound`, the local mirror (`writeLocal`), the on-load meta write and
`classToCopy` are all gated on it, and so is the missed-word pile in
`game-core.js` (`comebackStore.write`). `settle()` already did nothing in
teacher view, because `seesEverything()` is true, so no sequence mark moves.
`flush()` and `scheduleSave()` keep only their preview and developer checks
on purpose: *Back to teacher view* calls `leaveTest()` and then `flush()`, and
the last round of a test-student session must still save after the mode has
been turned off. A page with no teacher signed in (the developer bypass, where
`isTeacher()` is false) behaves as before. The home-page banner
(`practice.js`) says plays there aren't saved and points to *Practice as test
student*; the emulator loop "teacher view saves nothing; only test-student
mode does" plays in teacher view, then in test mode, then back, against the
real rules. Planted: `teacher-view-saves`, and `student-view-saves` (a
preview that saves) was re-anchored on the new gate.

### One rule: a student sees what they were given

There is no class default, no period list, no course, and no "everything
when nothing is set". Each student has exactly one set of lists — their
own — and that set is what their home page shows. It is still one level
with no inheritance, but the set is no longer always fixed: a student the
teacher gave a **sequence** (see *Sequences*, next) is shown the list they
are on — in each sequence, if they have two — and that moves with their
progress. Without a sequence,
`EIStore.effectiveLists` is the whole rule: the student's `assignments/{uid}`
lists, else the lists on their roster row (set on the dashboard before they
had signed in), else nothing. Sequences come from the same one document
(`Adaptive.plansOf`, *Sequences*): the assignment when it has a `lists` array
or either plan, otherwise the roster row.

This replaced a precedence walk (own → roster → period course → period list →
class default → everything) with inherited cells drawn dashed, copy-on-write
edits and an *own ↺* button to hand a student back to their group. All of it
was correct and all of it needed explaining. With one level there is nothing
to inherit: a student's page and their row on the Students table are what
that student sees, and "who has nothing" — the only question the old default
answered — is asked out loud (the *No lists yet* card and pill).

### Sequences

A teacher can give a student their lists **in order** instead of all at once.
The student works on one list, and meets its ways of playing **one at a time**,
in the family's teaching order (*One way at a time*, below); when they have
finished the list, the next one replaces it on their home page. Finished lists
move to one closed fold, *"Lists you finished (N)"*, where they stay playable,
every way, and keep their stats; lists the student has not reached, and ways
of their list not yet open, are not shown at all — no locks, no "coming soon".
Four strings are the only new words a student sees: that fold's title, *"New
list: Red Words · List 3."* (the first time the home page loads after they
moved on), *"New: Cards for Blend Words."* (the first time it shows a way that
opened on the list they were already on; two at once: *"New: Cards and Say it
for Red Words · List 3."*) and *"You finished all your lists. Ask your teacher
what comes next."*

**Red Words and Other lists.** A student has at most two sequences, named by
what they hold: **Red Words** (the red-word lists, and nothing else) and
**Other lists** (every other family — Starting Blends, Blend Words, Nonsense
Words, sh / ch / th, Silent e, ar / or / er, Vowel Teams, oi / oy, Endings,
Multisyllable). The curriculum already decides which list
goes where (the teacher: *"the red lists are themselves a sequence … the other
lists are the ones that can be assigned in an order"*). Either can be there
without the other, and each moves on by itself.

The home page shows the list they are on in each, in the usual sections, and
**one** fold, *"Lists you finished (N)"*, for the finished lists of both; N
counts both. The notice says *"New list: …"* once for each sequence that moved
since the last load (one short sentence each), and *"You finished all your
lists…"* only when **every** sequence they have is finished: one finished
beside one still going says nothing, and the list still going is simply there.
`EIStore.plan()` gives the home page `{ uid, current, finishedIds,
finishedCount, finished, sequences: [...] }`: the first five across both
(`finished` only when all are; `current` is the open ways of each current
list), and one entry per sequence with its `which` (0 Red Words, 1 Other
lists), `setAt`, `index`, `count`, `finished`, `hold`, `current`, `finishedIds`,
`finishedCount`, `movedAt` (when the student's mark says they moved onto this
list by finishing one, else 0) and `untried` (nothing on this list answered
yet). The notes behind *"New list"* and *"New: …"* are kept per
sequence (`ei.plan.seen:<uid>` for Red Words, `ei.plan.seen2:<uid>` for Other
lists) as `{ setAt, index, open }`: `open` is every way the page has shown on
that list, so a way that was shown, hid again and came back is not announced
twice. A teacher previewing reads and writes neither.

The note is often not there: signing out removes it (a shared Chromebook), and
another Chromebook never had it. So with no note for this plan, the home page
still says *"New list: …"* when `movedAt` is within the last 14 days and the
list is `untried`. A landing has no time and says nothing. *"New: …"* needs the
note.

**What is stored.** Each in its own fixed field of `assignments/{uid}` — or of
`roster/{email}` for a student who has not signed in — next to `lists`:

    plan    Red Words     its mark: students/{uid}.seq
    plan2   Other lists   its mark: students/{uid}.seq2

Both have one shape:

    {
      steps: [ { ids: ["red-1-cards", "red-1-say"] }, { ids: ["red-2-cards", "red-2-say"] } ],
      bar:   0.9,    // 0.5 to 1 in steps of 0.05
      at:    0,      // the step the teacher last set as current (0-based);
                     // the number of steps means past the end: finished every list
      hold:  false,  // true: stay on `at` until the teacher moves them
      setAt: 1795563000000   // Date.now() when the teacher saved it
    }

A step is a **map**, not a bare array — Firestore refuses an array directly
inside an array. Every id in one step is a way of playing the same list; one
list per step; the ids in the family's teaching order, the order the student
opens them in. Everything below is true of each sequence on its own.
`firestore.rules` has no list of allowed fields on these documents, so none of
this needed a rules change.

**Reading it: one function, both sides.** `Adaptive.plansOf(assignment,
roster)` returns `[Red Words or null, Other lists or null]`. `store.js`
(`EIStore.effectivePlans`) and `teacher.js` (`plansFor`) both call it, so the
student's browser and the dashboard cannot read a document differently.

- **One document is the source of both:** the assignment when it holds a
  `lists` array or either plan, otherwise the roster row.
- **Nothing read back is trusted** (`Adaptive.sanitizePlan`, per field): wrong
  types are dropped, a bar or a position out of range is pulled in (to the
  end, for `at`), and a plan with no usable step is `null`.
- **Each field holds its own kind.** A red list's ids all start `red-` and no
  other list's does (ids are permanent; `Adaptive.isRedId`). An id of the
  wrong kind — a red one in `plan2`, any other in `plan` — is dropped, and a
  step left with nothing goes. The dashboard never writes one; this only keeps
  a hand-edited document from crashing either side.

**Writing it.** Every dashboard write about sequences — Save, Stop, Give — is
one merge-write of **both** fields (the one that changes, and the other
written back exactly as read, or deleted when there is none), `lists`, the time
and the class stamp (`seqBody` in `teacher.js`). Written back exactly as read,
a sequence keeps its `setAt`, so its mark keeps counting and nobody moves.
`lists` is the union of each sequence's current list (its last list, once
finished): with a plan, the plan decides, but anything that reads only `lists`
still sees what they can play now. Writing both fields is what keeps a write
about one sequence from losing the other: a student set up before they signed
in has their sequences on their roster row; once they have signed in the
dashboard writes their assignment, and from that write on the assignment is
the source — of both.

**Read again before writing.** A dashboard loads once and can stay open for
hours while a co-teacher saves, so "written back exactly as read" must mean
as stored *now*, not as this page loaded it: otherwise teacher B's old page,
saving Other lists, puts back the Red Words teacher A has just replaced.
Save, Stop, Give, Remove from roster, Save activities, Save note and a class move
therefore first read each
student's assignment and roster row again (`freshen()`, the two documents
`plansOf` reads), then their class (every write carries a copy of its
teachers, and the rules refuse an old copy), put what they read in the
page's copies, and work the write out from those. (A move stamps the
*destination* class, so that class doc is read again too; a roster import
that is refused re-reads the classes it stamped before its one retry.) The
same `rowGone()` check as Save's keeps a pending student whose row was deleted
from being written back as a new one. A read
that fails writes nothing ("Didn't save — check the network"). What is left
is one round trip, not a page's whole life; nothing here is a transaction,
so that the writes stay ordinary batches the emulator loops can watch.

One exception: a read the **rules refuse** keeps the page's copy and the
write goes ahead as it always did. That is a student who has just arrived
in this teacher's class from one they can't see, whose assignment still
names the old class's teachers: the rules let this teacher write it (the
student's own record names them) but not read it, self-heal can't see it,
and that first write is what brings it into the class. A transaction would
need the read and so would leave that student stuck.

- A section left alone is written back as stored now, even one the
  teacher opened and closed without a change (an untouched draft, empty or
  not, is never written as "no sequence").
- A section the teacher edited whose stored sequence has changed since the
  draft started (each draft keeps `sig`, `planSig()`: the stored sequence
  it began from, cleaned as `plansOf` cleans it) is not written over
  unseen. Nothing is saved and the page says *"Not saved. Another teacher
  changed Ana Lopez's Red Words after this page loaded. Press Save again to
  replace their change, or Discard to see it."* The draft then counts their
  change as seen, so a second Save replaces it on purpose.
- Stop writes nothing when the sequence it is stopping, or whether the
  other one exists, changed since its confirm described them, says so
  under the heading, and drops the page's drafts (the confirm already said
  unsaved changes go) so what it shows is what is stored now.
- A student shown as not signed in whose roster row has gone since is not
  written (a write would bring the row back with no name): Save and Stop
  say so, and Give leaves them out.

**What "finished" means.** A step is finished when **every** id in it has
reached the bar (`Adaptive.wayReached`):

    solid and at pace  +  min(hard words, floor(total / 4))  >=  ceil(bar × total)

*Solid and at pace* is `Adaptive.listSolid`, the count behind `listShare`. A
**hard** word is one answered 8 times or more that still isn't solid and at
pace. So 20 words at 90 % need 18, and up to 5 of those can be hard words: 13
solid and 5 hard will do, 12 solid and 8 hard will not. 28 words need 26, with
up to 7 hard. Whole words, never two fractions compared, and a float cannot
decide it. A teacher is shown the solid words and, beside them, how many hard
words are set aside (*"14 of 20 · 4 set aside"*), so a finished list never reads
as *"4 more to finish"*. `Adaptive.wayCount` is the one place that counts it;
`wayReached` and the dashboard both ask it. A finished row in the editor still
gives the solid words only. "Every way the teacher ticked" means
a student ticked for Say it *and* Cards has to get both there. An id the library
no longer has is skipped, not waited on. `stepFinished` and `openIds` both ask
`wayReached`, so they cannot disagree.

Why hard words count (the teacher, 2026-12-22): with solid words alone, a
student reading 80 % right, or one with a few words the mic always mishears,
never left a list. Simulated on the real code, 20 words, 2 rounds a day, median
rounds to finish, before → after: 85 % right 88 → 9; 80 % never → 12; 70 %
never → 65; 60 % and below still never (the dashboard says stuck); 3 to 6
always-misheard words never → 8 or 9. The cap is what keeps a student who is
missing most of a list on it. The words set aside are not forgotten: they come
back (*Kept*, under *Adaptive practice*).

**Only words on the list now count** (2026-12-03). A word taken off a list keeps
its stats under that list's id (nothing deletes a student's history), so
counting every stat under the id let a student finish a list on words it no
longer has, and let a tile read "22 of 20". Now `store.js` (`totalOf`) and the
dashboard (`listWords`) hand Adaptive each list's **words**, not its size, and
`listSolid`, `listShare`, `stepFinished`, `openIds` and `planState` count only
those words (`listMeasure` takes either; a bare number, the older form, still
counts every word under the id, and only tests pass one). `EIStore.statsFor`
and the dashboard's per-list counts filter the same way
(`Adaptive.statsForList(stats, id, words)`), so the student's tile, the
dashboard and the bar count the same words (a test checks that no list holds a
word twice, which would make the two differ). A word put back on a list counts
again with the history it had. One rule still reads every stat under the id:
`openIds`' "played", since a way the student has played must not close when
its words are taken off. Whole-student totals (answers, accuracy, the
hardest words, the downloads) still include every word ever answered: they are
history, not progress through a list. The sequence loop's *ghost* practice
makes words that are not on a list solid under its id, and they must count
nowhere.
This is the same measure the site uses everywhere (`isMastered` and not
`isSlow`); the bar changed from four-in-five to 90 % by default and settable
per student, and on 2026-12-03 solid itself started forgiving old misses (see
*Solid* under *Adaptive practice*).

**Say it is on by default in every step** (the teacher, 2026-11-25: *"say it must be
in every step sequence"*; then 2026-11-30: *"let's make it so the teacher can
disable it. but it should be on by default"*). Cards is a self-rating — the student presses *Got
it*, and a Got it counts as right — and a step finishes when every way of
playing it reaches the bar, so a Cards-only (or Match-only) step would let a
student move on without anything having heard them read. One pure function,
`WordLists.withSay(ids)`, returns a step's ids with that list's Say it id
present, in the family's teaching order (`inTeachingOrder`; until 2026-11-27 it
put Say it **first**, which the teaching order replaced: Say it is in every
step, but on Red Words it is the last way to open). A list that offers no Say
it gets only the ordering. The steps the dashboard makes for the teacher go
through it: Give Red Words, the ready-made orders, Put these in order, and the
first ticks of Add a list. A step the teacher ticked by hand (Add a list,
Assign activities) and a saved or copied order are kept as they are, only
sorted (`inTeachingOrder`): `draftWays`, `draftAdd`, `draftReplaceLater`,
`planBody`, `givePlan` and `savedBody` no longer put Say it back. In Add a list
and Assign activities the Say it box starts ticked and can be unticked, with
one line under the boxes: *"Say it is the one activity that hears the student
read. Untick it only if you mean to."* (For Nonsense Words, whose Say it is
checked by the student, the line says that instead: `sayWhy`.) A step without
Say it finishes on the ways it has, Cards alone included: that is the
teacher's call. The dashboard is the only writer of a plan, so nothing patches
a stored step on read (nor re-sorts one: a step's stored order is the order
its ways open). Lists given without a sequence are unchanged.

**One way at a time** (the teacher, 2026-11-27: hear it, read it with help, read
it alone and checked, read it fast, spelling after reading; the next activity
opens when the one before it reaches the bar). Only inside a sequence: lists
given without one show every way at once, as before. `Adaptive.openIds(step,
bar, stats, totalOf)` says which of the current step's ids are open, in the
step's order:

- the first is always open;
- each next one opens when **every** one before it has reached the bar —
  `wayReached`, as in *What "finished" means*, hard words and all, so 18 of 20
  solid opens the next, as do 13 solid and 5 hard, and 17 solid alone does not;
  an id the library no longer has is skipped;
- an id the student has **already played** (any stat under it) is open whatever
  the ones before it say. A word can drop out of the top box, and a way the
  student has played must never disappear again (no stored field needed: stats
  only grow). A way opened but never played can close again until the ones
  before it are back at the bar.

Without `totalOf`, only the first (and anything played) is open. It is pure and
stores nothing, and the step is finished exactly when every way reaches the
bar; the last way to open is the last to finish. `Adaptive.planPosition` returns it as `current` (the open ways:
what the student can play now; `step` is all of the step's ids), so the home
page, `EIStore.myLists()`, a game page's "is this assigned", the dashboard's
`effectiveLists` and the flag line all see the same open ways. Like the
position, it is worked out once per page load: a way that opens mid-round is
there on the next page.

**Where the position is worked out, and why there.** In the *student's*
browser, in `store.js`, by `Adaptive.planState(plan, stats, totalOf, seq)`
(wrapped, with the lists that follow from it, as `Adaptive.planPosition`,
which the dashboard calls too — once per sequence, each with its own mark): start
at `plan.at`; if the student's own mark is this plan's and further on, start
there; if the teacher is holding them, stop; otherwise walk forward while the
step is finished. It is pure and has no clock, so the dashboard runs exactly the same
function on the same stats and the two cannot disagree (`tests.html` runs the
dashboard's code and `store.js`'s on the same inputs and expects the same index). It has to be the
student's browser because a student can never write `assignments/{uid}`
(`firestore.rules`) and a teacher's browser has no student's stats until it
opens the dashboard. It runs **once per page load** — never mid-round: a student
who finishes a list's last word partway through a round plays the round out
on that list and meets the next one on the next page. With no `totalOf`
nothing moves (the safe way to be wrong, as in `listShare`).

**The high-water mark.** A finished list can be replayed, and a word can drop
out of the top box, so position is not recomputed from nothing each time. The
first load under a plan has the student's browser write where they are to
`students/{uid}.seq = { at, of, when }` — `seq2` for Other lists, so the two
marks can never be mistaken for each other whatever their `setAt`s are — and
after that it writes only when the position comes out further on than what was
stored for this plan (through the same debounced save as everything else, under
the same guards: no write on a failed read, in preview, or for the dev user).
The next load starts from there. `of`
is the plan's `setAt`: a mark made under an older save of the plan is ignored
the moment a teacher saves a new one, so re-saving a sequence recomputes from
what the student has actually learned. `at` may equal the number of steps (past
the last one). `when` is when they last *moved on*, and it is news: to the
dashboard (*"Moved to a new list on Tuesday"*, the *Moved to a new list this
week* card) and to the home page (*"New list: …"*). The **first** mark under a
plan is a *landing*, not a move — a teacher who gives a sequence to students
already solid on its first lists puts them on a later list at once, and that is
where they land, not something they did that week — so it is written with
`when: 0`, even where it equals the teacher's `at`, and only a later move
carries the time. It has to be there before the first finish: written only on
moving, the first list a student finished looked like a landing and was never
news. It costs no extra write, because the load's own save carries it. Without
a mark, replaying List 1 and missing a few words would put a student back on
List 1.

**What a student could do.** `students/{uid}` is write-your-own-document, not a
whitelist, so `seq` (and `seq2`) needed no rules change, and a student *could* edit their own
`seq`. The worst that does is move themselves along or back in a sequence the
teacher set, and the same `planState` on the dashboard's side is how a teacher
sees where each student really is. They can never write the plan itself (`assignments/`
and `roster/` are read-only to them), change the bar, or reach a step the
teacher has not set. A teacher's own home page ignores plans (it shows every
game) and a teacher previewing a student sees that student's position without
anything being written for them.

`tests.html` pins every function (a bar of 18 of 20 finishes and 17 does not,
two ticked ways with one short, a slow word, `hold`, an old `seq`, replaying a
finished list, a deleted id, a wrong-kind id, Other lists alone, and the check
that a student with no plan gets exactly what `effectiveLists` gives them), the
teaching order of each family, and the open rule (first open; the next at
exactly the bar and not one word below; a played way stays open; a slow word
does not count; a deleted id skipped; the dashboard and `store.js` agreeing on
the open ways).

### A student's page

Click a student (in the Students table, in Manage → Archived, or in the narrow
list of the class's students at the left of this page) to open their page. The
list at the left follows the class filter and has the open student marked; a
student reached from Archived who is not in the filter is added to the top of it.
Above the tabs are the student's name, one line — *"Period 3 · practiced
yesterday · 4 rounds this week"*, or *"hasn't signed in yet"* for a roster
row — and a **Student view** button for this student. Three tabs, a real
`role="tablist"` (arrows, Home and End move between them):

- **Word lists** (opens first). Always two sections, one under the other:
  **Red Words**, then **Other lists**, each its own sequence editor, full width.
  There are no side cards: *which list they are on* and *which they finished*
  are the **Now** and **Finished** tags on the rows (the old "On now" and
  "Finished lists" cards said nothing the rows did not). Layout is meant to
  save scrolling (teacher, 2026-12-18: *"managing lists has options all over
  the place and a lot of scrolling for each student"*): tight padding, one
  line per row, one toolbar per editor.
- **All practice data.** *Say it words to check* first, when there are hard
  or marked words (see *The teacher's mark*); then the numbers, *What goes
  wrong*, *Hardest words*, *Reading rate* and *By list*. *Hardest words* is the
  30 worst-ranked words that aren't solid (`hardestRows`: the same test as
  *Words solid* above it, so a word marked *Read it right* is out). It used to
  list the 30 lowest-ranked even when they were read right every time; with
  practice and nothing left it says *"Every word practiced so far is solid."* *By list* ends with
  **3 days**: words right on three different days (or marked), out of the list.
  *Solid* can come from one good afternoon; this column can't.
- **Notes and class.** *Notes*, *Class*, *Roster row* and *Archive*, unchanged,
  and, for the admin only, *Delete* (see "Delete a student").

Below 900px the student list becomes a strip and rows and toolbars wrap.

**The two sections.** Each editor is headed with its name and, in small type
beside it, what it holds — **Red Words** *10 lists*; **Other lists** given
*Sounding it out*, *Starting Blends, Blend Words, sh / ch / th … · 9 lists*
(past four families, the first three and "…"; `holdsText`). **Red Words, when the student has none,** is one
button, **Give Red Words**, with one line beside it: *"Every Red Words list in
order, List 1 to List 10, with Cards and Say it. Nothing changes until you press
Save."* It fills the section with every red list in list-number order, Cards
and Say it (the ready-made *Red Words, Lists 1 to 10*), at the usual percent, as
a draft: nothing is given to anyone until Save, so *a student sees what they
were given* still holds — no student is ever given Red Words without the
teacher pressing something. After that it is the same editor as Other lists.
**Other lists, when the student has none,** is the editor with no rows (Add a
list, Use a saved sequence, Copy from another student). In Red Words, *Add a
list* offers only red lists; in Other lists, only the rest.

**An editor.** The heading line holds the section name and what it holds at
the left and the percent control (*"A list is finished when [−] 90% [+] of its
words are solid."*, small, same ids and `aria-live`) at the right. Then one row
per list, top to bottom, numbered, **each one line** when not open
(`.seqRow` is a wrapping flex row: number · title · tag · the ways in muted
small type, then `.seqBtns` pushed right; it wraps only when truly too
narrow). A **finished** row says which list, the ways it is
played in words (*"Say it · Cards"*), and *"Finished 14 Nov · 19 of 20 solid"*
on the same line
(the date is `seq.when`, which is only the latest move, so earlier finished rows
show the count alone), with **Go back** — the visible text is short, the
`aria-label` is still *"Go back to Red Words · List 1"* and names the list. The row they are on is
marked **Now**; its header line is like any other (buttons at the right of the
title), and under it, in `.seqDetail`, come the open line and the ways' progress
**side by side** (`.seqWayGrid`, one column per way,
`repeat(auto-fit, minmax(220px, 1fr))`, each the `wayLine` text with its meter
under it). When it has more than one way, one line saying which are open to
the student — *"Open: Match it, Say it · Next: Cards"* (*"· Next: Say it, then
Cards"* when two are waiting; just *"Open: …"* once all are), from the same
`Adaptive.openIds` the student's page runs — then a bar for each way of playing,
in the teaching order, with a tick at the percent, and
the count in whole words — *"Say it: 14 of 20 solid. 4 more to finish (18 of
20). 2 more are right but slow."*, or with hard words set aside *"Say it: 14 of
20 solid, 4 hard words set aside. Finished (18 of 20)."* A slow-but-right word
can be one of those set aside, so next to them the line says *"2 are right but
slow"*, without *"more"*. The bar fills with the
solid and the set-aside words together — with **Move on now** (not on the last list,
which finishes at the bar), **Assign activities** (the same panel as a later row's)
and **Take out**; the Now row can't be moved. Changing the Now list's ways is an
edit like any other: the walk starts where the student is (K1), so unticking a
way they have already met the bar on can finish the list and move them on, and
ticking a new one keeps them there. Later rows — the first is *Next* — can be moved
earlier or later (buttons, not drag), have their ways of playing changed
(**Assign activities**: the boxes in the teaching order, the order the student will
meet them; Say it can be unticked, with the line that says why it matters —
*Say it is on by default*, above), or be taken out. There is no reordering the ways of a
list: the site sets it.

**Take out works on every row** (the teacher, 2026-12-18: *"add a delete list for students to
remove assigned lists even if they aren't finished"*): a later row, the Now row, or a
finished row (which has **Go back** beside it). It edits the draft like any other
button, so nothing is written until Save, and **Discard** puts the list back. It never touches
the student's practice record: their stats stay under the list's id, so a list added again later
has its history. `draftRemove(d, i, idx)` in `teacher.js`:

- **A later row** goes; nothing else moves.
- **The Now row** goes and the list after it is Now: `at` is set to where Now was, and
  `hold` comes off (the hold was for the list that is gone). The walk then goes on from
  there as it does for any edit, so a student who has already met the bar on the next list
  moves past it. Taking out the *last* list puts `at` past the end: they have finished
  every list.
- **A finished row** leaves the *Lists you finished* fold. The places after it step down
  one — `at`, and `endAt` for a student who had finished every list — so the list they are on
  stays the one they are on.
- Taking out **the only list** leaves that section empty, and Save removes that sequence
  (unlike *Stop using this sequence*, which leaves the list they were on as a game, this
  leaves nothing of that sequence). When that was every sequence they had, Save writes both plan fields deleted and `lists: []` — a body
  with no sequence in it, which `seqBody` writes only when the teacher changed something
  (`saveBody` passes `allowEmpty`); Stop and the other writers still get `null` for no sequence.
  `firestore.rules` is not involved: it has no list of allowed fields on these documents.
  The section reads as it does for a student with no sequence (an empty Other lists editor;
  Red Words keeps its editor with *"No lists yet"* until Save, then shows **Give Red Words**).
  Save stays pressable for an emptied sequence.

Under the rows is **one wrapping toolbar** (`seqControlsHtml`): **Add a list**,
*Use a saved sequence* + **Use it**, *Copy from* (*another student*, visually hidden so the
label's full text stays) + **Copy**, **Save this sequence** with *for Period 1*, and, at
the right end, **Stop using this sequence** (when the section has a stored
sequence). The add panel, the ways editor and the name-it box open *below*
the toolbar or the row, as before (`saveSeqHtml` is the inline button,
`saveNameHtml` the box). The controls, in order: **Add a list** (one list not already there, at least
one way ticked, the boxes in the teaching order; Say it starts ticked and can
be unticked, and the other ticks start as a copy of the step above when
it is the same family; the chooser opens on the next list of that family),
**Use a saved sequence** (the section's own ready-made one, then each class's
saved ones — *Saved sequences*, below) and **Copy from another student** (each
other student's sequence of the same kind, by name), and **Save this sequence**
to keep that section's sequence for the whole class. The percent control
(top right of the editor) moves in
steps of 5 from 50 to 100; changing it redraws the counts at once.

The two ready-made sequences are built from the library when asked for, not
stored, so nothing goes stale when a list is added or retired: *Red Words, Lists
1 to 10* (offered in Red Words) and *Sounding it out* (Starting Blends, Blend
Words, sh / ch / th, Silent e, ar / or / er, Vowel Teams, oi / oy,
Endings, Multisyllable; offered in Other lists), each with Say it and Cards, in
the teaching order (Cards then Say it on Red Words, Say it then Cards on the
rest). An order given before a list was added keeps its steps: it is a copy. Using one — or a saved order, or copying another student's — uses only
the steps of the section's kind and replaces only the lists still to come,
after a confirm that names them; the finished lists and the one they are on
stay, and no list is ever in a sequence twice. A *saved* sequence also brings
its own percent, and the confirm says so. One that would bring nothing changes
nothing, and the line under the heading says why: *"Nothing added: “Red Words 1
and 2” has no other lists."* (or *"… has no Red Words lists."*), or *"Nothing
added: every list in it is already in this sequence."*

**Move on now** sets `at` to the next step and takes `hold` off. **Go back**
(on a finished row) sets `at` to that step and puts `hold` on, and the row reads
*"Staying here until you press Move on now."*

**Each section on its own.** Each has its own percent, rows, Move on now, Go
back, Save this sequence and **Stop using this sequence** (when it has a stored
sequence). In `teacher.js` a section is `which`: 0 Red Words, 1 Other lists —
the same number as its field (`plan`, `plan2`) and its mark (`seq`, `seq2`).
Other lists' DOM ids end in `2` (`seqHead2`, `seqPct2`, …) so the page never
has one id twice; buttons find their section through `data-which`, and focus
after an edit stays in the section it happened in. One Save bar serves both.

**Edits go to a draft** (`drafts[0]` for Red Words and `drafts[1]` for Other lists, plain data; every edit is a small pure
function — `draftMove`, `draftRemove`, `draftWays`, `draftAdd`, `draftBar`,
`draftMoveOn`, `draftGoBack`, `draftReplaceLater` — pinned in `tests.html`). A bar
at the bottom says *"Changes not saved yet"* with **Discard** and **Save**.
Save first does what an open panel's own button would (`applyPanels`): **Done**
for the ticks in *Assign activities*, **Add to the end** for *Add a list*, and
the line after it names a list added that way. *Add a list* opens with a list
already picked, so it counts only once the teacher has picked a list or ticked
a box (`ui.addTouched`). An untouched panel is just closed, and nothing is
added. A panel that has to pick again (its list went into the section some
other way) counts as untouched. Ticks not yet Done count as unsaved, so the
bar shows and leaving asks. Discard asks first (both sections go at one
click), and a no leaves the editor as it was.
Save is one merge-write of both fields, `lists`, the time and the class stamp,
to `assignments/{uid}` or to `roster/{email}` for a student who has not signed
in (`saveBody` → `seqBody`, *Writing it*, above). A sequence whose draft changed
is written afresh: `setAt` is now, `at` is the step shown as Now — the number
of steps when that is past the end, so a student who has finished every list
stays finished without their old mark. Because `setAt` changed, the old
high-water mark stops counting, and it does not need to.

**K1: nothing the teacher does moves a student backwards, except Go back to
this list and raising the percent.** An edited draft's Now is walked from
where the student is (`draftStart`): a lowered percent, a saved, ready-made or
copied order, and moving or taking out later lists all leave them where they
were or further on — and so does taking out the list they are on (the next list
becomes Now, or one further on if they have already met its bar) or one they
finished (the list they are on stays the one they are on; the counts, *List 3 of 8*,
just get shorter) — a finished student stays finished, because `at` can say
"past the end" — and lists added after the end start them on the first added
list they have not already finished. A **raised** percent measures again from
where they are: a finished student is measured again on the last list, and is
on it again if it no longer meets the new bar. A saved sequence used in the
editor that brings a higher percent than the student's is raising the percent
too (its confirm says *"The percent becomes 75%."*). Go back holds them where the
teacher put them. A sequence whose draft did not change is written back
exactly as stored, so editing one never resets the other's mark (or its
*Moved to a new list* news). With no edit there is no Save bar and nothing is written. `lists` is
the current step's ids of each. Switching student, going back to the list, the class
filter, Refresh, a sidebar item and closing the page all ask first when there is
a draft or an open panel with unsaved ticks.

**Where "Now" comes from.** `positionOf(uid, which)` in `teacher.js` is
`Adaptive.planPosition` on the student's own stats and `seq` (or `seq2`) —
`store.js`'s code, not a lookalike — so the
editor cannot say Now about a list the student's home page does not show.
`effectiveLists()` uses it too, so the Students table, the CSV and the rest see a
sequence student's real lists (finished, then current).

**A student with games and no sequence** sees, in place of the rows, *"These 3
activities, all at once, in no order"*, the sentence the roster shows
(`WordLists.describeAssignment`), **Put these in order** (one step per list from
what they have, as a draft: the red games into Red Words in list-number order,
the others into Other lists in the library's order) and the picker behind a
*Change these activities* fold, saved as before with **Save activities**. A student with
nothing gets *Give Red Words*, an empty Other lists editor, and the same fold.

**Ticks not saved yet are a draft** (`gameDraft`), as a sequence's edits are.
They used to be lost without a word on a click to another student. A redraw
(*Read it right*, say) puts them back with the fold open and *"Not saved yet."*
beside Save activities; leaving asks the same question as for a sequence draft, and
so do the buttons that put a list into a section and so take the fold away
(*Put these in order*, *Give Red Words*, *Add this list*, *Use it*, *Copy*).
Opening *Add a list* or changing the percent makes an empty draft, not a
sequence, so the fold stays. A save of the ticks drops that empty draft, so the
page shows the games rather than an empty section. **Save activities** is heard on
`#tBody` (`bindSeq`), not bound on the button, because the editor's own redraw
draws the fold again. The draft ends when the ticks are saved, when
they are back to what is saved, or when it is dropped; a failed save keeps it,
and until a save lands leaving still asks. *Saved* means the ids the picker
drew (`savedTicks`): an id with no box cannot be ticked, so it never counts as
a change.

**Stop using this sequence** (after a confirm that names it — *"Stop using the
Red Words sequence for Ana Lopez?"* — and says what leaves and that the other
stays) deletes that section's field and writes the other back exactly as
stored, so the student stays where they were in it (`stopBody(uid, now,
which)`). `lists` becomes the other's current list — or, when it was the only
one, the list they were on in it (the last one, if they had finished), all at
once. The lists they had finished leave the home page; their practice record
is kept.

**Keyboard.** Every row in the Students table takes focus (Enter or Space
opens the student). The student list at the left is one tab stop — the open
student — with the arrow keys, Home and End moving along it, so reaching the tabs
does not mean tabbing past a class. After each edit focus returns near where it
was (the same arrow on the moved row, or its twin at the end of the list; *Add a
list* after an add); after Save or Stop it lands on the heading of the section it was in
(`seqHead` / `seqHead2`) and that section's own status line (`seqFlash` /
`seqFlash2`) says *"Saved."* or *"Stopped…"*; a failure says so beside Save, or under the heading
when there is no Save bar. Only one write is on the wire at a time, so an edit
cannot be lost underneath a save. Things that would drop a draft — switching
student, the class filter, a sidebar item, Archive, Remove from roster, moving
them out of your classes, closing the page — ask first; Refresh asks first and
drops the draft only once the new data has arrived.

### The class page

The Students view is one calm row per student, because a sequence moves a
student on by itself and so the question a teacher has is no longer *"who is
ready for List 4?"* but *"who is stuck, and who has nothing?"*. It replaced two
things: the **Assign board** (a grid of every student's games, with a bulk
dialog and a draft saved in one batch) and **Ready to move up** (a strip
suggesting the next list when four words in five were solid). The first answered
"what does each student have?" at a scale nobody needs once lists are given in
order; the second suggested what a sequence now does by itself, at a bar the
teacher chooses per student.

A row is: a tick box; the student (name, class, a ✎ if there is a note) with at
most one **flag line** under it; **Now on**, the list they are on; **Progress**,
a bar with a tick at that student's percent and the count in whole words
(*"14 of 20"*, or *"14 of 20 · 4 set aside"*; with more than one way ticked, the way the student is working
toward — the first in the step's order still below the bar, since the later ways
open one at a time — named: *"14 of 20 · Say it"*); and **Place**, *"List 3 of 6"* (plus *· held*). A
finished sequence reads *"Finished all 6"*. A student with games and no order
shows today's sentence and *no order*. A student with nothing shows a
*No lists yet* pill. A student on the roster who has not signed in stays greyed,
*"on the roster — hasn't signed in yet"*. A student with **two sequences** shows
both in the same row, stacked, **Red Words first**, each with a small label
over the list — *Red Words*, *Other lists* — the bar and count, and the place
(`rowFacts` gives `{ kind: "two", seqs: [..] }`, each with its `label`). A student with one shows it as before, with no
label: the list's own name already says which. The row opens the student's page; the
tick box does not. Rows take focus (Enter or Space opens). There is no sideways
scrolling at 1366px.

**The flag line** is the first of `Adaptive.nextSteps`' rules that fires, or
nothing (*The flag line*, below). **The four cards** are *Students*, *Practiced
this week* (answered any word in the last seven days, by the stats' own clock;
not a finished round, and its caption says so), *Moved to a new list this week* (the student's own mark, if it is
this plan's and a move forward; `lastMove()`) and *No lists yet*, all counts of
students and `summaryCounts()` pure and tested. The *"N students have no lists
yet"* callout has a **Select them** button that ticks exactly those rows.

**Giving a sequence to several students.** Tick rows (the heading tick takes
everyone shown), press **Give a sequence to N selected…**, choose a ready-made
sequence, a saved one, or another student's Red Words or Other lists, and the
percent (a copied sequence brings its own percent as the starting point). There
is no choice of where it goes: **the order goes where it belongs.** Its red
lists become (replace) each student's Red Words sequence, its other lists
become (replace) their Other lists sequence, and a kind it does not hold is
left exactly as stored; a saved order holding both kinds is split the same
way, and games given with no order are replaced. The
dialog says so in one line (*"Red Words lists go into each student’s Red Words
sequence. Other lists go into their Other lists sequence."*) and then, in counts
of students, what it replaces and what it leaves (`giveCounts`, `giveWarning`):
*"2 of these 5 students already have a Red Words sequence. This replaces
them. 1 of these 5 students has activities in no order. This replaces them. It has
no other lists: 3 of them keep their Other lists sequence as it is."* — and
asks again in a confirm when anything is replaced. It is written as **one
batch** (`commitBodies`), so at most 400 students
at a time (past that a batch would no longer be all-or-nothing; the dialog says
so and Give it stays off): every student, or none —
a failure puts every local copy back as it was and the dialog stays open with the
ticks kept. Each student's body is `giveBody`: for each kind the order holds, a
plan with `at: 0` and no hold, saved now — so each student lands on the first
list of it they have not already finished, worked out from their own stats (a
student already solid on the first two lands on the third, one who has never
practiced on the first); a kind it does not hold written back exactly as stored
(same `setAt`, so its mark still counts); both through `seqBody`, with `lists`
the union of the current lists. Replacing a sequence is a deliberate teacher
act, so the replaced one's position is not carried over. A student who has not
signed in is written to their roster row.

### Saved sequences

A teacher can keep a sequence for a class and use it again. On a student's page,
**Save this sequence** asks for a name (inline, not a pop-up; what is typed
survives the editor's redraws) and stores what is
on the screen — every step, and the percent — on the **class document** (each
section has its own button and saves only that section's sequence; a saved
sequence is always **one** sequence):

    classes/{classId}.sequences.<key> = { name, steps: [{ ids: [...] }], bar, createdAt }

Why on the class: every teacher on a class can already read and write its
document, so co-teachers see and can use what is saved and **`firestore.rules`
did not change** (a write is a merge onto the class that leaves `teachers` a
non-empty list, which the class rule already requires; `tools/rules-test.mjs`
pins it). The key is a plain id (no dots: it is a field path). Everything read
back is cleaned (`cleanSaved`: a name that is not a string, or steps that are not
a usable plan, drop that entry), a class holds at most 20 (checked on the page,
not by the rules: two co-teachers saving between refreshes can pass it), and a
name is at most 60 characters. The name box takes Enter to save and Escape to
cancel, and a second press while it saves writes nothing more. Deleting an empty class takes its saved sequences with it, and the
confirm says so.

The **Saved sequences** view (sidebar, *Assign*) lists each class's, under a
heading per class: the name, the class, the steps in words (*"10 lists: Red Words
· List 1, … Red Words · List 10 — Cards · Say it, finished at 90%."*), and
**Rename** (inline) and **Delete** (after a confirm that says deleting changes no
student). A rename writes the whole entry again with its new name (so one a co-teacher
deleted since the page loaded comes back whole, never as a bare name with no
steps); a delete is a field delete under `sequences` (`FieldValue.delete()`), so
nothing else on the class is touched. All three are optimistic and undone if the write fails.

They are offered in two places, beside the ready-made ones and grouped by class
(*"Saved in Period 3"*): each section's **Use a saved sequence** (which uses only
the saved order's steps of that section's kind), and the **Give a sequence to N
selected…** dialog (which puts each kind where it belongs) — for every class the
teacher is on (the admin sees every class). **Using one copies it**: the student
gets their own plan; nothing links back, so renaming or deleting the saved one
later changes nobody.

A student with **no class** cannot be the source of a saved sequence (there is no
class to keep it with), so the button is present but disabled, with the reason
beside it in words, rather than failing when pressed.

### The picker

Every place a set of lists is chosen — a student's own page (for a student
with no sequence, behind *Change these activities*) — uses
one component, `pickerHtml()` in `teacher.js`: one
section per family, because that is the only kind of entry the registry
has:

- **a family with one list** — a line of mode checkboxes, with *all* /
  *none*: "Blend Words: Say it · Cards · Match it", each labelled
  with its word count and whether it needs a mic or headphones.
- **a family with several** — a grid: one row per list (with four of its
  words as a reminder — *you, should, could, said…*), one column per
  mode, an **all** toggle on each row and each column. "Lists 1–4 as
  flash cards" is four clicks; "everything as Match it" is one.

A live line under the picker — *"Ticked: Starting Blends: Say it, Cards · Red
Words: 1–3 Cards; 1 Match it"* — says in words what the ticks add up to, and it is
the same line the roster shows, so what a student *has* and what you're
*setting* read the same way. The button row under a picker is sticky, so
Save stays on screen however far down the eleven families you've scrolled.

### Roster import

A class only existed on this dashboard once every student had signed in,
which made the first day of term an empty page and a teacher typing thirty
names into a dropdown. **Classes → Import roster** takes whatever
the student information system exports and places the whole class before any
of them touches the site.

On the Students page, the **Add by student ID** box is the same import with
a typed source, into the class picked beside it: the IDs go through
`parseRoster` and `importBody` exactly as a file's rows would. It skips any ID already on the roster rather than
updating it, because a typed ID has no name and there is nothing to update
(`importBody` leaves a blank name out of the document, so even an update could
not blank the one the import stored). An archived student's ID is answered
with where to bring them back, since adding can't unhide them.

The join is the ID number. Students sign in as `<student id>@seq.org`, so
the address is knowable in August and a uid is not — the roster is
therefore stored at `roster/{email}`, keyed by the thing both sides of a
first sign-in agree about.

`GameCore.parseRoster` reads what it is given rather than a format, because
an SIS export is never the same twice: comma, tab, semicolon or pipe (see *Real exports* below);
quoted fields with commas inside names; a BOM; Windows line endings; `Perm
ID` or `Local ID` or `Student Number` or `ID Number` or `Student ID #`
(`normHeader` reads `#`, `No.` and `Num` after a word as *number*); one
*Name* column or *Last* plus *First*; `Period 3`, `P3`, `3rd`, `1st Period`,
`Mod 3`, `P1(A)` or `2A`; PowerSchool's period column is called *Expression*
and holds `3(A)`, which is read as `3A` and so goes to a *Period 3A* class if
there is one, else to *Period 3* (see below). With no header row
at all it reads the columns by shape — the all-digits column is the ID, the
wordy one is the name, the one- or two-digit one is the period, except a
column whose every value is 9 to 12, which is a grade (`09`, `10`) and is left
alone rather than sending students to "Period 10" classes. A surname and a
first name often sit in two columns (`500001,Ruiz,Ana,3`, which used to save
*Ruiz* alone), so the column right after the name is read as the first name,
and the pair as *last*, *first* (`firstNameBeside`), when all of these hold:
it is words with no digits or `@`; it is filled on most rows; fewer than half
of the name column's values have a space or comma (else they are full names
already); and from three values up, more than half of its own are different (a
teacher's name, *Spanish* or a grade word repeats). The preview then says the
names were read as last name, then first name. The period
only ever picks a class (see above) and is not stored. Any other column is
ignored: which games a student gets is chosen on the dashboard, not in the
export. An ID written with one leading `#` (`#828758`, `# 828758`) is read as the number after it, wherever an ID value is read or shape-tested (`stripHash`); a short `#3` still isn't an ID by shape, and a bare `#` *header* is read as the ID only when its values look like student IDs (4+ digits, all different), so a 1, 2, 3… row counter stays out. One leading 1–2 digit number and a space before a name (`09 Angulo`, a grade or seat number) is dropped (`stripLead`), including when picking the name column by shape.

**Real exports (title lines, repeats, Excel).** An SIS export is often a
printed report saved as a file: "Class Roster", "Teacher: Smith", "Period 3"
and the school's name sit *above* the header, page 2 repeats the header, and
the end says "Total students: 28". The reader on the teacher's other site
(`ROSTER READER` in teachertools' `phone-pocket-poster.html`, which only reads
names) already coped with that, and `parseRoster` took its ideas from it:

- **Delimiter by consistency** (`bestDelimiter`). Tab, comma, semicolon and
  pipe are each scored over the first 25 non-blank lines by how often they
  split a line into the same number of cells (outside quotes). Sniffing only
  the first line was fooled by a title line, which is now outvoted by the
  rows under it. A tie goes to tab, then comma: names pasted out of a
  spreadsheet hold commas ("Ruiz, Ana"), and tabs in a CSV are rare.
- **The header is found, not assumed to be row 0** (`findHeaderRow`): the first
  of the first 12 non-bad rows that `looksLikeHeader` accepts; failing that,
  the by-shape test (`headerByShape`) from each of them, but only on a row
  as full as any row under it (a title line has fewer cells) with no
  ID-shaped value in any row above it. Last, the old test on row 0. Rows
  above the header are skipped without a word, and rows keep their real
  line in the file, so an error still says the right line. A header on row
  0 behaves exactly as before.
- **Repeats and footers** (`isNoiseRow`): below the header, a row that is the
  header again or whose first cell starts with a title/footer word
  (`ROSTER_JUNK`, teachertools' `JUNK`: *Page 2*, *Total*, *Printed*,
  *Teacher*, *Class Roster*…) is skipped silently, **only when the row has no
  ID-shaped value** (four or more digits after one `#`, or `<digits>@seq.org`)
  and its first cell isn't a school address (*teacher@seq.org* is a row to
  report, not the word *Teacher*).
  A real student row is never dropped without a word, whatever their name
  looks like (*Grade Reyes, 828758* is kept). The same junk test runs on a
  file with no header at all.
- **An unquoted "Last, First" in a comma file** (`828758,Angulo, Maria` under
  `Student ID,Student Name`) has one cell too many, and used to be saved as
  *Angulo*, the first name dropped. With a header row and a comma delimiter, a
  row exactly one cell wider than the header (empty trailing cells don't
  count) whose extra cell is the one right after the name column, and is a
  word with no digits and no `@`, is joined back into *Angulo, Maria*
  (`joinSplitName`). Any other row wider than the header is listed as an
  error that says to put such a name in quotes, rather than read with its
  columns shifted. Tab, semicolon and pipe files, `Last`/`First` column pairs
  and files with no header are not touched.
- The quote-mismatch check in `readRows` measures the table's width from
  the widest of the first dozen rows, not the first: a one-cell title line
  would have made every quoted line break look like a new row.

**Excel (.xlsx).** The file input in `teacher.js` (`xlsxToRows`) opens the
workbook itself: a zip, read by hand, each part inflated with the browser's
`DecompressionStream("deflate-raw")`, shared and inline strings. Hidden
sheets are passed over; of the visible ones the first with student IDs in it
is read (else the first), and when there is more than one the preview names
it. The file box is emptied on click, so choosing the same file again after
fixing it counts as a change. No library, nothing for the CSP to allow. The
sheet's rows become tab-separated text (`GameCore.tableToText`, pure and
tested; a cell with a tab, quote or line break is quoted CSV-style) which is
put in the paste box and read like any pasted roster. Empty sheet rows stay
empty lines, so an error's "line" is the row number in Excel. PDF (which
teachertools reads with pdf.js from a CDN) is not ported: the CSP allows no
outside scripts.
The tags are found by local name in any namespace
(`getElementsByTagNameNS("*", …)`): some writers prefix every tag
(`<x:row>`), and `getElementsByTagName("row")` finds none of those. A sheet
that gives no rows at all gets the same "couldn't be read" line as a damaged
file, rather than an empty preview that looks like an empty roster.
A file that can't be read gets one plain line under the box.

**CSV bytes.** Excel's default "CSV (Comma delimited)" is Windows-1252 with
no BOM, so reading it as UTF-8 turned *José* into `Jos\ufffd` and the damaged
name was saved. The dialog reads a text file as bytes and
`GameCore.decodeRosterBytes` decodes it: UTF-8 first, strictly (`fatal`), and
anything that isn't valid UTF-8 as Windows-1252. A UTF-8 BOM is dropped; a
UTF-16 BOM (Excel's "Unicode Text") picks UTF-16. A valid UTF-8 file is never read as Windows-1252, and a
Windows-1252 file with even one accented letter is almost never valid UTF-8,
so the fallback picks it up. (A Windows-1252 file with no accented letters is
plain ASCII, and both readings agree.)

**The dialog.** It is `role="dialog"` named by its heading (`aria-labelledby`);
focus moves to the paste box when it opens, Tab and Shift+Tab stay inside,
**Esc**, Cancel and a press outside close it (a press, not a click: a
selection dragged out of the paste box ends in a click there, and lost the
roster), and focus goes back to the *Import roster* button, as in *Give a
sequence*. Import turns itself off the moment it is pressed (`importBusy`):
the first press makes the new class, and a second one used to make it again
under a fresh id. It comes back only if the write fails; Cancel resets the
flag, since it belongs to the dialog.

A value shaped like a period is read as one (`Period 3`, `Per. 03` and `3rd`
are 3, `1st Period` is 1, `2b` is 2B, `P1(A)` is 1A and `1(A-E)` is 1), so 2A
and 2B stay two classes when the teacher has a class for each. A period like
2A that matches no class goes to the teacher's *Period 2* before a new class
is made. Anything else depends on the column (`normalizePeriod(v,
weak)`). From a real *Period* column the first number is still the period
(*Period 1 - Room 104* is 1). From a *Class*, *Section* or *Block* column it is
a course title (*English 9 Intensive*), not period 9, so the row has no period
and stays in the class it is already in.

ID names come in three steps (`headerRank`). *Number* and *District ID* are
weak, like *Class* for the period; a bare *ID*, *ID #* or *Stu#* is next;
*Student ID*, *Student Number*, *Perm ID* and the like beat both, wherever
they sit in the row. Two of that last kind holding different numbers stop the
import with the *More than one column* message (`otherIdColumns`), since
reading the wrong one matches every student to the wrong account; any other
disagreement is read from the surer column and the preview says which. A
header written as one word with capitals inside (*StudentID*, *LastName*,
*student.lastName*) is split before lower-casing, which is also why
*UserName*, *SiteName* and the like are named in `NAME_EXCLUDED`. A bare
`#` is a row-number column and never the ID. *State ID* and *School ID* are
not ID aliases at all: one is a different number from the one students sign
in with, the other is usually the school's own code. A header row whose ID
column has a name the parser doesn't know (two known headers, no digits) is
still read as a header, so it gets one "no student ID column" message rather
than every row coming back *No ID number*.

A quote opens a quoted cell only at the start of a cell; in the middle of a
name it is just a character. A quoted cell may hold a line break (Excel
quotes a Notes cell that has one), but a quote that never closes used to
swallow the rest of the file into one name. Now, when the file ends inside a
quote, or the next line inside it is a whole row of its own (as many
delimiters as the first row has), or a quoted cell that ran over a line
closes with anything but the delimiter or a line break after it (the sign
of a stray quote paired with the next cell's opening quote, past short rows
that leave off their empty cells), the line the quote opened on is listed as *a quote mark is
never closed* and left out, and reading carries on at the next line. A stray
quote in the header row stops the import with one message, since the
columns can't be trusted. Error lines are lines in the file, blank ones
counted.

**Headers it doesn't know.** An export's ID or name column can be called
anything (*Pupil Number*, *Perm*, *Learner*), so a column the alias list
missed is read by what is in it (`fillColumns`, after `mapColumns`). A first
row counts as a header when `looksLikeHeader` says so, when the body has an
ID-shaped column whose row-0 cell is a word with no digits, or when row 0 has
no number-only cell and most rows after it do (`headerByShape`); a headerless
file still goes to `guessColumns` as before. `hadHeader` says which it was.

- **The ID stays safe.** A column is taken only if every non-empty value is
  all digits, at least four long, and none repeats, and its header isn't a
  kind of number that isn't the sign-in ID (state, school, phone, zip, grade,
  birth, date, year, room, teacher, course, row, line, a bare `#` or `No`).
  A column of `@seq.org` addresses, at least half of them `<digits>@seq.org`,
  counts too, read as the digits; the rest are a teacher's, and each is left
  out with *Not a student address*. With no header row such a column is taken
  before any column of digits, so addresses alone are a roster. If
  one column passes it is used. If several do, one whose header sounds like an
  ID (*id*, *perm*, *number*, *student*, *pupil*…) wins; if that doesn't settle
  it, nothing is picked and the import stops with one message naming the
  columns and asking for one to be called *Student ID*. Two columns holding
  the same IDs (a number column and its email) count as one. Short numbers
  under an unknown header are never taken: an ID under a header it knows still
  may be short, as before.
- **Names are looser** because a wrong one is a label, not a wrong student:
  a column of letters, no digits, no `@`, more than a character, whose header
  isn't a teacher, class, gender, email, status… Its header saying *name*
  comes first, then values with a space or comma, then the leftmost. Headers
  like *Student Last Name* and *Legal First Name* are read for last and first,
  and *Hour* or *Class Period* for the period. The period is never guessed
  from digits when a header row exists: it sends a student to a class.
- `out.guessed` is `{ id: "Pupil Number", name: "Learner" }`: the fields found
  by content, with the header's text (or `column 2` with no header row). The
  import preview says so in a line under the count, so the teacher checks it.

It will **not** guess an ID that isn't unique and long enough to be one. A row
without one, or with a non-numeric or duplicate one, is listed and left out —
a guessed ID is a student matched to somebody else's record.

Nothing is written until the preview has been looked at: name, email, the
period in the file, the class each row will go into, and a status of *new*,
*update*, *already signed in* or *in another class — skipped*. A row whose
student will change class says *moves from …* instead, and the count line says
how many do. A student who is **archived** says so too, with a line under the
table: an import does not unarchive, so they stay hidden until brought back
in Manage → Archived. Then any new
classes, then one batch of set-merges (chunks of 400).

Four rules do the rest of the work, all about not destroying anything:

- **A blank name is never written.** `importBody` leaves `name` out of the
  document when the parsed name is empty (a pasted column of IDs, an empty
  name cell), so the set-merge keeps whatever name an earlier import stored.
- **A re-import never deletes.** A student dropped from an export by
  mistake keeps their row and their class. Removal is one explicit button
  on their page (*Remove from roster*, on the Notes tab), and for a
  signed-in student it leaves a class-only entry behind (below), so they
  stay in their class and the import still skips them for another teacher.
- **Removal keeps a signed-in student's lists.** The usual setup gives a
  class its sequences on the roster, before anyone signs in, and a
  student's row stays where their lists are read from until the dashboard
  first writes their assignment (*One rule*, *Sequences*). Deleting that
  row alone would leave them with nothing. So Remove reads both documents
  again (`freshen()`) and, when the assignment does not decide yet
  (`assignmentDecides()`), writes it the way a Save would (both sequences
  exactly as stored, same `setAt`, so their marks keep counting; or the
  row's `lists` when there is no sequence) in the same batch as the row's
  reduction (`rosterOutBody()`). The row is *replaced* by the class stamp
  alone, not deleted: that entry is what makes the import warn another
  teacher instead of quietly moving the student (see *Every student in a
  class keeps a roster entry*, above). For a student who has not signed in,
  the row is all of them: it is deleted and removal takes them off the
  dashboard.
- **An import never touches `assignments`.** It writes roster rows only;
  a signed-in student's other documents follow their row's class through
  `store.js` and self-heal.

A roster row with no account behind it is folded into the class as a
**pending student** — a real row, greyed, clickable and assignable, with
"hasn't signed in yet" where their numbers would be. The design decision
worth knowing: every view shows the class as it actually is, and nothing
had to learn about a second kind of student. Their assignments are written
to their roster row instead of `assignments/{uid}`, because there is no uid
to write against yet; `store.js` picks them up on the first sign-in.

### The flag line

Under each student's name on the Students table: **at most one line**, and
nothing for most students. A dashboard that shows everything shows nothing —
thirty students with four numbers each is a hundred and twenty numbers and no
next action.

`Adaptive.nextSteps` is pure and takes the first rule that fires:

1. **Stuck on cards** (or on Say it, below) — a card list under 40 % solid, and either under 60 %
   right after two answers per word, or under 85 % right after five (each at
   least 30 answers). That student is being shown a word, saying "not yet",
   and being shown it again. The accuracy half is what keeps it honest: a word
   needs several right answers in a row to reach the top box, so a student who
   is right every time is still under 40 % solid two or three rounds into a new
   list. Before the accuracy check, a perfect student on a 20-word list was
   flagged after rounds 2, 3 and 4. The second, later line is there because a
   word is solid only in the top box with its last three right (or 90 %
   overall, see *Solid*): a student at 75 % rarely gets there, and five answers
   per word is when a perfect student would have. For a student who really is stuck, the answer is almost never
   more cards, so the line says to try Say It
   on the same words (or Match it where the family has no Say It), but only
   when the student doesn't already have that one on the list. Not inside a
   sequence: there the ways open one at a time in the site's order, so the line
   says only that they are stuck (*"Stuck on Red Words · List 1 — 20% solid after
   40 answers."*).
   **Stuck on Say it** (`stuck-say`) is the same rule for a Say it list: the
   same numbers, or three or more hard words on it (8 answers or more, still not
   solid), however solid the rest. The hard words don't count once that Say it
   has reached the bar (the student's own order's percent, else 90): they are set
   aside, the student has moved past them, and the line would never go away. The
   panel still lists them. The line names up to three, worst first:
   *"Stuck on Say it, Red Words · List 1: said, was, put and 2 more. Listen to
   them read these."* Clicking a row with this line opens the student on **All
   practice data**, where the words and *Read it right* are; any other row
   opens on *Word lists*. Say it used to be flagged by nothing, so a student the mic
   kept mishearing was stuck in silence. The answer is an ear, not more
   practice, and the *Say it words to check* panel is where the mark goes. The
   two halves share rule 1: the first list either is true of wins.
2. **Finished everything.** For a student in a sequence: the whole sequence is
   done — *"Finished every list. Add the next ones."* For a plain set (no
   sequence) it is *coasting*: every list has reached 90 % the way a sequence
   counts it (`Adaptive.wayCount`, so up to a quarter of a list's words can be
   hard words set aside) — *"Finished everything on their list. Time to add the
   next list."* A student with no order gets it when one in an order would have
   moved on. A student part way
   through a sequence is not coasting; they are on the list they are meant to be
   on.
3. **Quiet** — no round in more than 7 **school** days. Counting calendar
   days would say the whole class had gone quiet every weekend.
4. **Moved up** — the one good-news line: *"Moved to a new list on Tuesday."*
   for a student whose own mark (this plan's, a move forward) is under a week
   old. Last, because it needs a teacher least, and gone after a week.

A student in a sequence is judged on the list they are on now, not the ones they
have finished (`nextStepInfo` passes only the current step's open ways of
playing: what the student can play).
A student with two sequences is still one line: the current lists of both are
passed (the first rule that fires, on either, wins), *Finished every list*
fires only when both are finished, and *Moved to a new list* is the more recent
move of the two (`lastMove`, each judged by its own mark).
There is nothing to click: the line is advice, and the student's page is one
click away. (It used to carry a one-click *Add Say it* that fed the board's
draft; with the board gone, and a sequence ignoring `lists`, that button had
nothing to write.) A student who hasn't signed in never gets a line.

### Patterns

Thirty words all going wrong on the same vowel team is **one** problem with
one lesson behind it, and a list of thirty words hides that. So every
family carries a `pattern` — *initial blend*, *final blend*, *digraph*,
*silent e*, *r-controlled vowel*, *vowel team*, *vowel team oi/oy*,
*multisyllable*, *irregular*, *nonsense CVC* — in the words a
teacher would use in a plan, and **Trouble spots** has a second table
grouped by it, following the class filter like the first.

"Shaky" in that table counts **students**, not words: a student struggling
with six words of one pattern counts once, because the table answers how
many people to reteach.
The *N words* beside each pattern counts each word once, however many
students met it: three students on one 20-word list is 20 words, not 60.

It is also a slightly **looser** line than the one on the Students table.
`adaptive.js` calls a word shaky when it is not solid and first-try accuracy
is under 60 %; `patternRows()` in `teacher.js` counts a word as one to
reteach when it is not solid and under 70 %. The two were never unified, so a
word at 65 % is uncounted in a student's "shaky" total and counted in the
by-pattern table. Both skip a solid word: since solid forgives old misses
(see *Solid*), a word can be solid at 63 % lifetime, and the Trouble spots
word table skips it too. `overview.html` tells teachers the same thing in one sentence; if you
ever move one threshold, move both and update both documents.

The **Most common error** column comes from the seven kinds `diagnose()` can
name, counted per miss on the stat as `k: {blend:3, vowel:1}`. Only Say It
writes them — it is the only mode that hears what the student actually said
— and only on the reveal, so it counts words given up on rather than words
fumbled once. The key set is closed and sanitized on the way in: this goes
from a game engine into a document a teacher reads. The kind
`other` shows as *no clear cause*, and is the most common only when no named
kind has a count (`topKind()`, 2027-01-02): unrelated speech lands there, and it
would hide an error a teacher can reteach.

The student page gains a **Slow but right** count (from `lat` — see Speed;
never shown to the student) and a one-line error mix. Both exports grow
columns: *Slow but right* and *Top error* on the roster; *Pattern*, *Slow*
and *Top error* per word.

### Notes

A short note per student, on their detail page, for the things the numbers
can't say — *"reads well, freezes when timed"*, *"sounds it out under his
breath and gets there"*. The first line shows under their name on the
roster and as a ✎ beside their name on the Students table, because a note you have to open a student
to discover is a note nobody reads.

It lives in its own `notes/{uid}` collection, and that is the whole design
decision. A student can read their own `assignments/{uid}` row, so a note
stored there would be readable by its subject — and a teacher writing for
that audience will either write nothing useful or keep the real notes
somewhere else. `notes/{uid}` is **teacher read and teacher write, with no
student clause at all**. It is the one path on the site a student may not
read about themselves.

"Teacher" means every teacher on the student's class, and the admin: a note
is shared by co-teachers. The panel says so (it used to say "Only you can
read this", which was never true on a co-taught class).

The box saves itself when it loses focus with the text changed (its `change`
event), as well as on **Save note**. The blur comes before the click on
whatever took the focus, so a teacher who types a note and then presses Save,
Move on now, Refresh or another student keeps it, although each of those
redraws the panel. A write already on its way is not sent twice
(`noteSaving`). Typed text that is not saved yet lives in `noteDrafts`, so a
failed write leaves it in the box on the next redraw instead of the old note,
and closing the tab asks first (`noteUnsaved()` in the `beforeunload` guard).

**A co-teacher's newer note is not written over unseen.** `saveNote()` reads
`notes/{uid}` again after `freshen()` (a read the rules refuse goes on as
before; any other failure writes nothing). It stops when the stored text is
not blank and is none of: the text being saved, the draft's base, and
`noteWrote`. The page's own copy is not enough: a Refresh can bring a
co-teacher's note into it while the box still shows an unsaved draft, which
the teacher would then save over a note they never saw. So `noteBase` keeps
the text each draft was started from, as the sequence editor's `d.sig` does.
It is set by the first typing that makes a draft, moves to the saved text when
a save lands with newer typing left, and to their note after a clash; a failed
save leaves it. With no draft, the base is the page's copy as the save begins.
`noteWrote` is the last text this page handed to `set()`, so two quick saves
by one teacher do not stop each other. When it stops, the page's
copy becomes their note, the typed text stays in the box, and the panel shows
theirs with **Keep both** (theirs, a blank line, then the box) and **Use only
mine**. Leaving the box writes nothing until one is pressed (`noteClash`);
either one saves through `saveNote()` again, so a third change is caught too.
A save that was already on its way when the clash appeared stops as well. The
clash also ends when the box is typed back to their note.

Nothing is cut to fit `NOTE_MAX` (1000): two joined notes can be longer, so the
save is refused (*"Too long by N characters. Shorten it, then press Save
note."*) with all of it left in the box. A save that finishes after the teacher
has opened another student changes only the state; `showNote()` draws into the
panel only when it is that student's.

### Export

Two CSVs from the Students tab, built from what the dashboard already has
in memory — no new reads, no backend:

- **Roster** — a row per student: class, the same list sentence the
  screen shows, where it came from, accuracy, words solid and shaky, last
  active, and their note.
- **Every word** — a row per (student, list, word) they have attempted:
  attempts, correct, accuracy, whether it's solid, when it was last
  practised. The long file, and the only export that can answer a
  question nobody thought to build a screen for.

The builders are pure functions and the escaping is tested, which matters
more than it looks: a student called O'Brien, a note with a comma, a list
title with a quotation mark — a naive join breaks on any of them, silently,
in a file somebody has already emailed to a meeting. Cells beginning `=`,
`+`, `-` or `@` are prefixed with an apostrophe so a spreadsheet doesn't
read a name as a formula, and the file carries a BOM so Excel doesn't
mangle accented names.

### Keyboard and screen readers

A Students row takes focus, and **Enter** or **Space** opens the student; its
tick box does not. On a student's page the student list is one tab stop
(the open student): **Up**/**Down** move along it, **Home**/**End** jump to
the ends, and Enter or Space opens the one focused, so reaching the tabs
does not mean tabbing past a whole class. The tabs (*Word lists*, *All
practice data*, *Notes and class*) move with the **arrows**, Home and End. In the sequence editor each
button names its list in its label (*"Move Red Words · List 3 earlier"*, *"Take Red
Words · List 3 out of the sequence"*), because a column of identical arrows is not
something to hand a screen reader, and the progress meter says its count in
words. The *Give a sequence* and *Import roster* dialogs are named by their
headings, move focus in, keep Tab inside, and **Esc** closes them and puts
focus back on the button that opened them. (This section once described the Assign board's cells; the board is
gone, see *The class page*.)

### What actually gets stored

A flat array of list ids in `assignments/{uid}` (beside it, the teacher's
`readOk` marks, `{ "<listId>|<word>": <ms> }`; a document can hold those and no
lists) — or, for a student who
hasn't signed in yet, on their `roster/{email}` row — and beside it, for a
student given sequences, `plan` (Red Words) and `plan2` (Other lists), either
or both (see *Sequences*); their places in them are `seq` and `seq2` on their
own `students/{uid}`. The families, the
modes, the editor's boxes and the picker's grid are all presentation — `store.js` and
`firestore.rules` never see any of it. An empty array and a missing one
mean the same thing now: nothing.

A student's document has a second size limit besides its bytes: Firestore
indexes every value inside `words` and `heard` unless told not to, and allows
40,000 index entries per document, so those two fields are exempted in the
console (`SETUP-FIREBASE.md`, step 5b).

A teacher's test student (see *The test student*) is the same
`assignments/{uid}` with `test: true`, on the teacher's *own* uid; its
practice is the teacher's own `students/{uid}`.

`classes/{classId}` holds one class: its name, its teachers and its
archived students, read and written by its teachers and the admin.
Students never read it: `store.js` resolves a student's lists through
`assignments/{uid}` and `roster/{email}`, and their class through the
roster row. Classes replaced the free-text period and the shared
`config/class`, which is now admin-read-only and read only by the
migration. (Older builds also wrote `periodLists`, `defaultLists`,
`sequences` and `sequenceOn` there. Nothing reads any of them now, and they
can be left or deleted in the console.)

A student reads and writes only their own `students/{uid}` (and may change
its `classId`/`teachers` only to what their roster row says). Their
teachers have **read** on it, and may change those two fields and nothing
else — that is a move between classes or a co-teacher rewrite. Everything the teacher sets lives in
`assignments/{uid}` instead, so a compromised teacher session can't erase
anyone's work. In `firestore.rules` the student's read and their
create/update are **separate statements** on purpose: `request.resource`
is null on a read, so one combined `allow read, write` that mentions
`request.resource.data` errors on every get, and an error is a deny. The
teacher's read clause masked it for a while, because a teacher testing
passes.

The console does not update itself: whenever `firestore.rules` changes,
re-publish it (Firestore Database → Rules → Publish) or the old rules are
still the ones enforcing.

The roster adds a fifth path, `roster/{email}`, the one rules change in all of
this. A student who is in a class has one even with no imported row: a
**class-only entry**, just `{classId, teachers}` (see *Every student in a
class keeps a roster entry*). A student may read **exactly one document** — their own, matched on
their own token's address — and may not write it. They need the read (their
class, and any lists given before they had an account, resolve through it on
first sign-in) and must not have the write (the row decides which lists they
get). Rules in the repo are not rules in the console: until `firestore.rules`
is pasted in and published, every roster read is denied and the site behaves
as it did before the roster existed. That is designed, and it is also why an
unpublished rules change fails quietly rather than loudly.

The `heard` map added with the sound-level feedback needed no rules change
either: `students/{uid}` is write-your-own-document, not a whitelist of
fields. Neither did `seq` (or `seq2`), and neither did `plan` (or `plan2`): `assignments/{uid}` and
`roster/{email}` were already teacher-written and student-read, which is
exactly the access a plan needs. `tools/rules-test.mjs` has the cases that
pin it (a student writes their own `seq` and cannot write a plan).
