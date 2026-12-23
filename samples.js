/* samples.js — library UI, buffer cache access, starter pack, URL import, Freesound */

const LIB = {
  records: [], // DB records (without buffers)
  previewSrc: null,
  fsAudio: null,
  takeCount: 0,

  init() {
    document.getElementById('libSearch').addEventListener('input', () => this.refreshList());
    document.getElementById('btnStarter').addEventListener('click', () => this.generateStarterPack(true));
    document.getElementById('btnUrl').addEventListener('click', () => this.importURL());
    document.getElementById('fsBtn').addEventListener('click', () => this.freesoundSearch());
    document.getElementById('fsToken').value = localStorage.getItem('ss-fs-token') || '';
    document.getElementById('fsToken').addEventListener('change', e => {
      localStorage.setItem('ss-fs-token', e.target.value.trim());
    });
    this.refreshList();
  },

  /* ---------- buffer access ---------- */
  async getBuffer(id) {
    if (sampleCache.has(id)) return sampleCache.get(id);
    const rec = await DB.get(id);
    if (!rec) return null;
    const data = await this.wavBytes(rec);
    if (!data) return null;
    try {
      const buf = await AE.decode(data);
      sampleCache.set(id, buf);
      return buf;
    } catch (e) { return null; }
  },

  /** Recover old records that were saved with a guessed/wrong MIME type. */
  async wavBytes(rec) {
    const raw = rec.wav || rec.blob || rec.data || rec.buffer;
    if (raw instanceof ArrayBuffer) return raw.slice(0);
    if (raw && typeof raw.arrayBuffer === 'function') {
      const ab = await raw.arrayBuffer();
      if (ab && ab.byteLength > 12) {
        const dv = new DataView(ab);
        const riff = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
        if (riff !== 'RIFF') {
          // Wrong MIME type on stored blob: re-wrap so decodeAudioData accepts it.
          return new Blob([ab], { type: 'audio/wav' }).arrayBuffer();
        }
      }
      return ab;
    }
    return null;
  },

  /* ---------- add / list / delete ---------- */
  async addBuffer(name, buffer, tag) {
    const rec = {
      id: uid(),
      name: name || 'Untitled sample',
      tag: tag || '',
      duration: buffer.duration,
      created: Date.now(),
      wav: AE.encodeWav(buffer),
    };
    sampleCache.set(rec.id, buffer);
    await DB.put(rec);
    this.records.push(rec);
    this.refreshList();
    LAB.onLibraryChange();
    return rec;
  },

  async refreshList() { this.records = await DB.all(); this.refreshListUI(); },

  refreshListUI() {
    const host = document.getElementById('libList');
    const q = (document.getElementById('libSearch').value || '').toLowerCase();
    host.innerHTML = '';
    const list = [...this.records].sort((a, b) => b.created - a.created)
      .filter(r => !q || r.name.toLowerCase().includes(q) || (r.tag || '').includes(q));
    if (!list.length) {
      host.innerHTML = '<p class="hint">No samples yet. Record something, import from the internet, or generate the starter pack.</p>';
      return;
    }
    list.forEach(r => {
      const el = document.createElement('div');
      el.className = 'libItem';
      el.draggable = true;
      el.dataset.id = r.id;
      const tag = document.createElement('span');
      tag.className = 'ltag'; tag.textContent = r.tag || '';
      const name = document.createElement('span');
      name.className = 'lname'; name.textContent = r.name;
      const dur = document.createElement('span');
      dur.className = 'ldur'; dur.textContent = r.duration.toFixed(2) + 's';
      const play = document.createElement('button');
      play.textContent = '▶';
      play.title = 'Preview';
      play.addEventListener('click', () => this.preview(r.id));
      const del = document.createElement('button');
      del.textContent = '✕';
      del.title = 'Delete sample';
      del.addEventListener('click', () => this.deleteSample(r.id));
      el.append(tag, name, dur, play, del);
      el.addEventListener('dragstart', e => {
        e.dataTransfer.setData('text/sample-id', r.id);
        e.dataTransfer.effectAllowed = 'copy';
      });
      host.appendChild(el);
    });
  },

  async deleteSample(id) {
    await DB.del(id);
    sampleCache.delete(id);
    if (APP.project) APP.removeSampleClips(id);
    this.refreshList();
    LAB.onLibraryChange();
  },

  preview(id) {
    AE.ensure();
    if (this.previewSrc) { try { this.previewSrc.stop(); } catch (e) {} }
    this.getBuffer(id).then(buf => {
      if (!buf) return;
      const src = AE.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(AE.master);
      src.start();
      this.previewSrc = src;
    });
  },

  /* ---------- starter pack ---------- */
  async ensureStarterPack() {
    const all = await DB.all();
    if (all.length > 0) return;
    await this.generateStarterPack(false);
  },

  async generateStarterPack(announce) {
    toast('Generating starter pack…');
    const items = [
      ['Kick', 0.4, (c, d, t) => renderDrum(c, d, t, 'kick')],
      ['Snare', 0.4, (c, d, t) => renderDrum(c, d, t, 'snare')],
      ['Hi-hat', 0.4, (c, d, t) => renderDrum(c, d, t, 'chat')],
      ['Open hat', 0.5, (c, d, t) => renderDrum(c, d, t, 'ohat')],
      ['Clap', 0.5, (c, d, t) => renderDrum(c, d, t, 'clap')],
      ['Tom', 0.5, (c, d, t) => renderDrum(c, d, t, 'tom')],
      ['Cowbell', 0.5, (c, d, t) => renderDrum(c, d, t, 'cowbell')],
      ['Bass C', 0.6, (c, d, t) => renderNote(c, d, t, { freq: 65.4, dur: 0.4, wave: 'square', attack: 0.005, decay: 0.2, sustain: 0.5, release: 0.1, cutoff: 600, res: 3, vol: 0.5 })],
      ['Bass G', 0.6, (c, d, t) => renderNote(c, d, t, { freq: 98, dur: 0.4, wave: 'square', attack: 0.005, decay: 0.2, sustain: 0.5, release: 0.1, cutoff: 600, res: 3, vol: 0.5 })],
      ['Pluck C', 0.5, (c, d, t) => renderNote(c, d, t, { freq: 261.6, dur: 0.3, wave: 'triangle', attack: 0.004, decay: 0.25, sustain: 0, release: 0.1, cutoff: 6000, res: 2, vol: 0.5 })],
      ['Chord Cmaj', 0.9, (c, d, t) => [261.6, 329.6, 392].forEach(f => renderNote(c, d, t, { freq: f, dur: 0.6, wave: 'sawtooth', attack: 0.01, decay: 0.3, sustain: 0.5, release: 0.3, cutoff: 3000, res: 1, vol: 0.2 }))],
      ['Pad Amin', 2.2, (c, d, t) => [220, 261.6, 329.6].forEach(f => renderNote(c, d, t, { freq: f, dur: 1.6, wave: 'sine', attack: 0.4, decay: 0.5, sustain: 0.8, release: 0.8, cutoff: 2500, res: 1, vol: 0.22 }))],
      ['Noise Sweep', 1.8, (c, d, t) => {
        const src = c.createBufferSource(); src.buffer = AE.noise(c); src.loop = true;
        const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2;
        f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(8000, t + 1.5);
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.35, t + 1.2);
        g.gain.linearRampToValueAtTime(0.0001, t + 1.7);
        src.connect(f); f.connect(g); g.connect(d);
        src.start(t); src.stop(t + 1.75);
      }],
    ];
    for (const [name, dur, make] of items) {
      try {
        const buf = await AE.offlineRender(dur, (c, d) => make(c, d, 0));
        await this.addBuffer(name, buf, 'starter');
      } catch (e) { console.warn('starter item failed', name, e); }
    }
    toast(announce ? 'Starter pack regenerated (13 samples)' : 'Starter pack ready — drag samples onto the timeline! 🎧');
  },

  /* ---------- internet: URL import ---------- */
  async importURL() {
    const inp = document.getElementById('urlInp');
    const url = inp.value.trim();
    if (!url) return toast('Paste an audio URL first');
    const btn = document.getElementById('btnUrl');
    btn.disabled = true; btn.textContent = 'Downloading…';
    try {
      const buf = await this.fetchAudio(url);
      const name = decodeURIComponent(url.split('/').pop().split('?')[0]).slice(0, 40) || 'Imported sound';
      await this.addBuffer(name, buf, 'import');
      inp.value = '';
      toast('Imported "' + name + '" into your library ✅');
    } catch (e) {
      toast('Failed: ' + e.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Download to library';
    }
  },

  /** Prefer the local zero-dependency proxy (700 KB cap); fall back to direct / public proxies. */
  async fetchAudio(url) {
    const raw = String(url || '').trim();
    if (!raw) throw new Error('No audio URL');
    const isLocalBlob = /^(blob:|data:)/i.test(raw);
    const attempts = [];
    if (!isLocalBlob && /^https?:\/\//i.test(raw) && /^https?:/i.test(location.protocol)) {
      attempts.push({ u: location.origin + '/proxy?url=' + encodeURIComponent(raw), local: true });
    }
    if (isLocalBlob || !raw.startsWith(location.origin)) attempts.push({ u: raw });
    if (!isLocalBlob) {
      attempts.push(
        { u: 'https://corsproxy.io/?url=' + encodeURIComponent(raw) },
        { u: 'https://api.allorigins.win/raw?url=' + encodeURIComponent(raw) },
      );
    }
    let lastErr = null;
    for (const a of attempts) {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 13000);
      try {
        const r = await fetch(a.u, { signal: ctrl.signal });
        if (!r.ok) {
          let msg = 'HTTP ' + r.status;
          try {
            const j = await r.json();
            if (j && j.error) msg = j.error;
          } catch (e) { /* non-JSON error body */ }
          // Never bypass the local 700 KB cap or validation errors via public proxies.
          if (a.local && (r.status === 400 || r.status === 403 || r.status === 413)) {
            throw new Error(msg);
          }
          throw new Error(msg);
        }
        const ab = await r.arrayBuffer();
        if (ab.byteLength > 700000) throw new Error('File is larger than the 700 KB limit');
        if (ab.byteLength < 100) throw new Error('empty response');
        // Some proxies don't send the right content-type; wrap as WAV on decode failure.
        try { return await AE.decode(ab.slice(0)); }
        catch (e1) {
          lastErr = e1;
          try { return await AE.decode(new Blob([ab], { type: 'audio/wav' }).arrayBuffer()); }
          catch (e2) { lastErr = e2; }
        }
      } catch (e) {
        lastErr = e;
        if (a.local && (e.name === 'AbortError' || /700 KB|larger than|Invalid|Private|Only http/i.test(e.message || ''))) {
          throw e; // keep local limit/validation errors intact
        }
      } finally { clearTimeout(timeout); }
    }
    throw new Error(lastErr && /decode/i.test(lastErr.message || '')
      ? 'Downloaded but could not decode as audio (is it a direct audio link?)'
      : (lastErr && !/^HTTP|Failed to fetch/i.test(lastErr.message || '') ? lastErr.message
        : 'Could not fetch (bad URL or blocked). Use a direct link to an mp3/wav file.'));
  },

  /* ---------- internet: Freesound ---------- */
  fsPreviews(s) {
    const p = (s && s.previews) || {};
    return [p['preview-hq-mp3'], p['preview-lq-mp3']].filter(Boolean);
  },

  fsProxyUrl(url) {
    return /^https?:/i.test(location.protocol) && /^https?:\/\//i.test(url) && !url.startsWith(location.origin)
      ? location.origin + '/proxy?url=' + encodeURIComponent(url)
      : url;
  },

  async freesoundSearch() {
    const token = document.getElementById('fsToken').value.trim();
    const q = document.getElementById('fsQuery').value.trim();
    const host = document.getElementById('fsResults');
    if (!token) return toast('Enter your free Freesound API token first');
    if (!q) return toast('Type something to search');
    localStorage.setItem('ss-fs-token', token);
    host.innerHTML = '<p class="hint">Searching…</p>';
    try {
      const url = 'https://freesound.org/apiv2/search/text/?query=' + encodeURIComponent(q) +
        '&fields=id,name,previews,duration,username&page_size=20&token=' + encodeURIComponent(token);
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      if (!data.results || !data.results.length) { host.innerHTML = '<p class="hint">No results.</p>'; return; }
      host.innerHTML = '';
      data.results.forEach(s => {
        const el = document.createElement('div');
        el.className = 'fsItem';
        const nm = document.createElement('span');
        nm.className = 'fname';
        nm.textContent = (s.name || 'untitled').slice(0, 46);
        nm.title = (s.name || '') + ' — by ' + (s.username || '?');
        const du = document.createElement('span');
        du.className = 'fdur';
        du.textContent = (s.duration || 0).toFixed(1) + 's';
        const play = document.createElement('button');
        play.textContent = '▶';
        play.addEventListener('click', () => {
          const prev = this.fsPreviews(s)[0];
          if (!prev) return toast('No preview available');
          if (this.fsAudio) { this.fsAudio.pause(); this.fsAudio = null; }
          this.fsAudio = new Audio(this.fsProxyUrl(prev));
          this.fsAudio.play().catch(() => toast('Preview blocked — try adding it instead'));
        });
        const add = document.createElement('button');
        add.textContent = '➕';
        add.title = 'Add to library';
        add.addEventListener('click', async () => {
          const prevs = this.fsPreviews(s);
          if (!prevs.length) return toast('No preview available for this sound');
          add.disabled = true;
          try {
            let buf = null, lastErr = null;
            for (const prev of prevs) {
              try { buf = await this.fetchAudio(prev); break; }
              catch (e) { lastErr = e; }
            }
            if (!buf) throw lastErr || new Error('Could not download preview');
            await this.addBuffer((s.name || 'freesound').slice(0, 40), buf, 'freesound');
            toast('Added "' + (s.name || 'sound') + '" to library ✅');
          } catch (e) {
            toast('Add failed: ' + e.message);
          } finally { add.disabled = false; }
        });
        el.append(nm, du, play, add);
        host.appendChild(el);
      });
    } catch (e) {
      host.innerHTML = '<p class="hint">Search failed: ' + e.message + '</p>';
    }
  },
};
