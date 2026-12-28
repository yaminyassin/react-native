/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags enableSharedPointerEventsBackend:true enableAnimatedTransformsInLayoutQueries:true useSharedAnimatedBackend:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type PointerEvent from '../../../webapis/pointerevents/PointerEvent';
import type {HostInstance} from 'react-native';

import * as ReactNativeFeatureFlags from '../../../featureflags/ReactNativeFeatureFlags';
import NativeFantom from '../../../testing/fantom/specs/NativeFantom';
import LegacySyntheticEvent from '../LegacySyntheticEvent';
import {
  PointerEventTestBed,
  scenario,
} from './pointerevents/PointerEventTestBed';
import * as Fantom from '@react-native/fantom';
import nullthrows from 'nullthrows';
import * as React from 'react';
import {createRef} from 'react';
import {Animated, Easing, ScrollView, View} from 'react-native';

const BOX = {width: 100, height: 100};

const {MouseButton} = Fantom;

const ALL_TYPES = [
  'pointerover',
  'pointerenter',
  'pointerdown',
  'pointermove',
  'pointerrawupdate',
  'pointerup',
  'pointercancel',
  'pointerout',
  'pointerleave',
  'gotpointercapture',
  'lostpointercapture',
  'click',
  'auxclick',
  'contextmenu',
];

/**
 * Calls the listener with the event objects that a node receives.
 */
function listen(
  node: HostInstance,
  types: ReadonlyArray<string>,
  listener: (event: PointerEvent) => void,
): void {
  for (const type of types) {
    // $FlowExpectedError[incompatible-type] The host platform sends pointer events.
    // $FlowExpectedError[prop-missing] Elements are event targets.
    node.addEventListener(type, listener);
  }
}

/**
 * Renders the box `A` and collects a value of every event it receives.
 */
function collect<T>(
  bed: PointerEventTestBed,
  types: ReadonlyArray<string>,
  getValue: (event: PointerEvent) => T,
): {root: Fantom.Root, values: Array<T>} {
  const root = bed.render(bed.node('A', {style: BOX, listen: []}));
  const values: Array<T> = [];
  listen(bed.element('A'), types, event => {
    values.push(getValue(event));
  });
  return {root, values};
}

/**
 * Collects a line with the `relatedTarget` of every event that the nodes with
 * these labels receive.
 */
function collectRelatedTargets(
  bed: PointerEventTestBed,
  root: Fantom.Root,
  labels: ReadonlyArray<string>,
): Array<string> {
  const names: Map<unknown, string> = new Map([
    [null, 'null'],
    [root.document.documentElement, 'html'],
  ]);
  const lines: Array<string> = [];
  for (const label of labels) {
    const node = bed.element(label);
    names.set(node, label);
    listen(
      node,
      [
        'pointerover',
        'pointerout',
        'pointerenter',
        'pointerleave',
        'pointerdown',
      ],
      event => {
        lines.push(
          `${event.type}@${label} ${names.get(event.relatedTarget) ?? '?'}`,
        );
      },
    );
  }
  return lines;
}

/**
 * How much native memory the objects of JavaScript that are in use have told
 * the garbage collector about.
 */
function getExternalBytes(): number {
  global.gc();
  const getStats = nullthrows(global.HermesInternal).getInstrumentedStats;
  return Number(nullthrows(getStats)().js_externalBytes);
}

/**
 * Presses at 10,10. The first move of a touch does not merge with others: it
 * also starts the implicit capture.
 */
function startMoving(bed: PointerEventTestBed, pointer: Fantom.Pointer): void {
  pointer.down(9, 10);
  pointer.moveTo(10, 10);
  bed.runJS();
}

describe('PointerEvent objects from the host platform', () => {
  scenario({
    title: 'bubble, are cancelable and are composed as the specification says',
    reference:
      'Pointer Events 3, section 4.1.3 and the table of section 4.2 (event types).',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const flags: Map<string, string> = new Map();
      const {root} = collect(bed, ALL_TYPES, event => {
        const {type, bubbles, cancelable, composed, isTrusted} = event;
        flags.set(
          type,
          [
            bubbles ? 'bubbles' : '',
            cancelable ? 'cancelable' : '',
            composed ? 'composed' : '',
            isTrusted ? '' : 'not trusted',
          ]
            .filter(Boolean)
            .join(' '),
        );
        if (type === 'pointerdown') {
          // $FlowExpectedError[prop-missing]
          // $FlowExpectedError[incompatible-use]
          event.target?.setPointerCapture(event.pointerId);
        }
      });
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(60, 50);
      pointer.up();
      pointer.leave();
      pointer.down(50, 50);
      pointer.cancel();
      bed.runJS();

      expect(Object.fromEntries(flags)).toEqual({
        pointerover: 'bubbles cancelable composed',
        pointerenter: '',
        pointerdown: 'bubbles cancelable composed',
        pointermove: 'bubbles cancelable composed',
        pointerrawupdate: 'bubbles composed',
        pointerup: 'bubbles cancelable composed',
        pointercancel: 'bubbles composed',
        pointerout: 'bubbles cancelable composed',
        pointerleave: '',
        gotpointercapture: 'bubbles composed',
        lostpointercapture: 'bubbles composed',
        click: 'bubbles cancelable composed',
      });
    },
  });

  scenario({
    title: 'say which node a boundary event comes from or goes to',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events), relatedTarget, and section 4.2 for its default, null.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A finger does not go from one node to another.',
    },
    run(input, bed) {
      const root = bed.render(
        bed.node('row', {
          style: {flexDirection: 'row', width: 200, height: 100},
          listen: [],
          children: [
            bed.node('A', {style: BOX, listen: []}),
            bed.node('B', {style: BOX, listen: []}),
          ],
        }),
      );
      const lines = collectRelatedTargets(bed, root, ['A', 'B']);
      listen(bed.element('A'), ['pointerdown'], event => {
        // $FlowExpectedError[prop-missing]
        bed.element('B').setPointerCapture(event.pointerId);
      });

      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      pointer.hover(150, 50);
      pointer.hover(50, 50);
      bed.runJS();
      expect(lines.splice(0)).toEqual([
        'pointerover@A null',
        'pointerenter@A null',
        'pointerout@A B',
        'pointerleave@A B',
        'pointerover@B A',
        'pointerenter@B A',
        'pointerout@B A',
        'pointerleave@B A',
        'pointerover@A B',
        'pointerenter@A B',
      ]);

      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(60, 50);
      bed.runJS();
      expect(lines.splice(0)).toEqual([
        'pointerdown@A null',
        'pointerout@A B',
        'pointerleave@A B',
        'pointerover@B A',
        'pointerenter@B A',
      ]);
    },
  });

  scenario({
    title:
      'say that a pointer comes from the nearest ancestor that is left when its node was removed',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events), relatedTarget. The ancestor never got a pointerover, so it gets no pointerout.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A finger does not go from one node to another.',
    },
    run(input, bed) {
      const tree = (withChild: boolean) => (
        <View style={{flexDirection: 'row'}}>
          {bed.node('parent', {
            style: BOX,
            listen: [],
            children: withChild
              ? bed.node('child', {style: BOX, listen: []})
              : null,
          })}
          {bed.node('B', {style: BOX, listen: []})}
        </View>
      );
      const root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();
      const lines = collectRelatedTargets(bed, root, ['parent', 'B']);

      bed.holdMounts(root);
      bed.update(root, tree(false));
      pointer.hover(150, 50);
      bed.runJS();
      expect(lines).toEqual([
        'pointerleave@parent B',
        'pointerover@B parent',
        'pointerenter@B parent',
      ]);
    },
  });

  scenario({
    title: 'say that a pointer outside of all views is on the document element',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events), relatedTarget. The document element covers the whole surface.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A finger does not go from one node to another.',
    },
    run(input, bed) {
      const root = bed.render(bed.node('A', {style: BOX, listen: []}));
      const lines = collectRelatedTargets(bed, root, ['A']);
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      pointer.hover(150, 50);
      pointer.hover(50, 50);
      bed.runJS();
      expect(lines).toEqual([
        'pointerover@A null',
        'pointerenter@A null',
        'pointerout@A html',
        'pointerleave@A html',
        'pointerover@A html',
        'pointerenter@A html',
      ]);
    },
  });

  scenario({
    title: 'list the moves they stand for',
    reference:
      'Pointer Events 3, section 10.3 (populating the lists) and the web platform test pointerevent_coalesced_events_attributes.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const types = ['pointerrawupdate', 'pointermove'];
      const {root, values} = collect(bed, types, event => ({
        clientX: event.clientX,
        list: event.getCoalescedEvents(),
        event,
      }));
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      values.length = 0;

      pointer.moveTo(20, 10);
      pointer.moveTo(30, 15);
      pointer.moveTo(50, 20);
      bed.runJS();

      expect(values.map(({event}) => event.type)).toEqual(types);
      for (const {clientX, list, event} of values) {
        expect(clientX).toBe(50);
        expect(list.map(item => item.clientX)).toEqual([20, 30, 50]);
        for (const item of list) {
          expect(item).toBeInstanceOf(globalThis.PointerEvent);
          expect(item.type).toBe(event.type);
          expect(item.isTrusted).toBe(true);
          expect(item.bubbles).toBe(false);
          expect(item.cancelable).toBe(false);
          expect(item.composed).toBe(false);
          expect(item.pointerId).toBe(event.pointerId);
          expect(item.target).toBe(bed.element('A'));
          expect(item.getCoalescedEvents()).toEqual([]);
        }
        expect(event.getPredictedEvents()).toEqual([]);
      }
    },
  });

  scenario({
    title: 'list a pointerrawupdate for itself',
    reference:
      'Pointer Events 3, section 10.3 (populating the lists): the list of a trusted pointermove or pointerrawupdate is never empty.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ['pointerrawupdate'], event =>
        event.getCoalescedEvents().map(item => [item.type, item.clientX]),
      );
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      values.length = 0;

      pointer.moveTo(20, 10);
      bed.runJS();
      expect(values).toEqual([[['pointerrawupdate', 20]]]);
    },
  });

  scenario({
    title: 'list them on their nativeEvent too',
    reference:
      'React on the web: `event.nativeEvent` is the event of the browser, so handlers call `event.nativeEvent.getCoalescedEvents()`.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const lists: Array<unknown> = [];
      const root = bed.render(
        <View
          style={BOX}
          onPointerMove={({nativeEvent}) => {
            lists.push({
              coalesced: nativeEvent
                .getCoalescedEvents?.()
                .map(item => item.clientX),
              predicted: nativeEvent
                .getPredictedEvents?.()
                .map(item => item.clientX),
              copied: Object.values({...nativeEvent}).some(
                value => typeof value === 'function',
              ),
            });
          }}
        />,
      );
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      lists.length = 0;

      pointer.moveTo(20, 10);
      pointer.moveTo(30, 15, {predictedPoints: [{x: 40, y: 20}]});
      bed.runJS();

      expect(lists).toEqual([
        {coalesced: [20, 30], predicted: [40], copied: false},
      ]);
    },
  });

  scenario({
    title:
      'tell the garbage collector how much memory the moves take that they stand for',
    reference:
      'React Native: when JavaScript is late, an event that nobody needs any more can hold hundreds of moves in native memory.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ['pointermove'], event => event);
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      values.length = 0;
      const before = getExternalBytes();

      for (let index = 0; index < 1000; index++) {
        pointer.moveTo(11 + (index % 2), 10);
      }
      bed.runJS();

      expect(values.length).toBe(1);
      expect(getExternalBytes() - before).toBeGreaterThan(200000);
      expect(values[0].getCoalescedEvents().length).toBe(1000);
    },
  });

  scenario({
    title:
      'list what the device measured between two samples, and what the platform predicts',
    reference:
      'Pointer Events 3, section 10 (coalesced and predicted events) and the web platform tests pointerevent_predicted_events_attributes and pointerevent_coalesced_movement.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const describeEvent = (event: PointerEvent) => ({
        clientX: event.clientX,
        movementX: event.movementX,
        buttons: event.buttons,
        target: event.target,
      });
      const {root, values} = collect(
        bed,
        ['pointerdown', 'pointermove', 'pointerup'],
        event => ({
          type: event.type,
          ...describeEvent(event),
          coalesced: event.getCoalescedEvents().map(describeEvent),
          predicted: event.getPredictedEvents().map(describeEvent),
        }),
      );
      const target = bed.element('A');
      const pointer = bed.pointer(input, root);
      pointer.down(10, 10);
      bed.runJS();
      values.length = 0;

      pointer.moveTo(20, 10, {
        pointsBefore: [
          {x: 12, y: 10},
          {x: 17, y: 10},
        ],
        predictedPoints: [
          {x: 25, y: 10},
          {x: 31, y: 10},
        ],
      });
      pointer.moveTo(30, 10, {
        pointsBefore: [{x: 24, y: 10}],
        predictedPoints: [{x: 33, y: 10}],
      });
      pointer.up({predictedPoints: [{x: 40, y: 10}]});
      bed.runJS();

      const at = (clientX: number, movementX: number) => ({
        clientX,
        movementX,
        buttons: 1,
        target,
      });
      expect(values).toEqual([
        {
          type: 'pointermove',
          ...at(30, 20),
          coalesced: [at(12, 2), at(17, 5), at(20, 3), at(24, 4), at(30, 6)],
          // Only the newest prediction counts.
          predicted: [at(33, 3)],
        },
        {
          type: 'pointerup',
          ...at(30, 0),
          buttons: 0,
          coalesced: [],
          predicted: [],
        },
      ]);
    },
  });

  scenario({
    title:
      'have a nativeEvent with nothing but data, also with a list of moves',
    reference:
      'React Native: applications record input with a copy of `event.nativeEvent`.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ['pointermove'], event => event);
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      values.length = 0;

      pointer.moveTo(20, 10);
      pointer.moveTo(30, 15);
      bed.runJS();

      expect(values.length).toBe(1);
      const [event] = values;
      // $FlowExpectedError[prop-missing] Events of React Native have it.
      const nativeEvent: {[key: string]: unknown} = event.nativeEvent;
      const copy = structuredClone(nativeEvent);
      expect(copy.clientX).toBe(30);
      const getPositions = () =>
        event.getCoalescedEvents().map(item => item.clientX);
      expect(getPositions()).toEqual([20, 30]);
      expect(structuredClone(nativeEvent)).toEqual(copy);
      expect(getPositions()).toEqual([20, 30]);
    },
  });

  scenario({
    title: 'have a nativeEvent with nothing but data, also with a related node',
    reference:
      'React Native: applications record input with a copy of `event.nativeEvent`.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A finger does not go from one node to another.',
    },
    run(input, bed) {
      const {root, values} = collect(bed, ['pointerout'], event => event);
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      pointer.hover(150, 50);
      bed.runJS();

      expect(values.length).toBe(1);
      const [event] = values;
      expect(event.relatedTarget).toBe(root.document.documentElement);
      // $FlowExpectedError[prop-missing] Events of React Native have it.
      const nativeEvent: {[key: string]: unknown} = event.nativeEvent;
      expect(structuredClone(nativeEvent).clientX).toBe(150);
    },
  });

  scenario({
    title: 'say how far the pointer moved since the move before them',
    reference:
      'Pointer Lock 2, movementX and movementY. They are 0 for all other events.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(
        bed,
        [
          'pointerdown',
          'pointerrawupdate',
          'pointermove',
          'pointerup',
          'click',
        ],
        event => ({
          type: event.type,
          movement: [event.movementX, event.movementY],
          list: event
            .getCoalescedEvents()
            .map(item => [item.movementX, item.movementY]),
        }),
      );
      const pointer = bed.pointer(input, root);
      startMoving(bed, pointer);
      values.length = 0;

      pointer.moveTo(12, 15);
      pointer.moveTo(16, 12);
      bed.runJS();
      pointer.moveTo(14, 12);
      pointer.up();
      bed.runJS();
      const [first, second] = [
        {
          movement: [6, 2],
          list: [
            [2, 5],
            [4, -3],
          ],
        },
        {movement: [-2, 0], list: [[-2, 0]]},
      ];
      expect(values).toEqual([
        {type: 'pointerrawupdate', ...first},
        {type: 'pointermove', ...first},
        {type: 'pointerrawupdate', ...second},
        {type: 'pointermove', ...second},
        {type: 'pointerup', movement: [0, 0], list: []},
        {type: 'click', movement: [0, 0], list: []},
      ]);
    },
  });

  scenario({
    title: 'are reported with their duration when something listens to them',
    reference:
      'Event Timing API, section 3.3: the entry starts at the time stamp of the event, and the processing is what its handlers do.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const timings: Array<PerformanceEventTiming> = [];
      const observer = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry instanceof PerformanceEventTiming) {
            timings.push(entry);
          }
        }
      });
      observer.observe({type: 'event', durationThreshold: 0});
      const {root, values} = collect(
        bed,
        ['pointerdown', 'pointerup', 'click'],
        event => {
          const end = performance.now() + 2;
          while (performance.now() < end) {}
          return [event.type, event.timeStamp];
        },
      );
      const pointer = bed.pointer(input, root);
      // Virtual pointers are ahead of the clock when they send many samples.
      pointer.down(10, 10, {timeStamp: performance.now()});
      pointer.up({timeStamp: performance.now()});
      bed.runJS();
      observer.disconnect();

      expect(timings.length).toBe(3);
      expect(
        new Map(timings.map(timing => [timing.name, timing.startTime])),
      ).toEqual(new Map(values));
      for (const timing of timings) {
        expect(
          timing.processingEnd - timing.processingStart,
        ).toBeGreaterThanOrEqual(2);
        expect(timing.startTime + timing.duration).toBeGreaterThanOrEqual(
          timing.processingEnd,
        );
      }
    },
  });

  scenario({
    title: 'have what every event of React Native has',
    reference:
      'React Native: handlers in props get a `LegacySyntheticEvent` for all other events.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const lines: Array<unknown> = [];
      const root = bed.render(
        <View
          style={BOX}
          onPointerDown={event => {
            const addLine = () => {
              lines.push([
                event.isDefaultPrevented(),
                event.isPropagationStopped(),
              ]);
            };
            event.persist();
            addLine();
            event.preventDefault();
            addLine();
            event.stopPropagation();
            addLine();
            // $FlowExpectedError[prop-missing] The type has only `registrationName`.
            // $FlowExpectedError[incompatible-use]
            lines.push(event.dispatchConfig.phasedRegistrationNames.bubbled);
          }}
        />,
      );
      bed.pointer(input, root).down(50, 50);
      bed.runJS();
      expect(lines).toEqual([
        [false, false],
        [true, false],
        [true, true],
        'onPointerDown',
      ]);
    },
  });

  scenario({
    title: 'are sent to the document when their element is gone',
    reference:
      'Pointer Events 3, section 9.5 (lostpointercapture): "it MUST be fired at the document" when the capturing element is removed.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const tree = (withB: boolean) => (
        <>
          {bed.node('A', {style: BOX, listen: []})}
          {withB ? bed.node('B', {style: BOX, listen: []}) : null}
        </>
      );
      const root = bed.render(tree(true));
      const targets: Array<unknown> = [];
      // $FlowExpectedError[prop-missing] The document is an event target.
      root.document.addEventListener('lostpointercapture', event => {
        targets.push(event.target);
      });
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      Fantom.runTask(() => {
        // $FlowExpectedError[prop-missing] Elements have the capture methods.
        bed.element('B').setPointerCapture(pointer.pointerId);
      });
      pointer.moveTo(60, 50);
      bed.runJS();
      targets.length = 0;

      bed.update(root, tree(false));
      pointer.moveTo(70, 50);
      bed.runJS();
      expect(targets.length).toBe(1);
      expect(targets[0]).toBe(root.document);
    },
  });

  scenario({
    title: 'lose the pressure when a press is cancelled',
    reference:
      'Pointer Events 3, section 4.1.1 (pressure is 0 when no button is pressed) and section 4.2.7 (pointercancel keeps the values of the event before it).',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ALL_TYPES, event => [
        event.type,
        event.pressure,
        event.buttons,
      ]);
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      values.length = 0;

      pointer.cancel();
      bed.runJS();
      const end = [
        ['pointerout', 0, 0],
        ['pointerleave', 0, 0],
      ];
      expect(values).toEqual(
        input === 'touch'
          ? [
              ['gotpointercapture', 0, 0],
              ['pointercancel', 0.5, 0],
              ['lostpointercapture', 0, 0],
              ...end,
            ]
          : [['pointercancel', 0.5, 0], ...end],
      );
    },
  });

  scenario({
    title: 'have the pressure that the hardware measures, also when that is 0',
    reference:
      'Pointer Events 3, section 4.1.1, pressure. A press has the value 0.5 only on hardware that does not measure it.',
    inputs: {
      mouse: 'A mouse does not measure its pressure.',
      pen: true,
      touch: true,
    },
    run(input, bed) {
      const {root, values} = collect(
        bed,
        ['pointerdown', 'pointermove'],
        event => [event.type, event.pressure],
      );
      const pointer = bed.pointer(input, root);
      pointer.hover(10, 10);
      bed.runJS();
      values.length = 0;

      pointer.down(10, 10, {pressure: 0.75});
      pointer.moveTo(20, 10, {pressure: 0});
      bed.runJS();
      expect(values).toEqual([
        ['pointerdown', 0.75],
        ['pointermove', 0],
      ]);
    },
  });

  scenario({
    title: 'have no pressure after a press, also when the hardware reports one',
    reference:
      'Pointer Events 3, section 4.1.1 (pressure is 0 when no button is pressed) and section 4.2.4 (a pointermove needs a value that changed).',
    inputs: {
      mouse: 'A mouse does not measure its pressure.',
      pen: true,
      touch: true,
    },
    run(input, bed) {
      const {root, values} = collect(
        bed,
        ALL_TYPES,
        event => `${event.type} ${event.pressure}`,
      );
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50, {pressure: 0.75});
      bed.runJS();
      expect(values.at(-1)).toBe('pointerdown 0.75');
      values.length = 0;

      // Android repeats the last pressure when it reports the release.
      pointer.up({pressure: 0.75});
      bed.runJS();
      expect(values).toContain('pointerup 0');
      expect(values.filter(value => !value.endsWith(' 0'))).toEqual([]);

      if (input === 'pen') {
        values.length = 0;
        pointer.hover(50, 50, {pressure: 0});
        bed.runJS();
        expect(values).toEqual([]);
      }
    },
  });

  scenario({
    title: 'have the size of a contact only while there is one',
    reference:
      'Pointer Events 3, section 4.1.1 (width and height are 1 without a contact) and section 4.2.7 (pointercancel keeps the values of the event before it).',
    inputs: {
      mouse: 'A mouse has no contact.',
      pen: true,
      touch: true,
    },
    run(input, bed) {
      const {root, values} = collect(
        bed,
        ALL_TYPES,
        event => `${event.type} ${event.width}x${event.height}`,
      );
      const pointer = bed.pointer(input, root);
      const size = {width: 20, height: 24};
      pointer.down(50, 50, {...size});
      bed.runJS();
      expect(values.at(-1)).toBe('pointerdown 20x24');
      values.length = 0;

      pointer.up({...size});
      bed.runJS();
      expect(values).toContain('pointerup 1x1');
      expect(values.filter(value => !value.endsWith(' 1x1'))).toEqual([]);

      pointer.down(50, 50, {...size});
      bed.runJS();
      values.length = 0;
      pointer.cancel();
      bed.runJS();
      expect(values).toContain('pointercancel 20x24');
    },
  });

  scenario({
    title: 'can be copied with their constructor',
    reference:
      'DOM, constructing events: `new event.constructor(event.type, event)` takes every attribute that is also an option.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ['pointerdown', 'click'], event => [
        event,
        // $FlowExpectedError[invalid-constructor]
        new event.constructor(event.type, event),
      ]);
      const pointer = bed.pointer(input, root);
      pointer.down(50, 40);
      pointer.up();
      bed.runJS();
      const getOptions = (event: PointerEvent) => [
        event.type,
        event.bubbles,
        event.cancelable,
        event.composed,
        event.button,
        event.buttons,
        event.clientX,
        event.clientY,
        event.detail,
        event.isPrimary,
        event.pointerId,
        event.pointerType,
        event.pressure,
        event.width,
      ];
      expect(values.length).toBe(2);
      for (const [event, copy] of values) {
        expect(event.constructor).toBe(global.PointerEvent);
        expect(copy.constructor).toBe(global.PointerEvent);
        expect(getOptions(copy)).toEqual(getOptions(event));
        expect(copy.isTrusted).toBe(false);
        expect(copy.target).toBe(null);
      }
    },
  });

  scenario({
    title: 'have whole numbers as the coordinates of a click',
    reference:
      'Pointer Events 3, section 4.2.12.2: the coordinates of a click are rounded down. Each one is rounded by itself.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(
        <View style={{transform: [{scale: 0.5}], ...BOX}}>
          {bed.node('A', {style: BOX, listen: []})}
        </View>,
      );
      const clicks: Array<PointerEvent> = [];
      listen(bed.element('A'), ['click'], event => {
        clicks.push(event);
      });
      // The box is at 25 to 75, so its middle is at 50.
      const pointer = bed.pointer(input, root);
      pointer.down(50.6, 49.6);
      pointer.up();
      bed.runJS();
      expect(clicks.length).toBe(1);
      const [click] = clicks;
      expect([click.clientX, click.clientY]).toEqual([50, 49]);
      expect([click.screenX, click.screenY]).toEqual([50, 49]);
      // 50 + 0.6 / 0.5 and 50 - 0.4 / 0.5.
      expect([click.offsetX, click.offsetY]).toEqual([51, 49]);
    },
  });

  scenario({
    title: 'have an offset from inside the border of the target on the screen',
    reference:
      'CSSOM View, offsetX and offsetY: relative to the padding edge. React does not know yet where a scroll view or a native animation has moved the target.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const scrollView = createRef<HostInstance>();
      const scale = new Animated.Value(1);
      const offsets: Array<ReadonlyArray<number>> = [];
      const root = bed.render(
        <ScrollView ref={scrollView} style={{width: 200, height: 200}}>
          <Animated.View
            style={{
              width: 200,
              height: 1000,
              borderLeftWidth: 3,
              borderTopWidth: 4,
              transform: [{scale}],
            }}
            onPointerDown={({nativeEvent: {offsetX, offsetY}}) => {
              offsets.push([Math.round(offsetX), Math.round(offsetY)]);
            }}
          />
        </ScrollView>,
      );
      const pointer = bed.pointer(input, root);
      const press = () => {
        pointer.down(50, 60);
        bed.runJS();
        pointer.up();
        bed.runJS();
      };
      press();
      Fantom.scrollTo(scrollView, {x: 0, y: 300});
      press();
      Fantom.runTask(() => {
        Animated.timing(scale, {
          toValue: 3,
          duration: 1000,
          easing: Easing.linear,
          useNativeDriver: true,
        }).start();
      });
      Fantom.unstable_produceFramesForDuration(
        ReactNativeFeatureFlags.animatedDeferStartOfTimingAnimations()
          ? 516
          : 500,
      );
      press();
      expect(offsets).toEqual([
        [47, 56],
        [47, 356],
        // Twice as big around its center, 100,500.
        [72, 426],
      ]);
    },
  });

  scenario({
    title: 'say which mouse button opened a menu or clicked',
    reference:
      'UI Events, auxclick and contextmenu. Pointer Events 3, section 4.1.1.1: button and buttons of these events are those of a mouse event. Section 4.2.12: they have the default value of what only a pointer event has.',
    inputs: {
      mouse: true,
      pen: 'A pen has no secondary button without contact here.',
      touch: 'A finger has no secondary button.',
    },
    run(_input, bed) {
      const {root, values} = collect(
        bed,
        ['click', 'auxclick', 'contextmenu'],
        event => ({
          type: event.type,
          button: event.button,
          buttons: event.buttons,
          detail: event.detail,
          pressure: event.pressure,
        }),
      );
      const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));
      mouse.moveTo(50, 50);
      mouse.press(MouseButton.Secondary);
      mouse.release(MouseButton.Secondary);
      mouse.press(MouseButton.Auxiliary);
      mouse.press(MouseButton.Secondary);
      mouse.release(MouseButton.Secondary);
      mouse.release(MouseButton.Auxiliary);
      bed.runJS();
      const pressure = 0;
      expect(values).toEqual([
        {type: 'contextmenu', button: 2, buttons: 2, detail: 0, pressure},
        {type: 'auxclick', button: 2, buttons: 0, detail: 1, pressure},
        // While the other button is still pressed.
        {type: 'contextmenu', button: 2, buttons: 6, detail: 0, pressure},
        {type: 'auxclick', button: 2, buttons: 4, detail: 1, pressure},
        {type: 'auxclick', button: 1, buttons: 0, detail: 1, pressure},
      ]);
    },
  });

  scenario({
    title: 'count the clicks that follow each other',
    reference:
      'UI Events, click, detail: the number of clicks. How soon and how near they have to follow depends on the platform. A cancelled press is no click.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, values} = collect(bed, ['click'], event => event.detail);
      const pointer = bed.pointer(input, root);
      let timeStamp = 1000;
      const click = (x: number) => {
        pointer.down(x, 50, {timeStamp});
        pointer.up({timeStamp: timeStamp + 20});
        timeStamp += 100;
      };
      click(20);
      click(22);
      click(18);
      // Too far away.
      click(80);
      click(80);
      // Too late.
      timeStamp += 500;
      click(80);
      // After a press that is no click.
      pointer.down(80, 50, {timeStamp});
      pointer.cancel({timeStamp});
      click(80);
      // What the pointer does between two clicks does not matter.
      if (input !== 'touch') {
        pointer.moveTo(20, 50, {timeStamp});
        pointer.cancel({timeStamp});
      }
      click(80);
      bed.runJS();
      expect(values).toEqual([1, 2, 3, 1, 2, 1, 1, 2]);
    },
  });

  describe('of a sample from the platform', () => {
    let bed: PointerEventTestBed;

    beforeEach(() => {
      bed = new PointerEventTestBed();
    });

    afterEach(() => {
      bed.dispose();
    });

    const submit = (root: Fantom.Root, sample: {[key: string]: unknown}) => {
      Fantom.runOnUIThread(() => {
        NativeFantom.submitPointerSample(
          root.getRootTag(),
          Fantom.getNativeTag(bed.element('A')),
          false,
          {...sample, pointerId: 7, pointerType: 'pen'},
        );
      });
    };

    // Each field has another value here, so that none can be mistaken for
    // another one on the way to JavaScript.
    // https://www.w3.org/TR/pointerevents3/#pointerevent-interface
    it('have the value of each field', () => {
      const root = bed.render(
        bed.node('A', {
          style: {...BOX, marginLeft: 10, marginTop: 20},
          listen: [],
        }),
      );
      const events: Array<PointerEvent> = [];
      listen(bed.element('A'), ['pointermove'], event => {
        events.push(event);
      });
      submit(root, {buttons: 1, screenX: 93, screenY: 192, timeStamp: 1000});
      submit(root, {
        buttons: 3,
        clientX: 52,
        clientY: 65,
        screenX: 104,
        screenY: 205,
        width: 4,
        height: 5,
        pressure: 0.125,
        tangentialPressure: 0.25,
        twist: 6,
        altitudeAngle: 0.75,
        azimuthAngle: 0.5,
        persistentDeviceId: 8,
        timeStamp: 1010,
      });
      bed.runJS();

      const values = {
        pointerId: 7,
        pointerType: 'pen',
        isPrimary: true,
        clientX: 52,
        clientY: 65,
        x: 52,
        y: 65,
        pageX: 52,
        pageY: 65,
        screenX: 104,
        screenY: 205,
        offsetX: 42,
        offsetY: 45,
        // How far it moved on the screen.
        movementX: 11,
        movementY: 13,
        width: 4,
        height: 5,
        pressure: 0.125,
        tangentialPressure: 0.25,
        tiltX: 43,
        tiltY: 27,
        twist: 6,
        altitudeAngle: 0.75,
        azimuthAngle: 0.5,
        persistentDeviceId: 8,
        button: 2,
        buttons: 3,
        detail: 0,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
      };
      expect(events.length).toBe(1);
      const [event] = events;
      for (const name of Object.keys(values)) {
        // $FlowExpectedError[invalid-computed-prop]
        expect([name, event[name]]).toEqual([name, values[name]]);
      }
      expect(event.timeStamp).toBe(1010);
      // $FlowExpectedError[prop-missing] Events of React Native have it.
      const nativeEvent: {[key: string]: unknown} = event.nativeEvent;
      expect(nativeEvent).toEqual({
        ...values,
        target: Fantom.getNativeTag(bed.element('A')),
        timeStamp: 1010,
      });
    });

    it('have the modifier keys', () => {
      const keys = ['ctrlKey', 'shiftKey', 'altKey', 'metaKey'];
      const {root, values} = collect(bed, ['pointermove'], event =>
        [event.ctrlKey, event.shiftKey, event.altKey, event.metaKey].join(),
      );
      for (const [index, key] of keys.entries()) {
        submit(root, {[key]: true, clientX: 10 + index, clientY: 10});
        bed.runJS();
      }
      expect(values).toEqual([
        'true,false,false,false',
        'false,true,false,false',
        'false,false,true,false',
        'false,false,false,true',
      ]);
    });
  });

  it('have a class of their own, and other events keep theirs', () => {
    const node = createRef<HostInstance>();
    const events: Array<unknown> = [];
    const add = (event: unknown) => {
      events.push(event);
    };
    const root = Fantom.createRoot();
    Fantom.runTask(() => {
      root.render(<View ref={node} onPointerDown={add} onTouchStart={add} />);
    });
    Fantom.dispatchNativeEvent(node, 'onPointerDown');
    Fantom.dispatchNativeEvent(node, 'onTouchStart', {
      changedTouches: [],
      touches: [],
    });
    expect(events.length).toBe(2);
    expect(events[0]).toBeInstanceOf(globalThis.PointerEvent);
    expect(events[1]).toBeInstanceOf(LegacySyntheticEvent);
    root.destroy();
  });

  describe('of a pointer with an unknown type', () => {
    let bed: PointerEventTestBed;

    beforeEach(() => {
      bed = new PointerEventTestBed();
    });

    afterEach(() => {
      bed.dispose();
    });

    // https://www.w3.org/TR/pointerevents3/#dom-pointerevent-pointertype
    it('have an empty type, and the identifier of the pointer', () => {
      const {root, values} = collect(
        bed,
        ['pointerdown', 'pointerup', 'click'],
        event => [event.type, event.pointerType, event.pointerId],
      );
      const target = Fantom.getNativeTag(bed.element('A'));
      for (const buttons of [1, 0]) {
        Fantom.runOnUIThread(() => {
          NativeFantom.submitPointerSample(root.getRootTag(), target, false, {
            pointerId: 7,
            pointerType: '',
            buttons,
            clientX: 50,
            clientY: 50,
          });
        });
      }
      bed.runJS();
      expect(values).toEqual([
        ['pointerdown', '', 7],
        ['pointerup', '', 7],
        ['click', '', 7],
      ]);
    });
  });
});
