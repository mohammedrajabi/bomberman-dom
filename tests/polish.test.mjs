import assert from "node:assert/strict";
import test from "node:test";
import { createSocketClient } from "../frontend/src/net/websocket.js";
import { createAudio } from "../frontend/src/audio/audio.js";

function transport() {
  let time = 100,
    started = 0,
    token = "private";
  const timers = new Map(),
    sockets = [],
    status = [],
    messages = [],
    expired = [];
  function advance(ms) {
    const end = time + ms;
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].time - b[1].time)[0];
      if (!next || next[1].time > end) break;
      timers.delete(next[0]);
      time = next[1].time;
      next[1].fn();
    }
    time = end;
  }
  const client = createSocketClient({
    now: () => time,
    getToken: () => token,
    schedule: (fn, ms) => {
      const id = ++started;
      timers.set(id, { fn, time: time + ms });
      return id;
    },
    cancel: (id) => timers.delete(id),
    onStatus: (s) => status.push(s),
    onMessage: (m) => messages.push(m.type),
    onExpired: (s) => {
      expired.push(s);
      token = "";
    },
    open: () => {
      const socket = {
        readyState: 0,
        sent: [],
        send(raw) {
          this.sent.push(JSON.parse(raw));
        },
        close() {
          this.readyState = 3;
        },
        opened() {
          this.readyState = 1;
          this.onopen();
        },
        receive(type, payload = {}) {
          this.onmessage({ data: JSON.stringify({ type, payload }) });
        },
        drop(code = 1006) {
          this.onclose({ code });
        },
      };
      sockets.push(socket);
      return socket;
    },
  });
  client.connect();
  sockets[0].opened();
  sockets[0].receive("session.accepted", { playerId: "self", token });
  return { client, advance, sockets, timers, status, expired, messages };
}
test("retry backs off, coalesces recovery and disables input until authoritative acceptance", () => {
  const t = transport(),
    first = t.sockets[0];
  first.drop();
  assert.equal(t.client.send("game.input"), false);
  t.advance(499);
  assert.equal(t.sockets.length, 1);
  t.advance(1);
  t.client.recover();
  t.client.connect();
  assert.equal(t.sockets.length, 2);
  t.sockets[1].drop();
  t.advance(999);
  assert.equal(t.sockets.length, 2);
  t.advance(1);
  const next = t.sockets[2];
  next.opened();
  assert.deepEqual(next.sent, [
    { type: "session.resume", payload: { token: "private" } },
  ]);
  assert.equal(t.client.send("game.bomb"), false);
  next.receive("session.accepted", { playerId: "self", token: "private" });
  next.receive("game.started", { id: "ongoing" });
  assert.equal(t.status.at(-1), "Reconnected");
  assert.equal(t.client.send("game.input"), true);
  assert.equal(t.messages.at(-1), "game.started");
  assert.equal(t.timers.size, 0);
});
test("a hanging handshake expires at 30 seconds and stale callbacks cannot restore input", () => {
  const t = transport();
  t.sockets[0].drop();
  t.advance(500);
  const old = t.sockets[1].onopen;
  t.advance(29500);
  old();
  assert.equal(t.expired.length, 1);
  assert.equal(t.timers.size, 0);
  assert.equal(t.client.send("game.input"), false);
  const attempts = t.sockets.length;
  assert.ok(attempts > 2);
  t.client.recover();
  assert.equal(t.sockets.length, attempts);
});
test("server rejection watches the public lobby and superseded tabs do not compete", () => {
  const t = transport();
  t.sockets[0].drop();
  t.advance(500);
  t.sockets[1].opened();
  t.sockets[1].receive("session.rejected", {
    code: "invalid_session",
    message: "Expired",
  });
  assert.equal(t.status.at(-1), "Session expired");
  assert.equal(t.sockets[1].sent.at(-1).type, "lobby.watch");
  t.advance(60000);
  assert.equal(t.sockets.length, 2);
  const takeover = transport();
  takeover.sockets[0].drop(4001);
  takeover.advance(60000);
  assert.equal(takeover.sockets.length, 1);
  assert.equal(takeover.expired.length, 1);
});
test("deliberate disconnect cancels scheduled recovery", () => {
  const t = transport();
  t.sockets[0].drop();
  t.client.disconnect();
  t.advance(60000);
  t.client.recover();
  assert.equal(t.timers.size, 0);
  assert.equal(t.sockets.length, 1);
});

function audioFixture() {
  const sources = [],
    storage = new Map();
  const ctx = {
    state: "suspended",
    currentTime: 1,
    destination: {},
    async resume() {
      this.state = "running";
    },
    async close() {
      this.state = "closed";
    },
    createGain() {
      return { gain: {}, connect() {}, disconnect() {} };
    },
    createBuffer(_, size) {
      return { getChannelData: () => new Float32Array(size) };
    },
    createBufferSource() {
      const node = {
        start() {
          this.playing = true;
        },
        stop() {
          this.playing = false;
        },
        connect() {},
        disconnect() {},
      };
      sources.push(node);
      return node;
    },
  };
  const options = {
    storage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
    },
    contextFactory: () => ctx,
  };
  return { audio: createAudio(options), ctx, sources, options };
}
test("audio stays silent until unlocked and preferences persist with bounded volume", async () => {
  const t = audioFixture();
  t.audio.scene("menu");
  t.audio.play("select");
  assert.equal(t.sources.length, 0);
  t.audio.set({ muted: true, music: 4, effects: 0.25 });
  await t.audio.unlock();
  assert.equal(t.sources.length, 0);
  assert.deepEqual(createAudio(t.options).settings, {
    musicEnabled: true,
    effectsEnabled: true,
    muted: true,
    music: 1,
    effects: 0.25,
  });
  t.audio.set({ muted: false });
  assert.equal(t.sources.filter((s) => s.playing).length, 1);
  t.audio.destroy();
  assert.equal(t.ctx.state, "closed");
});
test("music and effects switches persist independently from their volumes", async () => {
  const t = audioFixture();
  t.audio.scene("match"); await t.audio.unlock();
  t.audio.set({musicEnabled:false,effectsEnabled:false});
  assert.equal(t.sources.filter(s => s.playing).length,0);
  t.audio.play("bomb.placed");
  assert.equal(t.sources.filter(s => s.playing).length,0);
  const restored=createAudio(t.options);
  assert.equal(restored.settings.musicEnabled,false);
  assert.equal(restored.settings.effectsEnabled,false);
  assert.equal(restored.settings.music,.28);
  assert.equal(restored.settings.effects,.45);
  t.audio.set({musicEnabled:true,effectsEnabled:true});
  t.audio.play("bomb.placed");
  assert.equal(t.sources.filter(s => s.playing).length,2);
  t.audio.destroy();
});

test("duplicate effects, screen changes, page hiding and cleanup across consecutive rounds", async () => {
  const t = audioFixture();
  await t.audio.unlock();
  for (let round = 0; round < 3; round++) {
    for (const scene of ["lobby", "match", "results"]) {
      t.audio.scene(scene);
      t.audio.scene(scene);
      t.audio.play("bomb.exploded");
      t.audio.play("bomb.exploded");
      assert.equal(t.sources.filter((s) => s.playing && s.loop).length, 1);
      assert.equal(t.sources.filter((s) => s.playing && !s.loop).length, 1);
    }
    t.audio.pause(true);
    assert.equal(t.sources.filter((s) => s.playing).length, 0);
    t.audio.pause(false);
  }
  t.audio.destroy();
  assert.equal(t.sources.filter((s) => s.playing).length, 0);
});
