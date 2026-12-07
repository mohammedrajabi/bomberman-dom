import { element } from "../../framework/index.js";

// Tiles flash this long before their wall lands.
export const closingLead = 1200;
const hurry = 30_000;

export const clockText = (ms) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

// The server sends the match end and the wall timetable once. The clock maps
// it to local time with the freshest snapshot offset and changes the DOM only
// when the shown second or phase changes.
export function matchClock({ onWarn, onSecond }) {
  const label = element("span").class("match-clock-label").text("Time");
  const time = element("span").class("match-clock-time").text("0:00");
  const root = element("div")
    .class("match-clock")
    .attr("role", "timer")
    .attr("aria-live", "off")
    .attr("hidden", true)
    .children(label, time);
  let clock, ahead, begins, shown, phase, next = 0;
  function setPhase(value) {
    if (phase === value) return;
    phase = value;
    root.attr("data-phase", value);
    label.text(value === "sudden" ? "Sudden death" : value === "over" ? "Time up" : "Time");
  }
  return {
    root,
    start(data, now) {
      clock = data.clock;
      ahead = data.serverTime - now;
      begins = data.startedAt ?? 0; // The clock holds during the opening count-in.
      shown = phase = undefined;
      next = 0;
      root.attr("hidden", !clock);
      if (clock) this.tick(now, true);
    },
    // Late snapshots only underestimate server time, so keep the earliest-arriving one.
    sync(serverTime, now) {
      if (clock) ahead = Math.max(ahead, serverTime - now);
    },
    tick(now, quiet = false) {
      if (!clock) return;
      const server = now + ahead;
      const remaining = clock.endsAt - Math.max(server, begins);
      const seconds = Math.max(0, Math.ceil(remaining / 1000));
      if (seconds !== shown) {
        shown = seconds;
        time.text(clockText(remaining));
        root.attr("aria-label", `Time left ${clockText(remaining)}`);
        if (!quiet) onSecond?.(seconds);
      }
      setPhase(remaining <= 0 ? "over"
        : clock.suddenDeathAt && server >= clock.suddenDeathAt ? "sudden"
          : remaining <= hurry || clock.suddenDeathAt && clock.suddenDeathAt - server <= 10_000 ? "hurry" : "normal");
      const closing = clock.closing ?? [];
      while (next < closing.length && closing[next].at - closingLead <= server) {
        onWarn?.(closing[next], closing[next].at - server);
        next++;
      }
    },
    get phase() { return phase; },
    stop() { clock = undefined; root.attr("hidden", true); },
  };
}
