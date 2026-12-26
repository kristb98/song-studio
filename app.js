/* app.js — project state, transport, playback scheduler, metronome, loop, autosave, export */

const APP = {
  project: null,
  songId: null,
  songs: [],
  _saveErrorShown: false,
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
    this.loadSongs();
    TL.init();
    LIB.init();
    INST.init();
    LAB.init();
    REC.init();
    LAB.onLibraryChange();
    await LIB.ensureStarterPack();
    await LIB.refreshList();
    await this.loadSongSamples(this.songId);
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

  normalizeProject(project) {
    let p = project && typeof project === 'object' && Array.isArray(project.tracks) && project.tracks.length
      ? project
      : this.defaultProject();
    p = JSON.parse(JSON.stringify(p));
    if (typeof p.name !== 'string' || !p.name.trim()) p.name = 'My Song';
    if (typeof p.bpm !== 'number' || p.bpm < 40 || p.bpm > 240) p.bpm = 120;
    p.metronome = !!p.metronome;
    p.loop = !!p.loop;
    p.playhead = Math.max(0, p.playhead || 0);
    p.tracks = p.tracks.filter(t => t && typeof t === 'object');
    if (!p.tracks.length) p = this.defaultProject();
    if (!p.selectedTrackId && p.tracks[0]) p.selectedTrackId = p.tracks[0].id;
    p.tracks.forEach(t => {
      t.gain = t.gain == null ? 1 : t.gain;
      t.muted = !!t.muted;
      t.clips = Array.isArray(t.clips)
        ? t.clips.filter(c => c && c.sampleId).map(c => ({
            ...c,
            rate: c.rate == null ? (c.speed == null ? 1 : c.speed) : c.rate,
            detune: c.detune == null ? 0 : c.detune,
            gain: c.gain == null ? 1 : c.gain,
            offset: c.offset || 0,
          }))
        : [];
    });
    return p;
  },

  loadSongs() {
    let stored = null;
    try { stored = JSON.parse(localStorage.getItem('ss-songs') || 'null'); }
    catch (e) { console.warn('Could not read saved songs', e); }

    if (stored && Array.isArray(stored.songs)) {
      this.songs = stored.songs
        .filter(item => item && typeof item.id === 'string' && item.project)
        .map(item => ({ id: item.id, project: this.normalizeProject(item.project) }));
    }
    if (!this.songs.length) {
      let legacy = null;
      try { legacy = JSON.parse(localStorage.getItem('ss-project') || 'null'); }
      catch (e) { console.warn('Could not read the previous song', e); }
      this.songs = [{ id: uid(), project: this.normalizeProject(legacy) }];
    }

    const activeId = stored && this.songs.some(item => item.id === stored.activeId)
      ? stored.activeId
      : this.songs[0].id;
    this.activateSong(activeId, true);
    this.updateSongList();
    this.autosave();
  },

  setProjectControls() {
    document.getElementById('projName').value = this.project.name;
    document.getElementById('bpmInp').value = this.project.bpm;
    document.getElementById('chkMet').checked = this.project.metronome;
    document.getElementById('chkLoop').checked = this.project.loop;
  },

  updateSongList() {
    const select = document.getElementById('songSelect');
    if (!select) return;
    select.replaceChildren();
    this.songs.forEach(item => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.project.name;
      select.appendChild(option);
    });
    select.value = this.songId;
  },

  uniqueSongName(base, exceptId) {
    if (!this.songNameExists(base, exceptId)) return base;
    let suffix = 2;
    while (this.songNameExists(base + ' (' + suffix + ')', exceptId)) suffix++;
    return base + ' (' + suffix + ')';
  },

  activateSong(id, initial) {
    const item = this.songs.find(song => song.id === id);
    if (!item) return;
    if (!initial && id === this.songId) return;
    if (!initial) {
      if (this.playing) this.pause();
      this.autosave();
    }
    this.songId = item.id;
    this.project = this.normalizeProject(item.project);
    item.project = this.project;
    this.selectedClipId = null;
    this.setProjectControls();
    this.updateSongList();
    if (!initial) {
      TL.render();
      this.refreshClipInspector();
      this.loadSongSamples(this.songId);
    }
  },

  songNameExists(name, exceptId) {
    const normalized = name.trim().toLocaleLowerCase();
    return this.songs.some(item => item.id !== exceptId &&
      item.project.name.trim().toLocaleLowerCase() === normalized);
  },

  createSong() {
    const name = prompt('Name your new song:', this.uniqueSongName('My Song'));
    if (name === null) return;
    const trimmedName = name.trim();
    if (!trimmedName) return toast('Enter a song name');
    if (this.songNameExists(trimmedName)) return toast('A song with that name already exists');
    this.autosave();
    const project = this.defaultProject();
    project.name = trimmedName;
    const id = uid();
    this.songs.push({ id, project });
    this.activateSong(id);
    this.autosave();
  },

  saveSongAs() {
    const name = prompt('Save this song as:', this.uniqueSongName((this.project.name || 'My Song') + ' copy'));
    if (name === null) return;
    const trimmedName = name.trim();
    if (!trimmedName) return toast('Enter a song name');
    if (this.songNameExists(trimmedName)) return toast('A song with that name already exists');
    this.autosave();
    const project = JSON.parse(JSON.stringify(this.project));
    const id = uid();
    project.name = trimmedName;
    this.songs.push({ id, project });
    this.activateSong(id);
    this.autosave();
    toast('Saved song "' + trimmedName + '"');
  },

  autosave() {
    if (!this.project || !this.songId) return;
    const nameInput = document.getElementById('projName');
    const bpmInput = document.getElementById('bpmInp');
    const metInput = document.getElementById('chkMet');
    const loopInput = document.getElementById('chkLoop');
    if (nameInput && nameInput.value.trim()) this.project.name = nameInput.value.trim();
    if (bpmInput) {
      const bpm = parseInt(bpmInput.value, 10);
      if (bpm >= 40 && bpm <= 240) this.project.bpm = bpm;
    }
    if (metInput) this.project.metronome = metInput.checked;
    if (loopInput) this.project.loop = loopInput.checked;
    const item = this.songs.find(song => song.id === this.songId);
    if (!item) return;
    item.project = this.project;
    try {
      localStorage.setItem('ss-songs', JSON.stringify({
        activeId: this.songId,
        songs: this.songs,
      }));
      this._saveErrorShown = false;
    } catch (e) {
      console.error('Could not save songs', e);
      if (!this._saveErrorShown) {
        toast('Song could not be saved. Check available browser storage.');
        this._saveErrorShown = true;
      }
    }
  },

  arrangementSampleIds(project) {
    return [...new Set(project.tracks.flatMap(track => track.clips.map(clip => clip.sampleId)))];
  },

  bytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  },

  base64ToBytes(encoded) {
    if (typeof encoded !== 'string' || !encoded.length || encoded.length % 4 !== 0 ||
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new Error('A sample has invalid base64 audio data');
    }
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  },

  validateArrangementFile(data) {
    const fail = message => { throw new Error(message); };
    if (!data || typeof data !== 'object' || data.format !== 'song-studio-arrangement' ||
        data.version !== 1 || !data.project || typeof data.project !== 'object') {
      fail('This is not a supported Song Studio arrangement JSON file');
    }
    const project = data.project;
    if (project.version !== 1 || typeof project.name !== 'string' || !project.name.trim() || project.name.length > 120 ||
        !Number.isInteger(project.bpm) || project.bpm < 40 || project.bpm > 240 ||
        typeof project.metronome !== 'boolean' || typeof project.loop !== 'boolean' ||
        !Number.isFinite(project.playhead) || project.playhead < 0 ||
        !Array.isArray(project.tracks) || project.tracks.length < 1 || project.tracks.length > 100 ||
        !Array.isArray(data.samples) || data.samples.length > 10000) {
      fail('The arrangement has invalid song settings or track data');
    }
    const trackIds = new Set();
    let clipCount = 0;
    project.tracks.forEach(track => {
      if (!track || typeof track.id !== 'string' || !track.id || track.id.length > 100 ||
          trackIds.has(track.id) || typeof track.name !== 'string' || track.name.length > 120 ||
          typeof track.color !== 'string' || !/^#[\da-f]{6}$/i.test(track.color) ||
          !Number.isFinite(track.gain) || track.gain < 0 || track.gain > 4 ||
          typeof track.muted !== 'boolean' || !Array.isArray(track.clips)) {
        fail('The arrangement contains an invalid track');
      }
      trackIds.add(track.id);
      clipCount += track.clips.length;
      if (clipCount > 10000) fail('The arrangement has too many clips');
      const clipIds = new Set();
      track.clips.forEach(clip => {
        if (!clip || typeof clip.id !== 'string' || !clip.id || clip.id.length > 100 ||
            clipIds.has(clip.id) || typeof clip.sampleId !== 'string' || !clip.sampleId ||
            clip.sampleId.length > 100 || !Number.isFinite(clip.start) || clip.start < 0 ||
            clip.start > 1000000 || !Number.isFinite(clip.dur) || clip.dur < 0.25 ||
            clip.dur > 1000000 || !Number.isFinite(clip.offset) || clip.offset < 0 ||
            !Number.isFinite(clip.gain) || clip.gain < 0 || clip.gain > 4 ||
            !Number.isFinite(clip.rate) || clip.rate < 0.05 || clip.rate > 20 ||
            !Number.isFinite(clip.detune) || Math.abs(clip.detune) > 4800) {
          fail('The arrangement contains an invalid clip');
        }
        clipIds.add(clip.id);
      });
    });
    if (project.selectedTrackId != null && !trackIds.has(project.selectedTrackId)) {
      fail('The arrangement refers to a missing selected track');
    }

    const samples = new Map();
    let totalBytes = 0;
    data.samples.forEach(sample => {
      if (!sample || typeof sample.id !== 'string' || !sample.id || sample.id.length > 100 ||
          samples.has(sample.id) || typeof sample.name !== 'string' || !sample.name.trim() ||
          sample.name.length > 200 || typeof sample.tag !== 'string' || sample.tag.length > 100 ||
          (sample.audio !== null && typeof sample.audio !== 'string')) {
        fail('The arrangement contains invalid sample metadata');
      }
      if (sample.audio !== null) {
        const padding = sample.audio.endsWith('==') ? 2 : sample.audio.endsWith('=') ? 1 : 0;
        const estimatedBytes = sample.audio.length / 4 * 3 - padding;
        if (sample.audio.length > 14 * 1024 * 1024 || estimatedBytes > 10 * 1024 * 1024) {
          fail('An embedded sample is larger than the 10 MB import limit');
        }
        totalBytes += estimatedBytes;
        if (totalBytes > 30 * 1024 * 1024) fail('Embedded samples exceed the 30 MB import limit');
      }
      samples.set(sample.id, sample);
    });
    const referencedIds = new Set(this.arrangementSampleIds(project));
    if ([...referencedIds].some(id => !samples.has(id))) {
      fail('The arrangement is missing sample metadata for one or more clips');
    }
    if ([...samples.keys()].some(id => !referencedIds.has(id))) {
      fail('The arrangement contains unreferenced sample data');
    }
    return { project: this.normalizeProject(project), samples };
  },

  async exportSongJson() {
    try {
      this.autosave();
      const project = JSON.parse(JSON.stringify(this.project));
      const samples = [];
      const missing = [];
      let totalAudioBytes = 0;
      for (const id of this.arrangementSampleIds(project)) {
        const record = await DB.get(id);
        if (!record) {
          samples.push({ id, name: id, tag: '', audio: null });
          missing.push(id);
          continue;
        }
        const raw = await LIB.wavBytes(record);
        if (!raw || raw.byteLength > 10 * 1024 * 1024 ||
            totalAudioBytes + raw.byteLength > 30 * 1024 * 1024) {
          samples.push({ id, name: record.name, tag: record.tag || '', audio: null });
          missing.push(record.name);
          continue;
        }
        const bytes = new Uint8Array(raw);
        const isWav = bytes.length >= 12 &&
          String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
          String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WAVE';
        if (!isWav) {
          samples.push({ id, name: record.name, tag: record.tag || '', audio: null });
          missing.push(record.name);
          continue;
        }
        samples.push({
          id,
          name: record.name,
          tag: record.tag || '',
          audio: this.bytesToBase64(bytes),
        });
        totalAudioBytes += raw.byteLength;
      }
      const arrangement = {
        format: 'song-studio-arrangement',
        version: 1,
        exportedAt: new Date().toISOString(),
        project,
        samples,
      };
      const filename = (project.name || 'song').replace(/[^\w\- ]+/g, '').trim() || 'song';
      AE.download(new Blob([JSON.stringify(arrangement)], { type: 'application/json' }), filename + '.json');
      toast(missing.length
        ? 'Exported song; unavailable sample audio omitted: ' + missing.join(', ')
        : 'Exported "' + filename + '.json" with sample audio');
    } catch (e) {
      console.error('Could not export song JSON', e);
      toast('Song JSON export failed: ' + e.message);
    }
  },

  async importSongJsonFile(file) {
    if (!file) return;
    if (file.size > 45 * 1024 * 1024) return toast('Song JSON is larger than the 45 MB import limit');
    let parsed;
    let validated;
    try {
      parsed = JSON.parse(await file.text());
      validated = this.validateArrangementFile(parsed);
    } catch (e) {
      toast('Could not load song JSON: ' + e.message);
      return;
    }
    if (!confirm('Replace "' + this.project.name + '" with "' + validated.project.name +
        '"? The imported arrangement will replace the current song.')) return;

    try {
      const remappedIds = new Map();
      const recordsToSave = [];
      const buffersToCache = [];
      const missing = [];
      const usedSampleIds = new Set((await DB.all()).map(record => record.id));
      for (const [oldId, sample] of validated.samples) {
        if (sample.audio === null) {
          if (await DB.get(oldId)) {
            remappedIds.set(oldId, oldId);
          } else {
            missing.push(sample.name);
          }
          continue;
        }
        const bytes = this.base64ToBytes(sample.audio);
        if (bytes.length < 12 ||
            String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF' ||
            String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== 'WAVE') {
          throw new Error('Sample "' + sample.name + '" is not a valid WAV file');
        }
        const buffer = await AE.decode(bytes.buffer);
        let newId = uid();
        while (usedSampleIds.has(newId)) newId = uid();
        usedSampleIds.add(newId);
        remappedIds.set(oldId, newId);
        recordsToSave.push({
          id: newId,
          name: sample.name,
          tag: sample.tag || 'import',
          duration: buffer.duration,
          created: Date.now(),
          wav: new Blob([bytes], { type: 'audio/wav' }),
        });
        buffersToCache.push({ id: newId, buffer });
      }

      if (recordsToSave.length) await DB.putMany(recordsToSave);
      buffersToCache.forEach(item => sampleCache.set(item.id, item.buffer));
      if (recordsToSave.length) {
        await LIB.refreshList();
        LAB.onLibraryChange();
      }

      const project = validated.project;
      project.tracks.forEach(track => track.clips.forEach(clip => {
        if (remappedIds.has(clip.sampleId)) clip.sampleId = remappedIds.get(clip.sampleId);
      }));
      this.autosave();
      project.name = this.uniqueSongName(project.name, this.songId);
      if (this.playing) this.pause();
      this.project = project;
      const song = this.songs.find(item => item.id === this.songId);
      song.project = project;
      this.selectedClipId = null;
      this.setProjectControls();
      this.updateSongList();
      this.autosave();
      TL.render();
      this.refreshClipInspector();
      const missingNames = [...new Set(missing)];
      if (missingNames.length) {
        toast('Loaded song; missing sample audio: ' + missingNames.join(', '));
      } else {
        toast('Loaded "' + project.name + '" with ' + recordsToSave.length + ' imported sample(s)');
      }
    } catch (e) {
      console.error('Could not import song JSON', e);
      toast('Song JSON import failed: ' + e.message);
    }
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
    document.getElementById('projName').addEventListener('change', e => {
      const name = e.target.value.trim() || this.uniqueSongName('My Song');
      if (this.songNameExists(name, this.songId)) {
        e.target.value = this.project.name;
        toast('A song with that name already exists');
        return;
      }
      this.project.name = name;
      e.target.value = this.project.name;
      this.autosave();
      this.updateSongList();
    });
    document.getElementById('songSelect').addEventListener('change', e => this.activateSong(e.target.value));
    document.getElementById('btnNewSong').addEventListener('click', () => this.createSong());
    document.getElementById('btnSaveSong').addEventListener('click', () => this.saveSongAs());
    document.getElementById('btnExportAudio').addEventListener('click', () => {
      const format = document.getElementById('audioExportFormat').value;
      if (format === 'mp3') this.exportMp3();
      else this.exportWav();
    });
    document.getElementById('btnExportSongJson').addEventListener('click', () => this.exportSongJson());
    const songJsonFile = document.getElementById('songJsonFile');
    document.getElementById('btnImportSongJson').addEventListener('click', () => songJsonFile.click());
    songJsonFile.addEventListener('change', e => {
      const file = e.target.files && e.target.files[0];
      this.importSongJsonFile(file);
      e.target.value = '';
    });
    this._bindClipInspector();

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
    const missing = [];
    for (const id of ids) {
      const b = await LIB.getBuffer(id);
      if (!b) {
        const record = LIB.records.find(item => item.id === id);
        missing.push(record ? record.name : id);
      }
    }
    return missing;
  },

  async loadSongSamples(songId) {
    const missing = await this.preload();
    if (this.songId !== songId) return;
    TL.renderTracks();
    if (missing.length) toast('Missing samples: ' + missing.join(', '));
  },

  async play() {
    if (this.playing) return;
    await AE.ensureRunning();
    const missing = await this.preload();
    if (missing.length) toast('Missing samples: ' + missing.join(', '));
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
        const t = Math.max(AE.ctx.currentTime + 0.001, absB0 + (k - b0) * spb);
        try {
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
        } catch (e) { /* ignore late metronome tick */ }
      }
    }
  },

  _playClip(buffer, clip, track, when, spb) {
    try {
      const offset = Math.max(0, clip.offset || 0);
      if (offset >= buffer.duration) return;
      const rate = Math.max(0.1, clip.rate || 1);
      const detune = clip.detune || 0;
      const maxDur = Math.max(0.01, (buffer.duration - offset) / rate);
      const dur = Math.min(Math.max(0.01, (clip.dur || 0.25) * spb), maxDur);
      const startAt = Math.max(AE.ctx.currentTime + 0.001, when);
      const late = startAt - when;
      const adjOffset = offset + late * rate;
      const adjDur = dur - late;
      if (adjOffset >= buffer.duration || adjDur <= 0.01) return;
      const src = AE.ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      src.detune.value = detune;
      const g = AE.ctx.createGain();
      g.gain.value = Math.max(0, (clip.gain == null ? 1 : clip.gain) * (track.gain == null ? 1 : track.gain));
      src.connect(g); g.connect(AE.master);
      src.start(startAt, adjOffset, adjDur);
      this.sources.push(src);
    } catch (e) {
      console.warn('clip play failed', e);
    }
  },

  /* ---------- clip inspector ---------- */
  selectedClip() {
    if (!this.selectedClipId || !this.project) return null;
    for (const t of this.project.tracks) {
      const c = t.clips.find(x => x.id === this.selectedClipId);
      if (c) return { clip: c, track: t };
    }
    return null;
  },

  _bindClipInspector() {
    const host = document.getElementById('clipInspector');
    const bind = (id, key, fmt, transform) => {
      const el = document.getElementById(id);
      el.addEventListener('input', () => {
        const found = this.selectedClip();
        if (!found) return;
        const v = parseFloat(el.value);
        found.clip[key] = transform ? transform(v) : v;
        document.getElementById(id + 'Val').textContent = fmt(found.clip[key]);
        if (key === 'offset' || key === 'rate') TL.renderTracks();
        this.autosave();
      });
    };
    const pct = v => Math.round(v * 100) + '%';
    const cents = v => (v > 0 ? '+' : '') + Math.round(v) + ' cents';
    bind('ciRate', 'rate', v => v.toFixed(2) + '×');
    bind('ciDetune', 'detune', cents);
    bind('ciOffset', 'offset', v => v.toFixed(2) + 's');
    bind('ciGain', 'gain', pct);
    document.getElementById('ciDelete').addEventListener('click', () => this.deleteSelectedClip());
    this.refreshClipInspector();
  },

  refreshClipInspector() {
    const host = document.getElementById('clipInspector');
    const found = this.selectedClip();
    if (!found) { host.hidden = true; return; }
    const { clip } = found;
    const rec = LIB.records.find(r => r.id === clip.sampleId);
    const buf = sampleCache.get(clip.sampleId);
    document.getElementById('ciName').textContent = (rec && rec.name) || 'Clip';
    const rate = Math.max(0.25, Math.min(4, clip.rate == null ? 1 : clip.rate));
    const detune = clip.detune || 0;
    const gain = clip.gain == null ? 1 : clip.gain;
    const offset = clip.offset || 0;
    document.getElementById('ciRate').value = rate;
    document.getElementById('ciRateVal').textContent = rate.toFixed(2) + '×';
    const dp = document.getElementById('ciDetune');
    dp.value = Math.max(-1200, Math.min(1200, detune));
    document.getElementById('ciDetuneVal').textContent = (detune > 0 ? '+' : '') + Math.round(detune) + ' cents';
    const op = document.getElementById('ciOffset');
    op.max = Math.max(0.01, (buf ? buf.duration : 10) - 0.01);
    op.value = Math.min(offset, parseFloat(op.max));
    document.getElementById('ciOffsetVal').textContent = offset.toFixed(2) + 's';
    document.getElementById('ciGain').value = gain;
    document.getElementById('ciGainVal').textContent = Math.round(gain * 100) + '%';
    host.hidden = false;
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
      offset: 0, gain: 1, rate: 1, detune: 0,
    });
    this.autosave();
    TL.renderTracks();
  },

  removeSampleClips(sampleId) {
    for (const t of this.project.tracks) t.clips = t.clips.filter(c => c.sampleId !== sampleId);
    if (!this.selectedClip()) this.selectedClipId = null;
    this.autosave();
    TL.renderTracks();
    this.refreshClipInspector();
  },

  deleteSelectedClip() {
    for (const t of this.project.tracks) {
      const n = t.clips.length;
      t.clips = t.clips.filter(c => c.id !== this.selectedClipId);
      if (t.clips.length !== n) {
        this.selectedClipId = null;
        this.autosave();
        TL.renderTracks();
        this.refreshClipInspector();
        return;
      }
    }
  },

  /* ---------- export ---------- */
  async renderSong() {
    if (!TL.anyClips()) {
      toast('Add some clips to the timeline first!');
      return null;
    }
    const missing = await this.preload();
    if (missing.length) toast('Missing samples: ' + missing.join(', '));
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
        const offset = c.offset || 0;
        const rate = Math.max(0.1, c.rate || 1);
        if (offset >= buffer.duration) continue;
        const maxDur = Math.max(0.01, (buffer.duration - offset) / rate);
        const dur = Math.min(Math.max(0.01, c.dur * spb), maxDur);
        const src = oc.createBufferSource();
        src.buffer = buffer;
        src.playbackRate.value = rate;
        src.detune.value = c.detune || 0;
        const g = oc.createGain();
        g.gain.value = Math.max(0, (c.gain == null ? 1 : c.gain) * (tr.gain == null ? 1 : tr.gain));
        src.connect(g); g.connect(bus);
        src.start(c.start * spb, offset, dur);
      }
    }
    return await oc.startRendering();
  },

  async exportWav() {
    try {
      const rendered = await this.renderSong();
      if (!rendered) return;
      this.refreshClipInspector();
      const name = (this.project.name || 'song').replace(/[^\w\- ]+/g, '') || 'song';
      AE.download(AE.encodeWav(rendered), name + '.wav');
      toast('Exported "' + name + '.wav" 🎉');
    } catch (e) {
      toast('Export failed: ' + e.message);
    }
  },

  async exportMp3() {
    try {
      const rendered = await this.renderSong();
      if (!rendered) return;
      this.refreshClipInspector();
      const name = (this.project.name || 'song').replace(/[^\w\- ]+/g, '') || 'song';
      AE.download(AE.encodeMp3(rendered), name + '.mp3');
      toast('Exported "' + name + '.mp3" 🎉');
    } catch (e) {
      toast('MP3 export failed: ' + e.message);
    }
  },
};

// expose modules (useful for debugging/automation)
window.AE = AE; window.DB = DB; window.LIB = LIB; window.INST = INST;
window.LAB = LAB; window.REC = REC; window.TL = TL; window.APP = APP;
window.sampleCache = sampleCache; window.mkTrack = mkTrack;

window.addEventListener('DOMContentLoaded', () => APP.init());
