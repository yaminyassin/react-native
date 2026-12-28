/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {TurboModule} from '../../../../../Libraries/TurboModule/RCTExport';

import * as TurboModuleRegistry from '../../../../../Libraries/TurboModule/TurboModuleRegistry';

// These types are not supported by the codegen.
type NativeElementReference = unknown;
type NativeNodeReference = unknown;

/**
 * What JavaScript asks the shared pointer events backend.
 */
export interface Spec extends TurboModule {
  /**
   * Tells the backend that something listens to a pointer event, like
   * `topPointerDown`, that is not a prop. It sends only events that have a
   * listener. `null` stands for `window`.
   */
  readonly addEventListener: (
    node: NativeNodeReference,
    eventName: string,
  ) => void;

  readonly hasPointerCapture: (
    element: NativeElementReference,
    pointerId: number,
  ) => boolean;

  /**
   * These two return 0 if they succeeded, 1 if there is no active pointer with
   * the identifier, and 2 if the element is not connected.
   */
  readonly setPointerCapture: (
    element: NativeElementReference,
    pointerId: number,
  ) => number;
  readonly releasePointerCapture: (
    element: NativeElementReference,
    pointerId: number,
  ) => number;

  /**
   * The value of `navigator.maxTouchPoints`.
   */
  readonly getMaxTouchPoints: () => number;
}

export default TurboModuleRegistry.get<Spec>('NativePointerEventsCxx') as ?Spec;
