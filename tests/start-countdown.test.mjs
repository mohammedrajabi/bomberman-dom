import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";
import { createKeyboardController } from "../frontend/src/game/keyboard.js";
import { createTimeline } from "../frontend/src/game/interpolation.js";
import { createPredictor } from "../frontend/src/game/prediction.js";
import { createGamePreferences, keyLabel } from "../frontend/src/game/preferences.js";
import { createFrameMeter } from "../frontend/src/game/frame-meter.js";
import { voiceUrl } from "../frontend/src/audio/audio.js";

function element() {
  const node = { attrs: {}, content: "", kids: [], animate() {} };
  const builder = { node };
  builder.attr = (k, v) => { node.attrs[k] = v; return builder; };
  builder.text = (v) => { node.content = String(v); return builder; };
  builder.clear = () => { node.kids = []; node.content = ""; return builder; };
  builder.child = (kid) => { node.kids.push(kid); return builder; };
  for (const name of ["class", "children", "bindText", "remove", "on", "focus"]) builder[name] = () => builder;
  return builder;
}

async function load(file, names) {
  const source = await readFile(new URL(`../frontend/src/components/${file}`, import.meta.url), "utf8");
  const context = { element };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace(/export /g, "") +
    `\nglobalThis.api = { ${names} };`, context);
  return context.api;
}

test("count-in shows 3, 2, 1 then GO and calls each step once", async () => {
  const { startCountdown, countStep, goHold, countCalls } = await load("start-countdown.js", "startCountdown, countStep, goHold, countCalls");
  assert.deepEqual([3000, 2001, 2000, 1, 0, -goHold + 1, -goHold, 3001].map(countStep), [3, 3, 2, 1, "go", "go", "", ""]);
  const calls = [];
  const count = startCountdown({ onStep: (step) => calls.push(step) });
  // Server is 1000 ms ahead of local time; play begins at server 4000.
  count.start({ serverTime: 1000, startedAt: 4000 }, 0);
  assert.equal(count.counting, true);
  assert.deepEqual(calls, [], "the first call waits for the render loop");
  for (const now of [0, 16, 500, 999.5, 1000, 1500, 2000, 2999, 3000, 3400, 3900, 5000]) count.tick(now);
  assert.deepEqual(calls, [3, 2, 1, "go"]);
  assert.equal(count.counting, false);
  assert.equal(count.root.node.attrs.hidden, true);
  // Each step label is a fresh node so its animation restarts.
  count.start({ serverTime: 1000, startedAt: 2500 }, 0);
  count.tick(0);
  assert.equal(count.root.node.kids[0].node.content, "2");
  count.tick(1500);
  assert.equal(count.root.node.kids[0].node.content, "GO!");
  assert.equal(count.root.node.attrs["data-step"], "go");
  // A match that starts unfrozen (a tutorial stage) never shows GO.
  calls.length = 0;
  count.start({ serverTime: 5000, startedAt: 5000 }, 0);
  for (const now of [0, 16, 400, 1000]) count.tick(now);
  assert.deepEqual(calls, []);
  assert.equal(count.root.node.attrs.hidden, true);
  // A reconnect after play began shows nothing and calls nothing.
  calls.length = 0;
  count.start({ serverTime: 9000, startedAt: 4000 }, 0);
  count.tick(0);
  assert.deepEqual(calls, []);
  assert.equal(count.counting, false);
  for (const clip of countCalls) {
    const data = await readFile(new URL(`../frontend${voiceUrl(clip)}`, import.meta.url));
    assert.equal(data.toString("ascii", 8, 12), "WAVE", clip);
    const seconds = (data.length - 44) / data.readUInt32LE(28);
    assert.ok(seconds > 0.2 && seconds < 3, `${clip}: ${seconds}s`);
  }
});

test("match clock holds at full time during the count-in", async () => {
  const { matchClock } = await load("match-clock.js", "matchClock");
  const clock = matchClock({});
  clock.start({ serverTime: 1000, startedAt: 4000, clock: { endsAt: 154000, closing: [] } }, 0);
  assert.equal(clock.root.node.attrs["aria-label"], "Time left 2:30");
  clock.tick(2000);
  assert.equal(clock.root.node.attrs["aria-label"], "Time left 2:30");
  clock.tick(4500);
  assert.equal(clock.root.node.attrs["aria-label"], "Time left 2:29");
});

test("keys held during the count-in move the player only at GO", async () => {
  const { startCountdown, countCalls } = await load("start-countdown.js", "startCountdown, countCalls");
  const target = new EventTarget(), page = new EventTarget();
  target.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  let now = 0, frame;
  const sent = [], calls = [];
  const source = await readFile(new URL("../frontend/src/screens/game.js", import.meta.url), "utf8");
  const runtime = {
    element, state, character: element, createTimeline, createPredictor, createGamePreferences, keyLabel, createFrameMeter,
    createKeyboardController: (send, options) => createKeyboardController(send, { ...options, target, page }),
    combatRenderer: () => ({ snapshot() {}, start() {}, clear() {}, release() {} }),
    powerupNotifications: () => ({ root: element(), clear() {} }),
    matchClock: () => ({ root: element(), start() {}, sync() {}, tick() {}, stop() {}, phase: undefined }),
    startCountdown, countCalls, sent, calls,
    setTimeout, clearTimeout,
    window: target, performance: { now: () => now },
    requestAnimationFrame(callback) { frame = callback; return 1; }, cancelAnimationFrame() {},
  };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function") +
    "\nglobalThis.screen = gameScreen({send:(type,payload)=>sent.push({type,...payload}),onLeave(){},callout:(clip)=>calls.push(clip)});", runtime);
  const screen = runtime.screen;
  const player = { id: "self", nickname: "Player", skinId: "red", x: 1.5, y: 1.5, lives: 3, connected: true,
    speed: 3, direction: "down", inputDirection: "down", inputMoving: false, sequence: 0, processedSequence: 0 };
  screen.start({ id: "match", matchId: "match", mapId: "starlight", stateSequence: 1, tick: 0,
    serverTime: 0, startedAt: 3000, mapRevision: 0, status: "playing", activePlayers: 2,
    arena: { columns: 15, rows: 13, tiles: Array(195).fill("empty") }, players: [player] }, "self");
  screen.setActive(true, true);
  const step = (at) => { now = at; frame(now); };
  const key = (type, value) => {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, "key", { value });
    target.dispatchEvent(e);
  };
  step(16);
  key("keydown", "d");
  key("keydown", " ");
  step(1500);
  assert.deepEqual(sent, [], "nothing is sent while the server holds play");
  step(2990);
  assert.deepEqual(calls, ["count-3", "count-2", "count-1"]);
  step(3005);
  assert.deepEqual(calls, ["count-3", "count-2", "count-1", "count-go"]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "game.input");
  assert.equal(sent[0].direction, "right");
  assert.equal(sent[0].moving, true);
  screen.reset();
});
