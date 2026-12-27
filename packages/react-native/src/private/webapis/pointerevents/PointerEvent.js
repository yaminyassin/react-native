/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

/**
 * This module implements the `PointerEvent` interface.
 * See https://www.w3.org/TR/pointerevents3/#pointerevent-interface.
 */

import type {MouseEventInit} from '../uievents/MouseEvent';

import {EVENT_INIT_VALUES_KEY} from '../uievents/internals/MouseEventInternals';
import MouseEvent from '../uievents/MouseEvent';
import setWebInterfaceToStringTag from '../webidl/setWebInterfaceToStringTag';
import {
  PERPENDICULAR,
  getAnglesFromTilt,
  getTiltFromAngles,
} from './internals/PenOrientation';

export interface PointerEventInit extends MouseEventInit {
  readonly altitudeAngle?: number;
  readonly azimuthAngle?: number;
  readonly coalescedEvents?: ReadonlyArray<PointerEvent>;
  readonly height?: number;
  readonly isPrimary?: boolean;
  readonly persistentDeviceId?: number;
  readonly pointerId?: number;
  readonly pointerType?: string;
  readonly predictedEvents?: ReadonlyArray<PointerEvent>;
  readonly pressure?: number;
  readonly tangentialPressure?: number;
  readonly tiltX?: number;
  readonly tiltY?: number;
  readonly twist?: number;
  readonly width?: number;
}

export default class PointerEvent extends MouseEvent {
  __coalescedEvents: ReadonlyArray<PointerEvent> | null = null;
  __predictedEvents: ReadonlyArray<PointerEvent> | null = null;

  constructor(type: string, options?: ?PointerEventInit) {
    super(type, options);

    // $FlowExpectedError[prop-missing] An internal option.
    if (options != null && options[EVENT_INIT_VALUES_KEY] == null) {
      this.__values = {
        ...this.__values,
        ...getOrientation(options),
        height: Number(options.height ?? 1),
        isPrimary: Boolean(options.isPrimary),
        persistentDeviceId: Number(options.persistentDeviceId ?? 0),
        pointerId: Number(options.pointerId ?? 0),
        pointerType: String(options.pointerType ?? ''),
        pressure: Number(options.pressure ?? 0),
        tangentialPressure: Number(options.tangentialPressure ?? 0),
        twist: Number(options.twist ?? 0),
        width: Number(options.width ?? 1),
      };
      this.__coalescedEvents = toPointerEvents(options.coalescedEvents);
      this.__predictedEvents = toPointerEvents(options.predictedEvents);
    }
  }

  // $FlowFixMe[unsafe-getters-setters]
  get altitudeAngle(): number {
    return this.__values.altitudeAngle ?? PERPENDICULAR;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get azimuthAngle(): number {
    return this.__values.azimuthAngle ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get height(): number {
    return this.__values.height ?? 1;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get isPrimary(): boolean {
    return this.__values.isPrimary ?? false;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get persistentDeviceId(): number {
    return this.__values.persistentDeviceId ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get pointerId(): number {
    return this.__values.pointerId ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get pointerType(): string {
    return this.__values.pointerType ?? '';
  }

  // $FlowFixMe[unsafe-getters-setters]
  get pressure(): number {
    return this.__values.pressure ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get tangentialPressure(): number {
    return this.__values.tangentialPressure ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get tiltX(): number {
    return this.__values.tiltX ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get tiltY(): number {
    return this.__values.tiltY ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get twist(): number {
    return this.__values.twist ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get width(): number {
    return this.__values.width ?? 1;
  }

  getCoalescedEvents(): Array<PointerEvent> {
    return this.__coalescedEvents?.slice() ?? [];
  }

  getPredictedEvents(): Array<PointerEvent> {
    return this.__predictedEvents?.slice() ?? [];
  }
}

// Properties should be enumerable.
// $FlowExpectedError[cannot-write]
Object.defineProperties(PointerEvent.prototype, {
  altitudeAngle: {enumerable: true},
  azimuthAngle: {enumerable: true},
  height: {enumerable: true},
  isPrimary: {enumerable: true},
  persistentDeviceId: {enumerable: true},
  pointerId: {enumerable: true},
  pointerType: {enumerable: true},
  pressure: {enumerable: true},
  tangentialPressure: {enumerable: true},
  tiltX: {enumerable: true},
  tiltY: {enumerable: true},
  twist: {enumerable: true},
  width: {enumerable: true},
  getCoalescedEvents: {enumerable: true},
  getPredictedEvents: {enumerable: true},
});

setWebInterfaceToStringTag(PointerEvent.prototype, 'PointerEvent');

function toPointerEvents(
  events: ReadonlyArray<PointerEvent> | void,
): ReadonlyArray<PointerEvent> | null {
  if (events === undefined) {
    return null;
  }
  const list = [...events];
  if (!list.every(event => event instanceof PointerEvent)) {
    throw new TypeError(
      "Failed to construct 'PointerEvent': Failed to convert value to 'PointerEvent'.",
    );
  }
  return list;
}

/**
 * The orientation can be given as a tilt or as angles. The pair that is missing
 * follows from the other one.
 */
function getOrientation(options: PointerEventInit): {
  altitudeAngle: number,
  azimuthAngle: number,
  tiltX: number,
  tiltY: number,
} {
  const altitudeAngle = Number(options.altitudeAngle ?? PERPENDICULAR);
  const azimuthAngle = Number(options.azimuthAngle ?? 0);
  const tiltX = Number(options.tiltX ?? 0);
  const tiltY = Number(options.tiltY ?? 0);
  const hasAngles =
    options.altitudeAngle !== undefined || options.azimuthAngle !== undefined;
  const hasTilt = options.tiltX !== undefined || options.tiltY !== undefined;
  if (!hasAngles) {
    return {tiltX, tiltY, ...getAnglesFromTilt(tiltX, tiltY)};
  }
  if (!hasTilt) {
    return {
      altitudeAngle,
      azimuthAngle,
      ...getTiltFromAngles(altitudeAngle, azimuthAngle),
    };
  }
  return {altitudeAngle, azimuthAngle, tiltX, tiltY};
}
