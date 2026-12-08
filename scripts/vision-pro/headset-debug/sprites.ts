// A character's frames from Isokai's Studio as one atlas for the bench's crowd
// (examples/bench/src/sprites.ts), served by the headset debug server so the
// art stays out of the repo and the public site. A set is a folder in
// ~/.local/share/isokai/sets/<id>/ with its set.json (isokai's
// protocol/studioFrames.ts): sheets of size x size frames per drawn facing.
//
// The atlas has a row per animation and drawn facing, idle's then walk's, each
// padded to the widest animation; its JSON says which row is which.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

type Anim = {
  id: string;
  frames: number;
  fps: number;
  sheets: Record<string, string>;
  fallback?: string;
};
type FrameSet = {
  size: number;
  feet: { feet: number; centre: number };
  mirrored: Record<string, number>;
  anims: Anim[];
};

export type Atlas = {
  size: number;
  cols: number;
  rows: number;
  feet: { feet: number; centre: number };
  mirrored: Record<string, number>;
  anims: Record<
    'idle' | 'walk',
    { frames: number; fps: number; rows: Record<string, number> }
  >;
};

const setsDir = join(homedir(), '.local/share/isokai/sets');
const outDir = '/tmp/vp-sprites';

/** A facing's sheet of an animation, through its fallbacks. */
function sheetOf(set: FrameSet, anim: string, dir: string): string | undefined {
  for (let a = set.anims.find((x) => x.id === anim); a; ) {
    if (a.sheets[dir]) {
      return a.sheets[dir];
    }
    a = a.fallback ? set.anims.find((x) => x.id === a!.fallback) : undefined;
  }
  return undefined;
}

/** The set's atlas (PNG) and its layout, built once into /tmp/vp-sprites. */
export function buildAtlas(id: string): { png: string; atlas: Atlas } | null {
  if (!/^[a-z0-9-]+$/.test(id)) {
    return null;
  }
  const dir = join(setsDir, id);
  if (!existsSync(join(dir, 'set.json'))) {
    return null;
  }
  const set = JSON.parse(
    readFileSync(join(dir, 'set.json'), 'utf8'),
  ) as FrameSet;
  // The set's first walk is the newest (its page opens on it).
  const walk = set.anims.find((a) => a.id.startsWith('walk'));
  const idle = set.anims.find((a) => a.id === 'idle');
  if (!walk || !idle) {
    return null;
  }
  const drawn = ['1', '2', '3', '4', '5', '6', '7', '8'].filter(
    (d) => !set.mirrored[d],
  );
  const cols = Math.max(walk.frames, idle.frames);
  const files: string[] = [];
  const anims = {} as Atlas['anims'];
  for (const [name, anim] of [
    ['idle', idle],
    ['walk', walk],
  ] as const) {
    const rows: Record<string, number> = {};
    for (const d of drawn) {
      const sheet = sheetOf(set, anim.id, d);
      if (!sheet) {
        continue;
      }
      rows[d] = files.length;
      files.push(join(dir, sheet));
    }
    anims[name] = { frames: anim.frames, fps: anim.fps, rows };
  }
  const atlas: Atlas = {
    size: set.size,
    cols,
    rows: files.length,
    feet: set.feet,
    mirrored: set.mirrored,
    anims,
  };
  mkdirSync(outDir, { recursive: true });
  const png = join(outDir, `${id}.png`);
  if (!existsSync(png)) {
    const w = cols * set.size;
    execFileSync('magick', [
      ...files.flatMap((f) => [
        '(',
        f,
        '-background',
        'none',
        '-gravity',
        'NorthWest',
        '-extent',
        `${w}x${set.size}`,
        ')',
      ]),
      '-append',
      '+repage',
      png,
    ]);
  }
  return { png, atlas };
}
