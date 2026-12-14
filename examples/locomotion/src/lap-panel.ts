/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  createSystem,
  LocomotionSystem,
  UIKitMLAsset,
  Vector3,
  VisibilityState,
} from '@iwsdk/core';

/** From the eyes to the panel: straight ahead of the seat and low enough to stay clear of the settings above it. */
const LAP_DROP = 0.5;
const LAP_REACH = 0.42;
/** About 0.4 m wide, its buttons 14 cm. */
const LAP_SCALE = 0.12;
/** A seated player's eyes as measured on the Vision Pro, until the headset gives its own. */
const SEATED_EYES = new Vector3(0, 1.1, 0);

/**
 * In XR the welcome panel sits over the player's lap and moves and turns with them. It is placed from where the eyes
 * really are, once each time the player enters and again when they recenter (the Digital Crown). Straight ahead is the
 * session's own: visionOS points it where the player faced on entering, and one frame's head could be a glance aside.
 */
export class LapPanelSystem extends createSystem({}) {
  panel?: UIKitMLAsset;
  private seated = true;

  init() {
    const start = this.player.quaternion.clone();
    let immersive = false;
    this.cleanupFuncs.push(
      this.world.visibilityState.subscribe((state) => {
        const now = state !== VisibilityState.NonImmersive;
        if (now === immersive) return;
        immersive = now;
        if (now) {
          this.place(SEATED_EYES);
          this.seated = false;
        } else {
          // Back to the start, so the next entry isn't wherever this one ended.
          const locomotion = this.world.getSystem(LocomotionSystem)!;
          this.player.quaternion.copy(start);
          locomotion.setPlayerPosition(
            new Vector3().fromArray(
              locomotion.config.initialPlayerPosition.value as number[],
            ),
          );
        }
      }),
    );
  }

  update() {
    if (this.seated) return;
    const xr = this.renderer.xr;
    const space = xr.getReferenceSpace();
    const pose = space && xr.getFrame()?.getViewerPose(space);
    if (!pose || pose.emulatedPosition) return;
    const { x, y, z } = pose.transform.position;
    this.place(new Vector3(x, y, z));
    this.seated = true;
    space.addEventListener('reset', () => (this.seated = false), {
      once: true,
    });
  }

  /** Over the lap, tipped back to face the eyes squarely. */
  private place(eyes: Vector3) {
    const panel = this.panel;
    if (!panel) return;
    this.player.add(panel);
    panel.position.set(eyes.x, eyes.y - LAP_DROP, eyes.z - LAP_REACH);
    panel.rotation.set(-Math.atan2(LAP_DROP, LAP_REACH), 0, 0);
    panel.scale.setScalar(LAP_SCALE);
  }
}
