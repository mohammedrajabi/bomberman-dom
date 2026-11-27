import { element } from "../../framework/index.js";
import { character } from "../components/characters.js";
import { createKeyboardController } from "../game/keyboard.js";
import { createTimeline } from "../game/interpolation.js";

export function gameScreen({ send, onLeave }) {
  const hud = element("div")
    .class("game-hud")
    .attr("aria-label", "Match players");
  const tiles = element("div").class("arena-tiles").attr("aria-hidden", true);
  const actors = element("div").class("arena-actors");
  const arena = element("div")
    .class("game-arena")
    .attr("tabindex", "0")
    .attr("role", "group")
    .attr("aria-label", "Game arena. Use WASD or arrow keys to move.")
    .children(tiles, actors);
  const title = element("span").class("eyebrow");
  const sidebar = element("aside").class("game-sidebar");
  const root = element("section")
    .class("game-layout")
    .attr("hidden", true)
    .children(
      element("div")
        .class("game-stage")
        .children(
          hud,
          arena,
          element("div")
            .class("game-controls")
            .children(
              title,
              element("span").text("WASD / arrows · Space reserved for M3"),
              element("button")
                .attr("type", "button")
                .class("secondary compact")
                .text("Leave match")
                .on("click", onLeave),
            ),
        ),
      sidebar,
    );
  const timeline = createTimeline();
  let matchId;
  let selfId;
  let online = false;
  let visible = false;
  let ready = false;
  let keyboard;
  let frameId;
  let rows = new Map();
  let previousFrame;
  let measuredAt;
  let intervals = [];

  function render(now) {
    for (const player of timeline.sample(now)) {
      const row = rows.get(player.id);
      if (!row) continue;
      const transform = `translate3d(calc(${player.x.toFixed(4)} * var(--tile)), calc(${player.y.toFixed(4)} * var(--tile)), 0) translate(-50%, -50%)`;
      if (row.transform !== transform) {
        row.actor.attr("style", `transform: ${transform}`);
        row.transform = transform;
      }
      const flags = `${player.connected}/${player.permanentlyDisconnected}/${player.direction}/${player.moving}`;
      if (row.flags !== flags) {
        row.actor
          .attr("data-direction", player.direction)
          .attr("data-moving", player.moving)
          .attr("data-connected", player.connected)
          .attr("data-permanent", player.permanentlyDisconnected);
        row.flags = flags;
      }
      const connection = `${player.connected}/${player.permanentlyDisconnected}`;
      if (row.connection !== connection) {
        row.status.text(
          player.permanentlyDisconnected
            ? "Left match"
            : player.connected
              ? "Connected"
              : "Reconnecting…",
        );
        row.connection = connection;
      }
    }
    // Read-only QA diagnostics in the DOM; no production FPS counter is shown.
    if (previousFrame !== undefined) intervals.push(now - previousFrame);
    previousFrame = now;
    measuredAt ??= now;
    if (now - measuredAt >= 1000) {
      const ordered = [...intervals].sort((a, b) => a - b);
      arena.attr(
        "data-frame-stats",
        JSON.stringify({
          fps: Math.round((intervals.length * 1000) / (now - measuredAt)),
          p95: Number(
            (ordered[Math.floor(ordered.length * 0.95)] ?? 0).toFixed(1),
          ),
        }),
      );
      intervals = [];
      measuredAt = now;
    }
    frameId = requestAnimationFrame(render);
  }

  function reconcile() {
    const active = visible && online && ready;
    if (active && !keyboard) {
      keyboard = createKeyboardController(
        (input) => online && send("game.input", input),
      );
      previousFrame = undefined;
      measuredAt = undefined;
      intervals = [];
      frameId = requestAnimationFrame(render);
    } else if (!active && keyboard) {
      keyboard.destroy({ notify: false });
      keyboard = undefined;
      cancelAnimationFrame(frameId);
    }
  }

  return {
    root,
    sidebar,
    start(data, id) {
      selfId = id;
      if (matchId !== data.id) {
        matchId = data.id;
        rows = new Map();
        tiles.clear();
        actors.clear();
        hud.clear();
        arena.attr("data-theme", data.mapId).attr("data-match-id", data.id);
        title.text(data.mapId.toUpperCase());
        for (const type of data.arena.tiles)
          tiles.child(element("div").class(`arena-tile tile-${type}`));
        for (const player of data.players) {
          const name = `${player.nickname}${player.id === selfId ? " (you)" : ""}`;
          const actor = element("div")
            .class("game-actor")
            .attr("data-player-id", player.id)
            .attr("data-self", player.id === selfId)
            .children(
              character(player.skinId),
              element("span").class("actor-name").text(player.nickname),
            );
          const status = element("span").class("muted");
          hud.child(
            element("article")
              .attr("data-self", player.id === selfId)
              .children(
                character(player.skinId),
                element("div").children(element("strong").text(name), status),
              ),
          );
          actors.child(actor);
          rows.set(player.id, { actor, status });
        }
      }
      timeline.reset(data, performance.now());
      ready = true;
      reconcile();
    },
    snapshot(data) {
      if (ready) timeline.push(data, performance.now());
    },
    setActive(value, connected) {
      visible = value;
      online = connected;
      if (!connected) ready = false; // Resume must deliver a fresh authoritative state first.
      root.attr("hidden", !visible);
      reconcile();
    },
    reset() {
      visible = false;
      ready = false;
      reconcile();
      matchId = undefined;
      root.attr("hidden", true);
    },
  };
}
