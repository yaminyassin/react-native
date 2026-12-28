/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type ReadOnlyElement from '../../dom/nodes/ReadOnlyElement';

import {getNativeElementReference} from '../../dom/nodes/internals/NodeInternals';
import DOMException from '../../errors/DOMException';
import NativePointerEvents from '../specs/NativePointerEvents';

/**
 * Adds the methods with which an element captures a pointer.
 * See https://www.w3.org/TR/pointerevents3/#extensions-to-the-element-interface.
 */
export function installPointerCaptureMethods(target: interface {}): void {
  const attributes = {configurable: true, writable: true};
  Object.defineProperties(target, {
    hasPointerCapture: {...attributes, value: hasPointerCapture},
    releasePointerCapture: {...attributes, value: releasePointerCapture},
    setPointerCapture: {...attributes, value: setPointerCapture},
  });
}

function hasPointerCapture(this: ReadOnlyElement, pointerId: number): boolean {
  checkArgumentCount('hasPointerCapture', arguments.length);
  return (
    NativePointerEvents?.hasPointerCapture(
      getNativeElementReference(this),
      toPointerId(pointerId),
    ) ?? false
  );
}

function setPointerCapture(this: ReadOnlyElement, pointerId: number): void {
  checkArgumentCount('setPointerCapture', arguments.length);
  checkResult(
    NativePointerEvents?.setPointerCapture(
      getNativeElementReference(this),
      toPointerId(pointerId),
    ),
  );
}

function releasePointerCapture(this: ReadOnlyElement, pointerId: number): void {
  checkArgumentCount('releasePointerCapture', arguments.length);
  checkResult(
    NativePointerEvents?.releasePointerCapture(
      getNativeElementReference(this),
      toPointerId(pointerId),
    ),
  );
}

function checkArgumentCount(method: string, count: number): void {
  if (count < 1) {
    throw new TypeError(
      `Failed to execute '${method}' on 'Element': 1 argument required, but only 0 present.`,
    );
  }
}

/**
 * See https://webidl.spec.whatwg.org/#js-long.
 */
function toPointerId(value: number): number {
  // eslint-disable-next-line no-bitwise
  return value | 0;
}

function checkResult(result: ?number): void {
  if (result === 1) {
    throw new DOMException(
      'No active pointer with the given id is found.',
      'NotFoundError',
    );
  }
  if (result === 2) {
    throw new DOMException(
      'The element is not connected.',
      'InvalidStateError',
    );
  }
}
