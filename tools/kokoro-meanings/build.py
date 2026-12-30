# Builds audio/meanings/<slug>.mp3: every text in meanings.js, said by Kokoro.
# Build-time only; the clips are committed.
#   python tools/kokoro-meanings/build.py              (every text, then the manifest)
#   python tools/kokoro-meanings/build.py --missing    (only clips not there yet;
#                                                       removes clips no text uses)
#   python tools/kokoro-meanings/build.py pond "a small lake"   (just these:
#                                                       words or whole texts)
# Options: --voice NAME (default af_heart), --out DIR (default audio/meanings
# under the repo root), --jobs N (default: one per core, at most 4).
#
# A clip is named for its TEXT, not its word (slug()), so an edited meaning
# asks for a file that is not there and can never play an old recording.
#
# The voice, the lead-in trick, the trim and the levels are the made-up words'
# (tools/kokoro-words/build.py), imported from there.
import os, sys, re, json, argparse, subprocess, unicodedata, importlib.util, multiprocessing
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
import warnings; warnings.filterwarnings('ignore')
sys.dont_write_bytecode = True      # no __pycache__ left in the repo

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))


def _words_build():
    """tools/kokoro-words/build.py. Loaded by path: this file is a build.py too."""
    spec = importlib.util.spec_from_file_location(
        'kokoro_words_build', os.path.join(HERE, '..', 'kokoro-words', 'build.py'))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


words = _words_build()
QUALITY = '5'       # libmp3lame -q:a; README.md in this folder, "Size"

# Every text is said after a lead-in and cut back out at the pause. Asked for
# alone, this voice puts a stray vowel before a short phrase that opens on a
# consonant ("uh-mom", "in-cloth", "eh-too sweet").
# (lead-in, speed, seed); the lead-ins are kokoro-words' CARRIERS.
DEFAULT = ('okay', 0.80, 0)
# Texts that need another take, each with what was wrong with the default one.
SETTINGS = {
    'metal rings joined together': ('say', 0.80, 0),    # heard "join"; see FIXES
    'plants a farmer grows': ('now', 0.85, 0),    # the s of "plants" was lost
    'a bunch of flowers': ('say', 0.80, 0),    # an extra "sh" after "bunch"
    'a list of your jobs and skills': ('next', 0.80, 0),    # the l of "skills" was lost
    'a thin bit of smoke or hair': ('next', 0.80, 0),    # the r of "hair" was not heard
    'bread made hot and brown': ('say', 0.80, 0),    # a "d" after "brown"
    'cloth': ('say', 0.80, 0),    # it said "class"
    'color you put on a wall or picture': ('say', 0.80, 0),    # an extra "sh" in "picture"
    'got something with money': ('say', 0.80, 0),    # "sumting": t for th
    'how fast something moves': ('next', 0.80, 0),    # "sumting": t for th
    'I got a text from my mom.': ('say', 0.80, 0),    # "tex fum my mah": three sounds lost
    'My parents love their dog.': ('next', 0.80, 0),    # the r of "their" was lost
    'pictures in your mind while you sleep': ('say', 0.80, 0),    # "pikshers" for "pictures"
    'the big idea in a story': ('say', 0.80, 0),    # heard "and a story"
    'the opposite of left': ('say', 0.85, 0),    # s for the z sound of "opposite"
    'things you wear': ('say', 0.80, 0),    # the r of "wear" was not heard
    'tiny bits of rock at the beach': ('say', 0.80, 0),    # the th of "the" was lost
    'to breathe fast and hard': ('next', 0.80, 0),    # the d of "and" was lost
    'to choose someone for a job': ('next', 0.80, 0),    # the w of "someone" was lost
    'to say you will really do something': ('next', 0.80, 0),    # an extra l
    'to turn around and around': ('say', 0.80, 0),    # two sounds lost in "around and"
    'used your nose': ('say', 0.80, 0),    # run together, "use-jer"
    'were not': ('now', 0.80, 0),    # heard "or not"
    'wide, like a big book': ('say', 0.80, 0),    # heard "why it's like"
    'Would you like a snack?': ('say', 0.80, 0),    # run together, "wouldja"
    'you wipe your mouth with it': ('say', 0.80, 0),    # the th of "with" went unvoiced
    'We were late for class.': ('next', 0.80, 0),    # the w of "were" was lost
    'happy': ('now', 0.80, 0),    # "habby": b for p
}

# Last sounds after which there is no real hiss: vowels, nasals, l, r, and the
# two weak voiced fricatives (misaki's symbols). See drop_hiss().
SOFT_ENDS = set('AIOWYiuæɑɔəɛɜɪʊʌᵊmnŋlɹvð')

# What misaki reads wrongly: text -> (its symbols, the right ones, why).
FIXES = {
    'something wound in circles, like rope':
        ('wˈund', 'wˈWnd', '"wound" as in "wind up"; misaki reads the injury'),
    'metal rings joined together':
        ('ʤˈYnd təɡ', 'ʤˈYnd, təɡ',
         'run straight on, "joined together" sounds like "join"; the comma lets the d out'),
}


def meanings():
    """window.WORD_MEANINGS as {word: text}, read by node: never retyped."""
    js = ('global.window = global; require(process.argv[1]);'
          'process.stdout.write(JSON.stringify(window.WORD_MEANINGS))')
    r = subprocess.run(['node', '-e', js, os.path.join(REPO, 'meanings.js')],
                       capture_output=True, check=True)
    return json.loads(r.stdout.decode('utf-8'))


def slug(text):
    """Lowercase, accents off, every run of anything but a-z0-9 one hyphen."""
    t = unicodedata.normalize('NFD', text.lower())
    t = ''.join(c for c in t if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]+', '-', t).strip('-')


def clips(m):
    """{slug: text}, in meanings.js order. Texts that differ only in case or
    punctuation share a slug, so a clip: they must sound the same."""
    out = {}
    for text in m.values():
        s = slug(text)
        if s in out and out[s] != text:
            if phonemes(out[s]) != phonemes(text):
                sys.exit('two texts share a clip and do not sound the same: %r, %r' % (out[s], text))
            continue
        out[s] = text
    return out


_g2p = None


def phonemes(text):
    """What Kokoro is handed for a text: misaki's reading, FIXES applied, and a
    full stop where there is no end mark, so a definition falls at its end
    instead of hanging. A question keeps its mark."""
    global _g2p
    if _g2p is None:
        from misaki import en, espeak
        _g2p = en.G2P(trf=False, british=False, fallback=espeak.EspeakFallback(british=False), unk='')
    ph = _g2p(text)[0].strip()
    if text in FIXES:
        was, now, _ = FIXES[text]
        if was not in ph:
            sys.exit('FIXES: %r is no longer in the reading of %r (%s)' % (was, text, ph))
        ph = ph.replace(was, now)
    return ph if ph[-1] in '.?!' else ph + '.'


def drop_hiss(a):
    """This voice often ends a sentence with a puff of hiss after its last
    sound ("water" comes out "waterz"). Where a text ends on a voiced sound
    that cannot hiss (SOFT_ENDS), cut in the dip before a burst that is nearly
    all above 4 kHz and has no voice after it."""
    import numpy as np
    from scipy.signal import butter, sosfiltfilt
    all_db, h = words.frames_db(a, words.SR)
    high_db = words.frames_db(sosfiltfilt(butter(6, 4000, 'highpass', fs=words.SR, output='sos'), a),
                              words.SR)[0]
    top, n = all_db.max(), len(all_db)
    hiss = (high_db > all_db - 3) & (all_db > top - 35)
    voice = (high_db < all_db - 10) & (all_db > top - 30)
    for i in range(max(8, n - 45), n - 2):      # the last 0.45 s
        if hiss[i:i + 3].all() and not voice[i:].any():
            cut = (i - 8 + int(np.argmin(all_db[i - 8:i]))) * h
            out = a[:cut].copy()
            fade = int(0.015 * words.SR)
            out[-fade:] *= np.linspace(1, 0, fade, dtype=out.dtype)
            return np.concatenate([out, np.zeros(int(0.050 * words.SR), out.dtype)])
    return a


def take(ph, carrier, speed, seed, voice):
    """One take of the text alone, trimmed, at 24 kHz."""
    lead_in = words.CARRIERS[carrier]
    a, dur = words.synth(lead_in + ph, speed, seed, voice)
    # pred_dur is in 25 ms units, with one extra token at each end.
    a = words.trim(words.cut_at_pause(a, dur[:1 + len(lead_in)].sum() * 0.025))
    return drop_hiss(a) if ph.rstrip('.?!”')[-1] in SOFT_ENDS else a


def encode(a, path, quality=QUALITY):
    """kokoro-words' chain (level, -2 dBFS limit, 5/20 ms fades, 22.05 kHz
    mono) at this folder's mp3 quality."""
    d = len(a) / words.SR
    chain = ('afade=t=in:d=0.005,afade=t=out:st=%.4f:d=0.020,volume=%.2fdB,'
             'alimiter=limit=%s:attack=1:release=20:level=disabled,apad=pad_dur=0.05'
             % (max(0, d - 0.020), words.level(a), words.LIMIT))
    r = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y',
                        '-f', 'f32le', '-ar', str(words.SR), '-ac', '1', '-i', '-',
                        '-af', chain, '-ar', str(words.OUT_SR), '-ac', '1',
                        '-codec:a', 'libmp3lame', '-q:a', quality, path],
                       input=a.astype('<f4').tobytes(), capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())


def build(text, out, voice='af_heart', setting=None):
    carrier, speed, seed = setting or SETTINGS.get(text, DEFAULT)
    path = os.path.join(out, slug(text) + '.mp3')
    encode(take(phonemes(text), carrier, speed, seed, voice), path)
    return path


def _worker_start():
    # A clip rebuilt alone must come out byte for byte as it did in a full
    # build. So: one thread in every worker, however many workers there are, and
    # the model loaded before the first seed is set (loading it draws random
    # numbers, which would shift the first clip each worker makes).
    import torch
    torch.set_num_threads(1)
    words.pipe()


def _worker(job):
    text, out, voice = job
    try:
        return text, os.path.getsize(build(text, out, voice)), None
    except Exception as e:
        return text, 0, '%s: %s' % (type(e).__name__, e)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--voice', default='af_heart')
    ap.add_argument('--out', default=os.path.join(REPO, 'audio', 'meanings'))
    ap.add_argument('--jobs', type=int, default=min(4, os.cpu_count() or 1))
    ap.add_argument('--missing', action='store_true')
    ap.add_argument('what', nargs='*', help='words or whole texts')
    args = ap.parse_args()
    if args.missing and args.what:
        ap.error('--missing takes no words or texts')

    m = meanings()
    all_clips = clips(m)
    stale = [t for t in list(SETTINGS) + list(FIXES) if t not in m.values()]
    if stale:
        print('note: SETTINGS/FIXES name texts that meanings.js no longer has:', stale)
    os.makedirs(args.out, exist_ok=True)
    path = lambda s: os.path.join(args.out, s + '.mp3')

    if args.what:
        todo, bad = {}, []
        for w in args.what:
            found = [t for t in ([m[w]] if w in m else []) + ([w] if w in m.values() else [])]
            if not found:
                bad.append(w)
            for t in found:
                todo[slug(t)] = all_clips[slug(t)]
        if bad:
            sys.exit('neither a word nor a text in meanings.js: ' + ', '.join(map(repr, bad)))
    else:
        todo = {s: t for s, t in all_clips.items() if not (args.missing and os.path.exists(path(s)))}

    jobs = [(t, args.out, args.voice) for t in todo.values()]
    failed = []
    if jobs:
        n = max(1, min(args.jobs, len(jobs)))
        with multiprocessing.get_context('spawn').Pool(n, initializer=_worker_start) as pool:
            for i, (text, size, err) in enumerate(pool.imap(_worker, jobs), 1):
                if err:
                    failed.append(text)
                print('%3d/%d %-45s %s' % (i, len(jobs), text, err or size), flush=True)

    removed = []
    if not args.what:
        for f in sorted(os.listdir(args.out)):
            if f.endswith('.mp3') and f[:-4] not in all_clips:
                os.remove(os.path.join(args.out, f))
                removed.append(f)
    have = [s for s in all_clips if os.path.exists(path(s))]
    with open(os.path.join(args.out, 'manifest.json'), 'w') as f:
        json.dump({'version': 1, 'format': 'mp3', 'clips': have}, f)
        f.write('\n')
    print('built %d, removed %d, manifest %d of %d texts' %
          (len(jobs) - len(failed), len(removed), len(have), len(all_clips)))
    for f in removed:
        print('  removed', f)
    if failed:
        sys.exit('FAILED: ' + '; '.join(failed))


if __name__ == '__main__':
    main()
