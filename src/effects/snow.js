/* ✌️ Peace sign → snowfall in three depths; flakes that touch you settle and melt. */
(function (FX) {
  'use strict';

  const { TAU, rand, makeCanvas } = FX.util;
  const S = FX.sprites;

  const LAYERS = [
    { n: 180, size: [2, 3.4], speed: [26, 46], sway: [5, 14], alpha: 0.8, kind: 'dot' },
    { n: 120, size: [3.4, 6], speed: [44, 74], sway: [10, 24], alpha: 0.95, kind: 'mix', collide: true },
    { n: 34, size: [10, 18], speed: [80, 125], sway: [16, 34], alpha: 0.62, kind: 'bokeh' },
  ];
  const MELT = 1.3;

  class SnowEffect extends FX.Effect {
    constructor() {
      super('snow', { attack: 0.4, release: 1.3 });
      this.layers = LAYERS.map((cfg) => ({ cfg, flakes: [] }));
      this.t = 0;
      this.sinceOn = 99;
      this.active = 0;
      this.dot = S.softDot([255, 255, 255], 32, 0.45);
      this.bokeh = S.softDot([235, 245, 255], 64, 0.2, 0.9);
      this.crystal = S.crystal(64);
      this.frost = makeCanvas(1, 1);
    }

    resize(w, h, U) {
      super.resize(w, h, U);
      for (const L of this.layers) {
        L.flakes = [];
        for (let i = 0; i < L.cfg.n; i++) L.flakes.push({ active: false });
      }
      this.buildFrost(w, h);
    }

    get alive() {
      return this.intensity > 0 || this.active > 0;
    }

    buildFrost(w, h) {
      const fw = 480;
      const fh = Math.max(2, Math.round((480 * h) / w));
      this.frost.width = fw;
      this.frost.height = fh;
      const g = this.frost.getContext('2d');
      const grad = g.createRadialGradient(fw / 2, fh / 2, Math.min(fw, fh) * 0.32, fw / 2, fh / 2, Math.hypot(fw, fh) * 0.56);
      grad.addColorStop(0, 'rgba(225,240,255,0)');
      grad.addColorStop(0.7, 'rgba(225,240,255,0.16)');
      grad.addColorStop(1, 'rgba(240,248,255,0.7)');
      g.fillStyle = grad;
      g.fillRect(0, 0, fw, fh);
    }

    respawn(f, cfg, env, anywhere) {
      const { w, h, U } = env;
      f.size = rand(cfg.size[0], cfg.size[1]) * U;
      f.vy = rand(cfg.speed[0], cfg.speed[1]) * U;
      f.swayA = rand(cfg.sway[0], cfg.sway[1]) * U;
      f.swayW = rand(0.6, 1.6);
      f.swayP = rand(0, TAU);
      f.x0 = rand(-0.05, 1.05) * w;
      f.x = f.x0;
      f.y = anywhere ? rand(-0.1, 1) * h : rand(-0.15, -0.02) * h;
      f.isCrystal = cfg.kind === 'mix' && Math.random() < 0.2;
      f.rot = rand(0, TAU);
      f.spin = rand(-0.8, 0.8);
      f.landed = -1;
      f.active = true;
      f.m = env.maskValid ? env.sampleMask(f.x, f.y) : 0;
    }

    update(dt, env) {
      if (this.stepIntensity(dt)) this.sinceOn = 0;
      this.sinceOn += dt;
      this.t += dt;
      const { h, U } = env;
      const wind = 14 * U * Math.sin(this.t * 0.21);
      let active = 0;
      for (const L of this.layers) {
        const cfg = L.cfg;
        const allowed = this.on ? Math.floor(cfg.n * env.q) : 0;
        for (let i = 0; i < L.flakes.length; i++) {
          const f = L.flakes[i];
          if (!f.active) {
            if (i >= allowed) continue;
            this.respawn(f, cfg, env, this.sinceOn < 0.3);
          }
          active++;
          if (f.landed >= 0) {
            f.landed += dt;
            if (f.landed > MELT) f.active = false;
            continue;
          }
          f.y += f.vy * dt;
          f.x0 += wind * dt;
          f.rot += f.spin * dt;
          f.x = f.x0 + Math.sin(this.t * f.swayW + f.swayP) * f.swayA;
          if (cfg.collide && env.maskValid) {
            const m = env.sampleMask(f.x, f.y);
            if (m > 0.6 && f.m < 0.35 && f.y > 0) {
              f.landed = 0;
              continue;
            }
            f.m = m;
          }
          if (f.y > h + f.size * 3) f.active = false;
        }
      }
      this.active = active;
    }

    drawFlake(g, f, cfg, I) {
      let a = cfg.alpha * I;
      if (f.landed >= 0) a *= 1 - f.landed / MELT;
      if (a <= 0.01) return;
      g.globalAlpha = a;
      if (f.isCrystal) {
        const s = f.size * 4.4;
        const c = Math.cos(f.rot);
        const sn = Math.sin(f.rot);
        g.setTransform(c, sn, -sn, c, f.x, f.y);
        g.drawImage(this.crystal, -s / 2, -s / 2, s, s);
        g.setTransform(1, 0, 0, 1, 0, 0);
      } else {
        const s = f.size * (cfg.kind === 'bokeh' ? 2.6 : 2.2);
        g.drawImage(cfg.kind === 'bokeh' ? this.bokeh : this.dot, f.x - s / 2, f.y - s / 2, s, s);
      }
    }

    drawBack(g) {
      const I = this.intensity;
      for (let li = 0; li < 2; li++) {
        const L = this.layers[li];
        for (const f of L.flakes) if (f.active && f.landed < 0) this.drawFlake(g, f, L.cfg, I);
      }
      g.globalAlpha = 1;
    }

    drawFront(g, env) {
      const I = this.intensity;
      const mid = this.layers[1];
      for (const f of mid.flakes) if (f.active && f.landed >= 0) this.drawFlake(g, f, mid.cfg, I);
      const near = this.layers[2];
      for (const f of near.flakes) if (f.active) this.drawFlake(g, f, near.cfg, I);
      if (I > 0.01) {
        g.globalAlpha = 0.5 * I;
        g.drawImage(this.frost, 0, 0, env.w, env.h);
      }
      g.globalAlpha = 1;
    }

    grade() {
      return {
        bg: { mul: [188, 204, 236], desat: 0.3, lift: [200, 220, 255, 0.06] },
        person: { mul: [232, 238, 250], desat: 0.1, lift: [210, 228, 255, 0.04] },
        rim: [220, 236, 255, 0.28],
        vignette: 0.12,
      };
    }
  }

  FX.SnowEffect = SnowEffect;
})(window.FX = window.FX || {});
