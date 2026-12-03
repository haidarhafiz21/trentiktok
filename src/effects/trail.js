/*
 * ☝️ Pointing → write in the air. A smooth neon line follows your fingertip and
 * stays while you write (so you can write a name), then fades out once you stop.
 * Curl the finger briefly to lift the pen between letters.
 */
(function (FX) {
  'use strict';

  const { rand, damp, rgba, mixColor, hslToRgb, Pool, PointFilter } = FX.util;
  const S = FX.sprites;

  const KEEP = 10; // seconds a written point stays while you keep writing
  const GAP = 0.9; // no fingertip for this long → the pen lifts; next point starts a new stroke
  const JUMP = 0.25; // a jump bigger than this (share of the short screen side) also lifts the pen
  const HUES = [190, 320, 45, 265, 150]; // one neon colour per stroke
  const WHITE = [255, 255, 255];
  const AUTO_KEY = '__auto';

  class TrailEffect extends FX.Effect {
    constructor() {
      super('trail', { attack: 0.08, release: 0.8 });
      this.strokes = [];
      this.pens = new Map(); // one pen per hand
      this.sparks = new Pool(160);
      this.time = 0;
      this.hueIndex = 0;
      this.autoPath = false;
      this.orb = S.glow([170, 225, 255], 96, 0.12);
      this.sparkDot = S.glow([210, 235, 255], 32, 0.25);
    }

    get alive() {
      return this.intensity > 0 || this.strokes.length > 0 || this.sparks.size > 0;
    }

    setAnchors(anchors, t) {
      for (const a of anchors) this.feed(a.key, a.x, a.y, t);
    }

    /** One fingertip sample (screen px). Called for every new hand detection. */
    feed(key, x, y, t) {
      let pen = this.pens.get(key);
      if (!pen) {
        pen = { filter: new PointFilter(2.5, 0.03, 1), stroke: null, head: null, target: null, seenT: -1, emit: 0 };
        this.pens.set(key, pen);
      }
      if (pen.seenT >= 0 && t - pen.seenT > GAP) this.liftPen(pen);
      const p = pen.filter.filter(x, y, t);
      const pts = pen.stroke ? pen.stroke.pts : null;
      const last = pts && pts[pts.length - 1];
      if (last && Math.hypot(p.x - last.x, p.y - last.y) > JUMP * Math.min(this.w, this.h)) this.liftPen(pen);
      if (!pen.stroke) {
        pen.stroke = { pts: [], hue: HUES[this.hueIndex++ % HUES.length] };
        this.strokes.push(pen.stroke);
        pen.head = { x: p.x, y: p.y };
      }
      const tail = pen.stroke.pts[pen.stroke.pts.length - 1];
      if (!tail || Math.hypot(p.x - tail.x, p.y - tail.y) > 1.5 * this.U) pen.stroke.pts.push({ x: p.x, y: p.y, t: this.time });
      pen.target = p;
      pen.seenT = t;
    }

    liftPen(pen) {
      pen.filter.reset();
      pen.stroke = null;
      pen.head = null;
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

      for (const [key, pen] of this.pens) {
        const tracking = this.on && pen.head && t - pen.seenT < GAP;
        if (tracking) {
          // The line's end glides to the newest sample between hand detections.
          pen.head.x = damp(pen.head.x, pen.target.x, 0.05, dt);
          pen.head.y = damp(pen.head.y, pen.target.y, 0.05, dt);
          pen.emit += dt * 5;
          while (pen.emit >= 1) {
            pen.emit -= 1;
            this.spark(pen.head.x, pen.head.y, U);
          }
        } else if (pen.head) {
          this.liftPen(pen);
        } else if (t - pen.seenT > 5) {
          this.pens.delete(key);
        }
      }

      for (const s of this.strokes) {
        while (s.pts.length && this.time - s.pts[0].t > KEEP) s.pts.shift();
      }
      this.strokes = this.strokes.filter((s) => s.pts.length > 0);
      // Everything has faded out: start the next session with a clean slate.
      if (!this.on && this.intensity === 0) this.strokes.length = 0;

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
      p.x = x + rand(-3, 3) * U;
      p.y = y + rand(-3, 3) * U;
      p.vx = rand(-40, 40) * U;
      p.vy = rand(-60, 10) * U;
      p.age = 0;
      p.life = rand(0.3, 0.7);
      p.size = rand(6, 11) * U;
    }

    /** Catmull-Rom spline through the samples (as Béziers), ending at the live pen tip. */
    strokePath(pts, head) {
      const P = head ? pts.concat([head]) : pts;
      const path = new Path2D();
      path.moveTo(P[0].x, P[0].y);
      if (P.length === 1) {
        path.lineTo(P[0].x + 0.01, P[0].y); // a single dot
        return path;
      }
      for (let i = 0; i < P.length - 1; i++) {
        const p0 = P[i - 1] || P[i];
        const p1 = P[i];
        const p2 = P[i + 1];
        const p3 = P[i + 2] || p2;
        path.bezierCurveTo(
          p1.x + (p2.x - p0.x) / 6, p1.y + (p2.y - p0.y) / 6,
          p2.x - (p3.x - p1.x) / 6, p2.y - (p3.y - p1.y) / 6,
          p2.x, p2.y
        );
      }
      return path;
    }

    drawFront(g, env) {
      const U = env.U;
      const I = this.intensity;
      if (I <= 0.01 && !this.sparks.size) return;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      g.lineJoin = 'round';
      const heads = new Map();
      for (const pen of this.pens.values()) if (pen.stroke && pen.head) heads.set(pen.stroke, pen.head);

      for (const s of this.strokes) {
        const path = this.strokePath(s.pts, heads.get(s));
        const base = hslToRgb(s.hue, 0.95, 0.6);
        g.strokeStyle = rgba(base, 0.1 * I);
        g.lineWidth = 24 * U;
        g.stroke(path);
        g.strokeStyle = rgba(base, 0.32 * I);
        g.lineWidth = 10 * U;
        g.stroke(path);
        g.strokeStyle = rgba(mixColor(base, WHITE, 0.78), I);
        g.lineWidth = 3.8 * U;
        g.stroke(path);
      }

      for (const head of heads.values()) {
        const s = 34 * U;
        g.globalAlpha = 0.85 * I;
        g.drawImage(this.orb, head.x - s / 2, head.y - s / 2, s, s);
      }
      for (const p of this.sparks.items) {
        const k = p.age / p.life;
        const a = (1 - k) * Math.max(0.3, I);
        if (a <= 0.02) continue;
        const s = p.size * (1 - 0.5 * k);
        g.globalAlpha = a;
        g.drawImage(this.sparkDot, p.x - s / 2, p.y - s / 2, s, s);
      }
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
  }

  FX.TrailEffect = TrailEffect;
})(window.FX = window.FX || {});
