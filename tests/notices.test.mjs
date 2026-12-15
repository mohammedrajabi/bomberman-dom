import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";

// A minimal stand-in for the framework's element builder.
function element(tag) {
  const handlers = {};
  const node = {
    tag, attrs: {}, children: [], value: "", open: false, popover: false, focused: false,
    showPopover() { this.popover = true; },
    hidePopover() { this.popover = false; },
    matches(selector) { return selector === ":popover-open" && this.popover; },
    showModal() { this.open = true; },
    close() { if (!this.open) return; this.open = false; handlers.close?.(); },
    offsetWidth: 0,
  };
  return {
    node, handlers,
    class(value) { node.class = value; return this; },
    attr(key, value) { node.attrs[key] = value; return this; },
    removeAttr(key) { delete node.attrs[key]; return this; },
    text(value) { node.value = value; return this; },
    child(value) { node.children.push(value); value.parent = this; return this; },
    children(...values) { values.forEach((value) => this.child(value)); return this; },
    clear() { node.children = []; return this; },
    remove() { this.parent.node.children.splice(this.parent.node.children.indexOf(this), 1); },
    on(type, fn) { handlers[type] = fn; return this; },
    focus() { node.focused = true; },
  };
}

async function load(file, context, expose) {
  const source = await readFile(new URL(`../frontend/src/components/${file}`, import.meta.url), "utf8");
  runInNewContext(source.replace(/^import [\s\S]*?;\r?\n/gm, "").replaceAll("export ", "") + `\nglobalThis.out=${expose};`, context);
  return context.out;
}

function clock() {
  let now = 0, next = 0;
  const tasks = new Map();
  return {
    tasks,
    setTimeout(fn, ms) { tasks.set(++next, { fn, at: now + ms }); return next; },
    clearTimeout(id) { tasks.delete(id); },
    advance(time) {
      for (;;) {
        const due = [...tasks].filter(([, t]) => t.at <= time).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        tasks.delete(due[0]); now = due[1].at; due[1].fn();
      }
      now = time;
    },
  };
}

test("errors stay until closed, other notices leave on their own", async () => {
  const time = clock();
  const notices = await load("notices.js", { element, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout }, "createNotices()");
  const cards = () => notices.root.node.children;
  notices.error("Lobby full.", { key: "session" });
  notices.success("You are connected again.", { key: "connection" });
  assert.deepEqual([...notices.current.map((n) => n.kind)], ["error", "success"]);
  assert.equal(cards()[0].node.attrs.role, "alert", "errors interrupt screen readers");
  assert.equal(cards()[1].node.attrs.role, "status");
  assert.equal(notices.root.node.popover, true, "shown in the top layer");
  time.advance(6000);
  assert.deepEqual([...notices.current.map((n) => n.text)], ["Lobby full."], "errors are sticky");
  // The close button removes an error after its exit animation.
  const close = cards()[0].node.children[2].node;
  notices.root.handlers.click({ target: { closest: () => close } });
  assert.equal(cards()[0].node.attrs["data-leaving"], true);
  time.advance(7000);
  assert.equal(cards().length, 0);
  assert.equal(notices.root.node.popover, false, "an empty stack leaves the top layer");
});

test("a key replaces its older notice and the stack keeps three", async () => {
  const time = clock();
  const context = { element, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, played: [] };
  const notices = await load("notices.js", context, "createNotices({ sound: (name) => globalThis.played.push(name) })");
  notices.error("Connection lost.", { key: "connection" });
  notices.error("Connection lost.", { key: "connection" });
  assert.equal(notices.current.length, 1);
  notices.dismiss("connection");
  time.advance(500);
  for (const text of ["a", "b", "c", "d"]) notices.info(text);
  assert.deepEqual([...notices.current.map((n) => n.text)], ["b", "c", "d"]);
  assert.deepEqual([...new Set(context.played)], ["notice.error", "notice.info"]);
  notices.clear();
  assert.equal(notices.current.length, 0);
  assert.equal(notices.root.node.children.length, 0);
});

test("unlocked characters get a celebration card, one after another", async () => {
  const skins = [
    { id: "red", name: "Ember", role: "The spark" },
    { id: "lin", name: "Master Lin", role: "Bomb sage", unlock: {} },
    { id: "jack", name: "Jack", role: "Cuts through anything", unlock: {} },
  ];
  const revealed = [];
  const context = { element, skins, revealed, character: (id) => element("img").attr("data-skin", id) };
  const celebration = await load("unlock-celebration.js", context, "unlockCelebration({ onReveal: (id) => globalThis.revealed.push(id) })");
  const dialog = celebration.root;
  celebration.show(["lin", "unknown", "jack"]);
  assert.equal(dialog.node.open, true);
  assert.equal(dialog.node.attrs["data-skin"], "lin");
  const card = dialog.node.children[2];
  const [eyebrow, art, name, role, hint, ok] = card.node.children;
  assert.equal(eyebrow.node.value, "NEW CHARACTER UNLOCKED");
  assert.equal(art.node.children[0].node.attrs["data-skin"], "lin");
  assert.equal(name.node.value, "Master Lin");
  assert.equal(role.node.value, "Bomb sage");
  assert.equal(hint.node.value, "Pick Master Lin in your character picker.");
  assert.equal(ok.node.focused, true);
  ok.handlers.click();
  assert.equal(dialog.node.open, true, "the next unlock follows");
  assert.equal(name.node.value, "Jack");
  dialog.node.close();
  assert.equal(dialog.node.open, false);
  assert.deepEqual(revealed, ["lin", "jack"]);
});

test("server refusals land on the nickname field or the refused skin card", async () => {
  const flagged = [];
  const picker = { root: element("div"), get: () => "blue", flag: (id) => flagged.push(id), clearFlag: () => flagged.push(""), select() {}, refreshUnlocks() {}, update() {} };
  const context = { element, skinPicker: () => picker, localStorage: { getItem: () => null, setItem() {} } };
  const form = await load("profile.js", context, "profileForm({ onSubmit() {} })");
  const [, nickname, hint, , , skinError] = form.root.node.children;
  assert.equal(form.reject("nickname_taken", "That nickname is already reserved."), true);
  assert.equal(nickname.node.attrs["aria-invalid"], true);
  assert.equal(hint.node.value, "That nickname is taken. Try another one.");
  assert.equal(nickname.node.focused, true);
  assert.equal(form.reject("skin_taken", "That skin is already reserved."), true);
  assert.deepEqual(flagged, ["blue"]);
  assert.equal(skinError.node.value, "Someone already picked this character. Choose another one.");
  assert.equal(form.reject("lobby_full", "Lobby full."), false, "other refusals become notices");
  form.clearErrors();
  assert.equal(skinError.node.value, "");
  assert.deepEqual(flagged, ["blue", ""]);
});
