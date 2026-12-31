#!/usr/bin/env bash
# Starts every engine, one per page load, and drives a few clicks through
# the ones that can be driven. tests.html covers the pure logic; this
# covers what it structurally cannot — that start() builds its screens
# against the real word lists and that clicking through doesn't throw.
# Each load also checks contrast on both card colours (boot-contrast.js).
#
# One page load per engine on purpose: the engines share element ids
# (each one owns its page) and leave timers running, so two in one
# document would drive each other's screens.
set -uo pipefail
CHROME="${CHROME:-}"
if [ -z "$CHROME" ]; then
  for c in chromium google-chrome chrome /opt/pw-browsers/chromium-1194/chrome-linux/chrome; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then CHROME="$c"; break; fi
  done
fi
PORT="${PORT:-8000}"
GAMES="say say-red say-nonsense say-nonsense-keys say-nonsense-quiet nomic-say-nonsense nomic-control say-accept say-accept-not say-join say-red-island say-red-alike say-red-reveal say-ending-reveal say-back say-back-miss say-back-quiet say-noise say-quiet say-late say-net say-nomic say-skip say-skip-missed say-hear-help say-praise spell spell-multi spell-multi-right spell-blends spell-red spell-red-contraction cards cards-heart-tap cards-nonsense cards-listen cards-red-spell cards-red-spell-quiet cards-keys split split-end split-hold split-hold-press split-hold-skip split-hold-space split-hold-quit split-hold-again split-hold-leave split-right match match-say fluency fluency-revision fluency-skip fluency-net fluency-silent fluency-saved fluency-nonsense-quiet fluency-nomic blendit blendit-lights blendit-retry blendit-retry-fail blendit-nonsense blendit-nonsense-again nomic-blendit-nonsense blendit-nomic blendit-skip say-again-chunks say-again-chunks-all cards-comeback-chunks say-again-chunks-review cards-review-chunks blendit-again blendit-again-reveal say-word say-word-notyet say-word-cancel say-word-again say-word-missing cards-word cards-word-cancel cards-word-speed cards-word-missing blendit-word blendit-word-cancel blendit-word-sounds-twice blendit-word-missing"
fail=0
for g in $GAMES; do
  # The word-recording cases run the real players, with the engines' own
  # gaps between sounds (Blend it: about 3 s a card), so they need longer.
  budget=4000
  case "$g" in *-word|*-word-*) budget=40000 ;; split-*|say-back*) budget=12000 ;; esac
  out=$("$CHROME" --headless=new --disable-gpu --no-sandbox --enable-logging=stderr --v=1 \
        --virtual-time-budget=$budget --dump-dom "http://localhost:$PORT/tools/boot-check.html?g=$g" 2>/tmp/ei-boot-$g.txt)
  title=$(printf '%s' "$out" | grep -o '<title>[^<]*' | sed 's/<title>//')
  bad=$(grep -E 'Uncaught|Refused to' /tmp/ei-boot-$g.txt | grep -v favicon | head -3)
  if [ "${title#ok}" = "$title" ] || [ -n "$bad" ]; then
    echo "--- $g: ${title:-no title}"
    [ -n "$bad" ] && printf '%s\n' "$bad"
    fail=1
  fi
done
# The clips are real. phonemeAudio() and wordAudio() believe their
# manifests, so an empty file plays as a gap: R.mp3 and J.mp3 once shipped
# as 331 bytes of silence each and Blend it said "crab" as /k/ /a/ /b/. A
# clip with sound in it is over a kilobyte; an empty MP3 frame is not.
# (tools/make-phonemes.sh checks the loudness itself when it builds them.)
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for dir in audio/ph audio/words; do
  for f in "$ROOT/$dir"/*.mp3; do
    [ -e "$f" ] || { echo "--- clips: none found in $dir"; fail=1; break; }
    n=$(wc -c < "$f" | tr -d ' ')
    if [ "$n" -lt 800 ]; then
      echo "--- clips: $dir/$(basename "$f") is $n bytes — that is silence, not a sound"
      fail=1
    fi
  done
done
# And every recording of what the site says: listed in audio/say, audio/parts
# or audio/meanings, on disk, and more than an empty file.
if ! python3 -I - "$ROOT/audio/say" "$ROOT/audio/parts" "$ROOT/audio/meanings" <<'PY'
import json, os, sys
bad = []
for folder in sys.argv[1:]:
    texts = json.load(open(os.path.join(folder, "manifest.json")))["texts"]
    for text, clip in texts.items():
        path = os.path.join(folder, clip["slug"] + ".mp3")
        if not os.path.isfile(path) or os.path.getsize(path) < 800:
            bad.append("%s/%s.mp3 (%r)" % (os.path.basename(folder), clip["slug"], text))
for line in bad[:10]:
    print("--- clips: missing or silent: audio/" + line)
if bad:
    print("--- record them: python tools/kokoro-say/build.py --missing (tools/kokoro-say/README.md), "
          "or for audio/meanings, python tools/kokoro-meanings/build.py --missing")
sys.exit(1 if bad else 0)
PY
then fail=1; fi
# Every word the manifest lists has its file: a listed word with none is
# offered to a student and then says nothing.
listed=$(python3 -I -c 'import json,sys; print(" ".join(json.load(open(sys.argv[1]))["words"]))' "$ROOT/audio/words/manifest.json" 2>/dev/null)
[ -n "$listed" ] || { echo "--- clips: no word list in audio/words/manifest.json"; fail=1; }
for w in $listed; do
  [ -f "$ROOT/audio/words/$w.mp3" ] || { echo "--- clips: the manifest lists $w, and audio/words/$w.mp3 is missing"; fail=1; }
done
[ $fail = 0 ] && echo "engines ok: $GAMES"
exit 0
