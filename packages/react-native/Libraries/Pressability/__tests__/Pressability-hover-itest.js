/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags shouldPressibilityUseW3CPointerEventsForHover:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {MouseEvent} from '../../Types/CoreEventTypes';
import type {HostInstance} from 'react-native';

import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef} from 'react';
import {Pressable} from 'react-native';

describe('Pressability (hover with pointer events)', () => {
  it('gives the callbacks a mouse event for the pressable', () => {
    const ref = createRef<HostInstance>();
    const calls: Array<unknown> = [];
    const record = (name: string) => (event: MouseEvent) => {
      const {clientX, clientY, pageX, pageY} = event.nativeEvent;
      calls.push([name, event.currentTarget, clientX, clientY, pageX, pageY]);
    };

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <Pressable
          ref={ref}
          onHoverIn={record('onHoverIn')}
          onHoverOut={record('onHoverOut')}
        />,
      );
    });

    const element = nullthrows(ref.current);
    Fantom.dispatchNativeEvent(element, 'onPointerEnter', {
      clientX: 10,
      clientY: 20,
    });
    Fantom.dispatchNativeEvent(element, 'onPointerLeave', {
      clientX: 30,
      clientY: 20,
    });

    expect(calls).toEqual([
      ['onHoverIn', element, 10, 20, 10, 20],
      ['onHoverOut', element, 30, 20, 30, 20],
    ]);
  });
});
