// Records what a WebXR session draws: the left eye, scaled to 640 px wide, five
// frames a second, posted as JPEGs to the log server, which makes an MP4 when
// the session ends. For BURST_MS after each pinch starts it takes every frame,
// so a flash of a frame or two is caught; a `recording-burst` line gives the
// first frame's number.
(() => {
  // The logger's fetch (logger.js loads first): to the page's own server if it
  // names one, else the dev tunnel's spare.
  const post = (path, init) =>
    window.__headsetDebugFetch
      ? window.__headsetDebugFetch(path, init)
      : fetch('https://tunnel.rinkagu.com' + path, init);
  const WIDTH = 640;
  const INTERVAL_MS = 200;
  const BURST_MS = 500;
  const note = (kind, data) =>
    post('/log', {
      method: 'POST',
      body: JSON.stringify([
        { t: Math.round(performance.now()), kind, ...data },
      ]),
      keepalive: true,
    }).catch(() => {});

  let gl = null;
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    const ctx = getContext.call(this, type, ...rest);
    if (type === 'webgl2' && ctx) gl = ctx;
    return ctx;
  };
  if (typeof XRSystem === 'undefined') return;

  const request = XRSystem.prototype.requestSession;
  XRSystem.prototype.requestSession = async function (mode, init) {
    const session = await request.call(this, mode, init);
    // A page that times its frames (the bench) opts out: reading frames back costs them.
    if (document.querySelector('meta[name="headset-recorder"][content="off"]'))
      return session;
    // Records only while the headset debug server answers (logger.js).
    window.__headsetDebugOn?.().then((on) => on && record(session));
    return session;
  };

  const record = (session) => {
    const sid = new Date().toISOString().replace(/[:.]/g, '-');
    note('recording', { sid });
    let ref = null;
    session.requestReferenceSpace('local').then(
      (s) => (ref = s),
      () => {},
    );

    let full = null;
    let small = null;
    let pixels = null;
    let canvas = null;
    let lastCapture = 0;
    let frames = 0;
    let failed = false;
    let uploads = 0;

    const target = (w, h, old) => {
      if (old && old.w === w && old.h === h) return old;
      if (old) {
        gl.deleteFramebuffer(old.fb);
        gl.deleteRenderbuffer(old.rb);
      }
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.framebufferRenderbuffer(
        gl.DRAW_FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.RENDERBUFFER,
        rb,
      );
      return { fb, rb, w, h };
    };

    let drawn = null;
    // Reads the whole framebuffer at low resolution and finds how far the
    // drawn (non-transparent) pixels reach, in framebuffer coordinates.
    let measureTries = 0;
    const measureDrawn = (layer, view) => {
      if (measureTries++ > 3) return { w: 0, h: 0, give: true };
      // A multisampled framebuffer only blits at the same size: copy the left
      // view's region 1:1, then shrink that.
      const v0 = layer.getViewport(view);
      const fw = v0.width;
      const fh = v0.height;
      const pw = 512;
      const ph = Math.round((pw * fh) / fw);
      const saved = {
        read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
        draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
        rb: gl.getParameter(gl.RENDERBUFFER_BINDING),
        pack: gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),
        scissor: gl.isEnabled(gl.SCISSOR_TEST),
        clear: gl.getParameter(gl.COLOR_CLEAR_VALUE),
        mask: gl.getParameter(gl.COLOR_WRITEMASK),
      };
      try {
        const copy = target(fw, fh, null);
        const probe = target(pw, ph, null);
        gl.colorMask(true, true, true, true);
        gl.disable(gl.SCISSOR_TEST);
        gl.clearColor(0, 0, 0, 0);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.fb);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, layer.framebuffer);
        gl.blitFramebuffer(
          v0.x,
          v0.y,
          v0.x + fw,
          v0.y + fh,
          0,
          0,
          fw,
          fh,
          gl.COLOR_BUFFER_BIT,
          gl.NEAREST,
        );
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, copy.fb);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, probe.fb);
        gl.blitFramebuffer(
          0,
          0,
          fw,
          fh,
          0,
          0,
          pw,
          ph,
          gl.COLOR_BUFFER_BIT,
          gl.LINEAR,
        );
        gl.deleteFramebuffer(copy.fb);
        gl.deleteRenderbuffer(copy.rb);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, probe.fb);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        const px = new Uint8Array(pw * ph * 4);
        gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, px);
        gl.deleteFramebuffer(probe.fb);
        gl.deleteRenderbuffer(probe.rb);
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < ph; y++)
          for (let x = 0; x < pw; x++) {
            const i = (y * pw + x) * 4;
            if (px[i + 3] || px[i] || px[i + 1] || px[i + 2]) {
              if (x > maxX) maxX = x;
              if (y > maxY) maxY = y;
            }
          }
        if (maxX < 0) {
          note('recording-drawn-area-empty', {
            sid,
            try: measureTries,
            glError: gl.getError(),
          });
          return null;
        }
        const result = {
          w: Math.round(((maxX + 1) * fw) / pw),
          h: Math.round(((maxY + 1) * fh) / ph),
          fw,
          fh,
        };
        note('recording-drawn-area', { sid, ...result });
        return result;
      } finally {
        gl.clearColor(...saved.clear);
        gl.colorMask(...saved.mask);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, saved.read);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, saved.draw);
        gl.bindRenderbuffer(gl.RENDERBUFFER, saved.rb);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, saved.pack);
        if (saved.scissor) gl.enable(gl.SCISSOR_TEST);
      }
    };

    let burstUntil = 0;
    session.addEventListener('selectstart', () => {
      burstUntil = performance.now() + BURST_MS;
      note('recording-burst', { sid, from: frames });
    });

    const capture = (time, frame) => {
      const bursting = time < burstUntil;
      if (failed || !gl || !ref) return;
      if (!bursting && time - lastCapture < INTERVAL_MS) return;
      // The network is behind: skip rather than pile up.
      if (uploads > (bursting ? 60 : 10)) return;
      const layer = session.renderState.baseLayer;
      const views = frame.getViewerPose(ref)?.views;
      const view = views?.[0];
      if (!layer || !view) return;
      lastCapture = time;
      // visionOS's viewports (4493 x 3604 an eye) are larger than what can be
      // read back, which is foveated and smaller: on the first frame, find the
      // drawn area, then take its left half, the left eye.
      if (!drawn) drawn = measureDrawn(layer, view);
      if (!drawn) return;
      // Measuring failed a few times: record the whole left viewport instead.
      const left = layer.getViewport(view);
      const vp = drawn.give
        ? left
        : {
            x: left.x,
            y: left.y,
            width: Math.floor(drawn.w / 2),
            height: drawn.h,
          };
      const shared = false;
      // The eye's own shape, from its projection (x scale over y scale).
      const p = view.projectionMatrix;
      const aspect = p[5] / p[0];
      const w = WIDTH;
      const h = Math.min(
        1280,
        Math.max(320, Math.round(WIDTH / (aspect || 1) / 2) * 2),
      );
      const saved = {
        read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
        draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING),
        rb: gl.getParameter(gl.RENDERBUFFER_BINDING),
        pack: gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING),
        scissor: gl.isEnabled(gl.SCISSOR_TEST),
      };
      try {
        full = target(vp.width, vp.height, full);
        small = target(w, h, small);
        gl.disable(gl.SCISSOR_TEST);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, layer.framebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, full.fb);
        gl.blitFramebuffer(
          vp.x,
          vp.y,
          vp.x + vp.width,
          vp.y + vp.height,
          0,
          0,
          vp.width,
          vp.height,
          gl.COLOR_BUFFER_BIT,
          gl.NEAREST,
        );
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, full.fb);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, small.fb);
        gl.blitFramebuffer(
          0,
          0,
          vp.width,
          vp.height,
          0,
          0,
          w,
          h,
          gl.COLOR_BUFFER_BIT,
          gl.LINEAR,
        );
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, small.fb);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        if (!pixels || pixels.length !== w * h * 4)
          pixels = new Uint8ClampedArray(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        const error = gl.getError();
        if (error) {
          failed = true;
          note('recording-failed', { sid, glError: error });
          return;
        }
      } catch (e) {
        failed = true;
        note('recording-failed', { sid, msg: String(e) });
        return;
      } finally {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, saved.read);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, saved.draw);
        gl.bindRenderbuffer(gl.RENDERBUFFER, saved.rb);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, saved.pack);
        if (saved.scissor) gl.enable(gl.SCISSOR_TEST);
      }
      if (!canvas) canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const flipped = new ImageData(w, h);
      const row = w * 4;
      for (let y = 0; y < h; y++)
        flipped.data.set(
          pixels.subarray((h - 1 - y) * row, (h - y) * row),
          y * row,
        );
      canvas.getContext('2d').putImageData(flipped, 0, 0);
      const n = frames++;
      const at = Math.round(time);
      uploads++;
      canvas.toBlob(
        (blob) => {
          if (!blob) {
            uploads--;
            return;
          }
          post(`/frame?sid=${sid}&n=${n}&t=${at}`, {
            method: 'POST',
            body: blob,
          })
            .catch(() => {})
            .finally(() => uploads--);
        },
        'image/jpeg',
        0.7,
      );
      if (n === 0)
        note('recording-first-frame', {
          sid,
          w,
          h,
          eye: [vp.width, vp.height],
          shared,
          viewports: views.map((v) => {
            const q = layer.getViewport(v);
            return [q.x, q.y, q.width, q.height];
          }),
          aspect: +aspect.toFixed(3),
        });
    };

    // Run the capture after the app has drawn each frame.
    const raf = session.requestAnimationFrame.bind(session);
    session.requestAnimationFrame = (callback) =>
      raf((time, frame) => {
        callback(time, frame);
        capture(time, frame);
      });

    session.addEventListener('end', () => {
      note('recording-end', { sid, frames });
      setTimeout(
        () =>
          post(`/video-done?sid=${sid}`, {
            method: 'POST',
            keepalive: true,
          }).catch(() => {}),
        2000,
      );
    });
  };
})();
