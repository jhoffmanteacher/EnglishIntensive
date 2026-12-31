# kokoro-phonemes — builds `audio/ph/*.mp3` for Blend it

Build-time tool. The site never runs it and has no dependency on it; the
clips it makes are committed. Voice: Kokoro (hexgrad/Kokoro-82M, Apache-2.0)
`af_heart`, the same voice as the teacher's article read-alouds. Method and
reasons: root `README.md`, "Phoneme clips".

| File | Job |
|---|---|
| `finalize.py` | Entry point. Per token: cut the clip, stretch short continuants/vowels, flatten, level, encode mp3. |
| `build.py` | Carrier-word table (`SPEC`) and the acoustic cut logic (`locate`, `mk_clip`). |
| `kk.py` | Kokoro synthesis: audio plus `pred_dur` per phoneme (a hint only). |
| `ana.py` | Frame features: energy, periodicity, band flux, high-band ratio. |
| `demo.py` | Plays *crab / fish / mud / slim* from a folder of clips into a temp mp3, for listening. |

## Set up (once)

Needs `python3.12`, `ffmpeg` built with **librubberband** (`ffmpeg -filters | grep rubberband`), and `ffprobe`.

```
python3.12 -m venv .venv-kokoro && . .venv-kokoro/bin/activate
pip install kokoro soundfile numpy scipy torch praat-parselmouth   # the last one only for DH
export HF_HUB_DISABLE_XET=1        # if the xet CDN is blocked (kk.py also sets it by default)
pip uninstall -y spacy-curated-transformers curated-transformers   # only if torch.jit errors on import
```

The first run downloads the model from Hugging Face (~330 MB).

## Rebuild all 38 clips (from the repo root)

```
python tools/kokoro-phonemes/finalize.py
```

That writes `audio/ph/<TOKEN>.mp3` for every token in `build.SPEC` using
`af_heart`. `audio/ph/manifest.json` is not touched. Options:
`--out DIR` (default `audio/ph`), `--voice NAME`, `--work DIR` (scratch wavs
and a `rows_<voice>.json` log; default a temp dir), then optional token names:
`python tools/kokoro-phonemes/finalize.py --out /tmp/ph B D AE`.

`DH` (voiced th, as in *this*) is built, not cut: see `dh_clip` in `build.py`.
Its friction comes from the committed `TH.mp3`, so rebuild `TH` first if you
change it. The site never plays `DH` in blending (`phonemes()` says `TH` for
every "th"); nothing on the site asks for it yet.

`V` and `Z` are cut and, for `Z`, stretched, with nothing mixed in: see
`held_clip`. Blending plays both, so after rebuilding one, check that it has a
pitch all the way through; the voice often whispers a v or z, and then it is an
f or an s. `DH`, `V` and `Z` seed the model, so they rebuild byte for byte on
the same machine.

Synthesis is a neural model, so a rebuild on another machine/torch version
can differ slightly from the committed files. Listen before committing.
`tools/make-phonemes.sh` is the older espeak fallback and would overwrite
these clips with the robotic set.
