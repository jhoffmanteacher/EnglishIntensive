# Carrier-word table (SPEC) and the acoustic cut logic. finalize.py is the
# entry point; see README.md in this folder. Running this file directly only
# prints where each clip would be cut:  python build.py af_heart [TOKEN ...]
import sys, os, json, subprocess, tempfile
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from kk import *; from ana import *
import soundfile as sf

# token: (kind, carrier, target phoneme chars, speed)
V=lambda w,t,sp=float(os.environ.get('VSPEED',0.8)):('vowel',w,t,sp)
CF=lambda w,t,sp=float(os.environ.get('CFSPEED',0.8)):('cfinal',w,t,sp)
CI=lambda w,t,sp=0.8:('cinit',w,t,sp)
ST=lambda w,t,sp=1.0:('stop',w,t,sp)
SPEC={
 'AE':V('hat','æ'),'EH':V('bet','ɛ'),'IH':V('hit','ɪ'),'AO':V('hot','ɑ'),'UH':V('hut','ʌ'),
 'EY':V('hate','A'),'IY':V('heat','i'),'AY':V('height','I'),'OW':V('boat','O'),'UW':V('hoot','u'),
 'AW':V('out','W'),'OY':V('boy','Y'),'AR':V('car','ɑɹ'),'OR':V('for','ɔɹ'),'ER':V('her','ɜɹ'),
 'M':CF('hum','m'),'N':CF('sun','n'),'NG':CF('sing','ŋ'),'L':CF('fall','l'),'F':CF('off','f'),
 'V':CF('love','v'),'S':CF('bus','s'),'Z':CF('buzz','z'),'SH':CF('fish','ʃ'),'TH':CF('bath','θ'),
 'W':CI('we','w'),'Y':CI('yes','j'),'R':CI('red','ɹ'),
 'B':ST('bat','b'),'D':ST('dog','d'),'G':ST('go','ɡ'),'K':ST('cat','k'),'P':ST('pat','p'),'T':ST('top','t'),
 'J':ST('jam','ʤ'),'C':ST('chip','ʧ'),'H':ST('hat','h',float(os.environ.get('HSPEED',1.0))),
}
MIN_DUR={'vowel':0.42,'cfinal':0.38,'cinit':0.35,'stop':0}
MAXSTRETCH=2.6

def span_of(sp,ph,target):
    i=ph.index(target)+1   # +1 for BOS
    j=i+len(target)-1
    s=sp[i][1]; e=sp[j][2]
    return i,j,s,e

def longest_run(mask,gap=2):
    best=(0,-1); s=None; miss=0
    for i,m in enumerate(mask):
        if m:
            if s is None: s=i
            last=i; miss=0
        else:
            if s is not None:
                miss+=1
                if miss>gap:
                    if last-s>best[1]-best[0]: best=(s,last)
                    s=None
    if s is not None and last-s>best[1]-best[0]: best=(s,last)
    return best

SPD=1.0
def locate(kind,a,sp,ph,target,F,log):
    t=F['t']; E=F['E']; per=F['per']; hf=F['hf']; L=F['L']
    fl=flux(L)
    pk=E.max()
    hfa=hf+E                      # absolute high-band level (dB, approx)
    on0=int(np.argmax(E>pk-40))
    def burst_idx(a0,a1):
        d=np.diff(hfa,prepend=hfa[0]); d=np.convolve(d,np.ones(2),'same')
        return a0+int(np.argmax(d[a0:a1+1]))
    i,j,s,e=span_of(sp,ph,target)
    def tidx(x): return int(round(x/(HOP/SR)))
    if kind=='vowel':
        # include stress mark before
        s0=sp[i-1][1] if sp[i-1][0] in 'ˈˌ' else s
        lo=max(0,tidx(s0-0.08)); hi=min(len(t)-1,tidx(e+0.08))
        pkV=E[lo:hi+1].max()
        mask=np.zeros(len(t),bool)
        mask[lo:hi+1]=(per[lo:hi+1]>0.45)&(E[lo:hi+1]>pkV-22)
        if ph[0] in 'bdɡkptʤʧ':
            bi=burst_idx(on0,on0+50); mask[:bi+2]=False; log['burst']=round(t[bi],3)
        b,en=longest_run(mask)
        st,end=t[b],t[en]+0.005
        # for word-final vowels/r (car, for, her, boy): trailing decay; for -t words closure ends voicing
        log['hint']=(round(s0,3),round(e,3))
        return st-0.015,end+0.015
    if kind=='cfinal':
        ok=np.where(E>pk-40)[0]; on_,off_=t[ok[0]],t[ok[-1]]
        fl3=flux(L,3)
        # pred spans run 0.05-0.1 s early; search forward of the hint for the vowel->consonant transition
        lo=tidx(s-0.02); hi=min(tidx(s+0.14+0.25*max(0.0,1.0/SPD-1.25)),tidx(off_-0.10))
        b=lo+int(np.argmax(fl3[lo:hi+1]))
        st=t[b]+0.02
        c0=tidx(st+0.03); c1=min(tidx(off_-0.05),len(t)-1)
        core=np.median(E[c0:max(c0+1,c1)+1]); k=c0
        while k+1<len(t) and E[k+1]>core-22: k+=1
        log['core']=round(float(core-pk),1); log['hint']=(round(s,3),round(e,3))
        return st,t[k]+0.01
    if kind=='cinit':
        on=int(np.argmax(E>pk-30))
        log['hint']=(round(s,3),round(e,3))
        return t[on]-0.005,t[on]+max(0.12,(e-s)+0.04)
    if kind=='stop' and target=='h':
        on=int(np.argmax(E>pk-42))
        vhi=min(len(t)-1,tidx(t[on]+0.9))
        pkV=E[on:vhi+1].max()
        cand=[k for k in range(on+1,vhi+1) if per[k]>0.6 and E[k]>pkV-20]
        v=t[cand[0]] if cand else t[on]+0.1
        log['hint']=(round(s,3),round(e,3))
        return t[on]-0.005,v-0.01
    if kind=='stop' and target=='h':
        on=int(np.argmax(E>pk-30))
        cand=[k for k in range(on+1,min(len(t)-1,on+60)) if per[k]>0.6]
        v=t[cand[0]] if cand else t[on]+0.06
        log['hint']=(round(s,3),round(e,3))
        return t[on]-0.005,v-0.005
    if kind=='stop':
        b=burst_idx(on0,min(len(t)-1,on0+40))
        # step back over the rise
        steps=0
        while b>0 and steps<2 and hfa[b-1]<hfa[b]-2.0 and E[b-1]>pk-50: b-=1; steps+=1
        st=t[b]
        # vowel onset = first frame after b with strong periodicity and E within 12 dB of vowel peak
        vlo=b; vhi=min(len(t)-1,tidx(st+0.25))
        pkV=E[vlo:vhi+1].max()
        cand=[k for k in range(b+1,vhi+1) if per[k]>0.6 and E[k]>pkV-10]
        v=t[cand[0]] if cand else st+0.06
        log['hint']=(round(s,3),round(e,3)); log['burst']=round(st,3); log['vonset']=round(v,3)
        return st-0.004,v
def mk_clip(tok,voice,verbose=True,overrides=None):
    kind,w,target,speed=SPEC[tok]
    if overrides and tok in overrides: kind,w,target,speed=overrides[tok]
    a,sp,ph=synth(w,voice,speed)
    global SPD; SPD=speed
    F=feats(a); log={}
    # pred_dur timeline is shifted vs the audio (the BOS pad is inflated at slow speeds):
    # map [first phone start, last phone end] linearly onto the audible span.
    E=F['E']; ok=np.where(E>E.max()-40)[0]; on,off=F['t'][ok[0]],F['t'][ok[-1]]
    ps,pe=sp[1][1],sp[-2][2]; sc=1.0
    sp=[(tk,on+(s_-ps)*sc,on+(e_-ps)*sc) for tk,s_,e_ in sp]
    log['map']=(round(on,3),round(off,3),round(sc,2))
    st,en=locate(kind,a,sp,ph,target,F,log)
    if kind=='stop' and tok!='H':
        # snap the start to the first real HF event (burst): drop pre-burst hum/silence
        from scipy.signal import butter, sosfilt
        hp=sosfilt(butter(4,2000,'hp',fs=SR,output='sos'),a)
        n1=int(0.001*SR); e1=np.sqrt(np.convolve(hp**2,np.ones(n1)/n1,'same')+1e-14)
        i0=int((st-0.02)*SR); i1=int((st+0.12)*SR)
        mx=e1[i0:i1].max(); idx=np.where(e1[i0:i1]>mx*10**(-30/20))[0]
        new=(i0+idx[0])/SR-0.003
        log['snap_ms']=round((new-st)*1000)
        st=new
    if kind=='stop':
        v=en
        if tok in 'BDG' or tok in ('B','D','G'):
            en=max(v+0.025, st+0.004+0.075)
        elif tok=='H':
            en=v
        else:
            en=v+0.025
        # H: aspiration only
    s_i=max(0,int(st*SR)); e_i=min(len(a),int(en*SR))
    seg=a[s_i:e_i].copy()
    return seg,dict(word=w,ph=ph,speed=speed,kind=kind,cut=(round(st,3),round(en,3)),**log)
if __name__=='__main__':
    voice=sys.argv[1]; toks=sys.argv[2:] or list(SPEC)
    for tk in toks:
        seg,info=mk_clip(tk,voice)
        print(tk,info,round(len(seg)/SR,3))
