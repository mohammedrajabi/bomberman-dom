import { element, state } from "../../framework/index.js";
import { character, recordMatch, unlockSkin } from "../components/characters.js";
import { profileForm } from "../components/profile.js";
import { chatPanel } from "../components/chat.js";
import { gameScreen } from "./game.js";
import { resultsScreen } from "./results.js";
import { landingScreen } from "./landing.js";
import { gameSettings } from "../components/game-settings.js";
import { createGamePreferences, keyLabel } from "../game/preferences.js";
import { fpsCounter } from "../components/fps-counter.js";
import { countCalls } from "../components/start-countdown.js";
import { tutorialGuide, tutorialClips } from "../components/tutorial-guide.js";
import { tutorialHints } from "../components/tutorial-hints.js";
import { planHint, cellOf } from "../game/tutorial-route.js";
import { finaleDelay } from "../game/finale.js";
import { unlockCelebration } from "../components/unlock-celebration.js";

const mapLabel = (mapId) => mapId[0].toUpperCase() + mapId.slice(1);

export function multiplayerScreen({
  status,
  detail,
  notices,
  send,
  onPing,
  onReconnect,
  onLeave,
  audio,
  returning,
}) {
  let entered = returning;
  // A private training session; never at the same time as a lobby seat.
  let training = false;
  let learnerId = "";
  // The latest tutorial grid for the on-arena hints (see tutorial-route.js).
  let world = null;
  let lesson = null;
  const menu = landingScreen(() => {
    entered = true;
    render();
    join.focus();
  }, startTutorial);
  const count = element("span").class("room-count");
  // The announcer names each new character after a fanfare.
  const celebration = unlockCelebration({ onReveal: (skinId) => void audio.voice(skinId, "skin.unlocked", 0.55) });
  // Unlocks earned in the tutorial wait until it closes, so they do not cut
  // off Master Lin's last line.
  let pendingUnlocks = [];
  const announce = (skinId) => void audio.voice(skinId);
  const join = profileForm({
    onSubmit: (profile) => send("session.join", profile),
    onSkin: announce,
  });
  const joinNotice = element("p").class("muted").attr("role", "status");
  const registration = element("section")
    .class("panel registration")
    .children(
      element("p").class("eyebrow").text("ONE LOBBY. FOUR RIVALS."),
      element("h1").text("BOMBERMAN-DOM"),
      element("p")
        .class("muted")
        .text("Pick an alias. Claim your colors. Meet the competition."),
      joinNotice,
      join.root,
      element("button").attr("type", "button").class("secondary compact back-to-menu")
        .text("Main menu").on("click", () => { entered = false; render(); }),
    );
  const players = element("div").class("players");
  const edit = profileForm({
    editing: true,
    onSubmit: (profile) => send("profile.update", profile),
    onSkin: announce,
  });
  // The profile editor opens as a dialog so the contenders panel keeps a fixed height.
  const closeProfile = element("button").attr("type", "button")
    .class("secondary compact").text("Close").on("click", () => profileDialog.node.close());
  const profileDialog = element("dialog")
    .class("profile-dialog")
    .attr("aria-labelledby", "profile-dialog-title")
    .children(
      element("header").children(
        element("div").children(
          element("h2").attr("id", "profile-dialog-title").text("Your profile"),
          element("p").class("muted").text("Change your nickname or character."),
        ),
        closeProfile,
      ),
      edit.root,
    );
  const editProfile = element("button").attr("type", "button")
    .class("secondary edit-profile").attr("aria-haspopup", "dialog")
    .text("Change nickname or skin")
    .on("click", () => { profileDialog.node.showModal(); closeProfile.focus(); });
  const preview = element("div").class("map-preview").attr("role", "img");
  // The contenders stand side by side on the selected arena, like a lineup
  // before the match; the map art is the backdrop behind them.
  const playerPanel = element("section")
    .class("panel player-panel lobby-stage")
    .children(
      element("header").class("stage-head").children(
        element("h2").text("The contenders"),
        element("div").class("stage-actions").children(
          editProfile,
          element("button")
            .attr("type", "button")
            .class("secondary leave")
            .text("Leave lobby")
            .on("click", onLeave),
        ),
      ),
      element("div").class("lobby-panel-body stage-floor").children(preview, players),
    );
  const timerText = state("");
  const waitingText = state("");
  const timer = element("p").class("countdown").bindText(timerText);
  const waiting = element("p").class("muted").bindText(waitingText);
  const mapName = element("h3");
  const mapThumb = element("span").class("map-preview map-thumb").attr("aria-hidden", true);
  // The leader picks the arena from a dialog of map cards with previews.
  const closeMaps = element("button").attr("type", "button")
    .class("secondary compact").text("Close").on("click", () => mapDialog.node.close());
  const maps = ["starlight", "frost", "candy"].map((mapId) => ({
    mapId,
    button: element("button")
      .attr("type", "button")
      .class("map-card")
      .children(
        element("span").class("map-preview").attr("data-theme", mapId).attr("aria-hidden", true),
        element("strong").text(mapLabel(mapId)),
      )
      .on("click", () => {
        send("lobby.map_select", { mapId });
        mapDialog.node.close();
      }),
  }));
  const mapDialog = element("dialog")
    .class("profile-dialog map-dialog")
    .attr("aria-labelledby", "map-dialog-title")
    .children(
      element("header").children(
        element("div").children(
          element("h2").attr("id", "map-dialog-title").text("Choose a map"),
          element("p").class("muted").text("The arena for the next match."),
        ),
        closeMaps,
      ),
      element("div").class("map-choices").attr("role", "group").attr("aria-label", "Maps")
        .children(...maps.map((m) => m.button)),
    );
  const chooseMap = element("button").attr("type", "button")
    .class("secondary compact choose-map").attr("aria-haspopup", "dialog")
    .text("Choose map")
    .on("click", () => {
      mapDialog.node.showModal();
      (maps.find((m) => m.mapId === latest?.mapId) ?? maps[0]).button.focus();
    });
  const mapHint = element("p").class("muted");
  const lobbyStatus = element("div").class("lobby-status").children(timer, waiting);
  const mapPanel = element("section").class("panel map-panel");
  function choice(label, options) {
    const select = element("select").attr("aria-label", label);
    for (const [value, name] of options)
      select.child(element("option").attr("value", value).text(name));
    return select;
  }
  const difficulty = choice("AI difficulty", [["easy","Easy"],["normal","Normal"],["hard","Hard"]]);
  function selectMode(mode) {
    send("lobby.mode_select", {mode, difficulty:difficulty.node.value});
  }
  const modes = [["ffa","Free-for-All","2–4 rivals"],["solo","Solo vs AI","You vs bots"],["coop","Co-Op vs AI","Team vs bots"]]
    .map(([mode, name, hint]) => ({
      mode,
      button: element("button").attr("type","button").attr("data-mode", mode)
        .children(element("strong").text(name), element("small").text(hint))
        .on("click", () => { if (mode !== selectedMode) selectMode(mode); }),
    }));
  let selectedMode = "ffa";
  difficulty.on("change", () => selectMode(selectedMode));
  const soloStart = element("button").attr("type","button").class("lobby-start").text("Start Solo Match")
    .on("click", () => send("lobby.start_solo", {}));
  const difficultyField = element("label").children(element("span").text("AI difficulty"), difficulty);
  const modeSettings = element("div").class("mode-settings").child(difficultyField);
  // One card holds everything about the next match: arena, mode, difficulty.
  mapPanel.children(
    element("p").class("eyebrow").text("THE NEXT MATCH"),
    element("div").class("map-current").children(mapThumb, mapName, chooseMap),
    mapHint,
    element("div").class("mode-picker").children(
      element("span").attr("id", "game-mode-label").text("Game mode"),
      element("div").class("mode-choices").attr("role", "group").attr("aria-labelledby", "game-mode-label")
        .children(...modes.map((m) => m.button)),
      modeSettings,
    ),
  );
  // The one big action: the live status, or Start in Solo. Always in view.
  const lobbyAction = element("section").class("panel lobby-action").children(lobbyStatus, soloStart);
  const chat = chatPanel((text) => {
    if (send("chat.send", { text })) chat.pending(text);
  });
  // The chat moves to the match and results screens; this slot brings it back.
  const chatSlot = element("div").class("chat-slot").child(chat.root);
  const lobby = element("div")
    .class("lobby-grid")
    .attr("hidden", true)
    .children(playerPanel, element("aside").class("lobby-side").children(mapPanel, chatSlot, lobbyAction));
  const preferences = createGamePreferences();
  const fps = fpsCounter(preferences);
  fps.refresh();
  if (!document.hidden) fps.start();
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const guide = tutorialGuide({
    onNext: () => send("tutorial.next"),
    onArena: () => exitTutorial(true),
    // Story pages play as a scene over the arena; practical lessons move
    // Master Lin to the sidebar so the arena is free. Keys always drive the
    // player, so a clicked Next hands focus back to the arena.
    onMode: (mode) => {
      if (mode === "scene") {
        game.attach(guide.root);
        hints.clear();
      } else game.sidebar.child(guide.root);
    },
    onClick: () => game.focus(),
    speak: (clip) => { if (clip) void audio.voice(clip, "", 0); },
    lineLength: (line) => audio.voiceLength(line.voice),
    reducedMotion: () => reducedMotion.matches,
    keys: () => {
      const b = preferences.bindings;
      return { move: ["up", "left", "down", "right"].map(a => keyLabel(b[a][0])).join(" "),
        bomb: b.bomb.map(keyLabel).join("/"), detonate: b.detonate.map(keyLabel).join("/") };
    },
  });
  const hints = tutorialHints({ keyLabel, bindings: () => preferences.bindings });
  const game = gameScreen({ send, onLeave: () => training ? exitTutorial(false) : onLeave(), preferences, getFrameStats: () => fps.stats, sound: name => audio.play(name),
    // Sudden death switches to the racing track first: a scene change stops voices.
    announce: (clip, stinger) => { audio.scene("sudden"); void audio.voice(clip, stinger); },
    // Count-in calls land on the number: a tick under each, no stinger gap.
    callout: clip => void audio.voice(clip, clip === "count-go" ? "join" : "countdown", 0),
    prepareAnnouncer: clip => audio.prepareVoice(clip) });
  game.attach(hints.root);
  function refreshHints() {
    if (!training || !world || !lesson || lesson.done || guide.mode !== "card") return hints.clear();
    hints.show(planHint(lesson.id, { ...world, target: lesson.target }));
  }
  // New characters show up in both skin pickers at once, with a celebration.
  function announceUnlocks(ids) {
    join.refreshUnlocks();
    edit.refreshUnlocks();
    if (!ids.length) return;
    if (training) pendingUnlocks.push(...ids);
    else celebration.show(ids);
  }
  function startTutorial() {
    if (!online || !send("tutorial.start", { skinId: homeProfile?.skinId ?? "red" })) return;
    training = true;
    learnerId = "";
    world = lesson = null;
    tutorialClips.forEach(clip => audio.prepareVoice(clip));
    game.setLeaveLabel("Exit tutorial");
    render();
  }
  function exitTutorial(toArena) {
    if (training) send("tutorial.leave");
    training = false;
    world = lesson = null;
    guide.reset();
    hints.clear();
    game.setLeaveLabel("Leave match");
    entered = toArena;
    render();
    if (toArena) join.focus();
    if (pendingUnlocks.length) celebration.show(pendingUnlocks.splice(0));
  }
  // Enter turns Master Lin's pages (Space stays the bomb key), unless the
  // player is typing or on a button.
  document.addEventListener("keydown", (event) => {
    if (!training || guide.mode !== "scene" || !guide.canAdvance) return;
    if (event.key !== "Enter") return;
    if (event.target.closest?.("input, textarea, select, button, dialog")) return;
    event.preventDefault();
    guide.advance();
  });
  const settings = gameSettings({
    preferences, audio,
    onOpen() { game.setSettingsOpen(true); },
    onClose() { if (!game.setSettingsOpen(false)) settings.trigger.focus(); },
    onChange() { fps.refresh(); game.refreshSettings(); },
  });
  const results = resultsScreen(send, onLeave);
  const reconnect = element("button").attr("type", "button")
    .class("secondary compact").text("Reconnect").on("click", onReconnect);
  const root = element("main")
    .class("multiplayer")
    .children(
      element("header")
        .class("masthead")
        .children(
          element("span").text("B / DOM"),
          count,
          element("div").class("masthead-actions").children(
            element("span").attr("role","status").bindText(status), fps.root, settings.trigger),
        ),
      element("div")
        .class("connection-tools")
        .children(
          element("span").bindText(detail),
          element("button")
            .attr("type", "button")
            .class("secondary compact")
            .text("Test connection")
            .on("click", onPing),
          reconnect,
        ),
      notices.root,
      menu,
      registration,
      lobby,
      game.root,
      results.root,
      settings.panel,
      profileDialog,
      mapDialog,
      celebration.root,
      element("footer").children(
        element("span").text("BOMBERMAN-DOM"),
        element("span").text("GO + CUSTOM MINI-FRAMEWORK"),
      ),
    );
  let latest;
  let currentId = "";
  let online = false;
  let offset = 0;
  let signatures = {};
  let chatLocation = "lobby";
  let lastSecond;
  let soundedResult;
  let homeProfile;
  function refreshTime() {
    if (latest?.status === "ended" && currentId) results.refreshTime(Date.now() + offset);
    if (!latest || !currentId || !online || !["waiting","countdown"].includes(latest.status)) return;
    const now = Date.now() + offset;
    const deadline =
      latest.status === "countdown"
        ? latest.countdownDeadline
        : latest.waitingDeadline;
    const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
    if (latest.status === "countdown" && remaining > 0 && remaining <= 3 && lastSecond !== remaining) {
      audio.play("countdown");
      // Decode the in-arena 3-2-1 calls before the match screen needs them.
      if (remaining === 3) countCalls.forEach(clip => audio.prepareVoice(clip));
    }
    lastSecond = remaining;
    const tooMany = latest.mode === "solo" && latest.playerCount > 1 ||
      latest.mode === "coop" && latest.playerCount > 3;
    if (tooMany) timerText.set("TOO MANY HUMANS FOR THIS MODE");
    else if (latest.mode === "coop" && latest.connectedCount !== latest.playerCount) timerText.set("WAITING FOR RECONNECTION");
    else if (latest.mode==="solo" && latest.status==="waiting") timerText.set("SOLO VS AI");
    else timerText.set(
      latest.status === "countdown"
        ? remaining
          ? `STARTING IN ${remaining}`
          : "Awaiting server…"
        : latest.playerCount === 0
          ? "WAITING FOR PLAYERS"
          : remaining
            ? `GATHERING PLAYERS · ${remaining}s`
            : "WAITING FOR A RIVAL",
    );
    const required = latest.mode==="solo" ? "Solo requires exactly 1 human" :
      latest.mode==="coop" ? "Co-Op requires 2–3 humans, all connected" : "2 players needed to start";
    waitingText.set(
      `${latest.connectedCount} connected / ${latest.playerCount} reserved · ${required}`,
    );
  }
  let finale = { id: "", until: 0, waiting: false, hidden: false };
  let pageVisible = true;
  function verdict(result) {
    if (result.draw || result.winningSide === "draw") return "Draw!";
    if (result.winningSide) return result.winningSide === "humans" ? "You win!" : "Relay wins!";
    if (result.winnerId === currentId) return "You win!";
    const winner = result.standings?.find((s) => s.id === result.winnerId);
    return winner ? `${winner.nickname} wins!` : "Match over!";
  }
  // True while a just-finished match is still showing its final moments.
  // A hidden tab paints nothing, so its finale waits until the tab is shown.
  function finaleFor(result) {
    if (!result) return false;
    if (finale.id !== result.matchId)
      finale = { id: result.matchId, until: 0, waiting: true, hidden: !pageVisible };
    if (finale.waiting && pageVisible) {
      finale.waiting = false;
      const left = finaleDelay(Date.now() + offset - result.endedAt, !finale.hidden);
      finale.until = performance.now() + left;
      if (left > 0) {
        game.finish(verdict(result));
        setTimeout(render, left);
      }
    }
    return finale.waiting || performance.now() < finale.until;
  }
  function render() {
    if (!latest) return;
    const self = latest.players.find((p) => p.id === currentId);
    const over = !!self && latest.status === "ended" && !training;
    // A fresh result first holds the arena so everyone sees the last blast.
    const holding = over && finaleFor(latest.result);
    const started = !!self && latest.status === "started" || training || holding;
    const ended = over && !holding;
    menu.attr("hidden", entered || !!self || training);
    registration.attr("hidden", !entered || !!self || training);
    const inLobby = !!self && !started && !ended && !training;
    lobby.attr("hidden", !inLobby);
    root.attr("data-lobby", inLobby);
    if (!inLobby && profileDialog.node.open) profileDialog.node.close();
    root.attr("data-playing", started);
    // A plain attribute, not body:has(), so arena DOM changes skip body style checks.
    document.body.dataset.playing = started;
    game.setActive(started, online);
    results.root.attr("hidden", !ended);
    if (ended)
      results.update(
        latest.result,
        currentId,
        latest.returnedPlayerIds ?? [],
        latest.playerCount,
        online,
        latest.rematchDeadline ?? 0,
        latest.players,
      );
    const destination = started && !training ? "game" : ended ? "results" : "lobby";
    if (destination !== chatLocation) {
      (started ? game.sidebar : ended ? results.sidebar : chatSlot).child(
        chat.root,
      );
      chatLocation = destination;
    }
    if (!training && (!currentId || ended || !latest.match)) game.reset();
    const scene = ended ? "results" : started ? (game.suddenDeath ? "sudden" : "match") : self ? "lobby" : "menu";
    audio.scene(scene);
    if (ended && latest.result && soundedResult !== latest.result.matchId) {
      soundedResult = latest.result.matchId;
      if (!latest.result.draw) audio.play(latest.result.winningSide === "humans" || latest.result.winnerId === currentId ? "victory" : "defeat");
      announceUnlocks(recordMatch(latest.result, currentId));
    }
    count.text(`${latest.playerCount} / 4 PLAYERS`);
    joinNotice.text(
      latest.rematching
        ? "A rematch countdown is in progress. Registration opens when the match is resolved."
        : latest.match
        ? "Match in progress. Registration opens after the results are resolved."
        : latest.playerCount >= 4
          ? "Lobby full. Disconnected players keep their reserved slots for 30 seconds."
          : "Six original characters. Each skin can belong to one player at a time.",
    );
    join.update(
      latest.players,
      currentId,
      !online || !!latest.match || latest.rematching || latest.playerCount >= 4 || !!currentId,
      true,
    );
    edit.update(latest.players, currentId, !online || started || ended);
    chat.lock(!online || !self);
    const profileKey = self
      ? JSON.stringify([self.id, self.nickname, self.skinId])
      : "";
    if (self && signatures.profile !== profileKey) {
      // A saved profile comes back from the server as a new nickname or skin.
      if (signatures.profile && profileDialog.node.open) profileDialog.node.close();
      edit.setProfile(self);
      join.setProfile(self);
      homeProfile = self;
      signatures.profile = profileKey;
    }
    const rosterKey = JSON.stringify([
      latest.players,
      currentId,
      latest.leaderId,
      latest.mode,
      latest.difficulty,
    ]);
    if (signatures.players !== rosterKey) {
      chat.players(latest.players, latest.leaderId);
      players.clear();
      // Each seat: a name tag above the character standing on its spot.
      const figure = (child) => element("div").class("seat-figure").child(child);
      for (const player of latest.players) {
        players.child(
          element("article")
            .class("player-row")
            .attr("data-self", player.id === currentId)
            .attr("data-connected", player.connected)
            .children(
              element("div").class("seat-tag").children(
                element("strong").text(
                  `${player.id === latest.leaderId ? "♛ " : ""}${player.nickname}${player.id === currentId ? " (you)" : ""}`,
                ),
                element("p")
                  .class("muted")
                  .text(
                    `${player.connected ? "Connected" : "Disconnected · slot reserved for 30s"}${player.id === latest.leaderId ? " · Leader" : ""}`,
                  ),
              ),
              figure(character(player.skinId)),
            ),
        );
      }
      // AI modes seat the bot instead of open rivals: Solo has no open seats,
      // Co-Op keeps seats for up to three human teammates.
      const mode = latest.mode ?? "ffa";
      if (mode !== "ffa")
        players.child(
          element("article").class("player-row seat-ai").children(
            element("div").class("seat-tag").children(
              element("strong").text("Relay [AI]"),
              element("p").class("muted").text(`Computer rival · ${mapLabel(latest.difficulty ?? "normal")}`),
            ),
            figure(character("relay")),
          ),
        );
      const humanSeats = mode === "solo" ? 1 : mode === "coop" ? 3 : 4;
      for (let seat = latest.players.length; seat < humanSeats; seat++)
        players.child(
          element("article").class("player-row seat-empty").children(
            element("div").class("seat-tag").children(
              element("strong").text(mode === "coop" ? "Waiting for teammate…" : "Waiting for player…"),
              element("p").class("muted").text(`Seat ${seat + 1} open`),
            ),
            figure(element("span").class("seat-silhouette").attr("aria-hidden", true)),
          ),
        );
      signatures.players = rosterKey;
    }
    const selected = latest.mode ?? "ffa";
    const locked = !online || !self || latest.leaderId !== currentId || !!latest.match || latest.rematching;
    selectedMode = selected;
    for (const { mode, button } of modes)
      button.attr("aria-pressed", mode === selected).attr("disabled", locked);
    difficulty.node.value = latest.difficulty ?? "normal";
    difficulty.attr("disabled", locked);
    modeSettings.attr("hidden", selected==="ffa");
    difficultyField.attr("hidden", selected==="ffa");
    // Waiting in Solo, the Start button says it all; the status returns for the countdown.
    lobbyStatus.attr("hidden", selected === "solo" && latest.status === "waiting");
    soloStart.attr("hidden", selected!=="solo").attr("disabled", locked || latest.playerCount!==1 || latest.status==="countdown");
    mapName.text(mapLabel(latest.mapId));
    preview
      .attr("data-theme", latest.mapId)
      .attr("aria-label", `${latest.mapId} theme preview, decorative only`);
    mapThumb.attr("data-theme", latest.mapId);
    const choosing = online && latest.leaderId === currentId && !started && !ended;
    for (const { mapId, button } of maps)
      button.attr("aria-pressed", mapId === latest.mapId).attr("disabled", !choosing);
    chooseMap.attr("hidden", latest.leaderId !== currentId).attr("disabled", !choosing);
    if (!choosing && mapDialog.node.open) mapDialog.node.close();
    mapHint
      .attr("hidden", latest.leaderId === currentId)
      .text("The lobby leader chooses the theme.");
    refreshTime();
  }
  return {
    root,
    chat,
    // Puts a nickname or skin refusal on the form that sent it.
    profileRejected(code, message) {
      return (profileDialog.node.open ? edit : join).reject(code, message);
    },
    clearProfileErrors() {
      join.clearErrors();
      edit.clearErrors();
    },
    showHome() {
      entered = true;
      render();
      if (homeProfile) join.setProfile(homeProfile);
    },
    setPageActive(value) {
      if (value) fps.start(); else fps.stop();
      const shown = value && !pageVisible;
      pageVisible = value;
      if (shown) render();
    },
    startGame(data, id) {
      game.start(data, id);
    },
    gameSnapshot(data) {
      game.snapshot(data);
      if (training && world) {
        const tiles = world.base.slice();
        for (const c of data.destroyedBlocks ?? []) tiles[c.y * world.columns + c.x] = "empty";
        for (const c of data.closedCells ?? []) tiles[c.y * world.columns + c.x] = "wall";
        world = { ...world, tiles, bombs: data.bombs ?? [], powerups: data.powerups ?? [],
          me: data.players.find(p => p.id === learnerId), dummy: data.players.find(p => p.ai) };
        refreshHints();
      }
    },
    gameEvent(data) {
      game.event(data);
      if (training && data.event === "powerup.collected" && data.data.playerId === learnerId) {
        guide.collected(data.data.type);
      }
    },
    tutorialStage(data) {
      if (!training) return;
      learnerId = data.players.find(p => !p.ai)?.id ?? "";
      const me = data.players.find(p => p.id === learnerId);
      const { columns, rows, tiles } = data.arena;
      // The sudden-death lesson asks the learner to hold their starting tile.
      world = { columns, rows, base: tiles, tiles, bombs: data.bombs ?? [], powerups: data.powerups ?? [],
        me, dummy: data.players.find(p => p.ai), home: me && cellOf(me) };
      game.start(data, learnerId);
      render();
      game.fadeIn();
      if (guide.mode !== "scene") game.focus();
      refreshHints();
    },
    tutorialStep(state) {
      if (!training) return;
      lesson = state;
      const fresh = guide.show(state);
      // Reaching Master Lin's last scene completes the tutorial.
      if (fresh && state.wait === "finish") announceUnlocks(unlockSkin("lin") ? ["lin"] : []);
      if (!fresh && state.done) audio.play("join");
      // The control bar's button is the only way out; after the last lesson
      // it returns to the main menu.
      game.setLeaveLabel(state.wait === "finish" ? "Main menu" : "Exit tutorial");
      if (fresh) game.focus();
      refreshHints();
    },
    tutorialClock(data) {
      if (!training) return;
      game.setClock(data);
      render();
    },
    gameInputRejected() {
      game.inputRejected();
    },
    update(value, id) {
      const joined = online && id && latest && value.players.some(p => !latest.players.some(old => old.id === p.id));
      // game.ended reuses the last lobby state, whose serverTime is stale.
      if (value.serverTime !== latest?.serverTime) offset = value.serverTime - Date.now();
      latest = value;
      currentId = id;
      render();
      if (joined && !latest.match) audio.play("join");
    },
    setOnline(value) {
      // The server drops a tutorial with its connection; return to the menu.
      if (!value && training) {
        exitTutorial(false);
        notices.info("The tutorial was closed because the connection dropped.", { key: "tutorial" });
      }
      online = value;
      reconnect.attr("disabled",value);
      render();
    },
    refreshTime,
  };
}
