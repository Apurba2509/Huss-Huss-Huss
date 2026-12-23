// Two small helpers: where the person's shoulders are, and when to say HUSS.

const len = Math.hypot;

// Where the shoulders are and how wide, smoothed. Used as the ruler for how big
// the person is in the picture.
export class Shoulders {
  constructor() { this.t = -1e9; }

  update(t, a, b) {
    const w = Math.max(8, len(a.x - b.x, a.y - b.y)), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
    const dt = t - this.t;
    if (dt > 0.7 || dt < 0) Object.assign(this, { x, y, w });
    else {
      const ease = (tau) => 1 - Math.exp(-dt / tau);
      this.w += (w - this.w) * ease(w > this.w ? 0.09 : 1.1);
      this.x += (x - this.x) * ease(0.115);
      this.y += (y - this.y) * ease(0.115);
    }
    this.t = t;
    return this;
  }
}

// The whole rule: the speed crosses the line = HUSS. Then it has to dip before
// the next one, so one move is one HUSS. If it stays over the line, HUSS keeps
// going in the rhythm of the trend. The bar on screen shows this exact speed
// and this exact line: over the line you hear it, under it you don't.
const DIP = 0.7; // down to this share of the last peak = that move is over
const RISE = 1.25; // and up by this much again = a new one
const GAP = 0.16; // s: nobody throws faster than this
const RHYTHM = 0.24; // s between HUSSes while it stays over the line

export class Trigger {
  constructor() { this.reset(); }

  reset() { this.ready = true; this.top = 0; this.low = 0; this.t = -1e9; }

  update(t, speed, line) {
    const since = t - this.t;
    if (!this.ready) {
      this.top = Math.max(this.top, speed);
      if (speed >= line * 0.8 && speed >= this.top * DIP) {
        if (speed < line || since < RHYTHM) return false; // still the same move
        this.t = t;
        this.top = speed;
        return true;
      }
      this.ready = true;
      this.low = speed;
    }
    this.low = Math.min(this.low, speed);
    if (speed < line || speed < this.low * RISE || since < GAP) return false;
    this.ready = false;
    this.top = speed;
    this.t = t;
    return true;
  }
}
