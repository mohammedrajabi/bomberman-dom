import { element } from "../../framework/index.js";

// How long "GO!" stays up after play begins.
export const goHold = 900;
export const countCalls = ["count-3", "count-2", "count-1", "count-go"];

// What the overlay shows `left` ms before play: 3, 2, 1, then "go", then nothing.
export const countStep = (left) =>
  left > 0 ? (left <= 3000 ? Math.ceil(left / 1000) : "") : left > -goHold ? "go" : "";

// The server freezes a new match until `startedAt`. This maps that instant to
// local time once and touches the DOM only when the shown step changes.
export function startCountdown({ onStep } = {}) {
  const notice = element("p").class("sr-only").attr("role", "status");
  const root = element("div").class("start-countdown").attr("hidden", true).attr("aria-hidden", true);
  let goAt = 0, ahead = 0, shown = "", left = 0, armed = false;
  return {
    root,
    notice,
    // The first tick() comes from the render loop, once the arena is on screen,
    // so the "3" call is not spent while the screen is still switching.
    start(data, now) {
      goAt = data.startedAt ?? 0;
      ahead = data.serverTime - now;
      left = goAt - data.serverTime;
      // Only a match that starts frozen gets the overlay; tutorial stages and
      // resumes after play began start straight away.
      armed = left > 0;
      shown = "";
      root.attr("hidden", true).clear();
    },
    tick(now) {
      left = goAt - (now + ahead);
      if (!armed) return;
      const step = countStep(left);
      if (step === shown) return;
      shown = step;
      root.attr("hidden", !step).attr("data-step", step);
      // A fresh node restarts the pop-in animation for every step.
      root.clear();
      if (step) root.child(element("span").text(step === "go" ? "GO!" : String(step)));
      notice.text(step === "go" ? "Go!" : step ? String(step) : "");
      if (step) onStep?.(step);
    },
    // True while players must wait. Server commands are refused until then.
    get counting() { return left > 0; },
    stop() {
      goAt = left = 0;
      armed = false;
      shown = "";
      root.attr("hidden", true).clear();
    },
  };
}
