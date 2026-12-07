// The scene in plain three.js: objects added to the scene, one loop that spins
// them and renders.
import {
  Mesh,
  type Object3D,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Timer,
  WebGLRenderer,
} from 'three';
import { type Params, SESSION_INIT, sceneReady } from '../bench';
import {
  chairSpots,
  EYE,
  loadChair,
  LOOK,
  makeLights,
  makeTileAssets,
  SKY,
  tileSpots,
} from '../scene';

export async function run(p: Params, root: HTMLElement) {
  const renderer = new WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.xr.enabled = true;
  root.appendChild(renderer.domElement);

  const scene = new Scene();
  scene.background = SKY;
  const camera = new PerspectiveCamera(
    50,
    window.innerWidth / window.innerHeight,
    0.1,
    200,
  );
  camera.position.set(...EYE);
  camera.lookAt(...LOOK);
  scene.add(...makeLights());

  const tiles = makeTileAssets();
  for (const t of tileSpots(p.tiles)) {
    const mesh = new Mesh(tiles.geometry, t.dark ? tiles.dark : tiles.light);
    mesh.position.set(t.x, 0, t.z);
    scene.add(mesh);
  }
  const proto = await loadChair();
  const chairs: { obj: Object3D; speed: number }[] = [];
  for (const s of chairSpots(p.n)) {
    const obj = proto.clone();
    obj.position.set(s.x, 0, s.z);
    obj.rotation.y = s.rot;
    scene.add(obj);
    chairs.push({ obj, speed: s.speed });
  }

  const timer = new Timer();
  renderer.setAnimationLoop((t) => {
    timer.update(t);
    const dt = timer.getDelta();
    if (p.anim) {
      for (const c of chairs) {
        c.obj.rotation.y += c.speed * dt;
      }
    }
    renderer.render(scene, camera);
  });
  sceneReady(renderer);

  return {
    enter: async () => {
      const session = await navigator.xr!.requestSession(
        'immersive-vr',
        SESSION_INIT,
      );
      await renderer.xr.setSession(session);
    },
  };
}
