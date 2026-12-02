/* 👌 OK sign → golden glints catch along your outline, with drifting gold dust. */
(function (FX) {
  'use strict';

  const { TAU, rand, easeOutBack, smoothstep, Pool } = FX.util;
  const S = FX.sprites;

  class SparkleEffect extends FX.Effect {
    constructor() {
      super('sparkle', { attack: 0.2, release: 0.9 });
      this.glints = new Pool(90);
      this.dust = new Pool(320);
      this.glintAcc = 0;
      this.dustAcc = 0;
      this.goldStar = S.star([255, 212, 120], 96);
      this.whiteStar = S.star([255, 244, 222], 96);
      this.goldDot = S.glow([255, 198, 96], 32, 0.25);
    }

    get alive() {
      return this.intensity > 0 || this.glints.size > 0 || this.dust.size > 0;
    }

    update(dt, env) {
      if (this.stepIntensity(dt)) this.glintAcc = 4;
      const U = env.U;
      if (this.on && this.intensity > 0.05) {
        this.glintAcc += 22 * this.intensity * env.q * dt;
        while (this.glintAcc >= 1) {
          this.glintAcc -= 1;
          this.spawnGlint(env);
        }
        this.dustAcc += 70 * this.intensity * env.q * dt;
        while (this.dustAcc >= 1) {
          this.dustAcc -= 1;
          this.spawnDust(env);
        }
      }
      this.glints.retain((p) => (p.age += dt) < p.life);
      this.dust.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) return false;
        p.vx += Math.sin(p.age * 3 + p.ph) * 8 * U * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return true;
      });
    }

    /** Prefers the soft edge of your silhouette, where light would catch hair and clothes. */
    spawnGlint(env) {
      const { w, h, U } = env;
      let x = rand(0.15, 0.85) * w;
      let y = rand(0.08, 0.8) * h;
      if (env.maskValid) {
        for (let i = 0; i < 14; i++) {
          const cx = rand(0.06, 0.94) * w;
          const cy = rand(0.04, 0.92) * h;
          const m = env.sampleMask(cx, cy);
          if (m > 0.05 && m < 0.95) {
            x = cx;
            y = cy;
            break;
          }
        }
      }
      const p = this.glints.spawn();
      if (!p) return;
      p.x = x;
      p.y = y;
      p.age = 0;
      p.life = rand(0.8, 1.3);
      p.size = rand(40, 90) * U;
      p.rot = rand(0, Math.PI / 4);
      p.gold = Math.random() < 0.7;
    }

    spawnDust(env) {
      const { w, h, U } = env;
      const p = this.dust.spawn();
      if (!p) return;
      p.x = rand(0, 1) * w;
      p.y = rand(0.1, 1.05) * h;
      p.vx = rand(-10, 10) * U;
      p.vy = -rand(15, 45) * U;
      p.age = 0;
      p.life = rand(2.4, 4);
      p.size = rand(3, 7) * U;
      p.ph = rand(0, TAU);
      p.back = Math.random() < 0.5;
    }

    drawDust(g, back) {
      for (const p of this.dust.items) {
        if (p.back !== back) continue;
        const k = p.age / p.life;
        const twinkle = 0.55 + 0.45 * Math.sin(p.age * 9 + p.ph);
        const a = Math.min(1, p.age / 0.3) * (1 - smoothstep(0.6, 1, k)) * twinkle;
        if (a < 0.02) continue;
        const s = p.size * 2.4;
        g.globalAlpha = a * 0.9;
        g.drawImage(this.goldDot, p.x - s / 2, p.y - s / 2, s, s);
      }
    }

    drawBack(g) {
      g.globalCompositeOperation = 'lighter';
      this.drawDust(g, true);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    drawFront(g) {
      g.globalCompositeOperation = 'lighter';
      this.drawDust(g, false);
      for (const p of this.glints.items) {
        const k = p.age / p.life;
        const grow = k < 0.25 ? easeOutBack(k / 0.25) : 1 - smoothstep(0.25, 1, k) * 0.85;
        const s = p.size * Math.max(0, grow);
        const a = k < 0.2 ? k / 0.2 : 1 - smoothstep(0.5, 1, k);
        if (s < 1 || a < 0.02) continue;
        const r = p.rot + k * 0.6;
        const c = Math.cos(r);
        const sn = Math.sin(r);
        g.globalAlpha = a;
        g.setTransform(c, sn, -sn, c, p.x, p.y);
        g.drawImage(p.gold ? this.goldStar : this.whiteStar, -s / 2, -s / 2, s, s);
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    grade() {
      return {
        bg: { mul: [228, 206, 170], desat: 0.08, lift: [255, 200, 120, 0.06] },
        person: { mul: [255, 242, 224], desat: 0, lift: [255, 210, 140, 0.05] },
        rim: [255, 214, 140, 0.55],
        vignette: 0.3,
      };
    }
  }

  FX.SparkleEffect = SparkleEffect;
})(window.FX = window.FX || {});
