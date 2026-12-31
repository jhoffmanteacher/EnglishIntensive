# Builds audio/words/<word>.mp3: the 40 made-up words of the Nonsense list,
# said by Kokoro. Build-time only; the clips are committed.
#   python tools/kokoro-words/build.py                  (all 40, af_heart -> audio/words)
#   python tools/kokoro-words/build.py --out /tmp/w wat muv
# Options: --voice NAME (default af_heart), --out DIR (default audio/words under
# the repo root). Trailing arguments are words; none means every word, and
# only then is manifest.json written.
#
# The clip is the answer key, so Kokoro is never given the spelling. It gets
# the phonemes below (misaki's American symbols), through
# KPipeline.generate_from_tokens.
import os, sys, json, argparse, subprocess
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
import warnings; warnings.filterwarnings('ignore')
import numpy as np

REPO = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
SR = 24000            # Kokoro's rate
OUT_SR = 22050
LEVEL = -20.0         # dB RMS over the audible part, as the phoneme clips
LIMIT = 0.794         # -2 dBFS
FLOOR = 45.0          # dB under the loudest 10 ms that still counts as sound
PAUSE = 38.0          # ...and that counts as the pause after a lead-in
# Each word is asked for after a short lead-in ("say.", "okay.") and cut back
# out at the pause. Handed the word alone, this voice starts with 0.1 s of
# stray vowel before the first sound ("uh-sab"), at every speed.
CARRIERS = {
    'say': 'sˈA. ',
    'okay': 'ˌOkˈA. ',
    'word': 'ðə wˈɜɹd: ',
    'now': 'nˈW. ',
    'next': 'nˈɛkst: ',
}

# word -> what Kokoro is handed. Order is the list's order (manifest.json).
PHONEMES = {
    # short a
    'pab': 'pˈæb', 'baz': 'bˈæz', 'wat': 'wˈæt', 'gan': 'ɡˈæn',
    'vab': 'vˈæb', 'sab': 'sˈæb', 'raz': 'ɹˈæz', 'taf': 'tˈæf',
    # short e
    'sem': 'sˈɛm', 'ted': 'tˈɛd', 'bem': 'bˈɛm', 'heg': 'hˈɛɡ',
    'peb': 'pˈɛb', 'yed': 'jˈɛd', 'leb': 'lˈɛb', 'ren': 'ɹˈɛn',
    # short i
    'lif': 'lˈɪf', 'vip': 'vˈɪp', 'pid': 'pˈɪd', 'tix': 'tˈɪks',
    'rit': 'ɹˈɪt', 'sig': 'sˈɪɡ', 'lim': 'lˈɪm', 'zid': 'zˈɪd',
    # short o
    'vop': 'vˈɑp', 'pon': 'pˈɑn', 'com': 'kˈɑm', 'fod': 'fˈɑd',
    'hom': 'hˈɑm', 'rof': 'ɹˈɑf', 'jom': 'ʤˈɑm', 'loz': 'lˈɑz',
    # short u
    'bup': 'bˈʌp', 'rup': 'ɹˈʌp', 'sug': 'sˈʌɡ', 'lun': 'lˈʌn',
    'sud': 'sˈʌd', 'hux': 'hˈʌks', 'gud': 'ɡˈʌd', 'muv': 'mˈʌv',
}
WORDS = list(PHONEMES)

# How each word is asked for: (carrier, speed, seed). The seed fixes the
# decoder's noise, so a rebuild on the same machine gives the same take.
DEFAULT = ('okay', 0.80, 0)
# Words that need something else, each with the reason.
# "A" and "B" are check.py's two recognisers.
SETTINGS = {
    # short a
    'pab': ('now', 0.85, 0),    # default: B heard an extra "uh" after the b
    'baz': ('word', 0.85, 1),   # default: B heard the vowel as /ɑ/
    'wat': ('word', 0.75, 0),   # default: A heard /ɛ/; this take is nearest to agreeing
    'raz': ('word', 0.75, 0),   # default: A and B both leaned to /ɑ/
    'taf': ('say', 0.85, 0),    # default: A leaned to /ɛ/
    # short e
    'bem': ('okay', 0.85, 0),   # default: B heard /æ/
    'peb': ('now', 0.85, 0),    # default: A heard an extra "uh" after the b
    'yed': ('now', 0.85, 0),    # default: A heard an "a" kind of vowel
    'ren': ('okay', 0.85, 0),   # default: a little /d/ after the n ("rend")
    # short i
    'lif': ('say', 0.75, 0),    # default: B heard /ɛ/ and "s" for f
    'vip': ('okay', 0.85, 0),   # default: A leaned further to /ɛ/
    # short o
    'pon': ('okay', 0.85, 0),   # default: formants read /ʌ/
    'rof': ('next', 0.85, 0),   # default: B heard th for f
    # short u
    'bup': ('now', 0.75, 0),    # default: A heard b for the final p
    'rup': ('now', 0.8, 1),     # default: formants read /ɑ/
    'sug': ('now', 0.85, 0),    # default: B leaned to /ɑ/
    'lun': ('okay', 0.85, 0),   # default: both heard the vowel of "line"
    'hux': ('okay', 0.85, 0),   # default: B leaned to /ɑ/
    'muv': ('say', 0.85, 0),    # default: B heard /ɑ/ and a buzz after the v
}

_pipe = None


def pipe():
    global _pipe
    if _pipe is None:
        from kokoro import KPipeline
        _pipe = KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M')
    return _pipe


def synth(phonemes, speed, seed, voice):
    import torch
    torch.manual_seed(seed)
    r = next(iter(pipe().generate_from_tokens(phonemes, voice=voice, speed=speed)))
    return r.audio.numpy().astype(np.float32), r.pred_dur.numpy().astype(int)


def frames_db(a, sr, ms=10):
    h = int(sr * ms / 1000)
    n = len(a) // h
    rms = np.sqrt((a[:n * h].astype(np.float64).reshape(n, h) ** 2).mean(1))
    return 20 * np.log10(rms + 1e-9), h


def trim(a, sr=SR, lead=0.010, tail=0.050):
    """Cut the silence at both ends. The tail is generous: a final b d g p t
    is a closure and then a quiet release, and the release is the part a
    student mishears, so it must survive."""
    db, h = frames_db(a, sr)
    on = db > db.max() - FLOOR
    run = on[:-1] & on[1:]          # two frames running: a lone click is not speech
    idx = np.flatnonzero(run)
    s = max(0, idx[0] * h - int(lead * sr))
    e = min(len(a), (idx[-1] + 2) * h + int(tail * sr))
    return a[s:e]


def cut_at_pause(a, est):
    """Drop the lead-in: cut a third of the way into the longest quiet stretch
    near `est`, the second where Kokoro's own timings say the word starts. Not
    the middle: a soft /h/ or /f/ can sit at the far end of the stretch."""
    db, h = frames_db(a, SR)
    lo = max(0, int((est - 0.45) / 0.010))
    hi = min(len(db), int((est + 0.12) / 0.010) + 1)
    quiet = db[lo:hi] <= db.max() - PAUSE
    best, run = (0, 0), 0
    for i, q in enumerate(quiet):
        run = run + 1 if q else 0
        if run > best[0]:
            best = (run, i)
    if best[0] < 3:
        raise ValueError('no pause before the word')
    return a[(lo + best[1] + 1 - best[0] + best[0] // 3) * h:]


def render(phonemes, carrier, speed, seed, voice):
    """One take of the word alone, trimmed, at 24 kHz."""
    lead_in = CARRIERS[carrier]
    a, dur = synth(lead_in + phonemes + '.', speed, seed, voice)
    # pred_dur is in 25 ms units, with one extra token at each end.
    return trim(cut_at_pause(a, dur[:1 + len(lead_in)].sum() * 0.025))


def level(a):
    db, h = frames_db(a, SR)
    keep = np.repeat(db > db.max() - 35, h)
    rms = np.sqrt((a[:len(keep)][keep].astype(np.float64) ** 2).mean())
    return min(LEVEL - 20 * np.log10(rms), 30.0)


def encode(a, path, q=2):   # q: tools/kokoro-say asks for a smaller file
    d = len(a) / SR
    chain = ('afade=t=in:d=0.005,afade=t=out:st=%.4f:d=0.020,volume=%.2fdB,'
             'alimiter=limit=%s:attack=1:release=20:level=disabled,apad=pad_dur=0.05'
             % (max(0, d - 0.020), level(a), LIMIT))
    r = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y',
                        '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-',
                        '-af', chain, '-ar', str(OUT_SR), '-ac', '1',
                        '-codec:a', 'libmp3lame', '-q:a', str(q), path],
                       input=a.astype('<f4').tobytes(), capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())


def build(word, out, voice='af_heart', setting=None):
    carrier, speed, seed = setting or SETTINGS.get(word, DEFAULT)
    path = os.path.join(out, word + '.mp3')
    encode(render(PHONEMES[word], carrier, speed, seed, voice), path)
    return path


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--voice', default='af_heart')
    ap.add_argument('--out', default=os.path.join(REPO, 'audio', 'words'))
    ap.add_argument('words', nargs='*')
    args = ap.parse_args()
    bad = [w for w in args.words if w not in PHONEMES]
    if bad:
        sys.exit('not on the list: ' + ' '.join(bad))
    os.makedirs(args.out, exist_ok=True)
    for w in args.words or WORDS:
        p = build(w, args.out, args.voice)
        print(w, PHONEMES[w], *SETTINGS.get(w, DEFAULT), os.path.getsize(p), flush=True)
    if not args.words:
        with open(os.path.join(args.out, 'manifest.json'), 'w') as f:
            json.dump({'version': 1, 'format': 'mp3', 'words': WORDS}, f)
            f.write('\n')
