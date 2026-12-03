/* App controller: camera → AI → gestures → effects → screen. */
(function (FX) {
  'use strict';

  const { clamp, lerp } = FX.util;

  const DEFS = [
    { id: 'hearts', gesture: 'heart', emoji: '🫶', name: 'Love', fx: 'Hati melayang', key: '1', accent: '#ff5c8a', make: () => new FX.HeartsEffect() },
    { id: 'fireworks', gesture: 'thumbUp', emoji: '👍', name: 'Jempol', fx: 'Kembang api', key: '2', accent: '#ffc65c', make: () => new FX.FireworksEffect() },
    { id: 'club', gesture: 'rock', emoji: '🤘', name: 'Spiderman', fx: 'Lampu club', key: '3', accent: '#c65cff', make: () => new FX.ClubEffect() },
    { id: 'rain', gesture: 'thumbDown', emoji: '👎', name: 'Jempol bawah', fx: 'Hujan', key: '4', accent: '#5ca9ff', make: () => new FX.RainEffect() },
    { id: 'snow', gesture: 'peace', emoji: '✌️', name: 'Peace', fx: 'Salju', key: '5', accent: '#bfe2ff', make: () => new FX.SnowEffect() },
    { id: 'trail', gesture: 'point', emoji: '☝️', name: 'Tunjuk', fx: 'Jejak cahaya', key: '6', accent: '#5cf0ff', make: () => new FX.TrailEffect() },
    { id: 'sparkle', gesture: 'ok', emoji: '👌', name: 'Oke', fx: 'Kilau emas', key: '7', accent: '#ffd36e', make: () => new FX.SparkleEffect() },
    { id: 'diamond', gesture: 'diamond', emoji: '💎', name: 'Diamond', fx: 'Berlian berkilau', key: '8', accent: '#9fe3ff', make: () => new FX.DiamondEffect() },
  ];

  const store = {
    get(key, fallback) {
      try {
        const v = localStorage.getItem(`gesturefx.${key}`);
        return v === null ? fallback : JSON.parse(v);
      } catch (_) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(`gesturefx.${key}`, JSON.stringify(value));
      } catch (_) {
        /* private mode / blocked storage: preferences just won't persist */
      }
    },
  };

  class App {
    constructor() {
      this.canvas = document.getElementById('stage');
      this.video = document.getElementById('camera');
      this.vision = new FX.VisionEngine();
      this.compositor = new FX.Compositor(this.canvas, this.vision.mask);
      this.tracker = new FX.gestures.GestureTracker();
      this.camera = new FX.Camera(this.video);
      this.recorder = new FX.Recorder(this.canvas);
      this.effects = DEFS.map((def) => ({ def, fx: def.make(), wasOn: false }));
      this.byId = new Map(this.effects.map((e) => [e.def.id, e.fx]));
      this.pinned = new Set();
      this.hud = new FX.Hud(DEFS, { togglePin: (id) => this.togglePin(id) });

      this.hasFrame = false;
      this.newFrame = false;
      this.lastVideoTime = -1;
      this.rvfcGen = 0;
      this.useRvfc = typeof HTMLVideoElement !== 'undefined' &&
        typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function';

      this.assetsReady = false;
      this.visionStarting = false;
      this.visionReady = false;
      this.visionGen = 0;
      this.fedGen = -1;

      this.q = 1;
      this.frameMs = 16.7;
      this.qTimer = 0;
      this.lastT = 0;
      this.running = false;
      this.debug = false;
      this.guideVisible = store.get('guide', true);
      this.compositor.mirror = store.get('mirror', true);

      this.env = {
        w: 1, h: 1, U: 1, t: 0, dt: 0, q: 1, maskValid: false,
        sampleMask: (x, y) => this.compositor.sampleMask(x, y),
      };

      this.wakeLock = null;
      this.loop = this.loop.bind(this);
      this.vision.onDisplay = (source, w, h) => {
        this.compositor.setFrame(source, w, h);
        this.hasFrame = true;
      };
      this.vision.onGestures = (result, aspect, t) => {
        this.tracker.update(result, aspect, t);
        this.visionGen++;
      };
      this.vision.onFatal = () => {
        this.hud.loaderError('Deteksi tangan berhenti. Muat ulang halaman.', () => location.reload());
        this.hud.setStatus('error', 'AI berhenti');
      };
      this.camera.onEnded = () => {
        this.hud.showGate('Kamera terputus', 'Sambungkan lagi webcam-nya, lalu tekan Coba lagi.', {
          label: 'Coba lagi',
          run: () => this.startCamera(),
        });
        this.hud.setStatus('error', 'Kamera terputus');
      };
      this.recorder.onSaved = (ext) => this.hud.toast(`Video tersimpan (.${ext}) di folder Downloads`);
    }

    async boot() {
      this.bindUi();
      this.onResize();
      window.addEventListener('resize', () => this.onResize());

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        const insecure = !window.isSecureContext;
        this.hud.showGate(
          insecure ? 'Kamera diblokir di alamat ini' : 'Browser tidak mendukung kamera',
          insecure
            ? 'Jalankan lewat start.bat (http://127.0.0.1) atau buka index.html langsung. Browser hanya mengizinkan kamera di localhost, https, atau file lokal.'
            : 'Gunakan Chrome, Edge, atau Firefox versi terbaru.'
        );
        this.hud.setStatus('error', 'Kamera tidak tersedia');
        return;
      }
      // Start downloading the AI while the browser shows the camera permission prompt.
      this.loadVision();
      await this.startCamera();
    }

    /* ---------- camera ---------- */

    /**
     * Opens `deviceId`, else the camera the user picked earlier, else the best
     * real camera (virtual ones like Iriun/OBS are skipped automatically).
     */
    async startCamera(deviceId) {
      this.hud.hideCameraMenu();
      this.hud.showGate('Menyalakan kamera', 'Klik "Izinkan" kalau browser meminta akses kamera.');
      this.hud.setStatus('wait', 'Menunggu kamera…');
      try {
        await this.camera.open(deviceId || store.get('cameraChoice', null));
      } catch (err) {
        console.error(err);
        const [title, text] = FX.describeCameraError(err);
        this.hud.showGate(title, text, { label: 'Coba lagi', run: () => this.startCamera() });
        this.hud.setStatus('error', 'Kamera bermasalah');
        return false;
      }
      this.hud.hideGate();
      this.onCameraReady();
      return true;
    }

    onCameraReady() {
      this.tracker.reset();
      this.vision.reset();
      this.newFrame = true;
      this.armFrameCallback();
      this.keepScreenOn();
      if (!this.running) {
        this.running = true;
        requestAnimationFrame(this.loop);
      }
      this.refreshCameraButton();
      if (this.visionReady) this.hud.setStatus('live', 'Aktif');
      else {
        this.hud.setStatus('wait', 'Memuat AI…');
        this.maybeStartVision();
      }
    }

    /** Phones dim and lock the screen when it isn't touched; gestures don't touch it. */
    async keepScreenOn() {
      if (this.wakeLock || !navigator.wakeLock || document.visibilityState !== 'visible' || !this.camera.stream) return;
      try {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => {
          this.wakeLock = null;
        });
      } catch (_) {
        // Battery saver or no permission: the screen may dim, nothing else breaks.
      }
    }

    armFrameCallback() {
      if (!this.useRvfc) return;
      const gen = ++this.rvfcGen;
      const onFrame = () => {
        if (gen !== this.rvfcGen) return;
        this.newFrame = true;
        this.video.requestVideoFrameCallback(onFrame);
      };
      this.video.requestVideoFrameCallback(onFrame);
    }

    async refreshCameraButton() {
      const cams = await this.camera.list();
      const btn = document.getElementById('btnCamera');
      btn.hidden = cams.length < 2;
      btn.title = this.camera.label ? `Kamera: ${this.camera.label} (C untuk ganti)` : 'Pilih kamera (C)';
    }

    async toggleCameraMenu() {
      if (this.hud.cameraMenuOpen) {
        this.hud.hideCameraMenu();
        return;
      }
      const cams = await this.camera.list();
      if (!cams.length) {
        this.hud.toast('Kamera tidak ditemukan');
        return;
      }
      this.hud.showCameraMenu(cams, this.camera.deviceId, (id) => this.pickCamera(id));
    }

    async pickCamera(deviceId) {
      store.set('cameraChoice', deviceId);
      if (deviceId === this.camera.deviceId && this.camera.stream) return;
      if (await this.startCamera(deviceId)) this.hud.toast(`Kamera: ${this.camera.label || 'diganti'}`);
    }

    showLiveVideo() {
      const v = this.video;
      if (!v.videoWidth || !v.videoHeight || v.readyState < 2) return;
      this.compositor.setFrame(v, v.videoWidth, v.videoHeight);
      this.hasFrame = true;
    }

    /* ---------- AI ---------- */

    loadVision() {
      this.hud.showLoader('Mengunduh model AI (sekali saja)', 0);
      this.vision
        .load((p) => this.hud.setProgress(p))
        .then(() => {
          this.assetsReady = true;
          return this.maybeStartVision();
        })
        .catch((err) => {
          console.error(err);
          this.hud.loaderError('Gagal mengunduh model AI. Cek koneksi internet.', () => this.loadVision());
          this.hud.setStatus('error', 'Model AI gagal dimuat');
        });
    }

    async maybeStartVision() {
      if (!this.assetsReady || this.visionReady || this.visionStarting) return;
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      if (!vw || !vh) return; // runs again once the camera is ready
      this.visionStarting = true;
      this.hud.showLoader('Menyiapkan AI…', null);
      try {
        await this.vision.start(vw / vh);
        this.visionReady = true;
        this.hud.hideLoader();
        if (this.camera.stream) this.hud.setStatus('live', 'Aktif');
        this.hud.toast('Siap! Coba 🫶  💎  👍  🤘  👎  ✌️  ☝️  👌', 2600);
      } catch (err) {
        console.error(err);
        this.hud.loaderError('AI tidak bisa berjalan di browser ini. Coba Chrome atau Edge terbaru.', () => this.maybeStartVision());
        this.hud.setStatus('error', 'AI tidak berjalan');
      } finally {
        this.visionStarting = false;
      }
    }

    /* ---------- frame loop ---------- */

    loop(now) {
      requestAnimationFrame(this.loop);
      const t = now / 1000;
      const dt = this.lastT ? clamp(t - this.lastT, 0, 0.05) : 1 / 60;
      this.lastT = t;
      this.measure(dt);

      if (!this.useRvfc) {
        const vt = this.video.currentTime;
        if (vt !== this.lastVideoTime) {
          this.lastVideoTime = vt;
          this.newFrame = true;
        }
      }
      if (this.newFrame) {
        this.newFrame = false;
        if (this.visionReady) this.vision.frame(this.video);
        else this.showLiveVideo();
      }
      this.updateEffects(dt, t);
      this.draw();
    }

    measure(dt) {
      this.frameMs = lerp(this.frameMs, dt * 1000, 0.05);
      this.qTimer += dt;
      if (this.qTimer < 1) return;
      this.qTimer = 0;
      if (this.frameMs > 24) this.q = Math.max(0.5, this.q - 0.1);
      else if (this.frameMs < 18) this.q = Math.min(1, this.q + 0.05);
    }

    updateEffects(dt, t) {
      const c = this.compositor;
      const fresh = this.visionGen !== this.fedGen;
      this.fedGen = this.visionGen;
      const sizeScale = c.fh * c.s;
      const env = this.env;
      env.w = c.w;
      env.h = c.h;
      env.U = c.U;
      env.t = t;
      env.dt = dt;
      env.q = this.q;
      env.maskValid = this.vision.mask.valid && this.hasFrame;

      for (const item of this.effects) {
        const { def, fx } = item;
        const gs = this.tracker.state[def.gesture];
        const byGesture = this.visionReady && gs.active;
        const pinned = this.pinned.has(def.id);
        fx.setActive(byGesture || pinned);
        if (byGesture && fresh && gs.visible && gs.anchors.length) {
          fx.setAnchors(
            gs.anchors.map((a) => {
              const p = c.toScreen(a.x, a.y);
              return { x: p.x, y: p.y, size: a.size * sizeScale, key: a.key };
            }),
            t
          );
        } else if (pinned && !byGesture && (def.id === 'hearts' || def.id === 'diamond')) {
          fx.setAnchors([{ x: c.w * 0.5, y: c.h * 0.68, size: c.h * 0.2, key: 'pinned' }], t);
        }
        if (def.id === 'trail') fx.autoPath = pinned && !byGesture;
        if (byGesture && !item.wasOn && !pinned) this.hud.toast(`${def.emoji}  ${def.fx}`, 1300);
        item.wasOn = byGesture;
        fx.update(dt, env);
      }
    }

    draw() {
      const visible = [];
      const grades = [];
      let lr = 0, lg = 0, lb = 0, la = 0;
      for (const { fx } of this.effects) {
        if (!fx.alive) continue;
        visible.push(fx);
        if (fx.intensity <= 0) continue;
        const gr = fx.grade();
        if (gr) grades.push([fx.intensity, gr]);
        const L = fx.light();
        if (L) {
          const a = L[3] * fx.intensity;
          lr += L[0] * a;
          lg += L[1] * a;
          lb += L[2] * a;
          la += a;
        }
      }
      this.compositor.render({
        effects: visible,
        grade: FX.mixGrades(grades),
        light: la > 0 ? [lr / la, lg / la, lb / la, la] : null,
        env: this.env,
      });

      if (this.debug) this.drawDebug();
      this.hud.setChips((id) => this.byId.get(id).on, (id) => this.pinned.has(id));
      this.hud.setRecording(this.recorder.active, this.recorder.seconds);
    }

    drawDebug() {
      const c = this.compositor;
      const st = this.vision.stats;
      c.drawHands(this.tracker.hands);
      c.drawStats([
        `FPS ${Math.round(1000 / this.frameMs)}   kualitas ${Math.round(this.q * 100)}%`,
        st ? `AI (${st.mode}) gestur ${st.gestureMs.toFixed(0)} ms   segmentasi ${st.segMs.toFixed(0)} ms` : 'AI belum siap',
        st ? `delegate ${st.delegates.gesture} / ${st.delegates.segmenter}   tangan ${this.tracker.hands.length}` : '',
        `kamera ${c.fw}x${c.fh}   kanvas ${c.w}x${c.h}`,
      ].filter(Boolean));
    }

    /* ---------- controls ---------- */

    bindUi() {
      const on = (id, fn) => document.getElementById(id).addEventListener('click', fn);
      on('btnRecord', () => this.toggleRecording());
      on('btnShot', () => this.screenshot());
      on('btnCamera', () => this.toggleCameraMenu());
      on('btnMirror', () => this.toggleMirror());
      on('btnDebug', () => this.toggleDebug());
      on('btnGuide', () => this.toggleGuide());
      on('btnFull', () => this.toggleFullscreen());
      window.addEventListener('keydown', (e) => this.onKey(e));
      // The wake lock is dropped whenever the tab is hidden; take it again on return.
      document.addEventListener('visibilitychange', () => this.keepScreenOn());
      document.addEventListener('pointerdown', () => this.keepScreenOn(), { passive: true });
      const root = document.documentElement;
      if (!root.requestFullscreen && !root.webkitRequestFullscreen) document.getElementById('btnFull').hidden = true;
      this.hud.setGuideVisible(this.guideVisible);
      this.hud.setPressed('btnGuide', this.guideVisible);
      this.hud.setPressed('btnMirror', this.compositor.mirror);
      if (!this.recorder.supported) document.getElementById('btnRecord').hidden = true;
    }

    onKey(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (this.hud.cameraMenuOpen) {
        if (e.key === 'Escape' || e.key.toLowerCase() === 'c') {
          this.hud.hideCameraMenu();
          e.preventDefault();
        }
        return; // let arrow/enter keys work inside the menu
      }
      const def = DEFS.find((d) => d.key === e.key);
      if (def) {
        this.togglePin(def.id);
        e.preventDefault();
        return;
      }
      const actions = {
        '0': () => this.clearPins(),
        escape: () => this.clearPins(),
        h: () => this.toggleGuide(),
        d: () => this.toggleDebug(),
        m: () => this.toggleMirror(),
        f: () => this.toggleFullscreen(),
        c: () => this.toggleCameraMenu(),
        s: () => this.screenshot(),
        r: () => this.toggleRecording(),
      };
      const action = actions[e.key.toLowerCase()];
      if (action) {
        action();
        e.preventDefault();
      }
    }

    togglePin(id) {
      const def = DEFS.find((d) => d.id === id);
      if (this.pinned.has(id)) {
        this.pinned.delete(id);
      } else {
        this.pinned.add(id);
        this.hud.toast(`${def.emoji}  ${def.fx} (mode coba, tekan ${def.key} lagi untuk berhenti)`, 2000);
      }
    }

    clearPins() {
      this.pinned.clear();
    }

    toggleGuide() {
      this.guideVisible = !this.guideVisible;
      this.hud.setGuideVisible(this.guideVisible);
      this.hud.setPressed('btnGuide', this.guideVisible);
      store.set('guide', this.guideVisible);
    }

    toggleDebug() {
      this.debug = !this.debug;
      this.hud.setPressed('btnDebug', this.debug);
    }

    toggleMirror() {
      this.compositor.mirror = !this.compositor.mirror;
      this.hud.setPressed('btnMirror', this.compositor.mirror);
      store.set('mirror', this.compositor.mirror);
    }

    toggleFullscreen() {
      const root = document.documentElement;
      if (document.fullscreenElement || document.webkitFullscreenElement) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) Promise.resolve(exit.call(document)).catch(() => {});
        return;
      }
      const enter = root.requestFullscreen || root.webkitRequestFullscreen;
      if (enter) Promise.resolve(enter.call(root)).catch(() => {});
    }

    async screenshot() {
      if (!this.hasFrame) return;
      this.hud.flash();
      if (await this.recorder.snapshot()) this.hud.toast('Foto tersimpan di folder Downloads');
    }

    toggleRecording() {
      if (this.recorder.active) {
        this.recorder.stop();
        return;
      }
      if (!this.hasFrame) return;
      if (this.recorder.start()) this.hud.toast('Merekam… tekan R lagi untuk berhenti');
      else this.hud.toast('Browser ini tidak bisa merekam video');
    }

    onResize() {
      const c = this.compositor;
      if (!c.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1)) return;
      for (const { fx } of this.effects) fx.resize(c.w, c.h, c.U);
    }
  }

  function start() {
    const app = new App();
    window.gestureFx = app; // handy for poking at state from DevTools
    app.boot().catch((err) => {
      console.error(err);
      app.hud.showGate('Terjadi kesalahan', String((err && err.message) || err), {
        label: 'Muat ulang',
        run: () => location.reload(),
      });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(window.FX = window.FX || {});
