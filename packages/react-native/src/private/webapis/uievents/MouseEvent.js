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
 * This module implements the `MouseEvent` interface.
 * See https://w3c.github.io/uievents/#interface-mouseevent and
 * https://drafts.csswg.org/cssom-view/#extensions-to-the-mouseevent-interface.
 */

import type EventTarget from '../dom/events/EventTarget';
import type {MouseEventValues} from './internals/MouseEventInternals';
import type {UIEventInit} from './UIEvent';

import setWebInterfaceToStringTag from '../webidl/setWebInterfaceToStringTag';
import {EVENT_INIT_VALUES_KEY} from './internals/MouseEventInternals';
import UIEvent from './UIEvent';

export interface MouseEventInit extends UIEventInit {
  readonly altKey?: boolean;
  readonly button?: number;
  readonly buttons?: number;
  readonly clientX?: number;
  readonly clientY?: number;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly movementX?: number;
  readonly movementY?: number;
  readonly relatedTarget?: EventTarget | null;
  readonly screenX?: number;
  readonly screenY?: number;
  readonly shiftKey?: boolean;
}

export default class MouseEvent extends UIEvent {
  __values: MouseEventValues;

  constructor(type: string, options?: ?MouseEventInit) {
    super(type, options);

    // $FlowExpectedError[prop-missing] An internal option.
    this.__values = options?.[EVENT_INIT_VALUES_KEY] ?? {
      altKey: Boolean(options?.altKey),
      button: Number(options?.button ?? 0),
      buttons: Number(options?.buttons ?? 0),
      clientX: Number(options?.clientX ?? 0),
      clientY: Number(options?.clientY ?? 0),
      ctrlKey: Boolean(options?.ctrlKey),
      metaKey: Boolean(options?.metaKey),
      movementX: Number(options?.movementX ?? 0),
      movementY: Number(options?.movementY ?? 0),
      relatedTarget: options?.relatedTarget,
      screenX: Number(options?.screenX ?? 0),
      screenY: Number(options?.screenY ?? 0),
      shiftKey: Boolean(options?.shiftKey),
    };
  }

  // $FlowFixMe[unsafe-getters-setters]
  get altKey(): boolean {
    return this.__values.altKey ?? false;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get button(): number {
    return this.__values.button ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get buttons(): number {
    return this.__values.buttons ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get clientX(): number {
    return this.__values.clientX ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get clientY(): number {
    return this.__values.clientY ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get ctrlKey(): boolean {
    return this.__values.ctrlKey ?? false;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get metaKey(): boolean {
    return this.__values.metaKey ?? false;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get movementX(): number {
    return this.__values.movementX ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get movementY(): number {
    return this.__values.movementY ?? 0;
  }

  // Only the host platform knows the offset to the target. For other events it
  // is the same as `pageX`, as in a browser.
  // $FlowFixMe[unsafe-getters-setters]
  get offsetX(): number {
    return this.__values.offsetX ?? this.pageX;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get offsetY(): number {
    return this.__values.offsetY ?? this.pageY;
  }

  // A surface does not scroll as a whole, so the page is the viewport.
  // $FlowFixMe[unsafe-getters-setters]
  get pageX(): number {
    return this.clientX;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get pageY(): number {
    return this.clientY;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get relatedTarget(): EventTarget | null {
    return this.__values.relatedTarget ?? null;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get screenX(): number {
    return this.__values.screenX ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get screenY(): number {
    return this.__values.screenY ?? 0;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get shiftKey(): boolean {
    return this.__values.shiftKey ?? false;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get x(): number {
    return this.clientX;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get y(): number {
    return this.clientY;
  }

  getModifierState(key: string): boolean {
    if (arguments.length < 1) {
      throw new TypeError(
        "Failed to execute 'getModifierState' on 'MouseEvent': 1 argument required, but only 0 present.",
      );
    }
    switch (key) {
      case 'Alt':
        return this.altKey;
      case 'Control':
        return this.ctrlKey;
      case 'Meta':
        return this.metaKey;
      case 'Shift':
        return this.shiftKey;
      default:
        return false;
    }
  }
}

// Properties should be enumerable.
// $FlowExpectedError[cannot-write]
Object.defineProperties(MouseEvent.prototype, {
  altKey: {enumerable: true},
  button: {enumerable: true},
  buttons: {enumerable: true},
  clientX: {enumerable: true},
  clientY: {enumerable: true},
  ctrlKey: {enumerable: true},
  metaKey: {enumerable: true},
  movementX: {enumerable: true},
  movementY: {enumerable: true},
  offsetX: {enumerable: true},
  offsetY: {enumerable: true},
  pageX: {enumerable: true},
  pageY: {enumerable: true},
  relatedTarget: {enumerable: true},
  screenX: {enumerable: true},
  screenY: {enumerable: true},
  shiftKey: {enumerable: true},
  x: {enumerable: true},
  y: {enumerable: true},
  getModifierState: {enumerable: true},
});

setWebInterfaceToStringTag(MouseEvent.prototype, 'MouseEvent');
