// Finds the shoulders, elbows and hands in each camera frame.
//
// This follows the whole body rather than the fingers. When an arm is thrown
// fast the hand turns into a blur and finger tracking loses it, but the body
// model still knows where the arm is going.
//
// It runs in a Web Worker so the page keeps drawing smoothly while it thinks.
// (If a browser can't do that, app.js imports this file and runs it directly.)

import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/vision_bundle.mjs";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MODEL = (size) => `https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_${size}/float16/1/pose_landmarker_${size}.task`;

// Best first. The "lite" model is only a last resort: it's barely quicker on
// most devices, and it loses the arms when you sit close to the camera. The
// full model at half the frame rate still beats it.
const PLANS = [
  { size: "full", delegate: "GPU" },
  { size: "full", delegate: "CPU" },
  { size: "lite", delegate: "CPU" },
];
const LIGHT = { size: "lite", delegate: "GPU" };
const TOO_SLOW = 130; // ms per frame

// The body model steadies its points over time, and takes fast back-and-forth
// for jitter, so exactly the move this page is about came out far too slow.
// How much it steadies depends on the time between frames, so a clock that runs
// this much faster stops it. (hands.js steadies the boxes itself, when they're
// still.)
const CLOCK = 30;

const inWorker = typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope;

// The body points the app needs, in this order (see P in app.js).
const KEEP = [0, 7, 8, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

export async function createTracker(report = () => {}) {
  const files = await FilesetResolver.forVisionTasks(WASM, inWorker);
  let loads = 0;
  let plan = null, model = null, times = [], lastT = 0, swapping = null, settled = false, before = null, slow = 0;

  async function load(p) {
    // The engine's loader only works once per address in a worker, so each
    // extra load needs its own.
    const own = loads++ ? { ...files, wasmLoaderPath: `${files.wasmLoaderPath}?load=${loads}` } : files;
    const m = await PoseLandmarker.createFromOptions(own, {
      baseOptions: { modelAssetPath: MODEL(p.size), delegate: p.delegate },
      ...(typeof OffscreenCanvas !== "undefined" && p.delegate === "GPU" ? { canvas: new OffscreenCanvas(1, 1) } : {}),
      runningMode: "VIDEO",
      numPoses: 1,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.4,
      minTrackingConfidence: 0.4,
    });
    // The first run compiles GPU code and can take seconds. Get it over with now.
    const c = new ImageData(256, 256);
    m.detectForVideo(c, 1);
    m.detectForVideo(c, 2);
    return m;
  }

  // Use the first plan that works on this device.
  let error;
  for (const p of PLANS) {
    try { model = await load(p); plan = p; break; } catch (e) { error = e; console.warn(`Tracker: ${p.size} on ${p.delegate} failed.`, e); }
  }
  if (!model) throw error;
  report({ type: "ready", ...plan });

  function swap(to) {
    swapping = load(to).then((m) => {
      const old = model;
      model = m; plan = to; times = []; lastT = 2; // each model has its own clock
      old.close();
      report({ type: "swapped", ...plan });
    }).catch((e) => { settled = true; console.warn(`Tracker: couldn't switch to ${to.size} on ${to.delegate}.`, e); }).finally(() => { swapping = null; });
  }

  // Hopelessly slow for a good while? Try the light model. If that isn't much
  // quicker, the model wasn't the problem (the device is just busy), so return
  // to the good one for good.
  function review(ms) {
    if (settled || swapping || plan.delegate !== "GPU") return;
    if (before) {
      if (ms > before.ms * 0.6) swap(before.plan);
      settled = true;
    } else if ((slow = ms > TOO_SLOW ? slow + 1 : 0) >= 3) {
      before = { ms, plan };
      swap(LIGHT);
    }
  }

  return {
    // frame: ImageBitmap / VideoFrame / video. t: milliseconds, always increasing.
    detect(frame, t) {
      lastT = Math.max(lastT + 1, t * CLOCK);
      const t0 = performance.now();
      const r = model.detectForVideo(frame, lastT);
      const ms = performance.now() - t0;
      times.push(ms);
      if (times.length >= 40) {
        const mid = [...times].sort((a, b) => a - b)[times.length >> 1];
        times = [];
        review(mid);
      }
      const p = r.landmarks?.[0];
      return { ms, points: p ? KEEP.map((i) => [p[i].x, p[i].y, p[i].visibility ?? 1]) : null };
    },
  };
}

if (inWorker) {
  let tracker = null;
  const ready = createTracker((m) => self.postMessage(m)).then(
    (t) => { tracker = t; },
    (e) => self.postMessage({ type: "failed", message: String(e?.message || e) }),
  );
  self.onmessage = async ({ data }) => {
    await ready;
    if (!tracker) return;
    let out = { ms: 0, points: null };
    try { out = tracker.detect(data.frame, data.t); } catch (e) { console.warn("Tracker:", e); }
    data.frame.close();
    self.postMessage({ type: "result", id: data.id, t: data.t, ...out });
  };
}
