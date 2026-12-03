import { element } from "../../framework/index.js";
import { character } from "../components/characters.js";
import { createKeyboardController } from "../game/keyboard.js";
import { createTimeline } from "../game/interpolation.js";
import { createPredictor } from "../game/prediction.js";
import { combatRenderer } from "../game/combat.js";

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
    .attr(
      "aria-label",
      "Game arena. WASD or arrows to move. Space to place a bomb.",
    )
    .children(tiles, actors);
  const combat = combatRenderer(arena);
  const spectator = element("p")
    .class("spectator-notice")
    .attr("role", "status")
    .attr("hidden", true);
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
          spectator,
          arena,
          element("div")
            .class("game-controls")
            .children(
              title,
              element("span").text("WASD / arrows · Space: bomb"),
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
  const prediction = createPredictor();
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
  let running = false;
  let eliminated = false;
  let localLives;
  let awaitingSpawn = false;
  let ended = false;
  let tileNodes = [];
  let lastState = -1;
  let limits;
  let spectatorText;

  function render(now) {
    const local = prediction.sample(now);
    for (const remote of timeline.sample(now)) {
      const player = remote.id === selfId && local ? local : remote;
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
          network: timeline.diagnostics(),
          prediction: prediction.diagnostics(),
        }),
      );
      intervals = [];
      measuredAt = now;
    }
    if (running) frameId = requestAnimationFrame(render);
  }

  function reconcile() {
    const animate = visible && online && ready && !ended;
    const active = animate && !eliminated;
    if (animate && !running) {
      running = true;
      previousFrame = undefined;
      measuredAt = undefined;
      intervals = [];
      frameId = requestAnimationFrame(render);
    } else if (!animate && running) {
      running = false;
      cancelAnimationFrame(frameId);
    }
    if (active && !keyboard) {
      keyboard = createKeyboardController(
        (input) => {
          if (online && !awaitingSpawn && send("game.input", { ...input, matchId, lives: localLives }) !== false)
            prediction.input(input, performance.now());
        },
        { onBomb: () => online && !awaitingSpawn && send("game.bomb", { matchId, lives: localLives }) },
      );
    } else if (!active && keyboard) {
      keyboard.destroy({ notify: false });
      keyboard = undefined;
    }
  }

  function applyCombat(data) {
    combat.snapshot(data);
    ended = data.status === "ended";
    const self = data.players.find((p) => p.id === selfId);
    const resetKeys = localLives !== self?.lives || awaitingSpawn !== !!self?.respawning;
    awaitingSpawn = !!self?.respawning;
    localLives = self?.lives;
    if (resetKeys) keyboard?.stop();
    eliminated = !!self?.eliminated;
    const notice = `${eliminated}/${ended}/${data.activePlayers}`;
    if (notice !== spectatorText) {
      spectator
        .attr("hidden", !eliminated || ended)
        .text(
          `You have been eliminated. Spectating · ${data.activePlayers} players remaining · Match in progress`,
        );
      spectatorText = notice;
    }
    for (const player of data.players) {
      const row = rows.get(player.id);
      if (!row) continue;
      const flags = `${player.lives}/${player.respawning}/${player.eliminated}/${player.invincibleUntil > data.serverTime}`;
      if (limits) {
        const values = [player.bombCapacity, player.flameRange, player.speed];
        const key = values.join("/");
        if (row.upgradeKey !== key) {
          row.upgrades.text(`💣${values[0]}/${limits.bomb} 🔥${values[1]}/${limits.flame} ⚡${values[2]}/${limits.speed}`);
          row.upgrades.attr("aria-label", `Bomb capacity ${values[0]} of ${limits.bomb}, flame range ${values[1]} of ${limits.flame}, speed ${values[2]} of ${limits.speed} tiles per second`);
          row.upgradeKey = key;
        }
      }
      if (row.combat !== flags) {
        row.actor
          .attr("data-respawning", !!player.respawning)
          .attr("data-eliminated", player.eliminated)
          .attr("data-invincible", player.invincibleUntil > data.serverTime);
        row.lives.text(
          player.respawning ? "Awaiting safe spawn" : player.eliminated ? "Eliminated" : `Lives: ${player.lives} / 3`,
        );
        row.combat = flags;
      }
    }
    reconcile();
  }

  return {
    root,
    sidebar,
    start(data, id) {
      limits = data.upgradeLimits;
      selfId = id;
      if (matchId !== data.id) {
        matchId = data.id;
        rows = new Map();
        tiles.clear();
        actors.clear();
        hud.clear();
        tileNodes = [];
        arena.attr("data-theme", data.mapId).attr("data-match-id", data.id);
        title.text(data.mapId.toUpperCase());
        for (const type of data.arena.tiles) {
          const tile = element("div").class(`arena-tile tile-${type}`);
          tiles.child(tile);
          tileNodes.push(tile);
        }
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
          const lives = element("span").class("life-count");
          const upgrades = element("span").class("upgrade-count");
          hud.child(
            element("article")
              .attr("data-self", player.id === selfId)
              .children(
                character(player.skinId),
                element("div").children(
                  element("strong").text(name),
                  status,
                  lives,
                  upgrades,
                ),
              ),
          );
          actors.child(actor);
          rows.set(player.id, { actor, status, lives, upgrades });
        }
      }
      timeline.reset(data, performance.now());
      prediction.reset(data, selfId, performance.now());
      lastState = data.stateSequence ?? data.tick;
      combat.start(data.id, tileNodes, data.arena.tiles, data.eventSequence);
      ready = true;
      applyCombat(data);
    },
    snapshot(data) {
      const order = data.stateSequence ?? data.tick;
      if (!ready || data.matchId !== matchId || order <= lastState) return;
      lastState = order;
      timeline.push(data, performance.now());
      prediction.accept(data, performance.now());
      applyCombat(data);
    },
    event(data) {
      if (ready) combat.event(data);
    },
    inputRejected() {
      prediction.rejected();
      keyboard?.stop();
    },
    setActive(value, connected) {
      visible = value;
      online = connected;
      if (!connected) {
        ready = false; // Resume must deliver a fresh authoritative state first.
        prediction.clear();
      }
      root.attr("hidden", !visible);
      root.attr("data-online", connected);
      if (!visible) combat.clear();
      reconcile();
    },
    reset() {
      visible = false;
      ready = false;
      reconcile();
      matchId = undefined;
      prediction.clear();
      root.attr("hidden", true);
    },
  };
}
