// Draws Master Lin, the tutorial mentor, as pixel-art SVGs in the same
// one-rect-per-run style as the skins. Rows are written as the left half and
// mirrored; asymmetric details (eyes, collar) are painted on top.
// usage: node tools/sprites/mentor.mjs
import { writeFileSync } from "node:fs";

const palette = {
  k: "#140b2e", s: "#f2c29a", d: "#d69a74", w: "#f4eeff", v: "#c9c1e0",
  p: "#8a4b2a", m: "#7a2b36", c: "#ff9a8f", t: "#2e8c84", T: "#1f5e5a",
  r: "#c23a4a", y: "#ffd23f",
};

const half = [
  "................",
  "..............kk",
  ".............kww",
  "............kwww",
  "...........ppppp",
  "............kwwv",
  "..........kkkkkk",
  ".........kwwwwww",
  "........kwwvwwww",
  "........kwssssss",
  "........kssdssss",
  "......kwwwwsssss",
  ".....kwvvwwkssss",
  ".....kv..ksssssd",
  "........kcssssss",
  "........kwsssssd",
  "........kwwsssww",
  "........kwwwwwww",
  ".........kwwwwvw",
  ".........kvwwwww",
  "......kkkkvwwwww",
  "....kktttkkvwwww",
  "...kttttrrkkvwww",
  "..ktttttttrrkvww",
  "..kttTtttttrrkvw",
  ".kttTTtttttttrkw",
  ".kttTtttttttttrk",
  ".kttTtttttttyttr",
  ".kttTttttttttttr",
  ".kttTttttttttttr",
  ".kkkkkkkkkkkkkkk",
  "................",
];

function grid(overlays = {}) {
  const rows = half.map((left) => (left + [...left].reverse().join("")).split(""));
  for (const [key, paint] of Object.entries(overlays))
    for (const [x, y] of paint) rows[y][x] = key;
  return rows;
}

// Kind, smiling closed eyes; the open mouth only while talking.
const eyes = [[10, 13], [11, 12], [12, 13], [19, 13], [20, 12], [21, 13]];
const smile = [[14, 17], [15, 17], [16, 17], [17, 17]];
const talk = [[14, 17], [15, 17], [16, 17], [17, 17], [15, 18], [16, 18]];

function svg(rows) {
  let out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges">`;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const c = row[x];
      let end = x + 1;
      while (end < row.length && row[end] === c) end++;
      if (palette[c]) out += `<rect x="${x}" y="${y}" width="${end - x}" height="1" fill="${palette[c]}"/>`;
      x = end;
    }
  });
  return out + "</svg>\n";
}

const dir = new URL("../../frontend/assets/sprites/", import.meta.url);
writeFileSync(new URL("mentor.svg", dir), svg(grid({ k: eyes, m: smile })));
writeFileSync(new URL("mentor-talk.svg", dir), svg(grid({ k: eyes, m: talk })));
console.log("wrote mentor.svg and mentor-talk.svg");
