# kokoro-meanings — builds `audio/meanings/*.mp3`, what each word means

Build-time tool. The site never runs it; the clips it makes are committed.
Voice: Kokoro (hexgrad/Kokoro-82M, Apache-2.0) `af_heart`, the voice of the
phoneme and word clips. One clip for each text in `meanings.js`, played by the
speaker button beside a word's meaning. Root `README.md`, "Word meanings",
says what the site does with them.

| File | Job |
|---|---|
| `build.py` | Entry point. Text → clip: name, lead-in, per-text settings, fixes, level, encode, manifest. |
| `check.py` | The evidence, measured on the finished mp3s. |

It imports the voice, the cut at the pause, the trim and the levels from
`tools/kokoro-words/build.py`, so a change there changes these clips too.

## Set up (once)

Needs `python3.12`, `ffmpeg` and `node` (it reads `meanings.js`).

```
python3.12 -m venv .venv-kokoro && . .venv-kokoro/bin/activate
pip install kokoro soundfile numpy scipy torch                  # build
pip install faster-whisper transformers huggingface_hub         # check
export HF_HUB_DISABLE_XET=1     # if the xet CDN is blocked (build.py also sets it by default)
```

First runs download from Hugging Face: Kokoro (~330 MB) to build; Whisper
`small.en` (~480 MB) and a phoneme model (~1.3 GB) to check. If Hugging Face
starts refusing an anonymous machine, `export HF_HUB_OFFLINE=1` once the
models are there.

## Rebuild (from the repo root)

```
python tools/kokoro-meanings/build.py --missing    # after editing meanings.js
python tools/kokoro-meanings/build.py              # every clip, about 6 minutes on 4 cores
python tools/kokoro-meanings/build.py pond "a big boat"    # just these: words or whole texts
```

`--missing` makes the clips that are not there and removes the ones no text
uses (a full build removes them too). Every run rewrites `manifest.json` from
the clips present. `--out DIR`, `--voice NAME`, `--jobs N`.

`manifest.json` has the shape of `audio/say/manifest.json`: `texts`, each text
with the `slug` its file is named by, one to a line. The site does not read it
(the speaker works the name out from the text). `tests.html` does: it fails on
a meaning that isn't listed, and on a listed text that no word has.
`tools/boot-check.sh` fails on a listed file that is missing or empty. So
commit `audio/meanings/` with the change to `meanings.js`.

## How a clip is made

- **Named for its text**, by the same rule as the site's `Core.clipSlug`: NFD,
  accents off, lower case, every run of anything but a–z and 0–9 one hyphen,
  trimmed: "a small lake" → `a-small-lake.mp3`. A text that lost an accent
  ends `-accent`, so "resumé" → `resume-accent.mp3` and cannot take the clip
  of "resume" (no text has an accent today). An edited meaning asks for a file
  that does not exist, so it can never play the old recording. Two texts that
  come to one name share the clip, and the build stops if they would not sound
  the same (none do today).
- **Said after a lead-in and cut back out** at the pause ("okay." by
  default). Asked for alone, this voice puts a stray vowel before a short
  phrase that opens on a consonant: "mom" came out "imam", "cloth" "in cloth",
  "like a boy" "is like a boy". Every text gets the lead-in, not only the
  short ones.
- **A full stop is added** to what the model gets when the text has no end
  mark, so a definition falls at its end. Questions keep theirs.
- **The hiss is cut.** This voice often puts a puff of noise after a sentence:
  "water" came out "waterz", "breathe" like "breeze". `drop_hiss` removes it
  from texts that end on a sound with no hiss of its own.
- **`FIXES`** holds the symbols that are changed before the model sees them:
  "wound" in "something wound in circles" (misaki gave the injury), a comma in
  "metal rings joined together" (without it every lead-in heard "join
  together"), and the weak vowel in "opposite" (with misaki's, the z came out
  as s at every lead-in, speed and seed tried).
- **`SETTINGS`** holds the texts that needed another take (lead-in, speed,
  seed), each with what was wrong with the default one, or marked as too quick
  beside the first take. The lead-in changes how the text after it is said:
  with "okay." the clip for "cloth" said "class", with "say." it says "cloth".
  It also changes the length; the seed does not.
- **Speed 0.745.** The first take was 0.80. The teacher asked for it 0.9 times
  as fast (2026-12-30), so speech 1.11 times as long. Kokoro's setting does not
  scale exactly: 0.72 (0.80 × 0.9) gave 1.14 times over all the clips, 0.745
  gives 1.11. It is the model that speaks more slowly; no audio is stretched.
  Seven texts use another speed (0.69–0.76): five that no lead-in made both
  slow enough and right, and two to get a lost sound back.
- Levels as the word clips (−20 dB, limited to −2 dBFS, 5 ms in
  and 20 ms out, 22.05 kHz mono).
- A rebuild on one machine gives the same bytes, one clip or all of them.
  Another machine or torch version may differ slightly, so run the check.

## Size

mp3 at `-q:a 5`, about 53 kbit/s, 5.2 MB in all. The quality was chosen on the
first take (0.80, folder 4.8 MB then), measured on six clips against the audio
before encoding:

| `-q:a` | folder at 0.80 | signal to noise | spectral distance |
|---|---|---|---|
| 2 (the word clips) | 6.4 MB | 24.5 dB | 2.45 dB |
| 4 | 5.5 MB | 22.7 dB | 2.70 dB |
| **5** | **4.8 MB** | **21.4 dB** | **2.93 dB** |
| 6 | 4.3 MB | 20.5 dB | 3.14 dB |

## Check

```
python tools/kokoro-meanings/check.py             # every clip; exit 0 = all pass
python tools/kokoro-meanings/check.py --plants    # broken clips; every one must be flagged
```

About 10 minutes on 4 cores the first time. `--work DIR` keeps what the models
heard, by each file's hash, so only changed clips are heard again. `--notes`,
`--json FILE`, `--model NAME`, then optional words or texts.

| Look | What fails a clip |
|---|---|
| words | Whisper's transcript is not the text. Case, punctuation, figures against number words, words that sound the same and "underwater" for "under water" do not count. |
| sounds | A phoneme model hears something before the first word, or not the last consonant (r, t and d excused). |
| sanity | Empty, clipped, silence at the start or end, ends abruptly, no burst on a final stop, a long pause inside, under 120 or over 750 ms a syllable, the hiss back. |

The phoneme model also lists consonants it writes differently from misaki.
Those are **notes**, not failures: it adds a p to "something", drops a final r
and hears "with it" as "with" with an unvoiced th. Read them after a rebuild
all the same: in one take of "cloth" Whisper wrote "Cloth." where the sound
was an s, and only the notes showed it.

## What it showed for the committed clips

- 471/471 pass and are transcribed as written. Five of them only under the
  allowances above: "underwater"; "two" written "to"; "1", "2" and "4" written
  as words.
- The takes in `SETTINGS` were chosen with these same checks, so that figure is
  partly by construction. Every text at the default, with the two older `FIXES`
  but no `SETTINGS` take, was 468/471 transcribed as written.
- The phoneme model writes a consonant differently in 20 clips (21 on the first
  take), mostly a weak r, an added p in "something" or th unvoiced in "with it".
- Against the first take, speech (first sound to last) is 1.115 times as long,
  all clips added up (median clip 1.11). Every clip is longer than it was,
  from 1.04 to 1.35 times.
- The longest pause inside a clip is 135 ms. The limits in `check.py` (120–750
  ms a syllable, 250 ms pause, 700 ms at a comma) did not need to move.
- On the 71 shortest clips `--model medium.en` agrees on all 71.
- All 17 plants are flagged: another text's words, a last word left off, cut
  short (sharp or faded), the lead-in left in, asked for alone, the hiss left
  on, silence, silence first, clipping.
- Length 0.62–2.88 s, mean 1.65 s.

## What the check cannot see

Whisper fills in a word it half hears, so a clip cut short can still be
transcribed whole: the sanity looks and the phoneme model are what catch that,
and they look hardest at consonants. Nothing here judges vowels beyond the
word being recognised, or whether a sentence sounds natural.

## Still to be judged by ear

The teacher heard a sample of 26 clips from the first take (0.80), said they
sound good, and asked for them slower. **These slower takes have not been
heard.** Passing is not the same as having been listened to. These first:

- "happy": a p, not a b (most other slower takes said "habby").
- "the opposite of left": a z in "opposite", not an s.
- "what you breathe": the "you", and a soft th, not a z.
- "plants a farmer grows" and "things you wear": slowed the most for their
  length; do they sound drawn out?
- "metal rings joined together": is the d of "joined" there, and does the
  comma sound natural?
- "big", "mom" (speed 0.69).
- "a thin bit of smoke or hair", "a small store", "sudden, strong fear", "to
  send a ball through the air", "not here anymore": the phoneme model does not
  hear the final r.
- "something wound in circles, like rope" and "when “s” sounds like “th”"
  (said "ess" and "tee aitch").
- Final t, as in "a big boat", is a crisp burst, as in the word clips.
