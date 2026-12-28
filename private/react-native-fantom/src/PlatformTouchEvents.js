/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {RootTag} from '../../../packages/react-native/Libraries/TurboModule/RCTExport';
import type {PointerSampleKind} from './PointerInput';

import NativeFantom, {
  NativeEventCategory,
} from '../../../packages/react-native/src/private/testing/fantom/specs/NativeFantom';

/**
 * One sample of a virtual device, as a platform hands it to React Native.
 */
export type PointerSample = Readonly<{
  surfaceId: RootTag,
  kind: PointerSampleKind,
  /**
   * Native tags of the views under the pointer, from the hit view to the
   * root. Empty when the pointer is outside the surface.
   */
  hitPath: ReadonlyArray<number>,
  /**
   * What the device reports, named as in a `PointerEventInit`.
   */
  init: {[key: string]: unknown},
}>;

type ActiveTouch = {
  identifier: number,
  pageX: number,
  pageY: number,
  locationX: number,
  locationY: number,
  target: number,
  timestamp: number,
  force: number,
};

// The contacts that are down, by surface and pointer identifier.
const touchesBySurface: Map<number, Map<number, ActiveTouch>> = new Map();

function getTouches(surfaceId: number): Map<number, ActiveTouch> {
  let touches = touchesBySurface.get(surfaceId);
  if (touches == null) {
    touches = new Map();
    touchesBySurface.set(surfaceId, touches);
  }
  return touches;
}

function getFreeIdentifier(touches: Map<number, ActiveTouch>): number {
  const taken = new Set(
    Array.from(touches.values(), touch => touch.identifier),
  );
  let identifier = 0;
  while (taken.has(identifier)) {
    identifier++;
  }
  return identifier;
}

/**
 * Sends the touch event a platform sends for a contact, beside the pointer
 * input: `touchStart`, `touchMove`, `touchEnd` or `touchCancel` at the view
 * the contact went down on. The responder system, and with it `Pressable`,
 * listens to these.
 */
export function enqueuePlatformTouchEvent(sample: PointerSample): void {
  const {kind, init} = sample;
  if (kind === 'leave') {
    return;
  }
  const touches = getTouches(Number(sample.surfaceId));
  const pointerId = Number(init.pointerId);
  const contact = touches.get(pointerId);
  // A touch keeps the target it went down on, wherever it is later.
  const touchTarget = kind === 'down' ? sample.hitPath[0] : contact?.target;
  if (touchTarget == null) {
    return;
  }

  const touch: ActiveTouch = {
    // A platform numbers the contacts that are down from 0, whatever
    // identifier the pointer has.
    identifier: contact?.identifier ?? getFreeIdentifier(touches),
    pageX: Number(init.clientX),
    pageY: Number(init.clientY),
    locationX: Number(init.clientX),
    locationY: Number(init.clientY),
    target: touchTarget,
    timestamp: Number(init.timeStamp),
    force: Number(init.pressure),
  };

  let type;
  let category;
  let isUnique = false;
  if (kind === 'down') {
    touches.set(pointerId, touch);
    type = 'touchStart';
    category = NativeEventCategory.ContinuousStart;
  } else if (kind === 'move') {
    touches.set(pointerId, touch);
    type = 'touchMove';
    category = NativeEventCategory.Unspecified;
    isUnique = true;
  } else {
    touches.delete(pointerId);
    type = kind === 'up' ? 'touchEnd' : 'touchCancel';
    category = NativeEventCategory.ContinuousEnd;
  }

  const active = Array.from(touches.values());
  NativeFantom.enqueueNativeEventOnTag(
    sample.surfaceId,
    touchTarget,
    type,
    {
      ...touch,
      touches: active,
      changedTouches: [touch],
      targetTouches: active.filter(other => other.target === touchTarget),
    },
    category,
    isUnique,
  );
}

/**
 * Forgets the contacts that are down.
 */
export function resetPlatformTouchEvents(): void {
  touchesBySurface.clear();
}

/**
 * Forgets the contacts that are down on one surface.
 */
export function discardPlatformTouchEvents(surfaceId: number): void {
  touchesBySurface.delete(surfaceId);
}
