/* 💎 Diamond hands → faceted gems burst from your hands, tumble and glint; prism light behind you. */
(function (FX) {
  'use strict';

  const { TAU, rand, damp, weighted, easeOutBack, smoothstep, rgba, Pool, PointFilter } = FX.util;
  const S = FX.sprites;

  const GEMS = [
    [150, 215, 255],
    [232, 244, 255],
    [255, 150, 215],
    [185, 150, 255],
    [120, 250, 225],
  ];
  const GEM_WEIGHTS = [[0, 0.32], [1, 0.28], [2, 0.16], [3, 0.14], [4, 0.1]];
  const SPECTRUM = [[255, 80, 110], [255, 175, 70], [255, 240, 110], [110, 255, 160], [90, 200, 255], [165, 120, 255]];

  class DiamondEffect extends FX.Effect {
    constructor() {
      super('diamond', { attack: 0.15, release: 0.9 });
      this.gems = new Pool(170);
      this.glints = new Pool(70);
      this.filter = new PointFilter(1.1, 0.004, 1);
      this.anchor = null;
      this.pos = null;
      this.emitAcc = 0;
      this.t = 0;
      this.sprites = GEMS.map((c) => S.gem(c, 128));
      this.star = S.star([225, 240, 255], 96);
    }

    get alive() {
      return this.intensity > 0 || this.gems.size > 0 || this.glints.size > 0;
    }

    setAnchors(anchors, t) {
      if (!anchors.length) return;
      const a = anchors[0];
      const f = this.filter.filter(a.x, a.y, t);
      this.anchor = { x: f.x, y: f.y, size: a.size };
    }

    update(dt, env) {
      const started = this.stepIntensity(dt);
      const U = env.U;
      this.t += dt;
      if (this.anchor) {
        if (!this.pos) this.pos = { x: this.anchor.x, y: this.anchor.y };
        this.pos.x = damp(this.pos.x, this.anchor.x, 0.05, dt);
        this.pos.y = damp(this.pos.y, this.anchor.y, 0.05, dt);
      }
      if (this.on && this.pos) {
        if (started) this.emitAcc += 9; // opening burst
        this.emitAcc += 10 * this.intensity * env.q * dt;
        while (this.emitAcc >= 1) {
          this.emitAcc -= 1;
          this.spawn(U);
        }
      } else {
        this.emitAcc = 0;
      }

      const g = 700 * U;
      this.gems.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) return false;
        p.vy += g * dt;
        p.vx *= Math.exp(-0.5 * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.rot += p.spin * dt;
        p.flip += p.flipSpeed * dt;
        const facing = Math.cos(p.flip);
        if (facing > 0.96 && p.facing <= 0.96 && p.age > 0.1) this.glint(p);
        p.facing = facing;
        return p.y < env.h + p.size * 2;
      });
      this.glints.retain((s) => {
        s.age += dt;
        if (s.age >= s.life) return false;
        s.vy += g * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        return true;
      });
    }

    spawn(U) {
      const p = this.gems.spawn();
      if (!p) return;
      const spread = this.anchor.size || 140 * U;
      const ang = -Math.PI / 2 + rand(-0.95, 0.95);
      const speed = rand(420, 720) * U;
      p.x = this.pos.x + rand(-0.12, 0.12) * spread;
      p.y = this.pos.y + rand(-0.12, 0.12) * spread;
      p.vx = Math.cos(ang) * speed;
      p.vy = Math.sin(ang) * speed;
      p.size = rand(24, 56) * U;
      p.age = 0;
      p.life = rand(2.4, 3.4);
      p.kind = weighted(GEM_WEIGHTS);
      p.rot = rand(-0.5, 0.5);
      p.spin = rand(-2.4, 2.4);
      p.flip = rand(0, TAU);
      p.flipSpeed = rand(3, 7) * (Math.random() < 0.5 ? -1 : 1);
      p.facing = Math.cos(p.flip);
    }

    /** Star flash when a facet turns to face the camera; it travels with the gem. */
    glint(p) {
      const s = this.glints.spawn();
      if (!s) return;
      s.x = p.x;
      s.y = p.y - p.size * 0.15;
      s.vx = p.vx;
      s.vy = p.vy;
      s.age = 0;
      s.life = 0.3;
      s.size = p.size * 1.7;
      s.rot = rand(0, Math.PI / 4);
    }

    /** A thin wedge split into rainbow bands that fade with distance. */
    spectrum(g, x, y, ang, len, half, alpha) {
      const n = SPECTRUM.length;
      for (let k = 0; k < n; k++) {
        const a0 = ang - half + (2 * half * k) / n;
        const a1 = a0 + (2 * half) / n;
        const am = (a0 + a1) / 2;
        const grad = g.createLinearGradient(x, y, x + Math.cos(am) * len, y + Math.sin(am) * len);
        grad.addColorStop(0, rgba(SPECTRUM[k], 0));
        grad.addColorStop(0.08, rgba(SPECTRUM[k], 0.22 * alpha));
        grad.addColorStop(1, rgba(SPECTRUM[k], 0));
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a0) * len, y + Math.sin(a0) * len);
        g.lineTo(x + Math.cos(a1) * len, y + Math.sin(a1) * len);
        g.closePath();
        g.fill();
      }
    }

    drawBack(g, env) {
      if (!this.pos || this.intensity < 0.01) return;
      const { w, h, U } = env;
      const I = this.intensity;
      const len = Math.hypot(w, h) * 0.85;
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 5; i++) {
        const ang = -Math.PI / 2 + (i - 2) * 0.5 + Math.sin(this.t * 0.4 + i * 1.3) * 0.08;
        const pulse = 0.75 + 0.25 * Math.sin(this.t * 1.6 + i * 2.1);
        this.spectrum(g, this.pos.x, this.pos.y, ang, len, 0.09, I * pulse);
      }
      const r = (this.anchor.size || 160 * U) * 1.6;
      const core = g.createRadialGradient(this.pos.x, this.pos.y, 0, this.pos.x, this.pos.y, r);
      core.addColorStop(0, `rgba(220,240,255,${0.28 * I})`);
      core.addColorStop(1, 'rgba(220,240,255,0)');
      g.fillStyle = core;
      g.fillRect(this.pos.x - r, this.pos.y - r, r * 2, r * 2);
      g.globalCompositeOperation = 'source-over';
    }

    drawFront(g) {
      for (const p of this.gems.items) {
        const k = p.age / p.life;
        const pop = p.age < 0.22 ? Math.max(0, easeOutBack(p.age / 0.22)) : 1;
        const facing = Math.abs(Math.cos(p.flip));
        const alpha = Math.min(1, p.age / 0.06) * (1 - smoothstep(0.72, 1, k)) * (0.75 + 0.25 * facing);
        if (alpha < 0.02 || pop < 0.02) continue;
        const flipX = 0.25 + 0.75 * facing; // fake 3D tumble
        const spr = this.sprites[p.kind];
        const s = p.size * spr.scale * pop;
        const c = Math.cos(p.rot);
        const sn = Math.sin(p.rot);
        g.globalAlpha = alpha;
        g.setTransform(c * flipX, sn * flipX, -sn, c, p.x, p.y);
        g.drawImage(spr.canvas, -s / 2, -s / 2, s, s);
      }
      g.globalCompositeOperation = 'lighter';
      for (const s of this.glints.items) {
        const k = s.age / s.life;
        const a = k < 0.3 ? k / 0.3 : 1 - (k - 0.3) / 0.7;
        const size = s.size * (0.6 + 0.6 * Math.sin(k * Math.PI));
        const c = Math.cos(s.rot);
        const sn = Math.sin(s.rot);
        g.globalAlpha = a;
        g.setTransform(c, sn, -sn, c, s.x, s.y);
        g.drawImage(this.star, -size / 2, -size / 2, size, size);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    grade() {
      return {
        bg: { mul: [190, 202, 232], desat: 0.18, lift: [170, 210, 255, 0.05] },
        person: { mul: [246, 248, 255], desat: 0, lift: [205, 230, 255, 0.04] },
        rim: [200, 235, 255, 0.55],
        vignette: 0.4,
      };
    }
  }

  FX.DiamondEffect = DiamondEffect;
})(window.FX = window.FX || {});
