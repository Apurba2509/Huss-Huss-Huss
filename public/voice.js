// The sound: a built-in HUSS voice, and a cutter that finds the HUSSes in any
// recording you give it.
//
// The built-in voice is synthesized, not sampled. Its numbers come from
// measuring the trend's sound: a squeaky "HUH" that jumps from ~300 to ~460 Hz
// and falls back within 90 ms, then a short "ss". They come in threes, the
// first one a bit longer, so there are three variants played in order.

/* ------------------------------------------------------------------ helpers */

const db = (d) => 10 ** (d / 20);

// Smooth curve through [time ms, value] points.
function curve(pts, t) {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (t <= pts[i][0]) {
      const [a, x] = pts[i - 1], [b, y] = pts[i], u = (t - a) / (b - a);
      return x + (y - x) * u * u * (3 - 2 * u);
    }
  }
  return pts[pts.length - 1][1];
}

function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bandpass(x, sr, f, q) {
  const w = (2 * Math.PI * f) / sr, al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * (x[i] - x2) - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v;
    y[i] = v;
  }
  return y;
}

/* ---------------------------------------------------------- the HUSS voice */

// Mouth shape over time: resonances with [ms, Hz] centre and [ms, dB] level.
const MOUTH = [
  { f: [[0, 330], [12, 400], [26, 850], [60, 880], [78, 480], [95, 280]], b: 60, g: [[0, -4], [12, -5], [28, -11], [55, -13], [75, -18], [95, -22]] },
  { f: [[0, 1900], [12, 1880], [30, 1820], [46, 1820], [58, 2240], [80, 2300]], b: 87, g: [[0, -20], [10, -17], [28, -12], [46, -12], [58, -15], [68, -26], [80, -40]] },
  { f: [[0, 2750], [50, 2700]], b: 52, g: [[0, -44], [40, -46], [65, -50], [80, -60]] },
  { f: [[0, 3750], [80, 3800]], b: 148, g: [[0, -34], [20, -32], [50, -35], [70, -44], [80, -54]] },
  { f: [[0, 5000], [80, 5100]], b: 225, g: [[0, -48], [50, -49], [70, -56], [80, -66]] },
];
const BODY = [[0, -10], [10, -7], [24, -8], [34, -16], [60, -15], [80, -16], [95, -28]]; // level of the lowest note
// Noise: [Hz, sharpness, dB]
const BREATH = [[1700, 3, -30], [2300, 4, -34], [3700, 3, -29], [5200, 3, -47], [7500, 2.5, -53], [10500, 2.5, -52]];
const SS = [[2400, 3, -47], [4900, 4, -44], [6100, 5, -36], [7300, 6, -36], [8600, 6, -37], [10800, 3, -32], [13000, 4, -34]];
const SH = [[2300, 3, -38], [2900, 3, -31], [3700, 3, -30], [4900, 3, -33], [6300, 3, -38], [8200, 3, -44]];

// The three HUSSes. pre = breath before the voice starts; f0 = pitch.
const THREE = [
  { pre: 28, voiced: 96, len: 215, f0: [[0, 300], [10, 332], [20, 384], [31, 440], [46, 459], [66, 436], [76, 392], [84, 325], [96, 245]], amp: [[0, 0], [5, 0.7], [12, 1], [30, 0.86], [55, 0.72], [72, 0.5], [86, 0.25], [96, 0]], breath: [[-28, 0], [-20, 0.55], [-6, 0.8], [6, 1], [40, 1], [70, 0.7], [90, 0.2], [105, 0]], ss: [[58, 0], [78, 0.55], [96, 0.8], [135, 1], [158, 0.85], [172, 0.3], [186, 0]] },
  { pre: 3, voiced: 86, len: 185, f0: [[0, 345], [10, 382], [20, 408], [30, 450], [42, 457], [52, 446], [62, 372], [72, 318], [86, 245]], amp: [[0, 0], [4, 0.8], [9, 1], [28, 0.84], [46, 0.7], [60, 0.5], [74, 0.25], [86, 0]], breath: [[-3, 0], [3, 0.9], [12, 1], [45, 1], [60, 0.6], [75, 0.15], [90, 0]], ss: [[46, 0], [64, 0.7], [84, 0.9], [122, 1], [140, 0.75], [152, 0.25], [165, 0]] },
  { pre: 7, voiced: 84, len: 180, f0: [[0, 325], [10, 380], [20, 446], [31, 478], [42, 470], [51, 450], [61, 408], [71, 292], [84, 235]], amp: [[0, 0], [4, 0.75], [10, 1], [28, 0.9], [46, 0.74], [58, 0.5], [72, 0.25], [84, 0]], breath: [[-7, 0], [2, 0.8], [12, 1], [42, 1], [58, 0.6], [74, 0.15], [88, 0]], ss: [[46, 0], [66, 0.7], [90, 0.85], [124, 1], [138, 0.7], [148, 0.25], [160, 0]] },
];

// Renders one HUSS as raw samples. which = 0, 1 or 2.
export function renderHuss(sr, which = 0, { sh = false, seed = 11, pitch = 1 } = {}) {
  const v = THREE[which % 3], n = Math.round((v.len / 1000) * sr);
  const out = new Float32Array(n), rnd = random(seed + which);

  // Voice: each overtone gets its level from the mouth shape at that moment.
  const H = 26, level = new Float32Array(H + 1), target = new Float32Array(H + 1);
  let phase = 0, wobble = 0;
  for (let i = 0; i < n; i++) {
    const t = (i / sr) * 1000 - v.pre;
    if (t < 0 || t > v.voiced) continue;
    const f0 = curve(v.f0, t) * pitch * (1 + wobble);
    phase += (2 * Math.PI * f0) / sr;
    if (i % 24 === 0) {
      wobble = wobble * 0.9 + (rnd() - 0.5) * 0.004;
      for (let h = 1; h <= H; h++) {
        const f = h * f0;
        let a = 0;
        if (f < 9500) {
          for (const m of MOUTH) {
            const x = (f - curve(m.f, t)) / (m.b * (h > 6 ? 1.3 : 1));
            a += db(curve(m.g, t)) / Math.sqrt(1 + x * x * 4);
          }
          a *= Math.min(1, (f / 420) ** 0.4);
        }
        if (h === 1) a = Math.max(a * 0.5, db(curve(BODY, t)));
        target[h] = a;
      }
    }
    let s = 0;
    for (let h = 1; h <= H; h++) {
      level[h] += (target[h] - level[h]) * 0.03;
      if (level[h] > 1e-5) s += level[h] * Math.sin(h * phase + h * h * 0.35);
    }
    out[i] = s * curve(v.amp, t);
  }

  // Breath and the "ss" (or "sh" for words like HUSH).
  const white = new Float32Array(n);
  for (let i = 0; i < n; i++) white[i] = rnd() * 2 - 1;
  const add = (bank, env) => {
    for (const [f, q, g] of bank) {
      if (f > sr * 0.46) continue;
      const y = bandpass(white, sr, f, q), k = db(g) * Math.sqrt((sr / 2) / (f / q)) * 0.9;
      for (let i = 0; i < n; i++) out[i] += y[i] * k * Math.max(0, curve(env, (i / sr) * 1000 - v.pre));
    }
  };
  add(BREATH, v.breath);
  add(sh ? SH : SS, v.ss);
  return out;
}

// All three, as buffers ready to play, evenly loud.
export function makeVoice(sr, { sh = false, take = 0 } = {}) {
  const raw = [0, 1, 2].map((w) => renderHuss(sr, w, { sh, seed: 11 + take * 97, pitch: 1 + [0, 0.012, -0.012][take % 3] }));
  let peak = 0;
  for (const r of raw) for (const x of r) peak = Math.max(peak, Math.abs(x));
  return raw.map((r) => {
    const b = new AudioBuffer({ length: r.length, numberOfChannels: 1, sampleRate: sr });
    const d = b.getChannelData(0);
    for (let i = 0; i < r.length; i++) d[i] = Math.tanh((r[i] / peak) * 1.5) / Math.tanh(1.5);
    return b;
  });
}

/* ------------------------------------------------- finding HUSSes in audio */

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let s = 2; s <= n; s <<= 1) {
    const a = (-2 * Math.PI) / s, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += s) {
      let cr = 1, ci = 0;
      for (let k = 0; k < s / 2; k++) {
        const p = i + k, q = p + s / 2, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr;
        re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

const HOP = 0.005; // s
const EDGES = [250, 500, 800, 1200, 1700, 2300, 3000, 4000, 5200, 6800, 9000, 12000]; // Hz

// Loudness (dB) in 11 bands every 5 ms.
function bands(mono, sr) {
  const N = sr > 30000 ? 512 : 256, hop = Math.round(sr * HOP), rows = [];
  const win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  for (let c = 0; c < mono.length; c += hop) {
    const re = new Float32Array(N), im = new Float32Array(N), s = c - N / 2;
    for (let i = 0; i < N; i++) re[i] = (mono[s + i] || 0) * win[i];
    fft(re, im);
    const row = new Float32Array(EDGES.length - 1);
    for (let b = 0; b < row.length; b++) {
      let e = 1e-9;
      for (let k = Math.max(1, Math.ceil((EDGES[b] / sr) * N)); k < (EDGES[b + 1] / sr) * N && k < N / 2; k++) e += re[k] ** 2 + im[k] ** 2;
      row[b] = 10 * Math.log10(e);
    }
    rows.push(row);
  }
  return rows;
}

// The first 170 ms of a hit as a fingerprint, loudness removed.
const SPAN = 34;
function print(rows, at) {
  const v = [];
  let sum = 0;
  let top = -1e9;
  for (let i = 0; i < SPAN; i += 2) for (const x of rows[at + i] || rows[rows.length - 1]) top = Math.max(top, x);
  for (let i = 0; i < SPAN; i += 2) for (const x of rows[at + i] || rows[rows.length - 1]) { const y = Math.max(x, top - 45); v.push(y); sum += y; }
  const mean = sum / v.length;
  let e = 0;
  for (let i = 0; i < v.length; i++) { v[i] -= mean; e += v[i] ** 2; }
  e = Math.sqrt(e) || 1;
  return v.map((x) => x / e);
}
const alike = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

function onsets(rows) {
  const voice = rows.map((r) => 10 * Math.log10(r.slice(2, 7).reduce((s, x) => s + 10 ** (x / 10), 0))); // 0.8–4 kHz
  const top = [...voice].sort((a, b) => b - a)[Math.min(voice.length - 1, 6)] ?? -90;
  if (top < -40) return [];
  const rise = voice.map((v, i) => {
    let lo = 1e9;
    for (let k = 3; k <= 8; k++) lo = Math.min(lo, voice[Math.max(0, i - k)]);
    return v - lo;
  });
  const found = [];
  for (let i = 0; i < voice.length; i++) {
    if (voice[i] < top - 15 || rise[i] < 7) continue;
    let best = true;
    for (let k = -12; k <= 12; k++) if ((rise[i + k] ?? 0) > rise[i] || (k < 0 && rise[i + k] === rise[i])) best = false;
    if (!best) continue;
    let s = i;
    while (s > 0 && i - s < 9 && voice[s - 1] > voice[i] - 16 && voice[s - 1] <= voice[s] + 1) s--;
    if (!found.length || s - found[found.length - 1] > 22) found.push(s);
  }
  return found;
}

let template = null;
function hussPrint() {
  return (template ||= [0, 1, 2].map((w) => {
    const sr = 44100, r = renderHuss(sr, w), m = new Float32Array(r.length + sr * 0.3);
    m.set(r, Math.round(sr * 0.1));
    const rows = bands(m, sr), o = onsets(rows)[0] ?? 20;
    return print(rows, o);
  }));
}

// Cut a recording into separate hits. If the recording has HUSSes in it (even
// after talking, or over music) only those are kept, in order.
export function cutHits(buf, max = 6) {
  const sr = buf.sampleRate, n = buf.length, chs = buf.numberOfChannels;
  const mono = new Float32Array(n);
  for (let c = 0; c < chs; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / chs; }
  let loud = 0;
  for (const x of mono) loud = Math.max(loud, Math.abs(x));
  if (loud < 0.003) return { hits: [], huss: false };
  for (let i = 0; i < n; i++) mono[i] /= loud;

  const rows = bands(mono, sr);
  const all = onsets(rows).map((at) => ({ at, score: Math.max(...hussPrint().map((t) => alike(t, print(rows, at)))) }));
  let picked = all.filter((h) => h.score > 0.72);
  // They come in threes, so a lone match is probably just a word like "this".
  const near = (h) => picked.some((o) => o !== h && Math.abs(o.at - h.at) * HOP < 0.7);
  if (picked.filter(near).length >= 2) picked = picked.filter(near);
  const huss = picked.length > 0;
  if (!huss) picked = all;
  if (!picked.length) picked = [{ at: Math.max(0, Math.round(mono.findIndex((x) => Math.abs(x) > 0.2) / (sr * HOP)) - 1), score: 0 }];

  const total = rows.map((r) => 10 * Math.log10(r.reduce((s, x) => s + 10 ** (x / 10), 0)));
  const hits = picked.slice(0, max).map((h) => {
    const next = all.find((o) => o.at > h.at + 10);
    const limit = Math.min(rows.length, next ? next.at - 1 : 1e9, h.at + (huss ? 48 : 120));
    let peak = -1e9;
    for (let i = h.at; i < limit; i++) peak = Math.max(peak, total[i]);
    let end = h.at + 14, quiet = 0;
    for (; end < limit && quiet < 4; end++) quiet = total[end] < peak - 34 ? quiet + 1 : 0;
    const s0 = Math.max(0, Math.round((h.at * HOP - 0.02) * sr)), s1 = Math.min(n, Math.round((end * HOP + 0.006) * sr));
    const len = Math.max(1, s1 - s0), out = new AudioBuffer({ length: len, numberOfChannels: chs, sampleRate: sr });
    const a = Math.min(len, Math.round(sr * 0.004)), z = Math.min(len, Math.round(sr * 0.022));
    let p = 1e-6;
    for (let i = 0; i < len; i++) p = Math.max(p, Math.abs(mono[s0 + i]));
    for (let c = 0; c < chs; c++) {
      const src = buf.getChannelData(c), dst = out.getChannelData(c);
      for (let i = 0; i < len; i++) dst[i] = ((src[s0 + i] / loud / p) * 0.92) * Math.min(1, i / a, (len - 1 - i) / z);
    }
    out.at = h.at * HOP;
    out.score = h.score;
    return out;
  });
  return { hits, huss };
}
