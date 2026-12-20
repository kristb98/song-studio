/* lab.js — Sample Lab: trim, reverse, normalize, fades, speed/pitch */

const LAB = {
  sampleId: null,
  original: null, // AudioBuffer
  working: null,   // AudioBuffer
  sel: null,       // {a, b} seconds
  dragX: null,

  init() {
    document.getElementById('labSample').addEventListener('change', e => this.load(e.target.value));
    document.getElementById('labPreview').addEventListener('click', () => this.preview());
    document.getElementById('labReset').addEventListener('click', () => {
      if (this.original) { this.working = this._copy(this.original); this.sel = null; this.draw(); }
    });
    document.querySelectorAll('.labBtns button[data-op]').forEach(b => {
      b.addEventListener('click', () => this.op(b.dataset.op));
    });
    document.getElementById('labSpeed').addEventListener('input', e => {
      document.getElementById('labSpeedVal').textContent = parseFloat(e.target.value).toFixed(2) + '×';
    });
    document.getElementById('labPitch').addEventListener('input', e => {
      const v = parseInt(e.target.value, 10) || 0;
      document.getElementById('labPitchVal').textContent = (v > 0 ? '+' : '') + v + ' cents';
    });
    document.getElementById('labSave').addEventListener('click', () => this.save());
    document.getElementById('labExtract').addEventListener('click', () => this.extract());

    const cv = document.getElementById('labWave');
    cv.addEventListener('mousedown', e => { this.dragX = e.offsetX; this.sel = { a: this._xToSec(e.offsetX), b: this._xToSec(e.offsetX) }; this.draw(); });
    cv.addEventListener('mousemove', e => {
      if (this.dragX == null) return;
      this.sel.b = this._xToSec(e.offsetX);
      this.draw();
    });
    window.addEventListener('mouseup', () => { this.dragX = null; });
    this.draw();
  },

  onLibraryChange() {
    const sel = document.getElementById('labSample');
    const prev = sel.value;
    sel.innerHTML = '<option value="">— choose a sample —</option>';
    [...LIB.records].sort((a, b) => b.created - a.created).forEach(r => {
      const o = document.createElement('option');
      o.value = r.id; o.textContent = r.name;
      sel.appendChild(o);
    });
    if (prev && LIB.records.some(r => r.id === prev)) sel.value = prev;
  },

  async load(id) {
    this.sampleId = id;
    if (!id) { this.original = this.working = null; this.draw(); return; }
    const buf = await LIB.getBuffer(id);
    if (!buf) return toast('Could not load sample');
    this.original = buf;
    this.working = this._copy(buf);
    this.sel = null;
    this.draw();
  },

  _xToSec(x) {
    const cv = document.getElementById('labWave');
    const dur = this.working ? this.working.duration : 1;
    return Math.max(0, Math.min(dur, (x / cv.width) * dur));
  },

  _copy(buf, start = 0, end = buf.duration) {
    const ctx = AE.ensure();
    const sr = buf.sampleRate;
    const i0 = Math.floor(start * sr), i1 = Math.min(buf.length, Math.floor(end * sr));
    const out = ctx.createBuffer(buf.numberOfChannels, Math.max(1, i1 - i0), sr);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      out.getChannelData(c).set(buf.getChannelData(c).subarray(i0, i1));
    }
    return out;
  },

  _selection() {
    if (!this.working) return null;
    if (!this.sel || Math.abs(this.sel.b - this.sel.a) < 0.005) return null;
    return { a: Math.min(this.sel.a, this.sel.b), b: Math.max(this.sel.a, this.sel.b) };
  },

  op(which) {
    if (!this.working) return toast('Choose a sample first');
    const sel = this._selection();
    const buf = this.working;
    const ctx = AE.ensure();
    const ch = n => buf.getChannelData(n);
    switch (which) {
      case 'trim': {
        if (!sel) return toast('Drag on the waveform to select a region first');
        this.working = this._copy(buf, sel.a, sel.b);
        this.sel = null;
        break;
      }
      case 'reverse': {
        const out = this._copy(buf);
        for (let c = 0; c < out.numberOfChannels; c++) {
          const d = out.getChannelData(c), s = ch(c);
          for (let i = 0; i < d.length; i++) d[i] = s[d.length - 1 - i];
        }
        this.working = out;
        break;
      }
      case 'normalize': {
        let peak = 0;
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const d = ch(c);
          for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
        }
        if (peak < 1e-6) return toast('Silence — nothing to normalize');
        const g = 0.98 / peak;
        const out = this._copy(buf);
        for (let c = 0; c < out.numberOfChannels; c++) {
          const d = out.getChannelData(c);
          for (let i = 0; i < d.length; i++) d[i] *= g;
        }
        this.working = out;
        break;
      }
      case 'fadein':
      case 'fadeout': {
        const out = this._copy(buf);
        const a = sel ? Math.floor(sel.a * buf.sampleRate) : 0;
        const b = sel ? Math.min(buf.length, Math.floor(sel.b * buf.sampleRate)) : buf.length;
        const len = Math.max(1, b - a);
        for (let c = 0; c < out.numberOfChannels; c++) {
          const d = out.getChannelData(c);
          for (let i = 0; i < len; i++) {
            const f = which === 'fadein' ? i / len : 1 - i / len;
            d[a + i] *= f;
          }
        }
        this.working = out;
        break;
      }
    }
    this.draw();
  },

  /** Offline resample with speed + independent pitch shift (no external libs). */
  async _bakeSpeedPitch(buf, speed, pitch) {
    const ctx = AE.ensure();
    const ratio = Math.max(0.05, speed) * Math.pow(2, pitch / 1200);
    const len = Math.max(1, Math.floor(buf.length / ratio));
    const oc = new OfflineAudioContext(buf.numberOfChannels, len, buf.sampleRate);
    const src = oc.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = ratio;
    src.connect(oc.destination);
    src.start(0);
    return await oc.startRendering();
  },

  // Kept for older callers; speed only, linear interpolation.
  _resample(buf, speed) {
    const ctx = AE.ensure();
    const len = Math.max(1, Math.floor(buf.length / speed));
    const out = ctx.createBuffer(buf.numberOfChannels, len, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const src = buf.getChannelData(c), dst = out.getChannelData(c);
      for (let i = 0; i < len; i++) {
        const pos = i * speed;
        const i0 = Math.floor(pos);
        const i1 = Math.min(i0 + 1, src.length - 1);
        const fr = pos - i0;
        dst[i] = src[i0] * (1 - fr) + src[i1] * fr;
      }
    }
    return out;
  },

  _labSettings() {
    const speed = parseFloat(document.getElementById('labSpeed').value) || 1;
    const pitch = parseFloat(document.getElementById('labPitch').value) || 0;
    return { speed, pitch };
  },

  preview() {
    if (!this.working) return toast('Choose a sample first');
    AE.ensure();
    if (this._prevSrc) { try { this._prevSrc.stop(); } catch (e) {} }
    const { speed, pitch } = this._labSettings();
    const src = AE.ctx.createBufferSource();
    src.buffer = this.working;
    src.playbackRate.value = speed;
    src.detune.value = pitch;
    src.connect(AE.master);
    src.start();
    this._prevSrc = src;
  },

  async save() {
    if (!this.working) return toast('Choose a sample first');
    const { speed, pitch } = this._labSettings();
    let buf = this.working;
    if (speed !== 1 || pitch !== 0) buf = await this._bakeSpeedPitch(buf, speed, pitch);
    const orig = LIB.records.find(r => r.id === this.sampleId);
    const name = ((orig && orig.name) || 'sample') + ' (edited)';
    await LIB.addBuffer(name, buf, 'lab');
    toast('Saved "' + name + '" to library 💾');
  },

  /** Save just the highlighted piece as its own sample (without replacing the original). */
  async extract() {
    if (!this.working) return toast('Choose a sample first');
    const sel = this._selection();
    if (!sel) return toast('Drag on the waveform to select the piece you want first');
    const name = ((LIB.records.find(r => r.id === this.sampleId) || {}).name || 'sample') +
      ' [' + sel.a.toFixed(2) + '-' + sel.b.toFixed(2) + 's]';
    await LIB.addBuffer(name, this._copy(this.working, sel.a, sel.b), 'lab');
    toast('Extracted "' + name + '" to library ✂');
  },

  draw() {
    const cv = document.getElementById('labWave');
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    const buf = this.working;
    // center line
    g.strokeStyle = '#2a2f3d';
    g.beginPath(); g.moveTo(0, cv.height / 2); g.lineTo(cv.width, cv.height / 2); g.stroke();
    if (!buf) {
      g.fillStyle = '#8a92a6';
      g.font = '13px sans-serif';
      g.fillText('Pick a sample above, record one, or import from the internet…', 14, cv.height / 2 - 8);
      return;
    }
    const data = buf.getChannelData(0);
    const mid = cv.height / 2;
    g.fillStyle = '#7c5cff';
    const step = Math.max(1, Math.floor(data.length / cv.width));
    for (let x = 0; x < cv.width; x++) {
      let min = 1, max = -1;
      const i0 = x * step;
      for (let i = i0; i < Math.min(i0 + step, data.length); i += Math.max(1, Math.floor(step / 50))) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (min > max) { min = max = 0; }
      g.fillRect(x, mid + min * mid, 1, Math.max(1, (max - min) * mid));
    }
    if (this.sel && Math.abs(this.sel.b - this.sel.a) >= 0.005) {
      const a = Math.min(this.sel.a, this.sel.b), b = Math.max(this.sel.a, this.sel.b);
      g.fillStyle = 'rgba(124,92,255,0.35)';
      g.fillRect((a / buf.duration) * cv.width, 0, Math.max(2, ((b - a) / buf.duration) * cv.width), cv.height);
    }
    const sel = this._selection();
    if (sel) {
      const x0 = (sel.a / buf.duration) * cv.width;
      const x1 = (sel.b / buf.duration) * cv.width;
      g.fillStyle = 'rgba(255,255,255,0.18)';
      g.fillRect(x0, 0, x1 - x0, cv.height);
      g.strokeStyle = '#fff';
      g.beginPath(); g.moveTo(x0, 0); g.lineTo(x0, cv.height); g.moveTo(x1, 0); g.lineTo(x1, cv.height); g.stroke();
    }
  },
};
