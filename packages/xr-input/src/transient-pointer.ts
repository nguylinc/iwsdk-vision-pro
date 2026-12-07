/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Group, Matrix4, Quaternion, Vector3 } from 'three';

export type TransientSide = 'left' | 'right';

export interface TransientSelectState {
  start: boolean;
  end: boolean;
  active: boolean;
}

/**
 * A hand that can't select by itself: a `generic-hand` with no
 * `generic-hand-select` or vendor profile, as visionOS gives. Its pinch comes
 * as a separate transient-pointer instead.
 */
export function isNonSelectingHand(source: XRInputSource | undefined): boolean {
  const profiles = source?.profiles ?? [];
  return (
    !!source?.hand &&
    profiles.length > 0 &&
    profiles.every((profile) => profile === 'generic-hand')
  );
}

const PINCH_JOINTS = ['thumb-tip', 'index-finger-tip'] as const;
const UP = new Vector3(0, 1, 0);

/**
 * Routes a `transient-pointer` input source (visionOS's gaze and pinch, which
 * exists only while pinched and has no handedness) into one hand's pointers:
 * the side whose thumb and index are closest together, else the right. While
 * bound, that side's ray space takes the transient source's target ray and its
 * select edges come from the transient source's select events, so the hand's
 * ray and grab pointers press, drag and release with the gaze-and-pinch.
 *
 * The binding outlives the source by the frames its queued edges need: the
 * source is removed in the same frame its selectend fires, and the release
 * keeps the last ray pose so a click lands where it pressed.
 */
export class TransientPointerBridge {
  source: XRInputSource | undefined;
  side: TransientSide | null = null;
  /** A transient-pointer was seen in this session. */
  seen = false;

  private readonly transitions: Array<'start' | 'end'> = [];
  private actualActive = false;
  private reportedActive = false;
  private readonly lastRayMatrix = new Matrix4();
  private hasRayPose = false;
  private readonly pressPoint = new Vector3();
  private hasPressPoint = false;
  private aimReady = false;
  private readonly aimOffset = new Quaternion();
  private readonly aimMatrix = new Matrix4();
  private readonly aimQuaternion = new Quaternion();

  reset(): void {
    this.source = undefined;
    this.side = null;
    this.seen = false;
    this.transitions.length = 0;
    this.actualActive = false;
    this.reportedActive = false;
    this.hasRayPose = false;
    this.clearPress();
  }

  /**
   * Where the press landed (the ray's hit on the frame it pressed), or null
   * for none. From the next frame the ray aims from the hand through it.
   */
  setPressPoint(point: Vector3 | null): void {
    this.hasPressPoint = !!point;
    if (point) {
      this.pressPoint.copy(point);
    }
    this.aimReady = false;
  }

  private clearPress(): void {
    this.hasPressPoint = false;
    this.aimReady = false;
  }

  /** Records a select edge; true when the event was a transient pointer's. */
  onSelectEvent(event: XRInputSourceEvent, active: boolean): boolean {
    if (event.inputSource.targetRayMode !== 'transient-pointer') {
      return false;
    }
    this.seen = true;
    if (this.actualActive === active) {
      return true;
    }
    this.actualActive = active;
    this.transitions.push(active ? 'start' : 'end');
    return true;
  }

  /**
   * Finds this frame's transient source, binds it to a side and writes its
   * target ray into that side's ray space (and grip space when the side has
   * no source of its own).
   */
  update(
    session: XRSession,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    raySpaces: Record<TransientSide, Group>,
    gripSpaces: Record<TransientSide, Group>,
    hands: Record<TransientSide, XRInputSource | undefined>,
  ): void {
    let source: XRInputSource | undefined;
    for (const candidate of session.inputSources) {
      if (candidate.targetRayMode === 'transient-pointer') {
        source = candidate;
        break;
      }
    }

    if (source && source !== this.source) {
      this.seen = true;
      this.side = this.pickSide(frame, refSpace, hands);
      this.hasRayPose = false;
      this.clearPress();
    }
    this.source = source;

    if (!source && !this.reportedActive && this.transitions.length === 0) {
      this.side = null;
      this.hasRayPose = false;
      this.actualActive = false;
      this.clearPress();
      return;
    }
    if (!this.side) {
      return;
    }

    if (source) {
      const pose = frame.getPose(source.targetRaySpace, refSpace);
      if (pose) {
        this.lastRayMatrix.fromArray(pose.transform.matrix);
        this.hasRayPose = true;
      }
    }
    if (this.hasRayPose) {
      const ray = raySpaces[this.side];
      ray.matrix.copy(this.lastRayMatrix);
      ray.matrix.decompose(ray.position, ray.quaternion, ray.scale);
      if (this.reportedActive && hands[this.side]) {
        // Once pressed, the ray starts at the pinching hand and aims through
        // where the press landed, turning as the pinch turns, as IWSDK's gaze
        // pointer does on commit: a distance grab pulls to the hand, not the
        // eyes, and a click releases on what it pressed.
        const grip = gripSpaces[this.side].position;
        if (this.hasPressPoint && !this.aimReady) {
          this.aimMatrix.lookAt(grip, this.pressPoint, UP);
          this.aimQuaternion.setFromRotationMatrix(this.aimMatrix);
          this.aimOffset
            .copy(ray.quaternion)
            .invert()
            .multiply(this.aimQuaternion);
          this.aimReady = true;
        }
        if (this.aimReady) {
          ray.quaternion.multiply(this.aimOffset);
        }
        ray.position.copy(grip);
        ray.matrix.compose(ray.position, ray.quaternion, ray.scale);
      }
      if (!hands[this.side]) {
        const grip = gripSpaces[this.side];
        grip.matrix.copy(this.lastRayMatrix);
        grip.matrix.decompose(grip.position, grip.quaternion, grip.scale);
      }
    }
  }

  /** This frame's select edges for a side, or null when the side isn't bound. */
  readSelect(side: TransientSide): TransientSelectState | null {
    if (this.side !== side) {
      return null;
    }
    // One edge per frame, as the hand bridge does, so a quick pinch still
    // makes a down frame followed by an up frame.
    const transition = this.transitions.shift();
    if (transition === 'start') {
      this.reportedActive = true;
    } else if (transition === 'end') {
      this.reportedActive = false;
    }
    return {
      start: transition === 'start',
      end: transition === 'end',
      active: this.reportedActive,
    };
  }

  private pickSide(
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    hands: Record<TransientSide, XRInputSource | undefined>,
  ): TransientSide {
    let best: TransientSide = 'right';
    let bestGap = Number.POSITIVE_INFINITY;
    for (const side of ['right', 'left'] as const) {
      const gap = pinchGap(frame, refSpace, hands[side]);
      if (gap < bestGap) {
        bestGap = gap;
        best = side;
      }
    }
    return best;
  }
}

function pinchGap(
  frame: XRFrame,
  refSpace: XRReferenceSpace,
  source: XRInputSource | undefined,
): number {
  const hand = source?.hand;
  const getJointPose = frame.getJointPose?.bind(frame);
  if (!hand || !getJointPose) {
    return Number.POSITIVE_INFINITY;
  }
  const [a, b] = PINCH_JOINTS.map((name) => {
    const joint = hand.get(name);
    return joint ? getJointPose(joint, refSpace) : undefined;
  });
  if (!a || !b) {
    return Number.POSITIVE_INFINITY;
  }
  const pa = a.transform.position;
  const pb = b.transform.position;
  return Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
}
