/* ☝️ Pointing → a glowing light trail follows your fingertip, shedding sparkles. */
(function (FX) {
  'use strict';

  const { rand, damp, rgba, mixColor, hslToRgb, Pool, PointFilter } = FX.util;
  const S = FX.sprites;

  const LIFE = 1.2;
  const PASSES = [
    { width: 34, alpha: 0.12, core: false },
    { width: 14, alpha: 0.32, core: false },
    { width: 4.4, alpha: 0.95, core: true },
  ];
  const WHITE = [255, 255, 255];
  const AUTO_KEY = '__auto';

  class TrailEffect extends FX.Effect {
    constructor() {
      super('trail', { attack: 0.08, release: 0.6 });
      this.trails = new Map();
      this.sparks = new Pool(420);
      this.time = 0;
      this.autoPath = false;
      this.orb = S.glow([150, 220, 255], 96, 0.12);
      this.sparkDot = S.glow([200, 230, 255], 32, 0.25);
      this.sparkStar = S.star([190, 225, 255], 64);
    }

    get alive() {
      return this.intensity > 0 || this.trails.size > 0 || this.sparks.size > 0;
    }

    setAnchors(anchors, t) {
      for (const a of anchors) this.feed(a.key, a.x, a.y, t);
    }

    feed(key, x, y, t) {
      let tr = this.trails.get(key);
      if (!tr) {
        tr = { pts: [], filter: new PointFilter(1.6, 0.01, 1), target: null, pos: null, seenT: -1, emit: 0 };
        this.trails.set(key, tr);
      }
      tr.target = tr.filter.filter(x, y, t);
      tr.seenT = t;
    }

    update(dt, env) {
      this.stepIntensity(dt);
      this.time += dt;
      const { U, t, w, h } = env;

      // Pinned from the keyboard with no hand pointing: draw a demo figure-eight.
      if (this.on && this.autoPath) {
        const a = this.time;
        this.feed(AUTO_KEY, w * (0.5 + 0.28 * Math.sin(a * 1.3)), h * (0.45 + 0.18 * Math.sin(a * 2.6)), t);
      }

      for (const [key, tr] of this.trails) {
        // Hand results arrive 5-15x per second; bridge the gaps between them.
        const tracking = this.on && tr.target && t - tr.seenT < 0.45;
        if (tracking) {
          const prevX = tr.pos ? tr.pos.x : tr.target.x;
          const prevY = tr.pos ? tr.pos.y : tr.target.y;
          if (!tr.pos) tr.pos = { x: tr.target.x, y: tr.target.y };
          tr.pos.x = damp(tr.pos.x, tr.target.x, 0.025, dt);
          tr.pos.y = damp(tr.pos.y, tr.target.y, 0.025, dt);
          const speed = dt > 0 ? Math.hypot(tr.pos.x - prevX, tr.pos.y - prevY) / dt : 0;

          const last = tr.pts[tr.pts.length - 1];
          const moved = last ? Math.hypot(tr.pos.x - last.x, tr.pos.y - last.y) : Infinity;
          if (!last || moved > 2.5 * U || this.time - last.t > 0.03) {
            const jump = !!last && moved > 0.25 * Math.min(w, h);
            tr.pts.push({ x: tr.pos.x, y: tr.pos.y, t: this.time, hue: 240 + 60 * Math.sin(this.time * 0.9), brk: jump });
          }

          tr.emit += dt * (6 + Math.min(40, speed / (30 * U)));
          while (tr.emit >= 1) {
            tr.emit -= 1;
            this.spark(tr.pos.x, tr.pos.y, U);
          }
        } else {
          tr.pos = null;
          tr.filter.reset();
        }
        while (tr.pts.length && this.time - tr.pts[0].t > LIFE) tr.pts.shift();
        if (!tracking && !tr.pts.length) this.trails.delete(key);
      }

      const g = 60 * U;
      this.sparks.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) return false;
        p.vx *= Math.exp(-1.5 * dt);
        p.vy = p.vy * Math.exp(-1.5 * dt) + g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return true;
      });
    }

    spark(x, y, U) {
      const p = this.sparks.spawn();
      if (!p) return;
      p.x = x + rand(-4, 4) * U;
      p.y = y + rand(-4, 4) * U;
      p.vx = rand(-60, 60) * U;
      p.vy = rand(-80, 20) * U;
      p.age = 0;
      p.life = rand(0.4, 0.9);
      p.size = rand(7, 14) * U;
      p.star = Math.random() < 0.3;
    }

    drawFront(g, env) {
      const U = env.U;
      const I = this.intensity;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (const tr of this.trails.values()) {
        const pts = tr.pts;
        for (const pass of PASSES) {
          for (let i = 1; i < pts.length; i++) {
            const p0 = pts[i - 1];
            const p1 = pts[i];
            if (p1.brk) continue;
            const k = 1 - (this.time - p1.t) / LIFE;
            if (k <= 0) continue;
            const base = hslToRgb(p1.hue, 1, 0.62);
            const color = pass.core ? mixColor(base, WHITE, 0.75) : base;
            g.strokeStyle = rgba(color, pass.alpha * k * I);
            g.lineWidth = pass.width * U * (0.3 + 0.7 * k);
            g.beginPath();
            const start = i >= 2 && !p0.brk ? { x: (pts[i - 2].x + p0.x) / 2, y: (pts[i - 2].y + p0.y) / 2 } : p0;
            g.moveTo(start.x, start.y);
            g.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
            if (i === pts.length - 1) g.lineTo(p1.x, p1.y);
            g.stroke();
          }
        }
        if (tr.pos) {
          const s = 46 * U;
          g.globalAlpha = 0.9 * I;
          g.drawImage(this.orb, tr.pos.x - s / 2, tr.pos.y - s / 2, s, s);
          g.globalAlpha = 1;
        }
      }
      for (const p of this.sparks.items) {
        const k = p.age / p.life;
        const a = (1 - k) * (0.6 + 0.4 * Math.sin(p.age * 30)) * Math.max(0.3, I);
        if (a <= 0.02) continue;
        const s = p.size * (p.star ? 2.2 : 1.4) * (1 - 0.5 * k);
        g.globalAlpha = a;
        g.drawImage(p.star ? this.sparkStar : this.sparkDot, p.x - s / 2, p.y - s / 2, s, s);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    grade() {
      return {
        bg: { mul: [150, 150, 178], desat: 0.15, lift: null },
        person: { mul: [222, 222, 236], desat: 0, lift: null },
        rim: [140, 220, 255, 0.22],
        vignette: 0.35,
      };
    }
  }

  FX.TrailEffect = TrailEffect;
})(window.FX = window.FX || {});
