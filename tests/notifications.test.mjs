import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

test("notifications stack repeated pickups, use confirmed stats, expire independently and clear timers", async () => {
  function element() {
    const node = { attrs: {}, children: [], value: "" };
    const builder = {
      node,
      class(value) { node.class = value; return this; },
      attr(key, value) { node.attrs[key] = value; return this; },
      text(value) { node.value = value; return this; },
      child(value) { node.children.push(value); value.parent = this; return this; },
      children(...values) { values.forEach(value => this.child(value)); return this; },
      clear() { node.children = []; return this; },
      remove() { this.parent.node.children.splice(this.parent.node.children.indexOf(this), 1); },
    };
    return builder;
  }
  let now = 0, next = 0;
  const tasks = new Map();
  function advance(time) {
    while (true) {
      const due = [...tasks].filter(([, t]) => t.at <= time).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      tasks.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = time;
  }
  const source = await readFile(new URL("../frontend/src/components/powerup-notifications.js", import.meta.url), "utf8");
  const ctx = { element, setTimeout(fn, ms) { tasks.set(++next, { fn, at: now + ms }); return next; },
    clearTimeout(id) { tasks.delete(id); } };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replaceAll("export ", "") +
    "\nglobalThis.notices=powerupNotifications();", ctx);
  const notices = ctx.notices;
  const list = notices.root.node.children[1];
  notices.add({ type: "bomb", bombCapacity: 5 }, 5);
  advance(1000);
  notices.add({ type: "bomb", bombCapacity: 5 }, 5);
  const cards = () => list.node.children.map(slot => slot.node.children[0]);
  assert.equal(cards().length, 2);
  assert.equal(cards()[0].node.children[1].node.children[1].node.value, "Carry up to 5 bombs at once.");
  assert.equal(cards()[0].node.children[2].node.class, "powerup-notification-progress");
  advance(5000);
  assert.equal(cards()[0].node.attrs["data-leaving"], true);
  assert.equal(cards()[1].node.attrs["data-leaving"], undefined);
  advance(5200);
  assert.equal(cards().length, 1);
  assert.equal(list.node.children[0].node.attrs.style, "--slot:0");
  advance(6000);
  assert.equal(cards()[0].node.attrs["data-leaving"], true);
  notices.clear(); // Also cancel an exit already in progress.
  assert.equal(tasks.size, 0);
  advance(10000);
  assert.equal(cards().length, 0);
  for (const type of ["flame", "speed", "bomb-push", "bomb-pass", "block-pass", "detonator", "extra-life"])
    notices.add({ type, flameRange: 6, speed: 4.5, lives: 4 }, 5);
  assert.equal(cards().length, 7);
  assert.equal(cards().at(-1).node.children[1].node.children[1].node.value, "4 lives remaining (maximum 5).");
  notices.add({ type: "unknown" }, 5);
  assert.equal(cards().length, 7);
  notices.clear();
  assert.equal(tasks.size, 0);
});
