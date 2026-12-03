/*
 * Hand gesture classification from MediaPipe landmarks.
 * Rules use joint angles from 3D world landmarks (rotation independent) plus
 * image-space checks for direction (thumb up vs down). Thresholds were tuned on
 * real photos; see README for the gesture list.
 */
(function (FX) {
  'use strict';

  const { clamp } = FX.util;
  const RAD2DEG = 180 / Math.PI;
  const FINGERS = {
    index: [5, 6, 7, 8],
    middle: [9, 10, 11, 12],
    ring: [13, 14, 15, 16],
    pinky: [17, 18, 19, 20],
  };

  // Seconds a gesture must be held before its effect starts. Shapes that hands pass
  // through on the way to other gestures (pointing, OK) need a longer hold.
  const HOLD = { heart: 0.2, diamond: 0.25, thumbUp: 0.25, thumbDown: 0.25, rock: 0.25, peace: 0.3, ok: 0.35, point: 0.4 };
  // When two gestures are confirmed at once (one per hand), the more reliable one wins.
  const PRIORITY = ['thumbUp', 'thumbDown', 'rock', 'peace', 'heart', 'diamond', 'ok', 'point'];
  const GESTURES = PRIORITY;
  const MIN_ON = 3; // an effect, once started, runs at least this long (s)
  const LINGER = 2; // ...and keeps running this long after the hands relax (s)
  const SWITCH_MARGIN = 1.6; // taking over from a gesture still on screen needs 1.6x the hold
  const TRANSITIONAL = new Set(['point', 'ok']); // ignored right after a heart/diamond (hands untangling)

  function angleAt(a, b, c) {
    const ux = a.x - b.x, uy = a.y - b.y, uz = a.z - b.z;
    const vx = c.x - b.x, vy = c.y - b.y, vz = c.z - b.z;
    const d = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
    if (d < 1e-12) return 180;
    return Math.acos(clamp((ux * vx + uy * vy + uz * vz) / d, -1, 1)) * RAD2DEG;
  }

  const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  function finger(W, [m, p, d, t]) {
    const bend = 180 - angleAt(W[m], W[p], W[d]) + (180 - angleAt(W[p], W[d], W[t]));
    const reach = dist3(W[0], W[t]) / Math.max(1e-6, dist3(W[0], W[p]));
    return { bend, reach, extended: bend < 65 && reach > 1.12, folded: reach < 0.92 };
  }

  /** Measures everything the rules need for one hand. */
  function analyzeHand(lm, W, aspect, canned, label) {
    const f = {
      index: finger(W, FINGERS.index),
      middle: finger(W, FINGERS.middle),
      ring: finger(W, FINGERS.ring),
      pinky: finger(W, FINGERS.pinky),
    };
    const palm = Math.max(1e-6, dist3(W[5], W[17]));
    const thumbBend = 180 - angleAt(W[1], W[2], W[3]) + (180 - angleAt(W[2], W[3], W[4]));
    const X = (i) => lm[i].x * aspect;
    const Y = (i) => lm[i].y;
    const size = Math.max(1e-6, Math.hypot(X(0) - X(9), Y(0) - Y(9)));
    const tdx = X(4) - X(2);
    const tdy = Y(4) - Y(2);
    const thumbDirY = tdy / Math.max(1e-6, Math.hypot(tdx, tdy));
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 5; i <= 20; i++) {
      const y = Y(i);
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return {
      lm, label, f, palm, thumbBend, size, thumbDirY,
      canned: canned && canned.score >= 0.6 ? canned.categoryName : '',
      above: (minY - Y(4)) / size, // > 0 when the thumb tip is above the rest of the hand
      below: (Y(4) - maxY) / size,
      thumbSpread: dist3(W[4], W[5]) / palm,
      pinch: dist3(W[4], W[8]) / palm,
      // Thumb tip ↔ index tip on screen. MediaPipe's depth for touching tips is
      // unreliable, the 2D distance is not.
      tipDist: Math.hypot(X(4) - X(8), Y(4) - Y(8)) / size,
      tipGapX: (X(4) - X(8)) / size,
      tipGapY: (Y(4) - Y(8)) / size,
      // > 0 when the index tip is higher than its middle knuckle (straight finger
      // pointing up); hearts curl the finger over, so their tip sits lower.
      tipAbovePip: (Y(6) - Y(8)) / size,
      indexDirY: (Y(8) - Y(5)) / Math.max(1e-6, Math.hypot(X(8) - X(5), Y(8) - Y(5))),
    };
  }

  /**
   * One side of a heart: curved index finger, straight thumb, and the thumb tip
   * directly below the index tip (both tips sit on the heart's centre line).
   * Works even when MediaPipe only finds one of the two touching hands.
   */
  function isHalfHeart(h) {
    const { index: I, middle: M } = h.f;
    const indexCurved = I.bend > 60 && I.bend < 150 && I.reach > 0.85 && I.reach < 1.2;
    const middleBent = M.bend > 60 && M.reach < 1.2;
    if (!indexCurved || !middleBent || h.tipAbovePip > 0.1) return false;
    if (h.thumbBend > 40 || h.thumbSpread < 0.75) return false;
    return Math.abs(h.tipGapX) < 0.25 && h.tipGapY > 0.25 && h.tipGapY < 1.1;
  }

  /**
   * One side of a diamond. Either the "diamond hands" style (straight index
   * pointing up, thumb pointing down, thumb tip right under the index tip) or
   * the inverted style (fingers pointing down, thumb on top).
   */
  function isHalfDiamond(h) {
    if (h.thumbBend > 50 || Math.abs(h.tipGapX) > 0.4) return false;
    const I = h.f.index;
    if (h.tipAbovePip > 0.15 && I.bend < 110 && h.indexDirY < -0.2 && h.thumbDirY > 0.15 && h.thumbSpread > 0.8) {
      return h.tipGapY > 0.45 && h.tipGapY < 2.2;
    }
    // Inverted: thumb on top pointing inward. A thumb pointing straight up is a thumbs-up.
    return h.indexDirY > 0.25 && h.tipGapY < -0.6 && h.f.middle.reach > 0.95 && h.thumbDirY > -0.6;
  }

  /**
   * Thumbs up/down: fingers curled, straight-ish thumb sticking out past the fist,
   * far from the index tip. Lenient enough for a thumb that points slightly at the
   * camera (it looks shorter and bent) or is tilted casually to the side.
   */
  function thumbPose(h, sign, casual) {
    const four = [h.f.index, h.f.middle, h.f.ring, h.f.pinky];
    if (four.some((x) => x.extended) || h.thumbBend > 70) return false;
    const curled = four.filter((x) => x.reach < 0.9).length;
    const dir = sign * h.thumbDirY; // > 0 when the thumb points the requested way
    const past = sign < 0 ? h.above : h.below; // how far the tip sticks out past the fist
    if (!casual) {
      // tipDist: a finger heart / OK keeps the thumb tip near the index tip (≤ 0.61 measured).
      return h.tipDist > 0.65 && dir > 0.6 && ((curled >= 3 && past > 0.4) || (curled >= 2 && past > 0.9));
    }
    // Casual thumbs-down, thumb angled down beside the fist. Half a heart puts the
    // thumb right under the index tip instead (|tipGapX| ≈ 0). Not used for thumbs-up:
    // a hand gripping something looks like a tilted thumbs-up.
    return sign > 0 && dir > 0.1 && curled >= 3 && past > 0.28 && h.thumbSpread > 0.85 &&
      Math.abs(h.tipGapX) > 0.2 && h.tipDist > 0.5;
  }

  function classify(h) {
    const { index: I, middle: M, ring: R, pinky: P } = h.f;

    if (thumbPose(h, -1, false)) return 'thumbUp';
    if (thumbPose(h, 1, false)) return 'thumbDown';
    if (h.canned === 'Thumb_Up' && !I.extended && h.thumbDirY < -0.5 && h.above > 0.35) return 'thumbUp';
    if (h.canned === 'Thumb_Down' && !I.extended && h.thumbDirY > 0.5 && h.below > 0.35) return 'thumbDown';

    // Spider-Man / rock / I-love-you: index + pinky out, middle + ring folded.
    if (I.extended && P.extended && !M.extended && !R.extended && (M.folded || R.folded)) return 'rock';
    if (h.canned === 'ILoveYou' && !M.extended && !R.extended) return 'rock';

    if (I.extended && M.extended && !R.extended && !P.extended) return 'peace';
    if (h.canned === 'Victory' && !R.extended && !P.extended) return 'peace';

    // Before "point": half a diamond also has a straight index finger.
    if (isHalfDiamond(h)) return 'halfDiamond';

    if (I.extended && !M.extended && !R.extended && !P.extended && M.reach < 1.0) return 'point';

    const open = (x) => x.bend < 80 && x.reach > 1.05;
    if (open(M) && open(R) && open(P) && !I.extended && (h.tipDist < 0.45 || h.pinch < 0.5)) return 'ok';

    if (isHalfHeart(h)) return 'halfHeart';
    // Casual (tilted) thumbs-down comes last: half a heart can look like a sideways thumb.
    if (thumbPose(h, 1, true)) return 'thumbDown';
    return 'none';
  }

  /**
   * Two hands with fingertips touching and thumb tips touching form a heart or a
   * diamond. Thumbs on top → diamond. Thumbs below: a heart curls the index
   * fingers over (tip lower than the knuckle), a diamond keeps them straight.
   */
  function twoHandShape(a, b, aspect) {
    const s = (a.size + b.size) / 2;
    const d = (i, j) => Math.hypot((a.lm[i].x - b.lm[j].x) * aspect, a.lm[i].y - b.lm[j].y) / s;
    const thumbs = d(4, 4);
    const tips = Math.min(d(8, 8), d(12, 12), d(8, 12), d(12, 8));
    const vert = ((a.lm[4].y + b.lm[4].y) / 2 - (a.lm[8].y + b.lm[8].y) / 2) / s;
    const apart = (Math.abs(a.lm[0].x - b.lm[0].x) * aspect) / s;
    if (thumbs > 0.6 || tips > 0.6 || apart < 0.6 || Math.abs(vert) < 0.25) return null;
    if (vert < 0) return 'diamond';
    // A hand that is clearly half a heart or half a diamond decides; MediaPipe often
    // estimates one of two touching hands poorly.
    const vote = (h) => (h.gesture === 'halfDiamond' ? 1 : h.gesture === 'halfHeart' ? -1 : 0);
    const v = vote(a) + vote(b);
    if (v !== 0) return v > 0 ? 'diamond' : 'heart';
    return (a.tipAbovePip + b.tipAbovePip) / 2 > 0.1 ? 'diamond' : 'heart';
  }

  const mid = (p, q) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

  /** Converts one MediaPipe result into per-gesture anchor lists (normalized frame coords). */
  function readFrame(result, aspect) {
    const gestures = {};
    for (const g of GESTURES) gestures[g] = [];
    const hands = [];
    const lms = (result && result.landmarks) || [];
    const worlds = (result && result.worldLandmarks) || [];
    for (let i = 0; i < lms.length; i++) {
      if (!lms[i] || lms[i].length < 21 || !worlds[i] || worlds[i].length < 21) continue;
      const canned = result.gestures && result.gestures[i] && result.gestures[i][0];
      const side = result.handedness && result.handedness[i] && result.handedness[i][0];
      const h = analyzeHand(lms[i], worlds[i], aspect, canned, side ? side.categoryName : `h${i}`);
      h.gesture = classify(h);
      hands.push(h);
    }
    // Two hands reporting the same side happens; keep keys unique for per-hand effects.
    if (hands.length === 2 && hands[0].label === hands[1].label) {
      hands[0].label += '#0';
      hands[1].label += '#1';
    }

    const used = new Set();
    const shape = hands.length === 2 ? twoHandShape(hands[0], hands[1], aspect) : null;
    if (shape) {
      const [a, b] = hands;
      const top = mid(a.lm[8], b.lm[8]);
      const bottom = mid(a.lm[4], b.lm[4]);
      gestures[shape].push({ ...mid(top, bottom), size: Math.max(0.04, Math.abs(bottom.y - top.y)), key: shape });
      used.add(a).add(b);
      a.gesture = b.gesture = shape;
    } else {
      // Only one hand of the pair was found (touching hands often hide each other).
      for (const [half, target] of [['halfHeart', 'heart'], ['halfDiamond', 'diamond']]) {
        const halves = hands.filter((h) => h.gesture === half);
        if (!halves.length) continue;
        const pts = halves.map((h) => mid(h.lm[4], h.lm[8]));
        const c = pts.reduce((acc, p) => ({ x: acc.x + p.x / pts.length, y: acc.y + p.y / pts.length }), { x: 0, y: 0 });
        const size = Math.max(...halves.map((h) => Math.abs(h.lm[4].y - h.lm[8].y))) * 1.4;
        gestures[target].push({ ...c, size: Math.max(0.04, size), key: target });
        halves.forEach((h) => used.add(h));
      }
    }

    for (const h of hands) {
      if (used.has(h) || !gestures[h.gesture]) continue;
      const lm = h.lm;
      const anchor =
        h.gesture === 'point' ? lm[8] :
        h.gesture === 'thumbUp' || h.gesture === 'thumbDown' ? lm[4] :
        h.gesture === 'peace' ? mid(lm[8], lm[12]) :
        mid(lm[0], lm[9]);
      gestures[h.gesture].push({ x: anchor.x, y: anchor.y, size: h.size / aspect, key: h.label });
    }
    return { gestures, hands };
  }

  /**
   * Turns noisy per-frame detections into one stable effect at a time:
   * a gesture must be held to start, cannot be stolen by a shape the hands pass
   * through, and keeps running for a while after the hands relax.
   */
  class GestureTracker {
    constructor() {
      this.reset();
    }

    reset() {
      this.state = {};
      for (const g of GESTURES) this.state[g] = { active: false, visible: false, score: 0, seen: -1e9, anchors: [] };
      this.current = null;
      this.since = 0;
      this.lastTwoHand = -1e9;
      this.hands = [];
      this.lastT = null;
    }

    update(result, aspect, t) {
      const dt = this.lastT === null ? 1 / 15 : clamp(t - this.lastT, 0, 0.3);
      this.lastT = t;
      const frame = readFrame(result, aspect);
      const found = frame.gestures;
      this.hands = frame.hands;
      if (found.heart.length || found.diamond.length) this.lastTwoHand = t;
      const untangling = t - this.lastTwoHand < 0.6;

      for (const g of GESTURES) {
        const s = this.state[g];
        s.visible = found[g].length > 0 && !(untangling && TRANSITIONAL.has(g));
        if (s.visible) {
          s.score += dt / HOLD[g];
          s.seen = t;
          s.anchors = found[g];
        } else {
          // Gentle decay: a gesture read correctly in ~half the frames still starts,
          // one that shows up only now and then does not.
          s.score -= dt / (HOLD[g] * 1.2);
        }
        s.score = clamp(s.score, 0, SWITCH_MARGIN);
      }

      const cur = this.current;
      const curOnScreen = cur !== null && t - this.state[cur].seen < 0.5;
      for (const g of PRIORITY) {
        const s = this.state[g];
        if (!s.visible || g === cur) continue;
        if (s.score >= (curOnScreen ? SWITCH_MARGIN : 1)) {
          this.current = g;
          this.since = t;
          break;
        }
      }
      if (this.current) {
        const s = this.state[this.current];
        if (t - s.seen > LINGER && t - this.since > MIN_ON) this.current = null;
      }
      for (const g of GESTURES) this.state[g].active = g === this.current;
    }
  }

  FX.gestures = { GestureTracker, readFrame, analyzeHand, classify, GESTURES };
})(window.FX = window.FX || {});
