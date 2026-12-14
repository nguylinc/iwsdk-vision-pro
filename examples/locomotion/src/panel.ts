/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import {
  AudioUtils,
  createComponent,
  createSystem,
  Entity,
  LocomotionSystem,
  UIKitDocument,
  UIKitMLAsset,
  Vector3,
  VisibilityState,
  World,
} from '@iwsdk/core';

interface ConfigOptions {
  comfortAssist: string;
  slidingSpeed: string;
  rayGravity: string;
  turningMethod: string;
  turningAngle: string;
  turningSpeed: string;
  [key: string]: string;
}

// Nearer than the tables around the seat and its bottom edge above theirs, so none hides part of it.
const SETTINGS_PANEL_DISTANCE = 1.3;
const SETTINGS_PANEL_EYE_OFFSET = -0.1;
const SETTINGS_PANEL_SCALE = 0.2;
const CONFIG_VALUES: Record<string, number> = {
  'no-assist': 0,
  'standard-assist': 0.5,
  'high-assist': 1,
  'slow-speed': 3,
  'normal-speed': 5,
  'fast-speed': 8,
  'near-range': -0.6,
  'normal-range': -0.4,
  'far-range': -0.2,
  'snap-turn': 1,
  'smooth-turn': 2,
  'speed-90': 90,
  'speed-120': 120,
  'speed-180': 180,
  'speed-360': 360,
  'angle-30': 30,
  'angle-45': 45,
  'angle-90': 90,
};
/** Meters a look-and-pinch teleport reaches; CONFIG_VALUES' ranges bend a controller's arc. */
const PINCH_RANGES: Record<string, number> = {
  'near-range': 4,
  'normal-range': 10,
  'far-range': 30,
};

export const LocomotionSettingsPanel = createComponent(
  'LocomotionSettingsPanel',
  {},
);

export function configureWelcomePanel(world: World, panel: UIKitMLAsset): void {
  const xrButton = panel.requireElementById('xr-button');
  xrButton.addEventListener('click', () => world.launchXR());

  const exitButton = panel.requireElementById('exit-button');
  exitButton.addEventListener('click', () => world.exitXR());

  // visionOS has no thumbsticks to turn with (TurnButtonsSystem) or a menu button for settings.
  const controls = panel.requireElementById('xr-controls');
  const intro = panel.requireElementById('intro');
  panel
    .requireElementById('settings-button')
    .addEventListener('click', () =>
      world.getSystem(SettingsSystem)?.toggleSettings(),
    );

  const homeParent = panel.parent;
  const home = {
    position: panel.position.clone(),
    quaternion: panel.quaternion.clone(),
    scale: panel.scale.clone(),
  };
  world.visibilityState.subscribe((visibilityState) => {
    const is2D = visibilityState === VisibilityState.NonImmersive;
    xrButton.setProperties({ display: is2D ? 'flex' : 'none' });
    exitButton.setProperties({ display: is2D ? 'none' : 'flex' });
    controls.setProperties({ display: is2D ? 'none' : 'flex' });
    // Over the lap (LapPanelSystem) only the controls show, small enough to stay under the settings.
    intro.setProperties({ display: is2D ? 'flex' : 'none' });
    // Drawn over the world: a teleport can land beside a counter as high as the knee.
    panel.document.rootElement.setProperties({
      depthTest: is2D,
      renderOrder: is2D ? 0 : 100,
    });
    if (is2D) {
      homeParent?.add(panel);
      panel.position.copy(home.position);
      panel.quaternion.copy(home.quaternion);
      panel.scale.copy(home.scale);
    }
  });
}

export class SettingsSystem extends createSystem({
  settingsPanel: {
    required: [LocomotionSettingsPanel],
  },
}) {
  private headPosition = new Vector3();
  private panelForward = new Vector3();
  private panelPosition = new Vector3();

  init() {
    this.queries.settingsPanel.subscribe(
      'qualify',
      (entity) => {
        this.setupUIInteractions(entity);
      },
      true,
    );
    // In XR it waits behind the player until called, then comes up in front.
    let wasImmersive = false;
    this.world.visibilityState.subscribe((state) => {
      const immersive = state !== VisibilityState.NonImmersive;
      if (immersive !== wasImmersive) {
        this.queries.settingsPanel.entities.forEach((entity) => {
          entity.object3D!.visible = !immersive;
          if (!immersive) {
            this.showSlidingSettings(
              (entity.object3D as UIKitMLAsset).document,
            );
          }
        });
      }
      wasImmersive = immersive;
    });
  }

  setupUIInteractions(entity: Entity) {
    const document = (entity.object3D as UIKitMLAsset).document;

    const configOptions: ConfigOptions = {
      comfortAssist: 'standard-assist',
      slidingSpeed: 'normal-speed',
      rayGravity: 'normal-range',
      turningMethod: 'snap-turn',
      turningAngle: 'angle-45',
      turningSpeed: 'speed-120',
    };

    this.setupConfigButtons(document, entity, configOptions);
    this.setupTurningMethodVisibility(document, configOptions);
    // What shows as selected is what's in effect from the start.
    Object.entries(configOptions).forEach(([key, id]) =>
      this.applyOption(key, id),
    );
  }

  private applyOption(key: string, buttonId: string) {
    const config = (this.world.getSystem(LocomotionSystem) as any).config;
    config[key].value = CONFIG_VALUES[buttonId];
    if (buttonId in PINCH_RANGES) {
      config.pinchTeleportRange.value = PINCH_RANGES[buttonId];
    }
  }

  /** Sliding takes a thumbstick, so without one in XR its settings would do nothing. */
  private showSlidingSettings(document: UIKitDocument) {
    const session = this.renderer.xr.getSession();
    const canSlide =
      !session ||
      [...session.inputSources].some(
        (source) => (source.gamepad?.axes.length ?? 0) >= 4,
      );
    for (const id of ['comfort-assist', 'sliding-speed']) {
      document
        .getElementById(id)
        ?.setProperties({ display: canSlide ? 'flex' : 'none' });
    }
  }

  setupConfigButtons(
    document: UIKitDocument,
    entity: Entity,
    configOptions: ConfigOptions,
  ) {
    const configGroups: Record<string, string[]> = {
      'comfort-assist': ['no-assist', 'standard-assist', 'high-assist'],
      'sliding-speed': ['slow-speed', 'normal-speed', 'fast-speed'],
      'ray-gravity': ['near-range', 'normal-range', 'far-range'],
      'turning-method': ['snap-turn', 'smooth-turn'],
      'turning-speed': ['speed-90', 'speed-120', 'speed-180', 'speed-360'],
      'turning-angle': ['angle-30', 'angle-45', 'angle-90'],
    };

    Object.entries(configGroups).forEach(([_, buttonIds]) => {
      const updateButtonStyling = () => {
        buttonIds.forEach((buttonId) => {
          const button = document.getElementById(buttonId);
          if (button) {
            const isSelected = Object.values(configOptions).includes(buttonId);
            if (isSelected) {
              button.setProperties({
                backgroundColor: 0x09090b,
                color: 0xfafafa,
              });
            } else {
              button.setProperties({
                backgroundColor: 0x27272a,
                color: 0xa1a1aa,
              });
            }
          }
        });
      };

      buttonIds.forEach((buttonId) => {
        const button = document.getElementById(buttonId);
        if (button) {
          button.addEventListener('click', () => {
            let configKey: string | null = null;
            for (const [key, selectedButtonId] of Object.entries(
              configOptions,
            )) {
              if (buttonIds.includes(selectedButtonId)) {
                configKey = key;
                break;
              }
            }

            if (configKey) {
              configOptions[configKey] = buttonId;
              this.applyOption(configKey, buttonId);
              updateButtonStyling();
              AudioUtils.play(entity);

              if (buttonId === 'snap-turn' || buttonId === 'smooth-turn') {
                this.setupTurningMethodVisibility(document, configOptions);
              }
            }
          });
        }
      });

      updateButtonStyling();
    });
  }

  setupTurningMethodVisibility(
    document: UIKitDocument,
    configOptions: ConfigOptions,
  ) {
    const isSnapTurn = configOptions.turningMethod === 'snap-turn';

    const turningSpeed = document.getElementById('turning-speed');
    const turningAngle = document.getElementById('turning-angle');

    if (turningSpeed) {
      turningSpeed.setProperties({
        display: isSnapTurn ? 'none' : 'flex',
      });
    }

    if (turningAngle) {
      turningAngle.setProperties({
        display: isSnapTurn ? 'flex' : 'none',
      });
    }
  }

  update() {
    if (this.input.gamepads.left?.getSelectStart()) {
      this.toggleSettings();
    }
  }

  toggleSettings() {
    this.queries.settingsPanel.entities.forEach((entity) => {
      if (entity.object3D!.visible) {
        entity.object3D!.visible = false;
      } else {
        entity.object3D!.visible = true;
        this.showSlidingSettings((entity.object3D as UIKitMLAsset).document);
        this.placeSettingsPanel(entity);
      }
    });
  }

  private placeSettingsPanel(entity: Entity) {
    this.player.head.getWorldPosition(this.headPosition);
    // Ahead of the seat, not of the head, which is turned to the button that was just pinched. A Group's world
    // direction is its +z: behind it.
    this.player.getWorldDirection(this.panelForward).negate();

    this.panelPosition
      .copy(this.headPosition)
      .addScaledVector(this.panelForward, SETTINGS_PANEL_DISTANCE);
    this.panelPosition.y = Math.max(
      0.8,
      this.headPosition.y - SETTINGS_PANEL_EYE_OFFSET,
    );

    entity.object3D!.position.copy(this.panelPosition);
    entity.object3D!.scale.setScalar(SETTINGS_PANEL_SCALE);
    entity.object3D!.lookAt(this.headPosition);
  }
}
