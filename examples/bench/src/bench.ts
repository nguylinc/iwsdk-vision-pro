// Times the frames of whichever kit draws the scene, the same way for each: it
// wraps window's and the XR session's requestAnimationFrame, so a frame's CPU
// time is everything the kit runs in that callback (its update and
// renderer.render), and the frame interval comes from the frame timestamps.
import type { WebGLRenderer } from 'three';

export type Kit = 'three' | 'r3f' | 'ecs';
export const KITS: Kit[] = ['three', 'r3f', 'ecs'];
export const KIT_NAMES: Record<Kit, string> = {
  three: 'three.js',
  r3f: 'React Three Fiber',
  ecs: 'IWSDK ECS',
};

export type Params = {
  kit: Kit;
  n: number;
  tiles: number;
  anim: boolean;
  /** Sprites of the Studio set `set` wandering about. */
  sprites: number;
  set: string;
};

export function readParams(): Params | undefined {
  const q = new URLSearchParams(location.search);
  const kit = q.get('kit') as Kit | null;
  if (!kit || !KITS.includes(kit)) {
    return undefined;
  }
  return {
    kit,
    n: Number(q.get('n') ?? 300),
    tiles: Number(q.get('tiles') ?? 40),
    anim: q.get('anim') !== '0',
    sprites: Number(q.get('sprites') ?? 0),
    set: q.get('set') ?? 'polka192',
  };
}

/** The session init the three.js and R3F kits ask for: IWSDK's own default
 * offers (init/xr.ts) plus hand tracking, as the ECS kit's options ask. */
export const SESSION_INIT: XRSessionInit = {
  optionalFeatures: ['local-floor', 'bounded-floor', 'layers', 'hand-tracking'],
};

export type Result = {
  kit: Kit;
  mode: 'vr' | 'page';
  n: number;
  tiles: number;
  anim: boolean;
  sprites?: number;
  at: string;
  frames: number;
  fps: number;
  intervalP50: number;
  intervalP95: number;
  slowPct: number;
  cpuMean: number;
  cpuP50: number;
  cpuP95: number;
  cpuP99: number;
  calls: number;
  triangles: number;
  size: string;
  multiview: boolean;
  ua: string;
};

const WARM_MS = { vr: 3000, page: 2000 };
const MEASURE_MS = { vr: 15000, page: 10000 };
const STORE = 'bench-results';
const SERVER = 'https://tunnel.rinkagu.com';

let params: Params;
let renderer: WebGLRenderer | undefined;
let onStatus: (text: string) => void = () => {};
let onResult: () => void = () => {};

// Frames by timestamp: one frame's callbacks share it, so their CPU adds up.
let frames: Map<number, number> | null = null;
let lastInfo = { calls: 0, triangles: 0 };

function wrapRaf<T extends object>(
  proto: T,
  key: 'requestAnimationFrame',
): void {
  const orig = (proto as Record<string, unknown>)[key] as (
    this: unknown,
    cb: (t: number, frame?: XRFrame) => void,
  ) => number;
  (proto as Record<string, unknown>)[key] = function (
    this: unknown,
    cb: (t: number, frame?: XRFrame) => void,
  ) {
    return orig.call(this, (t: number, frame?: XRFrame) => {
      const start = performance.now();
      cb(t, frame);
      if (!frames) {
        return;
      }
      frames.set(t, (frames.get(t) ?? 0) + performance.now() - start);
      if (renderer) {
        const { calls, triangles } = renderer.info.render;
        if (calls) {
          lastInfo = { calls, triangles };
        }
      }
    });
  };
}

const pct = (sorted: number[], p: number) =>
  sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
    : 0;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

// The measurement running now: entering VR during the page's own cancels it, so
// the two never share frames.
let timers: ReturnType<typeof setTimeout>[] = [];

function measure(mode: 'vr' | 'page', session?: XRSession): void {
  timers.forEach(clearTimeout);
  frames = null;
  onStatus(`warming up (${WARM_MS[mode] / 1000} s)…`);
  timers = [
    setTimeout(() => {
      const got = new Map<number, number>();
      frames = got;
      lastInfo = { calls: 0, triangles: 0 };
      onStatus(`measuring (${MEASURE_MS[mode] / 1000} s)…`);
      timers = [
        setTimeout(() => {
          frames = null;
          report(mode, got, session);
          void session?.end().catch(() => {});
        }, MEASURE_MS[mode]),
      ];
    }, WARM_MS[mode]),
  ];
}

function report(
  mode: 'vr' | 'page',
  got: Map<number, number>,
  session?: XRSession,
): void {
  const times = [...got.keys()].sort((a, b) => a - b);
  const intervals = times
    .slice(1)
    .map((t, i) => t - times[i])
    .sort((a, b) => a - b);
  const cpu = [...got.values()].sort((a, b) => a - b);
  const p50 = pct(intervals, 0.5);
  const span = times.length > 1 ? times[times.length - 1] - times[0] : 0;
  const layer = session?.renderState.baseLayer;
  const gl = renderer?.getContext();
  const result: Result = {
    kit: params.kit,
    mode,
    n: params.n,
    tiles: params.tiles,
    anim: params.anim,
    sprites: params.sprites,
    at: new Date().toISOString(),
    frames: times.length,
    fps: span ? r1(((times.length - 1) * 1000) / span) : 0,
    intervalP50: r2(p50),
    intervalP95: r2(pct(intervals, 0.95)),
    slowPct: r1(
      (100 * intervals.filter((v) => v > p50 * 1.5).length) /
        Math.max(1, intervals.length),
    ),
    cpuMean: r2(cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length)),
    cpuP50: r2(pct(cpu, 0.5)),
    cpuP95: r2(pct(cpu, 0.95)),
    cpuP99: r2(pct(cpu, 0.99)),
    calls: lastInfo.calls,
    triangles: lastInfo.triangles,
    size: layer
      ? `${layer.framebufferWidth}x${layer.framebufferHeight}`
      : `${gl?.drawingBufferWidth}x${gl?.drawingBufferHeight}`,
    multiview:
      !!gl?.getExtension('OCULUS_multiview') ||
      !!gl?.getExtension('OVR_multiview2'),
    ua: navigator.userAgent,
  };
  const all = loadResults();
  all.unshift(result);
  localStorage.setItem(STORE, JSON.stringify(all.slice(0, 60)));
  onStatus(`done: ${result.fps} fps, CPU ${result.cpuP50} ms a frame (p50)`);
  onResult();
  // To the headset debug server's log (headset-debug/logger.js), when it runs.
  const on = (window as { __headsetDebugOn?: () => Promise<boolean> })
    .__headsetDebugOn;
  void on?.().then((ok) => {
    if (ok) {
      void fetch(SERVER + '/log', {
        method: 'POST',
        body: JSON.stringify([
          { t: Math.round(performance.now()), kind: 'bench', ...result },
        ]),
        keepalive: true,
      }).catch(() => {});
    }
  });
}

export function loadResults(): Result[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? '[]') as Result[];
  } catch {
    return [];
  }
}

export function clearResults(): void {
  localStorage.removeItem(STORE);
}

/** Hooks the frame loops and XR sessions before any kit runs. */
export function installBench(
  p: Params,
  hooks: { status: (text: string) => void; result: () => void },
): void {
  params = p;
  onStatus = hooks.status;
  onResult = hooks.result;
  wrapRaf(window, 'requestAnimationFrame');
  if (typeof XRSession !== 'undefined') {
    wrapRaf(XRSession.prototype, 'requestAnimationFrame');
  }
  if (typeof XRSystem !== 'undefined') {
    const request = XRSystem.prototype.requestSession;
    XRSystem.prototype.requestSession = async function (mode, init) {
      const session = await request.call(this, mode, init);
      measure('vr', session);
      return session;
    };
  }
}

/** A kit calls this once its scene is drawn: the page measurement starts. */
export function sceneReady(r: WebGLRenderer): void {
  renderer = r;
  if (document.visibilityState === 'visible') {
    measure('page');
  } else {
    onStatus('ready: the tab is hidden, so no page measurement');
  }
}
