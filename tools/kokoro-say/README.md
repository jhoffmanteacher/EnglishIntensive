# kokoro-say — the site's voice

Build-time tool for `audio/say/*.mp3` and `audio/parts/*.mp3`: one clip for
every text the site says, in Kokoro `af_heart`. The clips are committed; the
site never runs this. Two things are not here: the made-up words
(`tools/kokoro-words/`) and the word meanings (`tools/kokoro-meanings/`).

No person has listened to these clips unless someone says so. The check is
machines judging a machine.

| File | Job |
|---|---|
| `collect.cjs` | Finds every text and writes `audio/say/manifest.json` and `audio/parts/manifest.json`. |
| `build.py` | Text → phonemes → mp3. Holds every pronunciation that was set by hand. |
| `check.py` | Looks at every finished clip. |
| `doubtful.json` | What the check still disagrees with, per file, as last reviewed. |

A clip's name is its text's slug: accents off, lowercase, every other run of
characters one `-`, and `-accent` added if there were accents
(`resume` / `resumé`). `game-core.js`, `collect.cjs` and `build.py` must agree.

## Set up (once)

Needs `python3.12`, `ffmpeg`, and Node with Playwright and its Chromium.

```
python3.12 -m venv .venv-kokoro && . .venv-kokoro/bin/activate
pip install kokoro soundfile numpy scipy torch                  # build
pip install faster-whisper cmudict transformers huggingface_hub praat-parselmouth num2words # check
export HF_HUB_DISABLE_XET=1
```

The first run downloads Kokoro (330 MB); the check adds Whisper `small.en`
(500 MB) and a phoneme model (1.2 GB). After that, `export HF_HUB_OFFLINE=1`.

## A text changed

From the repo root:

```
node tools/kokoro-say/collect.cjs                # lists what is new and gone
python tools/kokoro-say/build.py --missing       # records the new, deletes the gone
python tools/kokoro-say/check.py "The new text." # then commit audio/ with the change
```

`collect.cjs --check` writes nothing and exits 1 if the manifests are out of
date. It stops if two different texts would share a file, or if an engine no
longer says a line it expects (fix its `SOURCE` and `PHRASES` lists).

## A clip sounds wrong

Change how it is made in `build.py`, then
`python tools/kokoro-say/build.py "The exact text."`:

| Wrong | Fix |
|---|---|
| one word said the wrong way | `PRON` (and `IN_TEXT` if it is in a sentence) |
| a syllable | `SYL` |
| letters, symbols or a word in the directions | `SAY_AS` |
| a bad take: the sounds are right but unclear | `SETTINGS` (`PART_SETTINGS` for a syllable): lead-in, speed, seed |

`build.py --phonemes "text"` shows what Kokoro is handed.

**Speed.** Words, partner words and syllables are said at about 0.8. Sentences,
coach lines and directions are said at 0.72: the site's owner heard them at
0.80 and asked for them slower. A spelled-out word ("s. a. i. d. said") is built
letter by letter (0.72), because letters said in one run came out linked.

**Every clip is said after a lead-in** ("okay.") and cut back out at the pause.
Handed a bare text, this voice puts a stray "uh" before it: before a word, and
also before a short phrase or a whole sentence (0.1 s of "uh-Correct!"). The
cut is only looked for from the lead-in's full stop on: the /k/ in "okay" is a
silence too, and cutting there leaves "kay" on the clip. A few long lines leave
a shorter pause, and get a second round that accepts it (`SHORT_PAUSE`); `stop.`
is the lead-in for a line that runs straight on after the others. After a
change like this, listen for a lost first sound: a cut once took the /s/ of
"Spell" and no listener minded.

**A puff of hiss after the last sound** ("water" heard as "waterz") is the
voice's other habit. `drop_hiss()` takes it off a text that ends on a soft
sound, where no real one can follow. It is a copy of the one in
`tools/kokoro-meanings/build.py` with a lower voice floor: at theirs, the faint
end of a vowel counted as voice and the syllable "i" kept its puff.

**A line that another clip follows** ("The word is") is said with a word after
it and cut at the comma, so it does not fall like a finished sentence
(`UNFINISHED`).

A build gives the same files again on the same machine: one torch thread and a
throwaway line first. A full build takes about 15 minutes on 4 cores.

## Check

```
python tools/kokoro-say/check.py            # everything, about 30 minutes on 4 cores
python tools/kokoro-say/check.py --plants   # wrong clips; every one must be caught
python tools/kokoro-say/check.py --accept   # after reading the list: record what is left
python tools/kokoro-say/check.py --vowels   # plus a second opinion on vowels
```

It fails (exit 1) if a text has no file or a file no text, if a clip does not
decode, is too short or long, clips, is at the wrong level, starts or ends
mid-sound, has voicing before a voiceless first sound (the stray "uh") or a
puff of hiss left after a soft last one, or if a listener disagrees with a clip
in a way `doubtful.json` does not already hold for that exact file.

The stray "uh" can only be seen before p, t, k, f, s, h and the like. Before
other sounds the lead-in is the whole guard: no listener here hears it.

The listeners are Whisper (every clip) and `kokoro-words`' phoneme model
(words and syllables). Both are weak on a single short word, so a
disagreement means "listen to this one", not "this one is wrong". The phoneme
model says nothing useful about this voice's vowels, and Whisper spells a
syllable as the nearest real word. `--vowels` is the better judge of a vowel:
`kokoro-words`' probe, trained on real words in this voice. It needs
`pip install praat-parselmouth`, lists what to listen to, and fails nothing.
It is weakest before /l/, /n/ and /ng/, which colour the vowel.
