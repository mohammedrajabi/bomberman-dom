// Pure rules mirrored by backend/internal/game/{motion,collision}.go.
export const half = .5, epsilon = 1e-8;
const horizontal = d => d === "left" || d === "right";
const sign = d => d === "left" || d === "up" ? -1 : 1;
export function intersects(p, cell) {
  return p.x + half > cell.x + epsilon && p.x - half < cell.x + 1 - epsilon &&
    p.y + half > cell.y + epsilon && p.y - half < cell.y + 1 - epsilon;
}
export function solidFor(world, p, x, y) {
  const a = world.arena;
  if (x < 0 || y < 0 || x >= a.columns || y >= a.rows) return true;
  const tile = a.tiles[y * a.columns + x];
  if (tile === "wall" || (tile === "block" && !p.blockPass)) return true;
  if (p.bombPass) return false;
  return world.bombs.some(b => b.x === x && b.y === y && !b.passage?.includes(p.id));
}
export function sweep(start, other, delta, h, solid) {
  let target = start + delta;
  const lo = Math.floor(Math.min(start, target) - half + epsilon);
  const hi = Math.floor(Math.max(start, target) + half - epsilon);
  for (let cell = lo; cell <= hi; cell++) {
    for (let cross = Math.floor(other - half + epsilon); cross <= Math.floor(other + half - epsilon); cross++) {
      if (!solid(h ? cell : cross, h ? cross : cell)) continue;
      if (start + half > cell + epsilon && start - half < cell + 1 - epsilon) return start;
      if (delta > 0) target = Math.min(target, cell - half);
      if (delta < 0) target = Math.max(target, cell + 1 + half);
    }
  }
  return target;
}
export function fits(world, p, x, y) {
  for (let row = Math.floor(y - half + epsilon); row <= Math.floor(y + half - epsilon); row++)
    for (let col = Math.floor(x - half + epsilon); col <= Math.floor(x + half - epsilon); col++)
      if (solidFor(world, p, col, row)) return false;
  return true;
}
// How far off a lane center a player must be before a blocked move slides them
// into the neighboring lane.
const cornerLean = .05;
// Whether a player centered on the lane at cross could start moving in direction.
function laneOpen(world, p, axis, cross, direction, solid) {
  const h = horizontal(direction);
  return fits(world, p, h ? axis : cross, h ? cross : axis) &&
    Math.abs(sweep(axis, cross, sign(direction) * .01, h, solid) - axis) > epsilon;
}
export function movePlayer(p, budget, world) {
  const direction = p.inputDirection, h = horizontal(direction);
  const solid = (x, y) => solidFor(world, p, x, y);
  for (let attempt = 0; attempt < 3 && budget > epsilon; attempt++) {
    const axis = h ? p.x : p.y;
    let cross = h ? p.y : p.x;
    const center = Math.floor(cross) + .5, offset = center - cross;
    const turn = p.travelDirection && h !== horizontal(p.travelDirection);
    if (turn) {
      const forward = sign(p.travelDirection);
      let next = center;
      if ((next - cross) * forward < -epsilon) next += forward;
      const distance = (next - cross) * forward;
      if (distance > epsilon && distance <= .35 + epsilon &&
          fits(world, p, h ? axis : next, h ? next : axis) &&
          Math.abs(sweep(axis, next, sign(direction) * .01, h, solid) - axis) > epsilon) {
        const moved = sweep(cross, axis, forward * Math.min(budget, distance), !h, solid);
        budget -= Math.abs(moved - cross);
        if (h) p.y = moved; else p.x = moved;
        if (Math.abs(moved - next) > epsilon) return;
        continue;
      }
    }
    const align = Math.abs(offset) <= .15 + epsilon || ((!turn || Math.abs(offset) <= .35 + epsilon) &&
      Math.abs(sweep(axis, cross, sign(direction) * budget, h, solid) - axis) <= epsilon);
    if (align && fits(world, p, h ? axis : center, h ? center : axis) &&
        Math.abs(sweep(axis, center, sign(direction) * .01, h, solid) - axis) > epsilon) {
      const amount = Math.sign(offset) * Math.min(budget, Math.abs(offset));
      const aligned = sweep(cross, axis, amount, !h, solid);
      budget -= Math.abs(aligned - cross);
      cross = aligned;
      if (h) p.y = cross; else p.x = cross;
      if (Math.abs(center - cross) > epsilon) return;
    }
    // Corner sliding: when the own lane is blocked straight ahead but the player
    // leans into a neighboring lane that is open, walk sideways into it first.
    // A centered player never slides.
    const lean = cross - center;
    if (Math.abs(lean) > cornerLean + epsilon && !laneOpen(world, p, axis, center, direction, solid)) {
      const next = center + Math.sign(lean);
      if (laneOpen(world, p, axis, next, direction, solid)) {
        const slid = sweep(cross, axis, Math.sign(lean) * Math.min(budget, Math.abs(next - cross)), !h, solid);
        if (Math.abs(slid - cross) > epsilon) {
          budget -= Math.abs(slid - cross);
          // The slide replaces any older buffered turn, so the alignment step
          // can finish it once the lane changes.
          p.travelDirection = "";
          if (h) p.y = slid; else p.x = slid;
          if (Math.abs(next - slid) > epsilon) return;
          continue;
        }
      }
    }
    const moved = sweep(axis, cross, sign(direction) * budget, h, solid);
    if (h) p.x = moved; else p.y = moved;
    if (Math.abs(moved - axis) > epsilon) p.travelDirection = direction;
    return;
  }
}
// A late turn may briefly retrace the previous axis to reach the lane center.
// travelDirection belongs to the turn buffer. The sprite follows displacement.
export function strideDirection(dx, dy, travelDirection) {
  if (Math.abs(dx) > epsilon && Math.abs(dy) <= epsilon) return dx < 0 ? "left" : "right";
  if (Math.abs(dy) > epsilon && Math.abs(dx) <= epsilon) return dy < 0 ? "up" : "down";
  return travelDirection;
}
export function advanceMovement(p, milliseconds, world) {
  if (!p.inputMoving || p.respawning || p.eliminated || !p.connected || p.permanentlyDisconnected) return;
  if (milliseconds > epsilon) p.moving = false;
  while (milliseconds > epsilon) {
    const dt = Math.min(10, milliseconds), x = p.x, y = p.y;
    movePlayer(p, p.speed * dt / 1000, world);
    const dx = p.x - x, dy = p.y - y;
    if (Math.abs(dx) + Math.abs(dy) > epsilon) {
      p.moving = true;
      p.strideDirection = strideDirection(dx, dy, p.travelDirection);
    }
    // Players who stood on a new bomb may leave it, but not walk back in.
    for (const bomb of world.bombs)
      if (bomb.passage?.includes(p.id) && !intersects(p, bomb)) bomb.passage = bomb.passage.filter(id => id !== p.id);
    milliseconds -= dt;
  }
}
