/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {PartialViewConfigWithoutName} from '../../../../Libraries/NativeComponent/PlatformBaseViewConfig';

import PlatformBaseViewConfig from '../../../../Libraries/NativeComponent/PlatformBaseViewConfig';
import {POINTER_EVENT_NAMES} from './PointerEventTypes';

let baseViewConfig: ?PartialViewConfigWithoutName = null;

/**
 * The base view config of the platform with all events of the shared pointer
 * events backend, and `touchAction`. The configs of the platforms have only some
 * of the events.
 */
export function getPointerEventsBaseViewConfig(): PartialViewConfigWithoutName {
  if (baseViewConfig == null) {
    const eventTypes = POINTER_EVENT_NAMES.map(name => [
      `top${name}`,
      {
        phasedRegistrationNames: {
          bubbled: `on${name}`,
          captured: `on${name}Capture`,
          skipBubbling: name === 'PointerEnter' || name === 'PointerLeave',
        },
      },
    ]);
    const props = POINTER_EVENT_NAMES.flatMap(name => [
      [`on${name}`, true],
      [`on${name}Capture`, true],
    ]);
    baseViewConfig = {
      ...PlatformBaseViewConfig,
      bubblingEventTypes: {
        ...PlatformBaseViewConfig.bubblingEventTypes,
        ...Object.fromEntries(eventTypes),
      },
      validAttributes: {
        ...PlatformBaseViewConfig.validAttributes,
        ...Object.fromEntries(props),
        style: {
          ...PlatformBaseViewConfig.validAttributes?.style,
          touchAction: true,
        },
      },
    };
  }
  return baseViewConfig;
}
