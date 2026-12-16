/* ════════════════════════════════════════════════════════════════════
   sound-check-worklet.js — hands the microphone to sound-check.js in
   20 ms frames.

   An AudioWorklet runs on the audio thread, 128 samples at a time. This
   one collects those into frames of `frame` samples (20 ms at the
   context's own rate; sound-check.js passes the number) and posts each
   frame to the page, which measures it, keeps it and resamples it later.
   Mono: the first channel only. Nothing here keeps or sends audio
   anywhere; it only posts to the page that loaded it.
   ════════════════════════════════════════════════════════════════════ */
class EIFrames extends AudioWorkletProcessor {
  constructor(options){
    super();
    this.n = (options && options.processorOptions && options.processorOptions.frame) || 960;
    this.buf = new Float32Array(this.n);
    this.at = 0;
  }
  process(inputs){
    var ch = inputs[0] && inputs[0][0];
    if(!ch) return true;
    for(var i = 0; i < ch.length; i++){
      this.buf[this.at++] = ch[i];
      if(this.at === this.n){
        this.port.postMessage(this.buf, [this.buf.buffer]);
        this.buf = new Float32Array(this.n);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("ei-frames", EIFrames);
