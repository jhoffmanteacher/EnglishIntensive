# Evidence that audio/meanings/<slug>.mp3 says its text, measured on the
# finished mp3s. Nobody has to listen for it to run, and passing it is not the
# same as having been listened to.
#   python tools/kokoro-meanings/check.py                 (every clip)
#   python tools/kokoro-meanings/check.py pond "a big boat"   (words or texts)
#   python tools/kokoro-meanings/check.py --plants        (broken clips; every
#                                                          one must be flagged)
# Options: --dir DIR, --work DIR (what the models heard is kept there by the
# clip's hash and reused), --jobs N, --model NAME (default small.en), --notes
# (every consonant the phoneme model writes differently), --json FILE.
#
# Three looks at each clip (README.md in this folder says what each is worth):
#   words    Whisper's transcript against the text
#   sounds   a phoneme model's transcript: nothing before the first word, the
#            last consonant there
#   sanity   length per syllable, peak, silence at each end, a pause that
#            should not be there, the burst of a final stop, the hiss build.py
#            cuts off
import os, sys, re, json, argparse, subprocess, tempfile, hashlib, difflib, multiprocessing
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True      # no __pycache__ left in the repo
import build
import numpy as np

PHONE_MODEL = 'facebook/wav2vec2-lv-60-espeak-cv-ft'
SR = 22050

# ── Heard differently, and judged to be the recogniser ───────────────
# text -> {Whisper's transcript, normalised: why it is not the clip}. Only that
# exact transcript passes; anything else heard for the text is still flagged.
HEARD = {
}

# Words that sound the same. Either spelling is the right transcript.
SAME = [('to', 'too', 'two'), ('for', 'four'), ('won', 'one'), ('son', 'sun'), ('sea', 'see'),
        ('no', 'know'), ('new', 'knew'), ('right', 'write'), ('by', 'buy', 'bye'),
        ('so', 'sew'), ('week', 'weak'), ('road', 'rode'), ('made', 'maid'),
        ('wait', 'weight'), ('whole', 'hole'), ('here', 'hear'), ('piece', 'peace'),
        ('pair', 'pear'), ('fair', 'fare'), ('meet', 'meat'), ('flower', 'flour'),
        ('tail', 'tale'), ('our', 'hour'), ('bear', 'bare'), ('plain', 'plane'),
        ('break', 'brake'), ('steak', 'stake'), ('there', 'their', 'theyre'),
        ('your', 'youre'), ('whose', 'whos')]
CANON = {w: group[0] for group in SAME for w in group}


def normalise(s):
    """Lower case, numbers in words, no punctuation, one spelling per sound."""
    from num2words import num2words
    s = s.lower().replace('’', "'")
    s = re.sub(r'(\d+)(st|nd|rd|th)\b', lambda m: num2words(int(m.group(1)), to='ordinal'), s)
    s = re.sub(r'\d+', lambda m: num2words(int(m.group())), s)
    s = re.sub(r'[^a-z]+', ' ', s.replace("'", ''))
    return ' '.join(CANON.get(w, w) for w in s.split())


def same_words(text, heard):
    a, b = normalise(text), normalise(heard)
    # "underwater" for "under water", "t h" for "th"
    return a.replace(' ', '') == b.replace(' ', '')


# ── What the models hear ─────────────────────────────────────────────
def load(path, sr=SR):
    r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', path, '-f', 'f32le',
                        '-ac', '1', '-ar', str(sr), '-'], capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())
    return np.frombuffer(r.stdout, '<f4').astype(np.float64)


_models = None


def start_models(name):
    global _models
    import warnings
    warnings.filterwarnings('ignore')
    import torch
    from transformers import Wav2Vec2ForCTC
    from huggingface_hub import hf_hub_download
    from faster_whisper import WhisperModel
    torch.set_num_threads(1)
    with open(hf_hub_download(PHONE_MODEL, 'vocab.json')) as f:
        vocab = json.load(f)
    _models = (WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=1),
               Wav2Vec2ForCTC.from_pretrained(PHONE_MODEL).eval(),
               {i: t for t, i in vocab.items()}, vocab['<pad>'])


def hear(path):
    """{'words': Whisper's transcript, 'phones': the phoneme model's}."""
    import torch
    whisper, model, inv, blank = _models
    a = load(path, 16000)
    segs, _ = whisper.transcribe(a.astype(np.float32), language='en', beam_size=5,
                                 condition_on_previous_text=False, temperature=0.0)
    said = ' '.join(s.text.strip() for s in segs)
    pad = np.zeros(8000)        # the phoneme model does worse on a bare clip
    x = np.concatenate([pad, a, pad])
    x = x + np.random.default_rng(0).normal(0, 1e-3, len(x))
    x = ((x - x.mean()) / np.sqrt(x.var() + 1e-7)).astype(np.float32)
    with torch.no_grad():
        ids = model(torch.from_numpy(x)[None]).logits[0].argmax(1).tolist()
    phones = [inv[i] for k, i in enumerate(ids) if i != blank and (not k or i != ids[k - 1])]
    return {'words': said, 'phones': phones}


def _hear(job):
    key, path = job
    return key, hear(path)


def hear_all(paths, work, model, jobs):
    """{path: hear(path)}, reusing what --work already holds for these bytes."""
    os.makedirs(work, exist_ok=True)
    cache = os.path.join(work, 'heard-%s.json' % model)
    try:
        with open(cache) as f:
            kept = json.load(f)
    except (OSError, ValueError):
        kept = {}
    key = {}
    for p in paths:
        with open(p, 'rb') as f:
            key[p] = hashlib.sha1(f.read()).hexdigest()
    todo = {key[p]: p for p in paths if key[p] not in kept}
    if todo:
        n = max(1, min(jobs, len(todo)))
        with multiprocessing.get_context('spawn').Pool(n, initializer=start_models,
                                                       initargs=(model,)) as pool:
            for i, (k, r) in enumerate(pool.imap_unordered(_hear, todo.items()), 1):
                kept[k] = r
                if i % 50 == 0 or i == len(todo):
                    print('  heard %d/%d' % (i, len(todo)), file=sys.stderr, flush=True)
                    with open(cache, 'w') as f:
                        json.dump(kept, f, ensure_ascii=False)
    return {p: kept[key[p]] for p in paths}


# ── Sounds ───────────────────────────────────────────────────────────
CONSONANTS = 'bdfhjklmnpstvwzðŋɡɹʃʒʤʧθ'
VOWELS = 'AIOWYiuæɑɔəɛɜɪʊʌɐᵊᵻ'                  # misaki's; a diphthong is one letter
STOPS = 'ptkbdɡ'
AS_ONE = {'dʒ': ['ʤ'], 'tʃ': ['ʧ'], 'ɾ': ['t'], 'ʔ': [], 'r': ['ɹ'], 'g': ['ɡ'],
          'əl': ['V', 'l'], 'ɚ': ['V', 'ɹ'], 'ɜ': ['V', 'ɹ']}


def skeleton(tokens):
    """Consonants as they are, any run of vowels as V, a doubled sound once:
    what the model and misaki can be trusted to agree on."""
    out = []
    for t in tokens:
        t = t.replace('ː', '')
        for c in AS_ONE.get(t, [c if c in CONSONANTS else 'V' for c in t]):
            if out[-1:] != [c]:
                out.append(c)
    return out


def expected(ph):
    return skeleton(['t' if c == 'T' else c for c in ph if c in CONSONANTS + VOWELS + 'T'])


def stray_start(want, got):
    """Sounds heard before the first word: a vowel before a consonant ("uh-mom",
    "in-cloth"), or two sounds or more before anything (a lead-in left in)."""
    ops = difflib.SequenceMatcher(a=want[:8], b=got[:10], autojunk=False).get_opcodes()
    for tag, i1, i2, j1, j2 in ops:
        if tag == 'equal':
            extra = j1 - i1
            return extra >= 2 or (extra > 0 and want[0] != 'V' and got[0] == 'V')
    return True


def lost_ending(want, got):
    """The text ends on a consonant and it is not among the last sounds heard.
    r, t and d are left out: the phoneme model often misses them at an end that
    is there. A voiced sound that came out unvoiced still counts as heard."""
    last = want[-1]
    if last in 'Vɹtd':
        return False
    pair = {'z': 's', 's': 'z', 'v': 'f', 'f': 'v', 'b': 'p', 'p': 'b', 'ɡ': 'k', 'k': 'ɡ',
            'ð': 'θ', 'θ': 'ð', 'ʤ': 'ʧ', 'ʧ': 'ʤ'}
    return not {last, pair.get(last, last)} & set(got[-3:])


def consonant_notes(want, got):
    """Where the consonants differ. Only a note: the phoneme model adds a p to
    "something", drops a final r, and writes th for t."""
    a = [c for c in want if c != 'V']
    b = [c for c in got if c != 'V']
    out = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(a=a, b=b, autojunk=False).get_opcodes():
        x, y = ''.join(a[i1:i2]), ''.join(b[j1:j2])
        if tag != 'equal' and not (tag == 'replace' and set(x + y) <= set('td')):
            out.append('%s>%s%s' % (x or '-', y or '-', ' at the end' if i2 == len(a) else ''))
    return out


# ── Sanity ───────────────────────────────────────────────────────────
def release_db(a):
    """How far the sound above 1 kHz jumps in the last 0.15 s: a final stop is
    a closure and then a burst. A clip cut short in its last word only fades."""
    from scipy.signal import butter, sosfiltfilt
    hop = int(0.005 * SR)
    high = sosfiltfilt(butter(4, 1000, 'highpass', fs=SR, output='sos'), a)
    db = 10 * np.log10((high[:len(high) // hop * hop].reshape(-1, hop) ** 2).mean(1) + 1e-12)
    last = np.flatnonzero(db > db.max() - 45)[-1]
    return max((db[k + 1:last + 1].max() - db[k] for k in range(max(0, last - 30), last - 2)),
               default=0.0)


def sanity(path, text, ph):
    a = load(path)
    if not len(a) or np.abs(a).max() < 0.03:
        return {'dur': len(a) / SR, 'bad': ['empty']}
    hop = int(0.005 * SR)
    n = len(a) // hop
    db = 10 * np.log10((a[:n * hop].reshape(n, hop) ** 2).mean(1) + 1e-12)
    top = db.max()
    on = np.flatnonzero(db > top - 45)
    pause = run = 0
    for i in range(on[0], on[-1]):
        run = run + 1 if db[i] <= top - 38 else 0
        pause = max(pause, run)
    syllables = max(1, sum(c in VOWELS for c in ph))
    r = {'dur': len(a) / SR,
         'peak': 20 * np.log10(np.abs(a).max()),
         'clipped': int((np.abs(a) >= 0.999).sum()),
         'lead_ms': int(on[0] * 5), 'trail_ms': int((n - 1 - on[-1]) * 5),
         'pause_ms': int(pause * 5),
         'syllable_ms': int((on[-1] - on[0]) * 5 / syllables)}
    bad = []
    if not 120 <= r['syllable_ms'] <= 750:
        bad.append('%d ms a syllable' % r['syllable_ms'])
    if r['peak'] > -1.0 or r['clipped']:
        bad.append('clipping')
    if r['lead_ms'] > 100:
        bad.append('silence at the start')
    if r['trail_ms'] < 65:
        bad.append('ends abruptly')
    if r['trail_ms'] > 200:
        bad.append('silence at the end')
    inside = re.search(r'[,;]', text)
    if r['pause_ms'] > (700 if inside else 250):
        bad.append('%d ms pause inside' % r['pause_ms'])
    if ph.rstrip('.?!”')[-1] in STOPS:
        r['release_db'] = float(release_db(a))
        if r['release_db'] < 30:
            bad.append('no release on the last stop')
    if ph.rstrip('.?!”')[-1] in build.SOFT_ENDS:
        full = load(path, build.words.SR).astype(np.float32)
        if len(build.drop_hiss(full)) != len(full):
            bad.append('hiss after the last sound')
    r['bad'] = bad
    return r


def check_clip(path, text, heard):
    ph = build.phonemes(text)
    want, got = expected(ph), skeleton(heard['phones'])
    r = {'text': text, 'phonemes': ph, 'heard': heard['words'], 'phones': ' '.join(heard['phones']),
         'sanity': sanity(path, text, ph), 'notes': consonant_notes(want, got)}
    flags = list(r['sanity']['bad'])
    if 'empty' not in flags:
        if not same_words(text, heard['words']):
            if normalise(heard['words']) in HEARD.get(text, {}):
                r['excused'] = HEARD[text][normalise(heard['words'])]
            else:
                flags.append('heard "%s"' % heard['words'])
        if stray_start(want, got):
            flags.append('sound before the first word (%s)' % ' '.join(heard['phones'][:5]))
        if lost_ending(want, got):
            flags.append('last sound not heard (%s)' % ' '.join(heard['phones'][-5:]))
    r['flags'] = flags
    return r


# ── Plants ───────────────────────────────────────────────────────────
def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-y'] + list(args), check=True)


def plants(work, clips_dir):
    """(what is wrong, the text the clip claims to be, path)."""
    os.makedirs(work, exist_ok=True)
    words = build.words
    clip = lambda t: os.path.join(clips_dir, build.slug(t) + '.mp3')
    n = [0]

    def path():
        n[0] += 1
        return os.path.join(work, 'plant-%d.mp3' % n[0])

    def bare(text):
        a, _ = words.synth(build.phonemes(text), build.DEFAULT[1], 0, 'af_heart')
        return words.trim(a)

    for said, claimed in [('a small lake', 'a big boat'), ('to run fast', 'to run slowly'),
                          ('a little wet', 'a little bit wet')]:
        yield 'the words of "%s"' % said, claimed, clip(said)

    # its last word left off
    p = path()
    build.encode(build.take(build.phonemes('a sea animal with a hard'), *build.DEFAULT, 'af_heart'), p)
    yield 'last word left off', 'a sea animal with a hard shell', p

    # cut in the middle of the last word
    for text in ['a building where a family lives', 'a small lake']:
        p = path()
        end = len(load(clip(text))) / SR - 0.30
        ffmpeg('-i', clip(text), '-af', 'atrim=end=%.3f,apad=pad_dur=0.05' % end, p)
        yield 'cut off in its last word', text, p

    # ...and the same, faded out and given its silence back, as a bad trim
    # would leave it: no sharp edge to find
    for text in ['a building where a family lives', 'a small lake']:
        p = path()
        end = len(load(clip(text))) / SR - 0.30
        ffmpeg('-i', clip(text), '-af', 'atrim=end=%.3f,afade=t=out:st=%.3f:d=0.08,apad=pad_dur=0.1'
               % (end, end - 0.08), p)
        yield 'cut short and faded out', text, p

    # the lead-in never cut away
    for text in ['a small lake', 'mom']:
        p = path()
        a, _ = words.synth(words.CARRIERS['okay'] + build.phonemes(text), build.DEFAULT[1], 0, 'af_heart')
        build.encode(words.trim(a), p)
        yield 'the lead-in left in', text, p

    # asked for with no lead-in: the stray vowel
    for text in ['like a boy', 'mom', 'too sweet']:
        p = path()
        build.encode(bare(text), p)
        yield 'asked for alone', text, p

    text = 'a cup of water'
    p = path()
    keep, build.drop_hiss = build.drop_hiss, lambda a: a
    try:
        build.encode(build.take(build.phonemes(text), *build.DEFAULT, 'af_heart'), p)
    finally:
        build.drop_hiss = keep
    yield 'the hiss left on', text, p

    p = path()
    ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '1.2', '-q:a', '5', p)
    yield 'silence', 'a big boat', p

    p = path()
    ffmpeg('-i', clip('a big boat'), '-af', 'adelay=400', '-q:a', '5', p)
    yield '0.4 s of silence first', 'a big boat', p

    p = path()
    ffmpeg('-i', clip('a big boat'), '-af', 'volume=20dB', '-q:a', '5', p)
    yield 'driven into clipping', 'a big boat', p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.join(build.REPO, 'audio', 'meanings'))
    ap.add_argument('--work', default=None)
    ap.add_argument('--jobs', type=int, default=min(4, os.cpu_count() or 1))
    ap.add_argument('--model', default='small.en')
    ap.add_argument('--notes', action='store_true')
    ap.add_argument('--json', default=None)
    ap.add_argument('--plants', action='store_true')
    ap.add_argument('what', nargs='*')
    args = ap.parse_args()
    work = args.work or tempfile.mkdtemp(prefix='kokoro-meanings-')
    m = build.meanings()
    clips = build.clips(m)
    out, broken = {}, []

    if args.plants:
        todo = list(plants(os.path.join(work, 'plants'), args.dir))
        heard = hear_all([p for _, _, p in todo], work, args.model, args.jobs)
        print('Plants: broken clips under a right name. Every line must say FLAG.')
        missed = 0
        for label, text, path in todo:
            r = check_clip(path, text, heard[path])
            missed += not r['flags']
            out['%s: %s' % (text, label)] = r
            print('[%s | %s] %s' % (text, label,
                                   'FLAG: ' + '; '.join(r['flags']) if r['flags'] else 'MISSED'))
        print('\n%d/%d plants flagged, %d missed' % (len(todo) - missed, len(todo), missed))
    else:
        if args.what:
            bad = [w for w in args.what if w not in m and build.slug(w) not in clips]
            if bad:
                sys.exit('neither a word nor a text: ' + ', '.join(map(repr, bad)))
            clips = {build.slug(m.get(w, w)): m.get(w, w) for w in args.what}
        else:
            with open(os.path.join(args.dir, 'manifest.json'), encoding='utf-8') as f:
                listed = json.load(f)['texts']
            files = {f[:-4] for f in os.listdir(args.dir) if f.endswith('.mp3')}
            for what, names in (('no clip for', set(clips) - files), ('a clip no text uses', files - set(clips)),
                                ('not in the manifest', set(m.values()) - set(listed)),
                                ('in the manifest, not in meanings.js', set(listed) - set(m.values())),
                                ('in the manifest under another name',
                                 {t for t, c in listed.items() if c['slug'] != build.slug(t)}),
                                ('in the manifest, with no clip', {c['slug'] for c in listed.values()} - files)):
                broken += ['%s: %s' % (what, s) for s in sorted(names)]
        paths = {s: os.path.join(args.dir, s + '.mp3') for s in clips}
        paths = {s: p for s, p in paths.items() if os.path.exists(p)}
        heard = hear_all(list(paths.values()), work, args.model, args.jobs)
        for s, p in paths.items():
            out[s] = check_clip(p, clips[s], heard[p])
        flagged = [r for r in out.values() if r['flags']]
        for line in broken:
            print('FLAG', line)
        for r in flagged:
            print('FLAG %-45s %s' % (r['text'], '; '.join(r['flags'])))
        for r in out.values():
            if 'excused' in r:
                print('excused %-42s heard "%s": %s' % (r['text'], r['heard'], r['excused']))
        if args.notes:
            for r in out.values():
                if r['notes']:
                    print('note %-45s %s' % (r['text'], ', '.join(r['notes'])))
        dur = [r['sanity']['dur'] for r in out.values()]
        size = sum(os.path.getsize(p) for p in paths.values())
        print('\n%d clips, %.1f MB; %.2f / %.2f / %.2f s (shortest / mean / longest)'
              % (len(out), size / 1e6, min(dur), sum(dur) / len(dur), max(dur)))
        print('words: %d/%d transcribed as written, %d excused'
              % (sum(same_words(r['text'], r['heard']) for r in out.values()), len(out),
                 sum('excused' in r for r in out.values())))
        print('consonant notes from the phoneme model: %d clips (--notes lists them)'
              % sum(bool(r['notes']) for r in out.values()))
        missed = len(flagged) + len(broken)
        print('%d/%d pass; flagged: %d' % (len(out) - len(flagged), len(out), len(flagged)))
    if args.json:
        with open(args.json, 'w') as f:
            json.dump(out, f, ensure_ascii=False, indent=1, default=float)
    return 1 if missed else 0


if __name__ == '__main__':
    sys.exit(main())
