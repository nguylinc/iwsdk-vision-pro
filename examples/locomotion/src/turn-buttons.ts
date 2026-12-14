/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  createSystem,
  LocomotionSystem,
  MathUtils,
  TurningMethod,
  UIKitMLAsset,
} from '@iwsdk/core';

/**
 * The lap panel's turn buttons, for visionOS, which has no thumbsticks: a pinch turns by the settings' snap angle, or
 * with smooth turning, for as long as it's held, at their turning speed.
 */
export class TurnButtonsSystem extends createSystem({}) {
  /** 1 turns left, -1 right, while a smooth turn's button is held. */
  private held = 0;

  wire(panel: UIKitMLAsset) {
    const stop = () => (this.held = 0);
    for (const [id, direction] of [
      ['turn-left', 1],
      ['turn-right', -1],
    ] as const) {
      const button = panel.requireElementById(id);
      button.addEventListener('pointerdown', () => {
        if (this.smooth) this.held = direction;
      });
      button.addEventListener('pointerup', stop);
      button.addEventListener('pointerleave', stop);
      button.addEventListener('pointercancel', stop);
      button.addEventListener('click', () => {
        if (!this.smooth) this.turn(direction * this.setting('turningAngle'));
      });
    }
    this.cleanupFuncs.push(this.world.visibilityState.subscribe(stop));
  }

  update(delta: number) {
    if (this.held) this.turn(this.held * this.setting('turningSpeed') * delta);
  }

  private turn(degrees: number) {
    this.player.rotateY(MathUtils.degToRad(degrees));
  }

  private get smooth(): boolean {
    return this.setting('turningMethod') === TurningMethod.SmoothTurn;
  }

  private setting(
    key: 'turningMethod' | 'turningAngle' | 'turningSpeed',
  ): number {
    return this.world.getSystem(LocomotionSystem)!.config[key].value as number;
  }
}
