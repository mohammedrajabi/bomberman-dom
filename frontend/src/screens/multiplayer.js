import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";
import { profileForm } from "../components/profile.js";
import { chatPanel } from "../components/chat.js";
import { gameScreen } from "./game.js";
import { resultsScreen } from "./results.js";
import { landingScreen } from "./landing.js";
import { gameSettings } from "../components/game-settings.js";
import { createGamePreferences } from "../game/preferences.js";
import { fpsCounter } from "../components/fps-counter.js";

const mapLabel = (mapId) => mapId[0].toUpperCase() + mapId.slice(1);

export function multiplayerScreen({
  status,
  detail,
  feedback,
  send,
  onPing,
  onReconnect,
  onLeave,
  audio,
  returning,
}) {
  let entered = returning;
  const menu = landingScreen(() => {
    entered = true;
    render();
    join.focus();
  });
  const count = element("span").class("room-count");
  const error = element("p")
    .class("feedback")
    .attr("role", "status")
    .bindText(feedback);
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
    );
  const players = element("div").class("players");
  const edit = profileForm({
    editing: true,
    onSubmit: (profile) => send("profile.update", profile),
    onSkin: announce,
  });
  const editor = element("details")
    .class("profile-editor")
    .children(element("summary").text("Change nickname or skin"), edit.root);
  const playerPanel = element("section")
    .class("panel player-panel")
    .children(
      element("h2").text("The contenders"),
      players,
      editor,
      element("button")
        .attr("type", "button")
        .class("secondary leave")
        .text("Leave lobby")
        .on("click", onLeave),
    );
  const timerText = state("");
  const waitingText = state("");
  const timer = element("p").class("countdown").bindText(timerText);
  const waiting = element("p").class("muted").bindText(waitingText);
  const preview = element("div").class("map-preview").attr("role", "img");
  const mapName = element("h3");
  const maps = ["starlight", "frost", "candy"].map((mapId) => ({
    mapId,
    button: element("button")
      .attr("type", "button")
      .text(mapLabel(mapId))
      .on("click", () => send("lobby.map_select", { mapId })),
  }));
  const mapHint = element("p").class("muted");
  const mapPanel = element("section")
    .class("panel map-panel")
    .children(
      element("p").class("eyebrow").text("THE NEXT ARENA"),
      mapName,
      preview,
      element("div")
        .class("map-choices")
        .children(...maps.map((m) => m.button)),
      mapHint,
      timer,
      waiting,
    );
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
  const soloStart = element("button").attr("type","button").text("Start Solo Match")
    .on("click", () => send("lobby.start_solo", {}));
  const aiPreview = element("div").class("player-row").children(character("relay"), element("strong").text("Relay [AI]"));
  const difficultyField = element("label").children(element("span").text("AI difficulty"), difficulty);
  mapPanel.child(element("div").class("mode-settings").children(
    element("span").attr("id", "game-mode-label").text("Game mode"),
    element("div").class("mode-choices").attr("role", "group").attr("aria-labelledby", "game-mode-label")
      .children(...modes.map((m) => m.button)),
    difficultyField, aiPreview, soloStart));
  const chat = chatPanel((text) => {
    if (send("chat.send", { text })) chat.pending(text);
  });
  const lobby = element("div")
    .class("lobby-grid")
    .attr("hidden", true)
    .children(playerPanel, mapPanel, chat.root);
  const preferences = createGamePreferences();
  const fps = fpsCounter(preferences);
  fps.refresh();
  if (!document.hidden) fps.start();
  const game = gameScreen({ send, onLeave, preferences, getFrameStats: () => fps.stats, sound: name => audio.play(name) });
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
      error,
      menu,
      registration,
      lobby,
      game.root,
      results.root,
      settings.panel,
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
    if (latest.status === "countdown" && remaining > 0 && remaining <= 3 && lastSecond !== remaining)
      audio.play("countdown");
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
  function render() {
    if (!latest) return;
    const self = latest.players.find((p) => p.id === currentId);
    const started = !!self && latest.status === "started";
    const ended = !!self && latest.status === "ended";
    menu.attr("hidden", entered || !!self);
    registration.attr("hidden", !entered || !!self);
    lobby.attr("hidden", !self || started || ended);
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
    const destination = started ? "game" : ended ? "results" : "lobby";
    if (destination !== chatLocation) {
      (started ? game.sidebar : ended ? results.sidebar : lobby).child(
        chat.root,
      );
      chatLocation = destination;
    }
    if (!currentId || ended || !latest.match) game.reset();
    const scene = ended ? "results" : started ? "match" : self ? "lobby" : "menu";
    audio.scene(scene);
    if (ended && latest.result && soundedResult !== latest.result.matchId) {
      soundedResult = latest.result.matchId;
      if (!latest.result.draw) audio.play(latest.result.winningSide === "humans" || latest.result.winnerId === currentId ? "victory" : "defeat");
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
      edit.setProfile(self);
      join.setProfile(self);
      homeProfile = self;
      signatures.profile = profileKey;
    }
    const rosterKey = JSON.stringify([
      latest.players,
      currentId,
      latest.leaderId,
    ]);
    if (signatures.players !== rosterKey) {
      chat.players(latest.players, latest.leaderId);
      players.clear();
      for (const player of latest.players) {
        players.child(
          element("article")
            .class("player-row")
            .attr("data-self", player.id === currentId)
            .children(
              character(player.skinId),
              element("div").children(
                element("strong").text(
                  `${player.id === latest.leaderId ? "♛ " : ""}${player.nickname}${player.id === currentId ? " (you)" : ""}`,
                ),
                element("p")
                  .class("muted")
                  .text(
                    `${player.connected ? "Connected" : "Disconnected · slot reserved for 30s"}${player.id === latest.leaderId ? " · Leader" : ""}`,
                  ),
              ),
            ),
        );
      }
      signatures.players = rosterKey;
    }
    const selected = latest.mode ?? "ffa";
    const locked = !online || !self || latest.leaderId !== currentId || !!latest.match || latest.rematching;
    selectedMode = selected;
    for (const { mode, button } of modes)
      button.attr("aria-pressed", mode === selected).attr("disabled", locked);
    difficulty.node.value = latest.difficulty ?? "normal";
    difficulty.attr("disabled", locked);
    difficultyField.attr("hidden", selected==="ffa");
    aiPreview.attr("hidden", selected==="ffa");
    soloStart.attr("hidden", selected!=="solo").attr("disabled", locked || latest.playerCount!==1 || latest.status==="countdown");
    mapName.text(mapLabel(latest.mapId));
    preview
      .attr("data-theme", latest.mapId)
      .attr("aria-label", `${latest.mapId} theme preview, decorative only`);
    for (const { mapId, button } of maps)
      button
        .attr("aria-pressed", mapId === latest.mapId)
        .attr(
          "disabled",
          !online || latest.leaderId !== currentId || started || ended,
        );
    mapHint.text(
      latest.leaderId === currentId
        ? "You lead. Choose the arena theme."
        : "The lobby leader chooses the theme.",
    );
    refreshTime();
  }
  return {
    root,
    chat,
    showHome() {
      entered = true;
      render();
      if (homeProfile) join.setProfile(homeProfile);
    },
    setPageActive(value) { if (value) fps.start(); else fps.stop(); },
    startGame(data, id) {
      game.start(data, id);
    },
    gameSnapshot(data) {
      game.snapshot(data);
    },
    gameEvent(data) {
      game.event(data);
    },
    gameInputRejected() {
      game.inputRejected();
    },
    update(value, id) {
      const joined = online && id && latest && value.players.some(p => !latest.players.some(old => old.id === p.id));
      latest = value;
      currentId = id;
      offset = value.serverTime - Date.now();
      render();
      if (joined && !latest.match) audio.play("join");
    },
    setOnline(value) {
      online = value;
      reconnect.attr("disabled",value);
      render();
    },
    refreshTime,
  };
}
