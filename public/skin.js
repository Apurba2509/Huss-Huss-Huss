// "Is that really a hand?"
//
// The body model always names two hands, even when none are in the picture. In
// a dim webcam picture it will happily put one on a shirt or a plant. But your
// hands are the same colour as your face, in any light and on any camera. So a
// spot only counts as a hand if its colour matches the person's own cheeks,
// and clearly better than their clothes do (a brown shirt in dim light can
// look a lot like skin).

const HUE = 0.05; // how far the colour may be off
const DARK = 0.28; // hands are often in more shadow than the face

const part = (r, g, b) => { const s = r + g + b + 1; return [r / s, g / s, s / 3]; };
const middle = (a) => a.sort((x, y) => x - y)[a.length >> 1];

export class Skin {
  constructor() { this.reset(); }

  reset() {
    this.tone = null; // the face's colour
    this.shirt = 0; // how skin-like the clothes look
  }

  // frame: { data, w, h } in small-frame pixels. nose, earL, earR: { x, y }.
  // Learn the face colour from both cheeks (works with glasses, beards, fringes).
  learn(frame, nose, earL, earR) {
    const d = Math.hypot(earL.x - earR.x, earL.y - earR.y), R = [], G = [], L = [];
    if (d < 4) return;
    for (const e of [earL, earR]) {
      this.#each(frame, nose.x + (e.x - nose.x) * 0.45, nose.y + (e.y - nose.y) * 0.45 + d * 0.16, Math.max(1.5, d * 0.13), (r, g, l) => { R.push(r); G.push(g); L.push(l); });
    }
    if (R.length < 8) return;
    const now = { r: middle(R), g: middle(G), l: middle(L) }, t = this.tone;
    this.tone = t ? { r: t.r + (now.r - t.r) * 0.1, g: t.g + (now.g - t.g) * 0.1, l: t.l + (now.l - t.l) * 0.1 } : now;
  }

  // How skin-like are the clothes? Looks at three spots on the chest and keeps
  // the lowest, since a hand may be in front of the others.
  dress(frame, x, y, width) {
    if (!this.tone) return;
    const spots = [[0, 0.55], [-0.3, 0.38], [0.3, 0.38]].map(([a, b]) => this.match(frame, x + a * width, y + b * width, width * 0.1));
    this.shirt += (Math.min(...spots) - this.shirt) * 0.08;
  }

  // Is there a hand at this spot?
  isHand(frame, x, y, radius, sure) {
    if (!this.tone) return sure > 0.8;
    // Skin-coloured or no shirt: colour can't tell them apart, so go by how
    // sure the body model is.
    if (this.shirt > 0.45) return sure > 0.85 && this.match(frame, x, y, radius) > 0.3;
    // Otherwise weigh both: the colour can make up for an unsure model, and the
    // other way round.
    const better = this.match(frame, x, y, radius) - this.shirt;
    return better > 0.13 && sure + better * 0.8 > 0.87;
  }

  // Share of the spot around x, y that looks like this person's skin, 0..1.
  match(frame, x, y, radius) {
    const t = this.tone;
    let n = 0, k = 0;
    this.#each(frame, x, y, radius, (r, g, l) => {
      n++;
      if (Math.abs(r - t.r) < HUE && Math.abs(g - t.g) < HUE * 0.7 && l > t.l * DARK && l < t.l * 1.9 + 20) k++;
    });
    return n ? k / n : 0;
  }

  #each({ data, w, h }, x, y, radius, fn) {
    const x0 = Math.max(0, Math.round(x - radius)), x1 = Math.min(w, Math.round(x + radius)), y0 = Math.max(0, Math.round(y - radius)), y1 = Math.min(h, Math.round(y + radius));
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) { const k = (j * w + i) * 4; fn(...part(data[k], data[k + 1], data[k + 2])); }
  }
}
