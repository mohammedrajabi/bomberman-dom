// Original short chip melodies. Each step is a MIDI pitch, zero is a rest.
const scores = {
  menu: [0.28, [62, 0, 69, 66, 0, 64, 69, 0, 62, 66, 71, 0, 69, 64, 0, 0]],
  lobby: [0.22, [55, 62, 0, 64, 67, 0, 64, 62, 57, 64, 0, 66, 69, 66, 62, 0]],
  match: [0.16, [52, 59, 64, 0, 55, 62, 67, 62, 52, 59, 64, 67, 69, 0, 66, 62]],
  // Sudden death: the match riff a fourth higher at a racing tempo.
  sudden: [0.12, [57, 64, 69, 64, 60, 67, 72, 67, 57, 64, 69, 72, 74, 72, 69, 64]],
  results: [
    0.32,
    [60, 64, 67, 72, 0, 71, 67, 64, 65, 69, 72, 0, 67, 64, 60, 0],
  ],
};
// Sound effects are layered chip voices rendered once into buffers:
// pulse/triangle tones, NES-style stepped noise and a sine sub drop for
// impacts, with pitch sweeps, vibrato and an echo tail.
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
// A melody line: each entry is a MIDI pitch or [pitch, beats]; 0 rests.
function line(seq, step, voice, at = 0) {
  const out = [];
  let time = at;
  for (const entry of seq) {
    const [midi, beats = 1] = Array.isArray(entry) ? entry : [entry];
    if (midi) out.push({ dur: step * beats * 0.95, decay: 1.4, ...voice, at: time, from: hz(midi) });
    time += step * beats;
  }
  return out;
}
const cues = {
  select: { peak: 0.5, echo: [0.07, 0.22], layers: line([84, 91], 0.045, { wave: "pulse", duty: 0.25 }) },
  join: { peak: 0.6, echo: [0.11, 0.3], layers: [
    ...line([72, 76, 79, 84], 0.07, { wave: "pulse", duty: 0.125 }),
    { wave: "tri", from: hz(48), dur: 0.32, vol: 0.8 },
    { wave: "tri", from: hz(96), at: 0.28, dur: 0.22, vol: 0.35, vibrato: [7, 0.02] },
  ] },
  countdown: { peak: 0.55, echo: [0.09, 0.2], layers: [
    { wave: "pulse", from: 880, dur: 0.09, decay: 1.2 },
    { wave: "tri", from: 440, dur: 0.13, vol: 0.7 },
  ] },
  // Anime power-up stinger before a skin's name: a rising whoosh into a heavy hit and shimmer.
  "skin.select": { peak: 0.8, echo: [0.12, 0.28], layers: [
    { wave: "noise", from: 900, to: 9000, dur: 0.2, vol: 0.55, smooth: 0.5, curve: 2, decay: 0.2 },
    { wave: "pulse", duty: 0.125, from: 220, to: 880, dur: 0.2, vol: 0.25, curve: 2, decay: 0.3 },
    { wave: "sine", from: 150, to: 40, at: 0.19, dur: 0.45, vol: 1.4, decay: 1.8 },
    { wave: "noise", from: 7000, to: 1200, at: 0.19, dur: 0.3, vol: 0.7, smooth: 0.4, decay: 2 },
    ...line([96, 100, 103], 0.04, { wave: "tri", vol: 0.3, vibrato: [9, 0.02] }, 0.24),
  ] },
  // Notices: a falling two-note alert for errors, a soft rising blip otherwise.
  "notice.error": { peak: 0.45, echo: [0.08, 0.18], layers: line([76, 70], 0.08, { wave: "pulse", duty: 0.25 }) },
  "notice.info": { peak: 0.35, echo: [0.08, 0.18], layers: line([79, 86], 0.05, { wave: "tri" }) },
  // New character: a bright fanfare before the announcer says the name.
  "skin.unlocked": { peak: 0.75, echo: [0.14, 0.3], layers: [
    ...line([72, 76, 79, 84, 0, [88, 3]], 0.08, { wave: "pulse", duty: 0.25 }),
    ...line([48, 55, [60, 4]], 0.16, { wave: "tri", vol: 0.8 }),
    { wave: "noise", from: 9000, to: 3000, at: 0.4, dur: 0.35, vol: 0.25, smooth: 0.4, decay: 2 },
  ] },
  "bomb.placed": { peak: 0.6, layers: [
    { wave: "sine", from: 190, to: 70, dur: 0.13, decay: 2 },
    { wave: "noise", from: 9000, at: 0.02, dur: 0.18, vol: 0.3, smooth: 0.6, decay: 1.5 },
  ] },
  "bomb.detonated": { peak: 0.5, layers: [
    { wave: "pulse", duty: 0.25, from: 1200, to: 1800, dur: 0.05 },
    { wave: "pulse", duty: 0.25, from: 1800, at: 0.06, dur: 0.05 },
    { wave: "tri", from: 200, to: 900, dur: 0.18, vol: 0.6 },
  ] },
  "bomb.pushed": { peak: 0.4, layers: [
    { wave: "noise", from: 1500, to: 4000, dur: 0.22, smooth: 0.3, decay: 1 },
    { wave: "tri", from: 300, to: 500, dur: 0.2, vol: 0.5 },
  ] },
  "bomb.exploded": { peak: 0.95, echo: [0.16, 0.32], layers: [
    { wave: "sine", from: 110, to: 32, dur: 0.9, curve: 0.5, decay: 1.6 },
    { wave: "pulse", from: 220, to: 40, dur: 0.35, vol: 0.35, decay: 2 },
    { wave: "noise", from: 6000, to: 900, dur: 0.75, vol: 0.8, smooth: 0.5, decay: 1.8 },
    { wave: "noise", from: 2500, to: 600, at: 0.12, dur: 0.6, vol: 0.3, smooth: 0.25, decay: 1.2 },
  ] },
  "block.destroyed": { peak: 0.5, layers: [
    { wave: "noise", from: 3000, to: 700, dur: 0.28, smooth: 0.4, decay: 1.6 },
    { wave: "pulse", duty: 0.25, from: 160, to: 80, dur: 0.1, vol: 0.45 },
    ...[0.08, 0.13, 0.19].map((at) => ({ wave: "noise", from: 4000, at, dur: 0.03, vol: 0.45 })),
  ] },
  "powerup.spawned": { peak: 0.3, echo: [0.1, 0.25], layers: line([88, 95], 0.06, { wave: "tri", vibrato: [8, 0.015] }) },
  // The signature pickup jingle: a bright rising arpeggio over a third below.
  "powerup.collected": { peak: 0.6, echo: [0.12, 0.32], layers: [
    ...line([76, 79, 84, 88], 0.055, { wave: "pulse", duty: 0.25 }),
    ...line([64, 67, 72, 76], 0.055, { wave: "tri", vol: 0.6 }),
    { wave: "tri", from: hz(100), at: 0.22, dur: 0.25, vol: 0.3, vibrato: [7, 0.02] },
  ] },
  "powerup.destroyed": { peak: 0.3, layers: [
    { wave: "noise", from: 8000, to: 2000, dur: 0.15, smooth: 0.5 },
    { wave: "pulse", duty: 0.125, from: 600, to: 200, dur: 0.12, vol: 0.8 },
  ] },
  "player.life_added": { peak: 0.55, echo: [0.12, 0.3], layers: [
    ...line([79, 83, 86, 91], 0.06, { wave: "tri" }),
    { wave: "pulse", from: hz(91), at: 0.24, dur: 0.3, vol: 0.5, vibrato: [6, 0.02] },
  ] },
  "player.damaged": { peak: 0.65, layers: [
    { wave: "pulse", from: 700, to: 180, dur: 0.28, vibrato: [30, 0.06] },
    { wave: "noise", from: 5000, dur: 0.12, smooth: 0.5, decay: 2 },
    { wave: "sine", from: 140, to: 60, dur: 0.2, vol: 1.2 },
  ] },
  "player.eliminated": { peak: 0.75, echo: [0.2, 0.38], layers: [
    ...line([67, 63, 60, 55], 0.11, { wave: "pulse" }),
    { wave: "sine", from: 90, to: 30, at: 0.4, dur: 1, decay: 1.5, vol: 1.6 },
    { wave: "noise", from: 2000, to: 400, at: 0.4, dur: 0.7, smooth: 0.3, decay: 1.6 },
  ] },
  // Air-raid siren over a sub boom: two rising wails, then the floor drops.
  "match.sudden_death": { peak: 0.85, echo: [0.18, 0.3], layers: [
    { wave: "sine", from: 70, to: 30, dur: 1.4, vol: 1.4, decay: 1.2 },
    { wave: "noise", from: 5000, to: 500, dur: 0.9, vol: 0.5, smooth: 0.4, decay: 1.6 },
    ...[0, 0.55].map((at) => ({ wave: "pulse", duty: 0.25, from: 330, to: 880, at, dur: 0.5, vol: 0.45, curve: 0.6, vibrato: [11, 0.03] })),
    ...[0, 0.55].map((at) => ({ wave: "tri", from: 165, to: 440, at, dur: 0.5, vol: 0.5, curve: 0.6 })),
  ] },
  // A stone wall slamming down: a low thud with a gritty crunch.
  "arena.closed": { peak: 0.55, layers: [
    { wave: "sine", from: 130, to: 34, dur: 0.32, vol: 1.3, decay: 2.2 },
    { wave: "noise", from: 2600, to: 300, dur: 0.24, vol: 0.6, smooth: 0.35, decay: 2 },
    { wave: "pulse", duty: 0.25, from: 95, to: 50, dur: 0.08, vol: 0.4 },
  ] },
  victory: { peak: 0.7, echo: [0.15, 0.3], layers: [
    ...line([67, 72, 76, 79, 0, 76, [84, 4]], 0.11, { wave: "pulse", duty: 0.25 }),
    ...line([48, 55, 52, [48, 2]], 0.22, { wave: "tri", vol: 0.9 }),
    ...[72, 76, 79].map((midi) => ({ wave: "tri", from: hz(midi), at: 0.66, dur: 0.6, vol: 0.4, decay: 1.2 })),
  ] },
  defeat: { peak: 0.6, echo: [0.18, 0.3], layers: [
    ...line([64, 63, 62, [61, 3]], 0.3, { wave: "pulse", vibrato: [6, 0.03], decay: 0.8 }),
    ...line([40, 39, 38, [37, 3]], 0.3, { wave: "tri", vol: 0.9, decay: 0.8 }),
  ] },
};
const cueRate = 32000;
// Announcer clips: each skin's name, plus match calls such as "sudden-death".
export const voiceUrl = (skinId) => `/assets/voice/${skinId}.wav`;
const voiceDelay = 0.2;

function wave(kind, phase, duty) {
  const p = phase % 1;
  if (kind === "pulse") return p < duty ? 1 : -1;
  if (kind === "tri") return 4 * Math.abs(p - 0.5) - 1;
  return Math.sin(2 * Math.PI * p);
}

// Seeded xorshift noise so every render is identical.
function noise() {
  let seed = 0x9e3779b9;
  return () => {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    return (seed >>> 0) / 4294967296 * 2 - 1;
  };
}

// Adds one voice to out: a wave with an optional pitch sweep, vibrato,
// one-pole smoothing (softer tone) and an attack/decay envelope.
function addLayer(out, l, rate, random) {
  const start = Math.round((l.at ?? 0) * rate), count = Math.round(l.dur * rate);
  const to = l.to ?? l.from, curve = l.curve ?? 1, duty = l.duty ?? 0.5;
  const sweep = to !== l.from, ratio = to / l.from, decay = l.decay ?? 1;
  const attack = l.attack ?? 0.003, vol = l.vol ?? 1, keep = l.smooth ? 1 - l.smooth : 1;
  const [vibRate, vibDepth] = l.vibrato ?? [0, 0];
  let phase = 0, held = 0, smoothed = 0;
  let freq = l.from, envelope = 0;
  for (let i = 0; i < count && start + i < out.length; i++) {
    // Pitch and envelope move slowly, so they are updated every 16 samples.
    if ((i & 15) === 0) {
      const t = i / rate, k = i / count;
      freq = sweep ? l.from * ratio ** (k ** curve) : l.from;
      if (vibDepth) freq *= 1 + vibDepth * Math.sin(2 * Math.PI * vibRate * t);
      envelope = (1 - k) ** decay * vol;
    }
    const before = phase;
    phase += freq / rate;
    let value;
    if (l.wave === "noise") {
      // Stepped noise: a new random level each cycle, like a chip noise channel.
      if (Math.floor(phase) !== Math.floor(before)) held = random();
      value = held;
    } else value = wave(l.wave, phase, duty);
    smoothed += keep * (value - smoothed);
    out[start + i] += smoothed * envelope * Math.min(1, i / (attack * rate));
  }
}

function normalize(out, peak) {
  let max = 0;
  for (const v of out) max = Math.max(max, Math.abs(v));
  const scale = max ? peak / max : 0;
  for (let i = 0; i < out.length; i++) out[i] *= scale;
  return out;
}

// Renders one cue to normalized samples. Pure, so tests can check every cue.
export function renderCue(name, rate = cueRate) {
  const { layers, echo, peak } = cues[name];
  const end = Math.max(...layers.map((l) => (l.at ?? 0) + l.dur));
  const tail = echo ? echo[0] * 4 : 0.02;
  const out = new Float32Array(Math.ceil((end + tail) * rate));
  const random = noise();
  for (const l of layers) addLayer(out, l, rate, random);
  if (echo) {
    const delay = Math.round(echo[0] * rate);
    for (let i = delay; i < out.length; i++) out[i] += out[i - delay] * echo[1];
  }
  return normalize(out, peak);
}
export const cueNames = Object.keys(cues);
const key = "bomberman.audio.v1";
const defaults = { muted: false, music: 0.28, effects: 0.45, musicEnabled: true, effectsEnabled: true };
const volume = (v, fallback) =>
  Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;

function preferences(values) {
  return {
    musicEnabled: values?.musicEnabled !== false,
    effectsEnabled: values?.effectsEnabled !== false,
    muted: typeof values?.muted === "boolean" ? values.muted : false,
    music: volume(values?.music, defaults.music),
    effects: volume(values?.effects, defaults.effects),
  };
}

// Buffer synthesis happens once per cue. Loops run on the audio clock with no JS timer.
function synth(context, [step, notes], music) {
  const rate = 22050,
    length = Math.round(step * rate);
  const buffer = context.createBuffer(1, length * notes.length, rate);
  const samples = buffer.getChannelData(0);
  notes.forEach((note, index) => {
    if (!note) return;
    const hz = 440 * 2 ** ((note - 69) / 12);
    for (let i = 0; i < length; i++) {
      const phase = (i * hz) / rate;
      const triangle = 4 * Math.abs((phase % 1) - 0.5) - 1;
      const envelope = Math.min(1, i / 90) * (1 - i / length) ** 2;
      samples[index * length + i] =
        envelope *
        (music
          ? 0.24 * triangle + 0.055 * Math.sin(Math.PI * phase)
          : 0.3 * triangle + 0.05 * (phase % 1 < 0.35 ? 1 : -1));
    }
  });
  return buffer;
}

export function createAudio({
  storage,
  contextFactory = () => new AudioContext(),
} = {}) {
  let settings = { ...defaults };
  try {
    storage ??= window.localStorage;
    settings = preferences(JSON.parse(storage.getItem(key)));
  } catch {
    /* Private mode. */
  }
  let context,
    musicGain,
    effectsGain,
    loop,
    scene,
    paused = false,
    announcer,
    voiceRequest = 0;
  const voices = new Map(),
    bank = new Map(),
    active = new Set(),
    lastCue = new Map();
  function stop(node) {
    if (node) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
  }
  function silence() {
    stop(announcer);
    announcer = undefined;
    stop(loop);
    loop = undefined;
    for (const source of active) stop(source);
    active.clear();
    lastCue.clear();
  }
  function bufferFor(name, music) {
    const id = (music ? "music:" : "cue:") + name;
    if (!bank.has(id)) {
      if (music) bank.set(id, synth(context, scores[name], true));
      else {
        const samples = renderCue(name, cueRate);
        const buffer = context.createBuffer(1, samples.length, cueRate);
        buffer.getChannelData(0).set(samples);
        bank.set(id, buffer);
      }
    }
    return bank.get(id);
  }
  // Render effects ahead of time, one per task, so none is built mid-match.
  function warm(names = [...cueNames]) {
    if (!context || !names.length) return;
    bufferFor(names.shift(), false);
    setTimeout(() => warm(names), 0);
  }
  function voiceFor(skinId) {
    if (!voices.has(skinId)) {
      const loading = fetch(voiceUrl(skinId))
        .then((response) => {
          if (!response.ok) throw new Error(response.statusText);
          return response.arrayBuffer();
        })
        .then((data) => context.decodeAudioData(data));
      // A failed clip can be retried on the next click.
      loading.catch(() => voices.delete(skinId));
      voices.set(skinId, loading);
    }
    return voices.get(skinId);
  }
  const effectsOff = () =>
    !context ||
    context.state !== "running" ||
    paused ||
    settings.muted ||
    settings.effectsEnabled === false ||
    !settings.effects;
  function nodeFor(name, music) {
    const source = context.createBufferSource();
    source.buffer = bufferFor(name, music);
    source.connect(music ? musicGain : effectsGain);
    return source;
  }
  function sync() {
    if (!context) return;
    musicGain.gain.value = settings.muted || settings.musicEnabled === false ? 0 : settings.music;
    effectsGain.gain.value = settings.muted || settings.effectsEnabled === false ? 0 : settings.effects;
    if (paused || settings.muted) {
      silence();
      return;
    }
    if ((!settings.music || settings.musicEnabled === false) && loop) {
      stop(loop);
      loop = undefined;
    }
    if (
      context.state === "running" &&
      !loop &&
      settings.music &&
      settings.musicEnabled !== false &&
      scores[scene]
    ) {
      loop = nodeFor(scene, true);
      loop.loop = true;
      loop.start();
    }
  }
  return {
    get settings() {
      return { ...settings };
    },
    set(values) {
      settings = preferences({ ...settings, ...values });
      try {
        storage?.setItem(key, JSON.stringify(settings));
      } catch {
        /* Memory fallback. */
      }
      sync();
    },
    async unlock() {
      if (paused || context?.state === "running") return;
      try {
        if (!context) {
          context = contextFactory();
          musicGain = context.createGain();
          effectsGain = context.createGain();
          musicGain.connect(context.destination);
          effectsGain.connect(context.destination);
        }
        if (context.state !== "running") await context.resume();
        sync();
        warm();
      } catch {
        /* Audio is optional on browsers without a usable output. */
      }
    },
    scene(name) {
      if (name !== scene) {
        silence();
        scene = name;
        sync();
      }
    },
    play(name) {
      if (!Object.hasOwn(cues, name) || effectsOff()) return;
      const now = context.currentTime;
      if (active.size >= 8 || now - (lastCue.get(name) ?? -1) < 0.085) return;
      lastCue.set(name, now);
      const source = nodeFor(name, false);
      active.add(source);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
      };
      source.start();
    },
    // Fetch and decode a clip ahead of time so a mid-match call plays on cue.
    prepareVoice(id) {
      if (context) voiceFor(id).catch(() => {});
    },
    // Length of a clip in seconds, or 0 when it cannot be loaded.
    async voiceLength(id) {
      if (!context) return 0;
      try { return (await voiceFor(id)).duration; } catch { return 0; }
    },
    // Stinger then the announced clip. A newer call replaces the previous one.
    async voice(skinId, stinger = "skin.select", delay = voiceDelay) {
      if (effectsOff()) return;
      stop(announcer);
      announcer = undefined;
      const requested = context.currentTime;
      this.play(stinger);
      const token = ++voiceRequest;
      let buffer;
      try {
        buffer = await voiceFor(skinId);
      } catch {
        return;
      }
      if (token !== voiceRequest || effectsOff()) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(effectsGain);
      source.onended = () => {
        if (announcer === source) announcer = undefined;
        source.disconnect();
      };
      announcer = source;
      source.start(Math.max(context.currentTime, requested + delay));
    },
    pause(value) {
      paused = value;
      sync();
    },
    destroy() {
      silence();
      bank.clear();
      voices.clear();
      if (context) {
        musicGain.disconnect();
        effectsGain.disconnect();
        void context.close().catch(() => {});
        context = undefined;
      }
    },
  };
}
