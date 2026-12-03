/* 🫶 Heart hands → glossy hearts float up from your hands on a heartbeat rhythm. */
(function (FX) {
  'use strict';

  const { TAU, rand, damp, weighted, easeOutBack, smoothstep, Pool, PointFilter } = FX.util;
  const S = FX.sprites;

  const KINDS = [
    { top: [255, 138, 158], bottom: [228, 18, 58], glow: [255, 50, 90] },
    { top: [255, 168, 146], bottom: [242, 66, 70], glow: [255, 86, 86] },
    { top: [255, 186, 214], bottom: [240, 74, 146], glow: [255, 96, 166] },
    { top: [255, 218, 232], bottom: [255, 128, 178], glow: [255, 150, 198] },
  ];
  const KIND_WEIGHTS = [[0, 0.4], [1, 0.28], [2, 0.2], [3, 0.12]];
  const BEAT = 60 / 72; // seconds per heartbeat

  class HeartsEffect extends FX.Effect {
    constructor() {
      super('hearts', { attack: 0.15, release: 0.9 });
      this.parts = new Pool(240);
      this.filter = new PointFilter(1.1, 0.004, 1);
      this.anchor = null;
      this.pos = null;
      this.emitAcc = 0;
      this.clock = 0;
      this.lastBeat = -1;
      this.sprites = KINDS.map((k) => S.heart(k.top, k.bottom, k.glow, 128));
    }

    get alive() {
      return this.intensity > 0 || this.parts.size > 0;
    }

    setAnchors(anchors, t) {
      if (!anchors.length) return;
      const a = anchors[0];
      const f = this.filter.filter(a.x, a.y, t);
      this.anchor = { x: f.x, y: f.y, size: a.size };
    }

    update(dt, env) {
      if (this.stepIntensity(dt)) {
        this.clock = 0;
        this.lastBeat = -1;
      }
      if (this.anchor) {
        if (!this.pos) this.pos = { x: this.anchor.x, y: this.anchor.y };
        this.pos.x = damp(this.pos.x, this.anchor.x, 0.05, dt);
        this.pos.y = damp(this.pos.y, this.anchor.y, 0.05, dt);
      }

      // Steady stream plus a small burst on every heartbeat.
      this.clock += dt;
      const beat = Math.floor(this.clock / BEAT);
      if (this.on && this.pos && this.intensity > 0.05) {
        this.emitAcc += 9 * this.intensity * env.q * dt;
        if (beat !== this.lastBeat) this.emitAcc += 2;
        while (this.emitAcc >= 1) {
          this.emitAcc -= 1;
          this.spawn(env.U);
        }
      } else {
        this.emitAcc = 0;
      }
      this.lastBeat = beat;

      this.parts.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) return false;
        p.vy += p.buoy * dt;
        p.vx *= Math.exp(-1.1 * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return p.y > -p.size * 2;
      });
    }

    spawn(U) {
      const p = this.parts.spawn();
      if (!p) return;
      const spread = this.anchor.size || 140 * U;
      const ang = -Math.PI / 2 + rand(-0.85, 0.85);
      const speed = rand(150, 290) * U;
      p.x = this.pos.x + rand(-0.3, 0.3) * spread;
      p.y = this.pos.y + rand(-0.2, 0.25) * spread;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed;
      p.buoy = -rand(25, 70) * U;
      p.size = rand(34, 80) * U;
      p.age = 0;
      p.life = rand(2.8, 4.2);
      p.kind = weighted(KIND_WEIGHTS);
      p.swayA = rand(8, 24) * U;
      p.swayW = rand(1.6, 3.2);
      p.swayP = rand(0, TAU);
      p.rot = rand(-0.3, 0.3);
      p.spin = rand(-0.35, 0.35);
    }

    drawFront(g) {
      for (const p of this.parts.items) {
        const t = p.age;
        const k = t / p.life;
        const pop = t < 0.45 ? easeOutBack(t / 0.45) : 1;
        const scale = Math.max(0, pop) * (1 + 0.12 * k);
        const alpha = Math.min(1, t / 0.1) * (1 - smoothstep(0.6, 1, k));
        if (alpha <= 0.01 || scale <= 0.01) continue;
        const swing = Math.sin(p.swayP + t * p.swayW);
        const r = p.rot + swing * 0.2 + p.spin * t;
        const spr = this.sprites[p.kind];
        const s = p.size * scale * spr.scale;
        const c = Math.cos(r);
        const sn = Math.sin(r);
        g.globalAlpha = alpha;
        g.setTransform(c, sn, -sn, c, p.x + swing * p.swayA, p.y);
        g.drawImage(spr.canvas, -s / 2, -s / 2, s, s);
      }
    }
  }

  FX.HeartsEffect = HeartsEffect;
})(window.FX = window.FX || {});
