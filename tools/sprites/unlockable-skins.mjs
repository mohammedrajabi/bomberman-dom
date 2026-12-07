// Builds the unlockable player skins (Master Lin, Reboot, Jack) from the
// shared 12-frame arena template (front, back, right, left x stand, stride,
// stride), so they walk exactly like the standard skins: same outline,
// footprint and stride timing. Each skin recolours the template and paints
// its own details on top. Writes <id>.svg (card) and <id>-actor.svg (arena).
// usage: node tools/sprites/unlockable-skins.mjs
import { readFileSync, writeFileSync } from "node:fs";

const sheet = readFileSync(new URL("../../frontend/assets/sprites/arena-actors.svg", import.meta.url), "utf8");
const defs = sheet.slice(sheet.indexOf("<defs>"), sheet.indexOf("</defs>"));
const codes = { "#140b2e": "k", "var(--c)": "c", "var(--h)": "h", "var(--d)": "d", "var(--t)": "t", "#cfeaff": "v", "#f4eeff": "A", "#2b2140": "B" };

function grid(body) {
  const g = Array.from({ length: 16 }, () => Array(12).fill("."));
  for (const m of body.matchAll(/<rect x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)" (?:fill="([^"]+)"|style="fill:([^"]+)")/g)) {
    const [x, y, w, h] = m.slice(1, 5).map(Number);
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) g[yy][xx] = codes[m[5] ?? m[6]] ?? "?";
  }
  return g;
}
const frames = [...defs.matchAll(/<g id="f(\d+)">(.*?)<\/g>/g)].map((m) => grid(m[2]));


const k = "#140b2e";

// Master Lin: straw hat, white brows and beard, teal robe with a red collar.
const linPalette = {
  k: "#140b2e", // outline
  H: "#e0b24a", L: "#f6d77a", D: "#a8782c", // straw hat
  s: "#f2c29a", // skin
  w: "#f4eeff", W: "#c9c1e0", // white hair and beard, its shade
  r: "#c23a4a", // red collar
  R: "#2e8c84", S: "#1f5e5a", // teal robe and shade
  y: "#ffd23f", // hat knot
  B: "#2b2140", // trousers
};
// facing: 0 front, 1 back, 2 right, 3 left.
function dressLin(src, facing) {
  const g = src.map((row) => row.slice());
  for (let y = 0; y < 16; y++) for (let x = 0; x < 12; x++) {
    const c = g[y][x];
    if (y <= 3) g[y][x] = { c: "H", h: "L", d: "D", t: "y" }[c] ?? c;
    else if (y <= 7) g[y][x] = { v: y === 4 ? "w" : "s", c: facing === 0 ? "s" : "w", d: facing === 0 ? "s" : "W", h: "s", t: "w" }[c] ?? c;
    else g[y][x] = { t: "r", c: "R", d: "S", h: "R", A: "s" }[c] ?? c;
  }
  // Conical straw hat: a peak on top and a brim wider than the head.
  g[0][5] = g[0][6] = "D";
  g[3][0] = g[3][11] = "k";
  g[3][1] = g[3][10] = "D";
  if (facing === 0) {
    // Beard: covers the chin row and the collar centre, ending in a point.
    for (let x = 2; x <= 9; x++) if (g[7][x] !== "k") g[7][x] = "w";
    for (let x = 3; x <= 8; x++) g[8][x] = x === 3 || x === 8 ? "r" : "w";
    g[9][5] = "w"; g[9][6] = "W";
    g[6][5] = "W"; g[6][6] = "W"; // moustache
  } else if (facing === 1) {
    for (let x = 2; x <= 9; x++) if (g[7][x] !== "k") g[7][x] = "w"; // long white hair
  } else {
    // Side view: beard on the facing side of the chin and collar.
    const front = facing === 2 ? [6, 7, 8, 9] : [2, 3, 4, 5];
    for (const x of front) if (g[7][x] !== "k") g[7][x] = "w";
    for (const x of facing === 2 ? [6, 7, 8] : [3, 4, 5]) g[8][x] = "w";
    g[9][facing === 2 ? 8 : 3] = "w";
  }
  return g;
}


// Reboot: a robot after the Reboot01 logo. Navy body, the logo's teal square
// as the head, a dark screen showing "01" in white dots, and the teal dot of
// ".reboot" on the chest.
const rebootPalette = {
  k, T: "#22d3c5", L: "#7ff0e6", D: "#139a91", // teal head
  n: "#211a4a", N: "#2f2766", // navy screen and body
  w: "#ffffff", // dot matrix
  g: "#cfd6e6", // metal hands
  B: "#2b2140",
};
function dressReboot(src, facing) {
  const g = src.map((row) => row.slice());
  for (let y = 0; y < 16; y++) for (let x = 0; x < 12; x++) {
    const c = g[y][x];
    if (y <= 7) g[y][x] = { c: "T", h: "L", d: "D", t: "T", v: "n" }[c] ?? c;
    else g[y][x] = { t: "T", c: "N", d: "n", h: "N", A: "g" }[c] ?? c;
  }
  // Antenna.
  g[0][5] = "k"; g[0][6] = "T";
  if (facing === 0) {
    // "0" then "1" in dots across the screen.
    for (const [x, y] of [[3, 4], [2, 5], [4, 5], [3, 6], [7, 4], [8, 4], [8, 5], [8, 6]]) g[y][x] = "w";
    for (const x of [3, 5, 7, 9]) if (g[4][x] === "k") g[4][x] = "n";
    g[9][5] = g[9][6] = "T"; // chest dot
  } else if (facing >= 2) {
    // Side view: one "1" on the visible strip of screen.
    const x = facing === 2 ? 8 : 3;
    g[4][x] = g[5][x] = g[6][x] = "w";
    g[9][facing === 2 ? 7 : 4] = "T";
  } else {
    g[9][5] = g[9][6] = "D"; // back panel
  }
  return g;
}

// Jack: a lumberjack. Red beanie with a white pom, brown beard, red and black
// plaid shirt, blue jeans.
const jackPalette = {
  k, H: "#c8423a", L: "#e8675c", D: "#8e2a2a", // beanie
  w: "#f4eeff", // pom-pom
  s: "#f2c29a", b: "#7a4a2a", d: "#5a341c", // skin, beard, hair
  R: "#c8423a", K: "#2a1a1a", // plaid
  g: "#f2c29a", // hands
  B: "#3a5a9a", // jeans
};
function dressJack(src, facing) {
  const g = src.map((row) => row.slice());
  for (let y = 0; y < 16; y++) for (let x = 0; x < 12; x++) {
    const c = g[y][x];
    if (y <= 3) g[y][x] = { c: "H", h: "L", d: "D", t: "w" }[c] ?? c;
    else if (y <= 7) g[y][x] = { v: "s", c: facing === 0 ? "s" : "d", d: facing === 0 ? "s" : "d", h: "s", t: "d" }[c] ?? c;
    else g[y][x] = { t: "K", c: (x + y) % 2 ? "R" : "K", d: "K", h: "R", A: "g" }[c] ?? c;
  }
  g[0][5] = g[0][6] = "w"; // pom-pom
  if (facing === 0) {
    for (let x = 2; x <= 9; x++) if (g[4][x] !== "k") g[4][x] = x === 2 || x === 9 ? "d" : "s"; // sideburns
    for (let x = 2; x <= 9; x++) if (g[7][x] !== "k") g[7][x] = "b"; // full beard
    for (let x = 3; x <= 8; x++) g[8][x] = "b";
    g[6][5] = g[6][6] = "b"; // moustache
    g[9][5] = g[9][6] = "b";
  } else if (facing === 1) {
    for (let x = 2; x <= 9; x++) if (g[7][x] !== "k") g[7][x] = "d";
  } else {
    const front = facing === 2 ? [6, 7, 8, 9] : [2, 3, 4, 5];
    for (const x of front) if (g[7][x] !== "k") g[7][x] = "b";
    for (const x of facing === 2 ? [6, 7, 8] : [3, 4, 5]) g[8][x] = "b";
  }
  return g;
}

function rects(g, palette, dx = 0) {
  const out = [];
  g.forEach((row, y) => {
    for (let x = 0; x < 12;) {
      const c = row[x];
      let n = 1;
      while (x + n < 12 && row[x + n] === c) n++;
      if (c !== ".") out.push(`<rect x="${x + dx}" y="${y}" width="${n}" height="1" fill="${palette[c]}"/>`);
      x += n;
    }
  });
  return out.join("");
}

const skins = [
  ["lin", "Master Lin", dressLin, linPalette],
  ["reboot", "Reboot", dressReboot, rebootPalette],
  ["jack", "Jack", dressJack, jackPalette],
];
for (const [id, name, dress, palette] of skins) {
  const dressed = frames.map((f, i) => dress(f, Math.floor(i / 3)));
  writeFileSync(new URL(`../../frontend/assets/sprites/${id}-actor.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 16" preserveAspectRatio="none" shape-rendering="crispEdges">
  <!-- ${name}. Columns: front, back, right, left x (stand, stride, stride). Built by tools/sprites/unlockable-skins.mjs. -->
  ${dressed.map((g, i) => rects(g, palette, i * 12)).join("")}
</svg>
`);
  writeFileSync(new URL(`../../frontend/assets/sprites/${id}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 16" shape-rendering="crispEdges">${rects(dressed[0], palette)}</svg>
`);
  console.log(`${id}: front, back, right\n` + [0, 3, 6].map((f) => dressed[f].map((r) => r.join("")).join("\n")).join("\n\n"));
}
