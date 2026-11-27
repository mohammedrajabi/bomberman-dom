import { element, state } from "../../framework/index.js";
import { character } from "../components/characters.js";
import { profileForm } from "../components/profile.js";
import { chatPanel } from "../components/chat.js";

export function multiplayerScreen({
  status,
  detail,
  feedback,
  send,
  onPing,
  onReconnect,
  onLeave,
}) {
  const count = element("span").class("room-count");
  const error = element("p")
    .class("feedback")
    .attr("role", "status")
    .bindText(feedback);
  const join = profileForm({
    onSubmit: (profile) => send("session.join", profile),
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
  const maps = ["classic", "forest", "desert"].map((mapId) => ({
    mapId,
    button: element("button")
      .attr("type", "button")
      .text(mapId[0].toUpperCase() + mapId.slice(1))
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
  const chat = chatPanel((text) => {
    if (send("chat.send", { text })) chat.pending(text);
  });
  const lobby = element("div")
    .class("lobby-grid")
    .attr("hidden", true)
    .children(playerPanel, mapPanel, chat.root);
  const matchRoster = element("div").class("match-roster");
  const matchTitle = element("p").class("eyebrow");
  const placeholder = element("section")
    .class("panel match-placeholder")
    .attr("hidden", true)
    .children(
      matchTitle,
      element("h1").text("MATCH STARTING"),
      element("p")
        .class("muted")
        .text("Roster locked. Gameplay arrives in M2/M3."),
      matchRoster,
      element("button")
        .attr("type", "button")
        .class("secondary")
        .text("Leave match")
        .on("click", onLeave),
    );
  const root = element("main")
    .class("multiplayer")
    .children(
      element("header")
        .class("masthead")
        .children(
          element("span").text("B / DOM"),
          count,
          element("span").bindText(status),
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
          element("button")
            .attr("type", "button")
            .class("secondary compact")
            .text("Reconnect")
            .on("click", onReconnect),
        ),
      error,
      registration,
      lobby,
      placeholder,
      element("footer").children(
        element("span").text("MULTIPLAYER LOBBY · M1"),
        element("span").text("GO + CUSTOM MINI-FRAMEWORK"),
      ),
    );
  let latest;
  let currentId = "";
  let online = false;
  let offset = 0;
  let signatures = {};
  function refreshTime() {
    if (!latest) return;
    const now = Date.now() + offset;
    const deadline =
      latest.status === "countdown"
        ? latest.countdownDeadline
        : latest.waitingDeadline;
    const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
    timerText.set(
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
    waitingText.set(
      `${latest.connectedCount} connected / ${latest.playerCount} reserved · 2 players needed to start`,
    );
  }
  function render() {
    if (!latest) return;
    const self = latest.players.find((p) => p.id === currentId);
    const started = !!self && latest.status === "started";
    registration.attr("hidden", !!self);
    lobby.attr("hidden", !self || started);
    placeholder.attr("hidden", !started);
    count.text(`${latest.playerCount} / 4 PLAYERS`);
    joinNotice.text(
      latest.status === "started"
        ? "A match has started. Its roster is locked until all players leave."
        : latest.playerCount >= 4
          ? "Lobby full. Disconnected players keep their reserved slots for 30 seconds."
          : "Six original characters. Each skin can belong to one player at a time.",
    );
    join.update(
      latest.players,
      "",
      !online ||
        latest.status === "started" ||
        latest.playerCount >= 4 ||
        !!currentId,
    );
    edit.update(latest.players, currentId, !online || started);
    chat.lock(!online || !self);
    const profileKey = self
      ? JSON.stringify([self.id, self.nickname, self.skinId])
      : "";
    if (self && signatures.profile !== profileKey) {
      edit.setProfile(self);
      signatures.profile = profileKey;
    }
    const rosterKey = JSON.stringify([
      latest.players,
      currentId,
      latest.leaderId,
    ]);
    if (signatures.players !== rosterKey) {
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
    mapName.text(`${latest.mapId[0].toUpperCase()}${latest.mapId.slice(1)}`);
    preview
      .attr("data-theme", latest.mapId)
      .attr("aria-label", `${latest.mapId} theme preview, decorative only`);
    for (const { mapId, button } of maps)
      button
        .attr("aria-pressed", mapId === latest.mapId)
        .attr("disabled", !online || latest.leaderId !== currentId || started);
    mapHint.text(
      latest.leaderId === currentId
        ? "You lead. Choose the arena theme."
        : "The lobby leader chooses the theme.",
    );
    if (started && latest.match && signatures.match !== latest.match.id) {
      matchTitle.text(`${latest.match.mapId.toUpperCase()} · ROSTER LOCKED`);
      matchRoster.clear();
      for (const p of latest.match.players)
        matchRoster.child(
          element("article").children(
            character(p.skinId),
            element("strong").text(p.nickname),
          ),
        );
      signatures.match = latest.match.id;
    }
    refreshTime();
  }
  return {
    root,
    chat,
    update(value, id) {
      latest = value;
      currentId = id;
      offset = value.serverTime - Date.now();
      render();
    },
    setOnline(value) {
      online = value;
      render();
    },
    refreshTime,
  };
}
