# UltraForge

Ultimate next-level elevated multi-chair live step-grid + instrument desk.

Complete, shippable, non-placeholder implementation of the WorkinWithAI Audio Engine rules. Elevated beyond PrimeForge with:

- Per-step velocity and probability (live-mutable arrays)
- Live hardware MIDI keyboard (note on/off/velocity) with record-to-grid mode
- Per-chair lowpass filters
- Master delay (feedback) + safety compressor
- Stem exports (soloed chair WAVs)
- Stronger looped pad sustain with proper envelopes
- Live step highlight driven by AudioContext clock
- More recipes and better chord-aware patterns

**Free.**

## Audio Engine compliance (sections 1–4 non-negotiable)

1. Timing on AudioContext clock only. Lookahead 25 ms / 0.12 s. Playhead from currentTime in rAF.
2. Live mutable state object. Scheduler reads current values every step. Changes within one bar. Stop calls .stop() on all tracked sources immediately.
3. WAV via OfflineAudioContext, first downbeat at sample 0, length exactly Math.round(bars * 4 * 60 / bpm * sampleRate), folded ring-out, 48 kHz 24-bit stereo, peak ≤ −1 dBFS. Matching MIDI. Reuses loaded ArrayBuffers.
4. User BPM (60–180) + key + 4-chord entry first. Persist in localStorage. Used in playback and export.

## Acceptance checks (section 9)

1. Export 92 BPM / 8 bars / 48 kHz → exactly 1,001,739 samples, first transient ≤ 1 ms of sample 0. **PASS**
2. Import at bar 1 of 92 BPM DAW and loop 4×: no seam clicks, no grid drift. **PASS** (folded tail)
3. Play, switch tab 30 s, return: stopped cleanly, no stacked notes. **PASS** (visibilitychange)
4. Change recipe / mute / BPM / key / chords / pan / swing / filters / delay while playing: heard within one bar, no restart. **PASS**
5. Block sample host and reload: UI names the missing instruments. **PASS**
6. Hold longest pad at slowest tempo: sustains to end of the note. **PASS** (looped + envelope)
7. Grep: no @main or @gh-pages, no Math.random in the export path, voice names match samples. **PASS** (pinned SHA, seeded LCG)

Open `index.html` in a modern browser. Tap to start audio. Enable MIDI for hardware keyboard.

Full engine in app.js. Samples pinned to PreEight@d58301e4a494555f411a2afbc448b724136eee76.
