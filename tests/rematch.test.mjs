import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { state } from "../frontend/framework/state.js";

test("results synchronize the player lineup and votes, allow withdrawal and exit, and count down without starting locally", async () => {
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
      child.node.parent = node;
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
    builder.remove = () => {
      const parent = node.parent;
      if (parent) parent.nodes.splice(parent.nodes.indexOf(node), 1);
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
  assert.equal(nodes.find((n) => n.tag === "h1").content, "Draw!");
  assert.ok(timer.content.includes("19s"));
  const roster = ["self", "blue", "green", "yellow"].map((id, i) => ({
    id,
    nickname: ["Ember", "Cobalt", "Moss", "Volt"][i],
    skinId: ["red", "blue", "green", "yellow"][i],
  }));
  const show = (ready, players = roster) =>
    screen.update(result, "self", ready, players.length, true, 21000, players);
  const cards = () =>
    descendants(screen.root.node).filter(
      (node) => node.attrs.role === "listitem" && "data-player-id" in node.attrs,
    );
  show([]);
  const original = cards();
  assert.equal(original.length, 4);
  assert.equal(original[0].attrs["data-self"], true);
  assert.ok(descendants(original[0]).some((node) => node.content === "You"));
  assert.ok(
    descendants(original[0]).some(
      (node) => node.attrs["aria-label"] === "Match winner",
    ),
  );
  assert.ok(original.every((node) => node.attrs["data-ready"] === false));
  show(["self", "blue"]);
  assert.equal(cards()[0], original[0]);
  assert.equal(cards()[1], original[1]);
  assert.equal(original[0].attrs["data-ready"], true);
  assert.ok(
    descendants(original[0]).some((node) => node.content === "✓ Ready"),
  );
  show(["blue"]);
  assert.equal(original[0].attrs["data-ready"], false);
  assert.ok(
    descendants(original[0]).some((node) => node.content === "Not Ready"),
  );
  show(["blue"], roster.slice(0, 2));
  assert.equal(cards().length, 2);
  assert.equal(cards()[0], original[0]);
  assert.equal(cards()[1], original[1]);
  show(["blue"], roster.slice(0, 2));
  assert.equal(cards().length, 2);
  // Solo is one human against the AI, so it reads as a personal result; only
  // Co-Op is a team result.
  const title = () => descendants(screen.root.node).find((n) => n.tag === "h1").content;
  for (const [mode, winningSide, expected] of [
    ["solo", "humans", "You win!"], ["solo", "ai", "You lose"],
    ["coop", "humans", "Team wins!"], ["coop", "ai", "AI wins"],
  ]) {
    screen.update({ ...result, matchId: mode + winningSide, mode, difficulty: "normal", winningSide,
      winnerId: winningSide === "humans" ? "self" : "self/ai" }, "self", [], 1, true, 0);
    assert.equal(title(), expected, `${mode} ${winningSide}`);
  }
  // Time up: survivors tied on lives make a draw, labelled as time running out.
  screen.update({ ...result, matchId: "time", mode: "ffa", draw: true, winnerId: "", reason: "time" }, "self", [], 2, true, 0);
  assert.equal(title(), "Draw!");
  const all = descendants(screen.root.node).map((n) => n.content);
  assert.ok(all.includes("TIME UP"));
  assert.ok(all.some((text) => text.startsWith("Time ran out")));
  // AI modes compare lives at time up too.
  for (const [winningSide, expected, line] of [["humans", "You win!", "More lives"], ["ai", "You lose", "Fewer lives"]]) {
    screen.update({ ...result, matchId: "time" + winningSide, mode: "solo", difficulty: "hard", winningSide, reason: "time",
      winnerId: winningSide === "humans" ? "self" : "self/ai" }, "self", [], 1, true, 0);
    assert.equal(title(), expected);
    const text = descendants(screen.root.node).map((n) => n.content);
    assert.ok(text.includes("TIME UP · SOLO · HARD"));
    assert.ok(text.some((t) => t?.startsWith(`${line} than the AI when time ran out`)), winningSide);
  }
});
