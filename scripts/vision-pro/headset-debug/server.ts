// The headset debug server: while it runs on the dev tunnel's spare
// (https://tunnel.rinkagu.com, port 5173), every deployed example's logger
// and recorder send it the WebXR session's input events and left-eye frames.
//
//   bun scripts/vision-pro/headset-debug/server.ts [port] [log file]
//
// Events append to the log file as JSON lines (/tmp/vp-input.log), frames go
// to /tmp/vp-frames/<session>/, and each session's MP4 to
// /tmp/vp-frames/<session>.mp4 when it ends.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { buildAtlas } from './sprites';

const port = Number(process.argv[2] ?? 5173);
const logFile = process.argv[3] ?? '/tmp/vp-input.log';
const framesDir = '/tmp/vp-frames';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
};
const ok = (body = 'ok') => new Response(body, { headers: cors });

Bun.serve({
  port,
  hostname: '127.0.0.1',
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') {
      return new Response(null, { headers: cors });
    }
    if (url.pathname === '/ping') {
      return ok('headset-debug');
    }
    // A Studio set's atlas for the bench's crowd: /sprites/<set>.png, .json.
    const sprite = /^\/sprites\/([a-z0-9-]+)\.(png|json)$/.exec(url.pathname);
    if (sprite) {
      const built = buildAtlas(sprite[1]);
      if (!built) {
        return new Response('no such set', { status: 404, headers: cors });
      }
      return sprite[2] === 'json'
        ? Response.json(built.atlas, { headers: cors })
        : new Response(Bun.file(built.png), {
            headers: { ...cors, 'content-type': 'image/png' },
          });
    }
    const sid = (url.searchParams.get('sid') ?? '').replace(/[^\w-]/g, '');
    if (url.pathname === '/frame' && req.method === 'POST' && sid) {
      const dir = `${framesDir}/${sid}`;
      mkdirSync(dir, { recursive: true });
      const n = String(Number(url.searchParams.get('n') ?? 0)).padStart(6, '0');
      writeFileSync(`${dir}/${n}.jpg`, new Uint8Array(await req.arrayBuffer()));
      return ok();
    }
    if (url.pathname === '/video-done' && req.method === 'POST' && sid) {
      const dir = `${framesDir}/${sid}`;
      if (existsSync(dir)) {
        const mp4 = `${framesDir}/${sid}.mp4`;
        Bun.spawn([
          'ffmpeg',
          '-y',
          '-loglevel',
          'error',
          '-framerate',
          '5',
          '-pattern_type',
          'glob',
          '-i',
          `${dir}/*.jpg`,
          '-vf',
          'pad=ceil(iw/2)*2:ceil(ih/2)*2',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          mp4,
        ]);
        console.log(new Date().toISOString(), 'video', mp4);
      }
      return ok();
    }
    if (url.pathname === '/log' && req.method === 'POST') {
      const origin = req.headers.get('origin') ?? '';
      const events = JSON.parse(await req.text());
      for (const e of events) {
        const at = new Date().toISOString();
        appendFileSync(logFile, JSON.stringify({ at, origin, ...e }) + '\n');
      }
      return ok();
    }
    return new Response('not found', { status: 404, headers: cors });
  },
});
console.log(`headset debug server on ${port}, logging to ${logFile}`);
