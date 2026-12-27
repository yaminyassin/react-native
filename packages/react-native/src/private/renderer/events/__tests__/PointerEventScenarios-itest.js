/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags useSharedAnimatedBackend:* enableSharedPointerEventsBackend:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type Event from '../../../webapis/dom/events/Event';
import type {InputType} from './pointerevents/PointerEventTestBed';
import type {HostInstance} from 'react-native';

import {flushSync} from '../../../../../Libraries/ReactNative/RendererImplementation';
import {
  PointerEventTestBed,
  formatPointerCapture,
  onThread,
  scenario,
} from './pointerevents/PointerEventTestBed';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {createRef} from 'react';
import {
  Animated,
  Modal,
  ScrollView,
  View,
  useAnimatedValue,
} from 'react-native';

const BOX = {width: 100, height: 100};

/**
 * The expected lists of a row: one for the pointers that hover, a mouse and
 * a pen, and one for a touch.
 */
function expectedFor<T>(input: InputType, hovering: T, touch: T): T {
  return input === 'touch' ? touch : hovering;
}

function setPointerCapture(node: HostInstance, pointerId: number): boolean {
  // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
  node.setPointerCapture(pointerId);
  // $FlowExpectedError[prop-missing]
  return node.hasPointerCapture(pointerId);
}

/**
 * Collects the types of the events a node hears, also of those that have no
 * prop.
 */
function collectTypes(
  node: HostInstance,
  types: ReadonlyArray<string>,
): Array<string> {
  const heard: Array<string> = [];
  for (const type of types) {
    // $FlowExpectedError[prop-missing] Elements are event targets.
    node.addEventListener(type, () => {
      heard.push(type);
    });
  }
  return heard;
}

/**
 * A row of two boxes: `row` holds `A` at x 0 to 100 and `B` at x 100 to 200.
 */
function renderRow(
  bed: PointerEventTestBed,
  options?: {a?: Parameters<PointerEventTestBed['node']>[1]},
): Fantom.Root {
  return bed.render(
    bed.node('row', {
      style: {flexDirection: 'row', width: 300, height: 100},
      children: [
        bed.node('A', {style: BOX, ...options?.a}),
        bed.node('B', {style: BOX}),
      ],
    }),
  );
}

/**
 * A slider with its thumb, and two boxes beside it: `track` holds `slider`
 * at x 0 to 100 with `thumb` in its top left quarter, `s1` at x 100 to 200
 * and `s2` at x 200 to 300.
 */
function renderSlider(
  bed: PointerEventTestBed,
  options?: {
    slider?: Parameters<PointerEventTestBed['node']>[1],
    thumb?: Parameters<PointerEventTestBed['node']>[1],
  },
): Fantom.Root {
  const root = bed.render(
    bed.node('track', {
      style: {flexDirection: 'row', width: 300, height: 100},
      children: [
        bed.node('slider', {
          style: BOX,
          ...options?.slider,
          children: bed.node('thumb', {
            style: {width: 50, height: 50},
            ...options?.thumb,
          }),
        }),
        bed.node('s1', {style: BOX}),
        bed.node('s2', {style: BOX}),
      ],
    }),
  );
  bed.recorder.watchPointerCapture(bed.ref('slider'), 'slider');
  bed.recorder.watchPointerCapture(bed.ref('thumb'), 'thumb');
  return root;
}

const THUMB = {x: 25, y: 25};
const S1 = {x: 150, y: 50};
const S2 = {x: 250, y: 50};

/**
 * One node, `A`, of 200 by 200.
 */
function renderOne(
  bed: PointerEventTestBed,
  options?: Parameters<PointerEventTestBed['node']>[1],
): Fantom.Root {
  return bed.render(
    bed.node('A', {style: {width: 200, height: 200}, ...options}),
  );
}

describe('W3C pointer events', () => {
  scenario({
    title:
      'derives the hover of a pointer on the UI thread while JavaScript is blocked',
    reference:
      'Pointer Events 3, section 4.1.3 (pointerover, pointerenter, pointerout, pointerleave). A native consumer needs them without JavaScript.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A touch does not hover.',
    },
    run(input, bed) {
      const root = renderRow(bed);
      const pointer = bed.pointer(input, root);
      const expected = [
        'over@A',
        'enter@row',
        'enter@A',
        'move@A',
        'out@A',
        'leave@A',
        'over@B',
        'enter@B',
        'move@B',
      ];

      pointer.hover(50, 50);
      pointer.hover(150, 50);

      expect(bed.nativeEvents()).toEqual(onThread('ui', expected));
      expect(bed.jsEvents()).toEqual([]);

      bed.runJS();

      expect(bed.jsEvents()).toEqual(expected);
      expect(bed.nativeEvents()).toEqual([]);
    },
  });

  scenario({
    title:
      'gives JavaScript the rest of a press that it captures, also the moves that had already arrived',
    reference:
      'Pointer Events 3, section 10.2 (process pending pointer capture): a capture applies from the next event that a handler gets, however much input is waiting. Native listeners had those moves before JavaScript asked, so for them the capture starts with the next sample.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A touch is captured implicitly to the node it went down on.',
    },
    run(input, bed) {
      let capturedInListener: ?boolean = null;
      const root = renderSlider(bed, {
        thumb: {
          onEvent: delivery => {
            if (delivery.type === 'pointerdown') {
              capturedInListener = setPointerCapture(
                bed.element('thumb'),
                delivery.fields.pointerId,
              );
            }
          },
        },
      });
      const pointer = bed.pointer(input, root);

      pointer.down(THUMB.x, THUMB.y);
      // These two moves arrive while JavaScript is blocked.
      pointer.moveTo(S1.x, S1.y);
      pointer.moveTo(S2.x, S2.y);
      bed.runJS();

      expect(capturedInListener).toBe(true);

      pointer.moveTo(S2.x + 1, S2.y);
      bed.runJS();
      pointer.up();
      bed.runJS();

      const expected = [
        'over@thumb',
        'enter@track',
        'enter@slider',
        'enter@thumb',
        'move@thumb',
        'down@thumb',
        'got@thumb',
        'move@thumb',
        'move@thumb',
        'move@thumb',
        'up@thumb',
        'lost@thumb',
        'click@thumb',
        'out@thumb',
        'leave@thumb',
        'leave@slider',
        'over@s2',
        'enter@s2',
      ];
      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual(expected);
      expect(bed.nativeEvents()).toEqual(
        onThread('ui', [
          'over@thumb',
          'enter@track',
          'enter@slider',
          'enter@thumb',
          'move@thumb',
          'down@thumb',
          'out@thumb',
          'leave@thumb',
          'leave@slider',
          'over@s1',
          'enter@s1',
          'move@s1',
          'out@s1',
          'leave@s1',
          'over@s2',
          'enter@s2',
          'move@s2',
          // The first sample after JavaScript asked for the capture.
          'out@s2',
          'leave@s2',
          'over@thumb',
          'enter@slider',
          'enter@thumb',
          'got@thumb',
          'move@thumb',
          'up@thumb',
          'lost@thumb',
          'click@thumb',
          'out@thumb',
          'leave@thumb',
          'leave@slider',
          'over@s2',
          'enter@s2',
        ]),
      );
      // From the listener that asked for it until the press ends,
      // `hasPointerCapture()` names the thumb.
      const from = expected.indexOf('got@thumb');
      const until = expected.indexOf('lost@thumb');
      expect(formatPointerCapture(deliveries)).toEqual(
        expected.map(
          (line, index) =>
            `${line}:${index >= from && index < until ? 'thumb' : '-'}`,
        ),
      );
    },
  });

  scenario({
    title:
      'drives the native animations of all nodes from the target up to the root',
    reference:
      'Pointer Events 3, sections 4.2.5 and 4.2.6 (pointermove and pointerrawupdate bubble). A native driver follows an event like a listener of the node.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const box = createRef<HostInstance>();

      function Tree() {
        const x = useAnimatedValue(0);
        const y = useAnimatedValue(0);
        return (
          <View style={{width: 200, height: 200}}>
            <Animated.View
              ref={box}
              style={{
                width: 10,
                height: 10,
                transform: [{translateX: x}, {translateY: y}],
              }}
            />
            <Animated.View
              style={{width: 200, height: 100}}
              onPointerMove={Animated.event([{nativeEvent: {offsetY: y}}], {
                useNativeDriver: true,
              })}>
              <Animated.View
                style={{width: 100, height: 100}}
                // $FlowFixMe[incompatible-type] The type is that of a listener.
                onPointerRawUpdate={Animated.event(
                  [{nativeEvent: {offsetX: x}}],
                  {useNativeDriver: true},
                )}>
                <View collapsable={false} style={{width: 50, height: 50}} />
              </Animated.View>
            </Animated.View>
          </View>
        );
      }

      const root = bed.render(<Tree />);
      const pointer = bed.pointer(input, root);
      if (input === 'touch') {
        pointer.down(10, 30);
      }
      pointer.moveTo(30, 35);

      // The innermost view is the target. It starts 10 below the top.
      expect(Fantom.unstable_getDirectManipulationProps(box).transform).toEqual(
        [{translateX: 30}, {translateY: 25}],
      );
    },
  });

  scenario({
    title: 'gives a native animation every number that an event has',
    reference:
      'Pointer Events 3, section 4.1 (PointerEvent interface). `Animated.event()` with the native driver takes the same values as in JavaScript.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const box = createRef<HostInstance>();
      let event: {readonly [name: string]: unknown} = {};
      const tree = (names: ReadonlyArray<string>) => {
        const values = names.map(() => new Animated.Value(-1));
        return (
          <View
            key={names.length}
            onPointerDown={({nativeEvent}) => {
              // $FlowExpectedError[class-object-subtyping] An object with the values.
              event = nativeEvent;
            }}>
            <Animated.View
              ref={box}
              style={{transform: values.map(translateX => ({translateX}))}}
            />
            <Animated.View
              style={BOX}
              onPointerDown={Animated.event(
                [
                  {
                    nativeEvent: Object.fromEntries(
                      names.map((name, index) => [name, values[index]]),
                    ),
                  },
                ],
                {useNativeDriver: true},
              )}
            />
          </View>
        );
      };
      const root = bed.render(tree(['clientX']));
      const pointer = bed.pointer(input, root);
      const press = () => {
        pointer.down(50, 40);
        bed.runJS();
        pointer.up();
        bed.runJS();
      };
      press();
      const names = Object.keys(event).filter(
        name => name !== 'target' && typeof event[name] === 'number',
      );
      expect(names).toContain('buttons');

      bed.update(root, tree(names));
      press();
      const {transform} = Fantom.unstable_getDirectManipulationProps(box);
      // Native code keeps some of them with less precision.
      const round = (value: unknown) => Math.fround(Number(value));
      expect(
        // $FlowExpectedError[incompatible-use]
        names.map((name, i) => [name, round(transform[i].translateX)]),
      ).toEqual(names.map(name => [name, round(event[name])]));
    },
  });

  scenario({
    title:
      'moves a pointer to the node under it when the press that held the capture ends',
    reference:
      'Pointer Events 3, section 10.4 (implicit release of pointer capture): pointerup, lostpointercapture, click, then the boundary events.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (delivery.type === 'pointerdown' && input !== 'touch') {
              setPointerCapture(bed.element('A'), delivery.fields.pointerId);
            }
          },
        },
      });
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(150, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          [
            'over@A',
            'enter@row',
            'enter@A',
            'move@A',
            'down@A',
            'got@A',
            'move@A',
            'up@A',
            'lost@A',
            'click@A',
            // A pointer that hovers is over B now.
            'out@A',
            'leave@A',
            'over@B',
            'enter@B',
          ],
          [
            'over@A',
            'enter@row',
            'enter@A',
            'down@A',
            'got@A',
            'move@A',
            'up@A',
            'lost@A',
            // A touch that lifted is over nothing. It dragged, so it does not
            // click.
            'out@A',
            'leave@A',
            'leave@row',
          ],
        ),
      );
    },
  });

  scenario({
    title: 'takes a pointer off every node when its press is cancelled',
    reference:
      'Pointer Events 3, section 4.1.3.8 (pointercancel): lostpointercapture, then pointerout and pointerleave, and no click.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (delivery.type === 'pointerdown' && input !== 'touch') {
              setPointerCapture(bed.element('A'), delivery.fields.pointerId);
            }
          },
        },
      });
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(150, 50);
      bed.runJS();
      pointer.cancel();
      bed.runJS();

      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          [
            'over@A',
            'enter@row',
            'enter@A',
            'move@A',
            'down@A',
            'got@A',
            'move@A',
            'cancel@A',
            'lost@A',
            'out@A',
            'leave@A',
            'leave@row',
          ],
          [
            'over@A',
            'enter@row',
            'enter@A',
            'down@A',
            'got@A',
            'move@A',
            'cancel@A',
            'lost@A',
            'out@A',
            'leave@A',
            'leave@row',
          ],
        ),
      );
    },
  });

  scenario({
    title:
      'sends the pointerup of a press to the parent, and no click, when a pointerdown listener removed the target and the removal is not mounted yet',
    reference:
      'Pointer Events 3, section 4.1.3 and the web platform test pointerevent_after_target_removed: an event for a removed node goes to its nearest connected ancestor. Section 4.2.12.3: a click needs a common ancestor of the targets of pointerdown and pointerup in the DOM. Here the UI thread still has the node when the pointer lifts.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const tree = (withChild: boolean): React.MixedElement =>
        bed.node('parent', {
          style: {width: 200, height: 200},
          children: withChild
            ? bed.node('child', {
                style: BOX,
                onEvent: delivery => {
                  if (delivery.type === 'pointerdown') {
                    root.render(tree(false));
                  }
                },
              })
            : null,
        });
      const root: Fantom.Root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);
      const childTag = Fantom.getNativeTag(bed.element('child'));
      bed.holdMounts(root);

      pointer.down(50, 50);
      // The listener asks for the removal and React commits it.
      bed.runJS();
      expect(bed.element('parent').childNodes.length).toBe(0);
      // The pointer lifts over the child that the UI thread still has.
      expect(pointer.up()?.hitPath[0]).toBe(childTag);
      bed.runJS();

      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          [
            'over@child',
            'enter@parent',
            'enter@child',
            'move@child',
            'down@child',
            // The pointer is over the parent now. It entered it before.
            'over@parent',
            'up@parent',
          ],
          [
            'over@child',
            'enter@parent',
            'enter@child',
            'down@child',
            // The pointer is over the parent now. It entered it before.
            'over@parent',
            'up@parent',
            // The UI thread took the touch off the child. The child is gone, so
            // the parent hears that the touch left it.
            'out@parent',
            'leave@parent',
          ],
        ),
      );
    },
  });

  scenario({
    title: 'merges the moves of each pointer on a node for itself',
    reference:
      'Pointer Events 3, section 10.1 (coalesced events). Moves of one pointer are merged only with moves of the same pointer. Moves of others can wait between them, as in Chrome.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderOne(bed);
      const first = bed.pointer(input, root);
      const second = bed.pointer('touch', root);

      first.down(50, 50);
      second.down(60, 60);
      first.moveTo(52, 50);
      second.moveTo(62, 60);
      first.moveTo(54, 50);
      second.moveTo(64, 60);

      expect(bed.nativeEvents({pointers: true})).toEqual(
        onThread(
          'ui',
          expectedFor(
            input,
            [
              'p0 over@A',
              'p0 enter@A',
              'p0 move@A',
              'p0 down@A',
              'p1 over@A',
              'p1 enter@A',
              'p1 down@A',
              'p0 move@A',
              'p1 got@A',
              'p1 move@A',
              'p0 move@A',
              'p1 move@A',
            ],
            [
              'p0 over@A',
              'p0 enter@A',
              'p0 down@A',
              'p1 over@A',
              'p1 enter@A',
              'p1 down@A',
              'p0 got@A',
              'p0 move@A',
              'p1 got@A',
              'p1 move@A',
              'p0 move@A',
              'p1 move@A',
            ],
          ),
        ),
      );

      bed.runJS();

      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries, {pointers: true})).toEqual(
        expectedFor(
          input,
          [
            'p0 over@A',
            'p0 enter@A',
            'p0 move@A',
            'p0 down@A',
            'p1 over@A',
            'p1 enter@A',
            'p1 down@A',
            'p0 move@A',
            'p1 got@A',
            'p1 move@A',
          ],
          [
            'p0 over@A',
            'p0 enter@A',
            'p0 down@A',
            'p1 over@A',
            'p1 enter@A',
            'p1 down@A',
            'p0 got@A',
            'p0 move@A',
            'p1 got@A',
            'p1 move@A',
          ],
        ),
      );
      // Each pointer ends where its last sample was.
      const lastMoveX = (pointerId: number) =>
        deliveries
          .filter(
            delivery =>
              delivery.type === 'pointermove' &&
              delivery.fields.pointerId === pointerId,
          )
          .pop()?.fields.clientX;
      expect(lastMoveX(first.pointerId)).toBe(54);
      expect(lastMoveX(second.pointerId)).toBe(64);
    },
  });

  /**
   * `parent` holds `child1` at x 0 to 100 and `child2` at x 100 to 200.
   */
  function renderSiblings(
    bed: PointerEventTestBed,
    child1?: Parameters<PointerEventTestBed['node']>[1],
  ): Fantom.Root {
    return bed.render(
      bed.node('parent', {
        style: {flexDirection: 'row', width: 200, height: 100},
        children: [
          bed.node('child1', {style: BOX, ...child1}),
          bed.node('child2', {style: BOX}),
        ],
      }),
    );
  }

  scenario({
    title:
      'clicks the common ancestor of the nodes a press went down and up on',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click) and the web platform test pointerevent_click_during_capture, "pointerdown at child1, pointerup at child2, no capture".',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A touch is captured implicitly, it has its own rows.',
    },
    run(input, bed) {
      const root = renderSiblings(bed);
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      pointer.moveTo(150, 50);
      pointer.up();
      bed.runJS();

      expect(bed.jsEvents()).toEqual([
        'over@child1',
        'enter@parent',
        'enter@child1',
        'move@child1',
        'down@child1',
        'out@child1',
        'leave@child1',
        'over@child2',
        'enter@child2',
        'move@child2',
        'up@child2',
        'click@parent',
      ]);
    },
  });

  scenario({
    title: 'clicks the node that holds the capture',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click) and the web platform test pointerevent_click_during_capture, "pointerdown at child1, pointerup at child2, capture at child1".',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A touch that drags does not click.',
    },
    run(input, bed) {
      const root = renderSiblings(bed, {
        onEvent: delivery => {
          if (delivery.type === 'pointerdown') {
            setPointerCapture(bed.element('child1'), delivery.fields.pointerId);
          }
        },
      });
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(150, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      expect(bed.jsEvents()).toEqual([
        'over@child1',
        'enter@parent',
        'enter@child1',
        'move@child1',
        'down@child1',
        'got@child1',
        'move@child1',
        'up@child1',
        'lost@child1',
        'click@child1',
        'out@child1',
        'leave@child1',
        'over@child2',
        'enter@child2',
      ]);
    },
  });

  scenario({
    title:
      'does not click when the node a press went down on was removed, also not the node that holds the capture',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click) does not say it. Browsers click only when both ends of the press have a node.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const tree = (withPressed: boolean) =>
        bed.node('parent', {
          style: {flexDirection: 'row', width: 200, height: 100},
          children: [
            withPressed ? bed.node('pressed', {style: BOX}) : null,
            bed.node('holder', {style: BOX}),
          ],
        });
      const root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      Fantom.runTask(() => {
        setPointerCapture(bed.element('holder'), pointer.pointerId);
      });
      bed.update(root, tree(false));
      bed.recorder.take();

      pointer.up();
      bed.runJS();
      expect(
        bed.jsEvents().filter(line => /^(got|up|lost|click)@/.test(line)),
      ).toEqual(['got@holder', 'up@holder', 'lost@holder']);
    },
  });

  scenario({
    title: 'does not click after a finger or a pen dragged',
    reference:
      'UI Events, "click": what counts as a click depends on the device. Browsers click a finger and a pen only after a tap, and a mouse also after a drag.',
    inputs: {
      mouse: 'A mouse clicks also after a drag.',
      pen: true,
      touch: true,
    },
    run(input, bed) {
      const root = renderOne(bed, {listen: ['pointerup', 'click']});
      const pointer = bed.pointer(input, root, {isDirect: true});

      pointer.down(20, 50);
      pointer.moveTo(80, 50);
      pointer.moveTo(20, 50);
      pointer.up();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['up@A']);

      // The same drag, reported at once.
      pointer.down(20, 50);
      pointer.moveTo(20, 50, {pointsBefore: [{x: 80, y: 50}]});
      pointer.up();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['up@A']);

      pointer.down(80, 50);
      pointer.up();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['up@A', 'click@A']);
    },
  });

  scenario({
    title: 'clicks a node that listens to nothing but click',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click). A press reaches JavaScript when only its click has a listener. A click has the default value of every field that a mouse event does not have, except pointerId and pointerType.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderOne(bed, {listen: ['click']});
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();

      pointer.down(50, 50);
      pointer.up();
      bed.runJS();

      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual(['click@A']);
      expect([
        deliveries[0].fields.pointerType,
        deliveries[0].fields.button,
        deliveries[0].fields.isPrimary,
      ]).toEqual([input, 0, false]);
    },
  });

  /**
   * `card` holds `button` at x 0 to 100, with `label` in its top left
   * quarter, and `sibling` at x 100 to 200.
   */
  function renderCard(bed: PointerEventTestBed): Fantom.Root {
    return bed.render(
      bed.node('card', {
        style: {flexDirection: 'row', width: 300, height: 100},
        children: [
          bed.node('button', {
            style: BOX,
            children: bed.node('label', {style: {width: 50, height: 50}}),
          }),
          bed.node('sibling', {style: BOX}),
        ],
      }),
    );
  }

  for (const {liftOn, from, to} of [
    {liftOn: 'a sibling', from: 97, to: 103},
    {liftOn: 'a child', from: 53, to: 47},
  ]) {
    scenario({
      title: `clicks the node a touch went down on when it lifts on ${liftOn} of that node`,
      reference:
        'Pointer Events 3, section 4.2.12.3 (event dispatch): the target of a click is the target of the pointerup when the pointer was captured. The implicit capture of a touch is like one of setPointerCapture() (section 4.1.3.4). How far a finger may move for a tap is up to the platform.',
      inputs: {
        mouse: 'A mouse has no implicit capture.',
        pen: 'The virtual pen has no implicit capture.',
        touch: true,
      },
      run(input, bed) {
        const root = renderCard(bed);
        const touch = bed.pointer(input, root);
        touch.down(from, 25);
        bed.runJS();
        touch.moveTo(to, 25);
        bed.runJS();
        touch.up();
        bed.runJS();

        expect(bed.jsEvents()).toEqual([
          'over@button',
          'enter@card',
          'enter@button',
          'down@button',
          'got@button',
          'move@button',
          'up@button',
          'lost@button',
          'click@button',
          'out@button',
          'leave@button',
          'leave@card',
        ]);
      },
    });
  }

  scenario({
    title:
      'retargets the samples native listeners see to a capture JavaScript sets on the press after one that nothing heard',
    reference:
      'Pointer Events 3, section 10. The capture is for the press that the listener was called for, although JavaScript never heard of the one before it.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(
        bed.node('row', {
          style: {flexDirection: 'row', width: 300, height: 100},
          listen: [],
          children: [
            bed.node('A', {
              style: BOX,
              onEvent: delivery => {
                if (delivery.type === 'pointerdown') {
                  setPointerCapture(
                    bed.element('B'),
                    delivery.fields.pointerId,
                  );
                }
              },
            }),
            bed.node('B', {style: BOX}),
            bed.node('plain', {style: BOX, listen: []}),
          ],
        }),
      );
      const pointer = bed.pointer(input, root);

      // A press that no listener hears.
      pointer.down(250, 50);
      pointer.up();
      // A press on A, whose pointerdown listener captures to B.
      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(60, 50);
      pointer.up();

      expect(bed.nativeEvents()).toEqual(
        onThread(
          'ui',
          expectedFor(
            input,
            [
              'over@plain',
              'enter@row',
              'enter@plain',
              'move@plain',
              'down@plain',
              'up@plain',
              'click@plain',
              'out@plain',
              'leave@plain',
              'over@A',
              'enter@A',
              'move@A',
              'down@A',
              'out@A',
              'leave@A',
              'over@B',
              'enter@B',
              'got@B',
              'move@B',
              'up@B',
              'lost@B',
              'click@B',
              'out@B',
              'leave@B',
              'over@A',
              'enter@A',
            ],
            [
              'over@plain',
              'enter@row',
              'enter@plain',
              'down@plain',
              'got@plain',
              'up@plain',
              'lost@plain',
              'click@plain',
              'out@plain',
              'leave@plain',
              'leave@row',
              'over@A',
              'enter@row',
              'enter@A',
              'down@A',
              'out@A',
              'leave@A',
              'over@B',
              'enter@B',
              'got@B',
              'move@B',
              'up@B',
              'lost@B',
              'click@B',
              'out@B',
              'leave@B',
              'leave@row',
            ],
          ),
        ),
      );

      bed.runJS();

      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          [
            'over@A',
            'enter@A',
            'move@A',
            'down@A',
            'out@A',
            'leave@A',
            'over@B',
            'enter@B',
            'got@B',
            'move@B',
            'up@B',
            'lost@B',
            'click@B',
            'out@B',
            'leave@B',
            'over@A',
            'enter@A',
          ],
          [
            'over@A',
            'enter@A',
            'down@A',
            'out@A',
            'leave@A',
            'over@B',
            'enter@B',
            'got@B',
            'move@B',
            'up@B',
            'lost@B',
            'click@B',
            'out@B',
            'leave@B',
          ],
        ),
      );
    },
  });

  scenario({
    title:
      'captures the press a listener was called for, also when the UI thread is already in the next one',
    reference:
      'Pointer Events 3, section 10. For JavaScript the rest of the press comes after the listener that captured it, as in a browser. For native listeners that press has ended, and the capture must not apply to the next one.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      let downs = 0;
      let capturedInListener: ?boolean = null;
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (delivery.type === 'pointerdown' && ++downs === 1) {
              capturedInListener = setPointerCapture(
                bed.element('B'),
                delivery.fields.pointerId,
              );
            }
          },
        },
      });
      const pointer = bed.pointer(input, root);
      // The first press has ended and the second has begun by the time the
      // listener of the first pointerdown runs.
      pointer.down(50, 50);
      pointer.up();
      pointer.downHere();
      bed.runJS();
      pointer.moveTo(55, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      // The listener ran with the first press still current for it.
      expect(capturedInListener).toBe(true);
      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          [
            'over@A',
            'enter@row',
            'enter@A',
            'move@A',
            'down@A',
            'out@A',
            'leave@A',
            'over@B',
            'enter@B',
            'got@B',
            'up@B',
            'lost@B',
            'click@B',
            'out@B',
            'leave@B',
            'over@A',
            'enter@A',
            'down@A',
            'move@A',
            'up@A',
            'click@A',
          ],
          [
            'over@A',
            'enter@row',
            'enter@A',
            'down@A',
            'out@A',
            'leave@A',
            'over@B',
            'enter@B',
            'got@B',
            'up@B',
            'lost@B',
            'click@B',
            'out@B',
            'leave@B',
            'leave@row',
            'over@A',
            'enter@row',
            'enter@A',
            'down@A',
            'got@A',
            'move@A',
            'up@A',
            'lost@A',
            'click@A',
            'out@A',
            'leave@A',
            'leave@row',
          ],
        ),
      );
      expect(bed.nativeEvents()).toEqual(
        onThread(
          'ui',
          expectedFor(
            input,
            [
              'over@A',
              'enter@row',
              'enter@A',
              'move@A',
              'down@A',
              'up@A',
              'click@A',
              'down@A',
              'move@A',
              'up@A',
              'click@A',
            ],
            [
              'over@A',
              'enter@row',
              'enter@A',
              'down@A',
              'got@A',
              'up@A',
              'lost@A',
              'click@A',
              'out@A',
              'leave@A',
              'leave@row',
              'over@A',
              'enter@row',
              'enter@A',
              'down@A',
              'got@A',
              'move@A',
              'up@A',
              'lost@A',
              'click@A',
              'out@A',
              'leave@A',
              'leave@row',
            ],
          ),
        ),
      );
    },
  });

  scenario({
    title:
      'clicks for the primary touch only when two touches lift one after the other',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click) and section 4.1.1.1 (isPrimary): only the primary pointer clicks.',
    inputs: {
      mouse: 'All mice are one pointer.',
      pen: 'Another row has two pens.',
      touch: true,
    },
    run(input, bed) {
      const root = renderOne(bed);
      const first = bed.pointer('touch', root);
      const second = bed.pointer('touch', root);

      first.down(50, 50);
      second.down(60, 60);
      bed.runJS();
      first.up();
      bed.runJS();
      second.up();
      bed.runJS();

      expect(bed.jsEvents({pointers: true})).toEqual([
        'p0 over@A',
        'p0 enter@A',
        'p0 down@A',
        'p1 over@A',
        'p1 enter@A',
        'p1 down@A',
        'p0 got@A',
        'p0 up@A',
        'p0 lost@A',
        'p0 click@A',
        'p0 out@A',
        'p0 leave@A',
        'p1 got@A',
        'p1 up@A',
        'p1 lost@A',
        'p1 out@A',
        'p1 leave@A',
      ]);
    },
  });

  scenario({
    title:
      'gives a pointer the same events whether or not another pointer is pressed, captured and cancelled beside it',
    reference:
      'Pointer Events 3, section 10 (capture is per pointer). Capture, cancellation and hover of one pointer never change another.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const firstPointerEvents = (withSecondPointer: boolean) => {
        const localBed = withSecondPointer ? bed : new PointerEventTestBed();
        try {
          const root = renderRow(localBed, {
            a: {
              onEvent: delivery => {
                if (delivery.type === 'pointerdown') {
                  setPointerCapture(
                    localBed.element('A'),
                    delivery.fields.pointerId,
                  );
                }
              },
            },
          });
          const first = localBed.pointer(input, root);
          const second = localBed.pointer('touch', root);

          first.down(50, 50);
          localBed.runJS();
          if (withSecondPointer) {
            second.down(150, 50);
          }
          first.moveTo(150, 50);
          if (withSecondPointer) {
            second.moveTo(50, 50);
          }
          first.moveTo(50, 50);
          if (withSecondPointer) {
            second.cancel();
          }
          first.up();

          const everyPointer = localBed.nativeEvents({pointers: true});
          const native = everyPointer.filter(line => line.startsWith('ui p0 '));
          localBed.runJS();
          const js = localBed
            .jsEvents({pointers: true})
            .filter(line => line.startsWith('p0 '));
          return {native, js, everyPointer};
        } finally {
          if (localBed !== bed) {
            localBed.dispose();
          }
        }
      };
      const expected = expectedFor(
        input,
        [
          'p0 over@A',
          'p0 enter@row',
          'p0 enter@A',
          'p0 move@A',
          'p0 down@A',
          'p0 got@A',
          'p0 move@A',
          'p0 move@A',
          'p0 up@A',
          'p0 lost@A',
          'p0 click@A',
        ],
        [
          'p0 over@A',
          'p0 enter@row',
          'p0 enter@A',
          'p0 down@A',
          'p0 got@A',
          'p0 move@A',
          'p0 move@A',
          'p0 up@A',
          'p0 lost@A',
          'p0 out@A',
          'p0 leave@A',
          'p0 leave@row',
        ],
      );

      const alone = firstPointerEvents(false);
      const together = firstPointerEvents(true);

      // What the two pointers produce together, with the second one pressed,
      // captured and cancelled between the samples of the first.
      expect(together.everyPointer).toEqual(
        onThread(
          'ui',
          expectedFor(
            input,
            [
              'p0 over@A',
              'p0 enter@row',
              'p0 enter@A',
              'p0 move@A',
              'p0 down@A',
              'p1 over@B',
              'p1 enter@row',
              'p1 enter@B',
              'p1 down@B',
              'p0 got@A',
              'p0 move@A',
              'p1 got@B',
              'p1 move@B',
              'p0 move@A',
              'p1 cancel@B',
              'p1 lost@B',
              'p1 out@B',
              'p1 leave@B',
              'p1 leave@row',
              'p0 up@A',
              'p0 lost@A',
              'p0 click@A',
            ],
            [
              'p0 over@A',
              'p0 enter@row',
              'p0 enter@A',
              'p0 down@A',
              'p1 over@B',
              'p1 enter@row',
              'p1 enter@B',
              'p1 down@B',
              'p0 got@A',
              'p0 move@A',
              'p1 got@B',
              'p1 move@B',
              'p0 move@A',
              'p1 cancel@B',
              'p1 lost@B',
              'p1 out@B',
              'p1 leave@B',
              'p1 leave@row',
              'p0 up@A',
              'p0 lost@A',
              'p0 out@A',
              'p0 leave@A',
              'p0 leave@row',
            ],
          ),
        ),
      );
      expect(together.native).toEqual(onThread('ui', expected));
      expect(together.native).toEqual(alone.native);
      expect(together.js).toEqual(alone.js);
    },
  });

  scenario({
    title:
      'keeps a slider with touchAction="none" in a scroll view from being cancelled while JavaScript is blocked',
    reference:
      'Pointer Events 3, section 5 (touch-action) and section 10.3 (implicit pointer capture). Both are decided on the UI thread when the touch goes down.',
    inputs: {
      mouse: 'A native scroll view takes over touches only.',
      pen: 'A native scroll view takes over touches only.',
      touch: true,
    },
    run(input, bed) {
      const scrollView = createRef<HostInstance>();
      const root = bed.render(
        <ScrollView ref={scrollView} style={{width: 300, height: 300}}>
          {bed.node('slider', {
            style: {width: 300, height: 60},
            touchAction: 'none',
            children: bed.node('thumb', {style: {width: 60, height: 60}}),
          })}
          <View style={{width: 300, height: 900}} />
        </ScrollView>,
      );
      const touch = Fantom.createPointer(
        'touch',
        bed.pointerOptions(root, {
          nativeScrollViews: [{node: scrollView, axis: 'y'}],
        }),
      );
      const expected = [
        'over@thumb',
        'enter@slider',
        'enter@thumb',
        'down@thumb',
        'got@thumb',
        'move@thumb',
        'move@thumb',
        'up@thumb',
        'lost@thumb',
        'out@thumb',
        'leave@thumb',
        'leave@slider',
      ];

      touch.down(30, 10);
      const withinSlop = touch.moveTo(60, 15);
      // 40 points down: far past the slop of a vertical scroll view.
      const pastSlop = touch.moveTo(120, 50);
      touch.up();

      expect([withinSlop.nativeScroll, pastSlop.nativeScroll]).toEqual([
        'none',
        'disallowed',
      ]);
      expect(bed.nativeEvents()).toEqual(onThread('ui', expected));

      bed.runJS();

      // Both moves waited, so JavaScript hears one.
      expect(bed.jsEvents()).toEqual(
        expected.filter((line, index) => index !== 5),
      );
      // $FlowExpectedError[prop-missing]
      expect(scrollView.current?.scrollTop).toBe(0);
    },
  });

  scenario({
    title:
      'captures a pointer to a node that the listener of the pointerdown created, before the host mounted it',
    reference:
      'Pointer Events 3, section 10.1. JavaScript can capture to every node that is in its document.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      let capturedInEffect: ?boolean = null;
      let pointerId = -1;

      function Created() {
        React.useLayoutEffect(() => {
          capturedInEffect = setPointerCapture(
            bed.element('created'),
            pointerId,
          );
        }, []);
        return bed.node('created', {style: BOX});
      }

      const tree = (withCreated: boolean): React.MixedElement =>
        bed.node('row', {
          style: {flexDirection: 'row', width: 300, height: 100},
          listen: [],
          children: [
            bed.node('A', {
              style: BOX,
              onEvent: delivery => {
                if (delivery.type === 'pointerdown') {
                  pointerId = delivery.fields.pointerId;
                  root.render(tree(true));
                }
              },
            }),
            withCreated ? <Created key="created" /> : null,
          ],
        });
      const root: Fantom.Root = bed.render(tree(false));
      const pointer = bed.pointer(input, root);
      // The UI thread does not mount what the listener creates until the
      // mounts are released.
      bed.holdMounts(root);

      pointer.down(50, 50);
      // React commits the new node and its effect asks for the capture.
      bed.runJS();
      expect(capturedInEffect).toBe(true);
      pointer.moveTo(60, 50);
      bed.runJS();
      bed.releaseMounts(root);
      pointer.moveTo(70, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      const press = [
        'down@A',
        'out@A',
        'leave@A',
        'over@created',
        'enter@created',
        'got@created',
        'move@created',
        'move@created',
        'up@created',
        'lost@created',
      ];
      const expected = [
        'over@A',
        'enter@A',
        ...expectedFor(
          input,
          [
            'move@A',
            ...press,
            'click@created',
            'out@created',
            'leave@created',
            'over@A',
            'enter@A',
          ],
          // It moved too far for a click.
          [...press, 'out@created', 'leave@created'],
        ),
      ];
      expect(bed.jsEvents()).toEqual(expected);
      expect(bed.nativeEvents().filter(line => !line.endsWith('@row'))).toEqual(
        onThread('ui', expected),
      );
    },
  });

  /**
   * `row` holds `A` at x 0 to 100, `B` at x 100 to 200 and, unless it is left
   * out, `created` at x 200 to 300. Only `A` and `created` listen to moves.
   */
  function renderRowWithCreated(
    bed: PointerEventTestBed,
    withCreated: boolean,
  ): React.MixedElement {
    const listen: Array<Fantom.PointerEventName> = [
      'pointermove',
      'gotpointercapture',
      'lostpointercapture',
    ];
    return bed.node('row', {
      style: {flexDirection: 'row', width: 300, height: 100},
      listen: [],
      children: [
        bed.node('A', {style: BOX, listen}),
        bed.node('B', {
          style: BOX,
          listen: ['gotpointercapture', 'lostpointercapture'],
        }),
        withCreated ? bed.node('created', {style: BOX, listen}) : null,
      ],
    });
  }

  scenario({
    title:
      'gives JavaScript every move of a pointer that a node captured before it was mounted',
    reference:
      'Pointer Events 3, section 10. The pointer belongs to the new node for JavaScript, but still to another one, which listens to nothing, for native code.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(renderRowWithCreated(bed, false));
      const pointer = bed.pointer(input, root);
      pointer.down(150, 50);
      bed.runJS();
      bed.recorder.take();

      bed.holdMounts(root);
      bed.update(root, renderRowWithCreated(bed, true));
      Fantom.runTask(() => {
        setPointerCapture(bed.element('created'), pointer.pointerId);
      });
      for (let x = 151; x <= 153; x++) {
        pointer.moveTo(x, 50);
        bed.runJS();
      }
      expect(bed.jsEvents()).toEqual([
        'got@created',
        'move@created',
        'move@created',
        'move@created',
      ]);
    },
  });

  scenario({
    title: 'forgets a capture by a node that was removed before it was mounted',
    reference:
      'Pointer Events 3, section 4.1.3.2: a pending target that is not connected any more is cleared. Native code never sees the node, and must not wait for it.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(renderRowWithCreated(bed, false));
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      Fantom.runTask(() => {
        setPointerCapture(bed.element('B'), pointer.pointerId);
      });
      pointer.moveTo(51, 50);
      bed.runJS();
      expect(bed.jsEvents().pop()).toBe('got@B');

      bed.holdMounts(root);
      bed.update(root, renderRowWithCreated(bed, true));
      Fantom.runTask(() => {
        setPointerCapture(bed.element('created'), pointer.pointerId);
      });
      bed.update(root, renderRowWithCreated(bed, false));
      bed.nativeEvents();
      bed.releaseMounts(root);

      for (let x = 52; x <= 54; x++) {
        pointer.moveTo(x, 50);
        bed.runJS();
      }
      const expected = ['lost@B', 'move@A', 'move@A', 'move@A'];
      expect(bed.jsEvents()).toEqual(expected);
      expect(
        bed.nativeEvents().filter(line => /(lost|got|move)@/.test(line)),
      ).toEqual(onThread('ui', expected));
    },
  });

  // Native code never knew these captures, so only JavaScript can lose them.
  for (const {title, releasedBy, expected} of [
    {
      title: 'that was removed before it was mounted',
      releasedBy: null,
      expected: 'lost@document',
    },
    {
      title: 'that released it before it was mounted',
      releasedBy: 'JavaScript',
      expected: 'lost@created',
    },
  ]) {
    scenario({
      title: `tells JavaScript that it lost the capture by a node ${title}, also when nothing listens to moves`,
      reference:
        'Pointer Events 3, section 9.5 (lostpointercapture). It goes to the document when the node that captured the pointer is not connected any more.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const renderNodes = (withCreated: boolean) => {
          const listen: Array<Fantom.PointerEventName> = [
            'gotpointercapture',
            'lostpointercapture',
          ];
          return bed.node('row', {
            style: {flexDirection: 'row', width: 300, height: 100},
            listen: [],
            children: [
              bed.node('A', {style: BOX, listen: []}),
              withCreated ? bed.node('created', {style: BOX, listen}) : null,
            ],
          });
        };
        const root = bed.render(renderNodes(false));
        bed.recorder.listen(root.document, 'document', {
          types: ['lostpointercapture'],
        });
        const pointer = bed.pointer(input, root);
        pointer.down(50, 50);
        bed.runJS();

        bed.holdMounts(root);
        bed.update(root, renderNodes(true));
        const created = bed.element('created');
        Fantom.runTask(() => {
          setPointerCapture(created, pointer.pointerId);
        });
        pointer.moveTo(51, 50);
        bed.runJS();
        expect(bed.jsEvents().pop()).toBe('got@created');
        // JavaScript has nothing left to do for the moves from here on.
        pointer.moveTo(52, 50);
        bed.runJS();

        if (releasedBy === 'JavaScript') {
          Fantom.runTask(() => {
            // $FlowExpectedError[prop-missing] Elements have the capture methods.
            created.releasePointerCapture(pointer.pointerId);
          });
        } else {
          bed.update(root, renderNodes(false));
          bed.releaseMounts(root);
        }
        pointer.moveTo(53, 50);
        bed.runJS();
        pointer.moveTo(54, 50);
        bed.runJS();
        expect(bed.jsEvents()[0]).toBe(expected);
      },
    });
  }

  scenario({
    title: 'does not merge a move after a press into a move from before it',
    reference:
      'Pointer Events 3, section 4.1.3.3 (pointermove). Plain moves are merged only within one press, or within one stretch of hovering.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'A touch has no move before its press.',
    },
    run(input, bed) {
      const root = renderOne(bed, {listen: ['pointermove']});
      const pointer = bed.pointer(input, root);

      // Everything is queued before JavaScript runs, and only the moves
      // have a listener: JavaScript never hears of the press between them.
      pointer.hover(50, 50);
      pointer.hover(52, 50);
      pointer.downHere();
      pointer.up();
      pointer.hover(54, 50);
      bed.runJS();

      const moves = bed.recorder.take();
      expect(Fantom.formatPointerEvents(moves)).toEqual(['move@A', 'move@A']);
      expect(moves.map(move => move.fields.clientX)).toEqual([52, 54]);
    },
  });

  scenario({
    title:
      'sends the moves of a touch to the node under it once a pointerdown listener released the implicit capture',
    reference:
      'Pointer Events 3, section 10.3 (implicit pointer capture) and 10.2 (releasePointerCapture). The capture a touch gets at pointerdown is pending until the next event, and a listener may release it before it takes effect.',
    inputs: {
      mouse: 'A mouse has no implicit capture.',
      pen: 'A pen has no implicit capture.',
      touch: true,
    },
    run(input, bed) {
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (delivery.type === 'pointerdown') {
              // $FlowExpectedError[prop-missing] Elements have the capture methods.
              bed.element('A').releasePointerCapture(delivery.fields.pointerId);
            }
          },
        },
      });
      const touch = bed.pointer(input, root);

      touch.down(50, 50);
      bed.runJS();
      touch.moveTo(150, 50);
      bed.runJS();
      touch.moveTo(160, 50);
      bed.runJS();
      touch.up();
      bed.runJS();

      expect(bed.jsEvents()).toEqual([
        'over@A',
        'enter@row',
        'enter@A',
        'down@A',
        'out@A',
        'leave@A',
        'over@B',
        'enter@B',
        'move@B',
        'move@B',
        'up@B',
        'out@B',
        'leave@B',
        'leave@row',
      ]);
    },
  });

  scenario({
    title:
      'delivers a move to a listener added with addEventListener on a view that was flattened away',
    reference:
      'Pointer Events 3, section 4.1.3.3 (pointermove), and React Native view flattening: a node without a native view is still the target of the events at its place.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const flat = createRef<HostInstance>();
      const root = bed.render(
        bed.node('host', {
          style: {width: 200, height: 200},
          listen: [],
          children: <View ref={flat} style={BOX} />,
        }),
      );
      bed.recorder.listen(flat, 'flat', {types: ['pointermove']});
      const pointer = bed.pointer(input, root);

      if (input === 'touch') {
        pointer.down(50, 50);
      }
      const move = pointer.moveTo(60, 50);
      bed.runJS();

      // The platform has no view for the node, so it reports the host.
      expect(move?.hitPath).toEqual([
        Fantom.getNativeTag(bed.element('host')),
        Number(root.getRootTag()),
      ]);
      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual(['move@flat']);
      expect(deliveries.map(delivery => delivery.phase)).toEqual(['target']);
    },
  });

  scenario({
    title:
      'finds the views that were flattened away where they are after each render',
    reference:
      'Pointer Events 3, section 4.1.3.3 (pointermove), and React Native view flattening. The backend remembers what it found in a native view, which must not outlive a change of the tree.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'The node that a touch went down on captures it.',
    },
    run(input, bed) {
      const first = createRef<HostInstance>();
      const second = createRef<HostInstance>();
      const host = (top: number, hasSecond: boolean = false) =>
        bed.node('host', {
          style: {width: 200, height: 200},
          listen: [],
          children: (
            <>
              <View ref={first} style={[BOX, {position: 'absolute', top}]} />
              {hasSecond ? (
                <View ref={second} style={[BOX, {position: 'absolute', top}]} />
              ) : null}
            </>
          ),
        });
      const root = bed.render(host(0));
      const pointer = bed.pointer(input, root);
      const move = (x: number, y: number) => {
        pointer.moveTo(x, y);
        bed.runJS();
        return Fantom.formatPointerEvents(bed.recorder.take());
      };

      bed.recorder.listen(first, 'first', {types: ['pointermove']});
      expect(move(50, 50)).toEqual(['move@first']);
      expect(move(51, 50)).toEqual(['move@first']);
      expect(move(51, 150)).toEqual([]);

      bed.update(root, host(100));
      expect(move(52, 150)).toEqual(['move@first']);
      expect(move(52, 50)).toEqual([]);

      bed.update(root, host(100, true));
      bed.recorder.listen(second, 'second', {types: ['pointermove']});
      expect(move(53, 150)).toEqual(['move@second']);

      bed.update(root, host(100));
      expect(move(54, 150)).toEqual(['move@first']);
    },
  });

  scenario({
    title: 'stops at a listener that calls stopPropagation',
    reference:
      'DOM, section 2.9 (dispatching events). Pointer Events 3, section 4.1.3: every pointer event but pointerenter and pointerleave bubbles.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(
        bed.node('parent', {
          style: {width: 200, height: 200},
          children: bed.node('child', {
            style: BOX,
            onEvent: (delivery, event) => {
              event.stopPropagation();
            },
          }),
        }),
      );
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      pointer.up();
      bed.runJS();

      const deliveries = bed.recorder.take();
      const heardBy = (label: string) =>
        Fantom.formatPointerEvents(
          deliveries.filter(delivery => delivery.currentTarget === label),
        );
      expect(heardBy('child')).toEqual(
        expectedFor(
          input,
          [
            'over@child',
            'enter@child',
            'move@child',
            'down@child',
            'up@child',
            'click@child',
          ],
          [
            'over@child',
            'enter@child',
            'down@child',
            'got@child',
            'up@child',
            'lost@child',
            'click@child',
            'out@child',
            'leave@child',
          ],
        ),
      );
      // The parent hears what is sent to itself and nothing of the child's.
      expect(heardBy('parent')).toEqual(
        expectedFor(input, ['enter@parent'], ['enter@parent', 'leave@parent']),
      );
    },
  });

  scenario({
    title:
      'calls the listeners that a listener adds to the ancestors of the only node that listens',
    reference:
      'DOM, section 2.9 (dispatching events). The listeners of a node are read when it is the turn of the node, so one that is added to a node further up is called.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const heard: Array<string> = [];
      const add = (target: unknown, name: string, capture: boolean) => {
        // $FlowExpectedError[incompatible-use] Nodes are event targets.
        // $FlowExpectedError[prop-missing]
        target.addEventListener(
          'pointerdown',
          () => {
            heard.push(name);
          },
          {capture},
        );
      };
      let isAdded = false;
      const root: Fantom.Root = bed.render(
        <View style={{width: 200, height: 200}} ref={bed.ref('grandparent')}>
          <View ref={bed.ref('parent')}>
            <View
              ref={bed.ref('child')}
              style={BOX}
              // $FlowFixMe[prop-missing] The props of the feature.
              onPointerDown={() => {
                heard.push('child');
                if (!isAdded) {
                  isAdded = true;
                  add(bed.element('parent'), 'parent', false);
                  // Its turn is over.
                  add(bed.element('parent'), 'parent (capture)', true);
                  add(bed.element('grandparent'), 'grandparent', false);
                  add(root.document.documentElement, 'html', false);
                }
              }}
            />
          </View>
        </View>,
      );
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      expect(heard.splice(0)).toEqual([
        'child',
        'parent',
        'grandparent',
        'html',
      ]);

      pointer.up();
      pointer.down(50, 50);
      bed.runJS();
      expect(heard).toEqual([
        'parent (capture)',
        'child',
        'parent',
        'grandparent',
        'html',
      ]);
    },
  });

  scenario({
    title: 'keeps the path of an event when a listener removes the nodes on it',
    reference:
      'DOM, section 2.9 (dispatching events). The path is known before the first listener is called.',
    inputs: {
      mouse: true,
      pen: 'Native code remembers that the window listened for the mouse, and then the whole path is known.',
      touch: 'The responder system looks at the path of a touch before that.',
    },
    run(input, bed) {
      const names: Map<unknown, string> = new Map();
      const heard: Array<string> = [];
      const listenerOfWindow = () => {
        heard.push('listener of window');
      };
      const root: Fantom.Root = bed.render(
        <View ref={bed.ref('parent')} style={BOX}>
          <View
            ref={bed.ref('child')}
            style={BOX}
            // $FlowExpectedError[incompatible-type] The type is the older one.
            onPointerMove={(event: Event) => {
              flushSync(() => root.render(<View key="another one" />));
              heard.push(
                ...event.composedPath().map(node => names.get(node) ?? '?'),
              );
              // $FlowExpectedError[prop-missing] The global object is `window`.
              globalThis.addEventListener('pointermove', listenerOfWindow);
            }}
          />
        </View>,
      );
      names.set(bed.element('child'), 'child');
      names.set(bed.element('parent'), 'parent');
      names.set(root.document.documentElement, 'html');
      names.set(root.document, 'document');
      names.set(globalThis, 'window');
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();
      // $FlowExpectedError[prop-missing] The global object is `window`.
      globalThis.removeEventListener('pointermove', listenerOfWindow);
      expect(heard).toEqual([
        'child',
        'parent',
        'html',
        'document',
        'window',
        'listener of window',
      ]);
    },
  });

  scenario({
    title: 'has an event that a listener can dispatch again at another node',
    reference:
      'DOM, section 2.9 (dispatching events). The event then takes the whole path of the other node, also when fewer nodes listened the first time.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(
        <View style={{width: 200, height: 200}}>
          <View ref={bed.ref('A')} style={BOX} />
          <View ref={bed.ref('row')} style={BOX}>
            <View>
              <View ref={bed.ref('B')} />
            </View>
          </View>
        </View>,
      );
      const heard: Array<string> = [];
      const events: Array<Event> = [];
      // $FlowExpectedError[prop-missing] Elements are event targets.
      bed.element('A').addEventListener('pointerdown', event => {
        heard.push(`A ${String(event.isTrusted)}`);
        events.push(event);
      });
      // $FlowExpectedError[prop-missing]
      bed.element('row').addEventListener('pointerdown', event => {
        heard.push(`row ${String(event.isTrusted)}`);
        expect(event).toBe(events[0]);
        expect(event.target).toBe(bed.element('B'));
      });
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      expect(heard).toEqual(['A true']);

      // $FlowExpectedError[prop-missing]
      bed.element('B').dispatchEvent(events[0]);
      expect(heard).toEqual(['A true', 'row false']);
    },
  });

  scenario({
    title: 'sends no event of a surface that a handler destroyed',
    reference:
      'Pointer Events 3, section 4.1.1 (pointerId). The state of a pointer belongs to the surface it is on and ends with it.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = bed.render(
        bed.node('A', {
          style: BOX,
          listen: [],
          props: {pointerEvents: 'none'},
        }),
      );
      const types: Array<string> = [];
      const {document} = root;
      for (const type of ['pointerdown', 'pointerup', 'pointerout', 'click']) {
        // $FlowExpectedError[incompatible-type] The document is an EventTarget.
        // $FlowExpectedError[prop-missing]
        document.addEventListener(type, () => {
          types.push(type);
          if (type === 'pointerup') {
            bed.destroy(root);
          }
        });
      }
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.up();
      bed.runJS();
      expect(types).toEqual(['pointerdown', 'pointerup']);
    },
  });

  scenario({
    title:
      'starts a pointer from nothing on a new surface after the surface it was pressed on was destroyed',
    reference:
      'Pointer Events 3, section 4.1.1 (pointerId). The state of a pointer belongs to the surface it is on and ends with it.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const first = renderOne(bed);
      const pointer = bed.pointer(input, first);
      pointer.down(50, 50);
      bed.runJS();
      bed.destroy(first);
      bed.runJS();
      bed.recorder.take();
      // The platform still reports the release. Nobody gets an event of it.
      pointer.up();
      bed.runJS();
      expect(bed.recorder.take()).toEqual([]);

      const second = bed.render(
        bed.node('B', {style: {width: 200, height: 200}}),
      );
      const again = bed.pointer(input, second);
      again.down(50, 50);
      again.up();
      bed.runJS();

      expect(again.pointerId).toBe(pointer.pointerId);
      expect(bed.jsEvents()).toEqual(
        expectedFor(
          input,
          ['over@B', 'enter@B', 'move@B', 'down@B', 'up@B', 'click@B'],
          [
            'over@B',
            'enter@B',
            'down@B',
            'got@B',
            'up@B',
            'lost@B',
            'click@B',
            'out@B',
            'leave@B',
          ],
        ),
      );
    },
  });

  scenario({
    title: 'forgets a press that did not end before its surface was destroyed',
    reference:
      'Pointer Events 3, section 4.1.2 (the primary pointer). A pointer that is gone is not pressed any more. It does not keep its identifier, and does not keep the next pointer from being the primary one.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      // The next pointer has the same identifier, or another one.
      for (const pointerIdOffset of [0, 100]) {
        const first = renderOne(bed);
        bed.pointer(input, first).down(50, 50);
        bed.runJS();
        bed.destroy(first);
        bed.runJS();
        bed.recorder.take();

        const second = renderOne(bed, {
          listen: ['pointerdown', 'pointerup', 'click'],
        });
        const next = bed.pointer(input, second, {pointerIdOffset});
        next.down(50, 50);
        next.up();
        bed.runJS();
        expect(bed.jsEvents()).toEqual([
          // It is the same mouse, which was released in the meantime.
          ...(input === 'mouse' && pointerIdOffset === 0 ? ['up@A'] : []),
          'down@A',
          'up@A',
          'click@A',
        ]);
      }
    },
  });

  scenario({
    title:
      'goes on with a press after the surface that the mouse was dragged to was destroyed',
    reference:
      'Pointer Events 3, section 4.1.3.9 (click). The release has no node, so there is no click. The next press has one again.',
    inputs: {
      mouse: true,
      pen: 'The virtual pen stays on its surface.',
      touch: 'A finger stays on its surface.',
    },
    run(input, bed) {
      const first = renderOne(bed, {listen: ['click']});
      const second = bed.render(bed.node('B', {style: BOX}));
      const mouse = bed.pointer(input, first);
      mouse.down(50, 50);
      // The same mouse, still pressed.
      bed.pointer(input, second).press();
      bed.runJS();
      bed.recorder.take();
      bed.destroy(second);

      mouse.up({hitPath: []});
      bed.runJS();
      expect(bed.jsEvents()).toEqual([]);

      mouse.down(50, 50);
      mouse.up();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['click@A']);
    },
  });

  scenario({
    title: 'has one primary touch when two surfaces are touched',
    reference:
      'Pointer Events 3, section 4.1.2 (the primary pointer). There is at most one primary pointer of each type at any time, and only a primary pointer clicks.',
    inputs: {
      mouse: 'One mouse is on one surface at a time.',
      pen: 'One pen is on one surface at a time.',
      touch: true,
    },
    run(input, bed) {
      const first = renderOne(bed);
      const second = bed.render(
        bed.node('B', {style: {width: 200, height: 200}}),
      );
      const onFirst = bed.pointer(input, first);
      const onSecond = bed.pointer(input, second);

      onFirst.down(50, 50);
      onSecond.down(50, 50);
      onFirst.up();
      onSecond.up();
      bed.runJS();

      const deliveries = bed.recorder.take();
      const downs = deliveries.filter(
        delivery => delivery.type === 'pointerdown',
      );
      expect(downs.map(down => down.target)).toEqual(['A', 'B']);
      expect(downs.map(down => down.fields.pointerId)).toEqual([
        onFirst.pointerId,
        onSecond.pointerId,
      ]);
      expect(downs.map(down => down.fields.isPrimary)).toEqual([true, false]);
      // The implicit capture of each touch takes effect with its next
      // sample, which is its lift.
      expect(Fantom.formatPointerEvents(deliveries)).toEqual([
        'over@A',
        'enter@A',
        'down@A',
        'over@B',
        'enter@B',
        'down@B',
        'got@A',
        'up@A',
        'lost@A',
        'click@A',
        'out@A',
        'leave@A',
        'got@B',
        'up@B',
        'lost@B',
        'out@B',
        'leave@B',
      ]);
    },
  });

  scenario({
    title: 'ignores a capture by a node on another surface',
    reference:
      'Pointer Events 3, section 9.2 (setPointerCapture), steps 1, 3 and 5. Only a pointer that is active nowhere is not found.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const first = renderOne(bed, {listen: ['pointerup']});
      bed.render(bed.node('B', {style: {width: 200, height: 200}}));
      const pointer = bed.pointer(input, first);
      pointer.down(50, 50);
      bed.runJS();

      const other = bed.element('B');
      expect(setPointerCapture(other, pointer.pointerId)).toBe(false);
      expect(() => setPointerCapture(other, 12345)).toThrow(
        'No active pointer with the given id is found.',
      );
      // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
      other.releasePointerCapture(pointer.pointerId);

      pointer.up();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['up@A']);
    },
  });

  scenario({
    title:
      'handles the rest of the queue before it reports an error of a handler',
    reference:
      'DOM, inner invoke: an exception in a listener is reported and nothing else changes. A lost release would leave the pointer pressed forever.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderOne(bed, {
        listen: ['pointerdown', 'pointerup'],
        onEvent: delivery => {
          if (delivery.type === 'pointerdown') {
            throw new Error('down failed');
          }
        },
      });
      const pointer = bed.pointer(input, root);
      pointer.down(10, 10);
      pointer.up();
      expect(() => bed.runJS()).toThrow('down failed');
      expect(bed.jsEvents()).toEqual(['down@A', 'up@A']);

      // The next press is a new one.
      pointer.down(10, 10);
      pointer.up();
      expect(() => bed.runJS()).toThrow('down failed');
      expect(bed.jsEvents()).toEqual(['down@A', 'up@A']);
    },
  });

  scenario({
    title: 'runs the microtasks after one that throws before the next event',
    reference:
      'HTML, perform a microtask checkpoint: an exception in a microtask is reported, and the checkpoint goes on until the queue is empty.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed);
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      // Starts the implicit capture of a touch.
      pointer.moveTo(55, 50);
      bed.runJS();
      bed.recorder.take();
      // $FlowExpectedError[prop-missing] Elements are event targets.
      bed.element('A').addEventListener('pointerrawupdate', () => {
        queueMicrotask(() => {
          throw new Error('first microtask failed');
        });
        queueMicrotask(() => {
          setPointerCapture(bed.element('B'), pointer.pointerId);
          throw new Error('second microtask failed');
        });
      });

      pointer.moveTo(60, 50);
      expect(() => bed.runJS()).toThrow('first microtask failed');
      expect(bed.jsEvents().filter(line => /^(got|move)@/.test(line))).toEqual([
        'got@B',
        'move@B',
      ]);
    },
  });

  scenario({
    title:
      'gives JavaScript the end of a hover it knows, also when another pointer comes first',
    reference:
      'Pointer Events 3, sections 4.2.8 and 4.2.9 (pointerout, pointerleave). The pointer is gone before JavaScript hears of what happened in between.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const root = renderOne(bed, {
        listen: ['pointermove', 'pointerout', 'pointerleave'],
      });
      const pointer = bed.pointer(input, root);
      pointer.hover(10, 10);
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['move@A']);

      bed.pointer('touch', root).down(50, 50);
      pointer.leave();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['out@A', 'leave@A']);
    },
  });

  scenario({
    title:
      'asks the newest tree what listens when a node under the pointer was removed',
    reference:
      'DOM, event dispatch. JavaScript has the parent as the target as soon as it committed the removal, although the child is still on the screen.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const root = bed.render(
        bed.node('parent', {
          style: BOX,
          listen: [],
          children: bed.node('child', {style: BOX, listen: []}),
        }),
      );
      const childTag = Fantom.getNativeTag(bed.element('child'));
      const pointer = bed.pointer(input, root);
      pointer.hover(10, 10);
      bed.runJS();

      bed.holdMounts(root);
      bed.update(
        root,
        bed.node('parent', {style: BOX, listen: ['pointermove']}),
      );
      const sample = pointer.hover(11, 10);
      expect(sample?.hitPath[0]).toBe(childTag);
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['move@parent']);
    },
  });

  scenario({
    title:
      'loses an implicit capture that took effect with a move nobody listened to',
    reference:
      'Pointer Events 3, section 4.1.3.2 (process pending pointer capture). JavaScript did not see the move that made the capture effective.',
    inputs: {
      mouse: 'A mouse has no implicit capture.',
      pen: 'The virtual pen has no implicit capture.',
      touch: true,
    },
    run(input, bed) {
      const root = renderOne(bed, {listen: ['lostpointercapture']});
      const pointer = bed.pointer(input, root);
      pointer.down(10, 10);
      bed.runJS();
      pointer.moveTo(11, 10);
      bed.runJS();
      Fantom.runTask(() => {
        // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
        bed.element('A').releasePointerCapture(pointer.pointerId);
      });
      pointer.moveTo(12, 10);
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['lost@A']);
    },
  });

  for (const isRemoved of [false, true]) {
    scenario({
      title: `leaves a move to the next one when a timer ${isRemoved ? 'removes the node that captured the pointer' : 'releases the pointer'} before JavaScript hears of the move`,
      reference:
        'Pointer Events 3, section 4.1.3.2 (process pending pointer capture). The platform did not look for what was under the pointer, because a node had captured it.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const tree = (hasA: boolean): React.MixedElement =>
          bed.node('row', {
            style: {width: 300, height: 100},
            children: [
              hasA ? bed.node('A', {style: BOX}) : null,
              bed.node('B', {
                style: {...BOX, position: 'absolute', left: 100},
              }),
            ],
          });
        const root = bed.render(tree(true));
        const pointer = bed.pointer(input, root);
        pointer.down(50, 50, {target: bed.ref('A')});
        bed.runJS();
        setPointerCapture(bed.element('A'), pointer.pointerId);
        pointer.moveTo(55, 50, {target: bed.ref('A')});
        bed.runJS();
        bed.recorder.take();

        // Fantom sends a mouse again when the UI thread mounts a change.
        bed.holdMounts(root);
        // A timer that is due when the pointer moves.
        Fantom.scheduleTask(() => {
          if (isRemoved) {
            flushSync(() => root.render(tree(false)));
          } else {
            // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
            bed.element('A').releasePointerCapture(pointer.pointerId);
          }
        });
        pointer.moveTo(150, 50, {target: bed.ref('B')});
        bed.runJS();
        expect(bed.jsEvents()).toEqual([]);

        pointer.moveTo(155, 50, {target: bed.ref('B')});
        bed.runJS();
        expect(bed.jsEvents()).toEqual([
          ...(isRemoved ? [] : ['lost@A', 'out@A', 'leave@A']),
          'over@B',
          'enter@B',
          'move@B',
        ]);
      },
    });
  }

  for (const {title, change, expected} of [
    {
      title: 'captures the pointer for another node',
      change: (bed: PointerEventTestBed, pointerId: number) => {
        setPointerCapture(bed.element('C'), pointerId);
      },
      expected: ['over@C', 'enter@C', 'got@C', 'move@C'],
    },
    {
      title: 'releases the pointer',
      change: (bed: PointerEventTestBed, pointerId: number) => {
        // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
        bed.element('B').releasePointerCapture(pointerId);
      },
      expected: ['over@A', 'enter@A', 'move@A'],
    },
  ]) {
    scenario({
      title: `counts it with the next event when a lostpointercapture listener ${title}`,
      reference:
        'Pointer Events 3, section 4.1.3.2 (process pending pointer capture). Browsers read the pending target before they send lostpointercapture (Chrome 159, and the web platform test pointerevent_pointerrawupdate_changes_pointer_capture).',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const root = bed.render(
          bed.node('row', {
            style: {flexDirection: 'row', width: 300, height: 100},
            children: [
              bed.node('A', {
                style: BOX,
                onEvent: ({type, fields}) => {
                  if (type === 'lostpointercapture') {
                    change(bed, fields.pointerId);
                  }
                },
              }),
              bed.node('B', {style: BOX}),
              bed.node('C', {style: BOX}),
            ],
          }),
        );
        const pointer = bed.pointer(input, root);
        const captureAndMove = (label: string, x: number) => {
          bed.recorder.take();
          Fantom.runTask(() => {
            setPointerCapture(bed.element(label), pointer.pointerId);
          });
          pointer.moveTo(x, 50);
          bed.runJS();
        };
        pointer.down(50, 50);
        bed.runJS();
        captureAndMove('A', 55);
        captureAndMove('B', 60);
        expect(bed.jsEvents()).toEqual([
          'lost@A',
          'out@A',
          'leave@A',
          'over@B',
          'enter@B',
          'got@B',
          'move@B',
        ]);

        pointer.moveTo(65, 50);
        bed.runJS();
        expect(bed.jsEvents()).toEqual([
          'lost@B',
          'out@B',
          'leave@B',
          ...expected,
        ]);
      },
    });
  }

  scenario({
    title: 'cancels a hovering pointer that the device no longer detects',
    reference:
      'PE3 4.1.3.3: when a hoverable device has left the hover range detectable by the digitizer, fire pointercancel, pointerout, pointerleave.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const root = bed.render(
        bed.node('A', {
          style: BOX,
          listen: [
            'pointermove',
            'pointercancel',
            'pointerout',
            'pointerleave',
            'lostpointercapture',
          ],
        }),
      );
      const pointer = bed.pointer(input, root);
      pointer.hover(10, 12);
      bed.runJS();
      bed.recorder.take();

      pointer.cancel();
      bed.runJS();
      const events = bed.recorder.take();
      expect(events.map(event => event.type)).toEqual([
        'pointercancel',
        'pointerout',
        'pointerleave',
      ]);
      const [cancel] = events;
      expect(cancel.fields.clientX).toBe(10);
      expect(cancel.fields.clientY).toBe(12);
      expect(cancel.fields.pressure).toBe(0);
      expect(cancel.fields.button).toBe(-1);
      expect(cancel.fields.buttons).toBe(0);
      expect(cancel.fields.isPrimary).toBe(true);
    },
  });

  scenario({
    title: 'keeps a finger that can hover after its release',
    reference:
      'Pointer Events 3, sections 4.1.3.7 and 4.1.3.8 (pointerout, pointerleave). They follow a pointerup only on a device that does not support hover. A headset has fingers that do.',
    inputs: {
      mouse: 'A mouse can always hover.',
      pen: 'A virtual pen can always hover.',
      touch: true,
    },
    run(input, bed) {
      const root = renderOne(bed, {
        listen: [
          'pointerover',
          'pointermove',
          'pointerdown',
          'pointerup',
          'click',
          'pointerleave',
        ],
      });
      const pointer = bed.pointer(input, root, {canHover: true});

      pointer.hover(50, 50);
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['over@A', 'move@A']);

      pointer.downHere();
      pointer.up();
      pointer.hover(60, 50);
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['down@A', 'up@A', 'click@A', 'move@A']);

      pointer.leave();
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['leave@A']);
    },
  });

  scenario({
    title: 'measures the position in a modal from the window of the modal',
    reference:
      'CSSOM View, offsetX and clientX. A modal has a window of its own, and the platform reports positions in that window.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const root = bed.render(
        <View style={{marginLeft: 30, marginTop: 50}}>
          <Modal>
            {bed.node('A', {
              style: {...BOX, position: 'absolute', left: 10, top: 20},
              listen: ['pointermove'],
            })}
          </Modal>
        </View>,
      );
      bed.pointer(input, root).hover(15, 27, {target: bed.ref('A')});
      bed.runJS();
      const [move] = bed.recorder.take();
      expect(move.target).toBe('A');
      expect(move.fields.clientX).toBe(15);
      expect(move.fields.clientY).toBe(27);
      expect(move.fields.offsetX).toBe(5);
      expect(move.fields.offsetY).toBe(7);
    },
  });

  scenario({
    title: 'does not merge moves across an event on another surface',
    reference:
      'Pointer Events 3, section 10.1 (coalesced events). A move that is pending is dispatched before the event that comes after it.',
    inputs: {
      mouse: true,
      pen: true,
      touch: 'The second touch is the event in between.',
    },
    run(input, bed) {
      const first = bed.render(
        bed.node('row', {
          style: {flexDirection: 'row', width: 300, height: 100},
          listen: [],
          children: [
            bed.node('A', {style: BOX, listen: ['pointermove']}),
            bed.node('B', {style: BOX, listen: ['pointermove']}),
          ],
        }),
      );
      const pointer = bed.pointer(input, first);
      const second = bed.render(
        bed.node('other', {
          style: BOX,
          listen: ['pointerdown'],
          onEvent: () => {
            setPointerCapture(bed.element('B'), pointer.pointerId);
          },
        }),
      );
      pointer.down(10, 10);
      bed.runJS();
      bed.recorder.take();

      pointer.moveTo(20, 10);
      bed.pointer('touch', second).down(50, 50);
      pointer.moveTo(30, 10);
      bed.runJS();
      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual([
        'move@A',
        'down@other',
        'move@B',
      ]);
      expect(deliveries.map(delivery => delivery.fields.clientX)).toEqual([
        20, 50, 30,
      ]);
    },
  });

  scenario({
    title:
      'sends the pointermove to the node that captured the pointer in the pointerrawupdate before it',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events): the steps to process a pending capture run for each of the two events.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed);
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      // Starts the implicit capture of a touch.
      pointer.moveTo(55, 50);
      bed.runJS();
      bed.recorder.take();
      // $FlowExpectedError[prop-missing] Elements are event targets.
      bed.element('A').addEventListener('pointerrawupdate', () => {
        setPointerCapture(bed.element('B'), pointer.pointerId);
      });

      pointer.moveTo(60, 50);
      bed.runJS();
      const capture = [
        'out@A',
        'leave@A',
        'over@B',
        'enter@B',
        'got@B',
        'move@B',
      ];
      expect(bed.jsEvents()).toEqual(
        expectedFor(input, capture, ['lost@A', ...capture]),
      );
    },
  });

  scenario({
    title:
      'sends the pointerrawupdate to the node that captured the pointer before it, also when no other node listens to one',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events): the steps to process a pending capture run before the target of the event is chosen.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed, {
        a: {
          onEvent: ({type, fields}) => {
            if (type === 'pointerdown') {
              setPointerCapture(bed.element('B'), fields.pointerId);
            }
          },
        },
      });
      const heard = collectTypes(bed.element('B'), [
        'gotpointercapture',
        'pointerrawupdate',
        'pointermove',
      ]);
      const pointer = bed.pointer(input, root);
      for (const isLate of [false, true]) {
        pointer.down(50, 50);
        if (!isLate) {
          bed.runJS();
        }
        pointer.moveTo(60, 50);
        pointer.up();
        bed.runJS();
        expect(heard.splice(0)).toEqual([
          'gotpointercapture',
          'pointerrawupdate',
          'pointermove',
        ]);
      }
    },
  });

  scenario({
    title:
      'sends the pointerrawupdate to the node under the pointer once the capture was released, also when no other node listens to one',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events): the steps to process a pending capture run before the target of the event is chosen.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderRow(bed);
      const a = bed.element('A');
      const heard = collectTypes(bed.element('B'), [
        'pointerrawupdate',
        'pointermove',
      ]);
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      Fantom.runTask(() => {
        setPointerCapture(a, pointer.pointerId);
      });
      pointer.moveTo(60, 50);
      bed.runJS();
      Fantom.runTask(() => {
        // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
        a.releasePointerCapture(pointer.pointerId);
      });
      pointer.moveTo(150, 50);
      bed.runJS();
      expect(heard).toEqual(['pointerrawupdate', 'pointermove']);
    },
  });

  scenario({
    title:
      'sends the pointerrawupdate to a listener that a listener of the pointerdown added',
    reference:
      'DOM, event dispatch: a listener hears every event that is dispatched after it was added, however long the event has been waiting.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      let heard: ReadonlyArray<string> = [];
      const root = renderOne(bed, {
        listen: ['pointerdown'],
        onEvent: () => {
          heard = collectTypes(bed.element('A'), [
            'pointerrawupdate',
            'pointermove',
          ]);
        },
      });
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.moveTo(60, 50);
      bed.runJS();
      expect(heard).toEqual(['pointerrawupdate', 'pointermove']);
    },
  });

  scenario({
    title:
      'leaves the parent when a pointer is cancelled over a child that was removed',
    reference:
      'Pointer Events 3, section 4.1.3.3 (suppressing a pointer event stream): pointercancel, pointerout and pointerleave go to the same node.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const tree = (withChild: boolean) =>
        bed.node('parent', {
          style: BOX,
          children: withChild ? bed.node('child', {style: BOX}) : null,
        });
      const root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();
      bed.recorder.take();

      // The UI thread cancels the pointer while it still has the child.
      bed.holdMounts(root);
      bed.update(root, tree(false));
      pointer.cancel();
      bed.runJS();
      expect(bed.jsEvents()).toEqual([
        'over@parent',
        'cancel@parent',
        'out@parent',
        'leave@parent',
      ]);
    },
  });

  scenario({
    title:
      'crosses to another node without a move when only the window under the pointer moved',
    reference:
      'Pointer Events 3, section 4.1.4 (boundary events caused by layout changes): a pointer that did not move "relative to the screen surface" only gets the boundary events.',
    inputs: {mouse: true, pen: true, touch: 'A touch does not hover.'},
    run(input, bed) {
      const root = renderRow(bed);
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();
      bed.recorder.take();

      pointer.moveTo(150, 50, {screenX: 50, screenY: 50});
      bed.runJS();
      expect(bed.jsEvents()).toEqual(['out@A', 'leave@A', 'over@B', 'enter@B']);
    },
  });

  scenario({
    title: 'has one primary pen when two pens are used',
    reference:
      'Pointer Events 3, section 4.1.2: the primary pointer of a type is the one that became active first. Only a mouse is always primary.',
    inputs: {
      mouse: 'All mice are one pointer.',
      pen: true,
      touch: 'Another row has two touches.',
    },
    run(_input, bed) {
      const root = renderOne(bed, {listen: ['pointerdown', 'click']});
      const first = bed.pointer('pen', root);
      const second = bed.pointer('pen', root, {pointerIdOffset: 1000});
      first.hover(50, 50);
      second.hover(60, 60);
      first.down(50, 50);
      second.down(60, 60);
      second.up();
      first.up();
      bed.runJS();
      const deliveries = bed.recorder.take();
      expect(
        deliveries.map(delivery => [
          delivery.type,
          delivery.fields.pointerId === first.pointerId ? 'first' : 'second',
          delivery.fields.isPrimary,
        ]),
      ).toEqual([
        ['pointerdown', 'first', true],
        ['pointerdown', 'second', false],
        // The fields of a click other than the id and the type are defaults.
        ['click', 'first', false],
      ]);
    },
  });

  scenario({
    title: 'sends the release of a pointer outside of the surface to the root',
    reference:
      'Pointer Events 3, section 4.1.3 (firing events). A browser follows a pressed pointer out of the window. Its target there is the root element.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const root = renderOne(bed, {listen: []});
      bed.recorder.listen(root.document, 'document');
      const pointer = bed.pointer(input, root);
      pointer.down(10, 10);
      pointer.moveTo(800, 800, {hitPath: []});
      pointer.up({hitPath: []});
      bed.runJS();
      const ends = bed
        .jsEvents()
        .filter(event => event.startsWith('up@') || event.startsWith('move@'));
      expect(ends).toEqual(
        expectedFor(
          input,
          // The first move is on the way to the press.
          ['move@A', 'move@document', 'up@document'],
          // The node that captures the touch is still its target.
          ['move@A', 'up@A'],
        ),
      );
    },
  });
});
