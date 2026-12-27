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
 * This module implements the `EventTarget` and related interfaces from the DOM.
 * See https://dom.spec.whatwg.org/#interface-eventtarget.
 */

import type InternalAbortSignal from '../abort-api/AbortSignal';
import type {EventSlots} from './internals/EventInternals';

import {setPlatformObject} from '../../webidl/PlatformObjects';
import setWebInterfaceToStringTag from '../../webidl/setWebInterfaceToStringTag';
import Event from './Event';
import {getEventSlots, setIsTrusted} from './internals/EventInternals';
import {
  EVENT_TARGET_GET_THE_PARENT_KEY,
  EVENT_TARGET_LISTENER_ADDED_KEY,
  INTERNAL_DISPATCH_METHOD_KEY,
  getEventPath,
  getEventPathNode,
} from './internals/EventTargetInternals';

export type EventCallback = (event: Event) => void;
export type EventHandler = interface {
  handleEvent(event: Event): void,
};
export type EventListener = EventCallback | EventHandler;

export type EventListenerOptions = Readonly<{
  capture?: boolean,
}>;

export type AddEventListenerOptions = Readonly<{
  ...EventListenerOptions,
  passive?: boolean,
  once?: boolean,
  signal?: InternalAbortSignal,
}>;

type EventListenerRegistration = {
  readonly callback: EventListener,
  readonly passive: boolean,
  readonly once: boolean,
  removed: boolean,
};

export type ListenersMap = Map<
  string,
  Map<EventListener, EventListenerRegistration>,
>;

export default class EventTarget {
  addEventListener(
    type: string,
    callback: EventListener | null,
    optionsOrUseCapture?: AddEventListenerOptions | boolean = {},
  ): void {
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'addEventListener' on 'EventTarget': 2 arguments required, but only ${arguments.length} present.`,
      );
    }

    if (callback == null) {
      return;
    }

    validateCallback(callback, 'addEventListener');

    const processedType = String(type);

    let capture;
    let passive;
    let once;
    let signal;

    if (
      optionsOrUseCapture != null &&
      (typeof optionsOrUseCapture === 'object' ||
        typeof optionsOrUseCapture === 'function')
    ) {
      capture = Boolean(optionsOrUseCapture.capture);
      passive =
        optionsOrUseCapture.passive == null
          ? getDefaultPassiveValue(processedType, this)
          : Boolean(optionsOrUseCapture.passive);
      once = Boolean(optionsOrUseCapture.once);
      signal = optionsOrUseCapture.signal;
      if (signal !== undefined && !(signal instanceof AbortSignal)) {
        throw new TypeError(
          "Failed to execute 'addEventListener' on 'EventTarget': Failed to read the 'signal' property from 'AddEventListenerOptions': Failed to convert value to 'AbortSignal'.",
        );
      }
    } else {
      capture = Boolean(optionsOrUseCapture);
      passive = false;
      once = false;
      signal = null;
    }

    if (signal?.aborted) {
      return;
    }

    const node = getEventPathNode(this);
    let listenersByType = capture
      ? node.capturingListeners
      : node.bubblingListeners;
    let listeners = listenersByType?.get(processedType);
    if (listeners == null) {
      if (listenersByType == null) {
        listenersByType = new Map();
        if (capture) {
          node.capturingListeners = listenersByType;
        } else {
          node.bubblingListeners = listenersByType;
        }
      }
      listeners = new Map();
      listenersByType.set(processedType, listeners);
      // $FlowExpectedError[prop-missing]
      this[EVENT_TARGET_LISTENER_ADDED_KEY]?.(processedType);
    } else if (listeners.has(callback)) {
      return;
    }

    const listener: EventListenerRegistration = {
      callback,
      passive,
      once,
      removed: false,
    };
    listeners.set(callback, listener);
    addedListenerCount++;

    const nonNullListeners = listeners;

    if (signal != null) {
      signal.addEventListener(
        'abort',
        () => {
          listener.removed = true;
          if (nonNullListeners.get(callback) === listener) {
            nonNullListeners.delete(callback);
          }
        },
        {
          once: true,
        },
      );
    }
  }

  removeEventListener(
    type: string,
    callback: EventListener,
    optionsOrUseCapture?: EventListenerOptions | boolean = {},
  ): void {
    if (arguments.length < 2) {
      throw new TypeError(
        `Failed to execute 'removeEventListener' on 'EventTarget': 2 arguments required, but only ${arguments.length} present.`,
      );
    }

    if (callback == null) {
      return;
    }

    validateCallback(callback, 'removeEventListener');

    const processedType = String(type);

    const capture =
      optionsOrUseCapture != null &&
      (typeof optionsOrUseCapture === 'object' ||
        typeof optionsOrUseCapture === 'function')
        ? Boolean(optionsOrUseCapture.capture)
        : Boolean(optionsOrUseCapture);

    const node = getEventPathNode(this);
    const listenersByType = capture
      ? node.capturingListeners
      : node.bubblingListeners;
    const listeners = listenersByType?.get(processedType);
    if (listeners == null) {
      return;
    }

    const listener = listeners.get(callback);
    if (listener != null) {
      listener.removed = true;
      listeners.delete(callback);
    }
  }

  dispatchEvent(event: Event): boolean {
    if (!(event instanceof Event)) {
      throw new TypeError(
        "Failed to execute 'dispatchEvent' on 'EventTarget': parameter 1 is not of type 'Event'.",
      );
    }

    if (getEventSlots(event).dispatchFlag) {
      throw new Error(
        "Failed to execute 'dispatchEvent' on 'EventTarget': The event is already being dispatched.",
      );
    }

    setIsTrusted(event, false);

    dispatch(this, event, false);

    return !event.defaultPrevented;
  }

  /**
   * This a "protected" method to be overridden by a subclass to allow event
   * propagation.
   *
   * Should implement the "get the parent" algorithm
   * (see https://dom.spec.whatwg.org/#get-the-parent).
   */
  [EVENT_TARGET_GET_THE_PARENT_KEY](): EventTarget | null {
    return null;
  }

  /**
   * This is "protected" method to dispatch trusted events. Mirrors the
   * `dispatchEvent` return contract: returns `false` if the event was
   * canceled (i.e. `event.defaultPrevented`), otherwise `true`.
   */
  [INTERNAL_DISPATCH_METHOD_KEY](
    event: Event,
    rethrowListenerErrors?: boolean,
  ): boolean {
    dispatch(this, event, rethrowListenerErrors === true);
    return !event.defaultPrevented;
  }
}

// $FlowFixMe[cannot-write]
Object.defineProperties(EventTarget.prototype, {
  addEventListener: {enumerable: true},
  removeEventListener: {enumerable: true},
  dispatchEvent: {enumerable: true},
});

setPlatformObject(EventTarget);

function validateCallback(callback: EventListener, methodName: string): void {
  if (typeof callback !== 'function' && typeof callback !== 'object') {
    throw new TypeError(
      `Failed to execute '${methodName}' on 'EventTarget': parameter 2 is not of type 'Object'.`,
    );
  }
}

function getDefaultPassiveValue(
  type: string,
  eventTarget: EventTarget,
): boolean {
  return false;
}

/**
 * This internal version of `dispatchEvent` does not validate the input and
 * does not reset the `isTrusted` flag, so it can be used for both trusted
 * and not trusted events.
 *
 * Implements the "event dispatch" concept
 * (see https://dom.spec.whatwg.org/#concept-event-dispatch).
 */
function dispatch(
  eventTarget: EventTarget,
  event: Event,
  rethrowErrors: boolean,
): void {
  const slots = getEventSlots(event);
  // React Native-specific fast path: a "direct" event is dispatched only to its
  // target, as a single AT_TARGET phase, with just the target in the event
  // path. This skips the O(depth) ancestor walk (and the capture-phase
  // traversal over every ancestor) that the DOM dispatch algorithm otherwise
  // performs even for non-bubbling events.
  let path = event.rnIsDirect
    ? [getEventPathNode(eventTarget)]
    : getEventPath(eventTarget, slots.listeningTargetCount);

  slots.dispatchFlag = true;
  slots.target = eventTarget;

  // When `rethrowErrors` is set (trusted dispatch of native UI events), collect
  // the first listener error and rethrow it synchronously once the dispatch
  // completes, matching the legacy plugin system's `rethrowCaughtError`
  // behavior. Otherwise (the public `dispatchEvent` API, XHR, etc.) listener
  // errors are reported to the global error handler per the DOM spec.
  const errorState: ListenerErrorState | null = rethrowErrors
    ? {hasError: false, error: undefined}
    : null;

  // The loops run for every ancestor of the target, and most of them do not
  // listen. So they do nothing but look for listeners.
  const type = event.type;
  const listenerCountBefore = addedListenerCount;

  const capturedPropName = slots.capturedPropName;
  for (let i = path.length - 1; i >= 0; i--) {
    if (slots.stopPropagationFlag) {
      break;
    }

    const node = path[i];
    const target = node.target;
    const getDeclarativeListener = node.getDeclarativeListener;
    const propListener =
      getDeclarativeListener === null
        ? null
        : getDeclarativeListener(target, event, true, capturedPropName);
    const listenersByType = node.capturingListeners;
    const listeners =
      listenersByType === null ? undefined : listenersByType.get(type);
    if (propListener !== null || listeners !== undefined) {
      slots.eventPhase = i === 0 ? AT_TARGET : CAPTURING_PHASE;
      slots.currentTarget = target;
      invoke(target, event, slots, true, propListener, listeners, errorState);
    }
  }

  // If the event does NOT bubble, we only dispatch the event to the target in
  // the bubbling phase.
  const bubbles = event.bubbles;
  const bubbledPropName = slots.bubbledPropName;
  for (let i = 0; i === 0 || bubbles; i++) {
    if (i === path.length && addedListenerCount !== listenerCountBefore) {
      // A listener added another one, maybe to a target that was left out.
      path = getEventPath(eventTarget);
    }
    if (i >= path.length || slots.stopPropagationFlag) {
      break;
    }

    const node = path[i];
    const target = node.target;
    const getDeclarativeListener = node.getDeclarativeListener;
    const propListener =
      getDeclarativeListener === null
        ? null
        : getDeclarativeListener(target, event, false, bubbledPropName);
    const listenersByType = node.bubblingListeners;
    const listeners =
      listenersByType === null ? undefined : listenersByType.get(type);
    if (propListener !== null || listeners !== undefined) {
      slots.eventPhase = i === 0 ? AT_TARGET : BUBBLING_PHASE;
      slots.currentTarget = target;
      invoke(target, event, slots, false, propListener, listeners, errorState);
    }
  }

  slots.eventPhase = NONE;
  slots.currentTarget = null;
  slots.dispatchFlag = false;
  slots.stopImmediatePropagationFlag = false;
  slots.stopPropagationFlag = false;
  slots.listeningTargetCount = Infinity;

  // Trusted dispatch: surface the first listener error synchronously, after the
  // event has been fully cleaned up.
  if (errorState != null && errorState.hasError) {
    throw errorState.error;
  }
}

/**
 * Implements the event listener invoke concept
 * (see https://dom.spec.whatwg.org/#concept-event-listener-invoke).
 */
function invoke(
  eventTarget: EventTarget,
  event: Event,
  slots: EventSlots,
  isCapture: boolean,
  propListener: EventCallback | null,
  maybeListeners: Map<EventListener, EventListenerRegistration> | void,
  errorState: ListenerErrorState | null,
): void {
  // Fast path: only a prop listener (no `addEventListener` listeners).
  // This is the overwhelmingly common case for React-driven dispatch.
  if (maybeListeners == null) {
    if (propListener == null) {
      return;
    }
    const currentEvent = global.event;
    global.event = event;
    try {
      propListener.call(eventTarget, event);
    } catch (error) {
      handleListenerError(error, errorState);
    }
    global.event = currentEvent;
    return;
  }

  // Slow path: combine prop listener + addEventListener listeners.
  const listeners: Array<EventListenerRegistration> = [];
  if (propListener != null) {
    listeners.push({
      callback: propListener,
      passive: false,
      once: false,
      removed: false,
    });
  }
  for (const registration of maybeListeners.values()) {
    listeners.push(registration);
  }
  invokeListeners(eventTarget, event, slots, listeners, isCapture, errorState);
}

function invokeListeners(
  eventTarget: EventTarget,
  event: Event,
  slots: EventSlots,
  listeners: Array<EventListenerRegistration>,
  isCapture: boolean,
  errorState: ListenerErrorState | null,
): void {
  for (const listener of listeners) {
    if (listener.removed) {
      continue;
    }

    if (listener.once) {
      eventTarget.removeEventListener(event.type, listener.callback, isCapture);
    }

    if (listener.passive) {
      slots.inPassiveListenerFlag = true;
    }

    const currentEvent = global.event;
    global.event = event;

    const callback = listener.callback;

    try {
      if (typeof callback === 'function') {
        callback.call(eventTarget, event);
      } else if (typeof callback.handleEvent === 'function') {
        callback.handleEvent(event);
      }
    } catch (error) {
      handleListenerError(error, errorState);
    }

    if (listener.passive) {
      slots.inPassiveListenerFlag = false;
    }

    global.event = currentEvent;

    if (slots.stopImmediatePropagationFlag) {
      break;
    }
  }
}

// The values of `Event.eventPhase`.
const NONE = 0;
const CAPTURING_PHASE = 1;
const AT_TARGET = 2;
const BUBBLING_PHASE = 3;

// How many listeners were ever added to a target.
let addedListenerCount = 0;

type ListenerErrorState = {hasError: boolean, error: unknown};

/**
 * Handle an error thrown by an event listener without aborting the rest of the
 * dispatch.
 *
 * For trusted dispatch of native UI events (`errorState` is non-null), the
 * first error is recorded so `dispatch` can rethrow it synchronously once the
 * dispatch completes, matching the legacy plugin path (React's
 * runEventsInBatch + `rethrowCaughtError`). This keeps listener errors
 * catchable by React error boundaries and the native event call, instead of
 * escaping as deferred uncaught exceptions.
 *
 * Otherwise (`errorState` is null: the public `dispatchEvent` API, XHR, etc.)
 * the DOM spec requires reporting the exception to the global error handler
 * without throwing, so it is deferred via `reportListenerError`.
 */
function handleListenerError(
  error: unknown,
  errorState: ListenerErrorState | null,
): void {
  if (errorState != null) {
    if (!errorState.hasError) {
      errorState.hasError = true;
      errorState.error = error;
    }
    return;
  }

  reportListenerError(error);
}

/**
 * Surface a listener error to the global error handler without aborting the
 * rest of the dispatch. Throws in a new task so the error becomes an uncaught
 * exception. Used for dispatches that follow the DOM `dispatchEvent` contract
 * (the public API, XHR, etc.), where errors are reported rather than thrown
 * synchronously.
 *
 * `setTimeout(0)` schedules a new macrotask; the throw inside it has no
 * catcher above, so it bubbles up to the host's unhandled-error reporter.
 */
function reportListenerError(error: unknown): void {
  setTimeout(() => {
    throw error;
  }, 0);
}

setWebInterfaceToStringTag(EventTarget.prototype, 'EventTarget');
