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

const blockList = require('../metro-native-block-list');
const path = require('node:path');

function isBlocked(file: string): boolean {
  return blockList.some(pattern => pattern.test(file));
}

describe('Metro native build exclusions', () => {
  const root = path.resolve(__dirname, '../..');

  it.each([
    'private/react-native-fantom/build',
    'private/react-native-fantom/build/third-party/skia/package.json',
    'packages/react-native/ReactAndroid/build/generated/data.json',
    'packages/react-native/ReactAndroid/hermes-engine/build/data.json',
    'packages/react-native/ReactAndroid/.cxx/Debug/index.json',
    'packages/react-native/ReactAndroid/hermes-engine/.cxx',
    'packages/rn-tester/android/app/build/generated/index.json',
    'packages/rn-tester/android/app/.cxx',
    'packages/react-native/sdks/hermes/test/example.js',
  ])('skips native files in %s', file => {
    const absolutePath = path.resolve(root, file);
    expect(isBlocked(absolutePath)).toBe(true);
    expect(isBlocked(absolutePath.replaceAll('/', '\\'))).toBe(true);
    expect(isBlocked(absolutePath.replaceAll('\\', '/'))).toBe(true);
  });

  it.each([
    'private/react-native-fantom/.out/js-builds/run-1/View-itest.js',
    'private/react-native-fantom/build.sh',
    'packages/react-native/ReactAndroid/build.gradle.kts',
    'packages/react-native/ReactAndroid/xcxx/example.js',
    'packages/react-native/sdks/hermes-engine/index.js',
    'fixtures/private/react-native-fantom/build/index.js',
  ])('keeps %s visible', file => {
    expect(isBlocked(path.resolve(root, file))).toBe(false);
  });
});
