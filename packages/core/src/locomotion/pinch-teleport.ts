/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Locomotor } from '@iwsdk/locomotor';
import { Types } from '../ecs/component.js';
import { createSystem } from '../ecs/system.js';
import {
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  Raycaster,
  RingGeometry,
  Vector3,
} from '../runtime/index.js';
import { LocomotionEnvironment } from './locomotion-environment.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];

/** How upright a surface must be to stand on (its normal's y). */
const MIN_UP = 0.7;
const MAX_DISTANCE = 30;

/**
 * Teleport by look and pinch, for visionOS, which has no thumbsticks: look at
 * the ground where you want to be and pinch; a ring marks the spot while the
 * pinch is held, and letting go moves you there.
 *
 * @remarks
 * - Acts only on a visionOS pinch (a transient pointer) whose gaze hit nothing
 *   the pointers act on, so a pinch on a button, a grabbable or a panel never
 *   teleports.
 * - The target is where the gaze ray meets a {@link LocomotionEnvironment}
 *   facing up, not the arc a controller's teleport draws: the arc from a
 *   seated hand lands short of where you looked.
 *
 * @category Locomotion
 */
export class PinchTeleportSystem extends createSystem(
  { envs: { required: [LocomotionEnvironment] } },
  {
    /** Locomotor engine that moves the player. */
    locomotor: { type: Types.Object, default: undefined },
  },
) {
  private readonly raycaster = new Raycaster();
  private readonly origin = new Vector3();
  private readonly direction = new Vector3();
  private readonly normal = new Vector3();
  private readonly targets: Record<Side, Vector3 | null> = {
    left: null,
    right: null,
  };
  private marker!: Mesh;

  init() {
    this.raycaster.far = MAX_DISTANCE;
    this.marker = new Mesh(
      new RingGeometry(0.12, 0.15).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
      new MeshBasicMaterial({ color: 0x00ffff }),
    );
    this.marker.visible = false;
    this.scene.add(this.marker);
  }

  destroy(): void {
    this.marker.removeFromParent();
  }

  update(): void {
    const xr = this.input.xr;
    const bridge = xr.transientPointer;
    for (const side of SIDES) {
      const select = xr.getSelectState(side);
      if (select.start) {
        const press = bridge?.readPress(side, this.origin, this.direction);
        this.targets[side] =
          press && !press.onTarget ? this.findGround() : null;
      }
      const target = this.targets[side];
      if (target && select.end) {
        (this.config.locomotor.value as Locomotor).teleport(target);
        this.targets[side] = null;
      } else if (target && !select.active) {
        this.targets[side] = null;
      }
    }
    const shown = this.targets.right ?? this.targets.left;
    this.marker.visible = !!shown;
    if (shown) {
      this.marker.position.copy(shown);
    }
  }

  /** Where the press's gaze ray (in the player's space) meets the ground. */
  private findGround(): Vector3 | null {
    const toWorld = this.player.matrixWorld;
    this.origin.applyMatrix4(toWorld);
    this.direction.transformDirection(toWorld);
    this.raycaster.set(this.origin, this.direction);
    const objects: Object3D[] = [];
    for (const entity of this.queries.envs.entities) {
      if (entity.object3D) {
        objects.push(entity.object3D);
      }
    }
    for (const hit of this.raycaster.intersectObjects(objects, true)) {
      if (!hit.face) {
        continue;
      }
      this.normal
        .copy(hit.face.normal)
        .transformDirection(hit.object.matrixWorld);
      if (this.normal.y > MIN_UP) {
        return hit.point.clone();
      }
      // The first surface the gaze meets decides: a wall in front isn't
      // looked through to the floor behind it.
      return null;
    }
    return null;
  }
}
