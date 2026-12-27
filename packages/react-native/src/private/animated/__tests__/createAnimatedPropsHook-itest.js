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

import {AnimatedEvent} from '../../../../Libraries/Animated/AnimatedEvent';
import AnimatedObject from '../../../../Libraries/Animated/nodes/AnimatedObject';
import AnimatedValue from '../../../../Libraries/Animated/nodes/AnimatedValue';
import createAnimatedPropsHook from '../createAnimatedPropsHook';
import * as Fantom from '@react-native/fantom';
import {Suspense, startTransition, use, useLayoutEffect} from 'react';
import {View} from 'react-native';

describe('useAnimatedProps', () => {
  it('returns the same ref callback when `props` changes', () => {
    const useAnimatedProps = createAnimatedPropsHook(null);

    const refs = [];
    function Sentinel(props: {[key: string]: unknown}): React.Node {
      const [, ref] = useAnimatedProps<{[key: string]: unknown}, unknown>(
        props,
      );
      useLayoutEffect(() => {
        refs.push(ref);
      }, [ref]);
      return null;
    }

    const root = Fantom.createRoot();
    Fantom.runTask(() => root.render(<Sentinel foo={1} />));
    expect(refs.length).toBe(1);
    expect(refs[0]).toBeInstanceOf(Function);

    Fantom.runTask(() => root.render(<Sentinel foo={2} />));
    expect(refs.length).toBe(1);
  });

  it('returns the same ref callback when `AnimatedEvent` is the same', () => {
    const useAnimatedProps = createAnimatedPropsHook(null);

    const refs = [];
    function Sentinel(props: {[key: string]: unknown}): React.Node {
      const [, ref] = useAnimatedProps<{[key: string]: unknown}, unknown>(
        props,
      );
      useLayoutEffect(() => {
        refs.push(ref);
      }, [ref]);
      return null;
    }

    const event = new AnimatedEvent([{}], {useNativeDriver: true});

    const root = Fantom.createRoot();
    Fantom.runTask(() => root.render(<Sentinel foo={event} />));
    expect(refs.length).toBe(1);
    expect(refs[0]).toBeInstanceOf(Function);

    Fantom.runTask(() => root.render(<Sentinel foo={event} />));
    expect(refs.length).toBe(1);
  });

  it('returns a new ref callback when `AnimatedEvent` changes', () => {
    const useAnimatedProps = createAnimatedPropsHook(null);

    const refs = [];
    function Sentinel(props: {[key: string]: unknown}): React.Node {
      const [, ref] = useAnimatedProps<{[key: string]: unknown}, unknown>(
        props,
      );
      useLayoutEffect(() => {
        refs.push(ref);
      }, [ref]);
      return null;
    }

    const eventA = new AnimatedEvent([{}], {useNativeDriver: true});
    const eventB = new AnimatedEvent([{}], {useNativeDriver: true});

    const root = Fantom.createRoot();
    Fantom.runTask(() => root.render(<Sentinel foo={eventA} />));
    expect(refs.length).toBe(1);
    expect(refs[0]).toBeInstanceOf(Function);

    Fantom.runTask(() => root.render(<Sentinel foo={eventB} />));
    expect(refs.length).toBe(2);
    expect(refs[1]).toBeInstanceOf(Function);

    expect(refs[0]).not.toBe(refs[1]);
  });

  describe('arrays and objects', () => {
    type Props = {[key: string]: unknown};

    const neverResolves: Promise<void> = new Promise(() => {});

    function createEvent(): AnimatedEvent {
      return new AnimatedEvent([{nativeEvent: {}}], {useNativeDriver: true});
    }

    function createRowsThatCountReads(count: number) {
      let reads = 0;
      const rows: ReadonlyArray<unknown> = Array.from({length: count}, () => ({
        // $FlowExpectedError[unsafe-getters-setters]
        get title() {
          reads++;
          return 'text';
        },
      }));
      return {rows, getReads: () => reads};
    }

    function createRenderer(isRefNativeView: boolean = true) {
      const useAnimatedProps = createAnimatedPropsHook(null, isRefNativeView);

      const refs: Array<unknown> = [];
      let renderedProps: Props = {};
      function Sentinel({props}: {props: Props}): React.Node {
        const [reducedProps, ref] = useAnimatedProps<Props, unknown>(props);
        renderedProps = {...reducedProps};
        useLayoutEffect(() => {
          refs.push(ref);
        }, [ref]);
        return <View ref={ref} />;
      }
      function Suspender(): React.Node {
        use(neverResolves);
        return null;
      }

      const root = Fantom.createRoot();
      return {
        // Every ref callback that was committed.
        refs,
        render(props: Props): Props {
          Fantom.runTask(() => {
            root.render(
              <Suspense>
                <Sentinel props={props} />
              </Suspense>,
            );
          });
          return renderedProps;
        },
        renderWithoutCommit(props: Props): Props {
          Fantom.runTask(() => {
            startTransition(() => {
              root.render(
                <Suspense>
                  <Sentinel props={props} />
                  <Suspender />
                </Suspense>,
              );
            });
          });
          return renderedProps;
        },
      };
    }

    it('does not search an unchanged prop again when another prop changes', () => {
      const {rows, getReads} = createRowsThatCountReads(10);
      const {render} = createRenderer();

      expect(render({data: rows, onScroll: createEvent()}).data).toBe(rows);
      expect(getReads()).toBe(10);

      expect(render({data: rows, onScroll: createEvent()}).data).toBe(rows);
      expect(getReads()).toBe(10);
    });

    it('updates animated nodes in an unchanged prop when another prop changes', () => {
      const value = new AnimatedValue(1);
      const options = {nested: [{value}]};
      const {render} = createRenderer();

      for (const number of [1, 2, 3]) {
        value.setValue(number);
        expect(render({options, onScroll: createEvent()}).options).toEqual({
          nested: [{value: number}],
        });
      }
    });

    it('finds animated nodes in a prop that had none before', () => {
      const value = new AnimatedValue(1);
      const first = {id: 'first'};
      const last = {id: 'last'};
      const {render} = createRenderer();

      for (const [data, expected] of [
        [
          [{value}, first, last],
          [{value: 1}, first, last],
        ],
        [
          [first, {value}, last],
          [first, {value: 1}, last],
        ],
        [
          [first, last, value],
          [first, last, 1],
        ],
        [[[[{value}]]], [[[{value: 1}]]]],
        [{nested: {value}}, {nested: {value: 1}}],
        [value, 1],
      ]) {
        const staticData = [first, last];
        expect(render({data: staticData}).data).toBe(staticData);
        expect(render({data}).data).toEqual(expected);
      }
    });

    it('does not search deeper than five levels', () => {
      const value = new AnimatedValue(1);
      const tooDeep = [[[[[value]]]]];
      const {render} = createRenderer();

      expect(render({data: []}).data).toEqual([]);
      expect(render({data: tooDeep}).data).toBe(tooDeep);
      expect(render({data: tooDeep, onScroll: createEvent()}).data).toBe(
        tooDeep,
      );
    });

    it('returns a prop unchanged when it no longer has animated nodes', () => {
      const value = new AnimatedValue(1);
      const source = {uri: 'text'};
      const {render} = createRenderer();

      for (const data of [[{value: 5}], {value: 5}, [], 'text', null]) {
        expect(render({data: [{value}], source}).data).toEqual([{value: 1}]);
        expect(render({data, source}).data).toBe(data);
        expect(render({data, source, onScroll: createEvent()}).data).toBe(data);
      }
    });

    it('ignores renders that were not committed', () => {
      const value = new AnimatedValue(1);
      const {refs, render, renderWithoutCommit} = createRenderer();
      const staticData = [{value: 5}];
      const animatedData = [{value}];

      expect(render({data: staticData}).data).toBe(staticData);
      expect(renderWithoutCommit({data: animatedData}).data).toEqual([
        {value: 1},
      ]);
      expect(refs.length).toBe(1);

      expect(render({data: animatedData}).data).toEqual([{value: 1}]);
      expect(refs.length).toBe(2);
      expect(renderWithoutCommit({data: staticData}).data).toBe(staticData);
      expect(refs.length).toBe(2);

      expect(render({data: animatedData}).data).toEqual([{value: 1}]);
      expect(render({data: staticData}).data).toBe(staticData);
    });

    it('returns the same ref callback when they have no animated nodes', () => {
      const value = new AnimatedValue(0);
      const options = [{value}];
      const {refs, render} = createRenderer();

      for (const number of [1, 2, 3]) {
        value.setValue(number);
        const children = [number, 'text', [{number}]];
        const source = {uri: 'text'};
        const style = {opacity: value};
        const props = render({children, options, source, style});
        expect(props.children).toBe(children);
        expect(props.source).toBe(source);
        expect(props.options).toEqual([{value: number}]);
        expect(props.style).toEqual({opacity: number});
      }
      expect(refs.length).toBe(1);
    });

    it('returns a new ref callback if the `ref` may not be a native view', () => {
      const {refs, render} = createRenderer(false);

      render({children: ['a', 'b']});
      render({children: ['a', 'b']});
      expect(refs.length).toBe(2);
    });

    it('returns a new ref callback when animated nodes appear, move or disappear', () => {
      const value = new AnimatedValue(1);
      const {refs, render} = createRenderer();

      for (const [index, [children, expected]] of [
        [
          ['a', 'b'],
          ['a', 'b'],
        ],
        [
          ['a', value],
          ['a', 1],
        ],
        [
          [value, 'a'],
          [1, 'a'],
        ],
        [
          ['a', 'b'],
          ['a', 'b'],
        ],
      ].entries()) {
        expect(render({children}).children).toEqual(expected);
        expect(refs.length).toBe(index + 1);
      }
    });

    it('returns a new ref callback when `AnimatedEvent` replaces an object', () => {
      const {refs, render} = createRenderer();

      render({foo: {}});
      expect(render({foo: createEvent()}).foo).toBeInstanceOf(Function);
      expect(refs.length).toBe(2);
      expect(render({foo: {}}).foo).toEqual({});
      expect(refs.length).toBe(3);
    });

    it('searches a prop once when it changes', () => {
      const searchSpy = jest.spyOn(AnimatedObject, 'from');
      const {render} = createRenderer();
      render({data: [{}], onScroll: createEvent()});

      const data = [{}];
      const getSearches = () =>
        searchSpy.mock.calls.filter(([value]) => value === data).length;
      const onScroll = createEvent();
      render({data, onScroll});
      expect(getSearches()).toBe(1);
      render({data, onScroll});
      render({data, onScroll: createEvent()});
      expect(getSearches()).toBe(1);

      searchSpy.mockRestore();
    });
  });
});
