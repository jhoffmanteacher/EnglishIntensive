# Entry point. Builds the Blend it phoneme clips:
#   python tools/kokoro-phonemes/finalize.py                  (all 38 tokens, af_heart -> audio/ph)
#   python tools/kokoro-phonemes/finalize.py --out /tmp/ph B D AE
# Options: --voice NAME (default af_heart), --out DIR (default audio/ph under
# the repo root), --work DIR (scratch wavs + rows.json; default a temp dir).
# Trailing arguments are token names; none means every token in build.SPEC.
import sys, os, json, subprocess, shutil, argparse, tempfile
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import build as B
from build import *
import soundfile as sf
REPO=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..'))
LEVEL=-20.0
NOISE_LOOP={'F','S','SH','TH','H'}
MIN={'vowel':0.45,'cfinal':0.40,'cinit':0.35}
MINTOK={'H':0.25,'Z':0.335}
def sh(cmd):
    return subprocess.run(cmd,shell=True,capture_output=True,text=True)
def rubber(seg,factor,tmp):
    sf.write(tmp+'_in.wav',seg,SR)
    r=sh(f'ffmpeg -nostdin -loglevel error -y -i {tmp}_in.wav -af "rubberband=tempo={1/factor:.4f}:transients=smooth:detector=soft:phase=laminar:window=long:pitchq=quality" {tmp}_out.wav')
    if r.returncode: raise RuntimeError(r.stderr)
    x,_=sf.read(tmp+'_out.wav'); return x.astype(np.float32)
def grain_extend(seg,target_n,rng):
    """Granular time-stretch for NOISE only (voiceless fricatives, /h/): 40 ms sqrt-Hann grains,
    20 ms hop, source position advances at 1/fac with +-15 ms jitter, so the onset/decay shape is
    kept and there are no seams. sqrt-Hann at 50% overlap is power-complementary for uncorrelated noise."""
    n=len(seg); fac=target_n/n
    g=int(0.040*SR); hop=g//2; win=np.sqrt(np.hanning(g+1)[:g])
    out=np.zeros(target_n+2*g,np.float32); pos=0
    seg_p=np.pad(seg,(g,g))
    while pos<target_n+g:
        src=int(pos/fac + rng.integers(-int(.015*SR),int(.015*SR)))
        src=min(max(src,0),max(n-g//2,0))
        chunk=seg_p[g+src-g//2:g+src-g//2+g]
        if len(chunk)<g: chunk=np.pad(chunk,(0,g-len(chunk)))
        out[pos:pos+g]+=chunk*win; pos+=hop
    return out[g//2:g//2+target_n]
def flatten(x):
    """Slow AGC: hold the level of a sustained sound within a few dB (Kokoro's phrase prosody
    makes a held /m/ or vowel sag by 10-20 dB). Gain limited to -3..+11 dB, smoothed over 60 ms."""
    from scipy.ndimage import uniform_filter1d
    w=int(0.05*SR)
    env=np.sqrt(uniform_filter1d(x.astype(np.float64)**2,w)+1e-12)
    n=len(x); body=env[int(.1*n):int(.85*n)]
    tgt=np.percentile(body,70)
    g=np.clip(tgt/env,0.7,3.5)
    g=uniform_filter1d(g,int(0.06*SR))
    return (x*g).astype(np.float32)
def make(voice,tok,tmpdir):
    kind,w,target,speed=B.SPEC[tok]
    seg,info=mk_clip(tok,voice)
    nat=len(seg)/SR; fac=1.0; how='-'
    need=max(MIN.get(kind,0),MINTOK.get(tok,0))
    if nat<need:
        fac=need/nat
        if tok in NOISE_LOOP:
            seg=grain_extend(seg,int(need*SR),np.random.default_rng(1)); how=f'grain x{fac:.2f}'
        else:
            if fac>MAXSTRETCH: fac=MAXSTRETCH
            seg=rubber(seg,fac,os.path.join(tmpdir,tok)); how=f'rubberband x{fac:.2f}'
    if kind!='stop': seg=flatten(seg)
    return seg,info,nat,how
def encode(seg,tok,kind,wavpath,mp3path):
    fi,fo=(0.003,0.015) if kind=='stop' else (0.010,0.040)
    d=len(seg)/SR
    sf.write(wavpath+'.pre.wav',seg,SR)
    r=sh(f'ffmpeg -nostdin -loglevel error -y -i {wavpath}.pre.wav -af "afade=t=in:d={fi},afade=t=out:st={max(0,d-fo):.4f}:d={fo}" {wavpath}')
    m=sh(f'ffmpeg -nostdin -hide_banner -i {wavpath} -af volumedetect -f null - 2>&1')
    import re
    mean=float(re.search(r'mean_volume: (-?[0-9.]+)',m.stdout+m.stderr).group(1))
    gain=min(LEVEL-mean,30)
    r=sh(f'ffmpeg -nostdin -loglevel error -y -i {wavpath} -af "volume={gain:.2f}dB,alimiter=limit=0.794:attack=1:release=20:level=disabled,apad=pad_dur=0.05" -ar 22050 -ac 1 -codec:a libmp3lame -q:a 2 {mp3path}')
    if r.returncode: raise RuntimeError(r.stderr)
    os.remove(wavpath+'.pre.wav')
    m=sh(f'ffmpeg -nostdin -hide_banner -i {mp3path} -af volumedetect -f null - 2>&1').stdout
    m=m or ''
def measure(mp3path):
    import re
    r=sh(f'ffmpeg -nostdin -hide_banner -i {mp3path} -af volumedetect -f null - 2>&1')
    t=r.stdout+r.stderr
    mean=float(re.search(r'mean_volume: (-?[0-9.]+)',t).group(1)); peak=float(re.search(r'max_volume: (-?[0-9.]+)',t).group(1))
    dur=float(sh(f'ffprobe -v error -show_entries format=duration -of csv=p=0 {mp3path}').stdout)
    return mean,peak,dur
def voiced_ms(seg):
    F=feats(seg); E=F['E']; per=F['per']; pk=E.max()
    m=(per>0.6)&(E>pk-20)
    return int(m.sum()*5), F
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--voice',default='af_heart',help='comma-separated Kokoro voices; with several, each gets its own subfolder of --out')
    ap.add_argument('--out',default=os.path.join(REPO,'audio','ph'))
    ap.add_argument('--work',default=None)
    ap.add_argument('tokens',nargs='*')
    args=ap.parse_args()
    voices=args.voice.split(',') ; toks=args.tokens or list(B.SPEC)
    work=args.work or tempfile.mkdtemp(prefix='kokoro-ph-')
    rows=[]
    for v in voices:
        od=args.out if len(voices)==1 else os.path.join(args.out,v)
        rd=os.path.join(work,v); os.makedirs(od,exist_ok=True); os.makedirs(rd,exist_ok=True)
        for tok in toks:
            seg,info,nat,how=make(v,tok,rd)
            kind=B.SPEC[tok][0]
            sf.write(f'{rd}/{tok}.raw.wav',seg,SR)
            encode(seg,tok,kind,f'{rd}/{tok}.wav',f'{od}/{tok}.mp3')
            mean,peak,dur=measure(f'{od}/{tok}.mp3')
            vms,_=voiced_ms(seg)
            row=dict(voice=v,tok=tok,word=info['word'],ph=info['ph'],speed=info['speed'],cut=info['cut'],nat=round(nat,3),how=how,dur=round(dur,3),mean=mean,peak=peak,voiced_ms=vms)
            rows.append(row); print(json.dumps(row,default=float),flush=True)
        json.dump(rows,open(os.path.join(work,f'rows_{v}.json'),'w'),default=float)
