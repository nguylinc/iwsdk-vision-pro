// The one scene every kit draws: n copies of the chair (5,000 triangles, one
// mesh each) on a 1.5 m grid around the seat, a tiles x tiles floor of
// separate tile meshes, and two lights. No instancing on purpose: this
// measures what each framework adds per object.
import {
  Box3,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const CELL = 1.5;
export const SKY = new Color('#bcd7ee');

export type Spot = { x: number; z: number; rot: number; speed: number };

const hash = (i: number) => {
  const s = Math.sin(i * 12.9898) * 43758.5453;
  return s - Math.floor(s);
};

/** The grid's cells nearest the seat first, the seat's own left free. */
export function chairSpots(n: number): Spot[] {
  const r = Math.ceil(Math.sqrt(n)) + 2;
  const cells: { x: number; z: number }[] = [];
  for (let i = -r; i <= r; i++) {
    for (let j = -r; j <= r; j++) {
      if (i === 0 && j === 0) {
        continue;
      }
      cells.push({ x: i * CELL, z: j * CELL });
    }
  }
  cells.sort(
    (a, b) =>
      Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z) || a.x - b.x || a.z - b.z,
  );
  return cells.slice(0, n).map((c, k) => ({
    ...c,
    rot: hash(k) * Math.PI * 2,
    speed: 0.3 + hash(k + 1000),
  }));
}

/** The floor's tile centres, the seat at the middle of the floor. */
export function tileSpots(
  t: number,
): { x: number; z: number; dark: boolean }[] {
  const out = [];
  for (let i = 0; i < t; i++) {
    for (let j = 0; j < t; j++) {
      out.push({
        x: (i - t / 2 + 0.5) * CELL,
        z: (j - t / 2 + 0.5) * CELL,
        dark: (i + j) % 2 === 1,
      });
    }
  }
  return out;
}

export function makeTileAssets() {
  const geometry = new PlaneGeometry(CELL * 0.96, CELL * 0.96);
  geometry.rotateX(-Math.PI / 2);
  return {
    geometry,
    light: new MeshStandardMaterial({ color: '#9fbf88', roughness: 1 }),
    dark: new MeshStandardMaterial({ color: '#8aad72', roughness: 1 }),
  };
}

export function makeLights(): Object3D[] {
  const sun = new DirectionalLight('#ffffff', 2);
  sun.position.set(-5, 10, 4);
  return [new HemisphereLight('#ffffff', '#6b7f5a', 1.2), sun];
}

/** The chair, 0.9 m tall, standing on y 0, centred on its spot. */
export async function loadChair(): Promise<Object3D> {
  const gltf = await new GLTFLoader().loadAsync('./chair.glb');
  const model = gltf.scene;
  const box = new Box3().setFromObject(model);
  const size = box.getSize(new Vector3());
  const scale = 0.9 / size.y;
  model.scale.setScalar(scale);
  const centre = box.getCenter(new Vector3());
  model.position.set(-centre.x * scale, -box.min.y * scale, -centre.z * scale);
  const proto = new Group();
  proto.add(model);
  return proto;
}

/** The desktop camera: seated height, looking out over the chairs. */
export const EYE: [number, number, number] = [0, 1.6, 0];
export const LOOK: [number, number, number] = [0, 0.6, -6];
