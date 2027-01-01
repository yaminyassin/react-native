/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @check-jsdoc
 * @flow strict
 * @format
 */

'use strict';

// Third-party native sources and build outputs can contain package.json
// files, generated code and headers. Skip them even on non-watch runs.
/** @type {ReadonlyArray<string>} */
module.exports = [
  '<rootDir>/private/react-native-fantom/build/',
  '<rootDir>/private/react-native-fantom/[.]out/',
  '<rootDir>/packages/react-native/ReactAndroid/build/',
  '<rootDir>/packages/react-native/ReactAndroid/[.]cxx/',
  '<rootDir>/packages/react-native/ReactAndroid/hermes-engine/build/',
  '<rootDir>/packages/react-native/ReactAndroid/hermes-engine/[.]cxx/',
  '<rootDir>/packages/react-native/sdks/hermes/',
  '<rootDir>/packages/rn-tester/android/app/build/',
  '<rootDir>/packages/rn-tester/android/app/[.]cxx/',
];
