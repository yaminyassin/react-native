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
import * as React from 'react';
import {Text, TextInput, View} from 'react-native';

let root;
let count = 0;
let fields: React.Node;

function renderForm(): void {
  Fantom.runTask(() =>
    root.render(
      <View>
        <Text>{count}</Text>
        {fields}
      </View>,
    ),
  );
}

Fantom.unstable_benchmark.suite('TextInput').test.each(
  [1, 10, 100, 500],
  n => `update a counter beside ${n.toString()} text inputs`,
  () => {
    count++;
    renderForm();
  },
  n => ({
    beforeAll: () => {
      fields = [...Array(n).keys()].map(i => (
        <TextInput key={i} value={`Value of the text input ${i}`} />
      ));
    },
    beforeEach: () => {
      root = Fantom.createRoot();
      renderForm();
    },
    afterEach: () => {
      root.destroy();
    },
  }),
);
