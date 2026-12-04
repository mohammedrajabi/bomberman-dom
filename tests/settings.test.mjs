import test from "node:test";
import assert from "node:assert/strict";
import {
  createGamePreferences,
  defaultBindings,
  bindingKey,
} from "../frontend/src/game/preferences.js";
import { createKeyboardController } from "../frontend/src/game/keyboard.js";

function storage(initial) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_, text) => {
      value = text;
    },
  };
}
test("bindings and FPS persist, conflicts and reserved keys are rejected, reset restores aliases", () => {
  const disk = storage(null),
    settings = createGamePreferences(disk);
  assert.deepEqual(settings.bindings, defaultBindings);
  assert.equal(settings.showFPS, true);
  assert.equal(settings.bind("up", 0, "i"), "");
  assert.notEqual(settings.bind("bomb", 0, "i"), "");
  assert.notEqual(settings.bind("bomb", 0, "escape"), "");
  assert.notEqual(settings.bind("up", 1, "i"), "");
  assert.equal(settings.bind("bomb", 0, "b"), "");
  settings.setFPS(true);
  const restored = createGamePreferences(disk);
  assert.equal(restored.bindings.up[0], "i");
  assert.equal(restored.bindings.bomb[0], "b");
  assert.equal(restored.showFPS, true);
  restored.reset();
  assert.deepEqual(restored.bindings, defaultBindings);
  assert.equal(restored.showFPS, true);
  assert.equal(bindingKey({ key: "I", ctrlKey: true }), undefined);
});
test("corrupt or unavailable storage restores usable defaults", () => {
  for (const disk of [
    storage("{"),
    storage(JSON.stringify({ bindings: { up: ["w", "w"] } })),
    {
      getItem() {
        throw Error();
      },
      setItem() {
        throw Error();
      },
    },
  ]) {
    const settings = createGamePreferences(disk);
    assert.deepEqual(settings.bindings, defaultBindings);
    assert.equal(settings.bind("up", 0, "i"), "");
    settings.setFPS(true);
  }
});

test("saved FPS choices override the new default, including old settings records", () => {
  for (const choice of [true, false]) {
    const settings = createGamePreferences(
      storage(JSON.stringify({ showFPS: choice })),
    );
    assert.equal(settings.showFPS, choice);
  }
  assert.equal(
    createGamePreferences(
      storage(JSON.stringify({ bindings: defaultBindings })),
    ).showFPS,
    true,
  );
});

test("legacy bindings keep custom controls when adding a conflict-free Detonator key", () => {
  const old={up:["e","arrowup"],down:["s","arrowdown"],left:["a","arrowleft"],right:["d","arrowright"],bomb:[" "]};
  const settings=createGamePreferences(storage(JSON.stringify({bindings:old,showFPS:false})));
  assert.deepEqual(settings.bindings.up,old.up);
  assert.equal(settings.bindings.detonate[0],"r");
  assert.equal(settings.showFPS,false);
});
test("settings release movement, block gameplay, apply bindings immediately and keep sequence order", () => {
  const target = new EventTarget(),
    page = new EventTarget(),
    sent = [];
  const settings = createGamePreferences(storage(null));
  let bombs = 0;
  const controller = createKeyboardController((input) => sent.push(input), {
    target,
    page,
    getBindings: () => settings.bindings,
    onBomb: () => bombs++,
  });
  const emit = (type, key, extras = {}) => {
    const event = new Event(type, { cancelable: true });
    Object.assign(event, { key, ...extras });
    target.dispatchEvent(event);
  };
  emit("keydown", "w");
  controller.setBlocked(true);
  assert.equal(sent.at(-1).moving, false);
  emit("keydown", "d");
  emit("keydown", " ");
  controller.resetMovement(true); // Respawn while the modal is open.
  assert.equal(sent.length, 2);
  assert.equal(bombs, 0);
  settings.bind("up", 0, "i");
  settings.bind("bomb", 0, "b");
  controller.setBlocked(false);
  emit("keydown", "w");
  assert.equal(sent.length, 2);
  emit("keydown", "i");
  assert.equal(sent.at(-1).direction, "up");
  assert.equal(sent.at(-1).sequence, 3);
  emit("keydown", "b");
  emit("keydown", "b", { repeat: true });
  assert.equal(bombs, 1);
  emit("blur", "");
  assert.equal(sent.at(-1).moving, false);
  controller.destroy();
  emit("keydown", "i");
  assert.equal(sent.length, 4);
});
