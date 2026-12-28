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
}
