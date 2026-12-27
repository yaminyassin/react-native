/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type EventTarget from '../../dom/events/EventTarget';

/**
 * The values of the attributes of a `MouseEvent` or `PointerEvent`.
 *
 * An event from the host platform uses the payload it came with, so nothing is
 * copied for attributes that are never read.
 */
export type MouseEventValues = {
  readonly altKey?: boolean,
  readonly altitudeAngle?: number,
  readonly azimuthAngle?: number,
  readonly button?: number,
  readonly buttons?: number,
  readonly clientX?: number,
  readonly clientY?: number,
  readonly ctrlKey?: boolean,
  readonly height?: number,
  readonly isPrimary?: boolean,
  readonly metaKey?: boolean,
  readonly movementX?: number,
  readonly movementY?: number,
  readonly offsetX?: number,
  readonly offsetY?: number,
  readonly persistentDeviceId?: number,
  readonly pointerId?: number,
  readonly pointerType?: string,
  readonly pressure?: number,
  readonly relatedTarget?: EventTarget | null,
  readonly screenX?: number,
  readonly screenY?: number,
  readonly shiftKey?: boolean,
  readonly tangentialPressure?: number,
  readonly tiltX?: number,
  readonly tiltY?: number,
  readonly twist?: number,
  readonly width?: number,
  ...
};

/**
 * The key of the option that has the payload of an event from the host platform.
 * The other options must then only be those of `UIEventInit`.
 */
export const EVENT_INIT_VALUES_KEY: symbol = Symbol('MouseEvent.values');
