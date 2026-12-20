/* instruments.js — synth voices, drum synthesis, playable keyboard, step-sequencer */

/* ---------- synthesis cores (work on any BaseAudioContext) ---------- */

function renderNote(ctx, dest, t, o) {
  // o: {freq, dur, wave, attack, decay, sustain, release, cutoff, res, vol}
  const osc = ctx.createOscillator();
  osc.type = o.wave || 'sawtooth';
  osc.frequency.value = o.freq;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = o.cutoff || 8000;
  f.Q.value = o.res || 1;
  const g = ctx.createGain();
  const a = o.attack != null ? o.attack : 0.01;
  const d = o.decay != null ? o.decay : 0.1;
  const s = o.sustain != null ? o.sustain : 0.7;
  const r = o.release != null ? o.release : 0.2;
  const v = o.vol != null ? o.vol : 0.5;
  const end = t + (o.dur || 0.3);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(0.0001, v), t + a);
  g.gain.linearRampToValueAtTime(Math.max(0.0001, v * s), t + a + d);
  g.gain.setValueAtTime(Math.max(0.0001, v * s), Math.max(t + a + d, end));
  g.gain.exponentialRampToValueAtTime(0.0001, Math.max(t + a + d, end) + r);
  osc.connect(f); f.connect(g); g.connect(dest);
  osc.start(t);
  osc.stop(Math.max(t + a + d, end) + r + 0.05);
}

const DRUMS = [
  { id: 'kick', name: 'Kick' },
  { id: 'snare', name: 'Snare' },
  { id: 'chat', name: 'Hi-hat' },
  { id: 'ohat', name: 'Open hat' },
  { id: 'clap', name: 'Clap' },
  { id: 'tom', name: 'Tom' },
  { id: 'rim', name: 'Rim' },
  { id: 'cowbell', name: 'Cowbell' },
];

function renderDrum(ctx, dest, t, type, vol = 1) {
  const noiseHit = (filterType, freq, dur, v, q = 1) => {
    const src = ctx.createBufferSource();
    src.buffer = AE.noise(ctx);
    const flt = ctx.createBiquadFilter();
    flt.type = filterType; flt.frequency.value = freq; flt.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt); flt.connect(g); g.connect(dest);
    src.start(t); src.stop(t + dur + 0.05);
  };
  const oscHit = (wave, f0, f1, dur, v) => {
    const o = ctx.createOscillator();
    o.type = wave;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.7);
    const g = ctx.createGain();
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  };
  switch (type) {
    case 'kick': oscHit('sine', 160, 42, 0.32, vol); break;
    case 'snare':
      oscHit('triangle', 185, 120, 0.09, vol * 0.6);
      noiseHit('highpass', 1600, 0.18, vol * 0.8);
      break;
    case 'chat': noiseHit('highpass', 7500, 0.045, vol * 0.6); break;
    case 'ohat': noiseHit('highpass', 6500, 0.3, vol * 0.5); break;
    case 'clap':
      noiseHit('bandpass', 1400, 0.03, vol * 0.7, 2);
      noiseHit('bandpass', 1400, 0.03, vol * 0.6, 2);
      noiseHit('bandpass', 1400, 0.22, vol * 0.5, 2);
      break;
    case 'tom': oscHit('sine', 110, 65, 0.25, vol * 0.8); break;
    case 'rim':
      oscHit('square', 1700, 1700, 0.02, vol * 0.3);
      noiseHit('highpass', 3000, 0.02, vol * 0.4);
      break;
    case 'cowbell':
      oscHit('square', 540, 540, 0.12, vol * 0.25);
      oscHit('square', 800, 800, 0.12, vol * 0.25);
      break;
    default: break;
  }
}

/* ---------- INST: keyboard synth + drum machine ---------- */

const INST = {
  synthP: null,
  voices: new Map(), // midi -> {o, g}
  pattern: {},       // drumId -> Array(16)
  drumVol: {},       // drumId -> 0..1
  pOn: false, pStep: 0, pTime: 0, pTimer: null,

  init() {
    // default instrument
    this.synthP = Object.assign({}, PRESETS['Saw Lead']);
    this._buildPiano();
    this._buildDrums();
    this._bindSynthUI();
    this._fillPresets();
    this._bindComputerKeys();
  },

  /* ----- piano ----- */
  _buildPiano() {
    const host = document.getElementById('piano');
    host.innerHTML = '';
    const whites = [0, 2, 4, 5, 7, 9, 11];
    const wW = 42, bW = 24;
    const midiBase = () => 60 + (parseInt(document.getElementById('octSel').value, 10) || 0) * 12;
    let whiteIdx = 0;
    for (let i = 0; i < 14; i++) {
      const semis = whites[i % 7] + 12 * Math.floor(i / 7);
      const w = document.createElement('div');
      w.className = 'wkey';
      w.style.left = (whiteIdx * wW) + 'px';
      w.dataset.midi = semis;
      const lbl = document.createElement('span');
      lbl.className = 'keylabel';
      lbl.textContent = 'C4 A W S E D F T G Y H U J K O L P ;'.split(' ')[i] || '';
      w.appendChild(lbl);
      host.appendChild(w);
      // black after this white?
      if ([0, 1, 3, 4, 5].includes(i % 7)) {
        const b = document.createElement('div');
        b.className = 'bkey';
        b.style.left = ((whiteIdx + 1) * wW - bW / 2) + 'px';
        b.dataset.midi = semis + 1;
        host.appendChild(b);
      }
      whiteIdx++;
    }
    const press = (el, on) => {
      const midi = midiBase() + parseInt(el.dataset.midi, 10);
      if (on) { this.noteOn(midi); el.classList.add('on'); }
      else { this.noteOff(midi); el.classList.remove('on'); }
    };
    let down = false;
    host.addEventListener('mousedown', e => {
      if (!e.target.classList.contains('wkey') && !e.target.classList.contains('bkey')) return;
      down = true; press(e.target, true);
    });
    host.addEventListener('mouseover', e => {
      if (!down) return;
      if (e.target.classList.contains('wkey') || e.target.classList.contains('bkey')) press(e.target, true);
    });
    const up = e => {
      if (!down) return;
      down = false;
      host.querySelectorAll('.on').forEach(k => press(k, false));
    };
    window.addEventListener('mouseup', up);
    window.addEventListener('blur', () => this.allNotesOff());
  },

  noteOn(midi) {
    if (this.voices.has(midi)) return;
    AE.ensure();
    const P = this.synthP, ctx = AE.ctx, t = ctx.currentTime;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const o = ctx.createOscillator();
    o.type = P.wave; o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = P.cutoff; f.Q.value = P.res;
    const g = ctx.createGain();
    const a = Math.max(0.003, P.attack), d = Math.max(0.01, P.decay);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, P.vol), t + a);
    g.gain.linearRampToValueAtTime(Math.max(0.0001, P.vol * P.sustain), t + a + d);
    o.connect(f); f.connect(g); g.connect(AE.instrumentBus);
    o.start(t);
    this.voices.set(midi, { o, g });
  },

  noteOff(midi) {
    const v = this.voices.get(midi);
    if (!v) return;
    const ctx = AE.ctx, t = ctx.currentTime, P = this.synthP;
    try {
      const cur = v.g.gain.value;
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setValueAtTime(Math.max(0.0001, cur), t);
      v.g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.02, P.release));
      v.o.stop(t + Math.max(0.02, P.release) + 0.05);
    } catch (e) { /* already stopped */ }
    this.voices.delete(midi);
  },

  allNotesOff() {
    [...this.voices.keys()].forEach(m => this.noteOff(m));
  },

  _bindSynthUI() {
    const bind = (id, key, num = true) => {
      const el = document.getElementById(id);
      el.addEventListener('input', () => {
        this.synthP[key] = num ? parseFloat(el.value) : el.value;
      });
    };
    bind('waveSel', 'wave', false);
    bind('atk', 'attack'); bind('dec', 'decay');
    bind('sus', 'sustain'); bind('rel', 'release');
    bind('cutoff', 'cutoff'); bind('res', 'res'); bind('kvol', 'vol');
    document.getElementById('presetSel').addEventListener('change', e => {
      const p = PRESETS[e.target.value];
      if (!p) return;
      this.synthP = Object.assign({}, p);
      this._reflectParams();
    });
    document.getElementById('presetSave').addEventListener('click', () => {
      const name = prompt('Instrument name:', 'My Instrument ' + (Object.keys(USER_PRESETS).length + 1));
      if (!name) return;
      USER_PRESETS[name] = Object.assign({}, this.synthP);
      localStorage.setItem('ss-presets', JSON.stringify(USER_PRESETS));
      this._fillPresets(name);
      toast('Instrument "' + name + '" saved');
    });
  },

  _reflectParams() {
    const P = this.synthP;
    document.getElementById('waveSel').value = P.wave;
    document.getElementById('atk').value = P.attack;
    document.getElementById('dec').value = P.decay;
    document.getElementById('sus').value = P.sustain;
    document.getElementById('rel').value = P.release;
    document.getElementById('cutoff').value = P.cutoff;
    document.getElementById('res').value = P.res;
    document.getElementById('kvol').value = P.vol;
  },

  _fillPresets(selectName) {
    const sel = document.getElementById('presetSel');
    sel.innerHTML = '';
    Object.keys(PRESETS).concat(Object.keys(USER_PRESETS)).forEach(n => {
      const o = document.createElement('option');
      o.value = n; o.textContent = n;
      if (n === selectName) o.selected = true;
      sel.appendChild(o);
    });
  },

  _bindComputerKeys() {
    const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ';': 16 };
    const active = new Set();
    window.addEventListener('keydown', e => {
      if (e.repeat || e.target.matches('input,select,textarea')) return;
      const n = KEYMAP[e.key.toLowerCase()];
      if (n == null) return;
      const midi = 60 + (parseInt(document.getElementById('octSel').value, 10) || 0) * 12 + n;
      if (active.has(midi)) return;
      active.add(midi);
      this.noteOn(midi);
      const el = document.querySelector(`#piano [data-midi="${n}"]`);
      if (el) el.classList.add('on');
    });
    window.addEventListener('keyup', e => {
      const n = KEYMAP[e.key.toLowerCase()];
      if (n == null) return;
      const midi = 60 + (parseInt(document.getElementById('octSel').value, 10) || 0) * 12 + n;
      active.delete(midi);
      this.noteOff(midi);
      const el = document.querySelector(`#piano [data-midi="${n}"]`);
      if (el) el.classList.remove('on');
    });
  },

  /* ----- drum machine ----- */
  _buildDrums() {
    DRUMS.forEach(d => {
      this.pattern[d.id] = new Array(16).fill(false);
      this.drumVol[d.id] = 0.9;
    });
    // starter groove so it makes sound immediately
    [0, 4, 8, 12].forEach(i => (this.pattern.kick[i] = true));
    [4, 12].forEach(i => (this.pattern.snare[i] = true));
    [0, 2, 4, 6, 8, 10, 12, 14].forEach(i => (this.pattern.chat[i] = true));

    const grid = document.getElementById('drumGrid');
    grid.innerHTML = '';
    DRUMS.forEach(d => {
      const row = document.createElement('div');
      row.className = 'drumRow';
      const name = document.createElement('div');
      name.className = 'dname';
      name.textContent = d.name;
      name.title = 'Click to audition';
      name.addEventListener('click', () => {
        AE.ensure();
        renderDrum(AE.ctx, AE.instrumentBus, AE.ctx.currentTime + 0.02, d.id, this.drumVol[d.id]);
      });
      row.appendChild(name);
      for (let i = 0; i < 16; i++) {
        const s = document.createElement('div');
        s.className = 'step' + (this.pattern[d.id][i] ? ' on' : '');
        s.dataset.drum = d.id;
        s.dataset.step = i;
        s.addEventListener('click', () => {
          this.pattern[d.id][i] = !this.pattern[d.id][i];
          s.classList.toggle('on', this.pattern[d.id][i]);
          if (this.pattern[d.id][i]) {
            AE.ensure();
            renderDrum(AE.ctx, AE.instrumentBus, AE.ctx.currentTime + 0.02, d.id, this.drumVol[d.id]);
          }
        });
        row.appendChild(s);
      }
      const vol = document.createElement('input');
      vol.type = 'range'; vol.min = '0.1'; vol.max = '1'; vol.step = '0.05';
      vol.value = this.drumVol[d.id]; vol.style.width = '70px';
      vol.title = d.name + ' volume';
      vol.addEventListener('input', () => (this.drumVol[d.id] = parseFloat(vol.value)));
      row.appendChild(vol);
      grid.appendChild(row);
    });
    document.getElementById('drumPlay').addEventListener('click', () => this.togglePattern());
    document.getElementById('drumClear').addEventListener('click', () => {
      DRUMS.forEach(d => this.pattern[d.id].fill(false));
      document.querySelectorAll('#drumGrid .step').forEach(s => s.classList.remove('on'));
    });
    document.getElementById('drumToClip').addEventListener('click', () => this.patternToClip());
  },

  togglePattern() {
    if (this.pOn) { this.stopPattern(); return; }
    AE.ensure();
    this.pOn = true;
    this.pStep = 0;
    this.pTime = AE.ctx.currentTime + 0.06;
    document.getElementById('drumPlay').textContent = '⏹ Stop pattern';
    this.pTimer = setInterval(() => this._patternTick(), 25);
  },

  stopPattern() {
    this.pOn = false;
    clearInterval(this.pTimer);
    document.getElementById('drumPlay').textContent = '▶ Play pattern';
    document.querySelectorAll('#drumGrid .step.cur').forEach(s => s.classList.remove('cur'));
  },

  _patternTick() {
    if (!this.pOn) return;
    const spb = 60 / (APP.project ? APP.project.bpm : 120);
    const stepSec = spb / 4;
    while (this.pTime < AE.ctx.currentTime + 0.12) {
      const s = this.pStep % 16;
      for (const d of DRUMS) {
        if (this.pattern[d.id][s]) {
          renderDrum(AE.ctx, AE.instrumentBus, this.pTime, d.id, this.drumVol[d.id]);
        }
      }
      const cur = s;
      setTimeout(() => {
        document.querySelectorAll('#drumGrid .step.cur').forEach(el => el.classList.remove('cur'));
        document.querySelectorAll(`#drumGrid .step[data-step="${cur}"]`).forEach(el => el.classList.add('cur'));
      }, Math.max(0, (this.pTime - AE.ctx.currentTime) * 1000));
      this.pStep++;
      this.pTime += stepSec;
    }
  },

  async patternToBuffer(bars) {
    const spb = 60 / APP.project.bpm;
    const stepSec = spb / 4;
    const dur = bars * 16 * stepSec + 0.15;
    return AE.offlineRender(dur, (oc, dest) => {
      const comp = oc.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 6;
      comp.knee.value = 6;
      comp.connect(dest);
      const bus = oc.createGain();
      bus.gain.value = 0.8;
      bus.connect(comp);
      for (let b = 0; b < bars; b++) {
        for (let i = 0; i < 16; i++) {
          for (const d of DRUMS) {
            if (this.pattern[d.id][i]) {
              renderDrum(oc, bus, b * 16 * stepSec + i * stepSec, d.id, this.drumVol[d.id]);
            }
          }
        }
      }
    });
  },

  async patternToClip() {
    const bars = parseInt(document.getElementById('drumBars').value, 10) || 2;
    try {
      const buf = await this.patternToBuffer(bars);
      const rec = await LIB.addBuffer('Drum Pattern ' + bars + ' bar' + (bars > 1 ? 's' : ''), buf, 'drums');
      const start = APP.playheadBeat();
      APP.addClip(rec.id, APP.project.selectedTrackId || (APP.project.tracks[0] && APP.project.tracks[0].id), start);
      toast('Drum pattern added to the timeline 🥁');
    } catch (e) {
      toast('Render failed: ' + e.message);
    }
  },
};

const PRESETS = {
  'Saw Lead': { wave: 'sawtooth', attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.25, cutoff: 5000, res: 2, vol: 0.35 },
  'Soft Pad': { wave: 'sine', attack: 0.4, decay: 0.5, sustain: 0.9, release: 0.8, cutoff: 2200, res: 1, vol: 0.3 },
  'Pluck': { wave: 'triangle', attack: 0.005, decay: 0.18, sustain: 0.0, release: 0.15, cutoff: 6000, res: 3, vol: 0.5 },
  'Bass': { wave: 'square', attack: 0.005, decay: 0.1, sustain: 0.6, release: 0.1, cutoff: 700, res: 4, vol: 0.4 },
  'Bell': { wave: 'sine', attack: 0.002, decay: 1.2, sustain: 0.0, release: 0.4, cutoff: 9000, res: 1, vol: 0.4 },
};

let USER_PRESETS = {};
try { USER_PRESETS = JSON.parse(localStorage.getItem('ss-presets') || '{}'); } catch (e) { USER_PRESETS = {}; }
