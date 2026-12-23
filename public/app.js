import { Shoulders, Trigger } from "./swing.js";
import { Motion } from "./motion.js";
import { Skin } from "./skin.js";
import { Hands, SIDES } from "./hands.js";
import { makeVoice, cutHits } from "./voice.js";

const $ = (id) => document.getElementById(id);
const els = Object.fromEntries(
  ["canvas", "video", "viewport", "intro", "startBtn", "introStatus", "log", "trigger", "triggerVal", "word",
    "soundName", "playBtn", "soundBtn", "soundPanel", "tabBtn", "micBtn", "fileBtn", "voiceBtn", "fileInput",
    "camSelect", "flipBtn", "resetBtn", "fsBtn", "recBtn", "recLabel", "drop"].map((id) => [id, $(id)]),
);
const ctx = els.canvas.getContext("2d", { alpha: false });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GREEN = "#3df5aa", PURPLE = "#ab8cff", YELLOW = "#ffc033", RED = "#ff5f5f", BLUE = "#4db8ff", INK = "#14171c";
const STICKERS = [GREEN, RED, PURPLE, BLUE, YELLOW];
const SHOULDER_M = 0.36; // rough metres between the shoulders, for the m/s estimate

/* ------------------------------------------------------------------ settings */

const settings = { trigger: 4, word: "HUSS", camera: "" };
try {
  // (The speed is measured differently since "huss-3", so that line isn't kept.)
  const old = JSON.parse(localStorage.getItem("huss-3") || "{}");
  const saved = JSON.parse(localStorage.getItem("huss-4") || JSON.stringify({ word: old.word, camera: old.camera }));
  if (Number.isFinite(saved.trigger)) settings.trigger = clamp(saved.trigger, 2, 8);
  if (typeof saved.word === "string" && saved.word.trim()) settings.word = saved.word.slice(0, 10);
  if (typeof saved.camera === "string") settings.camera = saved.camera;
} catch { /* storage unavailable */ }
const saveSettings = () => { try { localStorage.setItem("huss-4", JSON.stringify(settings)); } catch { /* ignore */ } };

function log(text, cls = "") {
  const line = document.createElement("div");
  if (cls) line.className = cls;
  line.textContent = text;
  els.log.appendChild(line);
  while (els.log.childElementCount > 300) els.log.firstChild.remove();
  els.log.scrollTop = els.log.scrollHeight;
}

/* --------------------------------------------------------------------- sound */

const audio = {
  ctx: null, out: null, rec: null,
  custom: [], name: null, voices: [], voiceKey: "",
  n: 0, lastT: -1e9, playing: null,

  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
      const limit = this.ctx.createDynamicsCompressor();
      limit.threshold.value = -6; limit.ratio.value = 8; limit.attack.value = 0.002; limit.release.value = 0.08;
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.9;
      this.out.connect(limit);
      limit.connect(this.ctx.destination);
      this.rec = this.ctx.createMediaStreamDestination();
      limit.connect(this.rec);
    }
    if (this.ctx.state === "suspended") this.ctx.resume();
    this.makeVoices();
    return this.ctx;
  },

  // Built-in HUSS: three variants, two takes of each so it never sounds looped.
  makeVoices() {
    const sh = /SH$/i.test(settings.word), key = this.ctx.sampleRate + (sh ? "sh" : "ss");
    if (key === this.voiceKey) return;
    this.voiceKey = key;
    this.voices = [0, 1].map((take) => makeVoice(this.ctx.sampleRate, { sh, take }));
  },

  // The trend goes HUSS-huss-huss, so each new burst starts again from the first.
  play(power = 6) {
    const ac = this.ensure(), now = ac.currentTime;
    this.n = now - this.lastT > 0.75 ? 0 : this.n + 1;
    this.lastT = now;
    const buffer = this.custom.length
      ? this.custom[this.n % this.custom.length]
      : this.voices[Math.floor(this.n / 3) % this.voices.length][this.n % 3];
    // One mouth, one HUSS at a time.
    if (this.playing) this.playing.gain.setTargetAtTime(0, now, 0.006);
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = buffer;
    g.gain.value = clamp(0.75 + power * 0.03, 0.8, 1.1);
    src.connect(g); g.connect(this.out);
    src.start();
    this.playing = g;
  },

  async demo() { for (let i = 0; i < 3; i++) { this.play(8); await sleep(215); } },

  // Any recording: find the HUSSes in it and use those.
  async load(arrayBuffer, name) {
    const buf = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(arrayBuffer);
    const { hits, huss } = cutHits(buf);
    if (!hits.length) throw new Error("silent");
    this.custom = hits;
    this.name = name;
    this.lastT = -1e9;
    return { n: hits.length, huss };
  },

  useVoice() { this.custom = []; this.name = null; this.lastT = -1e9; },
};

function updateSoundUI() {
  els.soundName.textContent = audio.name ? `${audio.name.replace(/^file /, "")} (${audio.custom.length})` : "built-in HUSS";
  els.soundName.title = audio.name ? `${audio.custom.length} sounds from ${audio.name}` : "Built-in HUSS voice";
  els.voiceBtn.hidden = !audio.name;
}

// Keep a chosen sound for next time.
const store = {
  db: () => new Promise((ok, no) => {
    const r = indexedDB.open("huss", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  }),
  async run(mode, fn) {
    try {
      const db = await this.db();
      return await new Promise((ok, no) => { const q = fn(db.transaction("kv", mode).objectStore("kv")); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    } catch { return undefined; }
  },
  get: (k) => store.run("readonly", (s) => s.get(k)),
  set: (k, v) => store.run("readwrite", (s) => s.put(v, k)),
  del: (k) => store.run("readwrite", (s) => s.delete(k)),
};

async function useRecording(blob, name, { quiet = false } = {}) {
  const { n, huss } = await audio.load(await blob.arrayBuffer(), name);
  updateSoundUI();
  if (!quiet) {
    log(huss ? `Found ${n} HUSS${n === 1 ? "" : "ES"} in the ${name}. Using ${n === 1 ? "it" : "them"} now.` : `No clear HUSS in the ${name}, so it's cut into ${n} sound${n === 1 ? "" : "s"}.`, "hit");
    store.set("sound", { blob, name });
    audio.demo();
  }
}

async function loadAudioFile(file) {
  try { await useRecording(file, `file ${file.name}`); } catch (err) {
    console.warn(err);
    log(`Couldn't use ${file.name}. Try an mp3, wav, m4a or mp4 with sound in it.`, "err");
  }
}

// Record from a mic or another tab, then cut the HUSSes out of it.
let taking = null;
function record(stream, seconds, btn, name) {
  return new Promise((done) => {
    const chunks = [], rec = new MediaRecorder(stream), label = btn.querySelector("b"), was = label.textContent;
    let left = seconds;
    const tick = setInterval(() => { label.textContent = `Listening… ${--left}s (click to stop)`; if (left <= 0) stop(); }, 1000);
    const stop = () => { if (rec.state === "recording") rec.stop(); };
    label.textContent = `Listening… ${left}s (click to stop)`;
    btn.classList.add("on");
    stream.getAudioTracks()[0].addEventListener("ended", stop);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(tick);
      stream.getTracks().forEach((t) => t.stop());
      btn.classList.remove("on");
      label.textContent = was;
      taking = null;
      try { await useRecording(new Blob(chunks, { type: rec.mimeType }), name); } catch { log("Didn't hear anything. Try again, a bit louder.", "err"); }
      done();
    };
    taking = { btn, stop };
    rec.start();
  });
}

async function fromMic() {
  if (taking) return taking.stop();
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    log("Listening… play it out loud next to the mic, or do it yourself: huss, huss, huss.", "dim");
    await record(s, 8, els.micBtn, "mic recording");
  } catch (err) {
    log(err?.name === "NotAllowedError" ? "The microphone is blocked for this page. Allow it in your browser and try again." : "Couldn't open the microphone.", "err");
  }
}

async function fromTab() {
  if (taking) return taking.stop();
  if (!navigator.mediaDevices?.getDisplayMedia) return log("This only works in Chrome or Edge on a computer. Use the mic or a file instead.", "err");
  let s;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, selfBrowserSurface: "exclude" });
  } catch { return; } // cancelled
  const a = s.getAudioTracks()[0];
  if (!a) {
    s.getTracks().forEach((t) => t.stop());
    return log("That came without sound. Pick a tab (not a window) and leave “Also share tab audio” on.", "err");
  }
  s.getVideoTracks().forEach((t) => { t.enabled = false; });
  log("Recording that tab's sound. Press play on the video there…", "dim");
  await record(new MediaStream([a]), 14, els.tabBtn, "tab recording");
  s.getTracks().forEach((t) => t.stop());
}

async function loadSavedSound() {
  const saved = await store.get("sound");
  if (saved?.blob) {
    try { await useRecording(saved.blob, saved.name, { quiet: true }); return log(`Using the sound you picked last time (${saved.name}).`, "dim"); } catch { store.del("sound"); }
  }
  try {
    const r = await fetch("sounds/huss.mp3");
    if (r.ok) { await useRecording(await r.blob(), "huss.mp3", { quiet: true }); log("Using sounds/huss.mp3.", "dim"); }
  } catch { /* fine, the built-in voice is used */ }
}

/* ------------------------------------------------------------------- tracker */

// Order of the points tracker.js sends.
const P = { nose: 0, ear: { Left: 1, Right: 2 }, shoulder: { Left: 3, Right: 4 }, elbow: { Left: 5, Right: 6 }, wrist: { Left: 7, Right: 8 }, pinky: { Left: 9, Right: 10 }, index: { Left: 11, Right: 12 } };

const tracker = {
  worker: null, local: null, busy: false, missed: 0, full: null, resize: true, id: 0, ms: 0,

  start() {
    this.ready = new Promise((ok, no) => {
      const onPage = async () => {
        try {
          const { createTracker } = await import("./tracker.js");
          this.local = await createTracker((m) => this.note(m));
          ok();
        } catch (e) { no(e); }
      };
      try {
        this.worker = new Worker(new URL("./tracker.js", import.meta.url), { type: "module" });
      } catch { onPage(); return; }
      const giveUp = (e) => { console.warn("Worker failed, tracking on the page instead", e); this.worker?.terminate(); this.worker = null; onPage(); };
      this.worker.onerror = giveUp;
      this.worker.onmessage = ({ data }) => {
        if (data.type === "result") this.got(data); else if (data.type === "failed") giveUp(data.message);
        else { this.note(data); if (data.type === "ready") { this.worker.onerror = (e) => console.warn(e); ok(); } }
      };
    });
  },

  note(m) {
    if (m.type === "ready") log(`Body tracking ready${m.delegate === "GPU" ? "" : ". No graphics acceleration here, so it will be slower than usual"}.`, "dim");
    if (m.type === "swapped") log(m.size === "lite" ? "This device can't keep up, so tracking switched to a lighter, less accurate model." : "Back on the accurate tracking model.", "dim");
  },

  // Send the current camera frame, unless it's still working on the last one.
  // The tracker gets a small copy (quicker), the page keeps the sharp one.
  async send(t) {
    if (this.busy) { this.missed = t; return; }
    this.busy = true;
    this.missed = 0;
    const v = els.video, scale = 640 / Math.max(v.videoWidth, v.videoHeight);
    let small, full;
    try {
      const size = { resizeWidth: Math.round(v.videoWidth * scale), resizeHeight: Math.round(v.videoHeight * scale), resizeQuality: "low" };
      [small, full] = await Promise.all([createImageBitmap(v, ...(scale < 1 && this.resize ? [size] : [])), createImageBitmap(v)]);
    } catch {
      small?.close(); full?.close();
      this.resize = false; // some browsers can't resize while copying
      this.busy = false;
      return;
    }
    this.full = full;
    if (this.worker) this.worker.postMessage({ id: ++this.id, t, frame: small }, [small]);
    else if (this.local) {
      let r = { ms: 0, points: null };
      try { r = this.local.detect(small, t); } catch (e) { console.warn(e); }
      small.close();
      this.got({ t, ...r });
    } else { small.close(); full.close(); this.busy = false; }
  },

  got(data) {
    const frame = this.full;
    this.full = null;
    this.busy = false;
    // A new camera frame came in meanwhile? Start on it now instead of waiting
    // for the one after, or being a little slow would halve the frame rate.
    if (this.missed && state.running) this.send(this.missed);
    onResult({ ...data, frame });
  },
};

/* --------------------------------------------------------------------- state */

const state = {
  running: false, W: 1280, H: 720, k: 1, mirror: true,
  dabs: 0, half: 0, best: 0,
  body: new Shoulders(), seen: -1e9, faceAt: -1e9,
  shown: null, shownAt: -1e9, fps: 0, lastResult: 0, camFps: 0, lastCam: 0, dimSince: 0, dimTold: false,
  pops: [], color: -1, meter: 0, speed: 0, move: 0, moveX: 0, handsAt: -1e9, head: null, small: [], hot: -1e9, pending: null,
};
const motion = new Motion(), trigger = new Trigger(), skin = new Skin(), hands = new Hands(skin, motion);
const tiny = document.createElement("canvas"), tctx = tiny.getContext("2d", { willReadFrequently: true });
let stream = null;

function onResult({ t, points, frame, ms }) {
  if (!state.running) { frame?.close?.(); return; }
  const now = performance.now();
  tracker.ms = tracker.ms ? tracker.ms * 0.9 + ms * 0.1 : ms;
  if (state.lastResult) state.fps = state.fps * 0.92 + (1000 / Math.max(1, now - state.lastResult)) * 0.08;
  state.lastResult = now;
  state.shown?.close?.();
  state.shown = frame;
  state.shownAt = now;
  look(points, t, now);
  render(now);
}

// Where are the shoulders and hands, and how fast are the hands?
function look(points, t, now) {
  const { W, H, mirror } = state, s = t / 1000;
  if (!points) return;
  const at = (i) => ({ x: (mirror ? 1 - points[i][0] : points[i][0]) * W, y: points[i][1] * H, v: points[i][2] });
  const B = state.body.update(s, at(P.shoulder.Left), at(P.shoulder.Right));
  state.seen = now;
  // Without a face in the picture the tracker guesses, and guesses badly.
  const nose = at(P.nose);
  if (nose.v > 0.5 && nose.y > H * 0.03) state.faceAt = now;

  state.head = nose;

  // The small copy of the very picture this result belongs to.
  const pic = state.small.reduce((a, f) => (!a || Math.abs(f.t - t) < Math.abs(a.t - t) ? f : a), null);
  const raw = pic && ((i) => ({ x: points[i][0] * pic.w, y: points[i][1] * pic.h }));
  const mini = pic && pic.w / W, mx = (x) => (mirror ? W - x : x) * mini; // canvas -> small copy
  if (pic && nose.v > 0.5) { skin.learn(pic, raw(P.nose), raw(P.ear.Left), raw(P.ear.Right)); skin.dress(pic, mx(B.x), B.y * mini, B.w * mini); }

  const arms = {};
  for (const side of SIDES) arms[side] = { wrist: at(P.wrist[side]), pinky: at(P.pinky[side]), index: at(P.index[side]) };
  hands.update(s, arms, B.w, W, H, pic && { frame: pic, x: mx, k: mini });
  for (const side of SIDES) if (hands[side].on) hands[side].at = now;
  state.handsAt = now;
  judge(now);
}

// Runs on every camera frame, without waiting for the body model: how much is
// moving right now?
function feel(t, now) {
  const v = els.video, { W, H, mirror, body, head } = state;
  const [w, h] = Motion.size(v.videoWidth, v.videoHeight);
  if (tiny.width !== w || tiny.height !== h) { tiny.width = w; tiny.height = h; tctx.imageSmoothingQuality = "medium"; motion.reset(); }
  tctx.drawImage(v, 0, 0, w, h);
  const k = w / W, X = (x) => (mirror ? W - x : x) * k, known = body.t > -1e8;
  const b = known
    ? { x: X(body.x), y: body.y * k, w: Math.max(w * 0.12, body.w * k), hx: X(head?.x ?? body.x), hy: (head?.y ?? body.y - body.w * 0.6) * k }
    : { x: w / 2, y: h * 0.55, w: w * 0.3, hx: w / 2, hy: h * 0.3 };
  const { data } = tctx.getImageData(0, 0, w, h);
  state.small.push({ t, data, w, h });
  if (state.small.length > 8) state.small.shift();
  const m = motion.step(data, w, h, t / 1000, b);
  if (!m.fresh) return;
  state.move = m.speed;
  state.moveX = mirror ? -m.x : m.x;
  judge(now);
}

// The speed on the bar, and is it a HUSS? The hands' own speed counts. Movement
// in the picture fills in when they're out of sight: fully when neither hand is
// seen, for half when only one is. On a busy or weak device the tracking can
// get too slow to follow a quick hand; then movement always counts, and more.
const FILL_IN = [1, 0.5, 0], TOO_SLOW = 12, WHEN_SLOW = 1.6;
function judge(now) {
  const age = now - state.handsAt, hand = age < Math.max(90, tracker.ms * 1.6) ? hands.speed : 0;
  const slow = state.fps > 0 && state.fps < TOO_SLOW;
  state.speed = Math.max(hand, state.move * (slow ? WHEN_SLOW : FILL_IN[age < 300 ? hands.count : 0]));
  state.meter = Math.max(state.meter, state.speed);
  if (state.pending && now - state.pending.now < 170) state.pending.e.peak = Math.max(state.pending.e.peak, state.speed);
  if (trigger.update(now / 1000, state.speed, settings.trigger)) onThrow({ peak: state.speed, x: state.moveX }, now);
}

function onThrow(e, now) {
  finishThrow();
  audio.play(e.peak);
  state.hot = now;
  const { body, W, H, k } = state, known = body.t > -1e8, cx = known ? body.x : W / 2, cy = known ? body.y : H * 0.55, bw = known ? body.w : W * 0.3;
  // The sticker goes to the hand that did it: the faster one, or the one that's
  // furthest out if both did. No hand in sight? To the side that moves most.
  const [a, b] = SIDES.map((s) => hands[s]).filter((h) => h && now - h.at < 350).sort((p, q) => Math.abs(q.x - cx) - Math.abs(p.x - cx));
  const h = b && b.speed > a.speed * 1.6 ? b : a, dir = h ? Math.sign(h.x - cx) || 1 : Math.sign(e.x) || 1;
  if (h) h.hit = now;
  addPop(h ? h.x + dir * bw * 0.35 : cx + dir * bw * 1.2, (h ? h.y : cy + bw * 0.2) + (Math.random() - 0.35) * 90 * k, now, e.peak);
  e.both = e.peak > settings.trigger * 1.8;
  state.pending = { e, now, dir: dir > 0 ? "right" : "left" };
}

// Count and log a throw a moment later, once its top speed is known.
function finishThrow() {
  const p = state.pending;
  if (!p) return;
  state.pending = null;
  const v = p.e.peak;
  state.best = Math.max(state.best, v);
  if (p.e.both) state.dabs++; else state.half++;
  log(`${p.e.both ? "DAB!" : "HALF DAB!"} ${p.dir} swipe  /  ${v.toFixed(1)} shoulders/s  /  ~${(v * SHOULDER_M).toFixed(1)} m/s`, p.e.both ? "dab" : "hit");
}

/* ------------------------------------------------------------------ stickers */

const popFont = (z) => `600 ${z}px Fredoka, "Arial Rounded MT Bold", system-ui, sans-serif`;

// Each sticker is painted once, then stamped every frame.
function paintSticker(text, z, color) {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  const style = () => {
    g.font = popFont(z);
    if ("letterSpacing" in g) g.letterSpacing = `${z * 0.075}px`;
    g.textAlign = "center"; g.textBaseline = "middle"; g.lineJoin = "round";
  };
  style();
  c.width = Math.ceil(g.measureText(text).width + z * 0.5);
  c.height = Math.ceil(z * 1.35);
  style(); // resizing a canvas resets it
  const x = c.width / 2 + z * 0.0375, y = c.height / 2 + z * 0.03;
  g.strokeStyle = INK;
  g.lineWidth = z * 0.17;
  g.strokeText(text, x, y);
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = z * 0.05;
  g.strokeText(text, x, y);
  g.fillText(text, x, y);
  return c;
}

function addPop(x, y, now, power) {
  const { W, H, k } = state, z = clamp(100 + power * 2, 106, 134) * k;
  state.color = (state.color + 1) % STICKERS.length;
  const img = paintSticker(settings.word, z, STICKERS[state.color]), half = img.width / 2;
  const fit = (px, py) => ({ x: clamp(px, half, Math.max(half, W - half)), y: clamp(py, z * 0.9, H - z * 0.75) });
  // Land near the hand, but not on top of the last sticker.
  let best = fit(x, y), room = -1;
  for (let i = 0; i < 7; i++) {
    const c = fit(x + (i ? (Math.random() - 0.5) * 120 * k : 0), y + (i ? (Math.random() - 0.5) * 340 * k : 0));
    const r = Math.min(300 * k, ...state.pops.map((p) => Math.hypot((p.x - c.x) * 0.6, p.y - c.y)));
    if (r > room + (i ? 25 * k : 0)) { room = r; best = c; }
  }
  state.pops.push({ ...best, img, born: now, rot: (Math.random() - 0.5) * 0.5 });
  if (state.pops.length > 24) state.pops.shift();
}

const POP_LIFE = 900;
function drawPop({ x, y, img, born, rot }, now) {
  const age = now - born;
  if (age < 0 || age > POP_LIFE) return;
  // Slams in big, settles fast, fades at the end.
  const s = 1 + 0.42 * Math.max(0, 1 - age / 120) ** 2;
  ctx.save();
  ctx.globalAlpha = age < 580 ? 1 : 1 - (age - 580) / (POP_LIFE - 580);
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.scale(s, s);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  ctx.restore();
}

/* ------------------------------------------------------------------- drawing */

function tag(x, y, text, { size = 17, h = 32, accent = GREEN, right = false, alpha = 1 } = {}) {
  const k = state.k;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `600 ${size * k}px Barlow, "Segoe UI", system-ui, sans-serif`;
  if ("letterSpacing" in ctx) ctx.letterSpacing = `${0.8 * k}px`;
  const w = Math.ceil(ctx.measureText(text).width + 23 * k);
  if (right) x -= w;
  ctx.fillStyle = "rgba(34,37,43,.9)";
  ctx.fillRect(x, y, w, h * k);
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, 3 * k, h * k);
  ctx.fillStyle = "#eceef1";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 13 * k, y + (h / 2 + 1) * k);
  ctx.restore();
  return w;
}

function drawHand(side, now) {
  const h = hands[side], k = state.k;
  if (!h || !(now - h.at < 260)) return;
  const color = side === "Left" ? GREEN : PURPLE, r = h.size / 2;
  const x0 = h.left - r, y0 = h.top - r, x1 = h.left + r, y1 = h.top + r;
  if (x1 < 0 || x0 > state.W || y1 < 0 || y0 > state.H) return;
  ctx.save();
  ctx.globalAlpha = clamp(1 - (now - h.at - 90) / 170, 0, 1);
  const flash = 1 - (now - (h.hit ?? -1e9)) / 200;
  ctx.fillStyle = ctx.strokeStyle = color;
  if (flash > 0) { const a = ctx.globalAlpha; ctx.globalAlpha = a * flash * 0.25; ctx.fillRect(x0, y0, h.size, h.size); ctx.globalAlpha = a; }
  ctx.lineWidth = 1.6 * k;
  ctx.strokeRect(x0, y0, h.size, h.size);
  const L = h.size * 0.15;
  ctx.lineWidth = 5 * k;
  ctx.beginPath();
  ctx.moveTo(x0, y0 + L); ctx.lineTo(x0, y0); ctx.lineTo(x0 + L, y0);
  ctx.moveTo(x1 - L, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + L);
  ctx.moveTo(x1, y1 - L); ctx.lineTo(x1, y1); ctx.lineTo(x1 - L, y1);
  ctx.moveTo(x0 + L, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - L);
  ctx.stroke();
  const alpha = ctx.globalAlpha;
  ctx.restore();
  tag(x0 - 2 * k, Math.max(0, y0 - 37 * k), side, { accent: color, alpha });
}

function drawHUD(now) {
  const { W, H, k } = state, m = 22 * k, two = (n) => String(n).padStart(2, "0");
  tag(m, m, "DAB TRACKING");
  tag(m, m + 42 * k, `DABS ${two(state.dabs)}  /  HALF ${two(state.half)}  /  BEST ${state.best.toFixed(1)} SHOULDERS/S`, { accent: YELLOW });
  tag(W - m, m, state.fps.toFixed(1), { right: true });
  let row = m + 42 * k;
  if (recorder) {
    const s = Math.floor((now - recStart) / 1000);
    tag(W - m, row, `REC ${two(Math.floor(s / 60))}:${two(s % 60)}`, { right: true, accent: Math.floor(now / 500) % 2 ? "#5a2a2a" : RED });
    row += 42 * k;
  }
  if (state.dimSince && now - state.dimSince > 1500) tag(W - m, row, "DARK ROOM  /  TURN ON A LIGHT", { right: true, accent: YELLOW });

  const bw = 262 * k, bh = 14 * k, by = H - m - 23 * k, speed = settings.trigger;
  tag(m, by - 46 * k, "WRIST SPEED");
  const hot = now - state.hot < 160 || state.meter >= speed;
  ctx.fillStyle = INK;
  ctx.fillRect(m, by, bw, bh);
  ctx.fillStyle = hot ? YELLOW : GREEN;
  ctx.fillRect(m, by, bw * clamp(state.meter / (speed * 2), 0.015, 1), bh);
  ctx.fillStyle = "#fff";
  ctx.fillRect(m + bw / 2 - 1.5 * k, by - 6 * k, 3 * k, bh + 12 * k);

  let status = "READY  /  Q TO EXIT", accent = GREEN;
  if (state.frozen) { status = state.frozenBlank ? "BLANK PICTURE  /  OPEN THE SHUTTER" : "NO LIVE PICTURE  /  PICK ANOTHER CAMERA"; accent = RED; }
  else if (now - state.seen > 900) { status = "STEP INTO VIEW  /  HEAD AND SHOULDERS"; accent = YELLOW; }
  else if (now - state.faceAt > 900) { status = "TILT THE CAMERA UP  /  I CAN'T SEE YOUR FACE"; accent = YELLOW; }
  else if (state.body.w > Math.max(W * 0.62, H * 0.45)) { status = "MOVE BACK A LITTLE  /  ARMS IN VIEW"; accent = YELLOW; }
  tag(m + bw + 18 * k, by - 9 * k, status, { accent });
}

let lastDraw = 0;
function render(now) {
  const dt = Math.min(0.1, (now - lastDraw) / 1000), { W, H } = state;
  lastDraw = now;
  // Show the exact frame the boxes were worked out on, so they stick to the
  // hands. If tracking falls behind, show the live camera instead.
  const src = state.shown && now - state.shownAt < 200 ? state.shown : els.video;
  if (state.mirror) ctx.setTransform(-1, 0, 0, 1, W, 0);
  try { ctx.drawImage(src, 0, 0, W, H); } catch { /* camera is switching */ }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawHand("Left", now);
  drawHand("Right", now);
  state.pops = state.pops.filter((p) => now - p.born < POP_LIFE);
  for (const p of state.pops) drawPop(p, now);
  state.meter = Math.max(state.speed, state.meter * Math.exp(-9 * dt));
  drawHUD(now);
}

// Each tracked frame is drawn as soon as it's ready (see onResult). Drawing any
// more often would only take graphics power away from the tracking, so this just
// fills in when results are slow, and does the housekeeping.
function tick() {
  if (!state.running) return;
  requestAnimationFrame(tick);
  const now = performance.now();
  if (now - lastDraw > 60) render(now);
  if (state.pending && now - state.pending.now > 170) finishThrow();
  checkFrozen(now);
}

/* -------------------------------------------------------------------- camera */

let cameras = [];
// Cameras that are really another device or an app: Windows Phone Link's
// "connected camera", OBS, DroidCam and friends. Used only if you pick one.
const VIRTUAL_CAM = /virtual|phone link|cross.?device|connected camera|\bobs\b|snap camera|manycam|xsplit|droidcam|iriun|epoccam|\bcamo\b|\bndi\b|broadcast|redmi|xiaomi|\bpoco\b|galaxy|pixel \d|iphone|oneplus|oppo|vivo|realme|motorola|\bnokia\b/i;
const currentCamId = () => stream?.getVideoTracks()[0]?.getSettings?.().deviceId || "";

async function openCamera(deviceId) {
  const base = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
  const attempts = [];
  if (deviceId) attempts.push({ ...base, deviceId: { exact: deviceId } });
  attempts.push({ ...base, facingMode: "user" }, true);
  let lastErr;
  for (const video of attempts) {
    try { return await navigator.mediaDevices.getUserMedia({ video, audio: false }); } catch (err) {
      lastErr = err;
      if (err?.name === "NotAllowedError" || err?.name === "SecurityError") throw err;
    }
  }
  throw lastErr;
}

async function attachStream(s) {
  stopStream();
  stream = s;
  const track = s.getVideoTracks()[0], info = track.getSettings?.() || {};
  // Mirror selfie cameras (and webcams, which don't say); don't mirror a back camera.
  state.mirror = !(info.facingMode === "environment" || /back|rear|environment/i.test(track.label));
  resetFrozen();
  track.addEventListener("ended", () => {
    if (!state.running || stream !== s) return;
    stop();
    setIntroStatus("The camera was disconnected. Plug it back in and press Start again.", true);
  });
  els.video.srcObject = s;
  await els.video.play().catch(() => {});
  if (!els.video.videoWidth) await Promise.race([new Promise((r) => els.video.addEventListener("loadedmetadata", r, { once: true })), sleep(3000)]);
  watchFrames();
  return track;
}

// Called for every new camera frame.
let watch = 0;
function watchFrames() {
  const me = ++watch, v = els.video;
  let last = -1, lastTaken = 0;
  const onFrame = (now, meta) => {
    if (me !== watch) return;
    next();
    if (!state.running) return;
    if (!meta) { if (v.currentTime === last) return; last = v.currentTime; }
    const t = performance.now();
    if (state.lastCam) state.camFps = state.camFps * 0.95 + (1000 / Math.max(5, t - state.lastCam)) * 0.05;
    state.lastCam = t;
    checkLight(t);
    // When the picture was taken, not when it got here: keeps speeds accurate.
    const taken = [meta?.captureTime, meta?.presentationTime].find((x) => Number.isFinite(x) && x > lastTaken && t - x >= -20 && t - x < 500);
    lastTaken = taken ?? Math.max(lastTaken + 1, t);
    feel(lastTaken, t);
    tracker.send(lastTaken);
  };
  const next = () => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(onFrame) : requestAnimationFrame((n) => onFrame(n)));
  next();
}

// Webcams slow down and blur everything when it's dark. Say so.
function checkLight(t) {
  if (state.camFps > 0 && state.camFps < 21 && t - state.startedAt > 4000) state.dimSince ||= t;
  else if (state.camFps > 23) state.dimSince = 0;
  if (state.dimSince && t - state.dimSince > 1500 && !state.dimTold) {
    state.dimTold = true;
    log(`Your camera is only sending ${Math.round(state.camFps)} frames a second, usually because the room is dark. More light = sharper hands.`, "err");
  }
}

async function refreshCameras() {
  try { cameras = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput"); } catch { cameras = []; }
  const current = currentCamId() || settings.camera;
  els.camSelect.replaceChildren(...(cameras.length ? cameras : [{ deviceId: "", label: "" }]).map((d, i) => {
    const o = document.createElement("option");
    o.value = d.deviceId;
    o.textContent = d.label || (cameras.length ? `Camera ${i + 1}` : "Default camera");
    return o;
  }));
  const want = [current, settings.camera].find((id) => id && cameras.some((d) => d.deviceId === id));
  if (want) els.camSelect.value = want;
  els.flipBtn.hidden = cameras.length < 2;
}

// Spot a camera that isn't sending a live picture: a real sensor always has a
// little noise, so two samples are never pixel-identical. A placeholder image
// (like Windows' "phone disconnected" picture) is.
const probe = document.createElement("canvas");
probe.width = 160; probe.height = 90;
const pctx = probe.getContext("2d", { willReadFrequently: true });
pctx.imageSmoothingEnabled = false;
let lastProbe = null, lastProbeT = 0, frozenSince = 0;
const triedCams = new Set();

function resetFrozen() {
  lastProbe = null;
  frozenSince = 0;
  state.frozen = state.frozenBlank = false;
}

function checkFrozen(now) {
  // Look often at the start, then only now and then: reading pixels isn't free.
  if (now - lastProbeT < (now - state.startedAt < 8000 || frozenSince ? 400 : 3000)) return;
  lastProbeT = now;
  const v = els.video;
  let still = false;
  if (!v.videoWidth) still = true;
  else {
    let d;
    try { pctx.drawImage(v, 0, 0, probe.width, probe.height); d = pctx.getImageData(0, 0, probe.width, probe.height).data; } catch { return; }
    if (lastProbe) {
      const n = d.length / 4;
      let diff = 0, sum = 0, sum2 = 0;
      for (let i = 0; i < d.length; i += 4) {
        diff += Math.abs(d[i] - lastProbe[i]) + Math.abs(d[i + 1] - lastProbe[i + 1]) + Math.abs(d[i + 2] - lastProbe[i + 2]);
        const y = (d[i] + d[i + 1] + d[i + 2]) / 3;
        sum += y; sum2 += y * y;
      }
      const mean = sum / n;
      still = diff / (n * 3) < 0.05;
      // One flat colour is a closed shutter; a picture is a placeholder.
      state.frozenBlank = Math.sqrt(Math.max(0, sum2 / n - mean * mean)) < 3;
    }
    lastProbe = new Uint8ClampedArray(d);
  }
  if (!still) { frozenSince = 0; state.frozen = false; return; }
  frozenSince ||= now;
  if (now - frozenSince > 2500 && !state.frozen) { state.frozen = true; onFrozen(); }
}

function onFrozen() {
  const label = stream?.getVideoTracks()[0]?.label || "This camera";
  if (state.frozenBlank) return log(`“${label}” shows a blank picture. Open its privacy shutter or turn on a light.`, "err");
  log(`“${label}” isn't sending a live picture. It's probably a phone or virtual camera that isn't connected.`, "err");
  if (settings.camera) return log("Pick another one under Camera.", "dim");
  triedCams.add(currentCamId());
  const next = betterCamera(triedCams);
  if (!next) return log("There's no other camera to try. Plug one in, or pick one under Camera.", "dim");
  log(`Trying “${next.label || "the next camera"}”…`, "dim");
  triedCams.add(next.deviceId);
  switchCamera(next.deviceId, false);
}

// A real camera rather than a phone / virtual one, front-facing if possible.
function betterCamera(skip = new Set()) {
  const ok = cameras.filter((d) => d.deviceId && !skip.has(d.deviceId) && !VIRTUAL_CAM.test(d.label));
  return ok.find((d) => !/back|rear|environment/i.test(d.label)) || ok[0];
}

async function switchCamera(deviceId, picked = true) {
  if (picked) { settings.camera = deviceId; saveSettings(); }
  if (!state.running) return;
  if (recorder) stopRecording();
  const prevId = currentCamId();
  stopStream(); // many phones can't open the back camera while the front one is on
  let s = null;
  try { s = await openCamera(deviceId); } catch (err) {
    console.error(err);
    log("Couldn't switch to that camera. It may be in use by another app.", "err");
    try { s = await openCamera(prevId); } catch { /* handled below */ }
  }
  if (!s) { stop(); return setIntroStatus("Lost the camera while switching. Press Start again.", true); }
  const track = await attachStream(s);
  setupCanvas();
  resetTracking();
  log(`Camera: ${track.label || "camera"} (${els.video.videoWidth}×${els.video.videoHeight}).`, "dim");
  refreshCameras();
}

function stopStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  els.video.srcObject = null;
}

/* -------------------------------------------------------------- start / stop */

function setIntroStatus(text, isError = false) {
  els.introStatus.textContent = text;
  els.introStatus.classList.toggle("err", isError);
}

// The long side of the canvas is always 1280, so tall phone cameras and wide
// webcams both work.
function setupCanvas() {
  const vw = els.video.videoWidth || 1280, vh = els.video.videoHeight || 720, scale = 1280 / Math.max(vw, vh);
  const W = Math.round(vw * scale), H = Math.round(vh * scale);
  if (els.canvas.width !== W || els.canvas.height !== H) { els.canvas.width = W; els.canvas.height = H; }
  Object.assign(state, { W, H, k: Math.min(W, H) / 720 });
  els.viewport.style.aspectRatio = `${W} / ${H}`;
}

function resetTracking() {
  motion.reset();
  trigger.reset();
  skin.reset();
  hands.reset();
  state.shown?.close?.();
  Object.assign(state, { body: new Shoulders(), pops: [], meter: 0, speed: 0, move: 0, handsAt: -1e9, head: null, small: [], pending: null, shown: null, lastResult: 0, lastCam: 0, camFps: 0, dimSince: 0, startedAt: performance.now(), seen: performance.now(), faceAt: performance.now() });
}

async function start() {
  if (state.running) return;
  els.startBtn.disabled = true;
  audio.ensure(); // sound has to be unlocked inside the click
  warmUp();
  try {
    if (!window.isSecureContext) throw Object.assign(new Error("insecure"), { name: "InsecureContext" });
    if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera support"), { name: "NoSupport" });
    setIntroStatus("Waiting for camera permission…");
    triedCams.clear();
    // On a return visit the names are already visible, so a phone / virtual
    // camera doesn't even need to be opened.
    await refreshCameras();
    let first = settings.camera;
    if (!first && cameras.some((d) => VIRTUAL_CAM.test(d.label))) first = betterCamera()?.deviceId || "";
    let track = await attachStream(await openCamera(first));
    await refreshCameras();
    if (!settings.camera && VIRTUAL_CAM.test(track.label) && betterCamera()) {
      const skipped = track.label;
      stopStream();
      track = await attachStream(await openCamera(betterCamera().deviceId));
      log(`Skipped “${skipped}” (a phone / virtual camera) and used “${track.label}”.`, "dim");
      refreshCameras();
    }

    setIntroStatus("Getting the body tracking ready… (first time takes a few seconds)");
    await tracker.ready;
    await Promise.race([Promise.all([document.fonts.load(popFont(64)), document.fonts.load("600 17px Barlow")]), sleep(2500)]).catch(() => {});

    setupCanvas();
    resetTracking();
    state.fps = 0;
    els.intro.hidden = true;
    state.running = true;
    log(`Camera: ${track.label || "default"} (${els.video.videoWidth}×${els.video.videoHeight}).`, "dim");
    log("Stand back so your upper body and arms are in view. Throw both arms to one side, then the other. Press Q or Escape to quit.");
    requestAnimationFrame(tick);
  } catch (err) {
    console.error(err);
    stopStream();
    const msg = {
      NotAllowedError: "Camera access was blocked. Allow the camera for this page, then press Start again. If it opened inside another app, like Instagram, open it in your normal browser instead.",
      NotFoundError: "No camera found. Plug one in and press Start again.",
      NotReadableError: "The camera is busy in another app (Zoom, Teams, OBS…). Close it there, then press Start again.",
      OverconstrainedError: "That camera isn't available any more. Pick another one under Camera, then press Start.",
      InsecureContext: "Cameras only work on https:// or localhost. Run npm start and open the address it prints.",
      NoSupport: "The camera can't be used in here. Open this page in Chrome, Edge or Safari instead of inside another app.",
    }[err?.name] || "Couldn't start. Check your camera and internet connection, then try again.";
    setIntroStatus(msg, true);
    log(msg, "err");
  } finally {
    els.startBtn.disabled = false;
  }
}

function stop() {
  if (!state.running) return;
  finishThrow();
  if (recorder) stopRecording();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  state.running = false;
  stopStream();
  resetTracking();
  const n = state.dabs + state.half;
  els.startBtn.textContent = "Start again";
  setIntroStatus(`${n} huss${n === 1 ? "" : "es"}, best ${state.best.toFixed(1)} shoulders/s.`);
  els.intro.hidden = false;
  log("Camera stopped.", "dim");
}

/* ----------------------------------------------------------------- recording */

let recorder = null, recChunks = [], recStart = 0;

function startRecording() {
  if (!state.running) return log("Start the camera first, then hit Rec clip.", "dim");
  const mime = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    .find((t) => window.MediaRecorder?.isTypeSupported?.(t));
  if (!mime || !els.canvas.captureStream) return log("Recording isn't supported in this browser.", "err");
  audio.ensure();
  const picture = els.canvas.captureStream(30).getVideoTracks();
  try {
    recorder = new MediaRecorder(new MediaStream([...picture, ...audio.rec.stream.getAudioTracks()]), { mimeType: mime, videoBitsPerSecond: 8_000_000 });
  } catch (err) {
    console.error(err);
    recorder = null;
    return log("Couldn't start recording.", "err");
  }
  recChunks = [];
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  recorder.onstop = () => {
    picture.forEach((t) => t.stop()); // or the browser keeps copying every frame
    const blob = new Blob(recChunks, { type: mime.split(";")[0] });
    const d = new Date(), p = (n) => String(n).padStart(2, "0"), a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `huss-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${mime.startsWith("video/mp4") ? "mp4" : "webm"}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
    log(`Saved ${a.download} (${(blob.size / 1e6).toFixed(1)} MB).`, "hit");
  };
  recorder.start(250);
  recStart = performance.now();
  els.recBtn.classList.add("on");
  els.recLabel.textContent = "Stop";
  log("Recording… press R or Stop to save the clip.", "dim");
}

function stopRecording() {
  if (!recorder) return;
  recorder.stop();
  recorder = null;
  els.recBtn.classList.remove("on");
  els.recLabel.textContent = "Rec clip";
}

/* ------------------------------------------------------------------ controls */

function resetCounts() {
  Object.assign(state, { dabs: 0, half: 0, best: 0 });
  log("Counters reset.", "dim");
}

function toggleFullscreen() {
  if (!document.fullscreenEnabled) return;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else els.viewport.requestFullscreen().catch(() => {});
}

function toggleSoundPanel(open = els.soundPanel.hidden) {
  els.soundPanel.hidden = !open;
  els.soundBtn.setAttribute("aria-expanded", String(open));
}

els.trigger.value = settings.trigger;
els.triggerVal.textContent = settings.trigger.toFixed(1);
els.word.value = settings.word;
els.fsBtn.hidden = !document.fullscreenEnabled;
els.tabBtn.hidden = !navigator.mediaDevices?.getDisplayMedia; // phones can't share a tab

els.trigger.addEventListener("input", () => {
  settings.trigger = parseFloat(els.trigger.value);
  els.triggerVal.textContent = settings.trigger.toFixed(1);
  saveSettings();
});
els.word.addEventListener("input", () => {
  settings.word = els.word.value.toUpperCase().replace(/[^A-Z0-9!?' ]/g, "").slice(0, 10).trim() || "HUSS";
  saveSettings();
});
els.startBtn.addEventListener("click", start);
els.playBtn.addEventListener("click", () => audio.demo());
els.soundBtn.addEventListener("click", () => toggleSoundPanel());
els.tabBtn.addEventListener("click", fromTab);
els.micBtn.addEventListener("click", fromMic);
els.fileBtn.addEventListener("click", () => els.fileInput.click());
els.fileInput.addEventListener("change", () => { const f = els.fileInput.files[0]; if (f) loadAudioFile(f); els.fileInput.value = ""; });
els.voiceBtn.addEventListener("click", () => { audio.useVoice(); store.del("sound"); updateSoundUI(); log("Back to the built-in HUSS.", "dim"); audio.demo(); });
els.camSelect.addEventListener("change", () => switchCamera(els.camSelect.value));
els.flipBtn.addEventListener("click", () => {
  if (cameras.length < 2) return;
  const i = cameras.findIndex((d) => d.deviceId === els.camSelect.value), next = cameras[(i + 1) % cameras.length];
  els.camSelect.value = next.deviceId;
  switchCamera(next.deviceId);
});
els.resetBtn.addEventListener("click", resetCounts);
els.fsBtn.addEventListener("click", toggleFullscreen);
els.recBtn.addEventListener("click", () => (recorder ? stopRecording() : startRecording()));
els.video.addEventListener("resize", () => { if (state.running) setupCanvas(); }); // phone rotated
navigator.mediaDevices?.addEventListener?.("devicechange", refreshCameras);

window.addEventListener("keydown", (e) => {
  if ((e.target instanceof Element && e.target.matches("input, textarea, select")) || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "q" || key === "escape") stop();
  else if (key === "r") recorder ? stopRecording() : startRecording();
  else if (key === "x") resetCounts();
  else if (key === "f") toggleFullscreen();
});

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
window.addEventListener("dragenter", (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; els.drop.hidden = false; });
window.addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
window.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) els.drop.hidden = true; });
window.addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  els.drop.hidden = true;
  const f = e.dataTransfer.files[0];
  if (f && (/^(audio|video)\//.test(f.type) || /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm|mp4)$/i.test(f.name))) loadAudioFile(f);
  else log("That isn't an audio file. Drop an mp3, wav, m4a or mp4.", "err");
});

log("HUSS · dab tracking", "dim");
updateSoundUI();
loadSavedSound();
refreshCameras();

// The tracking is a big download. It starts as soon as somebody touches the app,
// so it's usually ready when they press Start, but people (and search engines)
// who only read the page don't have to load it.
function warmUp() {
  if (tracker.ready) return;
  if (!state.running && !els.startBtn.disabled) setIntroStatus("Loading body tracking…");
  tracker.start();
  tracker.ready.then(
    () => { if (!state.running && !els.startBtn.disabled) setIntroStatus("Ready. Everything runs on your device; the video never leaves it."); },
    (err) => { console.error(err); setIntroStatus("Couldn't load the body tracking. Check your internet connection and reload.", true); },
  );
}
for (const event of ["pointerover", "pointerdown", "focusin"]) document.querySelector(".window").addEventListener(event, warmUp, { once: true, passive: true });
window.addEventListener("keydown", warmUp, { once: true });

// Handy for poking at it from the dev console.
window.__huss = { state, settings, audio, motion, trigger, skin, hands, tracker };
