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
 * The events of the shared pointer events backend, spelled like in their props:
 * `onPointerDown`.
 */
export const POINTER_EVENT_NAMES: ReadonlyArray<string> = [
  'PointerOver',
  'PointerEnter',
  'PointerDown',
  'PointerRawUpdate',
  'PointerMove',
  'PointerUp',
  'PointerCancel',
  'PointerOut',
  'PointerLeave',
  'GotPointerCapture',
  'LostPointerCapture',
  'Click',
  'AuxClick',
  'ContextMenu',
];

/**
 * Has `topPointerDown` for `pointerdown`.
 */
export const NATIVE_NAME_BY_POINTER_EVENT_TYPE: ReadonlyMap<string, string> =
  new Map(POINTER_EVENT_NAMES.map(name => [name.toLowerCase(), `top${name}`]));
