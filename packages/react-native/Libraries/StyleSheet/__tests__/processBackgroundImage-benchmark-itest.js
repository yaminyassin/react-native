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

import processBackgroundImage from '../processBackgroundImage';
import * as Fantom from '@react-native/fantom';

const DATA_URI = 'data:image/png;base64,' + 'aB0/'.repeat(12_800);
const UNQUOTED = `url(${DATA_URI})`;
const QUOTED = `url("${DATA_URI}")`;

Fantom.unstable_benchmark
  .suite('processBackgroundImage', {minIterations: 50})
  .test('parse a 50 KiB data URL', () => {
    processBackgroundImage(UNQUOTED);
  })
  .test('parse a quoted 50 KiB data URL', () => {
    processBackgroundImage(QUOTED);
  });
