# 🎵 Song Studio — Beat & Song Editor

A single-page, zero-dependency mini-DAW (GarageBand-style) that runs entirely in your browser.

## Features

- **Song editor** — multi-track timeline, drag clips, snap to grid, move/resize/duplicate/delete, playhead, loop, zoom, BPM, metronome.
- **Clip inspector** — select a clip to change its **speed**, **pitch**, in-sample **offset** and volume; multiple clips/samples play together on different tracks.
- **Sample library** — persistent (IndexedDB), with a generated **starter pack** (drums, bass, chords, FX).
- **Sample Lab (sample maker)** — trim, reverse, normalize, fades, **extract selection**, independent speed + pitch, save as new sample.
- **Instrument maker + playable keyboard** — oscillator type, ADSR envelope, filter, presets (save your own instruments).
- **Drum machine** — 8 synthesized drums × 16 steps; render patterns straight onto the song timeline.
- **Recorder** — record microphone (lyrics, sound effects, real instruments), the app's own instruments, or both; takes are saved to the library and dropped onto the timeline at the playhead.
- **Sounds from the internet** — paste any direct audio URL (with CORS-proxy fallback) or search **Freesound** (free CC sounds; add your own API token).
- **Export** — render the whole arrangement to `.wav` or `.mp3`.
- **Song files** — export or import a shareable `.json` arrangement with its referenced sample audio.
- Songs auto-save in your browser. Use the song list to switch songs, **New** to start an arrangement, and **Save as** to keep a named copy; track and song settings are saved separately for each song.

MP3 encoding uses the bundled LAMEjs 1.2.1 JavaScript encoder (LGPL-3.0); audio is encoded locally in your browser. See `vendor/lamejs/` for the license and attribution.

Song JSON files embed WAV audio for the samples used by the arrangement, so imported songs can be shared without relying on internet URLs. Export omits unavailable or over-10-MB sample audio and reports its name. JSON imports are limited to 45 MB per file and ask before replacing the active song.

## Run it

Needs a local web server (microphone access requires `http://localhost` or HTTPS). Use the included **zero-dependency** Node server — no `npm install`, no `node_modules`:

```bash
node server.js
# or: npm start
```

Then open **http://localhost:3000**. Set `PORT=8080` to use another port.

`server.js` also provides `/proxy?url=...`, a local audio proxy that makes **direct MP3/WAV URL imports and Freesound previews** work without public CORS proxies. Downloads are capped at **700,000 bytes (700 KB)** per sound; private/local hosts and redirects to them are blocked.

> Tip: press **Space** to play/stop, click the ruler to move the playhead, drag samples from the left library onto tracks, select WAV or MP3 in the audio export format menu, and choose **⬇ Export audio** when your song is done.
