/* 👎 Thumbs down → rain: three depth layers, splashes, drops bouncing off you, soft lightning. */
(function (FX) {
  'use strict';

  const { TAU, rand, Pool } = FX.util;

  const LAYERS = [
    { n: 340, len: [10, 18], speed: [850, 1050], width: 1, alpha: 0.32, front: false, splash: true },
    { n: 190, len: [18, 30], speed: [1150, 1400], width: 1.4, alpha: 0.44, front: false, splash: true, collide: true },
    { n: 70, len: [48, 84], speed: [1700, 2100], width: 2.3, alpha: 0.26, front: true },
  ];

  class RainEffect extends FX.Effect {
    constructor() {
      super('rain', { attack: 0.35, release: 1.2 });
      this.layers = LAYERS.map((cfg) => ({ cfg, drops: [] }));
      this.splashes = new Pool(160);
      this.droplets = new Pool(280);
      this.t = 0;
      this.sinceOn = 99;
      this.dirX = 0;
      this.dirY = 1;
      this.active = 0;
      this.flash = 0;
      this.flashT = 99;
      this.nextStrike = 99;
      this.reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    resize(w, h, U) {
      super.resize(w, h, U);
      for (const L of this.layers) {
        L.drops = [];
        for (let i = 0; i < L.cfg.n; i++) L.drops.push({ active: false, x: 0, y: 0, len: 0, speed: 0, ground: 0, m: 0 });
      }
      this.splashes.clear();
      this.droplets.clear();
    }

    get alive() {
      return this.intensity > 0 || this.active > 0 || this.splashes.size > 0 || this.droplets.size > 0;
    }

    respawn(d, cfg, env, anywhere) {
      const { w, h, U } = env;
      d.len = rand(cfg.len[0], cfg.len[1]) * U;
      d.speed = rand(cfg.speed[0], cfg.speed[1]) * U;
      d.y = anywhere ? rand(-0.1, 0.75) * h : rand(-0.35, -0.02) * h;
      // Start further upwind so slanted rain still covers the whole screen.
      d.x = rand(-0.1, 1.1) * w - (this.dirX / this.dirY) * h * 0.5;
      d.ground = rand(0.88, 1.04) * h;
      d.active = true;
      d.m = env.maskValid ? env.sampleMask(d.x, d.y) : 0;
    }

    update(dt, env) {
      if (this.stepIntensity(dt)) {
        this.sinceOn = 0;
        this.nextStrike = rand(1.4, 2.4);
      }
      this.sinceOn += dt;
      this.t += dt;
      const U = env.U;
      const wind = 0.15 + 0.06 * Math.sin(this.t * 0.35) + 0.025 * Math.sin(this.t * 1.7);
      this.dirX = Math.sin(wind);
      this.dirY = Math.cos(wind);

      let active = 0;
      for (const L of this.layers) {
        const cfg = L.cfg;
        const allowed = this.on ? Math.floor(cfg.n * env.q) : 0;
        for (let i = 0; i < L.drops.length; i++) {
          const d = L.drops[i];
          if (!d.active) {
            if (i >= allowed) continue;
            this.respawn(d, cfg, env, this.sinceOn < 0.35);
          }
          active++;
          d.x += this.dirX * d.speed * dt;
          d.y += this.dirY * d.speed * dt;
          if (cfg.collide && env.maskValid) {
            const m = env.sampleMask(d.x, d.y);
            if (m > 0.6 && d.m < 0.35 && d.y > 0) {
              this.splash(d.x, d.y, U, false);
              d.active = false;
              continue;
            }
            d.m = m;
          }
          if (d.y > d.ground) {
            if (cfg.splash && d.ground < env.h) this.splash(d.x, d.ground, U, true);
            d.active = false;
          }
        }
      }
      this.active = active;

      this.splashes.retain((s) => (s.age += dt) < s.life);
      const g = 900 * U;
      this.droplets.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) return false;
        p.vy += g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return true;
      });

      this.flashT += dt;
      if (this.on && !this.reducedMotion) {
        this.nextStrike -= dt;
        if (this.nextStrike <= 0) {
          this.flashT = 0;
          this.nextStrike = rand(6, 12);
        }
      }
      const ft = this.flashT;
      this.flash = ft < 0.06 ? 1 : ft < 0.13 ? 0.15 : ft < 0.2 ? 0.75 : 0.75 * Math.exp(-(ft - 0.2) / 0.16);
    }

    splash(x, y, U, ground) {
      if (ground) {
        const s = this.splashes.spawn();
        if (s) {
          s.x = x;
          s.y = y;
          s.age = 0;
          s.life = rand(0.22, 0.32);
          s.r = rand(7, 13) * U;
        }
      }
      const n = ground ? 2 : 3;
      for (let i = 0; i < n; i++) {
        const p = this.droplets.spawn();
        if (!p) return;
        p.x = x;
        p.y = y;
        p.vx = rand(-70, 70) * U + this.dirX * 60 * U;
        p.vy = -rand(90, 190) * U;
        p.age = 0;
        p.life = rand(0.22, 0.38);
      }
    }

    drawLayer(g, L, U, I) {
      const cfg = L.cfg;
      const dx = this.dirX;
      const dy = this.dirY;
      let any = false;
      g.beginPath();
      for (const d of L.drops) {
        if (!d.active) continue;
        any = true;
        g.moveTo(d.x, d.y);
        g.lineTo(d.x - dx * d.len, d.y - dy * d.len);
      }
      if (!any) return;
      if (cfg.front) {
        g.strokeStyle = `rgba(210,225,255,${cfg.alpha * 0.35 * I})`;
        g.lineWidth = cfg.width * 2.6 * U;
        g.stroke();
      }
      g.strokeStyle = `rgba(210,225,255,${cfg.alpha * I})`;
      g.lineWidth = cfg.width * U;
      g.stroke();
    }

    drawBack(g, env) {
      const { w, h, U } = env;
      const I = this.intensity;
      const sky = g.createLinearGradient(0, 0, 0, h * 0.55);
      sky.addColorStop(0, `rgba(6,10,20,${0.5 * I})`);
      sky.addColorStop(1, 'rgba(6,10,20,0)');
      g.fillStyle = sky;
      g.fillRect(0, 0, w, h * 0.55);

      g.lineCap = 'round';
      this.drawLayer(g, this.layers[0], U, I);
      this.drawLayer(g, this.layers[1], U, I);

      g.lineWidth = 1.1 * U;
      for (const young of [true, false]) {
        g.strokeStyle = `rgba(210,225,255,${(young ? 0.55 : 0.25) * I})`;
        g.beginPath();
        for (const s of this.splashes.items) {
          const k = s.age / s.life;
          if (k < 0.5 !== young) continue;
          const rx = s.r * (0.3 + 0.7 * k);
          g.moveTo(s.x + rx, s.y);
          g.ellipse(s.x, s.y, rx, rx * 0.28, 0, 0, TAU);
        }
        g.stroke();
      }
    }

    drawFront(g, env) {
      const U = env.U;
      const I = this.intensity;
      g.lineCap = 'round';
      this.drawLayer(g, this.layers[2], U, I);
      if (!this.droplets.size) return;
      const r = 1.3 * U;
      g.fillStyle = `rgba(220,232,255,${0.7 * I})`;
      g.beginPath();
      for (const p of this.droplets.items) {
        g.moveTo(p.x + r, p.y);
        g.arc(p.x, p.y, r, 0, TAU);
      }
      g.fill();
    }

    grade() {
      return {
        bg: { mul: [116, 128, 150], desat: 0.55, lift: [120, 150, 200, 0.04] },
        person: { mul: [182, 190, 204], desat: 0.32, lift: null },
        rim: [170, 200, 255, 0.18],
        vignette: 0.5,
      };
    }

    light() {
      return this.flash > 0.01 ? [205, 220, 255, 0.42 * this.flash] : null;
    }
  }

  FX.RainEffect = RainEffect;
})(window.FX = window.FX || {});
