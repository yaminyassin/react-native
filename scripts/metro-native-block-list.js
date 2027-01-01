/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @check-jsdoc
 * @flow strict-local
 * @format
 */

'use strict';

const path = require('node:path');

// Match the directory itself so Metro can skip it before reading its
// contents or installing a watcher. Fantom writes live entry points in
// .out, outside its native build tree.
/** @type {Array<RegExp>} */
module.exports = [
  'private/react-native-fantom/build',
  'packages/react-native/ReactAndroid/build',
  'packages/react-native/ReactAndroid/.cxx',
  'packages/react-native/ReactAndroid/hermes-engine/build',
  'packages/react-native/ReactAndroid/hermes-engine/.cxx',
  'packages/react-native/sdks/hermes',
  'packages/rn-tester/android/app/build',
  'packages/rn-tester/android/app/.cxx',
].map(dir => {
  const pattern = path
    .resolve(__dirname, '..', dir)
    .split(path.sep)
    .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[/\\\\]');
  return new RegExp('^' + pattern + '(?:[/\\\\]|$)');
});
