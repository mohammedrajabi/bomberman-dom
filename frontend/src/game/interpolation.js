import { strideDirection } from "./movement.js";

// Remote poses have a delayed monotonic clock; equal-time combat stays ordered.
export function createTimeline(delay = 80) {
  let frames, matchId, order, offset, offsets, lastArrival, lastNow, playback;
  let stats;
  function reset(snapshot, receivedAt) {
    frames = []; offsets = []; order = -1; offset = undefined;
    lastArrival = lastNow = playback = undefined;
    stats = { snapshots: 0, maxGapMs: 0, underruns: 0, underrunMs: 0 };
    matchId = snapshot.matchId;
    push(snapshot, receivedAt);
  }
  function push(snapshot, receivedAt) {
    const sequence = snapshot.stateSequence ?? snapshot.tick;
    if (!frames || snapshot.matchId !== matchId || sequence <= order ||
        (frames.length && snapshot.serverTime < frames.at(-1).serverTime)) return false;
    // Replace buffered poses for this actor only at a life boundary.
    const latest = frames.at(-1);
    for (const player of snapshot.players) {
      const old = latest?.players.find(p => p.id === player.id);
      if (old && ((old.lifeSequence !== undefined && player.lifeSequence !== undefined
        ? old.lifeSequence !== player.lifeSequence : old.lives > player.lives) || old.respawning !== player.respawning)) {
        frames = frames.map(frame => ({ ...frame, players: frame.players.map(p => p.id === player.id ? player : p) }));
      }
    }
    order = sequence;
    stats.snapshots++;
    if (frames.length && snapshot.serverTime === frames.at(-1).serverTime) {
      frames[frames.length - 1] = snapshot;
      return true;
    }
    if (lastArrival !== undefined) stats.maxGapMs = Math.max(stats.maxGapMs, receivedAt - lastArrival);
    lastArrival = receivedAt;
    offsets.push(snapshot.serverTime - receivedAt);
    if (offsets.length > 20) offsets.shift();
    offset ??= offsets[0];
    frames.push(snapshot);
    if (frames.length > 20) frames.shift();
    return true;
  }
  function sample(now) {
    if (!frames?.length) return [];
    const elapsed = lastNow === undefined ? 0 : Math.max(0, now - lastNow);
    // Fastest recent arrival resists queueing bias. Slew at <=20ms/s.
    const target = Math.max(...offsets);
    const limit = Math.min(elapsed, 50) * .02;
    offset += Math.max(-limit, Math.min(limit, target - offset));
    const wanted = now + offset - delay;
    const latest = frames.at(-1).serverTime;
    const time = Math.max(playback ?? frames[0].serverTime, Math.min(wanted, latest));
    if (wanted > latest) {
      if (!stats.starved) stats.underruns++;
      stats.underrunMs += elapsed;
      stats.starved = true;
    } else stats.starved = false;
    playback = time; lastNow = now;
    let a = frames[0], b = a;
    for (const frame of frames) {
      b = frame;
      if (frame.serverTime >= time) break;
      a = frame;
    }
    const span = b.serverTime - a.serverTime;
    const t = span > 0 ? Math.max(0, Math.min(1, (time - a.serverTime) / span)) : 1;
    return b.players.map(player => {
      const previous = a.players.find(p => p.id === player.id) ?? player;
      if (previous.x === player.x && previous.y === player.y) return player;
      // Face the segment's displacement, not travelDirection, while re-centering.
      return { ...player, x: previous.x + (player.x - previous.x) * t,
        y: previous.y + (player.y - previous.y) * t,
        strideDirection: strideDirection(player.x - previous.x, player.y - previous.y, player.travelDirection) };
    });
  }
  return { reset, push, sample, clear() { frames = offsets = undefined; }, diagnostics: () => ({ ...stats, playbackTime: playback, buffered: frames?.length ?? 0 }) };
}
