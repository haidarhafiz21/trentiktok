/* 👍 Thumbs up → fireworks behind you, with light trails and a flash that lights the room. */
(function (FX) {
  'use strict';

  const { TAU, rand, pick, weighted, damp, Pool, makeCanvas, rgb, rgba, mixColor } = FX.util;
  const S = FX.sprites;

  const COLORS = [
    [255, 196, 92], // gold
    [255, 246, 228], // white
    [255, 92, 150], // rose
    [178, 110, 255], // violet
    [96, 214, 255], // cyan
    [150, 255, 130], // lime
    [255, 84, 70], // red
    [255, 140, 60], // orange
  ];
  const PAIRS = [[0, 0], [1, 0], [2, 3], [4, 1], [6, 0], [3, 2], [5, 4], [7, 0], [1, 4], [2, 1]];
  const ALPHAS = [0.3, 0.55, 0.8, 1];
  const SHELLS = [['peony', 3], ['chrys', 2], ['willow', 1.2], ['ring', 1.1], ['crossette', 0.8], ['glitter', 1]];
  const GRAVITY_ROCKET = 1600;

  class FireworksEffect extends FX.Effect {
    constructor() {
      super('fireworks', { attack: 0.2, release: 1 });
      this.rockets = new Pool(24);
      this.sparks = new Pool(2600);
      this.flashes = new Pool(12);
      this.splits = [];
      this.nextLaunch = 0;
      this.lightLevel = 0;
      this.lightColor = COLORS[0];
      this.idle = 99;
      this.cleared = true;
      this.trail = null;
      this.tctx = null;
      this.buckets = COLORS.map(() => ALPHAS.map(() => []));
      this.colorStr = COLORS.map(rgb);
      this.heads = COLORS.map((c) => S.glow(c, 48, 0.18));
    }

    resize(w, h, U) {
      super.resize(w, h, U);
      this.trail = makeCanvas(w, h);
      this.tctx = this.trail.getContext('2d');
      this.cleared = true;
    }

    get alive() {
      return this.intensity > 0 || this.sparks.size > 0 || this.rockets.size > 0 || this.idle < 1.2;
    }

    update(dt, env) {
      const started = this.stepIntensity(dt);
      const { w, h, U } = env;
      if (started) {
        // Instant feedback: one burst right away, rockets follow.
        this.burst(rand(0.25, 0.75) * w, rand(0.16, 0.3) * h, env);
        this.launch(env, 0.05);
        this.launch(env, 0.35);
        this.nextLaunch = 0.9;
      }
      if (this.on) {
        this.nextLaunch -= dt;
        if (this.nextLaunch <= 0) {
          const salvo = Math.random() < 0.25 ? (Math.random() < 0.4 ? 3 : 2) : 1;
          for (let i = 0; i < salvo; i++) this.launch(env, i * rand(0.08, 0.2));
          this.nextLaunch = rand(0.5, 1.05);
        }
      }

      const g = GRAVITY_ROCKET * U;
      this.rockets.retain((r) => {
        if (r.delay > 0) {
          r.delay -= dt;
          return true;
        }
        r.vy += g * dt;
        r.px = r.x;
        r.py = r.y;
        r.x += r.vx * dt;
        r.y += r.vy * dt;
        r.emit += dt * 70 * env.q;
        while (r.emit >= 1) {
          r.emit -= 1;
          this.exhaust(r, U);
        }
        if (r.vy >= -60 * U || r.y <= r.targetY) {
          this.burst(r.x, r.y, env);
          return false;
        }
        return true;
      });

      const splits = this.splits;
      splits.length = 0;
      this.sparks.retain((p) => {
        p.age += dt;
        if (p.age >= p.life) {
          if (p.split) splits.push(p.x, p.y, p.c2);
          return false;
        }
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag;
        p.vy = p.vy * drag + p.g * dt;
        p.px = p.x;
        p.py = p.y;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        return true;
      });
      for (let i = 0; i < splits.length; i += 3) this.crackle(splits[i], splits[i + 1], splits[i + 2], U);

      this.flashes.retain((f) => (f.age += dt) < 0.5);
      this.lightLevel = damp(this.lightLevel, 0, 0.22, dt);
      if (this.sparks.size || this.rockets.size) this.idle = 0;
      else this.idle += dt;
    }

    launch(env, delay) {
      const r = this.rockets.spawn();
      if (!r) return;
      const { w, h, U } = env;
      // Mostly to the sides so bursts frame you instead of hiding behind your head.
      const side = Math.random() < 0.78;
      r.x = side ? (Math.random() < 0.5 ? rand(0.08, 0.36) : rand(0.64, 0.92)) * w : rand(0.3, 0.7) * w;
      r.y = h + 10 * U;
      r.px = r.x;
      r.py = r.y;
      r.targetY = rand(0.1, 0.36) * h;
      r.vy = -Math.sqrt(2 * GRAVITY_ROCKET * U * (r.y - r.targetY)) * rand(1, 1.04);
      r.vx = rand(-50, 50) * U + (w / 2 - r.x) * 0.05;
      r.delay = delay;
      r.emit = 0;
      r.color = pick([0, 1, 7]);
    }

    exhaust(r, U) {
      const p = this.sparks.spawn();
      if (!p) return;
      p.x = p.px = r.x + rand(-2, 2) * U;
      p.y = p.py = r.y;
      p.vx = r.vx * 0.2 + rand(-30, 30) * U;
      p.vy = r.vy * 0.12 + rand(20, 60) * U;
      p.age = 0;
      p.life = rand(0.25, 0.5);
      p.drag = 3;
      p.g = 200 * U;
      p.c1 = p.c2 = r.color;
      p.size = 0.6;
      p.twinkle = false;
      p.split = false;
    }

    burst(x, y, env) {
      const { U, q } = env;
      const type = weighted(SHELLS);
      const [c1, c2] = pick(PAIRS);
      const base = type === 'ring' ? 72 : type === 'willow' ? 95 : type === 'crossette' ? 26 : 125;
      const count = Math.max(12, Math.round(base * q));
      const speed = (type === 'willow' ? 330 : type === 'crossette' ? 260 : 380) * U * rand(0.9, 1.1);
      const tilt = rand(0.35, 1);
      const rot = rand(0, TAU);
      const cr = Math.cos(rot);
      const sr = Math.sin(rot);
      for (let i = 0; i < count; i++) {
        const p = this.sparks.spawn();
        if (!p) break;
        let dx;
        let dy;
        if (type === 'ring') {
          const a = (i / count) * TAU;
          const ex = Math.cos(a);
          const ey = Math.sin(a) * tilt;
          dx = ex * cr - ey * sr;
          dy = ex * sr + ey * cr;
        } else {
          // Uniform directions on a sphere, projected: reads as a 3D shell.
          const z = rand(-1, 1);
          const a = rand(0, TAU);
          const rr = Math.sqrt(1 - z * z);
          dx = rr * Math.cos(a);
          dy = rr * Math.sin(a);
        }
        const v = speed * (type === 'ring' ? rand(0.97, 1.03) : rand(0.9, 1.04));
        p.x = p.px = x;
        p.y = p.py = y;
        p.vx = dx * v;
        p.vy = dy * v;
        p.age = 0;
        p.drag = type === 'willow' ? 2.6 : type === 'chrys' ? 1.5 : 1.9;
        p.g = (type === 'willow' ? 120 : 160) * U;
        p.life = type === 'willow' ? rand(2.2, 3) : type === 'chrys' ? rand(1.4, 1.9) : rand(1, 1.5);
        p.c1 = c1;
        p.c2 = c2;
        p.size = type === 'willow' ? 0.85 : 1;
        p.twinkle = type === 'glitter' || type === 'willow';
        p.split = type === 'crossette';
        if (p.split) p.life = rand(0.5, 0.65);
      }
      const f = this.flashes.spawn();
      if (f) {
        f.x = x;
        f.y = y;
        f.age = 0;
        f.c = COLORS[c1];
        f.r = speed * 0.9;
      }
      this.lightLevel = Math.min(1.4, this.lightLevel + 0.9);
      this.lightColor = COLORS[c1];
    }

    crackle(x, y, c, U) {
      for (let i = 0; i < 5; i++) {
        const p = this.sparks.spawn();
        if (!p) return;
        const a = rand(0, TAU);
        const v = rand(110, 170) * U;
        p.x = p.px = x;
        p.y = p.py = y;
        p.vx = Math.cos(a) * v;
        p.vy = Math.sin(a) * v;
        p.age = 0;
        p.life = rand(0.5, 0.8);
        p.drag = 2;
        p.g = 160 * U;
        p.c1 = p.c2 = c;
        p.size = 0.8;
        p.twinkle = true;
        p.split = false;
      }
    }

    drawBack(g, env) {
      const t = this.tctx;
      if (!t) return;
      const { w, h, U } = env;
      if (this.idle > 1.2) {
        if (!this.cleared) {
          t.clearRect(0, 0, w, h);
          this.cleared = true;
        }
        return;
      }
      this.cleared = false;

      // Fade the persistent layer: this is what turns sparks into trails.
      t.globalAlpha = 1;
      t.globalCompositeOperation = 'destination-out';
      t.fillStyle = `rgba(0,0,0,${1 - Math.exp(-env.dt / 0.075)})`;
      t.fillRect(0, 0, w, h);

      for (const row of this.buckets) for (const list of row) list.length = 0;
      for (const p of this.sparks.items) {
        const k = p.age / p.life;
        let a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
        if (p.twinkle && k > 0.35 && Math.random() < 0.45) a *= 0.12;
        if (a < 0.06) {
          p.ai = -1;
          continue;
        }
        p.ci = k < 0.55 ? p.c1 : p.c2;
        p.ai = a > 0.85 ? 3 : a > 0.6 ? 2 : a > 0.35 ? 1 : 0;
        this.buckets[p.ci][p.ai].push(p);
      }

      t.globalCompositeOperation = 'lighter';
      t.lineCap = 'round';
      t.lineWidth = 2.1 * U;
      for (let ci = 0; ci < COLORS.length; ci++) {
        t.strokeStyle = this.colorStr[ci];
        for (let ai = 0; ai < ALPHAS.length; ai++) {
          const list = this.buckets[ci][ai];
          if (!list.length) continue;
          t.globalAlpha = ALPHAS[ai];
          t.beginPath();
          for (const p of list) {
            t.moveTo(p.px, p.py);
            t.lineTo(p.x, p.y);
          }
          t.stroke();
        }
      }
      t.globalAlpha = 1;
      t.strokeStyle = 'rgb(255,236,200)';
      t.lineWidth = 2.6 * U;
      t.beginPath();
      for (const r of this.rockets.items) {
        if (r.delay > 0) continue;
        t.moveTo(r.px, r.py);
        t.lineTo(r.x, r.y);
      }
      t.stroke();
      t.globalCompositeOperation = 'source-over';

      g.globalCompositeOperation = 'lighter';
      const fade = Math.max(0.35, this.intensity);
      for (const f of this.flashes.items) {
        const k = f.age / 0.5;
        const a = (1 - k) * (1 - k) * 0.5 * fade;
        const r = f.r * (0.8 + 0.5 * k);
        const grad = g.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
        grad.addColorStop(0, rgba(f.c, a));
        grad.addColorStop(1, rgba(f.c, 0));
        g.fillStyle = grad;
        g.fillRect(f.x - r, f.y - r, r * 2, r * 2);
      }
      g.drawImage(this.trail, 0, 0);
      for (const p of this.sparks.items) {
        if (p.ai < 0 || p.age > p.life * 0.85) continue;
        const s = 9 * U * p.size;
        g.globalAlpha = ALPHAS[p.ai] * 0.8;
        g.drawImage(this.heads[p.ci], p.x - s / 2, p.y - s / 2, s, s);
      }
      g.globalAlpha = 1;
      for (const r of this.rockets.items) {
        if (r.delay > 0) continue;
        const s = 15 * U;
        g.drawImage(this.heads[r.color], r.x - s / 2, r.y - s / 2, s, s);
      }
      g.globalCompositeOperation = 'source-over';
    }

    grade() {
      const rim = mixColor([255, 236, 210], this.lightColor, Math.min(0.5, this.lightLevel * 0.4));
      return {
        bg: { mul: [74, 80, 110], desat: 0.25, lift: null },
        person: { mul: [160, 160, 176], desat: 0.08, lift: null },
        rim: [rim[0], rim[1], rim[2], 0.6 + 0.3 * Math.min(1, this.lightLevel)],
        vignette: 0.55,
      };
    }

    light() {
      if (this.lightLevel < 0.01) return null;
      const c = this.lightColor;
      return [c[0], c[1], c[2], 0.11 * this.lightLevel];
    }
  }

  FX.FireworksEffect = FireworksEffect;
})(window.FX = window.FX || {});
