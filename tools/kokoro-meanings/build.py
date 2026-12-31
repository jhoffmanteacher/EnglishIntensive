# Builds audio/meanings/<slug>.mp3: every text in meanings.js, said by Kokoro,
# and audio/meanings/manifest.json, the list of them.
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
# Speed: the first take was 0.80. The teacher asked for 0.9 times the speed he
# heard, so speech 1.11 times as long. Kokoro's setting does not scale exactly
# (0.72 gave 1.14 times); 0.745 gives 1.11.
DEFAULT = ('okay', 0.745, 0)
# Texts that need another take, each with what was wrong with the default one.
SETTINGS = {
    # a sound lost, added or changed
    'wide, like a big book': ('say', 0.745, 0),    # heard "why it's like"
    'cloth': ('say', 0.745, 0),    # it said "class"
    'He walked toward the door.': ('next', 0.745, 0),    # heard "walks"
    'the opposite of left': ('say', 0.745, 0),    # s for the z sound of "opposite"; see FIXES
    'plants a farmer grows': ('word', 0.73, 0),    # the s of "plants" was lost
    'a list of your jobs and skills': ('okay', 0.76, 0),    # the l of "skills" was lost
    'tiny bits of rock at the beach': ('word', 0.745, 0),    # the th of "the" was lost
    'a stick with fire on the end': ('now', 0.745, 0),    # the th of "the" was lost
    'a very large deer': ('now', 0.745, 0),    # the r of "deer" was not heard
    'things you wear': ('word', 0.745, 0),    # the r of "wear" was not heard
    'Close the door.': ('now', 0.745, 0),    # the r of "door" was not heard
    'a small store with special clothes': ('next', 0.745, 0),    # the r of "store" was not heard
    'My parents love their dog.': ('say', 0.745, 0),    # the r of "their" was lost
    'I got a text from my mom.': ('now', 0.745, 0),    # the r of "from" was lost
    'a person hurt by someone or something': ('now', 0.745, 0),    # the r of "person" was lost
    'a mother\'s or father\'s boy': ('say', 0.745, 0),    # an r after "boy"
    'to choose someone for a job': ('say', 0.745, 0),    # the w of "someone" was lost
    'to say you will really do something': ('next', 0.745, 0),    # the l of "will" was lost
    'what you breathe': ('next', 0.745, 0),    # "what oo": the y of "you" was lost
    'Would you like a snack?': ('say', 0.745, 0),    # run together, "wouldja"
    'you wipe your mouth with it': ('next', 0.745, 0),    # the th of "with" went unvoiced
    '24 hours': ('next', 0.745, 0),    # "twenny": the t was lost
    # no slower, or hardly slower, than the first take: another lead-in
    'very pretty': ('next', 0.745, 0),
    'the meal in the middle of the day': ('next', 0.745, 0),
    'the red liquid in your body': ('say', 0.745, 0),
    'having a lot of money': ('say', 0.745, 0),
    'clothing for the top of your body': ('say', 0.745, 0),
    'a big piece': ('next', 0.745, 0),
    'a big test': ('say', 0.745, 0),
    'good at learning and thinking': ('next', 0.745, 0),
    'She said hello.': ('word', 0.745, 0),
    'in this place': ('say', 0.745, 0),
    'We were late for class.': ('next', 0.745, 0),
    'to breathe fast and hard': ('next', 0.745, 0),
    'from a volcano': ('word', 0.745, 0),
    # ...and where no lead-in was slower enough, the speed too
    'big': ('okay', 0.69, 0),
    'mom': ('say', 0.69, 0),
    'happy': ('next', 0.69, 0),    # most other slower takes said "habby"
    'How are you?': ('next', 0.72, 0),
    'to make a small cut': ('next', 0.69, 0),
}

# Last sounds after which there is no real hiss: vowels, nasals, l, r, and the
# two weak voiced fricatives (misaki's symbols). See drop_hiss().
SOFT_ENDS = set('AIOWYiuæɑɔəɛɜɪʊʌᵊmnŋlɹvð')

# What misaki reads wrongly: text -> (its symbols, the right ones, why).
FIXES = {
    'something wound in circles, like rope':
        ('wˈund', 'wˈWnd', '"wound" as in "wind up"; misaki reads the injury'),
    'the opposite of left':
        ('ˈɑpəzət', 'ˈɑpəzᵻt', 'with a plain schwa after it the z of "opposite" came out as s'),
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
    """A clip's name. The same rule as the site's Core.clipSlug: NFD, combining
    marks off, lower case, every run of anything but a-z0-9 one hyphen, trimmed.
    A text that lost a mark ends "-accent", so "resumé" cannot take the clip of
    "resume"."""
    t = unicodedata.normalize('NFD', text)
    bare = ''.join(c for c in t if not unicodedata.category(c).startswith('M'))
    s = re.sub(r'[^a-z0-9]+', '-', bare.lower()).strip('-')
    return s + '-accent' if bare != t else s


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


def write_manifest(out, texts):
    """manifest.json as audio/say's is (tools/kokoro-say/collect.cjs): every
    text that has its clip, sorted, one to a line. Returns how many."""
    have = [(t, slug(t)) for t in sorted(set(texts))
            if os.path.exists(os.path.join(out, slug(t) + '.mp3'))]
    lines = [' %s: %s' % (json.dumps(t, ensure_ascii=False),
                          json.dumps({'slug': s}, separators=(',', ':'))) for t, s in have]
    with open(os.path.join(out, 'manifest.json'), 'w', encoding='utf-8') as f:
        f.write('{"texts": {\n' + ',\n'.join(lines) + '\n}}\n')
    return len(have)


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
    listed = write_manifest(args.out, m.values())
    print('built %d, removed %d, manifest %d of %d texts' %
          (len(jobs) - len(failed), len(removed), listed, len(set(m.values()))))
    for f in removed:
        print('  removed', f)
    if failed:
        sys.exit('FAILED: ' + '; '.join(failed))


if __name__ == '__main__':
    main()
