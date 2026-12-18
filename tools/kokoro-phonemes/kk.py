import os
os.environ.setdefault('HF_HUB_DISABLE_XET','1')
import warnings; warnings.filterwarnings('ignore')
import numpy as np, torch
from kokoro import KPipeline
HOP=600; SR=24000
_p=None
def pipe():
    global _p
    if _p is None: _p=KPipeline(lang_code='a', repo_id='hexgrad/Kokoro-82M')
    return _p
def synth(word, voice, speed=1.0):
    """returns audio(np float32), list of (token, start_s, end_s)"""
    res=list(pipe()(word, voice=voice, speed=speed))
    assert len(res)==1, (word,len(res))
    r=res[0]
    a=r.audio.numpy().astype(np.float32)
    d=r.pred_dur.numpy().astype(int)
    assert abs(d.sum()*HOP-len(a))<=HOP, (d.sum()*HOP,len(a))
    toks=['^']+list(r.phonemes)+['$']
    assert len(toks)==len(d),(toks,d)
    ends=np.cumsum(d)*HOP/SR; starts=ends-d*HOP/SR
    return a,[(t,s,e) for t,s,e in zip(toks,starts,ends)], r.phonemes
