/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

'use strict';

const os = require('node:os');

describe('Fantom default workers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [16, 6, 3],
    [16, 1, 1],
    [2, 6, 1],
    [1, 0, 1],
    [8, 0, 7],
    [64, 64, 16],
  ])('uses %i CPUs and a %i GiB constraint', (cpus, gib, expected) => {
    jest.spyOn(os, 'availableParallelism').mockReturnValue(cpus);
    jest.spyOn(process, 'constrainedMemory').mockReturnValue(gib * 1024 ** 3);
    jest.isolateModules(() => {
      expect(require('../jest.config').maxWorkers).toBe(expected);
    });
  });
});
