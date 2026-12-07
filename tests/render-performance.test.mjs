import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const css = async (name) => readFile(new URL(`../frontend/css/${name}`, import.meta.url), "utf8");
const keyframes = (source, name) => source.match(new RegExp(`@keyframes ${name}\\s*\\{([\\s\\S]*?\\})\\s*\\}`))?.[1] ?? "";

test("the static arena floor keeps its own compositing layer", async () => {
  // Without it, Chrome re-rasters every tile on most frames once bombs and
  // flames share the floor's layer (about 20 FPS with 4 match windows).
  const rule = (await css("game.css")).match(/\.arena-tiles\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(rule, /will-change:\s*transform/);
});

test("looping bomb animations change only opacity or transform", async () => {
  const combat = await css("combat.css");
  for (const name of ["bomb-tick", "fuse-alert", "spark", "spark-glow"]) {
    const body = keyframes(combat, name);
    assert.ok(body, `missing @keyframes ${name}`);
    const properties = [...body.matchAll(/([a-z-]+)\s*:/g)].map((match) => match[1]);
    assert.ok(properties.every((property) => property === "opacity" || property === "transform"), `${name}: ${properties}`);
  }
});

test("blast warnings toggle without adding boxes or changing layout", async () => {
  const combat = await css("combat.css");
  assert.doesNotMatch(combat, /\.blast-warning::(after|before)/);
  const rule = combat.match(/\.blast-warning\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.doesNotMatch(rule, /(^|[;\s])(position|inset|width|height|margin|padding|border)(-[a-z-]+)?\s*:/);
});

test("gameplay styles avoid :has(), which arena DOM changes re-check", async () => {
  for (const name of ["game.css", "combat.css"]) assert.doesNotMatch(await css(name), /:has\(/, name);
});

test("each map theme has its own blast warning design", async () => {
  const [game, combat] = await Promise.all([css("game.css"), css("combat.css")]);
  const themes = [...game.matchAll(/\.game-arena\[data-theme="([a-z]+)"\]\s*\{([^}]*)\}/g)];
  assert.ok(themes.length >= 3, "map themes");
  const seen = new Set();
  for (const [, theme, body] of themes) {
    const art = body.match(/--warn-art:\s*url\("([^"]+)"\)/)?.[1];
    assert.equal(art, `../assets/tiles/${theme}-warning.svg`, theme);
    await readFile(new URL(`../frontend/css/${art}`, import.meta.url));
    const look = ["--warn-line", "--warn-style", "--warn-fill"].map((name) => body.match(new RegExp(`${name}:\s*([^;]+);`))?.[1]);
    assert.ok(look.every(Boolean), `${theme} warning colors`);
    seen.add(look.join("|"));
  }
  assert.equal(seen.size, themes.length, "themes share a warning look");
  // The first block a blast strikes keeps its art under the overlay.
  const block = combat.match(/\.tile-block\.blast-warning\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(block, /var\(--warn-art[^)]*\)[^;]*,[^;]*var\(--block-art\)/);
});
