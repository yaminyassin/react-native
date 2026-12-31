/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

const mockLoadConfig = jest.fn();
const mockRunServer = jest.fn();
jest.mock('metro', () => ({
  loadConfig: mockLoadConfig,
  runServer: mockRunServer,
}));
jest.mock('@react-native/dev-middleware', () => ({
  createDevMiddleware: () => ({}),
}));
jest.mock('../../EnvironmentOptions', () => ({
  isOSS: true,
  validateEnvironmentVariables: jest.fn(),
}));
jest.mock('../build', () => jest.fn());

const globalSetup = require('../globalSetup').default;

describe('Fantom Metro server', () => {
  beforeEach(() => {
    jest.replaceProperty(process, 'env', {
      ...process.env,
      __FANTOM_METRO_PORT__: '8081',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it.each([
    [1, false, 10, true, 1, false],
    [2, true, 10, true, 2, true],
    [16, true, 4, false, 4, false],
  ])(
    'respects Jest (%i workers, Watchman %s) and Metro (%i workers, Watchman %s)',
    async (maxWorkers, watchman, workers, enabled, expected, useWatchman) => {
      mockLoadConfig.mockResolvedValue({
        maxWorkers: workers,
        resolver: {useWatchman: enabled},
        server: {},
      });

      await globalSetup({collectCoverage: false, maxWorkers, watchman}, {});

      expect(mockRunServer).toHaveBeenCalledWith(
        expect.objectContaining({
          maxWorkers: expected,
          resolver: {useWatchman},
          server: {port: 8081},
        }),
        expect.objectContaining({watch: true}),
      );
    },
  );
});
