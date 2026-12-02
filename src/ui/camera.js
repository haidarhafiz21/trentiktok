/* Webcam access, real-camera preference, and readable error messages. */
(function (FX) {
  'use strict';

  // Software cameras (phone bridges, OBS, streaming tools). They often show a
  // placeholder image when their app isn't running, so they are never auto-picked.
  const VIRTUAL_CAMERA = /iriun|droidcam|epoccam|ivcam|\bcamo\b|\bobs\b|virtual|vcam|bytecast|manycam|snap ?camera|xsplit|splitcam|youcam|e2esoft|\bndi\b|broadcast|chromacam|mmhmm|streamlabs|camtwist|webcamoid|avatarify|reincubate/i;
  const INFRARED_CAMERA = /\bir\b|infrared/i; // Windows Hello sensors: grey IR image
  const BUILT_IN_CAMERA = /integrated|built-?in|internal|facetime|uvc|hd webcam|hd camera|front/i;

  const isVirtualCamera = (label) => VIRTUAL_CAMERA.test(label || '');

  function cameraScore(label) {
    if (!label) return 0;
    let score = 0;
    if (VIRTUAL_CAMERA.test(label)) score -= 100;
    if (INFRARED_CAMERA.test(label)) score -= 50;
    if (BUILT_IN_CAMERA.test(label)) score += 10;
    return score;
  }

  /** Best real camera first, virtual/IR ones last; keeps the system order otherwise. */
  function rankCameras(devices) {
    return devices
      .map((d, i) => ({ d, i, s: cameraScore(d.label) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((x) => x.d);
  }

  /** "USB2.0 HD UVC WebCam (13d3:56dd)" → "USB2.0 HD UVC WebCam" */
  const cleanLabel = (label) => (label || '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();

  class Camera {
    constructor(video) {
      this.video = video;
      this.stream = null;
      this.deviceId = null;
      this.onEnded = null;
    }

    async start(deviceId) {
      this.stop();
      const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 60 } };
      if (deviceId) video.deviceId = { exact: deviceId };
      else video.facingMode = 'user';

      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
      } catch (err) {
        // A remembered camera that is no longer plugged in: fall back to the default one.
        if (deviceId && (err.name === 'OverconstrainedError' || err.name === 'NotFoundError')) return this.start(null);
        throw err;
      }

      this.stream = stream;
      const track = stream.getVideoTracks()[0];
      const settings = track && track.getSettings ? track.getSettings() : {};
      this.deviceId = settings.deviceId || deviceId || null;
      if (track) {
        track.addEventListener('ended', () => {
          if (this.stream === stream && this.onEnded) this.onEnded();
        });
      }

      const v = this.video;
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      try {
        await v.play();
      } catch (_) {
        // Muted playback is always allowed; a rejected promise here is an interrupted
        // load (e.g. quick camera switch). waitForFrames() decides if it really failed.
      }
      await this.waitForFrames();
      return this.deviceId;
    }

    waitForFrames(timeout = 10000) {
      const v = this.video;
      if (v.videoWidth > 0 && v.readyState >= 2) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const events = ['loadeddata', 'playing', 'resize'];
        const cleanup = () => {
          clearTimeout(timer);
          events.forEach((e) => v.removeEventListener(e, check));
        };
        const check = () => {
          if (v.videoWidth > 0 && v.readyState >= 2) {
            cleanup();
            resolve();
          }
        };
        const timer = setTimeout(() => {
          cleanup();
          const err = new Error('Kamera tidak mengirim gambar.');
          err.name = 'NoFramesError';
          reject(err);
        }, timeout);
        events.forEach((e) => v.addEventListener(e, check));
      });
    }

    stop() {
      if (!this.stream) return;
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    /** Video inputs as plain objects. Labels are empty until permission is granted. */
    async list() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        return devices
          .filter((d) => d.kind === 'videoinput' && d.deviceId)
          .map((d) => ({ deviceId: d.deviceId, label: cleanLabel(d.label), virtual: isVirtualCamera(d.label) }));
      } catch (_) {
        return [];
      }
    }

    /**
     * Opens `preferredId` if given; otherwise the best real camera, so phone
     * bridges like Iriun or OBS Virtual Camera are not used by accident.
     */
    async open(preferredId) {
      if (preferredId) {
        await this.start(preferredId);
        if (this.deviceId === preferredId) return;
      }
      let devices = await this.list();
      const labelled = devices.some((d) => d.label);
      if (labelled) {
        const best = rankCameras(devices)[0];
        if (!this.stream || (best && best.deviceId !== this.deviceId && cameraScore(best.label) > this.scoreOf(devices))) {
          await this.start(best ? best.deviceId : null);
        }
        return;
      }
      // First visit: labels only appear after permission, so open the default
      // camera, then switch if it turns out to be a virtual one.
      if (!this.stream) await this.start(null);
      devices = await this.list();
      const best = rankCameras(devices)[0];
      if (best && best.deviceId !== this.deviceId && cameraScore(best.label) > this.scoreOf(devices)) {
        const fallback = this.deviceId;
        try {
          await this.start(best.deviceId);
        } catch (err) {
          console.warn('Kamera utama tidak bisa dibuka, kembali ke kamera default:', err);
          await this.start(fallback);
        }
      }
    }

    scoreOf(devices) {
      const current = devices.find((d) => d.deviceId === this.deviceId);
      return cameraScore(current ? current.label : '');
    }

    get label() {
      return this.stream ? cleanLabel(this.stream.getVideoTracks()[0]?.label) : '';
    }
  }

  /** [title, explanation] in plain Indonesian. */
  function describeCameraError(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return ['Akses kamera ditolak', 'Klik ikon kamera atau gembok di address bar, pilih Izinkan untuk Kamera, lalu tekan Coba lagi.'];
    }
    if (name === 'NotFoundError' || name === 'OverconstrainedError') {
      return ['Kamera tidak ditemukan', 'Pastikan webcam terpasang dan tidak dimatikan di pengaturan Windows, lalu coba lagi.'];
    }
    if (name === 'NotReadableError' || name === 'AbortError') {
      return ['Kamera sedang dipakai aplikasi lain', 'Tutup Zoom, Meet, OBS, Discord, atau aplikasi Kamera, lalu tekan Coba lagi.'];
    }
    if (name === 'NoFramesError') {
      return ['Kamera tidak mengirim gambar', 'Coba ganti kamera (tombol C) atau cabut lalu pasang lagi webcam-nya.'];
    }
    return ['Kamera tidak bisa dibuka', (err && err.message) || 'Terjadi kesalahan yang tidak dikenal.'];
  }

  FX.Camera = Camera;
  FX.describeCameraError = describeCameraError;
  FX.cameraTools = { rankCameras, isVirtualCamera, cameraScore, cleanLabel };
})(window.FX = window.FX || {});
