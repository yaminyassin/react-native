/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags useSharedAnimatedBackend:* animatedShouldSyncValueBeforeStartCallback:* animatedDeferStartOfTimingAnimations:*
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {HostInstance} from 'react-native';

import * as ReactNativeFeatureFlags from '../../../src/private/featureflags/ReactNativeFeatureFlags';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {Activity, Fragment, StrictMode, createRef, useMemo} from 'react';
import {
  Animated,
  Easing,
  Pressable,
  View,
  useAnimatedValue,
} from 'react-native';

// Deferred start outputs the initial value on the first animation frame and
// re-anchors timing on the second. This delays animation progress by one
// frame interval (~16ms at 60 fps).
const DEFERRED_START_MS =
  ReactNativeFeatureFlags.animatedDeferStartOfTimingAnimations() ? 16 : 0;

test('moving box by 100 points', () => {
  let _translateX;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const translateX = useAnimatedValue(0);
    _translateX = translateX;
    return (
      <Animated.View
        ref={viewRef}
        style={[
          {
            width: 100,
            height: 100,
          },
          {transform: [{translateX}]},
        ]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  expect(viewElement.getBoundingClientRect().x).toBe(0);

  Fantom.runTask(() => {
    Animated.timing(_translateX, {
      toValue: 100,
      duration: 1000, // 1 second
      useNativeDriver: true,
    }).start();
  });

  Fantom.unstable_produceFramesForDuration(500 + DEFERRED_START_MS);

  // shadow tree is not synchronised yet, position X is still 0.
  expect(viewElement.getBoundingClientRect().x).toBe(0);

  const transform =
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

  // direct manipulation has been applied. 50% through the animation
  // and with linear animation, that is position X = 50.
  expect(transform.translateX).toBeCloseTo(50, 0.001);

  Fantom.unstable_produceFramesForDuration(500);

  // Animation is completed now. C++ Animated will commit the final position to the shadow tree.
  // TODO(T232605345): this shouldn't be necessary once we fix Android's race condition.
  Fantom.runWorkLoop();
  expect(viewElement.getBoundingClientRect().x).toBe(100);
});

// A native-driven interpolation with a custom `easing` should follow the easing
// curve, not run linearly. The driver animates linearly 0 -> 1; the eased
// interpolation maps it to translateX 0 -> 100 with Easing.quad (t^2). At the
// midpoint (driver = 0.5) the eased value is 0.5^2 * 100 = 25 (a linear mapping
// would be 50). The easing is baked into the native interpolation config as an
// `easingStops` lookup table, so the native driver reproduces the curve.
test('native-driven interpolation honors custom easing', () => {
  let _progress;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const progress = useAnimatedValue(0);
    _progress = progress;
    const translateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 100],
      easing: Easing.quad,
    });
    return (
      <Animated.View
        ref={viewRef}
        style={[{width: 100, height: 100}, {transform: [{translateX}]}]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  Fantom.runTask(() => {
    Animated.timing(_progress, {
      toValue: 1,
      duration: 1000, // 1 second
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  });

  Fantom.unstable_produceFramesForDuration(500 + DEFERRED_START_MS);

  const transform =
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

  // Driver is 50% through (linear timing), but the interpolation's quad easing
  // reshapes it: 0.5^2 * 100 = 25, not the linear 50.
  expect(transform.translateX).toBeCloseTo(25, 0.001);

  Fantom.unstable_produceFramesForDuration(500);

  // Animation complete; final committed position is the full 100.
  Fantom.runWorkLoop();
  expect(viewElement.getBoundingClientRect().x).toBe(100);
});

// When the easing leaves [0, 1] (Easing.back dips below 0 early), that excursion
// must be preserved even under `extrapolate: 'clamp'`. The driver runs 0 -> 1, so
// the input is always in range — `clamp` should only affect out-of-range *input*,
// never the easing's own excursion. Pre-fix the native driver clamped it away
// (translateX pinned to 0); JS keeps it negative. This guards that parity.
test('native-driven interpolation preserves easing overshoot under clamp', () => {
  let _progress;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const progress = useAnimatedValue(0);
    _progress = progress;
    const translateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 100],
      easing: Easing.back(),
      extrapolate: 'clamp',
    });
    return (
      <Animated.View
        ref={viewRef}
        style={[{width: 100, height: 100}, {transform: [{translateX}]}]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  Fantom.runTask(() => {
    Animated.timing(_progress, {
      toValue: 1,
      duration: 1000,
      easing: Easing.linear,
      useNativeDriver: true,
    }).start();
  });

  // ~20% through: Easing.back(0.2) ≈ -0.046 -> translateX ≈ -4.6, i.e. negative.
  // If the excursion were clamped (the bug), translateX would stay at 0.
  Fantom.unstable_produceFramesForDuration(200 + DEFERRED_START_MS);
  const transform =
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];
  expect(transform.translateX).toBeLessThan(0);

  // Completes at the in-range endpoint (Easing.back(1) === 1 -> 100).
  Fantom.unstable_produceFramesForDuration(800);
  Fantom.runWorkLoop();
  expect(viewElement.getBoundingClientRect().x).toBe(100);
});

test('native-driven color interpolation honors extrapolate clamp', () => {
  let _progress;

  function MyApp() {
    const progress = useAnimatedValue(0);
    _progress = progress;
    const backgroundColor = progress.interpolate({
      inputRange: [100, 200],
      outputRange: ['#757575', '#0B57D0'],
      extrapolate: 'clamp',
    });
    return <Animated.View style={{width: 100, height: 100, backgroundColor}} />;
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  Fantom.runTask(() => {
    Animated.timing(_progress, {
      toValue: 50,
      duration: 100,
      useNativeDriver: true,
    }).start();
  });

  Fantom.unstable_produceFramesForDuration(200 + DEFERRED_START_MS);
  Fantom.runWorkLoop();

  expect(root.getRenderedOutput({props: ['backgroundColor']}).toJSX()).toEqual(
    <rn-view backgroundColor="rgba(117, 117, 117, 1)" />,
  );
});

// Validate that a `useNativeDriver` timing animation does not begin progressing
// until the end of the event loop tick it was started in.
//
// Tested different behavior introduced by `animatedDeferStartOfTimingAnimations`,
// the behavioral difference is animated prop value on the first frame after the tick:
// flag ON -> deferred, not progressed yet, flag OFF -> already progressing.
function startTimingAnimationAndGetTranslateXAfterFirstFrame(): number {
  let _translateX;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const translateX = useAnimatedValue(0);
    _translateX = translateX;
    return (
      <Animated.View
        ref={viewRef}
        style={[{width: 100, height: 100}, {transform: [{translateX}]}]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  Fantom.runTask(() => {
    Animated.timing(_translateX, {
      toValue: 100,
      duration: 1000,
      useNativeDriver: true,
    }).start();

    Fantom.unstable_produceFramesForDuration(500);

    // The UI thread advances while we are still inside the js tick. The animation
    // must not produce any direct manipulation yet, because its mount
    // operations have not been flushed. This holds regardless of the flag.
    expect(() =>
      Fantom.unstable_getDirectManipulationProps(viewElement),
    ).toThrow();
  });

  // Produce the first frame after the tick (~16ms rounds to frame 1).
  Fantom.unstable_produceFramesForDuration(16);
  const translateXAfterFirstFrame =
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0]
      .translateX;

  // Drain the animation so it completes and the message queue is empty for the
  // next test.
  Fantom.unstable_produceFramesForDuration(1000);
  Fantom.runWorkLoop();
  expect(viewElement.getBoundingClientRect().x).toBe(100);

  return translateXAfterFirstFrame;
}

if (ReactNativeFeatureFlags.animatedDeferStartOfTimingAnimations()) {
  test('animation does not start before the end of the current event loop tick', () => {
    // With deferred start, the first frame after the tick outputs the initial
    // value and re-anchors timing, so the animation has not progressed yet —
    // no frames were skipped despite the UI thread advancing inside the tick.
    expect(startTimingAnimationAndGetTranslateXAfterFirstFrame()).toBe(0);
  });
} else {
  test('animation might start before the end of the current event loop tick', () => {
    // Without deferred start, the animation begins progressing immediately — it
    // has effectively started before the end of the tick.
    expect(
      startTimingAnimationAndGetTranslateXAfterFirstFrame(),
    ).toBeGreaterThan(0);
  });
}

test('animation driven by onScroll event', () => {
  const scrollViewRef = createRef<HostInstance>();
  const viewRef = createRef<HostInstance>();

  function PressableWithNativeDriver() {
    const currScroll = useAnimatedValue(0);

    return (
      <View style={{flex: 1}}>
        <Animated.View
          ref={viewRef}
          style={{
            position: 'absolute',
            width: 10,
            height: 10,
            transform: [{translateY: currScroll}],
          }}
        />
        <Animated.ScrollView
          ref={scrollViewRef}
          onScroll={Animated.event(
            [
              {
                nativeEvent: {
                  contentOffset: {
                    y: currScroll,
                  },
                },
              },
            ],
            {useNativeDriver: true},
          )}>
          <View style={{height: 1000, width: 100}} />
        </Animated.ScrollView>
      </View>
    );
  }

  const root = Fantom.createRoot();
  Fantom.runTask(() => {
    root.render(<PressableWithNativeDriver />);
  });

  const scrollViewelement = nullthrows(scrollViewRef.current);
  const viewElement = nullthrows(viewRef.current);

  Fantom.scrollTo(scrollViewelement, {
    x: 0,
    y: 100,
  });

  let transform =
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

  expect(transform.translateY).toBeCloseTo(100, 0.001);

  // TODO(T232605345): The following two lines won't be necessary once race condition on Android is fixed
  expect(viewElement.getBoundingClientRect().y).toBe(0);
  Fantom.runWorkLoop();

  expect(viewElement.getBoundingClientRect().y).toBe(100);
});

test('animation driven by onScroll event when animated view is unmounted', () => {
  const scrollViewRef = createRef<HostInstance>();

  component PressableWithNativeDriver(mountAnimatedView: boolean) {
    const currScroll = useAnimatedValue(0);

    return (
      <View style={{flex: 1}}>
        {mountAnimatedView ? (
          <Animated.View
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              transform: [{translateY: currScroll}],
            }}
          />
        ) : null}
        <Animated.ScrollView
          ref={scrollViewRef}
          onScroll={Animated.event(
            [
              {
                nativeEvent: {
                  contentOffset: {
                    y: currScroll,
                  },
                },
              },
            ],
            {useNativeDriver: true},
          )}>
          <View style={{height: 1000, width: 100}} />
        </Animated.ScrollView>
      </View>
    );
  }

  const root = Fantom.createRoot();
  Fantom.runTask(() => {
    root.render(<PressableWithNativeDriver mountAnimatedView={true} />);
  });

  Fantom.runTask(() => {
    root.render(<PressableWithNativeDriver mountAnimatedView={false} />);
  });

  const scrollViewelement = nullthrows(scrollViewRef.current);

  Fantom.scrollTo(scrollViewelement, {
    x: 0,
    y: 50,
  });

  Fantom.runWorkLoop();
});

test('animated opacity', () => {
  let _opacity;
  let _opacityAnimation;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const opacity = useAnimatedValue(1);
    _opacity = opacity;
    return (
      <Animated.View
        ref={viewRef}
        style={[
          {
            width: 100,
            height: 100,
            opacity: opacity,
          },
        ]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  expect(viewElement.getBoundingClientRect().x).toBe(0);

  Fantom.runTask(() => {
    _opacityAnimation = Animated.timing(_opacity, {
      toValue: 0,
      duration: 30,
      useNativeDriver: true,
    }).start();
  });

  Fantom.unstable_produceFramesForDuration(30 + DEFERRED_START_MS);
  expect(Fantom.unstable_getDirectManipulationProps(viewElement).opacity).toBe(
    0,
  );

  // TODO: this shouldn't be necessary since animation should be stopped after duration
  Fantom.runTask(() => {
    _opacityAnimation?.stop();
  });

  expect(root.getRenderedOutput({props: ['opacity']}).toJSX()).toEqual(
    <rn-view opacity="0" />,
  );
});

describe('a view with several children', () => {
  // JSX creates a new `children` array in every render.
  function createRenderer(
    Wrapper: React.ComponentType<{children: React.Node}>,
  ) {
    const root = Fantom.createRoot();
    const viewRef = createRef<HostInstance>();
    return {
      root,
      viewRef,
      render(opacity: Animated.Value | number, childWidth: number) {
        Fantom.runTask(() => {
          root.render(
            <Wrapper>
              <Animated.View ref={viewRef} style={{opacity}}>
                <View collapsable={false} style={{width: childWidth}} />
                <View collapsable={false} style={{width: childWidth}} />
              </Animated.View>
            </Wrapper>,
          );
        });
      },
    };
  }

  for (const [name, Wrapper] of [
    ['', Fragment],
    [' in strict mode', StrictMode],
  ]) {
    test(`keeps animating when it renders again${name}`, () => {
      const {root, viewRef, render} = createRenderer(Wrapper);
      const opacity = new Animated.Value(0);
      render(opacity, 0);
      const viewElement = nullthrows(viewRef.current);
      const getOpacity = () =>
        Fantom.unstable_getDirectManipulationProps(viewElement).opacity;

      Fantom.runTask(() => {
        Animated.timing(opacity, {
          toValue: 0.8,
          duration: 1000,
          easing: Easing.linear,
          useNativeDriver: true,
        }).start();
      });

      Fantom.unstable_produceFramesForDuration(250 + DEFERRED_START_MS);
      expect(getOpacity()).toBeCloseTo(0.2, 1);
      render(opacity, 1);
      Fantom.unstable_produceFramesForDuration(250);
      expect(getOpacity()).toBeCloseTo(0.4, 1);
      render(opacity, 2);
      render(opacity, 3);
      Fantom.unstable_produceFramesForDuration(250);
      expect(getOpacity()).toBeCloseTo(0.6, 1);
      Fantom.unstable_produceFramesForDuration(250);
      Fantom.runWorkLoop();
      render(opacity, 4);

      expect(
        root.getRenderedOutput({props: ['opacity', 'width']}).toJSX(),
      ).toEqual(
        <rn-view opacity="0.8">
          <rn-view key={0} width="4" />
          <rn-view key={1} width="4" />
        </rn-view>,
      );
    });
  }

  test('shows a static value that replaces the animated one', () => {
    const {root, render} = createRenderer(Fragment);
    const opacity = new Animated.Value(0);
    render(opacity, 0);
    Fantom.runTask(() => {
      Animated.timing(opacity, {
        toValue: 0.8,
        duration: 100,
        useNativeDriver: true,
      }).start();
    });
    Fantom.unstable_produceFramesForDuration(200);
    Fantom.runWorkLoop();
    render(opacity, 1);

    render(0.5, 2);
    Fantom.runWorkLoop();
    expect(root.getRenderedOutput({props: ['opacity']}).toJSX()).toEqual(
      <rn-view opacity="0.5">
        <rn-view key={0} />
        <rn-view key={1} />
      </rn-view>,
    );
  });

  test('keeps animating while it is hidden and shown again', () => {
    let mode: 'hidden' | 'visible' = 'visible';
    const {root, viewRef, render} = createRenderer(({children}) => (
      <Activity mode={mode}>{children}</Activity>
    ));
    const opacity = new Animated.Value(0);
    render(opacity, 0);
    const viewElement = nullthrows(viewRef.current);

    Fantom.runTask(() => {
      Animated.timing(opacity, {
        toValue: 0.8,
        duration: 1000,
        easing: Easing.linear,
        useNativeDriver: true,
      }).start();
    });
    Fantom.unstable_produceFramesForDuration(250 + DEFERRED_START_MS);

    mode = 'hidden';
    render(opacity, 1);
    Fantom.unstable_produceFramesForDuration(250);
    render(opacity, 2);
    Fantom.unstable_produceFramesForDuration(250);

    mode = 'visible';
    render(opacity, 3);
    expect(viewRef.current).toBe(viewElement);
    expect(
      Fantom.unstable_getDirectManipulationProps(viewElement).opacity,
    ).toBeCloseTo(0.6, 1);

    Fantom.unstable_produceFramesForDuration(250);
    Fantom.runWorkLoop();
    render(opacity, 4);
    expect(
      root.getRenderedOutput({props: ['opacity', 'width']}).toJSX(),
    ).toEqual(
      <rn-view opacity="0.8">
        <rn-view key={0} width="4" />
        <rn-view key={1} width="4" />
      </rn-view>,
    );
  });
});

test('moving box by 50 points with offset 10', () => {
  let _translateX;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const translateX = useAnimatedValue(0);
    _translateX = translateX;
    return (
      <Animated.View
        ref={viewRef}
        style={[
          {
            width: 100,
            height: 100,
          },
          {transform: [{translateX}]},
        ]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const viewElement = nullthrows(viewRef.current);

  expect(viewElement.getBoundingClientRect().x).toBe(0);

  let finishValue = null;

  Fantom.runTask(() => {
    Animated.timing(_translateX, {
      toValue: 50,
      duration: 1000, // 1 second
      useNativeDriver: true,
    }).start(result => {
      finishValue = result;
    });
  });

  Fantom.runTask(() => {
    _translateX.setOffset(10);
  });

  Fantom.unstable_produceFramesForDuration(500);

  // shadow tree is not synchronised yet, position X is still 0.
  expect(viewElement.getBoundingClientRect().x).toBe(0);

  expect(
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0]
      .translateX,
  ).toBeCloseTo(35, 0.001);

  Fantom.unstable_produceFramesForDuration(500);

  expect(
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(viewElement).transform[0]
      .translateX,
  ).toBeCloseTo(60, 0.001);

  // TODO(T232605345): The following line won't be necessary once race condition on Android is fixed.
  Fantom.runWorkLoop();
  expect(root.getRenderedOutput({props: ['transform']}).toJSX()).toEqual(
    <rn-view transform='[{"translateX": 60}]' />,
  );

  expect(finishValue?.finished).toBe(true);
  expect(finishValue?.value).toBe(50); // must not include offset.
  expect(finishValue?.offset).toBe(10);
});

describe('Animated.event', () => {
  describe('when the value of a linked view stays the same', () => {
    const scrollViewRef = createRef<HostInstance>();
    const viewRef = createRef<HostInstance>();

    // The view fades in over the first 100 points.
    component MyApp(
      scrollY: Animated.Value,
      width: number = 10,
      showView: boolean = true,
    ) {
      // Stays the same node when React renders again. A new node would always be
      // updated.
      const opacity = useMemo(
        () =>
          scrollY.interpolate({
            inputRange: [0, 100],
            outputRange: [0, 0.5],
            extrapolate: 'clamp',
          }),
        [scrollY],
      );
      return (
        <View style={{flex: 1}}>
          {showView && (
            <Animated.View
              ref={viewRef}
              nativeID="header"
              style={{width, height: 10, opacity}}
            />
          )}
          <Animated.ScrollView
            ref={scrollViewRef}
            onScroll={Animated.event(
              [{nativeEvent: {contentOffset: {y: scrollY}}}],
              {useNativeDriver: true},
            )}>
            <View style={{height: 1000, width: 100}} />
          </Animated.ScrollView>
        </View>
      );
    }

    // The event, the frame that commits its updates, and the commit.
    const scrollTo = (y: number) => {
      Fantom.scrollTo(nullthrows(scrollViewRef.current), {x: 0, y});
      Fantom.unstable_produceFramesForDuration(16);
      Fantom.runWorkLoop();
    };
    const getDirectOpacity = () =>
      Fantom.unstable_getDirectManipulationProps(nullthrows(viewRef.current))
        .opacity;
    // The ScrollView can also be updated, with its new scroll position.
    const takeHeaderUpdates = (root: Fantom.Root) =>
      root
        .takeMountingManagerLogs()
        .filter(log => log.includes('nativeID: "header"'));
    const getMountedOutput = (root: Fantom.Root) =>
      JSON.stringify(
        root.getRenderedOutput({props: ['opacity', 'width']}).toJSON(),
      );

    // Without the shared backend, each event commits every linked view.
    if (ReactNativeFeatureFlags.useSharedAnimatedBackend()) {
      it('does not mount the view again', () => {
        const root = Fantom.createRoot();
        const scrollY = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(<MyApp scrollY={scrollY} />);
        });
        scrollTo(100);
        expect(getDirectOpacity()).toBe(0.5);
        expect(getMountedOutput(root)).toContain('"opacity":"0.5"');
        takeHeaderUpdates(root);

        scrollTo(200);
        scrollTo(300);
        expect(takeHeaderUpdates(root)).toEqual([]);

        scrollTo(20);
        expect(getDirectOpacity()).toBeCloseTo(0.1);
        expect(takeHeaderUpdates(root)).toEqual([
          'Update {type: "View", nativeID: "header"}',
        ]);
      });
    }

    it('keeps the value when React updates the view', () => {
      const root = Fantom.createRoot();
      const scrollY = new Animated.Value(0);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} />);
      });
      scrollTo(100);
      scrollTo(200);

      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} width={20} />);
      });
      scrollTo(300);
      expect(getMountedOutput(root)).toContain('"width":"20');
      expect(getMountedOutput(root)).toContain('"opacity":"0.5"');
    });

    it('replaces an older value that React renders', () => {
      const root = Fantom.createRoot();
      const scrollY = new Animated.Value(0);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} />);
      });
      scrollTo(100);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} width={20} />);
      });

      // A value listener is behind: it has only received the offset 50 so far.
      scrollY.__onAnimatedValueUpdateReceived(50);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} width={30} />);
      });
      scrollTo(200);
      expect(getMountedOutput(root)).toContain('"width":"30');
      expect(getMountedOutput(root)).toContain('"opacity":"0.5"');
    });

    it('applies the value to a view that is mounted again', () => {
      const root = Fantom.createRoot();
      const scrollY = new Animated.Value(0);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} />);
      });
      scrollTo(100);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} showView={false} />);
      });
      scrollTo(200);
      Fantom.runTask(() => {
        root.render(<MyApp scrollY={scrollY} />);
      });
      scrollTo(300);
      expect(getDirectOpacity()).toBe(0.5);
      expect(getMountedOutput(root)).toContain('"opacity":"0.5"');
    });
  });
});

describe('Value.flattenOffset', () => {
  it('accumulates offset with onScroll value', () => {
    const scrollViewRef = createRef<HostInstance>();
    const viewRef = createRef<HostInstance>();
    let _onScroll;

    function PressableWithNativeDriver() {
      _onScroll = useAnimatedValue(0);

      return (
        <View style={{flex: 1}}>
          <Animated.View
            ref={viewRef}
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              transform: [{translateY: _onScroll}],
            }}
          />
          <Animated.ScrollView
            ref={scrollViewRef}
            onScroll={Animated.event(
              [
                {
                  nativeEvent: {
                    contentOffset: {
                      y: _onScroll,
                    },
                  },
                },
              ],
              {useNativeDriver: true},
            )}>
            <View style={{height: 1000, width: 100}} />
          </Animated.ScrollView>
        </View>
      );
    }

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<PressableWithNativeDriver />);
    });

    const fn = jest.fn();
    Fantom.runTask(() => {
      _onScroll.addListener(fn);
    });

    const scrollViewelement = nullthrows(scrollViewRef.current);
    const viewElement = nullthrows(viewRef.current);

    Fantom.scrollTo(scrollViewelement, {
      x: 0,
      y: 10,
    });

    expect(fn).toBeCalledWith({value: 10});

    Fantom.runTask(() => {
      _onScroll.setOffset(15);
      _onScroll.flattenOffset();
    });

    expect(fn).toHaveBeenCalledTimes(1);

    Fantom.runTask(() => {
      _onScroll.setOffset(15);
    });

    expect(fn).toHaveBeenCalledTimes(1);

    let transform =
      // $FlowFixMe[incompatible-use]
      Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

    expect(transform.translateY).toBeCloseTo(40, 0.001);
  });
});

describe('Value.extractOffset', () => {
  it('sets the offset value to the base value and resets the base value to zero', () => {
    const scrollViewRef = createRef<HostInstance>();
    const viewRef = createRef<HostInstance>();
    let _onScroll;

    function PressableWithNativeDriver() {
      _onScroll = useAnimatedValue(0);

      return (
        <View style={{flex: 1}}>
          <Animated.View
            ref={viewRef}
            style={{
              position: 'absolute',
              width: 10,
              height: 10,
              transform: [{translateY: _onScroll}],
            }}
          />
          <Animated.ScrollView
            ref={scrollViewRef}
            onScroll={Animated.event(
              [
                {
                  nativeEvent: {
                    contentOffset: {
                      y: _onScroll,
                    },
                  },
                },
              ],
              {useNativeDriver: true},
            )}>
            <View style={{height: 1000, width: 100}} />
          </Animated.ScrollView>
        </View>
      );
    }

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<PressableWithNativeDriver />);
    });

    const fn = jest.fn();
    Fantom.runTask(() => {
      _onScroll.addListener(fn);
    });

    const scrollViewelement = nullthrows(scrollViewRef.current);
    const viewElement = nullthrows(viewRef.current);

    Fantom.scrollTo(scrollViewelement, {
      x: 0,
      y: 10,
    });

    expect(fn).toBeCalledWith({value: 10});

    Fantom.runTask(() => {
      _onScroll.setOffset(15);
      // Sets offset to be 15 + 10 = 25 (this is not observable from JS).
      _onScroll.extractOffset();
    });

    expect(fn).toHaveBeenCalledTimes(1);

    let transform =
      // $FlowFixMe[incompatible-use]
      Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

    // Animated value is now 0 but offset is 25. The final value is 25.
    expect(transform.translateY).toBeCloseTo(25, 0.001);

    Fantom.runTask(() => {
      // Sets offset 35, overriding the previous `setOffset`.
      // Due to `extractOffset`, base value was restarted to 0.
      _onScroll.setOffset(35);
    });

    expect(fn).toHaveBeenCalledTimes(1);

    transform =
      // $FlowFixMe[incompatible-use]
      Fantom.unstable_getDirectManipulationProps(viewElement).transform[0];

    // `extractOffset` resets value back to 0.
    // Previously we set offset to 35. The final value is 35.
    expect(transform.translateY).toBeCloseTo(35, 0.001);
  });
});

test('animate layout props', () => {
  if (!ReactNativeFeatureFlags.useSharedAnimatedBackend()) {
    return;
  }

  let _animatedHeight;
  let _heightAnimation;

  function MyApp() {
    const animatedHeight = useAnimatedValue(0);
    _animatedHeight = animatedHeight;
    return (
      <Animated.View
        style={[
          {
            width: 100,
            height: animatedHeight,
          },
        ]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  Fantom.runTask(() => {
    _heightAnimation = Animated.timing(_animatedHeight, {
      toValue: 100,
      duration: 10,
      useNativeDriver: true,
    }).start();
  });

  Fantom.unstable_produceFramesForDuration(10 + DEFERRED_START_MS);

  // TODO: this shouldn't be necessary since animation should be stopped after duration
  Fantom.runTask(() => {
    _heightAnimation?.stop();
  });

  expect(root.getRenderedOutput({props: ['height']}).toJSX()).toEqual(
    <rn-view height="100" />,
  );
});

test('AnimatedValue.interpolate', () => {
  let _valueX;
  let _interpolatedValueX;
  const viewRef = createRef<HostInstance>();

  function MyApp({outputRangeX}: Readonly<{outputRangeX: number}>) {
    const valueX = useAnimatedValue(0.5, {useNativeDriver: true});
    _valueX = valueX;
    const offset = outputRangeX - 1;
    const interpolatedValueX = valueX.interpolate({
      inputRange: [0, 1],
      outputRange: [offset, 100],
    });
    _interpolatedValueX = interpolatedValueX;
    return (
      <Animated.View
        ref={viewRef}
        style={[
          {
            width: 100,
            height: 100,
          },
          {transform: [{translateX: valueX}, {translateY: interpolatedValueX}]},
        ]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp outputRangeX={1} />);
  });

  const viewElement = nullthrows(viewRef.current);

  expect(_valueX?.__getValue()).toBe(0.5);
  expect(_interpolatedValueX?.__getValue()).toBe(50);
  expect(
    JSON.stringify(
      Fantom.unstable_getDirectManipulationProps(viewElement).transform,
    ),
  ).toBe('[{"translateX":0.5},{"translateY":50}]');
  expect(viewElement.getBoundingClientRect().x).toBe(0.5);
  expect(viewElement.getBoundingClientRect().y).toBe(50);

  Fantom.runTask(() => {
    root.render(<MyApp outputRangeX={51} />);
  });

  expect(_valueX?.__getValue()).toBe(0.5);
  expect(_interpolatedValueX?.__getValue()).toBe(75);
  expect(
    JSON.stringify(
      Fantom.unstable_getDirectManipulationProps(viewElement).transform,
    ),
  ).toBe('[{"translateX":0.5},{"translateY":75}]');
  expect(viewElement.getBoundingClientRect().x).toBe(0.5);
  // TODO (T248792461) this doesn't work with animation backend, because the commit hook overrides the value from the second render.
  // The value displayed on the screen will be correct, but getBoundingClientRect will see the old shadow node
  if (!ReactNativeFeatureFlags.useSharedAnimatedBackend()) {
    expect(viewElement.getBoundingClientRect().y).toBe(75);
  }
});

test('Animated.sequence', () => {
  let _translateY;
  let _isSequenceFinished = false;
  const elementRef = createRef<HostInstance>();

  function MyApp() {
    const translateY = useAnimatedValue(0, {useNativeDriver: true});
    _translateY = translateY;

    return (
      <View>
        <Animated.View
          ref={elementRef}
          style={[
            {
              position: 'absolute',
              width: 100,
              height: 100,
            },
            {
              transform: [
                {
                  translateY: translateY.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, -16],
                  }),
                },
              ],
            },
          ]}
        />
      </View>
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const element = nullthrows(elementRef.current);

  expect(element.getBoundingClientRect().y).toBe(0);

  Fantom.runTask(() => {
    Animated.sequence([
      Animated.timing(_translateY, {
        toValue: 1,
        duration: 500,
        useNativeDriver: true,
      }),
      Animated.timing(_translateY, {
        toValue: 0,
        duration: 0,
        useNativeDriver: true,
      }),
    ]).start(({finished}) => {
      if (finished) {
        _isSequenceFinished = true;
      }
    });
  });

  Fantom.unstable_produceFramesForDuration(500 + DEFERRED_START_MS);

  expect(
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(element).transform[0].translateY,
  ).toBeCloseTo(-16, 0.001);

  Fantom.runWorkLoop(); // React update to sync end state of 1st timing animation in sequence

  expect(_isSequenceFinished).toBe(false);

  expect(
    // $FlowFixMe[incompatible-use]
    Fantom.unstable_getDirectManipulationProps(element).transform[0].translateY,
  ).toBeCloseTo(0, 0.001);

  // TODO(T232605345): The following two lines won't be necessary once race condition on Android is fixed
  expect(element.getBoundingClientRect().y).toBe(-16);
  Fantom.runWorkLoop();
  expect(element.getBoundingClientRect().y).toBe(0);

  expect(_isSequenceFinished).toBe(true);
});

// Regression test for native-driver completion-callback ordering.
//
// `Animation.__startAnimationIfNative` must sync the JS-side AnimatedValue
// with the post-animation value BEFORE firing the user's `start({finished})`
// callback. Otherwise, code that reads the AnimatedValue from inside the
// callback — or from any React re-render the callback triggers — observes the
// pre-animation value and renders stale style (e.g. a `scaleX` interpolation
// that resolves to the starting `outputRange[0]` instead of the final
// `outputRange[1]`).
//
// The fix is gated behind `animatedShouldSyncValueBeforeStartCallback`. This
// test runs under both flag values (via `@fantom_flags ...:*`) and asserts:
//   - flag OFF: bug is present (callback observes pre-animation value).
//   - flag ON : bug is fixed   (callback observes post-animation value).
test('useNativeDriver: JS-side _value is synced before the completion callback fires', () => {
  let _value;
  let _valueInCallback = null;
  let _interpolationInCallback = null;

  function MyApp() {
    const value = useAnimatedValue(0);
    _value = value;
    const scaleX = value.interpolate({
      inputRange: [0, 1],
      outputRange: [0.5, 1],
    });
    return (
      <Animated.View
        style={[{width: 100, height: 100}, {transform: [{scaleX}]}]}
      />
    );
  }

  const root = Fantom.createRoot();

  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  Fantom.runTask(() => {
    Animated.timing(_value, {
      toValue: 1,
      duration: 100,
      useNativeDriver: true,
    }).start(({finished}) => {
      if (finished) {
        // $FlowFixMe[prop-missing] _value is internal but stable for testing.
        _valueInCallback = _value._value;
        _interpolationInCallback = _value
          .interpolate({inputRange: [0, 1], outputRange: [0.5, 1]})
          .__getValue();
      }
    });
  });

  Fantom.unstable_produceFramesForDuration(150);
  Fantom.runWorkLoop();

  if (ReactNativeFeatureFlags.animatedShouldSyncValueBeforeStartCallback()) {
    // With the fix: the callback observes the post-animation value.
    expect(_valueInCallback).toBe(1);
    expect(_interpolationInCallback).toBe(1);
  } else {
    // Without the fix: the callback observes the pre-animation value.
    // interp(0) = outputRange[0] = 0.5.
    expect(_valueInCallback).toBe(0);
    expect(_interpolationInCallback).toBe(0.5);
  }
});

describe('Animated.event', () => {
  const sourceRef = createRef<HostInstance>();
  const followerRef = createRef<HostInstance>();

  // A view that follows the scroll position or the pointer.
  component MyApp(
    kind: 'scroll' | 'pointer move',
    position: Animated.Value,
    opacity?: Animated.Value,
    onMomentumScrollEnd?: () => void,
    width: number = 10,
    children?: React.Node,
  ) {
    return (
      <View style={{flex: 1}}>
        <Animated.View
          ref={followerRef}
          style={{
            position: 'absolute',
            width,
            height: 10,
            opacity,
            transform: [{translateX: position}],
          }}>
          {children}
        </Animated.View>
        {kind === 'scroll' ? (
          <Animated.ScrollView
            ref={sourceRef}
            onMomentumScrollEnd={onMomentumScrollEnd}
            onScroll={Animated.event(
              [{nativeEvent: {contentOffset: {y: position}}}],
              {useNativeDriver: true},
            )}>
            <View style={{height: 1000, width: 100}} />
          </Animated.ScrollView>
        ) : (
          <Animated.View
            ref={sourceRef}
            style={{flex: 1}}
            onPointerMove={Animated.event(
              [{nativeEvent: {offsetX: position}}],
              {useNativeDriver: true},
            )}
          />
        )}
      </View>
    );
  }

  const getViewPosition = () => {
    const {transform} = Fantom.unstable_getDirectManipulationProps(
      nullthrows(followerRef.current),
    );
    // $FlowFixMe[incompatible-use]
    return transform[0].translateX;
  };
  const getShadowTreePosition = () =>
    nullthrows(followerRef.current).getBoundingClientRect().x;

  const runFrame = () => {
    Fantom.unstable_produceFramesForDuration(16);
    // Runs the commit that the frame has asked for.
    Fantom.runWorkLoop();
  };

  const dispatchTouch = (
    element: HostInstance,
    type: 'onTouchStart' | 'onTouchMove' | 'onTouchEnd',
    pageX: number,
  ) => {
    const touch = {identifier: 0, pageX, pageY: 5, timestamp: 0};
    Fantom.dispatchNativeEvent(
      element,
      type,
      {touches: type === 'onTouchEnd' ? [] : [touch], changedTouches: [touch]},
      {category: Fantom.NativeEventCategory.Discrete},
    );
  };

  beforeEach(() => {
    // The commits of an earlier test have to be old.
    Fantom.unstable_produceFramesForDuration(200);
  });

  for (const kind of ['scroll', 'pointer move'] as const) {
    describe(`with ${kind} events`, () => {
      const enqueueEvent = (position: number) => {
        const source = nullthrows(sourceRef.current);
        if (kind === 'scroll') {
          Fantom.enqueueScrollEvent(source, {x: 0, y: position});
        } else {
          Fantom.enqueueNativeEvent(
            source,
            'pointerMove',
            {offsetX: position},
            {category: Fantom.NativeEventCategory.Continuous, isUnique: true},
          );
        }
      };
      const dispatchEvent = (position: number) => {
        Fantom.runOnUIThread(() => {
          enqueueEvent(position);
        });
      };

      it('updates the shadow tree in the frame after a single event', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(<MyApp kind={kind} position={position} />);
        });

        dispatchEvent(10);
        expect(getViewPosition()).toBe(10);
        expect(getShadowTreePosition()).toBe(0);
        runFrame();
        expect(getShadowTreePosition()).toBe(10);

        Fantom.unstable_produceFramesForDuration(200);
        dispatchEvent(20);
        runFrame();
        expect(getShadowTreePosition()).toBe(20);
      });

      it('updates the shadow tree about every 100 ms while events keep coming', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(<MyApp kind={kind} position={position} />);
        });

        const shadowTreePositions = new Set<number>();
        for (let i = 1; i <= 60; i++) {
          dispatchEvent(i);
          expect(getViewPosition()).toBe(i);
          runFrame();
          // Seven frames are 112 ms.
          expect(getShadowTreePosition()).toBeGreaterThanOrEqual(i - 7);
          shadowTreePositions.add(getShadowTreePosition());
        }
        expect(shadowTreePositions.size).toBeLessThanOrEqual(10);

        // The events pause.
        runFrame();
        expect(getShadowTreePosition()).toBe(60);
      });

      it('updates the shadow tree at once when an event repeats the last position', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(<MyApp kind={kind} position={position} />);
        });
        for (let i = 1; i <= 5; i++) {
          dispatchEvent(i);
          runFrame();
        }

        dispatchEvent(5);
        Fantom.runWorkLoop();
        expect(getShadowTreePosition()).toBe(5);
      });

      it('updates the shadow tree when events pause, even if an animation starts then', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        const opacity = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(
            <MyApp kind={kind} position={position} opacity={opacity} />,
          );
        });
        for (let i = 1; i <= 5; i++) {
          dispatchEvent(i);
          runFrame();
        }

        const onAnimationEnd = jest.fn();
        Fantom.runTask(() => {
          Animated.timing(opacity, {
            toValue: 1,
            duration: 1000,
            useNativeDriver: true,
          }).start(onAnimationEnd);
        });
        runFrame();
        expect(getShadowTreePosition()).toBe(5);
        expect(onAnimationEnd).not.toHaveBeenCalled();

        Fantom.unstable_produceFramesForDuration(1100);
        Fantom.runWorkLoop();
        expect(onAnimationEnd).toHaveBeenCalledTimes(1);
      });

      it('lets a button that moves be pressed while events keep coming', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        const buttonRef = createRef<HostInstance>();
        const onPress = jest.fn();
        Fantom.runTask(() => {
          root.render(
            <MyApp kind={kind} position={position}>
              <Pressable ref={buttonRef} onPress={onPress} style={{flex: 1}} />
            </MyApp>,
          );
        });

        const button = nullthrows(buttonRef.current);
        for (let i = 1; i <= 42; i++) {
          const x = i * 20;
          dispatchEvent(x);
          runFrame();
          if (i % 6 === 0) {
            // When the finger moves, Pressable checks whether it is still near
            // the position that it measured when the touch began.
            dispatchTouch(button, 'onTouchStart', x + 2);
            dispatchTouch(button, 'onTouchMove', x + 3);
            dispatchTouch(button, 'onTouchEnd', x + 3);
            expect(onPress).toHaveBeenCalledTimes(i / 6);
          }
        }
      });

      it('keeps the newest position when React renders while events keep coming', () => {
        const root = Fantom.createRoot();
        const position = new Animated.Value(0);
        Fantom.runTask(() => {
          root.render(<MyApp kind={kind} position={position} />);
        });
        for (let i = 1; i <= 5; i++) {
          dispatchEvent(i);
          runFrame();
        }

        Fantom.runTask(() => {
          root.render(<MyApp kind={kind} position={position} width={20} />);
        });
        expect(getViewPosition()).toBe(5);
        if (ReactNativeFeatureFlags.useSharedAnimatedBackend()) {
          expect(getShadowTreePosition()).toBe(5);
        }

        dispatchEvent(6);
        runFrame();
        runFrame();
        expect(getViewPosition()).toBe(6);
        expect(getShadowTreePosition()).toBe(6);
        expect(
          nullthrows(followerRef.current).getBoundingClientRect().width,
        ).toBe(20);
      });
    });
  }

  it('updates the shadow tree before onMomentumScrollEnd', () => {
    const root = Fantom.createRoot();
    const position = new Animated.Value(0);
    let positionAtEnd;
    Fantom.runTask(() => {
      root.render(
        <MyApp
          kind="scroll"
          position={position}
          onMomentumScrollEnd={() => {
            positionAtEnd = getShadowTreePosition();
          }}
        />,
      );
    });
    const source = nullthrows(sourceRef.current);
    for (let i = 1; i <= 5; i++) {
      Fantom.runOnUIThread(() => {
        Fantom.enqueueScrollEvent(source, {x: 0, y: i});
      });
      runFrame();
    }

    // Scroll views on iOS repeat their last event when they have stopped.
    Fantom.runOnUIThread(() => {
      Fantom.enqueueScrollEvent(source, {x: 0, y: 5});
      Fantom.enqueueNativeEvent(source, 'momentumScrollEnd');
    });
    Fantom.runWorkLoop();
    expect(positionAtEnd).toBe(5);
  });
});
