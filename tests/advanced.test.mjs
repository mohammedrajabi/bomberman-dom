import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createKeyboardController } from "../frontend/src/game/keyboard.js";
import { defaultBindings } from "../frontend/src/game/preferences.js";

test("Detonator fires once per deliberate press, respects typing, blocking and cleanup", () => {
  const target = new EventTarget(),
    page = new EventTarget();
  let detonations = 0;
  const bindings = structuredClone(defaultBindings);
  const keyboard = createKeyboardController(() => {}, {
    target,
    page,
    getBindings: () => bindings,
    onDetonate: () => detonations++,
  });
  function emit(type, key, extras = {}) {
    const e = new Event(type, { cancelable: true });
    for (const [name, value] of Object.entries({ key, ...extras }))
      Object.defineProperty(e, name, { value });
    target.dispatchEvent(e);
    return e;
  }
  emit("keydown", "e");
  emit("keydown", "e", { repeat: true });
  assert.equal(detonations, 1);
  emit("keyup", "e");
  emit("keydown", "e", { target: { tagName: "INPUT" } });
  assert.equal(detonations, 1);
  keyboard.setBlocked(true);
  emit("keydown", "e");
  assert.equal(detonations, 1);
  keyboard.setBlocked(false);
  bindings.detonate = ["r"];
  emit("keydown", "e");
  assert.equal(detonations, 1);
  emit("keydown", "r");
  assert.equal(detonations, 2);
  emit("blur", "");
  emit("keydown", "r", { repeat: true });
  assert.equal(detonations, 2);
  emit("keydown", "r");
  assert.equal(detonations, 3);
  keyboard.destroy();
  emit("keyup", "r");
  emit("keydown", "r");
  assert.equal(detonations, 3);
});
test("advanced ability icons and item styles are available", async () => {
  const css = await readFile(
    new URL("../frontend/css/combat.css", import.meta.url),
    "utf8",
  );
  for (const kind of [
    "bomb-push",
    "bomb-pass",
    "block-pass",
    "detonator",
    "extra-life",
  ]) {
    assert.ok(css.includes('data-kind="' + kind + '"'));
    const svg = await readFile(
      new URL(
        "../frontend/assets/sprites/up-" + kind + ".svg",
        import.meta.url,
      ),
      "utf8",
    );
    assert.ok(svg.includes('viewBox="0 0 16 16"'));
    assert.ok(svg.includes('shape-rendering="crispEdges"'));
  }
});
