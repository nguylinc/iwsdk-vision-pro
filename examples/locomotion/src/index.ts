/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { LocomotionSystem, UIKitMLAsset, World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { ElevatorSystem } from './elevator.js';
import { LapPanelSystem } from './lap-panel.js';
import { configureWelcomePanel, SettingsSystem } from './panel.js';
import { TurnButtonsSystem } from './turn-buttons.js';

World.create(
  document.getElementById('scene-container') as HTMLDivElement,
  projectOptions,
).then((world) => {
  const panel = world.requireSceneObject<UIKitMLAsset>('welcome-panel');
  configureWelcomePanel(world, panel);
  world.getSystem(LocomotionSystem)!.config.pinchTeleport.value = true;
  world
    .registerSystem(SettingsSystem)
    .registerSystem(ElevatorSystem)
    .registerSystem(LapPanelSystem)
    .registerSystem(TurnButtonsSystem);
  world.getSystem(LapPanelSystem)!.panel = panel;
  world.getSystem(TurnButtonsSystem)!.wire(panel);
});
