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

// Regression: a lobby/results control (Settings button, mode select, Play Again)
// kept focus into the next match, and the keyboard controller ignores keys
// targeted at form controls, so the local player could not walk.
test("entering a match moves focus to the arena unless settings are open", async () => {
  const target = new EventTarget(), page = new EventTarget();
  target.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const focused = [];
  function element() {
    const builder = { node: { animate() {} }, attrs: {} };
    for (const name of ["class", "children", "child", "text", "bindText", "clear", "remove", "on"])
      builder[name] = () => builder;
    builder.attr = (name, value) => { builder.attrs[name] = value; return builder; };
    builder.focus = () => { focused.push(builder); return builder; };
    return builder;
  }
  const source = await readFile(new URL("../frontend/src/screens/game.js", import.meta.url), "utf8");
  const runtime = {
    element, state, character: element, createTimeline, createPredictor, createGamePreferences, keyLabel, createFrameMeter,
    createKeyboardController: (send, options) => createKeyboardController(send, { ...options, target, page }),
    combatRenderer: () => ({ snapshot() {}, start() {}, clear() {}, release() {} }),
    powerupNotifications: () => ({ root: element(), clear() {} }),
    matchClock: () => ({ root: element(), start() {}, sync() {}, tick() {}, stop() {}, phase: undefined }),
    startCountdown: () => ({ root: element(), notice: element(), start() {}, tick() {}, stop() {}, counting: false }), countCalls: [],
    setTimeout, clearTimeout,
    window: target, performance: { now: () => 0 },
    requestAnimationFrame() {}, cancelAnimationFrame() {},
  };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace("export function", "function") +
    "\nglobalThis.screen = gameScreen({send(){},onLeave(){}});", runtime);
  const screen = runtime.screen;
  const match = id => ({ id, matchId: id, mapId: "starlight", stateSequence: 1, tick: 1, serverTime: 0,
    mapRevision: 0, status: "playing", activePlayers: 2, arena: { columns: 15, rows: 13, tiles: Array(195).fill("empty") },
    players: [{ id: "self", nickname: "P", skinId: "red", x: 1.5, y: 1.5, lives: 3, connected: true, speed: 3,
      direction: "down", inputDirection: "down", inputMoving: false, processedSequence: 0 }] });
  const arenaFocus = () => focused.filter(node => node.attrs["aria-label"]?.startsWith("Game arena")).length;

  screen.start(match("first"), "self");
  screen.setActive(true, true);
  assert.equal(arenaFocus(), 1);
  screen.setActive(true, true); // Snapshot-driven re-renders must not steal focus (e.g. from chat).
  assert.equal(arenaFocus(), 1);

  // Results, then Play Again: the rematch must refocus the arena.
  screen.setActive(false, true);
  screen.reset();
  screen.start(match("rematch"), "self");
  screen.setActive(true, true);
  assert.equal(arenaFocus(), 2);

  // An open settings dialog keeps focus; closing it returns focus to the arena.
  screen.setActive(false, true);
  screen.setSettingsOpen(true);
  screen.start(match("third"), "self");
  screen.setActive(true, true);
  assert.equal(arenaFocus(), 2);
  screen.setSettingsOpen(false);
  assert.equal(arenaFocus(), 3);
});
