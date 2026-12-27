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

describe('fetch', () => {
  it('leaves the Fetch API of the host alone', () => {
    const host = {
      fetch: () => {},
      Headers: class {},
      Request: class {},
      Response: class {},
    };
    for (const name of Object.keys(host)) {
      (global as $FlowFixMe)[name] = host[name];
    }

    const {Headers, Request, Response, fetch} = require('../fetch');

    expect({Headers, Request, Response, fetch}).toEqual(host);
    expect(global.fetch).toBe(host.fetch);
  });
});
