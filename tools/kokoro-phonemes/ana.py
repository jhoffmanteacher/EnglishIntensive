import numpy as np
from scipy.signal import stft, get_window
SR=24000; HOP=120  # 5 ms
def feats(a):
    n=len(a); win=int(0.030*SR)
    pad=np.pad(a,(win//2,win//2))
    nfr=1+(n)//HOP
    idx=np.arange(nfr)[:,None]*HOP+np.arange(win)[None,:]
    fr=pad[idx]*np.hanning(win)[None,:]
    # energy 10ms rms
    w10=int(0.010*SR); 
    e=np.sqrt((np.pad(a,(w10//2,w10//2))[np.arange(nfr)[:,None]*HOP+np.arange(w10)[None,:]]**2).mean(1)+1e-12)
    Edb=20*np.log10(e)
    # periodicity via autocorr
    F=np.fft.rfft(fr,2*win,axis=1); ac=np.fft.irfft(np.abs(F)**2,axis=1)[:,:win]
    ac=ac/(ac[:,:1]+1e-12)
    lo,hi=int(SR/400),int(SR/60)
    per=ac[:,lo:hi].max(1)
    # log mel-ish spectrum for flux
    S=np.abs(np.fft.rfft(fr,1024,axis=1))**2
    freqs=np.fft.rfftfreq(1024,1/SR)
    edges=np.geomspace(100,10000,25)
    bands=np.stack([S[:,(freqs>=edges[i])&(freqs<edges[i+1])].sum(1) for i in range(24)],1)
    L=10*np.log10(bands+1e-12)
    hf=10*np.log10(S[:,freqs>3500].sum(1)+1e-12)-10*np.log10(S.sum(1)+1e-12)
    t=np.arange(nfr)*HOP/SR
    return dict(t=t,E=Edb,per=per,L=L,hf=hf)
def flux(L,k=2):
    d=np.zeros(len(L))
    for i in range(k,len(L)-k):
        d[i]=np.linalg.norm(L[i+k]-L[i-k])
    return d
