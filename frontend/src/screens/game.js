import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";
import { createKeyboardController } from "../game/keyboard.js";
import { createTimeline } from "../game/interpolation.js";
import { createPredictor } from "../game/prediction.js";
import { combatRenderer } from "../game/combat.js";
import { createGamePreferences, keyLabel } from "../game/preferences.js";
import { createFrameMeter } from "../game/frame-meter.js";
import { powerupNotifications } from "../components/powerup-notifications.js";
import { matchClock } from "../components/match-clock.js";
import { startCountdown, countCalls } from "../components/start-countdown.js";
const abilityKinds = [["bombPush","bomb-push","Bomb Push"],["bombPass","bomb-pass","Bomb Pass"],
  ["blockPass","block-pass","Block Pass"],["detonator","detonator","Detonator"]];

export function gameScreen({ send, onLeave, preferences = createGamePreferences(), getFrameStats, sound = () => {}, announce = () => {}, callout = () => {}, prepareAnnouncer = () => {} }) {
  let bindings = preferences.bindings;
  let settingsOpen = false;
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
  // The banner covers only the outer wall row, so it never hides playable tiles.
  const suddenBanner = element("div").class("sudden-banner").attr("hidden", true).attr("aria-hidden", true)
    .child(element("span").text("Sudden death"));
  const suddenNotice = element("p").class("sr-only").attr("role", "status");
  // Opening 3-2-1-GO over the arena centre while the server holds play.
  const countIn = startCountdown({
    onStep: (step) => { if (visible && !ended) callout(step === "go" ? "count-go" : `count-${step}`); },
  });
  let countingIn = false;
  // Match over: the final blast plays out under a short verdict before the
  // results screen takes over.
  const verdict = element("span");
  const finale = element("div").class("match-finale").attr("hidden", true).attr("role", "status").child(verdict);
  arena.children(suddenBanner, suddenNotice, countIn.root, countIn.notice, finale);
  let bannerTimer;
  function showSuddenDeath() {
    suddenNotice.text("Sudden death! Walls are closing in.");
    suddenBanner.attr("hidden", false);
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => suddenBanner.attr("hidden", true), 3600);
  }
  let suddenPhase;
  const clock = matchClock({
    onWarn: (cell, lead) => combat.warnClosing(cell, lead),
    // Final ten seconds tick like the lobby countdown.
    onSecond: (seconds) => { if (seconds > 0 && seconds <= 10 && visible && !ended) sound("countdown"); },
  });
  const stage = element("div").class("game-stage");
  const leaveButton = element("button").attr("type", "button").class("secondary compact").text("Leave match").on("click", () => onLeave());
  const spectator = element("p")
    .class("spectator-notice")
    .attr("role", "status")
    .attr("hidden", true);
  const title = element("span").class("eyebrow");
  const controlHint = state("");
  const controls = element("span").bindText(controlHint);
  const sidebar = element("aside").class("game-sidebar");
  const notifications = powerupNotifications();
  const root = element("section")
    .class("game-layout")
    .attr("hidden", true)
    .children(
      // Left: map, player cards and the power-up feed; middle: the arena.
      element("div")
        .class("panel game-info")
        .children(
          element("div").class("game-hud-bar").child(title),
          hud,
          notifications.root,
        ),
      stage
        .children(
          clock.root,
          spectator,
          arena,
          element("div")
            .class("game-controls")
            .children(
              controls,
              leaveButton,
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
  const frameMeter = getFrameStats ? undefined : createFrameMeter();
  let lastStats;
  let running = false;
  let eliminated = false;
  let localLives;
  let localLifeSequence;
  let lifeLimit = 3;
  let canDetonate = false;
  let awaitingSpawn = false;
  let ended = false;
  let tileNodes = [];
  let lastState = -1;
  let limits;
  let spectatorText;
  let confirmed;
  let liveDisplay;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let still = reducedMotion.matches;
  function motionPreference(event) { still = event.matches; }
  function pulse(label) {
    if (!reducedMotion.matches) label.node.animate(
      [{opacity:.5}, {opacity:1}], {duration:240, easing:"ease-out"});
  }

  function draw(players, local, now) {
    const animatePose = now !== undefined && !still;
    for (const remote of players) {
      const player = remote.id === selfId && local ? local : remote;
      const row = rows.get(player.id);
      if (!row) continue;
      // Change sprite frames only at pixel-animation cadence. The outer actor
      // can still move at display refresh rate without repainting its costume.
      let pose = "rest";
      if (animatePose && player.connected && !player.eliminated && !player.respawning) {
        const phase = now + row.phase;
        if (player.moving) pose = Math.floor(phase / 145) % 2 ? "step-a" : "step-b";
        else if (phase % 1800 < 180) pose = "breathe";
      }
      if (row.pose !== pose) {
        row.pose = pose;
        row.actor.attr("data-pose", pose);
      }
      if (row.x !== player.x || row.y !== player.y) {
        // An actor is exactly one tile. Percent translation stays correct on resize.
        const transform = `translate3d(${(player.x * 100 - 50).toFixed(2)}%, ${(player.y * 100 - 50).toFixed(2)}%, 0)`;
        row.actor.attr("style", `transform: ${transform}`);
        row.x = player.x; row.y = player.y;
      }
      const facing = player.moving ? player.strideDirection || player.travelDirection || player.direction : player.direction;
      if (row.direction !== facing) {
        row.direction = facing;
        row.actor.attr("data-direction", row.direction);
      }
      if (row.moving !== player.moving) {
        row.moving = player.moving;
        row.actor.attr("data-moving", row.moving);
      }
      if (row.connected !== player.connected || row.permanent !== player.permanentlyDisconnected) {
        row.connected = player.connected;
        row.permanent = player.permanentlyDisconnected;
        row.actor.attr("data-connected", row.connected).attr("data-permanent", !!row.permanent);
        const state = player.permanentlyDisconnected ? "left" : player.connected ? "connected" : "reconnecting";
        row.card.attr("data-connection", state);
        row.status.text(state === "left" ? "Left match" : state === "reconnecting" ? "Reconnecting…" : "Connected");
      }
    }
  }
  function render(now) {
    draw(timeline.sample(now), prediction.sample(now), now);
    clock.tick(now);
    countIn.tick(now);
    if (countingIn !== countIn.counting) {
      // GO: held keys are kept and sent as a fresh intent now that play began.
      countingIn = countIn.counting;
      keyboard?.resetMovement(canMove());
      reconcile();
    }
    if (suddenPhase !== clock.phase) {
      suddenPhase = clock.phase;
      arena.attr("data-sudden", suddenPhase === "sudden");
    }
    const stats = getFrameStats ? getFrameStats() : frameMeter.sample(now);
    if (stats && stats !== lastStats) {
      lastStats = stats;
      arena.attr(
        "data-frame-stats",
        JSON.stringify({
          ...stats,
          network: timeline.diagnostics(),
          prediction: prediction.diagnostics(),
        }),
      );
    }
    if (running) frameId = requestAnimationFrame(render);
  }

  const canMove = () => !awaitingSpawn && !eliminated && !ended && !countingIn;

  function reconcile() {
    // Animations keep running after the end so the deciding blast and the
    // last elimination play out; a hidden screen still pauses them.
    const animate = visible && online && ready;
    if (liveDisplay !== animate) {
      liveDisplay = animate;
      root.attr("data-online", animate);
    }
    const hint = ["up","left","down","right"].map(action => keyLabel(bindings[action][0])).join("/");
    const nextHint = !online || !ready ? "Controls paused · awaiting connection" :
      eliminated ? "Spectating" : awaitingSpawn ? "Awaiting safe spawn" : countingIn ? "Get ready…" : hint + " · Bomb: " + bindings.bomb.map(keyLabel).join("/") +
        (canDetonate ? " · " + bindings.detonate.map(keyLabel).join("/") + " — Detonate" : "");
    if (controlHint.get() !== nextHint) {
      controlHint.set(nextHint);
      arena.attr("aria-label", "Game arena. " + nextHint);
    }
    // Controls stop at the end; only the animations play on.
    const active = animate && !eliminated && !ended;
    if (animate && !running) {
      running = true;
      still = reducedMotion.matches;
      reducedMotion.addEventListener("change", motionPreference);
      frameMeter?.reset();
      lastStats = undefined;
      frameId = requestAnimationFrame(render);
    } else if (!animate && running) {
      running = false;
      reducedMotion.removeEventListener("change", motionPreference);
      cancelAnimationFrame(frameId);
    }
    if (active && !keyboard) {
      keyboard = createKeyboardController(
        (input) => {
          if (online && !awaitingSpawn && !countingIn && send("game.input", { ...input, matchId, lives: localLives, lifeSequence: localLifeSequence }) !== false)
            prediction.input(input, performance.now());
        },
        { getBindings: () => bindings,
          onBomb: () => online && !awaitingSpawn && !countingIn && send("game.bomb", { matchId, lives: localLives, lifeSequence: localLifeSequence }),
          onDetonate: () => online && !awaitingSpawn && !countingIn && canDetonate && send("game.detonate", {matchId, lives:localLives, lifeSequence:localLifeSequence}) },
      );
      keyboard.setBlocked(settingsOpen);
      if (countingIn) keyboard.resetMovement(false);
    } else if (!active && keyboard) {
      keyboard.destroy({ notify: false });
      keyboard = undefined;
    }
  }

  function applyCombat(data) {
    confirmed = data.players;
    combat.snapshot(data);
    ended = data.status === "ended";
    const self = data.players.find((p) => p.id === selfId);
    const resetKeys = (localLifeSequence !== undefined && self?.lifeSequence !== undefined
      ? localLifeSequence !== self.lifeSequence : localLives > self?.lives) || awaitingSpawn !== !!self?.respawning;
    awaitingSpawn = !!self?.respawning;
    localLives = self?.lives;
    localLifeSequence = self?.lifeSequence;
    canDetonate = !!self?.detonator;
    eliminated = !!self?.eliminated;
    if (resetKeys)
      keyboard?.resetMovement(canMove());
    const notice = `${eliminated}/${ended}/${data.activePlayers}`;
    if (notice !== spectatorText) {
      stage.attr("data-spectating", eliminated && !ended);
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
          if (row.upgradeKey !== undefined) pulse(row.upgrades);
          values.forEach((value, i) => row.stats[i].text(String(value)));
          row.upgrades.attr("title", `Bombs ${values[0]}/${limits.bomb} · Flame ${values[1]}/${limits.flame} · Speed ${values[2]}/${limits.speed}`);
          row.upgrades.attr("aria-label", `Bomb capacity ${values[0]} of ${limits.bomb}, flame range ${values[1]} of ${limits.flame}, speed ${values[2]} of ${limits.speed} tiles per second`);
          row.upgradeKey = key;
        }
      }
      if (row.combat !== flags) {
        if (row.lifeCount !== undefined && row.lifeCount !== player.lives) pulse(row.lives);
        row.lifeCount = player.lives;
        row.actor
          .attr("data-respawning", !!player.respawning)
          .attr("data-eliminated", !!player.eliminated)
          .attr("data-invincible", player.invincibleUntil > data.serverTime);
        row.lives.text(
          player.respawning ? "Awaiting safe spawn" : player.eliminated ? "Eliminated" : `${player.lives} ${player.lives === 1 ? "life" : "lives"}`,
        );
        row.hearts.forEach((heart, i) => heart.attr("data-full", i < player.lives));
        row.card.attr("data-out", !!player.eliminated);
        row.combat = flags;
      }
      const active = abilityKinds.filter(([key]) => player[key]);
      const abilityKey = active.map(([key]) => key).join("/");
      if (row.abilityKey !== abilityKey) {
        row.abilities.clear();
        for (const [,kind,label] of active)
          row.abilities.child(element("img").attr("src", `/assets/sprites/up-${kind}.svg`)
            .attr("alt",label).attr("title",label).attr("width",16).attr("height",16));
        row.abilityKey = abilityKey;
      }
    }
    reconcile();
  }

  return {
    root,
    sidebar,
    setSettingsOpen(value) {
      settingsOpen = value;
      keyboard?.setBlocked(value);
      if (!value && visible) arena.focus();
      return visible;
    },
    refreshSettings() {
      bindings = preferences.bindings;
      reconcile();
    },
    start(data, id) {
      lifeLimit = data.maxLives ?? 3;
      limits = data.upgradeLimits;
      selfId = id;
      if (matchId !== data.id) {
        notifications.clear();
        finale.attr("hidden", true);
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
              element("span").class("character actor-sprite").attr("data-skin",player.skinId).attr("aria-hidden",true),
              element("span").class("actor-name").text(player.nickname),
            );
          // Player card: framed portrait, name and badge, lives as hearts and the
          // three upgrade counts. Only the text and heart states change later.
          const status = element("span").class("hud-status");
          const lives = element("span").class("life-count");
          const hearts = Array.from({ length: lifeLimit }, () => element("i").class("hud-heart"));
          const stats = ["bomb", "flame", "speed"].map(() => element("b"));
          const upgrades = element("span").class("upgrade-count").children(
            ...["bomb", "flame", "speed"].map((kind, i) => element("span").class("hud-stat").children(
              element("img").attr("src", `/assets/sprites/up-${kind}.svg`).attr("alt", "").attr("width", 14).attr("height", 14),
              stats[i],
            )),
          );
          const abilities = element("span").class("ability-icons");
          const self = player.id === selfId;
          const card = element("article")
            .class("hud-card")
            .attr("data-self", self)
            .attr("data-skin", player.skinId)
            .attr("aria-label", name)
            .children(
              element("div").class("hud-portrait").child(character(player.skinId)),
              element("div").class("hud-id").children(
                element("div").class("hud-name").children(
                  element("strong").text(player.ai ? player.nickname.replace(/\s*\[AI\]$/, "") : player.nickname),
                  ...(self || player.ai ? [element("span").class("hud-badge").text(self ? "YOU" : "BOT")] : []),
                ),
                element("span").class("hud-meta").children(
                  element("span").class("hud-dot").attr("aria-hidden", true),
                  element("span").text(`P${rows.size + 1} · `),
                  lives,
                  status,
                ),
              ),
              element("div").class("hud-stats").children(
                element("span").class("hud-hearts").attr("aria-hidden", true).children(...hearts),
                upgrades,
              ),
              abilities,
            );
          hud.child(card);
          actors.child(actor);
          rows.set(player.id, { actor, card, status, lives, hearts, stats, upgrades, abilities, phase: rows.size * 137 });
        }
      }
      timeline.reset(data, performance.now());
      prediction.reset(data, selfId, performance.now());
      lastState = data.stateSequence ?? data.tick;
      combat.start(data.id, tileNodes, data.arena.tiles, data.eventSequence);
      clock.start(data, performance.now());
      countIn.start(data, performance.now());
      countingIn = countIn.counting;
      prepareAnnouncer("sudden-death");
      if (countingIn) countCalls.forEach(prepareAnnouncer);
      ready = true;
      draw(data.players);
      applyCombat(data);
    },
    snapshot(data) {
      const order = data.stateSequence ?? data.tick;
      if (!ready || data.matchId !== matchId || order <= lastState) return;
      lastState = order;
      timeline.push(data, performance.now());
      prediction.accept(data, performance.now());
      clock.sync(data.serverTime, performance.now());
      applyCombat(data);
    },
    event(data) {
      if (ready && combat.event(data)) {
        if (data.event === "match.sudden_death") {
          if (visible) { showSuddenDeath(); announce("sudden-death", data.event); }
        } else sound(data.event);
        if (visible && data.event === "powerup.collected" && data.data.playerId === selfId)
          notifications.add(data.data, lifeLimit);
      }
    },
    inputRejected() {
      prediction.rejected();
      keyboard?.stop();
    },
    setActive(value, connected) {
      const entering = value && !visible;
      if (visible && !value) notifications.clear();
      if (visible && !value) combat.clear();
      if (visible && ready && !connected && confirmed) draw(confirmed);
      visible = value;
      online = connected;
      if (!connected) {
        ready = false; // Resume must deliver a fresh authoritative state first.
        prediction.clear();
      }
      root.attr("hidden", !visible);
      if (entering && !settingsOpen) arena.focus();
      reconcile();
    },
    get suddenDeath() { return clock.phase === "sudden"; },
    // Tutorial hooks: the leave label, an arena layer, a stage fade, a demo
    // clock and focus.
    setLeaveLabel(text) { leaveButton.text(text); },
    attach(node) { arena.child(node); },
    fadeIn() {
      if (!reducedMotion.matches)
        arena.node.animate([{ opacity: 0, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: 450, easing: "ease-out" });
    },
    setClock(data) {
      if (data.clock) clock.start({ ...data, startedAt: 0 }, performance.now());
      else clock.stop();
    },
    focus() { if (visible && !settingsOpen) arena.focus(); },
    // Shows the verdict over the arena while the last moments play out.
    finish(text) {
      finale.attr("hidden", !text);
      verdict.text(text ?? "");
    },
    reset() {
      finale.attr("hidden", true);
      notifications.clear();
      clearTimeout(bannerTimer);
      suddenBanner.attr("hidden", true);
      clock.stop();
      countIn.stop();
      countingIn = false;
      if (!matchId) return;
      visible = false;
      ready = false;
      reconcile();
      matchId = undefined;
      confirmed = undefined;
      timeline.clear();
      combat.release();
      rows.clear();
      tileNodes = [];
      hud.clear(); actors.clear(); tiles.clear();
      prediction.clear();
      root.attr("hidden", true);
    },
  };
}
