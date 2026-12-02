/* Saves the canvas as a PNG photo or a video clip (MP4 when the browser supports it). */
(function (FX) {
  'use strict';

  const VIDEO_TYPES = [
    'video/mp4;codecs=avc1.42E01F',
    'video/mp4',
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  class Recorder {
    constructor(canvas) {
      this.canvas = canvas;
      this.rec = null;
      this.chunks = [];
      this.startedAt = 0;
      this.onSaved = null;
    }

    get supported() {
      return typeof window.MediaRecorder === 'function' && typeof this.canvas.captureStream === 'function';
    }

    get active() {
      return !!this.rec && this.rec.state === 'recording';
    }

    get seconds() {
      return this.active ? (performance.now() - this.startedAt) / 1000 : 0;
    }

    start() {
      if (!this.supported || this.rec) return false;
      const type = VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const stream = this.canvas.captureStream(30);
      const options = { videoBitsPerSecond: 8000000 };
      if (type) options.mimeType = type;
      let rec;
      try {
        rec = new MediaRecorder(stream, options);
      } catch (err) {
        stream.getTracks().forEach((t) => t.stop());
        console.error('Perekaman tidak didukung:', err);
        return false;
      }
      this.chunks = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size) this.chunks.push(e.data);
      };
      rec.onstop = () => {
        const mime = rec.mimeType || type || 'video/webm';
        const blob = new Blob(this.chunks, { type: mime });
        stream.getTracks().forEach((t) => t.stop());
        this.chunks = [];
        this.rec = null;
        if (blob.size) {
          const ext = mime.includes('mp4') ? 'mp4' : 'webm';
          download(blob, `gesture-fx-${stamp()}.${ext}`);
          if (this.onSaved) this.onSaved(ext);
        }
      };
      rec.start(1000);
      this.rec = rec;
      this.startedAt = performance.now();
      return true;
    }

    stop() {
      if (this.active) this.rec.stop();
    }

    snapshot() {
      return new Promise((resolve) => {
        this.canvas.toBlob((blob) => {
          if (blob) download(blob, `gesture-fx-${stamp()}.png`);
          resolve(!!blob);
        }, 'image/png');
      });
    }
  }

  FX.Recorder = Recorder;
})(window.FX = window.FX || {});
