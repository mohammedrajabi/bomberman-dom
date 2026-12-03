import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";

test("results render server votes, allow withdrawal and exit, and count down without starting a match locally", async () => {
  function element(tag) {
    const node = { tag, attrs: {}, nodes: [], events: {}, content: "" };
    const builder = { node };
    builder.class = () => builder;
    builder.attr = (key, value) => {
      node.attrs[key] = value;
      return builder;
    };
    builder.text = (value) => {
      node.content = String(value);
      return builder;
    };
    builder.child = (child) => {
      node.nodes.push(child.node);
      return builder;
    };
    builder.children = (...items) => {
      items.forEach(builder.child);
      return builder;
    };
    builder.clear = () => {
      node.nodes = [];
      return builder;
    };
    builder.on = (event, fn) => {
      node.events[event] = fn;
      return builder;
    };
    builder.bindText = (value) => {
      node.content = value.get();
      value.subscribe((text) => (node.content = text));
      return builder;
    };
    return builder;
  }
  const source = await readFile(
    new URL("../frontend/src/screens/results.js", import.meta.url),
    "utf8",
  );
  const context = { element, state, character: () => element("img") };
  runInNewContext(
    source
      .replace(/^import .*;\r?\n/gm, "")
      .replace("export function", "function"),
    context,
  );
  const sent = [];
  let exited = 0;
  const screen = context.resultsScreen(
    (type, payload) => sent.push({ type, ...payload }),
    () => exited++,
  );
  function descendants(node) {
    return [node, ...node.nodes.flatMap(descendants)];
  }
  const nodes = descendants(screen.root.node);
  const play = nodes.find(
    (n) => n.tag === "button" && n.content === "Play Again",
  );
  const exit = nodes.find((n) => n.tag === "button" && n.content === "Exit");
  const timer = nodes.find((n) => n.attrs.role === "timer");
  const note = nodes.find((n) => n.attrs.role === "status");
  const result = {
    matchId: "match",
    winnerId: "self",
    draw: false,
    standings: [
      {
        id: "self",
        nickname: "Ember",
        skinId: "red",
        rank: 1,
        lives: 2,
        stats: { eliminations: 1, blocksDestroyed: 4, bombsPlaced: 5 },
      },
    ],
  };
  screen.update(result, "self", [], 4, true, 21000);
  screen.refreshTime(1000);
  assert.ok(timer.content.includes("20s"));
  assert.ok(note.content.includes("0 / 4"));
  assert.equal(play.attrs.disabled, false);
  play.events.click();
  assert.equal(sent[0].type, "game.rematch_vote");
  assert.equal(sent[0].playAgain, true);
  assert.equal(play.attrs["aria-pressed"], false); // Await the server's vote.
  screen.update(result, "self", ["self", "other"], 4, true, 21000);
  screen.refreshTime(2000);
  assert.equal(play.attrs["aria-pressed"], true);
  assert.ok(note.content.includes("2 / 4"));
  play.events.click();
  assert.equal(sent[1].playAgain, false);
  screen.refreshTime(21000);
  assert.equal(play.attrs.disabled, true);
  assert.equal(timer.content, "Waiting for server…");
  assert.equal(sent.length, 2);
  screen.update(result, "self", ["self"], 4, false, 21000);
  screen.refreshTime(3000);
  assert.equal(play.attrs.disabled, true);
  exit.events.click();
  assert.equal(exited, 1);
  screen.update(
    { ...result, matchId: "next", draw: true, winnerId: "" },
    "self",
    [],
    2,
    true,
    41000,
  );
  screen.refreshTime(22000);
  assert.equal(play.attrs["aria-pressed"], false);
  assert.equal(nodes.find((n) => n.tag === "h1").content, "DRAW");
  assert.ok(timer.content.includes("19s"));
});
