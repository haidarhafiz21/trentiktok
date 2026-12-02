/* Base class: every effect eases its intensity in/out instead of switching abruptly. */
(function (FX) {
  'use strict';

  const { damp } = FX.util;

  class Effect {
    constructor(id, { attack = 0.2, release = 0.6 } = {}) {
      this.id = id;
      this.on = false;
      this.wasOn = false;
      this.intensity = 0;
      this.attack = attack;
      this.release = release;
      this.w = 1;
      this.h = 1;
      this.U = 1;
    }

    setActive(on) {
      this.on = !!on;
    }

    /** Anchors are screen-space points from the gesture (x, y, size, key). */
    setAnchors() {}

    resize(w, h, U) {
      this.w = w;
      this.h = h;
      this.U = U;
    }

    /** True on the first update after the effect switched on. */
    stepIntensity(dt) {
      const started = this.on && !this.wasOn;
      this.wasOn = this.on;
      const target = this.on ? 1 : 0;
      const tau = target > this.intensity ? this.attack : this.release;
      this.intensity = damp(this.intensity, target, tau, dt);
      if (!this.on && this.intensity < 0.003) this.intensity = 0;
      return started;
    }

    /** Whether anything is still on screen (particles may outlive the gesture). */
    get alive() {
      return this.intensity > 0;
    }

    update(dt) {
      this.stepIntensity(dt);
    }

    drawBack() {}

    drawFront() {}

    /** Colour grade at full strength; the app weights it by intensity. */
    grade() {
      return null;
    }

    /** Scene light [r, g, b, a] at full strength, or null. */
    light() {
      return null;
    }
  }

  FX.Effect = Effect;
})(window.FX = window.FX || {});
