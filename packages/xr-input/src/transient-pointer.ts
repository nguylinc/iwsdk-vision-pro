/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import { OneEuroScalar } from './pointer/filtered-eye-gaze.js';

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
const SIDES = ['right', 'left'] as const;
const UP = new Vector3(0, 1, 0);

type Hands = Record<TransientSide, XRInputSource | undefined>;

// OneEuro settings for the pinch position, in metres: steady when the hand
// holds still, following at once when it moves.
const PINCH_MIN_CUTOFF = 1.5;
const PINCH_BETA = 4;
const PINCH_D_CUTOFF = 1;

/** One transient pointer (one pinch) and the side it drives. */
class TransientBinding {
  side: TransientSide | null = null;
  readonly transitions: Array<'start' | 'end'> = [];
  actualActive = false;
  reportedActive = false;
  readonly lastRayMatrix = new Matrix4();
  hasRayPose = false;
  readonly pressPoint = new Vector3();
  hasPressPoint = false;
  /** The gaze ray when the press point was set, before the ray moved to the hand. */
  readonly pressRayMatrix = new Matrix4();
  hasPressRay = false;
  aimReady = false;
  /** Pinched, waiting for this frame's aim point. */
  aiming = false;
  /** The aim point is set: the ray starts at the hand from now on. */
  armed = false;
  /** The held ray's direction: from the hand through the press point. */
  readonly aim = new Quaternion();
  /** The hand's turn now (its wrist, else the pinch's grip), held through lost frames. */
  readonly handTurn = new Quaternion();
  hasHandTurn = false;
  /** Where the hand's turn was read from, so the press and now compare alike. */
  handTurnFrom: 'wrist' | 'grip' | null = null;
  /** The hand's turn when the aim was set: the held ray turns as the hand has since. */
  readonly handTurnAtAim = new Quaternion();
  hasHandTurnAtAim = false;
  /**
   * Where the fingers pinch (the source's grip space), smoothed, and held at
   * its last value through frames the headset has no pose for.
   */
  readonly pinch = new Vector3();
  hasPinch = false;
  private readonly filters = [
    new OneEuroScalar(),
    new OneEuroScalar(),
    new OneEuroScalar(),
  ];
  private lastPinchTime = 0;

  constructor(readonly source: XRInputSource) {}

  /** Takes this frame's pinch position, if the headset gave one. */
  samplePinch(position: DOMPointReadOnly | undefined, now: number): void {
    if (!position) {
      return;
    }
    const dt = this.hasPinch ? (now - this.lastPinchTime) / 1000 : 0;
    this.lastPinchTime = now;
    const values = [position.x, position.y, position.z].map((v, i) =>
      this.filters[i].filter(
        v,
        dt,
        PINCH_MIN_CUTOFF,
        PINCH_BETA,
        PINCH_D_CUTOFF,
      ),
    );
    this.pinch.set(values[0], values[1], values[2]);
    this.hasPinch = true;
  }

  /** Nothing left to deliver: no queued edge and not held. */
  get settled(): boolean {
    return !this.reportedActive && this.transitions.length === 0;
  }
}

const aimMatrix = new Matrix4();
const handDelta = new Quaternion();
const pressTurn = new Quaternion();
const pressScale = new Vector3();

/**
 * Routes `transient-pointer` input sources (visionOS's gaze and pinch, one per
 * pinching hand, each existing only while pinched) into the hands' pointers.
 * Each pinch is bound to a side: its handedness when the browser gives one,
 * else the free hand nearest its grip or, with no grip, whose thumb and index
 * are closest; else the free side, right first. While bound, that side's ray
 * space takes the pinch's target ray and its select edges come from the
 * pinch's select events, so the ray and grab pointers press, drag and release
 * with it, and two pinches at once drive both sides (a two-hand grab).
 *
 * A binding outlives its source by the frames its queued edges need: the
 * source is removed in the same frame its selectend fires, and the release
 * keeps the last ray pose so a click lands where it pressed.
 */
export class TransientPointerBridge {
  /** A transient-pointer was seen in this session. */
  seen = false;

  private bindings: TransientBinding[] = [];

  reset(): void {
    this.bindings = [];
    this.seen = false;
  }

  /** Whether a pinch drives this side now. */
  isBound(side: TransientSide): boolean {
    return !!this.bindingFor(side);
  }

  /**
   * Whether a side's pinch has begun and waits for its aim point: the gaze
   * ray's hit this frame, which the caller passes to setPressPoint.
   */
  needsPressPoint(side: TransientSide): boolean {
    return !!this.bindingFor(side)?.aiming;
  }

  /**
   * Where a side's pinch is aimed (the gaze ray's hit on the frame before it
   * presses, in the player's space, as the ray spaces are), or null for none. From the next frame that side's ray starts at
   * the hand and aims through it, and only then does the press go down, so
   * what it grabs sees one continuous ray from the hand.
   */
  setPressPoint(side: TransientSide, point: Vector3 | null): void {
    const binding = this.bindingFor(side);
    if (!binding) {
      return;
    }
    binding.hasPressPoint = !!point;
    if (point) {
      binding.pressPoint.copy(point);
    }
    binding.hasPressRay = binding.hasRayPose;
    binding.pressRayMatrix.copy(binding.lastRayMatrix);
    binding.aimReady = false;
    binding.aiming = false;
    binding.armed = true;
  }

  /**
   * A side's pinch as it was pressed: whether its gaze ray hit something the
   * pointers act on, and that gaze ray (in the reference space, before the ray
   * moved to the hand). Null until the side's pinch has its press point.
   */
  readPress(
    side: TransientSide,
    origin: Vector3,
    direction: Vector3,
  ): { onTarget: boolean } | null {
    const binding = this.bindingFor(side);
    if (!binding?.armed || !binding.hasPressRay) {
      return null;
    }
    binding.pressRayMatrix.decompose(origin, pressTurn, pressScale);
    direction.set(0, 0, -1).applyQuaternion(pressTurn);
    return { onTarget: binding.hasPressPoint };
  }

  /** Records a select edge; true when the event was a transient pointer's. */
  onSelectEvent(event: XRInputSourceEvent, active: boolean): boolean {
    const source = event.inputSource;
    if (source.targetRayMode !== 'transient-pointer') {
      return false;
    }
    this.seen = true;
    let binding = this.bindings.find((b) => b.source === source);
    if (!binding) {
      binding = new TransientBinding(source);
      this.bindings.push(binding);
    }
    if (binding.actualActive !== active) {
      binding.actualActive = active;
      binding.transitions.push(active ? 'start' : 'end');
    }
    return true;
  }

  /**
   * Finds this frame's transient sources, binds new ones to free sides and
   * writes each one's target ray into its side's ray space (and grip space
   * when the side has no source of its own).
   */
  update(
    session: XRSession,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    raySpaces: Record<TransientSide, Group>,
    gripSpaces: Record<TransientSide, Group>,
    hands: Hands,
  ): void {
    const live = new Set<XRInputSource>();
    for (const source of session.inputSources) {
      if (source.targetRayMode !== 'transient-pointer') {
        continue;
      }
      live.add(source);
      this.seen = true;
      if (!this.bindings.some((b) => b.source === source)) {
        this.bindings.push(new TransientBinding(source));
      }
    }

    // A pinch whose source has gone and whose edges are delivered is done;
    // one never bound (a third pinch, no side free) is dropped once gone.
    this.bindings = this.bindings.filter(
      (b) => live.has(b.source) || (b.side !== null && !b.settled),
    );

    for (const binding of this.bindings) {
      if (!binding.side) {
        binding.side = this.pickSide(binding.source, frame, refSpace, hands);
      }
      if (!binding.side) {
        continue;
      }
      if (live.has(binding.source)) {
        const pose = frame.getPose(binding.source.targetRaySpace, refSpace);
        if (pose) {
          binding.lastRayMatrix.fromArray(pose.transform.matrix);
          binding.hasRayPose = true;
        }
        const gripSpace = binding.source.gripSpace;
        binding.samplePinch(
          gripSpace
            ? frame.getPose(gripSpace, refSpace)?.transform.position
            : undefined,
          performance.now(),
        );
        this.sampleHandTurn(binding, frame, refSpace, hands[binding.side]);
      }
      if (binding.hasRayPose) {
        this.writeRay(binding, binding.side, raySpaces, gripSpaces, hands);
      }
    }
  }

  /** This frame's select edges for a side, or null when the side isn't bound. */
  readSelect(side: TransientSide): TransientSelectState | null {
    const binding = this.bindingFor(side);
    if (!binding) {
      return null;
    }
    // A pinch's press waits a frame: this frame its gaze ray finds what it
    // aims at (setPressPoint), the next its ray starts at the hand and the
    // press goes down. Pressing on the gaze ray, then moving the ray to the
    // hand, jumped a held object by the eye-to-hand offset on every grab.
    if (binding.transitions[0] === 'start' && !binding.armed) {
      binding.aiming = true;
      return { start: false, end: false, active: binding.reportedActive };
    }
    // One edge per frame, as the hand bridge does, so a quick pinch still
    // makes a down frame followed by an up frame.
    const transition = binding.transitions.shift();
    if (transition === 'start') {
      binding.reportedActive = true;
    } else if (transition === 'end') {
      binding.reportedActive = false;
    }
    return {
      start: transition === 'start',
      end: transition === 'end',
      active: binding.reportedActive,
    };
  }

  private bindingFor(side: TransientSide): TransientBinding | undefined {
    return this.bindings.find((b) => b.side === side);
  }

  private writeRay(
    binding: TransientBinding,
    side: TransientSide,
    raySpaces: Record<TransientSide, Group>,
    gripSpaces: Record<TransientSide, Group>,
    hands: Hands,
  ): void {
    const ray = raySpaces[side];
    ray.matrix.copy(binding.lastRayMatrix);
    ray.matrix.decompose(ray.position, ray.quaternion, ray.scale);
    if (binding.armed && (binding.hasPinch || hands[side])) {
      // Once pressed, the ray starts at the pinching fingers and keeps the
      // direction from them through where the press landed: a distance grab
      // pulls to the hand, a click releases on what it pressed, and a held
      // object moves as far as the hand does. visionOS turns its pinch ray
      // two to three times as far as the hand moves (measured on the
      // headset), which swung a held object a metre per pinch. The pinch's
      // own grip space, smoothed and held through lost frames, stays steady
      // where the tracked hand's wrist jumps as it leaves the cameras' view.
      const grip = binding.hasPinch ? binding.pinch : gripSpaces[side].position;
      if (binding.hasPressPoint && !binding.aimReady) {
        aimMatrix.lookAt(grip, binding.pressPoint, UP);
        binding.aim.setFromRotationMatrix(aimMatrix);
        binding.aimReady = true;
        binding.hasHandTurnAtAim = binding.hasHandTurn;
        binding.handTurnAtAim.copy(binding.handTurn);
      }
      if (binding.aimReady) {
        // The held ray turns as the hand has turned since the press, so a held
        // object turns with the wrist (visionOS's own ray turns two to three
        // times as far, so it isn't used).
        ray.quaternion.copy(binding.aim);
        if (binding.hasHandTurnAtAim && binding.hasHandTurn) {
          handDelta
            .copy(binding.handTurnAtAim)
            .invert()
            .premultiply(binding.handTurn);
          ray.quaternion.premultiply(handDelta);
        }
      }
      ray.position.copy(grip);
      ray.matrix.compose(ray.position, ray.quaternion, ray.scale);
    }
    if (!hands[side]) {
      const grip = gripSpaces[side];
      grip.matrix.copy(binding.lastRayMatrix);
      grip.matrix.decompose(grip.position, grip.quaternion, grip.scale);
    }
  }

  private sampleHandTurn(
    binding: TransientBinding,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    hand: XRInputSource | undefined,
  ): void {
    const wrist = hand?.hand?.get('wrist');
    const wristTurn = wrist
      ? frame.getJointPose?.(wrist, refSpace)?.transform.orientation
      : undefined;
    const gripSpace = binding.source.gripSpace;
    const gripTurn =
      !wristTurn && gripSpace
        ? frame.getPose(gripSpace, refSpace)?.transform.orientation
        : undefined;
    const turn = wristTurn ?? gripTurn;
    const from = wristTurn ? 'wrist' : gripTurn ? 'grip' : null;
    if (!turn || !from) {
      return;
    }
    // A change of source mid-pinch would read as a turn: keep the first.
    if (binding.handTurnFrom && binding.handTurnFrom !== from) {
      return;
    }
    binding.handTurnFrom = from;
    binding.handTurn.set(turn.x, turn.y, turn.z, turn.w).normalize();
    binding.hasHandTurn = true;
  }

  private pickSide(
    source: XRInputSource,
    frame: XRFrame,
    refSpace: XRReferenceSpace,
    hands: Hands,
  ): TransientSide | null {
    const free = SIDES.filter((side) => !this.isBound(side));
    if (free.length === 0) {
      return null;
    }
    const handedness = source.handedness;
    if (handedness === 'left' || handedness === 'right') {
      return free.includes(handedness) ? handedness : null;
    }
    const gripPose = source.gripSpace
      ? frame.getPose(source.gripSpace, refSpace)
      : undefined;
    let best = free[0];
    let bestScore = Number.POSITIVE_INFINITY;
    for (const side of free) {
      const score = gripPose
        ? distanceToPinch(frame, refSpace, hands[side], gripPose)
        : pinchGap(frame, refSpace, hands[side]);
      if (score < bestScore) {
        bestScore = score;
        best = side;
      }
    }
    return best;
  }
}

function pinchJoints(
  frame: XRFrame,
  refSpace: XRReferenceSpace,
  source: XRInputSource | undefined,
): [DOMPointReadOnly, DOMPointReadOnly] | null {
  const hand = source?.hand;
  const getJointPose = frame.getJointPose?.bind(frame);
  if (!hand || !getJointPose) {
    return null;
  }
  const [a, b] = PINCH_JOINTS.map((name) => {
    const joint = hand.get(name);
    return joint ? getJointPose(joint, refSpace) : undefined;
  });
  return a && b ? [a.transform.position, b.transform.position] : null;
}

function pinchGap(
  frame: XRFrame,
  refSpace: XRReferenceSpace,
  source: XRInputSource | undefined,
): number {
  const joints = pinchJoints(frame, refSpace, source);
  if (!joints) {
    return Number.POSITIVE_INFINITY;
  }
  const [a, b] = joints;
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function distanceToPinch(
  frame: XRFrame,
  refSpace: XRReferenceSpace,
  source: XRInputSource | undefined,
  gripPose: XRPose,
): number {
  const joints = pinchJoints(frame, refSpace, source);
  if (!joints) {
    return Number.POSITIVE_INFINITY;
  }
  const [a, b] = joints;
  const p = gripPose.transform.position;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const mz = (a.z + b.z) / 2;
  return Math.hypot(p.x - mx, p.y - my, p.z - mz);
}
