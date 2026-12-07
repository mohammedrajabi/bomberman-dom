import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { cueNames, createAudio, renderCue, voiceUrl } from "../frontend/src/audio/audio.js";
import { skins } from "../frontend/src/components/characters.js";

test("every game event the server emits has a sound", async () => {
  const dir = new URL("../backend/internal/game/", import.meta.url);
  const events = new Set();
  for (const file of await readdir(dir)) {
    if (!file.endsWith(".go") || file.endsWith("_test.go")) continue;
    for (const [, name] of (await readFile(new URL(file, dir), "utf8")).matchAll(/g\.emit\("([a-z_.]+)"/g)) events.add(name);
  }
  assert.ok(events.size >= 10, "expected to find the game events");
  for (const name of events) assert.ok(cueNames.includes(name), `no sound for ${name}`);
  for (const name of ["select", "join", "countdown", "victory", "defeat"]) assert.ok(cueNames.includes(name), name);
});

test("every cue renders finite, audible samples without clipping", () => {
  for (const name of cueNames) {
    const samples = renderCue(name, 16000);
    assert.ok(samples.length > 0 && samples.length < 16000 * 3, `${name}: ${samples.length} samples`);
    let peak = 0;
    for (const value of samples) {
      assert.ok(Number.isFinite(value), `${name} produced ${value}`);
      peak = Math.max(peak, Math.abs(value));
    }
    assert.ok(peak > 0.2 && peak <= 1, `${name} peak ${peak}`);
  }
});

test("explosions are the loudest and longest combat sound", () => {
  const length = (name) => renderCue(name, 8000).length;
  for (const name of ["bomb.placed", "block.destroyed", "player.damaged", "powerup.collected"])
    assert.ok(length("bomb.exploded") > length(name), name);
});

test("every skin has a short announcer clip", async () => {
  for (const { id } of skins) {
    const data = await readFile(new URL(`../frontend${voiceUrl(id)}`, import.meta.url));
    assert.equal(data.toString("ascii", 0, 4), "RIFF", id);
    assert.equal(data.toString("ascii", 8, 12), "WAVE", id);
    const seconds = (data.length - 44) / data.readUInt32LE(28);
    assert.ok(seconds > 0.4 && seconds < 2.5, `${id}: ${seconds}s`);
  }
});

function fakeContext() {
  const sources = [];
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1 } });
  return {
    sources,
    state: "running",
    currentTime: 1,
    destination: {},
    createGain: node,
    createBuffer: (channels, length) => ({ length, getChannelData: () => new Float32Array(length) }),
    createBufferSource() {
      const source = { ...node(), started: undefined, stopped: false,
        start(at = 0) { this.started = at; }, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    },
    decodeAudioData: async (data) => ({ voice: data.byteLength }),
    resume: async () => {},
    close: async () => {},
  };
}

test("picking a skin plays the stinger, then its name, and a new pick cuts the old name", async (t) => {
  const context = fakeContext();
  const requested = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    requested.push(url);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(url.length) };
  });
  const audio = createAudio({ storage: { getItem: () => null, setItem() {} }, contextFactory: () => context });
  await audio.unlock();
  const before = context.sources.length;
  await audio.voice("red");
  const [stinger, red] = context.sources.slice(before);
  assert.equal(stinger.buffer.length, renderCue("skin.select").length);
  assert.ok(red.buffer.voice > 0);
  assert.ok(red.started > context.currentTime, "the name lands after the stinger hit");
  context.currentTime = 2;
  await audio.voice("blue");
  assert.ok(red.stopped, "the previous name is cut off");
  assert.deepEqual(requested, [voiceUrl("red"), voiceUrl("blue")]);
  await audio.voice("red");
  assert.equal(requested.length, 2, "clips are fetched once");
  const count = context.sources.length;
  audio.set({ muted: true });
  await audio.voice("green");
  assert.equal(context.sources.length, count, "muted picks stay silent");
  audio.destroy();
});
