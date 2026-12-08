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

// Regression: when the last life was lost the game froze every arena
// animation and jumped straight to results, so players never saw the
// deciding blast or who was eliminated.
test("a finished match keeps animating under a verdict instead of freezing", async () => {
  const target = new EventTarget(), page = new EventTarget();
  target.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  const byClass = new Map();
  function element() {
    const builder = { node: { animate() {} }, attrs: {}, content: "" };
    for (const name of ["children", "child", "bindText", "clear", "remove", "on", "focus"]) builder[name] = () => builder;
    builder.class = (name) => { byClass.set(name, builder); return builder; };
    builder.text = (value) => { builder.content = value; return builder; };
    builder.attr = (name, value) => { builder.attrs[name] = value; return builder; };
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
  const player = (extra) => ({ id: "self", nickname: "P", skinId: "red", x: 1.5, y: 1.5, lives: 1, connected: true, speed: 3,
    direction: "down", inputDirection: "down", inputMoving: false, processedSequence: 0, ...extra });
  const frame = (status, tick, extra) => ({ id: "m", matchId: "m", mapId: "starlight", stateSequence: tick, tick, serverTime: tick * 50,
    mapRevision: 0, status, activePlayers: 1, bombs: [], flames: [], powerups: [], destroyedBlocks: [], closedCells: [],
    arena: { columns: 15, rows: 13, tiles: Array(195).fill("empty") }, players: [player(extra)] });

  screen.start(frame("playing", 1), "self");
  screen.setActive(true, true);
  screen.snapshot(frame("playing", 2));
  const layout = byClass.get("game-layout");
  assert.equal(layout.attrs["data-online"], true, "a live match animates");

  // The deciding hit: the last life is gone and the server ends the match.
  screen.snapshot(frame("ended", 3, { lives: 0, eliminated: true }));
  assert.equal(layout.attrs["data-online"], true, "the final blast and elimination still animate");
  const finale = byClass.get("match-finale");
  assert.equal(finale.attrs.hidden, true);
  screen.finish("Relay wins!");
  assert.equal(finale.attrs.hidden, false);
  assert.equal(byClass.get("match-finale").attrs.role, "status");

  // Hidden behind the results screen, the arena pauses again.
  screen.setActive(false, true);
  assert.equal(layout.attrs["data-online"], false);
  screen.reset();
  assert.equal(finale.attrs.hidden, true, "the verdict never leaks into the next match");
});

// Regression: a tab that was hidden at the deciding hit (a second player's or
// a spectator's tab) painted nothing during the finale, then jumped straight
// to results when shown. Its finale now starts once it becomes visible.
test("the finale waits for a hidden tab and skips stale results", async () => {
  const { finaleDelay, finaleMs, revealWindowMs } = await import("../frontend/src/game/finale.js");
  assert.equal(finaleDelay(40, true), finaleMs - 40, "a live result runs the rest of the finale");
  assert.equal(finaleDelay(-500, true), finaleMs, "clock skew never lengthens it");
  assert.equal(finaleDelay(finaleMs + 1, true), 0, "a refresh after the end goes straight to results");
  assert.equal(finaleDelay(4000, false), finaleMs, "a tab shown soon after the end gets the whole finale");
  assert.equal(finaleDelay(revealWindowMs, false), 0, "a tab shown much later goes straight to results");
});
