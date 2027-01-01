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
const mockSpawnSync = jest.fn();
jest.mock('node:child_process', () => ({
  ...jest.requireActual('node:child_process'),
  spawnSync: mockSpawnSync,
}));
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
      REACT_NATIVE_CI_USE_PREBUILT_FANTOM_TESTER: '1',
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it.each([
    [undefined, '2'],
    ['4', '2'],
    ['1', '1'],
  ])(
    'builds before Metro with a native limit of %s',
    async (limit, expected) => {
      delete process.env.REACT_NATIVE_CI_USE_PREBUILT_FANTOM_TESTER;
      if (limit == null) {
        delete process.env.CMAKE_BUILD_PARALLEL_LEVEL;
      } else {
        process.env.CMAKE_BUILD_PARALLEL_LEVEL = limit;
      }
      mockSpawnSync.mockImplementationOnce(() => {
        expect(mockRunServer).not.toHaveBeenCalled();
        return {status: 0};
      });
      mockLoadConfig.mockResolvedValue({
        maxWorkers: 4,
        resolver: {useWatchman: false},
        server: {},
      });
      await globalSetup(
        {collectCoverage: false, maxWorkers: 2, watchman: false},
        {},
      );
      expect(mockSpawnSync).toHaveBeenCalledWith(
        'bash',
        ['build.sh', '--if-needed'],
        expect.objectContaining({
          env: expect.objectContaining({CMAKE_BUILD_PARALLEL_LEVEL: expected}),
        }),
      );
      expect(mockRunServer).toHaveBeenCalledTimes(1);
    },
  );

  it('does not start Metro if the native build fails', async () => {
    delete process.env.REACT_NATIVE_CI_USE_PREBUILT_FANTOM_TESTER;
    mockSpawnSync.mockReturnValueOnce({status: 1});
    await expect(
      globalSetup({collectCoverage: false, maxWorkers: 2, watchman: false}, {}),
    ).rejects.toThrow('Fantom build failed');
    expect(mockRunServer).not.toHaveBeenCalled();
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
      expect(mockSpawnSync).not.toHaveBeenCalled();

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
