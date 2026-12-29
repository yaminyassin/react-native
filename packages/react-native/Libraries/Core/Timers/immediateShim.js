/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 * @deprecated
 */

'use strict';

// Microtasks run in FIFO order. Only IDs strictly between the last
// processed ID and the next ID are still pending.
let nextImmediateID = 1;
let lastProcessedID = 0;
const clearedImmediates: Set<number> = new Set();

/**
 * Shim the setImmediate API on top of queueMicrotask.
 * @param {function} func Callback to be invoked before the end of the
 * current JavaScript execution loop.
 */
export function setImmediate<TArgs extends Array<unknown>>(
  callback: (...args: TArgs) => unknown,
  ...args: TArgs
): number {
  if (arguments.length < 1) {
    throw new TypeError(
      'setImmediate must be called with at least one argument (a function to call)',
    );
  }
  if (typeof callback !== 'function') {
    throw new TypeError(
      'The first argument to setImmediate must be a function.',
    );
  }

  const id = nextImmediateID++;

  global.queueMicrotask(() => {
    lastProcessedID = id;
    if (!clearedImmediates.delete(id)) {
      callback.apply(undefined, args);
    }
  });

  return id;
}

/**
 * @param {number} immediateID The ID of the immediate to be cleared.
 */
export function clearImmediate(immediateID: number) {
  if (
    Number.isInteger(immediateID) &&
    immediateID > lastProcessedID &&
    immediateID < nextImmediateID
  ) {
    clearedImmediates.add(immediateID);
  }
}
