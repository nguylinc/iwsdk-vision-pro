// The scene the IWSDK way: every tile and chair an entity, and a system that
// spins the chairs with a Spin component.
import { createComponent, createSystem, Types, World } from '@iwsdk/core';
import { Group, Mesh, type MeshBasicMaterial, type PlaneGeometry } from 'three';
import { type Params, sceneReady } from '../bench';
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
import {
  drawWalker,
  loadCrowdArt,
  makeSprite,
  makeWalkers,
  stepWalker,
  viewerAt,
  type Walker,
} from '../sprites';

const Spin = createComponent('Spin', {
  speed: { type: Types.Float32, default: 1 },
});

class SpinSystem extends createSystem({ spinning: { required: [Spin] } }) {
  update(delta: number) {
    for (const entity of this.queries.spinning.entities) {
      entity.object3D!.rotation.y += entity.getValue(Spin, 'speed')! * delta;
    }
  }
}

const f32 = { type: Types.Float32, default: 0 } as const;
const WalkerC = createComponent('Walker', {
  x: f32,
  z: f32,
  heading: f32,
  walking: f32,
  until: f32,
  t: f32,
  speed: f32,
  seed: f32,
});

let crowd: Awaited<ReturnType<typeof loadCrowdArt>> | undefined;
const KEYS = ['x', 'z', 'heading', 'until', 't', 'speed', 'seed'] as const;
const scratch: Walker = {
  x: 0,
  z: 0,
  heading: 0,
  walking: false,
  until: 0,
  t: 0,
  speed: 0,
  seed: 0,
};

// A walker's state lives in the component's typed arrays: read out, stepped, and written back each frame.
class WalkerSystem extends createSystem({ walkers: { required: [WalkerC] } }) {
  update(delta: number, time: number) {
    const view = viewerAt(this.world.renderer, this.world.camera);
    for (const entity of this.queries.walkers.entities) {
      for (const k of KEYS) {
        scratch[k] = entity.getValue(WalkerC, k)!;
      }
      scratch.walking = entity.getValue(WalkerC, 'walking') === 1;
      stepWalker(scratch, delta, time);
      for (const k of KEYS) {
        entity.setValue(WalkerC, k, scratch[k]);
      }
      entity.setValue(WalkerC, 'walking', scratch.walking ? 1 : 0);
      const mesh = entity.object3D as Mesh<PlaneGeometry, MeshBasicMaterial>;
      drawWalker(
        scratch,
        mesh,
        mesh.material.map!,
        crowd!.atlas,
        view.x,
        view.z,
      );
    }
  }
}

export async function run(p: Params, root: HTMLElement) {
  const world = await World.create(root as HTMLDivElement, {
    xr: { offer: 'none', features: { handTracking: true } },
    features: {
      locomotion: false,
      grabbing: false,
      spatialUI: false,
      physics: false,
    },
    render: {
      fov: 50,
      near: 0.1,
      far: 200,
      camera: { position: EYE, lookAt: LOOK },
    },
  });
  world.registerComponent(Spin);
  world.registerSystem(SpinSystem);
  world.scene.background = SKY;
  for (const light of makeLights()) {
    world.scene.add(light);
  }

  // One floor entity holding the tiles: IWSDK's World is elics with its default
  // 1,000-entity capacity (fixed typed arrays), so 1,600 tile entities overflow it.
  const tiles = makeTileAssets();
  const floor = new Group();
  for (const t of tileSpots(p.tiles)) {
    const mesh = new Mesh(tiles.geometry, t.dark ? tiles.dark : tiles.light);
    mesh.position.set(t.x, 0, t.z);
    floor.add(mesh);
  }
  world.createTransformEntity(floor);
  const proto = await loadChair();
  for (const s of chairSpots(p.n)) {
    const obj = proto.clone();
    obj.position.set(s.x, 0, s.z);
    obj.rotation.y = s.rot;
    const entity = world.createTransformEntity(obj);
    if (p.anim) {
      entity.addComponent(Spin, { speed: s.speed });
    }
  }
  if (p.sprites) {
    crowd = await loadCrowdArt(p.set);
    world.registerComponent(WalkerC);
    world.registerSystem(WalkerSystem);
    for (const w of makeWalkers(p.sprites)) {
      const entity = world.createTransformEntity(
        makeSprite(crowd.atlas, crowd.texture),
      );
      entity.addComponent(WalkerC, { ...w, walking: w.walking ? 1 : 0 });
    }
  }
  sceneReady(world.renderer);
  return { enter: async () => world.launchXR() };
}
