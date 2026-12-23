// Where the hands are, whether they're really hands, and how fast they move.
//
// The speed is in shoulder widths per second, so it reads the same whether you
// sit close or far away. Talking with your hands is 1 to 4, a HUSS is 5 to 9.

const SURE = 0.42; // how sure the model has to be before a point is looked at
const SPAN = 0.06; // s: measure over at least this long, so a shaky point isn't a fast one
const TOP = 18; // nobody's hands are faster
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export const SIDES = ["Left", "Right"];

export class Hands {
  // skin: tells hands from shirts and plants. motion: tells whether the picture
  // changed somewhere.
  constructor(skin, motion) { this.skin = skin; this.motion = motion; this.reset(); }

  reset() { this.Left = this.Right = null; this.speed = 0; this.count = 0; }

  // t: seconds. arms: { Left: { wrist, pinky, index }, Right }, points { x, y, v }
  // on a W x H picture. width: between the shoulders. small: the little copy of
  // the same picture, as { frame, x(x), k }, where x() and k go from the big
  // picture to the little one.
  update(t, arms, width, W, H, small) {
    const was = {};
    this.speed = this.count = 0;
    for (const side of SIDES) was[side] = this[side]?.follow && { x: this[side].x, y: this[side].y };
    for (const side of SIDES) {
      const { wrist, pinky, index } = arms[side], kx = (pinky.x + index.x) / 2 - wrist.x, ky = (pinky.y + index.y) / 2 - wrist.y;
      const x = wrist.x + kx * 0.8, y = wrist.y + ky * 0.8, size = clamp(Math.hypot(kx, ky) * 2.5, width * 0.42, width * 0.72);
      const h = (this[side] ||= { on: false, votes: 0, past: [], speed: 0, size, left: x, top: y });

      // Is it really a hand? The model has to be fairly sure, it has to be in
      // the picture, and it has to be the colour of this person's skin. And one
      // good or bad frame doesn't decide it.
      const ok = wrist.v > SURE && x > W * 0.01 && x < W * 0.99 && y > H * 0.01 && y < H * 0.985
        && (!small || this.skin.isHand(small.frame, small.x(x), y * small.k, width * 0.15 * small.k, wrist.v));
      h.votes = clamp(h.votes + (ok ? 1 : -1), -2, 4);
      if (h.votes >= 2) h.on = true;
      if (h.votes <= 0) h.on = false;
      if (h.on && ok) this.count++;

      // Coloured lights can fool the skin check, so the speed of a point the
      // model is sure of may still count. Well outside the picture it's guessing.
      h.follow = (ok || h.on || wrist.v > 0.75) && x > -W * 0.08 && x < W * 1.08 && y > -H * 0.08 && y < H * 1.08;
      Object.assign(h, { x, y, t });
      if (h.follow) { h.past.push({ t, x, y }); if (h.past.length > 8) h.past.shift(); } else h.past = [];
      h.speed = this.#speed(h, width, small, was[side === "Left" ? "Right" : "Left"], this[side === "Left" ? "Right" : "Left"]);
      this.speed = Math.max(this.speed, h.speed);

      // The box: steady when the hand is still, right on it when it's fast.
      const keep = h.on ? clamp(0.4 + h.speed * 0.3, 0, 1) : 1;
      h.left += (x - h.left) * keep;
      h.top += (y - h.top) * keep;
      h.size += (size - h.size) * 0.25;
    }
  }

  #speed(h, width, small, otherWas, other) {
    const { x, y, t, past, on } = h, last = past[past.length - 2];
    if (!last) return 0;
    let far = null;
    for (const p of past) if (t - p.t >= SPAN) far = p;
    const speed = (p) => Math.hypot(x - p.x, y - p.y) / width / (t - p.t);
    // Landed on the other hand? Then the model mixed them up and nothing moved.
    const near = (p) => p && Math.hypot(x - p.x, y - p.y) < width * 0.4;
    if (speed(last) > TOP * 0.6 && (near(otherWas) || (other?.t === t && near(other)))) { h.past = past.slice(-1); return 0; }

    const v = Math.max(t - last.t > 0.02 ? speed(last) * 0.9 : 0, far ? speed(far) : 0);
    if (v <= 2 || !small) return on ? Math.min(v, TOP) : 0;
    // The picture has to agree: something changed where the hand is now, and
    // where it came from.
    const from = far || last, r = width * 0.16 * small.k, need = on ? 0.3 : 0.6;
    const a = this.motion.changed(small.x(x), y * small.k, r), b = this.motion.changed(small.x(from.x), from.y * small.k, r);
    if (Math.min(a, b) >= need || (on && Math.max(a, b) >= need * 2.4)) return Math.min(v, TOP);
    return on ? 2 : 0;
  }
}
