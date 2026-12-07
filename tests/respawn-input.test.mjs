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

test("game screen resumes held movement through prediction after immediate and delayed respawn", async () => {
  const target = new EventTarget(), page = new EventTarget();
  target.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  let now = 0, predictor;
  const sent = [];
  // Isolate DOM construction while exercising the real screen, keyboard and predictor.
  function element() {
    const builder = { node: { animate() {} } };
    for (const name of ["class", "attr", "children", "child", "text", "bindText", "clear", "remove", "on", "focus"])
      builder[name] = () => builder;
    return builder;
  }
  const source = await readFile(new URL("../frontend/src/screens/game.js", import.meta.url), "utf8");
  const context = {
    element, state, character: element, createTimeline, createGamePreferences, keyLabel, createFrameMeter,
    createPredictor: () => (predictor = createPredictor()),
    createKeyboardController: (send, options) => createKeyboardController(send, { ...options, target, page }),
    combatRenderer: () => ({ snapshot() {}, start() {}, clear() {}, release() {} }),
    powerupNotifications: () => ({ root: element(), clear() {} }),
    matchClock: () => ({ root: element(), start() {}, sync() {}, tick() {}, stop() {}, phase: undefined }),
    startCountdown: () => ({ root: element(), notice: element(), start() {}, tick() {}, stop() {}, counting: false }), countCalls: [],
    setTimeout, clearTimeout,
    window: target, performance: { now: () => now },
    requestAnimationFrame() {}, cancelAnimationFrame() {},
  };
  const runtime = { ...context, sent };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function") +
    "\nglobalThis.screen = gameScreen({send:(type,payload)=>sent.push({type,...payload}),onLeave(){}});", runtime);
  const screen = runtime.screen;
  let order = 0;
  const player = { id: "self", nickname: "Player", skinId: "red", x: 3.5, y: 3.5,
    lives: 3, connected: true, speed: 3, direction: "down", inputDirection: "down",
    inputMoving: false, sequence: 0, processedSequence: 0, eliminated: false };
  function snapshot(changes = {}) {
    now += 50;
    return { id: "match", matchId: "match", mapId: "starlight", stateSequence: ++order, tick: order,
      serverTime: now, mapRevision: 0, status: "playing", activePlayers: 2,
      arena: { columns: 15, rows: 13, tiles: Array(195).fill("empty") },
      players: [{ ...player, ...changes }] };
  }
  function key(type, value = "") {
    const e = new Event(type, { cancelable: true });
    Object.defineProperty(e, "key", { value });
    target.dispatchEvent(e);
  }
  screen.start(snapshot(), "self");
  screen.setActive(true, true);
  key("keydown", "d");
  assert.equal(sent.length, 1);
  screen.snapshot(snapshot({ lives: 2, x: 1.5, processedSequence: 1 }));
  assert.equal(sent.length, 2);
  assert.equal(sent[1].sequence, 2);
  assert.equal(sent[1].lives, 2);
  assert.equal(sent[1].direction, "right");
  assert.equal(predictor.diagnostics().pending, 1);
  assert.ok(predictor.sample(now + 16).x > 1.5);
  screen.snapshot(snapshot({ lives: 2, x: 1.65, processedSequence: 2,
    inputDirection: "right", inputMoving: true, travelDirection: "right" }));
  assert.equal(predictor.diagnostics().pending, 0);
  screen.snapshot(snapshot({ lives: 1, x: 1.65, respawning: true, processedSequence: 2 }));
  assert.equal(predictor.diagnostics().pending, 0);
  key("keydown", "w");
  assert.equal(sent.length, 2);
  assert.equal(predictor.sample(now + 100).x, 1.65);
  screen.snapshot(snapshot({ lives: 1, x: 1.5, respawning: false, processedSequence: 2 }));
  assert.equal(sent.length, 3);
  assert.equal(sent[2].direction, "up");
  assert.equal(sent[2].sequence, 3);
  assert.ok(predictor.sample(now + 16).y < 3.5);
  screen.snapshot(snapshot({ lives: 0, eliminated: true, processedSequence: 3 }));
  key("keydown", "a");
  assert.equal(sent.length, 3);
  assert.equal(predictor.sample(now + 100).x, player.x);
  screen.reset();
});
