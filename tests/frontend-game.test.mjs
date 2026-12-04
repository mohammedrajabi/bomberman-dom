import test from "node:test";
import assert from "node:assert/strict";
import { createKeyboardController } from "../frontend/src/game/keyboard.js";
import { createTimeline } from "../frontend/src/game/interpolation.js";

function surface() {
  const target = new EventTarget();
  const page = new EventTarget();
  page.hidden = false;
  const sent = [];
  const controller = createKeyboardController((input) => sent.push(input), {
    target,
    page,
  });
  function emit(type, key = "", extras = {}) {
    const event = new Event(type, { cancelable: true });
    for (const [name, value] of Object.entries({ key, ...extras }))
      Object.defineProperty(event, name, { value });
    target.dispatchEvent(event);
    return event;
  }
  return { target, page, sent, controller, emit };
}

test("last pressed key wins, repeats do not spam, and release restores held direction", () => {
  const s = surface();
  assert.equal(s.emit("keydown", "w").defaultPrevented, true);
  s.emit("keydown", "w", { repeat: true });
  s.emit("keydown", "ArrowRight");
  s.emit("keyup", "ArrowRight");
  s.emit("keyup", "w");
  assert.deepEqual(s.sent, [
    { sequence: 1, direction: "up", moving: true },
    { sequence: 2, direction: "right", moving: true },
    { sequence: 3, direction: "up", moving: true },
    { sequence: 4, direction: "up", moving: false },
  ]);
  s.controller.destroy();
});

test("chat typing, blur, hidden pages, and cleanup cannot leave a stuck key", () => {
  const s = surface();
  assert.equal(
    s.emit("keydown", "ArrowUp", { target: { tagName: "INPUT" } })
      .defaultPrevented,
    false,
  );
  assert.equal(s.sent.length, 0);
  s.emit("keydown", "d");
  s.emit("focusin", "", { target: { tagName: "TEXTAREA" } });
  assert.equal(s.sent.at(-1).moving, false);
  s.emit("keydown", "a");
  s.emit("blur");
  assert.equal(s.sent.at(-1).moving, false);
  s.emit("keydown", "s");
  s.page.hidden = true;
  s.page.dispatchEvent(new Event("visibilitychange"));
  assert.equal(s.sent.at(-1).moving, false);
  s.controller.destroy();
  const length = s.sent.length;
  s.emit("keydown", "w");
  assert.equal(s.sent.length, length);
});

test("WASD aliases and Space reservation", () => {
  const s = surface();
  for (const [key, direction] of [
    ["W", "up"],
    ["a", "left"],
    ["s", "down"],
    ["d", "right"],
  ]) {
    s.emit("keydown", key);
    assert.equal(s.sent.at(-1).direction, direction);
    s.emit("keyup", key);
  }
  const count = s.sent.length;
  assert.equal(s.emit("keydown", " ").defaultPrevented, true);
  assert.equal(s.sent.length, count);
  s.controller.destroy();
});

test("respawn suspends intent while tracking held directions and releases", () => {
  const s = surface();
  s.emit("keydown", "w");
  s.controller.resetMovement(false);
  s.emit("keydown", "d");
  assert.equal(s.sent.length, 1);
  s.controller.resetMovement(true);
  assert.deepEqual(s.sent.at(-1), { sequence: 2, direction: "right", moving: true });
  s.controller.resetMovement(false);
  s.emit("keyup", "d");
  s.controller.resetMovement(true);
  assert.deepEqual(s.sent.at(-1), { sequence: 3, direction: "up", moving: true });
  s.controller.resetMovement(false);
  s.emit("keyup", "w");
  s.controller.resetMovement(true);
  assert.equal(s.sent.length, 3);
  s.emit("keydown", "a");
  s.controller.resetMovement(false);
  s.emit("blur");
  s.controller.resetMovement(true);
  assert.equal(s.sent.length, 4);
  s.controller.destroy();
});

function snapshot(tick, time, x) {
  return {
    matchId: "m",
    tick,
    serverTime: time,
    players: [{ id: "one", x, y: 1.5 }],
  };
}

test("snapshots interpolate by server time and never extrapolate through walls", () => {
  const timeline = createTimeline(100);
  timeline.reset(snapshot(0, 1000, 1.5), 0);
  timeline.push(snapshot(1, 1050, 1.65), 50);
  assert.ok(Math.abs(timeline.sample(125)[0].x - 1.575) < 1e-9);
  assert.equal(timeline.sample(99999)[0].x, 1.65);
  assert.equal(timeline.push(snapshot(1, 1050, 999), 55), false);
  assert.equal(
    timeline.push({ ...snapshot(2, 1100, 999), matchId: "old" }, 100),
    false,
  );
  assert.equal(timeline.sample(99999)[0].x, 1.65);
  timeline.reset(snapshot(50, 5000, 7.5), 200);
  assert.equal(timeline.sample(200)[0].x, 7.5);
});

test("remote players face their displacement while re-centering before a turn", () => {
  const timeline = createTimeline(0);
  const pose = (tick, time, x, y) => ({ ...snapshot(tick, time, x),
    players: [{ id: "one", x, y, moving: true, travelDirection: "right" }] });
  timeline.reset(pose(0, 1000, 3.74, 3.5), 0);
  timeline.push(pose(1, 1050, 3.5, 3.5), 50); // Retraces left to the lane center.
  timeline.push(pose(2, 1100, 3.5, 3.35), 100);
  assert.equal(timeline.sample(25)[0].strideDirection, "left");
  assert.equal(timeline.sample(75)[0].strideDirection, "up");
});

test("Space places one bomb per deliberate press and ignores chat/repeats/cleanup", () => {
  const target=new EventTarget(),page=new EventTarget();let bombs=0;
  const controller=createKeyboardController(()=>{}, {target,page,onBomb:()=>bombs++});
  function key(type,extras={}) {const event=new Event(type,{cancelable:true});for(const [name,value] of Object.entries({key:" ",...extras}))Object.defineProperty(event,name,{value});target.dispatchEvent(event);return event;}
  assert.equal(key("keydown").defaultPrevented,true);key("keydown",{repeat:true});key("keydown");assert.equal(bombs,1);
  key("keyup");key("keydown");assert.equal(bombs,2);key("keyup");
  assert.equal(key("keydown",{target:{tagName:"INPUT"}}).defaultPrevented,false);assert.equal(bombs,2);
  controller.destroy();key("keydown");assert.equal(bombs,2);
});

test("same-tick combat snapshots use monotonic state sequences", () => {
  const timeline=createTimeline();
  timeline.reset({...snapshot(4,1000,1.5),stateSequence:10},0);
  assert.equal(timeline.push({...snapshot(4,1000,1.5),stateSequence:11},10),true);
  assert.equal(timeline.push({...snapshot(4,1000,999),stateSequence:10},20),false);
  assert.equal(timeline.sample(500)[0].x,1.5);
});
