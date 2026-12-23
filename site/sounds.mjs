// Renders the HUSS sounds people can download, from the same voice the detector uses.
//   npm run sounds
import { writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { renderHuss } from "../public/voice.js";

const out = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "sounds"), RATE = 44100;

// As loud and even as in the detector, with a breath of silence at the end so nothing clicks.
function wav(name, samples) {
  const n = samples.length + Math.round(RATE * 0.03), peak = samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24); b.writeUInt32LE(RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < samples.length; i++) b.writeInt16LE(Math.round((Math.tanh((samples[i] / peak) * 1.5) / Math.tanh(1.5)) * 0.94 * 32767), 44 + i * 2);
  writeFileSync(join(out, name), b);
  console.log(name.padEnd(34), (n / RATE).toFixed(2) + " s", Math.round(b.length / 1024) + " KB");
}

// Several in a row, `gap` seconds from one to the next. One mouth: each cuts off the last.
function row(parts, gap) {
  const step = Math.round(gap * RATE), all = new Float32Array(step * (parts.length - 1) + parts.at(-1).length), fade = Math.round(0.012 * RATE);
  parts.forEach((p, i) => {
    const end = i < parts.length - 1 ? Math.min(p.length, step) : p.length;
    for (let k = 0; k < end; k++) all[i * step + k] += p[k] * (i < parts.length - 1 && p.length > step ? Math.min(1, (end - k) / fade) : 1);
  });
  return all;
}

const say = (which, options) => renderHuss(RATE, which, options);
wav("huss-huss-huss-sound-effect.wav", row([say(0), say(1), say(2)], 0.28));
wav("huss-sound-effect.wav", say(0));
wav("huss-second.wav", say(1));
wav("huss-third.wav", say(2));
wav("huss-deep.wav", say(0, { pitch: 0.62 }));
wav("huss-squeaky.wav", say(0, { pitch: 1.45 }));
wav("hush.wav", say(0, { sh: true }));
