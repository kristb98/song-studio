/* audio.js — AudioContext, WAV encode, shared helpers */

function uid() { return Math.random().toString(36).slice(2, 10); }

let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const AE = {
  ctx: null,
  master: null,
  instrumentBus: null,
  _noise: null,

  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.ratio.value = 6;
      comp.knee.value = 6;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this.instrumentBus = this.ctx.createGain();
      this.instrumentBus.gain.value = 1;
      this.instrumentBus.connect(this.master);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  },

  async ensureRunning() {
    this.ensure();
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (e) {}
    }
    return this.ctx;
  },

  async decode(arrayBuffer) {
    const ctx = await this.ensureRunning();
    // Copy: decodeAudioData detaches the ArrayBuffer, and callers may retry with the same bytes.
    return await ctx.decodeAudioData(arrayBuffer.slice ? arrayBuffer.slice(0) : arrayBuffer);
  },

  noise(ctx) {
    if (ctx === this.ctx && this._noise) return this._noise;
    const n = Math.floor(ctx.sampleRate * 2);
    const b = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    if (ctx === this.ctx) this._noise = b;
    return b;
  },

  /** AudioBuffer -> 16-bit PCM WAV Blob */
  encodeWav(buffer) {
    const numCh = buffer.numberOfChannels, sr = buffer.sampleRate, len = buffer.length;
    const blockAlign = numCh * 2, dataSize = len * blockAlign;
    const ab = new ArrayBuffer(44 + dataSize), dv = new DataView(ab);
    const wstr = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    wstr(0, 'RIFF'); dv.setUint32(4, 36 + dataSize, true); wstr(8, 'WAVE');
    wstr(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
    dv.setUint16(22, numCh, true); dv.setUint32(24, sr, true);
    dv.setUint32(28, sr * blockAlign, true); dv.setUint16(32, blockAlign, true);
    dv.setUint16(34, 16, true); wstr(36, 'data'); dv.setUint32(40, dataSize, true);
    const chans = [];
    for (let c = 0; c < numCh; c++) chans.push(buffer.getChannelData(c));
    let off = 44;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < numCh; c++) {
        let v = Math.max(-1, Math.min(1, chans[c][i]));
        dv.setInt16(off, v < 0 ? v * 0x8000 : v * 0x7fff, true);
        off += 2;
      }
    }
    return new Blob([ab], { type: 'audio/wav' });
  },

  async offlineRender(durSec, fn, sr = 44100) {
    const oc = new OfflineAudioContext(2, Math.max(1, Math.ceil(durSec * sr)), sr);
    fn(oc, oc.destination);
    return await oc.startRendering();
  },

  download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  },
};

// shared sample buffer cache (id -> AudioBuffer)
const sampleCache = new Map();
