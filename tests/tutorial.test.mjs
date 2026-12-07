import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import { voiceUrl } from "../frontend/src/audio/audio.js";

function element() {
  const node = { attrs: {}, content: "", kids: [] };
  const builder = { node };
  builder.attr = (k, v) => { node.attrs[k] = v; return builder; };
  builder.text = (v) => { node.content = String(v); return builder; };
  builder.clear = () => { node.kids = []; return builder; };
  builder.child = (kid) => { node.kids.push(kid); return builder; };
  builder.children = (...kids) => { node.kids.push(...kids); return builder; };
  builder.on = (name, fn) => { node.click = fn; return builder; };
  builder.class = () => builder;
  return builder;
}

async function loadGuide() {
  const source = await readFile(new URL("../frontend/src/components/tutorial-guide.js", import.meta.url), "utf8");
  const context = { element, setTimeout, clearTimeout };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace(/export /g, "") +
    "\nglobalThis.api = { mentor, tutorialGuide, tutorialScript, tutorialPowerups, tutorialPraise, tutorialClips, sceneStep };", context);
  return context.api;
}

async function serverSteps() {
  const go = await readFile(new URL("../backend/internal/tutorial/tutorial.go", import.meta.url), "utf8");
  return [...go.matchAll(/\{ID: "([a-z-]+)", Stage: "[a-z]+", Wait: "([a-z]+)"/g)].map(([, id, wait]) => ({ id, wait }));
}

test("Master Lin has lines for every server step and power-up, each with a mentor clip", async () => {
  const { tutorialScript, tutorialPowerups, tutorialPraise, tutorialClips } = await loadGuide();
  const steps = await serverSteps();
  assert.equal(steps.length, 10, "parsed the server's step list");
  assert.deepEqual(steps.map((s) => s.id).sort(), Object.keys(tutorialScript).sort());
  assert.ok(tutorialScript.welcome.pages.length >= 2, "the mentor introduces himself before the lessons");
  assert.match(tutorialScript.welcome.pages[0].text, /I am Master Lin/);
  const items = (await readFile(new URL("../backend/internal/game/tutorial.go", import.meta.url), "utf8"))
    .match(/'1': "bomb"[^}]+/)[0].match(/"([a-z-]+)"/g).map((name) => name.slice(1, -1));
  assert.equal(items.length, 8);
  assert.deepEqual(items.sort(), Object.keys(tutorialPowerups).sort());
  const lines = JSON.parse(await readFile(new URL("../tools/voice/lines.json", import.meta.url), "utf8"));
  assert.equal(new Set(tutorialClips).size, tutorialClips.length, "clips must not share names");
  const pages = [...Object.values(tutorialScript).flatMap((s) => s.pages), ...Object.values(tutorialPowerups), ...tutorialPraise];
  for (const { voice, text } of pages) {
    assert.ok(lines[voice], `${voice} missing from tools/voice/lines.json`);
    assert.equal(lines[voice].style, "mentor", voice);
    // The clip says the same words, with key names spoken generically.
    const spoken = text.replace(/\{move\}/g, "your movement keys").replace(/\{bomb\}/g, "your bomb key").replace(/\{detonate\}/g, "your detonate key");
    assert.equal(lines[voice].text, spoken, `${voice} text drifted from the guide`);
    const data = await readFile(new URL(`../frontend${voiceUrl(voice)}`, import.meta.url));
    assert.equal(data.toString("ascii", 8, 12), "WAVE", voice);
    const seconds = (data.length - 44) / data.readUInt32LE(28);
    assert.ok(seconds > 0.5 && seconds < 13, `${voice}: ${seconds}s`);
  }
});

const step = (id, wait, index, extra = {}) => ({ id, wait, index, total: 10, progress: 0, goal: 0, done: false, ...extra });
function guideParts(guide) {
  const [portrait, box] = guide.root.node.kids;
  const [name, text, spoken, goal, progress, actions] = box.node.kids;
  const [counter, next, arena] = actions.node.kids;
  return { portrait, name, text, spoken, goal, progress, counter, next, arena, actions };
}

test("Master Lin tells the story as a scene, page by page, then coaches from the sidebar", async () => {
  const { tutorialGuide, mentor } = await loadGuide();
  const calls = [], modes = [], voices = [];
  const guide = tutorialGuide({
    onNext: () => calls.push("next"), onArena: () => calls.push("arena"), onClick: () => calls.push("click"),
    onMode: (mode) => modes.push(mode), speak: (clip) => voices.push(clip), reducedMotion: () => true,
    keys: () => ({ move: "W A S D", bomb: "Space", detonate: "E" }),
  });
  const { text, spoken, goal, counter, next, arena, actions } = guideParts(guide);

  assert.equal(guide.root.node.attrs.hidden, true);
  assert.equal(guide.show(step("welcome", "continue", 0)), true, "a new step starts its pages");
  assert.equal(guide.mode, "scene");
  assert.deepEqual(modes, ["scene"]);
  assert.equal(guide.root.node.attrs.hidden, false);
  assert.match(text.node.content, /I am Master Lin/);
  assert.equal(spoken.node.content, `${mentor.name}: ${text.node.content}`, "screen readers get the whole line");
  assert.deepEqual(voices, ["tut-welcome-1"]);
  assert.equal(counter.node.content, "Lesson 1 of 9");
  assert.equal(next.node.content, "Next");
  assert.equal(arena.node.attrs.hidden, true);

  // Pages turn locally; only the last one tells the server to continue.
  assert.equal(guide.canAdvance, true);
  guide.advance();
  guide.advance();
  assert.deepEqual(voices, ["tut-welcome-1", "tut-welcome-2", "tut-welcome-3"]);
  assert.equal(next.node.content, "Continue");
  assert.deepEqual(calls, []);
  next.node.click();
  assert.deepEqual(calls, ["next", "click"], "a clicked Next hands focus back to the arena");

  guide.show(step("move", "reach", 1));
  assert.equal(guide.mode, "card", "practice keeps the arena clear");
  assert.deepEqual(modes, ["scene", "card"]);
  assert.match(text.node.content, /Use W A S D and walk to the glowing tile/);
  assert.equal(goal.node.content, "Walk to the glowing tile.");
  assert.equal(next.node.attrs.hidden, true, "practical lessons have no Continue");
  assert.equal(guide.canAdvance, false);
  assert.equal(guide.show(step("move", "reach", 1, { done: true })), false, "completion is not a new step");
  assert.equal(guide.root.node.attrs["data-done"], true);
  assert.match(voices.at(-1), /^tut-praise-/, "Master Lin praises a finished lesson");

  guide.show(step("powerups", "collect", 4, { goal: 8, progress: 3 }));
  assert.equal(goal.node.content, "Collect all eight power-ups. 3 / 8");
  guide.collected("detonator");
  assert.equal(text.node.content, "The Detonator! Your bombs now wait for E.");
  assert.equal(voices.at(-1), "tut-up-detonator");

  guide.show(step("complete", "finish", 9));
  assert.equal(guide.mode, "scene");
  assert.equal(arena.node.attrs.hidden, false);
  assert.equal(actions.node.kids.length, 3, "no second Exit button: the control bar has the only one");
  assert.equal(counter.node.content, "Training done");
  arena.node.click();
  assert.deepEqual(calls, ["next", "click", "arena"]);
  guide.reset();
  assert.equal(guide.root.node.attrs.hidden, true);
});

test("the mentor types his lines, and Next first completes the line", async () => {
  const { tutorialGuide } = await loadGuide();
  const queue = [];
  const guide = tutorialGuide({ onNext() {}, onArena() {}, schedule: (fn) => queue.push(fn), cancel: () => {} });
  const { text } = guideParts(guide);
  guide.show(step("welcome", "continue", 0));
  assert.equal(text.node.content, "A");
  assert.equal(guide.root.node.attrs["data-talking"], true);
  queue.shift()();
  assert.equal(text.node.content, "Ah");
  guide.advance();
  assert.match(text.node.content, /I am Master Lin\.$/, "Next shows the whole line");
  assert.equal(guide.root.node.attrs["data-talking"], false);
});

test("the last power-up's explanation is heard in full before praise or the next lesson", async () => {
  const { tutorialGuide } = await loadGuide();
  let clock = 0;
  const timers = [], voices = [];
  const guide = tutorialGuide({
    onNext() {}, onArena() {}, reducedMotion: () => true, speak: (clip) => voices.push(clip),
    keys: () => ({ detonate: "E" }), now: () => clock, lineLength: () => 5,
    schedule: (fn, ms) => (timers.push({ fn, at: clock + ms }), timers.length), cancel: () => {},
  });
  const { text } = guideParts(guide);
  guide.show(step("powerups", "collect", 4, { goal: 8, progress: 7 }));
  // The server sends the pickup event, then the finished lesson in the same tick.
  guide.collected("detonator");
  await Promise.resolve();
  guide.show(step("powerups", "collect", 4, { goal: 8, progress: 8, done: true }));
  assert.equal(voices.at(-1), "tut-up-detonator", "no praise over the explanation");
  assert.equal(text.node.content, "The Detonator! Your bombs now wait for E.");

  clock = 1200; // The next lesson arrives after the server's short pause.
  guide.show(step("detonate", "detonate", 5));
  assert.equal(voices.at(-1), "tut-up-detonator", "the next lesson waits for the line to end");
  assert.equal(timers.at(-1).at, 5000);
  clock = 5000;
  timers.at(-1).fn();
  assert.equal(voices.at(-1), "tut-detonate");

  // Without a fresh power-up line, a finished lesson is praised right away.
  clock = 20000;
  guide.show(step("detonate", "detonate", 5, { done: true }));
  assert.match(voices.at(-1), /^tut-praise-/);
});

test("the main menu offers the tutorial below Enter arena", async () => {
  const source = await readFile(new URL("../frontend/src/screens/landing.js", import.meta.url), "utf8");
  const context = { element, setTimeout, clearTimeout };
  runInNewContext(source.replace(/^import .*;\r?\n/gm, "").replace(/export /g, "") + "\nglobalThis.menu = landingScreen(() => 'arena', () => 'tutorial');", context);
  const buttons = context.menu.node.kids.filter((kid) => kid.node.click);
  assert.deepEqual(buttons.map((b) => b.node.content), ["Enter arena", "Tutorial"]);
  assert.equal(buttons[1].node.click(), "tutorial");
});
