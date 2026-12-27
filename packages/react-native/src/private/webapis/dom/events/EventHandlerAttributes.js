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
 * This module provides helpers for classes to implement event handler IDL
 * attributes, as defined in https://html.spec.whatwg.org/multipage/webappapis.html#event-handler-idl-attributes.
 *
 * Expected usage:
 * ```
 * import {getEventHandlerAttribute, setEventHandlerAttribute} from '../path/to/EventHandlerAttributes';
 *
 * class EventTargetSubclass extends EventTarget {
 *   get oncustomevent(): EventListener | null {
 *     return getEventHandlerAttribute(this, 'customEvent');
 *   }
 *
 *   set oncustomevent(listener: EventListener | null) {
 *     setEventHandlerAttribute(this, 'customEvent', listener);
 *   }
 * }
 *
 * const eventTargetInstance = new EventTargetSubclass();
 *
 * eventTargetInstance.oncustomevent = (event: Event) => {
 *   console.log('custom event received');
 * };
 * eventTargetInstance.dispatchEvent(new Event('customEvent'));
 * // Logs 'custom event received' to the console.
 *
 * eventTargetInstance.oncustomevent = null;
 * eventTargetInstance.dispatchEvent(new Event('customEvent'));
 * // Does not log anything to the console.
 * ```
 */

import type Event from './Event';
import type EventTarget from './EventTarget';
import type {EventCallback} from './EventTarget';

type EventHandler = {
  callback: EventCallback,
  readonly handleEvent: EventCallback,
};
type EventHandlerAttributeMap = Map<string, EventHandler>;

const EVENT_HANDLER_CONTENT_ATTRIBUTE_MAP_KEY = Symbol(
  'eventHandlerAttributeMap',
);

function getEventHandlerAttributeMap(
  target: EventTarget,
): ?EventHandlerAttributeMap {
  // $FlowExpectedError[prop-missing]
  return target[EVENT_HANDLER_CONTENT_ATTRIBUTE_MAP_KEY];
}

function setEventHandlerAttributeMap(
  target: EventTarget,
  map: ?EventHandlerAttributeMap,
) {
  // $FlowExpectedError[prop-missing]
  target[EVENT_HANDLER_CONTENT_ATTRIBUTE_MAP_KEY] = map;
}

/**
 * Returns the event listener registered as an event handler IDL attribute for
 * the given target and type.
 *
 * Should be used to get the current value for `target.on{type}`.
 */
export function getEventHandlerAttribute(
  target: EventTarget,
  type: string,
): EventCallback | null {
  return getEventHandlerAttributeMap(target)?.get(type)?.callback ?? null;
}

/**
 * Sets the event listener registered as an event handler IDL attribute for
 * the given target and type.
 *
 * Should be used to set a value for `target.on{type}`.
 */
export function setEventHandlerAttribute(
  target: EventTarget,
  type: string,
  callback: ?EventCallback,
): void {
  let map = getEventHandlerAttributeMap(target);
  const currentListener = map?.get(type);

  if (
    callback != null &&
    (typeof callback === 'function' || typeof callback === 'object')
  ) {
    if (currentListener != null) {
      // It keeps its place among the other listeners.
      currentListener.callback = callback;
      return;
    }

    // Register the listener as a different object in the target so it
    // occupies its own slot and cannot be removed via `removeEventListener`.
    const listener: EventHandler = {
      callback,
      // https://html.spec.whatwg.org/multipage/webappapis.html#the-event-handler-processing-algorithm
      handleEvent(event: Event) {
        const currentCallback = listener.callback;
        // $FlowExpectedError[incompatible-type] A callback can return a value.
        const result: unknown =
          typeof currentCallback === 'function'
            ? currentCallback.call(target, event)
            : null;
        if (result === false) {
          event.preventDefault();
        }
      },
    };

    try {
      target.addEventListener(type, listener);
      // If adding the listener fails, we don't store the value
      if (map == null) {
        map = new Map();
        setEventHandlerAttributeMap(target, map);
      }
      map.set(type, listener);
    } catch {
      // Assigning incorrect listener does not throw in setters.
    }
  } else if (map != null && currentListener != null) {
    target.removeEventListener(type, currentListener);
    map.delete(type);
  }

  if (map != null && map.size === 0) {
    setEventHandlerAttributeMap(target, null);
  }
}
