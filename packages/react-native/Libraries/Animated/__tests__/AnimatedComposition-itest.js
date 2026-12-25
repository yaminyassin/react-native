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

import type {HostInstance} from 'react-native';

import {setAnimationTimeProvider} from '../AnimationTimingUtils';
import {DRIVERS} from './AnimatedFantomTestUtils';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef} from 'react';
import {Animated, useAnimatedValue} from 'react-native';

// Renders an <Animated.View> whose translateX is driven by `makeNode(base)` and
// returns the base AnimatedValue plus the mounted element so tests can mutate the
// base and observe the derived value on the shadow tree.
function renderWithDerivedTranslateX(
  makeNode: (base: Animated.Value) => Animated.WithAnimatedValue<number>,
): {
  base: Animated.Value,
  element: HostInstance,
  root: Fantom.Root,
} {
  let base: ?Animated.Value;
  const viewRef = createRef<HostInstance>();

  function MyApp() {
    const value = useAnimatedValue(0);
    base = value;
    return (
      <Animated.View
        ref={viewRef}
        style={[
          {width: 100, height: 100},
          {transform: [{translateX: makeNode(value)}]},
        ]}
      />
    );
  }

  const root = Fantom.createRoot();
  Fantom.runTask(() => {
    root.render(<MyApp />);
  });

  const element = nullthrows(viewRef.current);
  return {base: nullthrows(base), element, root};
}

function getTranslateX(root: Fantom.Root): number {
  const output = root.getRenderedOutput({props: ['transform']}).toJSONObject();
  const transform = JSON.parse(output.props.transform);
  return transform[0].translateX;
}

describe('Animated.subtract', () => {
  it('computes the difference of two values and reacts to updates', () => {
    const {base, root} = renderWithDerivedTranslateX(value =>
      Animated.subtract(100, value),
    );

    expect(getTranslateX(root)).toBe(100);

    Fantom.runTask(() => {
      base.setValue(30);
    });

    expect(getTranslateX(root)).toBe(70);
  });
});

describe('Animated.divide', () => {
  it('computes the quotient of two values and reacts to updates', () => {
    const {base, root} = renderWithDerivedTranslateX(value =>
      Animated.divide(value, 2),
    );

    Fantom.runTask(() => {
      base.setValue(20);
    });
    expect(getTranslateX(root)).toBe(10);

    Fantom.runTask(() => {
      base.setValue(80);
    });

    expect(getTranslateX(root)).toBe(40);
  });

  it('returns 0 instead of Infinity when dividing by zero', () => {
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <Animated.View style={{width: Animated.divide(10, 0), height: 100}} />,
      );
    });
    expect(
      Number(
        root.getRenderedOutput({props: ['width']}).toJSONObject().props.width,
      ),
    ).toBe(0);
  });
});

describe('Animated.modulo', () => {
  it('wraps values into the [0, modulus) range for positive and negative inputs', () => {
    const {base, root} = renderWithDerivedTranslateX(value =>
      Animated.modulo(value, 10),
    );

    Fantom.runTask(() => {
      base.setValue(25);
    });
    expect(getTranslateX(root)).toBe(5);

    Fantom.runTask(() => {
      base.setValue(-3);
    });
    // ((-3 % 10) + 10) % 10 === 7
    expect(getTranslateX(root)).toBe(7);
  });
});

describe('Animated.diffClamp', () => {
  it('clamps the accumulated delta between min and max', () => {
    const base = new Animated.Value(0);
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(
        <Animated.View
          style={{width: Animated.diffClamp(base, 0, 20), height: 100}}
        />,
      );
    });

    // `width` (unlike a zero `translateX`) is preserved in the rendered output,
    // so the accumulated, clamped value is observed publicly.
    const getWidth = () =>
      Number(
        root.getRenderedOutput({props: ['width']}).toJSONObject().props.width,
      );

    expect(getWidth()).toBe(0);

    // Increase beyond max: 0 + 100 clamped to 20.
    Fantom.runTask(() => base.setValue(100));
    expect(getWidth()).toBe(20);

    // Decrease by 30: 20 + (70 - 100) = -10, clamped to 0.
    Fantom.runTask(() => base.setValue(70));
    expect(getWidth()).toBe(0);

    // Increase by 5: 0 + (75 - 70) = 5, within range.
    Fantom.runTask(() => base.setValue(75));
    expect(getWidth()).toBe(5);
  });
});

describe('Animated.add and Animated.multiply', () => {
  it('compose additions and multiplications', () => {
    const {base, root} = renderWithDerivedTranslateX(value =>
      Animated.add(Animated.multiply(value, 2), 10),
    );

    Fantom.runTask(() => {
      base.setValue(20);
    });

    // 20 * 2 + 10 = 50
    expect(getTranslateX(root)).toBe(50);
  });
});

describe('Animated tracking (toValue is an AnimatedNode)', () => {
  it('follows the target value when animating toward another AnimatedValue', () => {
    let follower: ?Animated.Value;
    let leader: ?Animated.Value;
    const viewRef = createRef<HostInstance>();

    function MyApp() {
      const followerValue = useAnimatedValue(0);
      const leaderValue = useAnimatedValue(0);
      follower = followerValue;
      leader = leaderValue;
      return (
        <Animated.View
          ref={viewRef}
          style={[
            {width: 100, height: 100},
            {transform: [{translateX: followerValue}]},
          ]}
        />
      );
    }

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<MyApp />);
    });

    Fantom.runTask(() => {
      Animated.timing(nullthrows(follower), {
        toValue: nullthrows(leader),
        duration: 100,
        useNativeDriver: false,
      }).start();
    });

    Fantom.runTask(() => {
      nullthrows(leader).setValue(50);
    });

    Fantom.unstable_produceFramesForDuration(200);
    Fantom.runWorkLoop();

    expect(getTranslateX(root)).toBeCloseTo(50, 1);
  });

  it('follows the target value on the native driver', () => {
    let follower: ?Animated.Value;
    let leader: ?Animated.Value;
    let animation: ?Animated.CompositeAnimation;
    const viewRef = createRef<HostInstance>();

    function MyApp() {
      const followerValue = useAnimatedValue(0);
      const leaderValue = useAnimatedValue(0);
      follower = followerValue;
      leader = leaderValue;
      return (
        <Animated.View
          ref={viewRef}
          style={[
            {width: 100, height: 100},
            {transform: [{translateX: followerValue}]},
          ]}
        />
      );
    }

    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<MyApp />);
    });
    const element = nullthrows(viewRef.current);

    Fantom.runTask(() => {
      animation = Animated.timing(nullthrows(follower), {
        toValue: nullthrows(leader),
        duration: 100,
        useNativeDriver: true,
      });
      animation.start();
    });

    Fantom.runTask(() => {
      nullthrows(leader).setValue(50);
    });

    Fantom.unstable_produceFramesForDuration(200);
    Fantom.runWorkLoop();

    expect(element.getBoundingClientRect().x).toBeCloseTo(50, 0);

    Fantom.runTask(() => {
      nullthrows(animation).stop();
    });
    Fantom.runTask(() => {
      root.render(<Animated.View style={{width: 1, height: 1}} />);
    });
    Fantom.unstable_produceFramesForDuration(16);
    Fantom.runWorkLoop();
  });
});

// Exercises the native-config, interpolation and detach paths of the
// composition nodes (the JS `__getValue` path is covered by the tests above).
describe('composition nodes: native driver, interpolation and detach', () => {
  const factories = [
    {
      name: 'add',
      make: (base: Animated.Value) => Animated.add(base, 10),
      expected: 60,
    },
    {
      name: 'subtract',
      make: (base: Animated.Value) => Animated.subtract(base, 10),
      expected: 40,
    },
    {
      name: 'multiply',
      make: (base: Animated.Value) => Animated.multiply(base, 2),
      expected: 100,
    },
    {
      name: 'divide',
      make: (base: Animated.Value) => Animated.divide(base, 2),
      expected: 25,
    },
    {
      name: 'modulo',
      make: (base: Animated.Value) => Animated.modulo(base, 7),
      expected: 50 % 7,
    },
    {
      name: 'diffClamp',
      make: (base: Animated.Value) => Animated.diffClamp(base, 0, 100),
      expected: 50,
    },
  ];

  for (const {name, make, expected} of factories) {
    it(`${name} runs on the native driver, interpolates, and detaches`, () => {
      let base: ?Animated.Value;
      const viewRef = createRef<HostInstance>();

      function MyApp() {
        const value = useAnimatedValue(0);
        base = value;
        const node = make(value);
        return (
          <Animated.View
            ref={viewRef}
            style={[
              {width: 100, height: 100},
              // `interpolate` on the composed node (bound to opacity) and the
              // node itself (bound to translateX) exercise the interpolation
              // and native-config paths.
              {
                opacity: node.interpolate({
                  inputRange: [0, 1000],
                  outputRange: [0.5, 1],
                  extrapolate: 'clamp',
                }),
              },
              {transform: [{translateX: node}]},
            ]}
          />
        );
      }

      const root = Fantom.createRoot();
      Fantom.runTask(() => {
        root.render(<MyApp />);
      });
      const element = nullthrows(viewRef.current);

      let animation: ?Animated.CompositeAnimation;
      Fantom.runTask(() => {
        animation = Animated.timing(nullthrows(base), {
          toValue: 50,
          duration: 100,
          useNativeDriver: true,
        });
        animation.start();
      });
      Fantom.unstable_produceFramesForDuration(200);
      Fantom.runWorkLoop();

      expect(element.getBoundingClientRect().x).toBeCloseTo(expected, 0);

      // Stop the animation and re-render without the node to detach the
      // composition graph and drain pending work.
      Fantom.runTask(() => {
        nullthrows(animation).stop();
      });
      Fantom.runTask(() => {
        root.render(<Animated.View style={{width: 1, height: 1}} />);
      });
      Fantom.unstable_produceFramesForDuration(16);
      Fantom.runWorkLoop();
    });
  }
});

// Regression test for https://github.com/facebook/react-native/issues/49719.
// Listeners attached to a node *derived* from an `Animated.Value` (an operator
// or an interpolation) must keep firing, on both drivers. On the native driver
// the value is computed natively, so the derived node has to subscribe to
// native updates for its own tag rather than relying on the JS graph.
describe('addListener on derived value nodes', () => {
  const derivedNodes = [
    {
      name: 'Animated.add',
      make: (base: Animated.Value) => Animated.add(base, 10),
      expected: 60,
    },
    {
      name: 'Animated.subtract',
      make: (base: Animated.Value) => Animated.subtract(base, 10),
      expected: 40,
    },
    {
      name: 'Animated.multiply',
      make: (base: Animated.Value) => Animated.multiply(base, 2),
      expected: 100,
    },
    {
      name: 'Animated.divide',
      make: (base: Animated.Value) => Animated.divide(base, 2),
      expected: 25,
    },
    {
      name: 'Animated.modulo',
      make: (base: Animated.Value) => Animated.modulo(base, 7),
      expected: 50 % 7,
    },
    {
      // Accumulates the delta of its input and clamps it: as `base` climbs
      // from 0 to 50 the accumulated delta saturates at `max`.
      name: 'Animated.diffClamp',
      make: (base: Animated.Value) => Animated.diffClamp(base, 0, 20),
      expected: 20,
    },
    {
      name: 'interpolate',
      make: (base: Animated.Value) =>
        base.interpolate({inputRange: [0, 50], outputRange: [0, 500]}),
      expected: 500,
    },
  ];

  for (const useNativeDriver of [false, true]) {
    const driverName = useNativeDriver ? 'native driver' : 'JS driver';

    for (const {name, make, expected} of derivedNodes) {
      it(`${name} notifies its listeners on the ${driverName}`, () => {
        let base: ?Animated.Value;
        let node: ?Animated.Node;

        function MyApp() {
          const value = useAnimatedValue(0);
          base = value;
          node = make(value);
          return (
            <Animated.View
              style={[
                {width: 100, height: 100},
                {transform: [{translateX: node}]},
              ]}
            />
          );
        }

        const root = Fantom.createRoot();
        Fantom.runTask(() => {
          root.render(<MyApp />);
        });

        // The listener is attached before the node is made native, so this
        // also covers the subscription being created from `__makeNative`. The
        // opposite order — attaching once the node is already native — is
        // covered per node type by AnimatedNative-test.
        const values: Array<number> = [];
        const listenerId = nullthrows(node).addListener(state => {
          values.push(state.value);
        });

        let animation: ?Animated.CompositeAnimation;
        Fantom.runTask(() => {
          animation = Animated.timing(nullthrows(base), {
            toValue: 50,
            duration: 100,
            useNativeDriver,
          });
          animation.start();
        });
        Fantom.unstable_produceFramesForDuration(200);
        Fantom.runWorkLoop();

        expect(values.length).toBeGreaterThan(0);
        expect(values[values.length - 1]).toBeCloseTo(expected, 0);

        // Removing the listener stops the updates.
        nullthrows(node).removeListener(listenerId);
        const countAfterRemoval = values.length;
        Fantom.runTask(() => {
          nullthrows(base).setValue(0);
        });
        Fantom.unstable_produceFramesForDuration(32);
        Fantom.runWorkLoop();
        expect(values.length).toBe(countAfterRemoval);

        Fantom.runTask(() => {
          nullthrows(animation).stop();
        });
        Fantom.runTask(() => {
          root.render(<Animated.View style={{width: 1, height: 1}} />);
        });
        Fantom.unstable_produceFramesForDuration(16);
        Fantom.runWorkLoop();
      });
    }
  }
});

describe('Animated.parallel and Animated.stagger', () => {
  let log: Array<string>;
  let time: number;
  let timers: ?Fantom.TimerMock;

  beforeEach(() => {
    log = [];
    time = 0;
    setAnimationTimeProvider(() => time);
    timers = Fantom.installTimerMock();
  });

  afterEach(() => {
    // The native driver reports stopped animations in a later task.
    Fantom.runWorkLoop();
    timers?.uninstall();
    timers = null;
    setAnimationTimeProvider(null);
  });

  // Advances the clocks of both drivers and the delays of a stagger.
  function advance(ms: number) {
    time += ms;
    nullthrows(timers).advanceTimersByTime(ms);
    Fantom.unstable_produceFramesForDuration(ms);
    Fantom.runWorkLoop();
  }

  function logEnd(name: string): (result: {finished: boolean, ...}) => void {
    return ({finished}) => {
      log.push(`${name} ${finished ? 'finished' : 'stopped'}`);
    };
  }

  for (const {name: driverName, useNativeDriver} of DRIVERS) {
    describe(`on the ${driverName}`, () => {
      function animate(
        name: string,
        value: Animated.Value = new Animated.Value(0),
      ): Animated.CompositeAnimation {
        return Animated.timing(value, {
          toValue: 100,
          duration: 100,
          useNativeDriver,
          onComplete: logEnd(name),
        });
      }

      describe('stop', () => {
        it('ends the children in order and then the group, each of them once', () => {
          const group = Animated.parallel([
            animate('a'),
            animate('b'),
            animate('c'),
          ]);
          Fantom.runTask(() => group.start(logEnd('group')));
          advance(50);

          Fantom.runTask(() => group.stop());
          Fantom.runTask(() => group.stop());
          advance(100);

          expect(log).toEqual([
            'a stopped',
            'b stopped',
            'c stopped',
            'group stopped',
          ]);
        });

        it('is done with one child before it stops the next one', () => {
          const group = Animated.parallel(
            ['a', 'b', 'c'].map(name => {
              const animation = animate(name);
              return {
                ...animation,
                stop() {
                  log.push(`stop ${name}`);
                  animation.stop();
                  log.push(`done with ${name}`);
                },
              };
            }),
          );
          Fantom.runTask(() => group.start(logEnd('group')));

          Fantom.runTask(() => group.stop());

          expect(log).toEqual([
            'stop a',
            'a stopped',
            'done with a',
            'stop b',
            'b stopped',
            'done with b',
            'stop c',
            'c stopped',
            'group stopped',
            'done with c',
          ]);
        });

        it('stops 2,000 children', () => {
          const onChildEnd = jest.fn();
          const onGroupEnd = jest.fn();
          const group = Animated.parallel(
            Array.from({length: 2000}, () =>
              Animated.timing(new Animated.Value(0), {
                toValue: 100,
                useNativeDriver,
                onComplete: onChildEnd,
              }),
            ),
          );
          Fantom.runTask(() => group.start(onGroupEnd));

          Fantom.runTask(() => group.stop());

          expect(onChildEnd).toHaveBeenCalledTimes(2000);
          expect(onGroupEnd.mock.calls).toEqual([[{finished: false}]]);
        });

        it('can be called again by the callbacks that it runs', () => {
          const group: Animated.CompositeAnimation = Animated.parallel([
            Animated.timing(new Animated.Value(0), {
              toValue: 100,
              duration: 100,
              useNativeDriver,
              onComplete: result => {
                logEnd('a')(result);
                group.stop();
                log.push('stop() has returned');
              },
            }),
            animate('b'),
            animate('c'),
          ]);
          Fantom.runTask(() =>
            group.start(result => {
              logEnd('group')(result);
              group.stop();
            }),
          );

          Fantom.runTask(() => group.stop());

          expect(log).toEqual([
            'a stopped',
            'b stopped',
            'c stopped',
            'stop() has returned',
            'group stopped',
          ]);
        });

        it('does not stop a group again that its callback restarts', () => {
          const group = Animated.parallel([animate('a'), animate('b')]);
          Fantom.runTask(() =>
            group.start(result => {
              logEnd('group')(result);
              group.reset();
              group.start(logEnd('restarted group'));
            }),
          );

          Fantom.runTask(() => group.stop());
          expect(log).toEqual(['a stopped', 'b stopped', 'group stopped']);

          log = [];
          advance(150);
          // The native driver ends children of the same length in any order.
          expect([...log].sort()).toEqual([
            'a finished',
            'b finished',
            'restarted group finished',
          ]);
        });

        it('can be followed by animations on the same values that stop as well', () => {
          const values = ['a', 'b', 'c'].map(() => new Animated.Value(0));
          const next = values.map((value, i) => animate(`next ${i}`, value));
          const group = Animated.parallel(
            values.map((value, i) => animate(`${i}`, value)),
          );
          Fantom.runTask(() =>
            group.start(() => next.forEach(animation => animation.start())),
          );
          Fantom.runTask(() => group.stop());
          expect(log).toEqual(['0 stopped', '1 stopped', '2 stopped']);
          log = [];

          Fantom.runTask(() => next.forEach(animation => animation.stop()));
          advance(150);

          expect(log).toEqual([
            'next 0 stopped',
            'next 1 stopped',
            'next 2 stopped',
          ]);
        });

        it('leaves the group usable when a callback throws', () => {
          const value = new Animated.Value(0);
          const group = Animated.parallel([
            animate('a'),
            animate('b', value),
            animate('c'),
          ]);
          Fantom.runTask(() =>
            group.start(() => {
              throw new Error('thrown by the callback');
            }),
          );
          Fantom.runTask(() => {
            expect(() => group.stop()).toThrow('thrown by the callback');
          });
          log = [];

          Fantom.runTask(() => {
            group.reset();
            group.start(logEnd('group'));
          });
          Fantom.runTask(() => value.stopAnimation());

          expect(log).toEqual([
            'b stopped',
            'a stopped',
            'c stopped',
            'group stopped',
          ]);
        });

        it('skips empty elements and children that have already ended', () => {
          const value = new Animated.Value(0);
          const group = Animated.parallel(
            [null as $FlowFixMe, animate('a', value), animate('b')],
            {stopTogether: false},
          );
          Fantom.runTask(() => group.start(logEnd('group')));

          Fantom.runTask(() => value.stopAnimation());
          expect(log).toEqual(['a stopped']);

          Fantom.runTask(() => group.stop());
          expect(log).toEqual(['a stopped', 'b stopped', 'group stopped']);
        });

        it('ends the running children of a stagger and starts no others', () => {
          const group = Animated.stagger(40, [
            animate('a'),
            animate('b'),
            animate('c'),
          ]);
          Fantom.runTask(() => group.start(logEnd('group')));
          advance(40);

          Fantom.runTask(() => group.stop());
          advance(200);

          expect(log).toEqual(['a stopped', 'b stopped', 'group stopped']);
        });

        it('ends everything that is nested in the group', () => {
          const group = Animated.parallel([
            Animated.parallel([animate('parallel 1'), animate('parallel 2')]),
            Animated.sequence([
              Animated.parallel([animate('sequence 1'), animate('sequence 2')]),
              animate('rest of the sequence'),
            ]),
            Animated.loop(
              Animated.parallel([animate('loop 1'), animate('loop 2')]),
            ),
            Animated.stagger(1000, [
              animate('stagger 1'),
              animate('stagger 2'),
            ]),
            Animated.delay(1000),
            Animated.timing(new Animated.ValueXY(), {
              toValue: {x: 1, y: 1},
              useNativeDriver,
              onComplete: logEnd('x or y'),
            }),
            Animated.timing(new Animated.Color('black'), {
              toValue: {r: 255, g: 255, b: 255, a: 0},
              useNativeDriver,
              onComplete: logEnd('r, g, b or a'),
            }),
          ]);
          Fantom.runTask(() => group.start(logEnd('group')));

          Fantom.runTask(() => group.stop());
          advance(2000);

          expect(log).toEqual([
            'parallel 1 stopped',
            'parallel 2 stopped',
            'sequence 1 stopped',
            'sequence 2 stopped',
            'loop 1 stopped',
            'loop 2 stopped',
            'stagger 1 stopped',
            'x or y stopped',
            'x or y stopped',
            'r, g, b or a stopped',
            'r, g, b or a stopped',
            'r, g, b or a stopped',
            'r, g, b or a stopped',
            'group stopped',
          ]);
        });
      });

      describe('reset', () => {
        it('ends a running group', () => {
          const group = Animated.parallel([animate('a'), animate('b')]);
          Fantom.runTask(() => group.start(logEnd('group')));

          Fantom.runTask(() => group.reset());

          expect(log).toEqual(['a stopped', 'b stopped', 'group stopped']);
        });
      });

      describe('when the value of one child', () => {
        for (const {name, change, lastEvent} of [
          {
            name: 'is stopped',
            change: (value: Animated.Value) =>
              value.stopAnimation(() => log.push('stopAnimation callback')),
            lastEvent: 'stopAnimation callback',
          },
          {
            name: 'is set',
            change: (value: Animated.Value) => {
              value.addListener(state => log.push(`b is ${state.value}`));
              value.setValue(7);
              value.removeAllListeners();
            },
            lastEvent: 'b is 7',
          },
          {
            name: 'gets another animation',
            change: (value: Animated.Value) =>
              animate('other animation', value).start(),
            lastEvent: 'other animation finished',
          },
        ]) {
          it(`${name}, ends all others and then the group`, () => {
            const value = new Animated.Value(0);
            const group = Animated.parallel([
              animate('a'),
              animate('b', value),
              animate('c'),
            ]);
            Fantom.runTask(() => group.start(logEnd('group')));

            Fantom.runTask(() => change(value));
            advance(150);

            expect(log).toEqual([
              'b stopped',
              'a stopped',
              'c stopped',
              'group stopped',
              lastEvent,
            ]);
          });
        }
      });
    });
  }
});
