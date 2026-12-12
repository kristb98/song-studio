/* app.js — project state, transport, playback scheduler, metronome, loop, autosave, export */

const APP = {
  project: null,
  playing: false,
  selectedClipId: null,
  ctxTime: 0,      // ctx.currentTime when startBeat was played
  startBeat: 0,    // song beat at ctxTime
  lastBeat: 0,     // scheduling frontier (song beats)
  sources: [],
  _timer: null, _raf: null,

  /* ---------- lifecycle ---------- */
  async init() {
    await DB.open();
    this.loadProject();
    TL.init();
    LIB.init();
    INST.init();
    LAB.init();
    REC.init();
    LAB.onLibraryChange();
    await LIB.ensureStarterPack();
    await LIB.refreshList();
    TL.render();
    this._bindUI();
    window.addEventListener('beforeunload', () => this.autosave());
    toast('Welcome! Drag samples onto tracks, hit Space to play 🎧');
  },

  defaultProject() {
    const p = {
      version: 1, name: 'My Song', bpm: 120, metronome: false, loop: false, playhead: 0,
      selectedTrackId: null, tracks: [],
    };
    p.tracks.push(mkTrack('Drums', 0), mkTrack('Instruments', 1), mkTrack('Vocals / Lyrics', 2));
    p.selectedTrackId = p.tracks[1].id;
    return p;
  },

  loadProject() {
    let p = null;
    try { p = JSON.parse(localStorage.getItem('ss-project') || 'null'); } catch (e) {}
    if (!p || !Array.isArray(p.tracks) || !p.tracks.length) p = this.defaultProject();
    if (typeof p.bpm !== 'number' || p.bpm < 40 || p.bpm > 240) p.bpm = 120;
    p.metronome = !!p.metronome;
    p.loop = !!p.loop;
    p.playhead = Math.max(0, p.playhead || 0);
    if (!p.selectedTrackId && p.tracks[0]) p.selectedTrackId = p.tracks[0].id;
    p.tracks.forEach(t => {
      t.gain = t.gain == null ? 1 : t.gain;
      t.muted = !!t.muted;
      t.clips = Array.isArray(t.clips) ? t.clips.filter(c => c && c.sampleId) : [];
    });
    this.project = p;
    document.getElementById('projName').value = p.name;
    document.getElementById('bpmInp').value = p.bpm;
    document.getElementById('chkMet').checked = p.metronome;
    document.getElementById('chkLoop').checked = p.loop;
  },

  autosave() {
    if (!this.project) return;
    try { localStorage.setItem('ss-project', JSON.stringify(this.project)); } catch (e) {}
  },

  /* ---------- transport ---------- */
  _bindUI() {
    const play = () => (this.playing ? this.pause() : this.play());
    document.getElementById('btnPlay').addEventListener('click', play);
    document.getElementById('btnStop').addEventListener('click', () => this.stop());
    document.getElementById('btnRew').addEventListener('click', () => {
      this.seek(0);
      if (this.playing) { this.stop(); this.play(); }
    });
    document.getElementById('bpmInp').addEventListener('change', e => {
      const v = Math.min(240, Math.max(40, parseInt(e.target.value, 10) || 120));
      e.target.value = v;
      this.project.bpm = v;
      this.autosave();
      TL.renderTracks(); // clip waveforms depend on spb
    });
    document.getElementById('chkMet').addEventListener('change', e => { this.project.metronome = e.target.checked; this.autosave(); });
    document.getElementById('chkLoop').addEventListener('change', e => { this.project.loop = e.target.checked; this.autosave(); });
    document.getElementById('projName').addEventListener('change', e => { this.project.name = e.target.value; this.autosave(); });
    document.getElementById('btnExport').addEventListener('click', () => this.exportWav());

    // tabs
    const tabBtns = container => {
      container.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        container.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
      }));
    };
    document.querySelectorAll('#sideTabs button').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#sideTabs button').forEach(x => x.classList.toggle('active', x === b));
      document.getElementById('tabLib').hidden = b.dataset.tab !== 'lib';
      document.getElementById('tabNet').hidden = b.dataset.tab !== 'net';
    }));
    document.querySelectorAll('#bottomTabs button').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#bottomTabs button').forEach(x => x.classList.toggle('active', x === b));
      for (const id of ['keys', 'drums', 'rec', 'lab']) {
        document.getElementById('btab' + id.charAt(0).toUpperCase() + id.slice(1)).hidden = b.dataset.btab !== id;
      }
      if (b.dataset.btab === 'keys') INST.allNotesOff();
    }));
    tabBtns; // noop (logic inlined above)

    // quick links
    document.getElementById('btnGoRec').addEventListener('click', () => {
      document.querySelector('#bottomTabs button[data-btab="rec"]').click();
    });
    document.getElementById('btnGoLab').addEventListener('click', () => {
      document.querySelector('#bottomTabs button[data-btab="lab"]').click();
    });

    // clip drag on window
    window.addEventListener('mousemove', e => TL.onWindowMouseMove(e));
    window.addEventListener('mouseup', () => TL.onWindowMouseUp());

    // keyboard shortcuts
    window.addEventListener('keydown', e => {
      if (e.target.matches('input,select,textarea')) return;
      if (e.code === 'Space') { e.preventDefault(); play(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedClipId) {
        this.deleteSelectedClip();
      }
    });
  },

  spb() { return 60 / this.project.bpm; },

  playheadBeat() {
    if (!this.playing) return this.project.playhead;
    const beat = this.startBeat + (AE.ctx.currentTime - this.ctxTime) / this.spb();
    const end = TL.songBeats();
    if (this.project.loop && end > 0) return beat % end;
    return beat;
  },

  seek(beat) {
    if (!this.playing) {
      this.project.playhead = beat;
      TL.updatePlayhead();
      this.autosave();
    }
  },

  async preload() {
    const ids = new Set();
    for (const t of this.project.tracks) for (const c of t.clips) ids.add(c.sampleId);
    let missing = 0;
    for (const id of ids) {
      const b = await LIB.getBuffer(id);
      if (!b) missing++;
    }
    return missing;
  },

  async play() {
    if (this.playing) return;
    AE.ensure();
    const missing = await this.preload();
    if (missing) toast(missing + ' missing sample(s) were skipped');
    TL.renderTracks(); // waveforms now cached
    this.playing = true;
    this.startBeat = this.project.playhead;
    this.ctxTime = AE.ctx.currentTime + 0.08;
    this.lastBeat = this.startBeat;
    this.sources = [];
    document.getElementById('btnPlay').textContent = '⏸';
    this._timer = setInterval(() => this._schedule(), 25);
    const tick = () => {
      if (!this.playing) return;
      TL.updatePlayhead();
      this._raf = requestAnimationFrame(tick);
    };
    tick();
  },

  pause() {
    this.project.playhead = this.playheadBeat();
    this._haltSources();
    this.playing = false;
    clearInterval(this._timer);
    cancelAnimationFrame(this._raf);
    document.getElementById('btnPlay').textContent = '▶';
    this.autosave();
    TL.updatePlayhead();
  },

  stop() {
    if (this.playing) this.pause();
    this.seek(0);
  },

  _haltSources() {
    this.sources.forEach(s => { try { s.stop(); } catch (e) {} });
    this.sources = [];
  },

  _schedule() {
    const spb = this.spb();
    const now = AE.ctx.currentTime;
    const horizon = now + 0.16;
    const songEnd = TL.songBeats();
    let b1 = this.startBeat + (horizon - this.ctxTime) / spb;
    const b0 = this.lastBeat;

    // schedule [b0, min(b1, songEnd))
    const end = Math.min(b1, songEnd);
    if (end > b0) {
      const absB0 = this.ctxTime + (b0 - this.startBeat) * spb;
      this._scheduleRange(b0, end, absB0);
      this.lastBeat = end;
    }

    if (b1 >= songEnd) {
      if (this.project.loop && songEnd > 0) {
        // wrap origin so scheduling continues seamlessly from beat 0
        this.ctxTime += (songEnd - this.startBeat) * spb;
        this.startBeat = 0;
        this.lastBeat = 0;
      } else {
        // let playback run out naturally
        setTimeout(() => { if (this.playing && this.playheadBeat() >= songEnd - 0.01) this.pause(); }, (this.ctxTime + (songEnd - this.startBeat) * spb - now) * 1000 + 200);
        clearInterval(this._timer);
        this._timer = null;
      }
    }
  },

  _scheduleRange(b0, b1, absB0) {
    const spb = this.spb();
    for (const tr of this.project.tracks) {
      if (tr.muted) continue;
      for (const c of tr.clips) {
        if (c.start >= b0 && c.start < b1) {
          const buffer = sampleCache.get(c.sampleId);
          if (!buffer) continue;
          const when = absB0 + (c.start - b0) * spb;
          this._playClip(buffer, c, tr, when, spb);
        }
      }
    }
    if (this.project.metronome) {
      const k0 = Math.ceil(b0), k1 = Math.floor(b1 - 0.0001);
      for (let k = k0; k <= k1; k++) {
        const t = absB0 + (k - b0) * spb;
        const accent = (k % 4 === 0);
        const o = AE.ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = accent ? 1500 : 1000;
        const g = AE.ctx.createGain();
        g.gain.setValueAtTime(accent ? 0.12 : 0.07, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
        o.connect(g); g.connect(AE.master);
        o.start(t); o.stop(t + 0.05);
        this.sources.push(o);
      }
    }
  },

  _playClip(buffer, clip, track, when, spb) {
    const src = AE.ctx.createBufferSource();
    src.buffer = buffer;
    const g = AE.ctx.createGain();
    g.gain.value = (clip.gain == null ? 1 : clip.gain) * (track.gain == null ? 1 : track.gain);
    src.connect(g); g.connect(AE.master);
    const maxDur = Math.max(0.02, buffer.duration - (clip.offset || 0));
    src.start(when, clip.offset || 0, Math.min(clip.dur * spb, maxDur));
    this.sources.push(src);
  },

  /* ---------- clips ---------- */
  addClip(sampleId, trackId, startBeat, durBeats) {
    const tr = this.project.tracks.find(t => t.id === trackId) || this.project.tracks[0];
    if (!tr) return;
    const buf = sampleCache.get(sampleId);
    let dur = durBeats;
    if (dur == null) dur = buf ? buf.duration / this.spb() : 4;
    tr.clips.push({
      id: uid(), sampleId,
      start: Math.max(0, startBeat),
      dur: Math.max(0.25, dur),
      offset: 0, gain: 1,
    });
    this.autosave();
    TL.renderTracks();
  },

  removeSampleClips(sampleId) {
    for (const t of this.project.tracks) t.clips = t.clips.filter(c => c.sampleId !== sampleId);
    this.autosave();
    TL.renderTracks();
  },

  deleteSelectedClip() {
    for (const t of this.project.tracks) {
      const n = t.clips.length;
      t.clips = t.clips.filter(c => c.id !== this.selectedClipId);
      if (t.clips.length !== n) {
        this.selectedClipId = null;
        this.autosave();
        TL.renderTracks();
        return;
      }
    }
  },

  /* ---------- export ---------- */
  async exportWav() {
    if (!TL.anyClips()) return toast('Add some clips to the timeline first!');
    const missing = await this.preload();
    if (missing) toast(missing + ' missing sample(s) were skipped');
    const spb = this.spb();
    const songEnd = TL.songBeats();
    const sr = 44100;
    const oc = new OfflineAudioContext(2, Math.ceil((songEnd * spb + 0.4) * sr), sr);
    const comp = oc.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 6;
    comp.knee.value = 6;
    comp.connect(oc.destination);
    const bus = oc.createGain();
    bus.gain.value = 0.9;
    bus.connect(comp);
    for (const tr of this.project.tracks) {
      if (tr.muted) continue;
      for (const c of tr.clips) {
        const buffer = sampleCache.get(c.sampleId);
        if (!buffer) continue;
        const src = oc.createBufferSource();
        src.buffer = buffer;
        const g = oc.createGain();
        g.gain.value = (c.gain == null ? 1 : c.gain) * (tr.gain == null ? 1 : tr.gain);
        src.connect(g); g.connect(bus);
        const maxDur = Math.max(0.02, buffer.duration - (c.offset || 0));
        src.start(c.start * spb, c.offset || 0, Math.min(c.dur * spb, maxDur));
      }
    }
    try {
      const rendered = await oc.startRendering();
      const name = (this.project.name || 'song').replace(/[^\w\- ]+/g, '') || 'song';
      AE.download(AE.encodeWav(rendered), name + '.wav');
      toast('Exported "' + name + '.wav" 🎉');
    } catch (e) {
      toast('Export failed: ' + e.message);
    }
  },
};

// expose modules (useful for debugging/automation)
window.AE = AE; window.DB = DB; window.LIB = LIB; window.INST = INST;
window.LAB = LAB; window.REC = REC; window.TL = TL; window.APP = APP;
window.sampleCache = sampleCache; window.mkTrack = mkTrack;

window.addEventListener('DOMContentLoaded', () => APP.init());
