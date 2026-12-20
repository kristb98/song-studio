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
- **Export** — render the whole arrangement to a `.wav` file.
- Projects auto-save in your browser.

## Run it

Needs a local web server (microphone access requires `http://localhost` or HTTPS):

```bash
cd song-studio
python3 -m http.server 8000
```

Then open **http://localhost:8000**

> Tip: press **Space** to play/stop, click the ruler to move the playhead, drag samples from the left library onto tracks, and hit **⬇ Export WAV** when your song is done.
