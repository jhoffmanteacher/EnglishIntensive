# Audition sheet: plays a few words as their sounds, with gaps, from a folder of clips.
#   python demo.py [CLIP_DIR]   (default audio/ph) -> prints the path of a temp demo.mp3
import subprocess, numpy as np, soundfile as sf, os, sys, tempfile
OUT=sys.argv[1] if len(sys.argv)>1 else os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','audio','ph'); SR=22050; TMP=tempfile.mkdtemp(prefix='kokoro-demo-')
def load(v,t):
    p=f'{OUT}/{t}.mp3'
    r=subprocess.run(['ffmpeg','-nostdin','-loglevel','error','-i',p,'-f','f32le','-ac','1','-ar',str(SR),'-'],capture_output=True)
    return np.frombuffer(r.stdout,np.float32)
words=[['K','R','AE','B'],['F','IH','SH'],['M','UH','D'],['S','L','IH','M']]
for v in ('demo',):
    parts=[]
    for w in words:
        for i,t in enumerate(w):
            parts.append(load(v,t))
            gap=0.65 if i<len(w)-1 else 1.15   # clip files carry ~50 ms trailing pad -> 700 ms / 1.2 s audible gaps
            parts.append(np.zeros(int(gap*SR),np.float32))
    x=np.concatenate(parts)
    sf.write(f'{TMP}/demo.wav',x,SR)
    subprocess.run(f'ffmpeg -nostdin -loglevel error -y -i {TMP}/demo.wav -codec:a libmp3lame -q:a 2 {TMP}/demo.mp3',shell=True,check=True)
    os.remove(f'{TMP}/demo.wav')
    print('wrote',f'{TMP}/demo.mp3')
    print(v,len(x)/SR)
