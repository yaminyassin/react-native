/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict
 * @format
 */

import type AbortSignal from '../AbortSignal';

const ABORT_ALGORITHMS_KEY = Symbol('abortAlgorithms');

/**
 * Registers a function to call when the signal is aborted, before the listeners
 * of its `abort` event. No listener can prevent it.
 * @see https://dom.spec.whatwg.org/#abortsignal-add
 */
export function addAbortAlgorithm(
  signal: AbortSignal,
  algorithm: () => void,
): void {
  // $FlowExpectedError[prop-missing]
  (signal[ABORT_ALGORITHMS_KEY] ??= []).push(algorithm);
}

export function runAbortAlgorithms(signal: AbortSignal): void {
  // $FlowExpectedError[prop-missing]
  const algorithms: ?Array<() => void> = signal[ABORT_ALGORITHMS_KEY];
  // $FlowExpectedError[prop-missing]
  signal[ABORT_ALGORITHMS_KEY] = null;
  algorithms?.forEach(algorithm => algorithm());
}
