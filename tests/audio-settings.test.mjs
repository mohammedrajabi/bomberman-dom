import assert from "node:assert/strict";
import test from "node:test";
import { gameSettings } from "../frontend/src/components/game-settings.js";
import { createGamePreferences } from "../frontend/src/game/preferences.js";

// Just enough DOM for the settings panel to be built and its inputs driven.
const created = [];
function fakeNode(tag) {
  const attributes = new Map();
  const node = {
    localName: tag, children: [], textContent: "", value: "", checked: false, open: false,
    onclick: null, onchange: null, oninput: null, onkeydown: null, oncancel: null, onclose: null,
    classList: { add() {}, remove() {}, toggle() {} },
    get type() { return attributes.get("type") ?? ""; },
    get disabled() { return attributes.has("disabled"); },
    setAttribute: (name, value) => attributes.set(name, value),
    removeAttribute: (name) => attributes.delete(name),
    appendChild(child) { node.children.push(child); child.parentNode = node; },
    focus() {}, showModal() { node.open = true; }, close() { node.open = false; },
  };
  created.push(node);
  return node;
}
globalThis.document = { createElement: fakeNode };

function build(saved) {
  created.length = 0;
  const audio = {
    settings: { muted: false, effects: 0.7, music: 0.4, effectsEnabled: true, musicEnabled: true, ...saved },
    set(patch) { Object.assign(this.settings, patch); },
  };
  const preferences = createGamePreferences({ getItem: () => null, setItem() {} });
  const ui = gameSettings({ preferences, audio, onOpen() {}, onClose() {}, onChange() {} });
  // Audio inputs are built in order: Mute all, then each toggle and its volume.
  const [master, effects, effectsVolume, music, musicVolume] = created.filter((node) => node.localName === "input");
  const toggle = (input, checked) => { input.checked = checked; input.onchange({ target: input }); };
  return { ui, audio, master, others: [effects, effectsVolume, music, musicVolume], toggle };
}

test("Mute all disables the other audio controls and keeps their saved values", () => {
  const { audio, master, others, toggle } = build();
  assert.deepEqual(others.map((input) => input.type), ["checkbox", "range", "checkbox", "range"]);
  assert.ok(others.every((input) => !input.disabled));
  toggle(master, true);
  assert.equal(audio.settings.muted, true);
  assert.ok(others.every((input) => input.disabled));
  assert.equal(audio.settings.effectsEnabled, true);
  assert.equal(audio.settings.music, 0.4);
  toggle(master, false);
  assert.ok(others.every((input) => !input.disabled));
});

test("a saved mute starts locked and reopening follows changes made elsewhere", () => {
  const { ui, audio, others } = build({ muted: true });
  assert.ok(others.every((input) => input.disabled));
  audio.set({ muted: false });
  ui.trigger.node.onclick({});
  assert.ok(others.every((input) => !input.disabled));
});
