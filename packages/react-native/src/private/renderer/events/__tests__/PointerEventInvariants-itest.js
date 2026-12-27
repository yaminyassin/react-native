/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * @fantom_flags enableSharedPointerEventsBackend:true
 * @flow strict-local
 * @format
 */

import '@react-native/fantom/src/setUpDefaultReactNativeEnvironment';

import type {LoggedEvent} from './pointerevents/PointerEventInvariants';
import type {InputType} from './pointerevents/PointerEventTestBed';
import type {HostInstance} from 'react-native';

import {
  checkButtons,
  checkCapturePairing,
  checkEnterLeaveBalance,
  checkFilterProjection,
  checkOneStream,
  checkOverOutPairing,
  checkPressesEnd,
  checkPrimaryTouch,
  checkTargets,
  nativeToLoggedEvents,
  toLoggedEvents,
} from './pointerevents/PointerEventInvariants';
import {
  PointerEventTestBed,
  formatPointerCapture,
  scenario,
} from './pointerevents/PointerEventTestBed';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';

const BOX = {width: 100, height: 100};

const HOVERING_ONLY = {
  mouse: true,
  pen: true,
  touch: 'A touch does not hover.',
} as const;

const ALL_INPUTS = {mouse: true, pen: true, touch: true} as const;

// The event type of each short name in the lines.
const SHORT_TO_TYPE: {[key: string]: Fantom.PointerEventName} = {};
for (const type of Object.keys(Fantom.POINTER_EVENT_SHORT_NAMES)) {
  SHORT_TO_TYPE[Fantom.POINTER_EVENT_SHORT_NAMES[type]] = type;
}

/**
 * Builds a log from `<type>@<target>` lines, for pointer 0 unless a line
 * starts with another pointer id. `<type>@<target>:<x>` also says where the
 * pointer was. Events at one `x` belong to one sample, unless the line names
 * the sample as in `<type>@<target>:<x>/<sample>`.
 */
function events(...lines: Array<string>): Array<LoggedEvent> {
  return lines.map(text => {
    const parts = text.split(' ');
    const [event, position] = parts[parts.length - 1].split(':');
    const [type, target] = event.split('@');
    const [x, sample] = (position ?? '').split('/');
    return {
      type: SHORT_TO_TYPE[type],
      target,
      pointerId: parts.length > 1 ? Number(parts[0]) : 0,
      ...(position == null
        ? {}
        : {x: Number(x), y: 0, sample: Number(sample ?? x)}),
    };
  });
}

function setPointerCapture(node: HostInstance, pointerId: number): boolean {
  // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
  node.setPointerCapture(pointerId);
  // $FlowExpectedError[prop-missing]
  return node.hasPointerCapture(pointerId);
}

function hasPointerCapture(node: HostInstance, pointerId: number): boolean {
  // $FlowExpectedError[prop-missing] Elements have the pointer capture methods.
  return node.hasPointerCapture(pointerId);
}

/**
 * `row` holds `A` at x 0 to 100 and `B` at x 100 to 200.
 */
function renderRow(
  bed: PointerEventTestBed,
  options?: {
    listen?: ReadonlyArray<Fantom.PointerEventName>,
    a?: Parameters<PointerEventTestBed['node']>[1],
  },
): Fantom.Root {
  return bed.render(
    bed.node('row', {
      style: {flexDirection: 'row', width: 300, height: 100},
      listen: options?.listen,
      children: [
        bed.node('A', {style: BOX, listen: options?.listen, ...options?.a}),
        bed.node('B', {style: BOX, listen: options?.listen}),
      ],
    }),
  );
}

type FamilyOptions = {
  listen?: ReadonlyArray<Fantom.PointerEventName>,
  /**
   * Returns true when the child is to be removed while this delivery is
   * handled.
   */
  removeChildAt?: (delivery: Fantom.PointerEventDelivery) => boolean,
};

/**
 * `parent`, 200 by 200, holds `child` in its top left quarter. The child is
 * removed, once, by the listener that `removeChildAt` picks.
 */
function renderFamily(
  bed: PointerEventTestBed,
  options?: FamilyOptions,
): Fantom.Root {
  let removed = false;
  const onEvent = (delivery: Fantom.PointerEventDelivery) => {
    if (!removed && options?.removeChildAt?.(delivery) === true) {
      removed = true;
      root.render(tree(false));
    }
  };
  const tree = (withChild: boolean): React.MixedElement =>
    bed.node('parent', {
      style: {width: 200, height: 200},
      listen: options?.listen,
      onEvent,
      children: withChild
        ? bed.node('child', {style: BOX, listen: options?.listen, onEvent})
        : null,
    });
  const root: Fantom.Root = bed.render(tree(true));
  return root;
}

/**
 * Whether JavaScript still has the node with `label` in its tree.
 */
function isMounted(bed: PointerEventTestBed, label: string): boolean {
  return bed.ref(label).current != null;
}

const ON_CHILD = {x: 50, y: 50};
const ON_PARENT = {x: 150, y: 150};

describe('W3C pointer events, invariants', () => {
  describe('the checks', () => {
    it('accept a press with its boundary and capture events', () => {
      const log = events(
        'over@A',
        'enter@A',
        'down@A',
        'got@A',
        'move@A',
        'up@A',
        'lost@A',
        'click@A',
        'out@A',
        'leave@A',
      );

      expect(checkEnterLeaveBalance(log)).toEqual([]);
      expect(checkPressesEnd(log)).toEqual([]);
      expect(checkCapturePairing(log)).toEqual([]);
    });

    it('catch a pointerup that was dropped', () => {
      expect(checkPressesEnd(events('down@A', 'move@A'))).toEqual([
        'pointer 0: its press never ended',
      ]);
      expect(checkPressesEnd(events('down@A', 'down@A', 'up@A')).length).toBe(
        1,
      );
    });

    it('catch a node that is entered twice or left without being entered', () => {
      // What a touch that keeps its hover after it lifted produces on the
      // next tap.
      expect(
        checkEnterLeaveBalance(
          events('enter@A', 'down@A', 'up@A', 'enter@A', 'down@A', 'up@A'),
          {endsOffSurface: false},
        ).length,
      ).toBe(1);
      // What retargeting a pointerenter of a removed node to its parent
      // produces.
      expect(
        checkEnterLeaveBalance(events('enter@parent', 'enter@parent'), {
          endsOffSurface: false,
        }).length,
      ).toBe(1);
      expect(checkEnterLeaveBalance(events('leave@A')).length).toBe(1);
    });

    it('catch a node that is still entered once the pointer is off the surface', () => {
      const log = events('enter@parent', 'enter@child', 'leave@parent');

      // While the pointer is still on the surface, an open enter is not
      // wrong.
      expect(checkEnterLeaveBalance(log, {endsOffSurface: false})).toEqual([]);
      expect(checkEnterLeaveBalance(log).length).toBe(1);
      // A node that was removed while entered is not told that the pointer
      // left.
      expect(checkEnterLeaveBalance(log, {removed: ['child']})).toEqual([]);
    });

    it('catch an event that goes past the capture target', () => {
      expect(
        checkCapturePairing(
          events('down@A', 'got@A', 'move@B', 'up@A', 'lost@A'),
        ).length,
      ).toBe(1);
      expect(checkCapturePairing(events('lost@A')).length).toBe(1);
      expect(
        checkCapturePairing(events('down@A', 'got@A', 'got@B', 'lost@B'))
          .length,
      ).toBe(1);
      // A capture target that is still there does not lose the capture at
      // the document.
      expect(
        checkCapturePairing(events('down@A', 'got@A', 'lost@document')).length,
      ).toBe(1);
    });

    it('accept a capture that the document holds', () => {
      // A touch that goes down outside of every view has the document as
      // its target, and the implicit capture goes to it.
      expect(
        checkCapturePairing(
          events(
            'down@document',
            'got@document',
            'up@document',
            'lost@document',
          ),
        ),
      ).toEqual([]);
      expect(
        checkCapturePairing(
          events('down@document', 'got@document', 'up@document', 'lost@A'),
        ).length,
      ).toBe(1);
    });

    it('accept what a removed capture target produces', () => {
      const removed = ['inner'];

      // The node was removed after it got the capture. The events it would
      // receive go to its parent, and it loses the capture at the document.
      expect(
        checkCapturePairing(
          events('down@inner', 'got@inner', 'move@A', 'up@A', 'lost@document'),
          {removed},
        ),
      ).toEqual([]);
      // The node was removed before it got the capture: its gotpointercapture
      // was dropped, and the lostpointercapture at the document is all there
      // is.
      expect(
        checkCapturePairing(events('down@A', 'up@A', 'lost@document'), {
          removed,
        }),
      ).toEqual([]);
      // Without a removal the same logs are wrong.
      expect(
        checkCapturePairing(events('down@A', 'up@A', 'lost@document')).length,
      ).toBe(1);
      expect(
        checkCapturePairing(
          events('down@inner', 'got@inner', 'move@A', 'up@A', 'lost@document'),
        ).length,
      ).toBeGreaterThan(0);
    });

    it('catch a capture that outlives its press', () => {
      expect(
        checkCapturePairing(events('down@A', 'got@A', 'move@A', 'up@A')),
      ).toEqual(['pointer 0: A still holds the capture after the press ended']);
      // The capture is lost right after the press ends: before the click, the
      // boundary events and the next press.
      expect(
        checkCapturePairing(
          events('down@A', 'got@A', 'up@A', 'down@A', 'up@A', 'lost@A'),
        ).length,
      ).toBeGreaterThan(0);
      expect(
        checkCapturePairing(
          events('down@A', 'got@A', 'cancel@A', 'out@A', 'leave@A', 'lost@A'),
        ).length,
      ).toBeGreaterThan(0);
      // No node gets a capture while the pointer is not pressed.
      expect(
        checkCapturePairing(events('got@A', 'lost@A')).length,
      ).toBeGreaterThan(0);
      // The capture is lost after the pointerup, before anything else.
      expect(
        checkCapturePairing(
          events('down@A', 'got@A', 'up@A', 'lost@A', 'click@A', 'down@A'),
        ),
      ).toEqual([]);
    });

    it('catch a capture of one pointer that ends the capture of another', () => {
      // What a single capture slot for a whole surface produces.
      expect(
        checkCapturePairing(
          events('0 got@A', '1 got@B', '0 move@B', '0 up@B', '1 up@B'),
        ).length,
      ).toBeGreaterThan(0);
    });

    it('catch an event at a node that is not under the pointer', () => {
      const nodes = new Map([
        [0, 'A'],
        [100, 'B'],
      ]);

      expect(
        checkTargets(
          events(
            'down@A:0',
            'got@A:100',
            'move@A:100',
            'lost@A:100',
            'move@B:100',
          ),
          nodes,
        ),
      ).toEqual([]);
      // What staying at the node that lost the capture produces.
      expect(
        checkTargets(events('down@A:0', 'lost@A:100', 'move@A:100'), nodes)
          .length,
      ).toBe(1);
    });

    it('catch two primary touches and a primary flag that changes', () => {
      const touch = (
        type: Fantom.PointerEventName,
        pointerId: number,
        isPrimary: boolean,
      ): LoggedEvent => ({
        type,
        target: 'A',
        pointerId,
        pointerType: 'touch',
        isPrimary,
      });

      expect(
        checkPrimaryTouch([
          touch('pointerdown', 2, true),
          touch('pointerdown', 3, false),
          touch('pointerup', 2, true),
          touch('pointerup', 3, false),
        ]),
      ).toEqual([]);
      expect(
        checkPrimaryTouch([
          touch('pointerdown', 2, true),
          touch('pointerdown', 3, true),
        ]).length,
      ).toBe(1);
      // What marking no touch as primary produces.
      expect(
        checkPrimaryTouch([
          touch('pointerdown', 2, false),
          touch('pointerup', 2, false),
        ]).length,
      ).toBe(1);
      // A touch that goes down while another one is still down is not
      // primary, also after the primary one lifted.
      expect(
        checkPrimaryTouch([
          touch('pointerdown', 2, true),
          touch('pointerdown', 3, false),
          touch('pointerup', 2, true),
          touch('pointerdown', 2, false),
          touch('pointerup', 3, false),
          touch('pointerup', 2, false),
        ]),
      ).toEqual([]);
      expect(
        checkPrimaryTouch([
          touch('pointerdown', 2, true),
          touch('pointerdown', 3, false),
          touch('pointerup', 2, true),
          touch('pointermove', 3, true),
        ]).length,
      ).toBe(1);
    });

    it('catch a pointerdown with no button and a pointerup with one', () => {
      const withButtons = (
        type: Fantom.PointerEventName,
        buttons: number,
      ): LoggedEvent => ({type, target: 'A', pointerId: 0, buttons});

      expect(
        checkButtons([
          withButtons('pointerdown', 1),
          withButtons('pointermove', 3),
          withButtons('pointerup', 0),
        ]),
      ).toEqual([]);
      expect(checkButtons([withButtons('pointerdown', 0)]).length).toBe(1);
      expect(checkButtons([withButtons('pointerup', 2)]).length).toBe(1);
    });

    it('catch a JavaScript log that differs from what native observers saw', () => {
      // One sample enters A, three moves follow, and a press at the point of
      // the last one.
      const native = events(
        'over@A:50',
        'enter@A:50',
        'move@A:50',
        'move@A:52',
        'move@A:54',
        'move@A:56',
        'down@A:56/57',
      );
      const hearsAll = () => true;

      expect(checkOneStream(native, native, hearsAll)).toEqual([]);
      // Moves merged into the newest one.
      expect(
        checkOneStream(
          events(
            'over@A:50',
            'enter@A:50',
            'move@A:50',
            'move@A:56',
            'down@A:56/57',
          ),
          native,
          hearsAll,
        ),
      ).toEqual([]);
      // What JavaScript does not listen to is taken out of the native log.
      expect(
        checkOneStream(
          events('down@A:56/57'),
          native,
          type => type === 'pointerdown',
        ),
      ).toEqual([]);
      // An event that only JavaScript derived.
      expect(
        checkOneStream(
          events('over@A:50', 'enter@A:50'),
          events('move@A:50'),
          hearsAll,
        ).length,
      ).toBe(1);
      // An event JavaScript lost.
      expect(
        checkOneStream(events('over@A:50', 'enter@A:50'), native, hearsAll)
          .length,
      ).toBe(1);
      // Every move dropped.
      expect(
        checkOneStream(
          events('over@A:50', 'enter@A:50', 'down@A:56/57'),
          native,
          hearsAll,
        ).length,
      ).toBe(1);
      // An older move kept in place of the newest one.
      expect(
        checkOneStream(
          events(
            'over@A:50',
            'enter@A:50',
            'move@A:50',
            'move@A:52',
            'down@A:56/57',
          ),
          native,
          hearsAll,
        ).length,
      ).toBe(1);
      // Also the move of the sample that entered the node.
      expect(
        checkOneStream(
          events('over@A:50', 'enter@A:50', 'move@A:56', 'down@A:56/57'),
          native,
          hearsAll,
        ),
      ).toEqual([]);
      // A move that was delivered after the press it came before.
      expect(
        checkOneStream(
          events(
            'over@A:50',
            'enter@A:50',
            'move@A:50',
            'down@A:56/57',
            'move@A:56',
          ),
          native,
          hearsAll,
        ).length,
      ).toBe(1);

      // Two moves at one point are two samples. The newer one stands for both.
      expect(
        checkOneStream(
          events('move@A:50/2', 'down@A:50/3'),
          events('move@A:50/1', 'move@A:50/2', 'down@A:50/3'),
          hearsAll,
        ),
      ).toEqual([]);
      expect(
        checkOneStream(
          events('move@A:50/1', 'down@A:50/3'),
          events('move@A:50/1', 'move@A:50/2', 'down@A:50/3'),
          hearsAll,
        ).length,
      ).toBe(1);

      // A newer move has the place of the older one among the moves of other
      // pointers, but not among other events.
      expect(
        checkOneStream(
          events('0 move@A:54', '1 move@A:60'),
          events('0 move@A:50', '1 move@A:60', '0 move@A:54'),
          hearsAll,
        ),
      ).toEqual([]);
      expect(
        checkOneStream(
          events('1 down@A:60', '0 down@A:50'),
          events('0 down@A:50', '1 down@A:60'),
          hearsAll,
        ).length,
      ).toBe(1);
    });

    it('catch a filtered log that is not the projection of the full log', () => {
      const full = events('over@A', 'enter@A', 'down@A', 'up@A', 'out@A');
      const types = ['pointerdown', 'pointerout'] as const;

      expect(
        checkFilterProjection(full, events('down@A', 'out@A'), types),
      ).toEqual([]);
      // A pointerout that was dropped only because its pointerover has no
      // listener.
      expect(checkFilterProjection(full, events('down@A'), types).length).toBe(
        1,
      );
    });

    it('catch a node whose pointerover is still open when the pointer leaves it', () => {
      let nextEventId = 1;
      const delivery = (
        type: Fantom.PointerEventName,
        target: string,
        currentTarget: string,
      ): Fantom.PointerEventDelivery =>
        // $FlowFixMe[incompatible-type] Only the fields the check reads.
        ({
          type,
          target,
          currentTarget,
          eventId: nextEventId++,
          // $FlowFixMe[incompatible-type] Only the field the check reads.
          fields: {pointerId: 0},
        });

      expect(
        checkOverOutPairing([
          delivery('pointerover', 'child', 'parent'),
          delivery('pointerout', 'child', 'parent'),
          delivery('pointerleave', 'parent', 'parent'),
        ]),
      ).toEqual([]);
      // The pointerout of a removed child was dropped and nothing stood in
      // for it.
      expect(
        checkOverOutPairing([
          delivery('pointerover', 'child', 'parent'),
          delivery('pointerleave', 'parent', 'parent'),
        ]).length,
      ).toBe(1);
    });

    it('catch a pointerover or a pointerout that does not alternate', () => {
      let nextEventId = 1;
      const delivery = (
        type: Fantom.PointerEventName,
        target: string,
      ): Fantom.PointerEventDelivery =>
        // $FlowFixMe[incompatible-type] Only the fields the check reads.
        ({
          type,
          target,
          currentTarget: target,
          eventId: nextEventId++,
          // $FlowFixMe[incompatible-type] Only the field the check reads.
          fields: {pointerId: 0},
        });
      const twice = [
        delivery('pointerover', 'A'),
        delivery('pointerover', 'B'),
        delivery('pointerout', 'B'),
      ];

      // After a removal the next pointerover has no pointerout before it.
      expect(checkOverOutPairing(twice)).toEqual([]);
      expect(checkOverOutPairing(twice, {alternate: true}).length).toBe(1);
      expect(
        checkOverOutPairing([delivery('pointerout', 'A')], {alternate: true})
          .length,
      ).toBe(1);
      expect(
        checkOverOutPairing(
          [
            delivery('pointerover', 'A'),
            delivery('pointerout', 'A'),
            delivery('pointerover', 'B'),
            delivery('pointerout', 'B'),
          ],
          {alternate: true},
        ),
      ).toEqual([]);
    });
  });

  function driveDrag(
    input: InputType,
    bed: PointerEventTestBed,
    root: Fantom.Root,
  ) {
    const pointer = bed.pointer(input, root);
    pointer.hover(50, 50);
    pointer.hover(150, 50);
    pointer.down(150, 50);
    pointer.moveTo(50, 50);
    // Moves that may be merged while JavaScript is blocked.
    pointer.moveTo(52, 50);
    pointer.moveTo(54, 50);
    pointer.moveTo(56, 50);
    pointer.up();
    pointer.hover(150, 50);
    pointer.leave();
    return pointer;
  }

  function expectOneStream(
    bed: PointerEventTestBed,
    expected?: ReadonlyArray<string>,
  ): void {
    const native = nativeToLoggedEvents(bed.recorder.takeNative());
    bed.runJS();
    const deliveries = bed.recorder.take();
    const js = toLoggedEvents(deliveries);

    if (expected != null) {
      expect(Fantom.formatPointerEvents(deliveries)).toEqual(expected);
    }

    // Native observers saw the whole stream on the UI thread, with every
    // derived event in it.
    expect(
      native.filter(event => event.type === 'pointerenter').length,
    ).toBeGreaterThan(0);
    expect(
      checkOneStream(js, native, (type, target) => bed.hears(type, target)),
    ).toEqual([]);
  }

  scenario({
    title: 'gives JavaScript the stream that native listeners get',
    reference:
      'JavaScript receives what a native listener receives, apart from moves that were merged. A press where the pointer already is comes with no pointermove (section 4.1.3.2: it is for a pointer that changed).',
    inputs: ALL_INPUTS,
    run(input, bed) {
      const root = renderRow(bed);

      driveDrag(input, bed, root);

      // JavaScript was blocked for the whole drag, so the moves on each node
      // arrive as the newest one.
      expectOneStream(
        bed,
        input === 'touch'
          ? [
              'over@B',
              'enter@row',
              'enter@B',
              'down@B',
              'got@B',
              'move@B',
              'up@B',
              'lost@B',
              'out@B',
              'leave@B',
              'leave@row',
            ]
          : [
              'over@A',
              'enter@row',
              'enter@A',
              'move@A',
              'out@A',
              'leave@A',
              'over@B',
              'enter@B',
              'move@B',
              'down@B',
              'out@B',
              'leave@B',
              'over@A',
              'enter@A',
              'move@A',
              'up@A',
              'click@row',
              'out@A',
              'leave@A',
              'over@B',
              'enter@B',
              'move@B',
              'out@B',
              'leave@B',
              'leave@row',
            ],
      );
    },
  });

  const LISTENER_SUBSETS: ReadonlyArray<
    ReadonlyArray<Fantom.PointerEventName>,
  > = [
    ['pointerover', 'pointerout', 'pointerdown'],
    ['pointerdown', 'lostpointercapture'],
    ['pointermove'],
    ['pointerover', 'pointerout', 'pointerenter', 'pointerleave'],
    ['pointerdown', 'pointerup', 'pointercancel', 'click'],
  ];

  for (const listen of LISTENER_SUBSETS) {
    scenario({
      title: `gives JavaScript the part of the native stream it listens to: ${listen.join(', ')}`,
      reference:
        'Events are filtered by listener after they are derived, so listening to fewer types never changes the ones that are delivered.',
      inputs: ALL_INPUTS,
      run(input, bed) {
        const root = renderRow(bed, {listen});

        driveDrag(input, bed, root);

        expectOneStream(bed);
      },
    });
  }

  function driveCaptureAndRelease(
    input: InputType,
    bed: PointerEventTestBed,
    listen?: ReadonlyArray<Fantom.PointerEventName>,
  ): {root: Fantom.Root, pointerId: number} {
    let pointerId = -1;
    const root = renderRow(bed, {
      listen,
      a: {
        onEvent: delivery => {
          if (delivery.type === 'pointerdown') {
            pointerId = delivery.fields.pointerId;
            setPointerCapture(bed.element('B'), pointerId);
          }
        },
      },
    });
    const pointer = bed.pointer(input, root);
    pointer.down(50, 50);
    bed.runJS();
    // With the capture in place.
    pointer.moveTo(60, 50);
    bed.runJS();
    return {root, pointerId};
  }

  for (const listen of [undefined, ['pointerdown'] as const]) {
    scenario({
      title:
        listen == null
          ? 'knows the capture during and after a press'
          : 'knows the capture during and after a press when JavaScript listens to pointerdown only',
      reference:
        'Pointer Events 3, section 10.1 (hasPointerCapture), also when most events are filtered out.',
      inputs: ALL_INPUTS,
      run(input, bed) {
        const {pointerId} = driveCaptureAndRelease(input, bed, listen);
        const nodes = {A: bed.element('A'), B: bed.element('B')};

        expect(hasPointerCapture(nodes.A, pointerId)).toBe(false);
        expect(hasPointerCapture(nodes.B, pointerId)).toBe(true);

        Fantom.resetPointerInput();
        bed.runJS();

        // The press is over, also when no listener heard its end.
        expect(hasPointerCapture(nodes.A, pointerId)).toBe(false);
        expect(hasPointerCapture(nodes.B, pointerId)).toBe(false);
      },
    });
  }

  scenario({
    title:
      'reports the capture during pointerup and no capture from lostpointercapture on',
    reference:
      'Pointer Events 3, section 10.4: the capture is released after the pointerup was dispatched.',
    inputs: ALL_INPUTS,
    run(input, bed) {
      const root = bed.render(
        bed.node('A', {
          style: BOX,
          onEvent: delivery => {
            if (delivery.type === 'pointerdown' && input !== 'touch') {
              setPointerCapture(bed.element('A'), delivery.fields.pointerId);
            }
          },
        }),
      );
      bed.recorder.watchPointerCapture(bed.ref('A'), 'A');
      const pointer = bed.pointer(input, root);

      // A press and a release in place: the capture becomes active on the
      // sample of the release.
      pointer.down(50, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();

      expect(formatPointerCapture(bed.recorder.take())).toEqual(
        input === 'touch'
          ? [
              'over@A:-',
              'enter@A:-',
              // The implicit capture of a touch.
              'down@A:A',
              'got@A:A',
              'up@A:A',
              'lost@A:-',
              'click@A:-',
              'out@A:-',
              'leave@A:-',
            ]
          : [
              'over@A:-',
              'enter@A:-',
              'move@A:-',
              // The listener of this event asks for the capture.
              'down@A:-',
              'got@A:A',
              'up@A:A',
              'lost@A:-',
              'click@A:-',
            ],
      );
    },
  });

  scenario({
    title:
      'ignores setPointerCapture in the boundary events that precede a pointerdown',
    reference:
      'Pointer Events 3, section 10.1: setPointerCapture does nothing for a pointer that is not in the active buttons state.',
    inputs: ALL_INPUTS,
    run(input, bed) {
      const captured: Array<boolean> = [];
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (
              delivery.type === 'pointerover' ||
              delivery.type === 'pointerenter'
            ) {
              captured.push(
                setPointerCapture(bed.element('B'), delivery.fields.pointerId),
              );
            }
          },
        },
      });
      const pointer = bed.pointer(input, root);

      // The press is the first sample of the pointer, so the pointerover and
      // pointerenter of A are derived from it, ahead of the pointerdown.
      pointer.downHere();
      bed.runJS();
      pointer.moveTo(60, 50);
      pointer.up();
      bed.runJS();

      expect(captured).toEqual([false, false]);
      expect(
        bed.jsEvents().filter(line => line === 'got@B' || line === 'down@A'),
      ).toEqual(['down@A']);
    },
  });

  scenario({
    title:
      'captures the rest of a press for JavaScript that had ended on the UI thread by the time it was captured',
    reference:
      'Pointer Events 3, section 10. The pointerup comes after the listener that captured the pointer, so it goes to the node that captured it, as in a browser. Nothing is captured after the press.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      const root = renderRow(bed, {
        a: {
          onEvent: delivery => {
            if (
              delivery.type === 'pointermove' &&
              delivery.fields.buttons !== 0
            ) {
              setPointerCapture(bed.element('B'), delivery.fields.pointerId);
            }
          },
        },
      });
      bed.recorder.watchPointerCapture(bed.ref('B'), 'B');
      const pointer = bed.pointer(input, root);

      // The whole press is queued before the listener of its move runs.
      pointer.down(50, 50);
      pointer.moveTo(60, 50);
      pointer.up();
      bed.runJS();

      // The node that has the capture while the first listener of each event
      // runs. The listener of the move sets it.
      const capture = formatPointerCapture(bed.recorder.take());
      expect(capture.slice(capture.indexOf('down@A:-'))).toEqual([
        'down@A:-',
        'move@A:-',
        'out@A:B',
        'leave@A:B',
        'over@B:B',
        'enter@B:B',
        'got@B:B',
        'up@B:B',
        'lost@B:-',
        'click@B:-',
        'out@B:-',
        'leave@B:-',
        'over@A:-',
        'enter@A:-',
      ]);
      expect(hasPointerCapture(bed.element('B'), pointer.pointerId)).toBe(
        false,
      );
      // The capture ended with the press. It must not apply to the next one.
      pointer.downHere();
      pointer.moveTo(65, 50);
      pointer.up();
      expect(bed.nativeEvents().filter(line => line.endsWith('@B'))).toEqual(
        [],
      );
    },
  });

  scenario({
    title:
      'ignores setPointerCapture in the gotpointercapture that precedes a pointerup',
    reference:
      'Pointer Events 3, section 10.1: setPointerCapture does nothing for a pointer that is not in the active buttons state. As in Chrome, the buttons are those of the pointerup already.',
    inputs: {
      mouse: 'A mouse has no implicit capture to request another one from.',
      pen: 'A pen has no implicit capture to request another one from.',
      touch: true,
    },
    run(input, bed) {
      const root = renderFamily(bed);
      bed.recorder.watchPointerCapture(bed.ref('parent'), 'parent');
      bed.recorder.watchPointerCapture(bed.ref('child'), 'child');
      bed.recorder.listen(bed.ref('child'), 'child', {
        types: ['gotpointercapture'],
        onEvent: delivery => {
          setPointerCapture(bed.element('parent'), delivery.fields.pointerId);
        },
      });
      const touch = bed.pointer('touch', root);

      touch.down(ON_CHILD.x, ON_CHILD.y);
      bed.runJS();
      touch.up();
      bed.runJS();

      expect(formatPointerCapture(bed.recorder.take())).toEqual([
        'over@child:-',
        'enter@parent:-',
        'enter@child:-',
        'down@child:child',
        'got@child:child',
        'up@child:child',
        'lost@child:-',
        'click@child:-',
        'out@child:-',
        'leave@child:-',
        'leave@parent:-',
      ]);
    },
  });

  // In the rows below a listener removes the child. React commits that when
  // the `runJS()` the listener ran in returns. The mounts are held, so the
  // samples sent after it still hit the child on the UI thread, and their
  // events reach a JavaScript tree that no longer has it.

  scenario({
    title:
      'drops the flicker out of and back into a parent whose child was removed before the events arrived',
    reference:
      'Events for a node that JavaScript removed go to its nearest connected ancestor. A pointerout and pointerover that then name the same node are dropped as a pair.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      const root = renderFamily(bed, {
        removeChildAt: delivery =>
          delivery.type === 'pointermove' && delivery.target === 'parent',
      });
      const pointer = bed.pointer(input, root);
      bed.holdMounts(root);

      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      bed.runJS();
      expect(isMounted(bed, 'child')).toBe(false);
      pointer.hover(ON_CHILD.x, ON_CHILD.y);
      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      pointer.leave();
      bed.runJS();

      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual([
        'over@parent',
        'enter@parent',
        'move@parent',
        'move@parent',
        'out@parent',
        'leave@parent',
      ]);
      expect(checkEnterLeaveBalance(toLoggedEvents(deliveries))).toEqual([]);
      expect(checkOverOutPairing(deliveries, {alternate: true})).toEqual([]);
    },
  });

  scenario({
    title: 'drops that flicker also when nothing listens to pointerover',
    reference:
      'Which events there are does not depend on which of them have a listener.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      const root = renderFamily(bed, {
        listen: ['pointerout', 'pointermove', 'pointerenter', 'pointerleave'],
        removeChildAt: delivery =>
          delivery.type === 'pointermove' && delivery.target === 'parent',
      });
      const pointer = bed.pointer(input, root);
      bed.holdMounts(root);

      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      bed.runJS();
      expect(isMounted(bed, 'child')).toBe(false);
      pointer.hover(ON_CHILD.x, ON_CHILD.y);
      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      pointer.leave();
      bed.runJS();

      expect(bed.jsEvents()).toEqual([
        'enter@parent',
        'move@parent',
        'move@parent',
        'out@parent',
        'leave@parent',
      ]);
    },
  });

  scenario({
    title:
      'moves the hover to the parent when the child under the pointer was removed and the pointer then moves onto the parent',
    reference:
      'web-platform-tests pointerevents/pointerevent_after_target_removed.html: after the node under the pointer is removed, the next pointerover goes to the parent with no pointerout before it, and the removed node hears nothing more.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      const root = renderFamily(bed, {
        removeChildAt: delivery =>
          delivery.type === 'pointermove' && delivery.target === 'child',
      });
      const pointer = bed.pointer(input, root);
      bed.holdMounts(root);

      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      pointer.hover(ON_CHILD.x, ON_CHILD.y);
      bed.runJS();
      expect(isMounted(bed, 'child')).toBe(false);
      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      pointer.leave();
      bed.runJS();

      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual([
        'over@parent',
        'enter@parent',
        'move@parent',
        'out@parent',
        'over@child',
        'enter@child',
        'move@child',
        'over@parent',
        'move@parent',
        'out@parent',
        'leave@parent',
      ]);
      expect(
        checkEnterLeaveBalance(toLoggedEvents(deliveries), {
          removed: ['child'],
        }),
      ).toEqual([]);
      expect(checkOverOutPairing(deliveries)).toEqual([]);
    },
  });

  scenario({
    title:
      'enters a parent again after its child was removed, with listeners for pointerover and pointerdown only',
    reference:
      'The node JavaScript last saw the pointer over is kept right while the pointerout and pointerleave are filtered out.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      const root = renderFamily(bed, {
        listen: ['pointerover', 'pointerdown'],
        removeChildAt: delivery => delivery.type === 'pointerover',
      });
      const pointer = bed.pointer(input, root);
      bed.holdMounts(root);

      pointer.hover(ON_PARENT.x, ON_PARENT.y);
      bed.runJS();
      expect(isMounted(bed, 'child')).toBe(false);
      pointer.leave();
      bed.runJS();
      // Onto the child that the UI thread still has, and a press there.
      pointer.down(ON_CHILD.x, ON_CHILD.y);
      bed.runJS();

      expect(bed.jsEvents()).toEqual([
        'over@parent',
        'over@parent',
        'down@parent',
      ]);
    },
  });

  for (const mounted of [false, true]) {
    scenario({
      title: mounted
        ? 'tells a parent that the pointer is over it once the removal of the child under the pointer is mounted'
        : 'leaves a parent when the pointer leaves the surface from a child that was removed',
      reference:
        'Web platform test pointerevent_after_target_removed: a removed node gets no event, and its ancestor gets a pointerover when the pointer is found to be over it. A pointer that leaves the surface before that sends the ancestor a pointerleave and no pointerout.',
      inputs: HOVERING_ONLY,
      run(input, bed) {
        const root = renderFamily(bed, {
          removeChildAt: delivery =>
            delivery.type === 'pointerover' &&
            delivery.currentTarget === 'parent',
        });
        const pointer = bed.pointer(input, root);
        bed.holdMounts(root);

        pointer.hover(ON_CHILD.x, ON_CHILD.y);
        bed.runJS();
        expect(isMounted(bed, 'child')).toBe(false);
        if (mounted) {
          // The UI thread looks again at what is under the pointer.
          bed.releaseMounts(root);
        }
        pointer.leave();
        bed.runJS();

        const deliveries = bed.recorder.take();
        expect(Fantom.formatPointerEvents(deliveries)).toEqual([
          'over@child',
          'enter@parent',
          'enter@child',
          'move@child',
          ...(mounted ? ['over@parent', 'out@parent'] : []),
          'leave@parent',
        ]);
        expect(checkOverOutPairing(deliveries, {removed: ['child']})).toEqual(
          [],
        );
        expect(
          checkEnterLeaveBalance(toLoggedEvents(deliveries), {
            removed: ['child'],
          }),
        ).toEqual([]);
      },
    });
  }

  scenario({
    title:
      'takes the pointer from a parent to its second child when the first one, in between, was removed',
    reference:
      'Pointer Events 3, section 4.1.3.7 (pointerout). JavaScript has no first child any more. A move over it, which the UI thread still sends, is a move over the parent.',
    inputs: HOVERING_ONLY,
    run(input, bed) {
      let removed = false;
      const tree = (withFirst: boolean): React.MixedElement =>
        bed.node('parent', {
          style: {width: 200, height: 200},
          onEvent: delivery => {
            if (
              !removed &&
              delivery.type === 'pointermove' &&
              delivery.target === 'parent'
            ) {
              removed = true;
              root.render(tree(false));
            }
          },
          children: [
            withFirst ? bed.node('child1', {style: BOX}) : null,
            bed.node('child2', {style: BOX}),
          ],
        });
      const root: Fantom.Root = bed.render(tree(true));
      const pointer = bed.pointer(input, root);
      // The UI thread keeps the first child, and the second one below it,
      // for the whole sequence.
      bed.holdMounts(root);

      pointer.hover(150, 50);
      bed.runJS();
      expect(isMounted(bed, 'child1')).toBe(false);
      pointer.hover(50, 50);
      pointer.hover(50, 150);
      pointer.leave();
      bed.runJS();

      const deliveries = bed.recorder.take();
      expect(Fantom.formatPointerEvents(deliveries)).toEqual([
        'over@parent',
        'enter@parent',
        'move@parent',
        'move@parent',
        'out@parent',
        'over@child2',
        'enter@child2',
        'move@child2',
        'out@child2',
        'leave@child2',
        'leave@parent',
      ]);
      expect(checkOverOutPairing(deliveries)).toEqual([]);
      expect(checkEnterLeaveBalance(toLoggedEvents(deliveries))).toEqual([]);
    },
  });

  function driveRemovalAtDown(
    input: InputType,
    listen?: ReadonlyArray<Fantom.PointerEventName>,
  ): {
    log: Array<LoggedEvent>,
    deliveries: Array<Fantom.PointerEventDelivery>,
  } {
    const bed = new PointerEventTestBed();
    try {
      const root = renderFamily(bed, {
        listen,
        removeChildAt: delivery => delivery.type === 'pointerdown',
      });
      const pointer = bed.pointer(input, root);
      // The UI thread keeps the child for the whole sequence.
      bed.holdMounts(root);

      pointer.down(ON_CHILD.x, ON_CHILD.y);
      bed.runJS();
      pointer.up();
      bed.runJS();
      pointer.down(ON_PARENT.x, ON_PARENT.y);
      bed.runJS();
      pointer.moveTo(ON_CHILD.x, ON_CHILD.y);
      bed.runJS();
      pointer.up();
      bed.runJS();
      pointer.leave();
      bed.runJS();

      if (isMounted(bed, 'child')) {
        throw new Error('The pointerdown listener did not remove the child');
      }
      const deliveries = bed.recorder.take();
      return {log: toLoggedEvents(deliveries), deliveries};
    } finally {
      bed.dispose();
    }
  }

  const PROJECTED_SUBSETS: ReadonlyArray<
    ReadonlyArray<Fantom.PointerEventName>,
  > = [
    ['pointerdown', 'pointerover'],
    ['pointerdown', 'pointerout'],
    [
      'pointerdown',
      'pointerover',
      'pointerout',
      'pointermove',
      'pointerenter',
      'pointerleave',
    ],
    ['pointerdown', 'pointerup', 'pointercancel', 'click'],
  ];

  for (const listen of PROJECTED_SUBSETS) {
    scenario({
      title: `delivers, around a removal, what listeners of every type receive cut down to: ${listen.join(', ')}`,
      reference:
        'Dropping and retargeting the events of a removed node does not depend on which types have a listener.',
      inputs: ALL_INPUTS,
      run(input, bed) {
        const {log: full, deliveries} = driveRemovalAtDown(input);
        const {log: filtered} = driveRemovalAtDown(input, listen);

        // Both presses end at the parent: the first because its target is
        // gone, the second because JavaScript no longer has the child that
        // the UI thread still hits. Only the second one clicks (Pointer Events
        // 3, section 4.2.12.3).
        expect(
          full.map(
            event =>
              `${Fantom.POINTER_EVENT_SHORT_NAMES[event.type]}@${event.target}`,
          ),
        ).toEqual(
          input === 'touch'
            ? [
                'over@child',
                'enter@parent',
                'enter@child',
                'down@child',
                'over@parent',
                'up@parent',
                'out@parent',
                'leave@parent',
                'over@parent',
                'enter@parent',
                'down@parent',
                'got@parent',
                'move@parent',
                'up@parent',
                'lost@parent',
                'out@parent',
                'leave@parent',
              ]
            : [
                'over@child',
                'enter@parent',
                'enter@child',
                'move@child',
                'down@child',
                'over@parent',
                'up@parent',
                'move@parent',
                'down@parent',
                'move@parent',
                'up@parent',
                'click@parent',
                'out@parent',
                'leave@parent',
              ],
        );
        expect(checkEnterLeaveBalance(full, {removed: ['child']})).toEqual([]);
        expect(checkOverOutPairing(deliveries, {removed: ['child']})).toEqual(
          [],
        );
        expect(checkFilterProjection(full, filtered, listen)).toEqual([]);
      },
    });
  }

  /**
   * A small deterministic generator: the same seed gives the same sequence.
   */
  function createRandom(seed: number): () => number {
    // The minimal standard generator of Park and Miller.
    let state = (seed % 2147483646) + 1;
    return () => {
      state = (state * 48271) % 2147483647;
      return (state - 1) / 2147483646;
    };
  }

  // Inside `A`, inside `inner`, inside `B`, in the row beside them, and
  // outside of every view.
  // Each one with what is there, and with an `x` of its own.
  const RANDOM_POINTS = [
    {x: 25, y: 25, node: 'inner'},
    {x: 75, y: 75, node: 'A'},
    {x: 150, y: 50, node: 'B'},
    {x: 250, y: 50, node: 'row'},
    {x: 350, y: 350, node: 'document'},
  ];

  const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34, 55, 89, 144, 233];

  type ListenerAction =
    | {kind: 'capture', label: string}
    | {kind: 'release', label: string}
    | {kind: 'remove'};

  type RandomResult = {
    /**
     * What JavaScript received. `sample` is the number of the sample.
     */
    js: Array<LoggedEvent>,
    violations: Array<string>,
    /**
     * The numbers of the samples whose planned listener action ran.
     */
    actions: Set<number>,
    /**
     * How many samples hit, on the UI thread, a node that JavaScript had
     * removed by then.
     */
    staleSamples: number,
  };

  // The event a sample is sent for. The boundary events that are derived
  // with it come before it, and a pointer is not pressed yet in the ones
  // before its pointerdown.
  const MAIN_EVENTS: ReadonlyArray<Fantom.PointerEventName> = [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
  ];

  /**
   * Plays one random sequence of input, capture calls and, when
   * `withRemoval` is set, the removal of a node by a listener while the UI
   * thread still has it. Returns the invariants it broke, each prefixed with
   * the seed that replays it.
   *
   * The sequence is fixed by the seed alone. What a listener does is planned
   * for each sample when it is sent, and the listener finds the plan by the
   * time stamp of the sample, so that the same seed plays the same scenario
   * whatever the engine delivers.
   *
   * With `isPrompt` JavaScript runs after every sample, and does not run at
   * random. `onlyActions` limits what the listeners do to the samples with these
   * numbers. With `withTimers` something captures and releases the pointers
   * outside of the listeners, too.
   */
  function playRandomSequence(
    seed: number,
    input: InputType,
    options: {
      withRemoval?: boolean,
      withTimers?: boolean,
      isPrompt?: boolean,
      onlyActions?: Set<number>,
    } = {},
  ): RandomResult {
    const {
      withRemoval = false,
      withTimers = false,
      isPrompt = false,
      onlyActions,
    } = options;
    const random = createRandom(seed);
    const pick = <T>(items: ReadonlyArray<T>): T =>
      items[Math.floor(random() * items.length)];
    const bed = new PointerEventTestBed();
    try {
      const plans: Map<number, ListenerAction> = new Map();
      const sampleNumbers: Map<number, number> = new Map();
      const actions: Set<number> = new Set();
      const act = (delivery: Fantom.PointerEventDelivery) => {
        const action = plans.get(delivery.timeStamp);
        const sampleNumber = sampleNumbers.get(delivery.timeStamp) ?? -1;
        if (
          action == null ||
          !MAIN_EVENTS.includes(delivery.type) ||
          onlyActions?.has(sampleNumber) === false
        ) {
          return;
        }
        plans.delete(delivery.timeStamp);
        actions.add(sampleNumber);
        const pointerId = delivery.fields.pointerId;
        if (action.kind === 'capture') {
          setPointerCapture(bed.element(action.label), pointerId);
        } else if (action.kind === 'release') {
          // $FlowExpectedError[prop-missing]
          bed.element(action.label).releasePointerCapture(pointerId);
        } else {
          root.render(tree(false));
        }
      };
      const tree = (withInner: boolean): React.MixedElement =>
        bed.node('row', {
          style: {flexDirection: 'row', width: 300, height: 100},
          onEvent: act,
          children: [
            bed.node('A', {
              style: BOX,
              children: withInner
                ? bed.node('inner', {style: {width: 50, height: 50}})
                : null,
            }),
            bed.node('B', {style: BOX}),
          ],
        });
      const root: Fantom.Root = bed.render(tree(true));
      // A press that starts or ends outside of every view has the document
      // as its target.
      bed.recorder.listen(root.document, 'document');
      // Two contacts for a touch, one pointer otherwise.
      const pointers =
        input === 'touch'
          ? [bed.pointer(input, root), bed.pointer(input, root)]
          : [bed.pointer(input, root)];
      const pressed = pointers.map(() => false);
      let removalPlanned = false;
      let staleSamples = 0;
      const innerTag = Fantom.getNativeTag(bed.element('inner'));
      if (withRemoval) {
        bed.holdMounts(root);
      }

      // Plans what the listener of the row does when it hears the sample.
      const plan = (
        sample: ?Fantom.PointerSampleResult,
        isPressed: boolean,
      ): void => {
        const chance = random();
        const label = pick(['A', 'B', 'row']);
        if (sample == null) {
          return;
        }
        sampleNumbers.set(sample.timeStamp, sampleNumbers.size);
        if (sample.hitPath.includes(innerTag) && !isMounted(bed, 'inner')) {
          staleSamples++;
        }
        if (chance < 0.15 && isPressed) {
          plans.set(sample.timeStamp, {kind: 'capture', label});
        } else if (chance < 0.2) {
          plans.set(sample.timeStamp, {kind: 'release', label});
        } else if (withRemoval && !removalPlanned && chance < 0.3) {
          removalPlanned = true;
          plans.set(sample.timeStamp, {kind: 'remove'});
        }
      };

      const actOutsideOfListeners = (pointerId: number): void => {
        const elements = ['row', 'A', 'inner', 'B'].map(label =>
          bed.element(label),
        );
        try {
          if (random() < 0.5) {
            setPointerCapture(pick(elements), pointerId);
          } else {
            for (const element of elements) {
              // $FlowExpectedError[prop-missing]
              element.releasePointerCapture(pointerId);
            }
          }
        } catch {
          // JavaScript has not heard of the pointer yet.
        }
      };

      for (let step = 0; step < 30; step++) {
        const index = Math.floor(random() * pointers.length);
        const pointer = pointers[index];
        const point = pick(RANDOM_POINTS);
        const choice = random();
        if (!pressed[index]) {
          if (choice < 0.4) {
            plan(pointer.down(point.x, point.y), true);
            pressed[index] = true;
          } else if (choice < 0.9) {
            plan(pointer.hover(point.x, point.y), false);
          } else {
            pointer.leave();
          }
        } else if (choice < 0.6) {
          plan(pointer.moveTo(point.x, point.y), true);
        } else if (choice < 0.9) {
          plan(pointer.up(), false);
          pressed[index] = false;
        } else {
          plan(pointer.cancel(), false);
          pressed[index] = false;
        }
        if (withTimers && random() < 0.4) {
          actOutsideOfListeners(pointer.pointerId);
        }
        if (random() < 0.3 || isPrompt) {
          bed.runJS();
        }
        // The UI thread catches up some time after JavaScript removed the
        // node, never before.
        if (withRemoval && random() < 0.1 && !isMounted(bed, 'inner')) {
          bed.releaseMounts(root);
        }
      }
      pointers.forEach((pointer, index) => {
        if (pressed[index]) {
          pointer.up();
        }
        pointer.leave();
      });

      const native = nativeToLoggedEvents(bed.recorder.takeNative());
      bed.runJS();
      const deliveries = bed.recorder.take();
      const js: Array<LoggedEvent> = toLoggedEvents(deliveries).map(event => ({
        ...event,
        // The same in every run with this seed.
        sample: sampleNumbers.get(event.sample ?? -1),
      }));
      const removed = withRemoval ? ['inner'] : [];

      const violations = [
        ...checkPressesEnd(js),
        ...checkEnterLeaveBalance(js, {removed}),
        ...checkPrimaryTouch(js),
        ...checkButtons(js),
        ...checkCapturePairing(js, {removed}),
        ...checkOverOutPairing(deliveries, {alternate: !withRemoval, removed}),
        // The nodes that a listener removed are still under the pointers.
        ...(withRemoval
          ? []
          : checkTargets(
              js,
              new Map(RANDOM_POINTS.map(({x, node}) => [x, node])),
            )),
        // Native listeners get to know of a capture with the next sample.
        ...(isPrompt && !withRemoval
          ? checkOneStream(
              toLoggedEvents(deliveries),
              native,
              // The root node is entered and left. The document, which hears
              // what bubbles from it, is not.
              (type, target) =>
                target !== 'document' ||
                (type !== 'pointerenter' && type !== 'pointerleave'),
            )
          : []),
      ];
      return {
        js,
        violations: violations.map(violation => `seed ${seed}: ${violation}`),
        actions,
        staleSamples,
      };
    } finally {
      bed.dispose();
    }
  }

  scenario({
    title:
      'holds for seeded random input with capture calls, and for native listeners when JavaScript keeps up',
    reference:
      'Every press ends, enters and leaves balance and captures pair up, for any sequence of input. When JavaScript runs after every sample, native listeners get the same stream.',
    inputs: ALL_INPUTS,
    run(input) {
      const results = SEEDS.map(seed =>
        playRandomSequence(seed, input, {isPrompt: true}),
      );

      expect(results.flatMap(result => result.violations)).toEqual([]);
      // The listeners did what was planned for them.
      expect(
        results.reduce((sum, result) => sum + result.actions.size, 0),
      ).toBeGreaterThan(SEEDS.length);
    },
  });

  scenario({
    title:
      'gives JavaScript the same events with seeded random input and capture calls whenever it runs',
    reference:
      'Pointer Events 3, section 10. In a browser an event is dispatched after the handlers of the event before it, so what a handler captured applies to it. That must not depend on how much input was waiting when the handler ran. Only moves that were merged can be missing.',
    inputs: ALL_INPUTS,
    run(input) {
      const violations = SEEDS.flatMap(seed => {
        const late = playRandomSequence(seed, input);
        // The same captures: a merged move cannot make one.
        const prompt = playRandomSequence(seed, input, {
          isPrompt: true,
          onlyActions: late.actions,
        });
        return [
          ...late.violations,
          ...checkOneStream(late.js, prompt.js, () => true).map(
            violation => `seed ${seed}: ${violation}`,
          ),
        ];
      });

      expect(violations).toEqual([]);
    },
  });

  scenario({
    title:
      'holds for seeded random input while timers capture and release the pointers',
    reference:
      'A timer or an effect runs at any time: also after a platform saw that a node captures the pointer and did not look for what is under it.',
    inputs: ALL_INPUTS,
    run(input) {
      const results = SEEDS.map(seed =>
        playRandomSequence(seed, input, {withTimers: true}),
      );

      expect(results.flatMap(result => result.violations)).toEqual([]);
    },
  });

  scenario({
    title: 'holds for seeded random input while a listener removes a node',
    reference:
      'Every press ends, enters and leaves balance and captures pair up when a node under the pointer is removed in the middle of a sequence, before and after the UI thread mounts the removal.',
    inputs: ALL_INPUTS,
    run(input) {
      const results = SEEDS.map(seed =>
        playRandomSequence(seed, input, {withRemoval: true}),
      );

      expect(results.flatMap(result => result.violations)).toEqual([]);
      expect(
        results.reduce((sum, result) => sum + result.actions.size, 0),
      ).toBeGreaterThan(SEEDS.length);
      // Some of the sequences sent input to the removed node while the UI
      // thread still had it.
      expect(
        results.reduce((sum, result) => sum + result.staleSamples, 0),
      ).toBeGreaterThan(0);
    },
  });
});
