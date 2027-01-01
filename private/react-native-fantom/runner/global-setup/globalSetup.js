/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import type {DevToolLauncher} from '@react-native/dev-middleware';

import {
  debugJS,
  isOSS,
  validateEnvironmentVariables,
} from '../EnvironmentOptions';
import {getTestBuildOutputPath} from '../paths';
import build from './build';
import {
  createDevMiddleware,
  unstable_DefaultToolLauncher as DefaultToolLauncher,
} from '@react-native/dev-middleware';
import * as Metro from 'metro';
import {spawnSync} from 'node:child_process';
import {Server} from 'node:net';
import path from 'node:path';

export default async function globalSetup(
  globalConfig: {
    collectCoverage: boolean,
    maxWorkers: number,
    watchman: boolean,
    ...
  },
  projectConfig: {...},
): Promise<void> {
  process.env.__FANTOM_RUN_ID__ ??= `run-${Date.now()}`;

  validateEnvironmentVariables();

  // Jest skips global setup for discovery and empty selections. Wait until
  // we know a tester is needed, then build it before starting Metro.
  if (isOSS && process.env.REACT_NATIVE_CI_USE_PREBUILT_FANTOM_TESTER !== '1') {
    const jobs = Number(process.env.CMAKE_BUILD_PARALLEL_LEVEL);
    const result = spawnSync('bash', ['build.sh', '--if-needed'], {
      cwd: path.resolve(__dirname, '../..'),
      stdio: 'inherit',
      env: {
        ...process.env,
        CMAKE_BUILD_PARALLEL_LEVEL: String(
          Number.isInteger(jobs) && jobs > 0
            ? Math.min(jobs, globalConfig.maxWorkers)
            : globalConfig.maxWorkers,
        ),
      },
    });
    if (result.error != null) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(
        `Fantom build failed (${result.signal ?? result.status})`,
      );
    }
  }

  await startMetroServer(globalConfig.maxWorkers, globalConfig.watchman);

  if (!isOSS) {
    await build(globalConfig.collectCoverage, {
      LLVM_PROFILE_FILE: globalConfig.collectCoverage
        ? getTestBuildOutputPath() + 'fantom.profraw'
        : undefined,
    });
  }
}

async function startMetroServer(maxWorkers: number, watchman: boolean) {
  const config = await Metro.loadConfig({
    config: path.resolve(__dirname, '..', '..', 'config', 'metro.config.js'),
  });

  // We need to reuse the same port across runs because can only set environment
  // variables for workers in the first one.
  if (process.env.__FANTOM_METRO_PORT__ == null) {
    const availablePort = await findAvailablePort();
    process.env.__FANTOM_METRO_PORT__ = String(availablePort);
  }

  // Metro has its own worker pool and file map. Apply Jest's limits to both
  // without raising a lower limit set by the Metro config.
  const metroConfig = {
    ...config,
    maxWorkers: Math.min(config.maxWorkers, maxWorkers),
    resolver: {
      ...config.resolver,
      useWatchman: config.resolver.useWatchman && watchman,
    },
    server: {
      ...config.server,
      port: Number(process.env.__FANTOM_METRO_PORT__),
    },
  };

  const serverBaseUrl = `http://localhost:${metroConfig.server.port}`;
  const devToolLauncher: DevToolLauncher = {
    launchDebuggerAppWindow: async (url: string) => {
      if (debugJS) {
        await DefaultToolLauncher.launchDebuggerAppWindow(url, {
          allowInTests: true,
        });
      }
    },
  };

  const {
    middleware: devMiddleware,
    websocketEndpoints: debuggerWebsocketEndpoints,
  } = createDevMiddleware({
    serverBaseUrl,
    unstable_toolLauncher: devToolLauncher,
    unstable_experiments: {
      enableStandaloneFuseboxShell: false,
    },
  });

  const server = await Metro.runServer(metroConfig, {
    unstable_priorityMiddleware: [devMiddleware],
    waitForBundler: true,
    watch: true,
    websocketEndpoints: {
      ...debuggerWebsocketEndpoints,
    },
  });

  // $FlowExpectedError[prop-missing]
  globalThis.__FANTOM_METRO_SERVER__ = server;
}

async function findAvailablePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = new Server();
    server.listen(0, 'localhost', undefined, () => {
      const port = server.address().port;
      server.close(error => {
        if (error != null) {
          reject(error);
        } else {
          resolve(port);
        }
      });
    });
    server.on('error', reject);
  });
}
