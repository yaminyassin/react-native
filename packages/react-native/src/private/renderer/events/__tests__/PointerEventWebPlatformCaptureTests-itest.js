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

import type PointerEvent from '../../../webapis/pointerevents/PointerEvent';

import {
  PointerEventTestBed,
  scenario,
} from './pointerevents/PointerEventTestBed';
import * as Fantom from '@react-native/fantom';
import * as React from 'react';
import {useSyncExternalStore} from 'react';
import {View} from 'react-native';

/**
 * More web platform tests, mostly about pointer capture and the events around
 * it. They add their listeners with `addEventListener()`, like the originals,
 * and call the DOM methods on the elements.
 *
 * What is about compatibility mouse events, frames or CSS is left out.
 */

const {MouseButton} = Fantom;

const BOX = {width: 100, height: 100};
const ROW = {flexDirection: 'row', width: 300, height: 100};

const MOUSE_ONLY =
  'The web platform test is for a mouse. Other pointers have no such buttons or are captured from the start.';
const HOVERING_ONLY =
  'The web platform test starts with a pointer that hovers.';

type ListenerOptions = Readonly<{
  capture?: boolean,
  once?: boolean,
  passive?: boolean,
}>;

// The Flow type of a host instance does not have the methods of an element.
type Element = $FlowFixMe;

function on(
  target: Element,
  types: string | ReadonlyArray<string>,
  listener: (event: PointerEvent) => unknown,
  options?: ListenerOptions,
): void {
  for (const type of Array.isArray(types) ? types : [types]) {
    target.addEventListener(type, listener, options);
  }
}

/**
 * Renders the boxes next to each other, without any listeners.
 */
function renderBoxes(
  bed: PointerEventTestBed,
  labels: ReadonlyArray<string>,
): {root: Fantom.Root, boxes: Array<Element>} {
  const root = bed.render(
    bed.node('row', {
      style: ROW,
      listen: [],
      children: labels.map(label => bed.node(label, {style: BOX, listen: []})),
    }),
  );
  return {root, boxes: labels.map(label => bed.element(label))};
}

/**
 * Renders a child that covers its parent, without any listeners.
 */
function renderParentAndChild(bed: PointerEventTestBed): {
  root: Fantom.Root,
  parent: Element,
  child: Element,
} {
  const root = bed.render(
    bed.node('parent', {
      style: BOX,
      listen: [],
      children: bed.node('child', {style: BOX, listen: []}),
    }),
  );
  return {
    root,
    parent: bed.element('parent'),
    child: bed.element('child'),
  };
}

/**
 * Changes the layout under the pointers and ends the frame of the UI thread.
 */
function updateLayout(
  bed: PointerEventTestBed,
  root: Fantom.Root,
  element: React.MixedElement,
): void {
  bed.update(root, element);
  Fantom.runOnUIThread(() => {});
  bed.runJS();
}

/**
 * A component that shows its children until `remove()` is called. A store is
 * what makes React remove them right after the listener that asked for it,
 * whichever event the listener is for.
 */
function createRemovable(): {
  Removable: component(children: React.Node),
  remove: () => void,
} {
  let isRemoved = false;
  const subscribers: Set<() => void> = new Set();
  const subscribe = (onChange: () => void) => {
    subscribers.add(onChange);
    return () => {
      subscribers.delete(onChange);
    };
  };

  component Removable(children: React.Node) {
    return useSyncExternalStore(subscribe, () => isRemoved) ? null : children;
  }

  return {
    Removable,
    remove() {
      isRemoved = true;
      subscribers.forEach(onChange => onChange());
    },
  };
}

/**
 * Formats events as `<type>@<label of the target>`.
 */
function createFormatter(
  bed: PointerEventTestBed,
  labels: ReadonlyArray<string>,
): (event: PointerEvent) => string {
  const names: Map<unknown, string> = new Map(
    labels.map(label => [bed.element(label), label]),
  );
  return event => `${event.type}@${names.get(event.target) ?? 'other'}`;
}

describe('pointerevent_pointerrawupdate_changes_pointer_capture', () => {
  const REFERENCE =
    'web-platform-tests pointerevents/pointerevent_pointerrawupdate_changes_pointer_capture.https.html';
  const INPUTS = {mouse: true, pen: true, touch: HOVERING_ONLY} as const;

  function createLog(
    bed: PointerEventTestBed,
    parent: Element,
    hearsRawUpdates: boolean = true,
  ): Array<string> {
    const format = createFormatter(bed, ['parent', 'child']);
    const log: Array<string> = [];
    on(
      parent,
      [
        'pointerdown',
        'pointerup',
        'pointermove',
        'gotpointercapture',
        'lostpointercapture',
        ...(hearsRawUpdates ? ['pointerrawupdate'] : []),
      ],
      event => {
        log.push(format(event));
      },
      {capture: true},
    );
    return log;
  }

  function drag(
    bed: PointerEventTestBed,
    pointer: Fantom.Pointer,
    moves: number = 1,
  ): void {
    pointer.hover(50, 50);
    bed.runJS();
    pointer.downHere();
    bed.runJS();
    for (let i = 1; i <= moves; i++) {
      pointer.moveTo(50 + i, 50 + i);
      bed.runJS();
    }
    pointer.up();
    bed.runJS();
    pointer.hover(300, 300);
    bed.runJS();
  }

  scenario({
    title:
      'takes a capture from pointerdown and its release from pointerrawupdate',
    reference: `${REFERENCE}, "Setting pointer capture at pointerdown and releasing pointer capture at pointerrawupdate".`,
    inputs: INPUTS,
    run(input, bed) {
      const {root, parent, child} = renderParentAndChild(bed);
      const log = createLog(bed, parent);
      on(
        child,
        'pointerdown',
        down => {
          parent.setPointerCapture(down.pointerId);
          on(
            parent,
            'pointerrawupdate',
            update => parent.releasePointerCapture(update.pointerId),
            {once: true},
          );
        },
        {once: true},
      );
      drag(bed, bed.pointer(input, root));
      expect(log).toEqual([
        'pointerrawupdate@child',
        'pointermove@child',
        'pointerdown@child',
        'gotpointercapture@parent',
        'pointerrawupdate@parent',
        'lostpointercapture@parent',
        'pointermove@child',
        'pointerup@child',
      ]);
    },
  });

  scenario({
    title: 'takes a capture from pointerrawupdate',
    reference: `${REFERENCE}, "Setting pointer capture at pointerrawupdate".`,
    inputs: INPUTS,
    run(input, bed) {
      const {root, parent, child} = renderParentAndChild(bed);
      const log = createLog(bed, parent);
      on(
        child,
        'pointerdown',
        () => {
          on(
            parent,
            'pointerrawupdate',
            update => parent.setPointerCapture(update.pointerId),
            {once: true},
          );
        },
        {once: true},
      );
      drag(bed, bed.pointer(input, root));
      expect(log).toEqual([
        'pointerrawupdate@child',
        'pointermove@child',
        'pointerdown@child',
        'pointerrawupdate@child',
        'gotpointercapture@parent',
        'pointermove@parent',
        'pointerup@parent',
        'lostpointercapture@parent',
      ]);
    },
  });

  scenario({
    title: 'releases a capture that gotpointercapture gives back',
    reference: `${REFERENCE}, "Setting pointer capture at pointerdown and releasing pointer capture at gotpointercapture".`,
    inputs: INPUTS,
    run(input, bed) {
      const {root, parent, child} = renderParentAndChild(bed);
      const log = createLog(bed, parent);
      on(child, 'pointerdown', event =>
        parent.setPointerCapture(event.pointerId),
      );
      on(parent, 'gotpointercapture', event =>
        parent.releasePointerCapture(event.pointerId),
      );
      drag(bed, bed.pointer(input, root));
      expect(log).toEqual([
        'pointerrawupdate@child',
        'pointermove@child',
        'pointerdown@child',
        'gotpointercapture@parent',
        'pointerrawupdate@parent',
        'lostpointercapture@parent',
        'pointermove@child',
        'pointerup@child',
      ]);
    },
  });

  scenario({
    title: 'takes a capture from lostpointercapture',
    reference: `${REFERENCE}, "Setting pointer capture at lostpointercapture".`,
    inputs: INPUTS,
    run(input, bed) {
      const {root, parent, child} = renderParentAndChild(bed);
      const log = createLog(bed, parent);
      on(
        child,
        'pointerdown',
        down => {
          parent.setPointerCapture(down.pointerId);
          on(
            parent,
            'pointermove',
            move => {
              parent.releasePointerCapture(move.pointerId);
              on(
                parent,
                'lostpointercapture',
                lost => parent.setPointerCapture(lost.pointerId),
                {once: true},
              );
            },
            {once: true},
          );
        },
        {once: true},
      );
      drag(bed, bed.pointer(input, root), 2);
      expect(log).toEqual([
        'pointerrawupdate@child',
        'pointermove@child',
        'pointerdown@child',
        'gotpointercapture@parent',
        'pointerrawupdate@parent',
        'pointermove@parent',
        'lostpointercapture@parent',
        'pointerrawupdate@child',
        'gotpointercapture@parent',
        'pointermove@parent',
        'pointerup@parent',
        'lostpointercapture@parent',
      ]);
    },
  });

  scenario({
    title:
      'gives the capturing element one move when nothing listens to pointerrawupdate',
    reference: `${REFERENCE}, "… when no pointerrawupdate event listener".`,
    inputs: INPUTS,
    run(input, bed) {
      const {root, parent, child} = renderParentAndChild(bed);
      const log = createLog(bed, parent, /* hearsRawUpdates */ false);
      on(child, 'pointerdown', event =>
        parent.setPointerCapture(event.pointerId),
      );
      on(parent, 'gotpointercapture', event =>
        parent.releasePointerCapture(event.pointerId),
      );
      drag(bed, bed.pointer(input, root), 2);
      expect(log).toEqual([
        'pointermove@child',
        'pointerdown@child',
        'gotpointercapture@parent',
        'pointermove@parent',
        'lostpointercapture@parent',
        'pointermove@child',
        'pointerup@child',
      ]);
    },
  });
});

describe('pointerevent_capture_and_release_at_got_capture', () => {
  scenario({
    title:
      'sends pointerout to an element that releases the capture when it gets it, also when it wants it back',
    reference:
      'web-platform-tests pointerevents/pointerevent_capture_mouse_and_release_and_capture_again.html and pointerevent_capture_touch_and_release_at_got_capture.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['listener', 'target']);
      const [listener, target] = boxes;
      const format = createFormatter(bed, ['listener', 'target']);
      const log: Array<string> = [];
      const logEvent = (event: PointerEvent) => {
        expect(event.pointerType).toBe(input);
        expect(event.isPrimary).toBe(true);
        log.push(format(event));
      };
      on(target, 'pointerdown', event => {
        logEvent(event);
        listener.setPointerCapture(event.pointerId);
      });
      on(listener, 'gotpointercapture', event => {
        logEvent(event);
        listener.releasePointerCapture(event.pointerId);
      });
      on(listener, 'lostpointercapture', event => {
        logEvent(event);
        if (input !== 'touch') {
          listener.setPointerCapture(event.pointerId);
        }
      });
      on(
        listener,
        ['pointerover', 'pointermove', 'pointerup', 'pointerout'],
        logEvent,
      );
      const pointer = bed.pointer(input, root);
      pointer.down(150, 50);
      bed.runJS();
      pointer.moveTo(151, 51);
      bed.runJS();
      pointer.up();
      bed.runJS();
      expect(log).toEqual([
        'pointerdown@target',
        'pointerover@listener',
        'gotpointercapture@listener',
        'pointermove@listener',
        'lostpointercapture@listener',
        'pointerout@listener',
      ]);
    },
  });
});

describe('pointerevent_click_during_capture', () => {
  for (const [name, button] of [
    ['click', MouseButton.Primary],
    ['auxclick', MouseButton.Auxiliary],
  ] as const) {
    for (const isQueued of [false, true]) {
      scenario({
        title: `sends ${name} to the element that a promise of pointerdown captured the pointer for${isQueued ? ', also when the release was already queued' : ''}`,
        reference:
          'web-platform-tests pointerevents/pointerevent_click_during_capture.html, "pointerdown/up at child1, capture at child2". A browser runs microtasks after every callback: https://html.spec.whatwg.org/multipage/webappapis.html#clean-up-after-running-script.',
        inputs: {mouse: true, pen: MOUSE_ONLY, touch: MOUSE_ONLY},
        run(input, bed) {
          const {root, boxes} = renderBoxes(bed, ['child1', 'child2']);
          const [child1, child2] = boxes;
          const format = createFormatter(bed, ['row', 'child1', 'child2']);
          const log: Array<string> = [];
          on(
            bed.element('row'),
            [
              'pointerdown',
              'pointerup',
              'gotpointercapture',
              'lostpointercapture',
              name,
            ],
            event => {
              log.push(format(event));
            },
          );
          on(child1, 'pointerdown', event => {
            const {pointerId} = event;

            void Promise.resolve().then(() =>
              child2.setPointerCapture(pointerId),
            );
          });
          const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));
          mouse.hover(50, 50);
          mouse.press(button);
          if (!isQueued) {
            bed.runJS();
          }
          mouse.moveTo(51, 50);
          mouse.release(button);
          bed.runJS();
          expect(log).toEqual([
            'pointerdown@child1',
            'gotpointercapture@child2',
            'pointerup@child2',
            'lostpointercapture@child2',
            `${name}@child2`,
          ]);
        },
      });
    }
  }
});

describe('pointerevent_click_during_parent_capture', () => {
  for (const isPrevented of [false, true]) {
    scenario({
      title: `sends pointerup and click to a parent that captured the pointer${isPrevented ? ', also when pointerdown was prevented' : ''}`,
      reference:
        'web-platform-tests pointerevents/pointerevent_click_during_parent_capture.html. The original releases the capture in its pointerup listener, too.',
      inputs: {mouse: true, pen: true, touch: true},
      run(input, bed) {
        const {root, parent, child} = renderParentAndChild(bed);
        const names: Map<unknown, string> = new Map([
          [parent, 'parent'],
          [child, 'child'],
          [root.document.documentElement, 'html'],
          [root.document, 'document'],
          [globalThis, 'window'],
        ]);
        const log: Array<string> = [];
        const logPath = (event: PointerEvent) => {
          const path = event.composedPath().map(node => names.get(node) ?? '?');
          log.push(`${event.type} ${path.join(' ')}`);
        };
        on(child, 'pointerdown', event => {
          logPath(event);
          parent.setPointerCapture(event.pointerId);
          if (isPrevented) {
            event.preventDefault();
          }
        });
        on(parent, 'pointerup', event => {
          logPath(event);
          parent.releasePointerCapture(event.pointerId);
        });
        on(parent, 'click', logPath);
        const pointer = bed.pointer(input, root);
        pointer.down(50, 50);
        pointer.up();
        bed.runJS();
        expect(log).toEqual([
          'pointerdown child parent html document window',
          'pointerup parent html document window',
          'click parent html document window',
        ]);
      },
    });
  }
});

describe('pending pointer capture', () => {
  const INPUTS = {mouse: true, pen: true, touch: true} as const;

  scenario({
    title:
      'leaves no element with the capture when the pending one releases it',
    reference:
      'web-platform-tests pointerevents/pointerevent_element_haspointercapture_release_pending_capture.html.',
    inputs: INPUTS,
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1']);
      const [target0, target1] = boxes;
      const log: Array<unknown> = [];
      const logCaptures = (step: string, {pointerId}: PointerEvent) => {
        log.push([
          step,
          target0.hasPointerCapture(pointerId),
          target1.hasPointerCapture(pointerId),
        ]);
      };
      on(target0, 'pointerdown', event => {
        target0.setPointerCapture(event.pointerId);
        logCaptures('target0 set', event);
      });
      on(target0, 'gotpointercapture', event => {
        logCaptures('target0 got', event);
        target1.setPointerCapture(event.pointerId);
        logCaptures('target1 set', event);
        target1.releasePointerCapture(event.pointerId);
        logCaptures('target1 released', event);
      });
      on(target1, 'gotpointercapture', event => {
        logCaptures('target1 got', event);
      });
      on(target0, 'lostpointercapture', event => {
        logCaptures('target0 lost', event);
      });
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(150, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();
      expect(log).toEqual([
        ['target0 set', true, false],
        ['target0 got', true, false],
        ['target1 set', false, true],
        ['target1 released', false, false],
        ['target0 lost', false, false],
      ]);
    },
  });

  scenario({
    title: 'belongs to the last element that asked for it',
    reference:
      'web-platform-tests pointerevents/pointerevent_setpointercapture_override_pending_capture_element.html and pointerevent_setpointercapture_to_same_element_twice.html.',
    inputs: INPUTS,
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1']);
      const [target0, target1] = boxes;
      const format = createFormatter(bed, ['target0', 'target1']);
      const log: Array<string> = [];
      on(target0, 'pointerdown', event => {
        const {pointerId} = event;
        target0.setPointerCapture(pointerId);
        target1.setPointerCapture(pointerId);
        target1.setPointerCapture(pointerId);
        // A call that throws changes nothing.
        expect(() => target0.setPointerCapture(999)).toThrow();
        // Neither does a release by another element.
        target0.releasePointerCapture(pointerId);
        expect(target0.hasPointerCapture(pointerId)).toBe(false);
        expect(target1.hasPointerCapture(pointerId)).toBe(true);
      });
      on(target1, 'pointermove', event =>
        // Again, now that it has the capture.
        target1.setPointerCapture(event.pointerId),
      );
      for (const target of boxes) {
        on(
          target,
          ['gotpointercapture', 'lostpointercapture', 'pointerup'],
          event => {
            log.push(format(event));
          },
        );
      }
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(60, 50);
      bed.runJS();
      pointer.moveTo(70, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();
      expect(log).toEqual([
        'gotpointercapture@target1',
        'pointerup@target1',
        'lostpointercapture@target1',
      ]);
    },
  });

  scenario({
    title: 'has no events when the same handler releases it again',
    reference:
      'web-platform-tests pointerevents/pointerevent_releasepointercapture_release_right_after_capture.html.',
    inputs: {
      mouse: true,
      pen: true,
      touch:
        'The release also ends the implicit capture of the touch, which the next row is about.',
    },
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1']);
      const [target0, target1] = boxes;
      const format = createFormatter(bed, ['target0', 'target1']);
      const log: Array<string> = [];
      on(target0, 'pointerdown', event => {
        target1.setPointerCapture(event.pointerId);
        target1.releasePointerCapture(event.pointerId);
        expect(target1.hasPointerCapture(event.pointerId)).toBe(false);
      });
      for (const target of boxes) {
        on(
          target,
          ['gotpointercapture', 'lostpointercapture', 'pointerup'],
          event => {
            log.push(format(event));
          },
        );
      }
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.moveTo(51, 50);
      pointer.up();
      bed.runJS();
      expect(log).toEqual(['pointerup@target0']);
    },
  });

  scenario({
    title: 'lets a touch leave the element that it went down on when released',
    reference:
      'Pointer Events 3, section 9.4: an implicit capture can be released in pointerdown. Then the touch is hit-tested like a mouse.',
    inputs: {
      mouse: 'A mouse has no implicit capture.',
      pen: 'The virtual pen has no implicit capture, as it hovers.',
      touch: true,
    },
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1']);
      const [target0] = boxes;
      const format = createFormatter(bed, ['row', 'target0', 'target1']);
      const log: Array<string> = [];
      on(target0, 'pointerdown', event => {
        expect(target0.hasPointerCapture(event.pointerId)).toBe(true);
        target0.releasePointerCapture(event.pointerId);
      });
      on(
        bed.element('row'),
        [
          'gotpointercapture',
          'lostpointercapture',
          'pointermove',
          'pointerup',
          'click',
        ],
        event => {
          log.push(format(event));
        },
      );
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.moveTo(150, 50);
      pointer.up();
      bed.runJS();
      expect(log).toEqual(['pointermove@target1', 'pointerup@target1']);
    },
  });

  scenario({
    title: 'cannot be asked for in pointerup',
    reference:
      'web-platform-tests pointerevents/pointerevent_setpointercapture_pointerup_mouse.html and pointerevent_setpointercapture_pointerup_touch.html.',
    inputs: INPUTS,
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1']);
      const [target0, target1] = boxes;
      const format = createFormatter(bed, ['target0', 'target1']);
      const log: Array<string> = [];
      on(target0, 'pointerup', event => {
        target1.setPointerCapture(event.pointerId);
        expect(target1.hasPointerCapture(event.pointerId)).toBe(false);
      });
      on(target1, ['gotpointercapture', 'lostpointercapture'], event => {
        log.push(format(event));
      });
      const pointer = bed.pointer(input, root);
      for (let i = 0; i < 2; i++) {
        pointer.down(50, 50);
        pointer.up();
        bed.runJS();
      }
      expect(log).toEqual([]);
    },
  });
});

describe('lostpointercapture', () => {
  scenario({
    title: 'comes before the next event and not during the release',
    reference:
      'web-platform-tests pointerevents/pointerevent_lostpointercapture_is_first.html and pointerevent_releasepointercapture_events_to_original_target.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'button']);
      const [target0, button] = boxes;
      const format = createFormatter(bed, ['target0', 'button']);
      const log: Array<string> = [];
      on(button, 'pointerdown', event =>
        target0.setPointerCapture(event.pointerId),
      );
      on(target0, 'gotpointercapture', event => {
        log.push('gotpointercapture@target0');
        target0.releasePointerCapture(event.pointerId);
        log.push('released');
      });
      const types = [
        'pointerover',
        'pointerenter',
        'pointermove',
        'pointerup',
        'pointerout',
        'pointerleave',
        'lostpointercapture',
      ];
      let isLogging = false;
      for (const target of boxes) {
        on(target, types, event => {
          isLogging = isLogging || event.type === 'lostpointercapture';
          if (isLogging) {
            log.push(format(event));
          }
        });
      }
      const pointer = bed.pointer(input, root);
      pointer.down(150, 50);
      bed.runJS();
      pointer.moveTo(151, 50);
      bed.runJS();
      pointer.moveTo(152, 50);
      bed.runJS();
      expect(log).toEqual([
        'gotpointercapture@target0',
        'released',
        'lostpointercapture@target0',
        'pointerout@target0',
        'pointerleave@target0',
        'pointerover@button',
        'pointerenter@button',
        'pointermove@button',
      ]);
      pointer.up();
      bed.runJS();
    },
  });

  scenario({
    title: 'can remove the element that the capture was meant for next',
    reference:
      'web-platform-tests pointerevents/pointerevent_lostpointercapture_remove_setcapture_node.html, "setPointerCapture target removed by lostpointercapture".',
    inputs: {mouse: true, pen: true, touch: MOUSE_ONLY},
    run(input, bed) {
      const tree = (withTarget1: boolean) =>
        bed.node('row', {
          style: ROW,
          listen: [],
          children: [
            bed.node('button', {style: BOX, listen: []}),
            bed.node('target0', {style: BOX, listen: []}),
            withTarget1 ? bed.node('target1', {style: BOX, listen: []}) : null,
          ],
        });
      const root = bed.render(tree(true));
      const button: Element = bed.element('button');
      const target0: Element = bed.element('target0');
      const target1: Element = bed.element('target1');
      const format = createFormatter(bed, ['button', 'target0', 'target1']);
      const log: Array<string> = [];
      for (const target of [button, target0, target1]) {
        on(
          target,
          [
            'pointerover',
            'pointerenter',
            'pointerdown',
            'pointerup',
            'pointerout',
            'pointerleave',
            'gotpointercapture',
            'lostpointercapture',
          ],
          event => {
            log.push(format(event));
          },
        );
      }
      on(button, 'pointerdown', event =>
        target0.setPointerCapture(event.pointerId),
      );
      on(
        target0,
        'pointermove',
        event => target1.setPointerCapture(event.pointerId),
        {once: true},
      );
      on(target0, 'lostpointercapture', () => root.render(tree(false)));
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      pointer.moveTo(60, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();
      expect(log).toEqual([
        'pointerover@button',
        'pointerenter@button',
        'pointerdown@button',
        'pointerout@button',
        'pointerleave@button',
        'pointerover@target0',
        'pointerenter@target0',
        'gotpointercapture@target0',
        'lostpointercapture@target0',
        'pointerout@target0',
        'pointerleave@target0',
        'pointerover@button',
        'pointerenter@button',
        'pointerup@button',
      ]);
    },
  });

  scenario({
    title: 'waits for the last button',
    reference:
      'web-platform-tests pointerevents/pointerevent_pointercapture-not-lost-in-chorded-buttons.html and pointerevent_pointermove_on_chorded_mouse_button.html.',
    inputs: {mouse: true, pen: MOUSE_ONLY, touch: MOUSE_ONLY},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['box']);
      const [box] = boxes;
      const log: Array<string> = [];
      on(box, 'pointerdown', event => box.setPointerCapture(event.pointerId));
      on(
        box,
        [
          'pointerdown',
          'pointermove',
          'pointerup',
          'gotpointercapture',
          'lostpointercapture',
        ],
        event => {
          log.push(`${event.type} ${event.button} ${event.buttons}`);
        },
      );
      const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));
      mouse.hover(50, 50);
      bed.runJS();
      log.length = 0;
      mouse.press(MouseButton.Primary);
      for (let i = 0; i < 2; i++) {
        mouse.press(MouseButton.Secondary);
        mouse.release(MouseButton.Secondary);
      }
      mouse.press(MouseButton.Auxiliary);
      mouse.release(MouseButton.Primary);
      mouse.release(MouseButton.Auxiliary);
      bed.runJS();
      expect(log).toEqual([
        'pointerdown 0 1',
        'gotpointercapture 2 3',
        'pointermove 2 3',
        'pointermove 2 1',
        'pointermove 2 3',
        'pointermove 2 1',
        'pointermove 1 5',
        'pointermove 0 4',
        'pointerup 1 0',
        'lostpointercapture 1 0',
      ]);
    },
  });

  scenario({
    title: 'comes after pointercancel and before the boundary events',
    reference:
      'web-platform-tests pointerevents/pointerevent_sequence_at_implicit_release_on_drag.html, pointerevent_pointerout_after_pointercancel_touch.html and pointerevent_pointerleave_after_pointercancel_touch.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target']);
      const [target] = boxes;
      const log: Array<unknown> = [];
      let pointerId = null;
      on(target, 'pointerdown', event => {
        pointerId = event.pointerId;
        target.setPointerCapture(event.pointerId);
      });
      on(
        target,
        [
          'gotpointercapture',
          'pointercancel',
          'lostpointercapture',
          'pointerout',
          'pointerleave',
          'pointerup',
          'click',
        ],
        event => {
          expect(event.pointerId).toBe(pointerId);
          expect(event.pointerType).toBe(input);
          expect(event.isPrimary).toBe(true);
          log.push(event.type);
        },
      );
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.moveTo(60, 50);
      pointer.cancel();
      bed.runJS();
      expect(log).toEqual([
        'gotpointercapture',
        'pointercancel',
        'lostpointercapture',
        'pointerout',
        'pointerleave',
      ]);
    },
  });
});

describe('pointerrawupdate', () => {
  scenario({
    title: 'comes before each pointermove, also for the buttons of a chord',
    reference:
      'web-platform-tests pointerevents/pointerevent_pointerrawupdate.https.html, "pointerrawupdate event is fired".',
    inputs: {mouse: true, pen: MOUSE_ONLY, touch: MOUSE_ONLY},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target']);
      const [target] = boxes;
      const log: Array<string> = [];
      on(
        target,
        ['pointerrawupdate', 'pointerdown', 'pointermove', 'pointerup'],
        event => {
          log.push(event.type);
        },
      );
      const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));
      mouse.hover(50, 50);
      mouse.press(MouseButton.Primary);
      mouse.press(MouseButton.Auxiliary);
      mouse.release(MouseButton.Auxiliary);
      mouse.release(MouseButton.Primary);
      bed.runJS();
      expect(log).toEqual([
        'pointerrawupdate',
        'pointermove',
        'pointerdown',
        'pointerrawupdate',
        'pointermove',
        'pointerrawupdate',
        'pointermove',
        'pointerup',
      ]);
    },
  });

  scenario({
    title: 'comes after the boundary events and after gotpointercapture',
    reference:
      'web-platform-tests pointerevents/pointerevent_boundary_events_before_pointerrawupdate.https.html and pointerevent_pointerrawupdate_flush_pointercapture.https.html.',
    inputs: {mouse: true, pen: true, touch: HOVERING_ONLY},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['init', 'target', 'dest']);
      const [, target, dest] = boxes;
      const format = createFormatter(bed, ['target', 'dest']);
      const log: Array<string> = [];
      const logEvent = (event: PointerEvent) => {
        log.push(format(event));
      };
      const types = [
        'pointerover',
        'pointerenter',
        'pointerdown',
        'pointerup',
        'pointermove',
        'pointerrawupdate',
        'gotpointercapture',
        'lostpointercapture',
      ];
      on(target, types, logEvent);
      on(dest, types, logEvent);
      on(target, 'pointerdown', event =>
        target.setPointerCapture(event.pointerId),
      );
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      bed.runJS();
      pointer.hover(150, 50);
      bed.runJS();
      pointer.downHere();
      bed.runJS();
      pointer.moveTo(250, 50);
      bed.runJS();
      pointer.up();
      bed.runJS();
      expect(log).toEqual([
        'pointerover@target',
        'pointerenter@target',
        'pointerrawupdate@target',
        'pointermove@target',
        'pointerdown@target',
        'gotpointercapture@target',
        'pointerrawupdate@target',
        'pointermove@target',
        'pointerup@target',
        'lostpointercapture@target',
        'pointerover@dest',
        'pointerenter@dest',
      ]);
    },
  });

  for (const removesParent of [false, true]) {
    scenario({
      title: `can remove its target${removesParent ? ' together with the parent' : ''}, and the ancestor that is left gets the move`,
      reference:
        'web-platform-tests pointerevents/pointerevent_pointerrawupdate_remove_target.https.html.',
      inputs: {mouse: true, pen: true, touch: HOVERING_ONLY},
      run(input, bed) {
        const {Removable, remove} = createRemovable();
        const target = bed.node('target', {style: BOX, listen: []});
        const root = bed.render(
          bed.node('container', {
            style: {width: 200, height: 200},
            listen: [],
            children: removesParent ? (
              <Removable>
                <View collapsable={false}>{target}</View>
              </Removable>
            ) : (
              <View collapsable={false}>
                <Removable>{target}</Removable>
              </View>
            ),
          }),
        );
        const targetElement: Element = bed.element('target');
        const container: Element = bed.element('container');
        // The original has no element in between when the target is removed.
        const ancestor: Element = removesParent
          ? container
          : targetElement.parentNode;
        const log: Array<string> = [];
        const types = ['pointerrawupdate', 'pointermove', 'pointerover'];
        on(targetElement, types, event => {
          if (event.target === targetElement) {
            log.push(`${event.type}@target`);
          }
        });
        on(ancestor, types, event => {
          if (event.target === ancestor) {
            log.push(`${event.type}@ancestor`);
          }
        });
        on(targetElement, 'pointerrawupdate', remove, {once: true});
        const pointer = bed.pointer(input, root);
        pointer.hover(300, 300);
        bed.runJS();
        pointer.hover(50, 50);
        bed.runJS();
        expect(log).toEqual([
          'pointerover@target',
          'pointerrawupdate@target',
          'pointerover@ancestor',
          'pointermove@ancestor',
        ]);
      },
    });
  }
});

describe('boundary events without a move', () => {
  scenario({
    title: 'come once for each pointer over an element that is removed',
    reference:
      'web-platform-tests pointerevents/pointerevent_multiple_pointerover_no_pointer_movement.html.',
    inputs: {
      mouse: true,
      pen: 'The row has a mouse and a pen at the same time.',
      touch: HOVERING_ONLY,
    },
    run(input, bed) {
      const tree = (withTarget: boolean) =>
        bed.node('container', {
          style: BOX,
          listen: [],
          children: withTarget
            ? bed.node('target', {style: BOX, listen: []})
            : null,
        });
      const root = bed.render(tree(true));
      const format = createFormatter(bed, ['container', 'target']);
      const log: Array<string> = [];
      on(
        bed.element('container'),
        ['pointerover', 'pointerout', 'pointermove'],
        event => {
          log.push(`${format(event)} ${event.pointerType}`);
        },
        {capture: true},
      );
      const mouse = bed.pointer('mouse', root);
      const pen = bed.pointer('pen', root);
      mouse.hover(50, 50);
      pen.hover(60, 60);
      bed.runJS();
      log.length = 0;
      updateLayout(bed, root, tree(false));
      expect(log.sort()).toEqual([
        'pointerover@container mouse',
        'pointerover@container pen',
      ]);
    },
  });

  scenario({
    title: 'come when something covers the element and goes away again',
    reference:
      'web-platform-tests pointerevents/pointerevent_pointerout_no_pointer_movement.html, "Layout change under a stationary pointer …".',
    inputs: {mouse: true, pen: true, touch: HOVERING_ONLY},
    run(input, bed) {
      const tree = (isCovered: boolean) =>
        bed.node('container', {
          style: BOX,
          listen: [],
          children: [
            bed.node('target', {style: BOX, listen: []}),
            isCovered
              ? bed.node('overlay', {
                  style: {...BOX, position: 'absolute', top: 0, left: 0},
                  listen: [],
                })
              : null,
          ],
        });
      const root = bed.render(tree(false));
      const target = bed.element('target');
      const log: Array<string> = [];
      on(
        target,
        ['pointerover', 'pointerout', 'pointermove', 'pointerrawupdate'],
        event => {
          log.push(event.type);
        },
      );
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      pointer.up();
      bed.runJS();
      log.length = 0;
      updateLayout(bed, root, tree(true));
      expect(log).toEqual(['pointerout']);
      updateLayout(bed, root, tree(false));
      expect(log).toEqual(['pointerout', 'pointerover']);
    },
  });
});

describe('attributes', () => {
  scenario({
    title: 'say during a drag that no button changed',
    reference:
      'web-platform-tests pointerevents/pointerevent_boundary_events_attributes_during_drag.html.',
    inputs: {mouse: true, pen: true, touch: MOUSE_ONLY},
    run(input, bed) {
      const {root} = renderBoxes(bed, ['div0', 'div1', 'div2']);
      const format = createFormatter(bed, ['div0', 'div1', 'div2']);
      const log: Array<string> = [];
      const ids: Set<number> = new Set();
      const pointer = bed.pointer(input, root);
      pointer.down(50, 50);
      bed.runJS();
      on(
        bed.element('row'),
        ['pointerover', 'pointerout', 'pointerenter', 'pointerleave'],
        event => {
          ids.add(event.pointerId);
          log.push(`${format(event)} ${event.button} ${event.buttons}`);
        },
        {capture: true},
      );
      pointer.moveTo(150, 50);
      pointer.moveTo(250, 50);
      bed.runJS();
      expect(log).toEqual([
        'pointerout@div0 -1 1',
        'pointerleave@div0 -1 1',
        'pointerover@div1 -1 1',
        'pointerenter@div1 -1 1',
        'pointerout@div1 -1 1',
        'pointerleave@div1 -1 1',
        'pointerover@div2 -1 1',
        'pointerenter@div2 -1 1',
      ]);
      expect(ids.size).toBe(1);
      pointer.up();
      bed.runJS();
    },
  });

  scenario({
    title: 'name the other element when a capture changes the target',
    reference:
      'web-platform-tests pointerevents/pointerevent_setpointercapture_relatedtarget.html and pointerevent_capture_mouse.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target0', 'target1', 'button']);
      const [target0, , button] = boxes;
      const names: Map<unknown, string> = new Map([
        [target0, 'target0'],
        [boxes[1], 'target1'],
        [button, 'button'],
        [null, 'null'],
      ]);
      const log: Array<string> = [];
      on(button, 'pointerdown', event =>
        target0.setPointerCapture(event.pointerId),
      );
      on(
        bed.element('row'),
        ['pointerover', 'pointerout', 'pointermove', 'gotpointercapture'],
        event => {
          const target = names.get(event.target) ?? 'other';
          const relatedTarget = names.get(event.relatedTarget) ?? 'other';
          log.push(`${event.type}@${target} from ${relatedTarget}`);
        },
      );
      const pointer = bed.pointer(input, root);
      pointer.down(250, 50);
      bed.runJS();
      log.length = 0;
      pointer.moveTo(150, 50);
      bed.runJS();
      expect(log).toEqual([
        'pointerout@button from target0',
        'pointerover@target0 from button',
        'gotpointercapture@target0 from null',
        'pointermove@target0 from null',
      ]);
      pointer.up();
      bed.runJS();
    },
  });

  scenario({
    title: 'still name the other element after it was removed',
    reference:
      'DOM, "retargeting": relatedTarget is part of the event and does not depend on the tree at the time it is read.',
    inputs: {mouse: true, pen: true, touch: HOVERING_ONLY},
    run(input, bed) {
      const tree = (withSecond: boolean) =>
        bed.node('row', {
          style: ROW,
          listen: [],
          children: [
            bed.node('first', {style: BOX, listen: []}),
            withSecond ? bed.node('second', {style: BOX, listen: []}) : null,
          ],
        });
      const root = bed.render(tree(true));
      const second = bed.element('second');
      const events: Array<PointerEvent> = [];
      on(bed.element('first'), 'pointerout', event => {
        events.push(event);
      });
      const pointer = bed.pointer(input, root);
      pointer.hover(50, 50);
      pointer.hover(150, 50);
      bed.runJS();
      updateLayout(bed, root, tree(false));
      expect(events.length).toBe(1);
      expect(events[0].relatedTarget).toBe(second);
    },
  });

  scenario({
    title: 'add the movement of all samples up',
    reference:
      'web-platform-tests pointerevents/pointerevent_coalesced_movement.https.html and pointerevent_movementxy.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target']);
      const [target] = boxes;
      const totals = {event: [0, 0], samples: [0, 0]};
      let lastScreenPoint = null;
      on(target, 'pointermove', event => {
        if (lastScreenPoint != null) {
          expect(event.movementX).toBeCloseTo(
            event.screenX - lastScreenPoint[0],
          );
          expect(event.movementY).toBeCloseTo(
            event.screenY - lastScreenPoint[1],
          );
        }
        lastScreenPoint = [event.screenX, event.screenY];
        totals.event[0] += event.movementX;
        totals.event[1] += event.movementY;
        for (const sample of event.getCoalescedEvents()) {
          totals.samples[0] += sample.movementX;
          totals.samples[1] += sample.movementY;
        }
      });
      const pointer = bed.pointer(input, root);
      pointer.down(10, 10);
      bed.runJS();
      // Fractions and a way back.
      const points = [
        [12.5, 10.25],
        [30, 20],
        [25.75, 41],
        [60, 38.5],
        [59, 70],
      ];
      points.forEach(([x, y], index) => {
        pointer.moveTo(x, y);
        if (index % 2 === 1) {
          bed.runJS();
        }
      });
      bed.runJS();
      expect(totals.event).toEqual([49, 60]);
      expect(totals.samples).toEqual([49, 60]);
      pointer.up();
      bed.runJS();
    },
  });

  scenario({
    title: 'of the samples stay when the event is dispatched again',
    reference:
      'web-platform-tests pointerevents/coalesced_events_attributes_on_redispatch.https.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      for (const readsEarly of [true, false]) {
        const {root, boxes} = renderBoxes(bed, ['target', 'other']);
        const [target, other] = boxes;
        const events: Array<PointerEvent> = [];
        on(target, 'pointermove', event => {
          events.push(event);
          if (readsEarly) {
            event.getCoalescedEvents();
          }
        });
        const pointer = bed.pointer(input, root);
        pointer.down(10, 10);
        pointer.moveTo(20, 10);
        bed.runJS();
        const [event] = events;
        expect(event.isTrusted).toBe(true);

        other.dispatchEvent(event);
        expect(event.isTrusted).toBe(false);
        expect(event.target).toBe(other);
        const samples = event.getCoalescedEvents();
        expect(samples.length).toBeGreaterThan(0);
        for (const sample of samples) {
          expect(sample.isTrusted).toBe(true);
          expect(sample.target).toBe(target);
        }
        pointer.up();
        bed.runJS();
      }
    },
  });
});

describe('preventDefault', () => {
  scenario({
    title: 'in pointerdown stops no event of either finger',
    reference:
      'web-platform-tests pointerevents/pointerevent_multi_touch_pointerdown_prevented.html.',
    inputs: {
      mouse: 'There is only one mouse.',
      pen: 'There is only one pen.',
      touch: true,
    },
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target']);
      const [target] = boxes;
      const log: Array<string> = [];
      const ids: Array<number> = [];
      on(target, 'pointerdown', event => {
        ids.push(event.pointerId);
        event.preventDefault();
        expect(event.defaultPrevented).toBe(true);
      });
      on(
        target,
        ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click'],
        event => {
          log.push(`${event.type} ${ids.indexOf(event.pointerId)}`);
        },
      );
      const first = bed.pointer(input, root);
      const second = bed.pointer(input, root);
      first.down(20, 20);
      second.down(80, 80);
      bed.runJS();
      first.moveTo(30, 20);
      second.moveTo(70, 80);
      bed.runJS();
      second.up();
      first.up();
      bed.runJS();
      expect(log).toEqual([
        'pointerdown 0',
        'pointerdown 1',
        'pointermove 0',
        'pointermove 1',
        'pointerup 1',
        'pointerup 0',
        'click 0',
      ]);
    },
  });

  scenario({
    title: 'in any event of a mouse changes nothing about the next ones',
    reference:
      'web-platform-tests pointerevents/compat/pointerevent_mouse-pointer-preventdefault.html, pointerevent_mouse-pointer-preventdefault-passive.html and pointerevent_suppress_compat_events_on_click.html.',
    inputs: {mouse: true, pen: MOUSE_ONLY, touch: MOUSE_ONLY},
    run(input, bed) {
      const types = [
        'pointerover',
        'pointerenter',
        'pointerdown',
        'pointermove',
        'pointerup',
        'pointerout',
        'pointerleave',
        'click',
        'auxclick',
        'contextmenu',
      ];
      const logs: Array<Array<string>> = [];
      for (const options of [null, {passive: true}, {passive: false}]) {
        const {root, boxes} = renderBoxes(bed, ['target']);
        const [target] = boxes;
        const log: Array<string> = [];
        if (options != null) {
          on(target, types, event => event.preventDefault(), options);
        }
        on(target, types, event => {
          log.push(event.type);
        });
        const mouse = Fantom.createPointer('mouse', bed.pointerOptions(root));
        mouse.hover(50, 50);
        for (const button of [MouseButton.Primary, MouseButton.Secondary]) {
          mouse.press(button);
          mouse.moveTo(51, 50);
          mouse.release(button);
          mouse.moveTo(50, 50);
        }
        mouse.hover(150, 50);
        bed.runJS();
        mouse.leave();
        bed.runJS();
        logs.push(log);
      }
      expect(logs[0]).toEqual([
        'pointerover',
        'pointerenter',
        'pointermove',
        'pointerdown',
        'pointermove',
        'pointerup',
        'click',
        'pointermove',
        'pointerdown',
        'contextmenu',
        'pointermove',
        'pointerup',
        'auxclick',
        'pointermove',
        'pointerout',
        'pointerleave',
      ]);
      expect(logs[1]).toEqual(logs[0]);
      expect(logs[2]).toEqual(logs[0]);
    },
  });
});

describe('pointerevent_click_is_a_pointerevent_multiple_clicks', () => {
  scenario({
    title: 'gives each click the pointer of its own press',
    reference:
      'web-platform-tests pointerevents/pointerevent_click_is_a_pointerevent_multiple_clicks.html.',
    inputs: {mouse: true, pen: true, touch: true},
    run(input, bed) {
      const {root, boxes} = renderBoxes(bed, ['target']);
      const [target] = boxes;
      const downs: Array<[number, string]> = [];
      const clicks: Array<[number, string]> = [];
      on(target, 'pointerdown', event => {
        downs.push([event.pointerId, event.pointerType]);
      });
      on(target, 'click', event => {
        expect(event).toBeInstanceOf(globalThis.PointerEvent);
        clicks.push([event.pointerId, event.pointerType]);
      });
      for (let i = 0; i < 3; i++) {
        const pointer = bed.pointer(input, root);
        pointer.down(50, 50);
        pointer.up();
      }
      bed.runJS();
      expect(clicks.length).toBe(3);
      expect(clicks).toEqual(downs);
    },
  });
});

describe('clicks without a pointer', () => {
  function clickWithScreenReader(element: Element): void {
    Fantom.runOnUIThread(() => {
      Fantom.enqueueNativeEvent(element, 'click', {});
    });
  }

  it('are pointer events with the values for no pointer', () => {
    const bed = new PointerEventTestBed();
    try {
      const {boxes} = renderBoxes(bed, ['box']);
      const [box] = boxes;
      const clicks: Array<PointerEvent> = [];
      on(box, 'click', event => {
        clicks.push(event);
      });
      clickWithScreenReader(box);
      bed.runJS();
      expect(clicks.length).toBe(1);
      const [click] = clicks;
      expect(click).toBeInstanceOf(globalThis.PointerEvent);
      expect(click.isTrusted).toBe(true);
      expect(click.pointerId).toBe(-1);
      const values = click as $FlowFixMe;
      const defaults = new globalThis.PointerEvent('click') as $FlowFixMe;
      for (const key of [
        'altKey',
        'altitudeAngle',
        'azimuthAngle',
        'button',
        'buttons',
        'clientX',
        'clientY',
        'ctrlKey',
        'detail',
        'height',
        'isPrimary',
        'metaKey',
        'movementX',
        'movementY',
        'offsetX',
        'offsetY',
        'pageX',
        'pageY',
        'persistentDeviceId',
        'pointerType',
        'pressure',
        'screenX',
        'screenY',
        'shiftKey',
        'tangentialPressure',
        'tiltX',
        'tiltY',
        'twist',
        'width',
        'x',
        'y',
      ]) {
        expect([key, values[key]]).toEqual([key, defaults[key]]);
      }
    } finally {
      bed.dispose();
    }
  });
});
