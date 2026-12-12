/* recorder.js — mic / instrument / mixdown recorder for lyrics, SFX & performances */

const REC = {
  rec: null, chunks: [], active: false,
  dest: null, micStream: null, micSrcNode: null,
  t0: 0, timer: null, startBeat: 0, takeN: 0,

  init() {
    document.getElementById('recBtn').addEventListener('click', () => {
      if (this.active) this.stop();
      else this.start();
    });
  },

  async start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      return toast('Recording is not available in this browser');
    }
    AE.ensure();
    const src = document.getElementById('recSrc').value;
    const withPlayback = document.getElementById('recWithPlayback').checked;

    if (withPlayback && !APP.playing) {
      APP.play();
      await new Promise(r => setTimeout(r, 350));
    }

    let stream = null;
    try {
      if (src === 'mic' || src === 'both') {
        this.micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      }
      this.dest = AE.ctx.createMediaStreamDestination();
      if (src === 'mic' || src === 'both') {
        this.micSrcNode = AE.ctx.createMediaStreamSource(this.micStream);
        this.micSrcNode.connect(this.dest);
      }
      if (src === 'instrument' || src === 'both') {
        AE.instrumentBus.connect(this.dest);
      }
      stream = this.dest.stream;

      let mimeType = '';
      if (window.MediaRecorder && MediaRecorder.isTypeSupported) {
        if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) mimeType = 'audio/webm;codecs=opus';
      }
      this.chunks = [];
      this.rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      this.rec.ondataavailable = e => { if (e.data && e.data.size) this.chunks.push(e.data); };
      this.rec.onstop = () => this._finish();
      this.startBeat = APP.playheadBeat();
      this.rec.start(100);
    } catch (e) {
      this._cleanup();
      return toast(e.name === 'NotAllowedError'
        ? 'Microphone permission denied — allow mic access and try again'
        : 'Could not start recording: ' + e.message);
    }

    this.active = true;
    this.t0 = performance.now();
    const btn = document.getElementById('recBtn');
    btn.textContent = '■ Stop recording';
    btn.classList.add('on');
    this.timer = setInterval(() => {
      const s = (performance.now() - this.t0) / 1000;
      document.getElementById('recTimer').textContent = '🔴 ' + s.toFixed(1) + 's';
    }, 100);
    toast('Recording… sing, play, or make noise! 🎙');
  },

  stop() {
    if (this.rec && this.rec.state !== 'inactive') this.rec.stop();
    clearInterval(this.timer);
    document.getElementById('recTimer').textContent = '';
  },

  _cleanup() {
    if (this.micStream) { this.micStream.getTracks().forEach(t => t.stop()); this.micStream = null; }
    if (this.micSrcNode) { try { this.micSrcNode.disconnect(); } catch (e) {} this.micSrcNode = null; }
    if (this.dest) {
      try { AE.instrumentBus.disconnect(this.dest); } catch (e) {}
      this.dest = null;
    }
    this.active = false;
    const btn = document.getElementById('recBtn');
    btn.textContent = '● Start recording';
    btn.classList.remove('on');
  },

  async _finish() {
    const startBeat = this.startBeat;
    this._cleanup();
    try {
      const blob = new Blob(this.chunks, { type: (this.chunks[0] && this.chunks[0].type) || 'audio/webm' });
      if (!blob.size) throw new Error('nothing captured');
      const buf = await AE.decode(await blob.arrayBuffer());
      if (!buf || buf.duration < 0.05) throw new Error('empty take');
      const name = 'Take ' + (++this.takeN);
      const rec = await LIB.addBuffer(name, buf, 'recording');
      const tr = APP.project.tracks.find(t => t.id === APP.project.selectedTrackId) || APP.project.tracks[0];
      APP.addClip(rec.id, tr.id, startBeat);
      const el = document.createElement('div');
      el.className = 'take';
      el.textContent = '🎤 ' + name + ' — ' + buf.duration.toFixed(1) + 's → track "' + tr.name + '"';
      document.getElementById('takesList').prepend(el);
      toast('Take saved to library & dropped on the timeline ✅');
    } catch (e) {
      toast('Recording failed: ' + (e.message || e));
    }
  },
};
