/* ════════════════════════════════════════════════════════════════════
   word-lists.js — the list library. One entry per (list × mode).

   This file is the single source of truth for what a list IS. Before
   sign-in existed, each game page carried its own word list inline; now
   three separate things need to agree about them —

     · the game page, which plays one list in one mode
     · the home page, which shows the tiles a student has been assigned
     · the teacher dashboard, which assigns lists by name and reports
       per-word accuracy inside them

   — so the lists moved here and the pages became two lines each.

   ── Families and modes ────────────────────────────────────────────────
   Every list belongs to a FAMILY, and every family declares the MODES it
   can be played in. A mode is an engine plus the habits that go with it:

     say it      blend-game.js   read it aloud, the computer listens
     spell it    spell-game.js   the computer says it, you type it
     cards       card-game.js    read it, flip it, rate yourself
     match it    match-game.js   hear it, find it among look-alikes
     one minute  fluency-game.js read down the list for a minute
     blend it    blend-it-game.js hear the sounds, blend them, say it
     split it    card-game.js    mark where a long word comes apart

   Every mode and every family carries a `glyph`: the name of a line icon
   in icons.js, which is what a student sees on the home tiles and game
   pages. There are no emoji anywhere (they read as a children's game on a
   ninth grader's Chromebook). The teacher dashboard's compact summaries,
   where markup can't go, spell the modes out with their titles instead.

   The red words worked this way first — the same "List 3" as flash cards
   OR as Match it, because knowing `would` on sight and picking it out of
   six look-alikes are different skills, and a student can have one
   without the other. That is true of every list here, not just the red
   ones: reading `moist` off a card, spelling it, and picking it out of a
   row of look-alikes are three different things to be good at. So the
   registry generates one entry per (family, list, mode), each with its
   own id and therefore its own stats.

   ── Ids are permanent ─────────────────────────────────────────────────
   An id is half of every Firestore stat key ("<id>|<word>", see
   adaptive.js) and it is what an assignment stores, so renaming one
   orphans a class's history. Generated ids are "<family>-<n>-<mode>";
   a family's `ids` map overrides that per mode, and every id that
   existed before families did is pinned there — `final-blends`,
   `initial-blends`, `nonsense`, `oi-oy-read`, `oi-oy-spell`,
   `multisyllable`. `title` is the display name and can change freely.

   ── Retired modes ─────────────────────────────────────────────────────
   A family may list modes in `retired: [...]`. A retired mode is still in
   `modes`, so the registry still generates its entries and its ids, and
   everything that resolves an id (the game page, a student's history, an
   assignment already stored) keeps working. What changes is that the
   mode is no longer OFFERED: the Assign board and the pickers draw their
   columns from offeredModesOf(), and nothing a teacher does in bulk adds
   a retired id. A student who already holds one keeps it, and it plays,
   until the teacher unticks it — nothing a student sees changes on its
   own. This is the only way to take a mode out of circulation, because
   deleting it would orphan the stats and leave dangling ids in every
   assignment. Un-retiring is deleting one string from the array.

   ── Teaching order ────────────────────────────────────────────────────
   Every family has an `order`: its offered modes in the order a student
   meets them inside a sequence (the teacher, 2026-11-27) — hear it, read
   it with help, read it alone and checked, read it fast; spelling after
   reading. The site sets it, one per family; the teacher only ticks which
   ways. Every step the dashboard writes is in this order
   (inTeachingOrder, through withSay), and a student in a sequence meets
   the ways of a list one at a time in it (Adaptive.openIds). A mode not
   in `order` (a retired one a student still holds) goes after it.
   Un-retiring a mode means adding it to `order` too.

   ── Adding to the library ─────────────────────────────────────────────
   · another red list        one array in RED_LISTS. Nothing else.
   · another mode on a list  one key in that family's `modes`, and in
                             its `order` (where a sequence opens it).
   · a whole new family      one entry in LIST_FAMILIES. Its cards and
                             Match it modes need no new page — they share
                             cards-game.html and match-game.html, and Say
                             it and Spell it have say-game.html and
                             spell-game.html. A family names its own page
                             in `pages` only for list-specific coaching.
                             Spell it needs a `modeConfig.spell.rule`.
   ════════════════════════════════════════════════════════════════════ */

/* ── The seven modes ───────────────────────────────────────────────────
   A word on the `intro` copy, which is deliberately short and plain: this
   is a phonics class, and the "how to play" text should not itself be a
   decoding challenge. Each intro is one or two short sentences, split on
   <br> — the split is load-bearing, because the Hear-directions button
   speaks each sentence as its own utterance and reads the break as a
   pause.
   `engine` picks which engine plays it. `page` is where cards and Match
   It live — one page each, serving every family, told which list to play
   by the address. Say-it now has a generic page too: the four phonics
   families still name their own in `pages`, because those carry
   list-specific coaching, but a family that doesn't need any (the red
   words) gets say-game.html and no new file. Spell-it works the same
   way: spell-game.html is its shared page, and oi/oy keeps its own
   (spelling-oi-oy-game.html, id oi-oy-spell) in `pages`. What a spelling
   mode can't do without is a rule: the rule box on the start screen is
   half of the game (see spell-game.js), so every family that offers
   Spell it gives `modeConfig.spell.rule`, and tests.html fails on an
   empty one. */
var MODES = {
  say: {
    key: "say", engine: "blend", glyph: "mic", title: "Say it", needs: "mic", page: "say-game.html",
    intro: "Say each word out loud.<br>The computer tells you if you're right."
  },
  spell: {
    key: "spell", engine: "spell", glyph: "keyboard", title: "Spell it", needs: "headphones", page: "spell-game.html",
    intro: "Listen to the word.<br>Then type it."
  },
  cards: {
    key: "cards", engine: "card", glyph: "layers", title: "Cards", needs: "headphones", page: "cards-game.html",
    intro: "Read the word out loud.<br>Then flip the card to check."
  },
  match: {
    key: "match", engine: "match", glyph: "target", title: "Match it", needs: "headphones", page: "match-game.html",
    intro: "Listen to the word.<br>Then click it."
  },
  /* The fluency mode. Everything above asks whether a student knows a
     word; this asks how fast, which is a different question and the one
     that stops being answered by accuracy long before a student reads
     comfortably.

     "fluency" is the mode key and the engine name, and it overstates what
     the run measures: a list of words gets at automaticity of word
     recognition and nothing else — no prosody, no phrasing, no connected
     text. The key is load-bearing (it is half of every fluency list id)
     so it stays; the teacher-facing copy says "reading rate" instead, and
     the README explains why. */
  fluency: {
    key: "fluency", engine: "fluency", glyph: "timer", title: "One minute", needs: "mic", page: "fluency-game.html",
    intro: "Read as many words as you can in one minute.<br>Only words you read right count."
  },
  /* The one mode that starts from SOUND rather than from letters. It can
     only exist because the phoneme clips do: a synthesiser asked for an
     isolated /b/ says "buh", and "buh-a-tuh" does not blend into "bat". */
  blendit: {
    key: "blendit", engine: "blendit", glyph: "audio-lines", title: "Blend it", needs: "mic", page: "blend-it-game.html",
    intro: "Listen to the sounds.<br>Then say the whole word."
  },
  /* A variant inside the cards engine rather than an engine of its own:
     the screens, the scoring and the deck are the flash cards', and only
     what happens on the card is different. */
  split: {
    key: "split", engine: "card", glyph: "scissors", title: "Split it", needs: "headphones", page: "cards-game.html",
    intro: "Split the long word into parts.<br>Then press Enter."
  }
};

/* ── Red words ─────────────────────────────────────────────────────────
   The ten high-frequency irregular-word lists from the SUHSD "red word"
   screener, twenty words each, in printed order. data/red-words.md is
   the source of record (where they came from, how the paper screener
   scores them, why four words repeat across lists); these arrays are
   that file transcribed, so a correction belongs in both places.

   A red list is 20 words and a round is 18, so one round is nearly the
   whole list, weighted — over two or three rounds every word comes up,
   the missed ones most.

   The braces mark the HEART of each word — the part the phonics rules get
   wrong, and therefore the only part that has to be learned by heart.
   "s{ai}d" is s + d with one impossible middle. They are display only
   (GameCore.parseEntry strips them, WordLists.plain strips them), and the
   flash cards show them on the BACK of the card, after the student has
   already had their go at reading it cold. A word left unmarked is left
   unmarked on purpose: "carrot", "spirit", "radio", "about" and the rest
   are regular enough to sound out, and "Mrs.", "Mr." and "wind" are an
   abbreviation and a heteronym, which is a different problem. */
var RED_LISTS = [
  ["y{ou}","sh{oul}d","c{oul}d","s{ai}d","th{ey}","ha{ve}","{of}","{are}","wh{a}t","p{u}t",
   "w{oul}d","t{o}","y{our}","w{a}s","th{e}","{o}nce","d{o}","fr{o}m","int{o}","t{wo}"],
  ["gi{ve}","w{ere}","m{a}ny","{who}se","{a}ny","h{ere}","li{ve}","s{o}me","Mrs.","Mr.",
   "wh{ere}","{o}ther","{one}","{who}m","right","th{ere}","d{o}ne","gr{ea}t","d{oe}s","th{eir}"],
  ["th{ough}t","{who}","c{o}me","very","ag{ai}n","aren't","w{ere}n't","m{o}ther","f{a}ther","br{o}ther",
   "w{a}tch","ha{ve}n't","th{ey}'d","y{ou}'d","ag{ai}nst","fr{ie}nd","th{ey}'ll","we're","th{ey}'re","y{ou}'re"],
  ["b{eau}tiful","b{ee}n","bl{oo}d","n{o}ne","{o}nly","s{ay}s","{su}re","b{o}th","b{ough}t","b{uy}",
   "pr{o}ve","str{aigh}t","w{or}n","p{u}sh","t{o}day","p{u}ll","m{o}st","ch{a}nge","ch{i}ld","cl{o}th{es}"],
  ["fl{oo}d","fl{oor}","of{te}n","d{oor}","g{o}ne","l{augh}","br{ea}k","st{ea}k","{a}b{o}ve","th{ey}'ve",
   "y{ou}","l{o}se","t{ough}","v{iew}","r{ough}","fr{o}nt","l{o}ve","am{o}ng","{a}ny{one}","ans{w}er"],
  ["n{o}thing","c{ou}sins","c{o}ver","c{ou}rage","t{owa}rd","en{ough}","thr{ough}","{su}gar","b{u}sy","{al}m{o}st",
   "n{i}nth","{al}th{ough}","{al}ways","an{o}ther","{o}nion","th{ough}","pe{o}ple","b{ui}ld","p{i}ano","p{i}nt"],
  ["sh{o}ved","b{u}tcher","p{o}st","pr{e}tty","can{oe}","promi{se}","carrot","c{ough}","r{o}ll","d{a}nger",
   "de{b}t","s{ew}","sh{oe}","h{ear}t","forward","s{o}n","f{our}","spirit","sw{a}n","b{ouquet}"],
  ["{h}onest","t{o}ll","{h}on{or}","t{ou}ch","{hou}r","T{ue}sday","We{d}nesday","imagi{ne}","{iro}n","wind",
   "w{o}lf","w{o}n","w{ore}","m{o}ve","min{u}te","mirror","y{ou}ng","su{cc}ess","{al}ready","idea"],
  ["m{u}sic","{su}re","gara{ge}","s{y}stem","fig{u}re","fr{ie}nd","na{ti}onal","r{ea}dy","i{s}land","un{ique}",
   "o{ce}an","radio","fea{ture}","contin{ue}","condi{ti}on","cau{ti}on","en{ough}","g{ua}rantee","te{ch}n{ique}","an{xi}ous"],
  ["col{ogne}","res{u}m{é}","resume","b{ou}t{ique}","f{air}","p{air}","f{ough}t","{eye}","show","sm{a}ll",
   "about","c{a}ll","f{a}ll","m{a}ll","{air}","know","large","barge","house","mouse"]
];

// Words that sound alike are never put on screen together in Match it —
// no amount of listening separates "to" from "two". Every pair is one
// both of whose members are somewhere in the ten lists.
var RED_HOMOPHONES = [
  ["to", "two"],
  ["there", "their", "they're"],
  ["your", "you're"],
  ["we're", "were"],
  ["one", "won"],
  ["resumé", "resume"]
];

/* Sound-alikes that are NOT on the lists, for the two places a microphone
   judges a red word: Say it, and the cards with Listen on.

   RED_HOMOPHONES above is for Match it, which is why it holds only pairs
   with both words on a list. A recogniser has no such limit. Say "know"
   and it is at least as likely to write "no"; "eye" comes back as "I",
   "buy" as "by", "hour" as "our", "four" as "for". The student read the
   card correctly, was marked wrong, and was then told "You dropped a
   sound: h".

   Three rules keep this from forgiving a real misread:
     · only words that sound the SAME in ordinary American speech. A near
       miss ("shore" for "sure", "watt" for "what") is not here.
     · nothing here is a word on any of the ten lists — those belong in
       RED_HOMOPHONES, with a sentence each. A test checks.
     · it counts only when it is the whole transcript (Core.soundsLike),
       because "no", "I", "so" and "for" are in everything a student says.

   Kept apart from RED_HOMOPHONES on purpose: Match it must never see
   these, or it would need a sentence for "nun". Add one when the
   dashboard's "most often heard as" shows a correct reading coming back
   as another spelling. Keys are the list word, lowercase. */
var RED_SOUNDALIKES = {
  "would":    ["wood"],
  "to":       ["too"],
  "two":      ["too"],
  "do":       ["due", "dew"],
  "into":     ["in to"],
  "whose":    ["who's"],
  "here":     ["hear"],
  "some":     ["sum"],
  "where":    ["wear", "ware"],
  "right":    ["write", "rite"],
  "great":    ["grate"],
  "very":     ["vary"],
  "been":     ["bin"],
  "none":     ["nun"],
  "buy":      ["by", "bye"],
  "straight": ["strait"],
  "worn":     ["warn"],
  "clothes":  ["close"],
  "break":    ["brake"],
  "steak":    ["stake"],
  "tough":    ["tuff"],
  "rough":    ["ruff"],
  "anyone":   ["any one"],
  "through":  ["threw", "thru"],
  "almost":   ["all most"],
  "always":   ["all ways"],
  "though":   ["tho"],
  "build":    ["billed"],
  "carrot":   ["carat", "karat", "caret"],
  "roll":     ["role"],
  "sew":      ["so", "sow"],
  "shoe":     ["shoo"],
  "heart":    ["hart"],
  "forward":  ["foreword"],
  "son":      ["sun"],
  "four":     ["for", "fore"],
  "hour":     ["our"],
  "wore":     ["war"],
  "already":  ["all ready"],
  "fair":     ["fare"],
  "pair":     ["pear", "pare"],
  "eye":      ["i", "aye"],
  "mall":     ["maul"],
  "air":      ["heir"],
  "know":     ["no"]
};

// Spoken between two reads of the word in Match it, spelling-bee style,
// only for the words that genuinely need it: every member of a homophone
// group, and heteronyms the synthesiser could read the wrong way cold.
var RED_SENTENCES = {
  "to":      "I need to finish my homework.",
  "two":     "She has two brothers.",
  "there":   "Put the box over there by the wall.",
  "their":   "The team missed their bus.",
  "they're": "Call the twins — they're late again.",
  "your":    "Is this your jacket?",
  "you're":  "I think you're right about that.",
  "we're":   "Hurry up, we're late.",
  "were":    "The cookies were still warm.",
  "one":     "I only need one more.",
  "won":     "Our team won the game.",
  "resumé":  "She emailed her resumé for the job.",
  "resume":  "We will resume the game after lunch.",
  "does":    "How much does it cost?",
  "live":    "My cousins live in Texas.",
  "minute":  "The bus leaves in a minute.",
  "wind":    "The wind blew my hat off."
};

/* Spell it on the red words says every word that a listener could spell
   another way with a sentence, spelling-bee style: every member of
   RED_HOMOPHONES and every key of RED_SOUNDALIKES. A student who hears
   "would" alone could fairly type "wood"; "Would you like a snack?" leaves
   only one spelling. RED_SENTENCES already covers the homophones; these
   cover the sound-alikes that had none, and Mr. and Mrs., which are heard
   as whole words but spelled short. Each is short and plain, uses the
   word once, and fits only the list spelling. Spelling only: the cards
   and Match it keep RED_SENTENCES as they were. A key is the word exactly
   as the list has it, capital and period included. tests.html checks that
   every sound-alike key, Mr. and Mrs. have one. */
var RED_SPELL_SENTENCES = (function(){
  var out = {}, k;
  for(k in RED_SENTENCES) out[k] = RED_SENTENCES[k];
  var more = {
    "would":    "Would you like a snack?",
    "do":       "Do you like pizza?",
    "into":     "He put the phone into his pocket.",
    "whose":    "Whose phone is this?",
    "here":     "Come over here and sit down.",
    "some":     "Can I have some chips?",
    "where":    "Where did you park the car?",
    "right":    "Turn right at the corner.",
    "great":    "We had a great time at the game.",
    "very":     "The test was very hard.",
    "been":     "She has been sick all week.",
    "none":     "None of the pizza was left.",
    "buy":      "Did you buy the tickets?",
    "straight": "Walk straight down the hall.",
    "worn":     "My jeans are worn at the knees.",
    "clothes":  "She folded her clothes and packed them.",
    "break":    "Don't break the glass.",
    "steak":    "He ordered a steak for dinner.",
    "tough":    "The math test was tough.",
    "rough":    "The road was rough and bumpy.",
    "anyone":   "Is anyone home?",
    "through":  "The ball went through the window.",
    "almost":   "The bus is almost full.",
    "always":   "She always eats breakfast.",
    "though":   "It was cold, though the sun was out.",
    "build":    "They plan to build a new gym.",
    "carrot":   "She cut up a carrot for the salad.",
    "roll":     "Don't let the ball roll into the street.",
    "sew":      "She can sew a button on a shirt.",
    "shoe":     "My left shoe is untied.",
    "heart":    "The heart pumps blood.",
    "forward":  "Step forward when the coach calls you.",
    "son":      "Her son plays soccer.",
    "four":     "The table has four legs.",
    "hour":     "The movie lasted an hour.",
    "wore":     "He wore a red jacket.",
    "already":  "I already finished my homework.",
    "fair":     "The game was not fair.",
    "pair":     "I need a new pair of shoes.",
    "eye":      "Dust got in my eye.",
    "mall":     "We met at the mall.",
    "air":      "The air smelled like rain.",
    "know":     "I know her name.",
    /* Heard alone, "mister" is most naturally spelled mister. */
    "Mr.":      "Mr. Lopez teaches math.",
    "Mrs.":     "Mrs. Chen coaches the team."
  };
  for(k in more) out[k] = more[k];
  return out;
})();

var RED_SPELL_RULE =
  '<p style="margin:0">Most of the word is spelled the way it sounds.</p>' +
  '<p class="tip">Learn the <b>red letters</b> by heart.</p>';

/* One message about red words wherever a student meets them (2027-01-02):
   the card's note is the two lines of Spell it's rule. Match it never shows
   the red letters, so it says "the rest". */
var RED_NOTE_CARDS = `
    <p>Most of the word is spelled the way it sounds.</p>
    <p>Learn the <b>red letters</b> by heart.</p>`;

var RED_NOTE_MATCH = `
    <p>Most of the word is spelled the way it sounds. Learn the rest by heart.</p>
    <p>The words look alike. Read to the <b>end</b>.</p>`;

/* ── oi / oy ───────────────────────────────────────────────────────────
   One word list, four ways to be asked about it. The sentences are
   spoken between the two reads of the word, spelling-bee style: a lone
   synthesised word is easy to mishear, and the sentence is what makes it
   unmistakable. Each uses the word exactly once and never contains
   another word from the list, so it can't answer the question for you.
   Shared by Spell It and Match it — both play the word and ask which one
   it was. */
var OI_OY_WORDS = [
  "annoy","appoint","avoid","boyish","broil","choice","cloying","coil","coin",
  "convoy","coy","decoy","deploy","destroy","devoid","droid","employ","enjoy",
  "foil","hoist","join","joint","loyal","moist","noise","poison","ploy","royal",
  "soil","soy","spoil","toil","void"
];

var OI_OY_SENTENCES = {
  annoy:   "Loud chewing can really annoy people.",
  appoint: "The coach will appoint a new team captain.",
  avoid:   "She left early to avoid the traffic.",
  boyish:  "He flashed a boyish grin.",
  broil:   "You can broil the fish for five minutes.",
  choice:  "Pizza or tacos — it's your choice.",
  cloying: "The candy was so sweet it was cloying.",
  coil:    "The snake wound itself into a tight coil.",
  coin:    "He flipped a coin to decide.",
  convoy:  "A convoy of trucks rolled down the highway.",
  coy:     "She gave a coy smile and said nothing.",
  decoy:   "The hunters set out a wooden duck decoy.",
  deploy:  "The army will deploy more troops overseas.",
  destroy: "One bad storm can destroy the whole crop.",
  devoid:  "The desert was devoid of water.",
  droid:   "The droid beeped and rolled across the floor.",
  employ:  "The new factory will employ two hundred workers.",
  enjoy:   "I hope you enjoy the show.",
  foil:    "Wrap the sandwich in foil.",
  hoist:   "They worked together to hoist the flag.",
  join:    "Come join us at our table.",
  joint:   "Your elbow is a joint.",
  loyal:   "A dog is a loyal friend.",
  moist:   "The cake was rich and moist.",
  noise:   "What was that noise upstairs?",
  poison:  "The bottle was marked with a poison warning.",
  ploy:    "The fake fight was just a ploy to distract the guard.",
  royal:   "The royal family lives in a palace.",
  soil:    "Plant the seeds in fresh soil.",
  soy:     "This milk is made from soy.",
  spoil:   "Milk will spoil if you leave it out.",
  toil:    "The workers toil in the sun all day.",
  void:    "The rocket drifted into the void of space."
};

var OI_OY_RULE =
  '<p style="margin:0">Both say <b>/oy/</b>.</p>' +
  "<ul>" +
  "<li><b>oy</b> at the end, or before a vowel: enj<b>oy</b>, r<b>oy</b>al.</li>" +
  "<li><b>oi</b> before a consonant: c<b>oi</b>n.</li>" +
  "</ul>";

/* ── Spelling rules for the lists that gained Spell it ──────────────────
   The rule box on Spell it's start screen. Short and plain: the student
   reads it before the first word, and it must not be a decoding test of
   its own. Same markup style as OI_OY_RULE. */
var BLENDS_START_RULE =
  '<p style="margin:0">Say the word slowly. Write a letter for each sound.</p>' +
  '<p class="tip">Don\'t drop a sound: <b>st</b>, not <b>s</b>.</p>';

var BLENDS_END_RULE =
  '<p style="margin:0">Listen for both sounds at the end: <b>soft</b>, not <b>sof</b>.</p>';

var MULTI_RULE =
  '<p style="margin:0">Spell one part at a time.</p>' +
  '<p class="tip">Every part has a vowel.</p>';

/* ── The four pattern lists (2026-11-27) ───────────────────────────────
   sh / ch / th, Silent e, ar / or / er and Vowel Teams: the patterns
   between the blends and oi/oy that the site used to skip. Programs for
   older readers teach all four before multisyllable words, which are
   full of them.

   The words were chosen so phonemes() encodes every one sensibly and,
   on the three sound-box lists, phonemeSpans() puts the pattern in one
   box (tests.html checks both). One known flaw is left alone: "these"
   ends in S, not Z — one sound off. "girl" is not here: the encoder
   reads its g as soft (J·ER·L). "gray" was on the draft list and was
   swapped for "tray": "grey" is a correct spelling of the same word,
   so Spell it would mark a right answer wrong.

   Spell it says a few words with a sentence: the ones a listener could
   spell another way (which / witch, herd / heard, plane / plain…). The
   rest are said alone, as on the blends. Spelling only: no other mode
   reads these. */
var DIGRAPH_RULE =
  '<p style="margin:0">Two letters, one sound. Put <b>sh</b>, <b>ch</b>, <b>th</b>, <b>wh</b> or <b>ck</b> in one box.</p>';
var DIGRAPH_SENTENCES = {
  which: "Which one do you want?",
  check: "Check your answer before you hand it in.",
  cash:  "I paid in cash."
};

var SILENT_E_RULE =
  '<p style="margin:0">The <b>e</b> at the end is silent. It makes the vowel say its name: <b>hop</b> → <b>hope</b>.</p>' +
  '<p class="tip">In <b>rude</b> and <b>flute</b>, the <b>u</b> says <b>oo</b>.</p>';
var SILENT_E_SENTENCES = {
  plane: "The plane took off at noon.",
  prize: "She won first prize.",
  time:  "What time is it?"
};

var R_VOWEL_RULE =
  '<p style="margin:0"><b>er</b>, <b>ir</b> and <b>ur</b> sound the same. Learn which one a word uses.</p>';
var R_VOWEL_SENTENCES = {
  herd: "A herd of cows crossed the road.",
  turn: "Turn left at the light."
};

var VOWEL_TEAM_RULE =
  '<p style="margin:0">Two vowels, one sound. <b>ai</b> in the middle, <b>ay</b> at the end.</p>';
var VOWEL_TEAM_SENTENCES = {
  rain:  "Take a jacket in case of rain.",
  wait:  "Wait for me by the door.",
  road:  "The road was closed for repairs.",
  feet:  "My feet hurt after the hike.",
  team:  "Our team won the game.",
  beach: "We swam at the beach.",
  cheap: "The shirt was cheap.",
  throw: "Throw the ball to me."
};

var ENDINGS_RULE =
  '<p style="margin:0"><b>-ed</b> is always spelled <b>ed</b>, even when it sounds like /t/.</p>' +
  '<p class="tip">Spell the base word. Then add the ending.</p>';

/* Sound-alikes on the pattern lists: a correct reading of "herd" that the
   recogniser writes as "heard" was marked wrong, and the student was told
   to check the vowel. Same shape as RED_SOUNDALIKES above, and passed the
   same way: to Say it and to the cards' Listen, never to Match it.

   Safe because the two spellings are the same sounds, so accepting both
   can't hide a reading mistake. Minimal pairs stay misses: "hard" for
   herd, "plan" for plane, "wet" for wait, "bled" for sled. A spelling
   counts only as the whole transcript (Core.soundsLike). Never add a near
   miss here, or a word that is on the same list.

   One map for every family that has a key, not one each: a finished
   list's words come back inside another family's round (canShare) and are
   judged by that round's config, so "herd" in a Vowel Teams round still
   needs its entry. For the same reason the cards of Blend Words, oi / oy
   and Multisyllable have it too: they have no key of their own, but their
   decks can take in a key word. Their Say it rounds never do, so they
   don't. A key that isn't the word on screen does nothing. */
var PATTERN_SOUNDALIKES = {
  // Vowel Teams
  "wait":    ["weight"],
  "road":    ["rode", "rowed"],
  "rain":    ["reign", "rein"],
  "beach":   ["beech"],
  "feet":    ["feat"],
  "team":    ["teem"],
  "least":   ["leased"],
  "tray":    ["trey"],
  "bowl":    ["boll"],
  // Silent e
  "plane":   ["plain"],
  "white":   ["wight"],
  // ar / or / er
  "herd":    ["heard"],
  "curb":    ["kerb"],
  // sh / ch / th
  "which":   ["witch"],
  // Starting Blends
  "plum":    ["plumb"],
  "glen":    ["glenn"],   // Chrome writes the name (a recorded take, 0.97)
  // Endings
  "fishing": ["phishing"],
  "resting": ["wresting"]
};

/* ── Close partners for Match it ──────────────────────────────────────
   Match it draws its wrong answers from the round's own list, so on
   Silent e every tile had a silent e and "hope" never sat beside "hop":
   a student could answer without looking at the pattern being taught.
   This gives every word on the pattern lists one or two real words to sit
   on screen with it (match-game.js, pairedTiles and withPartnerTurns).
   Nearly all differ in exactly what the list teaches. A few have no better
   real word and keep it: green, steam, dream, plump, limp / lamp, boil.

   A partner is NOT a list word. It is never recorded, scheduled or
   counted, and no list gains or loses a word because of it.

   Never add a word that sounds the same as its list word, or as any
   other word that can share the screen. Never a heteronym (read, live,
   wind): the computer has to say it one way. Nothing crude.

   Say each partner alone, out loud, before adding it. The computer says
   it to a teenager with nothing around it, and a harmless-looking word
   can come out as a swear or a slur.

   One map for every family, for the same reason as PATTERN_SOUNDALIKES:
   a finished list's words come back inside another family's round. */
var CLOSE_PAIRS = {
  // Starting Blends
  "blip":["lip"],"crop":["cop"],"clam":["claim","cam"],"grab":["gab"],"flub":["club"],"grin":["green"],"glad":["lad"],"prop":["pop"],"plop":["pop"],"trip":["tip","rip"],
  "plum":["plump"],"trot":["rot","tot"],"sled":["led"],"bled":["bed"],"slug":["lug"],"fled":["fed"],"scam":["cam"],"glen":["den"],"skip":["sip"],"spin":["pin"],
  "snip":["sip"],"spot":["pot"],"stem":["steam"],"drum":["dream"],"bran":["ran","brain"],"drag":["rag"],"crab":["cab"],"frog":["fog"],

  // Blend Words
  "soft":["sort"],"golf":["goal","gold"],"honk":["hog"],"cost":["cot","coast"],"pond":["pod"],"vest":["vet"],"nest":["net"],"tent":["ten"],"kelp":["keep"],"helm":["hem"],
  "elk":["elf"],"sect":["set"],"tusk":["tuck"],"dusk":["duck"],"lump":["limp","lamp"],"hunk":["hug"],"damp":["dap"],"sand":["sad"],"pant":["pan","pat"],"sank":["sack"],
  "gasp":["gas","gap"],"raft":["rat"],"wisp":["wish"],"lisp":["lip"],"risk":["rink"],"mink":["mint"],"link":["lint"],"kilt":["kit"],"silk":["sick"],"milk":["mill"],"sift":["sit"],

  // sh / ch / th
  "shop":["hop","stop"],"shed":["sled"],"ship":["sip"],"shut":["hut","shot"],"dash":["dad"],"fish":["fist"],"rush":["rust"],"cash":["catch","cast"],"chip":["clip"],"chop":["cop"],
  "chat":["cat"],"much":["mush","mud"],"rich":["rip"],"lunch":["lung"],"bench":["bend"],"thin":["tin"],"thick":["tick","trick"],"math":["mat"],"path":["pat"],"moth":["moss"],
  "bath":["bat"],"when":["hen","then"],"whip":["hip"],"which":["wish"],"back":["bag","bake"],"neck":["net"],"luck":["lug"],"rock":["rod","rack"],"check":["chess"],"shock":["sock"],

  // Silent e
  "make":["mat"],"game":["gum"],"late":["let"],"shade":["shed"],"grape":["grip"],"snake":["snack"],"plane":["plan"],"bike":["big"],"time":["tip"],"ride":["rid"],
  "slide":["slid"],"smile":["smell"],"prize":["print"],"white":["wit"],"hope":["hop"],"home":["hum"],"joke":["jog"],"stone":["stun"],"broke":["brick"],"code":["cod"],
  "cute":["cut"],"mule":["mill"],"tune":["tub"],"flute":["flat"],"rude":["rub"],"theme":["them"],"these":["this"],"huge":["hug"],

  // ar / or / er
  "car":["care","cat"],"park":["pack","pork"],"dark":["dock"],"farm":["form"],"sharp":["shape","shop"],"start":["stand"],"card":["cord"],"smart":["smash"],"fork":["folk"],"corn":["cone"],
  "storm":["stomp"],"short":["shot"],"sport":["spot"],"horn":["harm"],"north":["month"],"torch":["touch"],"her":["here","hem"],"term":["trim"],"fern":["fin"],"herd":["hard"],
  "perk":["peck"],"bird":["bid"],"skirt":["skit"],"first":["fist"],"shirt":["shut"],"dirt":["dart"],"burn":["barn","bun"],"turn":["torn"],"hurt":["hut"],"curb":["cub"],

  // Vowel Teams
  "rain":["ran"],"paint":["pant"],"train":["trap"],"chain":["chin"],"wait":["wet"],"day":["dad"],"play":["plan"],"stay":["star"],"tray":["try"],"spray":["spy"],
  "feet":["fit"],"green":["grin"],"sheep":["ship"],"speed":["sped"],"street":["strut"],"team":["tame"],"beach":["bench"],"cheap":["chip"],"dream":["drum"],"least":["last","list"],
  "boat":["boot"],"coat":["cot"],"road":["rod"],"goal":["gull"],"toast":["test"],"show":["shop"],"grow":["grew"],"snow":["now"],"throw":["threw"],"bowl":["ball","bell"],

  // oi / oy
  "annoy":["annual"],"appoint":["apart"],"avoid":["avid"],"boyish":["bookish"],"broil":["boil"],"choice":["chose"],"cloying":["closing"],"coil":["cool"],"coin":["corn"],
  "convoy":["convey"],"coy":["cow"],"decoy":["decay"],"deploy":["delay"],"destroy":["destiny"],"devoid":["divide"],"droid":["dried"],"employ":["empty"],"enjoy":["envy"],
  "foil":["fail","fool"],"hoist":["host"],"join":["jail"],"joint":["jolt"],"loyal":["local"],"moist":["most","mist"],"noise":["nose"],"poison":["person","prison"],"ploy":["play"],"royal":["rival"],
  "soil":["sail"],"soy":["say"],"spoil":["spill"],"toil":["tail"],"void":["vote"],

  // Endings
  "jumps":["jump"],"hands":["hand"],"camps":["camp"],"lifts":["lift"],"wishes":["wish"],"boxes":["box"],"benches":["bench"],"dishes":["dish"],
  "jumped":["jump"],"helped":["help"],"wished":["wish"],"camped":["camp","camping"],"picked":["pick"],"filled":["fill"],"spelled":["spell","spelling"],"yelled":["yell","yelling"],"smelled":["smell"],
  "rested":["rest"],"landed":["land","landing"],"planted":["plant"],"melted":["melt"],"hunted":["hunt"],"tested":["test"],
  "jumping":["jump"],"helping":["help"],"thinking":["think"],"fishing":["fish"],"resting":["rest"],"standing":["stand"],"crushing":["crush","crushed"],

  // Multisyllable
  "public":["publish"],"goblin":["gobble"],"fabric":["fable"],"gossip":["glossy"],"napkin":["napping"],"sunlit":["sunlight"],"submit":["summit"],"antic":["antique"],
  "onset":["offset"],"subset":["sunset"],"hubcap":["hiccup"],"picnic":["picket"],"attic":["attack"],"until":["unit"],"cabin":["cabinet"],"index":["indent"],"mascot":["basket"],
  "unfit":["outfit"],"habit":["rabbit"],"panic":["panel"],"exam":["example","exact"],"hectic":["heroic"],"comic":["cosmic","comet"],"victim":["victory"],"robin":["ribbon"],"muffin":["muffle"],
  "bobbin":["bobcat"],"upset":["update"],"fantastic":["fantasy"],"volcanic":["volcano"],"inhibit":["exhibit"],"magnetic":["magnet"],"inhabit":["inherit"],
  "disgusted":["disgust"],"maximum":["maximize"],"minimum":["minimal"]
};

/* ══════════════════════════════════════════════════════════════════════
   The families.

   Order matters: it is the order of the home page's tiles, the picker's
   sections and the Assign board's columns, and the order
   describeAssignment lists them in. The five one-list families come
   first because they are the everyday games; the red words come last
   because they are ten lists wide and would otherwise push everything
   else off the right of the board.

   `pattern` is what the family is TEACHING, in the words a teacher would
   use about it — the dashboard groups trouble spots by it, so that a
   report reads "final blends: seven students shaky" rather than naming
   thirty words one at a time. One family, one pattern; if a family ever
   needs two, it is two families.

   `config` is what every mode of the family passes to its engine;
   `modeConfig[mode]` is what only that mode passes, and it wins on a
   clash. Everything the engine's start() takes except `words`, which
   lives on the list so the two can't drift.
   ══════════════════════════════════════════════════════════════════════ */
window.LIST_FAMILIES = [

  {
    key: "blends-start",
    title: "Starting Blends",
    pattern: "initial blend",
    glyph: "arrow-right-from-line",
    section: "decode",
    note: "Words that begin with a consonant blend — bl, cr, sl, tr.",
    description: "Words that begin with a consonant blend — bl, cr, sl, tr.",
    modes: ["say", "spell", "cards", "match", "fluency", "blendit"],
    /* On a 28-word list of real words, Blend it is an easier Say it (a
       student who can read "clam" gains nothing from hearing /k/ /l/ /a/
       /m/ first) and a minute is lapped twice, so the rate is mostly
       noise. Both stay on Nonsense Words, where they are the point. */
    retired: ["blendit", "fluency"],
    // Hear it (Match it), read it aloud and checked, then read it alone;
    // spelling after reading.
    order: ["match", "say", "cards", "spell"],
    pages: { say: "initial-blends-game.html" },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say: { blend: "start", soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      // One box, not sound boxes: every letter here is its own sound, so
      // the boxes would only say how long the word is.
      spell: { rule: BLENDS_START_RULE }
    },
    // From the classroom flashcard set.
    lists: [{ n: 1, ids: { say: "initial-blends" },
      words: ["blip","crop","clam","grab","flub","grin","glad","prop","plop","trip",
              "plum","trot","sled","bled","slug","fled","scam","glen","skip","spin",
              "snip","spot","stem","drum","bran","drag","crab","frog"] }]
  },

  {
    key: "blends-end",
    title: "Blend Words",
    pattern: "final blend",
    glyph: "arrow-right-to-line",
    section: "decode",
    note: "Words that end with a consonant blend — the hard half of a blend, because the sounds run together on the way out.",
    description: "Words that end with a consonant blend — soft, pond, risk, milk.",
    modes: ["say", "spell", "cards", "match", "fluency", "blendit"],
    retired: ["blendit", "fluency"],   // same reasons as Starting Blends, above
    order: ["match", "say", "cards", "spell"],
    pages: { say: "blend-words-game.html" },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say: { blend: "end" },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: BLENDS_END_RULE }
    },
    lists: [{ n: 1, ids: { say: "final-blends" },
      words: ["soft","golf","honk","cost","pond","vest","nest","tent","kelp","helm",
              "elk","sect","tusk","dusk","lump","hunk","damp","sand","pant","sank",
              "gasp","raft","wisp","lisp","risk","mink","link","kilt","silk","milk","sift"] }]
  },

  {
    key: "nonsense",
    title: "Nonsense Words",
    pattern: "nonsense CVC",
    glyph: "shuffle",
    section: "decode",
    note: "Made-up three-letter words (consonant-vowel-consonant) like vab and taf. There is no meaning to guess from, so every word has to be sounded out.",
    description: "Made-up words like vab and taf. Sound out every letter.",
    /* No Match it, and no Spell it below. Both work by SAYING the word, and
       both use the browser's synthesiser, which handed "vab" does not say
       "vab" — it guesses, and it guesses "verb" often enough that the
       answer key would be wrong. Recorded clips of these words now exist
       (audio/words/, see wordClips below), so either one could be built on
       them; neither has been. */
    modes: ["say", "cards", "fluency", "blendit"],
    /* One minute is retired here, so it is offered nowhere (2026-12-16).
       It is a rate of reading these words aloud and counted by the
       recogniser, and the recogniser cannot tell a made-up word read
       right from one read wrong: on the teacher's real takes it scored
       9 right readings and 7 wrong ones as correct (of 40 each; README,
       "The sound check"). A rate built on that is noise. A
       student who already holds it keeps it, and it still plays and
       listens as before, until the teacher unticks it. */
    retired: ["fluency"],
    // Hear the sounds and blend them, read it aloud, then read it alone.
    order: ["blendit", "say", "cards"],
    pages: { say: "nonsense-words-game.html" },
    /* What the mode needs at the desk, where it is not what the mode
       usually needs. Say it and Blend it lose their microphone here (see
       selfCheck below) and want headphones: both play recorded sounds and
       words. practice.js and the dashboard's picker read it through
       WordLists.needsOf(). */
    needs: { say: "headphones", blendit: "headphones" },
    modeConfig: {
      /* selfCheck: true — the student reads the word aloud and checks
         themselves; the computer does not listen (2026-12-16, the
         teacher's decision). Chrome's recogniser returns only real words,
         so it cannot tell a made-up word read right from one read wrong.
         On the teacher's real takes of this list, a correct reading and
         a vowel-swapped misreading were equally likely to be scored right
         in every game: Say it 7 of 40 vs 7 of 40, Cards 14 vs 15, Blend
         it 15 vs 15, One minute 9 vs 7. A phoneme model was tried
         (sound-check.html, teacher-only) and was not accurate enough
         either. So: no microphone, no permission prompt, no recogniser.
         The student presses Check, sees the word's sounds (recorded
         clips, the letters lighting as each plays), and presses Got it or
         Not yet, as on the flash cards. Got it counts as right and is
         not timed (the clock would be reading aloud plus reaching for
         Check, which is not what the slow line measures); Not yet is a
         miss. The cards keep their self-rating and
         lose only the optional Listen hint.
         This is a flag on the list, read by the engines, not a test of
         the family name: a list that can be judged by ear would simply
         not set it.
         It replaces phonetic: true on Say it and Blend it, which judged
         the transcript by sound and now judges nothing. (One minute keeps
         it, below: a student who holds that mode still gets it as it was.)
         speak: false means NO SYNTHESISER, for the reason Match it is
         missing: handed "vab" it guesses, so it would read the student the
         wrong answer.
         wordClips: true (2026-12-30) means the word is said from a
         recording instead (audio/words/, GameCore.wordAudio), only AFTER
         the student has tried it, never before. Say it and Blend it play
         it at Check, the cards at the flip. */
      say: {
        blend: "start", blendLength: 0, selfCheck: true, speak: false, wordClips: true,
        intro: "These are made-up words.<br>Read each one out loud. Then press Check."
      },
      // 40, not the 60 real words get: there is no sight-reading a word
      // nobody has seen before, so every one of these is decoded.
      // No read-back on the results either (speak: false, as above).
      fluency: { phonetic: true, target: 40, speak: false },
      // The same: Check plays the sounds, then the recording of the word.
      blendit: {
        selfCheck: true, speak: false, wordClips: true,
        intro: "Listen to the sounds.<br>Say the whole word. Then press Check."
      },
      // The flip shows the word and plays its recording. selfCheck here
      // only means the Listen toggle is not offered.
      cards: {
        selfCheck: true,
        speak: false,
        wordClips: true,
        intro: "These are made-up words. Sound them out.<br>Then flip the card to check.",
        note: `
    <p>You hear the word when you flip the card. <b>Read it first.</b></p>`
      }
    },
    lists: [{ n: 1, ids: { say: "nonsense" },
      words: ["pab","baz","wat","gan","vab","sab","raz","taf",
              "sem","ted","bem","heg","peb","yed","leb","ren",
              "lif","vip","pid","tix","rit","sig","lim","zid",
              "vop","pon","com","fod","hom","rof","jom","loz",
              "bup","rup","sug","lun","sud","hux","gud","muv"] }]
  },

  /* The four pattern lists. Say it plays on say-game.html with the
     plain coaching every list without its own page gets (blend "start",
     blendLength 0, as on Multisyllable): each list has several target
     sounds, and `sound` takes one. No One minute and no Blend it, for the
     reasons on Starting Blends. Sound boxes on three of them; Silent e
     gets one box, because the boxes split "make" as m|a|ke and the lesson
     is that the e belongs to the vowel. */
  {
    key: "digraphs",
    title: "sh / ch / th",
    pattern: "digraph",
    glyph: "link",
    section: "decode",
    note: "Two letters that make one sound — sh, ch, th, wh, and ck at the end of a word.",
    description: "Words with sh, ch, th, wh or ck — ship, chop, math, when, back.",
    modes: ["say", "spell", "cards", "match"],
    // The same as oi / oy: hear it, read it aloud, read it alone; spelling after reading.
    order: ["match", "say", "cards", "spell"],
    config: { highlight: /sh|ch|th|wh|ck/i },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say:   { blend: "start", blendLength: 0, soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: DIGRAPH_RULE, sentences: DIGRAPH_SENTENCES, boxes: true }
    },
    lists: [{ n: 1,
      words: ["shop","shed","ship","shut","dash","fish","rush","cash","chip","chop",
              "chat","much","rich","lunch","bench","thin","thick","math","path","moth",
              "bath","when","whip","which","back","neck","luck","rock","check","shock"] }]
  },

  {
    key: "silent-e",
    title: "Silent e",
    pattern: "silent e",
    glyph: "move-horizontal",
    section: "decode",
    note: "A silent e at the end makes the vowel say its name — hop becomes hope.",
    description: "Words that end in a silent e — make, bike, hope, cute.",
    modes: ["say", "spell", "cards", "match"],
    // The same as oi / oy: hear it, read it aloud, read it alone; spelling after reading.
    order: ["match", "say", "cards", "spell"],
    // The vowel, the consonant after it and the e: the unit the rule is about.
    config: { highlight: /[aeiou][^aeiou]e$/i },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say:   { blend: "start", blendLength: 0, soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: SILENT_E_RULE, sentences: SILENT_E_SENTENCES }
    },
    lists: [{ n: 1,
      words: ["make","game","late","shade","grape","snake","plane","bike","time","ride",
              "slide","smile","prize","white","hope","home","joke","stone","broke","code",
              "cute","mule","tune","flute","rude","theme","these","huge"] }]
  },

  {
    key: "r-vowels",
    title: "ar / or / er",
    pattern: "r-controlled vowel",
    glyph: "waypoints",
    section: "decode",
    note: "An r after a vowel changes its sound. er, ir and ur all sound the same.",
    description: "Words with ar, or, er, ir or ur — car, fork, her, bird, burn.",
    modes: ["say", "spell", "cards", "match"],
    // The same as oi / oy: hear it, read it aloud, read it alone; spelling after reading.
    order: ["match", "say", "cards", "spell"],
    config: { highlight: /ar|or|er|ir|ur/i },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say:   { blend: "start", blendLength: 0, soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: R_VOWEL_RULE, sentences: R_VOWEL_SENTENCES, boxes: true }
    },
    lists: [{ n: 1,
      words: ["car","park","dark","farm","sharp","start","card","smart","fork","corn",
              "storm","short","sport","horn","north","torch","her","term","fern","herd",
              "perk","bird","skirt","first","shirt","dirt","burn","turn","hurt","curb"] }]
  },

  {
    key: "vowel-teams",
    title: "Vowel Teams",
    pattern: "vowel team",
    glyph: "users",
    section: "decode",
    note: "Two vowels side by side that make one sound — ai, ay, ee, ea, oa, ow.",
    description: "Words with ai, ay, ee, ea, oa or ow — rain, day, feet, team, boat, snow.",
    modes: ["say", "spell", "cards", "match"],
    // The same as oi / oy: hear it, read it aloud, read it alone; spelling after reading.
    order: ["match", "say", "cards", "spell"],
    config: { highlight: /ai|ay|ee|ea|oa|ow/i },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say:   { blend: "start", blendLength: 0, soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: VOWEL_TEAM_RULE, sentences: VOWEL_TEAM_SENTENCES, boxes: true }
    },
    lists: [{ n: 1,
      words: ["rain","paint","train","chain","wait","day","play","stay","tray","spray",
              "feet","green","sheep","speed","street","team","beach","cheap","dream","least",
              "boat","coat","road","goal","toast","show","grow","snow","throw","bowl"] }]
  },

  {
    key: "oi-oy",
    title: "oi / oy",
    pattern: "vowel team oi/oy",
    glyph: "coins",
    section: "decode",
    note: "One sound, two spellings. Read them, spell them, know them on sight, pick them out of a row.",
    description: "Words with the oi/oy sound — coin, join, annoy, royal.",
    /* The list every mode was invented for. Reading "moist" cold,
       spelling it, knowing it on sight and picking it out of a line of
       look-alikes are four separate skills on one set of words, and a
       student can have any of them without the others. */
    modes: ["say", "spell", "cards", "match"],
    // Spelling after reading.
    order: ["match", "say", "cards", "spell"],
    pages: { say: "oi-oy-words-game.html", spell: "spelling-oi-oy-game.html" },
    config: { highlight: /oi|oy/i },
    modeConfig: {
      say:   { blend: "sound", sound: "OY" },
      // Sound boxes: one input per SOUND. This is the list they were
      // invented for — a vowel team is exactly where the number of
      // sounds and the number of letters come apart.
      spell: { rule: OI_OY_RULE, sentences: OI_OY_SENTENCES, boxes: true },
      // The cards use them for something different from Match it: once a
      // word is solid, one card in three shows it inside its sentence
      // instead of alone. See card-game.js.
      cards: { sentences: OI_OY_SENTENCES, soundalikes: PATTERN_SOUNDALIKES },
      match: { choices: 6, sentences: OI_OY_SENTENCES, pairs: CLOSE_PAIRS }
    },
    lists: [{ n: 1, ids: { say: "oi-oy-read", spell: "oi-oy-spell" }, words: OI_OY_WORDS }]
  },

  /* Endings: -s, -es, -ed, -ing on a base word the student already reads.
     The "+" in each entry marks where the base word ends. Like the
     syllable dot it is never shown, spoken, matched or stored (plain()
     and GameCore.parseEntry drop it); its one job is to tell phonemes()
     where the ending starts, because the ending's sound depends on the
     base word's last sound: jump+ed ends in /t/, fill+ed in /d/, land+ed
     in /id/, hand+s in /z/. phonemes() applies those rules ONLY at a
     marked boundary — a rule on every word-final "ed" would break shed,
     bed and red — so no word on any other list encodes differently (a
     test checks). One box on Spell it, as on the blends. */
  {
    key: "endings",
    title: "Endings",
    pattern: "word ending",
    glyph: "flag",
    section: "decode",
    note: "Base words with an ending — -s, -es, -ed, -ing. The -ed can sound like /t/, /d/ or /id/.",
    description: "Words with -s, -es, -ed or -ing — jumps, wishes, jumped, landed, fishing.",
    modes: ["say", "spell", "cards", "match"],
    // The same as oi / oy: hear it, read it aloud, read it alone; spelling after reading.
    order: ["match", "say", "cards", "spell"],
    config: { highlight: /(?:ing|ed|es|s)$/i },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say:   { blend: "start", blendLength: 0, soundalikes: PATTERN_SOUNDALIKES },
      cards: { soundalikes: PATTERN_SOUNDALIKES },
      spell: { rule: ENDINGS_RULE }
    },
    lists: [{ n: 1,
      words: ["jump+s","hand+s","camp+s","lift+s","wish+es","box+es","bench+es","dish+es",
              "jump+ed","help+ed","wish+ed","camp+ed","pick+ed","fill+ed","spell+ed","yell+ed","smell+ed",
              "rest+ed","land+ed","plant+ed","melt+ed","hunt+ed","test+ed",
              "jump+ing","help+ing","think+ing","fish+ing","rest+ing","stand+ing","crush+ing"] }]
  },

  {
    key: "multi",
    title: "Multisyllable",
    pattern: "multisyllable",
    glyph: "blocks",
    section: "decode",
    note: "Two- and three-syllable words. The trick is taking them one chunk at a time.",
    description: "Two- and three-syllable words like napkin, picnic and fantastic.",
    modes: ["say", "spell", "cards", "match", "split"],
    // Take the word apart first, then hear it, read it aloud, read it alone;
    // spelling after reading.
    order: ["split", "match", "say", "cards", "spell"],
    pages: { say: "multisyllable-words-game.html" },
    modeConfig: {
      match: { pairs: CLOSE_PAIRS },
      say: {
        blend: "start", blendLength: 0,
        // "up set" is upset: see isMatchCore. This list only.
        join: true,
        /* "In your head", because the mic is live from the first sound.
           The old line — "Say each part, then say the whole word" — told
           the student to do the one thing that gets marked wrong: "nap…
           kin… napkin" reaches the recogniser as an attempt, not as
           thinking out loud. */
        intro: "Break the word into parts in your head.<br>Then say the whole word out loud."
      },
      // One box. The answer is the plain word; the reveal shows the
      // syllables (spell-game.js, partsLine).
      spell: { rule: MULTI_RULE },
      split: {
        split: true,
        note: `
    <p>Long words have parts: <b>fan·tas·tic</b>.</p>`
      },
      cards: {
        soundalikes: PATTERN_SOUNDALIKES,
        note: `
    <p>Read long words one part at a time: <b>fan·tas·tic</b>.</p>`
      }
    },
    /* Middle dots mark syllable boundaries. They are display only: every
       engine strips them (GameCore.parseEntry) before the word is spoken,
       matched or stored, so "fan·tas·tic" and "fantastic" are the same
       word to everything that counts. The cards engine shows the dotted
       form on the BACK of the card, after the student has read it cold. */
    lists: [{ n: 1, ids: { say: "multisyllable" },
      words: ["pub·lic","gob·lin","fab·ric","gos·sip","nap·kin","sun·lit","sub·mit","an·tic",
              "on·set","sub·set","hub·cap","pic·nic","at·tic","un·til","cab·in","in·dex","mas·cot",
              "un·fit","hab·it","pan·ic","ex·am","hec·tic","com·ic","vic·tim","rob·in","muf·fin",
              "bob·bin","up·set","fan·tas·tic","vol·can·ic","in·hib·it","mag·net·ic","in·hab·it",
              "dis·gust·ed","max·i·mum","min·i·mum"] }]
  },

  {
    key: "red",
    title: "Red Words",
    pattern: "irregular",
    glyph: "bookmark",
    section: "sight",
    note: "Ten screener lists of twenty sight words. Each list can be given as Say it, Spell it, Cards, Match it, or any mix.",
    description: "Common words, most with a part that breaks the rules — said, would, Wednesday. Learn that part by heart.",
    /* irregular: nothing on these lists is to be SOUNDED OUT by the
       machine. phonemes() is a set of regular spelling rules, and these
       are the words the rules get wrong: it reads "said" as S·EY·D
       ("sayed" — the very mistake the red letters are there to stop),
       "one" as "own", "have" as "hayv". So on these lists the
       engines don't offer tap-to-hear on the word's sounds, and Say it
       doesn't name "which part went wrong" — both would be the encoder's
       guess presented as the answer. The heart letters, marked by hand,
       are what these words get instead. */
    config: { irregular: true },
    /* Say It was left off these for a long time, on the grounds that a
       phoneme matcher has nothing to check an irregular word against.
       That reason didn't hold: Say It takes an EXACT transcript first and
       only falls back to phonemes, and a red word is an ordinary
       dictionary word that Chrome returns reliably. The two things that
       genuinely were problems — homophones and contractions — are fixed
       where they belong (RED_HOMOPHONES below, and the contraction fold
       in GameCore.normalize), not by leaving the mode out. */
    /* Spell it came last (2026-11-27). Reading a red word is by sight;
       spelling one is mostly by sound plus the red letters, which the
       rule box says. One box; a contraction is typed with its apostrophe,
       and a missing one is a miss. */
    modes: ["say", "spell", "cards", "match"],
    // Hear it, know it on sight, then read it aloud to the computer;
    // spelling after reading.
    order: ["match", "cards", "say", "spell"],
    /* Teacher-facing one-liners, shown as a tooltip on the mode wherever
       the board or a picker names it. Match it stays here as the no-mic
       option, but it is not what red words are for: it gives the student
       the word by ear, and the goal is reading it on sight. */
    hints: { match: "No-mic option. Red words are for reading on sight; Match it gives the word by ear." },
    modeConfig: {
      say: {
        blend: "start", blendLength: 0,
        homophones: RED_HOMOPHONES, soundalikes: RED_SOUNDALIKES,
        intro: "Read each word out loud. The computer listens and tells you if you're right.<br>These are read by sight, so say the whole word."
      },
      // longForms: said "mister" and "missus", spelled short. Typing one of
      // these is not a miss (spell-game.js).
      spell: { rule: RED_SPELL_RULE, sentences: RED_SPELL_SENTENCES,
               longForms: { "Mr.": ["mister"], "Mrs.": ["missus", "misses", "missis"] } },
      // The homophone groups are here for the same reason Match it has
      // them: with the Listen toggle on, the cards judge a spoken answer,
      // and no recogniser separates "to" from "two".
      cards: { note: RED_NOTE_CARDS, homophones: RED_HOMOPHONES, soundalikes: RED_SOUNDALIKES, sentences: RED_SENTENCES },
      // No CLOSE_PAIRS: the red lists already hold their own look-alikes
      // (would / could / should), which is what Match it shows here.
      match: { note: RED_NOTE_MATCH, choices: 6, homophones: RED_HOMOPHONES, sentences: RED_SENTENCES }
    },
    lists: RED_LISTS.map(function(words, i){ return { n: i + 1, words: words }; })
  }

];

/* ══════════════════════════════════════════════════════════════════════
   One entry per (family, list, mode), generated. Nothing below this line
   is hand-written, which is the point: a family declares its words once
   and its modes once, and cannot end up with a cards entry whose word
   list has drifted from its Match it entry.
   ══════════════════════════════════════════════════════════════════════ */
window.WORD_LISTS = (function(){
  var out = [];
  window.LIST_FAMILIES.forEach(function(fam){
    var many = fam.lists.length > 1;
    fam.lists.forEach(function(list){
      // "Red Words · List 3" when a family has several lists; just
      // "Starting Blends" when it is the family's only one.
      var listTitle = fam.title + (many ? " · List " + list.n : "");
      var short = many ? "List " + list.n : fam.title;

      fam.modes.forEach(function(modeKey){
        var mode = MODES[modeKey];
        if(!mode) return;
        var page = (fam.pages && fam.pages[modeKey]) || mode.page;
        var id = (list.ids && list.ids[modeKey]) || (fam.key + "-" + list.n + "-" + modeKey);

        // family config, then mode config, then the generated title —
        // last writer wins, so a family can override anything generic.
        var cfg = {};
        function merge(src){ for(var k in src){ if(Object.prototype.hasOwnProperty.call(src, k)) cfg[k] = src[k]; } }
        merge(fam.config);
        merge(fam.modeConfig && fam.modeConfig[modeKey]);
        if(!cfg.title) cfg.title = listTitle + (fam.modes.length > 1 ? " · " + mode.title : "");
        if(!cfg.glyph) cfg.glyph = mode.glyph;
        if(!cfg.intro) cfg.intro = mode.intro;

        out.push({
          id: id,
          family: fam.key,
          listNum: list.n,
          mode: modeKey,
          retired: !!fam.retired && fam.retired.indexOf(modeKey) !== -1,
          engine: mode.engine,
          section: fam.section,
          page: page,
          glyph: mode.glyph,
          listTitle: listTitle,
          short: short,
          title: listTitle + " · " + mode.title,
          description: fam.description,
          config: cfg,
          words: list.words
        });
      });
    });
  });
  return out;
})();

window.WordLists = (function(){
  "use strict";
  var all = window.WORD_LISTS;
  var index = {};
  all.forEach(function(l){ index[l.id] = l; });

  // How many entries each page serves — one for the say-it and spell-it
  // pages, fifteen for cards-game.html. hrefOf reads it to decide whether
  // a link needs a ?list= at all.
  var pageServes = {};
  all.forEach(function(l){ pageServes[l.page] = (pageServes[l.page] || 0) + 1; });

  var CHUNK_SEP = "·", ENDING_MARK = "+";
  // The plain word, with the three marks removed — the syllable dots, the
  // braces round a red word's heart letters ("s{ai}d") and the "+" before
  // an ending ("jump+ed"). This is the form every stat key, every match
  // and every bit of stored data uses; the marked-up forms never leave
  // the engine's display code (and, for "+", the encoder).
  function plain(entry){
    return String(entry || "").split(CHUNK_SEP).join("").replace(/[{}+]/g, "");
  }

  /* Where each marked word's ending starts, by plain word: "jumped" -> 4.
     GameCore.phonemes() reads it through endingAt() to encode the ending
     by the base word's last sound. Letters-only and lowercase, because
     that is the form the encoder works on. A word with no "+" is not in
     here and encodes exactly as it always did. */
  var ENDINGS = {};
  all.forEach(function(l){
    l.words.forEach(function(e){
      var s = String(e || "").split(CHUNK_SEP).join("").replace(/[{}]/g, "");
      var at = s.indexOf(ENDING_MARK);
      if(at <= 0 || s.indexOf(ENDING_MARK, at + 1) !== -1) return;
      var base = s.slice(0, at).toLowerCase().replace(/[^a-z]/g, "");
      var word = s.replace(ENDING_MARK, "").toLowerCase().replace(/[^a-z]/g, "");
      if(base && word.length > base.length) ENDINGS[word] = base.length;
    });
  });
  function endingAt(word){
    var w = String(word || "").toLowerCase().replace(/[^a-z]/g, "");
    return Object.prototype.hasOwnProperty.call(ENDINGS, w) ? ENDINGS[w] : -1;
  }

  function familyOf(key){
    for(var i=0;i<window.LIST_FAMILIES.length;i++) if(window.LIST_FAMILIES[i].key === key) return window.LIST_FAMILIES[i];
    return null;
  }

  function idFor(familyKey, listNum, modeKey){
    for(var i=0;i<all.length;i++){
      var l = all[i];
      if(l.family === familyKey && l.listNum === listNum && l.mode === modeKey) return l.id;
    }
    return null;
  }

  /* SAY IT STARTS IN EVERY STEP (the teacher, 2026-11-25; since
     2026-11-30 on by default, and the teacher can untick it). Cards is a self-rating — the student presses Got it, and a Got it
     counts as right — and a step finishes when every way of playing it
     reaches the bar, so a step without Say it could be finished without
     anything having heard the student read. One step's ids in, the same
     ids out with that list's Say it id present, in the family's teaching
     order (inTeachingOrder, below: Say it is no longer always first). A
     list that offers no Say it gets only the ordering, and a step of ids
     the library does not know is left as it is. Pure. The dashboard runs
     the steps it makes for the teacher (a ready-made order, Put these in
     order, the first ticks of Add a list) through this; a step the teacher
     ticked by hand is kept as ticked. */
  function withSay(ids){
    var out = Array.isArray(ids) ? ids.slice() : [];
    var l = null;
    for(var i=0;i<out.length && !l;i++) l = index[out[i]] || null;
    if(!l) return out;
    var say = idFor(l.family, l.listNum, "say");
    if(say && !index[say].retired && out.indexOf(say) === -1) out.push(say);
    return inTeachingOrder(out);
  }

  /* THE TEACHING ORDER (the teacher, 2026-11-27). A list's ways, in the
     order its family's `order` gives — the order a student meets them in a
     sequence, one at a time. A mode the order does not name (a retired one
     a student still holds) goes after the ones it does, in the family's
     `modes` order; an id the library does not know goes last, where it
     was. Stable, pure, and the same ids out as in. */
  function teachingRank(id){
    var l = index[id], fam = l && familyOf(l.family);
    if(!fam) return 1e6;
    var k = (fam.order || []).indexOf(l.mode);
    return k !== -1 ? k : 1000 + fam.modes.indexOf(l.mode);
  }
  function inTeachingOrder(ids){
    var list = Array.isArray(ids) ? ids.slice() : [];
    return list.map(function(id, i){ return { id: id, i: i, r: teachingRank(id) }; })
               .sort(function(a, b){ return a.r - b.r || a.i - b.i; })
               .map(function(x){ return x.id; });
  }

  function idsOfList(familyKey, listNum){
    return all.filter(function(l){ return l.family === familyKey && l.listNum === listNum && !l.retired; })
              .map(function(l){ return l.id; });
  }
  /* May words from `donorId` (a list this student has finished) be mixed
     into a round of `hostId`? (practice.js's review words.) A round has one
     engine and one set of start-screen words and rules, the host's, so the
     donor's words have to be true under them:

       · the same mode, and one that plays a list word by word (Say it,
         Spell it, Cards, Match it);
       · irregular, selfCheck, phonetic and speak equal: a red word must not
         be sounded out by rule, a made-up word must not be said by the
         synthesiser;
       · within a family that is all there is to check;
       · across families, Say it's host must give no sound-specific help
         (its coaching would name the host's blend or vowel on a donor
         word), and neither side may join a split transcript (`join`); and
         a host with sound boxes only takes words from a list that has them
         (those are checked to box sensibly).

     Pure. */
  var REVIEW_MODES = ["say", "spell", "cards", "match"];
  function canShare(hostId, donorId){
    var h = index[hostId], d = index[donorId];
    if(!h || !d || h === d || h.mode !== d.mode || REVIEW_MODES.indexOf(h.mode) === -1) return false;
    var a = h.config, b = d.config;
    if(!a.irregular !== !b.irregular || !a.selfCheck !== !b.selfCheck || !a.phonetic !== !b.phonetic ||
       (a.speak === false) !== (b.speak === false)) return false;
    if(h.family === d.family) return true;
    if(h.mode === "say") return a.blend === "start" && a.blendLength === 0 && !a.sound && !a.join && !b.join;
    if(h.mode === "spell") return !a.boxes || !!b.boxes;
    return true;
  }

  return {
    canShare: canShare,
    all: all,
    ids: all.map(function(l){ return l.id; }),
    byId: function(id){ return index[id] || null; },
    exists: function(id){ return !!index[id]; },
    // Plain words for a list, in list order.
    wordsOf: function(id){
      var l = index[id];
      return l ? l.words.map(plain) : [];
    },
    // dotted entry ↔ plain word, so a session picked by plain word can be
    // handed back to the engine with its syllable marks intact.
    entryMap: function(id){
      var l = index[id], m = {};
      if(l) l.words.forEach(function(e){ m[plain(e)] = e; });
      return m;
    },
    plain: plain,
    endingAt: endingAt,

    /* The home page's two shelves. They used to be one per modality —
       speaking games, typing games — which stopped meaning anything the
       day every list could be played four ways. What actually divides
       this library is the reading itself: words you can build out of
       their sounds, and words with a part that has to be learned by
       heart. That distinction is the whole curriculum. */
    sectionsOf: function(){
      return [
        { key:"decode", title:"Sounding It Out",
          note:"Words you can build out of their sounds. Each activity says if it needs a mic or headphones." },
        { key:"sight",  title:"Red Words",
          note:"Most of each word is spelled the way it sounds. Learn the rest by heart." }
      ];
    },

    /* ── modes ──────────────────────────────────────────────────────── */
    MODES: MODES,
    modeOf: function(key){ return MODES[key] || null; },
    // A family's modes as full definitions, in the family's own order.
    modesOf: function(familyKey){
      var fam = familyOf(familyKey);
      if(!fam) return [];
      return fam.modes.map(function(k){ return MODES[k]; }).filter(Boolean);
    },
    /* modesOf minus the retired ones: what the board and the pickers
       OFFER. modesOf stays complete because a student may still hold a
       retired mode and the teacher has to be able to see it. */
    offeredModesOf: function(familyKey){
      var fam = familyOf(familyKey);
      if(!fam) return [];
      return fam.modes.filter(function(k){ return !fam.retired || fam.retired.indexOf(k) === -1; })
                      .map(function(k){ return MODES[k]; }).filter(Boolean);
    },
    // A family's one-line teacher note on a mode ("" when it has none).
    hintOf: function(familyKey, modeKey){
      var fam = familyOf(familyKey);
      return (fam && fam.hints && fam.hints[modeKey]) || "";
    },
    /* What a mode needs at the desk ("mic", "headphones" or ""), for this
       family. MODES say what the mode usually needs; a family whose
       version of it is different (Nonsense Words' Say it and Blend it
       have no microphone: see its `selfCheck`) names its own in `needs`.
       Where `needs` is silent the mode's own answer stands. */
    needsOf: function(familyKey, modeKey){
      var fam = familyOf(familyKey), m = MODES[modeKey];
      if(fam && fam.needs && Object.prototype.hasOwnProperty.call(fam.needs, modeKey)) return fam.needs[modeKey] || "";
      return (m && m.needs) || "";
    },
    // True for an id whose mode its family has retired. Unknown ids: false.
    isRetired: function(id){
      var l = index[id];
      return !!(l && l.retired);
    },

    /* Where a tile should link. cards-game.html and match-game.html serve
       every family, so they have to be told which list to play; a page
       that serves exactly one entry already knows, and gets a clean
       address a student can copy off the board without a query string. */
    hrefOf: function(id){
      var l = index[id];
      if(!l) return "#";
      return pageServes[l.page] > 1 ? l.page + "?list=" + encodeURIComponent(l.id) : l.page;
    },

    /* ── families ───────────────────────────────────────────────────── */
    families: function(){ return window.LIST_FAMILIES.slice(); },
    // What a list is teaching, in a teacher's words. Falls back to the
    // family title so a family added without a tag still reads sensibly.
    patternOf: function(listId){
      var l = index[listId];
      if(!l) return "";
      var fam = familyOf(l.family);
      return (fam && (fam.pattern || fam.title)) || "";
    },
    familyOf: familyOf,
    // Every list number a family has, ascending.
    listNumsOf: function(familyKey){
      var seen = {};
      all.forEach(function(l){ if(l.family === familyKey) seen[l.listNum] = true; });
      return Object.keys(seen).map(Number).sort(function(a,b){ return a-b; });
    },
    idFor: idFor,
    withSay: withSay,
    inTeachingOrder: inTeachingOrder,
    // A family's teaching order, as mode keys ([] for a family it does not know).
    orderOf: function(familyKey){
      var fam = familyOf(familyKey);
      return fam && Array.isArray(fam.order) ? fam.order.slice() : [];
    },
    // Every OFFERED id in one family — what a column toggle on the board
    // sets. Retired ids are left out, so no bulk action can add one.
    idsOfFamily: function(familyKey){
      return all.filter(function(l){ return l.family === familyKey && !l.retired; }).map(function(l){ return l.id; });
    },
    // Every offered id for one list of one family, across its modes.
    idsOfList: idsOfList,

    /* ── describing an assignment ─────────────────────────────────────
       Pure. Turns a list of ids into the one line the roster, the picker
       and the board all show:
         "everything" / "nothing" /
         "Starting Blends: Say it, Cards · Red Words: 1–3, 5 Cards; 1–3 Match it"
       Modes are named by their titles, never by a symbol. A family with
       one list has nothing useful to say about WHICH list, so it shows
       only the modes, joined by ", "; a family with ten says the list
       numbers per mode, as ranges, so ten ticked boxes read as "1–10"
       rather than as ten numbers, and its modes are joined by "; ".
       Families are joined by " · ". */
    rangeText: rangeText,

    /* One family's share of an assignment, without its title — "1–3, 5 Cards;
       1–3 Match it" for the red words, "Say it, Cards" for a family with a
       single list.
       Empty string when the family has nothing in `ids`. The Assign board
       shows this on its own in a collapsed family's summary column; the
       line below builds the whole sentence out of these. */
    describeFamily: function(familyKey, ids){
      return familyPart(familyOf(familyKey), haveSet(ids));
    },

    describeAssignment: function(ids){
      var have = haveSet(ids);
      if(!have.n) return "nothing";
      // "Everything" means everything on offer: a retired id a student
      // still holds doesn't stop a full set from reading as full.
      if(offeredAll(have)) return "everything";
      var parts = [];
      window.LIST_FAMILIES.forEach(function(fam){
        var part = familyPart(fam, have);
        if(part) parts.push(fam.title + ": " + part);
      });
      return parts.join(" · ");
    }
  };

  function offeredAll(have){
    return all.every(function(l){ return l.retired || have[l.id]; });
  }

  /* The ids a caller handed us as a lookup: unknown ids dropped, repeats
     collapsed, and `n` the count of what actually survived — which is
     what "everything" has to be measured against. */
  function haveSet(ids){
    var have = { n: 0 };
    (Array.isArray(ids) ? ids : []).forEach(function(id){
      if(index[id] && !have[id]){ have[id] = true; have.n++; }
    });
    return have;
  }

  /* What one family contributes to the summary line. A family with ten
     lists has to say WHICH ones, per mode, as ranges — "1–3, 5 Cards" — so
     ten ticked boxes don't read as ten numbers. A family with one list
     has nothing to say about which, so it says only how: "Say it, Cards".
     Plain text: the strings go into textContent and title attributes. */
  function familyPart(fam, have){
    if(!fam) return "";
    var modes = fam.modes.map(function(k){ return MODES[k]; }).filter(Boolean);
    if(fam.lists.length > 1){
      return modes.map(function(m){
        var nums = all.filter(function(l){ return l.family === fam.key && l.mode === m.key && have[l.id]; })
                      .map(function(l){ return l.listNum; });
        return nums.length ? rangeText(nums) + " " + m.title : "";
      }).filter(Boolean).join("; ");
    }
    return modes.filter(function(m){
      return all.some(function(l){ return l.family === fam.key && l.mode === m.key && have[l.id]; });
    }).map(function(m){ return m.title; }).join(", ");
  }

  // "1–3, 5, 8–10" from [1,2,3,5,8,9,10]; order-insensitive, dedupes.
  function rangeText(nums){
    var u = {}; (nums || []).forEach(function(n){ u[n] = true; });
    var a = Object.keys(u).map(Number).sort(function(x,y){ return x-y; });
    var out = [], i = 0;
    while(i < a.length){
      var j = i;
      while(j + 1 < a.length && a[j+1] === a[j] + 1) j++;
      out.push(j - i >= 1 ? a[i] + "–" + a[j] : String(a[i]));
      i = j + 1;
    }
    return out.join(", ");
  }
})();
