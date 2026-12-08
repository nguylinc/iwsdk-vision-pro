// The scene in React Three Fiber, written as an R3F app would be: a component
// per chair with its own useFrame, a <mesh> per tile.
import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import type { Object3D, WebGLRenderer } from 'three';
import { type Params, SESSION_INIT, sceneReady } from '../bench';
import {
  chairSpots,
  EYE,
  loadChair,
  LOOK,
  makeLights,
  makeTileAssets,
  SKY,
  type Spot,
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

function Chair({
  proto,
  spot,
  anim,
}: {
  proto: Object3D;
  spot: Spot;
  anim: boolean;
}) {
  const ref = useRef<Object3D>(null);
  const obj = useMemo(() => proto.clone(), [proto]);
  useFrame((_, dt) => {
    if (anim && ref.current) {
      ref.current.rotation.y += spot.speed * dt;
    }
  });
  return (
    <primitive
      ref={ref}
      object={obj}
      position={[spot.x, 0, spot.z]}
      rotation-y={spot.rot}
    />
  );
}

type Crowd = Awaited<ReturnType<typeof loadCrowdArt>>;

function Sprite({ crowd, walker }: { crowd: Crowd; walker: Walker }) {
  const mesh = useMemo(() => makeSprite(crowd.atlas, crowd.texture), [crowd]);
  useFrame((state, dt) => {
    const view = viewerAt(state.gl, state.camera);
    stepWalker(walker, dt, state.clock.elapsedTime);
    drawWalker(walker, mesh, mesh.material.map!, crowd.atlas, view.x, view.z);
  });
  return <primitive object={mesh} />;
}

function Bench({
  p,
  proto,
  crowd,
}: {
  p: Params;
  proto: Object3D;
  crowd?: Crowd;
}) {
  const walkers = useMemo(() => makeWalkers(p.sprites), [p.sprites]);
  const tiles = useMemo(() => makeTileAssets(), []);
  const lights = useMemo(() => makeLights(), []);
  return (
    <>
      <color attach="background" args={[SKY]} />
      {lights.map((l, i) => (
        <primitive key={i} object={l} />
      ))}
      {tileSpots(p.tiles).map((t, i) => (
        <mesh
          key={i}
          geometry={tiles.geometry}
          material={t.dark ? tiles.dark : tiles.light}
          position={[t.x, 0, t.z]}
        />
      ))}
      {chairSpots(p.n).map((s, i) => (
        <Chair key={i} proto={proto} spot={s} anim={p.anim} />
      ))}
      {crowd &&
        walkers.map((w, i) => <Sprite key={i} crowd={crowd} walker={w} />)}
    </>
  );
}

export async function run(p: Params, root: HTMLElement) {
  const proto = await loadChair();
  const crowd = p.sprites ? await loadCrowdArt(p.set) : undefined;
  let gl: WebGLRenderer | undefined;
  createRoot(root).render(
    <Canvas
      // flat: no tone mapping, as the other kits.
      flat
      gl={{ antialias: true }}
      dpr={window.devicePixelRatio}
      camera={{ fov: 50, near: 0.1, far: 200, position: EYE }}
      onCreated={(state) => {
        gl = state.gl;
        gl.xr.enabled = true;
        state.camera.lookAt(...LOOK);
        sceneReady(gl);
      }}
    >
      <Bench p={p} proto={proto} crowd={crowd} />
    </Canvas>,
  );
  return {
    enter: async () => {
      const session = await navigator.xr!.requestSession(
        'immersive-vr',
        SESSION_INIT,
      );
      await gl!.xr.setSession(session);
    },
  };
}
