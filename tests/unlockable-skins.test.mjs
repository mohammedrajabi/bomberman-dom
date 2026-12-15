import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { skins, unlockText, unlockedSkins, unlockSkin, isLocked, beatsHardRelay, recordMatch, crateProgress } from "../frontend/src/components/characters.js";

function memory(initial = {}) {
  const data = { ...initial };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); }, data };
}
const skin = (id) => skins.find((s) => s.id === id);
const match = (id, extra = {}) => ({
  matchId: id, mode: "ffa", winningSide: "", standings: [{ id: "me", stats: { blocksDestroyed: 0 } }, { id: "x" }], ...extra,
});
const crates = (id, count, extra) => match(id, { standings: [{ id: "me", stats: { blocksDestroyed: count } }], ...extra });
const hardWin = match("h1", { mode: "solo", difficulty: "hard", winningSide: "humans", standings: [{ id: "me", stats: { blocksDestroyed: 0 } }, { id: "m/ai", ai: true }] });

test("three skins are locked until earned, each with a one-line hint", () => {
  assert.deepEqual(skins.filter((s) => s.unlock).map((s) => [s.id, s.name]), [["lin", "Master Lin"], ["reboot", "Reboot"], ["jack", "Jack"]]);
  assert.equal(unlockText(skin("lin")), "Finish the tutorial to unlock Master Lin.");
  assert.equal(unlockText(skin("reboot")), "Defeat Relay [AI] in a Solo match on Hard difficulty to unlock Reboot.");
  assert.equal(skin("jack").unlock.target, 100);
  const storage = memory();
  for (const id of ["lin", "reboot", "jack"]) assert.equal(isLocked(skin(id), unlockedSkins(storage)), true, id);
  assert.equal(isLocked(skins[0], unlockedSkins(storage)), false, "standard skins are never locked");
  assert.equal(unlockSkin("lin", storage), true);
  assert.equal(unlockSkin("lin", storage), false, "unlocking twice reports nothing new");
  assert.equal(storage.data["bomberman.unlocks"], '["lin"]');
  assert.equal(unlockedSkins(memory({ "bomberman.unlocks": "{broken" })).size, 0, "bad storage is ignored");
});

test("only a Solo win on Hard against Relay unlocks Reboot", () => {
  assert.equal(beatsHardRelay(hardWin, "me"), true);
  assert.equal(beatsHardRelay({ ...hardWin, reason: "time" }, "me"), true, "winning on lives at time-out counts");
  assert.equal(beatsHardRelay({ ...hardWin, difficulty: "normal" }, "me"), false);
  assert.equal(beatsHardRelay({ ...hardWin, mode: "coop" }, "me"), false);
  assert.equal(beatsHardRelay({ ...hardWin, winningSide: "ai" }, "me"), false);
  assert.equal(beatsHardRelay({ ...hardWin, winningSide: "draw" }, "me"), false);
  assert.equal(beatsHardRelay(hardWin, "someone-else"), false);
  const storage = memory();
  assert.deepEqual(recordMatch({ ...hardWin, difficulty: "normal" }, "me", storage), []);
  assert.deepEqual(recordMatch(hardWin, "me", storage), ["reboot"]);
  assert.deepEqual(recordMatch({ ...hardWin, matchId: "h2" }, "me", storage), [], "already unlocked");
});

test("Jack unlocks at 100 crates added up across matches in any mode, each match counted once", () => {
  const storage = memory();
  assert.deepEqual(recordMatch(crates("a", 40, { mode: "ffa" }), "me", storage), []);
  assert.deepEqual(recordMatch(crates("a", 40, { mode: "ffa" }), "me", storage), [], "the same result seen again");
  assert.equal(crateProgress(storage).total, 40);
  assert.deepEqual(recordMatch(crates("b", 35, { mode: "solo", difficulty: "easy", winningSide: "ai" }), "me", storage), [], "losses count too");
  assert.equal(crateProgress(storage).total, 75);
  assert.deepEqual(recordMatch(crates("c", 25, { mode: "coop" }), "me", storage), ["jack"]);
  assert.equal(crateProgress(storage).total, 100);
  assert.deepEqual(recordMatch(crates("d", 9), "someone-else", storage), [], "only your own crates count");
  assert.equal(crateProgress(storage).total, 100);
});

function element() {
  const node = { attrs: {}, content: "", kids: [] };
  const b = { node };
  b.attr = (k, v) => { node.attrs[k] = v; return b; };
  b.removeAttr = (k) => { delete node.attrs[k]; return b; };
  b.text = (v) => { node.content = String(v); return b; };
  b.child = (kid) => { node.kids.push(kid); return b; };
  b.children = (...kids) => { node.kids.push(...kids); return b; };
  b.on = (name, fn) => { if (name === "click") node.click = fn; return b; };
  b.class = () => b;
  return b;
}

async function picker(storage) {
  const source = await readFile(new URL("../frontend/src/components/characters.js", import.meta.url), "utf8");
  const context = { element, storage, JSON, Number, Math };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace(/export /g, "") +
    "\nglobalThis.chosen = []; globalThis.p = skinPicker((id) => chosen.push(id), { storage });", context);
  const cards = context.p.root.node.kids;
  const card = (id) => cards.find((c) => c.node.attrs["data-skin"] === id);
  return { api: context.p, chosen: context.chosen, card, status: (id) => card(id).node.kids[2].node.content };
}

test("a locked card explains how to earn it and cannot be picked", async () => {
  const storage = memory();
  const { api, chosen, card, status } = await picker(storage);
  const lin = card("lin");
  assert.equal(lin.node.attrs["data-locked"], true);
  assert.equal(lin.node.attrs["aria-disabled"], true);
  assert.equal(lin.node.attrs["aria-describedby"], "skin-lock-lin");
  const note = lin.node.kids.at(-1);
  assert.equal(note.node.attrs.hidden, false);
  assert.equal(note.node.content, "Finish the tutorial to unlock Master Lin.", "the hint is one sentence");
  assert.deepEqual(note.node.kids, []);
  assert.equal(status("lin"), "Locked");
  lin.node.click();
  assert.deepEqual([...chosen], [], "clicking a locked card selects nothing");
  api.select("lin");
  assert.equal(api.get(), "red", "a saved locked skin falls back to red");

  unlockSkin("lin", storage);
  api.refreshUnlocks();
  assert.equal(lin.node.attrs["data-locked"], false);
  assert.equal(note.node.attrs.hidden, true);
  lin.node.click();
  assert.deepEqual([...chosen], ["lin"]);
  assert.equal(status("lin"), "Selected");
  // Like every skin, another player's Master Lin is occupied for you.
  api.update([{ id: "other", nickname: "Sage", skinId: "lin" }], "me");
  assert.equal(api.get(), "red", "moved off a skin another player holds");
  assert.equal(status("lin"), "Occupied");
});

test("Jack's card shows crate progress while locked", async () => {
  const storage = memory();
  recordMatch(crates("a", 37), "me", storage);
  const { api, card, status } = await picker(storage);
  const progress = card("jack").node.kids[3];
  assert.equal(status("jack"), "Locked · 37 / 100");
  assert.equal(progress.node.attrs.hidden, false);
  assert.equal(progress.node.kids[0].node.attrs.style, "transform: scaleX(0.37)");
  assert.equal(card("jack").node.kids.at(-1).node.content,
    "Destroy 100 crates in any mode, added up across matches, to unlock Jack. 37 / 100 so far.", "the hint includes progress");
  recordMatch(crates("b", 80), "me", storage);
  api.refreshUnlocks();
  assert.equal(status("jack"), "Available");
  assert.equal(progress.node.attrs.hidden, true);
});

test("a refused card is marked and shaken until another one is picked", async () => {
  const { api, card } = await picker(memory());
  card("blue").node.click();
  api.flag("blue");
  assert.equal(card("blue").node.attrs["data-error"], true);
  assert.equal(card("blue").node.attrs["data-shake"], true);
  card("green").node.click();
  assert.equal(card("blue").node.attrs["data-error"], false, "picking another card clears the mark");
});
