// Sends the WebXR session's input events to the headset debug server's /log,
// to see what visionOS gives. Off (events dropped) unless that server answers
// its /ping: deploy.sh puts this in every page, and server.ts turns it on.
(() => {
  // A page can name its own server and sign its requests, before this loads:
  // window.__headsetDebug = { server, headers: async () => ({...}) } (Isokai
  // sends them to its API, signed in as the owner). Otherwise the dev tunnel's
  // spare, where server.ts runs.
  const SERVER = 'https://tunnel.rinkagu.com';
  window.__headsetDebugFetch = async (path, init = {}) => {
    const own = window.__headsetDebug;
    const headers = { ...init.headers, ...(await own?.headers?.()) };
    return fetch((own?.server ?? SERVER) + path, { ...init, headers });
  };
  const post = window.__headsetDebugFetch;
  let on = null;
  let askedAt = -Infinity;
  // Another dev server on the tunnel's spare answers any path, so the server
  // proves itself by its reply's text. Asked again after 10 s, so starting
  // the server needs no reload, only a new Enter VR.
  window.__headsetDebugOn = () => {
    if (!on || performance.now() - askedAt > 10000) {
      askedAt = performance.now();
      on = post('/ping', { signal: AbortSignal.timeout(2000) })
        .then((r) => (r.ok ? r.text() : ''))
        .then((text) => text === 'headset-debug')
        .catch(() => false);
    }
    return on;
  };
  const queue = [];
  const send = () => {
    if (!queue.length) return;
    const body = JSON.stringify(queue.splice(0));
    window.__headsetDebugOn().then((ok) => {
      if (ok)
        post('/log', { method: 'POST', body, keepalive: true }).catch(
          () => {},
        );
    });
  };
  setInterval(send, 500);
  const log = (kind, data) =>
    queue.push({ t: Math.round(performance.now()), kind, ...data });
  const ids = new WeakMap();
  let nextId = 1;
  const idOf = (s) => {
    if (!ids.has(s)) ids.set(s, nextId++);
    return ids.get(s);
  };
  const describe = (s) => ({
    id: idOf(s),
    hand: s.handedness,
    mode: s.targetRayMode,
    profiles: s.profiles?.join(','),
    grip: !!s.gripSpace,
    joints: !!s.hand,
  });
  const round = (p) => p && [p.x, p.y, p.z].map((v) => +v.toFixed(3));
  log('load', {
    ua: navigator.userAgent,
    href: location.href,
    xr: !!navigator.xr,
  });
  send();
  window.addEventListener('error', (e) =>
    log('error', { msg: String(e.message) }),
  );
  window.addEventListener(
    'pointerdown',
    (e) => log('page-tap', { target: e.target?.tagName }),
    true,
  );
  if (!navigator.xr || typeof XRSystem === 'undefined') return;
  const request = XRSystem.prototype.requestSession;
  XRSystem.prototype.requestSession = async function (mode, init) {
    log('request', { mode, init: JSON.stringify(init) });
    send();
    let session;
    try {
      session = await request.call(this, mode, init);
    } catch (e) {
      log('request-failed', { msg: String(e) });
      throw e;
    }
    let ref = null;
    const reqRef = session.requestReferenceSpace.bind(session);
    session.requestReferenceSpace = async (type) => {
      const space = await reqRef(type);
      if (!ref || type === 'local-floor') ref = space;
      return space;
    };
    log('session', { features: String(session.enabledFeatures ?? '') });
    session.addEventListener('inputsourceschange', (e) => {
      log('sources', {
        added: [...e.added].map(describe),
        removed: [...e.removed].map(describe),
        now: [...session.inputSources].map(describe),
      });
    });
    const hands = (frame) => {
      const out = {};
      for (const s of session.inputSources) {
        if (!s.hand || !ref) continue;
        const j = s.hand.get('index-finger-tip');
        const pose = j && frame.getJointPose?.(j, ref);
        out[s.handedness] = round(pose?.transform.position);
      }
      return out;
    };
    for (const type of [
      'selectstart',
      'selectend',
      'squeezestart',
      'squeezeend',
    ]) {
      session.addEventListener(type, (e) => {
        const s = e.inputSource;
        let grip = null;
        let ray = null;
        try {
          if (ref && s.gripSpace)
            grip = round(e.frame.getPose(s.gripSpace, ref)?.transform.position);
          if (ref)
            ray = round(
              e.frame.getPose(s.targetRaySpace, ref)?.transform.position,
            );
        } catch (err) {
          grip = String(err);
        }
        let fingers = null;
        try {
          fingers = hands(e.frame);
        } catch (err) {
          fingers = String(err);
        }
        log(type, {
          src: describe(s),
          grip,
          ray,
          fingers,
          count: session.inputSources.length,
        });
      });
    }
    // While anything pinches, sample every pose ten times a second.
    let lastSample = 0;
    const raf = session.requestAnimationFrame.bind(session);
    const sample = (time, frame) => {
      raf(sample);
      if (!ref || time - lastSample < 100) return;
      const pinches = [...session.inputSources].filter(
        (s) => s.targetRayMode === 'transient-pointer',
      );
      if (!pinches.length) return;
      lastSample = time;
      const pose = (space) => {
        const p = space && frame.getPose(space, ref);
        return p ? round(p.transform.position) : null;
      };
      const dir = (space) => {
        const p = space && frame.getPose(space, ref);
        if (!p) return null;
        const m = p.transform.matrix;
        return [-m[8], -m[9], -m[10]].map((v) => +v.toFixed(3));
      };
      const handInfo = {};
      for (const s of session.inputSources) {
        if (!s.hand) continue;
        const tip = s.hand.get('index-finger-tip');
        const wrist = s.hand.get('wrist');
        handInfo[s.handedness] = {
          ray: pose(s.targetRaySpace),
          tip: tip && round(frame.getJointPose(tip, ref)?.transform.position),
          wrist:
            wrist && round(frame.getJointPose(wrist, ref)?.transform.position),
        };
      }
      log('sample', {
        pinches: pinches.map((s) => ({
          id: idOf(s),
          grip: pose(s.gripSpace),
          ray: pose(s.targetRaySpace),
          dir: dir(s.targetRaySpace),
        })),
        hands: handInfo,
      });
    };
    raf(sample);
    session.addEventListener('end', () => {
      log('end', {});
      send();
    });
    return session;
  };
})();
