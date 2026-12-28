/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import * as Fantom from '@react-native/fantom';
import {DeviceEventEmitter, Networking} from 'react-native';

let nextRequestId = 0;

function sendRequest(): number {
  const xhr = new XMLHttpRequest();
  xhr.open('GET', 'https://example.com');
  xhr.send();
  return nextRequestId - 1;
}

Fantom.unstable_benchmark
  .suite('XMLHttpRequest', {minIterations: 50})
  .test.each(
    [1, 10, 50, 200],
    count => `send ${count} requests at once and receive the responses`,
    count => {
      const requestIds = [];
      for (let i = 0; i < count; i++) {
        requestIds.push(sendRequest());
      }
      for (const requestId of requestIds) {
        DeviceEventEmitter.emit('didReceiveNetworkResponse', [
          requestId,
          200,
          {'content-type': 'application/json'},
          'https://example.com',
        ]);
        DeviceEventEmitter.emit('didReceiveNetworkData', [requestId, '{}']);
        DeviceEventEmitter.emit('didCompleteNetworkResponse', [
          requestId,
          null,
          false,
        ]);
      }
    },
    () => ({
      beforeAll: () => {
        // Only JavaScript is measured, native code answers with the id.
        // $FlowExpectedError[cannot-write]
        Networking.sendRequest = (...args) => {
          args[8](nextRequestId++);
        };
      },
    }),
  );
