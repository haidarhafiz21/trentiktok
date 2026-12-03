/*
 * Builds each frame in layers:
 *   camera → effects behind you → you (segmented, so those effects stay behind
 *   you) → effects in front.
 * The camera image itself is never tinted or outlined: only the effects are added.
 */
(function (FX) {
  'use strict';

  const { TAU, makeCanvas } = FX.util;

  const HAND_LINKS = [
    [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
    [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
  ];

  class Compositor {
    constructor(canvas, mask) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.mask = mask;
      this.person = makeCanvas(1, 1);
      this.pctx = this.person.getContext('2d');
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
      this.U = Math.min(w, h) / 900;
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

    frameTransform(g) {
      const s = this.s;
      if (this.mirror) g.setTransform(-s, 0, 0, s, this.ox + this.fw * s, this.oy);
      else g.setTransform(s, 0, 0, s, this.ox, this.oy);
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

    /** You, cut out of the current frame, to cover effects that sit behind you. */
    renderPerson() {
      const p = this.pctx;
      p.globalAlpha = 1;
      p.globalCompositeOperation = 'source-over';
      this.drawFrame(p);
      p.globalCompositeOperation = 'destination-in';
      this.frameTransform(p);
      p.drawImage(this.mask.canvas, 0, 0, this.fw, this.fh);
      p.setTransform(1, 0, 0, 1, 0, 0);
      p.globalCompositeOperation = 'source-over';
    }

    /** view = { effects: Effect[] (visible only), env } */
    render(view) {
      const g = this.ctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      if (!this.frame || !this.fw) {
        g.fillStyle = '#07070b';
        g.fillRect(0, 0, this.w, this.h);
        return;
      }
      this.drawFrame(g);

      const { effects, env } = view;
      if (!effects.length) return;
      const layered = effects.some((fx) => fx.layered);
      if (layered) {
        for (const fx of effects) {
          g.save();
          fx.drawBack(g, env);
          g.restore();
        }
        if (this.mask.valid) {
          this.renderPerson();
          g.drawImage(this.person, 0, 0);
        }
      }
      for (const fx of effects) {
        g.save();
        fx.drawFront(g, env);
        g.restore();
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
      const y = this.h - lines.length * lh - 110 * U;
      g.fillStyle = 'rgba(10,10,16,0.66)';
      g.fillRect(x, y, width, lines.length * lh + 16 * U);
      g.fillStyle = '#dff6ff';
      lines.forEach((l, i) => g.fillText(l, x + 12 * U, y + 8 * U + i * lh));
      g.restore();
    }
  }

  FX.Compositor = Compositor;
})(window.FX = window.FX || {});
