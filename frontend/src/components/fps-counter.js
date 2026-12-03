import { element, state } from "../../framework/index.js";
import { createFrameMeter } from "../game/frame-meter.js";

export function fpsCounter(preferences, {
  request = requestAnimationFrame, cancel = cancelAnimationFrame,
} = {}) {
  const text = state("— FPS");
  const root = element("span").class("game-fps").bindText(text);
  const meter = createFrameMeter();
  let running = false, frame, stats;
  function measureFrame(now) {
    const next = meter.sample(now);
    if (next !== stats) {
      stats = next;
      if (preferences.showFPS && stats) text.set(stats.fps + " FPS");
    }
    if (running) frame = request(measureFrame);
  }
  return {
    root,
    get stats() { return stats; },
    refresh() {
      root.attr("data-visible", preferences.showFPS);
      if (preferences.showFPS && stats) text.set(stats.fps + " FPS");
    },
    start() {
      if (running) return;
      running = true;
      meter.reset(); stats = undefined;
      text.set("— FPS");
      frame = request(measureFrame);
    },
    stop() {
      running = false; cancel(frame);
      meter.reset(); stats = undefined;
    },
  };
}
