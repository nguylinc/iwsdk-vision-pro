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
/** How far the gaze looks for ground, past any range, to mark what's too far. */
const LOOK_DISTANCE = 100;
const CAN_LAND = 0x00ffff;
const NO_LANDING = 0xff3b30;

/** The room a landing needs: a body this wide and tall, over steps this high. */
const BODY_RADIUS = 0.3;
const BODY_HEIGHT = 1.6;
const STEP_HEIGHT = 0.3;
const BODY_PROBES = [
  [0, 0],
  ...Array.from({ length: 8 }, (_, i) => [
    BODY_RADIUS * Math.cos((i * Math.PI) / 4),
    BODY_RADIUS * Math.sin((i * Math.PI) / 4),
  ]),
];
const DOWN = new Vector3(0, -1, 0);

interface Target {
  point: Vector3;
  canLand: boolean;
}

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
 * - Ground past `range`, or under or against furniture, gets a red ring, and
 *   letting go stays put.
 *
 * @category Locomotion
 */
export class PinchTeleportSystem extends createSystem(
  { envs: { required: [LocomotionEnvironment] } },
  {
    /** Locomotor engine that moves the player. */
    locomotor: { type: Types.Object, default: undefined },
    /** Whether a pinch on the ground teleports. */
    enabled: { type: Types.Boolean, default: true },
    /** Farthest teleport, in meters from the eyes. */
    range: { type: Types.Float32, default: 30 },
  },
) {
  private readonly raycaster = new Raycaster();
  private readonly origin = new Vector3();
  private readonly direction = new Vector3();
  private readonly normal = new Vector3();
  private readonly targets: Record<Side, Target | null> = {
    left: null,
    right: null,
  };
  private marker!: Mesh<RingGeometry, MeshBasicMaterial>;

  init() {
    this.marker = new Mesh(
      new RingGeometry(0.12, 0.15).rotateX(-Math.PI / 2).translate(0, 0.02, 0),
      new MeshBasicMaterial({ color: CAN_LAND }),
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
        const press = this.config.enabled.value
          ? bridge?.readPress(side, this.origin, this.direction)
          : undefined;
        this.targets[side] =
          press && !press.onTarget ? this.findGround() : null;
      }
      const target = this.targets[side];
      if (target && select.end) {
        if (target.canLand) {
          (this.config.locomotor.value as Locomotor).teleport(target.point);
        }
        this.targets[side] = null;
      } else if (target && !select.active) {
        this.targets[side] = null;
      }
    }
    const shown = this.targets.right ?? this.targets.left;
    this.marker.visible = !!shown;
    if (shown) {
      this.marker.position.copy(shown.point);
      this.marker.material.color.setHex(shown.canLand ? CAN_LAND : NO_LANDING);
    }
  }

  /** Where the press's gaze ray (in the player's space) meets the ground. */
  private findGround(): Target | null {
    const toWorld = this.player.matrixWorld;
    this.origin.applyMatrix4(toWorld);
    this.direction.transformDirection(toWorld);
    this.raycaster.set(this.origin, this.direction);
    this.raycaster.far = LOOK_DISTANCE;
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
      // The first surface the gaze meets decides: a wall in front isn't
      // looked through to the floor behind it.
      if (this.normal.y <= MIN_UP) {
        return null;
      }
      return {
        point: hit.point.clone(),
        canLand:
          hit.distance <= (this.config.range.value as number) &&
          this.hasRoom(hit.point, objects),
      };
    }
    return null;
  }

  /**
   * Whether a body fits at `point`. The rays go down, since most surfaces are
   * one-sided: from under a table, a ray up passes through its top.
   */
  private hasRoom(point: Vector3, objects: Object3D[]): boolean {
    this.raycaster.far = BODY_HEIGHT - STEP_HEIGHT;
    return BODY_PROBES.every(([x, z]) => {
      this.origin.set(point.x + x, point.y + BODY_HEIGHT, point.z + z);
      this.raycaster.set(this.origin, DOWN);
      return this.raycaster.intersectObjects(objects, true).length === 0;
    });
  }
}
