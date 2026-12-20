/* timeline.js — multi-track song editor: tracks, clips, drag & drop, playhead, ruler */

const COLORS = ['#7c5cff', '#4ade80', '#38bdf8', '#f472b6', '#facc15', '#fb923c', '#34d399', '#e879f9'];

const TL = {
  ppb: 24, // pixels per beat
  drag: null, // active clip-drag state

  init() {
    document.getElementById('btnAddTrack').addEventListener('click', () => {
      APP.project.tracks.push(mkTrack('Track ' + (APP.project.tracks.length + 1), APP.project.tracks.length));
      APP.autosave();
      this.render();
    });
    document.getElementById('btnZoomIn').addEventListener('click', () => { this.ppb = Math.min(96, this.ppb * 1.3); this.render(); });
    document.getElementById('btnZoomOut').addEventListener('click', () => { this.ppb = Math.max(6, this.ppb / 1.3); this.render(); });
    this.render();
  },

  songBeats() {
    let m = 64;
    for (const t of APP.project.tracks) {
      for (const c of t.clips) m = Math.max(m, c.start + c.dur);
    }
    return Math.ceil((m + 8) / 4) * 4;
  },

  anyClips() {
    return APP.project.tracks.some(t => t.clips.length);
  },

  snap(beat, noSnap) {
    return noSnap ? beat : Math.round(beat * 4) / 4;
  },

  render() { this.renderTracks(); this.renderRuler(); this.updatePlayhead(); },

  renderRuler() {
    const ruler = document.getElementById('ruler');
    const W = this.songBeats() * this.ppb;
    ruler.style.width = W + 'px';
    ruler.innerHTML = '';
    for (let bar = 0; bar * 4 < this.songBeats(); bar++) {
      const m = document.createElement('div');
      m.className = 'barMark';
      m.style.left = (bar * 4 * this.ppb) + 'px';
      m.textContent = bar + 1;
      ruler.appendChild(m);
    }
    ruler.onmousedown = e => {
      const seek = ev => {
        const rect = ruler.getBoundingClientRect();
        const beat = Math.max(0, (ev.clientX - rect.left) / this.ppb);
        APP.seek(Math.min(beat, this.songBeats()));
      };
      seek(e);
      const mv = ev => seek(ev);
      const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
      window.addEventListener('mousemove', mv);
      window.addEventListener('mouseup', up);
    };
  },

  renderTracks() {
    const host = document.getElementById('tracks');
    host.innerHTML = '';
    for (const tr of APP.project.tracks) {
      const row = document.createElement('div');
      row.className = 'trackRow' + (tr.id === APP.project.selectedTrackId ? ' selected' : '');
      row.dataset.track = tr.id;

      const head = document.createElement('div');
      head.className = 'trackHead';
      head.style.setProperty('--tc', tr.color);
      const r1 = document.createElement('div');
      r1.className = 'trow1';
      const name = document.createElement('input');
      name.className = 'tname';
      name.value = tr.name;
      name.addEventListener('change', () => { tr.name = name.value; APP.autosave(); });
      name.addEventListener('click', e => e.stopPropagation());
      const mute = document.createElement('button');
      mute.textContent = tr.muted ? '🔇' : '🔊';
      mute.title = 'Mute / unmute';
      mute.addEventListener('click', e => {
        e.stopPropagation();
        tr.muted = !tr.muted;
        mute.textContent = tr.muted ? '🔇' : '🔊';
        APP.autosave();
      });
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = 'Delete track';
      del.addEventListener('click', e => {
        e.stopPropagation();
        if (tr.clips.length && !confirm('Delete track "' + tr.name + '" and its ' + tr.clips.length + ' clip(s)?')) return;
        APP.project.tracks = APP.project.tracks.filter(t => t.id !== tr.id);
        if (APP.project.selectedTrackId === tr.id) APP.project.selectedTrackId = null;
        APP.autosave();
        TL.render();
      });
      r1.append(name, mute, del);
      const r2 = document.createElement('div');
      r2.className = 'trow2';
      const gain = document.createElement('input');
      gain.type = 'range'; gain.min = '0'; gain.max = '1.4'; gain.step = '0.05'; gain.value = tr.gain;
      gain.addEventListener('input', () => { tr.gain = parseFloat(gain.value); APP.autosave(); });
      gain.addEventListener('click', e => e.stopPropagation());
      const gl = document.createElement('span');
      gl.textContent = 'vol'; gl.style.color = '#8a92a6'; gl.style.fontSize = '11px';
      r2.append(gl, gain);
      head.append(r1, r2);
      head.addEventListener('click', () => {
        APP.project.selectedTrackId = tr.id;
        document.querySelectorAll('.trackRow').forEach(r => r.classList.toggle('selected', r.dataset.track === tr.id));
        APP.autosave();
      });

      const area = document.createElement('div');
      area.className = 'clipArea';
      area.style.width = (this.songBeats() * this.ppb) + 'px';
      area.style.setProperty('--beat-width', this.ppb + 'px');
      area.style.setProperty('--bar-width', (this.ppb * 4) + 'px');
      area.dataset.track = tr.id;
      this.bindDrop(area, tr);
      for (const clip of tr.clips) area.appendChild(this.clipEl(tr, clip));

      row.append(head, area);
      host.appendChild(row);
    }
    document.getElementById('tlInner').style.width = (170 + this.songBeats() * this.ppb) + 'px';
    const clipCount = APP.project.tracks.reduce((count, track) => count + track.clips.length, 0);
    document.getElementById('arrangementMeta').textContent =
      APP.project.tracks.length + ' tracks · ' + clipCount + ' clips · ' + (this.songBeats() / 4) + ' bars';
    this.updatePlayhead();
  },

  clipEl(tr, clip) {
    const el = document.createElement('div');
    el.className = 'clip' + (clip.id === APP.selectedClipId ? ' selected' : '');
    el.dataset.clip = clip.id;
    el.style.setProperty('--cc', tr.color);
    el.style.left = (clip.start * this.ppb) + 'px';
    el.style.width = Math.max(8, clip.dur * this.ppb) + 'px';

    const cv = document.createElement('canvas');
    cv.width = 256; cv.height = 60;
    el.appendChild(cv);
    const nm = document.createElement('span');
    nm.className = 'cname';
    nm.textContent = (LIB.records.find(r => r.id === clip.sampleId) || { name: 'missing' }).name;
    el.appendChild(nm);
    const dup = document.createElement('span');
    dup.className = 'cdup'; dup.textContent = '⧉'; dup.title = 'Duplicate';
    const del = document.createElement('span');
    del.className = 'cdel'; del.textContent = '✕'; del.title = 'Delete';
    el.append(dup, del);

    const buffer = sampleCache.get(clip.sampleId);
    if (buffer) this.drawClipWave(cv, buffer, clip);

    el.addEventListener('click', e => {
      if (e.target === dup) {
        const c2 = JSON.parse(JSON.stringify(clip));
        c2.id = uid();
        c2.start = clip.start + clip.dur;
        tr.clips.push(c2);
        APP.autosave();
        TL.renderTracks();
        return;
      }
      if (e.target === del) { return; } // handled by mousedown? keep simple below
      APP.selectedClipId = clip.id;
      document.querySelectorAll('.clip').forEach(c => c.classList.toggle('selected', c.dataset.clip === clip.id));
      APP.refreshClipInspector();
    });
    el.addEventListener('dblclick', () => LIB.preview(clip.sampleId));
    del.addEventListener('click', e => {
      e.stopPropagation();
      tr.clips = tr.clips.filter(c => c.id !== clip.id);
      if (APP.selectedClipId === clip.id) APP.selectedClipId = null;
      APP.autosave();
      TL.renderTracks();
      APP.refreshClipInspector();
    });

    // drag to move / edge to resize
    el.addEventListener('mousedown', e => {
      if (e.target === del || e.target === dup || e.button !== 0) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const zone = (e.clientX > rect.right - 8) ? 'resize' : 'move';
      const grabOffset = e.clientX - rect.left;
      this.drag = { clip, tr, el, zone, grabOffset };
      el.style.cursor = zone === 'resize' ? 'ew-resize' : 'grabbing';
    });
    return el;
  },

  drawClipWave(cv, buffer, clip) {
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    const data = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const rate = Math.max(0.25, Math.min(4, clip.rate || 1));
    const i0 = Math.max(0, Math.floor(clip.offset * sr));
    const i1 = Math.min(data.length, i0 + Math.floor(clip.dur * (60 / APP.project.bpm) * sr * rate));
    g.fillStyle = 'rgba(255,255,255,0.9)';
    const span = Math.max(1, i1 - i0);
    for (let x = 0; x < W; x++) {
      let min = 1, max = -1;
      const a = i0 + Math.floor((x / W) * span);
      const b = i0 + Math.floor(((x + 1) / W) * span);
      const stp = Math.max(1, Math.floor((b - a) / 60));
      for (let i = a; i < Math.min(b, data.length); i += stp) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      if (min > max) { min = max = 0; }
      g.fillRect(x, H / 2 + min * (H / 2), 1, Math.max(1, (max - min) * (H / 2)));
    }
  },

  bindDrop(area, tr) {
    area.addEventListener('dragover', e => {
      if ([...e.dataTransfer.types].includes('text/sample-id')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    area.addEventListener('drop', async e => {
      const id = e.dataTransfer.getData('text/sample-id');
      if (!id) return;
      e.preventDefault();
      const rect = area.getBoundingClientRect();
      const beat = this.snap(Math.max(0, (e.clientX - rect.left) / this.ppb), e.shiftKey);
      const buf = await LIB.getBuffer(id);
      if (!buf) return toast('Sample could not be loaded');
      const spb = 60 / APP.project.bpm;
      APP.addClip(id, tr.id, beat, buf.duration / spb);
      toast('Clip added to "' + tr.name + '"');
    });
  },

  // window-level drag handling (clip move/resize)
  onWindowMouseMove(e) {
    if (!this.drag) return;
    const { clip, tr, el, zone, grabOffset } = this.drag;
    const rows = [...document.querySelectorAll('.trackRow')];
    const row = rows.find(r => {
      const rect = r.getBoundingClientRect();
      return e.clientY >= rect.top && e.clientY <= rect.bottom;
    });
    const area = row && row.querySelector('.clipArea');
    if (!area) return;
    const rect = area.getBoundingClientRect();
    if (zone === 'move') {
      const beat = this.snap(Math.max(0, (e.clientX - rect.left - grabOffset) / this.ppb), e.shiftKey);
      clip.start = beat;
      if (row.dataset.track !== tr.id) {
        tr.clips = tr.clips.filter(c => c.id !== clip.id);
        const dest = APP.project.tracks.find(t => t.id === row.dataset.track);
        dest.clips.push(clip);
        this.drag.tr = dest;
      }
      el.style.left = (clip.start * this.ppb) + 'px';
      el.style.setProperty('--cc', this.drag.tr.color);
    } else {
      const beat = this.snap(Math.max(clip.start + 0.25, (e.clientX - rect.left) / this.ppb), e.shiftKey);
      clip.dur = beat - clip.start;
      el.style.width = Math.max(8, clip.dur * this.ppb) + 'px';
    }
  },

  onWindowMouseUp() {
    if (!this.drag) return;
    this.drag.el.style.cursor = 'grab';
    this.drag = null;
    APP.autosave();
    // full re-render to normalize (row move etc.)
    this.renderTracks();
    APP.refreshClipInspector();
  },

  updatePlayhead() {
    const ph = document.getElementById('playhead');
    const beat = APP.playing ? APP.playheadBeat() : APP.project.playhead;
    const inner = document.getElementById('tlInner');
    ph.style.left = (170 + beat * this.ppb) + 'px';
    ph.style.height = (inner.offsetHeight - 26) + 'px';
  },
};

function mkTrack(name, i) {
  return {
    id: uid(), name, color: COLORS[i % COLORS.length],
    gain: 1, muted: false, clips: [],
  };
}
