/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { signal } from '@preact/signals-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeButton {
  type: string;
  textContent: string;
  style: Record<string, string>;
  attributes: Record<string, string>;
  click?: () => void;
  removed: boolean;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
  remove(): void;
}

vi.hoisted(() => {
  (globalThis as any).document = {
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return {
          getContext: () => ({
            arc: () => {},
            beginPath: () => {},
            clearRect: () => {},
            fill: () => {},
            stroke: () => {},
          }),
        };
      }
      const button = {
        type: '',
        textContent: '',
        style: {} as Record<string, string>,
        attributes: {} as Record<string, string>,
        removed: false,
        setAttribute(name: string, value: string) {
          this.attributes[name] = value;
        },
        addEventListener(type: string, listener: () => void) {
          if (type === 'click') {
            (this as any).click = listener;
          }
        },
        remove() {
          this.removed = true;
        },
      };
      (globalThis as any).__createdButtons.push(button);
      return button;
    },
    body: { appendChild: () => {} },
  };
  (globalThis as any).__createdButtons = [];
});

const { needsEnterXRButton, showEnterXRButton } = await import(
  '../../src/init/enter-xr-button.js'
);
const { manageOfferFlow } = await import('../../src/init/world-initializer.js');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function createWorld() {
  return {
    session: undefined as XRSession | undefined,
    visibilityState: signal('non-immersive'),
    xrDefaults: { sessionMode: 'immersive-vr' },
    launchXR: vi.fn(),
    cleanups: [] as Array<() => void>,
    addCleanup(fn: () => void) {
      this.cleanups.push(fn);
    },
  } as any;
}

function installXR(xr: Record<string, unknown>) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { xr },
  });
}

describe('the Enter VR button', () => {
  let savedNavigator: PropertyDescriptor | undefined;

  beforeEach(() => {
    savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    (globalThis as any).__createdButtons.length = 0;
  });

  afterEach(() => {
    if (savedNavigator) {
      Object.defineProperty(globalThis, 'navigator', savedNavigator);
    } else {
      delete (globalThis as any).navigator;
    }
  });

  it('is needed only where the browser can request but not offer a session', () => {
    installXR({ requestSession: vi.fn() });
    expect(needsEnterXRButton()).toBe(true);
    installXR({ requestSession: vi.fn(), offerSession: vi.fn() });
    expect(needsEnterXRButton()).toBe(false);
    installXR({});
    expect(needsEnterXRButton()).toBe(false);
  });

  it('shows while no session runs, enters on a tap, and hides in a session', async () => {
    installXR({
      requestSession: vi.fn(),
      isSessionSupported: vi.fn().mockResolvedValue(true),
    });
    const world = createWorld();
    const dispose = showEnterXRButton(world);
    const button = (globalThis as any).__createdButtons[0] as FakeButton;
    await flush();

    expect(button.textContent).toBe('Enter VR');
    expect(button.style.display).toBe('block');
    button.click!();
    expect(world.launchXR).toHaveBeenCalledTimes(1);

    world.visibilityState.value = 'visible';
    expect(button.style.display).toBe('none');
    world.visibilityState.value = 'non-immersive';
    expect(button.style.display).toBe('block');

    dispose();
    expect(button.removed).toBe(true);
  });

  it('stays hidden when the mode is not supported', async () => {
    installXR({
      requestSession: vi.fn(),
      isSessionSupported: vi.fn().mockResolvedValue(false),
    });
    showEnterXRButton(createWorld());
    await flush();
    const button = (globalThis as any).__createdButtons[0] as FakeButton;
    expect(button.style.display).toBe('none');
  });

  it('replaces the offer flow where offerSession is missing', async () => {
    installXR({
      requestSession: vi.fn(),
      isSessionSupported: vi.fn().mockResolvedValue(true),
    });
    const world = createWorld();
    manageOfferFlow(world, 'always');
    await flush();
    expect((globalThis as any).__createdButtons).toHaveLength(1);
    expect(world.cleanups).toHaveLength(1);
  });
});
