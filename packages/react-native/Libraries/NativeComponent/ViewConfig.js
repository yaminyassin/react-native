/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {
  PartialViewConfig,
  ViewConfig,
} from '../Renderer/shims/ReactNativeTypes';

import * as ReactNativeFeatureFlags from '../../src/private/featureflags/ReactNativeFeatureFlags';
import PlatformBaseViewConfig from './PlatformBaseViewConfig';

/**
 * Creates a complete `ViewConfig` from a `PartialViewConfig`.
 */
export function createViewConfig(
  partialViewConfig: PartialViewConfig,
): ViewConfig {
  const baseViewConfig =
    ReactNativeFeatureFlags.enableSharedPointerEventsBackend()
      ? require('../../src/private/renderer/events/PointerEventsViewConfig').getPointerEventsBaseViewConfig()
      : PlatformBaseViewConfig;
  return {
    uiViewClassName: partialViewConfig.uiViewClassName,
    Commands: {},
    bubblingEventTypes: composeIndexers(
      baseViewConfig.bubblingEventTypes,
      partialViewConfig.bubblingEventTypes,
    ),
    directEventTypes: composeIndexers(
      baseViewConfig.directEventTypes,
      partialViewConfig.directEventTypes,
    ),
    // $FlowFixMe[incompatible-type]
    validAttributes: composeIndexers(
      baseViewConfig.validAttributes,
      partialViewConfig.validAttributes,
    ),
  };
}

function composeIndexers<T>(
  maybeA: ?{readonly [key: string]: T},
  maybeB: ?{readonly [key: string]: T},
): {readonly [key: string]: T} {
  return maybeA == null || maybeB == null
    ? (maybeA ?? maybeB ?? {})
    : {...maybeA, ...maybeB};
}
