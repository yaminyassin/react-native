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
 * This module implements the `UIEvent` interface.
 * See https://w3c.github.io/uievents/#interface-uievent.
 */

import type {EventInit} from '../dom/events/Event';

import Event from '../dom/events/Event';
import setWebInterfaceToStringTag from '../webidl/setWebInterfaceToStringTag';

export interface UIEventInit extends EventInit {
  readonly detail?: number;
  readonly view?: unknown;
}

export default class UIEvent extends Event {
  _detail: number;
  _view: unknown;

  constructor(type: string, options?: ?UIEventInit) {
    super(type, options);

    this._detail = Number(options?.detail ?? 0);
    this._view = options?.view ?? null;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get detail(): number {
    return this._detail;
  }

  // $FlowFixMe[unsafe-getters-setters]
  get view(): unknown {
    return this._view;
  }
}

// Properties should be enumerable.
// $FlowExpectedError[cannot-write]
Object.defineProperties(UIEvent.prototype, {
  detail: {enumerable: true},
  view: {enumerable: true},
});

setWebInterfaceToStringTag(UIEvent.prototype, 'UIEvent');
