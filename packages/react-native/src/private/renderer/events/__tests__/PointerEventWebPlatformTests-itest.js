/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags enableSharedPointerEventsBackend:true shouldPressibilityUseW3CPointerEventsForHover:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {InputType} from './pointerevents/PointerEventTestBed';
import type {HostInstance} from 'react-native';

import {
  PointerEventTestBed,
  scenario,
} from './pointerevents/PointerEventTestBed';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {createRef} from 'react';
import {Pressable, ScrollView, View} from 'react-native';

const {MouseButton} = Fantom;

const BOX = {width: 100, height: 100};

const HOVERING_ONLY_REASON =
  'The web platform test is for pointers that hover. A touch that lifts is over nothing.';

/**
 * Logs events the way the web platform tests do: one `<type>@<id>` line when
 * a listener runs on the target of the event.
 */
function createTargetLog(types: ReadonlyArray<Fantom.PointerEventName>): {
  lines: Array<string>,
  onEvent: (delivery: Fantom.PointerEventDelivery) => void,
} {
  const lines: Array<string> = [];
  return {
    lines,
    onEvent: delivery => {
      if (delivery.phase === 'target' && types.includes(delivery.type)) {
        lines.push(`${delivery.type}@${delivery.currentTarget}`);
      }
    },
  };
}

function setPointerCapture(node: HostInstance, pointerId: number): void {
  // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
  node.setPointerCapture(pointerId);
}

const BOUNDARY_AND_BUTTON_EVENTS = [
  'pointerover',
  'pointerout',
  'pointerenter',
  'pointerleave',
  'pointerdown',
  'pointerup',
] as const;

describe('W3C pointer events, web platform tests', () => {
  describe('pointerevent_after_target_removed', () => {
    function run(
      input: InputType,
      bed: PointerEventTestBed,
      removeAt: 'pointerdown' | 'pointerup',
    ): Array<string> {
      const log = createTargetLog(BOUNDARY_AND_BUTTON_EVENTS);
      const tree = (withChild: boolean): React.MixedElement =>
        bed.node('parent', {
          style: {width: 200, height: 200},
          onEvent: log.onEvent,
          children: withChild
            ? bed.node('child', {
                style: BOX,
                onEvent: delivery => {
                  log.onEvent(delivery);
                  if (delivery.type === removeAt) {
                    root.render(tree(false));
                  }
                },
              })
            : null,
        });
      const root: Fantom.Root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();
      pointer.downHere();
      bed.runJS();
      pointer.up();
      bed.runJS();
      // Off the parent, onto the root.
      pointer.hover(300, 300);
      bed.runJS();

      return log.lines;
    }

    scenario({
      title:
        'sends the events after a pointerdown listener removed its target to the parent',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_removed.html, "pointer events from <type> received before/after child removal at pointerdown".',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        expect(run(input, bed, 'pointerdown')).toEqual(
          input === 'touch'
            ? [
                'pointerover@child',
                'pointerenter@parent',
                'pointerenter@child',
                'pointerdown@child',
                'pointerover@parent',
                'pointerup@parent',
                'pointerout@parent',
                'pointerleave@parent',
                'pointerover@parent',
                'pointerenter@parent',
                'pointerdown@parent',
                'pointerup@parent',
                'pointerout@parent',
                'pointerleave@parent',
              ]
            : [
                'pointerover@child',
                'pointerenter@parent',
                'pointerenter@child',
                'pointerdown@child',
                'pointerover@parent',
                'pointerup@parent',
                'pointerdown@parent',
                'pointerup@parent',
                'pointerout@parent',
                'pointerleave@parent',
              ],
        );
      },
    });

    scenario({
      title:
        'sends the events after a pointerup listener removed its target to the parent',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_removed.html, "pointer events from <type> received before/after child removal at pointerup".',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        expect(run(input, bed, 'pointerup')).toEqual(
          input === 'touch'
            ? [
                'pointerover@child',
                'pointerenter@parent',
                'pointerenter@child',
                'pointerdown@child',
                'pointerup@child',
                'pointerleave@parent',
                'pointerover@parent',
                'pointerenter@parent',
                'pointerdown@parent',
                'pointerup@parent',
                'pointerout@parent',
                'pointerleave@parent',
              ]
            : [
                'pointerover@child',
                'pointerenter@parent',
                'pointerenter@child',
                'pointerdown@child',
                'pointerup@child',
                'pointerover@parent',
                'pointerdown@parent',
                'pointerup@parent',
                'pointerout@parent',
                'pointerleave@parent',
              ],
        );
      },
    });
  });

  describe('pointerevent_after_target_appended', () => {
    const TOUCH_REASON =
      'The web platform test expects a lifted touch to stay entered in the parent. The specification takes a touch that lifts off every node.';

    // The child covers its parent, as in the web platform test.
    const PARENT_STYLE = {width: 100, height: 100};

    function drive(
      input: InputType,
      bed: PointerEventTestBed,
      root: Fantom.Root,
    ) {
      const pointer = bed.pointer(input, root);
      pointer.down(20, 20);
      bed.runJS();
      pointer.up();
      bed.runJS();
      pointer.down(80, 80);
      bed.runJS();
      pointer.up();
      bed.runJS();
      // Onto the root, where the web platform test has its `done` element.
      pointer.hover(300, 300);
      bed.runJS();
    }

    function runWithNewChild(
      input: InputType,
      bed: PointerEventTestBed,
      attachAt: 'pointerdown' | 'pointerup',
    ): Array<string> {
      const log = createTargetLog(BOUNDARY_AND_BUTTON_EVENTS);
      const tree = (withChild: boolean): React.MixedElement =>
        bed.node('parent', {
          style: PARENT_STYLE,
          onEvent: delivery => {
            log.onEvent(delivery);
            if (delivery.type === attachAt && delivery.phase === 'target') {
              root.render(tree(true));
              log.lines.push('(child-attached)');
            }
          },
          children: withChild
            ? bed.node('child', {style: BOX, onEvent: log.onEvent})
            : null,
        });
      const root: Fantom.Root = bed.render(tree(false));
      drive(input, bed, root);
      return log.lines;
    }

    function runWithMovedChild(
      input: InputType,
      bed: PointerEventTestBed,
      moveAt: 'pointerdown' | 'pointerup',
    ): Array<string> {
      const log = createTargetLog(BOUNDARY_AND_BUTTON_EVENTS);
      let moved = false;
      // A node that is appended again is removed and inserted. A new key does
      // the same to a React element.
      const tree = (generation: number): React.MixedElement =>
        bed.node('parent', {
          style: PARENT_STYLE,
          onEvent: log.onEvent,
          children: (
            <React.Fragment key={generation}>
              {bed.node('child', {
                style: BOX,
                onEvent: delivery => {
                  log.onEvent(delivery);
                  if (delivery.type === moveAt && !moved) {
                    moved = true;
                    root.render(tree(generation + 1));
                    log.lines.push('(child-moved)');
                  }
                },
              })}
            </React.Fragment>
          ),
        });
      const root: Fantom.Root = bed.render(tree(0));
      drive(input, bed, root);
      return log.lines;
    }

    scenario({
      title:
        'moves the pointer onto a child that a pointerdown listener attached under it',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_appended.html, "pointer events from <type> received before/after child attached at pointerdown".',
      inputs: {mouse: true, pen: true, touch: TOUCH_REASON},
      run(input, bed) {
        expect(runWithNewChild(input, bed, 'pointerdown')).toEqual([
          'pointerover@parent',
          'pointerenter@parent',
          'pointerdown@parent',
          '(child-attached)',
          'pointerout@parent',
          'pointerover@child',
          'pointerenter@child',
          'pointerup@child',
          'pointerdown@child',
          'pointerup@child',
          'pointerout@child',
          'pointerleave@child',
          'pointerleave@parent',
        ]);
      },
    });

    scenario({
      title:
        'moves the pointer onto a child that a pointerup listener attached under it',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_appended.html, "pointer events from <type> received before/after child attached at pointerup".',
      inputs: {mouse: true, pen: true, touch: TOUCH_REASON},
      run(input, bed) {
        expect(runWithNewChild(input, bed, 'pointerup')).toEqual([
          'pointerover@parent',
          'pointerenter@parent',
          'pointerdown@parent',
          'pointerup@parent',
          '(child-attached)',
          'pointerout@parent',
          'pointerover@child',
          'pointerenter@child',
          'pointerdown@child',
          'pointerup@child',
          'pointerout@child',
          'pointerleave@child',
          'pointerleave@parent',
        ]);
      },
    });

    scenario({
      title: 'enters a child again after a pointerdown listener moved it',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_appended.html, "pointer events from <type> received before/after child moved at pointerdown".',
      inputs: {mouse: true, pen: true, touch: TOUCH_REASON},
      run(input, bed) {
        expect(runWithMovedChild(input, bed, 'pointerdown')).toEqual([
          'pointerover@child',
          'pointerenter@parent',
          'pointerenter@child',
          'pointerdown@child',
          '(child-moved)',
          'pointerover@child',
          'pointerenter@child',
          'pointerup@child',
          'pointerdown@child',
          'pointerup@child',
          'pointerout@child',
          'pointerleave@child',
          'pointerleave@parent',
        ]);
      },
    });

    scenario({
      title: 'enters a child again after a pointerup listener moved it',
      reference:
        'web-platform-tests pointerevents/pointerevent_after_target_appended.html, "pointer events from <type> received before/after child moved at pointerup".',
      inputs: {mouse: true, pen: true, touch: TOUCH_REASON},
      run(input, bed) {
        expect(runWithMovedChild(input, bed, 'pointerup')).toEqual([
          'pointerover@child',
          'pointerenter@parent',
          'pointerenter@child',
          'pointerdown@child',
          'pointerup@child',
          '(child-moved)',
          'pointerover@child',
          'pointerenter@child',
          'pointerdown@child',
          'pointerup@child',
          'pointerout@child',
          'pointerleave@child',
          'pointerleave@parent',
        ]);
      },
    });
  });

  describe('pointerevent_lostpointercapture_for_disconnected_node', () => {
    scenario({
      title:
        'fires lostpointercapture at the document, before any other event, when the capturing node was removed',
      reference:
        'web-platform-tests pointerevents/pointerevent_lostpointercapture_for_disconnected_node.html. Pointer Events 3, section 10.2: a capture target that is no longer connected loses the capture at the document.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const afterRemoval: Array<string> = [];
        let isDisconnected = false;
        const note = (delivery: Fantom.PointerEventDelivery) => {
          if (isDisconnected && delivery.phase === 'target') {
            afterRemoval.push(`${delivery.type}@${delivery.currentTarget}`);
          }
        };
        const tree = (withTarget: boolean): React.MixedElement =>
          bed.node('body', {
            style: {width: 200, height: 200},
            onEvent: note,
            // The button comes first, so that it stays where it is when the
            // target below it is removed.
            children: [
              bed.node('btnCapture', {
                style: BOX,
                onEvent: delivery => {
                  note(delivery);
                  if (delivery.type === 'pointerdown') {
                    setPointerCapture(
                      bed.element('target0'),
                      delivery.fields.pointerId,
                    );
                  }
                },
              }),
              withTarget
                ? bed.node('target0', {
                    style: BOX,
                    onEvent: delivery => {
                      note(delivery);
                      if (delivery.type === 'gotpointercapture') {
                        // React removes the node before the next event.
                        isDisconnected = true;
                        root.render(tree(false));
                      }
                    },
                  })
                : null,
            ],
          });
        const root: Fantom.Root = bed.render(tree(true));
        bed.recorder.listen(root.document, 'document', {
          types: ['lostpointercapture'],
          onEvent: note,
        });
        const pointer = bed.pointer(input, root);

        pointer.down(50, 50);
        bed.runJS();
        for (const offset of [2, 5, 8, 10]) {
          pointer.moveTo(50 + offset, 50);
          bed.runJS();
        }

        expect(isDisconnected).toBe(true);
        expect(afterRemoval).toEqual([
          // The move that the capture began with is lost with its target.
          'lostpointercapture@document',
          'pointerover@btnCapture',
          'pointerenter@btnCapture',
          'pointermove@btnCapture',
          'pointermove@btnCapture',
          'pointermove@btnCapture',
        ]);
      },
    });
  });

  describe('pointerevent_boundary_events_in_capturing', () => {
    scenario({
      title:
        'fires the boundary events of a capture before gotpointercapture and those of its release after lostpointercapture',
      reference:
        'web-platform-tests pointerevents/pointerevent_boundary_events_in_capturing.html, "Boundary events around pointer capture and release".',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const log = createTargetLog([
          'pointercancel',
          'pointerover',
          'pointerout',
          'pointerenter',
          'pointerleave',
          'gotpointercapture',
          'lostpointercapture',
        ]);
        let isLogging = false;
        const logWhileDragging = (delivery: Fantom.PointerEventDelivery) => {
          if (isLogging) {
            log.onEvent(delivery);
          }
        };
        const root = bed.render(
          <View style={{width: 200, height: 200}}>
            {bed.node('target0', {
              style: BOX,
              onEvent: delivery => {
                logWhileDragging(delivery);
                if (delivery.type === 'pointerdown') {
                  setPointerCapture(
                    bed.element('capturer'),
                    delivery.fields.pointerId,
                  );
                  isLogging = true;
                } else if (delivery.type === 'pointerup') {
                  isLogging = false;
                }
              },
            })}
            {bed.node('capturer', {
              style: BOX,
              onEvent: (delivery, event) => {
                logWhileDragging(delivery);
                const capturer = bed.element('capturer');
                if (
                  delivery.type === 'pointermove' &&
                  // $FlowExpectedError[prop-missing]
                  capturer.hasPointerCapture(delivery.fields.pointerId)
                ) {
                  // $FlowExpectedError[prop-missing]
                  capturer.releasePointerCapture(delivery.fields.pointerId);
                }
              },
            })}
          </View>,
        );
        const pointer = bed.pointer(input, root);

        pointer.down(50, 50);
        bed.runJS();
        for (const offset of [10, 20, 30]) {
          pointer.moveTo(50 + offset, 50);
          bed.runJS();
        }
        pointer.up();
        bed.runJS();

        expect(log.lines).toEqual([
          'pointerout@target0',
          'pointerleave@target0',
          'pointerover@capturer',
          'pointerenter@capturer',
          'gotpointercapture@capturer',
          'lostpointercapture@capturer',
          'pointerout@capturer',
          'pointerleave@capturer',
          'pointerover@target0',
          'pointerenter@target0',
        ]);
      },
    });
  });

  describe('pointerevent_boundary_events_at_implicit_release_hoverable_pointers', () => {
    scenario({
      title:
        'fires the boundary events of an implicit release after lostpointercapture',
      reference:
        'web-platform-tests pointerevents/pointerevent_boundary_events_at_implicit_release_hoverable_pointers.html, "Event sequence at implicit release on click".',
      inputs: {mouse: true, pen: true, touch: HOVERING_ONLY_REASON},
      run(input, bed) {
        const log = createTargetLog([
          'pointerover',
          'pointerenter',
          'pointerdown',
          'pointermove',
          'pointerup',
          'pointercancel',
          'pointerout',
          'pointerleave',
          'gotpointercapture',
          'lostpointercapture',
        ]);
        let isLogging = false;
        const root = bed.render(
          <View style={{width: 200, height: 200}}>
            {bed.node('capture-target', {style: BOX, onEvent: log.onEvent})}
            {bed.node('target', {
              style: BOX,
              onEvent: delivery => {
                if (delivery.type === 'pointerdown') {
                  setPointerCapture(
                    bed.element('capture-target'),
                    delivery.fields.pointerId,
                  );
                  isLogging = true;
                } else if (isLogging) {
                  log.onEvent(delivery);
                }
              },
            })}
          </View>,
        );
        const pointer = bed.pointer(input, root);

        pointer.down(50, 150);
        bed.runJS();
        pointer.up();
        bed.runJS();

        expect(log.lines).toEqual([
          'pointerout@target',
          'pointerleave@target',
          'pointerover@capture-target',
          'pointerenter@capture-target',
          'gotpointercapture@capture-target',
          'pointerup@capture-target',
          'lostpointercapture@capture-target',
          'pointerout@capture-target',
          'pointerleave@capture-target',
          'pointerover@target',
          'pointerenter@target',
        ]);
      },
    });
  });

  describe('pointerevent_click_during_capture', () => {
    const INPUTS = {mouse: true, pen: true, touch: true} as const;

    function run(
      input: InputType,
      bed: PointerEventTestBed,
      liftOn: 'child1' | 'child2',
      capture: ?('child1' | 'child2'),
    ): Array<string> {
      const log = createTargetLog([
        'gotpointercapture',
        'lostpointercapture',
        'pointerdown',
        'pointerup',
        'click',
      ]);
      const root = bed.render(
        bed.node('parent', {
          style: {flexDirection: 'row', width: 200, height: 100},
          onEvent: log.onEvent,
          children: [
            bed.node('child1', {
              style: BOX,
              onEvent: delivery => {
                log.onEvent(delivery);
                if (delivery.type === 'pointerdown' && capture != null) {
                  setPointerCapture(
                    bed.element(capture),
                    delivery.fields.pointerId,
                  );
                }
              },
            }),
            bed.node('child2', {style: BOX, onEvent: log.onEvent}),
          ],
        }),
      );
      const pointer = bed.pointer(input, root);

      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(liftOn === 'child1' ? 50 : 150, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      return log.lines;
    }

    const CASES: ReadonlyArray<{
      name: string,
      liftOn: 'child1' | 'child2',
      capture: ?('child1' | 'child2'),
      expected: Array<string>,
      // A touch is captured implicitly by the node it goes down on.
      expectedForTouch?: Array<string>,
    }> = [
      {
        name: 'pointerdown/up at child1, no capture',
        liftOn: 'child1',
        capture: null,
        expected: ['pointerdown@child1', 'pointerup@child1', 'click@child1'],
        expectedForTouch: [
          'pointerdown@child1',
          'gotpointercapture@child1',
          'pointerup@child1',
          'lostpointercapture@child1',
          'click@child1',
        ],
      },
      {
        name: 'pointerdown/up at child1, capture at child1',
        liftOn: 'child1',
        capture: 'child1',
        expected: [
          'pointerdown@child1',
          'gotpointercapture@child1',
          'pointerup@child1',
          'lostpointercapture@child1',
          'click@child1',
        ],
      },
      {
        name: 'pointerdown/up at child1, capture at child2',
        liftOn: 'child1',
        capture: 'child2',
        expected: [
          'pointerdown@child1',
          'gotpointercapture@child2',
          'pointerup@child2',
          'lostpointercapture@child2',
          'click@child2',
        ],
      },
      {
        name: 'pointerdown at child1, pointerup at child2, no capture',
        liftOn: 'child2',
        capture: null,
        expected: ['pointerdown@child1', 'pointerup@child2', 'click@parent'],
        expectedForTouch: [
          'pointerdown@child1',
          'gotpointercapture@child1',
          'pointerup@child1',
          'lostpointercapture@child1',
        ],
      },
      {
        name: 'pointerdown at child1, pointerup at child2, capture at child1',
        liftOn: 'child2',
        capture: 'child1',
        expected: [
          'pointerdown@child1',
          'gotpointercapture@child1',
          'pointerup@child1',
          'lostpointercapture@child1',
          'click@child1',
        ],
      },
      {
        name: 'pointerdown at child1, pointerup at child2, capture at child2',
        liftOn: 'child2',
        capture: 'child2',
        expected: [
          'pointerdown@child1',
          'gotpointercapture@child2',
          'pointerup@child2',
          'lostpointercapture@child2',
          'click@child2',
        ],
      },
    ];

    for (const testCase of CASES) {
      scenario({
        title: `targets the click as the web platform test does: ${testCase.name}`,
        reference: `web-platform-tests pointerevents/pointerevent_click_during_capture.html?mouse-click, "${testCase.name}".`,
        inputs: INPUTS,
        run(input, bed) {
          const expected =
            (input === 'touch' ? testCase.expectedForTouch : null) ??
            testCase.expected;
          expect(run(input, bed, testCase.liftOn, testCase.capture)).toEqual(
            // A finger that dragged does not click.
            input === 'touch' && testCase.liftOn === 'child2'
              ? expected.filter(line => !line.startsWith('click'))
              : expected,
          );
        },
      });
    }
  });

  describe('pointerevent_click_on_chorded_mouse_button', () => {
    const INPUTS = {
      mouse: true,
      pen: 'The web platform test drives the buttons of a mouse.',
      touch: 'A touch has one button.',
    } as const;

    type Step = ['press' | 'release', Fantom.MouseButtonValue];

    const CASES: ReadonlyArray<{
      name: string,
      steps: ReadonlyArray<Step>,
      expected: Array<string>,
    }> = [
      {
        name: 'left down, middle down, middle up, left up',
        steps: [
          ['press', MouseButton.Primary],
          ['press', MouseButton.Auxiliary],
          ['release', MouseButton.Auxiliary],
          ['release', MouseButton.Primary],
        ],
        expected: ['down@A', 'move@A', 'move@A', 'up@A', 'click@A'],
      },
      {
        name: 'middle down, left down, left up, middle up',
        steps: [
          ['press', MouseButton.Auxiliary],
          ['press', MouseButton.Primary],
          ['release', MouseButton.Primary],
          ['release', MouseButton.Auxiliary],
        ],
        expected: ['down@A', 'move@A', 'move@A', 'click@A', 'up@A'],
      },
      {
        name: 'left down, left up',
        steps: [
          ['press', MouseButton.Primary],
          ['release', MouseButton.Primary],
        ],
        expected: ['down@A', 'up@A', 'click@A'],
      },
      {
        name: 'middle down, middle up',
        steps: [
          ['press', MouseButton.Auxiliary],
          ['release', MouseButton.Auxiliary],
        ],
        expected: ['down@A', 'up@A'],
      },
      {
        name: 'left down, middle down, left up, middle up',
        steps: [
          ['press', MouseButton.Primary],
          ['press', MouseButton.Auxiliary],
          ['release', MouseButton.Primary],
          ['release', MouseButton.Auxiliary],
        ],
        expected: ['down@A', 'move@A', 'move@A', 'click@A', 'up@A'],
      },
    ];

    for (const testCase of CASES) {
      scenario({
        title: `clicks when the primary button is released in a chord: ${testCase.name}`,
        reference:
          'web-platform-tests pointerevents/pointerevent_click_on_chorded_mouse_button.tentative.html. Pointer Events 3, section 4.1.3.9: click follows the primary button.',
        inputs: INPUTS,
        run(input, bed) {
          const root = bed.render(
            bed.node('A', {
              style: BOX,
              listen: ['pointerdown', 'pointermove', 'pointerup', 'click'],
            }),
          );
          const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));

          mouse.moveTo(50, 50);
          bed.runJS();
          bed.recorder.take();
          for (const [action, button] of testCase.steps) {
            if (action === 'press') {
              mouse.press(button);
            } else {
              mouse.release(button);
            }
            bed.runJS();
          }

          expect(bed.jsEvents()).toEqual(testCase.expected);
        },
      });
    }
  });

  describe('Pressable', () => {
    scenario({
      title: 'calls onPress of a Pressable once for one tap',
      reference:
        'React Native: the responder system presses, and the click of a pointer event carries a pointerType so that it does not press again.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const presses: Array<string> = [];
        const root = bed.render(
          bed.node('container', {
            style: {width: 200, height: 200},
            listen: ['click'],
            children: (
              <Pressable
                style={BOX}
                onPressIn={() => {
                  presses.push('pressIn');
                }}
                onPress={() => {
                  presses.push('press');
                }}
              />
            ),
          }),
        );
        const pointer = bed.pointer(input, root, {emitTouchEvents: true});

        pointer.down(50, 50);
        bed.runJS();
        pointer.up();
        bed.runJS();

        expect(presses.filter(name => name === 'press')).toEqual(['press']);
        // The pointer click reached JavaScript too, and did not press again.
        const clicks = bed.recorder
          .take()
          .filter(delivery => delivery.type === 'click');
        expect(clicks.map(click => click.fields.pointerType)).toEqual([input]);
      },
    });

    scenario({
      title:
        'hovers a Pressable until the pointer leaves it, also after a press',
      reference:
        'React Native: onHoverIn and onHoverOut of a Pressable, which hears pointer events with the feature flag shouldPressibilityUseW3CPointerEventsForHover.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const calls: Array<string> = [];
        const root = bed.render(
          bed.node('container', {
            style: {width: 200, height: 200},
            children: (
              <Pressable
                style={BOX}
                onHoverIn={() => {
                  calls.push('hoverIn');
                }}
                onHoverOut={() => {
                  calls.push('hoverOut');
                }}
                onPress={() => {
                  calls.push('press');
                }}
              />
            ),
          }),
        );
        if (input === 'touch') {
          const finger = bed.pointer(input, root, {emitTouchEvents: true});
          finger.down(50, 50);
          finger.up();
          bed.runJS();
          expect(calls).toEqual(['press']);
          calls.length = 0;
        }

        // The finger of a headset hovers too.
        const pointer = bed.pointer(input, root, {
          canHover: true,
          emitTouchEvents: true,
        });

        pointer.hover(150, 150);
        pointer.hover(50, 50);
        bed.runJS();
        expect(calls).toEqual(['hoverIn']);

        pointer.down(50, 50);
        pointer.up();
        bed.runJS();
        expect(calls).toEqual(['hoverIn', 'press']);

        pointer.hover(150, 150);
        bed.runJS();
        expect(calls).toEqual(['hoverIn', 'press', 'hoverOut']);
      },
    });
  });

  describe('ScrollView', () => {
    const TOUCH_ONLY = {
      mouse: 'A native scroll view takes over touches only.',
      pen: 'A native scroll view takes over touches only.',
      touch: true,
    } as const;

    function renderScrollView(
      bed: PointerEventTestBed,
      item: Parameters<PointerEventTestBed['node']>[1],
      wrap?: (scrollView: React.MixedElement) => React.MixedElement,
    ): {
      root: Fantom.Root,
      touch: Fantom.Pointer,
      scrollView: {current: HostInstance | null},
    } {
      const scrollView = createRef<HostInstance>();
      const scroll = (
        <ScrollView ref={scrollView} style={{width: 300, height: 300}}>
          {bed.node('item', {style: {width: 300, height: 100}, ...item})}
          <View style={{width: 300, height: 900}} />
        </ScrollView>
      );
      const root = bed.render(wrap == null ? scroll : wrap(scroll));
      const touch = Fantom.createPointer(
        'touch',
        bed.pointerOptions(root, {
          nativeScrollViews: [{node: scrollView, axis: 'y'}],
        }),
      );
      return {root, touch, scrollView};
    }

    scenario({
      title:
        'cancels a touch once, when the scroll view takes the drag over, and not before',
      reference:
        'Pointer Events 3, section 4.1.3.8: pointercancel when the user agent takes the gesture over, followed by pointerout and pointerleave.',
      inputs: TOUCH_ONLY,
      run(input, bed) {
        const {touch, scrollView} = renderScrollView(bed, {});

        const down = touch.down(50, 80);
        const withinSlop = touch.moveTo(50, 75);
        bed.runJS();

        // Nothing is cancelled when the touch goes down or while it stays
        // within the slop.
        expect([down.nativeScroll, withinSlop.nativeScroll]).toEqual([
          'none',
          'none',
        ]);
        expect(bed.jsEvents()).toEqual([
          'over@item',
          'enter@item',
          'down@item',
          'got@item',
          'move@item',
        ]);

        const pastSlop = touch.moveTo(50, 40);
        touch.moveTo(50, 20);
        touch.up();
        bed.runJS();

        expect(pastSlop.nativeScroll).toBe('grabbed');
        expect(bed.jsEvents()).toEqual([
          'cancel@item',
          'lost@item',
          'out@item',
          'leave@item',
        ]);
        // $FlowExpectedError[prop-missing]
        expect(scrollView.current?.scrollTop).toBe(60);
      },
    });

    const TOUCH_ACTION_CASES: ReadonlyArray<{
      name: string,
      item: Fantom.TouchAction,
      inner?: Fantom.TouchAction,
      // Where the finger moves. Up by default.
      moves?: 'down' | 'sideways, then up',
      transform?: ReadonlyArray<{[name: string]: string}>,
      scrolls: boolean,
    }> = [
      {name: 'auto scrolls', item: 'auto', scrolls: true},
      {name: 'none does not', item: 'none', scrolls: false},
      {name: 'pan-x does not', item: 'pan-x', scrolls: false},
      {name: 'pan-y scrolls', item: 'pan-y', scrolls: true},
      {name: 'pinch-zoom does not', item: 'pinch-zoom', scrolls: false},
      {name: 'manipulation scrolls', item: 'manipulation', scrolls: true},
      {
        name: 'pan-x inside pan-y does not',
        item: 'pan-y',
        inner: 'pan-x',
        scrolls: false,
      },
      {
        name: 'auto inside pan-x does not',
        item: 'pan-x',
        inner: 'auto',
        scrolls: false,
      },
      // A finger that moves up shows what is further down.
      {name: 'pan-down scrolls', item: 'pan-x pan-down', scrolls: true},
      {name: 'pan-up does not', item: 'pan-x pan-up', scrolls: false},
      {
        name: 'pan-up scrolls when the finger moves down',
        item: 'pan-up',
        moves: 'down',
        scrolls: true,
      },
      // The axes are those of the node.
      {
        name: 'pan-x scrolls on a node that lies on its side',
        item: 'pan-x',
        transform: [{rotate: '90deg'}],
        scrolls: true,
      },
      {
        name: 'pan-y does not on a node that lies on its side',
        item: 'pan-y',
        transform: [{rotate: '90deg'}],
        scrolls: false,
      },
      {
        name: 'a value that is not valid scrolls',
        item: 'pan-x none',
        scrolls: true,
      },
    ];

    for (const testCase of TOUCH_ACTION_CASES) {
      scenario({
        title: `follows touchAction under a vertical scroll view: ${testCase.name}`,
        reference:
          'Pointer Events 3, section 8 (the touch-action property) and the web platform tests pointerevents/pointerevent_touch-action-*: all values on the path from the target up to the scrolling ancestor have to allow it.',
        inputs: TOUCH_ONLY,
        run(input, bed) {
          const {touch} = renderScrollView(bed, {
            style: {...BOX, transform: testCase.transform},
            touchAction: testCase.item,
            children:
              testCase.inner == null
                ? null
                : bed.node('inner', {
                    style: BOX,
                    touchAction: testCase.inner,
                  }),
          });

          const direction = testCase.moves === 'down' ? 1 : -1;
          touch.down(50, 50);
          touch.moveTo(50, 50 + 5 * direction);
          const pastSlop = touch.moveTo(50, 50 + 40 * direction);
          touch.up();
          bed.runJS();

          expect(pastSlop.nativeScroll).toBe(
            testCase.scrolls ? 'grabbed' : 'disallowed',
          );
          expect(
            bed.jsEvents().filter(line => line.startsWith('cancel')).length,
          ).toBe(testCase.scrolls ? 1 : 0);
        },
      });
    }

    scenario({
      title: 'leaves a touchAction above the scroll view out of it',
      reference:
        'Pointer Events 3, section 8.2: only the elements up to the nearest ancestor that scrolls count, including that one.',
      inputs: TOUCH_ONLY,
      run(input, bed) {
        const {touch} = renderScrollView(bed, {}, scrollView =>
          bed.node('outside', {touchAction: 'none', children: scrollView}),
        );

        touch.down(50, 80);
        const pastSlop = touch.moveTo(50, 40);
        touch.up();
        bed.runJS();

        expect(pastSlop.nativeScroll).toBe('grabbed');
      },
    });

    scenario({
      title:
        'does not change what a scroll view may do with a touch that is down when touchAction changes',
      reference:
        'Pointer Events 3, section 8.2: changing touch-action in a pointerdown handler has no effect as long as that pointer is active.',
      inputs: TOUCH_ONLY,
      run(input, bed) {
        const scrollView = createRef<HostInstance>();
        const tree = (touchAction: Fantom.TouchAction): React.MixedElement => (
          <ScrollView ref={scrollView} style={{width: 100, height: 100}}>
            {bed.node('item', {
              style: {width: 100, height: 300},
              touchAction,
              onEvent: () => {},
            })}
          </ScrollView>
        );
        const root = bed.render(tree('none'));
        const touch = Fantom.createPointer(
          'touch',
          bed.pointerOptions(root, {
            nativeScrollViews: [{node: scrollView, axis: 'y'}],
          }),
        );

        touch.down(50, 80);
        bed.runJS();
        bed.update(root, tree('auto'));
        expect(touch.moveTo(50, 40).nativeScroll).toBe('disallowed');
        touch.up();

        touch.down(50, 80);
        expect(touch.moveTo(50, 40).nativeScroll).toBe('grabbed');
        touch.up();
        bed.runJS();
      },
    });
  });

  describe('accessibility', () => {
    it('presses a Pressable for a click that does not come from a pointer', () => {
      const bed = new PointerEventTestBed();
      try {
        const pressable = createRef<HostInstance>();
        let presses = 0;
        const root = bed.render(
          bed.node('container', {
            style: {width: 200, height: 200},
            listen: ['click'],
            children: (
              <Pressable
                ref={pressable}
                style={BOX}
                onPress={() => {
                  presses++;
                }}
              />
            ),
          }),
        );

        // What a screen reader or a keyboard activation sends: a click with
        // no pointer behind it.
        Fantom.dispatchNativeEvent(pressable, 'click', {});

        expect(presses).toBe(1);
        const deliveries = bed.recorder.take();
        expect(Fantom.formatPointerEvents(deliveries).length).toBe(1);
        expect(deliveries[0].type).toBe('click');
        expect(deliveries[0].fields.pointerType).toBe(undefined);
        expect(root.getRootTag()).not.toBe(null);
      } finally {
        bed.dispose();
      }
    });
  });
});
