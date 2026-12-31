# Evidence that each clip in audio/say and audio/parts says its text, measured
# on the finished mp3s. Nobody has to listen for it to run, and passing it is
# not the same as having been listened to.
#
#   python tools/kokoro-say/check.py                 every clip
#   python tools/kokoro-say/check.py "Some text."    just these
#   python tools/kokoro-say/check.py --plants        broken clips; each must be flagged
#   python tools/kokoro-say/check.py --vowels        also a second opinion on vowels
#   python tools/kokoro-say/check.py --accept        after reading the report, keep
#                                                    what is left in doubtful.json
# Options: --dir DIR (an audio root holding say/ and parts/), --work DIR (what
# was heard is kept there by the file's hash and reused), --no-asr, --no-rec,
# --json FILE (every number).
#
# Four looks:
#   files       every text in a manifest has its file, every file has its text
#   sound       it decodes; length, level, clipping, silence, how it starts and ends,
#               the two things this voice does that build.py takes out: a stray
#               "uh" before the first sound and a puff of hiss after the last
#   whisper     Whisper small.en's transcript against the text, by sound, so
#               "eye"/"I" and "B L"/"BL" are the same
#   recogniser  words and syllables only: kokoro-words/check.py's phoneme model
#               A. Does the word beat every one-consonant-off reading of it?
#               (Its vowel verdicts are not evidence in this voice; see
#               tools/kokoro-words/README.md.)
import os, sys, re, json, argparse, hashlib, unicodedata, subprocess, tempfile, shutil, importlib.util
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
import warnings; warnings.filterwarnings('ignore')
import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
DOUBTFUL = os.path.join(HERE, 'doubtful.json')
WHISPER = 'small.en'


def load_module(name, *path):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, *path))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


ks = load_module('kokoro_say', 'tools', 'kokoro-say', 'build.py')


def sha(path):
    with open(path, 'rb') as f:
        return hashlib.sha1(f.read()).hexdigest()


# ── Sound ────────────────────────────────────────────────────────────
SR = 22050


# A word that opens on one of these has nothing voiced before it.
VOICELESS = set('ptkfsθʃʧh')


def stray_ms(a):
    """How long a loud voiced run starting within 25 ms of the onset lasts, in
    ms (0: none). a is at 24 kHz. A stop's aspiration and a fricative both run
    longer than that (the shortest here is the /p/ of "Put", 38 ms), so on a voiceless first sound such a run is the voice's
    stray "uh". Nothing here can see one before a voiced first sound."""
    from scipy.signal import butter, sosfiltfilt
    sr, w, h = 24000, 600, 120
    a = np.concatenate([np.zeros(w // 2), a, np.zeros(w)]).astype(np.float64)
    db, periodic = [], []
    lags = np.arange(sr // 450, sr // 70)
    for i in range(0, min(len(a) - w, sr * 3 // 5), h):      # the first 0.6 s
        x = a[i:i + w]
        db.append(10 * np.log10((x ** 2).mean() + 1e-12))
        x = x - x.mean()
        f = np.fft.rfft(x, 2 * w)
        r = np.fft.irfft(f * np.conj(f))[:w]
        c = np.cumsum(x ** 2)
        periodic.append(float((r[lags] / np.sqrt(c[w - 1 - lags] * (c[-1] - c[lags - 1]) + 1e-12)).max()))
    db, periodic = np.array(db), np.array(periodic)
    top = db.max()
    on = int(np.argmax(db > top - 40))
    for s in range(on, min(len(db) - 4, on + 6)):
        if (periodic[s:s + 4] > 0.75).all() and (db[s:s + 4] > top - 20).all():
            n = s
            while n < len(db) and periodic[n] > 0.6 and db[n] > top - 24:
                n += 1
            return (n - s) * 5
    return 0


def phone_count(ph):
    return len(re.sub(r'[^\wæɑɒɔəɚɛɜɪʊʌᵻðθŋʃʒʤʧɡɹ]', '', ph.replace('ˈ', '').replace('ˌ', '')))


def sound(path, pieces):
    """([what is wrong], numbers)."""
    try:
        a = ks.decode(path, SR).astype(np.float64)
    except Exception as e:
        return ['does not decode'], {'error': str(e)[:200]}
    if len(a) < SR // 10:
        return ['shorter than 0.1 s'], {'dur': len(a) / SR}
    hop = int(0.010 * SR)
    n = len(a) // hop
    rms = np.sqrt((a[:n * hop].reshape(n, hop) ** 2).mean(1))
    db = 20 * np.log10(rms + 1e-9)
    on = np.flatnonzero(db > db.max() - 45)
    said = ' '.join(ks.spoken(pieces))
    phones, stops = phone_count(said), len(re.findall(r'[.,;:!?]', said.rstrip('.!?,')))
    keep = db > db.max() - 35
    r = {'dur': len(a) / SR, 'phones': phones,
         'peak': float(20 * np.log10(np.abs(a).max() + 1e-12)),
         'clipped': int((np.abs(a) >= 0.999).sum()),
         'level': float(20 * np.log10(np.sqrt((rms[keep] ** 2).mean()) + 1e-12)),
         'lead_ms': int(on[0] * 10), 'trail_ms': int((n - 1 - on[-1]) * 10),
         'gap_ms': int(np.diff(on).max() * 10) if len(on) > 1 else 0,
         'first_db': float(20 * np.log10(np.abs(a[:int(0.002 * SR)]).max() + 1e-9)),
         'last_db': float(20 * np.log10(np.abs(a[-int(0.005 * SR):]).max() + 1e-9))}
    bad = []
    if r['dur'] < 0.2 + 0.035 * phones:
        bad.append('too short for its text (%.2f s)' % r['dur'])
    # a spelled word is built letter by letter: allow its gaps and each take
    takes = [p for p in pieces if not isinstance(p, str) and p[0] == 'one']
    spelled = sum(p[1] for p in pieces if not isinstance(p, str) and p[0] == 'gap') + 0.35 * len(takes)
    if r['dur'] > 0.9 + 0.13 * phones + 0.45 * stops + spelled:
        bad.append('too long for its text (%.2f s)' % r['dur'])
    if r['peak'] > -1.0 or r['clipped']:
        bad.append('clipping')
    if abs(r['level'] - ks.kw.LEVEL) > 3.0:
        bad.append('level %.1f dB' % r['level'])
    if r['lead_ms'] > 150 or r['trail_ms'] > 250:
        bad.append('long silence at an end (%d / %d ms)' % (r['lead_ms'], r['trail_ms']))
    if r['gap_ms'] > 1100:
        bad.append('long silence inside (%d ms)' % r['gap_ms'])
    if r['first_db'] > -30:
        bad.append('starts mid-sound')
    if r['last_db'] > -40 or r['trail_ms'] < 20:
        bad.append('ends mid-sound')
    speech = ks.spoken(pieces)
    first = next((c for c in speech[0] if c.isalpha() and c not in 'ˈˌ'), '')
    last_piece = pieces[-1]
    full = ks.decode(path, ks.kw.SR)
    if first in VOICELESS:
        r['stray_ms'] = stray_ms(full)
        if r['stray_ms'] >= 30:
            bad.append('voicing before its first sound (%d ms)' % r['stray_ms'])
    if (isinstance(last_piece, str) or last_piece[0] == 'one') and ks.ends_soft(speech[-1]):
        r['hiss_ms'] = int((len(full) - len(ks.drop_hiss(full))) * 1000 / ks.kw.SR)
        if r['hiss_ms'] > 60:
            bad.append('hiss after the last sound (%d ms)' % r['hiss_ms'])
    return bad, r


# ── Whisper ──────────────────────────────────────────────────────────
_whisper = _cmu = None


def transcribe(path, model=WHISPER):
    global _whisper
    if _whisper is None or _whisper[0] != model:
        from faster_whisper import WhisperModel
        _whisper = (model, WhisperModel(model, device='cpu', compute_type='int8', cpu_threads=os.cpu_count() or 4))
    # handed samples, not the path: it needs no particular PyAV
    segments, _ = _whisper[1].transcribe(ks.decode(path, 16000), language='en', beam_size=5, temperature=0.0,
                                         condition_on_previous_text=False, without_timestamps=True)
    return ' '.join(s.text.strip() for s in segments).strip()


def words_of(text):
    from num2words import num2words
    t = unicodedata.normalize('NFD', text)
    t = re.sub('[\u0300-\u036f]', '', t).lower()
    t = re.sub(r'\d+', lambda m: ' %s ' % num2words(int(m.group())), t)
    t = re.sub(r"[’']", '', t)
    return re.sub(r'[^a-z]+', ' ', t).split()


def expected_words(text):
    """What a listener should write down."""
    m = re.match(ks.SPELLED, text)
    if m:
        letters = ['apostrophe' if c == "'" else c for c in re.findall(r"[A-Za-z']", m.group(1))]
        if m.group(2) == 'resumé':
            letters.append('e')
        return words_of(' '.join(letters + [m.group(2)]))
    for pattern, _ in ks.HINTS:
        m = re.match(pattern, text)
        if m:
            return words_of(' '.join([m.group(1), ' '.join(m.group(2)), m.group(3)]))
    return words_of(text)


def sounds(words):
    """Every way the words could sound, as CMUdict phone strings."""
    global _cmu
    if _cmu is None:
        import cmudict
        _cmu = {}
        for w, p in cmudict.entries():
            _cmu.setdefault(w.replace("'", ''), set()).add(' '.join(x.rstrip('012') for x in p))
    out = {''}
    for w in words:
        ways = set(_cmu.get(w, ()))
        if len(w) <= 6 and w not in _cmu:      # "bl", "sh": said as letters
            spelled = {''}
            for c in w:
                spelled = {(s + ' ' + p).strip() for s in spelled for p in _cmu.get(c, {c})}
            ways = spelled
        ways = ways or {w}
        out = set(sorted({(s + ' ' + p).strip() for s in out for p in ways})[:256])
    return out


def agrees(text, heard):
    want, got = expected_words(text), words_of(heard)
    if ''.join(want) == ''.join(got):
        return True
    return bool(sounds(want) & sounds(got))


# ── Recogniser ───────────────────────────────────────────────────────
_rec = None
# This model writes a vowel and its r as one token ("car" is k ɑːɹ), so the two
# are one phone here; matched one by one, every such word "lost its r".
R_VOWELS = {'ɑ': ('ɑːɹ',), 'ɔ': ('ɔːɹ', 'oːɹ'), 'ɛ': ('ɛɹ',), 'ɪ': ('ɪɹ',), 'ʊ': ('ʊɹ',)}


def recogniser():
    global _rec
    if _rec is None:
        sys.path.insert(0, os.path.join(REPO, 'tools', 'kokoro-words'))
        kwc = load_module('kokoro_words_check', 'tools', 'kokoro-words', 'check.py')
        kwc.VOWELS.add('ɚ')
        rec = kwc.Espeak()
        rec.tokens = dict(rec.tokens, **{'ɚ': ['ɚ', 'ɜː'], 'ɔ': ['ɔː', 'ɔ', 'ɑː'], 'ə': ['ə', 'ɐ'],
                                         'ɑ': ['ɑː', 'ɑ', 'ɔ', 'ɔː'], 'ɪ': ['ɪ', 'ᵻ']})
        for spelled in R_VOWELS.values():
            rec.tokens[spelled[0]] = list(spelled)
            kwc.VOWELS.add(spelled[0])
        _rec = (kwc, rec)
    return _rec


def rec_phones(misaki):
    kwc, _ = recogniser()
    s = misaki
    for a, b in (('ˈ', ''), ('ˌ', ''), ('.', ''), ('ᵊ', 'ə'), ('ᵻ', 'ɪ'), ('T', 't'), ('ɾ', 't'),
                 ('ɜɹ', 'ɚ'), ('əɹ', 'ɚ'), (' ', '')):
        s = s.replace(a, b)
    ph, out, i = kwc.phones(s), [], 0
    while i < len(ph):
        if (ph[i] in R_VOWELS and ph[i + 1:i + 2] == ['ɹ']
                and not (ph[i + 2:i + 3] and ph[i + 2] in kwc.VOWELS)):
            out.append(R_VOWELS[ph[i]][0])
            i += 2
        else:
            out.append(ph[i])
            i += 1
    return out


def recognise(path, ph):
    """{'heard': phones, 'other': [margin, rival], 'vowel': [margin, rival]}"""
    kwc, rec = recogniser()
    lp = rec.logp(path)
    r = {'heard': rec.decode(lp)}
    want = rec_phones(ph)
    if len(want) > 1 and rec.spellings(want):
        for kind, (margin, label) in kwc.forced(rec, lp, want).items():
            r[kind] = [round(margin, 1), label]
    return r


# ── Vowels ───────────────────────────────────────────────────────────
def vowel_look(root, rows, work):
    """kokoro-words/check.py's vowel probe, trained on real words in this voice
    (rendered into --work once), on every word and syllable with one vowel.
    (how many, [(clip, text, the vowel meant, the vowel it names)]). A list to
    listen to; it does not fail the run."""
    import pickle
    kwc, rec = recogniser()
    kept = os.path.join(work, 'vowels.pkl')
    if os.path.exists(kept):
        with open(kept, 'rb') as f:
            real = pickle.load(f)
    else:
        print('rendering about 370 real words for the vowel probe (once per --work)', flush=True)
        real = kwc.real_words(os.path.join(work, 'real'), [rec])[0]
        with open(kept, 'wb') as f:
            pickle.dump(real, f)
    probe = kwc.fit(real)[1]
    n, other = 0, []
    for d, text, kind, slug in rows:
        if kind not in ('word', 'partner', 'syllable'):
            continue
        ph = rec_phones(ks.spoken(ks.plan(text, kind))[0])
        vowel = [p for p in ph if p in kwc.VOWELS]
        if len(vowel) != 1 or vowel[0] not in kwc.SYMBOL or len(ph) < 2 or not rec.spellings(ph):
            continue
        measured = kwc.measure(os.path.join(root, d, slug + '.mp3'), ph, [rec])
        named = probe.judge(measured[-1], vowel[0])[0]
        n += 1
        if named != vowel[0]:
            other.append(('%s/%s' % (d, slug), text, vowel[0], named))
    return n, other


# ── The run ──────────────────────────────────────────────────────────
def files_look(root, rows):
    want = {(d, slug + '.mp3') for d, _, _, slug in rows}
    bad = []
    for d, name in sorted(want):
        if not os.path.exists(os.path.join(root, d, name)):
            bad.append('%s/%s: a text in the manifest has no file' % (d, name))
    for d in ks.DIRS:
        for f in sorted(os.listdir(os.path.join(root, d))):
            if f != 'manifest.json' and (d, f) not in want:
                bad.append('%s/%s: a file no text has' % (d, f))
    return bad


class Cache:
    def __init__(self, work):
        self.path = os.path.join(work, 'heard.json')
        os.makedirs(work, exist_ok=True)
        self.d = json.load(open(self.path)) if os.path.exists(self.path) else {}
        self.new = 0

    def get(self, key, make):
        if key not in self.d:
            self.d[key] = make()
            self.new += 1
            if self.new % 50 == 0:
                self.save()
        return self.d[key]

    def save(self):
        with open(self.path + '.tmp', 'w') as f:
            json.dump(self.d, f, ensure_ascii=False)
        os.replace(self.path + '.tmp', self.path)


def look(path, text, kind, cache, asr=True, rec=True):
    """Everything about one clip: {'sound': [...], 'heard':..., 'flags': [...]}"""
    pieces = ks.plan(text, kind)
    h = sha(path)
    bad, numbers = sound(path, pieces)
    r = {'sha1': h, 'sound': bad, 'numbers': numbers, 'flags': []}
    if 'does not decode' in bad:
        return r
    if asr:
        r['heard'] = cache.get('%s %s' % (WHISPER, h), lambda: transcribe(path))
        if not agrees(text, r['heard']):
            r['flags'].append('whisper heard "%s"' % r['heard'])
    if rec and kind in ('word', 'partner', 'syllable'):
        ph = ' '.join(ks.spoken(pieces))
        x = cache.get('rec2 %s %s' % (h, ph), lambda: recognise(path, ph))
        r['rec'] = x
        if 'other' in x and x['other'][0] <= 0:
            r['flags'].append('recogniser prefers "%s" by %.1f (heard /%s/)' % (x['other'][1], -x['other'][0], x['heard']))
    return r


def run(root, rows, cache, asr=True, rec=True, show=True):
    out = {}
    one = ks.one_per_file(rows)
    for n, (d, text, kind, slug) in enumerate(one, 1):
        path = os.path.join(root, d, slug + '.mp3')
        if not os.path.exists(path):
            continue
        out['%s/%s' % (d, slug)] = dict(look(path, text, kind, cache, asr, rec), text=text, kind=kind)
        if show and n % 100 == 0:
            print('  %d/%d' % (n, len(one)), flush=True)
    cache.save()
    return out


def report(files, results, known, whole):
    for line in files:
        print('FILES ', line)
    broken = {k: r for k, r in results.items() if r['sound']}
    for k, r in sorted(broken.items()):
        print('SOUND  %s %r: %s' % (k, r['text'], '; '.join(r['sound'])))
    flagged = {k: r for k, r in results.items() if r['flags']}
    new = {k for k, r in flagged.items() if known.get(k, {}).get('sha1') != r['sha1']}
    for k, r in sorted(flagged.items(), key=lambda kv: (kv[0] not in new, -len(kv[1]['flags']), kv[0])):
        print('%s %s [%s] %r: %s' % ('NEW   ' if k in new else 'known ', k, r['kind'], r['text'], '; '.join(r['flags'])))
    two = sum(len(r['flags']) > 1 for r in flagged.values())
    print('\n%d clips; files: %d wrong; sound: %d wrong; disagreements: %d (both listeners: %d), %d of them new'
          % (len(results), len(files), len(broken), len(flagged), two, len(new)))
    return not (files or broken or new)


# ── Plants: wrong clips, built from the good ones ────────────────────
def plants(args):
    rows = ks.manifests(args.dir)
    by = {r[1]: r for r in rows}
    tmp = tempfile.mkdtemp(prefix='say-plants-')
    real = lambda t: os.path.join(args.dir, by[t][0], by[t][3] + '.mp3')

    def ffmpeg(src, dst, chain):
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-y', '-i', src, '-af', chain, '-ar', str(SR),
                        '-ac', '1', '-codec:a', 'libmp3lame', '-q:a', str(ks.Q), dst], check=True)

    def said(ph, kind):
        def make(src, dst):
            ks.kw.encode(ks.take(ph, kind, 'okay', ks.SPEED[kind], 0), dst, q=ks.Q)
        return make

    def copy_of(other):
        return lambda src, dst: shutil.copy(real(other), dst)

    def alone(text):      # no lead-in: the stray "uh"
        def make(src, dst):
            ph = ks.plan(text, by[text][2])[0]
            a, _ = ks.kw.synth(ph, ks.SPEED[by[text][2]], 0, ks.VOICE)
            ks.kw.encode(ks.kw.trim(a), dst, q=ks.Q)
        return make

    def hissing(text):    # the puff after the last sound left on
        def make(src, dst):
            keep = ks.drop_hiss
            ks.drop_hiss = lambda a: a
            try:
                ks.write(text, by[text][2], dst)
            finally:
                ks.drop_hiss = keep
        return make

    cut = lambda chain: (lambda src, dst: ffmpeg(src, dst, chain))
    wrong = [  # text, what is wrong, how to make the file
        ('hope', 'says "hop"', copy_of('hop')),
        ('cat', 'says "cut"', copy_of('cut')),
        ('The wind blew my hat off.', 'another sentence', copy_of('The plane took off at noon.')),
        ('Look at the blend, bl.', 'names other letters', copy_of('Look at the blend, br.')),
        ('tas', 'says "tis"', said('tˈɪs', 'syllable')),
        ('fantastic', 'cut off half way', cut('atrim=end=0.45')),
        ('Click Allow for the mic.', 'silent', cut('volume=0')),
        ('Read the word out loud.', 'clipped', cut('volume=30dB')),
        ('spell', 'silence before it', cut('adelay=900')),
        ('Put on your headphones.', 'quiet', cut('volume=-14dB')),
        ('Correct!', 'asked for alone', alone('Correct!')),
        ('of', 'the hiss left on', hissing('of')),
    ]
    right = ['cab', 'Then type it.', 'ex', 'brother']       # untouched: must pass
    missing = 'Then click it.'
    some = [by[t] for t, _, _ in wrong] + [by[t] for t in right] + [by[missing]]
    for d in ks.DIRS:
        os.makedirs(os.path.join(tmp, d))
    for text, _, make in wrong:
        make(real(text), os.path.join(tmp, by[text][0], by[text][3] + '.mp3'))
    for t in right:
        shutil.copy(real(t), os.path.join(tmp, by[t][0], by[t][3] + '.mp3'))
    shutil.copy(real('cab'), os.path.join(tmp, 'say', 'no-such-text.mp3'))

    cache = Cache(args.work)
    files = files_look(tmp, some)
    results = run(tmp, some, cache, not args.no_asr, not args.no_rec, show=False)
    caught, ok = 0, True
    for text, what, _ in wrong:
        r = results['%s/%s' % (by[text][0], by[text][3])]
        why = r['sound'] + r['flags']
        print('%s %-40r %-22s %s' % ('caught' if why else 'MISSED', text, what, '; '.join(why)))
        caught += bool(why)
        ok &= bool(why)
    for name, needle in (('missing file', 'has no file'), ('file with no text', 'no text has')):
        hit = [f for f in files if needle in f]
        print('%s %-40r %-22s %s' % ('caught' if hit else 'MISSED', name, '', '; '.join(hit)))
        caught += bool(hit)
        ok &= bool(hit)
    for t in right:
        r = results['%s/%s' % (by[t][0], by[t][3])]
        why = r['sound'] + r['flags']
        print('%s %-40r %-22s %s' % ('passed' if not why else 'FALSE ', t, '(untouched)', '; '.join(why)))
        ok &= not why
    print('\n%d of %d plants caught' % (caught, len(wrong) + 2))
    shutil.rmtree(tmp)
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.join(REPO, 'audio'))
    ap.add_argument('--work', default=os.path.join(tempfile.gettempdir(), 'kokoro-say-check'))
    ap.add_argument('--json')
    ap.add_argument('--no-asr', action='store_true')
    ap.add_argument('--no-rec', action='store_true')
    ap.add_argument('--accept', action='store_true')
    ap.add_argument('--plants', action='store_true')
    ap.add_argument('--vowels', action='store_true')
    ap.add_argument('texts', nargs='*')
    args = ap.parse_args()
    if args.plants:
        sys.exit(0 if plants(args) else 1)
    every = ks.manifests(args.dir)
    rows = [r for r in every if r[1] in args.texts] if args.texts else every
    if args.texts and not rows:
        sys.exit('not in a manifest: ' + ', '.join(map(repr, args.texts)))
    files = files_look(args.dir, every)
    results = run(args.dir, rows, Cache(args.work), not args.no_asr, not args.no_rec)
    known = json.load(open(DOUBTFUL, encoding='utf-8')) if os.path.exists(DOUBTFUL) else {}
    ok = report(files, results, known, not args.texts)
    if args.vowels:
        n, other = vowel_look(args.dir, ks.one_per_file(rows), args.work)
        for key, text, want, named in other:
            print('VOWEL  %s %r: meant /%s/, the probe names /%s/' % (key, text, want, named))
        print('%d one-vowel words and syllables: the probe names another vowel for %d' % (n, len(other)))
    if args.json:
        with open(args.json, 'w', encoding='utf-8') as f:
            json.dump({'files': files, 'clips': results}, f, ensure_ascii=False, indent=1)
    if args.accept:
        keep = {} if not args.texts else dict(known)
        for k, r in results.items():
            keep.pop(k, None)
            if r['flags']:
                keep[k] = {'sha1': r['sha1'], 'text': r['text'], 'flags': r['flags']}
        with open(DOUBTFUL, 'w', encoding='utf-8') as f:
            json.dump(dict(sorted(keep.items())), f, ensure_ascii=False, indent=1)
            f.write('\n')
        print('wrote %d entries to %s' % (len(keep), DOUBTFUL))
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
