/*
 * Source of the inference Web Worker. It is written as a normal function and
 * turned into a Blob URL at runtime, so it also works when index.html is opened
 * straight from disk (file://), where `new Worker('file.js')` is not allowed.
 * The function must stay self-contained: it runs in another thread.
 */
(function (FX) {
  'use strict';

  function visionWorker() {
    let task = null;
    let role = '';
    let configuring = null; // pending setOptions(); frames wait for it

    const errorText = (err) => String((err && err.message) || err);

    self.onmessage = async (event) => {
      const msg = event.data;

      if (msg.type === 'config') {
        if (!task) return;
        const previous = configuring;
        configuring = (async () => {
          if (previous) await previous;
          try {
            await task.setOptions(msg.options);
          } catch (err) {
            // Keep running with the old options.
          }
        })();
        return;
      }

      if (msg.type === 'init') {
        try {
          if (!self.Vision) importScripts(msg.lib);
          role = msg.role;
          // Blob URLs from the page are not readable here on file://, so build one locally.
          const wasmUrl = URL.createObjectURL(new Blob([msg.wasm], { type: 'application/wasm' }));
          const fileset = { wasmLoaderPath: msg.loader, wasmBinaryPath: wasmUrl };
          const model = new Uint8Array(msg.model);
          let lastError = null;
          for (const delegate of msg.delegates) {
            try {
              const options = Object.assign({}, msg.options, {
                baseOptions: { modelAssetBuffer: model, delegate },
                runningMode: 'VIDEO',
              });
              task = role === 'gesture'
                ? await self.Vision.GestureRecognizer.createFromOptions(fileset, options)
                : await self.Vision.ImageSegmenter.createFromOptions(fileset, options);
              self.postMessage({ type: 'ready', delegate });
              return;
            } catch (err) {
              lastError = err;
            }
          }
          throw lastError || new Error('Tidak ada delegate yang berhasil');
        } catch (err) {
          self.postMessage({ type: 'error', message: errorText(err) });
        }
        return;
      }

      if (msg.type === 'frame') {
        const bitmap = msg.bitmap;
        try {
          if (configuring) await configuring;
          const t0 = performance.now();
          if (role === 'gesture') {
            const r = task.recognizeForVideo(bitmap, msg.ts);
            self.postMessage({
              type: 'gestures',
              id: msg.id,
              ts: msg.ts,
              ms: performance.now() - t0,
              result: {
                landmarks: r.landmarks,
                worldLandmarks: r.worldLandmarks,
                handedness: r.handedness,
                gestures: r.gestures,
              },
            });
          } else {
            let mask = null;
            task.segmentForVideo(bitmap, msg.ts, (res) => {
              const masks = res.confidenceMasks;
              if (!masks || !masks.length) return;
              const m = masks[masks.length - 1];
              // Copy: MediaPipe frees the mask when this callback returns.
              mask = { width: m.width, height: m.height, data: new Float32Array(m.getAsFloat32Array()) };
            });
            const ms = performance.now() - t0;
            if (mask) self.postMessage({ type: 'mask', id: msg.id, ms, ...mask }, [mask.data.buffer]);
            else self.postMessage({ type: 'mask', id: msg.id, ms, width: 0, height: 0, data: null });
          }
        } catch (err) {
          self.postMessage({ type: 'frameError', id: msg.id, message: errorText(err) });
        } finally {
          if (bitmap && bitmap.close) bitmap.close();
        }
      }
    };
  }

  FX.visionWorkerSource = `(${visionWorker.toString()})();`;
})(window.FX = window.FX || {});
