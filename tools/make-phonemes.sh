#!/usr/bin/env bash
# NOTE (2026-12-18): the shipped clips now come from tools/kokoro-phonemes (Kokoro, voice af_heart).
# This espeak script is a fallback only: running it OVERWRITES audio/ph with the robotic espeak set.
# Generates one short audio clip per phoneme token that game-core.js's
# phonemes() can emit, using espeak-ng's phoneme input ([[...]] Kirshenbaum
# notation) so the sound is spoken in ISOLATION — something no ordinary
# text-to-speech voice will do. Output: audio/ph/<TOKEN>.mp3 + manifest.json.
#
# Build-time tool only. The site itself stays dependency-free; these files
# are committed. Re-run only if the token set in phonemes() changes.
#
#   brew install espeak-ng ffmpeg     (mac)      apt-get install espeak-ng ffmpeg (linux)
#   bash tools/make-phonemes.sh
#
# Stops (b d g k p t) have no sound without a release, so they get a tiny
# schwa that is then trimmed to the burst — the closest a synthesiser gets
# to a "pure" /b/ without saying "buh".
#
# /r/ and /j/ need the same help, and for a while did not get it: espeak
# renders [[r]] and [[dZ]] on their own as pure SILENCE, so R.mp3 and
# J.mp3 shipped as two identical 331-byte files and Blend it played
# "crab" as /k/ … /a/ /b/. They are now made from [[r@]] and [[dZ@]] and
# trimmed back: /j/ like a stop, /r/ to its first 0.26 s, which is the
# r-glide before the schwa starts.
#
# 2026-12-18 — the first set sounded awful, for two reasons, both
# fixed here:
#  * UNEVEN LEVELS. Vowels sat at about -13 dB mean and peaked at 0 dB
#    (clipping), while F, TH and V sat at -33..-39 dB: a student heard loud
#    vowels and almost nothing between them. Every clip is now gained to the
#    same mean level (LEVEL below), then limited to -2 dBFS before encoding
#    so no clip can clip (the mp3 encoder adds up to ~1 dB of overshoot;
#    peaks are checked at the end and must stay under -1 dB).
#  * CONTINUANTS TOO SHORT. espeak renders a lone [[m]] or [[n]] in 25 ms and
#    [[f]] or [[s]] in ~170 ms: too short to hear as a sound. The fourth
#    column fixes that without adding a vowel: a repeated phoneme ([[mmmm]],
#    [[vvvvv]]) or the length mark ([[f:]], [[s:]]) makes espeak hold the
#    sound steady. n and l will not stretch that way ("n-n" gives a syllable
#    break, "n:n:n:" nothing), so they take a modest ffmpeg atempo slow-down
#    (each step >= 0.6) on top of the repeats. Nothing goes below 0.6, which
#    keeps it free of warble.
#  Every clip also gets a 10 ms fade-in (no click at the start), a 30 ms
#  fade-out, and is encoded at 22.05 kHz mono, -q:a 2.
#
# The third column is that trim, in seconds (0 = keep the whole clip).
# The fourth is an ffmpeg atempo chain ("-" = none).
# And because a silent clip is invisible until a student hears a word
# with a hole in it, the script now names any clip that peaks below
# -40 dB and exits 1 (the files are still written, so you can listen).
set -euo pipefail
OUT="${1:-audio/ph}"
mkdir -p "$OUT"
LEVEL=-20   # target mean level (dB) of every clip before limiting

# token  espeak-phonemes  trim (s)  atempo chain
CLIPS="
B     b@        0.16  -
D     d@        0.16  -
G     g@        0.16  -
K     k@        0.16  -
P     p@        0.16  -
T     t@        0.16  -
C     tS        0     -
J     dZ@       0.16  -
F     f:        0     -
H     h@        0.16  -
L     llllll    0     atempo=0.8
M     mmmm      0     -
N     nnnnnnnn  0     atempo=0.6,atempo=0.7
NG    NNNN      0     -
R     rr@       0.34  -
S     s:        0     -
SH    S:        0     -
TH    TTT       0     -
V     vvvvv     0     -
W     www       0     -
Y     jjj       0     -
Z     zzzz      0     -
AE    a         0     -
EH    E         0     -
IH    I         0     -
AO    0         0     -
UH    V         0     -
EY    eI        0     -
IY    i:        0     -
AY    aI        0     -
OW    oU        0     -
UW    u:        0     -
AW    aU        0     -
OY    OI        0     -
AR    A:r       0     -
OR    O:r       0     -
ER    3:r       0     -
"

manifest="["
first=1
quiet=""
while read -r tok ph trim tempo; do
  [ -z "$tok" ] && continue
  wav="$OUT/$tok.wav"
  # -v en-us voice, -s speed, -a amplitude. 80 (espeak's floor) for the
  # consonants; vowels stay at the original 110, which keeps them ~0.5 s.
  case "$tok" in
    AE|EH|IH|AO|UH|EY|IY|AY|OW|UW|AW|OY|AR|OR|ER) speed=110 ;;
    *) speed=80 ;;
  esac
  espeak-ng -v en-us -s "$speed" -a 180 -w "$wav" "[[$ph]]" </dev/null >/dev/null
  if [ "$trim" != "0" ]; then
    # Keep only the burst (or the glide) + a whisper of release: a 60 ms
    # fade that ends exactly at the cut.
    fade=$(awk -v t="$trim" 'BEGIN{ printf "%.2f", t - 0.06 }')
    ffmpeg -nostdin -loglevel error -y -i "$wav" -t "$trim" -af "afade=t=out:st=$fade:d=0.06" "$OUT/$tok.tmp.wav"
    mv "$OUT/$tok.tmp.wav" "$wav"
  fi
  # Stage 1: trim silence, optional slow-down, fades. Stage 2 measures the
  # mean level of that and gains every clip to LEVEL, limited to -2 dBFS.
  chain="silenceremove=start_periods=1:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_threshold=-45dB,areverse"
  [ "$tempo" != "-" ] && chain="$chain,$tempo"
  ffmpeg -nostdin -loglevel error -y -i "$wav" -af "$chain" "$OUT/$tok.tmp.wav"
  dur=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT/$tok.tmp.wav")
  fo=$(awk -v d="$dur" 'BEGIN{ printf "%.3f", (d > 0.03 ? d - 0.03 : 0) }')
  ffmpeg -nostdin -loglevel error -y -i "$OUT/$tok.tmp.wav" -af "afade=t=in:d=0.01,afade=t=out:st=$fo:d=0.03" "$wav"
  mean=$(ffmpeg -nostdin -hide_banner -i "$wav" -af volumedetect -f null - 2>&1 \
         | sed -n 's/.*mean_volume: \(-\{0,1\}[0-9.]*\) dB.*/\1/p')
  gain=$(awk -v m="${mean:--91}" -v l="$LEVEL" 'BEGIN{ g = l - m; if (g > 30) g = 30; printf "%.2f", g }')
  ffmpeg -nostdin -loglevel error -y -i "$wav" -af "volume=${gain}dB,alimiter=limit=0.794:attack=1:release=20:level=disabled,apad=pad_dur=0.05" -ar 22050 -ac 1 -codec:a libmp3lame -q:a 2 "$OUT/$tok.mp3"
  rm -f "$wav" "$OUT/$tok.tmp.wav"
  # A clip nobody can hear is worse than no clip: phonemeAudio() believes
  # the manifest, so the game plays it and the student hears a gap.
  peak=$(ffmpeg -nostdin -hide_banner -i "$OUT/$tok.mp3" -af volumedetect -f null - 2>&1 \
         | sed -n 's/.*max_volume: \(-\{0,1\}[0-9.]*\) dB.*/\1/p')
  if [ -z "$peak" ] || awk -v p="$peak" 'BEGIN{ exit !(p < -40) }'; then
    quiet="$quiet $tok(${peak:-?}dB)"
  fi
  [ $first = 1 ] || manifest="$manifest,"
  first=0
  manifest="$manifest\"$tok\""
done <<< "$CLIPS"
manifest="$manifest]"
printf '{ "version": 1, "format": "mp3", "tokens": %s }\n' "$manifest" > "$OUT/manifest.json"
echo "wrote $(ls "$OUT"/*.mp3 | wc -l) clips to $OUT"
if [ -n "$quiet" ]; then
  echo "SILENT OR NEAR-SILENT CLIPS:$quiet" >&2
  echo "espeak rendered these as nothing. Give them a schwa and a trim, like the stops." >&2
  exit 1
fi
