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

import AnimatedProps from '../../../../Libraries/Animated/nodes/AnimatedProps';
import NativeAnimatedHelper from '../NativeAnimatedHelper';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {Animated} from 'react-native';

describe('native view connections', () => {
  let connectSpy: JestMockFn<Array<unknown>, void>;
  let disconnectSpy: JestMockFn<Array<unknown>, void>;

  beforeEach(() => {
    connectSpy = jest
      .spyOn(NativeAnimatedHelper.API, 'connectAnimatedNodeToView')
      .mockImplementation(() => {});
    disconnectSpy = jest
      .spyOn(NativeAnimatedHelper.API, 'disconnectAnimatedNodeFromView')
      .mockImplementation(() => {});
  });

  afterEach(() => jest.restoreAllMocks());

  test('connects and disconnects views', () => {
    const opacity = new Animated.Value(0);

    const root = Fantom.createRoot();

    Fantom.runTask(() => {
      root.render(<Animated.View style={{opacity}} />);
    });
    expect(connectSpy).not.toBeCalled();
    expect(disconnectSpy).not.toBeCalled();

    Fantom.runTask(() => {
      Animated.timing(opacity, {
        toValue: 1,
        duration: 1000,
        useNativeDriver: true,
      }).start();
    });
    expect(connectSpy).toBeCalledTimes(1);
    expect(disconnectSpy).not.toBeCalled();

    Fantom.runTask(() => {
      root.destroy();
    });

    expect(connectSpy).toBeCalledTimes(1);
    expect(disconnectSpy).toBeCalledTimes(1);

    // TODO: investigate why previous task enqueues more tasks.
    Fantom.runWorkLoop();
  });
});

describe('AnimatedProps#__getValueWithStaticProps', () => {
  test('replaces nodes and keeps the static values of the supplied props', () => {
    const value = new Animated.Value(0.5);
    const list = [1, null, {value}];
    const event = Animated.event([], {useNativeDriver: true});
    const animatedProps = new AnimatedProps(
      {
        testID: 'before',
        onPress: null,
        value,
        list,
        onScroll: event,
        style: {width: 1, color: null, opacity: value},
      },
      jest.fn(),
    );

    const onPress = () => {};
    const {onScroll, ...rest} = animatedProps.__getValueWithStaticProps({
      testID: 'after',
      onPress,
      value,
      list,
      onScroll: event,
      style: [{width: 2, color: 'red'}, {opacity: value}],
    });
    expect(typeof onScroll).toBe('function');
    expect(rest).toEqual({
      testID: 'after',
      onPress,
      value: 0.5,
      list: [1, null, {value: 0.5}],
      style: {width: 2, color: 'red', opacity: 0.5},
    });
  });

  test('flattens `style` if there was none before', () => {
    const animatedProps = new AnimatedProps({}, jest.fn());
    expect(
      animatedProps.__getValueWithStaticProps({
        style: [{width: 1}, {width: 2}],
      }),
    ).toEqual({style: {width: 2}});
  });
});

describe('AnimatedProps#__getNativeAnimatedEventTuples', () => {
  test('returns only events with the native driver', () => {
    const onScroll = Animated.event([], {useNativeDriver: true});
    const animatedProps = new AnimatedProps(
      {
        testID: 'foo',
        onPress: () => {},
        onLayout: null,
        onTouchMove: Animated.event([], {useNativeDriver: false}),
        onScroll,
      },
      jest.fn(),
    );
    const tuples = animatedProps.__getNativeAnimatedEventTuples();
    expect(tuples.length).toBe(1);
    expect(tuples[0][0]).toBe('onScroll');
    expect(tuples[0][1]).toBe(onScroll);
  });
});

describe('AnimatedProps#__getValue', () => {
  function getValue(inputProps: {[key: string]: unknown}) {
    const animatedProps = new AnimatedProps(inputProps, jest.fn());
    return animatedProps.__getValue();
  }

  test('returns original `style` if it has no nodes', () => {
    const style = {color: 'red'};
    expect(getValue({style}).style).toBe(style);
  });

  test('returns original `style` for invalid style values', () => {
    const values = [undefined, null, function () {}, true, 123, 'foo'];
    for (const value of values) {
      expect(getValue({style: value})).toEqual({style: value});
    }
  });
});
