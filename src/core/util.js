/* Shared helpers: math, easing, object pooling and signal smoothing. */
(function (FX) {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (lo, hi) => lo + Math.random() * (hi - lo);
  const pick = (list) => list[(Math.random() * list.length) | 0];
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  // Frame-rate independent exponential approach towards `target`.
  const damp = (current, target, tau, dt) =>
    tau <= 0 ? target : target + (current - target) * Math.exp(-dt / tau);
  const easeOutBack = (t) => {
    const c = 1.70158;
    const u = t - 1;
    return 1 + (c + 1) * u * u * u + c * u * u;
  };
  const easeOutCubic = (t) => 1 - (1 - t) * (1 - t) * (1 - t);

  function weighted(entries) {
    let total = 0;
    for (const e of entries) total += e[1];
    let r = Math.random() * total;
    for (const e of entries) {
      r -= e[1];
      if (r <= 0) return e[0];
    }
    return entries[entries.length - 1][0];
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
  const rgb = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
  const mixColor = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

  function hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
  }

  /** Fixed-capacity object pool. `retain` keeps draw order stable. */
  class Pool {
    constructor(max, factory = () => ({})) {
      this.max = max;
      this.factory = factory;
      this.items = [];
      this.spare = [];
    }

    get size() {
      return this.items.length;
    }

    spawn() {
      if (this.items.length >= this.max) return null;
      const item = this.spare.length ? this.spare.pop() : this.factory();
      this.items.push(item);
      return item;
    }

    retain(keep) {
      const items = this.items;
      let w = 0;
      for (let r = 0; r < items.length; r++) {
        const it = items[r];
        if (keep(it)) items[w++] = it;
        else this.spare.push(it);
      }
      items.length = w;
    }

    clear() {
      for (const it of this.items) this.spare.push(it);
      this.items.length = 0;
    }
  }

  /** One Euro filter: steady when slow, responsive when fast. */
  class OneEuro {
    constructor(minCutoff = 1, beta = 0, dCutoff = 1) {
      this.minCutoff = minCutoff;
      this.beta = beta;
      this.dCutoff = dCutoff;
      this.reset();
    }

    reset() {
      this.x = null;
      this.dx = 0;
      this.t = 0;
    }

    static alpha(cutoff, dt) {
      const tau = 1 / (TAU * cutoff);
      return 1 / (1 + tau / dt);
    }

    filter(value, t) {
      if (this.x === null) {
        this.x = value;
        this.dx = 0;
        this.t = t;
        return value;
      }
      const dt = Math.max(1e-3, t - this.t);
      this.t = t;
      const rawDx = (value - this.x) / dt;
      this.dx += OneEuro.alpha(this.dCutoff, dt) * (rawDx - this.dx);
      const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
      this.x += OneEuro.alpha(cutoff, dt) * (value - this.x);
      return this.x;
    }
  }

  class PointFilter {
    constructor(minCutoff = 1.2, beta = 0.008, dCutoff = 1) {
      this.fx = new OneEuro(minCutoff, beta, dCutoff);
      this.fy = new OneEuro(minCutoff, beta, dCutoff);
    }

    reset() {
      this.fx.reset();
      this.fy.reset();
    }

    filter(x, y, t) {
      return { x: this.fx.filter(x, t), y: this.fy.filter(y, t) };
    }
  }

  FX.util = {
    TAU, clamp, lerp, rand, pick, smoothstep, damp, easeOutBack, easeOutCubic, weighted,
    makeCanvas, rgba, rgb, mixColor, hslToRgb, Pool, OneEuro, PointFilter,
  };
})(window.FX = window.FX || {});
