# Builds the clips for everything the site says except the word meanings and
# the made-up words: audio/say/<slug>.mp3 and audio/parts/<slug>.mp3, one per
# text in the two manifests that collect.cjs writes. Kokoro, voice af_heart.
# Build-time only; the clips are committed. README.md in this folder.
#
#   python tools/kokoro-say/build.py                every clip, then prune
#   python tools/kokoro-say/build.py --missing      only texts with no file, then prune
#   python tools/kokoro-say/build.py "Some text."   just these (text as in the manifest)
#   python tools/kokoro-say/build.py --phonemes ... print what Kokoro is handed, no audio
# Options: --jobs N (default 4), --out DIR (default audio/ under the repo root),
# --dump FILE (words, syllables and sentences with their phonemes; needs the
# cmudict package; no audio).
#
# Trimming, levelling and mp3 encoding are tools/kokoro-words/build.py's.
import os, sys, re, json, argparse, subprocess, importlib.util
os.environ.setdefault('HF_HUB_DISABLE_XET', '1')
import warnings; warnings.filterwarnings('ignore')
import unicodedata
import numpy as np

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, '..', '..'))
_spec = importlib.util.spec_from_file_location(
    'kokoro_words', os.path.join(REPO, 'tools', 'kokoro-words', 'build.py'))
kw = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kw)

VOICE = 'af_heart'
Q = 4                      # libmp3lame -q:a (VBR); the word clips use 2
DIRS = ('say', 'parts')


def clip_slug(text):
    """The slug rule; game-core.js Core.clipSlug and collect.cjs agree."""
    nfd = unicodedata.normalize('NFD', text)
    bare = re.sub('[\u0300-\u036f]', '', nfd)
    slug = re.sub(r'[^a-z0-9]+', '-', bare.lower()).strip('-')
    return slug if bare == nfd else slug + '-accent'


# ── Pronunciations ───────────────────────────────────────────────────
# misaki's American symbols. A = day, I = my, O = go, W = now, Y = boy,
# ʤ = jam, ʧ = chip.
#
# Single words. Anything not here is misaki's own reading (with a primary
# stress put on it, since a word said alone carries one). Every entry is a
# homograph the lists have taught one way, or a reading that was wrong.
PRON = {
    # Homographs: the sense the list teaches, from its sentence where it has one.
    'live': 'lˈɪv',          # "Fish live in water." (misaki alone: the adjective, "lyve")
    'wind': 'wˈɪnd',         # "The wind blew my hat off."
    'does': 'dˈʌz',          # "How much does it cost?"
    'minute': 'mˈɪnət',      # "The bus leaves in a minute."
    'resume': 'ɹəzˈum',      # "We will resume the game after lunch."
    'resumé': 'ɹˈɛzəmˌA',    # "She emailed her resumé for the job." (misaki: "ri-zoo-MAY")
    'house': 'hˈWs',         # the noun
    'convoy': 'kˈɑnvˌY',     # the noun
    'decoy': 'dˈikˌY',       # "a wooden duck decoy", the noun
    # Wrong or unclear from misaki.
    'catch': 'kˈæʧ',         # misaki: "ketch"; it sits beside "cash" in Match it
    'disgust': 'dɪsɡˈʌst',   # misaki: "diskust"; its syllables are dis·gust
    'disgusted': 'dɪsɡˈʌstᵻd',
    'the': 'ðˈʌ',            # a red word said alone: "thuh", with a full vowel
    'attic': 'ˈætɪk',        # a released t (misaki flaps it, "addick"); at·tic
    'mule': 'mjˈuəl',        # "mew-ul": without it no listener found the l
}

# The syllables of the dotted words, each said as a syllable in full: a
# stressed vowel, short in a closed syllable, never a schwa or a letter name.
# The word each comes from is in the comment.
SYL = {
    'am': 'ˈæm',      # ex·am
    'an': 'ˈæn',      # an·tic
    'at': 'ˈæt',      # at·tic
    'bin': 'bˈɪn',    # bob·bin
    'bob': 'bˈɑb',    # bob·bin
    'cab': 'kˈæb',    # cab·in
    'can': 'kˈæn',    # vol·can·ic
    'cap': 'kˈæp',    # hub·cap
    'com': 'kˈɑm',    # com·ic
    'cot': 'kˈɑt',    # mas·cot
    'dex': 'dˈɛks',   # in·dex
    'dis': 'dˈɪs',    # dis·gust·ed
    'ed': 'ˈɪd',      # dis·gust·ed: the ending says /id/, as the Endings rule teaches
    'ex': 'ˈɛks',     # ex·am (in the word it says "igz")
    'fab': 'fˈæb',    # fab·ric
    'fan': 'fˈæn',    # fan·tas·tic
    'fin': 'fˈɪn',    # muf·fin
    'fit': 'fˈɪt',    # un·fit
    'gob': 'ɡˈɑb',    # gob·lin
    'gos': 'ɡˈɑs',    # gos·sip
    'gust': 'ɡˈʌst',  # dis·gust·ed
    'hab': 'hˈæb',    # hab·it, in·hab·it
    'hec': 'hˈɛk',    # hec·tic
    'hib': 'hˈɪb',    # in·hib·it
    'hub': 'hˈʌb',    # hub·cap
    'i': 'ˈɪ',        # max·i·mum, min·i·mum (short i, not the letter's name)
    'ic': 'ˈɪk',      # pan·ic, com·ic
    'in': 'ˈɪn',      # cab·in, in·dex, rob·in
    'it': 'ˈɪt',      # hab·it
    'kin': 'kˈɪn',    # nap·kin
    'lic': 'lˈɪk',    # pub·lic
    'lin': 'lˈɪn',    # gob·lin
    'lit': 'lˈɪt',    # sun·lit
    'mag': 'mˈæɡ',    # mag·net·ic
    'mas': 'mˈæs',    # mas·cot
    'max': 'mˈæks',   # max·i·mum
    'min': 'mˈɪn',    # min·i·mum
    'mit': 'mˈɪt',    # sub·mit
    'muf': 'mˈʌf',    # muf·fin
    'mum': 'mˈʌm',    # max·i·mum
    'nap': 'nˈæp',    # nap·kin
    'net': 'nˈɛt',    # mag·net·ic
    'nic': 'nˈɪk',    # pic·nic
    'on': 'ˈɑn',      # on·set
    'pan': 'pˈæn',    # pan·ic
    'pic': 'pˈɪk',    # pic·nic
    'pub': 'pˈʌb',    # pub·lic
    'ric': 'ɹˈɪk',    # fab·ric
    'rob': 'ɹˈɑb',    # rob·in
    'set': 'sˈɛt',    # on·set
    'sip': 'sˈɪp',    # gos·sip
    'sub': 'sˈʌb',    # sub·mit
    'sun': 'sˈʌn',    # sun·lit
    'tas': 'tˈæs',    # fan·tas·tic
    'tic': 'tˈɪk',    # an·tic
    'til': 'tˈɪl',    # un·til
    'tim': 'tˈɪm',    # vic·tim
    'un': 'ˈʌn',      # un·til
    'up': 'ˈʌp',      # up·set
    'vic': 'vˈɪk',    # vic·tim
    'vol': 'vˈɑl',    # vol·can·ic
}

# Letter names, for the hint lines, the spelled-out words and the directions.
LETTERS = dict(zip('abcdefghijklmnopqrstuvwxyz', (
    'ˈA bˈi sˈi dˈi ˈi ˈɛf ʤˈi ˈAʧ ˈI ʤˈA kˈA ˈɛl ˈɛm ˈɛn ˈO pˈi kjˈu ˈɑɹ ˈɛs '
    'tˈi jˈu vˈi dˈʌbᵊljˌu ˈɛks wˈI zˈi').split()))
LETTERS['é'] = LETTERS['e']
LETTERS["'"] = 'əpˈɑstɹəfˌi'


def mark(word, ph):
    """misaki's way of being told how to say a word: [word](/phonemes/)."""
    return '[%s](/%s/)' % (word, ph)


def names(letters, gap=', '):
    return gap.join(mark(c.upper() if c.isalpha() else 'apostrophe', LETTERS[c.lower()]) for c in letters)


def group(letters):
    """Letters said as one group: "S H"."""
    return names(letters, ' ')


# Words said a set way wherever they turn up in running text.
IN_TEXT = {'resumé': PRON['resumé']}

# Directions that misaki would read wrongly, by their exact text. A list means
# pieces: text to synthesise, ('ph', NAME) for a sound clip from audio/ph.
SAY_AS = {
    # Said plainly, the t of "worked" melts into the t of "together" and only
    # "work together" is heard. The aspiration mark gives it a release of its own.
    'They worked together to hoist the flag.': 'They %s together to hoist the flag.' % mark('worked', 'wˈɜɹktʰ'),
    '-ed is always spelled ed, even when it sounds like /t/.': [
        '%s is always spelled %s, even when it sounds like:' % (group('ed'), group('ed')), ('ph', 'T')],
    'Both say /oy/.': 'Both say %s.' % mark('oy', 'ˈY'),
    "Don't drop a sound: st, not s.": "Don't drop a sound: %s, not %s." % (group('st'), group('s')),
    'Listen for both sounds at the end: soft, not sof.':
        'Listen for both sounds at the end: soft, not %s.' % mark('sof', 'sˈɔf'),
    'Two letters, one sound. Put sh, ch, th, wh or ck in one box.':
        'Two letters, one sound. Put %s, %s, %s, %s or %s in one box.' % tuple(map(group, ('sh', 'ch', 'th', 'wh', 'ck'))),
    'Two vowels, one sound. ai in the middle, ay at the end.':
        'Two vowels, one sound. %s in the middle, %s at the end.' % (group('ai'), group('ay')),
    'er, ir and ur sound the same. Learn which one a word uses.':
        '%s, %s and %s sound the same. Learn which one a word uses.' % (group('er'), group('ir'), group('ur')),
    'oi before a consonant: coin.': '%s before a consonant: coin.' % group('oi'),
    'oy at the end, or before a vowel: enjoy, royal.': '%s at the end, or before a vowel: enjoy, royal.' % group('oy'),
    'Long words have parts: fan·tas·tic.': 'Long words have parts: %s, %s, %s.' % (
        mark('fan', SYL['fan']), mark('tas', SYL['tas']), mark('tic', SYL['tic'])),
    'Read long words one part at a time: fan·tas·tic.': 'Read long words one part at a time: %s, %s, %s.' % (
        mark('fan', SYL['fan']), mark('tas', SYL['tas']), mark('tic', SYL['tic'])),
    'Only words you read right count.': 'Only words you %s right count.' % mark('read', 'ɹˈid'),
}

# The hint lines (game-core.js diagnosisMessage) name letters.
HINTS = [
    (r'^(Look at the blend, )(\w+)(\.)$', ', '),
    (r'^(Check the vowel, )(\w+)(\.)$', ', '),
    (r'^(You dropped a sound, )(\w+)(\.)$', ', '),
    (r'^(You added an ending, )(\w+)(\.)$', ', '),
    (r'^(Listen to the )(\w+)( sound\.)$', ' '),
    (r'^(The )(\w+)( sound is the key\.)$', ' '),
]
# The cards' spelled-out miss (Core.spellOut): "s. a. i. d. said". Each letter
# is its own take, with a short gap. Said in one run they came out linked, with
# an "s" or "z" creeping in between ("M, A, S, N, Y"); Whisper small.en read
# 3 of 23 sampled lines back that way, and 23 of 23 said one by one.
SPELLED = r"^((?:[A-Za-z']\. )+)(\S+)$"
LETTER_SPEED, LETTER_GAP, WORD_GAP = 0.72, 0.08, 0.28


# ── How each clip is asked for: (carrier, speed, seed) ───────────────
# EVERY clip is said after one of kokoro-words' lead-ins and cut back out at
# the pause. Handed a bare text, this voice starts it with a stray "uh": on a
# word, and on a short phrase or a whole sentence too ("uh-Correct!", 0.1 s of
# it at speed 0.72). The phoneme recogniser does not hear it; check.py looks
# for it in the sound. Don't lengthen the pause with an ellipsis
# ("okay. …"): that brought the "uh" back on 11 of 187 words.
# Words, partner words and syllables are said at about 0.8. Sentences, coach
# lines and directions are slower, 0.72: the site's owner asked for that.
# "stop." is this tool's own, tried last: before an /f/ the others run straight
# into the word's hiss and leave no pause at all.
LEAD_INS = dict(kw.CARRIERS, stop='stˈɑp. ')
MIN_PAUSE = 8              # 10 ms frames; shorter is a closure inside a word
# Some long lines at 0.72 leave a shorter pause after every lead-in. They get a
# second round: the search starts at the lead-in's own full stop, so the /k/ of
# "okay" is out of it either way.
SHORT_PAUSE = 5
SPEED = {'word': 0.8, 'partner': 0.8, 'syllable': 0.8, 'sentence': 0.72, 'coach': 0.72, 'directions': 0.72}
ALONE = ('word', 'partner', 'syllable')     # said with a full stop of their own
CARRIER = 'okay'
# A line that another clip follows must not sound finished. It is said with a
# word after it, and that word is cut off at the comma: said with a comma and
# nothing after it, "is" still dropped into the creak of a sentence's end.
UNFINISHED = {'The word is': 'bˈɔl'}
# Texts that needed another take, each with what was wrong with the default.
# check.py's Whisper and phoneme recogniser are the judges (README.md): each
# entry is the first of a fixed series of other takes that neither disagreed
# with. A clip with no entry that passes neither is in doubtful.json. The two
# folders are apart because "net" is a word and also a syllable.
SETTINGS = {
    # BEGIN say
    'Spell the base word. Then add the ending.': ('word', 0.72, 0),   # default: the cut took the /s/ of "Spell"
    'bend': ('okay', 0.85, 0),   # default: Whisper heard "Band."
    'bouquet': ('word', 0.85, 1),   # default: Whisper heard "Okay."
    'camped': ('okay', 0.85, 0),   # default: Whisper heard "Campt."
    'comet': ('okay', 0.85, 0),   # default: Whisper heard "Comment!"
    'cool': ('now', 0.8, 1),   # default: recogniser preferred "no last sound" by 1.1
    'cub': ('say', 0.8, 0),   # default: Whisper heard "Cobb."
    'elf': ('say', 0.8, 0),   # default: Whisper heard "health."
    'employ': ('okay', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.8
    'fable': ('okay', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.3
    'fed': ('now', 0.8, 1),   # default: Whisper heard "FAD."
    'fool': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by 1.1
    'glad': ('now', 0.85, 0),   # default: Whisper heard "GLAAD"
    'gobble': ('now', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.3
    'grew': ('say', 0.8, 0),   # default: Whisper heard "Gru."
    'grin': ('okay', 0.85, 0),   # default: recogniser preferred "d added after" by 1.0
    'gum': ('okay', 0.85, 0),   # default: recogniser preferred "d for ɡ" by 1.3
    'have': ('okay', 0.85, 0),   # default: Whisper heard "Haves."
    'hen': ('now', 0.85, 0),   # default: Whisper heard "hand."
    'hop': ('okay', 0.85, 0),   # default: recogniser preferred "b for p" by 0.6
    'idea': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by 0.3
    'indent': ('okay', 0.85, 0),   # default: Whisper heard "in Dant."
    'index': ('say', 0.8, 0),   # default: Whisper heard "in DAX."
    'know': ('word', 0.8, 0),   # default: Whisper heard "now."
    'local': ('now', 0.85, 0),   # default: recogniser preferred "no last sound" by 1.0
    'loyal': ('now', 0.85, 0),   # default: recogniser preferred "no first sound" by 0.2
    'lump': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by 1.4
    'math': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by -0.0
    'mill': ('okay', 0.85, 0),   # default: Whisper heard "mail."
    'month': ('say', 0.8, 0),   # default: Whisper heard "months."
    'moth': ('say', 0.8, 0),   # default: Whisper heard "Moss."
    'mush': ('okay', 0.85, 0),   # default: Whisper heard "MASH."
    'neck': ('now', 0.85, 0),   # default: Whisper heard "Knack."
    'net': ('now', 0.85, 0),   # default: Whisper heard "NAT."
    'path': ('say', 0.8, 0),   # default: Whisper heard "Pass."
    'perk': ('next', 0.8, 0),   # default: Whisper heard "Park."
    'plump': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by 1.4
    'pop': ('okay', 0.85, 0),   # default: recogniser preferred "b for p" by 0.0
    'ribbon': ('say', 0.8, 0),   # default: recogniser preferred "d added after" by 0.3
    'set': ('word', 0.8, 0),   # default: Whisper heard "Sat."
    'sew': ('okay', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.7
    'shed': ('now', 0.8, 1),   # default: Whisper heard "Shad."
    'shoe': ('next', 0.8, 0),   # default: recogniser preferred "no last sound" by 1.1
    'shut': ('word', 0.8, 0),   # default: Whisper heard "Shot."
    'snip': ('okay', 0.85, 0),   # default: Whisper heard "Snap."
    'sock': ('say', 0.8, 0),   # default: Whisper heard "SOC."
    'soy': ('okay', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.8
    'sped': ('now', 0.85, 0),   # default: Whisper heard "Spad."
    'sure': ('word', 0.85, 1),   # default: recogniser preferred "no last sound" by 3.0
    'tub': ('okay', 0.85, 0),   # default: Whisper heard "Tab."
    'vet': ('now', 0.85, 0),   # default: Whisper heard "VAT."
    'view': ('now', 0.8, 1),   # default: recogniser preferred "no last sound" by 3.3
    'wolf': ('word', 0.8, 0),   # default: recogniser preferred "θ for f" by 0.8
    'wore': ('say', 0.8, 0),   # default: recogniser preferred "no last sound" by 1.5
    'yell': ('okay', 0.85, 0),   # default: recogniser preferred "no last sound" by 0.0
    'stay': ('word', 0.8, 0),   # default: the vowel probe heard /ɛ/
    'think': ('okay', 0.85, 0),   # default: the vowel probe heard /eɪ/
    # The doubtful words, re-taken from about 45 takes or more each, judged by
    # Whisper, the phoneme recogniser and the vowel probe together.
    'attic': ('say', 0.75, 0),
    'bran': ('word', 0.85, 2),   # the default had a /d/ release after the n: "brand"
    'goal': ('say', 0.75, 1),
    'gull': ('word', 0.85, 1),   # the others: Whisper heard "go"
    'kilt': ('okay', 0.9, 0),    # the one speed at which Whisper heard "kilt"
    'mule': ('now', 0.75, 1),
    'peck': ('now', 0.85, 0),
    'sank': ('next', 0.75, 0),
    'sect': ('now', 0.8, 1),
    'tin': ('now', 0.85, 1),
    'toll': ('say', 0.75, 2),
    # END say
}
PART_SETTINGS = {
    # BEGIN parts
    'dex': ('now', 0.85, 0),   # default: Whisper heard "Dax."
    'i': ('now', 0.8, 0),   # default: the vowel probe heard /iː/, Whisper "Yes."
    'in': ('okay', 0.85, 0),   # default: Whisper heard "end."
    'lin': ('okay', 0.85, 0),   # default: Whisper heard "Lind."
    'mit': ('now', 0.8, 1),   # default: Whisper heard "met."
    'net': ('now', 0.85, 0),   # default: Whisper heard "NAT."
    'pub': ('say', 0.8, 0),   # default: Whisper heard "PABE"
    'set': ('word', 0.8, 0),   # default: Whisper heard "Sat."
    'un': ('now', 0.85, 2),   # default: Whisper heard "on"
    'up': ('say', 0.75, 1),   # default: recogniser preferred "no first sound" by 4.2
    # END parts
}


def setting(text, kind):
    table = PART_SETTINGS if kind == 'syllable' else SETTINGS
    return table.get(text, (CARRIER, SPEED[kind], 0))


# ── Text to phonemes ─────────────────────────────────────────────────
VOWELS = 'AIOWYaæɑɒɔəɚɛɜɪiʊuʌᵻᵊ'


def stressed(ph):
    """A word said alone carries a primary stress."""
    if 'ˈ' in ph:
        return ph
    if 'ˌ' in ph:
        return ph.replace('ˌ', 'ˈ', 1)
    i = next((i for i, c in enumerate(ph) if c in VOWELS), 0)
    return ph[:i] + 'ˈ' + ph[i:]


_g2p = None


def g2p(text):
    global _g2p
    if _g2p is None:
        from kokoro import KPipeline
        _g2p = KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M', model=False).g2p
    ph = _g2p(text)[0].strip()
    if not ph or '❓' in ph:
        raise ValueError('no phonemes for %r: %r' % (text, ph))
    # misaki drops the stop after a [word](/.../) mark, and without it the
    # voice does not close the sentence
    last = text.rstrip()[-1]
    if last in '.!?' and ph[-1] not in '.!?':
        ph += last
    return ph


def word_phonemes(word):
    # "Mr.": the dot is the abbreviation's, not a stop
    return PRON[word] if word in PRON else stressed(g2p(word).rstrip('.'))


def in_text(text):
    for w, ph in IN_TEXT.items():
        text = re.sub(r'(?<![\w\[])%s(?![\w\]])' % w, mark(w, ph), text)
    return text


def plan(text, kind):
    """What to synthesise: a list of pieces. A phoneme string (said at the
    kind's pace), ('one', phonemes, speed) said alone as a word is,
    ('gap', seconds) or ('ph', NAME)."""
    if kind == 'syllable':
        if text not in SYL:
            raise KeyError('a syllable with no entry in SYL: %r' % text)
        return [SYL[text]]
    if kind in ('word', 'partner'):
        return [word_phonemes(text)]
    if kind == 'coach':
        for pattern, gap in HINTS:
            m = re.match(pattern, text)
            if m:
                return [g2p(m.group(1) + names(m.group(2), gap) + m.group(3))]
        m = re.match(SPELLED, text)
        if m:
            letters = re.findall(r"[A-Za-z']", m.group(1))
            word = m.group(2)
            if word == 'resumé':          # Core.spellOut drops the é: say all six
                letters.append('é')
            pieces = []
            for c in letters:
                pieces += [('one', stressed(LETTERS[c.lower()]), LETTER_SPEED), ('gap', LETTER_GAP)]
            pieces[-1] = ('gap', WORD_GAP)
            return pieces + [('one', word_phonemes(word), SPEED['word'])]
    say = SAY_AS.get(text, text)
    pieces = say if isinstance(say, list) else [say]
    return [p if isinstance(p, tuple) else g2p(in_text(p)) for p in pieces]


def spoken(pieces):
    """The phoneme strings alone."""
    return [p if isinstance(p, str) else p[1] for p in pieces
            if isinstance(p, str) or p[0] == 'one']


def shown(pieces):
    return ' + '.join(p if isinstance(p, str) else p[1] if p[0] == 'one' else 'audio/ph/%s.mp3' % p[1]
                      for p in pieces if isinstance(p, str) or p[0] != 'gap')


# ── Audio ────────────────────────────────────────────────────────────
def decode(path, sr=kw.SR):
    r = subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-i', path, '-f', 'f32le',
                        '-ac', '1', '-ar', str(sr), '-'], capture_output=True)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())
    return np.frombuffer(r.stdout, '<f4').astype(np.float32)


def said_after(carrier, ph, speed, seed, end, min_pause=MIN_PAUSE):
    """kokoro-words' render, but the cut is only looked for from the lead-in's
    own full stop on, and only in a real pause. Its 0.45 s window reaches back
    into "okay", whose /k/ is a silence too, and a cut there leaves "kay" on the
    front of the clip."""
    lead_in = LEAD_INS[carrier]
    a, dur = kw.synth(lead_in + ph + end, speed, seed, VOICE)
    # pred_dur is in 25 ms units, with one extra token at each end
    est = dur[:1 + len(lead_in)].sum() * 0.025
    stop = dur[:1 + min(i for i, c in enumerate(lead_in) if c in '.:')].sum() * 0.025
    skip = max(0, int((stop - 0.08) * kw.SR))
    db, _ = kw.frames_db(a, kw.SR)
    run = longest = 0
    for quiet in db[skip * 100 // kw.SR:int((est + 0.12) * 100) + 1] <= db.max() - kw.PAUSE:
        run = run + 1 if quiet else 0
        longest = max(longest, run)
    if longest < min_pause:
        raise ValueError('no pause after the lead-in')
    return kw.trim(kw.cut_at_pause(a[skip:], est - skip / kw.SR))


def followed_by(carrier, ph, speed, seed, follow):
    """ph said on the way to another word, which is then cut off at the comma."""
    lead_in = LEAD_INS[carrier]
    a, dur = kw.synth(lead_in + ph + ', ' + follow + '.', speed, seed, VOICE)
    stop = dur[:1 + min(i for i, c in enumerate(lead_in) if c in '.:')].sum() * 0.025
    skip = max(0, int((stop - 0.08) * kw.SR))
    start = dur[:1 + len(lead_in)].sum() * 0.025
    comma = int(dur[:1 + len(lead_in) + len(ph) + 2].sum() * 0.025 * 100)     # 10 ms frames
    db, h = kw.frames_db(a, kw.SR)
    best, run = (0, 0), 0
    for i in range(max(0, comma - 30), min(len(db), comma + 25)):
        run = run + 1 if db[i] <= db.max() - kw.PAUSE else 0
        if run > best[0]:
            best = (run, i)
    if best[0] < 3:
        raise ValueError('no pause before the following word')
    end = (best[1] - best[0] + 1) * h + int(0.030 * kw.SR)     # keep the fade of the last sound
    return kw.trim(kw.cut_at_pause(a[skip:end], start - skip / kw.SR))


# Last sounds with no hiss of their own: vowels, nasals, l, r and the two weak
# voiced fricatives (misaki's symbols). See drop_hiss().
SOFT_ENDS = set('AIOWYiuæɑɔəɛɜɪʊʌᵊmnŋlɹvð')


def drop_hiss(a):
    """This voice often ends with a puff of hiss after the last sound ("water"
    comes out "waterz", "of" with an s on it). Where a clip ends on a sound that
    cannot hiss (SOFT_ENDS), cut in the dip before a burst that is nearly all
    above 4 kHz and has no voice after it. Ported from
    tools/kokoro-meanings/build.py, where it was written for the word meanings."""
    from scipy.signal import butter, sosfiltfilt
    all_db, h = kw.frames_db(a, kw.SR)
    high_db = kw.frames_db(sosfiltfilt(butter(6, 4000, 'highpass', fs=kw.SR, output='sos'), a), kw.SR)[0]
    top, n = all_db.max(), len(all_db)
    hiss = (high_db > all_db - 3) & (all_db > top - 35)
    # (the meanings' floor is top - 30; here a faint low tail after the puff
    # then counted as voice and saved the whole puff, on the syllable "i")
    voice = (high_db < all_db - 10) & (all_db > top - 25)
    for i in range(max(8, n - 45), n - 2):      # the last 0.45 s
        if hiss[i:i + 3].all() and not voice[i:].any():
            cut = (i - 8 + int(np.argmin(all_db[i - 8:i]))) * h
            out = a[:cut].copy()
            fade = int(0.015 * kw.SR)
            out[-fade:] *= np.linspace(1, 0, fade, dtype=out.dtype)
            return np.concatenate([out, np.zeros(int(0.050 * kw.SR), out.dtype)])
    return a


def ends_soft(ph):
    return ph.rstrip(' .?!,:;…”"')[-1:] in SOFT_ENDS


def take(ph, kind, carrier, speed, seed, follow=None):
    """One stretch of speech, trimmed, at 24 kHz, its hiss cut."""
    if kind in ALONE:
        end = '.'
    elif ph[-1] in '.!?,:;…':
        end = ''
    else:
        end = ','          # more is coming
    # Now and then the lead-in runs into the first sound and there is no
    # pause to cut at; then the next lead-in is tried, in this fixed order.
    order = [carrier] + [c for c in LEAD_INS if c != carrier]
    for min_pause in (MIN_PAUSE, SHORT_PAUSE):
        for c in order:
            try:
                a = (followed_by(c, ph, speed, seed, follow) if follow
                     else said_after(c, ph, speed, seed, end, min_pause))
                return drop_hiss(a) if ends_soft(ph) else a
            except ValueError as e:
                err = e
    raise err


_steady = False


def steady():
    """A rebuild on the same machine must give the same take: one thread (the
    sums come out differently with more), and one throwaway line first, because
    a process's first one differs too."""
    global _steady
    if not _steady:
        import torch
        torch.set_num_threads(1)
        kw.synth('hˈI.', 1.0, 0, VOICE)
        _steady = True


def render(text, kind, how=None):
    steady()
    carrier, speed, seed = (how or setting(text, kind))[:3]
    parts = []
    for p in plan(text, kind):
        if isinstance(p, str):
            parts.append(take(p, kind, carrier, speed, seed, UNFINISHED.get(text)))
        elif p[0] == 'one':
            parts.append(take(p[1], 'word', carrier, p[2], seed))
        elif p[0] == 'gap':
            parts.append(np.zeros(int(p[1] * kw.SR), np.float32))
        else:
            clip = kw.trim(decode(os.path.join(REPO, 'audio', 'ph', p[1] + '.mp3')))
            # the pieces are joined at one level before the whole is levelled
            parts = [np.concatenate(parts) * 10 ** (kw.level(np.concatenate(parts)) / 20),
                     np.zeros(int(0.12 * kw.SR), np.float32), clip.astype(np.float32)]
    return np.concatenate(parts)


def write(text, kind, path, how=None):
    a = render(text, kind, how)
    tmp = path + '.tmp.mp3'
    kw.encode(a, tmp, q=Q)
    os.replace(tmp, path)


# ── Command line ─────────────────────────────────────────────────────
def manifests(root=os.path.join(REPO, 'audio')):
    """[(dir, text, kind, slug)], the slugs checked against the rule."""
    out = []
    for d in DIRS:
        with open(os.path.join(root, d, 'manifest.json'), encoding='utf-8') as f:
            for text, v in json.load(f)['texts'].items():
                if v['slug'] != clip_slug(text):
                    sys.exit('the slug rules disagree on %r: %s and %s' % (text, v['slug'], clip_slug(text)))
                out.append((d, text, v['kind'], v['slug']))
    return out


def one_per_file(rows):
    seen, out = set(), []
    for r in rows:
        if (r[0], r[3]) not in seen:
            seen.add((r[0], r[3]))
            out.append(r)
    return out


def prune(rows, out):
    want = {(d, slug + '.mp3') for d, _, _, slug in rows}
    for d in DIRS:
        for f in sorted(os.listdir(os.path.join(out, d))):
            if f.endswith('.mp3') and (d, f) not in want:
                os.remove(os.path.join(out, d, f))
                print('removed %s/%s (no text has it)' % (d, f))


def _job(job):
    d, text, kind, slug, out = job
    try:
        write(text, kind, os.path.join(out, d, slug + '.mp3'))
        return None
    except Exception as e:
        return '%s/%s  %r: %s: %s' % (d, slug, text, type(e).__name__, e)


def build(rows, out, jobs):
    for d in DIRS:
        os.makedirs(os.path.join(out, d), exist_ok=True)
    work = [(d, t, k, s, out) for d, t, k, s in rows]
    bad = []
    if jobs > 1 and len(work) > 8:
        import multiprocessing
        with multiprocessing.get_context('spawn').Pool(jobs) as pool:
            for n, err in enumerate(pool.imap_unordered(_job, work, chunksize=4), 1):
                if err:
                    bad.append(err)
                if n % 100 == 0:
                    print('%d/%d' % (n, len(work)), flush=True)
    else:
        for w in work:
            err = _job(w)
            if err:
                bad.append(err)
    for e in bad:
        print('FAILED', e)
    print('%d clips built, %d failed' % (len(work) - len(bad), len(bad)))
    return not bad


def dump(rows, path):
    """Every word, syllable and sentence with what Kokoro is handed."""
    import cmudict
    cmu = cmudict.dict()
    arpa = dict(AA='ɑ', AE='æ', AH='ʌ', AO='ɔ', AW='W', AY='I', B='b', CH='ʧ', D='d', DH='ð', EH='ɛ', ER='ɜɹ',
                EY='A', F='f', G='ɡ', HH='h', IH='ɪ', IY='i', JH='ʤ', K='k', L='l', M='m', N='n', NG='ŋ',
                OW='O', OY='Y', P='p', R='ɹ', S='s', SH='ʃ', T='t', TH='θ', UH='ʊ', UW='u', V='v', W='w',
                Y='j', Z='z', ZH='ʒ')

    def from_cmu(p):
        return ''.join({'AH0': 'ə', 'ER0': 'əɹ'}.get(s, arpa[s.rstrip('012')]) for s in p)

    def loose(s):
        # stress, length and the unstressed-vowel spellings are not a disagreement
        for a, b in (('ˈ', ''), ('ˌ', ''), ('ᵊ', 'ə'), ('ɾ', 't'), ('T', 't'), ('ᵻ', 'ə'), ('ɜɹ', 'əɹ'),
                     ('ʌ', 'ə'), ('ɔ', 'ɑ'), ('ɪ', 'ə'), ('i', 'ə'), (' ', '')):
            s = s.replace(a, b)
        return s

    def cmu_note(word, ph):
        ways = [from_cmu(p) for p in cmu.get(word.lower(), []) or cmu.get(word.lower().strip('.'), [])]
        if not ways:
            return 'not in CMUdict'
        if any(loose(w) == loose(ph) for w in ways):
            return ''
        return 'CMUdict has ' + ' / '.join(dict.fromkeys(ways))

    lines = ['text\tphonemes handed to Kokoro (misaki American symbols)\tnote', '']
    for kind, title in (('word', 'WORDS'), ('partner', 'MATCH IT PARTNER WORDS'), ('syllable', 'SYLLABLES'),
                        ('sentence', 'SENTENCES')):
        lines.append('== %s ==' % title)
        for d, text, k, slug in sorted(rows, key=lambda r: r[1].lower()):
            if k != kind:
                continue
            ph = shown(plan(text, k))
            notes = []
            if k in ('word', 'partner'):
                if text in PRON:
                    had = g2p(text).rstrip('.')
                    notes.append('set in PRON' + ('' if stressed(had) != ph else ' (misaki agrees; pinned)'))
                    if stressed(had) != ph:
                        notes.append('misaki had ' + had)
                c = cmu_note(text, ph)
                if c:
                    notes.append(c)
            elif k == 'syllable':
                notes.append('set in SYL')
            else:
                if any(w in text for w in IN_TEXT):
                    notes.append('set in IN_TEXT')
            lines.append('%s\t%s\t%s' % (text, ph, '; '.join(notes)))
        lines.append('')
    with open(path, 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines))
    print('wrote', path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(REPO, 'audio'))
    ap.add_argument('--jobs', type=int, default=4)
    ap.add_argument('--missing', action='store_true')
    ap.add_argument('--phonemes', action='store_true')
    ap.add_argument('--dump')
    ap.add_argument('texts', nargs='*')
    args = ap.parse_args()
    every = manifests()
    rows = every
    if args.texts:
        known = {r[1] for r in every}
        unknown = [t for t in args.texts if t not in known]
        if unknown:
            sys.exit('not in a manifest (run collect.cjs first?): ' + ', '.join(map(repr, unknown)))
        rows = [r for r in every if r[1] in args.texts]
    if args.dump:
        return dump(rows, args.dump)
    if args.phonemes:
        for d, text, kind, slug in rows:
            print('%s/%s\t%r\t%s' % (d, slug, text, shown(plan(text, kind))))
        return
    rows = one_per_file(rows)
    if args.missing:
        rows = [r for r in rows if not os.path.exists(os.path.join(args.out, r[0], r[3] + '.mp3'))]
    ok = build(rows, args.out, args.jobs)
    if not args.texts:
        prune(every, args.out)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
