/*
 * Loads MediaPipe and runs hand-gesture recognition + person segmentation.
 *
 * Preferred path: two Web Workers (gestures on GPU, segmentation on CPU), so the
 * render loop never waits for the AI. Every camera frame is shown together with
 * its own segmentation mask, so effects behind you never lag behind your outline.
 * If workers are unavailable, the same models run on the main thread instead.
 */
(function (FX) {
  'use strict';

  const { makeCanvas, lerp } = FX.util;

  const VERSION = '1.2.3';
  const LIB_BASES = [
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}`,
    `https://unpkg.com/@mediapipe/tasks-vision@${VERSION}`,
  ];
  const MODELS = 'https://storage.googleapis.com/mediapipe-models';
  const ASSETS = {
    wasm: { path: '/wasm/vision_wasm_internal.wasm', bytes: 14665716 },
    gesture: { url: `${MODELS}/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task`, bytes: 8373440 },
    segSquare: { url: `${MODELS}/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite`, bytes: 249537 },
    segWide: { url: `${MODELS}/image_segmenter/selfie_segmenter_landscape/float16/1/selfie_segmenter_landscape.tflite`, bytes: 250177 },
  };
  const GESTURE_OPTIONS = {
    numHands: 2,
    minHandDetectionConfidence: 0.3,
    minHandPresenceConfidence: 0.35,
    minTrackingConfidence: 0.35,
  };
  const SEGMENT_OPTIONS = { outputConfidenceMasks: true, outputCategoryMask: false };
  const MAX_FRAME_WIDTH = 1280;
  const SEG_WIDTH = 256;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.crossOrigin = 'anonymous';
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => {
        el.remove();
        reject(new Error(`Tidak bisa memuat ${src}`));
      };
      document.head.appendChild(el);
    });
  }

  /** Fetch with byte progress; aborts if the connection stalls. Resolves to an ArrayBuffer. */
  async function download(url, onBytes, stallMs = 30000) {
    const ctrl = new AbortController();
    let timer = setTimeout(() => ctrl.abort(), stallMs);
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), stallMs);
    };
    try {
      const res = await fetch(url, { mode: 'cors', credentials: 'omit', signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`);
      if (!res.body || typeof res.body.getReader !== 'function') {
        const buf = await res.arrayBuffer();
        onBytes(buf.byteLength);
        return buf;
      }
      const reader = res.body.getReader();
      const chunks = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.byteLength;
        onBytes(got);
        bump();
      }
      const out = new Uint8Array(got);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return out.buffer;
    } finally {
      clearTimeout(timer);
    }
  }

  const ema = (prev, value) => (prev ? lerp(prev, value, 0.1) : value);

  /** Person-probability mask, temporally smoothed, exposed as an alpha canvas. */
  class PersonMask {
    constructor() {
      this.canvas = makeCanvas(1, 1);
      this.ctx = this.canvas.getContext('2d');
      this.width = 0;
      this.height = 0;
      this.values = null;
      this.alpha = null;
      this.tmp = null;
      this.image = null;
      this.valid = false;
    }

    reset() {
      this.valid = false;
      this.width = 0;
      this.height = 0;
    }

    update(src, w, h) {
      const n = w * h;
      if (!src || !n || src.length < n) return;
      if (w !== this.width || h !== this.height || !this.values) {
        this.width = w;
        this.height = h;
        this.canvas.width = w;
        this.canvas.height = h;
        this.values = Float32Array.from(src.subarray(0, n));
        this.alpha = new Float32Array(n);
        this.tmp = new Float32Array(n);
        this.image = this.ctx.createImageData(w, h);
        const px = this.image.data;
        for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255;
      }
      const v = this.values;
      const a = this.alpha;
      for (let i = 0; i < n; i++) {
        const diff = src[i] - v[i];
        // Follow big changes (motion) at once, smooth small ones (edge flicker).
        const next = diff > 0.3 || diff < -0.3 ? src[i] : v[i] + diff * 0.55;
        v[i] = next;
        let t = (next - 0.18) * 1.6;
        t = t <= 0 ? 0 : t >= 1 ? 1 : t;
        a[i] = t * t * (3 - 2 * t);
      }
      // 1-2-1 blur in both directions softens the stair-steps of the upscaled mask.
      const t = this.tmp;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          const l = x > 0 ? a[i - 1] : a[i];
          const r = x < w - 1 ? a[i + 1] : a[i];
          t[i] = (l + 2 * a[i] + r) * 0.25;
        }
      }
      const px = this.image.data;
      for (let y = 0; y < h; y++) {
        const row = y * w;
        for (let x = 0; x < w; x++) {
          const i = row + x;
          const up = y > 0 ? t[i - w] : t[i];
          const dn = y < h - 1 ? t[i + w] : t[i];
          px[i * 4 + 3] = (up + 2 * t[i] + dn) * 63.75;
        }
      }
      this.ctx.putImageData(this.image, 0, 0);
      this.valid = true;
    }

    /** Raw (smoothed) person probability; u, v in [0, 1) of the camera frame. */
    sample(u, v) {
      if (!this.valid || u < 0 || v < 0 || u >= 1 || v >= 1) return 0;
      return this.values[((v * this.height) | 0) * this.width + ((u * this.width) | 0)];
    }
  }

  /* ---------------- worker pipeline ---------------- */

  let workerUrl = null;
  const getWorkerUrl = () =>
    workerUrl || (workerUrl = URL.createObjectURL(new Blob([FX.visionWorkerSource], { type: 'text/javascript' })));

  class TaskWorker {
    constructor(role) {
      this.role = role;
      this.worker = null;
      this.ready = false;
      this.busy = false;
      this.dead = false;
      this.delegate = '-';
      this.errors = 0;
      this.onMessage = null;
      this.onDead = null;
    }

    start(assets, model, options, delegates) {
      return new Promise((resolve, reject) => {
        let settled = false;
        const fail = (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.terminate();
          reject(err);
        };
        const timer = setTimeout(() => fail(new Error(`${this.role}: worker tidak merespons`)), 90000);
        try {
          this.worker = new Worker(getWorkerUrl());
        } catch (err) {
          fail(err);
          return;
        }
        this.worker.onerror = (e) => {
          if (e.preventDefault) e.preventDefault();
          const reason = e.message || 'worker error';
          if (!settled) fail(new Error(reason));
          else this.kill(reason);
        };
        this.worker.onmessage = (e) => {
          const m = e.data;
          if (!settled) {
            if (m.type === 'ready') {
              settled = true;
              clearTimeout(timer);
              this.ready = true;
              this.delegate = m.delegate;
              resolve();
            } else if (m.type === 'error') {
              fail(new Error(m.message));
            }
            return;
          }
          this.busy = false;
          if (m.type === 'frameError') {
            if (this.errors === 0) console.warn(`[${this.role}]`, m.message);
            if (++this.errors >= 30) this.kill(m.message);
            return;
          }
          this.errors = 0;
          if (this.onMessage) this.onMessage(m);
        };
        // Each worker gets its own copies; transferring avoids a second copy.
        const wasm = assets.wasm.slice(0);
        const modelCopy = model.slice(0);
        this.worker.postMessage(
          { type: 'init', role: this.role, lib: assets.lib, loader: assets.loader, wasm, model: modelCopy, options, delegates },
          [wasm, modelCopy]
        );
      });
    }

    send(bitmap, id, ts) {
      if (!this.ready) {
        bitmap.close();
        this.busy = false;
        return;
      }
      this.busy = true;
      this.worker.postMessage({ type: 'frame', id, ts, bitmap }, [bitmap]);
    }

    /** Changes task options; the worker finishes it before the next frame. */
    configure(options) {
      if (this.ready) this.worker.postMessage({ type: 'config', options });
    }

    kill(reason) {
      if (this.dead) return;
      console.warn(`[${this.role}] worker dihentikan:`, reason);
      this.terminate();
      this.dead = true;
      if (this.onDead) this.onDead(reason);
    }

    terminate() {
      this.ready = false;
      this.busy = false;
      if (this.worker) {
        this.worker.terminate();
        this.worker = null;
      }
    }
  }

  class WorkerPipeline {
    constructor(mask) {
      this.mode = 'worker';
      this.mask = mask;
      this.ges = new TaskWorker('gesture');
      this.seg = new TaskWorker('segment');
      this.pending = new Map(); // frame id → ImageBitmap waiting for its mask
      this.current = null;
      this.frameId = 0;
      this.resetId = 0;
      this.ts = 0;
      this.capturing = false;
      this.lastShow = 0;
      this.gesAspect = 1;
      this.gestureMs = 0;
      this.segMs = 0;
      this.captureFails = 0;
      this.hands = GESTURE_OPTIONS.numHands;
      this.onGestures = null;
      this.onDisplay = null;
      this.onFatal = null;
      this.onFallback = null;
    }

    async start(assets, aspect) {
      const segModel = (aspect >= 1.2 ? assets.segWide : assets.segSquare) || assets.segWide || assets.segSquare;
      this.ges.onMessage = (m) => this.handleGestures(m);
      this.ges.onDead = (reason) => this.onFatal && this.onFatal(reason);
      this.seg.onMessage = (m) => this.handleMask(m);
      this.seg.onDead = () => this.dropSegmentation();
      const [g, s] = await Promise.allSettled([
        this.ges.start(assets, assets.gesture, GESTURE_OPTIONS, ['CPU', 'GPU']),
        segModel ? this.seg.start(assets, segModel, SEGMENT_OPTIONS, ['CPU', 'GPU']) : Promise.reject(new Error('model segmentasi tidak ada')),
      ]);
      if (g.status === 'rejected') {
        this.dispose();
        throw g.reason;
      }
      if (s.status === 'rejected') {
        console.warn('Segmentasi tidak tersedia:', s.reason);
        this.seg.terminate();
        this.seg = null;
      }
    }

    get segmentation() {
      return !!(this.seg && this.seg.ready);
    }

    get delegates() {
      return { gesture: this.ges.delegate, segmenter: this.segmentation ? this.seg.delegate : 'mati' };
    }

    setHands(n) {
      if (n === this.hands) return;
      this.hands = n;
      this.ges.configure({ numHands: n });
    }

    nextTs() {
      const now = performance.now();
      this.ts = now > this.ts ? now : this.ts + 0.01;
      return this.ts;
    }

    frame(video) {
      if (this.capturing || !this.ges.ready) return;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh || video.readyState < 2) return;
      const segOn = this.segmentation;
      const useSeg = segOn && !this.seg.busy;
      const useGes = !this.ges.busy;
      const stalled = performance.now() - this.lastShow > 120;
      if (!useSeg && !useGes && segOn && !stalled) return;

      const scale = Math.min(1, MAX_FRAME_WIDTH / vw);
      const full = scale < 1 ? { resizeWidth: Math.round(vw * scale), resizeHeight: Math.round(vh * scale), resizeQuality: 'medium' } : {};
      const small = { resizeWidth: SEG_WIDTH, resizeHeight: Math.max(2, Math.round((SEG_WIDTH * vh) / vw)), resizeQuality: 'low' };
      const id = ++this.frameId;
      const ts = this.nextTs();
      const aspect = vw / vh;
      if (useSeg) this.seg.busy = true;
      if (useGes) this.ges.busy = true;
      this.capturing = true;

      Promise.allSettled([
        createImageBitmap(video, full),
        useSeg ? createImageBitmap(video, small) : null,
        useGes ? createImageBitmap(video, full) : null,
      ]).then(([d, s, g]) => {
        this.capturing = false;
        const display = d.status === 'fulfilled' ? d.value : null;
        const segBmp = s.status === 'fulfilled' ? s.value : null;
        const gesBmp = g.status === 'fulfilled' ? g.value : null;
        const live = id > this.resetId;
        // Some (older mobile) browsers cannot snapshot video into ImageBitmaps:
        // after repeated failures, hand over to the main-thread pipeline.
        if (display) this.captureFails = 0;
        else if (++this.captureFails >= 10 && this.onFallback) {
          const fallback = this.onFallback;
          this.onFallback = null;
          fallback(d.reason);
        }

        if (segBmp && live && this.segmentation) this.seg.send(segBmp, id, ts);
        else {
          if (segBmp) segBmp.close();
          if (useSeg && this.seg) this.seg.busy = false;
        }
        if (gesBmp && live && this.ges.ready) {
          this.gesAspect = aspect;
          this.ges.send(gesBmp, id, ts);
        } else {
          if (gesBmp) gesBmp.close();
          if (useGes) this.ges.busy = false;
        }

        if (!display) return;
        if (!live) display.close();
        else if (segBmp && this.segmentation) {
          this.pending.set(id, display);
          this.trim();
        } else if (!this.segmentation || stalled) this.show(display);
        else display.close();
      });
    }

    handleGestures(m) {
      this.gestureMs = ema(this.gestureMs, m.ms);
      if (m.id <= this.resetId) return;
      if (this.onGestures) this.onGestures(m.result, this.gesAspect, m.ts / 1000);
    }

    handleMask(m) {
      this.segMs = ema(this.segMs, m.ms);
      if (m.id <= this.resetId) return;
      if (m.data && m.width && m.height) this.mask.update(m.data, m.width, m.height);
      const bmp = this.pending.get(m.id);
      if (bmp) {
        this.pending.delete(m.id);
        this.show(bmp);
      }
      for (const [id, b] of this.pending) {
        if (id < m.id) {
          b.close();
          this.pending.delete(id);
        }
      }
    }

    trim() {
      while (this.pending.size > 3) {
        const [id, b] = this.pending.entries().next().value;
        b.close();
        this.pending.delete(id);
      }
    }

    show(bitmap) {
      const prev = this.current;
      this.current = bitmap;
      this.lastShow = performance.now();
      if (this.onDisplay) this.onDisplay(bitmap, bitmap.width, bitmap.height);
      if (prev && prev !== bitmap) prev.close();
    }

    dropSegmentation() {
      this.seg = null;
      this.mask.reset();
      const frames = [...this.pending.values()];
      this.pending.clear();
      const newest = frames.pop();
      frames.forEach((b) => b.close());
      if (newest) this.show(newest);
    }

    reset() {
      this.resetId = this.frameId;
      for (const b of this.pending.values()) b.close();
      this.pending.clear();
    }

    /** keepCurrent: leave the on-screen frame open while another pipeline takes over. */
    dispose(keepCurrent = false) {
      this.ges.terminate();
      if (this.seg) this.seg.terminate();
      this.reset();
      if (this.current && !keepCurrent) this.current.close();
      this.current = null;
    }
  }

  /* ---------------- main-thread fallback ---------------- */

  class MainPipeline {
    constructor(mask) {
      this.mode = 'main';
      this.mask = mask;
      this.gesture = null;
      this.segmenter = null;
      this.taskDelegates = { gesture: '-', segmenter: 'mati' };
      this.frameCanvas = makeCanvas(2, 2);
      this.fctx = this.frameCanvas.getContext('2d');
      this.segCanvas = makeCanvas(2, 2);
      this.sctx = this.segCanvas.getContext('2d');
      this.video = null;
      this.queued = false;
      this.hands = GESTURE_OPTIONS.numHands;
      this.configuring = false;
      this.ts = 0;
      this.errors = 0;
      this.segErrors = 0;
      this.segEvery = 1;
      this.count = 0;
      this.gestureMs = 0;
      this.segMs = 0;
      this.onGestures = null;
      this.onDisplay = null;
      this.onFatal = null;
      this.channel = new MessageChannel();
      this.channel.port1.onmessage = () => this.process();
    }

    async create(assets, factory, label) {
      const blobUrl = URL.createObjectURL(new Blob([assets.wasm], { type: 'application/wasm' }));
      const filesets = [
        { wasmLoaderPath: assets.loader, wasmBinaryPath: blobUrl },
        { wasmLoaderPath: assets.loader, wasmBinaryPath: assets.wasmUrl },
      ];
      let lastErr;
      for (const fileset of filesets) {
        for (const delegate of ['GPU', 'CPU']) {
          try {
            const task = await factory(fileset, delegate);
            this.taskDelegates[label] = delegate;
            return task;
          } catch (err) {
            lastErr = err;
            console.warn(`[${label}] ${delegate} gagal:`, err && err.message ? err.message : err);
          }
        }
      }
      throw lastErr || new Error(`Gagal membuat ${label}`);
    }

    async start(assets, aspect) {
      const V = window.Vision;
      this.gesture = await this.create(
        assets,
        (fileset, delegate) =>
          V.GestureRecognizer.createFromOptions(fileset, {
            ...GESTURE_OPTIONS,
            baseOptions: { modelAssetBuffer: new Uint8Array(assets.gesture), delegate },
            runningMode: 'VIDEO',
          }),
        'gesture'
      );
      const segModel = (aspect >= 1.2 ? assets.segWide : assets.segSquare) || assets.segWide || assets.segSquare;
      if (!segModel) return;
      try {
        this.segmenter = await this.create(
          assets,
          (fileset, delegate) =>
            V.ImageSegmenter.createFromOptions(fileset, {
              ...SEGMENT_OPTIONS,
              baseOptions: { modelAssetBuffer: new Uint8Array(segModel), delegate },
              runningMode: 'VIDEO',
            }),
          'segmenter'
        );
      } catch (err) {
        console.warn('Segmentasi tidak tersedia:', err);
      }
    }

    get segmentation() {
      return !!this.segmenter;
    }

    get delegates() {
      return { gesture: this.taskDelegates.gesture, segmenter: this.segmenter ? this.taskDelegates.segmenter : 'mati' };
    }

    setHands(n) {
      if (n === this.hands || !this.gesture) return;
      this.hands = n;
      this.configuring = true;
      Promise.resolve(this.gesture.setOptions({ numHands: n }))
        .catch(() => {})
        .finally(() => {
          this.configuring = false;
        });
    }

    frame(video) {
      this.video = video;
      if (this.queued || this.configuring) return;
      this.queued = true;
      // Run inference right after the current frame is painted, not inside it.
      this.channel.port2.postMessage(0);
    }

    process() {
      this.queued = false;
      const v = this.video;
      if (!v || !this.gesture || this.configuring) return;
      const vw = v.videoWidth;
      const vh = v.videoHeight;
      if (!vw || !vh || v.readyState < 2) return;
      const scale = Math.min(1, MAX_FRAME_WIDTH / vw);
      const fw = Math.round(vw * scale);
      const fh = Math.round(vh * scale);
      if (this.frameCanvas.width !== fw || this.frameCanvas.height !== fh) {
        this.frameCanvas.width = fw;
        this.frameCanvas.height = fh;
        this.segCanvas.width = SEG_WIDTH;
        this.segCanvas.height = Math.max(2, Math.round((SEG_WIDTH * fh) / fw));
        this.mask.reset();
      }
      this.fctx.drawImage(v, 0, 0, fw, fh);
      const now = performance.now();
      this.ts = now > this.ts ? now : this.ts + 0.01;
      const ts = this.ts;

      let result;
      const t0 = performance.now();
      try {
        result = this.gesture.recognizeForVideo(this.frameCanvas, ts);
        this.errors = 0;
      } catch (err) {
        if (this.errors++ === 0) console.error('Deteksi gagal:', err);
        if (this.errors > 90 && this.onFatal) this.onFatal(err && err.message);
        return;
      }
      this.gestureMs = ema(this.gestureMs, performance.now() - t0);

      if (this.segmenter && this.count++ % this.segEvery === 0) {
        const t1 = performance.now();
        try {
          this.sctx.drawImage(this.frameCanvas, 0, 0, this.segCanvas.width, this.segCanvas.height);
          this.segmenter.segmentForVideo(this.segCanvas, ts, (res) => {
            const masks = res.confidenceMasks;
            if (!masks || !masks.length) return;
            const m = masks[masks.length - 1];
            this.mask.update(m.getAsFloat32Array(), m.width, m.height);
          });
          this.segErrors = 0;
        } catch (err) {
          if (++this.segErrors >= 5) {
            console.warn('Segmentasi dimatikan setelah error berulang:', err);
            try {
              this.segmenter.close();
            } catch (_) {
              /* already gone */
            }
            this.segmenter = null;
            this.mask.reset();
          }
        }
        this.segMs = ema(this.segMs, performance.now() - t1);
      }
      if (this.gestureMs + this.segMs > 32) this.segEvery = 2;
      else if (this.gestureMs + this.segMs < 18) this.segEvery = 1;

      if (this.onDisplay) this.onDisplay(this.frameCanvas, fw, fh);
      if (this.onGestures) this.onGestures(result, fw / fh, ts / 1000);
    }

    reset() {
      this.mask.reset();
    }

    dispose() {
      try {
        if (this.gesture) this.gesture.close();
        if (this.segmenter) this.segmenter.close();
      } catch (_) {
        /* ignore */
      }
    }
  }

  /* ---------------- public facade ---------------- */

  class VisionEngine {
    constructor() {
      this.mask = new PersonMask();
      this.pipeline = null;
      this.assets = null;
      this.loading = null;
      this.starting = null;
      this.onGestures = null;
      this.onDisplay = null;
      this.onFatal = null;
    }

    get ready() {
      return !!this.pipeline;
    }

    get stats() {
      const p = this.pipeline;
      if (!p) return null;
      return { mode: p.mode, gestureMs: p.gestureMs, segMs: p.segMs, delegates: p.delegates, segmentation: p.segmentation };
    }

    /** Downloads library + models with progress. Safe to call again after a failure. */
    load(onProgress) {
      if (!this.loading) {
        this.loading = this._load(onProgress).catch((err) => {
          this.loading = null;
          throw err;
        });
      }
      return this.loading;
    }

    async _load(onProgress) {
      const received = { wasm: 0, gesture: 0, segSquare: 0, segWide: 0 };
      const total = Object.values(ASSETS).reduce((s, a) => s + a.bytes, 0);
      const track = (key) => (bytes) => {
        received[key] = bytes;
        let sum = 0;
        for (const k in received) sum += Math.min(received[k], ASSETS[k].bytes);
        onProgress(Math.min(0.99, sum / total));
      };

      let base = null;
      if (window.Vision && window.Vision.GestureRecognizer) {
        base = LIB_BASES[0];
      } else {
        for (const candidate of LIB_BASES) {
          try {
            await loadScript(`${candidate}/vision_bundle.js`);
            if (window.Vision && window.Vision.GestureRecognizer) {
              base = candidate;
              break;
            }
          } catch (err) {
            console.warn(err.message);
          }
        }
      }
      if (!base) throw new Error('Library MediaPipe tidak bisa dimuat. Periksa koneksi internet.');

      const fetchWasm = async () => {
        let lastErr;
        for (const b of [base, ...LIB_BASES.filter((x) => x !== base)]) {
          try {
            return { base: b, bytes: await download(`${b}${ASSETS.wasm.path}`, track('wasm')) };
          } catch (err) {
            lastErr = err;
            received.wasm = 0;
          }
        }
        throw lastErr;
      };

      const [wasm, gesture, segSquare, segWide] = await Promise.all([
        fetchWasm(),
        download(ASSETS.gesture.url, track('gesture')),
        download(ASSETS.segSquare.url, track('segSquare')).catch(() => null),
        download(ASSETS.segWide.url, track('segWide')).catch(() => null),
      ]);
      onProgress(1);

      this.assets = {
        lib: `${wasm.base}/vision_bundle.js`,
        loader: `${wasm.base}/wasm/vision_wasm_internal.js`,
        wasmUrl: `${wasm.base}${ASSETS.wasm.path}`,
        wasm: wasm.bytes,
        gesture,
        segSquare,
        segWide,
      };
      return this.assets;
    }

    /** Starts inference: workers first, main thread as a fallback. */
    start(frameAspect) {
      if (this.pipeline) return Promise.resolve();
      if (!this.starting) {
        this.starting = this._start(frameAspect).finally(() => {
          this.starting = null;
        });
      }
      return this.starting;
    }

    wire(p) {
      p.onGestures = (result, aspect, t) => this.onGestures && this.onGestures(result, aspect, t);
      p.onDisplay = (source, w, h) => this.onDisplay && this.onDisplay(source, w, h);
      p.onFatal = (reason) => this.onFatal && this.onFatal(reason);
    }

    async _start(frameAspect) {
      const canUseWorkers =
        typeof Worker === 'function' && typeof createImageBitmap === 'function' && typeof OffscreenCanvas === 'function';
      if (canUseWorkers) {
        const p = new WorkerPipeline(this.mask);
        this.wire(p);
        p.onFallback = (reason) => this.fallbackToMain(frameAspect, reason);
        try {
          await p.start(this.assets, frameAspect);
          this.pipeline = p;
          return;
        } catch (err) {
          console.warn('Worker tidak bisa dipakai, AI dijalankan di thread utama:', err);
          p.dispose();
        }
      }
      const p = new MainPipeline(this.mask);
      this.wire(p);
      await p.start(this.assets, frameAspect);
      this.pipeline = p;
    }

    async fallbackToMain(frameAspect, reason) {
      const old = this.pipeline;
      if (!old || old.mode === 'main') return;
      console.warn('Frame kamera tidak bisa dikirim ke worker, pindah ke thread utama:', reason);
      this.pipeline = null;
      old.dispose(true);
      const p = new MainPipeline(this.mask);
      this.wire(p);
      try {
        await p.start(this.assets, frameAspect);
        this.pipeline = p;
      } catch (err) {
        console.error(err);
        if (this.onFatal) this.onFatal(err && err.message);
      }
    }

    frame(video) {
      if (this.pipeline) this.pipeline.frame(video);
    }

    /**
     * Hands to look for. While writing with one finger, 1 is ~2x faster (MediaPipe
     * stops searching every frame for a second hand), so the line gets more points.
     */
    setHands(n) {
      if (this.pipeline) this.pipeline.setHands(n);
    }

    reset() {
      this.mask.reset();
      if (this.pipeline) this.pipeline.reset();
    }
  }

  FX.VisionEngine = VisionEngine;
})(window.FX = window.FX || {});
