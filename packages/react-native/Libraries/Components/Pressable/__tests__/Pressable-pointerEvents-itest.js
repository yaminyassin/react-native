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

import type {PressableProps} from '../Pressable';
import type {HostInstance} from 'react-native';

import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef} from 'react';
import {Pressable} from 'react-native';

describe('<Pressable> (hover with pointer events)', () => {
  /**
   * Moves over a pressable with these handlers and off it again, and returns
   * the names of the handlers that were called.
   */
  function hoverOver(names: ReadonlyArray<string>): Array<string> {
    const ref = createRef<HostInstance>();
    const calls: Array<string> = [];
    const props: PressableProps = Object.fromEntries(
      names.map(name => [name, () => calls.push(name)]),
    );

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<Pressable ref={ref} {...props} />);
    });

    const element = nullthrows(ref.current);
    Fantom.dispatchNativeEvent(element, 'onPointerEnter');
    Fantom.dispatchNativeEvent(element, 'onPointerLeave');
    return calls;
  }

  it('calls pointer handlers without hover callbacks', () => {
    const names = ['onPointerEnter', 'onPointerLeave'];

    expect(hoverOver(names)).toEqual(names);
  });

  it('calls pointer handlers before the hover callbacks', () => {
    expect(
      hoverOver([
        'onHoverIn',
        'onHoverOut',
        'onPointerEnter',
        'onPointerLeave',
      ]),
    ).toEqual(['onPointerEnter', 'onHoverIn', 'onPointerLeave', 'onHoverOut']);
  });

  it('calls each handler without its counterpart', () => {
    expect(hoverOver(['onHoverIn', 'onPointerLeave'])).toEqual([
      'onHoverIn',
      'onPointerLeave',
    ]);
    expect(hoverOver(['onHoverOut', 'onPointerEnter'])).toEqual([
      'onPointerEnter',
      'onHoverOut',
    ]);
  });

  it('calls the hover callbacks when pointer handlers throw', () => {
    const ref = createRef<HostInstance>();
    const calls: Array<string> = [];
    const fail = () => {
      throw new Error('A pointer handler failed');
    };

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <Pressable
          ref={ref}
          onHoverIn={() => calls.push('onHoverIn')}
          onHoverOut={() => calls.push('onHoverOut')}
          onPointerEnter={fail}
          onPointerLeave={fail}
        />,
      );
    });

    const element = nullthrows(ref.current);
    for (const type of ['onPointerEnter', 'onPointerLeave']) {
      expect(() => Fantom.dispatchNativeEvent(element, type)).toThrow(
        'A pointer handler failed',
      );
    }
    expect(calls).toEqual(['onHoverIn', 'onHoverOut']);
  });
});
