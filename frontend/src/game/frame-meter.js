// Shared by the global counter and standalone game-renderer diagnostics.
export function createFrameMeter() {
  let previous, started, intervals = [], latest;
  return {
    sample(now) {
      if (previous !== undefined) intervals.push(now - previous);
      previous = now;
      started ??= now;
      if (now - started >= 1000) {
        const ordered = [...intervals].sort((a,b) => a-b);
        latest = {
          fps: Math.round(intervals.length * 1000 / (now-started)),
          p95: Number((ordered[Math.floor(ordered.length*.95)] ?? 0).toFixed(1)),
        };
        intervals = []; started = now;
      }
      return latest;
    },
    reset() { previous = started = latest = undefined; intervals = []; },
  };
}
