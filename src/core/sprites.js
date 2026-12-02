/* Procedurally rendered sprites, built once and cached. No image files needed. */
(function (FX) {
  'use strict';

  const { TAU, makeCanvas, rgba, rgb, mixColor } = FX.util;
  const cache = new Map();
  const memo = (key, build) => {
    let v = cache.get(key);
    if (!v) {
      v = build();
      cache.set(key, v);
    }
    return v;
  };

  /** Soft round light with a hot core. Meant for additive ('lighter') drawing. */
  function glow(color, size = 64, core = 0.16) {
    return memo(`glow:${color.join(',')}:${size}:${core}`, () => {
      const c = makeCanvas(size, size);
      const g = c.getContext('2d');
      const r = size / 2;
      const hot = mixColor(color, [255, 255, 255], 0.55);
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(core, rgba(hot, 0.9));
      grad.addColorStop(0.42, rgba(color, 0.3));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      return c;
    });
  }

  /** Plain soft disc (no hot core): bokeh, snow, haze. */
  function softDot(color, size = 64, hardness = 0.35, alpha = 1) {
    return memo(`dot:${color.join(',')}:${size}:${hardness}:${alpha}`, () => {
      const c = makeCanvas(size, size);
      const g = c.getContext('2d');
      const r = size / 2;
      const grad = g.createRadialGradient(r, r, 0, r, r, r);
      grad.addColorStop(0, rgba(color, alpha));
      grad.addColorStop(hardness, rgba(color, alpha * 0.85));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, size, size);
      return c;
    });
  }

  /** Chubby heart centred on (cx, cy); `s` is the heart's width. */
  function heartPath(g, cx, cy, s) {
    g.beginPath();
    g.moveTo(cx, cy + 0.44 * s);
    g.bezierCurveTo(cx - 0.1 * s, cy + 0.36 * s, cx - 0.5 * s, cy + 0.1 * s, cx - 0.5 * s, cy - 0.16 * s);
    g.bezierCurveTo(cx - 0.5 * s, cy - 0.38 * s, cx - 0.33 * s, cy - 0.48 * s, cx - 0.24 * s, cy - 0.48 * s);
    g.bezierCurveTo(cx - 0.12 * s, cy - 0.48 * s, cx - 0.03 * s, cy - 0.42 * s, cx, cy - 0.3 * s);
    g.bezierCurveTo(cx + 0.03 * s, cy - 0.42 * s, cx + 0.12 * s, cy - 0.48 * s, cx + 0.24 * s, cy - 0.48 * s);
    g.bezierCurveTo(cx + 0.33 * s, cy - 0.48 * s, cx + 0.5 * s, cy - 0.38 * s, cx + 0.5 * s, cy - 0.16 * s);
    g.bezierCurveTo(cx + 0.5 * s, cy + 0.1 * s, cx + 0.1 * s, cy + 0.36 * s, cx, cy + 0.44 * s);
    g.closePath();
  }

  /**
   * Glossy heart with soft outer glow. Returns { canvas, scale } where `scale`
   * converts a desired heart width into the sprite's draw size.
   */
  function heart(top, bottom, glowColor, size = 128) {
    return memo(`heart:${top}:${bottom}:${glowColor}:${size}`, () => {
      const pad = Math.ceil(size * 0.32);
      const W = size + pad * 2;
      const c = makeCanvas(W, W);
      const g = c.getContext('2d');
      const cx = W / 2;
      const cy = W / 2;

      g.save();
      g.shadowColor = rgba(glowColor, 0.75);
      g.shadowBlur = size * 0.24;
      heartPath(g, cx, cy, size);
      g.fillStyle = rgb(bottom);
      g.fill();
      g.restore();

      const body = g.createLinearGradient(cx - size * 0.35, cy - size * 0.5, cx + size * 0.2, cy + size * 0.45);
      body.addColorStop(0, rgb(top));
      body.addColorStop(1, rgb(bottom));
      heartPath(g, cx, cy, size);
      g.fillStyle = body;
      g.fill();

      g.save();
      heartPath(g, cx, cy, size);
      g.clip();
      // Rim darkening toward the lower right gives the heart volume.
      const shade = g.createRadialGradient(cx - size * 0.12, cy - size * 0.12, size * 0.18, cx, cy, size * 0.62);
      shade.addColorStop(0, 'rgba(0,0,0,0)');
      shade.addColorStop(1, rgba(mixColor(bottom, [40, 0, 20], 0.6), 0.45));
      g.fillStyle = shade;
      g.fillRect(0, 0, W, W);
      // Specular highlight on the upper-left lobe.
      g.translate(cx - size * 0.24, cy - size * 0.26);
      g.rotate(-0.55);
      g.scale(1, 0.55);
      const hl = g.createRadialGradient(0, 0, 0, 0, 0, size * 0.17);
      hl.addColorStop(0, 'rgba(255,255,255,0.9)');
      hl.addColorStop(0.5, 'rgba(255,255,255,0.35)');
      hl.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = hl;
      g.beginPath();
      g.arc(0, 0, size * 0.17, 0, TAU);
      g.fill();
      g.restore();

      return { canvas: c, scale: W / size };
    });
  }

  /** Out-of-focus heart for depth (drawn behind the person). */
  function heartBokeh(color, size = 96, blur = 14) {
    return memo(`heartBokeh:${color}:${size}:${blur}`, () => {
      const pad = Math.ceil(blur * 2.2);
      const W = size + pad * 2;
      const c = makeCanvas(W, W);
      const g = c.getContext('2d');
      // Shape is drawn off-canvas; only its blurred shadow lands inside.
      const off = W * 3;
      g.shadowColor = rgba(color, 0.95);
      g.shadowBlur = blur;
      g.shadowOffsetX = off;
      heartPath(g, W / 2 - off, W / 2, size);
      g.fillStyle = '#000';
      g.fill();
      return { canvas: c, scale: W / size };
    });
  }

  /** Faceted gem (classic diamond silhouette): lit crown, darker pavilion, glow. */
  function gem(color, size = 128) {
    return memo(`gem:${color.join(',')}:${size}`, () => {
      const pad = Math.ceil(size * 0.32);
      const W = size + pad * 2;
      const c = makeCanvas(W, W);
      const g = c.getContext('2d');
      const cx = W / 2;
      const cy = W / 2 + size * 0.04;
      const P = (x, y) => [cx + x * size, cy + y * size];
      const T1 = P(-0.28, -0.36);
      const T2 = P(0.28, -0.36);
      const G1 = P(-0.5, -0.12);
      const G2 = P(-0.16, -0.12);
      const G3 = P(0.16, -0.12);
      const G4 = P(0.5, -0.12);
      const B = P(0, 0.5);
      const light = (k) => rgb(mixColor(color, [255, 255, 255], k));
      const dark = (k) => rgb(mixColor(color, [24, 34, 70], k));
      const poly = (pts) => {
        g.beginPath();
        g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
        g.closePath();
      };
      const outline = [T1, T2, G4, B, G1];

      g.save();
      g.shadowColor = rgba(color, 0.85);
      g.shadowBlur = size * 0.24;
      poly(outline);
      g.fillStyle = rgb(color);
      g.fill();
      g.restore();

      const faces = [
        [[G1, T1, G2], light(0.45)],
        [[T1, T2, G3, G2], light(0.78)],
        [[T2, G4, G3], light(0.2)],
        [[G1, G2, B], dark(0.18)],
        [[G2, G3, B], light(0.3)],
        [[G3, G4, B], dark(0.45)],
      ];
      for (const [pts, fill] of faces) {
        poly(pts);
        g.fillStyle = fill;
        g.fill();
      }

      g.save();
      poly(outline);
      g.clip();
      const shine = g.createRadialGradient(...P(-0.12, -0.28), 0, ...P(-0.12, -0.28), size * 0.2);
      shine.addColorStop(0, 'rgba(255,255,255,0.95)');
      shine.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = shine;
      g.fillRect(0, 0, W, W);
      g.restore();

      g.strokeStyle = 'rgba(255,255,255,0.6)';
      g.lineWidth = Math.max(1, size * 0.012);
      g.lineJoin = 'round';
      g.beginPath();
      for (const [a, b] of [[G1, G4], [T1, G2], [T2, G3], [G2, B], [G3, B]]) {
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
      }
      g.stroke();
      poly(outline);
      g.stroke();
      return { canvas: c, scale: W / size };
    });
  }

  /** Six-armed snow crystal. */
  function crystal(size = 64) {
    return memo(`crystal:${size}`, () => {
      const c = makeCanvas(size, size);
      const g = c.getContext('2d');
      const r = size * 0.4;
      g.translate(size / 2, size / 2);
      g.strokeStyle = 'rgba(255,255,255,0.95)';
      g.lineCap = 'round';
      g.lineWidth = Math.max(1, size * 0.045);
      g.shadowColor = 'rgba(190,225,255,0.9)';
      g.shadowBlur = size * 0.09;
      for (let i = 0; i < 6; i++) {
        g.save();
        g.rotate((i * TAU) / 6);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -r);
        for (const t of [0.42, 0.68]) {
          const y = -r * t;
          const b = r * (0.34 - t * 0.2);
          g.moveTo(0, y);
          g.lineTo(-b, y - b * 0.85);
          g.moveTo(0, y);
          g.lineTo(b, y - b * 0.85);
        }
        g.stroke();
        g.restore();
      }
      return c;
    });
  }

  /** Four-point star glint. */
  function star(color, size = 96) {
    return memo(`star:${color.join(',')}:${size}`, () => {
      const c = makeCanvas(size, size);
      const g = c.getContext('2d');
      const r = size / 2;
      g.translate(r, r);
      g.globalCompositeOperation = 'lighter';
      for (const rot of [0, Math.PI / 2]) {
        g.save();
        g.rotate(rot);
        const grad = g.createLinearGradient(-r, 0, r, 0);
        grad.addColorStop(0, rgba(color, 0));
        grad.addColorStop(0.5, 'rgba(255,255,255,1)');
        grad.addColorStop(1, rgba(color, 0));
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(-r, 0);
        g.quadraticCurveTo(0, -r * 0.06, r, 0);
        g.quadraticCurveTo(0, r * 0.06, -r, 0);
        g.fill();
        g.restore();
      }
      const core = g.createRadialGradient(0, 0, 0, 0, 0, r * 0.38);
      core.addColorStop(0, 'rgba(255,255,255,1)');
      core.addColorStop(0.3, rgba(color, 0.55));
      core.addColorStop(1, rgba(color, 0));
      g.fillStyle = core;
      g.fillRect(-r, -r, size, size);
      return c;
    });
  }

  FX.sprites = { glow, softDot, heart, heartBokeh, heartPath, gem, crystal, star };
})(window.FX = window.FX || {});
