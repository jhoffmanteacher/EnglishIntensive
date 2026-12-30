# Evidence that audio/words/<word>.mp3 says the word it is named for, measured
# on the finished mp3s. Nobody has to listen for it to run, and passing it is
# not the same as having been listened to.
#   python tools/kokoro-words/check.py                      (all 40 in audio/words)
#   python tools/kokoro-words/check.py --dir /tmp/w wat muv
#   python tools/kokoro-words/check.py --plants             (wrong clips it must catch)
# Options: --dir DIR, --work DIR (real-word clips and their measurements are
# kept there and reused; default a temp dir), --json FILE (every number).
#
# Four looks at each clip (README.md in this folder says what each is worth):
#   formants    F1-F3 and length of the vowel, against real words in this voice
#   probe       a vowel classifier on a speech model's inner features, trained
#               on the same real words
#   recognisers two phoneme CTC models as they come: what they hear, and whether
#               the word beats every one-sound-off reading of it
#   sanity      length, peak, silence, a final consonant that is there, and
#               nothing stray before the first sound or after the last
import os, sys, json, argparse, subprocess, tempfile, itertools, pickle, hashlib, collections, inspect, glob
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True      # no __pycache__ left in the repo
import build
import numpy as np

SR = 22050

# ── Real words, by spelling, in the same voice ───────────────────────
# vowel class -> the misaki symbol Kokoro's own G2P must give it
SYMBOL = {'æ': 'æ', 'ɛ': 'ɛ', 'ɪ': 'ɪ', 'ɑ': 'ɑ', 'ʌ': 'ʌ',
          'ʊ': 'ʊ', 'u': 'u', 'oʊ': 'O', 'i': 'i', 'eɪ': 'A'}
SHORT = ['æ', 'ɛ', 'ɪ', 'ɑ', 'ʌ']
REFS = {
    'æ': '''cab lab tab jab dab nab gab pad bad sad had mad lad dad pat bat sat
            hat rat fat mat cat gas has jazz pan ban tan can ran man van ham jam
            ram bam yam map cap tap nap zap lap gap sap rap bag tag rag wag lag
            sag gag laugh half tax wax sax pack back sack pal yap have''',
    'ɛ': '''bed red led fed wed shed pet bet get set let net met wet vet jet yet
            pen ten men den hen yen hem gem them beg leg peg keg web step pep
            yep rep yes mess less chef deaf yell bell pebble deb neck deck''',
    'ɪ': '''bit sit hit fit pit kit lit wit bid did hid kid lid rid pip sip tip
            rip lip dip zip hip big dig pig wig rig fig pin bin tin win sin him
            dim rim gym six mix fix if live give whip quit fizz pick sick''',
    'ɑ': '''hot pot dot got lot not rot cot jot pop top mop hop cop bop sob job
            rob mob rod nod sod god pod cod tom mom bomb on don con john ron
            yacht watch lock sock rock dock shot shop chop wad fox box ox''',
    'ʌ': '''cup pup up but cut hut nut rut bud mud dud cud bug hug mug rug tug
            dug jug sun bun run fun gun pun nun sum gum hum rum bum yum tub rub
            sub cub hub buzz fuzz love dove shove luck duck puff cuff tux lux''',
    'ʊ': '''good hood wood book look took cook foot put push pull full bull
            could would should nook rook hook soot wool''',
    'u': '''move food mood rude dude boot root hoot zoo soon moon noon tune boom
            room doom loop soup hoop booze lose luke suit who've''',
    'oʊ': '''comb home dome foam roam bone phone tone loan zone cone hope rope
             soap code road load vote boat coat note goat woke loaf those
             nose''',
    'i': '''keep beep deep peep weed bead seed feed need leave beam team seem
            mean bean seen teen feet beat seat heat yeast peas bees''',
    'eɪ': '''cake bake make take lake wake save wave cave gave same came name
             tape cape date late gate fade made raid rain main lane safe''',
}
REF_SETTINGS = [('okay', 0.80, 0), ('word', 0.80, 0), ('okay', 0.75, 0),
                ('word', 0.85, 0), ('okay', 0.85, 0)]

# ── Phones ───────────────────────────────────────────────────────────
FROM_MISAKI = {'O': 'oʊ', 'A': 'eɪ', 'I': 'aɪ', 'W': 'aʊ', 'Y': 'ɔɪ'}
VOWELS = set(SYMBOL) | {'ə', 'ɔ', 'ɜ', 'ᵻ', 'aɪ', 'aʊ', 'ɔɪ'}
# Near swaps: voicing pairs, m/n, v/f/b, th/f, s/z, and the glides.
NEAR = {'p': ['b'], 'b': ['p', 'v', 'd'], 't': ['d', 'p', 'k'], 'd': ['t', 'b', 'ɡ'],
        'k': ['ɡ', 't'], 'ɡ': ['k', 'd'], 'f': ['v', 'θ', 'p'], 'v': ['f', 'b', 'w'],
        's': ['z', 'θ', 'ʃ'], 'z': ['s', 'ʒ'], 'm': ['n'], 'n': ['m', 'ŋ'],
        'h': ['f'], 'j': ['ʤ'], 'ʤ': ['ʧ', 'j'], 'w': ['ɹ', 'v'], 'ɹ': ['w', 'l'],
        'l': ['ɹ', 'w']}
STOP_AFTER = {'n': ['d', 't'], 'm': ['b', 'p']}


def phones(misaki):
    return [FROM_MISAKI.get(c, c) for c in misaki if c not in 'ˈˌ.']


def vowel_at(ph):
    return next(i for i, p in enumerate(ph) if p in VOWELS)


def competitors(ph):
    """[(label, phones)] - every reading one step away from ph."""
    out, v = [], vowel_at(ph)
    for x in SYMBOL:
        if x != ph[v]:
            out.append(('vowel ' + x, ph[:v] + [x] + ph[v + 1:]))
    for i, p in enumerate(ph):
        if i == v:
            continue
        for q in NEAR.get(p, []):
            out.append(('%s for %s' % (q, p), ph[:i] + [q] + ph[i + 1:]))
    for q in STOP_AFTER.get(ph[-1], []):     # "ren" heard as "rend"
        out.append(('%s added after' % q, ph + [q]))
    out.append(('no first sound', ph[1:]))
    out.append(('no last sound', ph[:-1]))
    out.append(('vowel added before', ['ə'] + ph))
    out.append(('vowel added after', ph + ['ə']))
    return out


# ── Audio ────────────────────────────────────────────────────────────
def load(path, sr=SR):
    r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', path, '-f', 'f32le',
                        '-ac', '1', '-ar', str(sr), '-'], capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())
    return np.frombuffer(r.stdout, '<f4').astype(np.float64)


# ── Recognisers ──────────────────────────────────────────────────────
class Recogniser:
    """A phoneme CTC model: log-probabilities per 20 ms frame."""

    PAD = 0.5   # s of faint noise each side; both models do worse on a bare clip

    def prepare(self, path):
        a = load(path, 16000)
        n = int(self.PAD * 16000)
        a = np.concatenate([np.zeros(n), a, np.zeros(n)])
        a = a + np.random.default_rng(0).normal(0, 1e-3, len(a))
        return ((a - a.mean()) / np.sqrt(a.var() + 1e-7)).astype(np.float32)

    def logp(self, path):
        z = self.logits(self.prepare(path))
        z = z - z.max(1, keepdims=True)
        return z - np.log(np.exp(z).sum(1, keepdims=True))

    def decode(self, lp):
        out, prev = [], None
        for i in lp.argmax(1):
            if i != prev and i != self.blank and self.inv[i] not in (' ', '|', '<s>', '</s>', '<unk>', '[UNK]'):
                out.append(self.inv[i])
            prev = i
        return ' '.join(out)

    def spellings(self, ph):
        """The token sequences that count as this phone sequence."""
        opts = [[self.vocab[t] for t in self.tokens.get(p, [p]) if t in self.vocab] for p in ph]
        if not all(opts):
            return []
        return [list(s) for s in itertools.product(*opts)]

    def score(self, lp, cands):
        """CTC log-likelihood of each phone sequence: the best of its spellings."""
        import torch
        seqs, owner = [], []
        for k, ph in enumerate(cands):
            for s in self.spellings(ph):
                seqs.append(s)
                owner.append(k)
        T = len(lp)
        x = torch.from_numpy(np.ascontiguousarray(lp)).float()[:, None, :].expand(T, len(seqs), lp.shape[1])
        loss = torch.nn.functional.ctc_loss(
            x, torch.tensor([t for s in seqs for t in s]),
            torch.full((len(seqs),), T), torch.tensor([len(s) for s in seqs]),
            blank=self.blank, reduction='none').numpy()
        best = np.full(len(cands), -np.inf)
        for k, l, s in zip(owner, loss, seqs):
            best[k] = max(best[k], -l)
        return best

    def align(self, lp, ph):
        """Viterbi alignment: the clip time (s) each phone first appears."""
        best = None
        for seq in self.spellings(ph):
            ext = [self.blank]
            for t in seq:
                ext += [t, self.blank]
            S, T = len(ext), len(lp)
            d = np.full((T, S), -np.inf)
            back = np.zeros((T, S), int)
            d[0, 0], d[0, 1] = lp[0, ext[0]], lp[0, ext[1]]
            for t in range(1, T):
                for s in range(S):
                    opts = [s]
                    if s:
                        opts.append(s - 1)
                    if s > 1 and ext[s] != self.blank and ext[s] != ext[s - 2]:
                        opts.append(s - 2)
                    j = max(opts, key=lambda o: d[t - 1, o])
                    d[t, s] = d[t - 1, j] + lp[t, ext[s]]
                    back[t, s] = j
            s = S - 1 if d[T - 1, S - 1] >= d[T - 1, S - 2] else S - 2
            score = d[T - 1, s]
            path = [s]
            for t in range(T - 1, 0, -1):
                s = back[t, s]
                path.append(s)
            path = path[::-1]
            times = [path.index(2 * i + 1) * 0.02 - self.PAD for i in range(len(seq))]
            if best is None or score > best[0]:
                best = (score, times)
        return best[1]


class Espeak(Recogniser):
    name = 'facebook/wav2vec2-lv-60-espeak-cv-ft'
    tokens = {'ɑ': ['ɑː', 'ɑ', 'ɔ', 'ɔː'], 'ʌ': ['ʌ', 'ɐ'], 'u': ['uː', 'u'],
              'i': ['iː', 'i'], 'ɹ': ['ɹ', 'r'], 'ʤ': ['dʒ'], 'ʧ': ['tʃ']}

    def __init__(self):
        import torch
        from transformers import Wav2Vec2ForCTC
        from huggingface_hub import hf_hub_download
        self.model = Wav2Vec2ForCTC.from_pretrained(self.name).eval()
        with open(hf_hub_download(self.name, 'vocab.json')) as f:
            self.vocab = json.load(f)
        self.inv = {i: t for t, i in self.vocab.items()}
        self.blank = self.vocab['<pad>']

    LAYER = 6   # the inner layer the vowel probe reads

    def logits(self, x):
        import torch
        with torch.no_grad():
            o = self.model(torch.from_numpy(x)[None], output_hidden_states=True)
        self.hidden = o.hidden_states[self.LAYER][0].numpy()
        return o.logits[0].numpy().astype(np.float64)


class Speako(Recogniser):
    """The model the site's own Sound check scores with (phoneme-check.js).
    TIMIT phones, so /ʌ/ and /ə/ are one token."""
    name = 'robg/speako-phoneme-recognizer'
    tokens = {'ʌ': ['ə'], 'ɡ': ['g']}

    def __init__(self):
        import onnxruntime
        from huggingface_hub import hf_hub_download
        pinned = 'ad0f63cd58fc1bb1e9c261a3b4135997a31c2e58'     # as phoneme-check.js
        self.session = onnxruntime.InferenceSession(
            hf_hub_download(self.name, 'onnx/model_quantized.onnx', revision=pinned),
            providers=['CPUExecutionProvider'])
        with open(hf_hub_download(self.name, 'vocab.json', revision=pinned)) as f:
            self.vocab = json.load(f)
        self.inv = {i: t for t, i in self.vocab.items()}
        self.inv.update({i: '?' for i in range(44) if i not in self.inv})
        self.blank = self.vocab['[PAD]']

    def logits(self, x):
        return self.session.run(None, {'input_values': x[None]})[0][0].astype(np.float64)


def forced(rec, lp, ph):
    """Forced choice, the vowel and everything else apart:
    {'vowel': (margin, rival), 'other': (margin, rival)}. A margin is the
    log-likelihood of the word over that rival; negative means the rival
    explains the audio better."""
    mine = rec.spellings(ph)
    cs = [(l, p) for l, p in competitors(ph)
          if rec.spellings(p) and rec.spellings(p)[0] not in mine]
    s = rec.score(lp, [ph] + [p for _, p in cs])
    out = {}
    for kind in ('vowel', 'other'):
        ks = [k for k, (l, _) in enumerate(cs)
              if (l.startswith('vowel ') and l != 'vowel added before'
                  and l != 'vowel added after') == (kind == 'vowel')]
        k = max(ks, key=lambda k: s[1 + k])
        out[kind] = (float(s[0] - s[1 + k]), cs[k][0])
    return out


# ── Vowel formants ───────────────────────────────────────────────────
def bark(f):
    return 26.81 * f / (1960 + f) - 0.53


def tracks(a):
    """Every 5 ms: time, voiced?, dB of the 10 ms around it."""
    import parselmouth
    snd = parselmouth.Sound(a, SR)
    pitch = snd.to_pitch(time_step=0.005, pitch_floor=100, pitch_ceiling=500)
    hop, win = int(0.005 * SR), int(0.010 * SR)
    n = len(a) // hop
    pad = np.pad(a, (win // 2, win))
    db = np.array([10 * np.log10(np.mean(pad[i * hop:i * hop + win] ** 2) + 1e-12) for i in range(n)])
    t = np.arange(n) * hop / SR
    voiced = np.interp(t, pitch.xs(), (pitch.selected_array['frequency'] > 0).astype(float),
                       left=0, right=0) > 0.5
    return t, voiced, db


def formants(a, times, v):
    """F1, F2, F3 (Hz) at 25, 50 and 75 % of the vowel, and the vowel's span.
    The alignment says which stretch is the vowel; frames that are not voiced
    and loud are dropped."""
    import parselmouth
    t, voiced, db = tracks(a)
    start = times[v] - 0.01
    end = times[v + 1] - 0.03 if v + 1 < len(times) else len(a) / SR - 0.08
    inside = (t >= start) & (t <= max(end, start + 0.05)) & voiced
    if inside.sum() < 6:
        inside = (t >= start) & (t <= start + 0.10)
    inside &= db > db[inside].max() - 12
    s, e = t[inside].min(), t[inside].max()
    f = parselmouth.Sound(a, SR).to_formant_burg(time_step=0.005, max_number_of_formants=5,
                                                  maximum_formant=5500)
    out = []
    for frac in (0.25, 0.5, 0.75):
        at = s + frac * (e - s)
        for k in (1, 2, 3):
            vals = [f.get_value_at_time(k, at + d) for d in (-0.01, -0.005, 0, 0.005, 0.01)]
            vals = [x for x in vals if x == x]
            out.append(float(np.median(vals)) if vals else float('nan'))
    return out, (float(s), float(e))


# Which neighbours shift F1/F2 alike.
ONSET = {'p': 'lab', 'b': 'lab', 'f': 'lab', 'v': 'lab', 'm': 'm', 't': 'alv', 'd': 'alv',
         's': 'alv', 'z': 'alv', 'n': 'n', 'k': 'vel', 'ɡ': 'vel', 'w': 'w', 'ɹ': 'r',
         'l': 'l', 'h': 'h', 'j': 'pal', 'ʤ': 'pal', 'ʧ': 'pal', 'ʃ': 'pal'}
CODA = {'p': 'lab', 'b': 'lab', 'f': 'lab', 'v': 'lab', 'm': 'm', 't': 'alv', 'd': 'alv',
        's': 'alv', 'z': 'alv', 'n': 'n', 'k': 'vel', 'ɡ': 'vel', 'ŋ': 'vel', 'l': 'l'}


def context(ph):
    v = vowel_at(ph)
    return (ONSET.get(ph[0], 'none') if v else 'none',
            CODA.get(ph[v + 1], 'none') if v + 1 < len(ph) else 'none')


def features(hz, span):
    """What the formant model sees: nine formants in Bark and the vowel's length."""
    return np.append(bark(np.array(hz)), 3 * np.log(max(span[1] - span[0], 0.02)))


class VowelModel:
    """F1-F3 (Bark) and length = vowel + what the sound before does + what the sound after
    does, fitted to the real words. So "gan" is compared with what each vowel
    would look like between /ɡ/ and /n/, not with an average vowel."""

    def __init__(self, rows):   # rows: (vowel, context, features)
        rows = [r for r in rows if not np.isnan(r[2]).any()]
        self.classes = list(SYMBOL)
        self.on = sorted({r[1][0] for r in rows})
        self.cd = sorted({r[1][1] for r in rows})
        X = np.array([self.design(v, c) for v, c, _ in rows])
        Y = np.array([y for _, _, y in rows])
        pen = np.diag([0.0] * len(self.classes) + [1.0] * (len(self.on) + len(self.cd)))
        self.B = np.linalg.solve(X.T @ X + pen, X.T @ Y)
        R = Y - X @ self.B
        C = R.T @ R / max(1, len(rows) - len(self.classes) - 6)
        self.P = np.linalg.inv(0.85 * C + 0.15 * np.diag(np.diag(C)))

    def design(self, v, c):
        return ([float(v == k) for k in self.classes] + [float(c[0] == k) for k in self.on] +
                [float(c[1] == k) for k in self.cd])

    def judge(self, ctx, y, want):
        """(nearest vowel, margin). Margin is the log-likelihood of the wanted
        vowel over the best other one: negative means another fits better."""
        d = {}
        for v in self.classes:
            r = y - np.array(self.design(v, ctx)) @ self.B
            d[v] = float(r @ self.P @ r) if not np.isnan(r).any() else float('inf')
        near = min(d, key=d.get)
        other = min(x for k, x in d.items() if k != want)
        return near, (other - d[want]) / 2


class Probe:
    """Ridge classifier from a speech model's inner features (averaged over the
    vowel) to the ten vowels, trained on the real words. It reads what the
    model has worked out about the sound, not its English spelling-out of it."""

    def __init__(self, rows):   # rows: (vowel, vector)
        X = np.stack([x for _, x in rows]).astype(np.float64)
        self.mu, self.sd = X.mean(0), X.std(0) + 1e-6
        self.Z = (X - self.mu) / self.sd
        T = np.eye(len(SYMBOL))[[list(SYMBOL).index(v) for v, _ in rows]]
        self.mean = T.mean(0)
        self.A = np.linalg.solve(self.Z @ self.Z.T + 30 * np.eye(len(X)), T - self.mean)

    def judge(self, x, want):
        """(vowel, margin): margin is the wanted vowel's score (0 to 1 or so)
        minus the best other one."""
        y = ((x - self.mu) / self.sd) @ self.Z.T @ self.A + self.mean
        i = list(SYMBOL).index(want)
        return list(SYMBOL)[int(y.argmax())], float(y[i] - np.delete(y, i).max())


# ── Sanity ───────────────────────────────────────────────────────────
def sanity(a, ph, times):
    from scipy.signal import butter, sosfiltfilt
    t, voiced, db = tracks(a)
    # above 1 kHz a closure is silent even when the voice carries on under it
    hi = tracks(sosfiltfilt(butter(4, 1000, 'highpass', fs=SR, output='sos'), a))[2]
    top = db.max()
    on = np.flatnonzero(db > top - 45)
    v = vowel_at(ph)
    r = {'dur': len(a) / SR,
         'peak': 20 * np.log10(np.abs(a).max() + 1e-12),
         'clipped': int((np.abs(a) >= 0.999).sum()),
         'lead_ms': int(on[0] * 5), 'trail_ms': int((len(db) - 1 - on[-1]) * 5),
         'vowel_at_ms': int(times[v] * 1000)}
    bad = []
    if r['dur'] >= 1.6:
        bad.append('too long')
    if r['dur'] < 0.45:
        bad.append('very short')
    if r['peak'] > -1.0 or r['clipped']:
        bad.append('clipping')
    if r['lead_ms'] > 100 or r['trail_ms'] > 150:
        bad.append('long silence')
    if r['trail_ms'] < 20:
        bad.append('ends abruptly')
    # The final consonant: something after the vowel, and for a stop a closure
    # followed by a release.
    last = on[-1]
    after = np.flatnonzero((t >= times[v + 1] - 0.04) & (t <= t[last]))
    final = ph[-1]
    if final == 's' and ph[-2] == 'k':
        final = 'k s'
    r['final_db'] = float(db[after].max() - top) if len(after) else -99.0
    if r['final_db'] < -35:
        bad.append('final sound weak')
    if final in ('p', 'b', 't', 'd', 'k', 'ɡ'):
        # closure and release = the biggest rise, above 1 kHz, from a point
        # after the vowel's first 60 ms to a later one
        lo = int(np.searchsorted(t, times[v] + 0.06))
        rises = [(hi[k + 1:last + 1].max() - hi[k], k) for k in range(lo, last - 2)]
        rise, k = max(rises) if rises else (0.0, last - 1)
        burst = k + 1 + int(np.argmax(hi[k + 1:last + 1]))
        r['release_db'] = float(hi[burst] - hi.max())
        r['release_rise'] = float(rise)
        r['tail_voiced_ms'] = int((voiced[burst:] & (db[burst:] > top - 20)).sum() * 5)
        if r['release_db'] < -35 or r['release_rise'] < 8:
            bad.append('no clear release')
        if r['tail_voiced_ms'] > 90:
            bad.append('extra vowel after the last sound')
    # Stray sound before the first consonant. The vowel of a clean CVC starts
    # well inside 0.22 s; the lone-word glitch pushes it past that. Before a
    # voiceless consonant there should be no voice at all.
    if r['vowel_at_ms'] > 220:
        bad.append('vowel starts late (stray sound first?)')
    if ph[0] in ('p', 't', 'k', 's', 'f', 'h'):
        early = voiced & (db > top - 25) & (t < times[v] - 0.04)
        r['voice_before_ms'] = int(early.sum() * 5)
        if r['voice_before_ms'] > 45:
            bad.append('voice before the first sound')
    r['bad'] = bad
    return r


# ── Putting it together ──────────────────────────────────────────────
def measure(path, ph, recs):
    a = load(path)
    lps = [r.logp(path) for r in recs]
    hidden = recs[0].hidden
    times = recs[0].align(lps[0], ph)
    hz, span = formants(a, times, vowel_at(ph))
    i = int((span[0] + recs[0].PAD) / 0.02)
    j = max(int((span[1] + recs[0].PAD) / 0.02) + 1, i + 1)
    return a, lps, times, hz, span, hidden[i:j].mean(0)


def real_words(work, recs):
    """Render and measure the real words: ([rows], [words Kokoro reads with
    another vowel, or with a sound a recogniser cannot spell])."""
    g2p = build.pipe().g2p
    rows, skipped = [], []
    os.makedirs(work, exist_ok=True)
    n = 0
    for vowel, words in REFS.items():
        for word in words.split():
            ps = g2p(word)[0]
            ph = phones(ps)
            if (SYMBOL[vowel] not in ps or len(ph) < 2 or
                    sum(p in VOWELS for p in ph) != 1 or
                    not all(r.spellings(ph) for r in recs)):
                skipped.append('%s %s' % (word, ps))
                continue
            n += 1
            carrier, speed, seed = REF_SETTINGS[n % len(REF_SETTINGS)]
            path = os.path.join(work, '%s-%s-%d-%d.mp3' % (word.replace("'", ''), carrier, speed * 100, seed))
            if not os.path.exists(path):
                try:
                    build.encode(build.render(ps, carrier, speed, seed, 'af_heart'), path)
                except ValueError:
                    skipped.append(word + ' (no pause)')
                    continue
            a, lps, times, hz, span, hidden = measure(path, ph, recs)
            fc = [forced(r, lp, ph) for r, lp in zip(recs, lps)] if vowel in SHORT else None
            rows.append({'word': word, 'vowel': vowel, 'ph': ph, 'y': features(hz, span),
                         'hidden': hidden, 'forced': fc})
    return rows, skipped


def fit(rows):
    return (VowelModel([(r['vowel'], context(r['ph']), r['y']) for r in rows]),
            Probe([(r['vowel'], r['hidden']) for r in rows]))


def controls_report(rows):
    """How often each look is right about real words, so a complaint about a
    made-up one can be weighed. Formants and probe are judged on words left
    out of their training (four folds)."""
    folds = [fit([x for j, x in enumerate(rows) if j % 4 != f]) for f in range(4)]
    out = {'formants': {v: [0, 0] for v in SYMBOL}, 'probe': {v: [0, 0] for v in SYMBOL}}
    for i, r in enumerate(rows):
        model, probe = folds[i % 4]
        for name, near in (('formants', model.judge(context(r['ph']), r['y'], r['vowel'])[0]),
                           ('probe', probe.judge(r['hidden'], r['vowel'])[0])):
            out[name][r['vowel']][0] += near == r['vowel']
            out[name][r['vowel']][1] += 1
    for k in (0, 1):
        for kind in ('vowel', 'other'):
            tally = {v: [0, 0] for v in SHORT}
            rivals = collections.Counter()
            for r in rows:
                if r['vowel'] not in SHORT:
                    continue
                margin, label = r['forced'][k][kind]
                tally[r['vowel']][0] += margin > 0
                tally[r['vowel']][1] += 1
                if margin <= 0:
                    rivals[r['vowel'] + ': ' + label] += 1
            out['%s%d' % (kind, k)] = {'right': tally, 'rivals': dict(rivals)}
    return out


def total(t):
    return '%d/%d' % (sum(a for a, _ in t.values()), sum(b for _, b in t.values()))


def by_vowel(t):
    return ' '.join('%s %d/%d' % (v, a, b) for v, (a, b) in t.items())


def print_controls(c, recs):
    print('\nControls: real words, same voice, same pipeline')
    for name in ('formants', 'probe'):
        print('  %-8s names the vowel (of ten; word held out): %s   %s' % (name, total(c[name]), by_vowel(c[name])))
    for k, rec in enumerate(recs):
        for kind, what in (('vowel', 'word beats every other vowel'), ('other', 'word beats every other change')):
            t = c['%s%d' % (kind, k)]
            print('  %-8s %s: %s   %s' % (rec.name.split('/')[0][:8], what, total(t['right']), by_vowel(t['right'])))


def check_clip(path, ph, recs, fitted, controls):
    model, probe = fitted
    a, lps, times, hz, span, hidden = measure(path, ph, recs)
    want = ph[vowel_at(ph)]
    near, margin = model.judge(context(ph), features(hz, span), want)
    pv, pm = probe.judge(hidden, want)
    r = {'hz': [round(x) if x == x else None for x in hz], 'vowel_ms': round(1000 * (span[1] - span[0])),
         'formants': [near, round(margin, 1)], 'probe': [pv, round(pm, 2)], 'rec': []}
    for k, (rec, lp) in enumerate(zip(recs, lps)):
        x = forced(rec, lp, ph)
        x = {kind: [round(m, 1), label] for kind, (m, label) in x.items()}
        # how many real words with this vowel the model mistakes the same way
        for kind, v in x.items():
            t = controls['%s%d' % (kind, k)]
            v.append('%d/%d' % (t['rivals'].get(want + ': ' + v[1], 0), t['right'][want][1]))
        x['decode'] = rec.decode(lp)
        r['rec'].append(x)
    r['sanity'] = sanity(a, ph, times)
    flags, notes = [], []
    if pv != want:
        flags.append('probe says ' + pv)
    if near != want:
        flags.append('formants say ' + near)
    if all(x['other'][0] <= 0 for x in r['rec']):
        flags.append('both recognisers prefer a change (%s / %s)' % tuple(x['other'][1] for x in r['rec']))
    for rec, x in zip(recs, r['rec']):
        for kind in ('vowel', 'other'):
            if x[kind][0] <= 0:
                notes.append('%s: %s %.1f (real words: %s)' % (rec.name.split('/')[0][:8], x[kind][1], x[kind][0], x[kind][2]))
    r['flags'] = flags + r['sanity']['bad']
    r['notes'] = notes
    return r


def line(word, ph, r):
    s = r['sanity']
    rec = ' | '.join('[%s] vowel %+.1f other %+.1f' % (x['decode'], x['vowel'][0], x['other'][0]) for x in r['rec'])
    return '%-4s %-5s %.2fs probe %-2s %+.2f formants %-2s %+6.1f | %s | %s%s' % (
        word, ''.join(ph), s['dur'], r['probe'][0], r['probe'][1], r['formants'][0], r['formants'][1], rec,
        'FLAG: ' + '; '.join(r['flags']) if r['flags'] else 'ok',
        '  (notes: %s)' % '; '.join(r['notes']) if r['notes'] else '')


# Wrong sounds under the right name, asked for exactly as the right one is.
# The last three pairs are the ones the recognisers are bad at with this voice.
PLANTS = [('wat', 'wˈɑt'), ('gud', 'ɡˈʊd'), ('muv', 'mˈuv'), ('com', 'kˈOm'), ('ted', 'tˈɪd'),
          ('sab', 'sˈæp'), ('yed', 'jˈid'),
          ('wat', 'wˈʌt'), ('sem', 'sˈæm'), ('sud', 'sˈɑd')]


def bad_clips(work, words):
    """(label, word, path): the wrong sounds, then two broken clips for the
    sanity checks - a final stop cut off, and the lone-word glitch."""
    for n, (word, wrong) in enumerate(PLANTS):
        if words and word not in words:
            continue
        path = os.path.join(work, 'plant-%d-%s.mp3' % (n, word))
        carrier, speed, seed = build.SETTINGS.get(word, build.DEFAULT)
        try:
            take = build.render(wrong, carrier, speed, seed, 'af_heart')
        except ValueError:      # no pause after that lead-in for these sounds
            take = build.render(wrong, *build.DEFAULT, 'af_heart')
        build.encode(take, path)
        yield 'said as ' + wrong, word, path
    if not words:
        good = build.render(build.PHONEMES['wat'], *build.SETTINGS.get('wat', build.DEFAULT), 'af_heart')
        db, h = build.frames_db(good, build.SR)
        quiet = np.flatnonzero(db < db.max() - 30)     # the closure before /t/
        path = os.path.join(work, 'plant-wat-cut.mp3')
        build.encode(good[:(quiet[quiet > 10][0] + 2) * h], path)
        yield 'its t cut off', 'wat', path
        path = os.path.join(work, 'plant-sab-alone.mp3')
        build.encode(build.trim(build.synth(build.PHONEMES['sab'] + '.', 0.8, 0, 'af_heart')[0]), path)
        yield 'asked for alone', 'sab', path


def setup(work):
    """Recognisers, the real words measured (kept in --work) and the two vowel
    models fitted to them."""
    import warnings
    warnings.filterwarnings('ignore')
    import torch
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    recs = [Espeak(), Speako()]
    stamp = hashlib.sha1(''.join(
        [inspect.getsource(f) for f in (build.synth, build.trim, build.cut_at_pause, build.render,
                                        build.level, build.encode, Recogniser, Espeak, Speako,
                                        competitors, forced, measure, tracks, formants,
                                        features, real_words)] +
        [repr((build.CARRIERS, REFS, REF_SETTINGS, NEAR, STOP_AFTER))]).encode()).hexdigest()
    cache = os.path.join(work, 'real.pkl')
    os.makedirs(work, exist_ok=True)
    try:
        with open(cache, 'rb') as f:
            kept = pickle.load(f)
        assert kept[0] == stamp
        rows, skipped = kept[1:]
    except (OSError, AssertionError, EOFError):
        for f in glob.glob(os.path.join(work, 'real', '*.mp3')):
            os.remove(f)
        rows, skipped = real_words(os.path.join(work, 'real'), recs)
        with open(cache, 'wb') as f:
            pickle.dump((stamp, rows, skipped), f)
    return recs, rows, skipped, fit(rows), controls_report(rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dir', default=os.path.join(build.REPO, 'audio', 'words'))
    ap.add_argument('--work', default=None)
    ap.add_argument('--json', default=None)
    ap.add_argument('--plants', action='store_true')
    ap.add_argument('words', nargs='*')
    args = ap.parse_args()
    work = args.work or tempfile.mkdtemp(prefix='kokoro-words-')
    recs, rows, skipped, fitted, controls = setup(work)
    out = {'controls': controls, 'real_words': len(rows), 'skipped': skipped, 'words': {}}
    if args.plants:
        print('Plants: broken clips under a right name. Every line must say FLAG.')
        missed = 0
        for label, word, path in bad_clips(work, args.words):
            ph = phones(build.PHONEMES[word])
            r = check_clip(path, ph, recs, fitted, controls)
            missed += not r['flags']
            out['words'][word + ' ' + label] = r
            print('[%s %s] %s' % (word, label, line(word, ph, r)), flush=True)
        print('\n%d plants missed' % missed)
    else:
        for word in args.words or build.WORDS:
            ph = phones(build.PHONEMES[word])
            r = check_clip(os.path.join(args.dir, word + '.mp3'), ph, recs, fitted, controls)
            out['words'][word] = r
            print(line(word, ph, r), flush=True)
        flagged = [w for w, r in out['words'].items() if r['flags']]
        missed = len(flagged)
        print('\n%d/%d pass; flagged: %s' % (len(out['words']) - missed, len(out['words']),
                                            ' '.join(flagged) or 'none'))
    print_controls(controls, recs)
    if args.json:
        with open(args.json, 'w') as f:
            json.dump(out, f, ensure_ascii=False, indent=1, default=float)
    return 1 if missed else 0


if __name__ == '__main__':
    sys.exit(main())
