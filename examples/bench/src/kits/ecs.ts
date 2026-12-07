// The scene the IWSDK way: every tile and chair an entity, and a system that
// spins the chairs with a Spin component.
import { createComponent, createSystem, Types, World } from '@iwsdk/core';
import { Group, Mesh } from 'three';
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
  sceneReady(world.renderer);
  return { enter: async () => world.launchXR() };
}
