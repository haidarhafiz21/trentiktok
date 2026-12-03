/*
 * Builds each frame in layers:
 *   camera → colour grade → effects behind you → you (segmented) → rim light
 *   → scene light → effects in front → vignette.
 */
(function (FX) {
  'use strict';

  const { TAU, makeCanvas, rgba, rgb } = FX.util;

  const HAND_LINKS = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
    [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];

  const neutralPart = () => ({ mul: [255, 255, 255], desat: 0, lift: [0, 0, 0, 0] });
  const neutralGrade = () => ({ bg: neutralPart(), person: neutralPart(), rim: [255, 255, 255, 0], vignette: 0, strength: 0 });

  /** Blends effect grades by weight; weights above 1 in total are normalised. */
  function mixGrades(list) {
    const out = neutralGrade();
    let total = 0;
    for (const [w] of list) total += w;
    if (total < 0.002) return out;
    const k = total > 1 ? 1 / total : 1;
    const base = total > 1 ? 0 : 1 - total;
    for (const part of ['bg', 'person']) {
      const o = out[part];
      o.mul = [255 * base, 255 * base, 255 * base];
      let lr = 0, lg = 0, lb = 0, la = 0;
      for (const [w, gr] of list) {
        const src = gr[part];
        const f = w * k;
        o.mul[0] += src.mul[0] * f;
        o.mul[1] += src.mul[1] * f;
        o.mul[2] += src.mul[2] * f;
        o.desat += (src.desat || 0) * f;
        if (src.lift) {
          const a = src.lift[3] * f;
          lr += src.lift[0] * a;
          lg += src.lift[1] * a;
          lb += src.lift[2] * a;
          la += a;
        }
      }
      o.lift = la > 0 ? [lr / la, lg / la, lb / la, la] : [0, 0, 0, 0];
    }
    let rr = 0, rg = 0, rb = 0, ra = 0;
    for (const [w, gr] of list) {
      const f = w * k;
      const a = gr.rim[3] * f;
      rr += gr.rim[0] * a;
      rg += gr.rim[1] * a;
      rb += gr.rim[2] * a;
      ra += a;
      out.vignette += (gr.vignette || 0) * f;
    }
    out.rim = ra > 0 ? [rr / ra, rg / ra, rb / ra, ra] : [255, 255, 255, 0];
    out.strength = Math.min(1, total);
    return out;
  }

  class Compositor {
    constructor(canvas, mask) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.mask = mask;
      this.person = makeCanvas(1, 1);
      this.pctx = this.person.getContext('2d');
      this.rim = makeCanvas(1, 1);
      this.rctx = this.rim.getContext('2d');
      this.vignette = makeCanvas(1, 1);
      this.canFilter = typeof this.ctx.filter === 'string';
      this.w = 0;
      this.h = 0;
      this.U = 1;
      this.mirror = true;
      this.frame = null;
      this.fw = 0;
      this.fh = 0;
      this.s = 1;
      this.ox = 0;
      this.oy = 0;
    }

    /** Sizes the backing store; caps total pixels so 4K screens stay smooth. */
    resize(cssW, cssH, dpr) {
      let scale = Math.min(dpr || 1, 2);
      const maxPixels = 2.4e6;
      if (cssW * cssH * scale * scale > maxPixels) scale = Math.sqrt(maxPixels / (cssW * cssH));
      const w = Math.max(2, Math.round(cssW * scale));
      const h = Math.max(2, Math.round(cssH * scale));
      if (w === this.w && h === this.h) return false;
      this.w = this.canvas.width = this.person.width = w;
      this.h = this.canvas.height = this.person.height = h;
      this.rim.width = Math.max(2, Math.round(w * 0.34));
      this.rim.height = Math.max(2, Math.round(h * 0.34));
      this.U = Math.min(w, h) / 900;
      this.buildVignette();
      this.layout();
      return true;
    }

    setFrame(frameCanvas, fw, fh) {
      this.frame = frameCanvas;
      if (fw !== this.fw || fh !== this.fh) {
        this.fw = fw;
        this.fh = fh;
        this.layout();
      }
    }

    layout() {
      if (!this.fw || !this.fh) return;
      this.s = Math.max(this.w / this.fw, this.h / this.fh) * 1.0005;
      this.ox = (this.w - this.fw * this.s) / 2;
      this.oy = (this.h - this.fh * this.s) / 2;
    }

    /** Normalised frame coords → canvas pixels (handles mirroring + cover crop). */
    toScreen(nx, ny) {
      const span = this.fw * this.s;
      return {
        x: this.mirror ? this.ox + (1 - nx) * span : this.ox + nx * span,
        y: this.oy + ny * this.fh * this.s,
      };
    }

    sampleMask(sx, sy) {
      const span = this.fw * this.s;
      if (!span) return 0;
      const u = this.mirror ? 1 - (sx - this.ox) / span : (sx - this.ox) / span;
      return this.mask.sample(u, (sy - this.oy) / (this.fh * this.s));
    }

    frameTransform(g, k = 1, dx = 0, dy = 0) {
      const s = this.s * k;
      if (this.mirror) g.setTransform(-s, 0, 0, s, (this.ox + this.fw * this.s) * k + dx, this.oy * k + dy);
      else g.setTransform(s, 0, 0, s, this.ox * k + dx, this.oy * k + dy);
    }

    drawFrame(g) {
      this.frameTransform(g);
      try {
        g.drawImage(this.frame, 0, 0, this.fw, this.fh);
      } catch (_) {
        // Frame released while switching camera/pipeline; the next one replaces it.
      }
      g.setTransform(1, 0, 0, 1, 0, 0);
    }

    drawMask(g, k = 1, dx = 0, dy = 0) {
      this.frameTransform(g, k, dx, dy);
      g.drawImage(this.mask.canvas, 0, 0, this.fw, this.fh);
      g.setTransform(1, 0, 0, 1, 0, 0);
    }

    applyGrade(g, part) {
      const { w, h } = this;
      if (part.desat > 0.004) {
        g.globalCompositeOperation = 'saturation';
        g.fillStyle = `rgba(128,128,128,${Math.min(1, part.desat)})`;
        g.fillRect(0, 0, w, h);
      }
      const m = part.mul;
      if (m[0] < 254.5 || m[1] < 254.5 || m[2] < 254.5) {
        g.globalCompositeOperation = 'multiply';
        g.fillStyle = rgb(m);
        g.fillRect(0, 0, w, h);
      }
      const l = part.lift;
      if (l && l[3] > 0.004) {
        g.globalCompositeOperation = 'screen';
        g.fillStyle = rgba(l, Math.min(1, l[3]));
        g.fillRect(0, 0, w, h);
      }
      g.globalCompositeOperation = 'source-over';
    }

    renderPerson(part) {
      const p = this.pctx;
      p.globalAlpha = 1;
      p.globalCompositeOperation = 'source-over';
      this.drawFrame(p);
      this.applyGrade(p, part);
      p.globalCompositeOperation = 'destination-in';
      this.drawMask(p);
      p.globalCompositeOperation = 'source-over';
    }

    /** Thin glowing outline around the person (dilated mask minus mask). */
    drawRim(g, color) {
      const r = this.rctx;
      const rw = this.rim.width;
      const rh = this.rim.height;
      const k = rw / this.w;
      r.globalAlpha = 1;
      r.globalCompositeOperation = 'source-over';
      r.clearRect(0, 0, rw, rh);
      const rad = Math.max(1, 3.2 * this.U * k);
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        this.drawMask(r, k, Math.cos(a) * rad, Math.sin(a) * rad);
      }
      r.globalCompositeOperation = 'destination-out';
      this.drawMask(r, k);
      r.globalCompositeOperation = 'source-in';
      r.fillStyle = rgb(color);
      r.fillRect(0, 0, rw, rh);
      r.globalCompositeOperation = 'source-over';

      g.globalCompositeOperation = 'lighter';
      if (this.canFilter) {
        g.filter = `blur(${Math.max(2, Math.round(10 * this.U))}px)`;
        g.globalAlpha = Math.min(1, color[3] * 0.75);
        g.drawImage(this.rim, 0, 0, this.w, this.h);
        g.filter = 'none';
      }
      g.globalAlpha = Math.min(1, color[3] * 0.8);
      g.drawImage(this.rim, 0, 0, this.w, this.h);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    buildVignette() {
      const vw = 512;
      const vh = Math.max(2, Math.round((512 * this.h) / this.w));
      this.vignette.width = vw;
      this.vignette.height = vh;
      const g = this.vignette.getContext('2d');
      const grad = g.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.3, vw / 2, vh / 2, Math.hypot(vw, vh) * 0.56);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.8)');
      g.fillStyle = grad;
      g.fillRect(0, 0, vw, vh);
    }

    /**
     * view = { effects: Effect[] (visible only), grade, light: [r,g,b,a] | null, env }
     */
    render(view) {
      const g = this.ctx;
      const { w, h } = this;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      if (!this.frame || !this.fw) {
        g.fillStyle = '#07070b';
        g.fillRect(0, 0, w, h);
        return;
      }
      this.drawFrame(g);

      const { effects, grade, light, env } = view;
      if (!effects.length) return;

      const graded = grade.strength > 0.002;
      if (graded) this.applyGrade(g, grade.bg);
      for (const fx of effects) {
        g.save();
        fx.drawBack(g, env);
        g.restore();
      }
      if (this.mask.valid) {
        this.renderPerson(graded ? grade.person : neutralPart());
        g.drawImage(this.person, 0, 0);
        if (grade.rim[3] > 0.01) this.drawRim(g, grade.rim);
      }
      if (light && light[3] > 0.003) {
        g.globalCompositeOperation = 'screen';
        g.fillStyle = rgba(light, Math.min(0.85, light[3]));
        g.fillRect(0, 0, w, h);
        g.globalCompositeOperation = 'source-over';
      }
      for (const fx of effects) {
        g.save();
        fx.drawFront(g, env);
        g.restore();
      }
      if (graded && grade.vignette > 0.01) {
        g.globalAlpha = Math.min(1, grade.vignette);
        g.drawImage(this.vignette, 0, 0, w, h);
        g.globalAlpha = 1;
      }
    }

    /** Landmark skeleton + labels, for the debug view. */
    drawHands(hands) {
      const g = this.ctx;
      const U = this.U;
      g.save();
      g.lineCap = 'round';
      for (const hand of hands) {
        const pts = hand.lm.map((p) => this.toScreen(p.x, p.y));
        g.strokeStyle = 'rgba(255,255,255,0.8)';
        g.lineWidth = 2.4 * U;
        g.beginPath();
        for (const [a, b] of HAND_LINKS) {
          g.moveTo(pts[a].x, pts[a].y);
          g.lineTo(pts[b].x, pts[b].y);
        }
        g.stroke();
        g.fillStyle = '#5ee7ff';
        for (const p of pts) {
          g.beginPath();
          g.arc(p.x, p.y, 3.4 * U, 0, TAU);
          g.fill();
        }
        const label = hand.gesture + (hand.canned && hand.canned !== 'None' ? `  ·  ${hand.canned}` : '');
        const fs = Math.round(15 * U);
        g.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`;
        const tw = g.measureText(label).width;
        const x = pts[0].x - tw / 2 - 10 * U;
        const y = pts[0].y + 18 * U;
        g.fillStyle = 'rgba(10,10,16,0.72)';
        g.beginPath();
        if (g.roundRect) g.roundRect(x, y, tw + 20 * U, fs + 12 * U, 8 * U);
        else g.rect(x, y, tw + 20 * U, fs + 12 * U);
        g.fill();
        g.fillStyle = '#fff';
        g.textBaseline = 'top';
        g.fillText(label, x + 10 * U, y + 6 * U);
      }
      g.restore();
    }

    drawStats(lines) {
      const g = this.ctx;
      const U = this.U;
      const fs = Math.round(13 * U);
      g.save();
      g.font = `500 ${fs}px ui-monospace, Consolas, monospace`;
      g.textBaseline = 'top';
      const lh = fs * 1.45;
      const width = Math.max(...lines.map((l) => g.measureText(l).width)) + 24 * U;
      const x = 16 * U;
      const y = this.h - lines.length * lh - 150 * U;
      g.fillStyle = 'rgba(10,10,16,0.66)';
      g.fillRect(x, y, width, lines.length * lh + 16 * U);
      g.fillStyle = '#dff6ff';
      lines.forEach((l, i) => g.fillText(l, x + 12 * U, y + 8 * U + i * lh));
      g.restore();
    }
  }

  FX.Compositor = Compositor;
  FX.mixGrades = mixGrades;
})(window.FX = window.FX || {});
