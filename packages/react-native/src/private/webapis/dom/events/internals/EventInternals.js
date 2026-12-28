/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

/**
 * This method contains internal implementation details for the `Event` module
 * and it is defined in a separate module to keep the exports in `Event` clean
 * (only with public exports).
 */

import type Event from '../Event';
import type {EventInit, EventPhase} from '../Event';
import type EventTarget from '../EventTarget';

/**
 * The internal slots of an event.
 *
 * They are in one object because a dispatch uses all of them.
 */
export type EventSlots = {
  currentTarget: EventTarget | null,
  dispatchFlag: boolean,
  eventPhase: EventPhase,
  inPassiveListenerFlag: boolean,
  isTrusted: boolean,
  stopImmediatePropagationFlag: boolean,
  stopPropagationFlag: boolean,
  target: EventTarget | null,

  // Used by the React Native renderer when it knows that only the first targets
  // on the event path can have a listener. The dispatch leaves out the others.
  listeningTargetCount: number,

  // Used by the React Native renderer to pass pre-resolved React prop names
  // ("onPointerUp" / "onPointerUpCapture") through the event to subclasses of
  // `EventTarget` (i.e. `ReactNativeElement`). This avoids recomputing
  // `getEventTypePropName(event.type, isCapture)` per ancestor per phase during
  // dispatch, which is hot. `undefined` if they were not resolved.
  bubbledPropName: string | null | void,
  capturedPropName: string | null | void,
};

export const EVENT_SLOTS_KEY = Symbol('Event[slots]');

export function createEventSlots(): EventSlots {
  return {
    currentTarget: null,
    dispatchFlag: false,
    eventPhase: 0,
    inPassiveListenerFlag: false,
    isTrusted: false,
    stopImmediatePropagationFlag: false,
    stopPropagationFlag: false,
    target: null,
    listeningTargetCount: Infinity,
    bubbledPropName: undefined,
    capturedPropName: undefined,
  };
}

export function getEventSlots(event: Event): EventSlots {
  // $FlowExpectedError[prop-missing] symbol-keyed slot
  return event[EVENT_SLOTS_KEY];
}

// For internal construction of events using a custom timestamp (instead of
// event object creation), for use cases like dispatching events from the host
// platform using the original timestamps.
export const EVENT_INIT_TIMESTAMP_KEY = Symbol('eventInitTimestamp');

export interface EventInitWithTimestamp extends EventInit {
  readonly [key: symbol]: number | void;
}

export function getCurrentTarget(event: Event): EventTarget | null {
  return getEventSlots(event).currentTarget;
}

export function setCurrentTarget(
  event: Event,
  currentTarget: EventTarget | null,
): void {
  getEventSlots(event).currentTarget = currentTarget;
}

export function getEventPhase(event: Event): EventPhase {
  return getEventSlots(event).eventPhase;
}

export function getInPassiveListenerFlag(event: Event): boolean {
  return getEventSlots(event).inPassiveListenerFlag;
}

export function setInPassiveListenerFlag(event: Event, value: boolean): void {
  getEventSlots(event).inPassiveListenerFlag = value;
}

export function getIsTrusted(event: Event): boolean {
  return getEventSlots(event).isTrusted;
}

export function setIsTrusted(event: Event, isTrusted: boolean): void {
  getEventSlots(event).isTrusted = isTrusted;
}

export function setStopImmediatePropagationFlag(
  event: Event,
  value: boolean,
): void {
  getEventSlots(event).stopImmediatePropagationFlag = value;
}

export function getStopPropagationFlag(event: Event): boolean {
  return getEventSlots(event).stopPropagationFlag;
}

export function setStopPropagationFlag(event: Event, value: boolean): void {
  getEventSlots(event).stopPropagationFlag = value;
}

export function getTarget(event: Event): EventTarget | null {
  return getEventSlots(event).target;
}

export function setTarget(event: Event, target: EventTarget | null): void {
  getEventSlots(event).target = target;
}

export function setEventInitTimeStamp(
  eventInit: {...},
  timeStamp: number,
): void {
  if (typeof timeStamp !== 'number') {
    return;
  }
  Object.defineProperty(eventInit, EVENT_INIT_TIMESTAMP_KEY, {
    configurable: true,
    enumerable: true,
    value: timeStamp,
    writable: true,
  });
}
