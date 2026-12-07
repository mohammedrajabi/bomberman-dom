// Pure grid helpers for the tutorial's on-arena hints. The server decides
// everything; these only pick where to point the learner next.
const steps = [["up", 0, -1], ["down", 0, 1], ["left", -1, 0], ["right", 1, 0]];

export const cellOf = (player) => ({ x: Math.floor(player.x), y: Math.floor(player.y) });
const key = (c) => c.x + "," + c.y;

// Tiles the learner can stand on right now: empty floor without a bomb.
// The tile they stand on always counts, even with their own fresh bomb.
export function walkable(state, from) {
  const bombs = new Set((state.bombs ?? []).map(key));
  return (c) => c.x >= 0 && c.y >= 0 && c.x < state.columns && c.y < state.rows &&
    state.tiles[c.y * state.columns + c.x] === "empty" && (!bombs.has(key(c)) || key(c) === key(from));
}

// Cells a bomb's blast will cover, using the server's reach (up, down, left, right).
export function blastCells(bomb) {
  const cells = [{ x: bomb.x, y: bomb.y }];
  steps.forEach(([, dx, dy], i) => {
    for (let n = 1; n <= (bomb.reach?.[i] ?? 0); n++) cells.push({ x: bomb.x + dx * n, y: bomb.y + dy * n });
  });
  return cells;
}

// Breadth-first search; returns the cells after `from` up to the first goal.
export function route(state, from, isGoal) {
  const open = walkable(state, from);
  const seen = new Map([[key(from), null]]);
  const queue = [from];
  while (queue.length) {
    const cell = queue.shift();
    if (isGoal(cell)) {
      const path = [];
      for (let at = cell; at && key(at) !== key(from); at = seen.get(key(at))) path.unshift(at);
      return path;
    }
    for (const [, dx, dy] of steps) {
      const next = { x: cell.x + dx, y: cell.y + dy };
      if (!seen.has(key(next)) && open(next)) {
        seen.set(key(next), cell);
        queue.push(next);
      }
    }
  }
  return null;
}

export const routeTo = (state, from, target) => route(state, from, (c) => c.x === target.x && c.y === target.y);

// Nearest tile outside every pending blast.
export function cover(state, from) {
  const danger = new Set((state.bombs ?? []).flatMap(blastCells).map(key));
  if (!danger.size) return null;
  return route(state, from, (c) => !danger.has(key(c)));
}

export const inDanger = (state, cell) => (state.bombs ?? []).flatMap(blastCells).some((c) => c.x === cell.x && c.y === cell.y);

// Which way the first step of a path goes.
export function heading(from, path) {
  const next = path?.[0];
  if (!next) return null;
  return steps.find(([, dx, dy]) => next.x - from.x === dx && next.y - from.y === dy)?.[0] ?? null;
}

// A tile from which a bomb of `range` reaches `target` along a clear line.
export function strikeFrom(state, from, target, range) {
  return route(state, from, (c) => {
    if (c.x !== target.x && c.y !== target.y) return false;
    const distance = Math.abs(c.x - target.x) + Math.abs(c.y - target.y);
    if (distance === 0 || distance > range) return false;
    const dx = Math.sign(target.x - c.x), dy = Math.sign(target.y - c.y);
    for (let n = 1; n < distance; n++)
      if (state.tiles[(c.y + dy * n) * state.columns + c.x + dx * n] !== "empty") return false;
    return true;
  });
}

const crateNear = (state) => (c) => steps.some(([, dx, dy]) => state.tiles[(c.y + dy) * state.columns + c.x + dx] === "block");
const moveKeys = (path, from) => ({ move: heading(from, path) ?? "none" });

// What to show for a step right now: a target tile with a label, the path to
// it, and the key to press. `world` is the latest snapshot reduced to the grid.
export function planHint(stepId, world) {
  const me = world.me;
  if (!me || me.respawning || me.eliminated) return null;
  const from = cellOf(me);
  const mine = (world.bombs ?? []).filter((b) => b.ownerId === me.id);
  const go = (path, label) => path && ({ target: path.at(-1) ?? from, path, label, keys: moveKeys(path, from) });
  // With a bomb of yours ticking, safety comes first.
  const takeCover = () => {
    if (!mine.length) return null;
    if (inDanger(world, from)) return go(cover(world, from), "Take cover!");
    return { target: null, path: [], label: "", keys: {} };
  };
  switch (stepId) {
    case "move": {
      if (!world.target) return null;
      return go(routeTo(world, from, world.target), "Go here");
    }
    case "bomb": {
      const covering = takeCover();
      if (covering) return covering;
      if (crateNear(world)(from)) return { target: from, path: [], label: "Drop bomb here", keys: { bomb: true } };
      return go(route(world, from, crateNear(world)), "Drop bomb here");
    }
    case "powerups": {
      const items = new Set((world.powerups ?? []).map(key));
      return go(route(world, from, (c) => items.has(key(c))), "Grab it");
    }
    case "detonate": {
      if (!mine.length) return { target: from, path: [], label: "Drop a bomb", keys: { bomb: true } };
      if (inDanger(world, from)) return go(cover(world, from), "Step away");
      return { target: null, path: [], label: "", keys: { detonate: true } };
    }
    case "sudden": {
      if (!world.home) return null;
      if (from.x === world.home.x && from.y === world.home.y) return { target: from, path: [], label: "Stay here!", keys: {} };
      return go(routeTo(world, from, world.home), "Back to the middle!");
    }
    case "victory": {
      const covering = takeCover();
      if (covering) return covering;
      const dummy = world.dummy;
      if (!dummy || dummy.eliminated) return null;
      const path = strikeFrom(world, from, cellOf(dummy), me.flameRange ?? 2);
      if (path && !path.length) return { target: from, path: [], label: "Drop bomb here", keys: { bomb: true } };
      return go(path, "Strike from here");
    }
  }
  return null;
}
