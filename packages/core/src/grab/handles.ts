/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { HandleOptions, HandleStore } from '@pmndrs/handle';
import type {
  PointerEvent as PmndrsPointerEvent,
  PointerEventsMap,
} from '@pmndrs/pointer-events';
import { Types, createComponent } from '../ecs/component.js';
import {
  Euler,
  Object3D,
  type Object3DEventMap,
  Quaternion,
  Vector3,
} from '../runtime/index.js';

export const Handle = createComponent(
  'Handle',
  {
    instance: { type: Types.Object, default: undefined },
  },
  'Internal component storing an active interaction handle instance',
);

/** How close to the chest a hand pulled in brings a far object to the hand. */
const REACH_NEAR = 0.1;
const REACH_MIN_SPAN = 0.05;
const CHEST_BELOW_HEAD = 0.2;

/**
 * The handle of a one- or two-hand grab, made for a seated user. Each held
 * point follows its hand (the pointer's origin), moved by a HOMER-style reach
 * mapping of the hands' midpoint around the chest:
 *
 * - its turn around the chest is the hands' turn, so a far object sweeps as
 *   far sideways or up as the hand's move looks from the chest;
 * - its distance beyond the hand shrinks as the hand pulls toward the chest,
 *   reaching the hand when the hand is REACH_NEAR away.
 *
 * Near grabs (the object at the hand) map 1:1. Two hands keep their real
 * spacing, so scaling and turning follow the hands: two far pinches from one
 * glance hit the same point, and scaling by that zero spacing threw the object
 * out of view.
 */
export class ReachGrabHandle<T> extends HandleStore<T> {
  private group = '';
  private readonly chest = new Vector3();
  private hasChest = false;
  private readonly startMid = new Vector3();
  private readonly startAnchor = new Vector3();
  private readonly points = new Map<number, Vector3>();
  private readonly mid = new Vector3();
  private readonly reach = new Vector3();
  private readonly turn = new Quaternion();
  private readonly from = new Vector3();
  private readonly to = new Vector3();

  constructor(
    target: Object3D,
    getOptions: () => HandleOptions<T>,
    private readonly getHead: (out: Vector3) => boolean = () => false,
  ) {
    super(target, getOptions);
    const { onPointerDown, onPointerMove, onPointerUp } = this.handlers;
    this.handlers.onPointerDown = (event) => {
      onPointerDown(event);
      // A press always restarts: a force release clears the pointers unseen.
      this.follow(true);
    };
    this.handlers.onPointerMove = (event) => {
      onPointerMove(event);
      this.follow(false);
    };
    this.handlers.onPointerUp = (event) => {
      onPointerUp(event);
      this.follow(false);
    };
  }

  private follow(restart: boolean): void {
    const group = [...this.inputState.keys()].sort().join(',');
    if (restart || group !== this.group) {
      this.group = group;
      this.begin();
      return;
    }
    if (this.inputState.size === 0) {
      return;
    }
    this.midOfHands(this.mid);
    this.mapReach(this.mid, this.reach).sub(this.mid);
    for (const [id, entry] of this.inputState) {
      const point = this.points.get(id)!;
      entry.pointerWorldPoint = point
        .copy(entry.pointerWorldOrigin)
        .add(this.reach);
    }
  }

  // A hand joined or let go and the handle saved new baselines: start the
  // mapping again from where the held points are now.
  private begin(): void {
    for (const id of [...this.points.keys()]) {
      if (!this.inputState.has(id)) {
        this.points.delete(id);
      }
    }
    if (this.inputState.size === 0) {
      return;
    }
    this.startAnchor.set(0, 0, 0);
    for (const entry of this.inputState.values()) {
      this.startAnchor.add(entry.pointerWorldPoint);
    }
    this.startAnchor.divideScalar(this.inputState.size);
    this.midOfHands(this.startMid);
    this.hasChest = this.getHead(this.chest);
    if (this.hasChest) {
      this.chest.y -= CHEST_BELOW_HEAD;
    }
    for (const [id, entry] of this.inputState) {
      let point = this.points.get(id);
      if (!point) {
        this.points.set(id, (point = new Vector3()));
      }
      point
        .copy(entry.pointerWorldOrigin)
        .sub(this.startMid)
        .add(this.startAnchor);
      entry.pointerWorldPoint = point;
      entry.initialPointerWorldPoint.copy(point);
    }
  }

  private midOfHands(out: Vector3): Vector3 {
    out.set(0, 0, 0);
    for (const entry of this.inputState.values()) {
      out.add(entry.pointerWorldOrigin);
    }
    return out.divideScalar(Math.max(1, this.inputState.size));
  }

  private mapReach(hand: Vector3, out: Vector3): Vector3 {
    const handStart = this.from.copy(this.startMid).sub(this.chest);
    const handNow = this.to.copy(hand).sub(this.chest);
    const handStartDistance = handStart.length();
    const handDistance = handNow.length();
    out.copy(this.startAnchor).sub(this.chest);
    const anchorDistance = out.length();
    if (
      !this.hasChest ||
      handStartDistance < 1e-4 ||
      handDistance < 1e-4 ||
      anchorDistance < 1e-4
    ) {
      return out.copy(hand).sub(this.startMid).add(this.startAnchor);
    }
    const pull =
      Math.max(0, handDistance - REACH_NEAR) /
      Math.max(REACH_MIN_SPAN, handStartDistance - REACH_NEAR);
    const distance = handDistance + (anchorDistance - handStartDistance) * pull;
    this.turn.setFromUnitVectors(
      handStart.divideScalar(handStartDistance),
      handNow.divideScalar(handDistance),
    );
    return out
      .divideScalar(anchorDistance)
      .applyQuaternion(this.turn)
      .multiplyScalar(distance)
      .add(this.chest);
  }
}

/** MovementMode for {@link DistanceGrabbable}. @category Grab */
export const MovementMode = {
  /** Object smoothly moves with the ray cast end point of the grabbing controller. */
  MoveFromTarget: 'MoveFromTarget',
  /** Object smoothly moves toward the input source that's grabbing. */
  MoveTowardsTarget: 'MoveTowardsTarget',
  /** Object moves relative to controller delta movement while maintaining distance. */
  MoveAtSource: 'MoveAtSource',
  /** Object rotates in place without translation or scaling. */
  RotateAtSource: 'RotateAtSource',
};

export class DistanceGrabHandle<T> extends HandleStore<T> {
  private previousPointerOrigin: Vector3 | undefined;
  private isSnapped: boolean = false;
  private returnOriginCaptured = false;
  private returnTargetParent: Object3D | null = null;
  private readonly returnTargetPosition = new Vector3();
  private readonly returnTargetQuaternion = new Quaternion();
  private readonly returnTargetRotation = new Euler();
  private readonly returnTargetScale = new Vector3();
  private static SNAP_THRESHOLD = 0.005;
  private static MOVE_SPEED_SCALE = 100;
  private static _tmp = new Vector3();
  private static _tmpQuat = new Quaternion();
  private static _posHelper = new Vector3();
  private static _quatHelper = new Quaternion();
  private static _offsetPosHelper = new Vector3();
  private static _offsetQuatHelper = new Quaternion();

  constructor(
    readonly target_: Object3D | { current?: Object3D | null },
    readonly sceneRoot_: Object3D,
    public readonly getOptions: () => HandleOptions<T> = () => ({}),
    public readonly movementMode: string,
    public readonly returnToOrigin: boolean,
    public readonly moveSpeedFactor: number = 0.1,
    public readonly targetPosOffset: Vector3 = new Vector3(0, 0, 0),
    public readonly targetQuatOffset: Quaternion = new Quaternion(0, 0, 0, 1),
    public readonly detachOnGrab: boolean,
  ) {
    super(target_, getOptions);

    this.targetQuatOffset.normalize();
  }

  /**
   * Bind the handle and treat pointer cancellation as an interrupted release.
   *
   * Older @pmndrs/handle releases only listen for pointerup. Far-ray
   * suppression correctly emits pointercancel, so bridge that event to the
   * handle's pointer-up path. This releases only the cancelled pointer and is
   * harmless if a newer dependency also handles pointercancel natively.
   */
  override bind(handle: Object3D): () => void {
    const unbind = super.bind(handle);
    const pointerTarget = handle as Object3D<
      PointerEventsMap & Object3DEventMap
    >;
    const onPointerCancel = (event: PmndrsPointerEvent) => {
      if (!this.capturedObjects.has(event.pointerId)) {
        return;
      }
      this.handlers.onPointerUp(event);
    };
    pointerTarget.addEventListener('pointercancel', onPointerCancel);
    return () => {
      pointerTarget.removeEventListener('pointercancel', onPointerCancel);
      unbind();
    };
  }

  update(delta: number) {
    const target = this.getTarget();

    if (this.inputState.size === 0) {
      // No active pointers: the grab was released, cancelled, or
      // force-released. Clear transient snap state so the next grab starts
      // unsnapped. This replaces the constructor's 'pointerup' DOM listener,
      // which was never removed (a listener leak) and also missed
      // forceRelease()/cancel() (which don't fire a DOM pointerup).
      this.isSnapped = false;
    }

    if (
      target == null ||
      this.inputState.size === 0 ||
      (this.latestMoveEvent == null &&
        (this.getOptions().alwaysUpdate ?? false) === false)
    ) {
      if (this.previousPointerOrigin != undefined) {
        this.previousPointerOrigin = undefined;
      }
      return;
    }

    if (this.detachOnGrab && target.parent != this.sceneRoot_) {
      this.sceneRoot_.attach(target);
    }

    if (
      this.movementMode === MovementMode.RotateAtSource ||
      this.movementMode === MovementMode.MoveFromTarget
    ) {
      super.update(delta);
      return;
    }

    const pointerAmount = this.inputState.size;
    target.getWorldPosition(DistanceGrabHandle._posHelper);
    target.getWorldQuaternion(DistanceGrabHandle._quatHelper);
    const position = target.position;
    const quaternion = target.quaternion;
    const rotation = target.rotation;
    const scale = target.scale;

    switch (this.movementMode) {
      case MovementMode.MoveAtSource: {
        const [p1] = this.inputState.values();
        const current = p1.pointerWorldOrigin;
        if (this.previousPointerOrigin != undefined) {
          const originDelta = DistanceGrabHandle._tmp
            .copy(current)
            .sub(this.previousPointerOrigin);
          DistanceGrabHandle._posHelper.add(originDelta);
        } else {
          this.previousPointerOrigin = new Vector3().copy(current);
        }
        // Update stored previous for next frame
        this.previousPointerOrigin!.copy(current);
        break;
      }
      case MovementMode.MoveTowardsTarget: {
        const [p1] = this.inputState.values();
        const pointerOrigin = p1.pointerWorldOrigin;
        const pointerQuaternion = p1.pointerWorldQuaternion;

        // Calculate target position by applying position offset in pointer's local space
        const targetPosition = DistanceGrabHandle._offsetPosHelper
          .copy(this.targetPosOffset)
          .applyQuaternion(pointerQuaternion)
          .add(pointerOrigin);

        // Calculate target rotation by multiplying pointer rotation with rotation offset
        const targetQuaternion = DistanceGrabHandle._offsetQuatHelper
          .copy(pointerQuaternion)
          .multiply(this.targetQuatOffset);

        const distance = targetPosition.distanceTo(
          DistanceGrabHandle._posHelper,
        );
        const rawInterpolationAlpha =
          this.moveSpeedFactor * delta * DistanceGrabHandle.MOVE_SPEED_SCALE;
        // Invalid timing/config input must never poison the target transform.
        // Freeze on NaN; clamp finite values and infinities to the valid lerp range.
        const interpolationAlpha = Number.isNaN(rawInterpolationAlpha)
          ? 0
          : Math.min(1, Math.max(0, rawInterpolationAlpha));

        if (!this.isSnapped && distance > DistanceGrabHandle.SNAP_THRESHOLD) {
          DistanceGrabHandle._posHelper.lerp(
            targetPosition,
            interpolationAlpha,
          );
          DistanceGrabHandle._quatHelper.slerp(
            targetQuaternion,
            interpolationAlpha,
          );
        } else {
          if (!this.isSnapped) {
            this.isSnapped = true;
          }
          DistanceGrabHandle._posHelper.copy(targetPosition);
          DistanceGrabHandle._quatHelper.copy(targetQuaternion);
        }

        break;
      }
    }

    // Convert world space transforms to local space
    if (target.parent) {
      // Get parent's inverse world matrix
      const parentWorldMatrixInverse = target.parent.matrixWorld
        .clone()
        .invert();

      // Transform desired world position to local space
      position
        .copy(DistanceGrabHandle._posHelper)
        .applyMatrix4(parentWorldMatrixInverse);

      // Transform desired world quaternion to local space
      const parentWorldQuaternionInverse = target.parent
        .getWorldQuaternion(DistanceGrabHandle._tmpQuat)
        .invert();
      quaternion
        .copy(DistanceGrabHandle._quatHelper)
        .premultiply(parentWorldQuaternionInverse);
    } else {
      // No parent, world space = local space
      position.copy(DistanceGrabHandle._posHelper);
      quaternion.copy(DistanceGrabHandle._quatHelper);
    }

    // Always apply during drag; if returnToOrigin is true,
    // the override in apply() will snap back on release.
    this.outputState.update(this.latestMoveEvent, {
      pointerAmount,
      position,
      quaternion,
      rotation,
      scale,
      time: delta,
    });
    this.outputState.memo = this.apply(target);
    this.latestMoveEvent = undefined;
  }

  protected apply(target: Object3D): T {
    if (
      this.returnToOrigin &&
      this.inputState.size === 1 &&
      this.outputState.first &&
      !this.returnOriginCaptured
    ) {
      this.returnTargetParent = target.parent;
      this.returnTargetPosition.copy(target.position);
      this.returnTargetQuaternion.copy(target.quaternion);
      this.returnTargetRotation.copy(target.rotation);
      this.returnTargetScale.copy(target.scale);
      this.returnOriginCaptured = true;
    }

    // HandleStore intentionally saves a new manipulation baseline whenever a
    // second pointer joins or one pointer leaves. Return-to-origin needs the
    // transform from the start of the whole gesture, not a handoff baseline.
    if (
      this.returnToOrigin &&
      this.outputState.last &&
      this.returnOriginCaptured
    ) {
      if (this.detachOnGrab && target.parent !== this.returnTargetParent) {
        if (this.returnTargetParent == null) {
          target.removeFromParent();
        } else {
          this.returnTargetParent.add(target);
        }
      }
      target.position.copy(this.returnTargetPosition);
      target.rotation.order = this.returnTargetRotation.order;
      target.quaternion.copy(this.returnTargetQuaternion);
      target.scale.copy(this.returnTargetScale);
      this.returnTargetParent = null;
      this.returnOriginCaptured = false;
      // Do not call super.apply to avoid re-applying the drag transform.
      return undefined as unknown as T;
    }
    return super.apply(target);
  }
}
