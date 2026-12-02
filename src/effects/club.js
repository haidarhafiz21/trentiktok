/* 🤘 Spider-Man hand → club lights: lasers, moving washes, disco-ball spots, on a beat. */
(function (FX) {
  'use strict';

  const { TAU, rand, rgba, mixColor } = FX.util;
  const S = FX.sprites;

  const BPM = 124;
  const PALETTES = [
    [[255, 60, 200], [80, 200, 255]],
    [[170, 90, 255], [60, 255, 170]],
    [[255, 70, 100], [90, 120, 255]],
    [[255, 120, 220], [255, 205, 90]],
  ];
  const WHITE = [255, 255, 255];

  class ClubEffect extends FX.Effect {
    constructor() {
      super('club', { attack: 0.25, release: 0.9 });
      this.t = 0;
      this.clock = 0;
      this.beat = 0;
      this.env = 0;
      this.section = 0;
      this.palette = PALETTES[0];
      this.dots = [];
      for (let i = 0; i < 90; i++) {
        this.dots.push({ x0: Math.random(), y: rand(0.04, 0.96), size: rand(0.6, 1.4), tw: rand(0, TAU), white: Math.random() < 0.55 });
      }
      this.dotSprites = {
        white: S.glow(WHITE, 48, 0.22),
        colors: PALETTES.map((p) => p.map((c) => S.glow(c, 48, 0.22))),
      };
      this.reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    update(dt) {
      if (this.stepIntensity(dt)) this.clock = 0;
      if (this.intensity <= 0) return;
      this.t += dt;
      this.clock += dt;
      const beatPos = this.clock / (60 / BPM);
      this.beat = Math.floor(beatPos);
      this.env = Math.exp(-(beatPos - this.beat) * 5) * (this.reducedMotion ? 0.3 : 1);
      // New colour pair every 8 beats, crossfaded over one beat.
      this.section = Math.floor(this.beat / 8);
      const cur = PALETTES[this.section % PALETTES.length];
      const prev = PALETTES[(this.section + PALETTES.length - 1) % PALETTES.length];
      const k = this.section === 0 ? 1 : Math.min(1, beatPos - this.section * 8);
      this.palette = [mixColor(prev[0], cur[0], k), mixColor(prev[1], cur[1], k)];
    }

    beam(g, x0, y0, ang, len, color, alpha, U) {
      if (alpha < 0.01) return;
      const x1 = x0 + Math.cos(ang) * len;
      const y1 = y0 + Math.sin(ang) * len;
      const glow = g.createLinearGradient(x0, y0, x1, y1);
      glow.addColorStop(0, rgba(color, 1));
      glow.addColorStop(0.55, rgba(color, 0.4));
      glow.addColorStop(1, rgba(color, 0));
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.strokeStyle = glow;
      g.globalAlpha = alpha * 0.16;
      g.lineWidth = 18 * U;
      g.stroke();
      g.globalAlpha = alpha * 0.4;
      g.lineWidth = 6 * U;
      g.stroke();
      const hot = mixColor(color, WHITE, 0.6);
      const core = g.createLinearGradient(x0, y0, x1, y1);
      core.addColorStop(0, rgba(hot, 1));
      core.addColorStop(0.6, rgba(hot, 0.3));
      core.addColorStop(1, rgba(hot, 0));
      g.strokeStyle = core;
      g.globalAlpha = alpha;
      g.lineWidth = 1.7 * U;
      g.stroke();
    }

    /** Soft light cone: three nested triangles fake a feathered edge. */
    cone(g, x, y, ang, len, half, color, alpha) {
      const tx = x + Math.cos(ang) * len;
      const ty = y + Math.sin(ang) * len;
      const grad = g.createLinearGradient(x, y, tx, ty);
      grad.addColorStop(0, rgba(color, 0.5));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      for (const f of [1, 0.72, 0.45]) {
        const spread = Math.tan(half * f) * len;
        const nx = -Math.sin(ang) * spread;
        const ny = Math.cos(ang) * spread;
        g.globalAlpha = alpha / 3;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(tx + nx, ty + ny);
        g.lineTo(tx - nx, ty - ny);
        g.closePath();
        g.fill();
      }
    }

    drawBack(g, env) {
      const { w, h, U } = env;
      const I = this.intensity;
      const t = this.t;
      const [c1, c2] = this.palette;
      g.globalCompositeOperation = 'lighter';

      for (let i = 0; i < 2; i++) {
        const ang = Math.PI / 2 + Math.sin(t * 0.55 + i * 2.1) * 0.45;
        this.cone(g, (i ? 0.72 : 0.28) * w, -0.05 * h, ang, 1.25 * h, 0.2, i ? c2 : c1, I * (0.4 + 0.3 * this.env));
      }

      const len = Math.hypot(w, h) * 1.1;
      const evenBeat = this.beat % 2 === 0;
      for (let side = 0; side < 2; side++) {
        const x0 = side ? w * 1.01 : -w * 0.01;
        for (let i = 0; i < 5; i++) {
          const base = 0.35 + i * 0.16;
          const sweep = Math.sin(t * 0.9 + i * 0.7 + side * 1.9) * 0.22 + Math.sin(t * 2.1 + i) * 0.06;
          const ang = side ? Math.PI - base - sweep : base + sweep;
          const onBeat = ((i + side) % 2 === 0) === evenBeat;
          const pump = onBeat ? 0.55 + 0.45 * this.env : 0.55;
          this.beam(g, x0, -h * 0.02, ang, len, i % 2 ? c2 : c1, I * pump, U);
        }
      }

      // Fan from behind you: you occlude its source, like standing in front of a stage light.
      const fan = 0.5 + 0.5 * Math.sin(t * 0.25 - 1.2);
      if (fan > 0.05) {
        for (let i = 0; i < 9; i++) {
          const ang = -Math.PI / 2 + (i - 4) * 0.2 + Math.sin(t * 0.6) * 0.18;
          this.beam(g, w * 0.5, h * 0.66, ang, len, i % 2 ? c1 : c2, I * fan * (0.35 + 0.4 * this.env), U);
        }
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    drawFront(g, env) {
      const { w, h, U } = env;
      const I = this.intensity;
      const t = this.t;
      const colors = this.dotSprites.colors[this.section % PALETTES.length];
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < this.dots.length; i++) {
        const d = this.dots[i];
        const x = ((((d.x0 + t * 0.05 * (0.6 + 0.8 * d.y)) % 1.3) + 1.3) % 1.3 - 0.15) * w;
        const y = d.y * h + Math.sin(t * 0.7 + d.tw) * 6 * U;
        const a = I * (0.26 + 0.3 * this.env) * (0.65 + 0.35 * Math.sin(t * 3 + d.tw));
        if (a < 0.01) continue;
        const s = 15 * U * d.size;
        g.globalAlpha = a;
        g.drawImage(d.white ? this.dotSprites.white : colors[i % 2], x - s / 2, y - s / 2, s, s);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    grade() {
      const [c1, c2] = this.palette;
      const rim = mixColor(c1, WHITE, 0.35);
      return {
        bg: { mul: [80, 44, 114], desat: 0.3, lift: [c1[0], c1[1], c1[2], 0.04 + 0.05 * this.env] },
        person: { mul: [198, 162, 222], desat: 0.12, lift: [c2[0], c2[1], c2[2], 0.03 * this.env] },
        rim: [rim[0], rim[1], rim[2], 0.95],
        vignette: 0.5,
      };
    }

    light() {
      const c = this.palette[0];
      return [c[0], c[1], c[2], 0.05 * this.env];
    }
  }

  FX.ClubEffect = ClubEffect;
})(window.FX = window.FX || {});
