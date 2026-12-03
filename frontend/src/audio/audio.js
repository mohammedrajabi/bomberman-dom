// Original short chip melodies. Each step is a MIDI pitch, zero is a rest.
const scores = {
  menu: [0.28, [62, 0, 69, 66, 0, 64, 69, 0, 62, 66, 71, 0, 69, 64, 0, 0]],
  lobby: [0.22, [55, 62, 0, 64, 67, 0, 64, 62, 57, 64, 0, 66, 69, 66, 62, 0]],
  match: [0.16, [52, 59, 64, 0, 55, 62, 67, 62, 52, 59, 64, 67, 69, 0, 66, 62]],
  results: [
    0.32,
    [60, 64, 67, 72, 0, 71, 67, 64, 65, 69, 72, 0, 67, 64, 60, 0],
  ],
};
const cues = {
  select: [0.052, [76, 81]],
  join: [0.08, [61, 68, 73]],
  countdown: [0.085, [80]],
  "bomb.placed": [0.07, [47, 40]],
  "bomb.exploded": [0.06, [54, 40, 31, 22]],
  "block.destroyed": [0.035, [52, 44]],
  "powerup.collected": [0.065, [72, 76, 83]],
  "player.damaged": [0.075, [67, 56, 46]],
  "player.eliminated": [0.11, [58, 51, 46, 35]],
  victory: [0.13, [67, 71, 74, 79]],
  defeat: [0.16, [65, 60, 55, 48]],
};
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
    paused = false;
  const bank = new Map(),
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
    stop(loop);
    loop = undefined;
    for (const source of active) stop(source);
    active.clear();
    lastCue.clear();
  }
  function nodeFor(name, music) {
    if (!bank.has(name))
      bank.set(name, synth(context, (music ? scores : cues)[name], music));
    const source = context.createBufferSource();
    source.buffer = bank.get(name);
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
      if (
        !Object.hasOwn(cues,name) ||
        !context ||
        context.state !== "running" ||
        paused ||
        settings.muted ||
        settings.effectsEnabled === false ||
        !settings.effects
      )
        return;
      const now = context.currentTime;
      if (active.size >= 5 || now - (lastCue.get(name) ?? -1) < 0.085) return;
      lastCue.set(name, now);
      const source = nodeFor(name, false);
      active.add(source);
      source.onended = () => {
        active.delete(source);
        source.disconnect();
      };
      source.start();
    },
    pause(value) {
      paused = value;
      sync();
    },
    destroy() {
      silence();
      bank.clear();
      if (context) {
        musicGain.disconnect();
        effectsGain.disconnect();
        void context.close().catch(() => {});
        context = undefined;
      }
    },
  };
}
