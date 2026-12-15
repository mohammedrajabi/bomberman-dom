import { state } from "../framework/index.js";
import { createSocketClient } from "./net/websocket.js";
import { multiplayerScreen } from "./screens/multiplayer.js";
import { createAudio } from "./audio/audio.js";
import { createNotices } from "./components/notices.js";

const status = state("Connecting…");
const detail = state("Opening a connection to the server.");
const audio = createAudio();
const notices = createNotices({ sound: (name) => audio.play(name) });
// Refusals the profile form shows on its own fields instead of a notice.
const profileCodes = ["nickname_taken", "invalid_nickname", "skin_taken", "invalid_skin"];
// True while a "connection lost" notice is up, so retries do not repeat it.
let connectionNotice = false;
let wasOnline = false;
const storageKey = "bomberman.session";
let token = "";
try {
  token = sessionStorage.getItem(storageKey) ?? "";
} catch {
  /* Memory-only sessions still work. */
}
let selfId = "";
let joining = false;
let screen;
let latest = {
  players: [],
  playerCount: 0,
  connectedCount: 0,
  leaderId: "",
  mapId: "starlight",
  status: "waiting",
  serverTime: Date.now(),
  waitingDeadline: 0,
  countdownDeadline: 0,
};
let pingTimer;
let pingStarted;
let pendingPing = false;

const client = createSocketClient({
  getToken: () => token,
  onExpired(reason) {
    saveToken("");
    selfId = "";
    connectionNotice = false;
    notices.error(reason, { key: "connection" });
    screen?.update(latest, selfId);
  },
  onStatus(value, publicSocket = false) {
    status.set(value);
    const connected = publicSocket || value === "Connected" || value === "Reconnected";
    screen?.setOnline(connected);
    if (connected) {
      if (connectionNotice) notices.success("You are connected again.", { key: "connection" });
      connectionNotice = false;
      wasOnline = true;
      ping();
      if (value === "Connected") client.send("lobby.watch");
    } else {
      if (value === "Connection lost" && !connectionNotice) {
        connectionNotice = true;
        notices.error(wasOnline
          ? token ? "Connection lost. Trying to reconnect so you can keep your spot…" : "Connection lost. Trying to reconnect…"
          : "Can't reach the game server. Retrying…", { key: "connection", title: "Connection problem" });
      }
      joining = false;
      clearTimeout(pingTimer);
      pendingPing = false;
      detail.set(value === "Reconnecting…" ? "Restoring your session…"
        : value === "Connecting…" ? "Opening a connection to the server."
        : value === "Session expired" ? "Reconnect to enter the lobby again."
        : token ? "Controls paused. Trying to reconnect within 30 seconds."
        : "Connection unavailable. Select Reconnect to try again.");
    }
  },
  onMessage(message) {
    if (message.type === "server.pong" && pendingPing) {
      clearTimeout(pingTimer);
      pendingPing = false;
      detail.set(
        `Ping / pong verified · ${Math.round(performance.now() - pingStarted)} ms round trip`,
      );
    } else if (message.type === "session.accepted") {
      joining = false;
      selfId = message.payload.playerId;
      if (status.get() === "Session expired") status.set("Connected");
      saveToken(message.payload.token);
      notices.dismiss("session");
      notices.dismiss("server");
    } else if (message.type === "session.rejected") {
      joining = false;
      if (!(profileCodes.includes(message.payload.code) && screen.profileRejected(message.payload.code, message.payload.message)))
        notices.error(message.payload.message, { key: "session" });
    } else if (message.type === "session.left") {
      selfId = "";
      saveToken("");
      notices.info(
        message.payload.reason === "rematch_not_joined"
          ? "The rematch vote has ended. Choose your nickname and skin to join again."
          : "You left the session. Your skin and slot are available again.",
        { key: "session" },
      );
      screen.update(latest, selfId);
      screen.showHome();
    } else if (message.type === "lobby.state") {
      latest = message.payload;
      screen.update(latest, selfId);
    } else if (message.type === "chat.history") {
      screen.chat.history(message.payload.messages);
    } else if (message.type === "chat.message") {
      screen.chat.append(message.payload, message.payload.playerId === selfId);
      if (message.payload.playerId === selfId) screen.chat.acknowledge();
    } else if (message.type === "game.started") {
      if (message.payload.status !== "ended") screen.startGame(message.payload, selfId);
      latest = {
        ...latest,
        status: message.payload.status === "ended" ? "ended" : "started",
        match: message.payload,
        result: message.payload.result,
      };
      screen.update(latest, selfId);
    } else if (message.type === "tutorial.stage") {
      screen.tutorialStage(message.payload);
    } else if (message.type === "tutorial.step") {
      screen.tutorialStep(message.payload);
    } else if (message.type === "tutorial.clock") {
      screen.tutorialClock(message.payload);
    } else if (message.type === "game.snapshot") {
      screen.gameSnapshot(message.payload);
    } else if (message.type === "game.event") {
      screen.gameEvent(message.payload);
    } else if (message.type === "game.ended") {
      if (message.payload.matchId !== latest.match?.id) return;
      latest = { ...latest, status: "ended", result: message.payload };
      screen.update(latest, selfId);
    } else if (message.type === "server.error") {
      // Expected placement rejections stay silent: no notice.
      if (["bomb_capacity", "bomb_tile_occupied", "invalid_bomb_tile", "bomb_rate_limited", "respawning", "no_active_bomb", "detonate_rate_limited", "match_starting", "match_ended"].includes(message.payload.code))
        return;
      joining = false;
      if (["input_rate_limited", "invalid_input", "invalid_direction"].includes(message.payload.code))
        screen.gameInputRejected();
      if (["invalid_chat", "rate_limited"].includes(message.payload.code))
        screen.chat.error(message.payload.message);
      else if (!(profileCodes.includes(message.payload.code) && screen.profileRejected(message.payload.code, message.payload.message)))
        notices.error(message.payload.message ?? "The server rejected the message.", { key: "server" });
    }
  },
  onError(message) {
    detail.set(message);
  },
});

function saveToken(value) {
  token = value;
  try {
    if (value) sessionStorage.setItem(storageKey, value);
    else sessionStorage.removeItem(storageKey);
  } catch {
    /* Keep the credential in memory if storage is disabled. */
  }
}

function send(type, payload = {}) {
  if (type === "session.join" && joining) return false;
  // A new join or profile attempt replaces the last refusal.
  if (type === "session.join" || type === "profile.update") {
    notices.dismiss("session");
    notices.dismiss("server");
    screen?.clearProfileErrors();
  }
  const sent = client.send(type, payload);
  if (sent && type === "session.join") joining = true;
  return sent;
}

function ping() {
  if (pendingPing) return;
  pingStarted = performance.now();
  if (client.send("client.ping")) {
    pendingPing = true;
    detail.set("Waiting for server.pong…");
    pingTimer = setTimeout(() => {
      pendingPing = false;
      detail.set("Ping timed out. Reconnect to try again.");
    }, 5000);
  }
}

screen = multiplayerScreen({
  status,
  detail,
  notices,
  send,
  audio,
  returning: !!token,
  onPing: ping,
  onReconnect: () => client.connect(),
  onLeave() {
    // Commit the intent locally even when the network drops before the acknowledgement.
    saveToken("");
    selfId = "";
    if (!send("session.leave")) client.disconnect();
    screen.update(latest, selfId);
  },
});
screen.root.mount(document.getElementById("app"));
screen.update(latest, selfId);
let clock = setInterval(() => screen.refreshTime(), 250);

client.connect();

function gesture() { void audio.unlock(); }
window.addEventListener("pointerdown", gesture, true);
window.addEventListener("keydown", gesture, true);
document.addEventListener("click", e => {
  // Skin cards play their own announcer voice instead of the click blip.
  if (e.target.closest?.("button:not(:disabled):not(.skin-card)")) audio.play("select");
});
function visibility() {
  audio.pause(document.hidden);
  screen.setPageActive(!document.hidden);
  if (!document.hidden) client.recover();
}
document.addEventListener("visibilitychange", visibility);
window.addEventListener("online", () => client.recover());

// pagehide is a built-in browser event that fires when the browser hides the current page while navigating away from it.
window.addEventListener("pagehide", () => {
  clearInterval(clock);
  clearTimeout(pingTimer);
  pendingPing = false;
  client.disconnect();
  audio.destroy();
  screen.setPageActive(false);
});

window.addEventListener("pageshow", (event) => {
  /*
  event.persisted?
  It indicates whether the page was restored from the browser's Back/Forward Cache (BFCache).
  */
  if (event.persisted) {
    screen.setPageActive(!document.hidden);
    clock = setInterval(() => screen.refreshTime(), 250);
    client.connect();
  }
});
