import { state } from "../framework/index.js";
import { createSocketClient } from "./net/websocket.js";
import { landingScreen } from "./screens/landing.js";

const status = state("Connecting…");
const detail = state("Opening a connection to the server.");
let pingTimer;
let pingStarted;
let pendingPing = false;

const client = createSocketClient({
  onStatus(value) {
    status.set(value);
    if (value === "Connected") {
      ping();
    } else {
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
    } else if (message.type === "server.error") {
      detail.set(message.payload.message ?? "The server rejected the message.");
    }
  },
  onError(message) {
    detail.set(message);
  },
});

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

landingScreen({
  status,
  detail,
  onPing: ping,
  onReconnect: () => client.connect(),
}).mount(document.getElementById("app"));
client.connect();

window.addEventListener("pagehide", () => {
  clearTimeout(pingTimer);
  pendingPing = false;
  client.disconnect();
});
window.addEventListener("pageshow", (event) => {
  if (event.persisted) client.connect();
});
