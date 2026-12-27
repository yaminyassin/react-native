/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import {polyfillGlobal} from '../../../Libraries/Utilities/PolyfillFunctions';
import createPointerEventPayload from '../renderer/events/createPointerEventPayload';
import {installPointerEventHandlerAttributes} from '../webapis/pointerevents/internals/PointerEventHandlerAttributes';
import NativePointerEvents from '../webapis/pointerevents/specs/NativePointerEvents';

let initialized = false;

/**
 * Exposes the APIs of W3C Pointer Events. Applications check for `PointerEvent`
 * to find out whether they can use them.
 */
export default function setUpPointerEvents() {
  if (initialized) {
    return;
  }

  initialized = true;

  polyfillGlobal(
    'UIEvent',
    () => require('../webapis/uievents/UIEvent').default,
  );

  polyfillGlobal(
    'MouseEvent',
    () => require('../webapis/uievents/MouseEvent').default,
  );

  polyfillGlobal(
    'PointerEvent',
    () => require('../webapis/pointerevents/PointerEvent').default,
  );

  Object.defineProperty(
    require('../webapis/html/navigator/Navigator').default.prototype,
    'maxTouchPoints',
    {
      configurable: true,
      enumerable: true,
      get: () => NativePointerEvents?.getMaxTouchPoints() ?? 0,
    },
  );

  // The backend calls it, see `W3CPointerEvent.cpp`.
  Object.defineProperty(globalThis, 'RN$createPointerEventPayload', {
    configurable: true,
    value: createPointerEventPayload,
  });

  // `ReactNativeElement` and `ReactNativeDocument` do this themselves. Loading
  // them here would read feature flags before the application can set them.
  installPointerEventHandlerAttributes(globalThis);
}
