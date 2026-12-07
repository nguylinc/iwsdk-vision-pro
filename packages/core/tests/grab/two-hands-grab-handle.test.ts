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
import { TwoHandsGrabHandle } from '../../src/grab/handles.js';

function grabbable() {
  const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  mesh.position.set(0, 1, -2);
  (mesh as any).setPointerCapture = () => {};
  (mesh as any).releasePointerCapture = () => {};
  return mesh;
}

// A far pinch's ray event: `hit` is where its ray meets the object, `hand`
// where the ray starts.
function send(
  handle: HandleStore<unknown>,
  type: 'onPointerDown' | 'onPointerMove',
  mesh: Mesh,
  pointerId: number,
  hand: Vector3,
  hit: Vector3,
) {
  handle.handlers[type]({
    type: type === 'onPointerDown' ? 'pointerdown' : 'pointermove',
    details: { type: 'ray' },
    intersection: { details: { type: 'ray' } },
    object: mesh,
    point: hit.clone(),
    pointerId,
    pointerPosition: hand.clone(),
    pointerQuaternion: new Quaternion(),
    stopPropagation: () => {},
    timeStamp: 0,
  } as any);
}

function spreadHands(Handle: typeof HandleStore) {
  const mesh = grabbable();
  const handle = new Handle(mesh, () => ({
    multitouch: true,
    projectRays: false,
  }));
  // Both pinches started from one glance: their rays hit the same point.
  const hit = new Vector3(0, 1, -1.5);
  send(handle, 'onPointerDown', mesh, 1, new Vector3(-0.1, 1, -0.3), hit);
  send(handle, 'onPointerDown', mesh, 2, new Vector3(0.1, 1, -0.3), hit);
  // The hands spread to twice their distance.
  send(handle, 'onPointerMove', mesh, 1, new Vector3(-0.2, 1, -0.3), hit);
  send(handle, 'onPointerMove', mesh, 2, new Vector3(0.2, 1, -0.3), hit);
  handle.update(1 / 60);
  return mesh;
}

describe('TwoHandsGrabHandle', () => {
  it('scales by how far apart the hands are, even when both rays hit one point', () => {
    const mesh = spreadHands(TwoHandsGrabHandle as typeof HandleStore);
    expect(mesh.scale.x).toBeCloseTo(2);
    expect(mesh.position.distanceTo(new Vector3(0, 1, -2))).toBeLessThan(1e-6);
  });

  it('is needed: the plain handle has no finite scale for that grab', () => {
    const mesh = spreadHands(HandleStore);
    expect(Number.isFinite(mesh.scale.x) && mesh.scale.x < 100).toBe(false);
  });
});
