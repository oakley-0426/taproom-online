/* Same-origin microphone processor; emits mono PCM and outputs only silence. */
class TapVoicePcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super(); this.buffer = new Float32Array(2048); this.used = 0; this.finished = false;
    this.port.onmessage = event => {
      if (event.data?.type !== 'finish' || this.finished) return;
      this.flush(); this.finished = true; this.port.postMessage({type: 'done'});
    };
  }
  flush() {
    if (!this.used) return;
    const samples = this.buffer.slice(0, this.used);
    this.port.postMessage({type: 'samples', samples}, [samples.buffer]); this.used = 0;
  }
  process(inputs) {
    if (this.finished) return false;
    const channels = inputs[0]; if (!channels?.length) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0; for (const channel of channels) sample += channel[i] / channels.length;
      this.buffer[this.used++] = sample; if (this.used === this.buffer.length) this.flush();
    }
    return true;
  }
}
registerProcessor('tap-voice-pcm', TapVoicePcmProcessor);
