/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { HandleStore } from '@pmndrs/handle';
import {
  BoxGeometry,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { describe, expect, it } from 'vitest';
import { ReachGrabHandle } from '../../src/grab/handles.js';

// The seated user's head; the reach mapping turns around the chest below it.
const HEAD = new Vector3(0, 1.2, 0);
const readHead = (out: Vector3) => {
  out.copy(HEAD);
  return true;
};

type Handler = 'onPointerDown' | 'onPointerMove' | 'onPointerUp';

function grab(options: { multitouch: boolean; head?: boolean }) {
  const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  mesh.position.set(0, 1, -2);
  (mesh as any).setPointerCapture = () => {};
  (mesh as any).releasePointerCapture = () => {};
  const getOptions = () => ({
    multitouch: options.multitouch,
    projectRays: false,
  });
  const handle =
    options.head === false
      ? new HandleStore(mesh, getOptions)
      : new ReachGrabHandle(mesh, getOptions, readHead);
  // A far pinch's ray event: `hit` is where its ray meets the object, `hand`
  // where the ray starts.
  const send = (type: Handler, id: number, hand: Vector3, hit?: Vector3) => {
    handle.handlers[type]({
      type: type.slice(2).toLowerCase(),
      details: { type: 'ray' },
      intersection: { details: { type: 'ray' } },
      object: mesh,
      point: (hit ?? hand).clone(),
      pointerId: id,
      pointerPosition: hand.clone(),
      pointerQuaternion: new Quaternion(),
      stopPropagation: () => {},
      timeStamp: 0,
    } as any);
    handle.update(1 / 60);
  };
  return { mesh, handle, send };
}

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

describe('ReachGrabHandle', () => {
  describe('two hands', () => {
    // Both pinches started from one glance: their rays hit the same point.
    const hit = v(0, 1, -1.5);

    it('scales by how far apart the hands are, even when both rays hit one point', () => {
      const { mesh, send } = grab({ multitouch: true });
      send('onPointerDown', 1, v(-0.1, 1, -0.4), hit);
      send('onPointerDown', 2, v(0.1, 1, -0.4), hit);
      send('onPointerMove', 1, v(-0.2, 1, -0.4), hit);
      send('onPointerMove', 2, v(0.2, 1, -0.4), hit);
      expect(mesh.scale.x).toBeCloseTo(2);
      expect(mesh.position.x).toBeCloseTo(0);
      expect(mesh.position.z).toBeCloseTo(-2);
    });

    it('is needed: the plain handle has no finite scale for that grab', () => {
      const { mesh, send } = grab({ multitouch: true, head: false });
      send('onPointerDown', 1, v(-0.1, 1, -0.4), hit);
      send('onPointerDown', 2, v(0.1, 1, -0.4), hit);
      send('onPointerMove', 1, v(-0.2, 1, -0.4), hit);
      send('onPointerMove', 2, v(0.2, 1, -0.4), hit);
      expect(Number.isFinite(mesh.scale.x) && mesh.scale.x < 100).toBe(false);
    });

    it('pulls the object in with both hands without changing its size', () => {
      const { mesh, send } = grab({ multitouch: true });
      send('onPointerDown', 1, v(-0.1, 1, -0.4), hit);
      send('onPointerDown', 2, v(0.1, 1, -0.4), hit);
      send('onPointerMove', 1, v(-0.1, 1, -0.25), hit);
      send('onPointerMove', 2, v(0.1, 1, -0.25), hit);
      // Hands pulled halfway to REACH_NEAR: 1.1 m beyond the hands becomes
      // 0.55 m, so the hit point is 0.8 m out instead of 1.5 m.
      expect(mesh.position.z).toBeCloseTo(-2 + 0.7);
      expect(mesh.scale.x).toBeCloseTo(1);
    });
  });

  describe('one hand', () => {
    const hand = v(0, 1, -0.4);
    const hit = v(0, 1, -1.5);

    it('brings a far object to the hand as the hand pulls toward the chest', () => {
      const { mesh, send } = grab({ multitouch: false });
      send('onPointerDown', 1, hand, hit);
      send('onPointerMove', 1, v(0, 1, -0.25));
      expect(mesh.position.z).toBeCloseTo(-1.3);
      send('onPointerMove', 1, v(0, 1, -0.1));
      // The hit point is at the hand now.
      expect(mesh.position.z).toBeCloseTo(-2 + 1.4);
    });

    it('sweeps a far object sideways by the angle the hand turns', () => {
      const { mesh, send } = grab({ multitouch: false });
      send('onPointerDown', 1, hand, hit);
      const turn = (10 * Math.PI) / 180;
      send(
        'onPointerMove',
        1,
        v(0.4 * Math.sin(turn), 1, -0.4 * Math.cos(turn)),
      );
      expect(mesh.position.x).toBeCloseTo(1.5 * Math.sin(turn));
      expect(mesh.position.z).toBeCloseTo(-2 + 1.5 - 1.5 * Math.cos(turn));
    });

    it('moves a near object as far as the hand', () => {
      const { mesh, send } = grab({ multitouch: false });
      send('onPointerDown', 1, hand, hand);
      send('onPointerMove', 1, v(0.05, 1.1, -0.3));
      expect(mesh.position.x).toBeCloseTo(0.05);
      expect(mesh.position.y).toBeCloseTo(1.1);
      expect(mesh.position.z).toBeCloseTo(-1.9);
    });

    it('starts again where the object is after a force release', () => {
      const { mesh, handle, send } = grab({ multitouch: false });
      send('onPointerDown', 1, hand, hit);
      send('onPointerMove', 1, v(0, 1, -0.25));
      handle.cancel();
      const held = mesh.position.clone();
      send('onPointerDown', 1, v(0.1, 1, -0.35), v(0, 1, -0.8));
      expect(mesh.position.distanceTo(held)).toBeLessThan(1e-6);
      send('onPointerMove', 1, v(0.1, 1, -0.35));
      expect(mesh.position.distanceTo(held)).toBeLessThan(1e-6);
    });
  });
});
