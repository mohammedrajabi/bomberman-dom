// Turns plain TTS name clips into a deep announcer voice.
// usage: node process.mjs <rawDir> <outDir>
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from "node:fs";
const [rawDir, outDir] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });

function readWav(file) {
  const b = readFileSync(file);
  const rate = b.readUInt32LE(24);
  let p = 12;
  while (b.toString("ascii", p, p + 4) !== "data") p += 8 + b.readUInt32LE(p + 4);
  const size = b.readUInt32LE(p + 4), start = p + 8;
  const s = new Float32Array(size / 2);
  for (let i = 0; i < s.length; i++) s[i] = b.readInt16LE(start + i * 2) / 32768;
  return { rate, s };
}
function writeWav(file, s, rate) {
  const b = Buffer.alloc(44 + s.length * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + s.length * 2, 4); b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write("data", 36); b.writeUInt32LE(s.length * 2, 40);
  s.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  writeFileSync(file, b);
}
function trim(s, rate) {
  const gate = 0.02;
  let a = 0, z = s.length - 1;
  while (a < s.length && Math.abs(s[a]) < gate) a++;
  while (z > a && Math.abs(s[z]) < gate) z--;
  return s.slice(Math.max(0, a - rate * 0.01), Math.min(s.length, z + rate * 0.06));
}
// Reading slower than recorded lowers pitch (and stretches a little): a heavier voice.
function resample(s, factor) {
  const out = new Float32Array(Math.floor(s.length / factor));
  for (let i = 0; i < out.length; i++) {
    const x = i * factor, k = Math.floor(x), f = x - k;
    out[i] = (s[k] ?? 0) * (1 - f) + (s[k + 1] ?? 0) * f;
  }
  return out;
}
for (const file of readdirSync(rawDir).filter((f) => f.endsWith(".wav"))) {
  const { rate, s } = readWav(`${rawDir}/${file}`);
  const dry = trim(s, rate);
  const main = resample(dry, 0.84);
  const double = resample(dry, 0.81);
  const lead = Math.round(rate * 0.012);
  const tail = Math.round(rate * 0.45);
  const out = new Float32Array(Math.max(main.length, double.length + lead) + tail);
  for (let i = 0; i < main.length; i++) out[i] += main[i];
  for (let i = 0; i < double.length; i++) out[i + lead] += double[i] * 0.45;
  // Saturation adds grit and keeps the shout dense.
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * 2.4);
  // Two-tap stage echo.
  const echo = new Float32Array(out.length);
  for (const [delay, gain] of [[0.09, 0.32], [0.22, 0.2]]) {
    const d = Math.round(rate * delay);
    for (let i = d; i < out.length; i++) echo[i] += out[i - d] * gain;
  }
  let peak = 0;
  for (let i = 0; i < out.length; i++) { out[i] += echo[i]; peak = Math.max(peak, Math.abs(out[i])); }
  for (let i = 0; i < out.length; i++) out[i] *= 0.9 / peak;
  // Short fade out so the tail never clicks.
  const fade = Math.round(rate * 0.05);
  for (let i = 0; i < fade; i++) out[out.length - 1 - i] *= i / fade;
  writeWav(`${outDir}/${file}`, out, rate);
  console.log(file, (out.length / rate).toFixed(2) + "s", Math.round(44 + out.length * 2) / 1000 + " KB");
}
