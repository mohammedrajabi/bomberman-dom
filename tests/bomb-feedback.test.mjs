import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";

test("expected bomb rejections stay silent while later attempts and unexpected errors still work", async () => {
  let transport, ui;
  const sent = [], feedbackChanges = [], inputRejections = [], chatErrors = [];
  // Run the real entry point with its browser dependencies stubbed.
  const source = await readFile(new URL("../frontend/src/main.js", import.meta.url), "utf8");
  runInNewContext(source.replace(/^import .*;\r?\n/gm, ""), {
    state,
    createAudio: () => ({}),
    createSocketClient(options) {
      transport = options;
      return { connect() {}, send(type, payload) { sent.push({ type, payload }); return true; } };
    },
    multiplayerScreen(options) {
      ui = options;
      options.feedback.subscribe(value => feedbackChanges.push(value));
      return {
        root: { mount() {} }, update() {},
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
  for (const code of ["bomb_capacity", "bomb_tile_occupied", "bomb_rate_limited", "respawning"]) {
    for (let i = 0; i < 3; i++) {
      assert.equal(ui.send("game.bomb", { matchId: "match", lives: 3 }), true);
      error(code);
    }
  }
  assert.deepEqual(feedbackChanges, []);
  assert.equal(ui.send("game.bomb", { matchId: "match", lives: 3 }), true);
  assert.equal(sent.length, 13);
  assert.equal(sent.at(-1).type, "game.bomb");
  error("invalid_bomb_tile");
  assert.equal(ui.feedback.get(), "invalid_bomb_tile message");
  error("unknown_error");
  assert.equal(ui.feedback.get(), "unknown_error message");
  error("invalid_input");
  assert.equal(inputRejections.length, 1);
  error("invalid_chat");
  assert.deepEqual(chatErrors, ["invalid_chat message"]);
});
