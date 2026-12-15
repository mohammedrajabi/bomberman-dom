import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";

test("expected bomb rejections stay silent while later attempts and unexpected errors still work", async () => {
  let transport, ui;
  const sent = [], shown = [], inputRejections = [], chatErrors = [], refusals = [];
  // Run the real entry point with its browser dependencies stubbed.
  const source = await readFile(new URL("../frontend/src/main.js", import.meta.url), "utf8");
  runInNewContext(source.replace(/^import .*;\r?\n/gm, ""), {
    state,
    createAudio: () => ({}),
    createNotices: () => ({
      root: {},
      error: (text, options) => shown.push({ kind: "error", text, ...options }),
      info: (text, options) => shown.push({ kind: "info", text, ...options }),
      success: (text, options) => shown.push({ kind: "success", text, ...options }),
      dismiss() {},
    }),
    createSocketClient(options) {
      transport = options;
      return { connect() {}, send(type, payload) { sent.push({ type, payload }); return true; } };
    },
    multiplayerScreen(options) {
      ui = options;
      return {
        root: { mount() {} }, update() {},
        clearProfileErrors() {},
        profileRejected: (code, message) => { refusals.push({ code, message }); return true; },
        gameInputRejected: () => inputRejections.push(true),
        chat: { error: value => chatErrors.push(value) },
      };
    },
    sessionStorage: { getItem: () => null },
    window: { addEventListener() {} },
    document: { addEventListener() {}, getElementById() {} },
    setInterval() {},
  });
  const error = code => transport.onMessage({
    type: "server.error", payload: { code, message: code + " message" },
  });
  for (const code of ["bomb_capacity", "bomb_tile_occupied", "invalid_bomb_tile", "bomb_rate_limited", "respawning"]) {
    for (let i = 0; i < 3; i++) {
      assert.equal(ui.send("game.bomb", { matchId: "match", lives: 3 }), true);
      error(code);
    }
  }
  assert.deepEqual(shown, []);
  assert.equal(ui.send("game.bomb", { matchId: "match", lives: 3 }), true);
  assert.equal(sent.length, 16);
  assert.equal(sent.at(-1).type, "game.bomb");
  error("unknown_error");
  assert.deepEqual(shown, [{ kind: "error", text: "unknown_error message", key: "server" }]);
  error("invalid_input");
  assert.equal(inputRejections.length, 1);
  error("invalid_chat");
  assert.deepEqual(chatErrors, ["invalid_chat message"]);
  // Nickname and skin refusals go to the form, not to a notice.
  error("skin_taken");
  transport.onMessage({ type: "session.rejected", payload: { code: "nickname_taken", message: "taken" } });
  assert.deepEqual(refusals.map((r) => r.code), ["skin_taken", "nickname_taken"]);
  transport.onMessage({ type: "session.rejected", payload: { code: "lobby_full", message: "Lobby full." } });
  assert.equal(shown.at(-1).text, "Lobby full.");
  // unknown_error, the unexpected invalid_input and lobby_full: no form refusals.
  assert.deepEqual(shown.map((n) => n.key), ["server", "server", "session"]);
});

test("a dropped connection shows one notice until it is back", async () => {
  let transport;
  const shown = [];
  const source = await readFile(new URL("../frontend/src/main.js", import.meta.url), "utf8");
  runInNewContext(source.replace(/^import .*;\r?\n/gm, ""), {
    state,
    createAudio: () => ({}),
    createNotices: () => ({
      root: {},
      error: (text, options) => shown.push({ kind: "error", text, ...options }),
      info() {}, success: (text, options) => shown.push({ kind: "success", text, ...options }), dismiss() {},
    }),
    createSocketClient(options) { transport = options; return { connect() {}, send: () => true }; },
    multiplayerScreen: () => ({ root: { mount() {} }, update() {}, setOnline() {} }),
    sessionStorage: { getItem: () => null },
    window: { addEventListener() {} },
    document: { addEventListener() {}, getElementById() {} },
    setInterval() {}, clearTimeout() {}, setTimeout() {},
    performance: { now: () => 0 },
  });
  transport.onStatus("Connected");
  for (let i = 0; i < 3; i++) transport.onStatus("Connection lost");
  assert.deepEqual(shown.map((n) => n.kind + ":" + n.key), ["error:connection"], "retries do not repeat it");
  transport.onStatus("Connected");
  assert.deepEqual(shown.map((n) => n.kind), ["error", "success"]);
  transport.onStatus("Connected");
  assert.equal(shown.length, 2, "no news when nothing was lost");
});
