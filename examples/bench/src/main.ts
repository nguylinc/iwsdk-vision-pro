// The bench's page: pick a kit, Enter VR, and the session ends itself after
// 18 s with its timings in the table (and the headset debug server's log).
import {
  clearResults,
  installBench,
  KIT_NAMES,
  KITS,
  loadResults,
  readParams,
  type Result,
} from './bench';

const ui = document.getElementById('ui')!;
const scene = document.getElementById('scene')!;
const params = readParams();

const link = (q: Record<string, string | number>) =>
  '?' +
  new URLSearchParams(
    Object.entries(q).map(([k, v]) => [k, String(v)]),
  ).toString();

function table(results: Result[]): string {
  if (!results.length) {
    return '<p>No runs yet.</p>';
  }
  const head = [
    'kit',
    'mode',
    'chairs',
    'tiles',
    'spin',
    'sprites',
    'fps',
    'interval p50/p95',
    'slow %',
    'CPU p50/p95/p99 ms',
    'calls',
    'size',
    'when',
  ];
  const rows = results.map((r) =>
    [
      KIT_NAMES[r.kit],
      r.mode,
      r.n,
      r.tiles * r.tiles,
      r.anim ? 'yes' : 'no',
      r.sprites ?? 0,
      r.fps,
      `${r.intervalP50} / ${r.intervalP95}`,
      r.slowPct,
      `${r.cpuP50} / ${r.cpuP95} / ${r.cpuP99}`,
      r.calls,
      r.size,
      new Date(r.at).toLocaleTimeString(),
    ]
      .map((v) => `<td>${v}</td>`)
      .join(''),
  );
  return `<table><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r}</tr>`).join('')}</table>`;
}

function render(status = '') {
  const kits = KITS.map(
    (k) =>
      `<a href="${link({ kit: k, n: params?.n ?? 300, tiles: params?.tiles ?? 40, anim: params?.anim === false ? 0 : 1, sprites: params?.sprites ?? 0 })}">${KIT_NAMES[k]}</a>`,
  ).join('');
  ui.innerHTML = `
    <div><strong>${params ? KIT_NAMES[params.kit] : 'Pick a kit'}</strong>
      ${params ? `· ${params.n} chairs, ${params.tiles * params.tiles} tiles, spin ${params.anim ? 'on' : 'off'}, ${params.sprites} sprites` : ''}</div>
    <div style="margin:8px 0">${kits}</div>
    ${params ? '<button id="enter">Enter VR</button>' : ''}
    <div id="status">${status}</div>
    ${table(loadResults())}
    <p><a href="#" id="clear">Clear results</a></p>`;
  document.getElementById('enter')?.addEventListener('click', () => {
    enter?.().catch((e: unknown) => render(`Enter VR failed: ${String(e)}`));
  });
  document.getElementById('clear')!.addEventListener('click', (e) => {
    e.preventDefault();
    clearResults();
    render(status);
  });
}

let enter: (() => Promise<void>) | undefined;
let lastStatus = '';
render();
if (params) {
  installBench(params, {
    status: (s) => {
      lastStatus = s;
      const el = document.getElementById('status');
      if (el) {
        el.textContent = s;
      }
    },
    result: () => render(lastStatus),
  });
  const kits = {
    three: () => import('./kits/three'),
    r3f: () => import('./kits/r3f'),
    ecs: () => import('./kits/ecs'),
  };
  void kits[params.kit]()
    .then((m) => m.run(params, scene))
    .then((k) => (enter = k.enter))
    .catch((e: unknown) => render(`failed: ${String(e)}`));
}
