# kokoro-words — builds `audio/words/*.mp3`, the made-up words

Build-time tool. The site never runs it; the clips it makes are committed.
Voice: Kokoro (hexgrad/Kokoro-82M, Apache-2.0) `af_heart`, the voice of the
phoneme clips (`tools/kokoro-phonemes/`). What the clips are for: root
`README.md`, "Word clips".

A clip is the answer key, so a wrong vowel is the worst thing it can do.

| File | Job |
|---|---|
| `build.py` | Entry point. Word → phonemes table, per-word settings, trim, level, encode, manifest. |
| `check.py` | The evidence, measured on the finished mp3s. |

## Set up (once)

Needs `python3.12` and `ffmpeg`.

```
python3.12 -m venv .venv-kokoro && . .venv-kokoro/bin/activate
pip install kokoro soundfile numpy scipy torch                       # build
pip install praat-parselmouth transformers onnxruntime huggingface_hub   # check
export HF_HUB_DISABLE_XET=1        # if the xet CDN is blocked (build.py also sets it by default)
pip uninstall -y spacy-curated-transformers curated-transformers   # only if torch.jit errors on import
```

First runs download from Hugging Face: Kokoro (~330 MB) to build, and two
phoneme models (~1.6 GB) to check.

## Rebuild all 40 clips (from the repo root)

```
python tools/kokoro-words/build.py
```

That writes `audio/words/<word>.mp3` and `manifest.json`. `--out DIR`,
`--voice NAME`, then optional words (`build.py --out /tmp/w wat muv`, no
manifest).

## How the sounds are forced

Kokoro is never given the spelling: its own reading of "wat" or "gud" would be
a guess. `PHONEMES` in `build.py` holds misaki's American symbols (`wˈæt`,
`ɡˈʌd`, `ʤˈɑm`), passed to `KPipeline.generate_from_tokens`.

Asked for one short word alone, this voice puts about 0.1 s of stray vowel
before it ("uh-sab"), at every speed tried. So each word is said after a
lead-in with a full stop ("okay.", "now.", "say.") and cut back out at the
pause. Do not go back to synthesising the bare word.

Each take is fixed by (lead-in, speed, seed). Most words use the default
(`okay`, 0.8, 0); the rest are in `SETTINGS`, each with what was wrong with
the default take. The seed fixes the decoder's noise: two builds on one
machine were byte-identical. Another machine or torch version may differ
slightly, so run the check after any rebuild.

Levels: −20 dB over the audible part, limited to −2 dBFS, 5 ms in and 20 ms
out, 22.05 kHz mono mp3 at `-q:a 2`. The trim keeps 50 ms past the last
sound so a final stop's release survives.

## Check

```
python tools/kokoro-words/check.py             # the committed clips; exit 0 = all pass
python tools/kokoro-words/check.py --plants    # broken clips; every one must be flagged
```

The first run also renders about 370 real words in the same voice (10 minutes
or so on 4 cores). `--work DIR` keeps them for next time.

Four looks, each judged by how often it is right about those real words:

| Look | What it does | Right about real words |
|---|---|---|
| probe | Vowel classifier on the inner features of `facebook/wav2vec2-lv-60-espeak-cv-ft`, trained on the real words. | 366/367 (ten vowels, word held out) |
| formants | F1–F3 and vowel length, with the neighbouring consonants allowed for. | 322/367 (same) |
| recognisers | That model (A) and the site's Sound check model (B) as they come: does the word beat every one-sound-off reading? | consonants and extra sounds: A 235/249, B 233/249 |
| | | vowels: A 155/249, B 170/249 |
| sanity | Length, clipping, silence, a final sound that is there, a stop's release, nothing before the first sound. | |

A clip is flagged when the probe or the formants name another vowel, both
recognisers prefer a consonant change, or a sanity check fails. A lone
recogniser's complaint is printed as a note, with how often it says the same
about real words. That is because **the recognisers are poor at vowels in
this voice**: A hears /ɑ/ for 43 of 48 real short-u words, B hears /æ/ for 33
of 45 real short-e words. Their vowel verdicts are not evidence on their own.

## What it showed for the committed clips

- 40/40 pass. Probe and formants both name the intended vowel for all 40, and
  both recognisers prefer the word to every consonant change.
- The settings in `SETTINGS` were chosen with these same checks, so 40/40 is
  partly by construction. The blind figure is the one from before any
  choosing, every word at the default: the probe named the right vowel 40/40,
  the formants 37/40.
- All 12 plants are flagged, among them `wat` said as /wɑt/ and /wʌt/, `gud`
  as /ɡʊd/, `muv` as /muːv/, `com` as /koʊm/, `yed` as /jiːd/, `ted` as /tɪd/,
  `sem` as /sæm/, `sud` as /sɑd/, `sab` as /sæp/, a cut-off final t, and a
  word asked for alone.
- Length 0.52–0.78 s. About 210 KB in all.

## Still to be judged by ear

Passing is not the same as having been listened to. These first:

- `wat`: B hears "wut". It writes real "what", "watt" and "wet" the same way.
  The probe and formants say /æ/, and A writes it as it writes real short a.
- `lun`: A hears /ɛ/, which it does for none of 48 real short-u words. B, the
  probe and the formants say /ʌ/.
- `sud`, `gud`: the vowel is written as in "side" (`sud` by both recognisers,
  `gud` by B). Real "sud", "bud" and "cud" in this voice come out the same.
- `bup`, `rup`: the final p is quiet; A only just prefers it (to b).
- The voice itself: its short u is open (near short o) and its short e is low
  (near short a). That is how it says real words too.
