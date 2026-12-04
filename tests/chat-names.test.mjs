import assert from "node:assert/strict";
import test from "node:test";
import "./fake-dom.mjs";
import { chatPanel } from "../frontend/src/components/chat.js";

const message = (id, playerId, nickname) => ({ id, playerId, nickname, text: "hi", timestamp: 0 });
// Each chat row is article > [meta > [name > [crown, nickname], time], text].
const name = (chat, index) => chat.root.node.children[1].children[index].children[0].children[0];
const crowned = (chat, index) => !name(chat, index).children[0].hidden;

test("chat names use each sender's skin color and only the leader wears the crown", () => {
  const chat = chatPanel(() => {});
  chat.players([{ id: "a", skinId: "red" }, { id: "b", skinId: "blue" }], "a");
  chat.history([message("1", "a", "Ana"), message("2", "b", "Ben")]);
  chat.append(message("3", "b", "Ben"));
  assert.deepEqual([0, 1, 2].map((i) => name(chat, i).getAttribute("data-skin")), ["red", "blue", "blue"]);
  assert.deepEqual([0, 1, 2].map((i) => crowned(chat, i)), [true, false, false]);
  assert.equal(name(chat, 0).textContent, "♛Ana");

  // The crown follows leadership; a sender who left keeps their last color.
  chat.players([{ id: "b", skinId: "pink" }], "b");
  assert.deepEqual([0, 1, 2].map((i) => crowned(chat, i)), [false, true, true]);
  assert.deepEqual([0, 1, 2].map((i) => name(chat, i).getAttribute("data-skin")), ["red", "pink", "pink"]);
});
