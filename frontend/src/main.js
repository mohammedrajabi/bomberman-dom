import { state } from "../framework/index.js";
import { createSocketClient } from "./net/websocket.js";
import { multiplayerScreen } from "./screens/multiplayer.js";

const status = state("Connecting…");
const detail = state("Opening a connection to the server.");
const feedback = state("");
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
  mapId: "classic",
  status: "waiting",
  serverTime: Date.now(),
  waitingDeadline: 0,
  countdownDeadline: 0,
};
let pingTimer;
let pingStarted;
let pendingPing = false;

// Create a WebSocket client
// Passing an object containing three callback functions
const client = createSocketClient({
  onStatus(value) {
    status.set(value);
    screen?.setOnline(value === "Connected");
    if (value === "Connected") {
      ping();
      if (token) client.send("session.resume", { token });
      else client.send("lobby.watch");
    } else {
      joining = false;
      clearTimeout(pingTimer);
      pendingPing = false;
      detail.set(
        value === "Connecting…"
          ? "Opening a connection to the server."
          : "Connection unavailable. Check the server, then reconnect.",
      );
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
      saveToken(message.payload.token);
      feedback.set("");
    } else if (message.type === "session.rejected") {
      joining = false;
      feedback.set(message.payload.message);
      if (message.payload.code === "invalid_session") {
        saveToken("");
        selfId = "";
        screen.update(latest, selfId);
        client.send("lobby.watch");
      }
    } else if (message.type === "session.left") {
      selfId = "";
      saveToken("");
      feedback.set(
        "You left the lobby. Your skin and slot are available again.",
      );
      screen.update(latest, selfId);
    } else if (message.type === "lobby.state") {
      latest = message.payload;
      screen.update(latest, selfId);
    } else if (message.type === "chat.history") {
      screen.chat.history(message.payload.messages);
    } else if (message.type === "chat.message") {
      screen.chat.append(message.payload, message.payload.playerId === selfId);
      if (message.payload.playerId === selfId) screen.chat.acknowledge();
    } else if (message.type === "game.started") {
      screen.startGame(message.payload, selfId);
      latest = {
        ...latest,
        status: message.payload.status === "ended" ? "ended" : "started",
        match: message.payload,
        result: message.payload.result,
      };
      screen.update(latest, selfId);
    } else if (message.type === "game.snapshot") {
      screen.gameSnapshot(message.payload);
    } else if (message.type === "game.event") {
      screen.gameEvent(message.payload);
    } else if (message.type === "game.ended") {
      if (message.payload.matchId !== latest.match?.id) return;
      latest = { ...latest, status: "ended", result: message.payload };
      screen.update(latest, selfId);
    } else if (message.type === "server.error") {
      joining = false;
      if (["input_rate_limited", "invalid_input", "invalid_direction"].includes(message.payload.code))
        screen.gameInputRejected();
      if (["invalid_chat", "rate_limited"].includes(message.payload.code))
        screen.chat.error(message.payload.message);
      else
        feedback.set(
          message.payload.message ?? "The server rejected the message.",
        );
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
  feedback.set("");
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
  feedback,
  send,
  onPing: ping,
  onReconnect: () => client.connect(),
  onLeave: () => send("session.leave"),
});
screen.root.mount(document.getElementById("app"));
screen.update(latest, selfId);
let clock = setInterval(() => screen.refreshTime(), 250);

client.connect();

// pagehide is a built-in browser event that fires when the browser hides the current page while navigating away from it.
window.addEventListener("pagehide", () => {
  clearInterval(clock);
  clearTimeout(pingTimer);
  pendingPing = false;
  client.disconnect();
});

window.addEventListener("pageshow", (event) => {
  /*
  event.persisted?
  It indicates whether the page was restored from the browser's Back/Forward Cache (BFCache).
  */
  if (event.persisted) {
    clock = setInterval(() => screen.refreshTime(), 250);
    client.connect();
  }
});
