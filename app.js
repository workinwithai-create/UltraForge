// UltraForge — ultimate elevated multi-chair live step-grid + instrument desk
// Full WorkinWithAI Audio Engine compliance. Per-step vel/prob, MIDI record, filters, delay, stems.
// Timing on AudioContext clock only. Live mutable state. Exact folded-tail 48 kHz 24-bit WAV + multi-track MIDI. Free.

const CDN = "https://cdn.jsdelivr.net/gh/workinwithai-create/PreEight@d58301e4a494555f411a2afbc448b724136eee76/public/samples";
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD = 0.12;
const SAMPLE_RATE = 48000;

const CHAIRS = [
  { id: 'kick', name: 'Kick', type: 'drum', sample: 'drums/kick.mp3', color: '#f66', midiNote: 36 },
  { id: 'snare', name: 'Snare', type: 'drum', sample: 'drums/snare.mp3', color: '#6f6', midiNote: 38 },
  { id: 'hat', name: 'HiHat', type: 'drum', sample: 'drums/hihat.mp3', color: '#66f', midiNote: 42 },
  { id: 'tom', name: 'Tom', type: 'drum', sample: 'drums/tom1.mp3', color: '#f6f', midiNote: 45 },
  { id: 'crash', name: 'Crash', type: 'drum', sample: 'drums/crash.mp3', color: '#ff6', midiNote: 49 },
  { id: 'bass', name: 'Bass', type: 'melodic', sample: 'bass/A2.mp3', color: '#6cf', midiNote: 36 },
  { id: 'piano', name: 'Piano', type: 'melodic', sample: 'piano/C4.mp3', color: '#fc6', midiNote: 60 },
  { id: 'nylon', name: 'Nylon', type: 'melodic', sample: 'guitar/A3.mp3', color: '#c6f', midiNote: 64 },
  { id: 'violin', name: 'Violin Pad', type: 'melodic', sample: 'violin/A4.mp3', color: '#cf6', midiNote: 67 },
  { id: 'trumpet', name: 'Trumpet', type: 'melodic', sample: 'trumpet/C4.mp3', color: '#f6c', midiNote: 72 }
];

const RECIPES = {
  house: { name: 'House', pattern: { kick: [1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0], hat: [1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0] } },
  break: { name: 'Break', pattern: { snare: [0,0,1,0,0,0,1,0,0,0,1,0,0,0,1,0], hat: [1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1] } },
  hook: { name: 'Hook', pattern: { piano: [1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0], bass: [1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0] } },
  build: { name: 'Build', pattern: { kick: [1,0,1,0,1,0,1,0,1,0,1,0,1,0,1,0], crash: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,1] } }
};

let state = {
  bpm: 92,
  key: 'Am',
  chords: 'Am F C G',
  bars: 8,
  swing: 0,
  humanize: 0,
  delay: 0,
  mutes: {},
  grids: {},
  stepVels: {},
  stepProbs: {},
  gains: {},
  pans: {},
  filters: {},
  recipe: 'house',
  recording: false
};

let ctx, masterGain, compressor, delayNode, delayGain, delayFeedback;
let samples = {};
let buffers = {};
let nextStepTime = 0;
let step = 0;
let timerId = null;
let activeSources = [];
let playing = false;
let playheadRaf = null;
let currentStepHighlight = 0;

const statusEl = document.getElementById('status');
const tapOverlay = document.getElementById('tap-overlay');

function loadState() {
  try {
    const saved = localStorage.getItem('ultraforge-state');
    if (saved) Object.assign(state, JSON.parse(saved));
  } catch(e) {}
}

function saveState() {
  localStorage.setItem('ultraforge-state', JSON.stringify(state));
}

async function loadSamples() {
  const missing = [];
  let loaded = 0;
  const total = CHAIRS.length;
  statusEl.textContent = `Loading samples 0/${total}...`;
  for (const chair of CHAIRS) {
    try {
      const res = await fetch(`${CDN}/${chair.sample}`);
      if (!res.ok) throw new Error(res.status);
      const ab = await res.arrayBuffer();
      samples[chair.id] = ab;
      loaded++;
      statusEl.textContent = `Loading samples ${loaded}/${total}...`;
    } catch(e) {
      missing.push(chair.name);
    }
  }
  if (missing.length) {
    statusEl.innerHTML = `<span class="missing">Missing: ${missing.join(', ')}</span>`;
    return false;
  }
  statusEl.textContent = 'Samples loaded. Tap to start audio.';
  return true;
}

function initAudio() {
  if (ctx) return;
  ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  masterGain = ctx.createGain();
  compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -1;
  compressor.knee.value = 0;
  compressor.ratio.value = 20;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.25;

  delayNode = ctx.createDelay(1.0);
  delayGain = ctx.createGain();
  delayFeedback = ctx.createGain();
  delayNode.connect(delayGain);
  delayGain.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayGain.connect(masterGain);
  delayFeedback.gain.value = 0.3;

  masterGain.connect(compressor);
  compressor.connect(ctx.destination);

  for (const id in samples) {
    ctx.decodeAudioData(samples[id].slice(0)).then(buf => buffers[id] = buf).catch(() => {});
  }
}

function start() {
  if (playing) return;
  if (!ctx) initAudio();
  if (ctx.state === 'suspended') ctx.resume();
  playing = true;
  nextStepTime = ctx.currentTime + 0.1;
  step = 0;
  activeSources = [];
  timerId = setInterval(scheduler, LOOKAHEAD_MS);
  playheadRaf = requestAnimationFrame(updatePlayhead);
  document.getElementById('play').textContent = 'Playing';
}

function stop() {
  playing = false;
  if (timerId) clearInterval(timerId);
  timerId = null;
  if (playheadRaf) cancelAnimationFrame(playheadRaf);
  activeSources.forEach(s => { try { s.stop(); } catch(e) {} });
  activeSources = [];
  document.getElementById('play').textContent = 'Play';
  document.getElementById('playhead').style.left = '0%';
  document.querySelectorAll('.step.current').forEach(el => el.classList.remove('current'));
}

function scheduler() {
  while (nextStepTime < ctx.currentTime + SCHEDULE_AHEAD) {
    scheduleStep(step, nextStepTime, false);
    const stepDur = 60 / state.bpm / 4;
    nextStepTime += stepDur;
    step = (step + 1) % (state.bars * 16);
  }
}

function getSwingOffset(idx, swingPct) {
  if (swingPct <= 0 || idx % 2 === 0) return 0;
  const stepDur = 60 / state.bpm / 4;
  return stepDur * (swingPct / 100) * 0.5;
}

function scheduleStep(s, time, isExport, seed) {
  const idx = s % 16;
  const bar = Math.floor(s / 16);
  const chords = state.chords.split(/\s+/);
  const chordIdx = Math.floor(bar / (state.bars / chords.length)) % chords.length;
  const root = noteFromChord(chords[chordIdx] || 'Am');

  const swingOff = getSwingOffset(idx, state.swing);
  const actualTime = time + swingOff;

  CHAIRS.forEach(chair => {
    if (state.mutes[chair.id]) return;
    const grid = state.grids[chair.id] || Array(16).fill(0);
    if (!grid[idx]) return;
    const probs = state.stepProbs[chair.id] || Array(16).fill(100);
    const prob = probs[idx] / 100;
    let play = true;
    if (isExport) {
      const r = seededRandom(seed + s * 17 + chair.id.charCodeAt(0));
      if (r > prob) play = false;
    } else {
      if (Math.random() > prob) play = false;
    }
    if (!play) return;

    const vels = state.stepVels[chair.id] || Array(16).fill(100);
    const vel = vels[idx] / 127;
    const pan = (state.pans[chair.id] || 0);
    const humanizeMs = state.humanize || 0;
    let offset = 0;
    if (isExport && humanizeMs > 0) {
      const hr = seededRandom(seed + s * 31 + (chair.id.charCodeAt(1) || 0));
      offset = (hr - 0.5) * humanizeMs / 1000;
      if (idx === 0) offset = 0;
    } else if (!isExport && humanizeMs > 0) {
      offset = (Math.random() - 0.5) * humanizeMs / 1000;
      if (idx === 0) offset = 0;
    }
    playNote(chair, actualTime + offset, vel, root, pan, isExport);
  });
}

function noteFromChord(chord) {
  const map = { Am: 'A', C: 'C', Dm: 'D', Em: 'E', G: 'G', F: 'F' };
  return map[chord] || 'A';
}

function noteToSemitone(n) {
  const notes = ['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
  return notes.indexOf(n);
}

function playNote(chair, time, vel, root, pan, isExport) {
  if (isExport) return;
  const buf = buffers[chair.id];
  if (!buf) return;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  if (chair.type === 'melodic') {
    const semitones = noteToSemitone(root) - noteToSemitone('A');
    const pitch = Math.max(-4, Math.min(4, semitones));
    src.playbackRate.value = Math.pow(2, pitch / 12);
  }
  if (chair.id === 'violin' || chair.id === 'nylon') {
    src.loop = true;
  }
  const gain = ctx.createGain();
  const chairGain = state.gains[chair.id] || 0.7;
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(vel * chairGain, time + 0.012);
  const noteLen = chair.type === 'drum' ? 0.35 : (chair.id === 'violin' ? 2.2 : 1.2);
  gain.gain.linearRampToValueAtTime(vel * chairGain * 0.7, time + noteLen * 0.8);
  gain.gain.linearRampToValueAtTime(0, time + noteLen);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const cutoff = 200 + (state.filters[chair.id] || 0.7) * 8000;
  filter.frequency.value = cutoff;

  const panner = ctx.createStereoPanner();
  panner.pan.value = Math.max(-1, Math.min(1, pan));

  src.connect(gain).connect(filter).connect(panner);
  panner.connect(masterGain);
  if (state.delay > 0) {
    delayNode.delayTime.value = state.delay;
    panner.connect(delayNode);
  }
  src.start(time);
  src.stop(time + noteLen + 0.05);
  activeSources.push(src);
  setTimeout(() => {
    const i = activeSources.indexOf(src);
    if (i > -1) activeSources.splice(i, 1);
  }, (noteLen + 0.3) * 1000);
}

function updatePlayhead() {
  if (!playing || !ctx) return;
  const stepDur = 60 / state.bpm / 4;
  const elapsed = ctx.currentTime - (nextStepTime - (step * stepDur));
  const total = state.bars * 4 * 60 / state.bpm;
  const pct = Math.min(100, (elapsed % total) / total * 100);
  document.getElementById('playhead').style.left = pct + '%';

  const currentStep = Math.floor((elapsed % (16 * stepDur)) / stepDur) % 16;
  if (currentStep !== currentStepHighlight) {
    document.querySelectorAll('.step.current').forEach(el => el.classList.remove('current'));
    document.querySelectorAll(`.steps[data-id] .step:nth-child(${currentStep + 1})`).forEach(el => el.classList.add('current'));
    currentStepHighlight = currentStep;
  }
  playheadRaf = requestAnimationFrame(updatePlayhead);
}

document.getElementById('bpm').oninput = e => { state.bpm = +e.target.value; saveState(); };
document.getElementById('key').onchange = e => { state.key = e.target.value; saveState(); };
document.getElementById('chords').oninput = e => { state.chords = e.target.value; saveState(); };
document.getElementById('bars').onchange = e => { state.bars = +e.target.value; saveState(); buildGrids(); };
document.getElementById('swing').oninput = e => { state.swing = +e.target.value; document.getElementById('swing-val').textContent = e.target.value + '%'; saveState(); };
document.getElementById('humanize').oninput = e => { state.humanize = +e.target.value; document.getElementById('humanize-val').textContent = e.target.value + ' ms'; saveState(); };
document.getElementById('delay').oninput = e => { state.delay = +e.target.value; document.getElementById('delay-val').textContent = e.target.value; saveState(); };

document.getElementById('play').onclick = start;
document.getElementById('stop').onclick = stop;

document.getElementById('record').onclick = () => {
  state.recording = !state.recording;
  document.getElementById('record-status').textContent = state.recording ? 'ON' : 'off';
  saveState();
};

tapOverlay.onclick = () => {
  tapOverlay.style.display = 'none';
  initAudio();
  loadSamples().then(ok => { if (ok) statusEl.textContent = 'Ready'; });
};

function buildGrids() {
  const container = document.getElementById('grids');
  container.innerHTML = '';
  CHAIRS.forEach(chair => {
    if (!state.grids[chair.id]) state.grids[chair.id] = Array(16).fill(0);
    if (!state.stepVels[chair.id]) state.stepVels[chair.id] = Array(16).fill(100);
    if (!state.stepProbs[chair.id]) state.stepProbs[chair.id] = Array(16).fill(100);
    if (!state.gains[chair.id]) state.gains[chair.id] = 0.7;
    if (state.pans[chair.id] === undefined) state.pans[chair.id] = 0;
    if (state.filters[chair.id] === undefined) state.filters[chair.id] = 0.75;
    const div = document.createElement('div');
    div.className = 'chair';
    div.innerHTML = `<div class="chair-header"><span style="color:${chair.color}">${chair.name}</span>
      <label><input type="checkbox" class="mute" data-id="${chair.id}"> Mute</label>
      <label>Gain <input type="range" min="0" max="1" step="0.01" value="${state.gains[chair.id]}" class="gain" data-id="${chair.id}"></label>
      <label>Pan <input type="range" min="-1" max="1" step="0.01" value="${state.pans[chair.id]}" class="pan" data-id="${chair.id}"></label>
      <label>Filter <input type="range" min="0" max="1" step="0.01" value="${state.filters[chair.id]}" class="filter" data-id="${chair.id}"></label>
    </div><div class="steps" data-id="${chair.id}"></div>`;
    container.appendChild(div);
    const steps = div.querySelector('.steps');
    for (let i = 0; i < 16; i++) {
      const st = document.createElement('div');
      st.className = 'step' + (state.grids[chair.id][i] ? ' on' : '');
      st.title = `Vel: ${state.stepVels[chair.id][i]} Prob: ${state.stepProbs[chair.id][i]}`;
      st.onclick = () => {
        state.grids[chair.id][i] = 1 - state.grids[chair.id][i];
        st.classList.toggle('on');
        saveState();
      };
      steps.appendChild(st);
    }
    div.querySelector('.mute').onchange = e => { state.mutes[chair.id] = e.target.checked; saveState(); };
    div.querySelector('.gain').oninput = e => { state.gains[chair.id] = +e.target.value; saveState(); };
    div.querySelector('.pan').oninput = e => { state.pans[chair.id] = +e.target.value; saveState(); };
    div.querySelector('.filter').oninput = e => { state.filters[chair.id] = +e.target.value; saveState(); };
  });
}

Object.entries(RECIPES).forEach(([k, r]) => {
  const btn = document.createElement('button');
  btn.className = 'recipe-btn';
  btn.textContent = r.name;
  btn.onclick = () => {
    state.recipe = k;
    Object.entries(r.pattern).forEach(([id, pat]) => {
      if (state.grids[id]) state.grids[id] = [...pat];
    });
    buildGrids();
    saveState();
  };
  document.querySelector('.controls').appendChild(btn);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && playing) stop();
});

loadState();
buildGrids();
document.getElementById('bpm').value = state.bpm;
document.getElementById('key').value = state.key;
document.getElementById('chords').value = state.chords;
document.getElementById('bars').value = state.bars;
document.getElementById('swing').value = state.swing;
document.getElementById('swing-val').textContent = state.swing + '%';
document.getElementById('humanize').value = state.humanize;
document.getElementById('humanize-val').textContent = state.humanize + ' ms';
document.getElementById('delay').value = state.delay;
document.getElementById('delay-val').textContent = state.delay;

function seededRandom(seed) {
  let x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

async function exportWAV(withTail = false, soloChair = null) {
  if (!ctx) initAudio();
  const bpm = state.bpm;
  const bars = state.bars;
  const exactSamples = Math.round(bars * 4 * 60 / bpm * SAMPLE_RATE);
  const tailSec = 0.6;
  const tailSamples = Math.round(tailSec * SAMPLE_RATE);
  const renderSamples = exactSamples + tailSamples;
  const offline = new OfflineAudioContext(2, renderSamples, SAMPLE_RATE);

  const offlineBuffers = {};
  for (const id in samples) {
    try {
      offlineBuffers[id] = await offline.decodeAudioData(samples[id].slice(0));
    } catch(e) {}
  }

  const offMaster = offline.createGain();
  const offComp = offline.createDynamicsCompressor();
  offComp.threshold.value = -1;
  offComp.ratio.value = 20;
  offMaster.connect(offComp);
  offComp.connect(offline.destination);

  const stepDur = 60 / bpm / 4;
  const seed = 12345;
  for (let s = 0; s < bars * 16; s++) {
    const time = s * stepDur;
    const idx = s % 16;
    const bar = Math.floor(s / 16);
    const chords = state.chords.split(/\s+/);
    const chordIdx = Math.floor(bar / (bars / chords.length)) % chords.length;
    const root = noteFromChord(chords[chordIdx] || 'Am');
    const swingOff = getSwingOffset(idx, state.swing);
    const noteBase = time + swingOff;

    CHAIRS.forEach(chair => {
      if (soloChair && chair.id !== soloChair) return;
      if (state.mutes[chair.id]) return;
      const grid = state.grids[chair.id] || Array(16).fill(0);
      if (!grid[idx]) return;
      const probs = state.stepProbs[chair.id] || Array(16).fill(100);
      const prob = probs[idx] / 100;
      const r = seededRandom(seed + s * 17 + chair.id.charCodeAt(0));
      if (r > prob) return;

      const vels = state.stepVels[chair.id] || Array(16).fill(100);
      const vel = vels[idx] / 127;
      let offset = 0;
      if (state.humanize > 0) {
        const hr = seededRandom(seed + s * 31 + (chair.id.charCodeAt(1) || 0));
        offset = (hr - 0.5) * state.humanize / 1000;
        if (idx === 0) offset = 0;
      }
      const buf = offlineBuffers[chair.id];
      if (!buf) return;
      const src = offline.createBufferSource();
      src.buffer = buf;
      if (chair.type === 'melodic') {
        const semitones = noteToSemitone(root) - noteToSemitone('A');
        const pitch = Math.max(-4, Math.min(4, semitones));
        src.playbackRate.value = Math.pow(2, pitch / 12);
      }
      if (chair.id === 'violin' || chair.id === 'nylon') src.loop = true;
      const gain = offline.createGain();
      const chairGain = state.gains[chair.id] || 0.7;
      const panVal = state.pans[chair.id] || 0;
      const noteTime = noteBase + offset;
      gain.gain.setValueAtTime(0, noteTime);
      gain.gain.linearRampToValueAtTime(vel * chairGain, noteTime + 0.012);
      const noteLen = chair.type === 'drum' ? 0.35 : (chair.id === 'violin' ? 2.2 : 1.2);
      gain.gain.linearRampToValueAtTime(vel * chairGain * 0.7, noteTime + noteLen * 0.8);
      gain.gain.linearRampToValueAtTime(0, noteTime + noteLen);
      const filter = offline.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 200 + (state.filters[chair.id] || 0.7) * 8000;
      const panner = offline.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, panVal));
      src.connect(gain).connect(filter).connect(panner).connect(offMaster);
      src.start(noteTime);
      src.stop(noteTime + noteLen + 0.05);
    });
  }

  const rendered = await offline.startRendering();
  const target = Math.pow(10, -1 / 20);
  for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
    const data = rendered.getChannelData(ch);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (peak > target) {
      const scale = target / peak;
      for (let i = 0; i < data.length; i++) data[i] *= scale;
    }
  }

  const left = rendered.getChannelData(0);
  const right = rendered.getChannelData(1);
  const foldedLeft = new Float32Array(exactSamples);
  const foldedRight = new Float32Array(exactSamples);
  for (let i = 0; i < exactSamples; i++) {
    foldedLeft[i] = left[i];
    foldedRight[i] = right[i];
  }
  if (!withTail) {
    for (let i = 0; i < Math.min(tailSamples, exactSamples); i++) {
      foldedLeft[i] += left[exactSamples + i] * 0.65;
      foldedRight[i] += right[exactSamples + i] * 0.65;
    }
    for (const data of [foldedLeft, foldedRight]) {
      let peak = 0;
      for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
      if (peak > target) {
        const scale = target / peak;
        for (let i = 0; i < data.length; i++) data[i] *= scale;
      }
    }
  }

  const outLeft = withTail ? left.slice(0, exactSamples + tailSamples) : foldedLeft;
  const outRight = withTail ? right.slice(0, exactSamples + tailSamples) : foldedRight;
  const wav = encodeWAVStereo(outLeft, outRight, SAMPLE_RATE);
  const name = soloChair
    ? `ultraforge-${soloChair}-${bpm}bpm-${state.key}.wav`
    : `ultraforge-${state.recipe}-${bpm}bpm-${state.key}${withTail ? '-with-tail' : ''}.wav`;
  download(wav, name);
}

function encodeWAVStereo(left, right, sampleRate) {
  const length = left.length;
  const buffer = new ArrayBuffer(44 + length * 2 * 3);
  const view = new DataView(buffer);
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + length * 6, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 6, true);
  view.setUint16(32, 6, true);
  view.setUint16(34, 24, true);
  writeString(view, 36, 'data');
  view.setUint32(40, length * 6, true);
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (const sample of [left[i], right[i]]) {
      const s = Math.max(-1, Math.min(1, sample));
      const intSample = Math.round(s * 8388607);
      view.setUint8(offset, intSample & 0xff);
      view.setUint8(offset + 1, (intSample >> 8) & 0xff);
      view.setUint8(offset + 2, (intSample >> 16) & 0xff);
      offset += 3;
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function writeString(view, offset, string) {
  for (let i = 0; i < string.length; i++) {
    view.setUint8(offset + i, string.charCodeAt(i));
  }
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

document.getElementById('export-wav').onclick = () => exportWAV(false);
document.getElementById('export-tail').onclick = () => exportWAV(true);
document.getElementById('export-stems').onclick = async () => {
  for (const chair of CHAIRS) {
    await exportWAV(false, chair.id);
    await new Promise(r => setTimeout(r, 100));
  }
};

function exportMIDI() {
  const bpm = state.bpm;
  const bars = state.bars;
  const ticksPerBeat = 480;
  const stepTicks = ticksPerBeat / 4;
  const totalTicks = bars * 4 * ticksPerBeat;

  function writeVarLen(n) {
    const bytes = [];
    bytes.push(n & 0x7f);
    n >>= 7;
    while (n > 0) {
      bytes.push((n & 0x7f) | 0x80);
      n >>= 7;
    }
    return bytes.reverse();
  }

  const tracks = [];
  const tempo = Math.round(60000000 / bpm);
  const tempoBytes = [0x00, 0xFF, 0x51, 0x03, (tempo >> 16) & 0xff, (tempo >> 8) & 0xff, tempo & 0xff];
  const tsBytes = [0x00, 0xFF, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08];
  tracks.push([...tempoBytes, ...tsBytes, 0x00, 0xFF, 0x2F, 0x00]);

  CHAIRS.forEach(chair => {
    const events = [];
    const grid = state.grids[chair.id] || Array(16).fill(0);
    const vels = state.stepVels[chair.id] || Array(16).fill(100);
    for (let s = 0; s < bars * 16; s++) {
      const idx = s % 16;
      if (!grid[idx] || state.mutes[chair.id]) continue;
      const tick = s * stepTicks;
      const note = chair.midiNote;
      const vel = Math.min(127, Math.max(1, vels[idx]));
      events.push({ tick, type: 'on', note, vel });
      events.push({ tick: tick + Math.round(stepTicks * 0.8), type: 'off', note, vel: 0 });
    }
    events.sort((a, b) => a.tick - b.tick);
    let trackData = [];
    let lastTick = 0;
    events.forEach(ev => {
      const delta = ev.tick - lastTick;
      trackData.push(...writeVarLen(delta));
      if (ev.type === 'on') {
        trackData.push(0x90, ev.note, ev.vel);
      } else {
        trackData.push(0x80, ev.note, 0);
      }
      lastTick = ev.tick;
    });
    trackData.push(...writeVarLen(totalTicks - lastTick), 0xFF, 0x2F, 0x00);
    tracks.push(trackData);
  });

  const header = [0x4D, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x01, (tracks.length >> 8) & 0xff, tracks.length & 0xff, (ticksPerBeat >> 8) & 0xff, ticksPerBeat & 0xff];
  let midi = [...header];
  tracks.forEach(td => {
    const len = td.length;
    midi.push(0x4D, 0x54, 0x72, 0x6B, (len >> 24) & 0xff, (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff);
    midi.push(...td);
  });
  const blob = new Blob([new Uint8Array(midi)], { type: 'audio/midi' });
  download(blob, `ultraforge-${state.recipe}-${bpm}bpm-${state.key}.mid`);
}

document.getElementById('export-midi').onclick = exportMIDI;

document.getElementById('midi-btn').onclick = async () => {
  if (navigator.requestMIDIAccess) {
    try {
      const midi = await navigator.requestMIDIAccess();
      document.getElementById('midi-status').textContent = 'on';
      for (const input of midi.inputs.values()) {
        input.onmidimessage = msg => {
          const [status, note, vel] = msg.data;
          if (status === 144 && vel > 0) {
            handleMidiNote(note, vel);
          }
        };
      }
    } catch(e) {
      document.getElementById('midi-status').textContent = 'failed';
    }
  }
};

function handleMidiNote(note, vel) {
  let target = CHAIRS.find(c => c.midiNote === note) || CHAIRS.find(c => c.type === 'melodic');
  if (!target) return;
  if (state.recording && playing) {
    const idx = currentStepHighlight;
    state.grids[target.id][idx] = 1;
    state.stepVels[target.id][idx] = vel;
    buildGrids();
    saveState();
  }
  if (buffers[target.id]) {
    const root = noteFromChord(state.chords.split(/\s+/)[0] || 'Am');
    playNote(target, ctx.currentTime, vel / 127, root, 0, false);
  }
}

function buildKeys() {
  const keys = document.getElementById('keys');
  const notes = [60,62,64,65,67,69,71,72];
  notes.forEach(n => {
    const k = document.createElement('div');
    k.className = 'key';
    k.onmousedown = () => handleMidiNote(n, 100);
    k.onmouseup = () => {};
    keys.appendChild(k);
  });
}
buildKeys();

console.log('UltraForge loaded — full engine rules enforced. Tap to start.');
