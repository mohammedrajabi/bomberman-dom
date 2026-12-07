import test from "node:test";
import assert from "node:assert/strict";
import { planHint, route, cover, strikeFrom, blastCells } from "../frontend/src/game/tutorial-route.js";

// # wall, . floor, c crate.
function grid(rows) {
  const tiles = rows.join("").split("").map((c) => (c === "#" ? "wall" : c === "c" ? "block" : "empty"));
  return { columns: rows[0].length, rows: rows.length, tiles, bombs: [], powerups: [] };
}
const player = (x, y, extra = {}) => ({ id: "me", x: x + 0.5, y: y + 0.5, flameRange: 2, ...extra });

const room = grid([
  "#######",
  "#.....#",
  "#.#.#.#",
  "#...c.#",
  "#######",
]);

test("the move lesson points along the shortest path and lights the first key", () => {
  const hint = planHint("move", { ...room, me: player(1, 1), target: { x: 5, y: 1 } });
  assert.deepEqual(hint.target, { x: 5, y: 1 });
  assert.deepEqual(hint.path.map((c) => c.x), [2, 3, 4, 5]);
  assert.equal(hint.keys.move, "right");
  assert.equal(hint.label, "Go here");
  // Walls are never crossed.
  assert.deepEqual(route(room, { x: 1, y: 1 }, (c) => c.x === 1 && c.y === 3), [{ x: 1, y: 2 }, { x: 1, y: 3 }]);
});

test("the bomb lesson leads next to a crate, asks for the bomb key, then shows cover", () => {
  const far = planHint("bomb", { ...room, me: player(1, 1) });
  assert.equal(far.label, "Drop bomb here");
  assert.deepEqual(far.target, { x: 3, y: 3 }, "nearest tile beside the crate");

  const beside = planHint("bomb", { ...room, me: player(3, 3) });
  assert.deepEqual(beside.keys, { bomb: true });
  assert.deepEqual(beside.path, []);

  const bomb = { x: 3, y: 3, ownerId: "me", reach: [2, 0, 2, 0] };
  const world = { ...room, bombs: [bomb], me: player(3, 3) };
  const run = planHint("bomb", world);
  assert.equal(run.label, "Take cover!");
  const danger = blastCells(bomb).map((c) => `${c.x},${c.y}`);
  assert.ok(!danger.includes(`${run.target.x},${run.target.y}`), "cover is outside the blast");
  assert.deepEqual(cover(world, { x: 3, y: 3 }).at(-1), run.target);

  const safe = planHint("bomb", { ...world, me: player(1, 2) });
  assert.deepEqual(safe.keys, {}, "safe: just wait for the blast");
});

test("the detonate lesson walks through drop, step away and the detonate key", () => {
  assert.deepEqual(planHint("detonate", { ...room, me: player(1, 1) }).keys, { bomb: true });
  const bomb = { x: 1, y: 1, ownerId: "me", reach: [0, 1, 0, 1] };
  assert.equal(planHint("detonate", { ...room, bombs: [bomb], me: player(1, 1) }).label, "Step away");
  assert.deepEqual(planHint("detonate", { ...room, bombs: [bomb], me: player(3, 1) }).keys, { detonate: true });
});

test("the victory lesson finds a tile whose blast reaches the dummy in a straight line", () => {
  const dummy = { id: "d", x: 5.5, y: 3.5, ai: true };
  const path = strikeFrom(room, { x: 1, y: 1 }, { x: 5, y: 3 }, 2);
  const end = path.at(-1);
  assert.ok(end.x === 5 || end.y === 3);
  const hint = planHint("victory", { ...room, me: player(1, 1), dummy });
  assert.equal(hint.label, "Strike from here");
  assert.deepEqual(hint.target, end);
  assert.deepEqual(planHint("victory", { ...room, me: player(5, 1), dummy }).keys, { bomb: true });
});

test("sudden death asks the learner to hold the middle, and hints rest while respawning", () => {
  const home = { x: 3, y: 1 };
  assert.equal(planHint("sudden", { ...room, home, me: player(3, 1) }).label, "Stay here!");
  assert.equal(planHint("sudden", { ...room, home, me: player(1, 1) }).keys.move, "right");
  assert.equal(planHint("move", { ...room, target: home, me: player(1, 1, { respawning: true }) }), null);
});
