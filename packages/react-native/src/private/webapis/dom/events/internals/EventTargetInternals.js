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
 * This method contains internal implementation details for the `EventTarget`
 * module and it is defined in a separate module to keep the exports in
 * the original module clean (only with public exports).
 */

import type Event from '../Event';
import type EventTarget from '../EventTarget';
import type {EventCallback, ListenersMap} from '../EventTarget';

import {setIsTrusted} from './EventInternals';

/**
 * Use this symbol as key for a method to implement the "get the parent"
 * algorithm in an `EventTarget` subclass.
 */
export const EVENT_TARGET_GET_THE_PARENT_KEY = Symbol(
  'EventTarget[get the parent]',
);

/**
 * Use this symbol as key for a method to provide an additional event listener
 * from props in an `EventTarget` subclass.
 *
 * During event dispatch, this method is called before processing explicitly
 * registered `addEventListener` listeners. If it returns a non-null callback,
 * that callback is invoked as an event listener.
 *
 * It is looked up once per target and called without `this`, because it runs
 * twice for every target on the path of every event.
 */
export const EVENT_TARGET_GET_DECLARATIVE_LISTENER_KEY: symbol = Symbol(
  'EventTarget[get listener from props]',
);

/**
 * `event.type` is the event type. `isCapture` distinguishes the capture pass
 * from the bubble pass — it cannot be derived from `event.eventPhase`, which is
 * only set for targets that have a listener. `propName` is the name of the prop
 * for this pass, or `undefined` if whoever created the event did not know it.
 */
export type GetDeclarativeListener = (
  target: EventTarget,
  event: Event,
  isCapture: boolean,
  propName: string | null | void,
) => EventCallback | null;

/**
 * Use this symbol as key for a method that is called with the type of the event
 * when the first listener for it is added. Subclasses that get their events from
 * the host platform use it to tell the platform what is listened to.
 */
export const EVENT_TARGET_LISTENER_ADDED_KEY: symbol = Symbol(
  'EventTarget[listener added]',
);

/**
 * This is only exposed to implement the method in `EventTarget`.
 * Do NOT use this directly (use the `dispatchTrustedEvent` method instead).
 */
export const INTERNAL_DISPATCH_METHOD_KEY = Symbol('EventTarget[dispatch]');

/**
 * What the dispatch of an event has to know about a target on the event path.
 *
 * Every event goes through all ancestors of its target, twice, and most of them
 * do not listen. So this is in an object of its own, which links to the one of
 * the parent: reading a field of it is many times faster than looking up a
 * symbol in a target and its prototypes.
 */
export type EventPathNode = {
  readonly target: EventTarget,
  readonly getDeclarativeListener: GetDeclarativeListener | null,
  // `undefined` until the first dispatch, because a target can get listeners
  // before it has a parent. `null` if there is no parent.
  parent: EventPathNode | null | void,
  capturingListeners: ListenersMap | null,
  bubblingListeners: ListenersMap | null,
};

const EVENT_PATH_NODE_KEY = Symbol('EventTarget[event path node]');

export function getEventPathNode(target: EventTarget): EventPathNode {
  const node: EventPathNode | void =
    // $FlowExpectedError[prop-missing] symbol-keyed slot
    target[EVENT_PATH_NODE_KEY];
  if (node !== undefined) {
    return node;
  }
  const newNode: EventPathNode = {
    target,
    getDeclarativeListener:
      // $FlowExpectedError[prop-missing] symbol-keyed method
      target[EVENT_TARGET_GET_DECLARATIVE_LISTENER_KEY] ?? null,
    parent: undefined,
    capturingListeners: null,
    bubblingListeners: null,
  };
  // $FlowExpectedError[prop-missing] symbol-keyed slot
  target[EVENT_PATH_NODE_KEY] = newNode;
  return newNode;
}

/**
 * Builds the event path of a target: the target itself and its ancestors
 * (see https://dom.spec.whatwg.org/#event-path), or the first ones of them.
 */
export function getEventPath(
  target: EventTarget,
  maxLength: number = Infinity,
): ReadonlyArray<EventPathNode> {
  const path = [];
  let node: EventPathNode | null = getEventPathNode(target);
  while (node !== null && path.length < maxLength) {
    path.push(node);
    let parent: EventPathNode | null | void = node.parent;
    if (parent === undefined) {
      parent = findParent(node);
    }
    node = parent;
  }
  return path;
}

/**
 * Finds the parents of all ancestors too. The path of an event stays what it was
 * when a listener removes a part of it, which then forgets its parent.
 */
function findParent(node: EventPathNode): EventPathNode | null {
  let child: EventPathNode | null = node;
  while (child != null && child.parent === undefined) {
    const parentTarget: EventTarget | null =
      child.target[EVENT_TARGET_GET_THE_PARENT_KEY]();
    const parent = parentTarget == null ? null : getEventPathNode(parentTarget);
    child.parent = parent;
    child = parent;
  }
  return node.parent ?? null;
}

export function getEventTargetParent(target: EventTarget): EventTarget | null {
  return getEventPath(target, 2)[1]?.target ?? null;
}

/**
 * Dispatches a trusted event to the given event target. Mirrors the
 * `dispatchEvent` method on `EventTarget`: returns `false` if the event
 * was canceled (i.e. `event.defaultPrevented`), otherwise `true`.
 *
 * This should only be used by the runtime to dispatch native events to
 * JavaScript.
 *
 * When `rethrowListenerErrors` is `true`, the first error thrown by a listener
 * is rethrown synchronously once dispatch completes (matching the legacy
 * plugin system's `rethrowCaughtError` behavior). This is used by the renderer
 * for native UI events so listener errors stay catchable by React error
 * boundaries and the native event call. When omitted/`false`, listener errors
 * are reported to the global error handler per the DOM spec (used by XHR and
 * other web API event targets).
 */
export function dispatchTrustedEvent(
  eventTarget: EventTarget,
  event: Event,
  rethrowListenerErrors?: boolean,
): boolean {
  setIsTrusted(event, true);

  return eventTarget[INTERNAL_DISPATCH_METHOD_KEY](
    event,
    rethrowListenerErrors,
  );
}
