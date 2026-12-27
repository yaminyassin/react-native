/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags useSharedAnimatedBackend:*
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {FlatList, HostInstance, ViewProps} from 'react-native';

import AnimatedProps from '../../../../Libraries/Animated/nodes/AnimatedProps';
import * as ReactNativeFeatureFlags from '../../featureflags/ReactNativeFeatureFlags';
import NativeAnimatedHelper from '../NativeAnimatedHelper';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef, useImperativeHandle, useRef} from 'react';
import {Animated, View, findNodeHandle} from 'react-native';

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

  test('move to a new view that the `ref` was not called with', () => {
    component ReplaceableView(
      ref: React.RefSetter<HostInstance | null>,
      viewKey: string,
      ...props: ViewProps
    ) {
      const viewRef = useRef<HostInstance | null>(null);
      // Without dependencies that change, the `ref` keeps the first view.
      useImperativeHandle(ref, () => viewRef.current, []);
      return <View {...props} key={viewKey} ref={viewRef} />;
    }
    const AnimatedReplaceableView =
      Animated.createAnimatedComponent(ReplaceableView);
    const opacity = new Animated.Value(0, {useNativeDriver: true});
    const root = Fantom.createRoot();
    const render = (viewKey: string) => {
      Fantom.runTask(() => {
        root.render(
          <AnimatedReplaceableView
            hitSlop={{top: 1}}
            style={{opacity}}
            viewKey={viewKey}
          />,
        );
      });
    };

    render('first');
    render('second');

    const view = root.document.documentElement?.firstElementChild;
    expect(connectSpy.mock.lastCall?.[1]).toBe(
      findNodeHandle(nullthrows(view)),
    );
    Fantom.runWorkLoop();
  });

  test('move to the new view of a text that becomes pressable', () => {
    const opacity = new Animated.Value(0, {useNativeDriver: true});
    const root = Fantom.createRoot();
    const render = (onPress?: () => void) => {
      Fantom.runTask(() => {
        root.render(
          <Animated.Text onPress={onPress} style={{opacity}}>
            {'a'}
            {'b'}
          </Animated.Text>,
        );
      });
      return nullthrows(root.document.documentElement?.firstElementChild);
    };

    const previousView = render();
    const view = render(() => {});
    expect(view).not.toBe(previousView);
    expect(connectSpy.mock.lastCall?.[1]).toBe(findNodeHandle(view));
    Fantom.runWorkLoop();
  });

  describe('of a view with several children', () => {
    // JSX creates a new `children` array in every render.
    function createRenderer() {
      const root = Fantom.createRoot();
      return (props: React.PropsOf<Animated.View>) => {
        Fantom.runTask(() => {
          root.render(
            <Animated.View {...props}>
              <View />
              <View />
            </Animated.View>,
          );
        });
      };
    }

    function createNativeValue(): Animated.Value {
      return new Animated.Value(0, {useNativeDriver: true});
    }

    test('are kept when it renders again', () => {
      const opacity = createNativeValue();
      const ref = jest.fn();
      const render = createRenderer();

      render({ref, style: {opacity}});
      render({ref, style: {opacity}});
      render({ref, style: {opacity, width: 10}});

      // Without the shared backend, every render replaces them.
      const isShared = ReactNativeFeatureFlags.useSharedAnimatedBackend();
      expect(connectSpy).toBeCalledTimes(isShared ? 1 : 3);
      expect(disconnectSpy).toBeCalledTimes(isShared ? 0 : 2);
      expect(ref).toBeCalledTimes(isShared ? 1 : 5);
      Fantom.runWorkLoop();
    });

    test('are replaced when its animated value changes', () => {
      const ref = jest.fn();
      const render = createRenderer();

      render({ref, style: {opacity: createNativeValue()}});
      render({ref, style: {opacity: createNativeValue()}});

      expect(connectSpy).toBeCalledTimes(2);
      expect(disconnectSpy).toBeCalledTimes(1);

      // Dropping the previous nodes enqueues more tasks.
      Fantom.runWorkLoop();
    });

    test('are kept when only its `ref` changes', () => {
      const opacity = createNativeValue();
      const refs = [jest.fn(), jest.fn()];
      const render = createRenderer();

      render({ref: refs[0], style: {opacity}});
      expect(refs[0]).toBeCalledTimes(1);
      render({ref: refs[1], style: {opacity}});

      expect(refs[0]).toBeCalledTimes(2);
      expect(refs[0]).toHaveBeenLastCalledWith(null);
      expect(refs[1]).toBeCalledTimes(1);
      expect(refs[1]).not.toBeCalledWith(null);
    });

    test('include a new `Animated.event`', () => {
      const addSpy = jest
        .spyOn(NativeAnimatedHelper.API, 'addAnimatedEventToView')
        .mockImplementation(() => {});
      const removeSpy = jest
        .spyOn(NativeAnimatedHelper.API, 'removeAnimatedEventFromView')
        .mockImplementation(() => {});
      const value = createNativeValue();
      const createEvent = () =>
        Animated.event([{nativeEvent: {locationX: value}}], {
          useNativeDriver: true,
        });
      const render = createRenderer();

      render({onTouchMove: createEvent()});
      expect(addSpy).toBeCalledTimes(1);
      expect(removeSpy).not.toBeCalled();

      render({onTouchMove: createEvent()});
      expect(addSpy).toBeCalledTimes(2);
      expect(removeSpy).toBeCalledTimes(1);
    });
  });
});

// On Android, `onRefresh` wraps the scroll view of a list, which replaces the
// native view. The `ref` of the list stays the same.
describe('a list whose native scroll view is replaced', () => {
  const onRefresh = () => {};

  function createRenderer(
    animatedProps: Readonly<{
      onScroll?: ReturnType<typeof Animated.event>,
      style?: {opacity: Animated.Value},
    }>,
  ) {
    const root = Fantom.createRoot();
    const listRef = createRef<FlatList<string>>();
    return {
      root,
      // Returns the native scroll view.
      render(data: ReadonlyArray<string>, isRefreshable: boolean) {
        Fantom.runTask(() => {
          root.render(
            <Animated.FlatList
              {...animatedProps}
              data={data}
              onRefresh={isRefreshable ? onRefresh : undefined}
              ref={listRef}
              refreshing={false}
              renderItem={() => null}
            />,
          );
        });
        return nullthrows(listRef.current?.getNativeScrollRef());
      },
    };
  }

  for (const [name, dataBefore, isRefreshableBefore] of [
    ['when `onRefresh` appears with the first data', [], false],
    ['when `onRefresh` disappears with new data', ['a'], true],
  ]) {
    test(`keeps an event that was created once ${name}`, () => {
      const scrollY = new Animated.Value(0);
      const onScroll = Animated.event(
        [{nativeEvent: {contentOffset: {y: scrollY}}}],
        {useNativeDriver: true},
      );
      const {render} = createRenderer({onScroll});

      const previousScrollView = render(dataBefore, isRefreshableBefore);
      const scrollView = render(['b'], !isRefreshableBefore);
      expect(scrollView).not.toBe(previousScrollView);

      const listener = jest.fn();
      scrollY.addListener(listener);
      Fantom.scrollTo(scrollView, {x: 0, y: 100});
      expect(listener.mock.calls).toEqual([[{value: 100}]]);
    });

    test(`keeps its natively animated style ${name}`, () => {
      const opacity = new Animated.Value(0, {useNativeDriver: true});
      const {render, root} = createRenderer({style: {opacity}});

      const previousScrollView = render(dataBefore, isRefreshableBefore);
      const scrollView = render(['b'], !isRefreshableBefore);
      expect(scrollView).not.toBe(previousScrollView);

      Fantom.runTask(() => {
        Animated.timing(opacity, {
          toValue: 0.5,
          duration: 100,
          useNativeDriver: true,
        }).start();
      });
      Fantom.unstable_produceFramesForDuration(200);
      Fantom.runWorkLoop();
      const view = root.document.documentElement?.firstElementChild;
      expect(
        Fantom.unstable_getDirectManipulationProps(nullthrows(view)).opacity,
      ).toBe(0.5);
    });
  }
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
