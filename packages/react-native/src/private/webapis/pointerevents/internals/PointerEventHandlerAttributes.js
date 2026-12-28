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
import type {EventCallback} from '../../dom/events/EventTarget';

import {NATIVE_NAME_BY_POINTER_EVENT_TYPE} from '../../../renderer/events/PointerEventTypes';
import {
  getEventHandlerAttribute,
  setEventHandlerAttribute,
} from '../../dom/events/EventHandlerAttributes';
import {EVENT_TARGET_LISTENER_ADDED_KEY} from '../../dom/events/internals/EventTargetInternals';
import NativePointerEvents from '../specs/NativePointerEvents';

/**
 * Adds the event handler attributes for pointer events, like `onpointerdown`.
 * See https://www.w3.org/TR/pointerevents3/#extensions-to-the-globaleventhandlers-mixin.
 *
 * The platform sends only pointer events that something listens to. So this also
 * tells it about listeners that are not props.
 */
export function installPointerEventHandlerAttributes(
  target: interface {},
): void {
  for (const type of NATIVE_NAME_BY_POINTER_EVENT_TYPE.keys()) {
    Object.defineProperty(target, `on${type}`, {
      configurable: true,
      enumerable: true,
      // $FlowExpectedError[incompatible-type] `this` is an event target.
      get: function (this: EventTarget): EventCallback | null {
        return getEventHandlerAttribute(this, type);
      },
      // $FlowExpectedError[incompatible-type]
      set: function (this: EventTarget, callback: ?EventCallback): void {
        setEventHandlerAttribute(this, type, callback);
      },
    });
  }
  Object.defineProperty(target, EVENT_TARGET_LISTENER_ADDED_KEY, {
    configurable: true,
    value: function (this: interface {}, type: string): void {
      const nativeName = NATIVE_NAME_BY_POINTER_EVENT_TYPE.get(type);
      if (nativeName == null) {
        return;
      }
      // `window` has no node, and neither has an element that is not mounted.
      const isWindow = this === globalThis;
      const node = isWindow
        ? null
        : require('../../dom/nodes/internals/NodeInternals').getNativeNodeReference(
            // $FlowExpectedError[incompatible-type] All others are nodes.
            this,
          );
      if (isWindow || node != null) {
        NativePointerEvents?.addEventListener(node, nativeName);
      }
    },
  });
}
