// All players, including the local one, use authoritative snapshots with a
// short interpolation delay. No client prediction or extrapolation is applied.
// to provide smooth movement between network updates.
export function createTimeline(delay = 80) {
  let frames = [];
  let offset;
  let matchId;

  function reset(snapshot, receivedAt) {
    frames = [];
    offset = undefined;
    matchId = snapshot.matchId;
    push(snapshot, receivedAt);
  }
  function push(snapshot, receivedAt) {
    if (
      snapshot.matchId !== matchId ||
      (frames.length &&
        (snapshot.stateSequence ?? snapshot.tick) <=
          (frames.at(-1).stateSequence ?? frames.at(-1).tick))
    )
      return false;
    const measured = snapshot.serverTime - receivedAt;
    offset =
      offset === undefined ? measured : offset + (measured - offset) * 0.1;
    frames.push(snapshot);
    if (frames.length > 20) frames.shift();
    return true;
  }
  function sample(now) {
    if (!frames.length) return [];
    const time = now + offset - delay;
    let a = frames[0],
      b = a;
    for (const frame of frames) {
      b = frame;
      if (frame.serverTime >= time) break;
      a = frame;
    }
    const span = b.serverTime - a.serverTime;
    const t =
      span > 0 ? Math.max(0, Math.min(1, (time - a.serverTime) / span)) : 1;
    return b.players.map((player) => {
      const previous = a.players.find((p) => p.id === player.id) ?? player;
      return {
        ...player,
        x: previous.x + (player.x - previous.x) * t,
        y: previous.y + (player.y - previous.y) * t,
      };
    });
  }
  return { reset, push, sample };
}
