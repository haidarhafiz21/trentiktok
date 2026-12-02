/* DOM overlay: gesture guide, status, loader, toasts, permission screen. */
(function (FX) {
  'use strict';

  const $ = (id) => document.getElementById(id);

  class Hud {
    constructor(defs, actions) {
      this.el = {
        gate: $('gate'),
        gateTitle: $('gateTitle'),
        gateText: $('gateText'),
        gateBtn: $('gateBtn'),
        loader: $('loader'),
        loaderText: $('loaderText'),
        loaderPct: $('loaderPct'),
        loaderBar: $('loaderBar'),
        loaderBtn: $('loaderBtn'),
        toast: $('toast'),
        guide: $('guide'),
        statusDot: $('statusDot'),
        statusText: $('statusText'),
        recTime: $('recTime'),
        btnRecord: $('btnRecord'),
        btnCamera: $('btnCamera'),
        cameraMenu: $('cameraMenu'),
        flash: $('shotFlash'),
      };
      this.gateAction = null;
      this.loaderAction = null;
      this.toastTimer = 0;
      this.chips = new Map();

      for (const d of defs) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'chip';
        chip.style.setProperty('--accent', d.accent);
        chip.title = `${d.name}: ${d.fx}. Klik atau tekan ${d.key} untuk mencoba tanpa gestur.`;
        const emoji = document.createElement('span');
        emoji.className = 'chip-emoji';
        emoji.setAttribute('aria-hidden', 'true');
        emoji.textContent = d.emoji;
        const text = document.createElement('span');
        text.className = 'chip-text';
        const name = document.createElement('b');
        name.textContent = d.name;
        const fx = document.createElement('small');
        fx.textContent = d.fx;
        text.append(name, fx);
        const key = document.createElement('kbd');
        key.textContent = d.key;
        chip.append(emoji, text, key);
        chip.addEventListener('click', () => actions.togglePin(d.id));
        this.el.guide.appendChild(chip);
        this.chips.set(d.id, { el: chip, active: false, pinned: false });
      }

      this.el.gateBtn.addEventListener('click', () => this.gateAction && this.gateAction());
      this.el.loaderBtn.addEventListener('click', () => this.loaderAction && this.loaderAction());
      document.addEventListener('pointerdown', (e) => {
        if (!this.cameraMenuOpen) return;
        if (this.el.cameraMenu.contains(e.target) || this.el.btnCamera.contains(e.target)) return;
        this.hideCameraMenu();
      });
    }

    get cameraMenuOpen() {
      return !this.el.cameraMenu.hidden;
    }

    /** Lists cameras by name; virtual ones (Iriun, OBS, …) are labelled as such. */
    showCameraMenu(devices, currentId, onPick) {
      const menu = this.el.cameraMenu;
      menu.replaceChildren();
      const title = document.createElement('div');
      title.className = 'menu-title';
      title.textContent = 'Pilih kamera';
      menu.append(title);
      devices.forEach((d, i) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'menu-item';
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(d.deviceId === currentId));
        const name = document.createElement('span');
        name.className = 'menu-label';
        name.textContent = d.label || `Kamera ${i + 1}`;
        item.append(name);
        if (d.virtual) {
          const tag = document.createElement('small');
          tag.textContent = 'virtual';
          item.append(tag);
        }
        item.addEventListener('click', () => {
          this.hideCameraMenu();
          onPick(d.deviceId);
        });
        menu.append(item);
      });
      menu.hidden = false;
      this.el.btnCamera.setAttribute('aria-expanded', 'true');
      const checked = menu.querySelector('[aria-checked="true"]') || menu.querySelector('.menu-item');
      if (checked) checked.focus({ preventScroll: true });
    }

    hideCameraMenu() {
      this.el.cameraMenu.hidden = true;
      this.el.btnCamera.setAttribute('aria-expanded', 'false');
    }

    setStatus(state, text) {
      this.el.statusDot.dataset.state = state;
      this.el.statusText.textContent = text;
      document.body.dataset.state = state;
    }

    showGate(title, text, action) {
      const { gate, gateTitle, gateText, gateBtn } = this.el;
      gateTitle.textContent = title;
      gateText.textContent = text;
      this.gateAction = action ? action.run : null;
      gateBtn.hidden = !action;
      if (action) gateBtn.textContent = action.label;
      gate.classList.remove('is-hidden');
      gate.setAttribute('aria-hidden', 'false');
      gate.dataset.mode = action ? 'error' : 'wait';
    }

    hideGate() {
      this.el.gate.classList.add('is-hidden');
      this.el.gate.setAttribute('aria-hidden', 'true');
    }

    showLoader(text, progress) {
      const { loader, loaderText, loaderBtn } = this.el;
      loader.hidden = false;
      loader.classList.remove('is-error');
      loaderBtn.hidden = true;
      loaderText.textContent = text;
      this.setProgress(progress);
    }

    setProgress(progress) {
      const known = typeof progress === 'number';
      this.el.loader.classList.toggle('is-indeterminate', !known);
      this.el.loaderPct.textContent = known ? `${Math.round(progress * 100)}%` : '';
      this.el.loaderBar.style.width = known ? `${(progress * 100).toFixed(1)}%` : '';
    }

    loaderError(text, retry) {
      const { loader, loaderText, loaderPct, loaderBtn } = this.el;
      loader.hidden = false;
      loader.classList.add('is-error');
      loader.classList.remove('is-indeterminate');
      loaderText.textContent = text;
      loaderPct.textContent = '';
      this.loaderAction = retry || null;
      loaderBtn.hidden = !retry;
    }

    hideLoader() {
      this.el.loader.hidden = true;
    }

    toast(text, ms = 1700) {
      const el = this.el.toast;
      el.textContent = text;
      el.classList.add('is-visible');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => el.classList.remove('is-visible'), ms);
    }

    /** Only touches the DOM when a chip actually changes state. */
    setChips(isActive, isPinned) {
      for (const [id, chip] of this.chips) {
        const active = isActive(id);
        const pinned = isPinned(id);
        if (active !== chip.active) {
          chip.active = active;
          chip.el.classList.toggle('is-active', active);
        }
        if (pinned !== chip.pinned) {
          chip.pinned = pinned;
          chip.el.classList.toggle('is-pinned', pinned);
          chip.el.setAttribute('aria-pressed', String(pinned));
        }
      }
    }

    setGuideVisible(visible) {
      this.el.guide.classList.toggle('is-hidden', !visible);
    }

    setPressed(id, pressed) {
      const btn = $(id);
      if (btn) btn.setAttribute('aria-pressed', String(pressed));
    }

    setRecording(on, seconds) {
      this.el.btnRecord.classList.toggle('is-recording', on);
      if (!on) {
        this.el.recTime.textContent = '';
        return;
      }
      const s = Math.floor(seconds);
      const text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (this.el.recTime.textContent !== text) this.el.recTime.textContent = text;
    }

    flash() {
      const el = this.el.flash;
      el.classList.remove('is-on');
      void el.offsetWidth; // restart the CSS animation
      el.classList.add('is-on');
    }
  }

  FX.Hud = Hud;
})(window.FX = window.FX || {});
