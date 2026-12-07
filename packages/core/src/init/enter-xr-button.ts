/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { VisibilityState, World } from '../ecs/world.js';
import { SessionMode } from './xr.js';

/** Whether this browser can't offer a session itself but can request one. */
export function needsEnterXRButton(): boolean {
  const xr = typeof navigator === 'undefined' ? undefined : navigator.xr;
  return (
    !!xr &&
    typeof xr.requestSession === 'function' &&
    typeof (xr as { offerSession?: unknown }).offerSession !== 'function'
  );
}

/**
 * An Enter VR (or AR) button over the page, for browsers without
 * `navigator.xr.offerSession` (visionOS Safari): a session there starts only
 * from a tap. Shown while no session runs and the mode is supported.
 */
export function showEnterXRButton(world: World): () => void {
  const mode = world.xrDefaults?.sessionMode ?? SessionMode.ImmersiveVR;
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent =
    mode === SessionMode.ImmersiveAR ? 'Enter AR' : 'Enter VR';
  button.setAttribute('data-iwsdk-enter-xr', '');
  Object.assign(button.style, {
    position: 'fixed',
    left: '50%',
    bottom: '32px',
    transform: 'translateX(-50%)',
    zIndex: '2147483000',
    minHeight: '64px',
    padding: '0 36px',
    border: 'none',
    borderRadius: '32px',
    background: 'rgba(20, 20, 24, 0.82)',
    color: '#fff',
    font: '600 22px/1 -apple-system, BlinkMacSystemFont, sans-serif',
    cursor: 'pointer',
    display: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  button.addEventListener('click', () => world.launchXR());
  document.body.appendChild(button);

  let supported = false;
  const sync = () => {
    const inSession =
      world.session != null ||
      world.visibilityState.value !== VisibilityState.NonImmersive;
    button.style.display = supported && !inSession ? 'block' : 'none';
  };
  navigator.xr
    ?.isSessionSupported(mode)
    .then((ok) => {
      supported = ok;
      sync();
    })
    .catch(() => {});
  const unsubscribe = world.visibilityState.subscribe(sync);

  return () => {
    unsubscribe();
    button.remove();
  };
}
