/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { Euler, Group, Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import {
  isNonSelectingHand,
  TransientPointerBridge,
} from '../src/transient-pointer.js';

const refSpace = {} as XRReferenceSpace;

function hand(
  handedness: 'left' | 'right',
  gap: number,
  profiles = ['generic-hand'],
) {
  const joints = new Map<string, { gap: number; name: string }>([
    ['thumb-tip', { gap, name: 'thumb-tip' }],
    ['index-finger-tip', { gap, name: 'index-finger-tip' }],
  ]);
  return {
    handedness,
    targetRayMode: 'tracked-pointer',
    profiles,
    hand: joints,
  } as unknown as XRInputSource;
}

function transient(position: [number, number, number]) {
  return {
    handedness: 'none',
    targetRayMode: 'transient-pointer',
    profiles: ['generic-button'],
    targetRaySpace: { position },
  } as unknown as XRInputSource;
}

function frame() {
  return {
    getPose: (space: { position: [number, number, number] }) => ({
      transform: {
        matrix: new Matrix4().makeTranslation(...space.position).toArray(),
      },
    }),
    getJointPose: (joint: { gap: number; name: string }) => ({
      transform: {
        position: {
          x: joint.name === 'thumb-tip' ? 0 : joint.gap,
          y: 0,
          z: 0,
        },
      },
    }),
  } as unknown as XRFrame;
}

function spaces() {
  return { left: new Group(), right: new Group() };
}

function event(source: XRInputSource) {
  return { inputSource: source } as XRInputSourceEvent;
}

describe('TransientPointerBridge', () => {
  it('binds the pinch to the hand whose fingers touch and aims with its ray', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: hand('left', 0.001), right: hand('right', 0.08) };
    const source = transient([0, 1.6, 0]);
    const rays = spaces();
    const session = {
      inputSources: [hands.left, hands.right, source],
    } as unknown as XRSession;

    bridge.update(session, frame(), refSpace, rays, spaces(), hands);
    expect(bridge.isBound('left')).toBe(true);
    expect(bridge.isBound('right')).toBe(false);
    expect(rays.left.position).toEqual(new Vector3(0, 1.6, 0));
    expect(rays.right.position).toEqual(new Vector3());
    expect(bridge.readSelect('right')).toBeNull();
  });

  it('delivers one edge per frame and keeps the last ray until the release', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: hand('right', 0.001) };
    const source = transient([1, 1, 1]);
    const rays = spaces();
    const grips = spaces();
    const live = {
      inputSources: [hands.right, source],
    } as unknown as XRSession;
    const gone = { inputSources: [hands.right] } as unknown as XRSession;

    bridge.update(live, frame(), refSpace, rays, grips, hands);
    expect(bridge.onSelectEvent(event(source), true)).toBe(true);
    // The first frame only aims: the gaze ray, from the eyes, finds the target.
    expect(bridge.readSelect('right')).toEqual({
      start: false,
      end: false,
      active: false,
    });
    expect(rays.right.position).toEqual(new Vector3(1, 1, 1));
    expect(bridge.needsPressPoint('right')).toBe(true);
    bridge.setPressPoint('right', null);

    // The press goes down only once the ray starts at the hand.
    grips.right.position.set(0.2, 1.2, -0.3);
    bridge.update(live, frame(), refSpace, rays, grips, hands);
    expect(rays.right.position).toEqual(new Vector3(0.2, 1.2, -0.3));
    expect(bridge.readSelect('right')).toEqual({
      start: true,
      end: false,
      active: true,
    });

    // A quick release: selectend and the source's removal in the same frame.
    bridge.onSelectEvent(event(source), false);
    rays.right.position.set(9, 9, 9);
    bridge.update(gone, frame(), refSpace, rays, grips, hands);
    expect(bridge.isBound('right')).toBe(true);
    expect(rays.right.position).toEqual(new Vector3(0.2, 1.2, -0.3));
    expect(bridge.readSelect('right')).toEqual({
      start: false,
      end: true,
      active: false,
    });

    bridge.update(gone, frame(), refSpace, rays, grips, hands);
    expect(bridge.isBound('right')).toBe(false);
  });

  it('keeps the gaze ray of the press after the ray moves to the hand', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: hand('right', 0.001) };
    const source = transient([0, 1.2, 0]);
    const rays = spaces();
    const grips = spaces();
    const session = {
      inputSources: [hands.right, source],
    } as unknown as XRSession;
    const origin = new Vector3();
    const direction = new Vector3();

    bridge.update(session, frame(), refSpace, rays, grips, hands);
    bridge.onSelectEvent(event(source), true);
    bridge.readSelect('right');
    expect(bridge.readPress('right', origin, direction)).toBeNull();
    bridge.setPressPoint('right', null);

    grips.right.position.set(0.2, 1.0, -0.3);
    bridge.update(session, frame(), refSpace, rays, grips, hands);
    expect(rays.right.position).toEqual(new Vector3(0.2, 1.0, -0.3));
    expect(bridge.readPress('right', origin, direction)).toEqual({
      onTarget: false,
    });
    expect(origin).toEqual(new Vector3(0, 1.2, 0));
    expect(direction.distanceTo(new Vector3(0, 0, -1))).toBeLessThan(1e-9);

    bridge.setPressPoint('right', new Vector3(0, 1, -2));
    expect(bridge.readPress('right', origin, direction)).toEqual({
      onTarget: true,
    });
  });

  it('drives both sides with two pinches at once, for a two-hand grab', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: hand('left', 0.08), right: hand('right', 0.001) };
    const first = transient([0.3, 1.5, 0]);
    const second = transient([-0.3, 1.5, 0]);
    const rays = spaces();
    const grips = spaces();

    bridge.update(
      {
        inputSources: [hands.left, hands.right, first],
      } as unknown as XRSession,
      frame(),
      refSpace,
      rays,
      grips,
      hands,
    );
    bridge.onSelectEvent(event(first), true);
    bridge.readSelect('right');
    bridge.setPressPoint('right', null);
    expect(bridge.readSelect('right')?.start).toBe(true);

    // The second pinch takes the side left free, whatever its fingers say.
    bridge.onSelectEvent(event(second), true);
    bridge.update(
      {
        inputSources: [hands.left, hands.right, first, second],
      } as unknown as XRSession,
      frame(),
      refSpace,
      rays,
      grips,
      hands,
    );
    expect(bridge.readSelect('left')?.start).toBe(false);
    bridge.setPressPoint('left', null);
    expect(bridge.readSelect('left')).toEqual({
      start: true,
      end: false,
      active: true,
    });
    expect(bridge.readSelect('right')).toEqual({
      start: false,
      end: false,
      active: true,
    });

    // Releasing one keeps the other held.
    bridge.onSelectEvent(event(second), false);
    bridge.update(
      {
        inputSources: [hands.left, hands.right, first],
      } as unknown as XRSession,
      frame(),
      refSpace,
      rays,
      grips,
      hands,
    );
    expect(bridge.readSelect('left')?.end).toBe(true);
    expect(bridge.readSelect('right')?.active).toBe(true);
    bridge.update(
      {
        inputSources: [hands.left, hands.right, first],
      } as unknown as XRSession,
      frame(),
      refSpace,
      rays,
      grips,
      hands,
    );
    expect(bridge.isBound('left')).toBe(false);
    expect(bridge.isBound('right')).toBe(true);
  });

  it('uses the handedness a browser gives a pinch', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: hand('left', 0.08), right: hand('right', 0.001) };
    const source = {
      ...(transient([0, 1.5, 0]) as object),
      handedness: 'left',
    } as unknown as XRInputSource;
    bridge.update(
      { inputSources: [source] } as unknown as XRSession,
      frame(),
      refSpace,
      spaces(),
      spaces(),
      hands,
    );
    expect(bridge.isBound('left')).toBe(true);
  });

  it('aims from the hand through where the press landed', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: hand('right', 0.001) };
    const source = transient([0, 1.6, 0]);
    const rays = spaces();
    const grips = spaces();
    const live = {
      inputSources: [hands.right, source],
    } as unknown as XRSession;

    bridge.update(live, frame(), refSpace, rays, grips, hands);
    bridge.onSelectEvent(event(source), true);
    bridge.readSelect('right');
    const pressed = new Vector3(0, 1.8, -2.4);
    bridge.setPressPoint('right', pressed);

    grips.right.position.set(0.3, 1.2, -0.35);
    bridge.update(live, frame(), refSpace, rays, grips, hands);
    const forward = new Vector3(0, 0, -1).applyQuaternion(
      rays.right.quaternion,
    );
    const toPress = pressed.clone().sub(rays.right.position).normalize();
    expect(rays.right.position).toEqual(new Vector3(0.3, 1.2, -0.35));
    expect(forward.angleTo(toPress)).toBeLessThan(1e-6);
  });

  it('keeps the held ray from turning when the pinch ray turns, so a held object only moves with the hand', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: hand('right', 0.001) };
    const source = transient([0, 1.6, 0]);
    const rays = spaces();
    const grips = spaces();
    const live = {
      inputSources: [hands.right, source],
    } as unknown as XRSession;
    let yaw = 0;
    const turning = {
      ...(frame() as object),
      getPose: () => ({
        transform: {
          matrix: new Matrix4()
            .makeRotationY(yaw)
            .setPosition(0, 1.6, 0)
            .toArray(),
        },
      }),
    } as unknown as XRFrame;

    bridge.update(live, turning, refSpace, rays, grips, hands);
    bridge.onSelectEvent(event(source), true);
    bridge.readSelect('right');
    const pressed = new Vector3(0, 1.8, -2.4);
    bridge.setPressPoint('right', pressed);
    grips.right.position.set(0.3, 1.2, -0.35);
    bridge.update(live, turning, refSpace, rays, grips, hands);
    const before = rays.right.quaternion.clone();

    // visionOS turns its pinch ray about 35 degrees for a 12 cm hand move.
    yaw = 0.6;
    grips.right.position.set(0.42, 1.2, -0.35);
    bridge.update(live, turning, refSpace, rays, grips, hands);
    expect(rays.right.quaternion.angleTo(before)).toBeLessThan(1e-6);
    expect(rays.right.position).toEqual(new Vector3(0.42, 1.2, -0.35));
  });

  it('turns the held ray as the wrist turns, so a held object turns with the hand', () => {
    const bridge = new TransientPointerBridge();
    const right = hand('right', 0.001);
    const wrist = { gap: 0, name: 'wrist' };
    (right.hand as unknown as Map<string, object>).set('wrist', wrist);
    const hands = { left: undefined, right };
    const source = transient([0, 1.6, 0]);
    const rays = spaces();
    const grips = spaces();
    const live = {
      inputSources: [right, source],
    } as unknown as XRSession;
    const wristTurn = new Quaternion().setFromEuler(new Euler(0.2, 0.1, 0));
    const base = frame();
    const tracking = {
      ...(base as object),
      getJointPose: (joint: { gap: number; name: string }, space: never) =>
        joint === wrist
          ? {
              transform: {
                position: { x: 0.3, y: 1.1, z: -0.3 },
                orientation: {
                  x: wristTurn.x,
                  y: wristTurn.y,
                  z: wristTurn.z,
                  w: wristTurn.w,
                },
              },
            }
          : base.getJointPose!(joint as never, space),
    } as unknown as XRFrame;

    bridge.update(live, tracking, refSpace, rays, grips, hands);
    bridge.onSelectEvent(event(source), true);
    bridge.readSelect('right');
    bridge.setPressPoint('right', new Vector3(0, 1.8, -2.4));
    grips.right.position.set(0.3, 1.2, -0.35);
    bridge.update(live, tracking, refSpace, rays, grips, hands);
    const before = rays.right.quaternion.clone();

    // A quarter turn of the wrist about the arm turns the ray as much.
    const twist = new Quaternion().setFromAxisAngle(
      new Vector3(0, 0, -1),
      Math.PI / 2,
    );
    wristTurn.premultiply(twist);
    bridge.update(live, tracking, refSpace, rays, grips, hands);
    const expected = before.clone().premultiply(twist);
    expect(rays.right.quaternion.angleTo(expected)).toBeLessThan(1e-6);
    expect(rays.right.quaternion.angleTo(before)).toBeCloseTo(Math.PI / 2, 6);
  });

  it('starts the held ray at the pinch, and holds it when the headset loses the pinch', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: hand('right', 0.001) };
    const gripSpace = {
      position: [0.2, 1.0, -0.3] as [number, number, number],
    };
    const source = {
      ...(transient([0, 1.6, 0]) as object),
      gripSpace,
    } as unknown as XRInputSource;
    const rays = spaces();
    const grips = spaces();
    const live = {
      inputSources: [hands.right, source],
    } as unknown as XRSession;
    let lost = false;
    const base = frame();
    const tracking = {
      ...(base as object),
      getPose: (space: { position: [number, number, number] }) => {
        if (lost && space === gripSpace) {
          return undefined;
        }
        const [x, y, z] = space.position;
        return {
          transform: {
            matrix: new Matrix4().makeTranslation(x, y, z).toArray(),
            position: { x, y, z },
          },
        };
      },
    } as unknown as XRFrame;

    bridge.update(live, tracking, refSpace, rays, grips, hands);
    bridge.onSelectEvent(event(source), true);
    bridge.readSelect('right');
    bridge.setPressPoint('right', new Vector3(0, 1.0, -2));
    // The wrist's grip space is elsewhere: the ray starts at the pinch.
    grips.right.position.set(0.3, 0.8, -0.1);
    bridge.update(live, tracking, refSpace, rays, grips, hands);
    expect(
      rays.right.position.distanceTo(new Vector3(0.2, 1.0, -0.3)),
    ).toBeLessThan(1e-6);

    lost = true;
    bridge.update(live, tracking, refSpace, rays, grips, hands);
    expect(
      rays.right.position.distanceTo(new Vector3(0.2, 1.0, -0.3)),
    ).toBeLessThan(1e-6);
  });

  it('falls back to the right side and moves its grip when no hand is tracked', () => {
    const bridge = new TransientPointerBridge();
    const hands = { left: undefined, right: undefined };
    const grips = spaces();
    const session = {
      inputSources: [transient([0, 2, -1])],
    } as unknown as XRSession;

    bridge.update(session, frame(), refSpace, spaces(), grips, hands);
    expect(bridge.isBound('right')).toBe(true);
    expect(grips.right.position).toEqual(new Vector3(0, 2, -1));
  });

  it("leaves other sources' select events to the hands", () => {
    const bridge = new TransientPointerBridge();
    expect(bridge.onSelectEvent(event(hand('right', 0)), true)).toBe(false);
    expect(bridge.seen).toBe(false);
  });
});

describe('isNonSelectingHand', () => {
  it("is true only for visionOS's bare generic-hand", () => {
    expect(isNonSelectingHand(hand('left', 0))).toBe(true);
    expect(
      isNonSelectingHand(
        hand('left', 0, ['oculus-hand', 'generic-hand', 'generic-hand-select']),
      ),
    ).toBe(false);
    expect(isNonSelectingHand(transient([0, 0, 0]))).toBe(false);
    expect(isNonSelectingHand(undefined)).toBe(false);
  });
});
