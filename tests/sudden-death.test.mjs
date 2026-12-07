import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { createPredictor } from "../frontend/src/game/prediction.js";
import { voiceUrl } from "../frontend/src/audio/audio.js";

function arena() {
  return { columns: 15, rows: 13, tiles: Array.from({ length: 195 }, (_, i) =>
    i % 15 === 0 || i % 15 === 14 || i < 15 || i >= 180 ? "wall" : "empty") };
}
function state(tick, extra = {}) {
  return { matchId: "m", tick, stateSequence: tick + 1, serverTime: 1000 + tick * 50, mapRevision: 0,
    bombs: [], destroyedBlocks: [], closedCells: [], arena: arena(), ...extra,
    players: [{ id: "0", x: 3.5, y: 3.5, direction: "right", inputDirection: "right", inputMoving: false,
      connected: true, speed: 3, sequence: 0, processedSequence: 0, inputReceivedAt: 0, travelDirection: "" }] };
}

test("prediction treats a closed sudden-death tile as a wall", () => {
  const predictor = createPredictor();
  predictor.reset(state(0), "0", 0);
  predictor.accept(state(1, { mapRevision: 1, closedCells: [{ x: 4, y: 3 }] }), 50);
  predictor.input({ sequence: 1, direction: "right", moving: true }, 60);
  assert.equal(predictor.sample(300).x, 3.5);
});

async function loadClock() {
  function element() {
    const node = { attrs: {}, content: "" };
    const builder = { node };
    builder.attr = (k, v) => { node.attrs[k] = v; return builder; };
    builder.text = (v) => { node.content = String(v); return builder; };
    for (const name of ["class", "children", "child"]) builder[name] = () => builder;
    return builder;
  }
  const source = await readFile(new URL("../frontend/src/components/match-clock.js", import.meta.url), "utf8");
  const context = { element };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace(/export /g, "") +
    "\nglobalThis.api = { matchClock, clockText, closingLead };", context);
  return context.api;
}

test("match clock counts down, enters sudden death and warns tiles ahead of their wall", async () => {
  const { matchClock, clockText, closingLead } = await loadClock();
  assert.equal(clockText(150000), "2:30");
  assert.equal(clockText(9001), "0:10");
  assert.equal(clockText(-5), "0:00");
  const warned = [], seconds = [];
  const clock = matchClock({ onWarn: (cell, lead) => warned.push([cell.x, lead]), onSecond: (s) => seconds.push(s) });
  // Server time = local time + 1000.
  const clockData = { endsAt: 151000, suddenDeathAt: 91000,
    closing: [{ x: 1, y: 1, at: 91000 }, { x: 2, y: 1, at: 91500 }] };
  clock.start({ serverTime: 1000, clock: clockData }, 0);
  assert.equal(clock.root.node.attrs.hidden, false);
  assert.equal(clock.root.node.attrs["data-phase"], "normal");
  clock.tick(60000);
  assert.equal(clock.root.node.attrs["data-phase"], "normal");
  clock.tick(81000);
  assert.equal(clock.root.node.attrs["data-phase"], "hurry");
  assert.deepEqual(warned, []);
  clock.tick(90000 - closingLead);
  assert.deepEqual(warned, [[1, closingLead]]);
  clock.tick(90000);
  assert.equal(clock.phase, "sudden");
  assert.equal(clock.root.node.attrs["data-phase"], "sudden");
  clock.tick(90500);
  assert.deepEqual(warned.map(([x]) => x), [1, 2]);
  // A fresher snapshot moves the estimate later, never earlier.
  clock.sync(500, 0);
  clock.tick(150000);
  assert.equal(clock.root.node.attrs["data-phase"], "over");
  assert.equal(seconds.at(-1), 0);
  clock.start({ serverTime: 0 }, 0);
  assert.equal(clock.root.node.attrs.hidden, true);
});

test("sudden death has an announcer clip", async () => {
  const data = await readFile(new URL(`../frontend${voiceUrl("sudden-death")}`, import.meta.url));
  assert.equal(data.toString("ascii", 0, 4), "RIFF");
  const seconds = (data.length - 44) / data.readUInt32LE(28);
  assert.ok(seconds > 0.8 && seconds < 3, `${seconds}s`);
});
