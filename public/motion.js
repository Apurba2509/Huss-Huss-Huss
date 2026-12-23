// Measures how much the arms are moving by looking at what changes in the
// picture itself.
//
// Hand speed (hands.js) is the better measure, but it needs to see the hands.
// Sit close and throw your arms, and they leave the picture; in a dim or blurry
// one they can get lost. The movement is still there, so this fills in then. It
// also tells whether the picture really changed where a hand seems to have
// moved (see changed()).
//
// It works on a tiny grey copy of the frame (160 pixels wide), so it takes
// about a millisecond and never falls behind the camera.

const WIDE = 160;
const AGO = 0.05; // s: always measure over this long, so uneven or repeated camera frames don't matter
const NOISE = 8; // a change counts when it's this many times what the calmest fifth of the picture does
const FULL = 0.1; // a change this share of the picture's contrast counts fully
const GRAIN = 28; // how much to make up for movement that gets lost in a noisy picture
const KEEP = 6; // how many past pictures to hold on to
const SCALE = 1.35; // makes the outcome read roughly like shoulder widths per second

// Where a throw happens, in shoulder widths from the middle of the shoulders:
// how far it spreads sideways and up and down, and how far below them it sits.
const ACROSS = 1.1, UPDOWN = 0.6, LOWER = 0.35;
const upTo = (z) => 1 / (1 + Math.exp(-1.7 * z)); // share of a bell curve left of z

// How much of a throw could be seen from here? All of it when you stand back,
// a fifth when you sit close and your arms leave the picture.
function inView({ x, y, w: s }, w, h) {
  const across = upTo((w - x) / s / ACROSS) - upTo(-x / s / ACROSS);
  const updown = upTo(((h - y) / s - LOWER) / UPDOWN) - upTo((-y / s - LOWER) / UPDOWN);
  return Math.max(0.1, across * updown);
}

export class Motion {
  constructor() { this.reset(); }

  reset() {
    this.past = []; // { t, Y }, newest last
    this.spare = [];
    this.speed = 0;
    this.contrast = 90;
    this.calm = null; // how noisy this camera is
    this.repeats = 0;
    this.watched = 0; // s
    this.usual = null; // how often each spot moves: fans, TVs, traffic
    this.size = 0;
  }

  // Size of the small frame for a w x h picture.
  static size(w, h) { const s = WIDE / Math.max(w, h); return [Math.max(16, Math.round(w * s)), Math.max(16, Math.round(h * s))]; }

  // rgba: the small frame, taken at t (seconds).
  // body: { x, y, w, hx, hy }: middle of the shoulders, shoulder width and
  // head, all in small-frame pixels. Returns { speed, x, fresh }.
  //   speed: how much is moving. Talking stays under 3, a throw is 5 and up
  //   x: which side it's on, in shoulder widths from the middle
  //   fresh: false when the camera just repeated a picture
  step(rgba, w, h, t, body) {
    const n = w * h;
    if (this.size !== n) {
      this.reset();
      this.size = n;
      this.T = new Float32Array(n); this.D = new Float32Array(n); this.half = new Float32Array(n); this.R = new Float32Array(n);
      this.usual = new Float32Array(n);
      this.moved = [new Uint8Array(n), new Uint8Array(n)]; // where it changed, in the last two comparisons
      this.w = w; this.h = h;
      this.count = new Uint32Array(1024); this.bins = new Uint32Array(256);
    }
    const Y = this.spare.pop() || new Float32Array(n);
    this.#grey(rgba, Y, w, h);

    const newest = this.past[this.past.length - 1];
    const none = { speed: this.speed, x: 0, fresh: false };
    if (newest) {
      if (t <= newest.t || t - newest.t > 0.6) { this.past = []; } // clock jumped or camera paused: start over
      else {
        // The same picture twice (some cameras and drivers repeat frames)? Skip it.
        let same = 0;
        for (let i = 0; i < n; i += 3) same += Math.abs(Y[i] - newest.Y[i]);
        if (same < n * 0.006) { this.spare.push(Y); return none; }
      }
    }
    // The pictures just before and just after "AGO", to blend between.
    let near = null, far = null;
    for (const p of this.past) { if (t - p.t >= AGO) far = p; else if (!near) near = p; }
    this.past.push({ t, Y });
    if (this.past.length > KEEP) this.spare.push(this.past.shift().Y);
    if (!near && !far) return none;
    this.contrast += (this.#spread(Y, w, h, body) - this.contrast) * 0.06;

    const a = near && this.#compare(Y, near.Y, w, h, body, 0);
    // Every real camera frame has its own grain. Far less than usual means it's
    // the last picture sent again, only a touch brighter or shifted.
    if (a?.again) { this.spare.push(this.past.pop().Y); return none; }
    if (far) this.watched += t - newest.t;
    const b = far && this.#compare(Y, far.Y, w, h, body, t - newest.t);
    const last = b || a;
    // Nearly the whole picture changed at once: somebody touched the light or
    // the camera. Forget the old pictures instead of calling it a throw.
    if (last.busy > 0.72) {
      this.past = this.past.slice(-1);
      this.calm += (last.grain - this.calm) * 0.2; // maybe it just got darker and grainier: learn that quickly
      return { speed: (this.speed = 0), x: 0, fresh: true };
    }

    // Over a longer time more changes, but not twice as much, hence the root.
    // And in a grainy, dim picture part of an arm drowns in the noise: make up
    // for that, so a bad webcam reads the same as a good one.
    const at = (r, p) => (r.sum / Math.sqrt((t - p.t) / AGO)) * (1 + GRAIN * Math.min(0.16, r.noise / this.contrast));
    if (a && b) {
      const k = Math.min(1, Math.max(0, (AGO - (t - near.t)) / (near.t - far.t)));
      this.speed = at(a, near) * (1 - k) + at(b, far) * k;
    } else this.speed = b ? at(b, far) : at(a, near);
    return { speed: this.speed, x: last.x, fresh: true, noise: last.noise, contrast: this.contrast };
  }

  // How much moved between two pictures, in arm-sized units.
  // dt: seconds to learn from (0 = only look).
  #compare(Y, before, w, h, body, dt) {
    const n = w * h, P = this.#steady(Y, before, w, h), { T, D, count, usual } = this;

    // Cameras brighten and darken by themselves, and room lights flicker in
    // stripes. Cancel each row's own change in brightness first.
    const all = this.#gain(Y, P, 0, n, 2);
    for (let y = 0; y < h; y++) {
      const g = Math.max(all * 0.88, Math.min(all * 1.14, this.#gain(Y, P, y * w, y * w + w, 1, all)));
      for (let i = y * w, end = i + w; i < end; i++) T[i] = Y[i] - P[i] * g;
    }

    // An arm changes a whole patch the same way, brighter or darker. Noise goes
    // both ways at random, so averaging over a small area cancels it out.
    this.#smooth(T, D, w, h);
    count.fill(0);
    for (let i = 0; i < n; i++) { const d = Math.abs(D[i]); D[i] = d; count[Math.min(1023, (d * 32) | 0)]++; }

    // How noisy is this camera? Judge by the calmest fifth of the picture, and
    // remember it from calm moments: sit close and throw your arms, and nothing
    // in the picture is calm, but that's you moving, not the camera.
    let c = 0, q = 0;
    for (const want = n * 0.2; q < 1023 && c < want; q++) c += count[q];
    q /= 32;
    if (this.calm === null) this.calm = q;
    else if (q < this.calm * 0.4 && this.calm > 0.12) {
      if (++this.repeats > 4) this.calm = q; // not a repeat: the light came on and the grain is gone
      else { this.calm += (q - this.calm) * 0.015; if (!dt) return { again: true }; }
    } else {
      this.repeats = 0;
      this.calm += (q - this.calm) * (q < this.calm ? 0.25 : Math.min(0.3, dt / 4));
    }
    const noise = Math.max(1.6, Math.min(q, this.calm * 1.25 + 0.05) * NOISE);
    // Dim cameras have little contrast, so the same arm changes the numbers
    // less. Count changes relative to the contrast there is.
    const full = Math.max(noise * 0.8, this.contrast * FULL);

    // How often does each spot move? A plain average at first, so a fan is
    // recognised within seconds, then only the last while counts.
    const learn = dt && Math.min(1, dt / Math.min(8, this.watched)), sure = this.watched > 2.5;
    if (dt || !this.watched) this.moved.reverse();
    const map = this.moved[0];
    map.fill(0);
    let sum = 0, side = 0, busy = 0;
    for (let y = 1; y < h - 1; y++) {
      const dy = (y - body.y) / body.w, inY = dy > -2.4 && dy < 2.4;
      for (let x = 1, i = y * w + 1; x < w - 1; x++, i++) {
        const over = D[i] - noise, moving = over > 0;
        if (learn) usual[i] += ((moving ? 1 : 0) - usual[i]) * learn;
        if (!moving) continue;
        map[i] = 1;
        busy++;
        const dx = (x - body.x) / body.w;
        if (!inY || dx < -2.8 || dx > 2.8) continue;
        // Lone specks are noise; real movement comes in patches.
        if ((D[i - 1] > noise) + (D[i + 1] > noise) + (D[i - w] > noise) + (D[i + w] > noise) < 2) continue;
        let m = Math.min(1, over / full);
        // Heads bob and turn all the time; that isn't an arm.
        const ex = (x - body.hx) / body.w, ey = (y - body.hy) / body.w;
        if (ex * ex + ey * ey < 0.14) m *= 0.25;
        // Something that never stops moving isn't a throw.
        if (sure && usual[i] > 0.7) m *= Math.max(0, 1 - (usual[i] - 0.7) * 5);
        sum += m;
        side += m * dx;
      }
    }
    // Measure against the person's size and what can be seen of them, so near
    // and far read the same.
    const size = body.w ** 2 * inView(body, w, h) / SCALE;
    return { sum: sum / size, x: sum ? side / sum : 0, busy: busy / n, noise, grain: q };
  }

  // Share of the spot around x, y (small-frame pixels) that changed just now.
  changed(x, y, radius) {
    if (!this.size) return 0;
    const { w, h } = this, [a, b] = this.moved;
    const x0 = Math.max(1, Math.round(x - radius)), x1 = Math.min(w - 1, Math.round(x + radius)), y0 = Math.max(1, Math.round(y - radius)), y1 = Math.min(h - 1, Math.round(y + radius));
    let n = 0, k = 0;
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { n++; k += a[j * w + i] | b[j * w + i]; }
    return n ? k / n : 0;
  }

  // Grey, softened a little to calm camera noise.
  #grey(rgba, Y, w, h) {
    const T = this.T;
    for (let i = 0, k = 0, n = w * h; i < n; i++, k += 4) T[i] = rgba[k] * 0.3 + rgba[k + 1] * 0.59 + rgba[k + 2] * 0.11;
    for (let y = 0; y < h; y++) {
      const a = (y ? y - 1 : 0) * w, b = y * w, c = (y < h - 1 ? y + 1 : y) * w;
      for (let x = 0; x < w; x++) {
        const l = x ? x - 1 : 0, r = x < w - 1 ? x + 1 : x;
        Y[b + x] = (T[a + l] + T[a + x] + T[a + r] + T[b + l] + T[b + x] * 2 + T[b + r] + T[c + l] + T[c + x] + T[c + r]) / 10;
      }
    }
  }

  // Did the whole picture shift a touch (laptop on a lap, someone typing)?
  // Then line the old picture up with the new one before comparing.
  #steady(Y, P, w, h) {
    let sx = 0, sy = 0;
    for (let round = 0; round < 2; round++) {
      let a = 0, b = 0, d = 0, e = 0, f = 0;
      for (let y = 3; y < h - 3; y += 2) {
        for (let x = 3 + (y & 2) / 2, i = y * w + x; x < w - 3; x += 2, i += 2) {
          const gx = (P[i + 1] - P[i - 1]) / 2, gy = (P[i + w] - P[i - w]) / 2;
          const it = Y[i] - P[i] + gx * sx + gy * sy;
          if (it > 9 || it < -9) continue; // that's something really moving
          a += gx * gx; b += gx * gy; d += gy * gy; e += gx * it; f += gy * it;
        }
      }
      const det = a * d - b * b;
      if (det < 1e3) return P;
      sx += -(d * e - b * f) / det;
      sy += -(a * f - b * e) / det;
    }
    const far = Math.hypot(sx, sy);
    if (far < 0.06 || far > 2.5) return P;
    const R = this.R, x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    let was = 0, is = 0;
    for (let y = 0; y < h; y++) {
      const ya = Math.max(0, Math.min(h - 1, y - y0)) * w, yb = Math.max(0, Math.min(h - 1, y - y0 - 1)) * w;
      for (let x = 0; x < w; x++) {
        const xa = Math.max(0, Math.min(w - 1, x - x0)), xb = Math.max(0, Math.min(w - 1, x - x0 - 1)), i = y * w + x;
        R[i] = (P[ya + xa] * (1 - fx) + P[ya + xb] * fx) * (1 - fy) + (P[yb + xa] * (1 - fx) + P[yb + xb] * fx) * fy;
        if ((i & 3) === 0) { was += Math.min(8, Math.abs(Y[i] - P[i])); is += Math.min(8, Math.abs(Y[i] - R[i])); }
      }
    }
    return is < was * 0.92 ? R : P;
  }

  // How much brighter or darker is this part than before? (middle value)
  #gain(Y, P, from, to, skip, fallback = 1) {
    const { bins } = this;
    bins.fill(0);
    let n = 0;
    for (let i = from; i < to; i += skip) {
      if (P[i] < 10) continue;
      bins[Math.max(0, Math.min(255, ((Y[i] / P[i] - 0.5) * 256) | 0))]++;
      n++;
    }
    if (n < (to - from) / skip / 4) return fallback;
    let c = 0, k = 0;
    for (; k < 255; k++) { if (c + bins[k] >= n / 2) break; c += bins[k]; }
    return 0.5 + (k + (n / 2 - c) / Math.max(1, bins[k])) / 256;
  }

  // 5x5 average, done as rows then columns.
  #smooth(from, to, w, h) {
    const mid = this.half;
    for (let y = 0; y < h; y++) {
      const o = y * w;
      for (let x = 0; x < w; x++) {
        const a = x > 1 ? x - 2 : 0, b = x > 0 ? x - 1 : 0, c = x < w - 1 ? x + 1 : x, d = x < w - 2 ? x + 2 : w - 1;
        mid[o + x] = (from[o + a] + from[o + b] + from[o + x] + from[o + c] + from[o + d]) / 5;
      }
    }
    for (let y = 0; y < h; y++) {
      const o = y * w, a = (y > 1 ? y - 2 : 0) * w, b = (y > 0 ? y - 1 : 0) * w, c = (y < h - 1 ? y + 1 : y) * w, d = (y < h - 2 ? y + 2 : h - 1) * w;
      for (let x = 0; x < w; x++) to[o + x] = (mid[a + x] + mid[b + x] + mid[o + x] + mid[c + x] + mid[d + x]) / 5;
    }
  }

  // Difference between the bright and dark parts around the person.
  #spread(Y, w, h, body) {
    const { bins } = this;
    bins.fill(0);
    const x0 = Math.max(0, (body.x - body.w * 1.6) | 0), x1 = Math.min(w, (body.x + body.w * 1.6) | 0), y0 = Math.max(0, (body.y - body.w * 1.2) | 0), y1 = Math.min(h, (body.y + body.w * 1.5) | 0);
    let n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) { bins[Math.max(0, Math.min(255, Y[y * w + x] | 0))]++; n++; }
    if (n < 20) return this.contrast;
    let c = 0, lo = 0, hi = 0;
    for (let k = 0; k < 256; k++) { c += bins[k]; if (c < n * 0.1) lo = k; if (c < n * 0.9) hi = k; }
    return Math.max(12, hi - lo);
  }
}
