/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {InstanceHandle} from '../../webapis/dom/nodes/internals/NodeInternals';
import type {PointerEventInit} from '../../webapis/pointerevents/PointerEvent';
import type {
  PointerEventPayload,
  PointerEventPayloadExtras,
} from './createPointerEventPayload';
import type {DispatchConfig} from './LegacySyntheticEvent';

import EventTarget from '../../webapis/dom/events/EventTarget';
import {
  EVENT_INIT_TIMESTAMP_KEY,
  setIsTrusted,
  setTarget,
} from '../../webapis/dom/events/internals/EventInternals';
import {getPublicInstanceFromInstanceHandle} from '../../webapis/dom/nodes/internals/NodeInternals';
import PointerEvent from '../../webapis/pointerevents/PointerEvent';
import {EVENT_INIT_VALUES_KEY} from '../../webapis/uievents/internals/MouseEventInternals';
import {getPointerEventPayloadExtras} from './createPointerEventPayload';

/**
 * See https://www.w3.org/TR/pointerevents3/#pointer-event-types.
 */
const NOT_CANCELABLE_TYPES: Set<string> = new Set([
  'gotpointercapture',
  'lostpointercapture',
  'pointercancel',
  'pointerenter',
  'pointerleave',
  'pointerrawupdate',
]);

/**
 * A `PointerEvent` that the host platform sent.
 *
 * It also has what React Native events always had (see `LegacySyntheticEvent`),
 * so that handlers written for them keep working.
 */
export default class NativePointerEvent extends PointerEvent {
  _nativeEvent: PointerEventPayload;
  _dispatchConfig: DispatchConfig | null;
  _nativeTarget: EventTarget;
  _relatedTarget: EventTarget | null = null;
  _extras: PointerEventPayloadExtras | void;

  constructor(
    type: string,
    bubbles: boolean,
    nativeEvent: PointerEventPayload,
    dispatchConfig: DispatchConfig | null,
    target: EventTarget,
  ) {
    super(
      type,
      createOptions(
        nativeEvent,
        bubbles,
        !NOT_CANCELABLE_TYPES.has(type),
        type !== 'pointerenter' && type !== 'pointerleave',
      ),
    );
    // For `new event.constructor(event.type, event)`, a way to copy an event.
    // Not on the prototype: `super()` of a compiled class looks for it there.
    // $FlowExpectedError[cannot-write]
    this.constructor = PointerEvent;
    this._nativeEvent = nativeEvent;
    this._dispatchConfig = dispatchConfig;
    this._nativeTarget = target;
    const extras = getPointerEventPayloadExtras(nativeEvent);
    this._extras = extras;
    if (extras !== undefined && extras.relatedInstanceHandle != null) {
      // Not when it is read: React forgets the instance of a node that it
      // unmounts, and a handler can keep the event.
      this._relatedTarget =
        getPublicInstanceFromInstanceHandle(
          // $FlowExpectedError[incompatible-type] The backend sends one.
          extras.relatedInstanceHandle as InstanceHandle,
        ) ?? null;
    }
  }

  // $FlowFixMe[unsafe-getters-setters]
  get pointerId(): number {
    // Something other than a pointer can click, like a screen reader.
    return this._nativeEvent.pointerId == null ? -1 : super.pointerId;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get relatedTarget(): EventTarget | null {
    return this._relatedTarget;
  }

  getCoalescedEvents(): Array<PointerEvent> {
    if (this.type === 'pointermove' || this.type === 'pointerrawupdate') {
      this.__coalescedEvents ??= this._createEvents(
        this._extras?.getCoalescedPayloads?.() ?? [this._nativeEvent],
      );
    }
    return super.getCoalescedEvents();
  }

  getPredictedEvents(): Array<PointerEvent> {
    this.__predictedEvents ??= this._createEvents(
      this._extras?.getPredictedPayloads?.() ?? [],
    );
    return super.getPredictedEvents();
  }

  /**
   * Creates the events of a list. They are never dispatched, and keep the
   * target when a handler dispatches the event that has the list again.
   * See https://www.w3.org/TR/pointerevents3/#populating-and-maintaining-the-coalesced-and-predicted-events-lists.
   */
  _createEvents(
    payloads: ReadonlyArray<PointerEventPayload>,
  ): ReadonlyArray<PointerEvent> {
    return payloads.map(payload => {
      const event = new PointerEvent(
        this.type,
        createOptions(payload, false, false, false),
      );
      setIsTrusted(event, true);
      setTarget(event, this._nativeTarget);
      return event;
    });
  }

  // $FlowFixMe[unsafe-getters-setters]
  get nativeEvent(): PointerEventPayload {
    const nativeEvent = this._nativeEvent;
    if (nativeEvent.getCoalescedEvents === undefined) {
      // React on the web has the event of the browser here, so this is where
      // its handlers look for these methods. They are hidden, because an
      // application can copy the values, for example to log them.
      Object.defineProperty(nativeEvent, 'getCoalescedEvents', {
        value: () => this.getCoalescedEvents(),
      });
      Object.defineProperty(nativeEvent, 'getPredictedEvents', {
        value: () => this.getPredictedEvents(),
      });
    }
    return nativeEvent;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get dispatchConfig(): DispatchConfig | null {
    return this._dispatchConfig;
  }

  persist(): void {
    // No-op
  }

  isDefaultPrevented(): boolean {
    return this.defaultPrevented;
  }

  isPropagationStopped(): boolean {
    return this.cancelBubble;
  }
}

function createOptions(
  payload: PointerEventPayload,
  bubbles: boolean,
  cancelable: boolean,
  composed: boolean,
): PointerEventInit {
  const timeStamp = payload.timeStamp;
  return {
    bubbles,
    cancelable,
    composed,
    detail: Number(payload.detail ?? 0),
    view: globalThis,
    // $FlowFixMe[invalid-computed-prop]
    [EVENT_INIT_TIMESTAMP_KEY]:
      typeof timeStamp === 'number' ? timeStamp : undefined,
    // $FlowFixMe[invalid-computed-prop]
    [EVENT_INIT_VALUES_KEY]: payload,
  };
}
