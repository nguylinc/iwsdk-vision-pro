// A crowd of one character's pixel sprites, standing up in 3D: each a plane
// turned to face the viewer, showing the facing it's seen from (of the
// Studio's 8) and its walk or idle frame. They wander about the seat, walking
// a few seconds then standing a few. Their atlas comes from the headset debug
// server (headset-debug/sprites.ts), so her art stays off the public site.
import {
  type Camera,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  type Object3D,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
  TextureLoader,
  Vector3,
  type WebGLRenderer,
} from 'three';

const viewer = new Vector3();

/** Where the viewer is: the headset's head in a session, else the camera. */
export function viewerAt(renderer: WebGLRenderer, camera: Camera): Vector3 {
  return (
    renderer.xr.isPresenting ? renderer.xr.getCamera() : camera
  ).getWorldPosition(viewer);
}

const SERVER = 'https://tunnel.rinkagu.com';
/** A frame's height in metres: her 192 px frame stands about 1.65 m tall. */
const FRAME_M = 2;
const NEAR_M = 2;
const FAR_M = 14;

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

export type Walker = {
  x: number;
  z: number;
  heading: number;
  walking: boolean;
  until: number;
  t: number;
  speed: number;
  seed: number;
};

/** The facing (1 to 8) seen from each 45° sector, sector 0 facing the viewer
 * and counting toward the viewer's right: the template's facings run the
 * other way (2 front-left, 3 profile left, 7 profile right). */
const FACING_BY_SECTOR = [1, 8, 7, 6, 5, 4, 3, 2];

export async function loadCrowdArt(
  set: string,
): Promise<{ atlas: Atlas; texture: Texture }> {
  const res = await fetch(`${SERVER}/sprites/${set}.json`);
  if (!res.ok) {
    throw new Error(
      `the headset debug server has no set ${set} (${res.status}): start it to show the crowd`,
    );
  }
  const atlas = (await res.json()) as Atlas;
  const texture = await new TextureLoader().loadAsync(
    `${SERVER}/sprites/${set}.png`,
  );
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = SRGBColorSpace;
  return { atlas, texture };
}

const geometries = new WeakMap<Atlas, PlaneGeometry>();

/** A sprite's mesh: its own copy of the atlas texture (one image, its own
 * window on it), the plane's origin at her feet. */
export function makeSprite(
  atlas: Atlas,
  texture: Texture,
): Mesh<PlaneGeometry, MeshBasicMaterial> {
  let geometry = geometries.get(atlas);
  if (!geometry) {
    geometry = new PlaneGeometry(FRAME_M, FRAME_M);
    // Her feet's pixel (feet down from the frame's top, centre across) at the origin.
    const up = FRAME_M * (atlas.feet.feet / atlas.size - 0.5);
    const side = FRAME_M * (0.5 - atlas.feet.centre / atlas.size);
    geometry.translate(side, up, 0);
    geometries.set(atlas, geometry);
  }
  const map = texture.clone();
  map.repeat.set(1 / atlas.cols, 1 / atlas.rows);
  return new Mesh(geometry, new MeshBasicMaterial({ map, alphaTest: 0.5 }));
}

const rand = (seed: number) => {
  const s = Math.sin(seed * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

export function makeWalkers(n: number): Walker[] {
  return Array.from({ length: n }, (_, k) => {
    const a = rand(k + 1) * Math.PI * 2;
    const r = NEAR_M + rand(k + 7) * (FAR_M - NEAR_M);
    return {
      x: Math.sin(a) * r,
      z: Math.cos(a) * r,
      heading: rand(k + 3) * Math.PI * 2,
      walking: rand(k + 5) < 0.5,
      until: rand(k + 9) * 4,
      t: rand(k + 11) * 10,
      speed: 0.9 + rand(k + 13) * 0.5,
      seed: k * 31 + 17,
    };
  });
}

/** One frame of a walker's life: walking on, or standing; a new spell of
 * either when this one runs out; turned back at the crowd's edges. */
export function stepWalker(w: Walker, dt: number, now: number): void {
  w.t += dt;
  if (now >= w.until) {
    w.seed += 1;
    w.walking = !w.walking;
    w.until = now + 1.5 + rand(w.seed) * 4;
    if (w.walking) {
      w.heading += (rand(w.seed + 0.5) - 0.5) * Math.PI;
    }
  }
  if (!w.walking) {
    return;
  }
  w.x += Math.sin(w.heading) * w.speed * dt;
  w.z += Math.cos(w.heading) * w.speed * dt;
  const r = Math.hypot(w.x, w.z);
  if (r < NEAR_M || r > FAR_M) {
    // Inward from the far edge, outward from the seat.
    w.heading = r > FAR_M ? Math.atan2(-w.x, -w.z) : Math.atan2(w.x, w.z);
    const k = (r < NEAR_M ? NEAR_M : FAR_M) / r;
    w.x *= k;
    w.z *= k;
  }
}

/** Puts a walker's mesh where it is, turned to the viewer, showing the facing
 * and frame it's seen in. */
export function drawWalker(
  w: Walker,
  obj: Object3D,
  map: Texture,
  atlas: Atlas,
  viewX: number,
  viewZ: number,
): void {
  obj.position.set(w.x, 0, w.z);
  const toViewer = Math.atan2(viewX - w.x, viewZ - w.z);
  obj.rotation.y = toViewer;
  const turn =
    (((w.heading - toViewer) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const facing = FACING_BY_SECTOR[Math.round(turn / (Math.PI / 4)) % 8];
  const drawn = atlas.mirrored[String(facing)] ?? facing;
  const anim = atlas.anims[w.walking ? 'walk' : 'idle'];
  const row = anim.rows[String(drawn)] ?? 0;
  const col = Math.floor(w.t * anim.fps) % anim.frames;
  const flip = drawn !== facing;
  map.repeat.x = (flip ? -1 : 1) / atlas.cols;
  map.offset.set(
    (col + (flip ? 1 : 0)) / atlas.cols,
    1 - (row + 1) / atlas.rows,
  );
}
