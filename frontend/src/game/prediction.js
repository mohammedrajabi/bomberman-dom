import { advanceMovement, solidFor, half, epsilon, strideDirection } from "./movement.js";

const horizon = 250;
// Replay receipt-timed input intervals, not one displacement per message. The
// server echoes the processed edge's receipt time; its local timestamp maps
// the authoritative sample onto our input history without trusting client dt.
export function createPredictor() {
  let id, matchId, arena, world, base, baseAt, history = [], acknowledged;
  let correction = { x: 0, y: 0, at: 0 }, revision, lastTime, lastOrder;
  let clockOffset, mappedSequence;
  let corrections = 0, hardCorrections = 0;
  function clear() {
    base = world = arena = acknowledged = undefined;
    history = []; correction = { x: 0, y: 0, at: 0 };
    lastOrder = -1;
    lastTime = undefined;
    clockOffset = mappedSequence = undefined;
  }
  function reset(snapshot, selfId, now) {
    clear(); id = selfId; matchId = snapshot.matchId;
    arena = { ...snapshot.arena, tiles: [...snapshot.arena.tiles] };
    revision = snapshot.mapRevision;
    corrections = hardCorrections = 0;
    accept(snapshot, now, true);
  }
  function input(command, now) {
    if (!base || base.respawning || base.eliminated || !base.connected || command.sequence <= (history.at(-1)?.sequence ?? base.processedSequence)) return;
    // Bounded replay; if an unresponsive connection exceeds this, authoritative
    // snapshots still correct it and the 250ms horizon prevents runaway motion.
    history.push({ ...command, sentAt: now, at: Math.max(now, history.at(-1)?.at ?? now) });
    if (history.length > 128) history.shift();
  }
  function physical(now) {
    if (!base) return undefined;
    // A frame can coincide with its snapshot, leaving no interval to replay.
    const p = { ...base, moving: !!(base.inputMoving && base.moving) };
    const simulated = { arena, bombs: world.bombs.map(b => ({ ...b })) };
    let cursor = baseAt;
    const end = Math.max(cursor, Math.min(now, cursor + horizon));
    for (const command of history) {
      if (command.sequence <= base.processedSequence || command.at > end) continue;
      const at = Math.max(cursor, command.at);
      advanceMovement(p, at - cursor, simulated);
      p.inputDirection = p.direction = command.direction;
      p.inputMoving = command.moving;
      p.moving = false;
      cursor = at;
    }
    advanceMovement(p, end - cursor, simulated);
    return { p, simulated };
  }
  function safeCorrection(p, x, y, simulated) {
    // Conservatively test the whole swept rectangle, including corners. A
    // cosmetic correction must never draw through a wall or a solid bomb.
    for (let row = Math.floor(Math.min(p.y, y) - half + epsilon); row <= Math.floor(Math.max(p.y, y) + half - epsilon); row++)
      for (let col = Math.floor(Math.min(p.x, x) - half + epsilon); col <= Math.floor(Math.max(p.x, x) + half - epsilon); col++)
        if (solidFor(simulated, p, col, row)) return false;
    return true;
  }
  function sample(now) {
    const state = physical(now);
    if (!state) return undefined;
    const { p, simulated } = state;
    const decay = Math.exp(-Math.max(0, now - correction.at) / 70);
    const x = p.x + correction.x * decay, y = p.y + correction.y * decay;
    if (safeCorrection(p, x, y, simulated)) { p.x = x; p.y = y; }
    return p;
  }
  function accept(snapshot, now, initial = false) {
    const order = snapshot.stateSequence ?? snapshot.tick;
    if (!arena || snapshot.matchId !== matchId || order <= lastOrder || snapshot.serverTime < (lastTime ?? -Infinity)) return false;
    const p = snapshot.players.find(player => player.id === id);
    if (!p || !Number.isFinite(p.speed) || p.speed <= 0 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return false;
    const before = initial ? undefined : sample(now);
    const respawn = base && ((base.lifeSequence !== undefined && p.lifeSequence !== undefined
      ? base.lifeSequence !== p.lifeSequence : base.lives > p.lives) || base.respawning !== p.respawning);
    if (respawn) { history = []; acknowledged = undefined; }
    const changed = respawn || initial || revision !== snapshot.mapRevision || base?.speed !== p.speed ||
      base?.eliminated !== p.eliminated || base?.connected !== p.connected ||
      base?.bombPass !== p.bombPass || base?.blockPass !== p.blockPass ||
      JSON.stringify(world?.bombs) !== JSON.stringify(snapshot.bombs ?? []);
    const edge = history.find(command => command.sequence === p.processedSequence) ??
      (acknowledged?.sequence === p.processedSequence ? acknowledged : undefined);
    if (edge) acknowledged = edge;
    // A processed sequence is already represented in the position. Only its
    // still-held tail and newer edges may be replayed from the sample boundary.
    if (changed || clockOffset === undefined) clockOffset = now - snapshot.serverTime;
    else if (edge && p.processedSequence !== mappedSequence && p.inputReceivedAt)
      clockOffset = edge.sentAt - p.inputReceivedAt;
    mappedSequence = p.processedSequence;
    baseAt = Math.max(now - horizon, Math.min(now, snapshot.serverTime + clockOffset));
    history = history.filter(command => command.sequence > p.processedSequence);
    if (changed) history = history.map(command => ({ ...command, at: Math.max(now, command.at) }));
    const stride = base && !respawn && p.moving
      ? strideDirection(p.x - base.x, p.y - base.y, p.travelDirection) : p.travelDirection;
    base = { ...p, strideDirection: stride };
    if (snapshot.status === "ended") { base.inputMoving = false; history = []; }
    for (const cell of snapshot.destroyedBlocks ?? []) arena.tiles[cell.y * arena.columns + cell.x] = "empty";
    for (const cell of snapshot.closedCells ?? []) arena.tiles[cell.y * arena.columns + cell.x] = "wall";
    world = { arena, bombs: (snapshot.bombs ?? []).map(b => ({ ...b })) };
    revision = snapshot.mapRevision; lastTime = snapshot.serverTime; lastOrder = order;
    correction = { x: 0, y: 0, at: now };
    const after = physical(now);
    if (before && after) {
      const x = before.x - after.p.x, y = before.y - after.p.y;
      const error = Math.hypot(x, y);
      if (error > 1e-6) {
        corrections++;
        if (!changed && error <= .2 && safeCorrection(after.p, before.x, before.y, after.simulated)) correction = { x, y, at: now };
        else hardCorrections++;
      }
    }
    return true;
  }
  function rejected() {
    history = []; acknowledged = undefined;
    correction = { x: 0, y: 0, at: 0 };
    // Freeze prediction until a fresh authoritative sample arrives.
    if (base) base = { ...base, inputMoving: false };
  }
  return { reset, clear, input, accept, sample, rejected,
    diagnostics: () => ({ pending: history.length, corrections, hardCorrections }) };
}
